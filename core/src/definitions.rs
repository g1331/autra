#![cfg_attr(
    not(test),
    deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]
//! Product-owned ECUC metadata and explicitly accepted, immutable extension catalogs.
//! Configuration bytes remain the authority; this catalog is a rebuildable projection.

mod builtin;

/// R24-11 mode parameters and their enumeration prefixes (note the ARC spelling).
pub(crate) const CRC_MODES: [(&str, &str); 8] = [
    ("Crc8Mode", "CRC_8"),
    ("Crc8H2FMode", "CRC_8H2F"),
    ("Crc16Mode", "CRC_16"),
    ("Crc16ARCMode", "CRC_16_ARC"),
    ("Crc32Mode", "CRC_32"),
    ("Crc32P4Mode", "CRC_32P4"),
    ("Crc32P76Mode", "CRC_32P76"),
    ("Crc64Mode", "CRC_64"),
];
mod descriptions;
mod extension;
pub(crate) mod standard;
mod validation;

pub(crate) use validation::{ecum_default_mode_active_target, integer};

use crate::project_model::{
    ConfigurationDiagnostic, DefinitionDescriptor, ExtensionDefinitionIdentity, RuleSetIdentity,
    ScopeValidation, TypedValue, ValueKind,
};
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::{Arc, LazyLock};

pub(crate) const NS: &str = "http://autosar.org/schema/r4.0";
pub(crate) const RELEASE: &str = "R24-11";

pub(crate) fn unsigned_integer(raw: &str) -> Option<u32> {
    validation::integer(raw)
        .ok()
        .and_then(|value| u32::try_from(value).ok())
}

#[derive(Clone, Debug)]
pub struct DefinitionCatalog {
    entries: Arc<BTreeMap<String, DefinitionDescriptor>>,
    targets: Arc<BTreeMap<String, Vec<String>>>,
    published_information: BTreeSet<String>,
    conditional_definitions: BTreeSet<String>,
    owners: BTreeMap<String, String>,
    api_service_prefixes: BTreeMap<String, String>,
    extensions: BTreeMap<String, ExtensionDefinitionIdentity>,
    missing: BTreeSet<String>,
}

impl DefinitionCatalog {
    pub fn builtin() -> Result<Self, crate::message::LocalizedText> {
        static BUILTIN: LazyLock<Result<DefinitionCatalog, crate::message::LocalizedText>> =
            LazyLock::new(DefinitionCatalog::build_builtin);
        BUILTIN.clone()
    }

    fn build_builtin() -> Result<Self, crate::message::LocalizedText> {
        let mut catalog = Self {
            entries: Arc::new(BTreeMap::new()),
            targets: Arc::new(BTreeMap::new()),
            published_information: BTreeSet::new(),
            conditional_definitions: BTreeSet::new(),
            owners: BTreeMap::new(),
            api_service_prefixes: BTreeMap::new(),
            extensions: BTreeMap::new(),
            missing: BTreeSet::new(),
        };
        builtin::populate(&mut catalog)?;
        // Built-in published containers own the entire subtree, including nested
        // containers such as McuResetReasonConf. Keep validation metadata intact.
        catalog.register_published_containers(false);
        standard::populate(&mut catalog)?;
        catalog.check_metadata()?;
        Ok(catalog)
    }

    pub(crate) fn has_missing_extensions(&self) -> bool {
        !self.missing.is_empty()
    }

    pub(crate) fn same_extension_state(&self, other: &Self) -> bool {
        self.extensions == other.extensions && self.missing == other.missing
    }

    fn register_published_containers(&mut self, infer_from_children: bool) {
        // BTreeMap orders parents before descendants. Propagate explicit container
        // ownership first, then infer extension containers bottom-up.
        for (id, entry) in self.entries.iter() {
            if (entry.kind.is_none() && id.ends_with("PublishedInformation"))
                || parent(id).is_some_and(|p| self.published_information.contains(p))
            {
                self.published_information.insert(id.clone());
            }
        }
        if infer_from_children {
            for (id, entry) in self.entries.iter().rev() {
                if entry.kind.is_some() || entry.element_kind == "ECUC-MODULE-DEF" {
                    continue;
                }
                let children = self.children(id);
                if !children.is_empty()
                    && children
                        .iter()
                        .all(|c| self.is_published_information(&c.definition_id))
                {
                    self.published_information.insert(id.clone());
                }
            }
        }
    }

    pub(crate) fn definition_lock_reason(&self, id: &str) -> crate::project_model::LockReason {
        use crate::project_model::LockReason;
        if self.get(id).is_none() {
            LockReason::UnknownDefinition
        } else if self.conditional_definitions.contains(id) {
            LockReason::UnsupportedVariationPoint
        } else {
            LockReason::UnsupportedDefinitionSemantics
        }
    }

    pub(crate) fn is_published_information(&self, definition_id: &str) -> bool {
        self.published_information.contains(definition_id)
    }

