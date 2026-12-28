#![cfg_attr(
    not(test),
    deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

//! Standard DBC exchange boundary: inspection, AUTOSAR R24-11 project import,
//! and per-channel DBC export derived from the AUTOSAR model as Single Source of Truth.

mod channel_add;
mod channel_remove;
mod diff_merge;
mod export;
mod import;
pub(crate) use import::xml_escape;
mod parse;

use crate::NetworkTextEncoding;
use crate::Workspace;
use crate::arxml::ProjectCreationPreview;
use crate::message::LocalizedText;
use crate::model::{SavePreviewFile, WorkspaceView};
use crate::project_model::ProjectProjection;
use serde::{Deserialize, Serialize};
use std::path::Path;

pub use channel_add::{
    DbcChannelAdditionPreview, DbcChannelAdditionRequest, DbcChannelAdditionStats, DbcNameRemap,
    DbcNameRemapKind, apply_dbc_channel_addition, apply_dbc_channel_addition_text,
    preview_dbc_channel_addition, preview_dbc_channel_addition_text, suggest_next_dbc_channel_name,
};
pub use channel_remove::{
    CanChannelRemovalPreview, CanChannelRemovalRequest, CanChannelRemovalStats,
    apply_can_channel_removal, preview_can_channel_removal,
};
pub use diff_merge::{
    apply_dbc_delta_update, apply_dbc_delta_update_text, list_workspace_dbc_channels,
    preview_dbc_delta_update, preview_dbc_delta_update_text,
};
pub use export::{export_workspace_dbc, export_workspace_dbc_to_directory};
pub use import::{
    PreparedDbcProject, create_dbc_project_previewed, generate_dbc_project_files,
    preview_dbc_project_creation,
};
pub use parse::{
    DbcImportSession, inspect_dbc_files, inspect_dbc_files_with_encoding, inspect_dbc_texts,
    inspect_dbc_texts_with_encoding,
};

/// One CAN channel input backed by a `.dbc` file on disk.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcChannelInput {
    pub channel_name: String,
    pub path: String,
}

/// In-memory CAN channel input used by programmatic callers and tests.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DbcTextInput {
    pub channel_name: String,
    pub file_name: String,
    pub bytes: Vec<u8>,
}

/// Read bounded DBC inputs once for repeated in-memory inspection with different ECU nodes.
pub fn read_dbc_channel_inputs(
    channels: &[DbcChannelInput],
) -> Result<Vec<DbcTextInput>, LocalizedText> {
    parse::read_channel_inputs(channels)
}

/// Request to preview or create an AUTOSAR R24-11 project from one or more DBC channels.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcProjectCreationRequest {
    pub directory: String,
    pub name: String,
    pub ecu_node: String,
    pub channels: Vec<DbcChannelInput>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encoding: Option<NetworkTextEncoding>,
}

/// Signal direction relative to the selected ECU node.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum DbcDirection {
    Rx,
    Tx,
    Ignored,
}

/// Severity of an unsupported feature or validation finding in DBC inspection.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum DbcNoticeSeverity {
    Error,
    Warning,
    Info,
}

/// Machine-readable category for transparent unsupported items and conflicts.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum DbcFindingCode {
    DuplicateChannelName,
    InvalidChannelName,
    EcuNodeRequired,
    InvalidCanId,
    DuplicateCanId,
    InvalidFrameLength,
    SignalBitOverlap,
    SignalOutOfBounds,
    NoMappedSignals,
    MissingRxSignals,
    MultiplexedSignal,
    FloatSignal,
    SignalBitWidth,
    IndependentSignalMessage,
    EmptyMessage,
    InitialValueOutOfRange,
    LinearScalingMetadataOnly,
    MixedTxCycleTime,
    MixedRxFrameTimeout,
    MultipleTransmitters,
    HandAuthoredFrameCollision,
    HandAuthoredFrame,
    UnattributableChannelObject,
    ValidationFailed,
    CanIfHandleRenumbered,
}

/// One transparent finding (blocking conflict or unsupported DBC feature).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcFinding {
    pub severity: DbcNoticeSeverity,
    pub code: DbcFindingCode,
    pub channel: String,
    pub message_name: Option<String>,
    pub signal_name: Option<String>,
    pub message: LocalizedText,
}

/// One `VAL_` value-to-description entry on a DBC signal.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcValueDescription {
    pub value: i64,
    pub description: String,
}

/// Preview summary for one parsed signal.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcSignalSummary {
    pub name: String,
    pub source_id: String,
    pub direction: DbcDirection,
    pub start_bit: u16,
    pub bit_length: u16,
    pub big_endian: bool,
    pub signed: bool,
    pub native_type: Option<String>,
    pub factor: f64,
    pub offset: f64,
    pub unit: String,
    pub timeout_ms: Option<u32>,
    pub supported: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub value_descriptions: Vec<DbcValueDescription>,
}

