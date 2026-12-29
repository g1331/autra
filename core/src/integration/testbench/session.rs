use super::super::{PlanDescription, can_id};
use super::codec::{
    decode_frame_signals, encode_frame_request_signals, format_hex_lower, format_hex_spaced,
    initial_decoded_signal_value, is_valid_wire_length, parse_hex_bytes,
};
use super::protocol::{
    HostBatchLinFrameRecord, HostBatchLinStateRecord, HostBatchLine, HostBatchNmStateRecord,
    HostBatchOutRecord, HostBatchProtocolVersion, HostBatchReceipt, HostBatchReject,
    describe_mode_rejection, describe_uds_rejection, format_rejection, parse_host_batch_line,
};
use super::replay::{
    ReplayPlanOptions, SAFE_REPLAY_SPAN_MS, format_rx_command, parse_trace, plan_replay_segments,
};
use super::socketcan::CanBusFrame;
use super::uds::{
    IsoTpFrame, decode_isotp_frame, encode_uds_isotp_frames, pad_isotp_frame,
    parse_uds_response_with_context,
};
use super::{
    DecodedSignalValue, TestbenchCanSmState, TestbenchCatalog, TestbenchChannelMode,
    TestbenchComMMode, TestbenchComMState, TestbenchDirection, TestbenchDtcSummary,
    TestbenchFreshness, TestbenchLinChannelState, TestbenchLinReceptionStatus,
    TestbenchLinStagedResponse, TestbenchLinTraceDetails, TestbenchNmBusOffMode,
    TestbenchNmChannelCatalog, TestbenchNmChannelState, TestbenchNmState,
    TestbenchOsTaskObservation, TestbenchRuntimeObservation, TestbenchRxTimeoutState,
    TestbenchSecurityLevelState, TestbenchSessionSnapshot, TestbenchSessionState,
    TestbenchStaleReason, TestbenchTraceEntry, TestbenchTraceFormat, TestbenchTraceKind,
    TestbenchTraceReplaySummary, TestbenchTurnResult, UdsResponseStatus, UdsResponseView,
    VirtualEcuBusOffRequest, VirtualEcuCanRequest, VirtualEcuComMRequest,
    VirtualEcuLinClearSlaveResponseRequest, VirtualEcuLinModeRequest, VirtualEcuLinScheduleRequest,
    VirtualEcuLinSetSlaveResponseRequest, VirtualEcuLinWakeupRequest, VirtualEcuNmFrameRequest,
    VirtualEcuRxMuteRequest, VirtualEcuTraceReplayRequest, VirtualEcuUdsRequest,
    describe_can_rejection,
};
use crate::LocalizedText;
use crate::execution::{OwnedProcess, ProcessOwner, ProcessResult, ProcessSpec, ProcessStatus};
use crate::generator::output::{remove_dir_all_best_effort, reserve_directory};
use crate::target::strip_windows_verbatim_prefix;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const MAX_TRACES: usize = 200;
const MAX_RAW_LOGS: usize = 300;
const MAX_EXIT_STDOUT_DIAGNOSTIC_LINES: usize = 8;
const MAX_EXIT_STDOUT_SUMMARY_BYTES: usize = 512;
const SESSION_LIFETIME: Duration = Duration::from_secs(2 * 60 * 60);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(10);
const POLL_INTERVAL: Duration = Duration::from_millis(5);

fn truncate_utf8_prefix(text: &str, max_bytes: usize) -> &str {
    if text.len() <= max_bytes {
        return text;
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn truncate_utf8_suffix(text: &str, max_bytes: usize) -> &str {
    if text.len() <= max_bytes {
        return text;
    }
    let mut start = text.len() - max_bytes;
    while start < text.len() && !text.is_char_boundary(start) {
        start += 1;
    }
    &text[start..]
}

fn push_bounded_line(buffer: &mut VecDeque<String>, line: String) {
    if buffer.len() >= MAX_EXIT_STDOUT_DIAGNOSTIC_LINES {
        buffer.pop_front();
    }
    buffer.push_back(line);
}

fn summarize_exit_stdout(lines: &[String]) -> Option<String> {
    let non_empty: Vec<&str> = lines
        .iter()
        .map(|line| line.trim())
        .filter(|line| !line.is_empty())
        .collect();
    if non_empty.is_empty() {
        return None;
    }

    let mut chosen: Vec<&str> = Vec::new();
    if let Some(fault) = non_empty
        .iter()
        .rev()
        .find(|line| line.starts_with("FAULT "))
    {
        chosen.push(fault);
    }
    if let Some(lifecycle) = non_empty
        .iter()
        .rev()
        .find(|line| line.starts_with("lifecycle="))
    {
        chosen.push(lifecycle);
    }
    if chosen.is_empty() {
        let non_stack: Vec<&str> = non_empty
            .iter()
            .copied()
            .filter(|line| !line.starts_with("STACK "))
            .collect();
        let pool = if non_stack.is_empty() {
            &non_empty
        } else {
            &non_stack
        };
        let start = pool.len().saturating_sub(2);
        chosen.extend_from_slice(&pool[start..]);
    }

    let joined = chosen.join(" | ");
    let summary = truncate_utf8_prefix(&joined, MAX_EXIT_STDOUT_SUMMARY_BYTES);
    (!summary.is_empty()).then(|| summary.to_owned())
}

pub(super) fn format_exit_diagnostic_detail(
    exit_result: Option<Result<&ProcessResult, &LocalizedText>>,
    stdout_lines: &[String],
    stderr_tail: &str,
) -> String {
    let mut parts = Vec::new();
    if let Some(Ok(result)) = exit_result {
        match (result.exit_code, &result.status) {
            (Some(code), ProcessStatus::Exited) => parts.push(format!("exit_code={code}")),
            (Some(code), status) => parts.push(format!("exit_code={code}, status={status:?}")),
            (None, status) => parts.push(format!("status={status:?}")),
        }
    } else if let Some(Err(error)) = exit_result {
        parts.push(format!(
            "wait_error={}",
            truncate_utf8_prefix(&error.to_string(), 256)
        ));
    }
    if let Some(stdout_summary) = summarize_exit_stdout(stdout_lines) {
        parts.push(format!("stdout: {stdout_summary}"));
    }
    let stderr_trimmed = stderr_tail.trim();
    if !stderr_trimmed.is_empty() {
        parts.push(format!("stderr: {stderr_trimmed}"));
    }
    if parts.is_empty() {
        "process terminated".to_owned()
    } else {
        parts.join("; ")
    }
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

struct BatchExecutionResult {
    outs: Vec<HostBatchOutRecord>,
    nm_states: Vec<HostBatchNmStateRecord>,
    lin_traces: Vec<TestbenchTraceEntry>,
    receipt: Option<HostBatchReceipt>,
    reject: Option<HostBatchReject>,
}

fn lin_status_name(raw: u8) -> &'static str {
    match raw {
        0 => "LIN_NOT_OK",
        1 => "LIN_TX_OK",
        2 => "LIN_TX_BUSY",
        3 => "LIN_TX_HEADER_ERROR",
        4 => "LIN_TX_ERROR",
        5 => "LIN_RX_OK",
        6 => "LIN_RX_BUSY",
        7 => "LIN_RX_ERROR",
        8 => "LIN_RX_NO_RESPONSE",
        9 => "LIN_OPERATIONAL",
        10 => "LIN_CH_SLEEP",
        _ => "LIN_UNKNOWN",
    }
}

fn linsm_mode_name(raw: u8) -> &'static str {
    match raw {
        1 => "LINSM_FULL_COM",
        2 => "LINSM_NO_COM",
        _ => "LINSM_UNINIT",
    }
}

fn lin_reception_status(rec: &HostBatchLinFrameRecord) -> TestbenchLinReceptionStatus {
    if rec.is_sleep_frame {
        return TestbenchLinReceptionStatus::SleepFrame;
    }
    match rec.status {
        1 => TestbenchLinReceptionStatus::TxOk,
        5 => TestbenchLinReceptionStatus::RxOk,
        7 => TestbenchLinReceptionStatus::RxError,
        8 => TestbenchLinReceptionStatus::RxNoResponse,
        9 => TestbenchLinReceptionStatus::Operational,
        _ => TestbenchLinReceptionStatus::Unknown,
    }
}

fn format_nm_frame_summary(direction: &str, ch: &TestbenchNmChannelCatalog, data: &[u8]) -> String {
    let nid_idx = match ch.nid_position.as_str() {
        "CANNM_PDU_BYTE_0" => Some(0usize),
        "CANNM_PDU_BYTE_1" => Some(1usize),
        _ => None,
    };
    let cbv_idx = match ch.cbv_position.as_str() {
        "CANNM_PDU_BYTE_0" => Some(0usize),
        "CANNM_PDU_BYTE_1" => Some(1usize),
        _ => None,
    };
    let mut parts = vec![format!("NM {direction}")];
    if let Some(idx) = nid_idx
        && let Some(&nid) = data.get(idx)
    {
        parts.push(format!("Node 0x{nid:02X}"));
    }
    if let Some(idx) = cbv_idx
        && let Some(&cbv) = data.get(idx)
    {
        let rmr = if (cbv & 0x01) != 0 { " (RMR)" } else { "" };
        parts.push(format!("CBV 0x{cbv:02X}{rmr}"));
    }
    if parts.len() == 1 {
        parts.push(format!("{} B", data.len()));
    }
    parts.join(" · ")
}

#[derive(Clone, Debug, Default)]
pub struct VirtualEcuStartOptions {
    pub nv_store_dir: Option<PathBuf>,
    pub retained_traces: Vec<TestbenchTraceEntry>,
    pub next_trace_id: u64,
    pub startup_divider_summary: Option<String>,
}

/// One ECU Tx frame emitted during a free-running bridge tick.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BridgeTxFrame {
    pub epoch: u64,
    pub frame: CanBusFrame,
}

/// Result of one free-running bridge cadence tick.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BridgeTickOutcome {
    pub epoch_ms: u64,
    pub dispatched_rx_frames: u32,
    pub muted_rx_frames: u32,
    pub rejected_rx_frames: u32,
    pub tx_frames: Vec<BridgeTxFrame>,
}

/// Full output returned by [`VirtualEcuSession::replay_trace`] (summary + captured ECU Tx records).
#[derive(Clone, Debug)]
pub struct ReplayExecutionOutput {
    pub summary: TestbenchTraceReplaySummary,
    pub tx_records: Vec<HostBatchOutRecord>,
}

/// Live managed `ecu_host_batch` process speaking `HostBatchV2` or `HostBatchV3`.
pub struct VirtualEcuSession {
    owner: ProcessOwner,
    process: OwnedProcess,
    log_dir: PathBuf,
    nv_store_dir: Option<PathBuf>,
    stdout_offset: u64,
    pending_line: String,
    binary_path: PathBuf,
    source_directory: PathBuf,
    build_directory: PathBuf,
    plan_fingerprint: String,
    negotiated_protocol: HostBatchProtocolVersion,
    catalog: TestbenchCatalog,
    current_epoch: u64,
    active_session: u8,
    s3_remaining_ms: Option<u32>,
    active_security_level: u8,
    security_attempts: BTreeMap<u8, (u8, u32)>,
    security_seeds: BTreeMap<u8, String>,
    dtc_setting_enabled: bool,
    all_channels_bus_sleep: bool,
    nv_shutdown_committed: bool,
    channel_modes: BTreeMap<u8, TestbenchChannelMode>,
    nm_channels: BTreeMap<u8, TestbenchNmChannelState>,
    lin_channels: BTreeMap<u8, TestbenchLinChannelState>,
    lin_staged_responses: BTreeMap<(u8, u8), TestbenchLinStagedResponse>,
    lin_seen_sequences: BTreeSet<u64>,
    lin_dropped_events: u32,
    session_id: String,
    signal_cache: BTreeMap<String, DecodedSignalValue>,
    muted_rx_frames: BTreeSet<String>,
    last_rx_epoch_by_frame: BTreeMap<String, u64>,
    dtc_summary: TestbenchDtcSummary,
    last_replay_summary: Option<TestbenchTraceReplaySummary>,
    traces: VecDeque<TestbenchTraceEntry>,
    raw_log_tail: VecDeque<String>,
    last_uds: Option<UdsResponseView>,
    next_trace_id: u64,
    handshake_stdout: VecDeque<String>,
    terminal_exit_error: Option<LocalizedText>,
    stopped: bool,
}

impl VirtualEcuSession {
    pub fn start(
        binary_path: PathBuf,
        source_directory: PathBuf,
        build_directory: PathBuf,
        plan_fingerprint: String,
        catalog: TestbenchCatalog,
        python: Option<&Path>,
    ) -> Result<Self, LocalizedText> {
        Self::start_with_options(
            binary_path,
            source_directory,
            build_directory,
            plan_fingerprint,
            catalog,
            python,
            VirtualEcuStartOptions::default(),
        )
    }

