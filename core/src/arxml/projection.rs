mod metadata;
use super::*;
use crate::project_model::*;
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

static EPOCH_SEQUENCE: AtomicU64 = AtomicU64::new(0);

pub(super) fn new_epoch() -> String {
    let mut digest = Sha256::new();
    digest.update(std::process::id().to_le_bytes());
    digest.update(EPOCH_SEQUENCE.fetch_add(1, Ordering::Relaxed).to_le_bytes());
    digest.update(format!("{:?}", std::time::SystemTime::now()).as_bytes());
    hex::encode(digest.finalize())
}

#[derive(Clone)]
pub(super) struct IndexedObject {
    pub view: ObjectProjection,
    pub source: usize,
    pub range: Range<usize>,
    pub name_range: Range<usize>,
    pub unsafe_semantics: bool,
    pub ordinal: usize,
}

#[derive(Clone)]
pub(super) struct IndexedField {
    pub view: FieldDescriptor,
    pub source: usize,
    pub entry_range: Option<Range<usize>>,
    pub value_range: Option<Range<usize>>,
    pub element: String,
    pub ordinal: usize,
}

type LinkedFields = HashMap<String, Arc<super::integration_editor::LinkedGroup>>;

#[derive(Clone, Default)]
pub(super) struct SourceSnapshot {
    linked_fields: std::sync::OnceLock<LinkedFields>,
    pub sources: Vec<SourceProjection>,
    pub objects: Vec<IndexedObject>,
    pub fields: Vec<IndexedField>,
    pub references: Vec<ReferenceEdge>,
    pub extension_definitions: Vec<ExtensionDefinitionView>,
    pub validation: Vec<ScopeValidation>,
    pub explicit_issues: Vec<Issue>,
    unresolved: UnresolvedRefCounts,
    pub composition: Option<Arc<crate::integration::CompositionInputs>>,
    pub object_by_id: BTreeMap<String, usize>,
    pub field_by_id: BTreeMap<String, usize>,
    pub paths: BTreeMap<String, Vec<usize>>,
    pub profile: String,
    pub definition_fingerprint: String,
    pub integration_candidate: bool,
    pub rule_fault: Option<crate::message::LocalizedText>,
    pub opaque_values: Vec<String>,
}

pub(super) fn simple_text_range(
    node: Node<'_, '_>,
) -> Result<Range<usize>, crate::message::LocalizedText> {
    if node.children().any(|child| !child.is_text()) {
        return Err(crate::product_message!(
            "backend.arxml.projection.mixed_xml_content"
        ));
    }
    let range = node.range();
    let text = node.document().input_text();
    let original = &text[range.clone()];
    if original.trim_end().ends_with("/>") {
        return Err(crate::product_message!(
            "backend.arxml.projection.self_closing_value_requires_replacement"
        ));
    }
    let mut quote = None;
    let start = original
        .bytes()
        .position(|byte| {
            if let Some(active) = quote {
                if byte == active {
                    quote = None;
                }
                false
            } else if byte == b'\'' || byte == b'"' {
                quote = Some(byte);
                false
            } else {
                byte == b'>'
            }
        })
        .ok_or_else(|| {
            crate::product_message!("backend.arxml.projection.missing_xml_opening_tag")
        })?
        + range.start
        + 1;
    let end = original.rfind('<').ok_or_else(|| {
        crate::product_message!("backend.arxml.projection.missing_xml_closing_tag")
    })? + range.start;
    Ok(start..end)
}

fn is_unsafe_descendant_element(node: Node<'_, '_>) -> bool {
    let tag = node.tag_name().name();
    tag == "VARIATION-POINT"
        || (tag == "ECUC-INSTANCE-REFERENCE-VALUE"
            && !node
                .children()
                .find(|child| child.is_element() && child.tag_name().name() == "VALUE-IREF")
                .is_some_and(supported_iref))
        || (tag.ends_with("-IREF") && !supported_iref(node))
}

fn supported_iref(node: Node<'_, '_>) -> bool {
    let simple_reference = |n: Node<'_, '_>, tag: &str| {
        n.has_tag_name((NS, tag)) && n.attribute("DEST").is_some() && simple_text_range(n).is_ok()
    };
    if node.has_tag_name("INNER-PORT-IREF") {
        let mut children = node.children().filter(Node::is_element);
        return children.next().is_some_and(|child| {
            child.tag_name().namespace() == Some(NS)
                && matches!(
                    child.tag_name().name(),
                    "P-PORT-IN-COMPOSITION-INSTANCE-REF" | "R-PORT-IN-COMPOSITION-INSTANCE-REF"
                )
                && supported_iref(child)
        }) && children.next().is_none();
    }
    if node.has_tag_name("COMPONENT-IREF")
        && node
            .parent_element()
            .is_some_and(|p| p.has_tag_name("COMPONENT-IREFS"))
    {
        let mut children = node.children().filter(Node::is_element);
        return children
            .next()
            .is_some_and(|n| simple_reference(n, "CONTEXT-COMPOSITION-REF"))
            && children
                .next_back()
                .is_some_and(|n| simple_reference(n, "TARGET-COMPONENT-REF"))
            && children.all(|n| simple_reference(n, "CONTEXT-COMPONENT-REF"));
    }
    let fields: &[&str] = match node.tag_name().name() {
        "P-PORT-IN-COMPOSITION-INSTANCE-REF" => &["CONTEXT-COMPONENT-REF", "TARGET-P-PORT-REF"],
        "R-PORT-IN-COMPOSITION-INSTANCE-REF" => &["CONTEXT-COMPONENT-REF", "TARGET-R-PORT-REF"],
        "PROVIDER-IREF" if node.parent_element().is_some_and(|parent| parent.tag_name().name() == "ASSEMBLY-SW-CONNECTOR") => &["CONTEXT-COMPONENT-REF", "TARGET-P-PORT-REF"],
        "REQUESTER-IREF" if node.parent_element().is_some_and(|parent| parent.tag_name().name() == "ASSEMBLY-SW-CONNECTOR") => &["CONTEXT-COMPONENT-REF", "TARGET-R-PORT-REF"],
        "OPERATION-IREF"
            if node
                .parent_element()
                .is_some_and(|parent| parent.tag_name().name() == "OPERATION-INVOKED-EVENT") =>
        {
            &["CONTEXT-P-PORT-REF", "TARGET-PROVIDED-OPERATION-REF"]
        }
        "OPERATION-IREF" if node.parent_element().is_some_and(|parent| parent.tag_name().name() == "SYNCHRONOUS-SERVER-CALL-POINT") => &["CONTEXT-R-PORT-REF", "TARGET-REQUIRED-OPERATION-REF"],
        "AUTOSAR-VARIABLE-IREF" => &["PORT-PROTOTYPE-REF", "TARGET-DATA-PROTOTYPE-REF"],
        "VALUE-IREF" if node.parent_element().is_some_and(|parent| definition(parent).as_deref() == Some("/AUTOSAR/EcucDefs/EcuC/EcucPartitionCollection/EcucPartition/EcucPartitionSoftwareComponentInstanceRef")) => &["CONTEXT-ELEMENT-REF", "TARGET-REF"],
        "DATA-ELEMENT-IREF" if node.parent_element().is_some_and(|parent| parent.tag_name().name() == "SENDER-RECEIVER-TO-SIGNAL-MAPPING") => &["CONTEXT-COMPONENT-REF", "CONTEXT-COMPOSITION-REF", "CONTEXT-PORT-REF", "TARGET-DATA-PROTOTYPE-REF"],
        _ => return false,
    };
    let children: Vec<_> = node.children().filter(|child| child.is_element()).collect();
    children.len() == fields.len()
        && children
            .iter()
            .zip(fields)
            .all(|(child, tag)| simple_reference(*child, tag))
}

