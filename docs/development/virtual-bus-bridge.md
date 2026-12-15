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
