"""Loopback E2E tests for the Autra TCP/JSONL virtual bus bridge & python-can adapter.

Covers:
1. Bidirectional Classical CAN & CAN FD frame exchange over ``autra-vbus-v1``.
2. Multi-frame ISO-TP UDS passthrough (First Frame -> Flow Control CTS -> Consecutive Frames).
3. Clean disconnect and immediate reconnect without stale buffers or leaked connections.
"""

from __future__ import annotations

import json
import socket
import threading
import time
import unittest
from typing import Any
from unittest.mock import patch

from autosar_tooling import virtual_bus
from autosar_tooling.virtual_bus import PROTOCOL_ID, AutraTcpBus, CanMessage


class _LoopbackBridgeServer:
    """Minimal in-process ``autra-vbus-v1`` loopback server mirroring Rust ``TcpJsonlTransport``."""

    def __init__(
        self,
        *,
        fc_sequence: list[tuple[bytes, float]] | None = None,
    ) -> None:
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._sock.bind(("127.0.0.1", 0))
        self._sock.listen(4)
        self._sock.settimeout(0.05)
        self.host, self.port = self._sock.getsockname()
        self._stop = threading.Event()
        self._epoch = 10
        self.rx_count = 0
        self.tx_count = 0
        self.active_clients = 0
        self.total_connections = 0
        self.received_cf_count = 0
        self.cfs_received_during_wait = 0
        self.fc_emitted_count = 0
        self._fc_sequence = (
            list(fc_sequence)
            if fc_sequence is not None
            else [
                (bytes([0x30, 0x00, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]), 0.0),
            ]
        )
        self._lock = threading.Lock()
        self._thread = threading.Thread(target=self._serve, daemon=True)
        self._thread.start()

    def _serve(self) -> None:
        workers: list[threading.Thread] = []
        while not self._stop.is_set():
            try:
                conn, _ = self._sock.accept()
            except TimeoutError:
                continue
            except OSError:
                break
            with self._lock:
                self.total_connections += 1
                self.active_clients += 1
            t = threading.Thread(target=self._handle_client, args=(conn,), daemon=True)
            t.start()
            workers.append(t)
        for worker in workers:
            worker.join(timeout=1.0)

    def _send(self, conn: socket.socket, payload: dict[str, Any]) -> None:
        conn.sendall((json.dumps(payload, separators=(",", ":")) + "\n").encode("utf-8"))

    def _handle_client(self, conn: socket.socket) -> None:
        conn.settimeout(0.2)
        isotp_expected: int | None = None
        isotp_buf = bytearray()
        pending_tx_cfs: list[bytes] = []
        waiting_for_cts_until = 0.0
        fc_index = 0
        block_size_limit = 0
        block_cf_count = 0

        def emit_next_fc_batch() -> None:
            nonlocal fc_index, waiting_for_cts_until, block_size_limit, block_cf_count
            while fc_index < len(self._fc_sequence):
                fc_frame, delay_s = self._fc_sequence[fc_index]
                fc_index += 1
                with self._lock:
                    self.fc_emitted_count += 1
                self._emit_frame(conn, 0x708, fc_frame)
                is_wait = len(fc_frame) >= 1 and fc_frame[0] == 0x31
                if is_wait and delay_s > 0:
                    waiting_for_cts_until = time.monotonic() + delay_s
                    # Drain any premature frames sent by a buggy client during WAIT (including buffered ones).
                    conn.settimeout(0.02)
                    while not self._stop.is_set():
                        while (nl_pos := buf.find(b"\n")) != -1:
                            early_line = bytes(buf[:nl_pos]).decode("utf-8").strip()
                            del buf[: nl_pos + 1]
                            if not early_line:
                                continue
                            early_msg = json.loads(early_line)
                            if early_msg.get("type", "frame") == "frame":
                                early_data = bytes.fromhex(str(early_msg.get("data", "")))
                                with self._lock:
                                    self.rx_count += 1
                                    if early_data and (early_data[0] & 0xF0) == 0x20:
                                        self.received_cf_count += 1
                                        self.cfs_received_during_wait += 1
                        if time.monotonic() >= waiting_for_cts_until:
                            break
                        try:
                            early = conn.recv(4096)
                        except TimeoutError:
                            continue
                        if not early:
                            return
                        buf.extend(early)
                    conn.settimeout(0.2)
                    waiting_for_cts_until = 0.0
                    continue
                if len(fc_frame) >= 2 and fc_frame[0] == 0x30:
                    block_size_limit = fc_frame[1]
                    block_cf_count = 0
                break

        try:
            self._send(
                conn,
                {
                    "type": "hello",
                    "protocol": PROTOCOL_ID,
                    "channel": 0,
                    "tick_ms": 10,
                    "ecu_epoch_ms": self._epoch,
                },
            )
            buf = bytearray()
            while not self._stop.is_set():
                try:
                    chunk = conn.recv(4096)
                except TimeoutError:
                    continue
                if not chunk:
                    break
                buf.extend(chunk)
                while (nl := buf.find(b"\n")) != -1:
                    line = bytes(buf[:nl]).decode("utf-8").strip()
                    del buf[: nl + 1]
                    if not line:
                        continue
                    msg = json.loads(line)
                    kind = msg.get("type", "frame")
                    if kind == "ping":
                        self._send(conn, {"type": "pong", "ecu_epoch_ms": self._epoch})
                    elif kind == "status":
                        with self._lock:
                            self._send(
                                conn,
                                {
                                    "type": "status",
                                    "ecu_epoch_ms": self._epoch,
                                    "connected_clients": self.active_clients,
                                    "rx_frames": self.rx_count,
                                    "tx_frames": self.tx_count,
                                    "dropped_frames": 0,
                                },
                            )
                    elif kind == "mode":
                        self._send(conn, {"type": "ack", "ok": True})
                    elif kind == "frame":
                        self._epoch += 10
                        can_id = int(msg["can_id"])
                        data = bytes.fromhex(str(msg.get("data", "")))
                        with self._lock:
                            self.rx_count += 1
                        if can_id == 0x700 and data:
                            pci = data[0] & 0xF0
                            if pci == 0x10:
                                isotp_expected = ((data[0] & 0x0F) << 8) | data[1]
                                isotp_buf = bytearray(data[2:])
                                emit_next_fc_batch()
                            elif pci == 0x20 and isotp_expected is not None:
                                with self._lock:
                                    self.received_cf_count += 1
                                isotp_buf.extend(data[1:])
                                block_cf_count += 1
                                if len(isotp_buf) >= isotp_expected:
                                    req = bytes(isotp_buf[:isotp_expected])
                                    isotp_expected = None
                                    # Build a multi-frame positive response (SID + 0x40 + echoed bytes).
                                    rsp = bytes([req[0] + 0x40]) + req[1:]
                                    ff = (
                                        bytes([0x10 | ((len(rsp) >> 8) & 0x0F), len(rsp) & 0xFF])
                                        + rsp[:6]
                                    )
                                    pending_tx_cfs = []
                                    off = 6
                                    seq = 1
                                    while off < len(rsp):
                                        part = rsp[off : off + 7]
                                        cf = bytes([0x20 | (seq & 0x0F)]) + part
                                        cf += bytes([0x55]) * (8 - len(cf))
                                        pending_tx_cfs.append(cf)
                                        off += len(part)
                                        seq = (seq + 1) & 0x0F
                                    self._emit_frame(conn, 0x708, ff)
                                elif block_size_limit > 0 and block_cf_count >= block_size_limit:
                                    emit_next_fc_batch()
                            elif pci == 0x30 and pending_tx_cfs:
                                for cf in pending_tx_cfs:
                                    self._emit_frame(conn, 0x708, cf)
                                pending_tx_cfs.clear()
                        else:
                            out_id = 0x321 if can_id == 0x120 else can_id + 1
                            self._emit_frame(
                                conn,
                                out_id,
                                data,
                                extended=bool(msg.get("extended", False)),
                                fd=bool(msg.get("fd", False)),
                                brs=bool(msg.get("brs", False)),
                            )
        finally:
            try:
                conn.close()
            except OSError:
                pass
            with self._lock:
                self.active_clients = max(0, self.active_clients - 1)

    def _emit_frame(
        self,
        conn: socket.socket,
        can_id: int,
        data: bytes,
        *,
        extended: bool = False,
        fd: bool = False,
        brs: bool = False,
    ) -> None:
        with self._lock:
            self.tx_count += 1
        self._send(
            conn,
            {
                "type": "frame",
                "direction": "tx",
                "timestamp_ms": self._epoch,
                "channel": 0,
                "can_id": can_id,
                "extended": extended,
                "fd": fd,
                "brs": brs,
                "dlc": len(data),
                "data": data.hex(),
            },
        )

    def close(self) -> None:
        self._stop.set()
        try:
            self._sock.close()
        except OSError:
            pass
        self._thread.join(timeout=2.0)


class VirtualBusBridgeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.server = _LoopbackBridgeServer()

    def tearDown(self) -> None:
        self.server.close()

    def test_bidirectional_classical_and_canfd_frames(self) -> None:
        with AutraTcpBus(host=self.server.host, port=self.server.port) as bus:
            assert bus.hello is not None
            self.assertEqual(bus.hello.protocol, PROTOCOL_ID)
            self.assertGreaterEqual(bus.ping(), 10)

            bus.send(CanMessage(arbitration_id=0x120, data=bytes([0x11, 0x22, 0x33, 0x44])))
            rx = bus.recv(timeout=2.0)
            self.assertIsNotNone(rx)
            assert rx is not None
            self.assertEqual(rx.arbitration_id, 0x321)
            self.assertEqual(rx.data, bytes([0x11, 0x22, 0x33, 0x44]))
            self.assertFalse(rx.is_fd)

            fd_payload = bytes(range(12))
            bus.send(
                CanMessage(
                    arbitration_id=0x18FF1001,
                    data=fd_payload,
                    is_extended_id=True,
                    is_fd=True,
                    bitrate_switch=True,
                )
            )
            rx_fd = bus.recv(timeout=2.0)
            self.assertIsNotNone(rx_fd)
            assert rx_fd is not None
            self.assertEqual(rx_fd.arbitration_id, 0x18FF1002)
            self.assertTrue(rx_fd.is_extended_id)
            self.assertTrue(rx_fd.is_fd)
            self.assertTrue(rx_fd.bitrate_switch)
            self.assertEqual(rx_fd.data, fd_payload)

            ack = bus.set_controller_mode("BUS_OFF")
            self.assertTrue(ack["ok"])

    def test_multiframe_isotp_uds_passthrough(self) -> None:
        with AutraTcpBus(host=self.server.host, port=self.server.port) as bus:
            # 13-byte UDS WriteDataByIdentifier (0x2E F1 90 + 10 bytes VIN fragment) -> FF + CF
            uds_req = bytes([0x2E, 0xF1, 0x90]) + b"AUTRA12345"
            uds_rsp = bus.send_uds_isotp(0x700, 0x708, uds_req, timeout=2.0)
            self.assertEqual(uds_rsp, bytes([0x6E, 0xF1, 0x90]) + b"AUTRA12345")

    def test_isotp_rejects_payload_over_4095_bytes_without_transmitting(self) -> None:
        with AutraTcpBus(host=self.server.host, port=self.server.port) as bus:
            oversized = bytes([0x2E]) + bytes(4095)
            self.assertEqual(len(oversized), 4096)
            with self.assertRaisesRegex(ValueError, "4095"):
                bus.send_uds_isotp(0x700, 0x708, oversized, timeout=1.0)
            bus.ping()
            self.assertEqual(self.server.rx_count, 0)

    def test_isotp_fc_wait_delays_consecutive_frames_until_cts(self) -> None:
        wait_server = _LoopbackBridgeServer(
            fc_sequence=[
                (bytes([0x31, 0x00, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]), 0.12),
                (bytes([0x30, 0x00, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]), 0.0),
            ]
        )
        try:
            with AutraTcpBus(host=wait_server.host, port=wait_server.port) as bus:
                uds_req = bytes([0x2E, 0xF1, 0x90]) + b"WAIT_THEN_CTS"
                uds_rsp = bus.send_uds_isotp(0x700, 0x708, uds_req, timeout=2.0)
                self.assertEqual(uds_rsp, bytes([0x6E, 0xF1, 0x90]) + b"WAIT_THEN_CTS")
                self.assertEqual(wait_server.cfs_received_during_wait, 0)
                self.assertEqual(wait_server.fc_emitted_count, 2)
        finally:
            wait_server.close()

    def test_isotp_fc_overflow_aborts_without_sending_consecutive_frames(self) -> None:
        ovflw_server = _LoopbackBridgeServer(
            fc_sequence=[
                (bytes([0x32, 0x00, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]), 0.0),
            ]
        )
        try:
            with AutraTcpBus(host=ovflw_server.host, port=ovflw_server.port) as bus:
                uds_req = bytes([0x2E, 0xF1, 0x90]) + b"OVERFLOW_PAYLOAD"
                with self.assertRaisesRegex(RuntimeError, "Overflow|0x32"):
                    bus.send_uds_isotp(0x700, 0x708, uds_req, timeout=1.0)
                bus.ping()
                self.assertEqual(ovflw_server.received_cf_count, 0)
        finally:
            ovflw_server.close()

    def test_isotp_fc_reserved_and_truncated_frames_abort_cleanly(self) -> None:
        for label, fc_bytes in (
            ("reserved_0x33", bytes([0x33, 0x00, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55])),
            ("truncated_2b", bytes([0x30, 0x00])),
        ):
            with self.subTest(case=label):
                bad_server = _LoopbackBridgeServer(fc_sequence=[(fc_bytes, 0.0)])
                try:
                    with AutraTcpBus(host=bad_server.host, port=bad_server.port) as bus:
                        uds_req = bytes([0x2E, 0xF1, 0x90]) + b"BAD_FC_PAYLOAD"
                        with self.assertRaises(RuntimeError):
                            bus.send_uds_isotp(0x700, 0x708, uds_req, timeout=1.0)
                        bus.ping()
                        self.assertEqual(bad_server.received_cf_count, 0)
                finally:
                    bad_server.close()

    def test_isotp_fc_nonzero_block_size_waits_for_next_fc(self) -> None:
        bs_server = _LoopbackBridgeServer(
            fc_sequence=[
                (bytes([0x30, 0x01, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]), 0.0),
                (bytes([0x31, 0x00, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]), 0.08),
                (bytes([0x30, 0x01, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]), 0.0),
            ]
        )
        try:
            with AutraTcpBus(host=bs_server.host, port=bs_server.port) as bus:
                # 20 bytes = FF (6B) + CF1 (7B) + CF2 (7B) -> requires 2 CTS grants when BS=1.
                uds_req = bytes([0x2E, 0xF1, 0x90]) + b"BLOCK_SIZE_1_TEST"
                self.assertEqual(len(uds_req), 20)
                uds_rsp = bus.send_uds_isotp(0x700, 0x708, uds_req, timeout=2.0)
                self.assertEqual(uds_rsp, bytes([0x6E, 0xF1, 0x90]) + b"BLOCK_SIZE_1_TEST")
                self.assertEqual(bs_server.cfs_received_during_wait, 0)
                self.assertEqual(bs_server.fc_emitted_count, 3)
        finally:
            bs_server.close()

    def test_disconnect_and_clean_reconnect(self) -> None:
        bus1 = AutraTcpBus(host=self.server.host, port=self.server.port)
        bus1.send(CanMessage(arbitration_id=0x120, data=b"\xaa\xbb\xcc\xdd"))
        first = bus1.recv(timeout=2.0)
        self.assertIsNotNone(first)
        bus1.shutdown()

        # Reconnect immediately with a fresh client and verify state and clean framing.
        with AutraTcpBus(host=self.server.host, port=self.server.port) as bus2:
            st = bus2.status()
            self.assertGreaterEqual(st["rx_frames"], 1)
            self.assertGreaterEqual(st["tx_frames"], 1)
            bus2.send(CanMessage(arbitration_id=0x120, data=b"\x01\x02\x03\x04"))
            second = bus2.recv(timeout=2.0)
            self.assertIsNotNone(second)
            assert second is not None
            self.assertEqual(second.data, b"\x01\x02\x03\x04")
        self.assertEqual(self.server.total_connections, 2)