fn readonly_definition(
    id: String,
    element: &str,
    reason: impl Into<crate::message::LocalizedText>,
) -> DefinitionDescriptor {
    DefinitionDescriptor {
        definition_id: id,
        description: None,
        element_kind: element.into(),
        kind: None,
        lower_multiplicity: 0,
        upper_multiplicity: None,
        unit: None,
        minimum: None,
        maximum: None,
        enumeration: Vec::new(),
        default_value: None,
        default_origin: None,
        reference_destinations: Vec::new(),
        writable: false,
        reason: Some(reason.into()),
    }
}

struct TargetIndex<'a> {
    by_kind: HashMap<&'a str, Vec<&'a IndexedObject>>,
    by_kind_and_def: HashMap<(&'a str, &'a str), Vec<&'a IndexedObject>>,
}

impl<'a> TargetIndex<'a> {
    fn build(snapshot: &'a SourceSnapshot) -> Self {
        let mut by_kind: HashMap<&'a str, Vec<&'a IndexedObject>> = HashMap::new();
        let mut by_kind_and_def: HashMap<(&'a str, &'a str), Vec<&'a IndexedObject>> =
            HashMap::new();
        for target in &snapshot.objects {
            if target.unsafe_semantics
                || !snapshot
                    .paths
                    .get(&target.view.path)
                    .is_some_and(|indices| indices.len() == 1)
            {
                continue;
            }
            let kind = target.view.kind.as_str();
            by_kind.entry(kind).or_default().push(target);
            if let Some(def_id) = target.view.definition_id.as_deref() {
                by_kind_and_def
                    .entry((kind, def_id))
                    .or_default()
                    .push(target);
            }
        }
        Self {
            by_kind,
            by_kind_and_def,
        }
    }

    fn resolve(
        &self,
        destinations: &[String],
        allowed_definitions: &[String],
    ) -> Vec<ReferenceTarget> {
        let mut targets = Vec::new();
        let mut seen: HashSet<&str> = HashSet::new();
        if allowed_definitions.is_empty() {
            for dest in destinations {
                if let Some(entries) = self.by_kind.get(dest.as_str()) {
                    for target in entries {
                        if seen.insert(target.view.object_id.as_str()) {
                            targets.push(ReferenceTarget {
                                target_id: target.view.object_id.clone(),
                                path: target.view.path.clone(),
                                short_name: target.view.short_name.clone(),
                                dest: target.view.kind.clone(),
                                definition_id: target.view.definition_id.clone(),
                            });
                        }
                    }
                }
            }
        } else {
            for dest in destinations {
                for def_id in allowed_definitions {
                    if let Some(entries) =
                        self.by_kind_and_def.get(&(dest.as_str(), def_id.as_str()))
                    {
                        for target in entries {
                            if seen.insert(target.view.object_id.as_str()) {
                                targets.push(ReferenceTarget {
                                    target_id: target.view.object_id.clone(),
                                    path: target.view.path.clone(),
                                    short_name: target.view.short_name.clone(),
                                    dest: target.view.kind.clone(),
                                    definition_id: target.view.definition_id.clone(),
                                });
                            }
                        }
                    }
                }
            }
        }
        targets
    }
}

fn created_reference_targets(
    catalog: &crate::definitions::DefinitionCatalog,
    field: &DefinitionDescriptor,
    writable_container_defs: &[(&str, &str)],
) -> Vec<CreatedReferenceTarget> {
    let definitions = catalog.reference_target_definitions(&field.definition_id);
    writable_container_defs
        .iter()
        .filter(|(def_id, dest)| {
            field
                .reference_destinations
                .iter()
                .any(|allowed| allowed == dest)
                && (definitions.is_empty() || definitions.iter().any(|allowed| allowed == def_id))
        })
        .map(|(def_id, dest)| CreatedReferenceTarget {
            definition_id: (*def_id).to_owned(),
            dest: (*dest).to_owned(),
        })
        .collect()
}

fn definition_template_normalized(
    catalog: &crate::definitions::DefinitionCatalog,
    definition: &DefinitionDescriptor,
    writable_container_defs: &[(&str, &str)],
) -> InstanceDefinitionTemplate {
    let children = catalog.children(&definition.definition_id);
    let fields: Vec<_> = children
        .iter()
        .filter(|child| child.kind.is_some())
        .map(|child| {
            let mut field = (*child).clone();
            if catalog.is_published_information(&field.definition_id) {
                field.writable = false;
                field.reason = Some(crate::product_message!(
                    "backend.arxml.projection.published_information"
                ));
            }
            field
        })
        .collect();
    let reference_options = fields
        .iter()
        .filter(|field| field.writable && field.kind == Some(ValueKind::Reference))
        .map(|field| CreationReferenceOption {
            field_definition_id: field.definition_id.clone(),
            // Existing targets live once in `ProjectProjection.reference_targets_by_definition`.
            existing_targets: Vec::new(),
            created_targets: created_reference_targets(catalog, field, writable_container_defs),
        })
        .collect();
    InstanceDefinitionTemplate {
        definition: definition.clone(),
        fields,
        children: children
            .into_iter()
            .filter(|child| {
                child.kind.is_none() && !catalog.is_published_information(&child.definition_id)
            })
            .cloned()
            .collect(),
        reference_options,
    }
}

