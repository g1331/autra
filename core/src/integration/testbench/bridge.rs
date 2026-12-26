//! Free-running real-time virtual bus bridge and cross-platform TCP/JSONL protocol.
//!
//! Runs externally above `HostBatchV2/V3` without modifying the deterministic C ECU protocol:
//! a background thread advances virtual ECU logical ticks at a configurable millisecond cadence,
//! ingests asynchronous frames from Linux `SocketCAN` or cross-platform TCP/JSONL clients, and
//! fans out ECU `OUT` frames back to the external bus.

use super::codec::{format_hex_lower, is_valid_wire_length, parse_hex_bytes};
use super::replay::SAFE_REPLAY_FRAMES_PER_BATCH;
use super::socketcan::{CanBusFrame, CanBusTransport, open_socketcan_transport};
use super::{
    TestbenchBridgeStatus, TestbenchBridgeTransport, TestbenchChannelMode, TestbenchFreshness,
    VirtualEcuBridgeStartRequest, VirtualEcuSession,
};
use crate::LocalizedText;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Protocol identifier announced in the TCP/JSONL `hello` greeting.
pub const VIRTUAL_BUS_PROTOCOL_ID: &str = "autra-vbus-v1";
/// Default free-running tick cadence in milliseconds.
pub const DEFAULT_BRIDGE_TICK_MS: u32 = 10;
/// Maximum buffered line length per TCP client before dropping malformed input.
const MAX_CLIENT_LINE_BYTES: usize = 4096;

/// Outgoing JSONL message sent by the Autra virtual bus bridge server.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BridgeWireOutbound {
    Hello {
        protocol: String,
        channel: u8,
        tick_ms: u32,
        ecu_epoch_ms: u64,
    },
    Frame {
        direction: String,
        timestamp_ms: u64,
        channel: u8,
        can_id: u32,
        extended: bool,
        fd: bool,
        brs: bool,
        dlc: u8,
        data: String,
    },
    Pong {
        ecu_epoch_ms: u64,
    },
    Status {
        ecu_epoch_ms: u64,
        connected_clients: u32,
        rx_frames: u64,
        tx_frames: u64,
        dropped_frames: u64,
    },
    Ack {
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        detail: Option<String>,
    },
}

/// Incoming JSONL command or frame received from a TCP/JSONL client (`python-can` adapter, etc.).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BridgeWireInbound {
    Frame(CanBusFrame),
    Ping,
    Status,
    Mode {
        channel: u8,
        mode: TestbenchChannelMode,
    },
}

#[derive(Deserialize)]
#[serde(untagged)]
enum WireCanId {
    Number(u32),
    Text(String),
}

#[derive(Deserialize)]
#[serde(untagged)]
enum WireData {
    Hex(String),
    Bytes(Vec<u8>),
}

#[derive(Deserialize)]
struct RawInboundLine {
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default, alias = "channel_id", alias = "bus")]
    channel: Option<u8>,
    #[serde(default, alias = "arbitration_id", alias = "id")]
    can_id: Option<WireCanId>,
    #[serde(default, alias = "is_extended_id")]
    extended: Option<bool>,
    #[serde(default, alias = "is_fd")]
    fd: Option<bool>,
    #[serde(default, alias = "bitrate_switch")]
    brs: Option<bool>,
    #[serde(default)]
    data: Option<WireData>,
    #[serde(default)]
    mode: Option<String>,
}

