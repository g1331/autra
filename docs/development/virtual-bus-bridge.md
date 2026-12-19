# Virtual Bus Bridge & Segmented Trace Replay

Autra keeps the deterministic `HostBatchV2` / `HostBatchV3` turn-based protocol untouched for repeatable SIL verification, while layering two open-standard integration paths above it in Rust (`core::integration::testbench`):

1. **Free-running real-time virtual bus bridge**:
   - **Linux `SocketCAN`**: native `PF_CAN` / `SOCK_RAW` (Classical CAN 16 B and CAN FD 72 B) targeting `vcan0` or physical `can0` adapters with zero additional Cargo dependencies.
   - **Cross-platform TCP/JSONL (`autra-vbus-v1`)**: newline-delimited UTF-8 JSON over TCP for Windows, Linux, `python-can`, `pytest`, and external bus monitors.
2. **Segmented streaming trace replay**:
   - Parses Vector ASCII (`.asc`, Classical CAN & CAN FD) and JSON Lines (`.jsonl`) traces and slices them into safe `HostBatchV2/V3` segments (`<= 500 ms` span and `<= 128` frames per batch by default, strictly below `ECU_BATCH_MAX_SPAN = 1000 ms` and `ECU_BATCH_CAPACITY = 256`).

## CLI Usage (`autra-cli`)

```sh
# Bridge a virtual ECU onto a cross-platform TCP/JSONL socket
autra bridge path/to/project --tcp 127.0.0.1:19520 --channel 0 --tick-ms 10

# Bridge onto Linux SocketCAN (vcan0 or physical can0)
autra bridge path/to/project --socketcan vcan0 --channel 0 --tick-ms 10

# Run segmented streaming replay of a .asc or .jsonl trace and capture ECU Tx frames
autra replay path/to/project --trace capture.asc --out ecu_tx.jsonl --chunk-ms 500
```

Pass `--binary <path>` to reuse an already built `ecu_host_batch` executable instead of generating and compiling into a temporary build directory.

## Linux SocketCAN (`vcan0`) Loopback & `python-can` Caveats

When bridging a virtual ECU onto a local Linux `vcan0` interface and driving it from a `python-can` script on the **same host**, account for Linux `CAN_RAW` loopback semantics:

- **Linux `CAN_RAW` defaults**: `CAN_RAW` enables local loopback (`CAN_RAW_LOOPBACK = 1`) and disables self-receive (`CAN_RAW_RECV_OWN_MSGS = 0`) by default. The transmitting socket does not receive its own frames, while other matching sockets on the same host do. In `recvmsg()` flags, `MSG_DONTROUTE` only means the frame originated on the local host; `MSG_CONFIRM` indicates the frame was sent by the receiving socket itself.
- **`python-can` 4.6.1 `is_rx=False` trap**: `python-can` 4.6.1's SocketCAN backend computes `is_rx = not bool(MSG_DONTROUTE)` (see upstream [hardbyte/python-can#1274](https://github.com/hardbyte/python-can/issues/1274)). Because a same-host Autra virtual ECU bridge transmits locally onto `vcan0`, normal virtual ECU replies arrive in the test script with `msg.is_rx == False`.
- **Do not filter on `msg.is_rx == True`**: filtering on `is_rx=True` drops legitimate replies from a same-host virtual ECU and causes false timeouts.
- **Do not disable local loopback (`CAN_RAW_LOOPBACK = 0`) on the sender**: disabling local loopback prevents same-host listeners (`python-can`, `candump`, Wireshark) from receiving virtual ECU frames.
- **Direction logging convention**: log frame direction relative to the virtual ECU. A frame emitted by the virtual ECU and observed by a same-host script on `vcan0` is still **ECU Tx** even though `python-can` marks `is_rx=False`.
- **Physical-bus confirmation boundary**: receiving a frame via local `CAN_RAW` loopback only confirms it entered the local Linux networking stack; it does **not** prove a remote node on a physical CAN bus received or acknowledged it.

### Reusable `python-can` Script Pattern on `vcan0`

Use a single SocketCAN `can.Bus` socket for both send and receive (keeping the defaults `receive_own_messages=False` and `local_loopback=True`), and match replies by channel, expected response CAN ID, and expected payload rather than `msg.is_rx`:

