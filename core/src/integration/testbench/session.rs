use super::super::{PlanDescription, can_id};
use super::codec::{
    decode_frame_signals, encode_frame_signals, format_hex_lower, format_hex_spaced,
    is_valid_wire_length, parse_hex_bytes,
};
use super::protocol::{
    HostBatchLine, HostBatchOutRecord, HostBatchReceipt, HostBatchReject, describe_mode_rejection,
    describe_uds_rejection, format_rejection, parse_host_batch_line,
};
use super::uds::{
    IsoTpFrame, decode_isotp_frame, encode_uds_isotp_frames, pad_isotp_frame,
    parse_uds_response_with_context,
};
use super::{
    DecodedSignalValue, TestbenchCatalog, TestbenchChannelMode, TestbenchDirection,
    TestbenchFreshness, TestbenchSecurityLevelState, TestbenchSessionSnapshot,
    TestbenchSessionState, TestbenchStaleReason, TestbenchTraceEntry, TestbenchTraceKind,
    TestbenchTurnResult, UdsResponseView, VirtualEcuCanRequest, VirtualEcuUdsRequest,
    describe_can_rejection,
};
use crate::LocalizedText;
use crate::execution::{OwnedProcess, ProcessOwner, ProcessSpec, ProcessStatus};
use crate::generator::output::{remove_dir_all_best_effort, reserve_directory};
use crate::target::strip_windows_verbatim_prefix;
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
    receipt: Option<HostBatchReceipt>,
    reject: Option<HostBatchReject>,
}

#[derive(Clone, Debug, Default)]
pub struct VirtualEcuStartOptions {
    pub nv_store_dir: Option<PathBuf>,
    pub retained_traces: Vec<TestbenchTraceEntry>,
    pub next_trace_id: u64,
    pub startup_divider_summary: Option<String>,
}

/// Live managed `ecu_host_batch` process speaking `PROTOCOL HostBatchV2`.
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
    catalog: TestbenchCatalog,
    current_epoch: u64,
    active_session: u8,
    s3_remaining_ms: Option<u32>,
    active_security_level: u8,
    security_attempts: BTreeMap<u8, (u8, u32)>,
    security_seeds: BTreeMap<u8, String>,
    dtc_setting_enabled: bool,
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

    #[allow(clippy::too_many_arguments)]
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
            catalog,
            current_epoch: 0,
            active_session: 0x01,
            s3_remaining_ms: None,
            active_security_level: 0,
            security_attempts: BTreeMap::new(),
            security_seeds: BTreeMap::new(),
            dtc_setting_enabled: true,
            channel_modes,
            signal_cache,
            traces,
            raw_log_tail: VecDeque::new(),
            last_uds: None,
            next_trace_id,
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

        let startup_summary = options.startup_divider_summary.unwrap_or_else(|| {
            if session.nv_store_dir.is_some() {
                format!(
                    "ecu_host_batch started ({} channel(s), {} frame(s), --nv-store active)",
                    session.catalog.channels.len(),
                    session.catalog.frames.len()
                )
            } else {
                format!(
                    "ecu_host_batch started ({} channel(s), {} frame(s))",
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
                "PROTOCOL HostBatchV2 --nv-store -> READY".into()
            } else {
                "PROTOCOL HostBatchV2 -> READY".into()
            },
            frame_id: None,
            frame_name: None,
            kind: TestbenchTraceKind::System,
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
                        format!("DoCAN response frame ({} B)", rec.data.len()),
                    )
                }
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

    pub fn step(
        &mut self,
        advance_ms: u32,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, LocalizedText> {
        let prev_epoch = self.current_epoch;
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
        let mut new_traces = self.record_output_records(&outs, diag_rsp);
        if let Some(s3_trace) =
            self.advance_diagnostic_timers(self.current_epoch.saturating_sub(prev_epoch), true)
        {
            new_traces.push(s3_trace);
        }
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
        let prev_epoch = self.current_epoch;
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
            encode_frame_signals(frame, &request.signal_values)?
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
        let (security_attempt_count, security_delay_remaining_ms) = self.primary_security_state();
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
            s3_remaining_ms: self.s3_remaining_ms,
            active_security_level: self.active_security_level,
            security_attempt_count,
            security_delay_remaining_ms,
            security_level_states: self.security_level_states(),
            dtc_setting_enabled: self.dtc_setting_enabled,
            nv_store_active: self.nv_store_dir.is_some() && self.catalog.persistence_enabled,
            nv_store_label: self.nv_store_dir.as_ref().map(|p| p.display().to_string()),
            catalog: Some(self.catalog.clone()),
            channel_modes: self.channel_modes.clone(),
            signals: self.signal_cache.values().cloned().collect(),
            traces: self.traces.iter().cloned().collect(),
            last_uds: self.last_uds.clone(),
            raw_log_tail: self.raw_log_tail.iter().cloned().collect(),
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
    /// ensuring `ShutdownOS(E_OK)` / `NvM_WriteAll` / `Fee_HostStoreCommit` completed cleanly.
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