/// Parses one JSONL line from a TCP virtual bus client.
pub fn parse_bridge_inbound_line(
    line: &str,
    default_channel: u8,
) -> Result<BridgeWireInbound, String> {
    let raw: RawInboundLine =
        serde_json::from_str(line.trim()).map_err(|err| format!("invalid JSONL: {err}"))?;
    let kind = raw.kind.as_deref().unwrap_or("frame");
    match kind {
        "ping" => Ok(BridgeWireInbound::Ping),
        "status" => Ok(BridgeWireInbound::Status),
        "mode" => {
            let mode_str = raw
                .mode
                .as_deref()
                .ok_or_else(|| "mode command requires 'mode' field".to_owned())?;
            let mode = match mode_str.trim().to_ascii_uppercase().as_str() {
                "STARTED" => TestbenchChannelMode::Started,
                "STOPPED" => TestbenchChannelMode::Stopped,
                "OFFLINE" => TestbenchChannelMode::Offline,
                "BUS_OFF" => TestbenchChannelMode::BusOff,
                other => {
                    return Err(format!(
                        "unsupported mode '{other}' (expected STARTED, STOPPED, OFFLINE, or BUS_OFF)"
                    ));
                }
            };
            Ok(BridgeWireInbound::Mode {
                channel: raw.channel.unwrap_or(default_channel),
                mode,
            })
        }
        "frame" => {
            let id_field = raw
                .can_id
                .ok_or_else(|| "frame message requires 'can_id'".to_owned())?;
            let (can_id, inferred_ext) = match id_field {
                WireCanId::Number(v) => (v, v > 0x7FF),
                WireCanId::Text(s) => {
                    let trimmed = s.trim();
                    let val = if let Some(hex) = trimmed
                        .strip_prefix("0x")
                        .or_else(|| trimmed.strip_prefix("0X"))
                    {
                        u32::from_str_radix(hex, 16)
                            .map_err(|_| format!("invalid hex can_id '{trimmed}'"))?
                    } else {
                        trimmed
                            .parse::<u32>()
                            .map_err(|_| format!("invalid can_id '{trimmed}'"))?
                    };
                    (val, val > 0x7FF)
                }
            };
            let extended = raw.extended.unwrap_or(inferred_ext);
            let max_id = if extended { 0x1FFF_FFFF } else { 0x7FF };
            if can_id > max_id {
                return Err(format!("CAN ID 0x{can_id:X} exceeds format limit"));
            }
            let data = match raw.data {
                None => Vec::new(),
                Some(WireData::Bytes(b)) => b,
                Some(WireData::Hex(h)) => parse_hex_bytes(&h).map_err(|err| err.to_string())?,
            };
            let fd = raw.fd.unwrap_or(data.len() > 8);
            if !is_valid_wire_length(fd, data.len()) {
                return Err(format!(
                    "invalid payload length {} B for {}",
                    data.len(),
                    if fd { "CAN FD" } else { "Classical CAN" }
                ));
            }
            Ok(BridgeWireInbound::Frame(CanBusFrame {
                channel_id: raw.channel.unwrap_or(default_channel),
                can_id,
                extended,
                fd,
                brs: raw.brs.unwrap_or(false) && fd,
                data,
            }))
        }
        other => Err(format!("unsupported message type '{other}'")),
    }
}

/// Serializes an outbound bridge message into a single newline-terminated JSONL string.
pub fn format_bridge_outbound_line(msg: &BridgeWireOutbound) -> Result<String, String> {
    let mut line = serde_json::to_string(msg).map_err(|err| err.to_string())?;
    line.push('\n');
    Ok(line)
}

struct TcpClientSlot {
    stream: TcpStream,
    read_buf: Vec<u8>,
}

/// Non-blocking cross-platform TCP/JSONL server implementing the `autra-vbus-v1` protocol.
pub struct TcpJsonlTransport {
    listener: TcpListener,
    bound_addr: SocketAddr,
    default_channel: u8,
    tick_ms: u32,
    clients: Vec<TcpClientSlot>,
    pending_control: Vec<(usize, BridgeWireInbound)>,
}

impl TcpJsonlTransport {
    pub fn bind(endpoint: &str, default_channel: u8, tick_ms: u32) -> Result<Self, LocalizedText> {
        let trimmed = endpoint.trim();
        if trimmed.is_empty() {
            return Err(crate::product_message!(
                "backend.testbench.invalid_endpoint",
                "endpoint" => endpoint
            ));
        }
        let listener = TcpListener::bind(trimmed).map_err(|err| {
            crate::product_message!(
                "backend.testbench.bridge_bind_failed",
                "endpoint" => trimmed,
                "detail" => err.to_string()
            )
        })?;
        listener.set_nonblocking(true).map_err(|err| {
            crate::product_message!(
                "backend.testbench.bridge_bind_failed",
                "endpoint" => trimmed,
                "detail" => err.to_string()
            )
        })?;
        let bound_addr = listener.local_addr().map_err(|err| {
            crate::product_message!(
                "backend.testbench.bridge_bind_failed",
                "endpoint" => trimmed,
                "detail" => err.to_string()
            )
        })?;
        Ok(Self {
            listener,
            bound_addr,
            default_channel,
            tick_ms,
            clients: Vec::new(),
            pending_control: Vec::new(),
        })
    }

