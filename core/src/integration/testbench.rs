//! Interactive virtual ECU testbench engine driven over the mainline
//! `ecu_host_batch` (`PROTOCOL HostBatchV2`) binary and `ProcessOwner`.
//!
//! All signal bit packing/unpacking matches `runtime/bsw/src/Com.c`, and all
//! ISO-TP / UDS framing and NRC interpretation match `runtime/bsw/src/CanTp.c`
//! and `runtime/bsw/src/Dcm.c` (ISO 14229-1 / ISO 15765-2).

use super::can_id;
use super::{PlanDescription, SignalChannel};
use crate::LocalizedText;
use crate::execution::{OwnedProcess, ProcessOwner, ProcessSpec};
use crate::generator::output::{remove_dir_all_best_effort, reserve_directory};
use crate::target::strip_windows_verbatim_prefix;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, VecDeque};
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const MAX_TRACES: usize = 200;
const MAX_RAW_LOGS: usize = 300;
const SESSION_LIFETIME: Duration = Duration::from_secs(2 * 60 * 60);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(10);
const POLL_INTERVAL: Duration = Duration::from_millis(5);
const DCM_SESSION_DID: u16 = 0xF186;
const DCM_BUFFER_MAX: usize = 256;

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

impl TestbenchChannelMode {
    fn as_protocol_str(self) -> &'static str {
        match self {
            Self::Started => "STARTED",
            Self::Stopped => "STOPPED",
            Self::Offline => "OFFLINE",
            Self::BusOff => "BUS_OFF",
        }
    }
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

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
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
    pub initial_value: i64,
    pub min_value: i64,
    pub max_value: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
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
    pub sessions: Vec<u8>,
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
    pub supported_services: Vec<u8>,
    pub planned_services: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchCatalog {
    pub profile: String,
    pub default_step_ms: u32,
    pub channels: Vec<TestbenchChannel>,
    pub frames: Vec<TestbenchFrame>,
    pub diagnostic: Option<TestbenchDiagnosticInfo>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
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
    pub raw_value: i64,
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
    UdsRequest,
    UdsPositive,
    UdsNegative,
    System,
    Reject,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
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
pub struct UdsResponseView {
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
    pub nrc_code: Option<u8>,
    pub nrc_name: Option<String>,
    pub nrc_description_zh: Option<String>,
    pub nrc_description_en: Option<String>,
    pub frame_count: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct VirtualEcuCanRequest {
    pub channel_id: u8,
    pub can_id: u32,
    pub extended: bool,
    pub fd: bool,
    pub frame_id: Option<String>,
    pub signal_values: BTreeMap<String, i64>,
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
pub struct TestbenchSessionSnapshot {
    pub state: TestbenchSessionState,
    pub freshness: TestbenchFreshness,
    pub stale_reason: Option<TestbenchStaleReason>,
    pub binary_path: Option<String>,
    pub source_directory: Option<String>,
    pub build_directory: Option<String>,
    pub epoch_ms: u64,
    pub active_session: u8,
    pub catalog: Option<TestbenchCatalog>,
    pub channel_modes: BTreeMap<u8, TestbenchChannelMode>,
    pub signals: Vec<DecodedSignalValue>,
    pub traces: Vec<TestbenchTraceEntry>,
    pub last_uds: Option<UdsResponseView>,
    pub raw_log_tail: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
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

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TestbenchTurnResult {
    pub snapshot: TestbenchSessionSnapshot,
    pub new_traces: Vec<TestbenchTraceEntry>,
    pub uds_response: Option<UdsResponseView>,
    pub rejection: Option<String>,
}

/// Reserves a private managed staging directory for one-click testbench builds.
pub fn reserve_testbench_work_directory() -> Result<PathBuf, LocalizedText> {
    Ok(strip_windows_verbatim_prefix(&reserve_directory(
        &std::env::temp_dir(),
        "autra-testbench",
        OsStr::new("work"),
    )?))
}

/// Computes a deterministic SHA-256 identity binding a build artifact to the
/// exact saved configuration plan, workspace sources, and target.
pub fn plan_build_fingerprint(
    plan: &PlanDescription,
    workspace_fingerprint: &str,
    target_id: &str,
) -> Result<String, LocalizedText> {
    let serialized = serde_json::to_vec(plan).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    hasher.update(target_id.as_bytes());
    hasher.update(b"\0");
    hasher.update(workspace_fingerprint.as_bytes());
    hasher.update(b"\0");
    hasher.update(&serialized);
    Ok(format_hex_lower(&hasher.finalize()))
}

fn short_name(path: &str) -> &str {
    path.rsplit_once('/').map_or(path, |(_, tail)| tail)
}

fn is_signed_native_type(native_type: &str) -> bool {
    matches!(
        native_type.to_ascii_lowercase().as_str(),
        "sint8" | "sint16" | "sint32"
    )
}

pub fn signal_value_bounds(bit_length: u16, signed: bool) -> (i64, i64) {
    let bits = u32::from(bit_length.clamp(1, 32));
    if signed {
        if bits == 1 {
            (-1, 0)
        } else {
            let max = (1i64 << (bits - 1)) - 1;
            let min = -(1i64 << (bits - 1));
            (min, max)
        }
    } else {
        let max = (1i64 << bits) - 1;
        (0, max)
    }
}

pub fn is_valid_wire_length(fd: bool, length: usize) -> bool {
    if !fd {
        length <= 8
    } else {
        matches!(length, 0..=8 | 12 | 16 | 20 | 24 | 32 | 48 | 64)
    }
}

pub fn round_up_wire_length(fd: bool, length: usize) -> Result<usize, LocalizedText> {
    if !fd {
        if length <= 8 {
            return Ok(length);
        }
        return Err(crate::product_message!(
            "backend.testbench.invalid_dlc",
            "length" => length
        ));
    }
    for valid in [0usize, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64] {
        if valid >= length {
            return Ok(valid);
        }
    }
    Err(crate::product_message!(
        "backend.testbench.invalid_dlc",
        "length" => length
    ))
}

impl TestbenchCatalog {
    pub fn from_plan(description: &PlanDescription) -> Self {
        let mut channels = Vec::new();
        let mut channel_id_by_physical = BTreeMap::<String, (u8, String)>::new();

        if let Some(comm) = &description.communication_runtime {
            for ch in &comm.channels {
                let label = format!("CAN{}", ch.controller_id);
                channel_id_by_physical.insert(
                    ch.physical_channel.clone(),
                    (ch.controller_id, label.clone()),
                );
                channels.push(TestbenchChannel {
                    controller_id: ch.controller_id,
                    name: label,
                    physical_channel: ch.physical_channel.clone(),
                    fd_enabled: ch.data_bitrate.is_some(),
                    nominal_bitrate: ch.nominal_bitrate,
                    data_bitrate: ch.data_bitrate,
                    brs: ch.brs,
                });
            }
        }
        if channels.is_empty() {
            channels.push(TestbenchChannel {
                controller_id: 0,
                name: "CAN0".into(),
                physical_channel: "CAN0".into(),
                fd_enabled: false,
                nominal_bitrate: 500_000,
                data_bitrate: None,
                brs: false,
            });
        }
        channels.sort_by_key(|ch| ch.controller_id);

        let resolve_signal_channel = |signal: &SignalChannel| -> (u8, String) {
            if let Some(composition) = &description.composition
                && let Some(ep) = composition
                    .network_endpoints
                    .iter()
                    .find(|ep| ep.transport.can_if_pdu == signal.can_if_pdu)
                && let Some(found) = channel_id_by_physical.get(&ep.channel)
            {
                return found.clone();
            }
            (channels[0].controller_id, channels[0].name.clone())
        };

        let mut gateway_by_rx_pdu = BTreeMap::<String, (u8, u32)>::new();
        for route in &description.routes {
            if let Some(gw) = &route.gateway {
                let tx_ch = channel_id_by_physical
                    .get(&gw.transmit.channel)
                    .map_or(0, |(id, _)| *id);
                gateway_by_rx_pdu.insert(
                    gw.receive.can_if_pdu.clone(),
                    (tx_ch, gw.transmit.can_id & can_id::EXTENDED_MAX),
                );
            }
        }

        let mut frames_by_key = BTreeMap::<(u8, String), TestbenchFrame>::new();
        for sig in &description.signals {
            let dir_key = if sig.receive { 0u8 } else { 1u8 };
            let key = (dir_key, sig.can_if_pdu.clone());
            let (channel_id, channel_name) = resolve_signal_channel(sig);
            let gw_target = if sig.receive {
                gateway_by_rx_pdu.get(&sig.can_if_pdu).copied()
            } else {
                None
            };
            let entry = frames_by_key.entry(key).or_insert_with(|| TestbenchFrame {
                id: sig.can_if_pdu.clone(),
                name: short_name(&sig.frame).to_owned(),
                frame_path: sig.frame.clone(),
                can_if_pdu: sig.can_if_pdu.clone(),
                channel_id,
                channel_name,
                direction: if sig.receive {
                    TestbenchDirection::Rx
                } else {
                    TestbenchDirection::Tx
                },
                can_id: sig.can_id,
                extended: sig.extended,
                fd: sig.fd,
                accepts_fd: sig.accepts_fd,
                dlc: sig.dlc,
                pdu_length: sig.pdu_length,
                frame_offset: sig.frame_offset,
                unused_byte: sig.unused_byte,
                period_ms: sig.transmit_period_ms,
                gateway_target_channel: gw_target.map(|(ch, _)| ch),
                gateway_target_can_id: gw_target.map(|(_, id)| id),
                signals: Vec::new(),
            });
            let signed = is_signed_native_type(&sig.native_type);
            let (min_value, max_value) = signal_value_bounds(sig.bit_length, signed);
            entry.signals.push(TestbenchSignal {
                id: sig.com_signal.clone(),
                name: short_name(&sig.signal).to_owned(),
                com_signal_path: sig.com_signal.clone(),
                frame_path: sig.frame.clone(),
                start_bit: sig.start_bit,
                bit_length: sig.bit_length,
                big_endian: sig.big_endian,
                signed,
                native_type: sig.native_type.clone(),
                initial_value: sig.initial_value,
                min_value,
                max_value,
            });
        }

        // Include direct PduR gateway endpoints that have no COM signals.
        for route in &description.routes {
            let Some(gw) = &route.gateway else {
                continue;
            };
            let rx_ch = channel_id_by_physical
                .get(&gw.receive.channel)
                .cloned()
                .unwrap_or_else(|| (channels[0].controller_id, channels[0].name.clone()));
            let tx_ch = channel_id_by_physical
                .get(&gw.transmit.channel)
                .cloned()
                .unwrap_or_else(|| (channels[0].controller_id, channels[0].name.clone()));
            let rx_raw_id = gw.receive.can_id & can_id::EXTENDED_MAX;
            let tx_raw_id = gw.transmit.can_id & can_id::EXTENDED_MAX;
            frames_by_key
                .entry((0, gw.receive.can_if_pdu.clone()))
                .or_insert_with(|| TestbenchFrame {
                    id: gw.receive.can_if_pdu.clone(),
                    name: short_name(&gw.receive.can_if_pdu).to_owned(),
                    frame_path: gw.receive.can_if_pdu.clone(),
                    can_if_pdu: gw.receive.can_if_pdu.clone(),
                    channel_id: rx_ch.0,
                    channel_name: rx_ch.1,
                    direction: TestbenchDirection::Rx,
                    can_id: rx_raw_id,
                    extended: (gw.receive.can_id & can_id::EXTENDED) != 0,
                    fd: gw.receive.fd_trigger || (gw.receive.can_id & can_id::FD) != 0,
                    accepts_fd: gw.receive.accepts_fd,
                    dlc: gw.receive.length,
                    pdu_length: gw.receive.length,
                    frame_offset: 0,
                    unused_byte: 0,
                    period_ms: None,
                    gateway_target_channel: Some(tx_ch.0),
                    gateway_target_can_id: Some(tx_raw_id),
                    signals: Vec::new(),
                });
            frames_by_key
                .entry((1, gw.transmit.can_if_pdu.clone()))
                .or_insert_with(|| TestbenchFrame {
                    id: gw.transmit.can_if_pdu.clone(),
                    name: short_name(&gw.transmit.can_if_pdu).to_owned(),
                    frame_path: gw.transmit.can_if_pdu.clone(),
                    can_if_pdu: gw.transmit.can_if_pdu.clone(),
                    channel_id: tx_ch.0,
                    channel_name: tx_ch.1,
                    direction: TestbenchDirection::Tx,
                    can_id: tx_raw_id,
                    extended: (gw.transmit.can_id & can_id::EXTENDED) != 0,
                    fd: gw.transmit.fd_trigger || (gw.transmit.can_id & can_id::FD) != 0,
                    accepts_fd: gw.transmit.accepts_fd,
                    dlc: gw.transmit.length,
                    pdu_length: gw.transmit.length,
                    frame_offset: 0,
                    unused_byte: 0,
                    period_ms: None,
                    gateway_target_channel: None,
                    gateway_target_can_id: None,
                    signals: Vec::new(),
                });
        }

        let mut frames: Vec<TestbenchFrame> = frames_by_key.into_values().collect();
        frames.sort_by(|a, b| {
            (
                a.channel_id,
                a.direction != TestbenchDirection::Rx,
                a.can_id,
            )
                .cmp(&(
                    b.channel_id,
                    b.direction != TestbenchDirection::Rx,
                    b.can_id,
                ))
        });

        let diagnostic = description.diagnostic_transport.as_ref().map(|tp| {
            let (channel_id, channel_name) = channel_id_by_physical
                .get(&tp.physical_channel)
                .cloned()
                .unwrap_or_else(|| (channels[0].controller_id, channels[0].name.clone()));
            let mut dids = Vec::new();
            if let Some(diag) = &description.diagnostic {
                dids.push(TestbenchDid {
                    did: diag.did,
                    hex: format!("0x{:04X}", diag.did),
                    name: short_name(&diag.did_object).to_owned(),
                    built_in: false,
                    sessions: diag.sessions.clone(),
                });
            }
            dids.push(TestbenchDid {
                did: DCM_SESSION_DID,
                hex: format!("0x{DCM_SESSION_DID:04X}"),
                name: "ActiveDiagnosticSession".into(),
                built_in: true,
                sessions: vec![0x01, 0x03],
            });
            TestbenchDiagnosticInfo {
                channel_id,
                channel_name,
                request_can_id: tp.request_can_id,
                request_extended: tp.request_extended,
                request_fd: tp.request_fd,
                response_can_id: tp.response_can_id,
                response_extended: tp.response_extended,
                response_fd: tp.response_fd,
                rx_max_dl: tp.rx_max_dl,
                tx_dl: tp.tx_dl,
                padding_byte: tp.padding,
                p2_ms: tp.p2_ms,
                p2_star_ms: tp.p2_star_ms,
                s3_ms: tp.s3_ms,
                n_cr_ms: tp.n_cr_ms,
                buffer_bytes: tp.buffer_bytes,
                dids,
                supported_services: vec![0x10, 0x3E, 0x22],
                planned_services: vec![0x2E, 0x27, 0x31, 0x19, 0x14],
            }
        });

        let mut app_periods: Vec<u32> = Vec::new();
        if let Some(composition) = &description.composition {
            for comp in &composition.components {
                for runnable in &comp.runnables {
                    if let Some(ms) = runnable.period_ms
                        && ms > 0
                    {
                        app_periods.push(ms);
                    }
                }
            }
        }
        let default_step_ms = if let Some(ms) = app_periods.into_iter().min() {
            ms.clamp(1, 1000)
        } else {
            description
                .schedule
                .entities
                .iter()
                .map(|entity| entity.period_ms)
                .filter(|&ms| ms > 0)
                .max()
                .unwrap_or(10)
                .clamp(1, 1000)
        };

        Self {
            profile: description.profile.clone(),
            default_step_ms,
            channels,
            frames,
            diagnostic,
        }
    }

    pub fn channel_name(&self, controller_id: u8) -> String {
        self.channels
            .iter()
            .find(|ch| ch.controller_id == controller_id)
            .map(|ch| ch.name.clone())
            .unwrap_or_else(|| format!("CAN{controller_id}"))
    }

    pub fn find_frame_by_bus(
        &self,
        channel_id: u8,
        can_id_val: u32,
        extended: bool,
        direction: TestbenchDirection,
    ) -> Option<&TestbenchFrame> {
        self.frames.iter().find(|frame| {
            frame.channel_id == channel_id
                && frame.can_id == can_id_val
                && frame.extended == extended
                && frame.direction == direction
        })
    }
}

/// Bit coordinate matching `Com_Bit` in `runtime/bsw/src/Com.c`.
fn com_bit_position(start_bit: u16, big_endian: bool, ordinal: u16) -> u16 {
    if big_endian {
        ((start_bit ^ 7) + ordinal) ^ 7
    } else {
        start_bit + ordinal
    }
}

/// Bit shift matching `Com_Shift` in `runtime/bsw/src/Com.c`.
fn com_bit_shift(bit_length: u16, big_endian: bool, ordinal: u16) -> u16 {
    if big_endian {
        bit_length.saturating_sub(1).saturating_sub(ordinal)
    } else {
        ordinal
    }
}

/// Packs configured signal values into a CAN / CAN FD wire payload matching
/// `runtime/bsw/src/Com.c` (`Com_Pack`) plus `CanIf` `frame_offset`.
pub fn encode_frame_signals(
    frame: &TestbenchFrame,
    overrides: &BTreeMap<String, i64>,
) -> Result<Vec<u8>, LocalizedText> {
    let wire_len = round_up_wire_length(
        frame.fd || frame.dlc > 8,
        usize::from(frame.dlc).max(usize::from(frame.frame_offset) + usize::from(frame.pdu_length)),
    )?;
    let mut payload = vec![0u8; wire_len];
    let pdu_start = usize::from(frame.frame_offset);
    let pdu_end = (pdu_start + usize::from(frame.pdu_length)).min(wire_len);
    for byte in &mut payload[pdu_start..pdu_end] {
        *byte = frame.unused_byte;
    }

    for sig in &frame.signals {
        let value = overrides
            .get(&sig.id)
            .or_else(|| overrides.get(&sig.name))
            .copied()
            .unwrap_or(sig.initial_value);
        if value < sig.min_value || value > sig.max_value {
            return Err(crate::product_message!(
                "backend.testbench.signal_out_of_range",
                "signal" => &sig.name,
                "value" => value,
                "min" => sig.min_value,
                "max" => sig.max_value
            ));
        }
        let width = u32::from(sig.bit_length.clamp(1, 32));
        let mask: u64 = if width == 32 {
            u64::from(u32::MAX)
        } else {
            (1u64 << width) - 1
        };
        let encoded = (value as u64) & mask;
        for ordinal in 0..sig.bit_length {
            let pdu_bit = com_bit_position(sig.start_bit, sig.big_endian, ordinal);
            let byte_offset = pdu_start + usize::from(pdu_bit / 8);
            if byte_offset >= wire_len {
                continue;
            }
            let bit_mask = 1u8 << (pdu_bit % 8);
            let shift = com_bit_shift(sig.bit_length, sig.big_endian, ordinal);
            if ((encoded >> shift) & 1) != 0 {
                payload[byte_offset] |= bit_mask;
            } else {
                payload[byte_offset] &= !bit_mask;
            }
        }
    }
    Ok(payload)
}

/// Unpacks all configured signals of `frame` from a CAN / CAN FD wire payload,
/// matching `runtime/bsw/src/Com.c` (`Com_Unpack`, `Com_Extend`, `Com_Signed`).
pub fn decode_frame_signals(
    frame: &TestbenchFrame,
    payload: &[u8],
    epoch_ms: u64,
) -> Vec<DecodedSignalValue> {
    let pdu_start = usize::from(frame.frame_offset);
    let mut decoded = Vec::with_capacity(frame.signals.len());
    for sig in &frame.signals {
        let mut raw: u32 = 0;
        let mut complete = true;
        for ordinal in 0..sig.bit_length {
            let pdu_bit = com_bit_position(sig.start_bit, sig.big_endian, ordinal);
            let byte_offset = pdu_start + usize::from(pdu_bit / 8);
            let Some(&byte) = payload.get(byte_offset) else {
                complete = false;
                break;
            };
            let bit_val = u32::from((byte >> (pdu_bit % 8)) & 1);
            let shift = com_bit_shift(sig.bit_length, sig.big_endian, ordinal);
            raw |= bit_val << shift;
        }
        if !complete {
            continue;
        }
        let width = u32::from(sig.bit_length.clamp(1, 32));
        let mask: u32 = if width == 32 {
            u32::MAX
        } else {
            (1u32 << width) - 1
        };
        let raw_masked = raw & mask;
        let value = if sig.signed && raw_masked > (mask >> 1) {
            let extended = raw_masked | !mask;
            i64::from(extended as i32)
        } else {
            i64::from(raw_masked)
        };
        let hex_digits = (usize::from(sig.bit_length).div_ceil(4)).max(2);
        decoded.push(DecodedSignalValue {
            signal_id: sig.id.clone(),
            signal_name: sig.name.clone(),
            frame_id: frame.id.clone(),
            frame_name: frame.name.clone(),
            channel_id: frame.channel_id,
            channel_name: frame.channel_name.clone(),
            direction: frame.direction,
            raw_value: value,
            hex_value: format!("0x{raw_masked:0width$X}", width = hex_digits),
            native_type: sig.native_type.clone(),
            updated_epoch_ms: epoch_ms,
        });
    }
    decoded
}

pub fn parse_hex_bytes(input: &str) -> Result<Vec<u8>, LocalizedText> {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed == "-" {
        return Ok(Vec::new());
    }
    let mut out = Vec::with_capacity(trimmed.len() / 2);
    for token in trimmed.split(|c: char| c.is_whitespace() || matches!(c, ',' | '-' | ':' | ';')) {
        if token.is_empty() {
            continue;
        }
        let hex_part = token
            .strip_prefix("0x")
            .or_else(|| token.strip_prefix("0X"))
            .unwrap_or(token);
        if hex_part.is_empty() || !hex_part.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(crate::product_message!(
                "backend.testbench.invalid_hex",
                "detail" => token
            ));
        }
        if !hex_part.len().is_multiple_of(2) {
            return Err(crate::product_message!(
                "backend.testbench.invalid_hex",
                "detail" => format!("{token} (odd number of hex digits)")
            ));
        }
        for pair in hex_part.as_bytes().as_chunks::<2>().0 {
            let s = std::str::from_utf8(pair).map_err(|error| {
                crate::product_message!("backend.testbench.invalid_hex", "detail" => error.to_string())
            })?;
            let val = u8::from_str_radix(s, 16).map_err(
                |_| crate::product_message!("backend.testbench.invalid_hex", "detail" => s),
            )?;
            out.push(val);
        }
    }
    Ok(out)
}

pub fn format_hex_spaced(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return "-".into();
    }
    let mut out = String::with_capacity(bytes.len() * 3 - 1);
    for (idx, b) in bytes.iter().enumerate() {
        if idx > 0 {
            out.push(' ');
        }
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02X}");
    }
    out
}

pub fn format_hex_lower(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return "-".into();
    }
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// ISO 14229-1 Negative Response Code explanations (zh-CN + en).
pub fn explain_nrc(code: u8) -> (&'static str, &'static str, &'static str) {
    match code {
        0x10 => (
            "generalReject",
            "一般拒绝：ECU 拒绝执行该诊断服务",
            "General reject: ECU rejected the diagnostic service",
        ),
        0x11 => (
            "serviceNotSupported",
            "服务不支持：当前 ECU 固件未启用该 UDS 服务（M2 扩展服务尚未启用）",
            "Service not supported by this ECU configuration",
        ),
        0x12 => (
            "subFunctionNotSupported",
            "子功能不支持：该服务不支持所请求的子功能字节",
            "Sub-function not supported for this service",
        ),
        0x13 => (
            "incorrectMessageLengthOrInvalidFormat",
            "报文长度或格式无效：请检查请求字节数与参数格式",
            "Incorrect message length or invalid format",
        ),
        0x14 => (
            "responseTooLong",
            "响应超长：响应数据超出配置的诊断缓冲区大小",
            "Response exceeds configured diagnostic buffer size",
        ),
        0x21 => (
            "busyRepeatRequest",
            "ECU 忙：请稍后重试当前诊断请求",
            "ECU busy; repeat the request",
        ),
        0x22 => (
            "conditionsNotCorrect",
            "前置条件不满足：当前 ECU 状态不允许执行该服务",
            "Conditions not correct for this operation",
        ),
        0x24 => (
            "requestSequenceError",
            "请求顺序错误：未按规定流程先后发送前置请求",
            "Request sequence error",
        ),
        0x25 => (
            "noResponseFromSubnetComponent",
            "子网组件无响应",
            "No response from subnet component",
        ),
        0x26 => (
            "failurePreventsExecutionOfRequestedAction",
            "内部故障阻止执行请求操作",
            "Failure prevents execution of requested action",
        ),
        0x31 => (
            "requestOutOfRange",
            "请求超出范围：目标 DID 未配置或参数超出允许区间",
            "Request out of range: DID not configured or parameter out of bounds",
        ),
        0x33 => (
            "securityAccessDenied",
            "安全访问被拒绝：需先通过 0x27 安全解锁（M2 规划能力）",
            "Security access denied",
        ),
        0x35 => ("invalidKey", "安全密钥无效", "Invalid security key"),
        0x36 => (
            "exceededNumberOfAttempts",
            "安全解锁尝试次数超限",
            "Exceeded number of security attempts",
        ),
        0x37 => (
            "requiredTimeDelayNotExpired",
            "安全惩罚延时未到期",
            "Required time delay not expired",
        ),
        0x70 => (
            "uploadDownloadNotAccepted",
            "拒绝上传或下载请求",
            "Upload or download not accepted",
        ),
        0x71 => (
            "transferDataSuspended",
            "数据传输已暂停",
            "Transfer data suspended",
        ),
        0x72 => (
            "generalProgrammingFailure",
            "通用编程失败",
            "General programming failure",
        ),
        0x73 => (
            "wrongBlockSequenceCounter",
            "块序号错误",
            "Wrong block sequence counter",
        ),
        0x78 => (
            "requestCorrectlyReceived-ResponsePending",
            "请求已接收，等待 ECU 响应（Response Pending）",
            "Request received; response pending",
        ),
        0x7E => (
            "subFunctionNotSupportedInActiveSession",
            "当前诊断会话不支持该子功能（请尝试切换扩展会话 0x10 03）",
            "Sub-function not supported in active diagnostic session",
        ),
        0x7F => (
            "serviceNotSupportedInActiveSession",
            "当前诊断会话不支持该服务（请尝试切换扩展会话 0x10 03）",
            "Service not supported in active diagnostic session",
        ),
        _ => (
            "unknownNegativeResponseCode",
            "未定义或厂商自定义负响应码",
            "Vendor-specific or unrecognized negative response code",
        ),
    }
}

fn pad_isotp_frame(raw: &[u8], fd: bool, padding: u8) -> Result<Vec<u8>, LocalizedText> {
    let min_padded = raw.len().max(8);
    let wire_len = round_up_wire_length(fd, min_padded)?;
    let mut frame = Vec::with_capacity(wire_len);
    frame.extend_from_slice(raw);
    frame.resize(wire_len, padding);
    Ok(frame)
}

/// Encodes a raw UDS payload into ISO-TP frames (1 SF, or 1 FF + N CFs).
pub fn encode_uds_isotp_frames(
    uds_payload: &[u8],
    diag: &TestbenchDiagnosticInfo,
) -> Result<Vec<Vec<u8>>, LocalizedText> {
    if uds_payload.is_empty() {
        return Err(crate::product_message!("backend.testbench.uds_empty"));
    }
    let max_buf = usize::try_from(diag.buffer_bytes)
        .unwrap_or(DCM_BUFFER_MAX)
        .min(DCM_BUFFER_MAX);
    if uds_payload.len() > max_buf {
        return Err(crate::product_message!(
            "backend.testbench.uds_too_long",
            "length" => uds_payload.len(),
            "max" => max_buf
        ));
    }

    let max_dl = usize::from(diag.rx_max_dl).max(8);
    let fd = diag.request_fd && max_dl > 8;

    // Single Frame (Classical 1-byte PCI <= 7 bytes)
    if uds_payload.len() <= 7 {
        let mut raw = Vec::with_capacity(1 + uds_payload.len());
        raw.push(uds_payload.len() as u8);
        raw.extend_from_slice(uds_payload);
        return Ok(vec![pad_isotp_frame(&raw, fd, diag.padding_byte)?]);
    }

    // CAN FD Single Frame with 2-byte escape PCI
    if fd && uds_payload.len() <= max_dl.saturating_sub(2) {
        let mut raw = Vec::with_capacity(2 + uds_payload.len());
        raw.push(0x00);
        raw.push(uds_payload.len() as u8);
        raw.extend_from_slice(uds_payload);
        return Ok(vec![pad_isotp_frame(&raw, true, diag.padding_byte)?]);
    }

    // Multi-frame: First Frame + Consecutive Frames
    let ff_data_len = max_dl.saturating_sub(2).min(uds_payload.len());
    let total_len = uds_payload.len() as u16;
    let mut ff = Vec::with_capacity(max_dl);
    ff.push(0x10 | ((total_len >> 8) as u8 & 0x0F));
    ff.push((total_len & 0xFF) as u8);
    ff.extend_from_slice(&uds_payload[..ff_data_len]);
    let mut frames = vec![pad_isotp_frame(&ff, fd, diag.padding_byte)?];

    let mut offset = ff_data_len;
    let mut seq: u8 = 1;
    let cf_cap = max_dl.saturating_sub(1);
    while offset < uds_payload.len() {
        let take = cf_cap.min(uds_payload.len() - offset);
        let mut cf = Vec::with_capacity(1 + take);
        cf.push(0x20 | (seq & 0x0F));
        cf.extend_from_slice(&uds_payload[offset..offset + take]);
        frames.push(pad_isotp_frame(&cf, fd, diag.padding_byte)?);
        offset += take;
        seq = (seq + 1) & 0x0F;
    }
    Ok(frames)
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum IsoTpFrame {
    Single(Vec<u8>),
    First {
        total_len: usize,
        data: Vec<u8>,
    },
    Consecutive {
        seq: u8,
        data: Vec<u8>,
    },
    FlowControl {
        status: u8,
        block_size: u8,
        st_min: u8,
    },
}

fn decode_isotp_frame(bytes: &[u8]) -> Option<IsoTpFrame> {
    let first = *bytes.first()?;
    let pci = first >> 4;
    match pci {
        0x0 => {
            let low = usize::from(first & 0x0F);
            if low == 0 {
                let len = usize::from(*bytes.get(1)?);
                if len == 0 || bytes.len() < 2 + len {
                    return None;
                }
                Some(IsoTpFrame::Single(bytes[2..2 + len].to_vec()))
            } else {
                if bytes.len() < 1 + low {
                    return None;
                }
                Some(IsoTpFrame::Single(bytes[1..1 + low].to_vec()))
            }
        }
        0x1 => {
            let b1 = *bytes.get(1)?;
            let short_len = (usize::from(first & 0x0F) << 8) | usize::from(b1);
            if short_len == 0 {
                let len = u32::from_be_bytes([
                    *bytes.get(2)?,
                    *bytes.get(3)?,
                    *bytes.get(4)?,
                    *bytes.get(5)?,
                ]) as usize;
                Some(IsoTpFrame::First {
                    total_len: len,
                    data: bytes.get(6..)?.to_vec(),
                })
            } else {
                Some(IsoTpFrame::First {
                    total_len: short_len,
                    data: bytes.get(2..)?.to_vec(),
                })
            }
        }
        0x2 => Some(IsoTpFrame::Consecutive {
            seq: first & 0x0F,
            data: bytes.get(1..)?.to_vec(),
        }),
        0x3 => Some(IsoTpFrame::FlowControl {
            status: first & 0x0F,
            block_size: *bytes.get(1)?,
            st_min: *bytes.get(2)?,
        }),
        _ => None,
    }
}

pub fn parse_uds_response(
    request_bytes: &[u8],
    response_bytes: Option<&[u8]>,
    frame_count: u32,
) -> UdsResponseView {
    let service_id = request_bytes.first().copied().unwrap_or(0);
    let request_hex = format_hex_spaced(request_bytes);
    let sprmib = matches!(service_id, 0x10 | 0x3E)
        && request_bytes.get(1).is_some_and(|sub| (sub & 0x80) != 0);

    let Some(resp) = response_bytes else {
        return UdsResponseView {
            request_hex,
            response_hex: None,
            status: if sprmib {
                UdsResponseStatus::Suppressed
            } else {
                UdsResponseStatus::NoResponse
            },
            service_id,
            response_sid: None,
            did: None,
            did_hex: None,
            did_data_hex: None,
            did_decoded_u32: None,
            session_id: None,
            p2_ms: None,
            p2_star_ms: None,
            nrc_code: None,
            nrc_name: None,
            nrc_description_zh: None,
            nrc_description_en: None,
            frame_count,
        };
    };

    let response_hex = Some(format_hex_spaced(resp));
    let response_sid = resp.first().copied();

    if response_sid == Some(0x7F) && resp.len() >= 3 {
        let nrc = resp[2];
        let (name, zh, en) = explain_nrc(nrc);
        return UdsResponseView {
            request_hex,
            response_hex,
            status: UdsResponseStatus::Negative,
            service_id: resp[1],
            response_sid,
            did: None,
            did_hex: None,
            did_data_hex: None,
            did_decoded_u32: None,
            session_id: None,
            p2_ms: None,
            p2_star_ms: None,
            nrc_code: Some(nrc),
            nrc_name: Some(name.into()),
            nrc_description_zh: Some(zh.into()),
            nrc_description_en: Some(en.into()),
            frame_count,
        };
    }

    let mut did = None;
    let mut did_hex = None;
    let mut did_data_hex = None;
    let mut did_decoded_u32 = None;
    let mut session_id = None;
    let mut p2_ms = None;
    let mut p2_star_ms = None;

    match response_sid {
        Some(0x50) if resp.len() >= 2 => {
            session_id = Some(resp[1]);
            if resp.len() >= 6 {
                p2_ms = Some(u16::from_be_bytes([resp[2], resp[3]]));
                p2_star_ms = Some(u32::from(u16::from_be_bytes([resp[4], resp[5]])) * 10);
            }
        }
        Some(0x62) if resp.len() >= 3 => {
            let parsed_did = u16::from_be_bytes([resp[1], resp[2]]);
            did = Some(parsed_did);
            did_hex = Some(format!("0x{parsed_did:04X}"));
            let data = &resp[3..];
            did_data_hex = Some(format_hex_spaced(data));
            if parsed_did == DCM_SESSION_DID && !data.is_empty() {
                session_id = Some(data[0]);
            }
            if data.len() == 4 {
                did_decoded_u32 = Some(u32::from_be_bytes([data[0], data[1], data[2], data[3]]));
            }
        }
        _ => {}
    }

    UdsResponseView {
        request_hex,
        response_hex,
        status: UdsResponseStatus::Positive,
        service_id,
        response_sid,
        did,
        did_hex,
        did_data_hex,
        did_decoded_u32,
        session_id,
        p2_ms,
        p2_star_ms,
        nrc_code: None,
        nrc_name: None,
        nrc_description_zh: None,
        nrc_description_en: None,
        frame_count,
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostBatchOutRecord {
    pub epoch: u64,
    pub sequence: u64,
    pub ticket: u64,
    pub pdu: u32,
    pub channel: u8,
    pub extended: bool,
    pub fd: bool,
    pub id: u32,
    pub data: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostBatchReceipt {
    pub ok: bool,
    pub batch: u64,
    pub epoch: u64,
    pub sequence: u64,
    pub status: u32,
    pub input_status: u32,
    pub transport_status: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostBatchReject {
    pub status: u32,
    pub epoch: u64,
    pub sequence: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HostBatchLine {
    Ready,
    ProtocolOk,
    Out(HostBatchOutRecord),
    Commit(HostBatchReceipt),
    Reject(HostBatchReject),
    Other(String),
}

fn parse_kv_pairs(rest: &str) -> BTreeMap<&str, &str> {
    let mut map = BTreeMap::new();
    for part in rest.split_ascii_whitespace() {
        if let Some((k, v)) = part.split_once('=') {
            map.insert(k, v);
        }
    }
    map
}

pub fn parse_host_batch_line(line: &str) -> HostBatchLine {
    let trimmed = line.trim();
    if trimmed == "READY HostBatchV2" {
        return HostBatchLine::Ready;
    }
    if trimmed == "PROTOCOL_OK HostBatchV2" {
        return HostBatchLine::ProtocolOk;
    }
    if let Some(rest) = trimmed.strip_prefix("OUT ") {
        let kv = parse_kv_pairs(rest);
        if let (
            Some(epoch),
            Some(sequence),
            Some(ticket),
            Some(pdu),
            Some(channel),
            Some(format),
            Some(fd),
            Some(id),
            Some(data_raw),
        ) = (
            kv.get("epoch").and_then(|v| v.parse().ok()),
            kv.get("sequence").and_then(|v| v.parse().ok()),
            kv.get("ticket").and_then(|v| v.parse().ok()),
            kv.get("pdu").and_then(|v| v.parse().ok()),
            kv.get("channel").and_then(|v| v.parse().ok()),
            kv.get("format"),
            kv.get("fd"),
            kv.get("id").and_then(|v| v.parse().ok()),
            kv.get("data"),
        ) && let Ok(data) = parse_hex_bytes(data_raw)
        {
            return HostBatchLine::Out(HostBatchOutRecord {
                epoch,
                sequence,
                ticket,
                pdu,
                channel,
                extended: *format == "EXTENDED",
                fd: *fd == "1",
                id,
                data,
            });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("COMMIT_OK ") {
        let kv = parse_kv_pairs(rest);
        return HostBatchLine::Commit(HostBatchReceipt {
            ok: true,
            batch: kv.get("batch").and_then(|v| v.parse().ok()).unwrap_or(0),
            epoch: kv.get("epoch").and_then(|v| v.parse().ok()).unwrap_or(0),
            sequence: kv.get("sequence").and_then(|v| v.parse().ok()).unwrap_or(0),
            status: kv.get("status").and_then(|v| v.parse().ok()).unwrap_or(0),
            input_status: kv
                .get("input_status")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            transport_status: kv
                .get("transport_status")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
        });
    }
    if let Some(rest) = trimmed.strip_prefix("COMMIT_ERROR ") {
        let kv = parse_kv_pairs(rest);
        return HostBatchLine::Commit(HostBatchReceipt {
            ok: false,
            batch: kv.get("batch").and_then(|v| v.parse().ok()).unwrap_or(0),
            epoch: kv.get("epoch").and_then(|v| v.parse().ok()).unwrap_or(0),
            sequence: kv.get("sequence").and_then(|v| v.parse().ok()).unwrap_or(0),
            status: kv.get("status").and_then(|v| v.parse().ok()).unwrap_or(1),
            input_status: kv
                .get("input_status")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            transport_status: kv
                .get("transport_status")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
        });
    }
    if let Some(rest) = trimmed.strip_prefix("REJECT ") {
        let kv = parse_kv_pairs(rest);
        return HostBatchLine::Reject(HostBatchReject {
            status: kv.get("status").and_then(|v| v.parse().ok()).unwrap_or(1),
            epoch: kv.get("epoch").and_then(|v| v.parse().ok()).unwrap_or(0),
            sequence: kv.get("sequence").and_then(|v| v.parse().ok()).unwrap_or(0),
        });
    }
    HostBatchLine::Other(trimmed.to_owned())
}

struct BatchExecutionResult {
    outs: Vec<HostBatchOutRecord>,
    receipt: Option<HostBatchReceipt>,
    reject: Option<HostBatchReject>,
}

/// Live managed `ecu_host_batch` process speaking `PROTOCOL HostBatchV2`.
pub struct VirtualEcuSession {
    owner: ProcessOwner,
    process: OwnedProcess,
    log_dir: PathBuf,
    stdout_offset: u64,
    pending_line: String,
    binary_path: PathBuf,
    source_directory: PathBuf,
    build_directory: PathBuf,
    plan_fingerprint: String,
    catalog: TestbenchCatalog,
    current_epoch: u64,
    active_session: u8,
    channel_modes: BTreeMap<u8, TestbenchChannelMode>,
    signal_cache: BTreeMap<String, DecodedSignalValue>,
    traces: VecDeque<TestbenchTraceEntry>,
    raw_log_tail: VecDeque<String>,
    last_uds: Option<UdsResponseView>,
    next_trace_id: u64,
    stopped: bool,
}

impl VirtualEcuSession {
    #[allow(clippy::too_many_arguments)]
    pub fn start(
        binary_path: PathBuf,
        source_directory: PathBuf,
        build_directory: PathBuf,
        plan_fingerprint: String,
        catalog: TestbenchCatalog,
        python: Option<&Path>,
    ) -> Result<Self, LocalizedText> {
        let binary_path = strip_windows_verbatim_prefix(&binary_path);
        let source_directory = strip_windows_verbatim_prefix(&source_directory);
        let build_directory = strip_windows_verbatim_prefix(&build_directory);
        let python = python.map(strip_windows_verbatim_prefix);
        let owner = match python.as_deref() {
            Some(path) => ProcessOwner::with_python(path)?,
            None => ProcessOwner::new()?,
        };
        let log_dir = strip_windows_verbatim_prefix(&reserve_directory(
            &std::env::temp_dir(),
            "autra-virtual-ecu",
            OsStr::new("session"),
        )?);
        let mut spec = ProcessSpec::for_duration(
            vec![binary_path.as_os_str().into()],
            log_dir.clone(),
            Vec::new(),
            SESSION_LIFETIME,
            log_dir.clone(),
        )?;
        spec.stdin_stream = true;
        let process = owner.spawn(spec, None)?;

        let mut channel_modes = BTreeMap::new();
        for ch in &catalog.channels {
            channel_modes.insert(ch.controller_id, TestbenchChannelMode::Started);
        }
        let mut signal_cache = BTreeMap::new();
        for frame in &catalog.frames {
            for sig in &frame.signals {
                let width = u32::from(sig.bit_length.clamp(1, 32));
                let mask: u64 = if width == 32 {
                    u64::from(u32::MAX)
                } else {
                    (1u64 << width) - 1
                };
                let raw_masked = (sig.initial_value as u64) & mask;
                let hex_digits = (usize::from(sig.bit_length).div_ceil(4)).max(2);
                signal_cache.insert(
                    sig.id.clone(),
                    DecodedSignalValue {
                        signal_id: sig.id.clone(),
                        signal_name: sig.name.clone(),
                        frame_id: frame.id.clone(),
                        frame_name: frame.name.clone(),
                        channel_id: frame.channel_id,
                        channel_name: frame.channel_name.clone(),
                        direction: frame.direction,
                        raw_value: sig.initial_value,
                        hex_value: format!("0x{raw_masked:0width$X}", width = hex_digits),
                        native_type: sig.native_type.clone(),
                        updated_epoch_ms: 0,
                    },
                );
            }
        }

        let mut session = Self {
            owner,
            process,
            log_dir,
            stdout_offset: 0,
            pending_line: String::new(),
            binary_path,
            source_directory,
            build_directory,
            plan_fingerprint,
            catalog,
            current_epoch: 0,
            active_session: 0x01,
            channel_modes,
            signal_cache,
            traces: VecDeque::new(),
            raw_log_tail: VecDeque::new(),
            last_uds: None,
            next_trace_id: 1,
            stopped: false,
        };

        let ready = session.read_until_line(HANDSHAKE_TIMEOUT, |line| {
            matches!(line, HostBatchLine::Ready)
        })?;
        if !matches!(ready, HostBatchLine::Ready) {
            let _ = session.stop();
            return Err(crate::product_message!(
                "backend.testbench.handshake_failed",
                "detail" => "missing READY HostBatchV2"
            ));
        }

        session.write_protocol("PROTOCOL HostBatchV2\n")?;
        let ack = session.read_until_line(HANDSHAKE_TIMEOUT, |line| {
            matches!(line, HostBatchLine::ProtocolOk | HostBatchLine::Reject(_))
        })?;
        if !matches!(ack, HostBatchLine::ProtocolOk) {
            let _ = session.stop();
            return Err(crate::product_message!(
                "backend.testbench.handshake_failed",
                "detail" => "missing PROTOCOL_OK HostBatchV2"
            ));
        }

        session.push_trace(TestbenchTraceEntry {
            id: 0,
            epoch_ms: 0,
            channel_id: None,
            channel_name: "HOST".into(),
            direction: "SYS".into(),
            can_id: None,
            extended: false,
            fd: false,
            dlc: 0,
            payload_hex: "PROTOCOL HostBatchV2 -> READY".into(),
            frame_id: None,
            frame_name: None,
            kind: TestbenchTraceKind::System,
            summary: format!(
                "ecu_host_batch started ({} channel(s), {} frame(s))",
                session.catalog.channels.len(),
                session.catalog.frames.len()
            ),
            signals: Vec::new(),
        });

        Ok(session)
    }

    pub fn plan_fingerprint(&self) -> &str {
        &self.plan_fingerprint
    }

    pub fn catalog(&self) -> &TestbenchCatalog {
        &self.catalog
    }

    pub fn is_alive(&mut self) -> bool {
        if self.stopped {
            return false;
        }
        self.process.is_running().unwrap_or(false)
    }

    fn push_raw_log(&mut self, line: String) {
        if self.raw_log_tail.len() >= MAX_RAW_LOGS {
            self.raw_log_tail.pop_front();
        }
        self.raw_log_tail.push_back(line);
    }

    fn push_trace(&mut self, mut entry: TestbenchTraceEntry) -> TestbenchTraceEntry {
        entry.id = self.next_trace_id;
        self.next_trace_id = self.next_trace_id.saturating_add(1);
        if self.traces.len() >= MAX_TRACES {
            self.traces.pop_front();
        }
        self.traces.push_back(entry.clone());
        entry
    }

    fn write_protocol(&mut self, text: &str) -> Result<(), LocalizedText> {
        for line in text.lines() {
            self.push_raw_log(format!(">> {line}"));
        }
        self.process.write_stdin(text.as_bytes())
    }

    fn read_stderr_tail(&self) -> String {
        fs::read_to_string(self.process.stderr_path())
            .map(|text| {
                let trimmed = text.trim();
                if trimmed.len() > 2048 {
                    trimmed[trimmed.len() - 2048..].to_owned()
                } else {
                    trimmed.to_owned()
                }
            })
            .unwrap_or_default()
    }

    fn drain_stdout_lines(&mut self) -> Result<Vec<String>, LocalizedText> {
        let mut file = match File::open(self.process.stdout_path()) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.to_string().into()),
        };
        file.seek(SeekFrom::Start(self.stdout_offset))
            .map_err(|error| error.to_string())?;
        let mut buf = Vec::new();
        file.read_to_end(&mut buf)
            .map_err(|error| error.to_string())?;
        if buf.is_empty() {
            return Ok(Vec::new());
        }
        self.stdout_offset = self.stdout_offset.saturating_add(buf.len() as u64);
        self.pending_line.push_str(&String::from_utf8_lossy(&buf));

        let mut lines = Vec::new();
        while let Some(pos) = self.pending_line.find('\n') {
            let line = self.pending_line[..pos].trim_end_matches('\r').to_owned();
            self.pending_line.drain(..=pos);
            if !line.is_empty() {
                self.push_raw_log(format!("<< {line}"));
                lines.push(line);
            }
        }
        Ok(lines)
    }

    fn read_until_line(
        &mut self,
        timeout: Duration,
        mut matcher: impl FnMut(&HostBatchLine) -> bool,
    ) -> Result<HostBatchLine, LocalizedText> {
        let deadline = Instant::now() + timeout;
        loop {
            for raw in self.drain_stdout_lines()? {
                let parsed = parse_host_batch_line(&raw);
                if matcher(&parsed) {
                    return Ok(parsed);
                }
            }
            if !self.process.is_running()? {
                let tail = self.read_stderr_tail();
                let detail = if tail.is_empty() {
                    "exit without response".to_owned()
                } else {
                    tail
                };
                self.stopped = true;
                return Err(crate::product_message!(
                    "backend.testbench.process_exited",
                    "detail" => detail
                ));
            }
            if Instant::now() >= deadline {
                return Err(crate::product_message!(
                    "backend.testbench.response_timeout",
                    "timeoutMs" => timeout.as_millis() as u64
                ));
            }
            std::thread::sleep(POLL_INTERVAL);
        }
    }

    fn execute_batch(
        &mut self,
        target_epoch: u64,
        commands: &[String],
    ) -> Result<BatchExecutionResult, LocalizedText> {
        let mut script = format!("BEGIN {target_epoch}\n");
        for cmd in commands {
            script.push_str(cmd);
            if !cmd.ends_with('\n') {
                script.push('\n');
            }
        }
        script.push_str("COMMIT\n");
        self.write_protocol(&script)?;

        let deadline = Instant::now() + COMMAND_TIMEOUT;
        let mut outs = Vec::new();
        let mut reject = None;

        loop {
            for raw in self.drain_stdout_lines()? {
                match parse_host_batch_line(&raw) {
                    HostBatchLine::Out(rec) => outs.push(rec),
                    HostBatchLine::Commit(receipt) => {
                        self.current_epoch = receipt.epoch.max(self.current_epoch);
                        return Ok(BatchExecutionResult {
                            outs,
                            receipt: Some(receipt),
                            reject,
                        });
                    }
                    HostBatchLine::Reject(rej) => {
                        reject = Some(rej);
                    }
                    HostBatchLine::Ready | HostBatchLine::ProtocolOk | HostBatchLine::Other(_) => {}
                }
            }
            if let Some(rej) = reject.clone() {
                // On a rejected RX/MODE inside BEGIN..COMMIT, COMMIT also triggers a REJECT or COMMIT_ERROR.
                // Drain briefly to collect any immediate follow-up line.
                std::thread::sleep(Duration::from_millis(15));
                for raw in self.drain_stdout_lines()? {
                    match parse_host_batch_line(&raw) {
                        HostBatchLine::Out(rec) => outs.push(rec),
                        HostBatchLine::Commit(receipt) => {
                            self.current_epoch = receipt.epoch.max(self.current_epoch);
                            return Ok(BatchExecutionResult {
                                outs,
                                receipt: Some(receipt),
                                reject: Some(rej),
                            });
                        }
                        _ => {}
                    }
                }
                return Ok(BatchExecutionResult {
                    outs,
                    receipt: None,
                    reject: Some(rej),
                });
            }
            if !self.process.is_running()? {
                let tail = self.read_stderr_tail();
                self.stopped = true;
                return Err(crate::product_message!(
                    "backend.testbench.process_exited",
                    "detail" => if tail.is_empty() { "process terminated".to_owned() } else { tail }
                ));
            }
            if Instant::now() >= deadline {
                return Err(crate::product_message!(
                    "backend.testbench.response_timeout",
                    "timeoutMs" => COMMAND_TIMEOUT.as_millis() as u64
                ));
            }
            std::thread::sleep(POLL_INTERVAL);
        }
    }

    fn record_output_records(
        &mut self,
        outs: &[HostBatchOutRecord],
        is_uds_response_id: Option<(u8, u32, bool)>,
    ) -> Vec<TestbenchTraceEntry> {
        let mut new_entries = Vec::new();
        for rec in outs {
            let channel_name = self.catalog.channel_name(rec.channel);
            let is_uds_rsp = is_uds_response_id.is_some_and(|(ch, id, ext)| {
                rec.channel == ch && rec.id == id && rec.extended == ext
            });
            let matched_frame = self
                .catalog
                .find_frame_by_bus(rec.channel, rec.id, rec.extended, TestbenchDirection::Tx)
                .cloned();
            let signals = matched_frame
                .as_ref()
                .map(|frame| decode_frame_signals(frame, &rec.data, rec.epoch))
                .unwrap_or_default();
            for sig in &signals {
                self.signal_cache.insert(sig.signal_id.clone(), sig.clone());
            }
            let is_gw = matched_frame.as_ref().is_some_and(|frame| {
                self.catalog.frames.iter().any(|rx| {
                    rx.direction == TestbenchDirection::Rx
                        && rx.gateway_target_channel == Some(frame.channel_id)
                        && rx.gateway_target_can_id == Some(frame.can_id)
                })
            });
            let (kind, summary) = if is_uds_rsp {
                let is_neg =
                    rec.data.len() >= 4 && (rec.data[0] & 0xF0) == 0 && rec.data[1] == 0x7F;
                (
                    if is_neg {
                        TestbenchTraceKind::UdsNegative
                    } else {
                        TestbenchTraceKind::UdsPositive
                    },
                    format!("DoCAN response frame ({} B)", rec.data.len()),
                )
            } else if is_gw {
                (
                    TestbenchTraceKind::Gateway,
                    format!(
                        "PduR gateway Tx: {}",
                        matched_frame.as_ref().map_or("CAN", |f| f.name.as_str())
                    ),
                )
            } else if let Some(frame) = &matched_frame {
                let sig_summary = if signals.is_empty() {
                    format!("{} ({} B)", frame.name, rec.data.len())
                } else {
                    let parts: Vec<String> = signals
                        .iter()
                        .take(4)
                        .map(|s| format!("{}={}", s.signal_name, s.raw_value))
                        .collect();
                    format!("{}: {}", frame.name, parts.join(", "))
                };
                (TestbenchTraceKind::Can, sig_summary)
            } else {
                (
                    TestbenchTraceKind::Can,
                    format!("ECU Tx 0x{:X} ({} B)", rec.id, rec.data.len()),
                )
            };

            let entry = self.push_trace(TestbenchTraceEntry {
                id: 0,
                epoch_ms: rec.epoch,
                channel_id: Some(rec.channel),
                channel_name,
                direction: "Tx".into(),
                can_id: Some(rec.id),
                extended: rec.extended,
                fd: rec.fd,
                dlc: rec.data.len() as u8,
                payload_hex: format_hex_spaced(&rec.data),
                frame_id: matched_frame.as_ref().map(|f| f.id.clone()),
                frame_name: matched_frame.as_ref().map(|f| f.name.clone()),
                kind,
                summary,
                signals,
            });
            new_entries.push(entry);
        }
        new_entries
    }

    pub fn step(
        &mut self,
        advance_ms: u32,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let delta = u64::from(advance_ms.max(1));
        let next_epoch = self.current_epoch.saturating_add(delta);
        let BatchExecutionResult {
            outs,
            receipt,
            reject,
        } = self.execute_batch(next_epoch, &[])?;
        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
        let new_traces = self.record_output_records(&outs, diag_rsp);
        let rejection = format_rejection(receipt.as_ref(), reject.as_ref());
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    pub fn set_channel_mode(
        &mut self,
        channel_id: u8,
        mode: TestbenchChannelMode,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let next_epoch = self.current_epoch.saturating_add(1);
        let cmd = format!("MODE {channel_id} {}", mode.as_protocol_str());
        let BatchExecutionResult {
            outs,
            receipt,
            reject,
        } = self.execute_batch(next_epoch, &[cmd])?;
        let rejection = describe_mode_rejection(
            &self.catalog,
            channel_id,
            mode,
            receipt.as_ref(),
            reject.as_ref(),
        );
        let mut new_traces = Vec::new();
        if rejection.is_none() {
            self.channel_modes.insert(channel_id, mode);
            new_traces.push(self.push_trace(TestbenchTraceEntry {
                id: 0,
                epoch_ms: self.current_epoch,
                channel_id: Some(channel_id),
                channel_name: self.catalog.channel_name(channel_id),
                direction: "SYS".into(),
                can_id: None,
                extended: false,
                fd: false,
                dlc: 0,
                payload_hex: format!("MODE {} {}", channel_id, mode.as_protocol_str()),
                frame_id: None,
                frame_name: None,
                kind: TestbenchTraceKind::System,
                summary: format!(
                    "{} mode -> {}",
                    self.catalog.channel_name(channel_id),
                    mode.as_protocol_str()
                ),
                signals: Vec::new(),
            }));
        }
        new_traces.extend(self.record_output_records(&outs, None));
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    pub fn send_can(
        &mut self,
        request: &VirtualEcuCanRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let max_id = if request.extended {
            can_id::EXTENDED_MAX
        } else {
            0x7FFu32
        };
        if request.can_id > max_id {
            return Err(crate::product_message!("backend.testbench.invalid_can_id"));
        }

        let target_frame = if let Some(fid) = &request.frame_id {
            self.catalog.frames.iter().find(|f| f.id == *fid).cloned()
        } else {
            self.catalog
                .find_frame_by_bus(
                    request.channel_id,
                    request.can_id,
                    request.extended,
                    TestbenchDirection::Rx,
                )
                .cloned()
        };

        let payload = if let Some(raw_hex) = request
            .raw_payload_hex
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let bytes = parse_hex_bytes(raw_hex)?;
            if !is_valid_wire_length(request.fd, bytes.len()) {
                return Err(crate::product_message!(
                    "backend.testbench.invalid_dlc",
                    "length" => bytes.len()
                ));
            }
            bytes
        } else if let Some(frame) = &target_frame {
            encode_frame_signals(frame, &request.signal_values)?
        } else {
            Vec::new()
        };

        let step = u64::from(
            request
                .advance_ms
                .unwrap_or(self.catalog.default_step_ms)
                .max(1),
        );
        // Align to next periodic boundary so periodic runnables immediately emit echo/response frames.
        let next_epoch = ((self.current_epoch / step) + 1) * step;
        let rx_line = format!(
            "RX {} {} {} {} {} {}",
            request.channel_id,
            if request.extended {
                "EXTENDED"
            } else {
                "STANDARD"
            },
            if request.fd { 1 } else { 0 },
            request.can_id,
            payload.len(),
            format_hex_lower(&payload),
        );

        let BatchExecutionResult {
            outs,
            receipt,
            reject,
        } = self.execute_batch(next_epoch, &[rx_line])?;
        let rejection = describe_can_rejection(
            &self.catalog,
            &self.channel_modes,
            request,
            payload.len(),
            receipt.as_ref(),
            reject.as_ref(),
        );

        let mut new_traces = Vec::new();
        let rx_signals = target_frame
            .as_ref()
            .map(|frame| decode_frame_signals(frame, &payload, self.current_epoch))
            .unwrap_or_default();
        if rejection.is_none() {
            for sig in &rx_signals {
                self.signal_cache.insert(sig.signal_id.clone(), sig.clone());
            }
        }
        let summary = if let Some(rej) = &rejection {
            rej.clone()
        } else if let Some(frame) = &target_frame {
            if rx_signals.is_empty() {
                format!("Rx {} ({} B)", frame.name, payload.len())
            } else {
                let parts: Vec<String> = rx_signals
                    .iter()
                    .take(4)
                    .map(|s| format!("{}={}", s.signal_name, s.raw_value))
                    .collect();
                format!("Rx {}: {}", frame.name, parts.join(", "))
            }
        } else {
            format!("Rx 0x{:X} ({} B)", request.can_id, payload.len())
        };
        new_traces.push(self.push_trace(TestbenchTraceEntry {
            id: 0,
            epoch_ms: self.current_epoch,
            channel_id: Some(request.channel_id),
            channel_name: self.catalog.channel_name(request.channel_id),
            direction: "Rx".into(),
            can_id: Some(request.can_id),
            extended: request.extended,
            fd: request.fd,
            dlc: payload.len() as u8,
            payload_hex: format_hex_spaced(&payload),
            frame_id: target_frame.as_ref().map(|f| f.id.clone()),
            frame_name: target_frame.as_ref().map(|f| f.name.clone()),
            kind: if rejection.is_some() {
                TestbenchTraceKind::Reject
            } else {
                TestbenchTraceKind::Can
            },
            summary,
            signals: rx_signals,
        }));

        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
        new_traces.extend(self.record_output_records(&outs, diag_rsp));

        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    pub fn send_uds(
        &mut self,
        request: &VirtualEcuUdsRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let diag =
            self.catalog.diagnostic.clone().ok_or_else(|| {
                crate::product_message!("backend.testbench.diagnostic_unavailable")
            })?;
        let req_bytes = parse_hex_bytes(&request.request_hex)?;
        let isotp_frames = encode_uds_isotp_frames(&req_bytes, &diag)?;
        let req_format = if diag.request_extended {
            "EXTENDED"
        } else {
            "STANDARD"
        };
        let req_fd_flag = if diag.request_fd { 1 } else { 0 };
        let diag_rsp_key = Some((
            diag.channel_id,
            diag.response_can_id,
            diag.response_extended,
        ));

        let mut new_traces = Vec::new();
        let mut collected_outs: Vec<HostBatchOutRecord> = Vec::new();
        let mut rejection: Option<String> = None;

        // Send first frame (SF or FF)
        let first_epoch = self.current_epoch.saturating_add(1);
        let first_frame = &isotp_frames[0];
        let first_rx = format!(
            "RX {} {} {} {} {} {}",
            diag.channel_id,
            req_format,
            req_fd_flag,
            diag.request_can_id,
            first_frame.len(),
            format_hex_lower(first_frame),
        );
        let BatchExecutionResult {
            outs,
            receipt,
            reject,
        } = self.execute_batch(first_epoch, &[first_rx])?;
        if let Some(rej) = describe_uds_rejection(
            &diag,
            &self.channel_modes,
            receipt.as_ref(),
            reject.as_ref(),
        ) {
            rejection = Some(rej);
        }
        new_traces.push(
            self.push_trace(TestbenchTraceEntry {
                id: 0,
                epoch_ms: self.current_epoch,
                channel_id: Some(diag.channel_id),
                channel_name: diag.channel_name.clone(),
                direction: "Rx".into(),
                can_id: Some(diag.request_can_id),
                extended: diag.request_extended,
                fd: diag.request_fd,
                dlc: first_frame.len() as u8,
                payload_hex: format_hex_spaced(first_frame),
                frame_id: None,
                frame_name: Some("UDS Request".into()),
                kind: TestbenchTraceKind::UdsRequest,
                summary: request
                    .label
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .map(|lbl| format!("UDS {lbl}: {}", format_hex_spaced(&req_bytes)))
                    .unwrap_or_else(|| format!("UDS Req: {}", format_hex_spaced(&req_bytes))),
                signals: Vec::new(),
            }),
        );
        collected_outs.extend(outs);

        // If multi-frame request, wait for FlowControl CTS then send Consecutive Frames.
        if rejection.is_none() && isotp_frames.len() > 1 {
            for cf in &isotp_frames[1..] {
                let cf_epoch = self.current_epoch.saturating_add(1);
                let cf_rx = format!(
                    "RX {} {} {} {} {} {}",
                    diag.channel_id,
                    req_format,
                    req_fd_flag,
                    diag.request_can_id,
                    cf.len(),
                    format_hex_lower(cf),
                );
                let BatchExecutionResult {
                    outs: cf_outs,
                    receipt: cf_receipt,
                    reject: cf_reject,
                } = self.execute_batch(cf_epoch, &[cf_rx])?;
                if let Some(rej) = describe_uds_rejection(
                    &diag,
                    &self.channel_modes,
                    cf_receipt.as_ref(),
                    cf_reject.as_ref(),
                ) {
                    rejection = Some(rej);
                    break;
                }
                collected_outs.extend(cf_outs);
            }
        }

        // Reassemble UDS response (Single Frame or First + Consecutive Frames via automatic FC CTS).
        let mut response_payload: Option<Vec<u8>> = None;
        let mut response_frame_count: u32 = 0;
        let mut reassembly_expected: Option<usize> = None;
        let mut reassembly_buf: Vec<u8> = Vec::new();
        let mut fc_sent = false;

        let process_outs = |records: &[HostBatchOutRecord],
                            response_payload: &mut Option<Vec<u8>>,
                            response_frame_count: &mut u32,
                            reassembly_expected: &mut Option<usize>,
                            reassembly_buf: &mut Vec<u8>| {
            for rec in records {
                if rec.channel != diag.channel_id
                    || rec.id != diag.response_can_id
                    || rec.extended != diag.response_extended
                {
                    continue;
                }
                let Some(isotp) = decode_isotp_frame(&rec.data) else {
                    continue;
                };
                match isotp {
                    IsoTpFrame::Single(data) => {
                        *response_frame_count += 1;
                        *response_payload = Some(data);
                    }
                    IsoTpFrame::First { total_len, data } => {
                        *response_frame_count += 1;
                        *reassembly_expected = Some(total_len);
                        reassembly_buf.clear();
                        reassembly_buf.extend_from_slice(&data);
                        if reassembly_buf.len() >= total_len {
                            reassembly_buf.truncate(total_len);
                            *response_payload = Some(reassembly_buf.clone());
                        }
                    }
                    IsoTpFrame::Consecutive { data, .. } => {
                        if let Some(expected) = *reassembly_expected {
                            *response_frame_count += 1;
                            reassembly_buf.extend_from_slice(&data);
                            if reassembly_buf.len() >= expected {
                                reassembly_buf.truncate(expected);
                                *response_payload = Some(reassembly_buf.clone());
                            }
                        }
                    }
                    IsoTpFrame::FlowControl { .. } => {}
                }
            }
        };

        process_outs(
            &collected_outs,
            &mut response_payload,
            &mut response_frame_count,
            &mut reassembly_expected,
            &mut reassembly_buf,
        );
        new_traces.extend(self.record_output_records(&collected_outs, diag_rsp_key));

        // Pump ECU epochs until complete UDS response arrives (or bounded ticks elapse).
        let mut ticks_left = 12u32;
        while rejection.is_none() && response_payload.is_none() && ticks_left > 0 {
            ticks_left -= 1;
            let next_epoch = self.current_epoch.saturating_add(1);
            let mut cmds = Vec::new();
            if reassembly_expected.is_some() && !fc_sent {
                let fc = pad_isotp_frame(&[0x30, 0x00, 0x00], diag.request_fd, diag.padding_byte)?;
                cmds.push(format!(
                    "RX {} {} {} {} {} {}",
                    diag.channel_id,
                    req_format,
                    req_fd_flag,
                    diag.request_can_id,
                    fc.len(),
                    format_hex_lower(&fc),
                ));
                fc_sent = true;
            }
            let BatchExecutionResult {
                outs: step_outs,
                receipt: step_receipt,
                reject: step_reject,
            } = self.execute_batch(next_epoch, &cmds)?;
            if let Some(rej) = describe_uds_rejection(
                &diag,
                &self.channel_modes,
                step_receipt.as_ref(),
                step_reject.as_ref(),
            ) {
                rejection = Some(rej);
                break;
            }
            process_outs(
                &step_outs,
                &mut response_payload,
                &mut response_frame_count,
                &mut reassembly_expected,
                &mut reassembly_buf,
            );
            new_traces.extend(self.record_output_records(&step_outs, diag_rsp_key));
        }

        let uds_view = parse_uds_response(
            &req_bytes,
            response_payload.as_deref(),
            response_frame_count,
        );
        if let Some(ses) = uds_view.session_id {
            self.active_session = ses;
        }
        self.last_uds = Some(uds_view.clone());

        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: Some(uds_view),
            rejection,
        })
    }

    pub fn snapshot(
        &self,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> TestbenchSessionSnapshot {
        TestbenchSessionSnapshot {
            state: if self.stopped {
                TestbenchSessionState::Stopped
            } else {
                TestbenchSessionState::Running
            },
            freshness,
            stale_reason,
            binary_path: Some(self.binary_path.display().to_string()),
            source_directory: Some(self.source_directory.display().to_string()),
            build_directory: Some(self.build_directory.display().to_string()),
            epoch_ms: self.current_epoch,
            active_session: self.active_session,
            catalog: Some(self.catalog.clone()),
            channel_modes: self.channel_modes.clone(),
            signals: self.signal_cache.values().cloned().collect(),
            traces: self.traces.iter().cloned().collect(),
            last_uds: self.last_uds.clone(),
            raw_log_tail: self.raw_log_tail.iter().cloned().collect(),
        }
    }

    pub fn stop(&mut self) -> Result<(), LocalizedText> {
        if self.stopped {
            return Ok(());
        }
        self.stopped = true;
        self.process.close_stdin();
        let deadline = Instant::now() + Duration::from_millis(1500);
        while Instant::now() < deadline {
            if !self.process.is_running().unwrap_or(false) {
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        if self.process.is_running().unwrap_or(false) {
            let _ = self.process.cancel();
        }
        let _ = self.owner.cancel();
        remove_dir_all_best_effort(&self.log_dir);
        Ok(())
    }
}

impl Drop for VirtualEcuSession {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

fn os_status_name(status: u32) -> &'static str {
    match status {
        0 => "E_OK",
        1 => "E_OS_ACCESS",
        2 => "E_OS_CALLEVEL",
        3 => "E_OS_ID",
        4 => "E_OS_LIMIT",
        5 => "E_OS_NOFUNC",
        6 => "E_OS_RESOURCE",
        7 => "E_OS_STATE",
        8 => "E_OS_VALUE",
        9 => "E_OS_DISABLEDINT",
        10 => "E_OS_ILLEGAL_ADDRESS",
        _ => "E_OS_UNKNOWN",
    }
}

fn ecu_status_label(status: u32) -> &'static str {
    match status {
        0 => "OK",
        1 => "ECU_ERR_CONFIG",
        2 => "ECU_ERR_SIGNAL_ID",
        3 => "ECU_ERR_SIGNAL_VALUE",
        4 => "ECU_ERR_DIRECTION (frame direction mismatch)",
        5 => "ECU_ERR_FRAME_ID (unknown or invalid CAN ID)",
        6 => "ECU_ERR_FRAME_DLC (payload length mismatch)",
        7 => "ECU_ERR_CONTROLLER (controller stopped / offline / bus-off)",
        8 => "ECU_ERR_TIME (clock limit)",
        9 => "ECU_ERR_TP_SEQUENCE (ISO-TP sequence error)",
        10 => "ECU_ERR_TP_TIMEOUT (ISO-TP timeout)",
        11 => "ECU_ERR_TP_LENGTH (ISO-TP payload length error)",
        12 => "ECU_ERR_TP_FLOW (ISO-TP flow control error)",
        13 => "ECU_ERR_TP_BUSY (ISO-TP channel busy)",
        14 => "ECU_ERR_IO",
        15 => "ECU_ERR_NVM",
        16 => "ECU_ERR_CAN_BUSY (controller Tx queue full)",
        _ => "ECU_ERR_INTERNAL",
    }
}

fn format_can_id_short(can_id_val: u32, extended: bool) -> String {
    if extended {
        format!("0x{can_id_val:08X}")
    } else {
        format!("0x{can_id_val:03X}")
    }
}

fn format_rejection(
    receipt: Option<&HostBatchReceipt>,
    reject: Option<&HostBatchReject>,
) -> Option<String> {
    if let Some(rej) = reject {
        return Some(format!(
            "REJECT {} (status={}, epoch={}, sequence={})",
            os_status_name(rej.status),
            rej.status,
            rej.epoch,
            rej.sequence
        ));
    }
    if let Some(rec) = receipt
        && !rec.ok
    {
        let mut details = Vec::new();
        if rec.input_status != 0 {
            details.push(format!(
                "input={} ({})",
                rec.input_status,
                ecu_status_label(rec.input_status)
            ));
        }
        if rec.transport_status != 0 {
            details.push(format!(
                "transport={} ({})",
                rec.transport_status,
                ecu_status_label(rec.transport_status)
            ));
        }
        let detail_text = if details.is_empty() {
            os_status_name(rec.status).to_owned()
        } else {
            details.join(", ")
        };
        return Some(format!(
            "COMMIT_ERROR {} (status={}, epoch={})",
            detail_text, rec.status, rec.epoch
        ));
    }
    None
}

pub(crate) fn describe_can_rejection(
    catalog: &TestbenchCatalog,
    channel_modes: &BTreeMap<u8, TestbenchChannelMode>,
    request: &VirtualEcuCanRequest,
    payload_len: usize,
    receipt: Option<&HostBatchReceipt>,
    reject: Option<&HostBatchReject>,
) -> Option<String> {
    let raw = format_rejection(receipt, reject)?;
    let channel_name = catalog.channel_name(request.channel_id);
    let id_label = format_can_id_short(request.can_id, request.extended);
    let kind_label = if request.fd {
        "CAN FD"
    } else {
        "Classical CAN"
    };

    let channel_info = catalog
        .channels
        .iter()
        .find(|ch| ch.controller_id == request.channel_id);
    let mode = channel_modes
        .get(&request.channel_id)
        .copied()
        .unwrap_or(TestbenchChannelMode::Started);

    let reason = if channel_info.is_none() {
        let available: Vec<String> = catalog
            .channels
            .iter()
            .map(|ch| format!("{} (id={})", ch.name, ch.controller_id))
            .collect();
        format!(
            "Channel {channel_name} (controller {}) is not configured in this ECU (available: {}).",
            request.channel_id,
            available.join(", ")
        )
    } else if request.fd && !channel_info.is_some_and(|ch| ch.fd_enabled) {
        format!(
            "Channel {channel_name} is configured for Classical CAN only (no CAN FD data bitrate) and rejects CAN FD frame {id_label} ({payload_len} B). Switch to Classical CAN (<= 8 B) or target a CAN FD channel."
        )
    } else if mode != TestbenchChannelMode::Started {
        format!(
            "Channel {channel_name} controller is in {} mode and cannot accept Rx frame {id_label}. Switch {channel_name} back to STARTED first.",
            mode.as_protocol_str()
        )
    } else {
        let rx_match = catalog.find_frame_by_bus(
            request.channel_id,
            request.can_id,
            request.extended,
            TestbenchDirection::Rx,
        );
        let tx_match = catalog.find_frame_by_bus(
            request.channel_id,
            request.can_id,
            request.extended,
            TestbenchDirection::Tx,
        );
        if let Some(frame) = rx_match {
            if request.fd && !frame.fd && !frame.accepts_fd {
                format!(
                    "Configured Rx frame {} ({id_label}) on {channel_name} only accepts Classical CAN, not CAN FD.",
                    frame.name
                )
            } else if (!request.fd && payload_len != usize::from(frame.dlc))
                || (request.fd && payload_len < usize::from(frame.dlc))
            {
                format!(
                    "Configured Rx frame {} ({id_label}) on {channel_name} requires {} B payload, but received {payload_len} B.",
                    frame.name, frame.dlc
                )
            } else {
                format!(
                    "Channel {channel_name} rejected {kind_label} frame {id_label} ({payload_len} B) for {}.",
                    frame.name
                )
            }
        } else if let Some(frame) = tx_match {
            format!(
                "CAN ID {id_label} on {channel_name} belongs to ECU Tx frame {} and cannot be injected as Rx.",
                frame.name
            )
        } else if let Some(rec) = receipt
            && rec.input_status != 0
        {
            format!(
                "Channel {channel_name} rejected {kind_label} frame {id_label} ({payload_len} B): {}.",
                ecu_status_label(rec.input_status)
            )
        } else {
            format!(
                "Channel {channel_name} rejected {kind_label} frame {id_label} ({payload_len} B): check channel capability, frame format, and payload DLC."
            )
        }
    };

    Some(format!("{reason} [{raw}]"))
}

fn describe_mode_rejection(
    catalog: &TestbenchCatalog,
    channel_id: u8,
    mode: TestbenchChannelMode,
    receipt: Option<&HostBatchReceipt>,
    reject: Option<&HostBatchReject>,
) -> Option<String> {
    let raw = format_rejection(receipt, reject)?;
    let channel_name = catalog.channel_name(channel_id);
    Some(format!(
        "Channel {channel_name} rejected controller mode change to {}. [{raw}]",
        mode.as_protocol_str()
    ))
}

fn describe_uds_rejection(
    diag: &TestbenchDiagnosticInfo,
    channel_modes: &BTreeMap<u8, TestbenchChannelMode>,
    receipt: Option<&HostBatchReceipt>,
    reject: Option<&HostBatchReject>,
) -> Option<String> {
    let raw = format_rejection(receipt, reject)?;
    let mode = channel_modes
        .get(&diag.channel_id)
        .copied()
        .unwrap_or(TestbenchChannelMode::Started);
    let id_label = format_can_id_short(diag.request_can_id, diag.request_extended);
    let reason = if mode != TestbenchChannelMode::Started {
        format!(
            "Diagnostic channel {} is in {} mode and rejected UDS request on {id_label}. Switch {} to STARTED first.",
            diag.channel_name,
            mode.as_protocol_str(),
            diag.channel_name
        )
    } else {
        format!(
            "Diagnostic channel {} rejected UDS request on {id_label}.",
            diag.channel_name
        )
    };
    Some(format!("{reason} [{raw}]"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_frame(
        big_endian: bool,
        signed: bool,
        start_bit: u16,
        bit_length: u16,
        dlc: u8,
    ) -> TestbenchFrame {
        let (min_value, max_value) = signal_value_bounds(bit_length, signed);
        TestbenchFrame {
            id: "/CanIf/RxPdu".into(),
            name: "RxFrame".into(),
            frame_path: "/Frames/RxFrame".into(),
            can_if_pdu: "/CanIf/RxPdu".into(),
            channel_id: 0,
            channel_name: "CAN0".into(),
            direction: TestbenchDirection::Rx,
            can_id: 0x320,
            extended: false,
            fd: dlc > 8,
            accepts_fd: dlc > 8,
            dlc,
            pdu_length: dlc,
            frame_offset: 0,
            unused_byte: 0x00,
            period_ms: Some(10),
            gateway_target_channel: None,
            gateway_target_can_id: None,
            signals: vec![TestbenchSignal {
                id: "/Com/SigA".into(),
                name: "SigA".into(),
                com_signal_path: "/Com/SigA".into(),
                frame_path: "/Frames/RxFrame".into(),
                start_bit,
                bit_length,
                big_endian,
                signed,
                native_type: if signed {
                    "sint16".into()
                } else {
                    "uint32".into()
                },
                initial_value: 0,
                min_value,
                max_value,
            }],
        }
    }

    #[test]
    fn intel_and_motorola_signal_roundtrip_matches_com_c() {
        // Intel 32-bit unsigned at startBit 0: 0x12345678 -> 78 56 34 12
        let intel = sample_frame(false, false, 0, 32, 4);
        let bytes =
            encode_frame_signals(&intel, &BTreeMap::from([("/Com/SigA".into(), 0x1234_5678)]))
                .unwrap();
        assert_eq!(bytes, vec![0x78, 0x56, 0x34, 0x12]);
        let decoded = decode_frame_signals(&intel, &bytes, 10);
        assert_eq!(decoded[0].raw_value, 0x1234_5678);

        // Motorola 16-bit signed at startBit 7 (MSB at byte 0 bit 7, spans byte 0 and byte 1): -1000 = 0xFC18
        let motorola = sample_frame(true, true, 7, 16, 8);
        let bytes_m =
            encode_frame_signals(&motorola, &BTreeMap::from([("SigA".into(), -1000)])).unwrap();
        assert_eq!(&bytes_m[..2], &[0xFC, 0x18]);
        let decoded_m = decode_frame_signals(&motorola, &bytes_m, 20);
        assert_eq!(decoded_m[0].raw_value, -1000);

        // Out-of-range check
        assert!(
            encode_frame_signals(&motorola, &BTreeMap::from([("SigA".into(), 40_000)])).is_err()
        );
    }

    #[test]
    fn can_fd_64_byte_frame_offset_and_unused_byte() {
        let mut frame = sample_frame(false, false, 8, 16, 64);
        frame.frame_offset = 16;
        frame.pdu_length = 8;
        frame.unused_byte = 0xAA;
        let bytes =
            encode_frame_signals(&frame, &BTreeMap::from([("SigA".into(), 0xBEEF)])).unwrap();
        assert_eq!(bytes.len(), 64);
        assert_eq!(bytes[16], 0xAA);
        assert_eq!(bytes[17], 0xEF);
        assert_eq!(bytes[18], 0xBE);
        assert_eq!(bytes[19], 0xAA);
        let decoded = decode_frame_signals(&frame, &bytes, 30);
        assert_eq!(decoded[0].raw_value, 0xBEEF);
    }

    #[test]
    fn isotp_and_uds_positive_and_negative_parsing() {
        let diag = TestbenchDiagnosticInfo {
            channel_id: 0,
            channel_name: "CAN0".into(),
            request_can_id: 0x700,
            request_extended: false,
            request_fd: false,
            response_can_id: 0x708,
            response_extended: false,
            response_fd: false,
            rx_max_dl: 8,
            tx_dl: 8,
            padding_byte: 0x55,
            p2_ms: 50,
            p2_star_ms: 5000,
            s3_ms: 5000,
            n_cr_ms: 1000,
            buffer_bytes: 64,
            dids: Vec::new(),
            supported_services: vec![0x10, 0x3E, 0x22],
            planned_services: vec![0x2E, 0x27, 0x31, 0x19, 0x14],
        };
        let sf = encode_uds_isotp_frames(&[0x22, 0x12, 0x34], &diag).unwrap();
        assert_eq!(
            sf,
            vec![vec![0x03, 0x22, 0x12, 0x34, 0x55, 0x55, 0x55, 0x55]]
        );

        // Multi-frame > 7 bytes on Classical CAN
        let mf = encode_uds_isotp_frames(
            &[0x22, 0x12, 0x34, 0xF1, 0x86, 0x12, 0x34, 0xF1, 0x86],
            &diag,
        )
        .unwrap();
        assert_eq!(mf.len(), 2);
        assert_eq!(mf[0][0], 0x10);
        assert_eq!(mf[0][1], 9);
        assert_eq!(mf[1][0], 0x21);

        // Positive 0x62 DID read
        let pos = parse_uds_response(
            &[0x22, 0x12, 0x34],
            Some(&[0x62, 0x12, 0x34, 0x12, 0x34, 0x56, 0x78]),
            1,
        );
        assert_eq!(pos.status, UdsResponseStatus::Positive);
        assert_eq!(pos.did, Some(0x1234));
        assert_eq!(pos.did_decoded_u32, Some(0x1234_5678));

        // Positive 0x50 Extended session
        let ses = parse_uds_response(
            &[0x10, 0x03],
            Some(&[0x50, 0x03, 0x00, 0x32, 0x01, 0xF4]),
            1,
        );
        assert_eq!(ses.status, UdsResponseStatus::Positive);
        assert_eq!(ses.session_id, Some(0x03));
        assert_eq!(ses.p2_ms, Some(50));
        assert_eq!(ses.p2_star_ms, Some(5000));

        // Negative 0x7F 0x2E 0x11
        let neg = parse_uds_response(&[0x2E, 0x12, 0x34, 0x00], Some(&[0x7F, 0x2E, 0x11]), 1);
        assert_eq!(neg.status, UdsResponseStatus::Negative);
        assert_eq!(neg.nrc_code, Some(0x11));
        assert_eq!(neg.nrc_name.as_deref(), Some("serviceNotSupported"));
        assert!(neg.nrc_description_zh.is_some());
    }

    #[test]
    fn parses_host_batch_v2_lines() {
        let out = parse_host_batch_line(
            "OUT epoch=10 sequence=13 ticket=1 pdu=0 channel=0 format=STANDARD fd=0 id=801 length=4 data=78563412",
        );
        assert_eq!(
            out,
            HostBatchLine::Out(HostBatchOutRecord {
                epoch: 10,
                sequence: 13,
                ticket: 1,
                pdu: 0,
                channel: 0,
                extended: false,
                fd: false,
                id: 801,
                data: vec![0x78, 0x56, 0x34, 0x12],
            })
        );
        let commit = parse_host_batch_line(
            "COMMIT_OK batch=2 epoch=10 sequence=16 input_first=12 inputs=1 status=0 input_status=0 transport_status=0 transport_epoch=0 transport_count=0",
        );
        assert!(
            matches!(commit, HostBatchLine::Commit(r) if r.ok && r.batch == 2 && r.epoch == 10)
        );
        let rej = parse_host_batch_line("REJECT status=8 epoch=10 sequence=17");
        assert!(matches!(rej, HostBatchLine::Reject(r) if r.status == 8 && r.epoch == 10));
    }

    #[test]
    fn parse_hex_bytes_handles_64b_ascending_repeated_compact_and_65b_counterexample() {
        let expected_64: Vec<u8> = (0u8..=0x3F).collect();
        let spaced_64 = expected_64
            .iter()
            .map(|b| format!("{b:02X}"))
            .collect::<Vec<_>>()
            .join(" ");
        let compact_64 = expected_64
            .iter()
            .map(|b| format!("{b:02X}"))
            .collect::<Vec<_>>()
            .join("");
        let repeated_aa = vec!["AA"; 64].join(" ");

        let parsed_spaced = parse_hex_bytes(&spaced_64).unwrap();
        let parsed_compact = parse_hex_bytes(&compact_64).unwrap();
        let parsed_repeated = parse_hex_bytes(&repeated_aa).unwrap();

        assert_eq!(parsed_spaced.len(), 64);
        assert_eq!(parsed_spaced, expected_64);
        assert_eq!(parsed_compact, parsed_spaced);
        assert_eq!(parsed_repeated, vec![0xAA; 64]);
        assert!(is_valid_wire_length(true, parsed_spaced.len()));

        // Mixed separators including 0x prefixes, commas, colons, semicolons, and NBSP.
        let mixed = "0x00, 0X01:02-03;04\u{00A0}05\t06\n07";
        assert_eq!(
            parse_hex_bytes(mixed).unwrap(),
            vec![0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]
        );

        // Real 65-byte counterexample (00..40) must parse as 65 bytes and fail FD wire length.
        let spaced_65 = format!("{spaced_64} 40");
        let parsed_65 = parse_hex_bytes(&spaced_65).unwrap();
        assert_eq!(parsed_65.len(), 65);
        assert!(!is_valid_wire_length(true, parsed_65.len()));

        // Odd-nibble tokens must never silently merge across whitespace separators.
        assert!(parse_hex_bytes("0 1").is_err());
        assert!(parse_hex_bytes("00 1 02").is_err());
        assert!(parse_hex_bytes("0x").is_err());
        assert!(parse_hex_bytes("GG").is_err());
    }

    #[test]
    fn describe_can_rejection_explains_channel_fd_direction_dlc_and_mode_causes() {
        let mut rx_frame = sample_frame(false, false, 0, 32, 4);
        rx_frame.channel_id = 1;
        rx_frame.channel_name = "CAN1".into();
        rx_frame.can_id = 0x320;
        let mut tx_frame = sample_frame(false, false, 0, 32, 4);
        tx_frame.id = "/CanIf/TxPdu".into();
        tx_frame.name = "EgressTxFrame".into();
        tx_frame.direction = TestbenchDirection::Tx;
        tx_frame.channel_id = 0;
        tx_frame.channel_name = "CAN0".into();
        tx_frame.can_id = 0x321;

        let catalog = TestbenchCatalog {
            profile: "singlecore-ecu-v1".into(),
            default_step_ms: 10,
            channels: vec![
                TestbenchChannel {
                    controller_id: 0,
                    name: "CAN0".into(),
                    physical_channel: "/Cluster/CAN0".into(),
                    fd_enabled: true,
                    nominal_bitrate: 500_000,
                    data_bitrate: Some(2_000_000),
                    brs: true,
                },
                TestbenchChannel {
                    controller_id: 1,
                    name: "CAN1".into(),
                    physical_channel: "/Cluster/CAN1".into(),
                    fd_enabled: false,
                    nominal_bitrate: 500_000,
                    data_bitrate: None,
                    brs: false,
                },
            ],
            frames: vec![rx_frame, tx_frame],
            diagnostic: None,
        };
        let reject = HostBatchReject {
            status: 8,
            epoch: 10,
            sequence: 3,
        };
        let mut modes = BTreeMap::from([
            (0u8, TestbenchChannelMode::Started),
            (1u8, TestbenchChannelMode::Started),
        ]);

        // 1) CAN FD frame sent on Classical-only CAN1
        let fd_on_classic = VirtualEcuCanRequest {
            channel_id: 1,
            can_id: 0x18FF_50E5,
            extended: true,
            fd: true,
            frame_id: None,
            signal_values: BTreeMap::new(),
            raw_payload_hex: None,
            advance_ms: None,
        };
        let msg = describe_can_rejection(&catalog, &modes, &fd_on_classic, 64, None, Some(&reject))
            .unwrap();
        assert!(msg.contains("CAN1"), "{msg}");
        assert!(msg.contains("Classical CAN only"), "{msg}");
        assert!(msg.contains("E_OS_VALUE"), "{msg}");

        // 2) Injecting ECU Tx ID as Rx on CAN0
        let tx_as_rx = VirtualEcuCanRequest {
            channel_id: 0,
            can_id: 0x321,
            extended: false,
            fd: false,
            frame_id: None,
            signal_values: BTreeMap::new(),
            raw_payload_hex: None,
            advance_ms: None,
        };
        let msg_tx =
            describe_can_rejection(&catalog, &modes, &tx_as_rx, 4, None, Some(&reject)).unwrap();
        assert!(msg_tx.contains("CAN0"), "{msg_tx}");
        assert!(msg_tx.contains("EgressTxFrame"), "{msg_tx}");
        assert!(msg_tx.contains("ECU Tx"), "{msg_tx}");

        // 3) DLC mismatch against configured Rx frame on CAN1
        let bad_dlc = VirtualEcuCanRequest {
            channel_id: 1,
            can_id: 0x320,
            extended: false,
            fd: false,
            frame_id: None,
            signal_values: BTreeMap::new(),
            raw_payload_hex: None,
            advance_ms: None,
        };
        let msg_dlc =
            describe_can_rejection(&catalog, &modes, &bad_dlc, 8, None, Some(&reject)).unwrap();
        assert!(msg_dlc.contains("CAN1"), "{msg_dlc}");
        assert!(msg_dlc.contains("requires 4 B"), "{msg_dlc}");
        assert!(msg_dlc.contains("received 8 B"), "{msg_dlc}");

        // 4) Stopped controller mode
        modes.insert(0, TestbenchChannelMode::Stopped);
        let stopped_receipt = HostBatchReceipt {
            ok: false,
            batch: 2,
            epoch: 20,
            sequence: 5,
            status: 8,
            input_status: 7,
            transport_status: 0,
        };
        let msg_mode =
            describe_can_rejection(&catalog, &modes, &tx_as_rx, 4, Some(&stopped_receipt), None)
                .unwrap();
        assert!(msg_mode.contains("CAN0"), "{msg_mode}");
        assert!(msg_mode.contains("STOPPED"), "{msg_mode}");
        assert!(msg_mode.contains("ECU_ERR_CONTROLLER"), "{msg_mode}");
    }
}
