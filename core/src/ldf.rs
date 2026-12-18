#![cfg_attr(
    not(test),
    deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

//! Standard LIN 2.1 / 2.2 LDF (LIN Description File) parser and Single-Source-of-Truth
//! AUTOSAR R24-11 ECUC import/preview engine.

mod import;
mod parse;
pub mod projection;
pub mod schedule_edit;
mod workspace;

pub use import::{
    LdfImportOptions, LdfImportPreview, LdfImportStats, apply_ldf_import_to_directory,
    apply_ldf_import_to_workspace, preview_ldf_import, preview_ldf_import_into_workspace,
};
pub use parse::{parse_ldf, parse_ldf_file};
pub use projection::{
    LinChannelProjection, LinCommunicationProjection, LinFrameProjection, LinNodeRole,
    LinScheduleEntryProjection, LinScheduleTableProjection, project_lin_communication,
};
pub use schedule_edit::{
    LinScheduleEditAction, LinScheduleEditPreview, LinScheduleEditRequest, LinScheduleEditResult,
    apply_lin_schedule_edit, preview_lin_schedule_edit,
};
pub use workspace::{
    LdfCommChannelMode, LdfImportBlocker, LdfTimingQuantizationNote, LdfUnconsumedSectionInfo,
    LdfWorkspaceCandidates, LdfWorkspaceDiagnostic, LdfWorkspaceImportApplyStats,
    LdfWorkspaceImportPreview, LdfWorkspaceImportRequest, LdfWorkspaceImportStats,
    apply_ldf_workspace_import, apply_ldf_workspace_import_text, preview_ldf_workspace_import,
    preview_ldf_workspace_import_text,
};

use serde::{Deserialize, Serialize};

/// Severity of an LDF parsing or import diagnostic.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum LdfDiagnosticSeverity {
    Error,
    Warning,
    Info,
}

/// Line-numbered diagnostic emitted during LDF parsing or ECUC mapping.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfDiagnostic {
    pub severity: LdfDiagnosticSeverity,
    pub code: String,
    pub line: usize,
    pub message: String,
}

/// Master node timing parameters from the LDF `Nodes` section.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfMasterNode {
    pub name: String,
    pub timebase_ms: f64,
    pub jitter_ms: f64,
}

/// Initial value of a LIN signal (scalar integer or byte array).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LdfSignalInitValue {
    Scalar(u64),
    Bytes(Vec<u8>),
}

/// Signal definition from the LDF `Signals` section.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfSignal {
    pub name: String,
    pub bit_size: u16,
    pub init_value: LdfSignalInitValue,
    pub publisher: String,
    pub subscribers: Vec<String>,
    pub line: usize,
}

/// Signal placement inside an unconditional LIN frame.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfFrameSignal {
    pub signal_name: String,
    pub bit_offset: u16,
    pub line: usize,
}

/// Direction of a LIN frame relative to the master node.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LdfFrameDirection {
    Tx,
    Rx,
}

/// Unconditional LIN frame from the LDF `Frames` section.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfFrame {
    pub name: String,
    pub id: u8,
    pub publisher: String,
    pub length: u8,
    pub direction: LdfFrameDirection,
    pub signals: Vec<LdfFrameSignal>,
    pub line: usize,
}

/// Kind of slot inside an LDF `Schedule_tables` entry.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LdfScheduleSlotKind {
    Frame(String),
    MasterReq,
    SlaveResp,
    UnsupportedCommand(String),
}

/// One slot in an LDF schedule table.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfScheduleEntry {
    pub kind: LdfScheduleSlotKind,
    pub delay_ms: f64,
    pub line: usize,
}

/// Named LIN master schedule table from `Schedule_tables`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfScheduleTable {
    pub name: String,
    pub entries: Vec<LdfScheduleEntry>,
    pub line: usize,
}

/// Product identification tuple from `Node_attributes`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfProductId {
    pub supplier_id: u16,
    pub function_id: u16,
    pub variant_id: Option<u8>,
}

/// Slave node attributes from the LDF `Node_attributes` section.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfNodeAttribute {
    pub slave_name: String,
    pub lin_protocol: Option<String>,
    pub configured_nad: Option<u8>,
    pub initial_nad: Option<u8>,
    pub product_id: Option<LdfProductId>,
    pub response_error: Option<String>,
    pub line: usize,
}

/// One encoding rule inside `Signal_encoding_types`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LdfEncodingRule {
    Physical {
        min_value: i64,
        max_value: i64,
        scale: f64,
        offset: f64,
        unit: Option<String>,
    },
    Logical {
        value: i64,
        description: Option<String>,
    },
    Bcd,
    Ascii,
}

/// Signal encoding type definition from `Signal_encoding_types`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfSignalEncoding {
    pub name: String,
    pub rules: Vec<LdfEncodingRule>,
    pub line: usize,
}

/// Signal-to-encoding binding from `Signal_representation`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfSignalRepresentation {
    pub encoding_name: String,
    pub signals: Vec<String>,
    pub line: usize,
}

/// Complete parsed representation of an LDF 2.1 / 2.2 file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedLdf {
    pub protocol_version: String,
    pub language_version: String,
    pub speed_bps: u32,
    pub channel_name: Option<String>,
    pub master: LdfMasterNode,
    pub slaves: Vec<String>,
    pub signals: Vec<LdfSignal>,
    pub frames: Vec<LdfFrame>,
    pub schedule_tables: Vec<LdfScheduleTable>,
    pub node_attributes: Vec<LdfNodeAttribute>,
    pub signal_encodings: Vec<LdfSignalEncoding>,
    pub signal_representations: Vec<LdfSignalRepresentation>,
    pub diagnostics: Vec<LdfDiagnostic>,
}