    pub fn local_addr(&self) -> SocketAddr {
        self.bound_addr
    }

    fn accept_new_clients(&mut self, ecu_epoch_ms: u64) {
        loop {
            match self.listener.accept() {
                Ok((mut stream, _peer)) => {
                    let _ = stream.set_nodelay(true);
                    let _ = stream.set_nonblocking(true);
                    let hello = BridgeWireOutbound::Hello {
                        protocol: VIRTUAL_BUS_PROTOCOL_ID.to_owned(),
                        channel: self.default_channel,
                        tick_ms: self.tick_ms,
                        ecu_epoch_ms,
                    };
                    if let Ok(line) = format_bridge_outbound_line(&hello)
                        && stream.write_all(line.as_bytes()).is_ok()
                    {
                        self.clients.push(TcpClientSlot {
                            stream,
                            read_buf: Vec::new(),
                        });
                    }
                }
                Err(err) if err.kind() == io::ErrorKind::WouldBlock => break,
                Err(_) => break,
            }
        }
    }

    fn send_line_to_client(&mut self, client_idx: usize, msg: &BridgeWireOutbound) -> bool {
        let Ok(line) = format_bridge_outbound_line(msg) else {
            return false;
        };
        if let Some(slot) = self.clients.get_mut(client_idx) {
            slot.stream.write_all(line.as_bytes()).is_ok()
        } else {
            false
        }
    }

    fn broadcast_line(&mut self, msg: &BridgeWireOutbound) {
        let Ok(line) = format_bridge_outbound_line(msg) else {
            return;
        };
        let bytes = line.as_bytes();
        let mut idx = 0;
        while idx < self.clients.len() {
            match self.clients[idx].stream.write_all(bytes) {
                Ok(()) => idx += 1,
                Err(err) if err.kind() == io::ErrorKind::WouldBlock => idx += 1,
                Err(_) => {
                    // Cleanly evict disconnected client so future reconnects start fresh.
                    self.clients.swap_remove(idx);
                }
            }
        }
    }