/// Preview summary for one parsed CAN frame.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcMessageSummary {
    pub name: String,
    pub source_id: String,
    pub can_id: u32,
    pub extended: bool,
    pub fd: bool,
    pub dlc: u8,
    pub transmitter: String,
    pub direction: DbcDirection,
    pub cycle_time_ms: Option<u32>,
    pub mapped_signal_count: u32,
    pub total_signal_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    pub signals: Vec<DbcSignalSummary>,
}

/// Preview summary for one CAN channel parsed from a `.dbc` file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcChannelSummary {
    pub channel_name: String,
    pub source_id: String,
    pub file_name: String,
    pub detected_encoding: NetworkTextEncoding,
    pub nominal_bitrate: u32,
    pub fd_enabled: bool,
    pub data_bitrate: Option<u32>,
    pub nodes: Vec<String>,
    pub total_messages: u32,
    pub rx_messages: u32,
    pub tx_messages: u32,
    pub rx_signals: u32,
    pub tx_signals: u32,
    pub messages: Vec<DbcMessageSummary>,
}

/// Complete pre-import inspection report returned to callers and UI before creating a project.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcInspectionReport {
    pub nodes: Vec<String>,
    pub selected_ecu_node: Option<String>,
    pub ecu_tx_period_ms: u32,
    pub channels: Vec<DbcChannelSummary>,
    pub total_messages: u32,
    pub total_signals: u32,
    /// Supported signals retained for the selected ECU (all supported signals when unselected).
    #[serde(default)]
    pub imported_signal_count: u32,
    /// Source signals omitted due to unsupported features or ECU filtering.
    #[serde(default)]
    pub skipped_signal_count: u32,
    pub rx_messages: u32,
    pub tx_messages: u32,
    pub rx_signals: u32,
    pub tx_signals: u32,
    pub unsupported_items: Vec<DbcFinding>,
    pub conflicts: Vec<DbcFinding>,
    pub can_import: bool,
}

/// Combined preview returned before creating a project from DBC files.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcProjectCreationPreview {
    pub request: DbcProjectCreationRequest,
    pub inspection: DbcInspectionReport,
    pub project: ProjectCreationPreview,
}

/// One exported `.dbc` channel generated from the active AUTOSAR workspace.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExportedDbcChannel {
    pub channel_name: String,
    pub suggested_file_name: String,
    pub nominal_bitrate: u32,
    pub fd_enabled: bool,
    pub frame_count: u32,
    pub signal_count: u32,
    pub contents: String,
}

/// In-memory per-channel DBC export bundle for preview or programmatic checks.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcExportBundle {
    pub ecu_name: String,
    pub channels: Vec<ExportedDbcChannel>,
}

/// Summary of one `.dbc` file written to disk.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct WrittenDbcFile {
    pub channel_name: String,
    pub path: String,
    pub frame_count: u32,
    pub signal_count: u32,
}

/// Result of exporting per-channel `.dbc` files into a destination directory.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcExportReport {
    pub directory: String,
    pub files: Vec<WrittenDbcFile>,
}

/// Summary of an existing CAN channel in the open workspace, used to target a DBC delta update.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct WorkspaceDbcChannelInfo {
    pub channel_name: String,
    pub cluster_short_name: String,
    pub cluster_path: String,
    pub nominal_bitrate: u32,
    pub fd_enabled: bool,
    pub frame_count: u32,
    pub signal_count: u32,
    pub default_ecu_node: String,
}

/// Request to preview or apply a DBC delta update against one target CAN channel.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcDeltaRequest {
    pub target_channel: String,
    pub dbc_path: String,
    pub ecu_node: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encoding: Option<NetworkTextEncoding>,
}

/// Classification of one frame or signal delta entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum DbcDeltaChangeKind {
    Added,
    Modified,
    Removed,
}

/// One attribute-level change on a CAN frame or signal after equivalence noise filtering.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcFieldDiff {
    pub field: String,
    pub before: String,
    pub after: String,
}

/// One signal-level change within a frame delta.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcSignalDelta {
    pub kind: DbcDeltaChangeKind,
    pub name: String,
    pub previous_name: Option<String>,
    pub direction: DbcDirection,
    pub start_bit: u16,
    pub bit_length: u16,
    pub fields: Vec<DbcFieldDiff>,
}