```python
import time
import can

CHANNEL = "vcan0"
REQ_ID = 0x120
RSP_ID = 0x321
EXPECTED_PAYLOAD = bytes([0x11, 0x22, 0x33, 0x44])

# Keep one SocketCAN socket for both Tx and Rx (default receive_own_messages=False,
# local_loopback=True) so the script does not receive its own frames while still
# observing frames emitted by the same-host virtual ECU.
with can.Bus(interface="socketcan", channel=CHANNEL) as bus:
    bus.send(can.Message(arbitration_id=REQ_ID, data=EXPECTED_PAYLOAD, is_extended_id=False))

    deadline = time.monotonic() + 2.0
    reply = None
    while time.monotonic() < deadline:
        remaining = max(0.01, deadline - time.monotonic())
        msg = bus.recv(timeout=remaining)
        if msg is None:
            continue
        # Do NOT filter on `msg.is_rx`: in python-can 4.6.1, same-host virtual ECU
        # replies arrive with MSG_DONTROUTE set, so `msg.is_rx` is False.
        if (
            msg.channel == CHANNEL
            and msg.arbitration_id == RSP_ID
            and not msg.is_extended_id
            and bytes(msg.data) == EXPECTED_PAYLOAD
        ):
            reply = msg
            break

    if reply is None:
        raise TimeoutError(f"Timed out waiting for ECU Tx 0x{RSP_ID:X} on {CHANNEL}")

    # Log direction relative to the virtual ECU (ECU Tx), not `reply.is_rx`.
    print(
        f"ECU Tx on {CHANNEL}: id=0x{reply.arbitration_id:X} "
        f"data={bytes(reply.data).hex()} (python-can is_rx={reply.is_rx})"
    )
```

### Isolated `vcan` Two-Peer Echo Regression Test

Unit tests over `socketpair` cannot exercise Linux `CAN_RAW` kernel loopback semantics. On a Linux host with the `vcan` kernel module available, create an isolated `vcan` interface and run the ignored regression test with `AUTRA_TEST_VCAN_IFACE`:

```sh
sudo modprobe vcan
sudo ip link add dev vcan0 type vcan
sudo ip link set up vcan0

AUTRA_TEST_VCAN_IFACE=vcan0 cargo test --locked -p autosar-config-core --lib -- --ignored linux_socketcan_vcan_two_peer_same_frame_echo_roundtrip

sudo ip link del dev vcan0
```

The test verifies both halves of the two-peer echo contract on the isolated `vcan` interface:

1. **Autra -> `vcan` -> independent peer**: Autra transmits a frame through `LinuxSocketCan` + `VirtualBusBridgeHandle`; an independent `PF_CAN`/`SOCK_RAW` peer receives it exactly once with `MSG_DONTROUTE` set and `MSG_CONFIRM` clear, while Autra does not self-receive its own frame.
2. **Independent peer -> `vcan` -> Autra virtual ECU (same-frame echo)**: the independent peer transmits the exact same CAN ID and payload back onto `vcan`; Autra's transport delivers that returned frame to the virtual ECU exactly once, guarding against both self-receive regressions and naive CAN ID + payload deduplication that would swallow legitimate echoes.

If `AUTRA_TEST_VCAN_IFACE` is unset or points to a missing, non-CAN, or down interface, running `--ignored` fails explicitly rather than silently passing.

## `autra-vbus-v1` TCP/JSONL Protocol

Every message is a single UTF-8 JSON object terminated by `\n`:

- **Server greeting on connect**:
  ```json
  {"type":"hello","protocol":"autra-vbus-v1","channel":0,"tick_ms":10,"ecu_epoch_ms":0}
  ```
- **Client -> Server CAN / CAN FD frame (Rx into virtual ECU)**:
  ```json
  {"type":"frame","channel":0,"can_id":"0x120","extended":false,"fd":false,"brs":false,"data":"11223344"}
  ```
- **Server -> Client CAN / CAN FD frame (Tx emitted by virtual ECU)**:
  ```json
  {"type":"frame","direction":"tx","timestamp_ms":420,"channel":0,"can_id":801,"extended":false,"fd":false,"brs":false,"dlc":8,"data":"8002000000000000"}
  ```
- **Control commands**: `{"type":"ping"}` -> `pong`, `{"type":"status"}` -> `status`, and `{"type":"mode","channel":0,"mode":"BUS_OFF"|"STARTED"|"STOPPED"|"OFFLINE"}` -> `ack`.

## Python (`python-can` / `pytest`) Example

```python
from autosar_tooling.virtual_bus import AutraTcpBus, CanMessage

with AutraTcpBus(host="127.0.0.1", port=19520) as bus:
    bus.send(CanMessage(arbitration_id=0x120, data=bytes([0x11, 0x22, 0x33, 0x44])))
    reply = bus.recv(timeout=1.0)
    print(reply)

    # Multi-frame ISO-TP UDS request/response
    uds_rsp = bus.send_uds_isotp(0x700, 0x708, bytes([0x22, 0xF1, 0x86]))
    print(uds_rsp.hex())
```