    fn poll_with_epoch(
        &mut self,
        ecu_epoch_ms: u64,
        max_frames: usize,
        rx_frames_total: u64,
        tx_frames_total: u64,
        dropped_total: u64,
    ) -> (Vec<CanBusFrame>, Vec<(u8, TestbenchChannelMode)>) {
        self.accept_new_clients(ecu_epoch_ms);
        let mut inbound_frames = Vec::new();
        let mut mode_commands = Vec::new();
        let mut disconnected = Vec::new();
        let mut tmp = [0u8; 2048];

        for (idx, slot) in self.clients.iter_mut().enumerate() {
            loop {
                match slot.stream.read(&mut tmp) {
                    Ok(0) => {
                        disconnected.push(idx);
                        break;
                    }
                    Ok(n) => {
                        slot.read_buf.extend_from_slice(&tmp[..n]);
                        if slot.read_buf.len() > MAX_CLIENT_LINE_BYTES * 8 {
                            slot.read_buf.clear();
                            disconnected.push(idx);
                            break;
                        }
                    }
                    Err(err) if err.kind() == io::ErrorKind::WouldBlock => break,
                    Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
                    Err(_) => {
                        disconnected.push(idx);
                        break;
                    }
                }
            }

            while inbound_frames.len() < max_frames {
                let Some(nl_pos) = slot.read_buf.iter().position(|&b| b == b'\n') else {
                    break;
                };
                let raw_line: Vec<u8> = slot.read_buf.drain(..=nl_pos).collect();
                if raw_line.len() > MAX_CLIENT_LINE_BYTES {
                    continue;
                }
                let text = String::from_utf8_lossy(&raw_line);
                if text.trim().is_empty() {
                    continue;
                }
                match parse_bridge_inbound_line(&text, self.default_channel) {
                    Ok(BridgeWireInbound::Frame(frame)) => inbound_frames.push(frame),
                    Ok(ctrl) => self.pending_control.push((idx, ctrl)),
                    Err(detail) => {
                        let ack = BridgeWireOutbound::Ack {
                            ok: false,
                            detail: Some(detail),
                        };
                        if let Ok(encoded) = format_bridge_outbound_line(&ack) {
                            let _ = slot.stream.write_all(encoded.as_bytes());
                        }
                    }
                }
            }
        }

        // Answer ping / status control messages immediately and forward mode changes.
        let pending = std::mem::take(&mut self.pending_control);
        let client_count = self.clients.len() as u32;
        for (idx, ctrl) in pending {
            if disconnected.contains(&idx) {
                continue;
            }
            match ctrl {
                BridgeWireInbound::Ping => {
                    if !self.send_line_to_client(idx, &BridgeWireOutbound::Pong { ecu_epoch_ms }) {
                        disconnected.push(idx);
                    }
                }
                BridgeWireInbound::Status => {
                    let msg = BridgeWireOutbound::Status {
                        ecu_epoch_ms,
                        connected_clients: client_count,
                        rx_frames: rx_frames_total,
                        tx_frames: tx_frames_total,
                        dropped_frames: dropped_total,
                    };
                    if !self.send_line_to_client(idx, &msg) {
                        disconnected.push(idx);
                    }
                }
                BridgeWireInbound::Mode { channel, mode } => {
                    mode_commands.push((channel, mode));
                    let _ = self.send_line_to_client(
                        idx,
                        &BridgeWireOutbound::Ack {
                            ok: true,
                            detail: None,
                        },
                    );
                }
                BridgeWireInbound::Frame(_) => {}
            }
        }

        // Remove disconnected clients in reverse index order so indices stay valid.
        disconnected.sort_unstable();
        disconnected.dedup();
        for idx in disconnected.into_iter().rev() {
            if idx < self.clients.len() {
                self.clients.remove(idx);
            }
        }

        (inbound_frames, mode_commands)
    }

    fn send_ecu_tx(&mut self, epoch_ms: u64, frame: &CanBusFrame) {
        let msg = BridgeWireOutbound::Frame {
            direction: "tx".into(),
            timestamp_ms: epoch_ms,
            channel: frame.channel_id,
            can_id: frame.can_id,
            extended: frame.extended,
            fd: frame.fd,
            brs: frame.brs,
            dlc: frame.data.len() as u8,
            data: format_hex_lower(&frame.data),
        };
        self.broadcast_line(&msg);
    }

    fn client_count(&self) -> u32 {
        self.clients.len() as u32
    }
}

enum ActiveTransport {
    Tcp(TcpJsonlTransport),
    SocketCan(Box<dyn CanBusTransport>),
}

impl ActiveTransport {
    fn endpoint_label(&self) -> String {
        match self {
            Self::Tcp(tcp) => tcp.local_addr().to_string(),
            Self::SocketCan(sc) => sc.endpoint_label(),
        }
    }
}

/// Live free-running virtual bus bridge driving an `Arc<Mutex<VirtualEcuSession>>` in a worker thread.
pub struct VirtualBusBridgeHandle {
    stop_flag: Arc<AtomicBool>,
    status: Arc<Mutex<TestbenchBridgeStatus>>,
    worker: Option<JoinHandle<()>>,
}