impl Workspace {
    pub(super) fn rebuild_snapshot(
        &mut self,
        check_replacements: bool,
    ) -> Result<(), crate::message::LocalizedText> {
        #[cfg(feature = "verification-metrics")]
        crate::verification::before(crate::verification::Phase::SnapshotBuild);
        let previous = self.snapshot.clone();
        let mut snapshot = SourceSnapshot::default();
        let mut next_identity = self.next_identity;
        let epoch = &self.epoch;
        let mut allocate = |category: &str| {
            next_identity += 1;
            let mut digest = Sha256::new();
            digest.update(epoch.as_bytes());
            digest.update(category.as_bytes());
            digest.update(next_identity.to_le_bytes());
            hex::encode(digest.finalize())
        };
        let old_objects: HashMap<(&str, &str, &str, usize), &str> = previous
            .objects
            .iter()
            .map(|object| {
                (
                    (
                        object.view.source_id.as_str(),
                        object.view.path.as_str(),
                        object.view.kind.as_str(),
                        object.ordinal,
                    ),
                    object.view.object_id.as_str(),
                )
            })
            .collect();
        let old_fields: HashMap<(&str, &str, &str, usize), &str> = previous
            .fields
            .iter()
            .map(|field| {
                (
                    (
                        field.view.object_id.as_str(),
                        field.view.definition.definition_id.as_str(),
                        field.element.as_str(),
                        field.ordinal,
                    ),
                    field.view.field_id.as_str(),
                )
            })
            .collect();
        let mut catalog_children_cache: HashMap<&str, Vec<&DefinitionDescriptor>> = HashMap::new();
        let mut permitted_child_defs_cache: HashMap<String, HashSet<&str>> = HashMap::new();
        let mut present: HashSet<(usize, &str)> = HashSet::new();
        let semantics = self.projection_semantics();
        // Keep the parsed trees only until this snapshot's schema and
        // definition passes finish. Layered projects select a subset below.
        let mut documents = Vec::with_capacity(self.files.len());
        let mut names = Vec::with_capacity(self.files.len());
        for (source, file) in self.files.iter().enumerate() {
            if !check_replacements && file.text != file.saved && !file.created_in_memory {
                self.ensure_source_writable(source)?;
            }
            #[cfg(feature = "verification-metrics")]
            crate::verification::before(crate::verification::Phase::SourceScan);
            let document = Document::parse(&file.text).map_err(|error| error.to_string())?;
            names.push(crate::xml_paths::NamedPaths::new(&document, |node| {
                child_text(node, "SHORT-NAME")
            }));
            documents.push(document);
        }
        // Resolve against all files, including unselected layers. Replacement
        // diagnostics precede writability and schema errors. The published
        // snapshot retains only findings, never an XML tree.
        (snapshot.unresolved, snapshot.explicit_issues) = self.reference_checks(&documents, &names);
        if check_replacements {
            check_new_unresolved(&previous.unresolved, &snapshot.unresolved)?;
        }
        for (source, file) in self.files.iter().enumerate() {
            let document = &documents[source];
            let short_names = &names[source];
            let input = self.source_input(source);
            let source_lock = self.source_lock(source);
            let layer_only = self.is_layered_project() && source_lock.is_none();
            if check_replacements && file.text != file.saved && !file.created_in_memory {
                self.ensure_source_writable(source)?;
            }
            let path = file.path.display().to_string();
            let source_id = previous
                .sources
                .iter()
                .find(|item| item.path == path)
                .map(|item| item.source_id.clone())
                .unwrap_or_else(|| allocate("source"));
            snapshot.sources.push(SourceProjection {
                source_id: source_id.clone(),
                path,
                readonly: source_lock.is_some(),
                role_hint: input.and_then(|i| i.role_hint.clone()),
                sha256: hex::encode(Sha256::digest(file.text.as_bytes())),
            });
            // Elements are visited in source order. A foreign or SDG subtree
            // stays opaque through its closing tag, including nested AUTOSAR nodes.
            let mut opaque_end = 0;
            for node in document.descendants().filter(Node::is_element) {
                if node.tag_name().namespace() != Some(NS) || node.has_tag_name((NS, "SDG")) {
                    opaque_end = opaque_end.max(node.range().end);
                }
                let opaque = node.range().start < opaque_end;
                if opaque
                    && (!is_product_sd_reference(node)
                        || node.tag_name().namespace() != Some(NS)
                        || node.children().any(|child| !child.is_text()))
                    && let Some(value) = xml::literal_text(node).filter(|value| value.contains('/'))
                {
                    snapshot.opaque_values.push(value);
                }
                for attribute in node.attributes().filter(|attribute| {
                    attribute.value().contains('/')
                        && (opaque
                            || attribute.namespace().is_some_and(|namespace| {
                                namespace != "http://www.w3.org/2001/XMLSchema-instance"
                                    && namespace != "http://www.w3.org/XML/1998/namespace"
                            }))
                }) {
                    snapshot.opaque_values.push(attribute.value().into());
                }
            }
            snapshot.integration_candidate |= document.descendants().any(|node| {
                node.is_element()
                    && node.tag_name().name() == "SYSTEM"
                    && child_text(node, "CATEGORY").as_deref() == Some("ECU_EXTRACT")
            });
            // Ancestors such as ELEMENTS can have thousands of siblings. Index
            // their immutable facts once in O(N) instead of rescanning per object.
            let mut unsafe_ancestors: HashSet<roxmltree::NodeId> = HashSet::new();
            let mut unsafe_descendants: HashSet<roxmltree::NodeId> = HashSet::new();
            let mut unsupported_edition_nodes: HashSet<roxmltree::NodeId> = HashSet::new();
            for node in document.descendants().filter(Node::is_element) {
                let tag = node.tag_name().name();
                if matches!(tag, "VARIATION-POINT" | "SW-SYSCOND" | "INSTANCE-REF")
                    && let Some(parent) = node.parent_element()
                {
                    unsafe_ancestors.insert(parent.id());
                }
                if tag == "ECUC-MODULE-CONFIGURATION-VALUES"
                    && child_text(node, "ECUC-DEF-EDITION")
                        .is_some_and(|edition| edition != "4.10.0")
                {
                    unsupported_edition_nodes.insert(node.id());
                }
                if is_unsafe_descendant_element(node) {
                    for ancestor in node.ancestors() {
                        if !unsafe_descendants.insert(ancestor.id()) {
                            break;
                        }
                    }
                }
            }
            for node in document.descendants().filter(Node::is_element) {
                if let Some(parent) = node.parent_element() {
                    if unsafe_ancestors.contains(&parent.id()) {
                        unsafe_ancestors.insert(node.id());
                    }
                    if unsupported_edition_nodes.contains(&parent.id()) {
                        unsupported_edition_nodes.insert(node.id());
                    }
                }
            }
            let mut node_objects: Vec<Option<usize>> = vec![None; document.descendants().len()];
            let mut origins = HashMap::new();
            let mut object_ordinals: HashMap<(String, String), usize> = HashMap::new();
            for node in document.descendants().filter(|node| {
                node.is_element()
                    && node.tag_name().namespace() == Some(NS)
                    && short_names.is_named(*node)
            }) {
                let path = short_names.path(node).to_owned();
                let kind = node.tag_name().name().to_owned();
                let Some(short_name_node) = node
                    .children()
                    .find(|child| child.is_element() && child.tag_name().name() == "SHORT-NAME")
                else {
                    continue;
                };
                let Some(short_name) = child_text(node, "SHORT-NAME") else {
                    continue;
                };
                let definition_id =
                    definition(node).or_else(|| self.catalog.get(&kind).map(|_| kind.clone()));
                let descriptor = definition_id.as_deref().and_then(|id| self.catalog.get(id));
                let unsupported_edition = unsupported_edition_nodes.contains(&node.id());
                let unsafe_semantics = unsupported_edition
                    || unsafe_ancestors.contains(&node.id())
                    || unsafe_descendants.contains(&node.id())
                    || simple_text_range(short_name_node).is_err();
                let mut writable = !unsafe_semantics
                    && (kind == "AR-PACKAGE" || descriptor.is_some_and(|item| item.writable));
                let mut reason = if unsupported_edition {
                    Some(crate::product_message!(
                        "backend.arxml.projection.unsupported_definition_edition"
                    ))
                } else if unsafe_semantics {
                    Some(crate::product_message!(
                        "backend.arxml.projection.unsafe_variant_or_instance_reference"
                    ))
                } else if writable {
                    None
                } else {
                    descriptor.and_then(|item| item.reason.clone()).or_else(|| {
                        Some(crate::product_message!(
                            "backend.arxml.projection.no_writable_instance_definition"
                        ))
                    })
                };
                let ordinal = object_ordinals
                    .entry((path.clone(), kind.clone()))
                    .or_insert(0);
                let occurrence = *ordinal;
                *ordinal += 1;
                let object_id = old_objects
                    .get(&(source_id.as_str(), path.as_str(), kind.as_str(), occurrence))
                    .map(|id| (*id).to_owned())
                    .unwrap_or_else(|| allocate("object"));
                let parent_id = node
                    .ancestors()
                    .skip(1)
                    .find_map(|ancestor| node_objects[ancestor.id().get_usize()])
                    .map(|index| snapshot.objects[index].view.object_id.clone());
                let index = snapshot.objects.len();
                node_objects[node.id().get_usize()] = Some(index);
                snapshot.paths.entry(path.clone()).or_default().push(index);
                snapshot.object_by_id.insert(object_id.clone(), index);
                let lock = if let Some((lock, message)) = &source_lock {
                    writable = false;
                    reason = Some(message.clone());
                    Some(lock.clone())
                } else if layer_only {
                    writable = false;
                    reason = Some(
                        crate::product_message!("backend.arxml.projection.layer_operation_required","path" => file.path.display().to_string()),
                    );
                    Some(EditLock {
                        reason: LockReason::LayerOperationRequired,
                        editable_hint: Some("project.operations".into()),
                    })
                } else if definition_id
                    .as_deref()
                    .is_some_and(|id| self.catalog.is_published_information(id))
                {
                    writable = false;
                    reason = Some(crate::product_message!(
                        "backend.arxml.projection.published_information"
                    ));
                    Some(EditLock::new(LockReason::PublishedInformation))
                } else if writable {
                    None
                } else {
                    Some(EditLock::new(if unsupported_edition {
                        LockReason::UnsupportedDefinitionEdition
                    } else if unsafe_semantics {
                        LockReason::UnsupportedVariationPoint
                    } else {
                        self.catalog
                            .definition_lock_reason(definition_id.as_deref().unwrap_or_default())
                    }))
                };
                if let Some(origin) = metadata::derived_origin(node, &path) {
                    origins.insert(object_id.clone(), origin);
                }
                snapshot.objects.push(IndexedObject {
                    view: ObjectProjection {
                        lock,
                        object_id,
                        parent_id,
                        source_id: source_id.clone(),
                        path,
                        short_name,
                        kind,
                        definition_id,
                        writable,
                        reason,
                    },
                    source,
                    range: node.range(),
                    name_range: simple_text_range(short_name_node)
                        .unwrap_or_else(|_| short_name_node.range()),
                    unsafe_semantics,
                    ordinal: occurrence,
                });
            }
            let mut ordinals: HashMap<(usize, String, &str), usize> = HashMap::new();
            for node in document
                .descendants()
                .filter(|node| node.is_element() && node.tag_name().namespace() == Some(NS))
            {
                let element = node.tag_name().name();
                let is_parameter = matches!(
                    element,
                    "ECUC-NUMERICAL-PARAM-VALUE"
                        | "ECUC-TEXTUAL-PARAM-VALUE"
                        | "ECUC-REFERENCE-VALUE"
                );
                let product_reference = is_product_sd_reference(node);
                let is_reference = ((element.ends_with("-REF") || element.ends_with("-TREF"))
                    && !matches!(
                        element,
                        "DEFINITION-REF"
                            | "VALUE-REF"
                            | "P-PORT-IN-COMPOSITION-INSTANCE-REF"
                            | "R-PORT-IN-COMPOSITION-INSTANCE-REF"
                    ))
                    || product_reference;
                let is_scalar = !matches!(element, "SHORT-NAME" | "DEFINITION-REF" | "VALUE-REF")
                    && node.text().is_some()
                    && !node.children().any(|child| child.is_element());
                if element == "VALUE"
                    && node
                        .parent_element()
                        .is_some_and(|parent| parent.tag_name().name().starts_with("ECUC-"))
                {
                    continue;
                }
                if !is_parameter && !is_reference && !is_scalar {
                    continue;
                }
                let Some(object_index) = node
                    .ancestors()
                    .skip(1)
                    .find_map(|ancestor| node_objects[ancestor.id().get_usize()])
                else {
                    continue;
                };
                let object = &snapshot.objects[object_index];
                let object_id = &object.view.object_id;
                let definition_id = if is_parameter {
                    definition(node).unwrap_or_default()
                } else {
                    format!(
                        "{}#{}{element}{}",
                        object.view.kind,
                        if object.view.kind == "DELEGATION-SW-CONNECTOR"
                            && element != "OUTER-PORT-REF"
                        {
                            node.parent_element()
                                .map(|parent| {
                                    format!("INNER-PORT-IREF/{}/", parent.tag_name().name())
                                })
                                .unwrap_or_default()
                        } else if object.view.kind == "ASSEMBLY-SW-CONNECTOR" {
                            node.parent_element()
                                .map(|parent| format!("{}/", parent.tag_name().name()))
                                .unwrap_or_default()
                        } else {
                            String::new()
                        },
                        node.attribute("GID").unwrap_or("")
                    )
                };
                let value_node = if is_parameter {
                    node.children().find(|child| {
                        child.is_element()
                            && matches!(child.tag_name().name(), "VALUE" | "VALUE-REF")
                    })
                } else {
                    Some(node)
                };
                let known = self.catalog.get(&definition_id);
                if let Some(field) = known {
                    present.insert((object_index, field.definition_id.as_str()));
                }
                let mut descriptor = known.cloned().unwrap_or_else(|| {
                    readonly_definition(
                        definition_id.clone(),
                        element,
                        crate::product_message!(
                            "backend.arxml.projection.unknown_definition_or_source_field"
                        ),
                    )
                });
                let permitted_owner = !is_parameter
                    || object.view.definition_id.as_deref().is_some_and(|id| {
                        if let Some(allowed) = permitted_child_defs_cache.get(id) {
                            allowed.contains(descriptor.definition_id.as_str())
                        } else {
                            let allowed: HashSet<&str> = self
                                .catalog
                                .children(id)
                                .into_iter()
                                .map(|child| child.definition_id.as_str())
                                .collect();
                            let hit = allowed.contains(descriptor.definition_id.as_str());
                            permitted_child_defs_cache.insert(id.to_owned(), allowed);
                            hit
                        }
                    });
                let foreign_context = node
                    .ancestors()
                    .skip(1)
                    .take_while(|ancestor| node_objects[ancestor.id().get_usize()].is_none())
                    .any(|ancestor| {
                        ancestor.is_element() && ancestor.tag_name().namespace() != Some(NS)
                    });
                let unsafe_context = !permitted_owner
                    || foreign_context
                    || value_node
                        .is_none_or(|value| value.children().any(|child| !child.is_text()));
                if !object.view.writable || unsafe_context {
                    descriptor.writable = false;
                    descriptor.reason = Some(crate::product_message!(
                        "backend.arxml.projection.unsafe_field_context"
                    ));
                }
                let reference = (element == "ECUC-REFERENCE-VALUE" || is_reference).then(|| {
                    value_node
                        .map(|value| ReferenceState::Explicit {
                            raw_path: super::xml::literal_text(value).unwrap_or_default(),
                            dest: value
                                .attribute("DEST")
                                .unwrap_or(if product_reference {
                                    "product-reference"
                                } else {
                                    ""
                                })
                                .into(),
                            target: None,
                        })
                        .unwrap_or(ReferenceState::Absent)
                });
                let current = if reference.is_some() {
                    ValueState::Absent
                } else {
                    value_node
                        .map(|value| ValueState::Explicit {
                            value: TypedValue {
                                kind: descriptor.kind.unwrap_or(ValueKind::String),
                                lexeme: super::xml::literal_text(value).unwrap_or_default(),
                            },
                        })
                        .unwrap_or(ValueState::Absent)
                };
                let key = (object_index, definition_id.clone(), element);
                let slot = ordinals.entry(key).or_default();
                let ordinal = *slot;
                *slot += 1;
                let field_id = old_fields
                    .get(&(object_id.as_str(), definition_id.as_str(), element, ordinal))
                    .map(|id| (*id).to_owned())
                    .unwrap_or_else(|| allocate("field"));
                snapshot
                    .field_by_id
                    .insert(field_id.clone(), snapshot.fields.len());
                snapshot.fields.push(IndexedField {
                    view: FieldDescriptor {
                        lock: (unsafe_context && known.is_some())
                            .then(|| EditLock::new(LockReason::UnsafeXmlContext)),
                        provenance: if known.is_none()
                            || element == "SD"
                                && node.ancestors().any(|n| {
                                    n.has_tag_name((NS, "ADMIN-DATA"))
                                        || n.has_tag_name((NS, "SDG"))
                                }) {
                            ValueProvenance::Unconfirmed
                        } else {
                            origins
                                .get(object_id)
                                .cloned()
                                .unwrap_or(ValueProvenance::UserExplicit)
                        },
                        linked_edit: None,
                        field_id,
                        object_id: object_id.clone(),
                        definition: descriptor,
                        current,
                        reference,
                    },
                    source,
                    entry_range: Some(node.range()),
                    value_range: value_node.and_then(|value| simple_text_range(value).ok()),
                    element: element.into(),
                    ordinal,
                });
            }
        }
        drop(names);
        // ARPackage is an open set: different sources may own fragments of one
        // package. Explicit source/object identity makes child creation local;
        // rename/remove still reject an ambiguous package path independently.
        // Duplicate element identities remain unsafe for edits and references.
        for indices in snapshot.paths.values().filter(|indices| indices.len() != 1) {
            let split_package = indices
                .iter()
                .all(|index| snapshot.objects[*index].view.kind == "AR-PACKAGE")
                && indices
                    .iter()
                    .map(|index| snapshot.objects[*index].source)
                    .collect::<BTreeSet<_>>()
                    .len()
                    == indices.len();
            if split_package {
                continue;
            }
            for index in indices {
                let object = &mut snapshot.objects[*index];
                object.unsafe_semantics = true;
                if snapshot.sources[object.source].readonly {
                    continue;
                }
                object.view.lock = Some(EditLock::new(LockReason::DuplicateObjectPath));
                object.view.writable = false;
                object.view.reason = Some(crate::product_message!(
                    "backend.arxml.changes.ambiguous_instance_path_cannot_rename"
                ));
            }
        }
        for field in &mut snapshot.fields {
            if snapshot.objects[snapshot.object_by_id[&field.view.object_id]].unsafe_semantics {
                field.view.definition.writable = false;
                field.view.definition.reason = Some(crate::product_message!(
                    "backend.arxml.projection.unsafe_field_context"
                ));
            }
        }
        // Descriptors for absent fields carry default provenance without materializing XML.
        for (object_index, object) in snapshot.objects.iter().enumerate() {
            let Some(definition_id) = object.view.definition_id.as_deref() else {
                continue;
            };
            let field_defs = catalog_children_cache
                .entry(definition_id)
                .or_insert_with(|| {
                    self.catalog
                        .children(definition_id)
                        .into_iter()
                        .filter(|item| item.kind.is_some())
                        .collect()
                });
            // INNER-PORT-IREF is an XSD choice. A selected branch excludes the other one.
            let inner_branch = if definition_id == "DELEGATION-SW-CONNECTOR" {
                field_defs.iter().find_map(|field| {
                    let (branch, _) = field.element_kind.rsplit_once('/')?;
                    present
                        .contains(&(object_index, field.definition_id.as_str()))
                        .then_some(branch)
                })
            } else {
                None
            };
            for descriptor in field_defs.iter().copied() {
                if present.contains(&(object_index, descriptor.definition_id.as_str()))
                    || inner_branch.is_some_and(|branch| {
                        descriptor.element_kind.contains('/')
                            && !descriptor.element_kind.starts_with(branch)
                    })
                {
                    continue;
                }
                let mut descriptor = descriptor.clone();
                if object.unsafe_semantics {
                    descriptor.writable = false;
                    descriptor.reason = object.view.reason.clone();
                }
                let Some(kind) = descriptor.kind else {
                    continue;
                };
                let element = if definition_id.starts_with('/') {
                    field_element(kind)
                } else if crate::definitions::standard::direct_field(
                    &object.view.kind,
                    &descriptor.element_kind,
                ) {
                    descriptor.element_kind.as_str()
                } else {
                    continue;
                };
                let field_id = old_fields
                    .get(&(
                        object.view.object_id.as_str(),
                        descriptor.definition_id.as_str(),
                        element,
                        0,
                    ))
                    .map(|id| (*id).to_owned())
                    .unwrap_or_else(|| allocate("field"));
                let element = element.to_owned();
                let reference = (descriptor.kind == Some(ValueKind::Reference))
                    .then_some(ReferenceState::Absent);
                snapshot
                    .field_by_id
                    .insert(field_id.clone(), snapshot.fields.len());
                snapshot.fields.push(IndexedField {
                    view: FieldDescriptor {
                        lock: None,
                        provenance: ValueProvenance::Unconfirmed,
                        linked_edit: None,
                        field_id,
                        object_id: object.view.object_id.clone(),
                        definition: descriptor,
                        current: ValueState::Absent,
                        reference,
                    },
                    source: object.source,
                    entry_range: None,
                    value_range: None,
                    element,
                    ordinal: 0,
                });
            }
        }
        for field in &mut snapshot.fields {
            let Some(ReferenceState::Explicit {
                raw_path,
                dest,
                target,
            }) = &mut field.view.reference
            else {
                continue;
            };
            if dest == "product-reference"
                && let Some(indices) = snapshot
                    .paths
                    .get(raw_path)
                    .filter(|indices| indices.len() == 1)
            {
                *dest = snapshot.objects[indices[0]].view.kind.clone();
            }
            let matches = snapshot
                .paths
                .get(raw_path)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let target_id = if matches.len() == 1 && snapshot.objects[matches[0]].view.kind == *dest
            {
                Some(snapshot.objects[matches[0]].view.object_id.clone())
            } else {
                None
            };
            *target = target_id
                .clone()
                .map(|object_id| ObjectRef::Existing { object_id });
            snapshot.references.push(ReferenceEdge {
                object_id: field.view.object_id.clone(),
                field_id: field.view.field_id.clone(),
                raw_path: raw_path.clone(),
                dest: dest.clone(),
                target_id: target_id.clone(),
                reason: target_id.is_none().then(|| {
                    crate::product_message!("backend.arxml.projection.unresolved_reference_path")
                }),
            });
        }
        let layered = self
            .project
            .as_ref()
            .and_then(|project| Some((project.path.parent()?, project.manifest.layers.as_ref()?)));
        let (files, documents): (Vec<_>, Vec<_>) = self
            .files
            .iter()
            .zip(documents)
            .filter(|(file, _)| {
                layered.is_none_or(|(root, layers)| {
                    file.path.strip_prefix(root).is_ok_and(|path| {
                        layers.member_is_selected(&path.to_string_lossy().replace('\\', "/"))
                    })
                })
            })
            .map(|(file, doc)| ((file.path.as_path(), file.text.as_str()), doc))
            .unzip();
        if layered.is_some() {
            for file in &self.files {
                crate::rules::check_source(&file.path, &file.text)?;
            }
        }
        let safety = ScopeValidation {
            scope: ValidationScope::SourceSafety,
            status: ValidationStatus::Passed,
            coverage: vec![RuleCoverage {
                rule_id: "source-safety".into(),
                scope: ValidationScope::SourceSafety,
                subjects: Vec::new(),
                supported: true,
                reason: None,
            }],
            diagnostics: Vec::new(),
        };
        match crate::rules::validate_native_with_documents(&files, &documents) {
            Ok(native) => {
                let (definition, composition) =
                    self.catalog.validate_parsed_documents(&files, &documents)?;
                snapshot.validation = vec![safety, native, definition];
                snapshot.composition = composition;
            }
            Err(message) => {
                snapshot.rule_fault = Some(message.clone());
                let diagnostic = ConfigurationDiagnostic {
                    diagnostic_id: None,
                    remediations: Vec::new(),
                    scope: ValidationScope::Schema,
                    rule_id: "builtin.inventory".into(),
                    severity: Severity::Error,
                    code: "BUILTIN_RULES".into(),
                    message,
                    remedy: crate::product_message!(
                        "backend.arxml.projection.repair_product_inventory"
                    ),
                    file: None,
                    path: None,
                    source_id: None,
                    object_id: None,
                    field_id: None,
                    witness: None,
                };
                snapshot.validation = vec![
                    safety,
                    ScopeValidation {
                        scope: ValidationScope::Schema,
                        status: ValidationStatus::NotRun,
                        coverage: Vec::new(),
                        diagnostics: vec![diagnostic],
                    },
                    ScopeValidation {
                        scope: ValidationScope::Definition,
                        status: ValidationStatus::NotRun,
                        coverage: Vec::new(),
                        diagnostics: Vec::new(),
                    },
                ];
                for object in &mut snapshot.objects {
                    object.view.lock = Some(EditLock::new(LockReason::RuleInventoryFault));
                    object.view.writable = false;
                    object.view.reason = Some(crate::product_message!(
                        "backend.arxml.projection.product_inventory_unavailable"
                    ));
                }
                for field in &mut snapshot.fields {
                    field.view.definition.writable = false;
                    field.view.definition.reason = Some(crate::product_message!(
                        "backend.arxml.projection.product_inventory_unavailable"
                    ));
                }
            }
        }
        if let Some(project) = &self.project
            && let Some(scope) = snapshot
                .validation
                .iter_mut()
                .find(|scope| scope.scope == ValidationScope::Definition)
        {
            scope
                .diagnostics
                .extend(project.extension_diagnostics.clone());
            if scope
                .diagnostics
                .iter()
                .any(|issue| matches!(issue.severity, Severity::Error))
            {
                scope.status = ValidationStatus::Failed;
            }
        }
        // Every built-in integration candidate plans on the mainline.
        snapshot.profile = if snapshot.integration_candidate {
            crate::integration::PROFILE.into()
        } else {
            "unrecognized".into()
        };
        let mut target_diagnostics = Vec::new();
        for scope in &mut snapshot.validation {
            let mut retained = Vec::new();
            for diagnostic in std::mem::take(&mut scope.diagnostics) {
                if diagnostic.scope == ValidationScope::TargetGeneration {
                    target_diagnostics.push(diagnostic);
                } else {
                    retained.push(diagnostic);
                }
            }
            scope.diagnostics = retained;
            if scope.scope == ValidationScope::Definition {
                scope.status = if snapshot.rule_fault.is_some() {
                    ValidationStatus::NotRun
                } else if scope
                    .diagnostics
                    .iter()
                    .any(|issue| matches!(issue.severity, Severity::Error))
                {
                    ValidationStatus::Failed
                } else if scope.coverage.iter().any(|rule| !rule.supported) {
                    ValidationStatus::Unsupported
                } else {
                    ValidationStatus::Passed
                };
            }
        }
        snapshot.validation.push(ScopeValidation {
            scope: ValidationScope::TargetGeneration,
            status: if snapshot.rule_fault.is_some() {
                ValidationStatus::NotRun
            } else if target_diagnostics
                .iter()
                .any(|issue| matches!(issue.severity, Severity::Error))
            {
                ValidationStatus::Failed
            } else {
                ValidationStatus::NotRun
            },
            coverage: Vec::new(),
            diagnostics: target_diagnostics,
        });
        self.annotate_fields(&mut snapshot, semantics.as_ref());
        let bind_index = std::cell::LazyCell::new(|| {
            DiagnosticBindIndex::build(
                &snapshot.sources,
                &snapshot.objects,
                &snapshot.fields,
                &snapshot.paths,
            )
        });
        for scope in &mut snapshot.validation {
            for diagnostic in &mut scope.diagnostics {
                bind_diagnostic(diagnostic, &bind_index, &snapshot.objects, &snapshot.fields);
            }
        }
        let accepted = self.catalog.accepted_extensions();
        if !accepted.is_empty() {
            let owners: BTreeMap<_, _> = self
                .catalog
                .definitions()
                .map(|definition| {
                    (
                        definition.definition_id.as_str(),
                        self.catalog
                            .required_extensions(std::slice::from_ref(&definition.definition_id)),
                    )
                })
                .collect();
            let mut consumers: BTreeMap<&str, BTreeSet<String>> = BTreeMap::new();
            for (definition, object_id) in snapshot
                .objects
                .iter()
                .filter_map(|object| {
                    object
                        .view
                        .definition_id
                        .as_deref()
                        .map(|definition| (definition, &object.view.object_id))
                })
                .chain(snapshot.fields.iter().map(|field| {
                    (
                        field.view.definition.definition_id.as_str(),
                        &field.view.object_id,
                    )
                }))
            {
                if let Some(identities) = owners.get(definition) {
                    for identity in identities {
                        consumers
                            .entry(&identity.catalog_id)
                            .or_default()
                            .insert(object_id.clone());
                    }
                }
            }
            for identity in accepted {
                let available = owners
                    .values()
                    .any(|identities| identities.contains(&identity));
                let owned = consumers
                    .remove(identity.catalog_id.as_str())
                    .unwrap_or_default();
                snapshot
                    .extension_definitions
                    .push(ExtensionDefinitionView {
                        identity,
                        source: None,
                        consumers: owned.into_iter().collect(),
                        available,
                        reason: (!available).then(|| {
                            crate::product_message!(
                                "backend.arxml.projection.extension_metadata_unavailable"
                            )
                        }),
                    });
            }
        }
        snapshot.definition_fingerprint = self
            .catalog
            .fingerprint(&crate::rules::trusted_rule_set_identity());
        self.next_identity = next_identity;
        self.snapshot = Arc::new(snapshot);
        Ok(())
    }