class _SimulatedClockBus(AutraTcpBus):
    """In-memory AutraTcpBus double driven by a deterministic simulated monotonic clock."""

    def __init__(self, rx_script: list[tuple[float, CanMessage]]) -> None:
        self.channel = 0
        self.now = 0.0
        self.sleep_calls: list[float] = []
        self.tx_log: list[tuple[float, CanMessage]] = []
        self._rx_script = list(rx_script)

    def monotonic(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.sleep_calls.append(seconds)
        self.now += seconds

    def send(self, msg: Any, timeout: float | None = None) -> None:
        _ = timeout
        self.tx_log.append((self.now, msg))

    def recv(self, timeout: float | None = 1.0) -> CanMessage | None:
        _ = timeout
        if not self._rx_script:
            return None
        advance_s, frame = self._rx_script.pop(0)
        self.now += advance_s
        return frame


class IsotpTimingTests(unittest.TestCase):
    def _run_exchange(
        self,
        bus: _SimulatedClockBus,
        payload: bytes,
        *,
        timeout: float = 3.0,
    ) -> tuple[bytes, list[tuple[float, CanMessage]]]:
        start_idx = len(bus.tx_log)
        with (
            patch.object(virtual_bus, "_monotonic", side_effect=bus.monotonic),
            patch.object(virtual_bus, "_sleep", side_effect=bus.sleep),
        ):
            rsp = bus.send_uds_isotp(0x700, 0x708, payload, timeout=timeout)
        sent = bus.tx_log[start_idx:]
        cfs = [(ts, msg) for ts, msg in sent if msg.data and (msg.data[0] & 0xF0) == 0x20]
        return rsp, cfs

    def test_cross_block_stmin_waits_remaining_time_on_fast_cts_grant(self) -> None:
        # 20 B = FF(6) + CF1(7) + CF2(7); BS=1, STmin=0x14 (20 ms).
        # CTS2 arrives 1 ms after CF1 -> CF2 must wait the remaining 19 ms and transmit at 20 ms.
        payload = bytes([0x2E, 0xF1, 0x90]) + bytes(range(17))
        bus = _SimulatedClockBus(
            rx_script=[
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x01, 0x14, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.001,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x01, 0x14, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x03, 0x6E, 0xF1, 0x90, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
            ]
        )
        rsp, cfs = self._run_exchange(bus, payload)
        self.assertEqual(rsp, bytes([0x6E, 0xF1, 0x90]))
        self.assertEqual(len(cfs), 2)
        self.assertAlmostEqual(cfs[0][0], 0.0, places=6)
        self.assertAlmostEqual(cfs[1][0], 0.020, places=6)
        self.assertEqual(len(bus.sleep_calls), 1)
        self.assertAlmostEqual(bus.sleep_calls[0], 0.019, places=6)

    def test_cross_block_stmin_does_not_sleep_when_slow_cts_already_elapsed_stmin(self) -> None:
        # BS=1, STmin=0x14 (20 ms); CTS2 arrives 25 ms after CF1 -> CF2 sends immediately at 25 ms.
        payload = bytes([0x2E, 0xF1, 0x90]) + bytes(range(17))
        bus = _SimulatedClockBus(
            rx_script=[
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x01, 0x14, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.025,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x01, 0x14, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x03, 0x6E, 0xF1, 0x90, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
            ]
        )
        rsp, cfs = self._run_exchange(bus, payload)
        self.assertEqual(rsp, bytes([0x6E, 0xF1, 0x90]))
        self.assertEqual(len(cfs), 2)
        self.assertAlmostEqual(cfs[0][0], 0.0, places=6)
        self.assertAlmostEqual(cfs[1][0], 0.025, places=6)
        self.assertEqual(bus.sleep_calls, [])

    def test_reserved_stmin_fallback_is_sticky_within_message_and_resets_next_message(self) -> None:
        # 34 B = FF(6) + CF1(7) + CF2(7) + CF3(7) + CF4(7); 2 blocks of BS=2.
        # CTS1 carries reserved STmin=0x80 (-> 127 ms); CTS2 carries 0x00, which MUST stay at 127 ms.
        payload = bytes([0x2E, 0xF1, 0x90]) + bytes(range(31))
        self.assertEqual(len(payload), 34)
        bus = _SimulatedClockBus(
            rx_script=[
                # First segmented message: reserved 0x80 then 0x00
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x02, 0x80, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x02, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x03, 0x6E, 0xF1, 0x90, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                # Second fresh segmented message: 0x00 then 0x00 -> no sticky fallback
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x02, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x02, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x03, 0x6E, 0xF1, 0x90, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
            ]
        )
        rsp1, cfs1 = self._run_exchange(bus, payload)
        self.assertEqual(rsp1, bytes([0x6E, 0xF1, 0x90]))
        self.assertEqual(len(cfs1), 4)
        self.assertAlmostEqual(cfs1[1][0] - cfs1[0][0], 0.127, places=6)
        self.assertAlmostEqual(cfs1[2][0] - cfs1[1][0], 0.127, places=6)
        self.assertAlmostEqual(cfs1[3][0] - cfs1[2][0], 0.127, places=6)

        sleeps_before_second = len(bus.sleep_calls)
        rsp2, cfs2 = self._run_exchange(bus, payload)
        self.assertEqual(rsp2, bytes([0x6E, 0xF1, 0x90]))
        self.assertEqual(len(cfs2), 4)
        self.assertEqual(len(bus.sleep_calls), sleeps_before_second)
        self.assertAlmostEqual(cfs2[3][0] - cfs2[0][0], 0.0, places=6)

    def test_valid_stmin_updates_on_subsequent_cts_when_fallback_not_active(self) -> None:
        # 34 B = 4 CFs, BS=2: CTS1 STmin=0x0A (10 ms) -> CTS2 STmin=0x00 (0 ms).
        payload = bytes([0x2E, 0xF1, 0x90]) + bytes(range(31))
        bus = _SimulatedClockBus(
            rx_script=[
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x02, 0x0A, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x30, 0x02, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
                (
                    0.0,
                    CanMessage(
                        arbitration_id=0x708,
                        data=bytes([0x03, 0x6E, 0xF1, 0x90, 0x55, 0x55, 0x55, 0x55]),
                    ),
                ),
            ]
        )
        rsp, cfs = self._run_exchange(bus, payload)
        self.assertEqual(rsp, bytes([0x6E, 0xF1, 0x90]))
        self.assertEqual(len(cfs), 4)
        self.assertAlmostEqual(cfs[0][0], 0.0, places=6)
        self.assertAlmostEqual(cfs[1][0], 0.010, places=6)
        self.assertAlmostEqual(cfs[2][0], 0.010, places=6)
        self.assertAlmostEqual(cfs[3][0], 0.010, places=6)
        self.assertEqual(len(bus.sleep_calls), 1)
        self.assertAlmostEqual(bus.sleep_calls[0], 0.010, places=6)


if __name__ == "__main__":
    unittest.main()
