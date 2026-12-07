#![cfg_attr(
    not(test),
    deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

//! Standard DBC exchange boundary: inspection, AUTOSAR R24-11 project import,
//! and per-channel DBC export derived from the AUTOSAR model as Single Source of Truth.

mod export;
mod import;
mod parse;

use crate::Workspace;
use crate::arxml::ProjectCreationPreview;
use crate::message::LocalizedText;
use serde::{Deserialize, Serialize};
use std::path::Path;

pub use export::{export_workspace_dbc, export_workspace_dbc_to_directory};
pub use import::{
    create_dbc_project_previewed, generate_dbc_project_files, preview_dbc_project_creation,
};
pub use parse::{inspect_dbc_files, inspect_dbc_texts};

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

/// Request to preview or create an AUTOSAR R24-11 project from one or more DBC channels.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcProjectCreationRequest {
    pub directory: String,
    pub name: String,
    pub ecu_node: String,
    pub channels: Vec<DbcChannelInput>,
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

impl Workspace {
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
}
