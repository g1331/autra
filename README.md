<div align="center">
  <img src="ui/public/logo-app.png" width="112" alt="Autra">
  <h1>Autra</h1>
  <p><strong>Classic AUTOSAR R24-11 base software stack (38 BSW/MCAL modules + RTE), visual configurator, headless CLI, and interactive virtual ECU workbench.</strong></p>
  <p>
    <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <a href="https://github.com/g1331/autra/releases"><img src="https://img.shields.io/github/v/release/g1331/autra?label=Release&color=2563eb" alt="GitHub Release"></a>
    <a href="https://github.com/g1331/autra/releases"><img src="https://img.shields.io/badge/Nightly-Windows%20%7C%20Linux-0f766e" alt="Nightly Builds"></a>
    <a href="https://github.com/g1331/autra/actions/workflows/checks.yml?query=branch%3Amaster"><img src="https://github.com/g1331/autra/actions/workflows/checks.yml/badge.svg?branch=master" alt="Development checks on master"></a>
    <a href="https://g1331.github.io/autra/footprint/"><img src="https://g1331.github.io/autra/footprint/badge-s32k144.svg" alt="S32K144 stack Flash and static SRAM footprint"></a>
    <img src="https://img.shields.io/badge/Classic%20AUTOSAR-R24--11-334155" alt="Classic AUTOSAR R24-11">
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-475569" alt="License Apache-2.0"></a>
  </p>
  <p>
    <a href="#why-autra">Why Autra</a> ·
    <a href="#feature-gallery">Gallery</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#capabilities-and-boundaries">Capabilities</a> ·
    <a href="#documentation">Documentation</a> ·
    <a href="#license">License</a>
  </p>
</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-architecture-light.png">
  <img src="docs/images/autra-architecture-light.png" width="100%" alt="Autra in Modern with the project tree collapsed and all five Classic AUTOSAR layers visible">
</picture>

<br>

**Autra** unifies an original **Classic AUTOSAR R24-11** C99 base software stack (**38 BSW/MCAL modules + RTE**) with a desktop workbench and the `autra` headless CLI for visual configuration, `.dbc` / `.ldf` / `.arxml` round-tripping, standalone or Config-Only `CMake` project generation, and an in-app **interactive virtual ECU testbench** with an open virtual bus bridge. Everyday configuration and C99 code generation run completely offline—without official AUTOSAR XSD/MOD archives or a preinstalled compiler.

---

## Why Autra

