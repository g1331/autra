"""Lightweight python-can compatible TCP/JSONL client for the Autra virtual bus bridge.

Speaks the documented ``autra-vbus-v1`` newline-delimited JSON protocol over TCP so
Windows and Linux test scripts (``python-can``, ``pytest``, ``unittest``) can exchange
Classical CAN, CAN FD, and multi-frame ISO-TP UDS traffic with a running Autra virtual
ECU without extra native dependencies.
"""

from __future__ import annotations

import json
import socket
import time
from dataclasses import dataclass, field
from types import TracebackType
from typing import Any, Self

PROTOCOL_ID = "autra-vbus-v1"
_monotonic = time.monotonic
_sleep = time.sleep


@dataclass
class CanMessage:
    """python-can ``can.Message`` duck-typed CAN / CAN FD frame container."""

    arbitration_id: int
    data: bytes | bytearray = b""
    is_extended_id: bool = False
    is_fd: bool = False
    bitrate_switch: bool = False
    channel: int = 0
    timestamp: float = 0.0
    direction: str = "rx"

    def __post_init__(self) -> None:
        self.data = bytes(self.data)
        if self.arbitration_id > 0x7FF:
            self.is_extended_id = True
        if len(self.data) > 8:
            self.is_fd = True

    @property
    def dlc(self) -> int:
        return len(self.data)


@dataclass
class BridgeHello:
    """Initial handshake line emitted by ``autra bridge --tcp`` on connection."""

    protocol: str
    channel: int
    tick_ms: int
    ecu_epoch_ms: int