    /// An accepted extension supplies metadata but cannot add runtime behavior.
    pub(crate) fn is_builtin_definition(&self, id: &str) -> bool {
        self.entries.contains_key(id) && !self.owners.contains_key(id)
    }

    pub fn get(&self, definition_id: &str) -> Option<&DefinitionDescriptor> {
        self.entries.get(definition_id)
    }

    pub(crate) fn api_service_prefix(&self, definition_id: &str) -> Option<&str> {
        self.api_service_prefixes
            .get(definition_id)
            .map(String::as_str)
    }

    pub fn children(&self, definition_id: &str) -> Vec<&DefinitionDescriptor> {
        if !definition_id.starts_with('/') {
            return self
                .entries
                .values()
                .filter(|entry| {
                    entry
                        .definition_id
                        .strip_prefix(definition_id)
                        .is_some_and(|suffix| suffix.starts_with('#'))
                        || standard::parent_kind(&entry.definition_id) == Some(definition_id)
                })
                .collect();
        }
        self.entries
            .range::<str, _>((
                std::ops::Bound::Excluded(definition_id),
                std::ops::Bound::Unbounded,
            ))
            .take_while(|(id, _)| {
                id.starts_with(definition_id)
                    && id.as_bytes().get(definition_id.len()) == Some(&b'/')
            })
            .filter_map(|(_, entry)| {
                (parent(&entry.definition_id) == Some(definition_id)).then_some(entry)
            })
            .collect()
    }

    pub fn definitions(&self) -> impl Iterator<Item = &DefinitionDescriptor> {
        self.entries.values()
    }

    /// Includes exact manifest requirements which could not be restored, so saving
    /// an unrelated builtin edit never silently drops a missing extension identity.
    pub fn accepted_extensions(&self) -> Vec<ExtensionDefinitionIdentity> {
        self.extensions.values().cloned().collect()
    }

    pub fn required_extensions(
        &self,
        definition_ids: &[String],
    ) -> Vec<ExtensionDefinitionIdentity> {
        let mut needed = BTreeSet::new();
        let mut visited = BTreeSet::new();
        let mut pending: Vec<&str> = definition_ids.iter().map(String::as_str).collect();
        while let Some(id) = pending.pop() {
            if !visited.insert(id) {
                continue;
            }
            if let Some(owner) = self.owners.get(id) {
                needed.insert(owner.as_str());
            }
            if let Some(targets) = self.targets.get(id) {
                pending.extend(targets.iter().map(String::as_str));
            }
            if let Some(ancestor) = parent(id) {
                pending.push(ancestor);
            }
        }
        needed
            .into_iter()
            .filter_map(|id| self.extensions.get(id).cloned())
            .collect()
    }

    pub fn fingerprint(&self, identity: &RuleSetIdentity) -> String {
        let mut hash = Sha256::new();
        hash.update(b"autosar-definition-catalog-v1\0");
        if let Ok(bytes) = serde_json::to_vec(identity) {
            hash.update(bytes);
        }
        for descriptor in self.entries.values() {
            if let Ok(bytes) = serde_json::to_vec(descriptor) {
                hash.update(bytes);
            }
            hash.update(b"\0");
        }
        if let Ok(bytes) = serde_json::to_vec(self.targets.as_ref()) {
            hash.update(bytes);
        }
        if let Ok(bytes) = serde_json::to_vec(&self.accepted_extensions()) {
            hash.update(bytes);
        }
        if let Ok(bytes) = serde_json::to_vec(&self.published_information) {
            hash.update(bytes);
        }
        hex::encode(hash.finalize())
    }

    pub fn validate_documents(
        &self,
        files: &[(&Path, &str)],
    ) -> Result<ScopeValidation, crate::message::LocalizedText> {
        validation::documents(self, files)
    }

    pub fn accept_extension(
        &mut self,
        catalog_path: &Path,
        cache_root: &Path,
    ) -> Result<ExtensionDefinitionIdentity, crate::message::LocalizedText> {
        extension::accept(self, catalog_path, cache_root)
    }

    pub fn remove_extension(
        &mut self,
        catalog_id: &str,
    ) -> Result<(), crate::message::LocalizedText> {
        if self.extensions.remove(catalog_id).is_none() {
            return Err(crate::product_message!(
                "backend.definitions.extension_catalog_not_accepted",
                "catalog_id" => catalog_id
            ));
        }
        let ids: Vec<_> = self
            .owners
            .iter()
            .filter(|(_, owner)| owner.as_str() == catalog_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            self.entries_mut().remove(&id);
            self.published_information.remove(&id);
            self.conditional_definitions.remove(&id);
            self.api_service_prefixes.remove(&id);
            self.targets_mut().remove(&id);
            self.owners.remove(&id);
        }
        self.missing.remove(catalog_id);
        Ok(())
    }