impl VirtualBusBridgeHandle {
    /// Starts a real-time bridge thread bound to either TCP/JSONL or Linux SocketCAN.
    pub fn start(
        session: Arc<Mutex<VirtualEcuSession>>,
        request: &VirtualEcuBridgeStartRequest,
    ) -> Result<Self, LocalizedText> {
        let tick_ms = request
            .tick_ms
            .unwrap_or(DEFAULT_BRIDGE_TICK_MS)
            .clamp(1, 200);
        let channel_id = request.channel_id;

        // Verify the channel exists in the active ECU catalog before opening any socket.
        {
            let guard = session.lock();
            if !guard
                .catalog()
                .channels
                .iter()
                .any(|ch| ch.controller_id == channel_id)
            {
                return Err(crate::product_message!(
                    "backend.testbench.channel_not_found",
                    "channel" => channel_id
                ));
            }
        }

        let transport =
            match request.transport {
                TestbenchBridgeTransport::TcpJsonl => ActiveTransport::Tcp(
                    TcpJsonlTransport::bind(&request.endpoint, channel_id, tick_ms)?,
                ),
                TestbenchBridgeTransport::SocketCan => ActiveTransport::SocketCan(
                    open_socketcan_transport(&request.endpoint, channel_id)?,
                ),
            };
        let resolved_endpoint = transport.endpoint_label();

        Self::spawn_with_transport(
            session,
            request.transport,
            resolved_endpoint,
            channel_id,
            tick_ms,
            transport,
        )
    }

    /// Convenience constructor for headless CLI callers that own a `VirtualEcuSession`.
    pub fn start_owned(
        session: VirtualEcuSession,
        request: &VirtualEcuBridgeStartRequest,
    ) -> Result<Self, LocalizedText> {
        Self::start(Arc::new(Mutex::new(session)), request)
    }