    pub fn source_text(&self, source_id: &str) -> Result<String, crate::message::LocalizedText> {
        let source = self
            .snapshot
            .sources
            .iter()
            .position(|source| source.source_id == source_id)
            .ok_or_else(|| {
                crate::product_message!("backend.arxml.projection.source_outside_workspace_epoch")
            })?;
        Ok(self.files[source].text.clone())
    }

    pub(crate) fn report_objects(&self) -> impl Iterator<Item = &ObjectProjection> {
        self.snapshot.objects.iter().map(|item| &item.view)
    }

    pub(crate) fn report_fields(&self) -> impl Iterator<Item = &FieldDescriptor> {
        self.snapshot.fields.iter().map(|item| &item.view)
    }

    pub(crate) fn report_profile(&self) -> (&str, bool) {
        (&self.snapshot.profile, self.snapshot.integration_candidate)
    }

    pub(super) fn projected_groups(&self) -> &LinkedFields {
        self.snapshot.linked_fields.get_or_init(|| {
            let mut fields = HashMap::new();
            if self.snapshot.integration_candidate
                && let Ok(plan) = self
                    .integration_source_snapshot()
                    .and_then(|sources| self.build_workspace_plan(&sources, &self.catalog))
            {
                for group in self.groups_for_plan(&plan) {
                    let group = Arc::new(group);
                    for (id, _) in &group.fields {
                        fields.entry(id.clone()).or_insert_with(|| group.clone());
                    }
                }
            }
            fields
        })
    }