/// One frame-level change on the target CAN channel.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcMessageDelta {
    pub kind: DbcDeltaChangeKind,
    pub name: String,
    pub previous_name: Option<String>,
    pub can_id: u32,
    pub extended: bool,
    pub fd: bool,
    pub dlc: u8,
    pub direction: DbcDirection,
    pub fields: Vec<DbcFieldDiff>,
    pub signals: Vec<DbcSignalDelta>,
}

/// Domain category of an external reference impacted by a frame or signal deletion/rename.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum DbcReferenceCategory {
    Diagnostic,
    GatewayRoute,
    SwcRte,
    Scheduling,
    OtherReference,
}

/// One external reference that would be broken or become dangling by a DBC delta merge.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcReferenceImpact {
    pub category: DbcReferenceCategory,
    pub target_name: String,
    pub target_path: String,
    pub referencing_path: String,
    pub referencing_file: String,
    pub blocking: bool,
    pub reason: LocalizedText,
}

/// Summary of preserved non-DBC modules, untouched channels, and diagnostic transport frames.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcPreservedSummary {
    pub other_channels: Vec<String>,
    pub preserved_modules: Vec<String>,
    pub diagnostic_frames: Vec<String>,
}

/// Aggregate counters for a DBC delta preview or applied merge.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcDeltaStats {
    pub added_messages: u32,
    pub modified_messages: u32,
    pub removed_messages: u32,
    pub added_signals: u32,
    pub modified_signals: u32,
    pub removed_signals: u32,
    pub unchanged_messages: u32,
    pub unchanged_signals: u32,
}

/// Complete preview of a DBC delta update before writing changes to the open workspace.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcDeltaPreview {
    pub revision: String,
    pub target_channel: String,
    pub cluster_short_name: String,
    pub cluster_path: String,
    pub dbc_path: String,
    pub ecu_node: String,
    pub available_ecu_nodes: Vec<String>,
    pub dbc_file_name: String,
    pub detected_encoding: NetworkTextEncoding,
    pub stats: DbcDeltaStats,
    pub has_changes: bool,
    pub can_apply: bool,
    pub messages: Vec<DbcMessageDelta>,
    pub reference_impacts: Vec<DbcReferenceImpact>,
    pub conflicts: Vec<DbcFinding>,
    pub unsupported_items: Vec<DbcFinding>,
    pub preserved: DbcPreservedSummary,
    pub files: Vec<SavePreviewFile>,
}

/// Outcome returned after atomically applying a DBC delta merge to the open workspace.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcDeltaApplyOutcome {
    pub workspace: WorkspaceView,
    pub projection: ProjectProjection,
    pub stats: DbcDeltaStats,
    pub changed_files: u32,
}

/// AUTOSAR R24-11 TPS_SYST_01068/01069 and DBC sawtooth bit occupancy.
/// Intel (little-endian): start is LSB, grows upward (`bit + 1`).
/// Motorola (big-endian): start is MSB, grows downward within byte then next byte (`(start ^ 7) + i`, XOR 7).
pub(crate) fn occupied_bits(
    start: u16,
    length: u16,
    big_endian: bool,
) -> impl Iterator<Item = u32> {
    let first = u32::from(if big_endian { start ^ 7 } else { start });
    (first..first + u32::from(length)).map(move |bit| if big_endian { bit ^ 7 } else { bit })
}

/// Check CAN / CAN FD wire payload byte lengths (ISO 11898-1).
pub(crate) fn valid_wire_length(fd: bool, length: u8) -> bool {
    (1..=8).contains(&length) || (fd && matches!(length, 12 | 16 | 20 | 24 | 32 | 48 | 64))
}

/// Stable provenance identifier for a channel (reserved for M1.5 DBC Delta Update).
pub(crate) fn channel_source_id(channel: &str) -> String {
    format!("dbc:channel:{channel}")
}

/// Stable provenance identifier for a CAN frame (reserved for M1.5 DBC Delta Update).
pub(crate) fn frame_source_id(channel: &str, extended: bool, can_id: u32) -> String {
    let kind = if extended { "ext" } else { "std" };
    format!("dbc:frame:{channel}:{kind}:0x{can_id:X}")
}

/// Stable provenance identifier for a CAN signal (reserved for M1.5 DBC Delta Update).
pub(crate) fn signal_source_id(
    channel: &str,
    extended: bool,
    can_id: u32,
    signal_name: &str,
) -> String {
    let kind = if extended { "ext" } else { "std" };
    format!("dbc:signal:{channel}:{kind}:0x{can_id:X}:{signal_name}")
}

/// Stable provenance identifier for a DBC `SIG_GROUP_`.
pub(crate) fn signal_group_source_id(
    channel: &str,
    extended: bool,
    can_id: u32,
    group_name: &str,
) -> String {
    let kind = if extended { "ext" } else { "std" };
    format!("dbc:siggroup:{channel}:{kind}:0x{can_id:X}:{group_name}")
}

