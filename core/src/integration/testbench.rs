//! Interactive virtual ECU testbench engine driven over the mainline
//! `ecu_host_batch` (`PROTOCOL HostBatchV2`) binary and `ProcessOwner`.
//!
//! All signal bit packing/unpacking matches `runtime/bsw/comm/Com/src/Com.c`, and all
//! ISO-TP / UDS framing and NRC interpretation match `runtime/bsw/comm/CanTp/src/CanTp.c`
//! and `runtime/bsw/diag/Dcm/src/Dcm.c` (ISO 14229-1 / ISO 15765-2).

mod catalog;
mod codec;
mod protocol;
mod session;
mod uds;

#[cfg(test)]
mod tests;

pub use codec::{
    decode_frame_signals, encode_frame_request_signals, encode_frame_signals,
    encode_frame_typed_signals, format_f32_display, format_hex_lower, format_hex_spaced,
    initial_decoded_signal_value, is_valid_wire_length, parse_hex_bytes, round_up_wire_length,
    signal_value_bounds,
};
pub(crate) use protocol::describe_can_rejection;
pub use protocol::{
    HostBatchLine, HostBatchNmStateRecord, HostBatchOutRecord, HostBatchProtocolVersion,
    HostBatchReceipt, HostBatchReject, parse_host_batch_line,
};
pub use session::{
    VirtualEcuSession, VirtualEcuStartOptions, plan_build_fingerprint,
    reserve_testbench_work_directory,
};
pub use uds::{
    encode_uds_isotp_frames, explain_nrc, parse_uds_response, parse_uds_response_with_context,
};

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