- **Interactive 38-Module Layered Architecture Canvas, Day-0 Onboarding & Visual Multi-SWC Assembly** — Start in seconds with a one-click ready-to-run Demo ECU or streamlined 2-step project wizard. Navigate the full `Application SWCs → RTE → BSW → MCAL → Virtual Host Runtime` stack (including `E2E`, `FiM`, and `Xcp`) with live signal, LIN, storage, watchdog, and I/O path illumination, jump straight from smart Problems diagnostics to any module, and wire multi-SWC / multi-instance ports, master-detail Tasks/Events with Runnable round-trip, and cross-channel gateways visually—all backed two-way by standard AUTOSAR ECUC/ARXML as the single source of truth.
- **Full CAN / CAN FD, LIN + LDF & End-to-End Protection (`E2E`)** — Import and delta-merge multi-channel `.dbc` matrices losslessly with ECU node selection, per-channel export, and automatic encoding detection (`GB18030` / `Windows-1252` / UTF-8) for legacy `.dbc` and `.ldf` files; inspect and edit LIN channels, frames, and schedule tables alongside `LinIf / LinSM / LinTrcv / Lin`, and protect `Com` payloads with the standalone `E2E` library (`P01` / `P02` / `P05` + `E2E_SM`).
- **8/64-Byte Signal Bit Grid, Diagnostics (`Dem`/`FiM`), Calibration (`Xcp` + A2L) & Virtual-Scroll Diff** — Edit Classical CAN and CAN FD (up to 64 B) layouts inline with real-time overlap/DLC detection; manage DIDs, security access, `Dem` freeze frames (`0x19 04`) & aging, `FiM` function inhibition coupled with `Dem`, `0x28` CommunicationControl, `0x10 02 / 0x11` programming-session handoff, `Xcp` on CAN calibration + A2L export, `NvM` blocks, and `ODX-D` export; inspect large files in the virtual-scroll code/ARXML viewer, step with `Ctrl+Z` / `Ctrl+Shift+Z`, and review collapsed Git-style ARXML diffs before writing to disk.
- **Headless `autra` CLI, Config-Only Seam & Standardized Allman C99 Codegen** — Run `autra` (distributed in `autra-cli` archives) in CI for headless validation, inspection, DBC/LDF import (`import-dbc`, `import-ldf`), DBC/ODX-D export (`export-dbc`, `export-odx`), HTML/JSON/SARIF reports, and `autra sdk-check`; deliver standardized AUTRA-banner, 120-column Allman C99 standalone offline `CMakeLists.txt + Ninja + CTest` packages (including generated A2L calibration files when `Xcp` is configured, while preserving `app/` and optional `app/` SWC unit-test scaffolds) or `Config-Only / GenData` (`autra_gendata.cmake`) alongside external vendor chip SDKs, backed by `arm-none-eabi-gcc` bare-metal budget & `QEMU Cortex-M` interrupt-preemption CI gates.
- **Deterministic Virtual ECU (Host SIL) & Open Virtual Bus Bridge — Real Runtime, Not a UI Mock**:
  - **Real 38-Module C99 Stack + Multi-Task Preemptive FreeRTOS SC1 Kernel** — Compiles and executes the actual generated C99 runtime (`Os`, `EcuM`, `BswM`, `Det`, `WdgM`, `WdgIf`, `FiM`, `Dcm`, `Dem`, `Xcp`, `NvM`, `MemIf`, `Fee`, `MemAcc`, `Fls`, `Crc`, `E2E`, `Com`, `PduR`, `LSduR`, `ComM`, `Nm`, `CanIf`, `CanTp`, `CanSM`, `CanNm`, `CanTrcv`, `LinIf`, `LinSM`, `LinTrcv`, `IoHwAb`, `Can`, `Lin`, `Dio`, `Adc`, `Gpt`, `Pwm`, `Wdg`, plus `RTE / SchM`) via `CMake + Ninja`, with Category 1/2 ISRs, multiple hardware/software counters, execution-stack guards, pure C `Unity` tests (`just test-c`), and `clangd` compilation databases.
  - **Millisecond-Deterministic Logical Clock & Real-Time Streaming Bridge** — Decouples deterministic SIL runs from host wall-clock jitter so ISO-TP, `S3Server`, `0x27` lockouts, `CanSM` L1/L2 Bus-Off recovery, `CanNm` timers, `WdgM` supervision, and `Dem` debounce reproduce identically across machines; optionally bridge live frames via Linux `SocketCAN` or Windows `python-can` with fault switches and `.asc` / JSONL log replay.
  - **Strict `SchM` Exclusive-Area Guard & 5-Layer `NvM → MemIf → Fee → MemAcc → Fls + Crc` Persistence** — Catches lock-ordering and re-entrancy hazards directly on the host while verifying warm restarts (`ShutdownOS -> Dem_Shutdown -> NvM_WriteAll()`) versus cold power-loss resets over dual-bank `Fee` and async virtual NOR `Fls`.

---

## Feature Gallery

Modern is the default of five built-in presets. The workbench follows the system color scheme by default. These 1440 × 900 Chromium captures use sample project data and switch between Modern Light and Dark with your GitHub theme.

### 38-Module Layered Architecture Canvas

