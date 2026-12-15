//! Cross-channel CAN gateway projection and atomic ARXML authoring.
//! Single source of truth: reads and patches the workspace ARXML sources directly.
mod edit;
mod project;

use super::{
    BTreeMap, BTreeSet, Document, Node, Patch, SavePreviewFile, Sha256, Workspace, apply_patches,
    child_text, definition, path_of, valid_name,
};
use crate::LocalizedText;
use serde::{Deserialize, Serialize};
use sha2::Digest;

type Result<T> = std::result::Result<T, LocalizedText>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum GatewayDirection {
    Rx,
    Tx,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum GatewayIdFormat {
    Standard,
    Extended,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum GatewayPduOwnerKind {
    Dedicated,
    Com,
    Dcm,
    CanTp,
    CanNm,
    Cdd,
    Gateway,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum GatewayIssueSeverity {
    Error,
    Warning,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct GatewayValidationIssue {
    pub code: String,
    pub severity: GatewayIssueSeverity,
    pub field: Option<String>,
    pub object_path: Option<String>,
    pub related_path: Option<String>,
    pub message: LocalizedText,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct GatewayChannelSummary {
    pub id: String,
    pub name: String,
    pub physical_channel_path: Option<String>,
    pub cluster_path: Option<String>,
    pub controller_path: Option<String>,
    pub controller_object_id: Option<String>,
    pub fd_enabled: bool,
    pub nominal_bitrate: Option<u32>,
    pub data_bitrate: Option<u32>,
    pub max_dlc: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct GatewayPduEndpoint {
    pub can_if_pdu_path: String,
    pub can_if_pdu_name: String,
    pub can_if_pdu_object_id: Option<String>,
    pub global_pdu_path: Option<String>,
    pub global_pdu_name: Option<String>,
    pub channel_id: Option<String>,
    pub channel_name: Option<String>,
    pub physical_channel_path: Option<String>,
    pub direction: GatewayDirection,
    pub can_id: Option<u32>,
    pub id_format: GatewayIdFormat,
    pub is_fd: bool,
    pub accepts_fd: bool,
    pub length: Option<u8>,
    pub rx_length_check: Option<bool>,
    pub owner_kind: GatewayPduOwnerKind,
    pub owner_path: Option<String>,
    pub com_ipdu_path: Option<String>,
    pub tx_mode: Option<String>,
    pub tx_period_ms: Option<u32>,
    pub rx_timeout_ms: Option<u32>,
    pub frame_path: Option<String>,
    pub frame_name: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct GatewaySignalWriter {
    pub kind: String,
    pub path: String,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct GatewaySignalEndpoint {
    pub signal_path: String,
    pub signal_name: String,
    pub signal_object_id: Option<String>,
    pub is_group_signal: bool,
    pub signal_group_path: Option<String>,
    pub signal_group_name: Option<String>,
    pub com_ipdu_path: Option<String>,
    pub com_ipdu_name: Option<String>,
    pub com_ipdu_object_id: Option<String>,
    pub global_pdu_path: Option<String>,
    pub can_if_pdu_path: Option<String>,
    pub can_if_pdu_name: Option<String>,
    pub can_if_pdu_object_id: Option<String>,
    pub channel_id: Option<String>,
    pub channel_name: Option<String>,
    pub physical_channel_path: Option<String>,
    pub direction: Option<GatewayDirection>,
    pub can_id: Option<u32>,
    pub id_format: GatewayIdFormat,
    pub is_fd: bool,
    pub dlc: Option<u8>,
    pub start_bit: Option<u16>,
    pub bit_length: Option<u16>,
    pub byte_length: Option<u16>,
    pub endianness: Option<String>,
    pub signal_type: Option<String>,
    pub unit: Option<String>,
    pub scale_factor: Option<f64>,
    pub scale_offset: Option<f64>,
    pub rx_processing: Option<String>,
    pub rx_timeout_ms: Option<u32>,
    pub tx_mode: Option<String>,
    pub tx_period_ms: Option<u32>,
    pub transfer_property: Option<String>,
    pub existing_writers: Vec<GatewaySignalWriter>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PduRGatewayRouteProjection {
    pub path: String,
    pub short_name: String,
    pub object_id: Option<String>,
    pub source_pdu_path: Option<String>,
    pub dest_pdu_path: Option<String>,
    pub source_handle: Option<u16>,
    pub dest_handle: Option<u16>,
    pub data_provision: Option<String>,
    pub strategy: String,
    pub source_endpoint: Option<GatewayPduEndpoint>,
    pub dest_endpoint: Option<GatewayPduEndpoint>,
    pub generation_supported: bool,
    pub issues: Vec<GatewayValidationIssue>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ComGwDestinationProjection {
    pub container_path: String,
    pub container_name: String,
    pub object_id: Option<String>,
    pub signal_path: Option<String>,
    pub signal: Option<GatewaySignalEndpoint>,
    pub issues: Vec<GatewayValidationIssue>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ComGwMappingProjection {
    pub path: String,
    pub short_name: String,
    pub object_id: Option<String>,
    pub source_signal_path: Option<String>,
    pub source_signal: Option<GatewaySignalEndpoint>,
    pub destinations: Vec<ComGwDestinationProjection>,
    pub generation_supported: bool,
    pub issues: Vec<GatewayValidationIssue>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct OtherPduRouteProjection {
    pub path: String,
    pub short_name: String,
    pub object_id: Option<String>,
    pub pdu_name: String,
    pub global_pdu_path: Option<String>,
    pub source_module: String,
    pub destination_module: String,
    pub channel_id: Option<String>,
    pub channel_name: Option<String>,
    pub can_id: Option<u32>,
    pub id_format: GatewayIdFormat,
    pub direction: Option<GatewayDirection>,
    pub can_if_pdu_path: Option<String>,
    pub can_if_pdu_object_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct GatewayCycleFinding {
    pub severity: GatewayIssueSeverity,
    pub kind: String,
    pub chain: Vec<String>,
    pub route_paths: Vec<String>,
    pub message: LocalizedText,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct GatewayProjection {
    pub revision: String,
    pub channels: Vec<GatewayChannelSummary>,
    pub pdur_endpoints: Vec<GatewayPduEndpoint>,
    pub com_signals: Vec<GatewaySignalEndpoint>,
    pub pdur_routes: Vec<PduRGatewayRouteProjection>,
    pub com_mappings: Vec<ComGwMappingProjection>,
    pub other_routes: Vec<OtherPduRouteProjection>,
    pub cycles: Vec<GatewayCycleFinding>,
    pub can_author_pdur: bool,
    pub pdur_author_blocked_reason: Option<LocalizedText>,
    pub can_author_com_gw: bool,
    pub com_gw_author_blocked_reason: Option<LocalizedText>,
    pub com_gw_generation_supported: bool,
    pub com_gw_generation_notice: LocalizedText,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PduRGatewayCreateRequest {
    pub name: String,
    pub source_can_if_pdu: String,
    pub dest_can_if_pdu: String,
    pub data_provision: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ComGwMappingCreateRequest {
    pub name: String,
    pub source_signal: String,
    pub dest_signals: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ComGwDestinationAddRequest {
    pub mapping_path: String,
    pub dest_signal: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ComGwDeleteRequest {
    pub mapping_path: String,
    pub destination_path: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum GatewayChange {
    CreatePduR(PduRGatewayCreateRequest),
    DeletePduR { path: String },
    CreateComGw(ComGwMappingCreateRequest),
    AddComGwDestination(ComGwDestinationAddRequest),
    DeleteComGw(ComGwDeleteRequest),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct GatewayPreview {
    pub revision: String,
    pub path: String,
    pub removed: Vec<String>,
    pub references: Vec<String>,
    pub issues: Vec<GatewayValidationIssue>,
    pub files: Vec<SavePreviewFile>,
}

pub(super) fn invalid(field: impl ToString) -> LocalizedText {
    crate::product_message!("backend.gateway.invalid", "field" => field.to_string())
}

pub(super) fn documents(workspace: &Workspace) -> Result<Vec<Document<'_>>> {
    workspace
        .files
        .iter()
        .map(|file| Document::parse(&file.text).map_err(|error| invalid(error.to_string())))
        .collect()
}

pub(super) fn object_id_map(workspace: &Workspace) -> BTreeMap<&str, String> {
    workspace
        .snapshot
        .objects
        .iter()
        .map(|object| (object.view.path.as_str(), object.view.object_id.clone()))
        .collect()
}

impl Workspace {
    pub fn gateway_projection(&self) -> Result<GatewayProjection> {
        let docs = documents(self)?;
        let object_ids = object_id_map(self);
        Ok(project::build_projection(self, &docs, &object_ids))
    }

    pub fn preview_gateway_change(&self, request: &GatewayChange) -> Result<GatewayPreview> {
        self.gateway_change(request, true)
            .map(|(preview, _)| preview)
    }

    pub fn apply_gateway_change(
        &mut self,
        request: &GatewayChange,
        revision: Option<&str>,
    ) -> Result<String> {
        let (preview, replacements) = self.gateway_change(request, false)?;
        if revision.is_some_and(|expected| expected != preview.revision) {
            return Err(crate::product_message!("backend.gateway.stale"));
        }
        if !preview.references.is_empty() {
            return Err(crate::product_message!(
                "backend.gateway.blocked_delete",
                "paths" => preview.references.join(", ")
            ));
        }
        if let Some(error) = preview
            .issues
            .iter()
            .find(|issue| issue.severity == GatewayIssueSeverity::Error)
        {
            return Err(error.message.clone());
        }
        self.apply_source_replacements(
            &replacements,
            crate::product_message!("backend.gateway.edit"),
        )?;
        Ok(preview.path)
    }

    fn gateway_change(
        &self,
        request: &GatewayChange,
        diff: bool,
    ) -> Result<(GatewayPreview, BTreeMap<usize, String>)> {
        self.ensure_current_for_edit()?;
        if self.is_layered_project() {
            return Err(crate::product_message!(
                "backend.gateway.layered_unsupported"
            ));
        }
        let docs = documents(self)?;
        let object_ids = object_id_map(self);
        let projection = project::build_projection(self, &docs, &object_ids);
        let outcome = edit::plan_change(self, &docs, &projection, request)?;

        if !outcome.removed.is_empty() {
            if self
                .snapshot
                .opaque_values
                .iter()
                .any(|value| outcome.removed.iter().any(|path| value.contains(path)))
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
                        && issue
                            .path
                            .as_ref()
                            .is_some_and(|path| outcome.removed.contains(path))
                })
            {
                return Err(crate::product_message!(
                    "backend.arxml.changes.unsupported_content_prevents_removal"
                ));
            }
        }

        let has_blocking_issues = outcome
            .issues
            .iter()
            .any(|issue| issue.severity == GatewayIssueSeverity::Error);
        let mut files = Vec::new();
        let mut replacements = BTreeMap::new();

        if outcome.references.is_empty() && !has_blocking_issues {
            for (file_idx, mut patches) in outcome.patches {
                let file = self
                    .files
                    .get(file_idx)
                    .ok_or_else(|| invalid("source file"))?;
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
                replacements.insert(file_idx, after);
            }
            if !replacements.is_empty() {
                if outcome.validate_integration
                    && self.view().integration_candidate
                    && projection.com_mappings.is_empty()
                {
                    self.validate_integration_replacements(&replacements)?;
                } else {
                    self.validate_model_replacements(&replacements)?;
                }
            }
        }

        let mut hash = Sha256::new();
        hash.update(self.save_revision_digest());
        hash.update(serde_json::to_vec(request).map_err(|error| invalid(error.to_string()))?);
        Ok((
            GatewayPreview {
                revision: hex::encode(hash.finalize()),
                path: outcome.path,
                removed: outcome.removed.into_iter().collect(),
                references: outcome.references,
                issues: outcome.issues,
                files,
            },
            replacements,
        ))
    }
}
