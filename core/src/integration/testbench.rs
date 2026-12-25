//! Interactive virtual ECU testbench engine driven over the mainline
//! `ecu_host_batch` (`PROTOCOL HostBatchV2`) binary and `ProcessOwner`.
//!
//! All signal bit packing/unpacking matches `runtime/bsw/comm/Com/src/Com.c`, and all
//! ISO-TP / UDS framing and NRC interpretation match `runtime/bsw/comm/CanTp/src/CanTp.c`
//! and `runtime/bsw/diag/Dcm/src/Dcm.c` (ISO 14229-1 / ISO 15765-2).

mod bridge;
mod catalog;
mod codec;
mod protocol;
mod replay;
mod session;
mod socketcan;
mod uds;

#[cfg(test)]
mod tests;

pub use bridge::{
    BridgeWireInbound, BridgeWireOutbound, DEFAULT_BRIDGE_TICK_MS, TcpJsonlTransport,
    VIRTUAL_BUS_PROTOCOL_ID, VirtualBusBridgeHandle, format_bridge_outbound_line,
    parse_bridge_inbound_line,
};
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
pub use replay::{
    MAX_REPLAY_FRAMES_PER_BATCH, MAX_REPLAY_SPAN_MS, ParsedTrace, ReplayPlanOptions, ReplaySegment,
    SAFE_REPLAY_FRAMES_PER_BATCH, SAFE_REPLAY_SPAN_MS, TraceCanFrame, detect_trace_format,
    format_rx_command, parse_asc_trace, parse_jsonl_trace, parse_trace, plan_replay_segments,
};
pub use session::{
    BridgeTickOutcome, BridgeTxFrame, ReplayExecutionOutput, VirtualEcuSession,
    VirtualEcuStartOptions, plan_build_fingerprint, reserve_testbench_work_directory,
};
#[cfg(target_os = "linux")]
pub use socketcan::LinuxSocketCan;
pub use socketcan::{
    CAN_EFF_FLAG, CAN_EFF_MASK, CAN_ERR_FLAG, CAN_MTU, CAN_RTR_FLAG, CAN_SFF_MASK, CANFD_BRS,
    CANFD_ESI, CANFD_MTU, CanBusFrame, CanBusTransport, decode_socketcan_packet,
    encode_can_frame_bytes, encode_canfd_frame_bytes, open_socketcan_transport,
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
    ExternalChanges,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale_factor: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale_offset: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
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
    #[serde(default)]
    pub timeout_ms: Option<u32>,
    #[serde(default)]
    pub first_timeout_ms: Option<u32>,
    pub gateway_target_channel: Option<u8>,
    pub gateway_target_can_id: Option<u32>,
    pub signals: Vec<TestbenchSignal>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchOsTaskCatalog {
    pub name: String,
    pub priority: u8,
    pub kind: String,
    pub period_ms: Option<u32>,
    pub entity_count: u32,
    pub entities: Vec<String>,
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchRestartResponseTiming {
    BeforeReset,
    AfterReset,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchBootloaderType {
    OemBoot,
    SysBoot,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchSubfunctionAccess {
    pub subfunction: u8,
    pub sessions: Vec<u8>,
    pub security_levels: Vec<u8>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchCommunicationControlInfo {
    pub enabled: bool,
    pub control_types: Vec<u8>,
    pub communication_types: Vec<u8>,
    pub subnets: Vec<u8>,
    pub sessions: Vec<u8>,
    pub security_levels: Vec<u8>,
    pub subfunction_access: Vec<TestbenchSubfunctionAccess>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchEcuResetTypeInfo {
    pub reset_type: u8,
    pub name: String,
    pub response_timing: TestbenchRestartResponseTiming,
    pub sessions: Vec<u8>,
    pub security_levels: Vec<u8>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchEcuResetInfo {
    pub enabled: bool,
    pub reset_types: Vec<TestbenchEcuResetTypeInfo>,
    pub sessions: Vec<u8>,
    pub security_levels: Vec<u8>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchProgrammingSessionInfo {
    pub enabled: bool,
    pub boot_type: Option<TestbenchBootloaderType>,
    pub response_timing: Option<TestbenchRestartResponseTiming>,
    pub sessions: Vec<u8>,
    pub security_levels: Vec<u8>,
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
    #[serde(default)]
    pub communication_control: TestbenchCommunicationControlInfo,
    #[serde(default)]
    pub ecu_reset: TestbenchEcuResetInfo,
    #[serde(default)]
    pub programming_session: TestbenchProgrammingSessionInfo,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchLinFrameCatalog {
    pub path: String,
    pub name: String,
    pub frame_id: u8,
    pub pid: u8,
    pub direction: String,
    pub length: u8,
    pub checksum_model: String,
    pub kind: String,
    pub slave_response_supported: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchLinScheduleCatalog {
    pub path: String,
    pub name: String,
    pub handle: u8,
    pub run_once: bool,
    pub entry_count: u16,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchLinChannelCatalog {
    pub channel_key: String,
    pub lin_if_channel_path: String,
    pub name: String,
    pub comm_channel_id: u8,
    pub lin_channel_id: u8,
    pub baudrate: u32,
    pub main_period_ms: u32,
    pub wakeup_support: bool,
    pub has_trcv: bool,
    pub schedule_request_supported: bool,
    pub frames: Vec<TestbenchLinFrameCatalog>,
    pub schedules: Vec<TestbenchLinScheduleCatalog>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchLinReceptionStatus {
    TxOk,
    RxOk,
    RxNoResponse,
    RxError,
    Operational,
    SleepFrame,
    #[default]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchLinStagedResponse {
    pub lin_channel_id: u8,
    pub frame_id: u8,
    pub payload_hex: String,
    pub length: u8,
    pub corrupt_checksum: bool,
    pub staged_epoch_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchLinChannelState {
    pub channel_key: String,
    pub name: String,
    pub comm_channel_id: u8,
    pub lin_channel_id: u8,
    pub lin_status: String,
    pub linif_operational: bool,
    pub linsm_mode: String,
    pub active_schedule_handle: u8,
    pub active_schedule_name: Option<String>,
    pub requested_schedule_handle: Option<u8>,
    pub schedule_pending: bool,
    pub has_last_slot: bool,
    pub last_schedule_handle: Option<u8>,
    pub last_entry_index: Option<u16>,
    pub next_entry_index: Option<u16>,
    pub remaining_ticks: Option<u16>,
    pub wakeup_support: bool,
    pub wakeup_pending: bool,
    pub wakeup_pending_sm: bool,
    pub sleep_pending_sm: bool,
    pub comm_mode: TestbenchComMMode,
    pub dropped_frames: u32,
    pub observed: bool,
    pub sampled_epoch_ms: Option<u64>,
    pub staged_responses: Vec<TestbenchLinStagedResponse>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchLinTraceDetails {
    pub channel_key: String,
    pub lin_channel_id: u8,
    pub comm_channel_id: u8,
    pub frame_id: u8,
    pub pid: u8,
    pub checksum_model: String,
    pub wire_checksum: u8,
    pub reception_status: TestbenchLinReceptionStatus,
    pub has_wire_bytes: bool,
    pub payload_valid: bool,
    pub is_sleep_frame: bool,
    pub schedule_handle: Option<u8>,
    pub schedule_name: Option<String>,
    pub entry_index: Option<u16>,
    pub sequence: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuLinSetSlaveResponseRequest {
    pub channel_key: String,
    pub lin_channel_id: u8,
    pub frame_id: u8,
    pub payload_hex: String,
    #[serde(default)]
    pub corrupt_checksum: bool,
    pub advance_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuLinClearSlaveResponseRequest {
    pub channel_key: String,
    pub lin_channel_id: u8,
    pub frame_id: u8,
    pub advance_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuLinWakeupRequest {
    pub channel_key: String,
    pub lin_channel_id: u8,
    pub advance_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuLinScheduleRequest {
    pub channel_key: String,
    pub comm_channel_id: u8,
    pub schedule_handle: u8,
    pub advance_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuLinModeRequest {
    pub channel_key: String,
    pub comm_channel_id: u8,
    pub full_com: bool,
    pub advance_ms: Option<u32>,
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
    #[serde(default)]
    pub lin_channels: Vec<TestbenchLinChannelCatalog>,
    #[serde(default)]
    pub os_tasks: Vec<TestbenchOsTaskCatalog>,
    #[serde(default)]
    pub counter_tick_ms: u32,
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
    Lin,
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
    #[serde(default)]
    pub lin: Option<TestbenchLinTraceDetails>,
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
    #[serde(default)]
    pub comm_control_type: Option<u8>,
    #[serde(default)]
    pub comm_control_comm_type: Option<u8>,
    #[serde(default)]
    pub comm_control_subnet: Option<u8>,
    #[serde(default)]
    pub ecu_reset_type: Option<u8>,
    #[serde(default)]
    pub power_down_time: Option<u8>,
    #[serde(default)]
    pub bootloader_handoff_ready: Option<bool>,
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchTraceFormat {
    Auto,
    Asc,
    Jsonl,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum TestbenchBridgeTransport {
    TcpJsonl,
    SocketCan,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchOsTaskObservation {
    pub name: String,
    pub priority: u8,
    pub kind: String,
    pub period_ms: Option<u32>,
    pub entity_count: u32,
    pub estimated_cycles: u64,
    pub entities: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchRxTimeoutState {
    pub frame_id: String,
    pub frame_name: String,
    pub channel_id: u8,
    pub channel_name: String,
    pub can_id: u32,
    pub extended: bool,
    pub timeout_ms: u32,
    pub first_timeout_ms: u32,
    pub muted: bool,
    pub last_rx_epoch_ms: Option<u64>,
    pub elapsed_since_rx_ms: u64,
    pub timed_out: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchDtcSummary {
    pub available: bool,
    pub queried_epoch_ms: Option<u64>,
    pub confirmed_count: u32,
    pub pending_count: u32,
    pub total_configured: u32,
    pub active_dtcs: Vec<TestbenchDtcRecord>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchRuntimeObservation {
    pub epoch_ms: u64,
    pub tick_count: u64,
    pub os_tasks: Vec<TestbenchOsTaskObservation>,
    pub rx_timeouts: Vec<TestbenchRxTimeoutState>,
    pub dtc_summary: TestbenchDtcSummary,
    pub muted_rx_frames: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuRxMuteRequest {
    pub frame_id: String,
    pub muted: bool,
    pub advance_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuTraceReplayRequest {
    pub content: String,
    pub source_label: Option<String>,
    pub format: Option<TestbenchTraceFormat>,
    pub chunk_span_ms: Option<u32>,
    pub max_frames_per_chunk: Option<u16>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchTraceReplaySummary {
    pub format: String,
    pub source_label: String,
    pub total_frames: u32,
    pub dispatched_frames: u32,
    pub muted_frames: u32,
    pub rejected_frames: u32,
    pub tx_frames: u32,
    pub segments_executed: u32,
    pub start_epoch_ms: u64,
    pub end_epoch_ms: u64,
    pub duration_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuBridgeStartRequest {
    pub transport: TestbenchBridgeTransport,
    pub endpoint: String,
    pub channel_id: u8,
    pub tick_ms: Option<u32>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchBridgeStatus {
    pub running: bool,
    pub transport: Option<TestbenchBridgeTransport>,
    pub endpoint: Option<String>,
    pub channel_id: u8,
    pub tick_ms: u32,
    pub connected_clients: u32,
    pub rx_frames: u64,
    pub tx_frames: u64,
    pub dropped_frames: u64,
    pub last_error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchSessionSnapshot {
    pub state: TestbenchSessionState,
    pub freshness: TestbenchFreshness,
    pub stale_reason: Option<TestbenchStaleReason>,
    #[serde(default)]
    pub external_changes: Vec<String>,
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
    #[serde(default)]
    pub lin_channels: Vec<TestbenchLinChannelState>,
    #[serde(default)]
    pub lin_dropped_events: u32,
    #[serde(default)]
    pub session_id: Option<String>,
    pub signals: Vec<DecodedSignalValue>,
    pub traces: Vec<TestbenchTraceEntry>,
    pub last_uds: Option<UdsResponseView>,
    pub raw_log_tail: Vec<String>,
    #[serde(default)]
    pub runtime_observation: Option<TestbenchRuntimeObservation>,
    #[serde(default)]
    pub bridge_status: Option<TestbenchBridgeStatus>,
    #[serde(default)]
    pub last_replay_summary: Option<TestbenchTraceReplaySummary>,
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