    pub fn start_with_options(
        binary_path: PathBuf,
        source_directory: PathBuf,
        build_directory: PathBuf,
        plan_fingerprint: String,
        catalog: TestbenchCatalog,
        python: Option<&Path>,
        options: VirtualEcuStartOptions,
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
        let nv_store_dir = if catalog.persistence_enabled {
            options
                .nv_store_dir
                .map(|dir| strip_windows_verbatim_prefix(&dir))
        } else {
            None
        };
        let mut argv: Vec<std::ffi::OsString> = vec![binary_path.as_os_str().into()];
        if let Some(dir) = &nv_store_dir {
            fs::create_dir_all(dir).map_err(|error| error.to_string())?;
            argv.push("--nv-store".into());
            argv.push(dir.as_os_str().into());
        }
        let mut spec = ProcessSpec::for_duration(
            argv,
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
        let mut nm_channels = BTreeMap::new();
        if let Some(nm) = &catalog.network_management {
            for ch in &nm.channels {
                nm_channels.insert(
                    ch.comm_channel_id,
                    TestbenchNmChannelState {
                        comm_channel_id: ch.comm_channel_id,
                        controller_id: ch.controller_id,
                        channel_name: ch.channel_name.clone(),
                        comm_state: TestbenchComMState::NoComNoPendingRequest,
                        comm_mode: TestbenchComMMode::NoCom,
                        cansm_state: TestbenchCanSmState::NoCom,
                        nm_state: if ch.can_nm_enabled {
                            TestbenchNmState::BusSleep
                        } else {
                            TestbenchNmState::Uninit
                        },
                        bor_counter: 0,
                        local_request: false,
                        bus_off_sustained: false,
                    },
                );
            }
        }
        let mut signal_cache = BTreeMap::new();
        for frame in &catalog.frames {
            for sig in &frame.signals {
                signal_cache.insert(sig.id.clone(), initial_decoded_signal_value(frame, sig));
            }
        }

        let mut traces = VecDeque::new();
        let mut max_retained_id = 0u64;
        for entry in options.retained_traces {
            max_retained_id = max_retained_id.max(entry.id);
            if traces.len() >= MAX_TRACES {
                traces.pop_front();
            }
            traces.push_back(entry);
        }
        let next_trace_id = options
            .next_trace_id
            .max(max_retained_id.saturating_add(1))
            .max(1);

        let dem_total = catalog
            .diagnostic
            .as_ref()
            .and_then(|d| d.dem.as_ref())
            .map_or(0, |dem| dem.events.len() as u32);
        let dem_available = catalog
            .diagnostic
            .as_ref()
            .is_some_and(|d| d.dem.is_some() && d.supported_services.contains(&0x19));
        let dtc_summary = TestbenchDtcSummary {
            available: dem_available,
            queried_epoch_ms: None,
            confirmed_count: 0,
            pending_count: 0,
            total_configured: dem_total,
            active_dtcs: Vec::new(),
        };

        let mut lin_channels = BTreeMap::new();
        for ch in &catalog.lin_channels {
            lin_channels.insert(
                ch.lin_channel_id,
                TestbenchLinChannelState {
                    channel_key: ch.channel_key.clone(),
                    name: ch.name.clone(),
                    comm_channel_id: ch.comm_channel_id,
                    lin_channel_id: ch.lin_channel_id,
                    lin_status: "UNKNOWN".into(),
                    linif_operational: false,
                    linsm_mode: "LINSM_UNINIT".into(),
                    active_schedule_handle: 0,
                    active_schedule_name: None,
                    requested_schedule_handle: None,
                    schedule_pending: false,
                    has_last_slot: false,
                    last_schedule_handle: None,
                    last_entry_index: None,
                    next_entry_index: None,
                    remaining_ticks: None,
                    wakeup_support: ch.wakeup_support,
                    wakeup_pending: false,
                    wakeup_pending_sm: false,
                    sleep_pending_sm: false,
                    comm_mode: TestbenchComMMode::NoCom,
                    dropped_frames: 0,
                    observed: false,
                    sampled_epoch_ms: None,
                    staged_responses: Vec::new(),
                },
            );
        }
        let session_id = {
            let mut h = Sha256::new();
            h.update(plan_fingerprint.as_bytes());
            h.update(log_dir.to_string_lossy().as_bytes());
            h.update(std::process::id().to_le_bytes());
            format_hex_lower(&h.finalize())[..16].to_owned()
        };

        let mut session = Self {
            owner,
            process,
            log_dir,
            nv_store_dir,
            stdout_offset: 0,
            pending_line: String::new(),
            binary_path,
            source_directory,
            build_directory,
            plan_fingerprint,
            negotiated_protocol: HostBatchProtocolVersion::V2,
            catalog,
            current_epoch: 0,
            active_session: 0x01,
            s3_remaining_ms: None,
            active_security_level: 0,
            security_attempts: BTreeMap::new(),
            security_seeds: BTreeMap::new(),
            dtc_setting_enabled: true,
            all_channels_bus_sleep: false,
            nv_shutdown_committed: false,
            channel_modes,
            nm_channels,
            lin_channels,
            lin_staged_responses: BTreeMap::new(),
            lin_seen_sequences: BTreeSet::new(),
            lin_dropped_events: 0,
            session_id,
            signal_cache,
            muted_rx_frames: BTreeSet::new(),
            last_rx_epoch_by_frame: BTreeMap::new(),
            dtc_summary,
            last_replay_summary: None,
            traces,
            raw_log_tail: VecDeque::new(),
            last_uds: None,
            next_trace_id,
            handshake_stdout: VecDeque::new(),
            terminal_exit_error: None,
            stopped: false,
        };

        let ready = session.read_until_line(HANDSHAKE_TIMEOUT, |line| {
            matches!(line, HostBatchLine::Ready(_))
        })?;
        let HostBatchLine::Ready(protocol) = ready else {
            let _ = session.stop();
            return Err(crate::product_message!(
                "backend.testbench.handshake_failed",
                "detail" => "missing READY HostBatchV2 / HostBatchV3"
            ));
        };

        let protocol_name = protocol.as_str();
        session.write_protocol(&format!("PROTOCOL {protocol_name}\n"))?;
        let ack = session.read_until_line(HANDSHAKE_TIMEOUT, |line| {
            matches!(
                line,
                HostBatchLine::ProtocolOk(_) | HostBatchLine::Reject(_)
            )
        })?;
        match ack {
            HostBatchLine::ProtocolOk(ack_ver) if ack_ver == protocol => {
                session.negotiated_protocol = protocol;
                session.catalog.protocol_version = protocol_name.to_owned();
            }
            _ => {
                let _ = session.stop();
                return Err(crate::product_message!(
                    "backend.testbench.handshake_failed",
                    "detail" => format!("missing PROTOCOL_OK {protocol_name}")
                ));
            }
        }

        if protocol == HostBatchProtocolVersion::V3 {
            let nm_states = match session.execute_batch(0, &[]) {
                Ok(initial) => initial.nm_states,
                Err(error) if session.stopped => return Err(error),
                Err(_) if !session.process.is_running()? => {
                    return Err(session.unexpected_exit_error(&[]));
                }
                // Initial NM state is optional while the host is still running.
                Err(_) => Vec::new(),
            };
            for rec in &nm_states {
                let comm_state = TestbenchComMState::from_raw(rec.comm_state);
                let comm_mode = TestbenchComMMode::from_raw(rec.comm_mode);
                let cansm_state = TestbenchCanSmState::from_raw(rec.cansm);
                let nm_state = TestbenchNmState::from_raw(rec.cannm);
                let channel_name = session
                    .catalog
                    .network_management
                    .as_ref()
                    .and_then(|nm| {
                        nm.channels
                            .iter()
                            .find(|c| c.comm_channel_id == rec.channel)
                            .map(|c| c.channel_name.clone())
                    })
                    .unwrap_or_else(|| session.catalog.channel_name(rec.controller));
                session.nm_channels.insert(
                    rec.channel,
                    TestbenchNmChannelState {
                        comm_channel_id: rec.channel,
                        controller_id: rec.controller,
                        channel_name,
                        comm_state,
                        comm_mode,
                        cansm_state,
                        nm_state,
                        bor_counter: rec.bor_count,
                        local_request: comm_state == TestbenchComMState::FullComNetworkRequested,
                        bus_off_sustained: false,
                    },
                );
            }
        }

        let startup_summary = options.startup_divider_summary.unwrap_or_else(|| {
            if session.nv_store_dir.is_some() {
                format!(
                    "ecu_host_batch started ({protocol_name}, {} channel(s), {} frame(s), --nv-store active)",
                    session.catalog.channels.len(),
                    session.catalog.frames.len()
                )
            } else {
                format!(
                    "ecu_host_batch started ({protocol_name}, {} channel(s), {} frame(s))",
                    session.catalog.channels.len(),
                    session.catalog.frames.len()
                )
            }
        });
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
            payload_hex: if session.nv_store_dir.is_some() {
                format!("PROTOCOL {protocol_name} --nv-store -> READY")
            } else {
                format!("PROTOCOL {protocol_name} -> READY")
            },
            frame_id: None,
            frame_name: None,
            kind: TestbenchTraceKind::System,
            is_nm: false,
            lin: None,
            summary: startup_summary,
            signals: Vec::new(),
        });

