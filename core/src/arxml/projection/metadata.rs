use super::*;
use crate::LocalizedText;

impl EditLock {
    pub(super) fn new(reason: LockReason) -> Self {
        Self {
            reason,
            editable_hint: None,
        }
    }
}

pub(super) fn derived_origin(node: Node<'_, '_>, path: &str) -> Option<ValueProvenance> {
    let mut groups = node
        .children()
        .filter(|n| n.has_tag_name((NS, "ADMIN-DATA")))
        .flat_map(|n| n.children())
        .filter(|n| n.has_tag_name((NS, "SDGS")))
        .flat_map(|n| n.children())
        .filter(|n| n.has_tag_name((NS, "SDG")))
        .filter_map(|group| {
            let source_kind = match group.attribute("GID")? {
                "DbcSource" => DerivedSourceKind::Dbc,
                "LdfSource" => DerivedSourceKind::Ldf,
                "EcuExtractSource" => DerivedSourceKind::EcuExtract,
                _ => return None,
            };
            let source_ref = group
                .children()
                .find(|n| n.has_tag_name((NS, "SD")) && n.attribute("GID") == Some("sourceId"))
                .and_then(xml::literal_text)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| path.to_owned());
            Some(ValueProvenance::Derived {
                source_kind,
                source_ref,
            })
        });
    let first = groups.next()?;
    Some(if groups.next().is_some() {
        ValueProvenance::Unconfirmed
    } else {
        first
    })
}

impl Workspace {
    pub(super) fn source_input(&self, source: usize) -> Option<&ProjectInput> {
        let project = self.project.as_ref()?;
        let root = project.path.parent()?;
        let relative = self.files[source].path.strip_prefix(root).ok()?;
        project
            .manifest
            .inputs
            .iter()
            .find(|i| relative == Path::new(&i.path))
    }

    pub(super) fn source_lock(&self, source: usize) -> Option<(EditLock, LocalizedText)> {
        let input = self.source_input(source)?;
        let path = &input.path;
        if input.readonly {
            Some((
                EditLock {
                    reason: LockReason::ReadOnlySourceFile,
                    editable_hint: Some(path.clone()),
                },
                crate::product_message!("backend.arxml.projection.readonly_source", "path" => path),
            ))
        } else if self
            .project_manifest()?
            .layers
            .as_ref()?
            .base
            .members
            .contains(path)
        {
            Some((
                EditLock {
                    reason: LockReason::BaseLayerImmutable,
                    editable_hint: Some("project.operations".into()),
                },
                crate::product_message!("backend.arxml.projection.immutable_base", "path" => path),
            ))
        } else {
            None
        }
    }

    pub(in crate::arxml) fn ensure_source_writable(
        &self,
        source: usize,
    ) -> Result<(), LocalizedText> {
        match self.source_lock(source) {
            Some((_, reason)) => Err(reason),
            None => Ok(()),
        }
    }