    pub fn project_projection(
        &self,
        input_fingerprint: &str,
    ) -> Result<ProjectProjection, crate::message::LocalizedText> {
        let identity = crate::rules::rule_set_identity()
            .unwrap_or_else(|_| crate::rules::trusted_rule_set_identity());
        let group_by_field = self.projected_groups();
        let target_index = TargetIndex::build(&self.snapshot);
        let mut reference_targets_by_definition: BTreeMap<String, Vec<ReferenceTarget>> =
            BTreeMap::new();
        // Resolve valid target objects once per writable reference definition (O(objects)),
        // avoiding the O(fields * targets) Cartesian blowup on large projects.
        let mut seen_ref_defs: HashSet<&str> = HashSet::new();
        for field in self.snapshot.fields.iter().filter(|field| {
            field.view.definition.writable
                && field.view.definition.kind == Some(ValueKind::Reference)
        }) {
            let def_id = field.view.definition.definition_id.as_str();
            if seen_ref_defs.insert(def_id) {
                let allowed_defs = self.catalog.reference_target_definitions(def_id);
                let targets = target_index
                    .resolve(&field.view.definition.reference_destinations, allowed_defs);
                if !targets.is_empty() {
                    reference_targets_by_definition.insert(def_id.to_owned(), targets);
                }
            }
        }
        for definition in self
            .catalog
            .definitions()
            .filter(|def| def.writable && def.kind == Some(ValueKind::Reference))
        {
            let def_id = definition.definition_id.as_str();
            if seen_ref_defs.insert(def_id) {
                let allowed_defs = self.catalog.reference_target_definitions(def_id);
                let targets =
                    target_index.resolve(&definition.reference_destinations, allowed_defs);
                if !targets.is_empty() {
                    reference_targets_by_definition.insert(def_id.to_owned(), targets);
                }
            }
        }
        let writable_container_defs: Vec<(&str, &str)> = self
            .catalog
            .definitions()
            .filter(|definition| {
                definition.writable
                    && definition.kind.is_none()
                    && !self
                        .catalog
                        .is_published_information(&definition.definition_id)
            })
            .map(|definition| {
                let dest = if !definition.definition_id.starts_with('/') {
                    definition.element_kind.as_str()
                } else if definition.element_kind == "ECUC-MODULE-DEF" {
                    "ECUC-MODULE-CONFIGURATION-VALUES"
                } else {
                    "ECUC-CONTAINER-VALUE"
                };
                (definition.definition_id.as_str(), dest)
            })
            .collect();
        let definition_templates: BTreeMap<String, InstanceDefinitionTemplate> = self
            .catalog
            .definitions()
            .filter(|definition| {
                definition.kind.is_none()
                    && definition.writable
                    && !self
                        .catalog
                        .is_published_information(&definition.definition_id)
            })
            .map(|definition| {
                (
                    definition.definition_id.clone(),
                    definition_template_normalized(
                        &self.catalog,
                        definition,
                        &writable_container_defs,
                    ),
                )
            })
            .collect();
        let package_child_defs: Vec<String> = self
            .catalog
            .definitions()
            .filter(|definition| {
                definition.kind.is_none()
                    && definition.writable
                    && (definition.element_kind == "ECUC-MODULE-DEF"
                        || crate::definitions::standard::parent_kind(&definition.definition_id)
                            == Some("AR-PACKAGE"))
            })
            .map(|definition| definition.definition_id.clone())
            .collect();
        let mut children_by_def_cache: HashMap<&str, Vec<String>> = HashMap::new();
        let mut parent_instance_definitions: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for parent in self
            .snapshot
            .objects
            .iter()
            .filter(|parent| parent.view.writable)
        {
            let allowed = if parent.view.kind == "AR-PACKAGE" {
                package_child_defs.clone()
            } else if let Some(id) = parent.view.definition_id.as_deref() {
                children_by_def_cache
                    .entry(id)
                    .or_insert_with(|| {
                        self.catalog
                            .children(id)
                            .into_iter()
                            .filter(|definition| {
                                definition.kind.is_none()
                                    && definition.writable
                                    && definition_templates.contains_key(&definition.definition_id)
                            })
                            .map(|definition| definition.definition_id.clone())
                            .collect()
                    })
                    .clone()
            } else {
                Vec::new()
            };
            if !allowed.is_empty() {
                parent_instance_definitions.insert(parent.view.object_id.clone(), allowed);
            }
        }
        let validation = self.validation_with_fixes()?;
        Ok(ProjectProjection {
            workspace_epoch: self.epoch.clone(),
            input_fingerprint: input_fingerprint.into(),
            definition_fingerprint: self.snapshot.definition_fingerprint.clone(),
            release: identity.release.clone(),
            rule_set_identity: identity,
            profile: self.snapshot.profile.clone(),
            sources: self.snapshot.sources.clone(),
            project_path: self
                .project
                .as_ref()
                .map(|project| project.path.display().to_string()),
            objects: self
                .snapshot
                .objects
                .iter()
                .map(|object| object.view.clone())
                .collect(),
            fields: self
                .snapshot
                .fields
                .iter()
                .map(|field| {
                    let mut view = field.view.clone();
                    if view.provenance == ValueProvenance::UserExplicit
                        && let Some(group) = group_by_field.get(view.field_id.as_str())
                    {
                        view.provenance = ValueProvenance::Derived {
                            source_kind: DerivedSourceKind::LinkedGroup,
                            source_ref: group.id.clone(),
                        };
                    }
                    if view.definition.writable
                        && view.definition.kind.is_some()
                        && let Some(group) = group_by_field.get(view.field_id.as_str())
                    {
                        if group.fields.iter().any(|(id, _)| {
                            self.snapshot.sources
                                [self.snapshot.fields[self.snapshot.field_by_id[id]].source]
                                .readonly
                        }) {
                            return view;
                        }
                        view.linked_edit = Some(LinkedEdit {
                            kind: group.kind.clone(),
                            group_id: group.id.clone(),
                            operation: "set-value".into(),
                            locations: group
                                .fields
                                .iter()
                                .filter(|(id, _)| id != &view.field_id)
                                .map(|(id, _)| {
                                    let other =
                                        &self.snapshot.fields[self.snapshot.field_by_id[id]];
                                    let owner = &self.snapshot.objects
                                        [self.snapshot.object_by_id[&other.view.object_id]];
                                    format!(
                                        "{} · {}",
                                        owner.view.short_name,
                                        other
                                            .view
                                            .definition
                                            .definition_id
                                            .rsplit(['/', '#'])
                                            .next()
                                            .unwrap_or(&other.element)
                                    )
                                })
                                .collect(),
                        });
                    }
                    view
                })
                .collect(),
            references: self.snapshot.references.clone(),
            reference_candidates: Vec::new(),
            reference_targets_by_definition,
            instance_definitions: Vec::new(),
            definition_templates,
            parent_instance_definitions,
            extension_definitions: self.snapshot.extension_definitions.clone(),
            diagnostics: validation
                .iter()
                .flat_map(|scope| scope.diagnostics.clone())
                .collect(),
            validation,
            capabilities: vec![
                ActionCapability {
                    action: "prepare-change".into(),
                    available: self.snapshot.rule_fault.is_none(),
                    reason: self.snapshot.rule_fault.clone(),
                },
                ActionCapability {
                    action: "save".into(),
                    available: self.snapshot.rule_fault.is_none()
                        && !self.snapshot.validation.iter().any(|scope| {
                            scope.scope == ValidationScope::Schema
                                && scope
                                    .diagnostics
                                    .iter()
                                    .any(|issue| matches!(issue.severity, Severity::Error))
                        }),
                    reason: self.snapshot.rule_fault.clone(),
                },
                ActionCapability {
                    action: "source-text".into(),
                    available: true,
                    reason: None,
                },
            ],
            accepted_extension_definitions: self.catalog.accepted_extensions(),
            dirty: self.is_dirty(),
            compact: None,
        })
    }