        Ok(session)
    }

    pub fn next_trace_id(&self) -> u64 {
        self.next_trace_id
    }

    pub fn traces_vec(&self) -> Vec<TestbenchTraceEntry> {
        self.traces.iter().cloned().collect()
    }

    pub fn plan_fingerprint(&self) -> &str {
        &self.plan_fingerprint
    }

    pub fn catalog(&self) -> &TestbenchCatalog {
        &self.catalog
    }

    pub fn current_epoch_ms(&self) -> u64 {
        self.current_epoch
    }

    pub fn is_rx_frame_muted(
        &self,
        channel_id: u8,
        can_id_val: u32,
        extended: bool,
    ) -> Option<String> {
        let frame = self.catalog.find_frame_by_bus(
            channel_id,
            can_id_val,
            extended,
            TestbenchDirection::Rx,
        )?;
        self.muted_rx_frames
            .contains(&frame.id)
            .then(|| frame.id.clone())
    }

    pub fn runtime_observation(&self) -> TestbenchRuntimeObservation {
        let tick_ms = u64::from(self.catalog.counter_tick_ms.max(1));
        let tick_count = self.current_epoch / tick_ms;
        let os_tasks = self
            .catalog
            .os_tasks
            .iter()
            .map(|task| {
                let estimated_cycles = task
                    .period_ms
                    .filter(|&p| p > 0)
                    .map_or(0, |p| self.current_epoch / u64::from(p));
                TestbenchOsTaskObservation {
                    name: task.name.clone(),
                    priority: task.priority,
                    kind: task.kind.clone(),
                    period_ms: task.period_ms,
                    entity_count: task.entity_count,
                    estimated_cycles,
                    entities: task.entities.clone(),
                }
            })
            .collect();

        let rx_timeouts = self
            .catalog
            .frames
            .iter()
            .filter(|frame| frame.direction == TestbenchDirection::Rx)
            .filter_map(|frame| {
                let tmo = frame.timeout_ms.unwrap_or(0);
                let first_tmo = frame.first_timeout_ms.unwrap_or(0);
                if tmo == 0 && first_tmo == 0 {
                    return None;
                }
                let muted = self.muted_rx_frames.contains(&frame.id);
                let last_rx = self.last_rx_epoch_by_frame.get(&frame.id).copied();
                let (elapsed_since_rx_ms, timed_out) = match last_rx {
                    Some(last) => {
                        let elapsed = self.current_epoch.saturating_sub(last);
                        let deadline = u64::from(if tmo > 0 { tmo } else { first_tmo });
                        (elapsed, deadline > 0 && elapsed >= deadline)
                    }
                    None => {
                        let elapsed = self.current_epoch;
                        let armed = first_tmo > 0;
                        let timed_out = armed && elapsed >= u64::from(first_tmo);
                        (elapsed, timed_out)
                    }
                };
                Some(TestbenchRxTimeoutState {
                    frame_id: frame.id.clone(),
                    frame_name: frame.name.clone(),
                    channel_id: frame.channel_id,
                    channel_name: frame.channel_name.clone(),
                    can_id: frame.can_id,
                    extended: frame.extended,
                    timeout_ms: tmo,
                    first_timeout_ms: first_tmo,
                    muted,
                    last_rx_epoch_ms: last_rx,
                    elapsed_since_rx_ms,
                    timed_out,
                })
            })
            .collect();

        TestbenchRuntimeObservation {
            epoch_ms: self.current_epoch,
            tick_count,
            os_tasks,
            rx_timeouts,
            dtc_summary: self.dtc_summary.clone(),
            muted_rx_frames: self.muted_rx_frames.iter().cloned().collect(),
        }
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
        match self.process.write_stdin(text.as_bytes()) {
            Err(_) if !self.process.is_running()? => Err(self.unexpected_exit_error(&[])),
            result => result,
        }
    }

    fn read_stderr_tail(&self) -> String {
        fs::read_to_string(self.process.stderr_path())
            .map(|text| truncate_utf8_suffix(text.trim(), 2048).to_owned())
            .unwrap_or_default()
    }

    fn drain_remaining_stdout_after_exit(&mut self) -> Vec<String> {
        let mut drained = self.drain_stdout_lines().unwrap_or_default();
        let remainder = self.pending_line.trim().to_owned();
        self.pending_line.clear();
        if !remainder.is_empty() {
            self.push_raw_log(format!("<< {remainder}"));
            drained.push(remainder);
        }
        drained
    }

    fn unexpected_exit_error(&mut self, observed_stdout: &[String]) -> LocalizedText {
        let exit_result = self.process.wait();
        let mut stdout_lines: Vec<_> = self.handshake_stdout.drain(..).collect();
        stdout_lines.extend_from_slice(observed_stdout);
        stdout_lines.extend(self.drain_remaining_stdout_after_exit());
        let stderr_tail = self.read_stderr_tail();
        let detail =
            format_exit_diagnostic_detail(Some(exit_result.as_ref()), &stdout_lines, &stderr_tail);
        self.stopped = true;
        let error = crate::product_message!(
            "backend.testbench.process_exited",
            "detail" => detail
        );
        self.terminal_exit_error = Some(error.clone());
        error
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
            let mut lines = self.drain_stdout_lines()?.into_iter();
            while let Some(raw) = lines.next() {
                let parsed = parse_host_batch_line(&raw);
                if matcher(&parsed) {
                    // The file offset already covers the entire read, including any failure tail.
                    for trailing in lines {
                        push_bounded_line(&mut self.handshake_stdout, trailing);
                    }
                    return Ok(parsed);
                }
                push_bounded_line(&mut self.handshake_stdout, raw);
            }
            if !self.process.is_running()? {
                return Err(self.unexpected_exit_error(&[]));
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
        if self.stopped {
            return Err(self
                .terminal_exit_error
                .clone()
                .unwrap_or_else(|| crate::product_message!("backend.testbench.not_running")));
        }
        if !self.process.is_running()? {
            return Err(self.unexpected_exit_error(&[]));
        }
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
        let mut nm_states = Vec::new();
        let mut lin_frames = Vec::new();
        let mut lin_states = Vec::new();
        let mut diagnostic_stdout = std::mem::take(&mut self.handshake_stdout);
        let mut reject = None;

        loop {
            for raw in self.drain_stdout_lines()? {
                match parse_host_batch_line(&raw) {
                    HostBatchLine::Out(rec) => outs.push(rec),
                    HostBatchLine::NmState(state) => nm_states.push(state),
                    HostBatchLine::LinFrame(frame) => lin_frames.push(frame),
                    HostBatchLine::LinState(state) => lin_states.push(state),
                    HostBatchLine::Commit(receipt) => {
                        self.current_epoch = receipt.epoch.max(self.current_epoch);
                        self.apply_lin_states(&lin_states);
                        let lin_traces = self.apply_lin_frames(&lin_frames);
                        return Ok(BatchExecutionResult {
                            outs,
                            nm_states,
                            lin_traces,
                            receipt: Some(receipt),
                            reject,
                        });
                    }
                    HostBatchLine::Reject(rej) => {
                        reject = Some(rej);
                    }
                    HostBatchLine::Other(line) => {
                        push_bounded_line(&mut diagnostic_stdout, line);
                    }
                    HostBatchLine::Ready(_) | HostBatchLine::ProtocolOk(_) => {}
                }
            }
            if let Some(rej) = reject.clone() {
                // On a rejected RX/MODE inside BEGIN..COMMIT, COMMIT also triggers a REJECT or COMMIT_ERROR.
                // Drain briefly to collect any immediate follow-up line.
                std::thread::sleep(Duration::from_millis(15));
                for raw in self.drain_stdout_lines()? {
                    match parse_host_batch_line(&raw) {
                        HostBatchLine::Out(rec) => outs.push(rec),
                        HostBatchLine::NmState(state) => nm_states.push(state),
                        HostBatchLine::LinFrame(frame) => lin_frames.push(frame),
                        HostBatchLine::LinState(state) => lin_states.push(state),
                        HostBatchLine::Commit(receipt) => {
                            self.current_epoch = receipt.epoch.max(self.current_epoch);
                            self.apply_lin_states(&lin_states);
                            let lin_traces = self.apply_lin_frames(&lin_frames);
                            return Ok(BatchExecutionResult {
                                outs,
                                nm_states,
                                lin_traces,
                                receipt: Some(receipt),
                                reject: Some(rej),
                            });
                        }
                        _ => {}
                    }
                }
                self.apply_lin_states(&lin_states);
                let lin_traces = self.apply_lin_frames(&lin_frames);
                return Ok(BatchExecutionResult {
                    outs,
                    nm_states,
                    lin_traces,
                    receipt: None,
                    reject: Some(rej),
                });
            }
            if !self.process.is_running()? {
                let observed: Vec<String> = diagnostic_stdout.into_iter().collect();
                return Err(self.unexpected_exit_error(&observed));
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

    fn apply_lin_states(&mut self, records: &[HostBatchLinStateRecord]) {
        for rec in records {
            let cat = self
                .catalog
                .lin_channels
                .iter()
                .find(|c| {
                    c.lin_channel_id == rec.lin_channel || c.comm_channel_id == rec.comm_channel
                })
                .cloned();
            let channel_key = cat
                .as_ref()
                .map(|c| c.channel_key.clone())
                .unwrap_or_else(|| format!("lin:ch{}", rec.lin_channel));
            let name = cat
                .as_ref()
                .map(|c| c.name.clone())
                .unwrap_or_else(|| format!("LIN{}", rec.lin_channel));
            let active_schedule_name = if rec.active_schedule == 0 {
                Some("NULL_SCHEDULE".to_owned())
            } else {
                cat.as_ref().and_then(|c| {
                    c.schedules
                        .iter()
                        .find(|s| s.handle == rec.active_schedule)
                        .map(|s| s.name.clone())
                })
            };
            let staged_responses: Vec<TestbenchLinStagedResponse> = self
                .lin_staged_responses
                .iter()
                .filter(|((ch, _), _)| *ch == rec.lin_channel)
                .map(|(_, v)| v.clone())
                .collect();
            self.lin_dropped_events = self.lin_dropped_events.max(rec.dropped_frames);
            self.lin_channels.insert(
                rec.lin_channel,
                TestbenchLinChannelState {
                    channel_key,
                    name,
                    comm_channel_id: rec.comm_channel,
                    lin_channel_id: rec.lin_channel,
                    lin_status: lin_status_name(rec.lin_status).to_owned(),
                    linif_operational: rec.linif_operational,
                    linsm_mode: linsm_mode_name(rec.linsm_mode).to_owned(),
                    active_schedule_handle: rec.active_schedule,
                    active_schedule_name,
                    requested_schedule_handle: rec
                        .schedule_pending
                        .then_some(rec.requested_schedule),
                    schedule_pending: rec.schedule_pending,
                    has_last_slot: rec.has_last_slot,
                    last_schedule_handle: rec.has_last_slot.then_some(rec.last_schedule),
                    last_entry_index: rec.has_last_slot.then_some(rec.last_entry),
                    next_entry_index: Some(rec.next_entry),
                    remaining_ticks: Some(rec.remaining_ticks),
                    wakeup_support: rec.wakeup_support,
                    wakeup_pending: rec.wakeup_pending,
                    wakeup_pending_sm: rec.wakeup_pending_sm,
                    sleep_pending_sm: rec.sleep_pending_sm,
                    comm_mode: TestbenchComMMode::from_raw(rec.comm_mode),
                    dropped_frames: rec.dropped_frames,
                    observed: true,
                    sampled_epoch_ms: Some(rec.epoch),
                    staged_responses,
                },
            );
        }
    }

    fn apply_lin_frames(
        &mut self,
        records: &[HostBatchLinFrameRecord],
    ) -> Vec<TestbenchTraceEntry> {
        let mut added = Vec::new();
        for rec in records {
            if !self.lin_seen_sequences.insert(rec.sequence) {
                continue;
            }
            if self.lin_seen_sequences.len() > 2048
                && let Some(&oldest) = self.lin_seen_sequences.iter().next()
            {
                self.lin_seen_sequences.remove(&oldest);
            }
            let cat = self
                .catalog
                .lin_channels
                .iter()
                .find(|c| c.lin_channel_id == rec.lin_channel);
            let channel_key = cat
                .map(|c| c.channel_key.clone())
                .unwrap_or_else(|| format!("lin:ch{}", rec.lin_channel));
            let channel_name = cat
                .map(|c| c.name.clone())
                .unwrap_or_else(|| format!("LIN{}", rec.lin_channel));
            let matched_frame =
                cat.and_then(|c| c.frames.iter().find(|f| f.frame_id == rec.frame_id));
            let schedule_name = if rec.has_slot {
                cat.and_then(|c| {
                    c.schedules
                        .iter()
                        .find(|s| s.handle == rec.schedule_handle)
                        .map(|s| s.name.clone())
                })
            } else {
                None
            };
            let direction = match rec.drc {
                0 => "TX",
                1 => "RX",
                _ => "INTERNAL",
            };
            let cs_model = if rec.cs_model == 0 {
                "ENHANCED"
            } else {
                "CLASSIC"
            };
            let reception = lin_reception_status(rec);
            let payload_hex = if rec.has_wire_bytes && !rec.data.is_empty() {
                format_hex_spaced(&rec.data)
            } else {
                String::new()
            };
            let frame_name = if rec.is_sleep_frame {
                Some("GoToSleep".to_owned())
            } else {
                matched_frame.map(|f| f.name.clone())
            };
            let summary = match reception {
                TestbenchLinReceptionStatus::TxOk => format!(
                    "LIN TX 0x{:02X} ({} B) · CS 0x{:02X}",
                    rec.frame_id, rec.length, rec.checksum
                ),
                TestbenchLinReceptionStatus::RxOk => format!(
                    "LIN RX 0x{:02X} OK ({} B) · CS 0x{:02X}",
                    rec.frame_id, rec.length, rec.checksum
                ),
                TestbenchLinReceptionStatus::RxNoResponse => {
                    format!("LIN RX 0x{:02X} NO_RESPONSE", rec.frame_id)
                }
                TestbenchLinReceptionStatus::RxError => format!(
                    "LIN RX 0x{:02X} CHECKSUM_ERROR · CS 0x{:02X}",
                    rec.frame_id, rec.checksum
                ),
                TestbenchLinReceptionStatus::SleepFrame => {
                    "LIN Go-To-Sleep Frame (0x3C)".to_owned()
                }
                TestbenchLinReceptionStatus::Operational => {
                    format!("LIN HEADER 0x{:02X}", rec.frame_id)
                }
                TestbenchLinReceptionStatus::Unknown => {
                    format!("LIN 0x{:02X} UNKNOWN_STATUS", rec.frame_id)
                }
            };
            let entry = self.push_trace(TestbenchTraceEntry {
                id: 0,
                epoch_ms: rec.epoch,
                channel_id: Some(rec.lin_channel),
                channel_name,
                direction: direction.to_owned(),
                can_id: Some(u32::from(rec.frame_id)),
                extended: false,
                fd: false,
                dlc: rec.length,
                payload_hex,
                frame_id: matched_frame.map(|f| f.path.clone()),
                frame_name,
                kind: TestbenchTraceKind::Lin,
                is_nm: false,
                lin: Some(TestbenchLinTraceDetails {
                    channel_key,
                    lin_channel_id: rec.lin_channel,
                    comm_channel_id: rec.comm_channel,
                    frame_id: rec.frame_id,
                    pid: rec.pid,
                    checksum_model: cs_model.to_owned(),
                    wire_checksum: rec.checksum,
                    reception_status: reception,
                    has_wire_bytes: rec.has_wire_bytes,
                    payload_valid: rec.payload_valid,
                    is_sleep_frame: rec.is_sleep_frame,
                    schedule_handle: rec.has_slot.then_some(rec.schedule_handle),
                    schedule_name,
                    entry_index: rec.has_slot.then_some(rec.entry_index),
                    sequence: rec.sequence,
                }),
                summary,
                signals: Vec::new(),
            });
            added.push(entry);
        }
        added
    }

    fn apply_nm_states(&mut self, records: &[HostBatchNmStateRecord]) -> Vec<TestbenchTraceEntry> {
        if records.is_empty() {
            return Vec::new();
        }
        let nm_catalog = self.catalog.network_management.clone();
        let prev_all_sleep = self.all_can_nm_channels_asleep();
        let mut new_entries = Vec::new();
        for rec in records {
            let comm_state = TestbenchComMState::from_raw(rec.comm_state);
            let comm_mode = TestbenchComMMode::from_raw(rec.comm_mode);
            let cansm_state = TestbenchCanSmState::from_raw(rec.cansm);
            let nm_state = TestbenchNmState::from_raw(rec.cannm);
            let ch_meta = nm_catalog.as_ref().and_then(|nm| {
                nm.channels
                    .iter()
                    .find(|c| c.comm_channel_id == rec.channel)
            });
            let channel_name = ch_meta
                .map(|c| c.channel_name.clone())
                .unwrap_or_else(|| self.catalog.channel_name(rec.controller));
            let prev = self.nm_channels.get(&rec.channel).cloned();
            let sustained = prev.as_ref().is_some_and(|p| p.bus_off_sustained);

            if let Some(old) = &prev {
                if old.nm_state != nm_state && nm_state != TestbenchNmState::Uninit {
                    new_entries.push(self.push_trace(TestbenchTraceEntry {
                        id: 0,
                        epoch_ms: rec.epoch,
                        channel_id: Some(rec.controller),
                        channel_name: channel_name.clone(),
                        direction: "SYS".into(),
                        can_id: None,
                        extended: false,
                        fd: false,
                        dlc: 0,
                        payload_hex: format!("{} -> {}", old.nm_state.as_str(), nm_state.as_str()),
                        frame_id: None,
                        frame_name: None,
                        kind: TestbenchTraceKind::System,
                        is_nm: true,
                        lin: None,
                        summary: format!(
                            "{channel_name} CanNm: {} → {} (ComM: {})",
                            old.nm_state.as_str(),
                            nm_state.as_str(),
                            comm_mode.as_str(),
                        ),
                        signals: Vec::new(),
                    }));
                }

                let l2_threshold = ch_meta.map_or(2, |c| c.bor_counter_l1_to_l2).max(1);
                let l1_ms = ch_meta.map_or(0, |c| c.bor_time_l1_ms);
                let l2_ms = ch_meta.map_or(0, |c| c.bor_time_l2_ms);

                if rec.bor_count > old.bor_counter {
                    let escalated = rec.bor_count >= l2_threshold;
                    let summary = if escalated {
                        format!(
                            "{channel_name} CanSM: Bus-Off #{} → 升级 L2 慢恢复 ({l2_ms} ms)",
                            rec.bor_count
                        )
                    } else {
                        format!(
                            "{channel_name} CanSM: Bus-Off #{} → L1 快恢复 ({l1_ms} ms)",
                            rec.bor_count
                        )
                    };
                    new_entries.push(self.push_trace(TestbenchTraceEntry {
                        id: 0,
                        epoch_ms: rec.epoch,
                        channel_id: Some(rec.controller),
                        channel_name: channel_name.clone(),
                        direction: "SYS".into(),
                        can_id: None,
                        extended: false,
                        fd: false,
                        dlc: 0,
                        payload_hex: format!(
                            "BOR #{} ({})",
                            rec.bor_count,
                            if escalated { "L2" } else { "L1" }
                        ),
                        frame_id: None,
                        frame_name: None,
                        kind: TestbenchTraceKind::System,
                        is_nm: true,
                        lin: None,
                        summary,
                        signals: Vec::new(),
                    }));
                } else if old.cansm_state == TestbenchCanSmState::BusOff
                    && cansm_state == TestbenchCanSmState::FullCom
                    && rec.bor_count > 0
                {
                    let ensured_ms = ch_meta.map_or(0, |c| c.bor_tx_ensured_ms);
                    new_entries.push(self.push_trace(TestbenchTraceEntry {
                        id: 0,
                        epoch_ms: rec.epoch,
                        channel_id: Some(rec.controller),
                        channel_name: channel_name.clone(),
                        direction: "SYS".into(),
                        can_id: None,
                        extended: false,
                        fd: false,
                        dlc: 0,
                        payload_hex: format!("TX_ENSURED ({ensured_ms} ms)"),
                        frame_id: None,
                        frame_name: None,
                        kind: TestbenchTraceKind::System,
                        is_nm: true,
                        lin: None,
                        summary: format!(
                            "{channel_name} CanSM: 控制器恢复发送，进入 TxEnsured 观察 ({ensured_ms} ms)"
                        ),
                        signals: Vec::new(),
                    }));
                } else if old.bor_counter > 0
                    && rec.bor_count == 0
                    && cansm_state == TestbenchCanSmState::FullCom
                {
                    new_entries.push(self.push_trace(TestbenchTraceEntry {
                        id: 0,
                        epoch_ms: rec.epoch,
                        channel_id: Some(rec.controller),
                        channel_name: channel_name.clone(),
                        direction: "SYS".into(),
                        can_id: None,
                        extended: false,
                        fd: false,
                        dlc: 0,
                        payload_hex: "BOR_RECOVERED".into(),
                        frame_id: None,
                        frame_name: None,
                        kind: TestbenchTraceKind::System,
                        is_nm: true,
                        lin: None,
                        summary: format!(
                            "{channel_name} CanSM: TxEnsured 通过，恢复正常（Bus-Off 计数归零）"
                        ),
                        signals: Vec::new(),
                    }));
                }
            }

            self.nm_channels.insert(
                rec.channel,
                TestbenchNmChannelState {
                    comm_channel_id: rec.channel,
                    controller_id: rec.controller,
                    channel_name,
                    comm_state,
                    comm_mode,
                    cansm_state,
                    nm_state,
                    bor_counter: rec.bor_count,
                    local_request: comm_state == TestbenchComMState::FullComNetworkRequested,
                    bus_off_sustained: sustained,
                },
            );
        }

        let now_all_sleep = self.all_can_nm_channels_asleep();
        self.all_channels_bus_sleep = now_all_sleep;
        if !prev_all_sleep && now_all_sleep {
            let epoch = records.last().map_or(self.current_epoch, |r| r.epoch);
            let summary = if self.catalog.persistence_enabled {
                "全通道已进入 Bus-Sleep 就绪态（执行温重启或正常停机时触发关机 NV 落盘）".to_owned()
            } else {
                "全通道已进入 Bus-Sleep".to_owned()
            };
            new_entries.push(self.push_trace(TestbenchTraceEntry {
                id: 0,
                epoch_ms: epoch,
                channel_id: None,
                channel_name: "EcuM".into(),
                direction: "SYS".into(),
                can_id: None,
                extended: false,
                fd: false,
                dlc: 0,
                payload_hex: if self.catalog.persistence_enabled {
                    "BUS_SLEEP_READY (NV on shutdown)".into()
                } else {
                    "ALL_CHANNELS_BUS_SLEEP".into()
                },
                frame_id: None,
                frame_name: None,
                kind: TestbenchTraceKind::System,
                is_nm: true,
                lin: None,
                summary,
                signals: Vec::new(),
            }));
        }
        new_entries
    }

    fn all_can_nm_channels_asleep(&self) -> bool {
        let Some(nm) = &self.catalog.network_management else {
            return false;
        };
        let nm_ids: Vec<u8> = nm
            .channels
            .iter()
            .filter(|c| c.can_nm_enabled)
            .map(|c| c.comm_channel_id)
            .collect();
        if nm_ids.is_empty() {
            return false;
        }
        nm_ids.iter().all(|id| {
            self.nm_channels
                .get(id)
                .is_some_and(|st| st.nm_state == TestbenchNmState::BusSleep)
        })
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
            let matched_nm = self.catalog.network_management.as_ref().and_then(|nm| {
                nm.channels.iter().find(|ch| {
                    ch.can_nm_enabled
                        && ch.controller_id == rec.channel
                        && ch.tx_can_id == Some(rec.id)
                        && ch.tx_extended == rec.extended
                })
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
            let (kind, is_nm, summary) = if let Some(nm_ch) = matched_nm {
                (
                    TestbenchTraceKind::Nm,
                    true,
                    format_nm_frame_summary("Tx", nm_ch, &rec.data),
                )
            } else if is_uds_rsp {
                let is_rcrrp = rec.data.len() >= 4
                    && (rec.data[0] & 0xF0) == 0
                    && rec.data[1] == 0x7F
                    && rec.data[3] == 0x78;
                let is_neg = !is_rcrrp
                    && rec.data.len() >= 4
                    && (rec.data[0] & 0xF0) == 0
                    && rec.data[1] == 0x7F;
                if is_rcrrp {
                    (
                        TestbenchTraceKind::UdsPositive,
                        false,
                        format!(
                            "UDS NRC 0x78 (RCRRP): Response Pending for SID 0x{:02X}",
                            rec.data[2]
                        ),
                    )
                } else {
                    (
                        if is_neg {
                            TestbenchTraceKind::UdsNegative
                        } else {
                            TestbenchTraceKind::UdsPositive
                        },
                        false,
                        format!("DoCAN response frame ({} B)", rec.data.len()),
                    )
                }
            } else if is_gw {
                (
                    TestbenchTraceKind::Gateway,
                    false,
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
                        .map(|s| format!("{}={}", s.signal_name, s.display_value))
                        .collect();
                    format!("{}: {}", frame.name, parts.join(", "))
                };
                (TestbenchTraceKind::Can, false, sig_summary)
            } else {
                (
                    TestbenchTraceKind::Can,
                    false,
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
                frame_name: matched_frame
                    .as_ref()
                    .map(|f| f.name.clone())
                    .or_else(|| matched_nm.map(|_| "CanNmTxPdu".to_owned())),
                kind,
                is_nm,
                lin: None,
                summary,
                signals,
            });
            new_entries.push(entry);
        }
        new_entries
    }

    fn advance_diagnostic_timers(
        &mut self,
        delta_ms: u64,
        tick_s3: bool,
    ) -> Option<TestbenchTraceEntry> {
        if delta_ms == 0 {
            return None;
        }
        let delta = u32::try_from(delta_ms).unwrap_or(u32::MAX);
        if let Some(diag) = &self.catalog.diagnostic {
            for sec in &diag.security_levels {
                if let Some((attempts, delay)) = self.security_attempts.get_mut(&sec.level)
                    && *delay > 0
                {
                    *delay = delay.saturating_sub(delta);
                    if *delay == 0 && sec.reset_attempts_on_timeout {
                        *attempts = 0;
                    }
                }
            }
        }
        if tick_s3 && let Some(rem) = self.s3_remaining_ms {
            let next = rem.saturating_sub(delta);
            if next == 0 {
                let s3_total = self.catalog.diagnostic.as_ref().map_or(5000, |d| d.s3_ms);
                self.active_session = 0x01;
                self.s3_remaining_ms = None;
                self.active_security_level = 0;
                self.security_seeds.clear();
                self.dtc_setting_enabled = true;
                return Some(self.push_trace(TestbenchTraceEntry {
                    id: 0,
                    epoch_ms: self.current_epoch,
                    channel_id: None,
                    channel_name: "DCM".into(),
                    direction: "SYS".into(),
                    can_id: None,
                    extended: false,
                    fd: false,
                    dlc: 0,
                    payload_hex: format!("S3 TIMEOUT ({s3_total} ms)"),
                    frame_id: None,
                    frame_name: None,
                    kind: TestbenchTraceKind::System,
                    is_nm: false,
                    lin: None,
                    summary: format!(
                        "S3 超时（{s3_total} ms），会话已回退 Default (0x01) 并自动回锁安全等级"
                    ),
                    signals: Vec::new(),
                }));
            }
            self.s3_remaining_ms = Some(next);
        }
        None
    }

    fn security_level_states(&self) -> Vec<TestbenchSecurityLevelState> {
        let mut levels = std::collections::BTreeSet::<u8>::new();
        if let Some(diag) = &self.catalog.diagnostic {
            for sec in &diag.security_levels {
                levels.insert(sec.level);
            }
        }
        for &lvl in self.security_attempts.keys() {
            levels.insert(lvl);
        }
        for &lvl in self.security_seeds.keys() {
            levels.insert(lvl);
        }
        levels
            .into_iter()
            .map(|level| {
                let (failed_attempts, cooldown_remaining_ms) = self
                    .security_attempts
                    .get(&level)
                    .copied()
                    .unwrap_or((0, 0));
                TestbenchSecurityLevelState {
                    level,
                    failed_attempts,
                    cooldown_remaining_ms,
                    latest_seed_hex: self.security_seeds.get(&level).cloned(),
                }
            })
            .collect()
    }

    fn primary_security_state(&self) -> (u8, u32) {
        if let Some(diag) = &self.catalog.diagnostic {
            for sec in &diag.security_levels {
                if let Some(&(attempts, delay)) = self.security_attempts.get(&sec.level)
                    && (delay > 0 || attempts > 0)
                {
                    return (attempts, delay);
                }
            }
            if let Some(first) = diag.security_levels.first()
                && let Some(&(attempts, delay)) = self.security_attempts.get(&first.level)
            {
                return (attempts, delay);
            }
        }
        (0, 0)
    }

    /// Account for the command batch, then settle the clock without replaying
    /// the command. Stop at the first rejection, keeping every committed trace.
    fn finish_advance(
        &mut self,
        mut previous: u64,
        mut remaining: u64,
        mut rejection: Option<String>,
        traces: &mut Vec<TestbenchTraceEntry>,
    ) -> Result<Option<String>, LocalizedText> {
        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
        loop {
            if let Some(timeout) =
                self.advance_diagnostic_timers(self.current_epoch.saturating_sub(previous), true)
            {
                traces.push(timeout);
            }
            if remaining == 0 || rejection.is_some() {
                return Ok(rejection);
            }
            let slice = remaining.min(SAFE_REPLAY_SPAN_MS);
            previous = self.current_epoch;
            let batch = self.execute_batch(previous.saturating_add(slice), &[])?;
            traces.extend(self.record_output_records(&batch.outs, diag_rsp));
            traces.extend(self.apply_nm_states(&batch.nm_states));
            traces.extend(batch.lin_traces);
            rejection = format_rejection(batch.receipt.as_ref(), batch.reject.as_ref());
            remaining -= slice;
        }
    }

    pub fn step(
        &mut self,
        advance_ms: u32,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let mut new_traces = Vec::new();
        let rejection = self.finish_advance(
            self.current_epoch,
            u64::from(advance_ms.max(1)),
            None,
            &mut new_traces,
        )?;
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    /// Toggles Rx frame silence/muting fault injection for a configured ECU Rx frame.
    ///
    /// While muted, host `send_can`, trace replay, and virtual bus bridge ingress intercept
    /// frames matching this Rx PDU so advancing logical ticks genuinely triggers `ComTimeout`
    /// (and any linked `Dem_SetEventStatus` DTC) inside the virtual ECU.
    pub fn set_rx_frame_muted(
        &mut self,
        request: &VirtualEcuRxMuteRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let frame = self
            .catalog
            .frames
            .iter()
            .find(|f| f.id == request.frame_id && f.direction == TestbenchDirection::Rx)
            .cloned()
            .ok_or_else(|| {
                crate::product_message!(
                    "backend.testbench.frame_not_found",
                    "frame" => &request.frame_id
                )
            })?;

        if request.muted {
            self.muted_rx_frames.insert(frame.id.clone());
        } else {
            self.muted_rx_frames.remove(&frame.id);
        }

        let mut new_traces = Vec::new();
        new_traces.push(self.push_trace(TestbenchTraceEntry {
            id: 0,
            epoch_ms: self.current_epoch,
            channel_id: Some(frame.channel_id),
            channel_name: frame.channel_name.clone(),
            direction: "SYS".into(),
            can_id: Some(frame.can_id),
            extended: frame.extended,
            fd: frame.fd,
            dlc: 0,
            payload_hex: if request.muted {
                "RX_MUTE ON".into()
            } else {
                "RX_MUTE OFF".into()
            },
            frame_id: Some(frame.id.clone()),
            frame_name: Some(frame.name.clone()),
            kind: TestbenchTraceKind::System,
            is_nm: false,
            lin: None,
            summary: if request.muted {
                format!(
                    "故障注入：静默 Rx 报文 {} (0x{:X})，后续到达帧将被拦截以触发 ComTimeout",
                    frame.name, frame.can_id
                )
            } else {
                format!(
                    "故障恢复：取消 Rx 报文 {} (0x{:X}) 静默，恢复正常接收",
                    frame.name, frame.can_id
                )
            },
            signals: Vec::new(),
        }));

        let mut rejection = None;
        if let Some(advance) = request.advance_ms
            && advance > 0
        {
            let stepped = self.step(advance, freshness, stale_reason)?;
            new_traces.extend(stepped.new_traces);
            rejection = stepped.rejection;
        }

        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    /// Queries the live ECU via real UDS `0x19 0x02 0xFF` to refresh the DTC status summary.
    pub fn refresh_dtc_summary(
        &mut self,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let diag =
            self.catalog.diagnostic.as_ref().ok_or_else(|| {
                crate::product_message!("backend.testbench.diagnostic_unavailable")
            })?;
        if diag.dem.is_none() || !diag.supported_services.contains(&0x19) {
            return Err(crate::product_message!(
                "backend.testbench.diagnostic_unavailable"
            ));
        }
        let req = VirtualEcuUdsRequest {
            request_hex: "19 02 FF".into(),
            label: Some("Refresh DTC Summary".into()),
        };
        self.send_uds(&req, freshness, stale_reason)
    }

    /// Executes a segmented streaming replay of a `.asc` or `.jsonl` CAN trace safely within
    /// `HostBatchV2/V3` limits (`<= 500 ms` span and `<= 128` frames per batch by default).
    pub fn replay_trace(
        &mut self,
        request: &VirtualEcuTraceReplayRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<(TestbenchTurnResult, ReplayExecutionOutput), LocalizedText> {
        let parsed = parse_trace(&request.content, request.format)?;
        let options =
            ReplayPlanOptions::clamped(request.chunk_span_ms, request.max_frames_per_chunk);
        let segments = plan_replay_segments(&parsed.frames, options);
        let start_epoch = self.current_epoch;
        let base_epoch = self.current_epoch.saturating_add(1);
        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));

        let mut new_traces = Vec::new();
        let mut all_tx_records = Vec::new();
        let mut dispatched_frames: u32 = 0;
        let mut muted_frames: u32 = 0;
        let mut rejected_frames: u32 = 0;
        let mut first_rejection: Option<String> = None;

        for seg in &segments {
            let target_epoch = base_epoch.saturating_add(seg.target_offset_ms);
            let mut cmds = Vec::with_capacity(seg.frames.len());
            let mut staged_frames = Vec::with_capacity(seg.frames.len());

            for frame in &seg.frames {
                if self
                    .is_rx_frame_muted(frame.channel_id, frame.can_id, frame.extended)
                    .is_some()
                {
                    muted_frames = muted_frames.saturating_add(1);
                    continue;
                }
                cmds.push(format_rx_command(frame));
                staged_frames.push(frame);
            }

            let BatchExecutionResult {
                outs,
                nm_states,
                lin_traces,
                receipt,
                reject,
            } = self.execute_batch(target_epoch, &cmds)?;
            let seg_rejection = format_rejection(receipt.as_ref(), reject.as_ref());
            if let Some(rej) = seg_rejection {
                rejected_frames = rejected_frames.saturating_add(staged_frames.len() as u32);
                if first_rejection.is_none() {
                    first_rejection = Some(rej);
                }
            } else {
                dispatched_frames = dispatched_frames.saturating_add(staged_frames.len() as u32);
                for frame in staged_frames {
                    if let Some(cat_frame) = self
                        .catalog
                        .find_frame_by_bus(
                            frame.channel_id,
                            frame.can_id,
                            frame.extended,
                            TestbenchDirection::Rx,
                        )
                        .cloned()
                    {
                        self.last_rx_epoch_by_frame
                            .insert(cat_frame.id.clone(), self.current_epoch);
                        for sig in decode_frame_signals(&cat_frame, &frame.data, self.current_epoch)
                        {
                            self.signal_cache.insert(sig.signal_id.clone(), sig);
                        }
                    }
                }
            }
            all_tx_records.extend(outs.iter().cloned());
            new_traces.extend(self.record_output_records(&outs, diag_rsp));
            new_traces.extend(self.apply_nm_states(&nm_states));
            new_traces.extend(lin_traces);
        }

        let end_epoch = self.current_epoch;
        if let Some(s3_trace) =
            self.advance_diagnostic_timers(end_epoch.saturating_sub(start_epoch), true)
        {
            new_traces.push(s3_trace);
        }

        let format_label = match parsed.format {
            TestbenchTraceFormat::Asc => "asc",
            TestbenchTraceFormat::Jsonl | TestbenchTraceFormat::Auto => "jsonl",
        };
        let source_label = request
            .source_label
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(format_label)
            .to_owned();
        let summary = TestbenchTraceReplaySummary {
            format: format_label.to_owned(),
            source_label: source_label.clone(),
            total_frames: parsed.frames.len() as u32,
            dispatched_frames,
            muted_frames,
            rejected_frames,
            tx_frames: all_tx_records.len() as u32,
            segments_executed: segments.len() as u32,
            start_epoch_ms: start_epoch,
            end_epoch_ms: end_epoch,
            duration_ms: end_epoch.saturating_sub(start_epoch),
        };
        self.last_replay_summary = Some(summary.clone());

        new_traces.push(self.push_trace(TestbenchTraceEntry {
            id: 0,
            epoch_ms: end_epoch,
            channel_id: None,
            channel_name: "REPLAY".into(),
            direction: "SYS".into(),
            can_id: None,
            extended: false,
            fd: false,
            dlc: 0,
            payload_hex: format!(
                "{} · {} segs · {} Rx / {} Tx",
                format_label.to_ascii_uppercase(),
                summary.segments_executed,
                summary.dispatched_frames,
                summary.tx_frames
            ),
            frame_id: None,
            frame_name: None,
            kind: if first_rejection.is_some() {
                TestbenchTraceKind::Reject
            } else {
                TestbenchTraceKind::System
            },
            is_nm: false,
            lin: None,
            summary: format!(
                "分段回放 {source_label}：{} 帧（发送 {}，静默 {}，拒收 {}），{} 分段，推进 {} ms，产出 {} Tx",
                summary.total_frames,
                summary.dispatched_frames,
                summary.muted_frames,
                summary.rejected_frames,
                summary.segments_executed,
                summary.duration_ms,
                summary.tx_frames
            ),
            signals: Vec::new(),
        }));

        let turn = TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection: first_rejection,
        };
        let output = ReplayExecutionOutput {
            summary,
            tx_records: all_tx_records,
        };
        Ok((turn, output))
    }

    /// Drives one free-running virtual bus bridge tick against the underlying `HostBatchV2/V3` ECU.
    pub fn drive_bridge_tick(
        &mut self,
        advance_ms: u64,
        inbound_frames: &[CanBusFrame],
    ) -> Result<BridgeTickOutcome, LocalizedText> {
        let prev_epoch = self.current_epoch;
        let step = advance_ms.clamp(1, SAFE_REPLAY_SPAN_MS);
        let target_epoch = self.current_epoch.saturating_add(step);

        let mut cmds = Vec::with_capacity(inbound_frames.len());
        let mut active_inbound = Vec::with_capacity(inbound_frames.len());
        let mut muted_rx_frames: u32 = 0;

        for frame in inbound_frames {
            if self
                .is_rx_frame_muted(frame.channel_id, frame.can_id, frame.extended)
                .is_some()
            {
                muted_rx_frames = muted_rx_frames.saturating_add(1);
                continue;
            }
            cmds.push(format!(
                "RX {} {} {} {} {} {}",
                frame.channel_id,
                if frame.extended {
                    "EXTENDED"
                } else {
                    "STANDARD"
                },
                if frame.fd { 1 } else { 0 },
                frame.can_id,
                frame.data.len(),
                format_hex_lower(&frame.data),
            ));
            active_inbound.push(frame);
        }

        let BatchExecutionResult {
            outs,
            nm_states,
            // Bridge ticks return CAN frames only. apply_lin_frames has
            // already published the LIN entries to the session trace.
            lin_traces: _,
            receipt,
            reject,
        } = self.execute_batch(target_epoch, &cmds)?;
        let rejection = format_rejection(receipt.as_ref(), reject.as_ref());

        let (dispatched_rx_frames, rejected_rx_frames) = if rejection.is_some() {
            (0u32, active_inbound.len() as u32)
        } else {
            for frame in &active_inbound {
                let target_frame = self
                    .catalog
                    .find_frame_by_bus(
                        frame.channel_id,
                        frame.can_id,
                        frame.extended,
                        TestbenchDirection::Rx,
                    )
                    .cloned();
                let rx_signals = target_frame
                    .as_ref()
                    .map(|cat| {
                        self.last_rx_epoch_by_frame
                            .insert(cat.id.clone(), self.current_epoch);
                        decode_frame_signals(cat, &frame.data, self.current_epoch)
                    })
                    .unwrap_or_default();
                for sig in &rx_signals {
                    self.signal_cache.insert(sig.signal_id.clone(), sig.clone());
                }
                let summary = match &target_frame {
                    Some(cat) if !rx_signals.is_empty() => {
                        let parts: Vec<String> = rx_signals
                            .iter()
                            .take(4)
                            .map(|s| format!("{}={}", s.signal_name, s.display_value))
                            .collect();
                        format!("Bridge Rx {}: {}", cat.name, parts.join(", "))
                    }
                    Some(cat) => format!("Bridge Rx {} ({} B)", cat.name, frame.data.len()),
                    None => format!("Bridge Rx 0x{:X} ({} B)", frame.can_id, frame.data.len()),
                };
                self.push_trace(TestbenchTraceEntry {
                    id: 0,
                    epoch_ms: self.current_epoch,
                    channel_id: Some(frame.channel_id),
                    channel_name: self.catalog.channel_name(frame.channel_id),
                    direction: "Rx".into(),
                    can_id: Some(frame.can_id),
                    extended: frame.extended,
                    fd: frame.fd,
                    dlc: frame.data.len() as u8,
                    payload_hex: format_hex_spaced(&frame.data),
                    frame_id: target_frame.as_ref().map(|f| f.id.clone()),
                    frame_name: target_frame.as_ref().map(|f| f.name.clone()),
                    kind: TestbenchTraceKind::Can,
                    is_nm: false,
                    lin: None,
                    summary,
                    signals: rx_signals,
                });
            }
            (active_inbound.len() as u32, 0u32)
        };

        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
        let _ = self.record_output_records(&outs, diag_rsp);
        let _ = self.apply_nm_states(&nm_states);
        let _ = self.advance_diagnostic_timers(self.current_epoch.saturating_sub(prev_epoch), true);

        let tx_frames = outs
            .into_iter()
            .map(|rec| BridgeTxFrame {
                epoch: rec.epoch,
                frame: CanBusFrame {
                    channel_id: rec.channel,
                    can_id: rec.id,
                    extended: rec.extended,
                    fd: rec.fd,
                    brs: false,
                    data: rec.data,
                },
            })
            .collect();

        Ok(BridgeTickOutcome {
            epoch_ms: self.current_epoch,
            dispatched_rx_frames,
            muted_rx_frames,
            rejected_rx_frames,
            tx_frames,
        })
    }

    pub fn set_channel_mode(
        &mut self,
        channel_id: u8,
        mode: TestbenchChannelMode,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let prev_epoch = self.current_epoch;
        let next_epoch = self.current_epoch.saturating_add(1);
        let cmd = format!("MODE {channel_id} {}", mode.as_protocol_str());
        let BatchExecutionResult {
            outs,
            nm_states,
            lin_traces,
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
                is_nm: false,
                lin: None,
                summary: format!(
                    "{} mode -> {}",
                    self.catalog.channel_name(channel_id),
                    mode.as_protocol_str()
                ),
                signals: Vec::new(),
            }));
        }
        new_traces.extend(self.record_output_records(&outs, None));
        new_traces.extend(self.apply_nm_states(&nm_states));
        new_traces.extend(lin_traces);
        if let Some(s3_trace) =
            self.advance_diagnostic_timers(self.current_epoch.saturating_sub(prev_epoch), true)
        {
            new_traces.push(s3_trace);
        }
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
            encode_frame_request_signals(
                frame,
                &request.signal_values,
                &request.typed_signal_values,
            )?
        } else {
            Vec::new()
        };

        let prev_epoch = self.current_epoch;
        let step = u64::from(
            request
                .advance_ms
                .unwrap_or(self.catalog.default_step_ms)
                .max(1),
        );
        // Align to next periodic boundary so periodic runnables immediately emit echo/response frames.
        let advance = step - self.current_epoch % step;
        let first = advance.min(SAFE_REPLAY_SPAN_MS);
        let next_epoch = self.current_epoch.saturating_add(first);

        let is_muted = target_frame
            .as_ref()
            .is_some_and(|frame| self.muted_rx_frames.contains(&frame.id));
        if is_muted {
            let mut new_traces = Vec::new();
            let diag_rsp = self
                .catalog
                .diagnostic
                .as_ref()
                .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
            let BatchExecutionResult {
                outs,
                nm_states,
                lin_traces,
                receipt,
                reject,
            } = self.execute_batch(next_epoch, &[])?;
            let rejection = format_rejection(receipt.as_ref(), reject.as_ref());
            new_traces.push(self.push_trace(TestbenchTraceEntry {
                id: 0,
                epoch_ms: self.current_epoch,
                channel_id: Some(request.channel_id),
                channel_name: self.catalog.channel_name(request.channel_id),
                direction: "SYS".into(),
                can_id: Some(request.can_id),
                extended: request.extended,
                fd: request.fd,
                dlc: payload.len() as u8,
                payload_hex: format_hex_spaced(&payload),
                frame_id: target_frame.as_ref().map(|f| f.id.clone()),
                frame_name: target_frame.as_ref().map(|f| f.name.clone()),
                kind: TestbenchTraceKind::System,
                is_nm: false,
                lin: None,
                summary: format!(
                    "[RX MUTED] 已拦截 {} (0x{:X})，仅推进时钟以复现 ComTimeout",
                    target_frame.as_ref().map_or("CAN", |f| f.name.as_str()),
                    request.can_id
                ),
                signals: Vec::new(),
            }));
            new_traces.extend(self.record_output_records(&outs, diag_rsp));
            new_traces.extend(self.apply_nm_states(&nm_states));
            new_traces.extend(lin_traces);
            let rejection =
                self.finish_advance(prev_epoch, advance - first, rejection, &mut new_traces)?;
            return Ok(TestbenchTurnResult {
                snapshot: self.snapshot(freshness, stale_reason),
                new_traces,
                uds_response: None,
                rejection,
            });
        }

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
            nm_states,
            lin_traces,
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
            if let Some(frame) = &target_frame {
                self.last_rx_epoch_by_frame
                    .insert(frame.id.clone(), self.current_epoch);
            }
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
                    .map(|s| format!("{}={}", s.signal_name, s.display_value))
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
            is_nm: false,
            lin: None,
            summary,
            signals: rx_signals,
        }));

        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
        new_traces.extend(self.record_output_records(&outs, diag_rsp));
        new_traces.extend(self.apply_nm_states(&nm_states));
        new_traces.extend(lin_traces);
        let rejection =
            self.finish_advance(prev_epoch, advance - first, rejection, &mut new_traces)?;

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

        let uds_start_epoch = self.current_epoch;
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
            nm_states: first_nm_states,
            lin_traces,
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
                is_nm: false,
                lin: None,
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
        new_traces.extend(self.apply_nm_states(&first_nm_states));
        new_traces.extend(lin_traces);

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
                    nm_states: cf_nm_states,
                    lin_traces,
                    receipt: cf_receipt,
                    reject: cf_reject,
                } = self.execute_batch(cf_epoch, &[cf_rx])?;
                new_traces.extend(self.apply_nm_states(&cf_nm_states));
                new_traces.extend(lin_traces);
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

        // Reassemble UDS response (Single Frame or First + Consecutive Frames via automatic FC CTS),
        // chaining across intermediate NRC 0x78 (ResponsePending / RCRRP) until final response arrives.
        let mut response_payload: Option<Vec<u8>> = None;
        let mut response_frame_count: u32 = 0;
        let mut rcrrp_count: u32 = 0;
        let mut reassembly_expected: Option<usize> = None;
        let mut reassembly_buf: Vec<u8> = Vec::new();
        let mut fc_sent = false;

        let is_rcrrp = |payload: &[u8]| -> bool {
            payload.len() >= 3 && payload[0] == 0x7F && payload[2] == 0x78
        };

        let process_outs = |records: &[HostBatchOutRecord],
                            response_payload: &mut Option<Vec<u8>>,
                            response_frame_count: &mut u32,
                            rcrrp_count: &mut u32,
                            reassembly_expected: &mut Option<usize>,
                            reassembly_buf: &mut Vec<u8>,
                            fc_sent: &mut bool| {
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
                        if is_rcrrp(&data) {
                            *rcrrp_count = rcrrp_count.saturating_add(1);
                            *response_payload = None;
                            *reassembly_expected = None;
                            reassembly_buf.clear();
                            *fc_sent = false;
                        } else {
                            *response_frame_count += 1;
                            *response_payload = Some(data);
                        }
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
            &mut rcrrp_count,
            &mut reassembly_expected,
            &mut reassembly_buf,
            &mut fc_sent,
        );
        new_traces.extend(self.record_output_records(&collected_outs, diag_rsp_key));

        // Pump ECU epochs until complete UDS response arrives or configured P2 / P2* deadlines elapse.
        // Deadlines derive directly from the ECU's configured P2ServerMax, P2*ServerMax, and CanTp N_Cr,
        // bounded by a deterministic hard epoch cap and wall-clock timeout so stalled or incomplete
        // multi-frame responses terminate predictably.
        let p2_window = u64::from(diag.p2_ms.max(25));
        let p2_star_window = u64::from(diag.p2_star_ms.max(250));
        let n_cr_window = u64::from(diag.n_cr_ms.max(50));
        let hard_deadline_epoch = uds_start_epoch
            .saturating_add(p2_window)
            .saturating_add(p2_star_window.saturating_mul(4).min(20_000))
            .saturating_add(n_cr_window.min(2_000));
        let mut response_deadline_epoch = if rcrrp_count > 0 {
            self.current_epoch
                .saturating_add(p2_star_window)
                .min(hard_deadline_epoch)
        } else {
            uds_start_epoch
                .saturating_add(p2_window)
                .min(hard_deadline_epoch)
        };
        let mut reassembly_extended = false;
        if reassembly_expected.is_some() && response_payload.is_none() {
            response_deadline_epoch = response_deadline_epoch
                .max(self.current_epoch.saturating_add(n_cr_window))
                .min(hard_deadline_epoch);
            reassembly_extended = true;
        }
        let mut seen_rcrrp = rcrrp_count;
        let exchange_wall_deadline = Instant::now() + COMMAND_TIMEOUT;
        let rcrrp_step = u64::from(self.catalog.default_step_ms.clamp(1, 10));

        while rejection.is_none()
            && response_payload.is_none()
            && self.current_epoch < response_deadline_epoch
            && Instant::now() < exchange_wall_deadline
        {
            let remaining = response_deadline_epoch.saturating_sub(self.current_epoch);
            let step_inc = if rcrrp_count > 0 && reassembly_expected.is_none() {
                remaining.min(rcrrp_step).max(1)
            } else {
                1
            };
            let next_epoch = self.current_epoch.saturating_add(step_inc);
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
                nm_states: step_nm_states,
                lin_traces,
                receipt: step_receipt,
                reject: step_reject,
            } = self.execute_batch(next_epoch, &cmds)?;
            new_traces.extend(self.apply_nm_states(&step_nm_states));
            new_traces.extend(lin_traces);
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
                &mut rcrrp_count,
                &mut reassembly_expected,
                &mut reassembly_buf,
                &mut fc_sent,
            );
            if rcrrp_count > seen_rcrrp {
                seen_rcrrp = rcrrp_count;
                response_deadline_epoch = self
                    .current_epoch
                    .saturating_add(p2_star_window)
                    .min(hard_deadline_epoch);
            }
            if reassembly_expected.is_some() && response_payload.is_none() && !reassembly_extended {
                response_deadline_epoch = response_deadline_epoch
                    .max(self.current_epoch.saturating_add(n_cr_window))
                    .min(hard_deadline_epoch);
                reassembly_extended = true;
            }
            new_traces.extend(self.record_output_records(&step_outs, diag_rsp_key));
        }

        // Advance security cooldown timers for the ticks elapsed during this UDS exchange.
        let _ = self
            .advance_diagnostic_timers(self.current_epoch.saturating_sub(uds_start_epoch), false);

        let uds_view = parse_uds_response_with_context(
            &req_bytes,
            response_payload.as_deref(),
            response_frame_count,
            self.current_epoch,
            rcrrp_count,
            diag.dem.as_ref(),
        );

        // Synchronize host-tracked diagnostic state with the real ECU UDS response.
        if rejection.is_none() {
            if let Some(ses) = uds_view.session_id {
                self.active_session = ses;
                if ses == 0x01 {
                    self.s3_remaining_ms = None;
                    self.active_security_level = 0;
                    self.security_seeds.clear();
                    self.dtc_setting_enabled = true;
                } else {
                    self.s3_remaining_ms = Some(diag.s3_ms);
                    // Dcm_SetSession() unconditionally calls Dcm_Lock() on every accepted 0x10
                    // transition, including re-entering the same non-default session or SPRMIB 10 83.
                    let is_session_transition = uds_view.response_sid == Some(0x50)
                        || (uds_view.status == super::UdsResponseStatus::Suppressed
                            && uds_view.service_id == 0x10);
                    if is_session_transition {
                        self.active_security_level = 0;
                        self.security_seeds.clear();
                    }
                }
            } else if self.active_session != 0x01
                && uds_view.status != super::UdsResponseStatus::NoResponse
            {
                // Any valid UDS exchange in a non-default session refreshes S3Server.
                self.s3_remaining_ms = Some(diag.s3_ms);
            }

            if let (Some(level), Some(seed_hex)) = (
                uds_view.security_seed_level,
                uds_view.security_seed_hex.as_ref(),
            ) {
                self.security_seeds.insert(level, seed_hex.clone());
            }
            if let Some(level) = uds_view.security_unlocked_level {
                self.active_security_level = level;
                self.security_attempts.insert(level, (0, 0));
                self.security_seeds.remove(&level);
            }
            if let Some(nrc) = uds_view.nrc_code
                && uds_view.service_id == 0x27
                && let Some(&sub) = req_bytes.get(1)
            {
                let sub_clean = sub & 0x7F;
                let level = sub_clean.div_ceil(2);
                let sec_cfg = diag.security_levels.iter().find(|s| s.level == level);
                let max_att = sec_cfg.and_then(|s| s.max_attempts).unwrap_or(3);
                let delay_ms = sec_cfg.map_or(10_000, |s| s.delay_ms);
                let entry = self.security_attempts.entry(level).or_insert((0, 0));
                match nrc {
                    0x35 => {
                        entry.0 = entry.0.saturating_add(1).min(max_att);
                    }
                    0x36 => {
                        entry.0 = max_att;
                        entry.1 = delay_ms;
                    }
                    0x37 if entry.1 == 0 => {
                        entry.1 = delay_ms;
                    }
                    _ => {}
                }
            }
            if let Some(dtc_on) = uds_view.dtc_setting_on {
                self.dtc_setting_enabled = dtc_on;
            }
            if uds_view.status == UdsResponseStatus::Positive {
                if uds_view.service_id == 0x19 && uds_view.dtc_subfunction == Some(0x02) {
                    let confirmed_count = uds_view
                        .dtc_records
                        .iter()
                        .filter(|r| (r.status_byte & 0x08) != 0)
                        .count() as u32;
                    let pending_count = uds_view
                        .dtc_records
                        .iter()
                        .filter(|r| (r.status_byte & 0x04) != 0)
                        .count() as u32;
                    self.dtc_summary.available = true;
                    self.dtc_summary.queried_epoch_ms = Some(self.current_epoch);
                    self.dtc_summary.confirmed_count = confirmed_count;
                    self.dtc_summary.pending_count = pending_count;
                    self.dtc_summary.active_dtcs = uds_view.dtc_records.clone();
                } else if uds_view.service_id == 0x14 {
                    self.dtc_summary.queried_epoch_ms = Some(self.current_epoch);
                    self.dtc_summary.confirmed_count = 0;
                    self.dtc_summary.pending_count = 0;
                    self.dtc_summary.active_dtcs.clear();
                }
            }
        }
        self.last_uds = Some(uds_view.clone());

        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: Some(uds_view),
            rejection,
        })
    }

    fn resolve_nm_channel(
        &self,
        channel_id: u8,
    ) -> Result<TestbenchNmChannelCatalog, LocalizedText> {
        let nm = self
            .catalog
            .network_management
            .as_ref()
            .ok_or_else(|| crate::product_message!("backend.testbench.nm_unavailable"))?;
        nm.channels
            .iter()
            .find(|ch| ch.comm_channel_id == channel_id)
            .cloned()
            .ok_or_else(|| {
                crate::product_message!(
                    "backend.testbench.nm_channel_not_found",
                    "channel" => channel_id
                )
            })
    }

    pub fn set_comm_request(
        &mut self,
        request: &VirtualEcuComMRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        if self.negotiated_protocol != HostBatchProtocolVersion::V3 {
            return Err(crate::product_message!("backend.testbench.nm_unavailable"));
        }
        let ch = self.resolve_nm_channel(request.channel_id)?;
        if request.requested && ch.passive_mode {
            return Err(crate::product_message!(
                "backend.testbench.nm_passive_no_request"
            ));
        }
        if !ch.controllable_user {
            return Err(crate::product_message!(
                "backend.testbench.nm_no_dedicated_user"
            ));
        }

        let prev_epoch = self.current_epoch;
        let cmd_word = if request.requested { "FULL" } else { "NO" };
        let cmd = format!("COMM {} {cmd_word}", ch.comm_channel_id);
        let first_epoch = self.current_epoch.saturating_add(1);
        let BatchExecutionResult {
            outs,
            nm_states,
            lin_traces,
            receipt,
            reject,
        } = self.execute_batch(first_epoch, &[cmd])?;
        let rejection = format_rejection(receipt.as_ref(), reject.as_ref());

        let mut new_traces = Vec::new();
        if rejection.is_none() {
            new_traces.push(self.push_trace(TestbenchTraceEntry {
                id: 0,
                epoch_ms: self.current_epoch,
                channel_id: Some(ch.controller_id),
                channel_name: ch.channel_name.clone(),
                direction: "SYS".into(),
                can_id: None,
                extended: false,
                fd: false,
                dlc: 0,
                payload_hex: format!("COMM {} {cmd_word}", ch.comm_channel_id),
                frame_id: None,
                frame_name: None,
                kind: TestbenchTraceKind::System,
                is_nm: true,
                lin: None,
                summary: if request.requested {
                    format!("{} 本地 ComM 请求网络 (FULL_COM)", ch.channel_name)
                } else {
                    format!("{} 本地 ComM 释放网络 (NO_COM)", ch.channel_name)
                },
                signals: Vec::new(),
            }));
        }
        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
        new_traces.extend(self.record_output_records(&outs, diag_rsp));
        new_traces.extend(self.apply_nm_states(&nm_states));
        new_traces.extend(lin_traces);

        // When requesting FULL_COM with default advance, step a few ticks so CanSM completes
        // SLEEP -> STOPPED -> STARTED -> ONLINE and CanNm enters Repeat Message cleanly.
        let extra_ticks = match request.advance_ms {
            Some(ms) => u64::from(ms.saturating_sub(1)),
            None if request.requested && rejection.is_none() => {
                let half_repeat = if ch.repeat_msg_ms > 0 {
                    (ch.repeat_msg_ms / 2).max(1)
                } else {
                    4
                };
                u64::from(4u32.min(half_repeat))
            }
            None => 0,
        };
        let rejection = self.finish_advance(prev_epoch, extra_ticks, rejection, &mut new_traces)?;
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    pub fn inject_nm_frame(
        &mut self,
        request: &VirtualEcuNmFrameRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let ch = self.resolve_nm_channel(request.channel_id)?;
        if !ch.can_nm_enabled || ch.rx_endpoints.is_empty() || ch.pdu_length == 0 {
            return Err(crate::product_message!(
                "backend.testbench.nm_rx_unavailable"
            ));
        }
        if request.repeat_msg_request
            && (!ch.node_detection_enabled || ch.cbv_position == "CANNM_PDU_OFF")
        {
            return Err(crate::product_message!(
                "backend.testbench.nm_rmr_unsupported"
            ));
        }

        let rx_endpoint = ch
            .rx_endpoints
            .iter()
            .find(|ep| (ep.can_id & 0x7F) == u32::from(request.source_node_id & 0x7F))
            .unwrap_or(&ch.rx_endpoints[0]);
        let rx_can_id = rx_endpoint.can_id;
        let rx_extended = rx_endpoint.extended;
        let mut payload = vec![0xFFu8; usize::from(ch.pdu_length)];
        if let Some(user_hex) = request
            .user_data_hex
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let user_bytes = parse_hex_bytes(user_hex)?;
            let header_len = usize::from(ch.nid_position != "CANNM_PDU_OFF")
                + usize::from(ch.cbv_position != "CANNM_PDU_OFF");
            for (idx, &byte) in user_bytes.iter().enumerate() {
                if let Some(slot) = payload.get_mut(header_len + idx) {
                    *slot = byte;
                }
            }
        }
        match ch.nid_position.as_str() {
            "CANNM_PDU_BYTE_0" if !payload.is_empty() => payload[0] = request.source_node_id,
            "CANNM_PDU_BYTE_1" if payload.len() >= 2 => payload[1] = request.source_node_id,
            _ => {}
        }
        let cbv_byte = if request.repeat_msg_request {
            0x01u8
        } else {
            0x00u8
        };
        match ch.cbv_position.as_str() {
            "CANNM_PDU_BYTE_0" if !payload.is_empty() => payload[0] = cbv_byte,
            "CANNM_PDU_BYTE_1" if payload.len() >= 2 => payload[1] = cbv_byte,
            _ => {}
        }

        let was_bus_sleep = self
            .nm_channels
            .get(&ch.comm_channel_id)
            .is_some_and(|st| st.nm_state == TestbenchNmState::BusSleep);

        let prev_epoch = self.current_epoch;
        let first_epoch = self.current_epoch.saturating_add(1);
        let rx_line = format!(
            "RX {} {} 0 {} {} {}",
            ch.controller_id,
            if rx_extended { "EXTENDED" } else { "STANDARD" },
            rx_can_id,
            payload.len(),
            format_hex_lower(&payload),
        );
        let BatchExecutionResult {
            outs,
            nm_states,
            lin_traces,
            receipt,
            reject,
        } = self.execute_batch(first_epoch, &[rx_line])?;
        let rejection = format_rejection(receipt.as_ref(), reject.as_ref());

        let mut new_traces = Vec::new();
        let summary = if let Some(rej) = &rejection {
            rej.clone()
        } else {
            format_nm_frame_summary("Rx", &ch, &payload)
        };
        new_traces.push(self.push_trace(TestbenchTraceEntry {
            id: 0,
            epoch_ms: self.current_epoch,
            channel_id: Some(ch.controller_id),
            channel_name: ch.channel_name.clone(),
            direction: "Rx".into(),
            can_id: Some(rx_can_id),
            extended: rx_extended,
            fd: false,
            dlc: payload.len() as u8,
            payload_hex: format_hex_spaced(&payload),
            frame_id: None,
            frame_name: Some("CanNmRxPdu".into()),
            kind: if rejection.is_some() {
                TestbenchTraceKind::Reject
            } else {
                TestbenchTraceKind::Nm
            },
            is_nm: true,
            lin: None,
            summary,
            signals: Vec::new(),
        }));
        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
        new_traces.extend(self.record_output_records(&outs, diag_rsp));
        new_traces.extend(self.apply_nm_states(&nm_states));
        new_traces.extend(lin_traces);

        let extra_ticks = match request.advance_ms {
            Some(ms) => u64::from(ms.saturating_sub(1)),
            None if was_bus_sleep && rejection.is_none() => {
                let half_repeat = if ch.repeat_msg_ms > 0 {
                    (ch.repeat_msg_ms / 2).max(1)
                } else {
                    4
                };
                u64::from(4u32.min(half_repeat))
            }
            None => 0,
        };
        let rejection = self.finish_advance(prev_epoch, extra_ticks, rejection, &mut new_traces)?;
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    pub fn inject_bus_off(
        &mut self,
        request: &VirtualEcuBusOffRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let ch = self.resolve_nm_channel(request.channel_id)?;
        if matches!(
            request.mode,
            TestbenchNmBusOffMode::LatchOn | TestbenchNmBusOffMode::LatchOff
        ) && self.negotiated_protocol != HostBatchProtocolVersion::V3
        {
            return Err(crate::product_message!(
                "backend.testbench.nm_sustained_bus_off_unsupported"
            ));
        }
        let mode_word = match request.mode {
            TestbenchNmBusOffMode::Once => "BUS_OFF",
            TestbenchNmBusOffMode::LatchOn => "BUS_OFF_HOLD",
            TestbenchNmBusOffMode::LatchOff => "BUS_OFF_CLEAR",
        };
        let prev_epoch = self.current_epoch;
        let first_epoch = self.current_epoch.saturating_add(1);
        let cmd = format!("MODE {} {mode_word}", ch.controller_id);
        let BatchExecutionResult {
            outs,
            nm_states,
            lin_traces,
            receipt,
            reject,
        } = self.execute_batch(first_epoch, &[cmd])?;
        let rejection = format_rejection(receipt.as_ref(), reject.as_ref());

        let mut new_traces = Vec::new();
        if rejection.is_none() {
            if let Some(state) = self.nm_channels.get_mut(&ch.comm_channel_id) {
                match request.mode {
                    TestbenchNmBusOffMode::LatchOn => state.bus_off_sustained = true,
                    TestbenchNmBusOffMode::LatchOff => state.bus_off_sustained = false,
                    TestbenchNmBusOffMode::Once => {}
                }
            }
            new_traces.push(self.push_trace(TestbenchTraceEntry {
                id: 0,
                epoch_ms: self.current_epoch,
                channel_id: Some(ch.controller_id),
                channel_name: ch.channel_name.clone(),
                direction: "SYS".into(),
                can_id: None,
                extended: false,
                fd: false,
                dlc: 0,
                payload_hex: format!("MODE {} {mode_word}", ch.controller_id),
                frame_id: None,
                frame_name: None,
                kind: TestbenchTraceKind::System,
                is_nm: true,
                lin: None,
                summary: match request.mode {
                    TestbenchNmBusOffMode::Once => {
                        format!("{} 注入单次 Bus-Off 故障", ch.channel_name)
                    }
                    TestbenchNmBusOffMode::LatchOn => {
                        format!(
                            "{} 开启持续 Bus-Off 故障锁存 (BUS_OFF_HOLD)",
                            ch.channel_name
                        )
                    }
                    TestbenchNmBusOffMode::LatchOff => {
                        format!(
                            "{} 解除持续 Bus-Off 故障锁存 (BUS_OFF_CLEAR)",
                            ch.channel_name
                        )
                    }
                },
                signals: Vec::new(),
            }));
        }
        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
        new_traces.extend(self.record_output_records(&outs, diag_rsp));
        new_traces.extend(self.apply_nm_states(&nm_states));
        new_traces.extend(lin_traces);

        let extra_ticks = u64::from(request.advance_ms.unwrap_or(0).saturating_sub(1));
        let rejection = self.finish_advance(prev_epoch, extra_ticks, rejection, &mut new_traces)?;
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    fn lin_command(
        &mut self,
        cmd: String,
        advance_ms: Option<u32>,
    ) -> Result<(Vec<TestbenchTraceEntry>, Option<String>), LocalizedText> {
        let previous = self.current_epoch;
        let advance = u64::from(advance_ms.unwrap_or(0));
        let first = advance.min(SAFE_REPLAY_SPAN_MS);
        let BatchExecutionResult {
            outs,
            nm_states,
            lin_traces,
            receipt,
            reject,
        } = self.execute_batch(previous.saturating_add(first), &[cmd])?;
        let diag_rsp = self
            .catalog
            .diagnostic
            .as_ref()
            .map(|d| (d.channel_id, d.response_can_id, d.response_extended));
        let mut new_traces = self.record_output_records(&outs, diag_rsp);
        new_traces.extend(self.apply_nm_states(&nm_states));
        new_traces.extend(lin_traces);
        let rejection = format_rejection(receipt.as_ref(), reject.as_ref());
        let rejection =
            self.finish_advance(previous, advance - first, rejection, &mut new_traces)?;
        Ok((new_traces, rejection))
    }

    pub fn lin_set_slave_response(
        &mut self,
        request: &VirtualEcuLinSetSlaveResponseRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        if self.negotiated_protocol != HostBatchProtocolVersion::V3 {
            return Err(crate::product_message!(
                "backend.testbench.lin.protocol_unsupported"
            ));
        }
        if request.frame_id > 0x3F {
            return Err(crate::product_message!(
                "backend.testbench.lin.invalid_frame_id"
            ));
        }
        let ch = self
            .catalog
            .lin_channels
            .iter()
            .find(|c| {
                c.lin_channel_id == request.lin_channel_id
                    && (request.channel_key.is_empty() || c.channel_key == request.channel_key)
            })
            .cloned()
            .ok_or_else(|| crate::product_message!("backend.testbench.lin.unknown_channel"))?;
        let frame = ch
            .frames
            .iter()
            .find(|f| f.frame_id == request.frame_id)
            .ok_or_else(|| crate::product_message!("backend.testbench.lin.unknown_frame"))?;
        if !frame.slave_response_supported {
            return Err(crate::product_message!(
                "backend.testbench.lin.tx_frame_response_forbidden"
            ));
        }
        let bytes = parse_hex_bytes(&request.payload_hex)
            .map_err(|_| crate::product_message!("backend.testbench.lin.invalid_payload_hex"))?;
        if bytes.len() != usize::from(frame.length) {
            return Err(crate::product_message!(
                "backend.testbench.lin.payload_length_mismatch",
                "expected" => frame.length.to_string(),
                "actual" => bytes.len().to_string()
            ));
        }
        let hex_lower = format_hex_lower(&bytes);
        let corrupt = if request.corrupt_checksum { 1 } else { 0 };
        let cmd = format!(
            "LIN_RESP {} {} {} {} {}",
            ch.lin_channel_id,
            request.frame_id,
            corrupt,
            bytes.len(),
            hex_lower
        );
        let (new_traces, rejection) = self.lin_command(cmd, request.advance_ms)?;
        if rejection.is_none() {
            let staged = TestbenchLinStagedResponse {
                lin_channel_id: ch.lin_channel_id,
                frame_id: request.frame_id,
                payload_hex: format_hex_spaced(&bytes),
                length: frame.length,
                corrupt_checksum: request.corrupt_checksum,
                staged_epoch_ms: self.current_epoch,
            };
            self.lin_staged_responses
                .insert((ch.lin_channel_id, request.frame_id), staged);
            self.sync_lin_staged_responses_into_states(ch.lin_channel_id);
        }
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    pub fn lin_clear_slave_response(
        &mut self,
        request: &VirtualEcuLinClearSlaveResponseRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        if self.negotiated_protocol != HostBatchProtocolVersion::V3 {
            return Err(crate::product_message!(
                "backend.testbench.lin.protocol_unsupported"
            ));
        }
        if request.frame_id > 0x3F {
            return Err(crate::product_message!(
                "backend.testbench.lin.invalid_frame_id"
            ));
        }
        let ch = self
            .catalog
            .lin_channels
            .iter()
            .find(|c| {
                c.lin_channel_id == request.lin_channel_id
                    && (request.channel_key.is_empty() || c.channel_key == request.channel_key)
            })
            .cloned()
            .ok_or_else(|| crate::product_message!("backend.testbench.lin.unknown_channel"))?;
        let cmd = format!("LIN_CLEAR {} {}", ch.lin_channel_id, request.frame_id);
        let (new_traces, rejection) = self.lin_command(cmd, request.advance_ms)?;
        if rejection.is_none() {
            self.lin_staged_responses
                .remove(&(ch.lin_channel_id, request.frame_id));
            self.sync_lin_staged_responses_into_states(ch.lin_channel_id);
        }
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    pub fn lin_trigger_wakeup(
        &mut self,
        request: &VirtualEcuLinWakeupRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        if self.negotiated_protocol != HostBatchProtocolVersion::V3 {
            return Err(crate::product_message!(
                "backend.testbench.lin.protocol_unsupported"
            ));
        }
        let ch = self
            .catalog
            .lin_channels
            .iter()
            .find(|c| {
                c.lin_channel_id == request.lin_channel_id
                    && (request.channel_key.is_empty() || c.channel_key == request.channel_key)
            })
            .cloned()
            .ok_or_else(|| crate::product_message!("backend.testbench.lin.unknown_channel"))?;
        if !ch.wakeup_support {
            return Err(crate::product_message!(
                "backend.testbench.lin.wakeup_disabled"
            ));
        }
        let cmd = format!("LIN_WAKEUP {}", ch.lin_channel_id);
        let (new_traces, rejection) = self.lin_command(cmd, request.advance_ms)?;
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    pub fn lin_request_schedule(
        &mut self,
        request: &VirtualEcuLinScheduleRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        if self.negotiated_protocol != HostBatchProtocolVersion::V3 {
            return Err(crate::product_message!(
                "backend.testbench.lin.protocol_unsupported"
            ));
        }
        let ch = self
            .catalog
            .lin_channels
            .iter()
            .find(|c| {
                c.comm_channel_id == request.comm_channel_id
                    && (request.channel_key.is_empty() || c.channel_key == request.channel_key)
            })
            .cloned()
            .ok_or_else(|| crate::product_message!("backend.testbench.lin.unknown_channel"))?;
        if request.schedule_handle != 0
            && !ch
                .schedules
                .iter()
                .any(|s| s.handle == request.schedule_handle)
        {
            return Err(crate::product_message!(
                "backend.testbench.lin.unknown_schedule"
            ));
        }
        let cmd = format!(
            "LIN_SCHED {} {}",
            ch.comm_channel_id, request.schedule_handle
        );
        let (new_traces, rejection) = self.lin_command(cmd, request.advance_ms)?;
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    pub fn lin_request_mode(
        &mut self,
        request: &VirtualEcuLinModeRequest,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        if self.negotiated_protocol != HostBatchProtocolVersion::V3 {
            return Err(crate::product_message!(
                "backend.testbench.lin.protocol_unsupported"
            ));
        }
        let ch = self
            .catalog
            .lin_channels
            .iter()
            .find(|c| {
                c.comm_channel_id == request.comm_channel_id
                    && (request.channel_key.is_empty() || c.channel_key == request.channel_key)
            })
            .cloned()
            .ok_or_else(|| crate::product_message!("backend.testbench.lin.unknown_channel"))?;
        let mode_token = if request.full_com { "FULL" } else { "NO" };
        let cmd = format!("LIN_MODE {} {mode_token}", ch.comm_channel_id);
        let (new_traces, rejection) = self.lin_command(cmd, request.advance_ms)?;
        Ok(TestbenchTurnResult {
            snapshot: self.snapshot(freshness, stale_reason),
            new_traces,
            uds_response: None,
            rejection,
        })
    }

    fn sync_lin_staged_responses_into_states(&mut self, lin_channel_id: u8) {
        let staged: Vec<TestbenchLinStagedResponse> = self
            .lin_staged_responses
            .iter()
            .filter(|((ch, _), _)| *ch == lin_channel_id)
            .map(|(_, v)| v.clone())
            .collect();
        if let Some(st) = self.lin_channels.get_mut(&lin_channel_id) {
            st.staged_responses = staged;
        }
    }

    pub fn snapshot(
        &self,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> TestbenchSessionSnapshot {
        let (security_attempt_count, security_delay_remaining_ms) = self.primary_security_state();
        TestbenchSessionSnapshot {
            state: if self.stopped {
                TestbenchSessionState::Stopped
            } else {
                TestbenchSessionState::Running
            },
            freshness,
            stale_reason,
            external_changes: Vec::new(),
            protocol_version: self.negotiated_protocol.as_str().to_owned(),
            binary_path: Some(self.binary_path.display().to_string()),
            source_directory: Some(self.source_directory.display().to_string()),
            build_directory: Some(self.build_directory.display().to_string()),
            epoch_ms: self.current_epoch,
            active_session: self.active_session,
            s3_remaining_ms: self.s3_remaining_ms,
            active_security_level: self.active_security_level,
            security_attempt_count,
            security_delay_remaining_ms,
            security_level_states: self.security_level_states(),
            dtc_setting_enabled: self.dtc_setting_enabled,
            nv_store_active: self.nv_store_dir.is_some() && self.catalog.persistence_enabled,
            nv_store_label: self.nv_store_dir.as_ref().map(|p| p.display().to_string()),
            all_channels_bus_sleep: self.all_channels_bus_sleep,
            nv_shutdown_committed: self.nv_shutdown_committed,
            catalog: Some(self.catalog.clone()),
            channel_modes: self.channel_modes.clone(),
            nm_channels: self.nm_channels.values().cloned().collect(),
            lin_channels: self.lin_channels.values().cloned().collect(),
            lin_dropped_events: self.lin_dropped_events,
            session_id: Some(self.session_id.clone()),
            signals: self.signal_cache.values().cloned().collect(),
            traces: self.traces.iter().cloned().collect(),
            last_uds: self.last_uds.clone(),
            raw_log_tail: self.raw_log_tail.iter().cloned().collect(),
            runtime_observation: Some(self.runtime_observation()),
            bridge_status: None,
            last_replay_summary: self.last_replay_summary.clone(),
        }
    }

    fn stop_internal(&mut self) -> Result<(), String> {
        if self.stopped {
            return Ok(());
        }
        self.stopped = true;
        self.process.close_stdin();
        let deadline = Instant::now() + Duration::from_millis(3000);
        let mut exited_before_deadline = false;
        while Instant::now() < deadline {
            if !self.process.is_running().unwrap_or(false) {
                exited_before_deadline = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        let outcome = if exited_before_deadline {
            match self.process.wait() {
                Ok(res) if res.status == ProcessStatus::Exited && res.exit_code == Some(0) => {
                    if self.nv_store_dir.is_some() && self.catalog.persistence_enabled {
                        self.nv_shutdown_committed = true;
                        let _ = self.push_trace(TestbenchTraceEntry {
                            id: 0,
                            epoch_ms: self.current_epoch,
                            channel_id: None,
                            channel_name: "EcuM".into(),
                            direction: "SYS".into(),
                            can_id: None,
                            extended: false,
                            fd: false,
                            dlc: 0,
                            payload_hex: "NV_SHUTDOWN_COMMITTED".into(),
                            frame_id: None,
                            frame_name: None,
                            kind: TestbenchTraceKind::System,
                            is_nm: self.catalog.network_management.is_some(),
                            lin: None,
                            summary: "ECU 已正常关机并完成 NV 落盘（Dem_Shutdown + NvM_WriteAll）"
                                .into(),
                            signals: Vec::new(),
                        });
                    }
                    Ok(())
                }
                Ok(res) => {
                    let tail = self.read_stderr_tail();
                    let code_desc = res
                        .exit_code
                        .map_or_else(|| format!("{:?}", res.status), |c| format!("exit code {c}"));
                    if tail.is_empty() {
                        Err(code_desc)
                    } else {
                        Err(format!("{code_desc}: {tail}"))
                    }
                }
                Err(err) => Err(err.to_string()),
            }
        } else {
            let _ = self.process.cancel();
            Err("graceful shutdown timed out after 3000 ms (process force-terminated)".into())
        };
        let _ = self.owner.cancel();
        remove_dir_all_best_effort(&self.log_dir);
        outcome
    }

    pub fn stop(&mut self) -> Result<(), LocalizedText> {
        let _ = self.stop_internal();
        Ok(())
    }

    /// Stops the virtual ECU gracefully via stdin close and verifies clean exit (`exit_code == 0`),
    /// ensuring `ShutdownOS(E_OK)` / `NvM_WriteAll` / `Fls_HostStoreCommit` completed cleanly.
    pub fn stop_gracefully_for_nv(&mut self) -> Result<(), LocalizedText> {
        self.stop_internal().map_err(|detail| {
            crate::product_message!("backend.testbench.graceful_shutdown_failed", "detail" => detail)
        })
    }
}

impl Drop for VirtualEcuSession {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}