impl Workspace {
    pub fn suggest_next_dbc_channel_name(&self) -> Result<String, LocalizedText> {
        suggest_next_dbc_channel_name(self)
    }

    pub fn preview_dbc_channel_addition(
        &self,
        request: &DbcChannelAdditionRequest,
    ) -> Result<DbcChannelAdditionPreview, LocalizedText> {
        preview_dbc_channel_addition(self, request)
    }

    pub fn preview_dbc_channel_addition_text(
        &self,
        request: &DbcChannelAdditionRequest,
        input: &DbcTextInput,
    ) -> Result<DbcChannelAdditionPreview, LocalizedText> {
        preview_dbc_channel_addition_text(self, request, input)
    }

    pub fn apply_dbc_channel_addition(
        &mut self,
        request: &DbcChannelAdditionRequest,
        revision: &str,
    ) -> Result<DbcChannelAdditionStats, LocalizedText> {
        apply_dbc_channel_addition(self, request, revision)
    }

    pub fn apply_dbc_channel_addition_text(
        &mut self,
        request: &DbcChannelAdditionRequest,
        input: &DbcTextInput,
        revision: &str,
    ) -> Result<DbcChannelAdditionStats, LocalizedText> {
        apply_dbc_channel_addition_text(self, request, input, revision)
    }

    pub fn preview_can_channel_removal(
        &self,
        request: &CanChannelRemovalRequest,
    ) -> Result<CanChannelRemovalPreview, LocalizedText> {
        preview_can_channel_removal(self, request)
    }

    pub fn apply_can_channel_removal(
        &mut self,
        request: &CanChannelRemovalRequest,
        revision: &str,
    ) -> Result<CanChannelRemovalStats, LocalizedText> {
        apply_can_channel_removal(self, request, revision)
    }

    /// Preview creating a standard AUTOSAR R24-11 project from one or more DBC files.
    pub fn preview_dbc_project_creation(
        request: &DbcProjectCreationRequest,
    ) -> Result<DbcProjectCreationPreview, LocalizedText> {
        preview_dbc_project_creation(request)
    }

    /// Atomically publish and open a previously previewed DBC-imported project.
    pub fn create_dbc_project_previewed(
        preview: &DbcProjectCreationPreview,
    ) -> Result<Self, LocalizedText> {
        create_dbc_project_previewed(preview)
    }

    /// Export all CAN channels of the current workspace into standard `.dbc` texts.
    pub fn export_dbc(&self) -> Result<DbcExportBundle, LocalizedText> {
        export_workspace_dbc(self)
    }

    /// Export all CAN channels of the current workspace as `.dbc` files in `directory`.
    pub fn export_dbc_to_directory(
        &self,
        directory: &Path,
    ) -> Result<DbcExportReport, LocalizedText> {
        export_workspace_dbc_to_directory(self, directory)
    }

    /// List CAN channels currently modeled in the workspace for DBC delta targeting.
    pub fn list_dbc_channels(&self) -> Result<Vec<WorkspaceDbcChannelInfo>, LocalizedText> {
        list_workspace_dbc_channels(self)
    }

    /// Preview a DBC delta update against one CAN channel from a `.dbc` file on disk.
    pub fn preview_dbc_delta_update(
        &self,
        request: &DbcDeltaRequest,
    ) -> Result<DbcDeltaPreview, LocalizedText> {
        preview_dbc_delta_update(self, request)
    }

    /// Preview a DBC delta update from an in-memory `.dbc` payload (useful for tests/tooling).
    pub fn preview_dbc_delta_update_text(
        &self,
        target_channel: &str,
        input: &DbcTextInput,
        ecu_node: Option<&str>,
    ) -> Result<DbcDeltaPreview, LocalizedText> {
        preview_dbc_delta_update_text(self, target_channel, input, ecu_node)
    }

    /// Atomically apply a previously previewed DBC delta update as a single workspace history step.
    pub fn apply_dbc_delta_update(
        &mut self,
        request: &DbcDeltaRequest,
        revision: &str,
    ) -> Result<(DbcDeltaStats, u32), LocalizedText> {
        apply_dbc_delta_update(self, request, revision)
    }

    /// Atomically apply a previously previewed in-memory DBC delta update as a single history step.
    pub fn apply_dbc_delta_update_text(
        &mut self,
        target_channel: &str,
        input: &DbcTextInput,
        ecu_node: Option<&str>,
        revision: &str,
    ) -> Result<(DbcDeltaStats, u32), LocalizedText> {
        apply_dbc_delta_update_text(self, target_channel, input, ecu_node, revision)
    }
}