    pub fn restore_extensions(
        &mut self,
        identities: &[ExtensionDefinitionIdentity],
        cache_root: &Path,
    ) -> Result<Vec<ConfigurationDiagnostic>, crate::message::LocalizedText> {
        extension::restore(self, identities, cache_root)
    }

    /// Validates without numeric wire coercion or changing the original lexeme.
    pub fn validate_value(
        &self,
        definition_id: &str,
        value: &TypedValue,
    ) -> Result<(), crate::message::LocalizedText> {
        let descriptor = self.get(definition_id).ok_or_else(|| {
            crate::product_message!(
                "backend.definitions.definition_unavailable",
                "definition_id" => definition_id
            )
        })?;
        if !descriptor.writable {
            return Err(descriptor.reason.clone().unwrap_or_else(|| {
                crate::product_message!("backend.definitions.definition_readonly")
            }));
        }
        validation::value(descriptor, value)
    }

    pub fn reference_target_definitions(&self, definition_id: &str) -> &[String] {
        self.targets
            .get(definition_id)
            .map(Vec::as_slice)
            .unwrap_or(&[])
    }

    fn entries_mut(&mut self) -> &mut BTreeMap<String, DefinitionDescriptor> {
        Arc::make_mut(&mut self.entries)
    }

    fn targets_mut(&mut self) -> &mut BTreeMap<String, Vec<String>> {
        Arc::make_mut(&mut self.targets)
    }

    fn insert(
        &mut self,
        descriptor: DefinitionDescriptor,
        targets: Vec<String>,
    ) -> Result<(), crate::message::LocalizedText> {
        let id = descriptor.definition_id.clone();
        if self.entries.contains_key(&id) {
            return Err(crate::product_message!(
                "backend.definitions.definition_identity_conflict",
                "definition_id" => id
            ));
        }
        if !targets.is_empty() {
            self.targets_mut().insert(id.clone(), targets);
        }
        self.entries_mut().insert(id, descriptor);
        Ok(())
    }

    fn check_metadata(&self) -> Result<(), crate::message::LocalizedText> {
        for entry in self.entries.values() {
            if entry
                .upper_multiplicity
                .is_some_and(|upper| upper < entry.lower_multiplicity)
            {
                return Err(crate::product_message!(
                    "backend.definitions.invalid_multiplicity",
                    "definition_id" => entry.definition_id
                ));
            }
            if let Some(kind @ (ValueKind::Integer | ValueKind::Float)) = entry.kind {
                for bound in [&entry.minimum, &entry.maximum].into_iter().flatten() {
                    validation::value(
                        entry,
                        &TypedValue {
                            kind,
                            lexeme: bound.clone(),
                        },
                    )?;
                }
            }
            if let Some(default) = &entry.default_value {
                validation::value(entry, default)?;
                if entry.default_origin.is_none() {
                    return Err(crate::product_message!(
                        "backend.definitions.missing_default_origin",
                        "definition_id" => entry.definition_id
                    ));
                }
            }
        }
        Ok(())
    }
}

pub(crate) fn parent(id: &str) -> Option<&str> {
    id.rsplit_once('/').map(|(parent, _)| parent)
}

pub(crate) fn digest(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// XML comments and CDATA boundaries do not truncate a simple literal.
/// The common single text node stays borrowed from the original document.
pub(crate) fn xml_text<'a, 'input>(node: roxmltree::Node<'a, 'input>) -> Cow<'a, str> {
    let mut parts = node
        .children()
        .filter(|child| child.is_text())
        .filter_map(|child| child.text());
    let first = parts.next().unwrap_or("");
    let Some(second) = parts.next() else {
        return Cow::Borrowed(first);
    };
    let mut text = String::with_capacity(first.len() + second.len());
    text.push_str(first);
    text.push_str(second);
    for part in parts {
        text.push_str(part);
    }
    Cow::Owned(text)
}

pub(crate) fn xml_text_trimmed<'a, 'input>(node: roxmltree::Node<'a, 'input>) -> Cow<'a, str> {
    match xml_text(node) {
        Cow::Borrowed(text) => Cow::Borrowed(text.trim()),
        Cow::Owned(mut text) => {
            let length = text.trim().len();
            if length == 0 {
                text.clear();
            } else {
                let start = text.len() - text.trim_start().len();
                text.truncate(start + length);
                if start != 0 {
                    text.drain(..start);
                }
            }
            Cow::Owned(text)
        }
    }
}

pub(crate) fn descriptor(
    id: String,
    element_kind: &str,
    kind: Option<ValueKind>,
) -> DefinitionDescriptor {
    DefinitionDescriptor {
        definition_id: id,
        description: None,
        element_kind: element_kind.into(),
        kind,
        lower_multiplicity: 0,
        upper_multiplicity: Some(1),
        unit: None,
        minimum: None,
        maximum: None,
        enumeration: Vec::new(),
        default_value: None,
        default_origin: None,
        reference_destinations: Vec::new(),
        writable: true,
        reason: None,
    }
}