    pub fn input_fingerprint(&self) -> Result<String, crate::message::LocalizedText> {
        self.input_fingerprint_for_project(self.revision, self.project.as_ref())
    }

    pub(super) fn input_fingerprint_for_project(
        &self,
        revision: u64,
        _membership: Option<&super::project::ProjectMembership>,
    ) -> Result<String, crate::message::LocalizedText> {
        crate::rules::rule_set_identity()?;
        Ok(format!("{}:{revision}", self.epoch))
    }

    pub(crate) fn is_dirty(&self) -> bool {
        self.files.iter().any(SourceFile::is_dirty)
            || self
                .project
                .as_ref()
                .is_some_and(|project| project.current != project.saved)
            || (self.project.is_none() && !self.catalog.accepted_extensions().is_empty())
    }
}

pub(super) fn field_element(kind: ValueKind) -> &'static str {
    match kind {
        ValueKind::Integer | ValueKind::Float | ValueKind::Boolean => "ECUC-NUMERICAL-PARAM-VALUE",
        ValueKind::Reference => "ECUC-REFERENCE-VALUE",
        _ => "ECUC-TEXTUAL-PARAM-VALUE",
    }
}

struct DiagnosticBindIndex<'a> {
    source_by_path: HashMap<&'a str, &'a str>,
    source_index_by_id: HashMap<&'a str, usize>,
    objects_by_path: &'a BTreeMap<String, Vec<usize>>,
    field_by_source_range: HashMap<(usize, usize, usize), usize>,
    object_by_source_range: HashMap<(usize, usize, usize), usize>,
    fields_by_object_def: HashMap<(&'a str, &'a str), Vec<usize>>,
}