    pub(super) fn annotate_fields(
        &self,
        snapshot: &mut SourceSnapshot,
        semantics: Option<&BTreeMap<LayerTarget, SemanticEntry>>,
    ) {
        let inputs: Vec<_> = (0..self.files.len())
            .map(|i| self.source_input(i))
            .collect();
        for field in &mut snapshot.fields {
            let owner = &snapshot.objects[snapshot.object_by_id[&field.view.object_id]].view;
            let view = &mut field.view;
            let definition = &mut view.definition;
            let id = &definition.definition_id;
            if owner.lock.as_ref().is_some_and(|lock| {
                lock.reason != LockReason::PublishedInformation || self.catalog.get(id).is_some()
            }) {
                view.lock = owner.lock.clone();
                if definition.writable
                    || snapshot.sources[field.source].readonly
                    || matches!(
                        owner.lock.as_ref().map(|l| l.reason),
                        Some(LockReason::PublishedInformation | LockReason::LayerOperationRequired)
                    )
                {
                    definition.reason = owner.reason.clone();
                }
                definition.writable = false;
            } else if self.catalog.is_published_information(id) {
                view.lock = Some(EditLock::new(LockReason::PublishedInformation));
                definition.writable = false;
                definition.reason = Some(crate::product_message!(
                    "backend.arxml.projection.published_information"
                ));
            } else if !definition.writable && view.lock.is_none() {
                view.lock = Some(EditLock::new(self.catalog.definition_lock_reason(id)));
            }
            // Path ambiguity survives higher-priority file and inventory locks.
            if self.catalog.get(id).is_none()
                || (snapshot.paths[&owner.path].len() > 1 && owner.kind != "AR-PACKAGE")
                || matches!(
                    owner.lock.as_ref().map(|l| l.reason),
                    Some(LockReason::DuplicateObjectPath)
                )
                || (field.entry_range.is_some()
                    && (field.value_range.is_none()
                        || view.provenance == ValueProvenance::Unconfirmed))
            {
                view.provenance = ValueProvenance::Unconfirmed;
                continue;
            }
            let value = match (&view.current, &view.reference) {
                (ValueState::Explicit { value }, _) => Some(value.clone()),
                (_, Some(ReferenceState::Explicit { raw_path, .. })) => Some(TypedValue {
                    kind: ValueKind::Reference,
                    lexeme: raw_path.clone(),
                }),
                _ => None,
            };
            if let Some(layers) = self.project_manifest().and_then(|m| m.layers.as_ref()) {
                field.view.provenance =
                    layer_origin(semantics, owner, field, inputs[field.source], layers, value);
            } else if field.entry_range.is_none() && definition.default_value.is_some() {
                view.provenance = ValueProvenance::DefinitionDefault;
            }
        }
    }
}

// Layer operations are keyed by the resolver's complete target, never by value equality.
// The legacy current field continues to describe the original XML bytes.
fn layer_origin(
    semantics: Option<&BTreeMap<LayerTarget, SemanticEntry>>,
    owner: &ObjectProjection,
    field: &IndexedField,
    input: Option<&ProjectInput>,
    layers: &ProjectLayers,
    base_value: Option<TypedValue>,
) -> ValueProvenance {
    use ValueProvenance::*;
    let (Some(rows), Some(input)) = (semantics, input) else {
        return Unconfirmed;
    };
    if !layers.member_is_selected(&input.path) {
        return Unconfirmed;
    }
    let def = &field.view.definition;
    let mut target = LayerTarget {
        object: LayerObject {
            release: "R24-11".into(),
            definition_type: owner
                .definition_id
                .clone()
                .unwrap_or_else(|| owner.kind.clone()),
            path: owner.path.clone(),
            instance_context: Vec::new(),
        },
        field: None,
    };
    // The resolver records a tombstone for a removed object and omits all
    // descendants. Only an active object row can contribute an inherited value.
    if !matches!(
        rows.get(&target),
        Some(SemanticEntry {
            operation: None,
            ..
        })
    ) {
        return Unconfirmed;
    }
    target.field = Some(if def.definition_id.starts_with('/') {
        def.definition_id.clone()
    } else {
        field.element.clone()
    });
    if let Some(row) = rows.get(&target)
        && let Some(action) = &row.operation
    {
        let LayerAction::Set { values, .. } = action else {
            return Unconfirmed;
        };
        if field.ordinal >= values.len() {
            return Unconfirmed;
        }
        return match row.sources.first().map(|o| o.layer.as_slice()) {
            Some([name]) if name == "project" => ProjectOverride { base_value },
            Some([name, group, option]) if name == "variant" => VariantOverride {
                group: group.clone(),
                option: option.clone(),
                base_value,
            },
            _ => Unconfirmed,
        };
    }
    if field.entry_range.is_none() && def.default_value.is_some() {
        return DefinitionDefault;
    }
    if base_value.is_none() {
        return Unconfirmed;
    }
    if layers.base.members.contains(&input.path) {
        BaseInherited {
            layer: "base".into(),
            file: input.path.clone(),
        }
    } else {
        field.view.provenance.clone()
    }
}