The architecture canvas opens with the project tree collapsed so you can see all five Classic AUTOSAR R24-11 layers at once, from application SWCs down to the virtual host runtime, including the RTE and BSW scheduler, BSW stack and MCAL drivers. Hover over a module to highlight its connections. The 38 BSW/MCAL modules are grouped by function across System (`Os`, `EcuM`, `BswM`, `Det`, `Dem`, `FiM`, `Xcp`, `WdgM`, `WdgIf`), Memory (`NvM`, `MemIf`, `Fee`, `MemAcc`, `Crc`), Communication & Diagnostics (`Com`, `E2E`, `Dcm`, `PduR`, `LSduR`, `ComM`, `Nm`, `CanSM`, `CanNm`, `CanTp`, `CanIf`, `CanTrcv`, `LinSM`, `LinIf`, `LinTrcv`), I/O (`IoHwAb`, alongside an application-owned `CDD` placeholder outside the 38 delivered BSW/MCAL modules), and MCAL drivers (`Wdg`, `Gpt`, `Fls`, `Can`, `Lin`, `Dio`, `Adc`, `Pwm`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-architecture-light.png">
  <img src="docs/images/autra-architecture-light.png" width="100%" alt="Application SWCs, RTE, BSW, MCAL and the virtual host runtime on the VehicleEcu canvas">
</picture>

### Communication Matrix & 8/64-Byte Signal Bit Grid

Configure multiple Classical CAN, CAN FD and LIN channels, inspect cross-channel `PduR` routes, merge DBC changes losslessly and export a DBC per channel. Select an RX or TX frame to edit signals inline, check 11/29-bit CAN IDs and Intel/Motorola byte order, or configure `ComSignalGroup` and deadline monitoring. The 64-byte CAN FD grid shows all 512 bits at once. Select a byte to map `b7` through `b0` to absolute bit positions, or fold unused trailing bytes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-communication-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-communication-light.png">
  <img src="docs/images/autra-communication-light.png" width="100%" alt="RX and TX frames beside the 64-byte CAN FD grid and the b7 to b0 ruler for byte 0">
</picture>

### Interactive Virtual ECU & UDS Diagnostic Testbench

Build and run a C99 + FreeRTOS SC1 virtual ECU in the workbench. The compiled BSW/MCAL stack runs on a deterministic millisecond clock with `SchM` exclusive-area guards and task stack monitoring. A green dot on the left rail shows when the ECU is running. Stimulate CAN/LIN signals, preview encoded payloads, step or fast-forward virtual time, inspect cross-channel gateway traffic and bridge to external buses via `SocketCAN` or `python-can`. Pin a reference frame and select a current frame. The two cursors snap to discrete bus events and show the signed time difference (±Δt). Use the five-tab UDS console (`0x10`–`0x85`, including `0x28`, `0x19 04` freeze frames and `0x10 02 / 0x11`) and compare virtual NOR persistence after a warm restart or a simulated power loss.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-testbench-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-testbench-light.png">
  <img src="docs/images/autra-testbench-light.png" width="100%" alt="Running virtual ECU with a pinned reference frame, selected current frame and signed time difference">
</picture>

### Source Delivery & Git-Style Diff

Preview each ECU handoff before writing files. Switch between tree and list views to review added (`A`), modified (`M`), deleted (`D`) and preserved (`P`) files. Browse full source with virtual scrolling or compare unified and split diffs with red deletions, green additions, inline word highlights and collapsible unchanged context. Before saving configuration, review a separate non-destructive Git-style ARXML diff and a summary of what changed in the ECU configuration. Untouched files remain byte-for-byte identical.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-diff-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-diff-light.png">
  <img src="docs/images/autra-diff-light.png" width="100%" alt="Export preview with A, M, D and P file markers and a unified Com_PBcfg.c diff">
</picture>

---

## Quick Start

### Download Desktop Installers & `autra` CLI

Prebuilt desktop installers and `autra-cli` archives require no Rust, Node, or Python installation (Windows desktop requires WebView2; Linux desktop requires WebKitGTK 4.1, Ayatana AppIndicator, and `libxml2`).

| Channel | Platforms | Updates | Download |
| --- | --- | --- | --- |
| **Nightly** *(latest preview)* | Windows (`NSIS`), Linux (`AppImage` / `deb`), `autra-cli` archives | Versioned releases + signed in-app OTA with progress (`nightly` channel) | [Download Nightly](https://github.com/g1331/autra/releases) |
| **Releases** *(stable channel)* | Windows (`NSIS` / `MSI`), Linux (`AppImage` / `deb`), `autra-cli` archives | Signed in-app OTA with progress (`stable` channel) | [View Releases](https://github.com/g1331/autra/releases) |

### 3-Minute End-to-End Loop

1. **Create or Import** — Launch Autra and open the one-click ready-to-run Demo ECU, step through the 2-step project wizard, import or delta-merge `.dbc` / `.ldf` files (with automatic legacy encoding detection), or open a multi-file `.arxml` project (or validate headlessly in CI with `autra validate`).
2. **Configure Visually** — Navigate the 38-module architecture canvas (including `E2E`, `FiM`, and `Xcp`), wire multi-SWC ports and master-detail Runnable schedules, edit CAN/CAN FD/LIN matrices and diagnostics inline with `Ctrl+Z` / `Ctrl+Shift+Z` Undo/Redo, and confirm changes in the collapsed Git-style save diff.
3. **Verify Toolchain & Generate** — Run **Toolchain Doctor** (or `autra sdk-check` for external vendor SDKs), then deliver a standalone offline `C99 + CMake + Ninja + CTest` package or `Config-Only / GenData` output while preserving user code under `app/`.
4. **Run Deterministic SIL & Diagnose** — Open **Interactive testbench**, build and start the deterministic virtual ECU, stimulate CAN/LIN signals, optionally connect `SocketCAN` / `python-can`, exercise UDS `0x10`–`0x85` diagnostics, and verify 5-layer NV persistence across warm restarts and cold resets.

### Build from Source

Prepare platform prerequisites in the [Environment Setup Guide](docs/development/environment.md) (toolchain versions are documented in [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)), then install frontend dependencies once:

```sh
npm ci --prefix ui
```

- **Browser UI preview (frontend only)** — starts Vite on `http://127.0.0.1:1420` (`strictPort: true`):

  ```sh
  npm run dev --prefix ui
  ```

- **Full Tauri desktop workbench (dev / release bundle)** — `src-tauri/tauri.conf.json` runs `beforeDevCommand` (`npm --prefix ../ui run dev`) and binds the same fixed port `1420` (`strictPort: true`). Stop any running `npm run dev --prefix ui` preview before starting Tauri dev (`npm run tauri --prefix ui -- dev` or `cargo tauri dev`), or Vite will fail with a port conflict:

  ```sh
  npm run tauri --prefix ui -- dev
  npm run tauri --prefix ui -- build
  ```

- **Headless CLI** (binary name: `autra`; Cargo package: `autra-cli`):

  ```sh
  cargo run --locked -p autra-cli -- --version
  ```

---

## Capabilities and Boundaries

Autra follows a strict **"what you see is real, verified capability"** policy.

### Verified Scope (`v0.5.0` Baseline + `v0.6.0` Core on `master` · Classic AUTOSAR R24-11)

| Domain | Verified Capability |
| --- | --- |
| **Core Stack (38 BSW/MCAL + RTE)** | Original C99 Classic AUTOSAR R24-11 runtime delivering **38 BSW/MCAL modules + RTE**: System Services (`Os` multi-task preemptive SC1 FreeRTOS kernel with ISR1/2, counters, alarms, schedule tables & stack guard, `EcuM`, `BswM`, `Det`, `WdgM`, `WdgIf`, `FiM`); Diagnostics & Calibration (`Dcm`, `Dem`, `Xcp` on CAN + A2L export); 5-Layer Memory & Libraries (`NvM`, `MemIf`, `Fee`, `MemAcc`, `Fls`, `Crc`, `E2E` `P01`/`P02`/`P05` + `E2E_SM`); Communication & CAN (`Com`, `PduR`, `LSduR`, `ComM`, `Nm`, `CanIf`, `CanTp`, `CanSM`, `CanNm`, `CanTrcv`, `Can`); LIN (`LinIf`, `LinSM`, `LinTrcv`, `Lin`); I/O & Peripheral MCAL (`IoHwAb`, `Dio`, `Adc`, `Gpt` with `Os` hardware counter binding, `Pwm`, `Wdg`); plus multi-SWC / multi-instance event-driven `RTE / SchM` |
| **CAN / CAN FD, LIN, `E2E` & Network Management** | Multi-channel Classical CAN & CAN FD (up to 64 B, `ComSignalGroup`, `BOOLEAN`/`FLOAT32`/`UINT8_N`, `QueuedReceiverComSpec`, `DIRECT/MIXED` Tx, `MDT`, Rx Deadline → `Dem`, standalone `E2E` `P01`/`P02`/`P05` + `E2E_SM` delegating `Com` protection, `CanIf` Tx buffer / Range-Mask filter / CDD pass-through, `CanTp` `0x7DF` & `BS > 0`, cross-channel `PduR / LSduR` gateway), `CanSM` L1/L2 Bus-Off recovery, `CanNm / Nm / ComM / CanTrcv`, `LinIf / LinSM / LinTrcv / Lin` with `.ldf` import & schedule-table workbench, plus clean-room companion **OSEK Direct NM 2.5.3 (`OsekNm` / ISO 17356-5)** C99 runtime, `/AUTOSAR_Autra/EcucDefs/OsekNm` companion schema, per-channel dual-BusNm (`CanNm + OsekNm`) coexistence via R24-11 `NmGenericBusNmConfig`, Network Management panel configurator, and companion architecture canvas card (tracked independently outside the 123 R24-11 SWS modules) |
| **DBC, LDF, ARXML & Visual Assembly** | Multi-file `.arxml` import, layered base/override/variant configurations, safe byte-preserving save with collapsed Git-style diff & virtual-scroll preview, lossless `.dbc` delta diff/merge & per-channel export, `.ldf` import with automatic `GB18030` / `Windows-1252` / UTF-8 encoding detection, master-detail Tasks/Events & visual multi-SWC port assembly with Runnable round-trip, gateway mapping, and workspace step Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`) |
| **Diagnostics, `FiM`, `Xcp` & 5-Layer Persistence** | Physical & functional DoCAN UDS (`0x10`, `0x11`, `0x14`, `0x19` incl. `0x19 04` freeze frames, `0x22`, `0x27`, `0x28`, `0x2E`, `0x31`, `0x3E`, `0x85`) with ISO 14229-1 NRCs, active UDS Client, `Dem` DTC decoding & aging, `FiM` function inhibition coupled with `Dem` & RTE, `Xcp` on CAN allowlisted calibration with A2L export, `ODX-D` export, and 5-layer `NvM → MemIf → Fee → MemAcc → Fls + Crc` power-cycle persistence (warm restart vs cold reset) |
| **Deterministic SIL, Open Virtual Bus & Bare-Metal Gate** | In-workbench deterministic virtual ECU (real C99 stack + FreeRTOS SC1 kernel, millisecond logical clock, strict `SchM` guard), real-time Linux `SocketCAN` / Windows `python-can` virtual bus bridge with fault switches & `.asc`/JSONL replay, standardized AUTRA C header banners & 120-column Allman C99 formatting, pure C `Unity` tests (`just test-c`), plus `arm-none-eabi-gcc` Cortex-M RAM/Flash budget & `QEMU Cortex-M` interrupt-preemption CI gates |
| **Headless `autra` CLI, SDK Seam & Workbench UX** | `autra` headless CLI (`validate`, `inspect`, `generate`, `export-dbc`, `export-odx`, `import-dbc`, `import-ldf`, `sdk-check`, HTML/JSON/SARIF reports), standalone offline `CMake + Ninja + CTest` or `Config-Only / GenData` (`autra_gendata.cmake`) delivery with optional `app/` SWC test scaffold, external chip SDK / MCAL import & verification wizard, Day-0 one-click Demo ECU & 2-step project wizard, sticky-scroll object tree, smart Problems routing, 4-tier Dark & Light IDE shell, global zoom, draggable tabs, notification center, English / 简体中文 localization, Toolchain Doctor, and signed in-app OTA |

### Calibrated Roadmap (M1–M5)

| Milestone | Status | Scope & Direction |
| --- | --- | --- |
| **M1 (`v0.1.0`)** | Released | Unified configurator, dual-channel CAN/CAN FD & DBC round-trip, initial 10 BSW modules, single-core FreeRTOS SC1, interactive virtual ECU testbench, `.autra` project format, and dual-channel OTA |
| **M2 (`v0.2.0`)** | Released | Extended UDS (`0x10`–`0x85`), `Dem` DTC decoding, dual-bank `Fee` + virtual NOR `Fls` + `NvM`/`Crc`, `CanSM`/`CanNm`/`Nm` & L1/L2 Bus-Off recovery (**19 BSW/MCAL + RTE**), lossless DBC delta merge, Undo/Redo, Toolchain Doctor, 4-tier IDE shell, and zero `clang-tidy` baseline |
| **M3 + M4 (`v0.4.0`)** | Released | **Mainline Core Complete (35 BSW/MCAL + RTE)**: Multi-task preemptive SC1 OS (ISR1/2, counters, alarms, schedule tables), multi-SWC/multi-instance event-driven RTE & visual port/gateway assembly; production CAN & UDS depth (`ComSignalGroup`, `QueuedReceiverComSpec`, `DIRECT/MIXED`, Rx Deadline → `Dem`, `CanTp` `0x7DF`/`BS > 0`, `CanIf` Range/Mask & CDD, `Dem` freeze frames & aging, `0x28`, `0x10 02 / 0x11`, active UDS Client, `ODX-D`); `LIN + LDF` (`LinIf`/`LinSM`/`LinTrcv`/`Lin`), standard `EcuM`, `WdgM`/`WdgIf`/`Wdg`, `CanTrcv`, `Gpt`, `IoHwAb`/`Dio`/`Adc`/`Pwm`, and 5-layer storage (`NvM → MemIf → Fee → MemAcc → Fls + Crc`); open virtual bus bridge (`SocketCAN` / `python-can`); `autra` headless CLI, `Config-Only / GenData` & external chip SDK seam, `app/` SWC test scaffold, and `arm-none-eabi-gcc` + `QEMU Cortex-M` bare-metal CI gates |
| **`v0.5.0`** | Released | **38-Module Expansion, Day-0 Onboarding & Full-Workbench UI Polish**: Adds standalone `E2E` (`P01`/`P02`/`P05` + `E2E_SM`), `FiM` function inhibition with `Dem` & RTE, and `Xcp` on CAN + A2L export (**38 BSW/MCAL + RTE**); delivers one-click ready-to-run Demo ECU, 2-step project wizard, virtual-scroll code/ARXML preview & collapsed Git diff, refined IDE shell (sticky-scroll tree, clean bottom drawer, zero redundant accent bars), DBC/LDF encoding auto-detection, smart Problems routing & Runnable round-trip, and standardized AUTRA C header banners & 120-column Allman C99 formatting |
| **`v0.6.0`** | Core Landed on `master` | **Companion Protocol Stack & Dual-BusNm Coexistence**: Delivers clean-room companion **OSEK Direct NM 2.5.3 (`OsekNm` / ISO 17356-5)** C99 runtime, `/AUTOSAR_Autra/EcucDefs/OsekNm` companion schema, per-channel dual-BusNm (`CanNm + OsekNm`) coexistence via R24-11 `NmGenericBusNmConfig`, Network Management panel configurator, and companion architecture canvas card (tracked independently outside the 123 R24-11 SWS modules; R24-11 delivered scope remains **38 / 123 BSW/MCAL + RTE**) |
| **`v0.7.0`** | Planned | **Standalone Pure-C99 AUTOSAR OS Kernel**: Introduces a platform-independent pure C99 static AUTOSAR OS kernel paired with a thin two-level port layer (`Processor` / `Mcu`), smoothly replacing the customized FreeRTOS kernel and host simulation layer while sharing one core state machine across host and MCU targets |
| **`v0.8.0`** | In Progress | **Workbench User-Workflow UX Overhaul**: Moves beyond raw ARXML table wrappers toward task-oriented orchestration across core configuration modules—delivering one-click DBC project blueprints, 1-hop focused SWC topology with constrained atomic Rx-signal-to-SWC chain wiring, inline signal decoding in virtual ECU history traces, and global IDE keyboard shortcuts |
| **M5 (`v1.0.0`)** | Planned | **Real Automotive MCU Physical-Layer Sign-Off & GA Release**: Flash projects covering the 38-module core stack onto real automotive MCU dev boards over the `v0.4.0` / `v0.5.0` bare-metal and external SDK seam for physical CAN / LIN transceiver, hardware Bus-Off recovery, on-chip Data Flash, hardware watchdog reset, sleep/wake-up current, and hard-real-time IRQ sign-off, plus signed Windows / Linux `v1.0.0` GA distribution |

### Requirement Accounting & Live Coverage

<p>
  <a href="https://g1331.github.io/autra/coverage/c/"><img src="https://g1331.github.io/autra/coverage/c-lines.svg" alt="C line coverage"></a>
  <a href="https://g1331.github.io/autra/coverage/c/"><img src="https://g1331.github.io/autra/coverage/c-branches.svg" alt="C branch coverage"></a>
  <a href="https://g1331.github.io/autra/coverage/rust/"><img src="https://g1331.github.io/autra/coverage/rust-core.svg" alt="Rust core line coverage"></a>
  <a href="https://g1331.github.io/autra/coverage/ui/"><img src="https://g1331.github.io/autra/coverage/ui-lines.svg" alt="UI line coverage"></a>
  <a href="https://g1331.github.io/autra/coverage/python/"><img src="https://g1331.github.io/autra/coverage/python.svg" alt="Python statement and branch coverage"></a>
</p>

<a href="https://g1331.github.io/autra/architecture.svg"><img src="https://g1331.github.io/autra/architecture.svg" width="100%" alt="AUTOSAR R24-11 layered requirement accounting per module"></a>

Each ring summarizes every item in the module's R24-11 SWS (verified, known gaps, not yet reviewed, and outside supported configuration). It is generated from repository requirement accounting on `master` and is **not** a conformance claim.

For the full 123-module Classic AUTOSAR R24-11 BSW/MCAL classification (**38 delivered** on `master`, **7 core planned** around `v1.0.0`, **51 `v1.x+` extensions** — including CAN XL, standard bit/memory libraries, on-demand MBD math libraries, and deferred ISO 15118 charging — and **27 out-of-scope / vendor-boundary** modules; companion `OsekNm` is tracked independently outside the 123 R24-11 SWS modules), see the [full R24-11 SWS matrix](https://g1331.github.io/autra/architecture-full.svg) and [Roadmap](docs/architecture/roadmap.md).

### Boundaries & Independence Notice

- **Host SIL & software-emulation scope**: Current execution targets are controlled Windows and Linux host environments plus `arm-none-eabi-gcc` / `QEMU Cortex-M` software bare-metal gates. Host deterministic SIL, open virtual bus bridges, and QEMU runs validate protocol behavior, state machines, logical timing, and Cortex-M interrupt preemption; they do **not** replace physical MCU electrical sign-off, on-chip flash RWW stalls, hardware watchdog resets, sleep/wake-up current, functional safety certification, or official AUTOSAR conformance certification. Native macOS virtual ECU builds and IPC have not been verified.
- **No bundled controlled archives or compilers**: Autra does **not** distribute official AUTOSAR XSD/MOD controlled archives or host C compilers. Everyday configuration, editing, and C99 source generation run offline without them; compiling and running virtual ECUs requires a user-supplied host toolchain (`CMake`, `Ninja`, and a C compiler).
- **Trademarks**: Autra is an independent open-source project and does not use official AUTOSAR trademarks.
- **Contributions**: Development is maintainer-led and unsolicited external pull requests are not accepted; bug reports and feature requests are welcome via GitHub Issues. Report security vulnerabilities via [SECURITY.md](SECURITY.md).

---

## Documentation

| Document | Description |
| --- | --- |
| [Product Baseline](PRODUCT.zh-CN.md) | Stable product facts, principles, and boundaries (Chinese) |
| [Architecture Overview](docs/architecture/README.md) & [ADRs](docs/adr/) | System architecture, ownership invariants, and design decisions (Chinese) |
| [Roadmap](docs/architecture/roadmap.md) | Product milestones and technical direction (Chinese) |
| [Host Runtime Scope](runtime/README.md) | C99 runtime interfaces, CAN/CAN FD/LIN data paths, and diagnostic limits |
| [Controlled OS Target](runtime/os/README.md) | Customized FreeRTOS SC1 kernel, patches, and target details |
| [Standards Baseline](docs/standards/README.md) | Fixed R24-11 releases and module requirement index (Chinese) |
| [Environment Setup](docs/development/environment.md) | Local development prerequisites and platform configuration |
| [Testing & Verification](docs/development/testing/README.md) | Test layers, quality gates, native verification, and [coverage](docs/development/testing/coverage.md) |
| [Releasing & OTA](docs/development/releasing.md) | Dual-channel `stable` / `nightly` CI release pipeline and signed OTA |
| [Migration & Compatibility](docs/development/migration-and-compatibility.md) | Pre-upgrade backup checklist, project format compatibility, rejection troubleshooting, and delivery mode switching (Chinese) |
| [External Chip SDK & Config-Only Seam](docs/development/external-sdk-and-config-only-seam.md) | Apache-2.0 stack + external vendor SDK isolation, `autra_gendata.cmake` seam, `autra sdk-check`, and verification boundaries (Chinese) |
| [Interface Design](DESIGN.zh-CN.md) | Workbench visual system and component standards (Chinese) |
| [Contributor Guide](CONTRIBUTING.zh-CN.md) | Workflow, versioning, and repository conventions (Chinese) |
| [Official Resources](docs/official/README.md) | Local archive placement for optional official comparison tests |

---

## License

Original source code and documentation are licensed under [Apache-2.0](LICENSE); copyright notices are in [NOTICE](NOTICE). Third-party components retain their respective licenses, and rights holders determine the licenses of user configuration and application code. Generated projects include the project license and notices. See the [Licensing Guide](docs/development/licensing.md) for distribution details.