@dataclass
class AutraTcpBus:
    """python-can compatible TCP/JSONL bus client for Autra virtual ECUs.

    Implements ``send()``, ``recv()``, ``shutdown()``, and the context-manager protocol
    matching ``can.BusABC`` so existing ``python-can`` / ``pytest`` helpers work directly.
    """

    host: str = "127.0.0.1"
    port: int = 19520
    channel: int = 0
    connect_timeout: float = 5.0
    hello: BridgeHello | None = field(default=None, init=False)
    _sock: socket.socket | None = field(default=None, init=False, repr=False)
    _rx_buf: bytearray = field(default_factory=bytearray, init=False, repr=False)
    _queued_frames: list[CanMessage] = field(default_factory=list, init=False, repr=False)
    _queued_control: list[dict[str, Any]] = field(default_factory=list, init=False, repr=False)

    def __post_init__(self) -> None:
        self.connect()

    def connect(self) -> BridgeHello:
        """Open the TCP connection and read the initial ``autra-vbus-v1`` greeting."""
        self.shutdown()
        sock = socket.create_connection((self.host, self.port), timeout=self.connect_timeout)
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self._sock = sock
        self._rx_buf.clear()
        self._queued_frames.clear()
        self._queued_control.clear()

        raw = self._read_raw_message(timeout=self.connect_timeout)
        if raw is None or raw.get("type") != "hello":
            self.shutdown()
            raise ConnectionError(f"Expected autra-vbus-v1 hello greeting, got: {raw!r}")
        self.hello = BridgeHello(
            protocol=str(raw.get("protocol", "")),
            channel=int(raw.get("channel", self.channel)),
            tick_ms=int(raw.get("tick_ms", 10)),
            ecu_epoch_ms=int(raw.get("ecu_epoch_ms", 0)),
        )
        return self.hello

    def _send_json(self, payload: dict[str, Any]) -> None:
        if self._sock is None:
            raise ConnectionError("AutraTcpBus is not connected")
        wire = (json.dumps(payload, separators=(",", ":")) + "\n").encode("utf-8")
        self._sock.sendall(wire)

    def _read_raw_message(self, timeout: float | None) -> dict[str, Any] | None:
        if self._sock is None:
            raise ConnectionError("AutraTcpBus is not connected")

        deadline = None if timeout is None else (time.monotonic() + max(0.0, timeout))
        while True:
            nl = self._rx_buf.find(b"\n")
            if nl != -1:
                line = bytes(self._rx_buf[:nl]).decode("utf-8", errors="replace").strip()
                del self._rx_buf[: nl + 1]
                if not line:
                    continue
                parsed = json.loads(line)
                if isinstance(parsed, dict):
                    return parsed
                continue

            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                self._sock.settimeout(remaining)
            else:
                self._sock.settimeout(None)

            try:
                chunk = self._sock.recv(4096)
            except TimeoutError:
                return None
            if not chunk:
                raise ConnectionError("Autra virtual bus bridge closed the connection")
            self._rx_buf.extend(chunk)

    @staticmethod
    def _decode_frame(msg: dict[str, Any]) -> CanMessage:
        raw_data = msg.get("data", "")
        if isinstance(raw_data, list):
            payload = bytes(int(b) & 0xFF for b in raw_data)
        else:
            cleaned = str(raw_data).strip()
            payload = b"" if cleaned in ("", "-") else bytes.fromhex(cleaned.replace(" ", ""))
        can_id_raw = msg["can_id"]
        can_id = int(can_id_raw, 16) if isinstance(can_id_raw, str) else int(can_id_raw)
        return CanMessage(
            arbitration_id=can_id,
            data=payload,
            is_extended_id=bool(msg.get("extended", can_id > 0x7FF)),
            is_fd=bool(msg.get("fd", len(payload) > 8)),
            bitrate_switch=bool(msg.get("brs", False)),
            channel=int(msg.get("channel", 0)),
            timestamp=float(msg.get("timestamp_ms", 0)) / 1000.0,
            direction=str(msg.get("direction", "tx")),
        )

    def send(self, msg: Any, timeout: float | None = None) -> None:
        """Send a ``CanMessage`` or ``python-can`` ``can.Message`` to the virtual ECU."""
        _ = timeout
        data_bytes = bytes(getattr(msg, "data", b""))
        channel = int(getattr(msg, "channel", self.channel) or self.channel)
        can_id = int(msg.arbitration_id)
        extended = bool(getattr(msg, "is_extended_id", can_id > 0x7FF))
        is_fd = bool(getattr(msg, "is_fd", len(data_bytes) > 8))
        brs = bool(getattr(msg, "bitrate_switch", False)) and is_fd
        self._send_json(
            {
                "type": "frame",
                "channel": channel,
                "can_id": can_id,
                "extended": extended,
                "fd": is_fd,
                "brs": brs,
                "data": data_bytes.hex(),
            }
        )

    def recv(self, timeout: float | None = 1.0) -> CanMessage | None:
        """Receive the next CAN / CAN FD frame emitted by the virtual ECU."""
        if self._queued_frames:
            return self._queued_frames.pop(0)

        deadline = None if timeout is None else (time.monotonic() + max(0.0, timeout))
        while True:
            remaining = None if deadline is None else max(0.0, deadline - time.monotonic())
            raw = self._read_raw_message(timeout=remaining)
            if raw is None:
                return None
            if raw.get("type") == "frame":
                return self._decode_frame(raw)
            self._queued_control.append(raw)

    def _recv_control(self, expected_type: str, timeout: float = 2.0) -> dict[str, Any]:
        for idx, item in enumerate(self._queued_control):
            if item.get("type") == expected_type:
                return self._queued_control.pop(idx)

        deadline = time.monotonic() + max(0.0, timeout)
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"Timed out waiting for '{expected_type}' reply from bridge")
            raw = self._read_raw_message(timeout=remaining)
            if raw is None:
                raise TimeoutError(f"Timed out waiting for '{expected_type}' reply from bridge")
            if raw.get("type") == expected_type:
                return raw
            if raw.get("type") == "frame":
                self._queued_frames.append(self._decode_frame(raw))
            else:
                self._queued_control.append(raw)

    def ping(self, timeout: float = 2.0) -> int:
        """Send a bridge ``ping`` and return the virtual ECU's current logical epoch (ms)."""
        self._send_json({"type": "ping"})
        reply = self._recv_control("pong", timeout=timeout)
        return int(reply.get("ecu_epoch_ms", 0))

    def status(self, timeout: float = 2.0) -> dict[str, Any]:
        """Query bridge counters (``ecu_epoch_ms``, ``rx_frames``, ``tx_frames``, etc.)."""
        self._send_json({"type": "status"})
        return self._recv_control("status", timeout=timeout)

    def set_controller_mode(
        self,
        mode: str,
        channel: int | None = None,
        timeout: float = 2.0,
    ) -> dict[str, Any]:
        """Request a CAN controller mode transition (``STARTED``, ``STOPPED``, ``OFFLINE``, ``BUS_OFF``)."""
        self._send_json(
            {
                "type": "mode",
                "channel": self.channel if channel is None else channel,
                "mode": mode,
            }
        )
        return self._recv_control("ack", timeout=timeout)

    def send_uds_isotp(
        self,
        req_id: int,
        rsp_id: int,
        payload: bytes,
        *,
        extended: bool = False,
        padding: int = 0x55,
        timeout: float = 3.0,
    ) -> bytes:
        """Perform a Classical CAN ISO-TP (ISO 15765-2) single- or multi-frame UDS exchange."""
        if not payload:
            raise ValueError("UDS payload must not be empty")
        if len(payload) > 4095:
            raise ValueError(
                f"UDS payload exceeds Classical CAN ISO-TP 12-bit First Frame maximum of 4095 bytes (got {len(payload)})"
            )

        def pad8(raw: bytes) -> bytes:
            return raw + bytes([padding]) * max(0, 8 - len(raw))

        reserved_st_min_fallback = False

        def wait_for_fc() -> tuple[int, float]:
            nonlocal reserved_st_min_fallback
            # Explicit fixed per-grant deadline: WAIT (0x31) frames do not extend
            # waiting indefinitely beyond the caller-supplied timeout.
            fc_deadline = _monotonic() + timeout
            while True:
                remaining = fc_deadline - _monotonic()
                if remaining <= 0:
                    raise TimeoutError("Timed out waiting for ISO-TP Flow Control (CTS) frame")
                frame = self.recv(timeout=remaining)
                if frame is None or frame.arbitration_id != rsp_id or not frame.data:
                    continue
                if (frame.data[0] & 0xF0) != 0x30:
                    continue
                if len(frame.data) < 3:
                    raise RuntimeError(
                        f"Malformed ISO-TP Flow Control frame: expected at least 3 bytes, got {len(frame.data)}"
                    )
                flow_status = frame.data[0] & 0x0F
                if flow_status == 0x0:
                    block_size = frame.data[1]
                    st_min_raw = frame.data[2]
                    if st_min_raw <= 0x7F:
                        decoded_st_min_s = st_min_raw / 1000.0
                    elif 0xF1 <= st_min_raw <= 0xF9:
                        decoded_st_min_s = (st_min_raw - 0xF0) / 10000.0
                    else:
                        # ISO 15765-2:2016 Table 20 / §9.6.5.5: reserved STmin values
                        # force the 127 ms maximum fallback for the remainder of the message.
                        reserved_st_min_fallback = True
                        decoded_st_min_s = 0.127
                    effective_st_min_s = 0.127 if reserved_st_min_fallback else decoded_st_min_s
                    return block_size, effective_st_min_s
                if flow_status == 0x1:
                    # FlowStatus WAIT (0x31): keep waiting for a subsequent Flow Control frame.
                    continue
                if flow_status == 0x2:
                    raise RuntimeError(
                        "ISO-TP Flow Control aborted transfer: receiver reported Overflow (0x32)"
                    )
                raise RuntimeError(
                    f"ISO-TP Flow Control aborted transfer: invalid/reserved FlowStatus 0x{flow_status:X}"
                )

        # Transmit Single Frame or First Frame + Consecutive Frames after Flow Control CTS.
        if len(payload) <= 7:
            sf = pad8(bytes([len(payload)]) + payload)
            self.send(CanMessage(arbitration_id=req_id, data=sf, is_extended_id=extended))
        else:
            total = len(payload)
            ff = bytes([0x10 | ((total >> 8) & 0x0F), total & 0xFF]) + payload[:6]
            self.send(CanMessage(arbitration_id=req_id, data=ff, is_extended_id=extended))
            block_size, st_min_s = wait_for_fc()

            offset = 6
            seq = 1
            sent_in_block = 0
            last_cf_sent_at: float | None = None
            while offset < total:
                if last_cf_sent_at is not None and st_min_s > 0.0:
                    remaining = st_min_s - (_monotonic() - last_cf_sent_at)
                    if remaining > 0.0:
                        _sleep(remaining)
                chunk = payload[offset : offset + 7]
                cf = pad8(bytes([0x20 | (seq & 0x0F)]) + chunk)
                self.send(CanMessage(arbitration_id=req_id, data=cf, is_extended_id=extended))
                last_cf_sent_at = _monotonic()
                offset += len(chunk)
                seq = (seq + 1) & 0x0F
                sent_in_block += 1
                if block_size > 0 and sent_in_block >= block_size and offset < total:
                    block_size, st_min_s = wait_for_fc()
                    sent_in_block = 0

        # Receive Single Frame or First Frame + send Flow Control CTS + collect Consecutive Frames.
        deadline = _monotonic() + timeout
        expected_len: int | None = None
        reassembled = bytearray()
        while _monotonic() < deadline:
            frame = self.recv(timeout=max(0.01, deadline - _monotonic()))
            if frame is None or frame.arbitration_id != rsp_id or not frame.data:
                continue
            pci_type = frame.data[0] & 0xF0
            if pci_type == 0x00:
                sf_len = frame.data[0] & 0x0F
                return bytes(frame.data[1 : 1 + sf_len])
            if pci_type == 0x10 and len(frame.data) >= 2:
                expected_len = ((frame.data[0] & 0x0F) << 8) | frame.data[1]
                reassembled = bytearray(frame.data[2:])
                fc_cts = pad8(bytes([0x30, 0x00, 0x00]))
                self.send(CanMessage(arbitration_id=req_id, data=fc_cts, is_extended_id=extended))
                if len(reassembled) >= expected_len:
                    return bytes(reassembled[:expected_len])
            elif pci_type == 0x20 and expected_len is not None:
                reassembled.extend(frame.data[1:])
                if len(reassembled) >= expected_len:
                    return bytes(reassembled[:expected_len])

        raise TimeoutError(f"Timed out waiting for ISO-TP UDS response on 0x{rsp_id:X}")

    def shutdown(self) -> None:
        """Close the TCP socket cleanly."""
        if self._sock is not None:
            try:
                self._sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        _ = (exc_type, exc, tb)
        self.shutdown()
