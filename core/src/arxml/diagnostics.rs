//! Diagnostic edits are source patches. No separate model or history is persisted.
mod bindings;
mod dcm;
mod storage;
mod xml;
use super::{
    BTreeMap, BTreeSet, Digest, Document, Node, Patch, SavePreviewFile, Sha256, Workspace,
    apply_patches, child_text, definition, patch_text, path_of, valid_name,
};
use crate::LocalizedText;
use serde::{Deserialize, Serialize};
use xml::*;
type Result<T> = std::result::Result<T, LocalizedText>;

fn invalid(field: impl ToString) -> LocalizedText {
    crate::product_message!("backend.diagnostics.invalid","field"=>field.to_string())
}
fn duplicate(field: impl ToString) -> LocalizedText {
    crate::product_message!("backend.diagnostics.duplicate","field"=>field.to_string())
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DidRequest {
    pub name: String,
    pub id: String,
    pub length: Option<u16>,
    pub writable: Option<bool>,
    pub read_sessions: Option<Vec<String>>,
    pub write_sessions: Option<Vec<String>>,
    pub write_security: Option<String>,
    pub data_ref: Option<String>,
    pub byte_offset: Option<u16>,
    pub use_port: Option<String>,
    pub read_callback: Option<String>,
    pub write_callback: Option<String>,
    pub nvm_block: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct RoutineActionRequest {
    pub input_bytes: Option<u16>,
    pub output_bytes: Option<u16>,
    pub callback: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct RoutineRequest {
    pub name: String,
    pub id: String,
    pub start: Option<RoutineActionRequest>,
    pub stop: Option<RoutineActionRequest>,
    pub result: Option<RoutineActionRequest>,
    pub sessions: Option<Vec<String>>,
    pub security: Option<String>,
    pub use_port: Option<bool>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SecurityRequest {
    pub name: String,
    pub level: Option<u8>,
    pub seed_bytes: Option<u16>,
    pub key_bytes: Option<u16>,
    pub attempts: Option<u8>,
    pub cooldown_seconds: Option<u32>,
    pub boot_delay_seconds: Option<u32>,
    pub use_port: Option<String>,
    pub get_seed: Option<String>,
    pub compare_key: Option<String>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DemEventRequest {
    pub name: String,
    pub dtc: String,
    pub immediate: Option<bool>,
    pub confirmation: Option<u8>,
    pub monitor_internal: Option<bool>,
    pub failed: Option<i16>,
    pub passed: Option<i16>,
    pub increment: Option<u16>,
    pub decrement: Option<u16>,
    pub cycle: Option<String>,
    pub enable_group: Option<String>,
    pub nvm_block: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct NvmBlockRequest {
    pub name: String,
    pub block_id: Option<u16>,
    pub length: Option<u16>,
    pub redundant: Option<bool>,
    pub crc: Option<String>,
    pub rom_hex: Option<String>,
    pub permanent_ram: Option<bool>,
    pub resistant: Option<bool>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum DiagnosticChange {
    Did(DidRequest),
    Routine(RoutineRequest),
    Security(SecurityRequest),
    Event(DemEventRequest),
    Block(NvmBlockRequest),
    Delete(String),
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DiagnosticPreview {
    pub revision: String,
    pub path: String,
    pub removed: Vec<String>,
    pub references: Vec<String>,
    pub files: Vec<SavePreviewFile>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DiagnosticDefaults {
    pub did: Option<u16>,
    pub security_level: Option<u8>,
    pub event_id: Option<u16>,
    pub block_id: Option<u16>,
    pub buffer_bytes: u16,
    pub dataset_selection_bits: u16,
}

impl Workspace {
    pub fn diagnostic_defaults(&self) -> Result<DiagnosticDefaults> {
        let docs = documents(self)?;
        let x = Edit::new(&docs);
        let ids = x.numbers("DcmDspDidIdentifier");
        let first = ids
            .iter()
            .next_back()
            .copied()
            .unwrap_or(0)
            .saturating_add(1);
        let did = (first..=u16::MAX)
            .chain(1..first)
            .find(|n| !reserved(*n) && !ids.contains(n));
        Ok(DiagnosticDefaults {
            did,
            security_level: x
                .next("DcmDspSecurityLevel", 1)
                .filter(|n| *n <= 63)
                .map(|n| n as u8),
            event_id: x.next("DemEventId", 1),
            block_id: x.next("NvMNvramBlockIdentifier", 2),
            buffer_bytes: x.capacity()?,
            dataset_selection_bits: x.bits()?,
        })
    }
    pub fn preview_diagnostic_change(
        &self,
        request: &DiagnosticChange,
    ) -> Result<DiagnosticPreview> {
        self.diagnostic_change(request, true).map(|p| p.0)
    }
    pub fn apply_diagnostic_change(
        &mut self,
        request: &DiagnosticChange,
        revision: Option<&str>,
    ) -> Result<String> {
        let (preview, patches) = self.diagnostic_change(request, false)?;
        if revision.is_some_and(|v| v != preview.revision) {
            return Err(crate::product_message!("backend.diagnostics.stale"));
        }
        if !preview.references.is_empty() {
            return Err(
                crate::product_message!("backend.diagnostics.blocked","paths"=>preview.references.join(", ")),
            );
        }
        self.apply_source_replacements(
            &patches,
            crate::product_message!("backend.diagnostics.edit"),
        )?;
        Ok(preview.path)
    }
    fn diagnostic_change(
        &self,
        r: &DiagnosticChange,
        diff: bool,
    ) -> Result<(DiagnosticPreview, BTreeMap<usize, String>)> {
        self.ensure_current_for_edit()?;
        if self.is_layered_project() {
            return Err(invalid("layered project"));
        }
        let docs = documents(self)?;
        let mut x = Edit::new(&docs);
        let path = match r {
            DiagnosticChange::Did(v) => x.did(v)?,
            DiagnosticChange::Routine(v) => x.routine(v)?,
            DiagnosticChange::Security(v) => x.security(v)?,
            DiagnosticChange::Block(v) => x.block(v, false)?,
            DiagnosticChange::Event(v) => x.event(v)?,
            DiagnosticChange::Delete(path) => {
                let n = x.get(path)?;
                match kind(n).as_str() {
                    "DcmDspDid" | "DcmDspRoutine" | "DcmDspSecurityRow" => x.remove_dcm(n)?,
                    "DemEventParameter" | "NvMBlockDescriptor" => x.remove_storage(n)?,
                    _ => return Err(invalid(path)),
                }
                path.clone()
            }
        };
        if !x.removed.is_empty() {
            if self
                .snapshot
                .opaque_values
                .iter()
                .any(|v| x.removed.iter().any(|path| v.contains(path)))
            {
                return Err(crate::product_message!(
                    "backend.arxml.changes.opaque_extension_reference_impact_unknown"
                ));
            }
            if self
                .snapshot
                .validation
                .iter()
                .flat_map(|scope| &scope.diagnostics)
                .any(|issue| {
                    issue.code == "NATIVE_UNSUPPORTED"
                        && issue.path.as_ref().is_some_and(|p| x.removed.contains(p))
                })
            {
                return Err(crate::product_message!(
                    "backend.arxml.changes.unsupported_content_prevents_removal"
                ));
            }
        }
        let references = x.blockers();
        let mut files = vec![];
        let mut replacements = BTreeMap::new();
        if references.is_empty() {
            for (i, mut patches) in x.patches {
                let file = &self.files[i];
                let mut after = file.text.clone();
                apply_patches(&mut after, &mut patches)?;
                if diff {
                    files.push(SavePreviewFile {
                        path: file.path.display().to_string(),
                        changed: true,
                        before: Some(file.text.clone()),
                        after: Some(after.clone()),
                    });
                }
                replacements.insert(i, after);
            }
            self.validate_integration_replacements(&replacements)?;
        }
        let mut hash = Sha256::new();
        hash.update(self.save_revision_digest());
        hash.update(serde_json::to_vec(r).map_err(|e| invalid(e.to_string()))?);
        Ok((
            DiagnosticPreview {
                revision: hex::encode(hash.finalize()),
                path,
                removed: x.removed.into_iter().collect(),
                references,
                files,
            },
            replacements,
        ))
    }
}

fn reserved(id: u16) -> bool {
    id == 0 || id == 0xf186 || (matches!(id & 0xff00, 0xf400 | 0xf800) && id.is_multiple_of(32))
}
fn documents(w: &Workspace) -> Result<Vec<Document<'_>>> {
    w.files
        .iter()
        .map(|f| Document::parse(&f.text).map_err(|e| invalid(e.to_string())))
        .collect()
}