impl<'a> DiagnosticBindIndex<'a> {
    fn build(
        sources: &'a [SourceProjection],
        objects: &'a [IndexedObject],
        fields: &'a [IndexedField],
        paths: &'a BTreeMap<String, Vec<usize>>,
    ) -> Self {
        let mut source_by_path = HashMap::with_capacity(sources.len());
        let mut source_index_by_id = HashMap::with_capacity(sources.len());
        for (idx, source) in sources.iter().enumerate() {
            source_by_path
                .entry(source.path.as_str())
                .or_insert(source.source_id.as_str());
            source_index_by_id
                .entry(source.source_id.as_str())
                .or_insert(idx);
        }
        let mut object_by_source_range = HashMap::with_capacity(objects.len());
        for (idx, object) in objects.iter().enumerate() {
            object_by_source_range
                .entry((object.source, object.range.start, object.range.end))
                .or_insert(idx);
        }
        let mut field_by_source_range = HashMap::with_capacity(fields.len());
        let mut fields_by_object_def: HashMap<(&'a str, &'a str), Vec<usize>> = HashMap::new();
        for (idx, field) in fields.iter().enumerate() {
            if let Some(range) = &field.entry_range {
                field_by_source_range
                    .entry((field.source, range.start, range.end))
                    .or_insert(idx);
            }
            fields_by_object_def
                .entry((
                    field.view.object_id.as_str(),
                    field.view.definition.definition_id.as_str(),
                ))
                .or_default()
                .push(idx);
        }
        Self {
            source_by_path,
            source_index_by_id,
            objects_by_path: paths,
            field_by_source_range,
            object_by_source_range,
            fields_by_object_def,
        }
    }
}

