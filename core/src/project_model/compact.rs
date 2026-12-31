#[cfg(test)]
use super::{DefinitionDescriptor, FieldDescriptor, ObjectProjection};
use super::{
    EditLock, LinkedEdit, ObjectRef, ProjectProjection, ReferenceEdge, ReferenceState,
    ReferenceTarget, TypedValue, ValueKind, ValueProvenance, ValueState,
};
use crate::message::LocalizedText;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

fn is_false(value: &bool) -> bool {
    !*value
}

fn is_zero_u32(value: &u32) -> bool {
    *value == 0
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompactFieldDefinition {
    /// Index into `CompactProjectionPayload.definition_ids`.
    pub d: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub desc: Option<LocalizedText>,
    /// Index into `CompactProjectionPayload.kinds` (`element_kind`).
    pub ek: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub k: Option<ValueKind>,
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub lo: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hi: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub u: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub e: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dv: Option<TypedValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dorg: Option<String>,
    /// Indices into `CompactProjectionPayload.kinds` (`reference_destinations`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rd: Vec<u32>,
    /// True when `writable == false` (omitted when writable).
    #[serde(default, skip_serializing_if = "is_false")]
    pub ro: bool,
    /// Index into `CompactProjectionPayload.reasons`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompactObject {
    pub i: String,
    /// Parent index into `CompactProjectionPayload.objects`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub p: Option<u32>,
    /// Source index into `ProjectProjection.sources` (only omitted if source missing).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub s: Option<u32>,
    /// Fallback `source_id` when not present in `ProjectProjection.sources`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sid: Option<String>,
    /// `short_name`.
    pub n: String,
    /// Explicit `path` when it differs from `{parent.path}/{short_name}` (or `/{short_name}` for roots).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pa: Option<String>,
    /// Index into `CompactProjectionPayload.kinds`.
    pub k: u32,
    /// Index into `CompactProjectionPayload.definition_ids`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub d: Option<u32>,
    /// True when `writable == false` (omitted when writable).
    #[serde(default, skip_serializing_if = "is_false")]
    pub ro: bool,
    /// Index into `CompactProjectionPayload.reasons`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r: Option<u32>,
    /// Index into `CompactProjectionPayload.locks`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ipc-types", specta(skip))]
    pub lk: Option<u32>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompactRefState {
    /// True when `ReferenceState::Absent`.
    #[serde(default, skip_serializing_if = "is_false")]
    pub a: bool,
    /// Target object index into `objects` when `ObjectRef::Existing`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub t: Option<u32>,
    /// Fallback `object_id` when `ObjectRef::Existing` does not appear in `objects`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tid: Option<String>,
    /// Created `change_id` when `ObjectRef::Created`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub c: Option<String>,
    /// Explicit `raw_path` when unresolved or differing from `objects[t].path`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub p: Option<String>,
    /// Explicit `dest` index into `kinds` when unresolved or differing from `objects[t].kind`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub k: Option<u32>,
    /// Matching `ReferenceEdge.reason` index into `reasons`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub er: Option<u32>,
    /// True when this explicit reference has no 1-to-1 reconstructed `ReferenceEdge`.
    #[serde(default, skip_serializing_if = "is_false")]
    pub ne: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompactField {
    pub i: String,
    /// Index into `CompactProjectionPayload.objects`.
    pub o: u32,
    /// Index into `CompactProjectionPayload.field_definitions`.
    pub d: u32,
    /// Explicit value lexeme when `current` is `ValueState::Explicit`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v: Option<String>,
    /// Explicit value kind ONLY when it differs from `field_definitions[d].k`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vk: Option<ValueKind>,
    /// Reference state when `field.reference.is_some()`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r: Option<CompactRefState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub l: Option<LinkedEdit>,
    /// Non-default provenance (omitted when `ValueProvenance::UserExplicit`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ipc-types", specta(skip))]
    pub pv: Option<ValueProvenance>,
    /// Index into `CompactProjectionPayload.locks`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ipc-types", specta(skip))]
    pub lk: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompactRefTargetGroup {
    /// Index into `CompactProjectionPayload.definition_ids`.
    pub d: u32,
    /// Indices into `CompactProjectionPayload.objects`.
    pub t: Vec<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompactParentDefs {
    /// Index into `CompactProjectionPayload.objects`.
    pub o: u32,
    /// Indices into `CompactProjectionPayload.definition_ids`.
    pub d: Vec<u32>,
}

/// Lossless compact wire transport for `ProjectProjection`.
///
/// Deduplicates repeated `DefinitionDescriptor`s, interns object/kind/definition IDs into
/// dense integer tables, and reconstructs 1-to-1 `ReferenceEdge`s from field references.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompactProjectionPayload {
    pub kinds: Vec<String>,
    pub definition_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reasons: Vec<LocalizedText>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ipc-types", specta(skip))]
    pub locks: Vec<EditLock>,
    pub field_definitions: Vec<CompactFieldDefinition>,
    pub objects: Vec<CompactObject>,
    pub fields: Vec<CompactField>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extra_references: Vec<ReferenceEdge>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ref_targets: Vec<CompactRefTargetGroup>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub extra_ref_targets: BTreeMap<String, Vec<ReferenceTarget>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub parent_defs: Vec<CompactParentDefs>,
    /// True when `ProjectProjection.definition_templates` was omitted because the client
    /// already cached the catalog templates for `definition_fingerprint`.
    #[serde(default, skip_serializing_if = "is_false")]
    pub definition_templates_omitted: bool,
}

#[derive(Default)]
struct StringInterner {
    values: Vec<String>,
    index: HashMap<String, u32>,
}

impl StringInterner {
    fn intern(&mut self, value: &str) -> u32 {
        if let Some(&idx) = self.index.get(value) {
            return idx;
        }
        let idx = self.values.len() as u32;
        self.values.push(value.to_owned());
        self.index.insert(value.to_owned(), idx);
        idx
    }
}

fn intern_eq<T: PartialEq>(values: &mut Vec<T>, item: T) -> u32 {
    if let Some(pos) = values.iter().position(|existing| existing == &item) {
        return pos as u32;
    }
    let idx = values.len() as u32;
    values.push(item);
    idx
}

type FieldDefBucketKey = (
    u32,
    u32,
    Option<ValueKind>,
    u32,
    Option<u32>,
    bool,
    Option<u32>,
);

impl ProjectProjection {
    /// Compacts `objects`, `fields`, `references`, `reference_targets_by_definition`, and
    /// `parent_instance_definitions` into `self.compact` for fast Tauri IPC transfer.
    ///
    /// When `include_definition_templates` is `false` (client already cached templates for
    /// `self.definition_fingerprint`), `self.definition_templates` is cleared and
    /// `compact.definition_templates_omitted` is set to `true`.
    pub fn into_compact_ipc(mut self, include_definition_templates: bool) -> Self {
        self.compact_for_ipc_in_place(include_definition_templates);
        self
    }

    /// In-place variant of [`Self::into_compact_ipc`].
    pub fn compact_for_ipc_in_place(&mut self, include_definition_templates: bool) {
        if self.compact.is_some() {
            return;
        }
        let mut object_index_by_id: HashMap<&str, u32> = HashMap::with_capacity(self.objects.len());
        for (idx, object) in self.objects.iter().enumerate() {
            object_index_by_id.insert(object.object_id.as_str(), idx as u32);
        }
        // Bail out safely if any field or parent references an object not in `objects`
        // (cannot happen in real projections; guards synthetic unit-test fixtures).
        if !self
            .fields
            .iter()
            .all(|field| object_index_by_id.contains_key(field.object_id.as_str()))
            || !self.objects.iter().all(|object| {
                object
                    .parent_id
                    .as_deref()
                    .is_none_or(|parent_id| object_index_by_id.contains_key(parent_id))
            })
        {
            return;
        }

        let mut source_index_by_id: HashMap<&str, u32> = HashMap::with_capacity(self.sources.len());
        for (idx, source) in self.sources.iter().enumerate() {
            source_index_by_id.insert(source.source_id.as_str(), idx as u32);
        }

        let mut kinds = StringInterner::default();
        let mut definition_ids = StringInterner::default();
        let mut reasons: Vec<LocalizedText> = Vec::new();
        let mut locks: Vec<EditLock> = Vec::new();

        let mut compact_objects = Vec::with_capacity(self.objects.len());
        for (idx, object) in self.objects.iter().enumerate() {
            let parent_idx = object
                .parent_id
                .as_deref()
                .and_then(|pid| object_index_by_id.get(pid).copied());
            let source_idx = source_index_by_id.get(object.source_id.as_str()).copied();
            let can_derive_path = match parent_idx {
                None => {
                    object.path.len() == object.short_name.len() + 1
                        && object.path.starts_with('/')
                        && object.path[1..] == object.short_name
                }
                Some(p_idx) if (p_idx as usize) < idx => {
                    let parent_path = &self.objects[p_idx as usize].path;
                    object.path.len() == parent_path.len() + 1 + object.short_name.len()
                        && object.path.starts_with(parent_path.as_str())
                        && object.path.as_bytes()[parent_path.len()] == b'/'
                        && object.path[parent_path.len() + 1..] == object.short_name
                }
                Some(_) => false,
            };
            compact_objects.push(CompactObject {
                i: object.object_id.clone(),
                p: parent_idx,
                s: source_idx,
                sid: source_idx.is_none().then(|| object.source_id.clone()),
                n: object.short_name.clone(),
                pa: (!can_derive_path).then(|| object.path.clone()),
                k: kinds.intern(&object.kind),
                d: object
                    .definition_id
                    .as_deref()
                    .map(|def| definition_ids.intern(def)),
                ro: !object.writable,
                r: object
                    .reason
                    .clone()
                    .map(|reason| intern_eq(&mut reasons, reason)),
                lk: object.lock.clone().map(|lock| intern_eq(&mut locks, lock)),
            });
        }

        let mut field_definitions: Vec<CompactFieldDefinition> = Vec::new();
        let mut field_def_buckets: HashMap<FieldDefBucketKey, Vec<u32>> = HashMap::new();
        let mut compact_fields = Vec::with_capacity(self.fields.len());

        let mut ref_cursor = 0usize;
        let mut prefix_in_order = true;

        for field in &self.fields {
            let def = &field.definition;
            let def_id_idx = definition_ids.intern(&def.definition_id);
            let ek_idx = kinds.intern(&def.element_kind);
            let reason_idx = def
                .reason
                .clone()
                .map(|reason| intern_eq(&mut reasons, reason));
            let rd: Vec<u32> = def
                .reference_destinations
                .iter()
                .map(|dest| kinds.intern(dest))
                .collect();
            let candidate = CompactFieldDefinition {
                d: def_id_idx,
                desc: def.description.clone(),
                ek: ek_idx,
                k: def.kind,
                lo: def.lower_multiplicity,
                hi: def.upper_multiplicity,
                u: def.unit.clone(),
                min: def.minimum.clone(),
                max: def.maximum.clone(),
                e: def.enumeration.clone(),
                dv: def.default_value.clone(),
                dorg: def.default_origin.clone(),
                rd,
                ro: !def.writable,
                r: reason_idx,
            };
            let bucket_key: FieldDefBucketKey = (
                candidate.d,
                candidate.ek,
                candidate.k,
                candidate.lo,
                candidate.hi,
                candidate.ro,
                candidate.r,
            );
            let field_def_idx = {
                let bucket = field_def_buckets.entry(bucket_key).or_default();
                if let Some(&existing_idx) = bucket
                    .iter()
                    .find(|&&idx| field_definitions[idx as usize] == candidate)
                {
                    existing_idx
                } else {
                    let next_idx = field_definitions.len() as u32;
                    field_definitions.push(candidate);
                    bucket.push(next_idx);
                    next_idx
                }
            };

            let (v, vk) = match &field.current {
                ValueState::Absent => (None, None),
                ValueState::Explicit { value } => {
                    let kind_override = (def.kind != Some(value.kind)).then_some(value.kind);
                    (Some(value.lexeme.clone()), kind_override)
                }
            };

            let r = field.reference.as_ref().map(|reference| match reference {
                ReferenceState::Absent => CompactRefState {
                    a: true,
                    ..Default::default()
                },
                ReferenceState::Explicit {
                    raw_path,
                    dest,
                    target,
                } => {
                    let mut state = CompactRefState::default();
                    let existing_target_id = match target {
                        Some(ObjectRef::Existing { object_id }) => {
                            if let Some(&t_idx) = object_index_by_id.get(object_id.as_str()) {
                                let target_obj = &self.objects[t_idx as usize];
                                state.t = Some(t_idx);
                                if raw_path != &target_obj.path {
                                    state.p = Some(raw_path.clone());
                                }
                                if dest != &target_obj.kind {
                                    state.k = Some(kinds.intern(dest));
                                }
                            } else {
                                state.tid = Some(object_id.clone());
                                state.p = Some(raw_path.clone());
                                state.k = Some(kinds.intern(dest));
                            }
                            Some(object_id.as_str())
                        }
                        Some(ObjectRef::Created { change_id }) => {
                            state.c = Some(change_id.clone());
                            state.p = Some(raw_path.clone());
                            state.k = Some(kinds.intern(dest));
                            None
                        }
                        None => {
                            state.p = Some(raw_path.clone());
                            state.k = Some(kinds.intern(dest));
                            None
                        }
                    };

                    if prefix_in_order
                        && let Some(edge) = self.references.get(ref_cursor)
                        && edge.object_id == field.object_id
                        && edge.field_id == field.field_id
                        && edge.raw_path == *raw_path
                        && edge.dest == *dest
                        && edge.target_id.as_deref() == existing_target_id
                    {
                        state.er = edge
                            .reason
                            .clone()
                            .map(|reason| intern_eq(&mut reasons, reason));
                        ref_cursor += 1;
                    } else {
                        prefix_in_order = false;
                        state.ne = true;
                    }
                    state
                }
            });

            let pv = match &field.provenance {
                ValueProvenance::UserExplicit => None,
                other => Some(other.clone()),
            };
            let lk = field.lock.clone().map(|lock| intern_eq(&mut locks, lock));
            let obj_idx = object_index_by_id[field.object_id.as_str()];

            compact_fields.push(CompactField {
                i: field.field_id.clone(),
                o: obj_idx,
                d: field_def_idx,
                v,
                vk,
                r,
                l: field.linked_edit.clone(),
                pv,
                lk,
            });
        }

        let extra_references = self.references.split_off(ref_cursor);

        let mut ref_targets = Vec::with_capacity(self.reference_targets_by_definition.len());
        let mut extra_ref_targets = BTreeMap::new();
        for (def_id, targets) in &self.reference_targets_by_definition {
            let mut indices = Vec::with_capacity(targets.len());
            let mut all_match = true;
            for target in targets {
                if let Some(&obj_idx) = object_index_by_id.get(target.target_id.as_str()) {
                    let target_obj = &self.objects[obj_idx as usize];
                    if target_obj.object_id == target.target_id
                        && target_obj.path == target.path
                        && target_obj.short_name == target.short_name
                        && target_obj.kind == target.dest
                        && target_obj.definition_id == target.definition_id
                    {
                        indices.push(obj_idx);
                        continue;
                    }
                }
                all_match = false;
                break;
            }
            if all_match {
                ref_targets.push(CompactRefTargetGroup {
                    d: definition_ids.intern(def_id),
                    t: indices,
                });
            } else {
                extra_ref_targets.insert(def_id.clone(), targets.clone());
            }
        }

        let mut parent_defs = Vec::with_capacity(self.parent_instance_definitions.len());
        for (parent_id, def_list) in &self.parent_instance_definitions {
            if let Some(&obj_idx) = object_index_by_id.get(parent_id.as_str()) {
                let defs = def_list
                    .iter()
                    .map(|def_id| definition_ids.intern(def_id))
                    .collect();
                parent_defs.push(CompactParentDefs {
                    o: obj_idx,
                    d: defs,
                });
            }
        }
        let all_parent_defs_compacted = parent_defs.len() == self.parent_instance_definitions.len();

        let definition_templates_omitted = !include_definition_templates;
        if definition_templates_omitted {
            self.definition_templates.clear();
        }
        self.objects.clear();
        self.fields.clear();
        self.references.clear();
        self.reference_targets_by_definition.clear();
        if all_parent_defs_compacted {
            self.parent_instance_definitions.clear();
        } else {
            parent_defs.clear();
        }

        self.compact = Some(CompactProjectionPayload {
            kinds: kinds.values,
            definition_ids: definition_ids.values,
            reasons,
            locks,
            field_definitions,
            objects: compact_objects,
            fields: compact_fields,
            extra_references,
            ref_targets,
            extra_ref_targets,
            parent_defs,
            definition_templates_omitted,
        });
    }

    /// Reconstructs the expanded `ProjectProjection` from `self.compact` (used for lossless
    /// verification and tests).
    #[cfg(test)]
    pub fn from_compact_ipc(mut self) -> Self {
        let Some(compact) = self.compact.take() else {
            return self;
        };
        let mut objects: Vec<ObjectProjection> = Vec::with_capacity(compact.objects.len());
        for obj in &compact.objects {
            let parent_id = obj.p.map(|p| compact.objects[p as usize].i.clone());
            let source_id = obj
                .s
                .map(|s| self.sources[s as usize].source_id.clone())
                .or_else(|| obj.sid.clone())
                .unwrap_or_default();
            let path = match &obj.pa {
                Some(explicit) => explicit.clone(),
                None => match obj.p {
                    None => format!("/{}", obj.n),
                    Some(p) => format!("{}/{}", objects[p as usize].path, obj.n),
                },
            };
            objects.push(ObjectProjection {
                object_id: obj.i.clone(),
                parent_id,
                source_id,
                path,
                short_name: obj.n.clone(),
                kind: compact.kinds[obj.k as usize].clone(),
                definition_id: obj.d.map(|d| compact.definition_ids[d as usize].clone()),
                writable: !obj.ro,
                reason: obj.r.map(|r| compact.reasons[r as usize].clone()),
                lock: obj.lk.map(|lk| compact.locks[lk as usize].clone()),
            });
        }

        let expanded_defs: Vec<DefinitionDescriptor> = compact
            .field_definitions
            .iter()
            .map(|def| DefinitionDescriptor {
                definition_id: compact.definition_ids[def.d as usize].clone(),
                description: def.desc.clone(),
                element_kind: compact.kinds[def.ek as usize].clone(),
                kind: def.k,
                lower_multiplicity: def.lo,
                upper_multiplicity: def.hi,
                unit: def.u.clone(),
                minimum: def.min.clone(),
                maximum: def.max.clone(),
                enumeration: def.e.clone(),
                default_value: def.dv.clone(),
                default_origin: def.dorg.clone(),
                reference_destinations: def
                    .rd
                    .iter()
                    .map(|&idx| compact.kinds[idx as usize].clone())
                    .collect(),
                writable: !def.ro,
                reason: def.r.map(|r| compact.reasons[r as usize].clone()),
            })
            .collect();

        let mut fields = Vec::with_capacity(compact.fields.len());
        let mut references = Vec::new();
        for field in &compact.fields {
            let def = expanded_defs[field.d as usize].clone();
            let object_id = objects[field.o as usize].object_id.clone();
            let current = match &field.v {
                None => ValueState::Absent,
                Some(lexeme) => ValueState::Explicit {
                    value: TypedValue {
                        kind: field.vk.or(def.kind).unwrap_or(ValueKind::String),
                        lexeme: lexeme.clone(),
                    },
                },
            };
            let reference = field.r.as_ref().map(|r| {
                if r.a {
                    ReferenceState::Absent
                } else {
                    let (target, target_id, raw_path, dest) = if let Some(t_idx) = r.t {
                        let target_obj = &objects[t_idx as usize];
                        let raw_path = r.p.clone().unwrap_or_else(|| target_obj.path.clone());
                        let dest =
                            r.k.map(|k| compact.kinds[k as usize].clone())
                                .unwrap_or_else(|| target_obj.kind.clone());
                        (
                            Some(ObjectRef::Existing {
                                object_id: target_obj.object_id.clone(),
                            }),
                            Some(target_obj.object_id.clone()),
                            raw_path,
                            dest,
                        )
                    } else if let Some(tid) = &r.tid {
                        (
                            Some(ObjectRef::Existing {
                                object_id: tid.clone(),
                            }),
                            Some(tid.clone()),
                            r.p.clone().unwrap_or_default(),
                            r.k.map(|k| compact.kinds[k as usize].clone())
                                .unwrap_or_default(),
                        )
                    } else if let Some(cid) = &r.c {
                        (
                            Some(ObjectRef::Created {
                                change_id: cid.clone(),
                            }),
                            None,
                            r.p.clone().unwrap_or_default(),
                            r.k.map(|k| compact.kinds[k as usize].clone())
                                .unwrap_or_default(),
                        )
                    } else {
                        (
                            None,
                            None,
                            r.p.clone().unwrap_or_default(),
                            r.k.map(|k| compact.kinds[k as usize].clone())
                                .unwrap_or_default(),
                        )
                    };
                    if !r.ne {
                        references.push(ReferenceEdge {
                            object_id: object_id.clone(),
                            field_id: field.i.clone(),
                            raw_path: raw_path.clone(),
                            dest: dest.clone(),
                            target_id,
                            reason: r.er.map(|idx| compact.reasons[idx as usize].clone()),
                        });
                    }
                    ReferenceState::Explicit {
                        raw_path,
                        dest,
                        target,
                    }
                }
            });

            fields.push(FieldDescriptor {
                field_id: field.i.clone(),
                object_id,
                definition: def,
                current,
                reference,
                linked_edit: field.l.clone(),
                provenance: field.pv.clone().unwrap_or(ValueProvenance::UserExplicit),
                lock: field.lk.map(|idx| compact.locks[idx as usize].clone()),
            });
        }
        references.extend(compact.extra_references);

        let mut reference_targets_by_definition = compact.extra_ref_targets;
        for group in &compact.ref_targets {
            let def_id = compact.definition_ids[group.d as usize].clone();
            let targets = group
                .t
                .iter()
                .map(|&idx| {
                    let obj = &objects[idx as usize];
                    ReferenceTarget {
                        target_id: obj.object_id.clone(),
                        path: obj.path.clone(),
                        short_name: obj.short_name.clone(),
                        dest: obj.kind.clone(),
                        definition_id: obj.definition_id.clone(),
                    }
                })
                .collect();
            reference_targets_by_definition.insert(def_id, targets);
        }

        if !compact.parent_defs.is_empty() {
            for entry in &compact.parent_defs {
                let parent_id = objects[entry.o as usize].object_id.clone();
                let defs = entry
                    .d
                    .iter()
                    .map(|&idx| compact.definition_ids[idx as usize].clone())
                    .collect();
                self.parent_instance_definitions.insert(parent_id, defs);
            }
        }

        self.objects = objects;
        self.fields = fields;
        self.references = references;
        self.reference_targets_by_definition = reference_targets_by_definition;
        self
    }
}

#[cfg(test)]
mod tests {
    use crate::Workspace;
    use crate::dbc::{DbcChannelInput, DbcProjectCreationRequest};
    use std::fs;

    #[test]
    fn compact_projection_round_trips_losslessly_and_cuts_wire_size() {
        let root = std::env::temp_dir().join(format!(
            "autra-compact-projection-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();

        let mut dbc = String::from("VERSION \"\"\nNS_ :\nBS_:\nBU_: MainEcu Sensor\n");
        for msg in 0..24u32 {
            dbc.push_str(&format!("BO_ {} Msg_{msg}: 8 Sensor\n", 256 + msg));
            for sig in 0..4u32 {
                dbc.push_str(&format!(
                    " SG_ Sig_{msg}_{sig} : {}|16@1+ (0.1,0) [0|6553.5] \"u\" MainEcu\n",
                    sig * 16
                ));
            }
        }
        let dbc_path = root.join("large.dbc");
        fs::write(&dbc_path, dbc).unwrap();

        let project_dir = root.join("Project");
        let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
            directory: project_dir.to_string_lossy().into_owned(),
            name: "CompactEcu".into(),
            ecu_node: "MainEcu".into(),
            channels: vec![DbcChannelInput {
                channel_name: "MainCan".into(),
                path: dbc_path.to_string_lossy().into_owned(),
            }],
            encoding: None,
        })
        .unwrap();
        let workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();
        let fp = workspace.input_fingerprint().unwrap();
        let original = workspace.project_projection(&fp).unwrap();
        let raw_json = serde_json::to_string(&original).unwrap();

        let compact = original.clone().into_compact_ipc(false);
        let compact_json = serde_json::to_string(&compact).unwrap();
        assert!(
            compact_json.len() * 5 < raw_json.len(),
            "expected >5x wire size reduction, got raw={} compact={}",
            raw_json.len(),
            compact_json.len()
        );
        assert!(
            compact
                .compact
                .as_ref()
                .unwrap()
                .extra_references
                .is_empty(),
            "all standard references should reconstruct 1-to-1 from fields"
        );
        assert!(compact.definition_templates.is_empty());

        // Round-trip with definition_templates preserved must match original JSON exactly.
        let compact_full = original.clone().into_compact_ipc(true);
        let wire_bytes = serde_json::to_string(&compact_full).unwrap();
        let decoded: crate::project_model::ProjectProjection =
            serde_json::from_str(&wire_bytes).unwrap();
        let restored = decoded.from_compact_ipc();
        let restored_json = serde_json::to_string(&restored).unwrap();
        assert_eq!(restored_json, raw_json);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn compact_projection_preserves_edge_cases_across_round_trip() {
        use super::super::{
            DefinitionDescriptor, EditLock, FieldDescriptor, InstanceDefinitionTemplate,
            LockReason, ObjectProjection, ObjectRef, ProjectProjection, ReferenceEdge,
            ReferenceState, ReferenceTarget, RuleSetIdentity, SourceProjection, TypedValue,
            ValueKind, ValueProvenance, ValueState,
        };
        use std::collections::BTreeMap;

        let mut ref_targets = BTreeMap::new();
        ref_targets.insert(
            "/Defs/RefA".into(),
            vec![ReferenceTarget {
                target_id: "obj-child".into(),
                path: "/Custom/OverridePath".into(),
                short_name: "Child".into(),
                dest: "ECUC-CONTAINER-VALUE".into(),
                definition_id: Some("/Defs/Child".into()),
            }],
        );
        ref_targets.insert(
            "/Defs/ExtraRef".into(),
            vec![ReferenceTarget {
                target_id: "obj-external".into(),
                path: "/External/Node".into(),
                short_name: "Node".into(),
                dest: "EXTERNAL".into(),
                definition_id: None,
            }],
        );

        let mut parent_defs = BTreeMap::new();
        parent_defs.insert("obj-root".into(), vec!["/Defs/Child".into()]);

        let base_def = DefinitionDescriptor {
            definition_id: "/Defs/Param".into(),
            description: None,
            element_kind: "ECUC-INTEGER-PARAM-DEF".into(),
            kind: Some(ValueKind::Integer),
            lower_multiplicity: 0,
            upper_multiplicity: Some(1),
            unit: Some("ms".into()),
            minimum: Some("0".into()),
            maximum: Some("100".into()),
            enumeration: vec!["A".into(), "B".into()],
            default_value: Some(TypedValue {
                kind: ValueKind::Integer,
                lexeme: "1".into(),
            }),
            default_origin: Some("AUTOSAR_ECUC".into()),
            reference_destinations: vec!["ECUC-CONTAINER-VALUE".into()],
            writable: false,
            reason: Some(crate::LocalizedText::evidence("locked")),
        };

        let mut templates = BTreeMap::new();
        templates.insert(
            "/Defs/Child".into(),
            InstanceDefinitionTemplate {
                definition: base_def.clone(),
                fields: Vec::new(),
                children: Vec::new(),
                reference_options: Vec::new(),
            },
        );

        let original = ProjectProjection {
            workspace_epoch: "epoch-1".into(),
            input_fingerprint: "fp-edge".into(),
            rule_set_identity: RuleSetIdentity {
                release: "R24-11".into(),
                rules_version: "1".into(),
                sha256: "sha-rules".into(),
            },
            definition_fingerprint: "def-edge".into(),
            release: "R24-11".into(),
            profile: "default".into(),
            project_path: None,
            dirty: false,
            sources: vec![SourceProjection {
                source_id: "src-0".into(),
                path: "a.arxml".into(),
                readonly: false,
                sha256: "abc".into(),
                role_hint: None,
            }],
            objects: vec![
                ObjectProjection {
                    object_id: "obj-root".into(),
                    parent_id: None,
                    source_id: "src-0".into(),
                    path: "/Root".into(),
                    short_name: "Root".into(),
                    kind: "AR-PACKAGE".into(),
                    definition_id: None,
                    writable: true,
                    reason: None,
                    lock: None,
                },
                ObjectProjection {
                    object_id: "obj-child".into(),
                    parent_id: Some("obj-root".into()),
                    source_id: "src-missing".into(),
                    path: "/Custom/OverridePath".into(),
                    short_name: "Child".into(),
                    kind: "ECUC-CONTAINER-VALUE".into(),
                    definition_id: Some("/Defs/Child".into()),
                    writable: false,
                    reason: Some(crate::LocalizedText::evidence("ro")),
                    lock: Some(EditLock {
                        reason: LockReason::ReadOnlySourceFile,
                        editable_hint: None,
                    }),
                },
            ],
            fields: vec![
                FieldDescriptor {
                    field_id: "f-override-kind".into(),
                    object_id: "obj-child".into(),
                    definition: base_def.clone(),
                    current: ValueState::Explicit {
                        value: TypedValue {
                            kind: ValueKind::String,
                            lexeme: "raw-str".into(),
                        },
                    },
                    reference: Some(ReferenceState::Absent),
                    linked_edit: None,
                    provenance: ValueProvenance::Unconfirmed,
                    lock: Some(EditLock {
                        reason: LockReason::UnsafeXmlContext,
                        editable_hint: None,
                    }),
                },
                FieldDescriptor {
                    field_id: "f-created-ref".into(),
                    object_id: "obj-root".into(),
                    definition: base_def.clone(),
                    current: ValueState::Absent,
                    reference: Some(ReferenceState::Explicit {
                        raw_path: "/Pending/New".into(),
                        dest: "ECUC-CONTAINER-VALUE".into(),
                        target: Some(ObjectRef::Created {
                            change_id: "chg-1".into(),
                        }),
                    }),
                    linked_edit: None,
                    provenance: ValueProvenance::UserExplicit,
                    lock: None,
                },
                FieldDescriptor {
                    field_id: "f-unresolved-ref".into(),
                    object_id: "obj-root".into(),
                    definition: base_def,
                    current: ValueState::Absent,
                    reference: Some(ReferenceState::Explicit {
                        raw_path: "/Broken/Target".into(),
                        dest: "ECUC-CONTAINER-VALUE".into(),
                        target: None,
                    }),
                    linked_edit: None,
                    provenance: ValueProvenance::DefinitionDefault,
                    lock: None,
                },
            ],
            references: vec![
                ReferenceEdge {
                    object_id: "obj-root".into(),
                    field_id: "f-created-ref".into(),
                    raw_path: "/Pending/New".into(),
                    dest: "ECUC-CONTAINER-VALUE".into(),
                    target_id: None,
                    reason: Some(crate::LocalizedText::evidence("pending")),
                },
                ReferenceEdge {
                    object_id: "obj-child".into(),
                    field_id: "f-extra".into(),
                    raw_path: "/Extra/Edge".into(),
                    dest: "CUSTOM".into(),
                    target_id: Some("obj-root".into()),
                    reason: None,
                },
            ],
            reference_targets_by_definition: ref_targets,
            parent_instance_definitions: parent_defs,
            definition_templates: templates,
            reference_candidates: Vec::new(),
            instance_definitions: Vec::new(),
            validation: Vec::new(),
            diagnostics: Vec::new(),
            capabilities: Vec::new(),
            extension_definitions: Vec::new(),
            accepted_extension_definitions: Vec::new(),
            compact: None,
        };

        let raw_json = serde_json::to_string(&original).unwrap();
        let compact_omitted = original.clone().into_compact_ipc(false);
        assert!(compact_omitted.definition_templates.is_empty());
        assert!(
            compact_omitted
                .compact
                .as_ref()
                .unwrap()
                .definition_templates_omitted
        );
        assert_eq!(
            compact_omitted
                .compact
                .as_ref()
                .unwrap()
                .extra_references
                .len(),
            1
        );
        assert!(
            compact_omitted
                .compact
                .as_ref()
                .unwrap()
                .extra_ref_targets
                .contains_key("/Defs/ExtraRef")
        );

        let compact_full = original.into_compact_ipc(true);
        assert!(
            !compact_full
                .compact
                .as_ref()
                .unwrap()
                .definition_templates_omitted
        );
        let wire = serde_json::to_string(&compact_full).unwrap();
        let decoded: ProjectProjection = serde_json::from_str(&wire).unwrap();
        let restored = decoded.from_compact_ipc();
        assert_eq!(serde_json::to_string(&restored).unwrap(), raw_json);
    }
}