    fn spawn_with_transport(
        session: Arc<Mutex<VirtualEcuSession>>,
        transport_kind: TestbenchBridgeTransport,
        resolved_endpoint: String,
        channel_id: u8,
        tick_ms: u32,
        mut transport: ActiveTransport,
    ) -> Result<Self, LocalizedText> {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let status = Arc::new(Mutex::new(TestbenchBridgeStatus {
            running: true,
            transport: Some(transport_kind),
            endpoint: Some(resolved_endpoint),
            channel_id,
            tick_ms,
            connected_clients: match &transport {
                ActiveTransport::Tcp(_) => 0,
                ActiveTransport::SocketCan(sc) => sc.connected_clients(),
            },
            rx_frames: 0,
            tx_frames: 0,
            dropped_frames: 0,
            last_error: None,
        }));

        let worker_stop = Arc::clone(&stop_flag);
        let worker_status = Arc::clone(&status);
        let sleep_step = Duration::from_millis(u64::from(tick_ms));

        let worker = thread::Builder::new()
            .name("autra-vbus-bridge".into())
            .spawn(move || {
                // stop() can join this worker while its caller owns the session.
                // Never wait indefinitely for that lock or hold the status lock while waiting.
                let acquire_session = || loop {
                    if worker_stop.load(Ordering::Acquire) {
                        return None;
                    }
                    if let Some(guard) = session.try_lock_for(Duration::from_millis(5)) {
                        return Some(guard);
                    }
                };
                let mut last_tick = Instant::now();
                while !worker_stop.load(Ordering::Acquire) {
                    let now = Instant::now();
                    let elapsed_ms = now.duration_since(last_tick).as_millis() as u64;
                    let step_ms = if elapsed_ms == 0 {
                        u64::from(tick_ms)
                    } else {
                        elapsed_ms.min(500)
                    };
                    last_tick = now;

                    let (cur_epoch, rx_total, tx_total, dropped_total) = {
                        let Some(guard) = acquire_session() else {
                            break;
                        };
                        let ep = guard.current_epoch_ms();
                        drop(guard);
                        let st = worker_status.lock();
                        (ep, st.rx_frames, st.tx_frames, st.dropped_frames)
                    };

                    let (inbound_frames, mode_commands, poll_err, clients_now) =
                        match &mut transport {
                            ActiveTransport::Tcp(tcp) => {
                                let (frames, modes) = tcp.poll_with_epoch(
                                    cur_epoch,
                                    SAFE_REPLAY_FRAMES_PER_BATCH,
                                    rx_total,
                                    tx_total,
                                    dropped_total,
                                );
                                (frames, modes, None, tcp.client_count())
                            }
                            ActiveTransport::SocketCan(sc) => match sc
                                .poll_rx(SAFE_REPLAY_FRAMES_PER_BATCH)
                            {
                                Ok(frames) => (frames, Vec::new(), None, sc.connected_clients()),
                                Err(err) => {
                                    (Vec::new(), Vec::new(), Some(err), sc.connected_clients())
                                }
                            },
                        };

                    if let Some(err) = poll_err {
                        let mut st = worker_status.lock();
                        st.last_error = Some(err);
                    }

                    // Execute any pending controller mode requests first.
                    for (ch, mode) in mode_commands {
                        let Some(mut guard) = acquire_session() else {
                            break;
                        };
                        let result =
                            guard.set_channel_mode(ch, mode, TestbenchFreshness::Fresh, None);
                        drop(guard);
                        if let Err(err) = result {
                            worker_status.lock().last_error = Some(err.to_string());
                        }
                    }

                    // Advance the real ECU logical clock and inject inbound bus frames.
                    let tick_result = {
                        let Some(mut guard) = acquire_session() else {
                            break;
                        };
                        guard.drive_bridge_tick(step_ms, &inbound_frames)
                    };

                    match tick_result {
                        Ok(outcome) => {
                            let mut tx_sent: u64 = 0;
                            let mut tx_err: Option<String> = None;
                            for out in &outcome.tx_frames {
                                match &mut transport {
                                    ActiveTransport::Tcp(tcp) => {
                                        tcp.send_ecu_tx(out.epoch, &out.frame);
                                        tx_sent = tx_sent.saturating_add(1);
                                    }
                                    ActiveTransport::SocketCan(sc) => {
                                        if out.frame.channel_id == channel_id {
                                            if let Err(err) = sc.send_tx(&out.frame) {
                                                tx_err = Some(err);
                                            } else {
                                                tx_sent = tx_sent.saturating_add(1);
                                            }
                                        }
                                    }
                                }
                            }
                            let mut st = worker_status.lock();
                            st.connected_clients = clients_now;
                            st.rx_frames = st
                                .rx_frames
                                .saturating_add(outcome.dispatched_rx_frames as u64);
                            st.tx_frames = st.tx_frames.saturating_add(tx_sent);
                            st.dropped_frames = st
                                .dropped_frames
                                .saturating_add(outcome.muted_rx_frames as u64)
                                .saturating_add(outcome.rejected_rx_frames as u64);
                            if let Some(err) = tx_err {
                                st.last_error = Some(err);
                            }
                        }
                        Err(err) => {
                            let mut st = worker_status.lock();
                            st.connected_clients = clients_now;
                            st.last_error = Some(err.to_string());
                            st.running = false;
                            break;
                        }
                    }

                    // Sleep in short slices so stop() returns promptly without waiting a full long tick.
                    let wake_at = Instant::now() + sleep_step;
                    while !worker_stop.load(Ordering::Acquire) && Instant::now() < wake_at {
                        let remaining = wake_at.saturating_duration_since(Instant::now());
                        thread::sleep(remaining.min(Duration::from_millis(5)));
                    }
                }
                worker_status.lock().running = false;
            })
            .map_err(|err| {
                crate::product_message!(
                    "backend.testbench.bridge_bind_failed",
                    "endpoint" => "thread",
                    "detail" => err.to_string()
                )
            })?;

        Ok(Self {
            stop_flag,
            status,
            worker: Some(worker),
        })
    }

    pub fn status(&self) -> TestbenchBridgeStatus {
        self.status.lock().clone()
    }

    pub fn endpoint(&self) -> Option<String> {
        self.status.lock().endpoint.clone()
    }

    pub fn is_running(&self) -> bool {
        self.status.lock().running
    }

    pub fn stop(&mut self) -> TestbenchBridgeStatus {
        self.stop_flag.store(true, Ordering::Release);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
        let mut st = self.status.lock();
        st.running = false;
        st.connected_clients = 0;
        st.clone()
    }
}

impl Drop for VirtualBusBridgeHandle {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}