fn bind_diagnostic(
    diagnostic: &mut ConfigurationDiagnostic,
    index: &DiagnosticBindIndex<'_>,
    objects: &[IndexedObject],
    fields: &[IndexedField],
) {
    diagnostic.source_id = diagnostic
        .file
        .as_deref()
        .and_then(|file| index.source_by_path.get(file))
        .map(|source_id| (*source_id).to_owned());
    let source_idx = diagnostic
        .source_id
        .as_deref()
        .and_then(|id| index.source_index_by_id.get(id).copied());
    if let Some(path) = diagnostic.path.as_deref()
        && let Some(candidates) = index.objects_by_path.get(path)
    {
        let mut matched: Option<usize> = None;
        let mut count = 0usize;
        for &obj_idx in candidates {
            if diagnostic
                .source_id
                .as_deref()
                .is_none_or(|source| source == objects[obj_idx].view.source_id)
            {
                matched = Some(obj_idx);
                count += 1;
                if count > 1 {
                    break;
                }
            }
        }
        if count == 1
            && let Some(obj_idx) = matched
        {
            diagnostic.object_id = Some(objects[obj_idx].view.object_id.clone());
        }
    }
    if let Some(witness) = &mut diagnostic.witness {
        let mut normalized = Vec::with_capacity(witness.subjects.len() + 2);
        for subject in std::mem::take(&mut witness.subjects) {
            if let Some((start, end)) = subject
                .strip_prefix("entry-range:")
                .and_then(|range| range.split_once(':'))
                .and_then(|(start, end)| {
                    Some((start.parse::<usize>().ok()?, end.parse::<usize>().ok()?))
                })
            {
                if let Some(src) = source_idx {
                    if let Some(&field_idx) = index.field_by_source_range.get(&(src, start, end)) {
                        let field = &fields[field_idx];
                        diagnostic.field_id = Some(field.view.field_id.clone());
                        diagnostic.object_id = Some(field.view.object_id.clone());
                        normalized.push(field.view.field_id.clone());
                    } else if let Some(&obj_idx) =
                        index.object_by_source_range.get(&(src, start, end))
                    {
                        let object = &objects[obj_idx];
                        diagnostic.object_id = Some(object.view.object_id.clone());
                        normalized.push(object.view.object_id.clone());
                    }
                }
                continue;
            }
            if let Some(matches) = index.objects_by_path.get(&subject)
                && matches.len() == 1
            {
                normalized.push(objects[matches[0]].view.object_id.clone());
            } else {
                normalized.push(subject);
            }
        }
        witness.subjects = normalized;
        if let Some(object) = &diagnostic.object_id {
            witness.subjects.push(object.clone());
            let definition = match &witness.constraint {
                crate::message::LocalizedText::Raw(constraint) => {
                    serde_json::from_str::<DefinitionDescriptor>(constraint).ok()
                }
                _ => None,
            };
            if diagnostic.field_id.is_none()
                && let Some(definition) = definition
            {
                let matching = index
                    .fields_by_object_def
                    .get(&(object.as_str(), definition.definition_id.as_str()))
                    .map(Vec::as_slice)
                    .unwrap_or(&[]);
                if matching.len() == 1 {
                    let field_id = &fields[matching[0]].view.field_id;
                    diagnostic.field_id = Some(field_id.clone());
                    witness.subjects.push(field_id.clone());
                } else {
                    // Ambiguous provenance must not let an identical old error move
                    // to another entry. Exact range markers above avoid this branch.
                    for &field_idx in matching {
                        witness
                            .subjects
                            .push(fields[field_idx].view.field_id.clone());
                    }
                }
            }
        } else if let Some(source) = &diagnostic.source_id {
            witness.subjects.push(source.clone());
        }
        witness.subjects.sort();
        witness.subjects.dedup();
    }
}

/// Recognizes workbench product `<SD GID="...">` elements inside known product `<SDG>` blocks
/// that carry ARXML target paths (shared across projection, unresolved-reference validation,
/// and DBC delta reference impact scanning).
pub(crate) fn is_product_sd_reference(node: Node<'_, '_>) -> bool {
    node.is_element()
        && node.tag_name().name() == "SD"
        && matches!(
            node.attribute("GID"),
            Some("SystemPduRef" | "ComSignalRef" | "MonitorFrameRef" | "SessionRef")
        )
        && node.parent_element().is_some_and(|parent| {
            parent.tag_name().name() == "SDG"
                && matches!(
                    parent.attribute("GID"),
                    Some(
                        "AutosarWorkbenchGlobalPduV1"
                            | "AutosarWorkbenchDiagnostic"
                            | "AutosarWorkbenchDtc"
                            | "AutosarWorkbenchHostRestoreDidV1"
                    )
                )
        })
}