// Keep the IPC types at their original module path for Specta.

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchDirection {
    Rx,
    Tx,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchSessionState {
    Stopped,
    Running,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchFreshness {
    NotBuilt,
    Fresh,
    Stale,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchStaleReason {
    NotBuilt,
    UnsavedChanges,
    ConfigChanged,
    TargetChanged,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchChannelMode {
    Started,
    Stopped,
    Offline,
    BusOff,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchNmState {
    #[default]
    Uninit,
    BusSleep,
    PrepareBusSleep,
    ReadySleep,
    NormalOperation,
    RepeatMessage,
    Synchronize,
    Offline,
}

impl TestbenchNmState {
    pub fn from_raw(value: u8) -> Self {
        match value {
            1 => Self::BusSleep,
            2 => Self::PrepareBusSleep,
            3 => Self::ReadySleep,
            4 => Self::NormalOperation,
            5 => Self::RepeatMessage,
            6 => Self::Synchronize,
            7 => Self::Offline,
            _ => Self::Uninit,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Uninit => "UNINIT",
            Self::BusSleep => "BUS_SLEEP",
            Self::PrepareBusSleep => "PREPARE_BUS_SLEEP",
            Self::ReadySleep => "READY_SLEEP",
            Self::NormalOperation => "NORMAL_OPERATION",
            Self::RepeatMessage => "REPEAT_MESSAGE",
            Self::Synchronize => "SYNCHRONIZE",
            Self::Offline => "OFFLINE",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchComMMode {
    #[default]
    NoCom,
    SilentCom,
    FullCom,
}

impl TestbenchComMMode {
    pub fn from_raw(value: u8) -> Self {
        match value {
            1 => Self::SilentCom,
            2 => Self::FullCom,
            _ => Self::NoCom,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::NoCom => "NO_COM",
            Self::SilentCom => "SILENT_COM",
            Self::FullCom => "FULL_COM",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchComMState {
    #[default]
    NoComNoPendingRequest,
    NoComRequestPending,
    FullComNetworkRequested,
    FullComReadySleep,
    SilentCom,
}

impl TestbenchComMState {
    pub fn from_raw(value: u8) -> Self {
        match value {
            1 => Self::NoComRequestPending,
            2 => Self::FullComNetworkRequested,
            3 => Self::FullComReadySleep,
            4 => Self::SilentCom,
            _ => Self::NoComNoPendingRequest,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchCanSmState {
    #[default]
    NoCom,
    SilentCom,
    FullCom,
    BusOff,
    ChangeBaudrate,
}

impl TestbenchCanSmState {
    pub fn from_raw(value: u8) -> Self {
        match value {
            1 => Self::SilentCom,
            2 => Self::FullCom,
            3 => Self::BusOff,
            4 => Self::ChangeBaudrate,
            _ => Self::NoCom,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchNmBusOffMode {
    Once,
    LatchOn,
    LatchOff,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchNmRxEndpoint {
    pub can_id: u32,
    pub extended: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchNmChannelCatalog {
    pub comm_channel_id: u8,
    pub controller_id: u8,
    pub channel_name: String,
    pub comm_channel_name: String,
    pub bus_type: String,
    pub nm_variant: String,
    pub passive_mode: bool,
    pub controllable_user: bool,
    pub can_nm_enabled: bool,
    pub tx_can_id: Option<u32>,
    pub tx_extended: bool,
    pub rx_endpoints: Vec<TestbenchNmRxEndpoint>,
    pub pdu_length: u8,
    pub node_id: u8,
    pub nid_position: String,
    pub cbv_position: String,
    pub node_detection_enabled: bool,
    pub msg_cycle_ms: u32,
    pub repeat_msg_ms: u32,
    pub timeout_ms: u32,
    pub wait_bus_sleep_ms: u32,
    pub bor_time_l1_ms: u32,
    pub bor_time_l2_ms: u32,
    pub bor_counter_l1_to_l2: u8,
    pub bor_tx_ensured_ms: u32,
    pub dem_busoff_event_id: Option<u16>,
    pub dem_busoff_event_name: Option<String>,
    pub dem_busoff_dtc_hex: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchNmCatalog {
    pub supports_sustained_bus_off: bool,
    pub passive_mode: bool,
    pub channels: Vec<TestbenchNmChannelCatalog>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchNmChannelState {
    pub comm_channel_id: u8,
    pub controller_id: u8,
    pub channel_name: String,
    pub comm_state: TestbenchComMState,
    pub comm_mode: TestbenchComMMode,
    pub cansm_state: TestbenchCanSmState,
    pub nm_state: TestbenchNmState,
    pub bor_counter: u8,
    pub local_request: bool,
    pub bus_off_sustained: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchChannel {
    pub controller_id: u8,
    pub name: String,
    pub physical_channel: String,
    pub fd_enabled: bool,
    pub nominal_bitrate: u32,
    pub data_bitrate: Option<u32>,
    pub brs: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchSignalKind {
    #[default]
    Integer,
    Float32,
    Uint8N,
    Boolean,
}

impl TestbenchSignalKind {
    pub fn from_native_type(native_type: &str) -> Self {
        match native_type.to_ascii_lowercase().as_str() {
            "float32" => Self::Float32,
            "uint8_n" => Self::Uint8N,
            "boolean" => Self::Boolean,
            _ => Self::Integer,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchSignalValue {
    Integer(i64),
    Float32(f64),
    Uint8N(String),
    Boolean(bool),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchSignal {
    pub id: String,
    pub name: String,
    pub com_signal_path: String,
    pub frame_path: String,
    pub start_bit: u16,
    pub bit_length: u16,
    pub big_endian: bool,
    pub signed: bool,
    pub native_type: String,
    #[serde(default)]
    pub signal_kind: TestbenchSignalKind,
    #[serde(default)]
    pub signal_group: Option<String>,
    pub initial_value: i64,
    #[serde(default)]
    pub initial_float: Option<f32>,
    #[serde(default)]
    pub initial_bytes_hex: Option<String>,
    pub min_value: i64,
    pub max_value: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchFrame {
    pub id: String,
    pub name: String,
    pub frame_path: String,
    pub can_if_pdu: String,
    pub channel_id: u8,
    pub channel_name: String,
    pub direction: TestbenchDirection,
    pub can_id: u32,
    pub extended: bool,
    pub fd: bool,
    pub accepts_fd: bool,
    pub dlc: u8,
    pub pdu_length: u8,
    pub frame_offset: u8,
    pub unused_byte: u8,
    pub period_ms: Option<u32>,
    pub gateway_target_channel: Option<u8>,
    pub gateway_target_can_id: Option<u32>,
    pub signals: Vec<TestbenchSignal>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchDid {
    pub did: u16,
    pub hex: String,
    pub name: String,
    pub built_in: bool,
    pub readable: bool,
    pub writable: bool,
    pub byte_length: Option<u16>,
    pub sessions: Vec<u8>,
    pub write_sessions: Vec<u8>,
    pub write_security_levels: Vec<u8>,
    pub nvm_backed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchSecurityLevel {
    pub level: u8,
    pub name: String,
    pub seed_size: u16,
    pub key_size: u16,
    pub max_attempts: Option<u8>,
    pub delay_ms: u32,
    pub boot_delay_ms: u32,
    pub reset_attempts_on_timeout: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchRoutineSubfunction {
    pub subfunction: u8,
    pub in_bytes: u16,
    pub out_bytes: u16,
    pub sessions: Vec<u8>,
    pub security_levels: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchRoutine {
    pub routine_id: u16,
    pub hex: String,
    pub name: String,
    pub supports_start: bool,
    pub supports_stop: bool,
    pub supports_results: bool,
    pub start_request_bytes: u16,
    pub stop_request_bytes: u16,
    pub result_request_bytes: u16,
    pub subfunctions: Vec<TestbenchRoutineSubfunction>,
    pub sessions: Vec<u8>,
    pub security_levels: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchSecurityLevelState {
    pub level: u8,
    pub failed_attempts: u8,
    pub cooldown_remaining_ms: u32,
    pub latest_seed_hex: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchFreezeFrameDid {
    pub did: u16,
    pub hex: String,
    pub name: String,
    pub byte_length: u16,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchDemEvent {
    pub event_id: u16,
    pub name: String,
    pub dtc: u32,
    pub dtc_hex: String,
    pub immediate: bool,
    #[serde(default)]
    pub aging_threshold: Option<u8>,
    #[serde(default)]
    pub freeze_frame_records: Vec<u8>,
    #[serde(default)]
    pub freeze_frame_dids: Vec<TestbenchFreezeFrameDid>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchDemInfo {
    pub status_mask: u8,
    #[serde(default)]
    pub snapshot_supported: bool,
    pub events: Vec<TestbenchDemEvent>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchDiagnosticInfo {
    pub channel_id: u8,
    pub channel_name: String,
    pub request_can_id: u32,
    pub request_extended: bool,
    pub request_fd: bool,
    pub response_can_id: u32,
    pub response_extended: bool,
    pub response_fd: bool,
    pub rx_max_dl: u8,
    pub tx_dl: u8,
    pub padding_byte: u8,
    pub p2_ms: u32,
    pub p2_star_ms: u32,
    pub s3_ms: u32,
    pub n_cr_ms: u32,
    pub buffer_bytes: u32,
    pub dids: Vec<TestbenchDid>,
    pub security_levels: Vec<TestbenchSecurityLevel>,
    pub routines: Vec<TestbenchRoutine>,
    pub dem: Option<TestbenchDemInfo>,
    pub persistence_enabled: bool,
    pub supported_services: Vec<u8>,
    pub planned_services: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchCatalog {
    pub profile: String,
    pub protocol_version: String,
    pub default_step_ms: u32,
    pub persistence_enabled: bool,
    pub channels: Vec<TestbenchChannel>,
    pub frames: Vec<TestbenchFrame>,
    pub diagnostic: Option<TestbenchDiagnosticInfo>,
    pub network_management: Option<TestbenchNmCatalog>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DecodedSignalValue {
    pub signal_id: String,
    pub signal_name: String,
    pub frame_id: String,
    pub frame_name: String,
    pub channel_id: u8,
    pub channel_name: String,
    pub direction: TestbenchDirection,
    #[serde(default)]
    pub signal_kind: TestbenchSignalKind,
    #[serde(default)]
    pub signal_group: Option<String>,
    pub raw_value: i64,
    #[serde(default)]
    pub float_value: Option<f32>,
    #[serde(default)]
    pub bytes_hex: Option<String>,
    #[serde(default)]
    pub bool_value: Option<bool>,
    #[serde(default)]
    pub display_value: String,
    pub hex_value: String,
    pub native_type: String,
    pub updated_epoch_ms: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchTraceKind {
    Can,
    Gateway,
    Nm,
    UdsRequest,
    UdsPositive,
    UdsNegative,
    System,
    Reject,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchTraceEntry {
    pub id: u64,
    pub epoch_ms: u64,
    pub channel_id: Option<u8>,
    pub channel_name: String,
    pub direction: String,
    pub can_id: Option<u32>,
    pub extended: bool,
    pub fd: bool,
    pub dlc: u8,
    pub payload_hex: String,
    pub frame_id: Option<String>,
    pub frame_name: Option<String>,
    pub kind: TestbenchTraceKind,
    #[serde(default)]
    pub is_nm: bool,
    pub summary: String,
    pub signals: Vec<DecodedSignalValue>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum UdsResponseStatus {
    Positive,
    Negative,
    Suppressed,
    NoResponse,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchDtcRecord {
    pub dtc: u32,
    pub dtc_hex: String,
    pub status_byte: u8,
    pub event_name: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchSnapshotDidItem {
    pub did: u16,
    pub did_hex: String,
    pub name: Option<String>,
    pub data_hex: String,
    pub byte_length: u16,
    pub decoded_u32: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchSnapshotRecord {
    pub record_number: u8,
    pub record_hex: String,
    pub did_count: u8,
    pub dids: Vec<TestbenchSnapshotDidItem>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchDtcSnapshotView {
    pub dtc: u32,
    pub dtc_hex: String,
    pub status_byte: u8,
    pub event_name: Option<String>,
    pub requested_record_number: Option<u8>,
    pub records: Vec<TestbenchSnapshotRecord>,
    pub parse_error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct UdsResponseView {
    pub epoch_ms: u64,
    pub request_hex: String,
    pub response_hex: Option<String>,
    pub status: UdsResponseStatus,
    pub service_id: u8,
    pub response_sid: Option<u8>,
    pub did: Option<u16>,
    pub did_hex: Option<String>,
    pub did_data_hex: Option<String>,
    pub did_decoded_u32: Option<u32>,
    pub session_id: Option<u8>,
    pub p2_ms: Option<u16>,
    pub p2_star_ms: Option<u32>,
    pub routine_id_hex: Option<String>,
    pub routine_subfunction: Option<u8>,
    pub routine_status_hex: Option<String>,
    pub security_seed_level: Option<u8>,
    pub security_seed_hex: Option<String>,
    pub security_unlocked_level: Option<u8>,
    pub dtc_subfunction: Option<u8>,
    pub dtc_status_availability_mask: Option<u8>,
    pub dtc_count: Option<u16>,
    pub dtc_records: Vec<TestbenchDtcRecord>,
    #[serde(default)]
    pub dtc_snapshot: Option<TestbenchDtcSnapshotView>,
    pub dtc_setting_on: Option<bool>,
    pub rcrrp_count: u32,
    pub nrc_code: Option<u8>,
    pub nrc_name: Option<String>,
    pub nrc_description_zh: Option<String>,
    pub nrc_description_en: Option<String>,
    pub frame_count: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuCanRequest {
    pub channel_id: u8,
    pub can_id: u32,
    pub extended: bool,
    pub fd: bool,
    pub frame_id: Option<String>,
    #[serde(default)]
    pub signal_values: BTreeMap<String, i64>,
    #[serde(default)]
    pub typed_signal_values: BTreeMap<String, TestbenchSignalValue>,
    pub raw_payload_hex: Option<String>,
    pub advance_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuUdsRequest {
    pub request_hex: String,
    pub label: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuComMRequest {
    pub channel_id: u8,
    pub requested: bool,
    pub advance_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuNmFrameRequest {
    pub channel_id: u8,
    pub source_node_id: u8,
    pub repeat_msg_request: bool,
    pub user_data_hex: Option<String>,
    pub advance_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuBusOffRequest {
    pub channel_id: u8,
    pub mode: TestbenchNmBusOffMode,
    pub advance_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchSessionSnapshot {
    pub state: TestbenchSessionState,
    pub freshness: TestbenchFreshness,
    pub stale_reason: Option<TestbenchStaleReason>,
    pub protocol_version: String,
    pub binary_path: Option<String>,
    pub source_directory: Option<String>,
    pub build_directory: Option<String>,
    pub epoch_ms: u64,
    pub active_session: u8,
    pub s3_remaining_ms: Option<u32>,
    pub active_security_level: u8,
    pub security_attempt_count: u8,
    pub security_delay_remaining_ms: u32,
    pub security_level_states: Vec<TestbenchSecurityLevelState>,
    pub dtc_setting_enabled: bool,
    pub nv_store_active: bool,
    pub nv_store_label: Option<String>,
    pub all_channels_bus_sleep: bool,
    pub nv_shutdown_committed: bool,
    pub catalog: Option<TestbenchCatalog>,
    pub channel_modes: BTreeMap<u8, TestbenchChannelMode>,
    pub nm_channels: Vec<TestbenchNmChannelState>,
    pub signals: Vec<DecodedSignalValue>,
    pub traces: Vec<TestbenchTraceEntry>,
    pub last_uds: Option<UdsResponseView>,
    pub raw_log_tail: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchBuildReport {
    pub binary_path: String,
    pub source_directory: String,
    pub build_directory: String,
    pub plan_fingerprint: String,
    pub log: String,
    pub snapshot: TestbenchSessionSnapshot,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchTurnResult {
    pub snapshot: TestbenchSessionSnapshot,
    pub new_traces: Vec<TestbenchTraceEntry>,
    pub uds_response: Option<UdsResponseView>,
    pub rejection: Option<String>,
}
