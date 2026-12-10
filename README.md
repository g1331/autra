<div align="center">
  <img src="ui/public/logo-app.png" width="112" alt="Autra">
  <h1>Autra</h1>
  <p><strong>Classic AUTOSAR R24-11 base software stack, visual configurator, and interactive virtual ECU workbench.</strong></p>
  <p>
    <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <a href="https://github.com/g1331/autra/releases"><img src="https://img.shields.io/github/v/release/g1331/autra?label=Release&color=2563eb" alt="GitHub Release"></a>
    <a href="https://github.com/g1331/autra/releases/tag/nightly"><img src="https://img.shields.io/badge/Nightly-Windows%20%7C%20Linux-0f766e" alt="Nightly Builds"></a>
    <a href="https://github.com/g1331/autra/actions/workflows/checks.yml?query=branch%3Amaster"><img src="https://github.com/g1331/autra/actions/workflows/checks.yml/badge.svg?branch=master" alt="Development checks on master"></a>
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
  <img src="docs/images/autra-architecture-light.png" width="100%" alt="Autra interactive layered architecture canvas showing Application SWCs, RTE, Classic AUTOSAR BSW modules, and Virtual Host Runtime with live signal-path highlighting">
</picture>

<br>

**Autra** unifies an original **Classic AUTOSAR R24-11** C99 base software stack with a desktop workbench for visual configuration, `.dbc` / `.arxml` round-tripping, standalone `CMake` project generation, and an in-app **interactive virtual ECU testbench**. Everyday configuration and C99 code generation run completely offline—without official AUTOSAR XSD/MOD archives or a preinstalled compiler.

---

## Why Autra

- **Interactive Layered Architecture Canvas** — Navigate an interactive `Application SWCs → RTE → BSW → Virtual Host Runtime` stack diagram with live signal-path illumination. Every visual workspace stays two-way synchronized with the underlying standard AUTOSAR ECUC/ARXML model as the single source of truth.
- **Lossless DBC Delta Diff, Merge & Per-Channel Export** — Import multi-channel `.dbc` matrices with ECU node selection and conflict inspection, review and merge incremental `.dbc` updates losslessly while preserving existing AUTOSAR settings, and export clean per-channel `.dbc` files back out.
- **8/64-Byte Signal Bit Grid, Diagnostics & Step Undo/Redo** — Edit Classical CAN and CAN FD (up to 64 B) layouts inline with real-time overlap/DLC detection, manage DIDs, security access, `Dem` faults, and `NvM` blocks in a 4-tab Diagnostics view, step backward/forward with workspace Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`), and inspect a Git-style ARXML diff before writing to disk.
- **Standalone C99/CMake Delivery & Toolchain Doctor** — Generate self-contained offline `CMakeLists.txt + Ninja + CTest` ECU packages (zero Python required) that preserve user application code under `app/`, and verify your local compiler, Ninja, and C99 smoke-build readiness with the one-click **Toolchain Doctor**.
- **Deterministic Virtual ECU (Host SIL) — Real Runtime, Not a UI Mock**:
  - **Real C99 BSW Stack + Real FreeRTOS SC1 Kernel** — Compiles and executes the actual generated C99 `Com / PduR / LSduR / CanIf / CanTp / CanSM / CanNm / Nm / ComM / Dcm / Dem / NvM / Fee / Fls / Crc` stack and FreeRTOS tasks via `CMake + Ninja`, paired with native execution-stack guard, watermark monitoring, pure C `Unity` unit tests (`just test-c`), and full-tree `clangd` compilation database support.
  - **Millisecond-Deterministic Logical Clock** — Completely decoupled from host OS wall-clock jitter so multi-frame ISO-TP transfers, `S3Server` session timeouts, `0x27` security lockouts/cooldowns, `CanSM` L1/L2 Bus-Off recovery, `CanNm` sleep/wakeup timers, and debounce thresholds reproduce identically across machines and fast-forward multi-second windows in milliseconds.
  - **Strict `SchM` Exclusive-Area Guard & Dual-Bank `Fee → Fls` Persistence** — Detects cross-module calls while holding a lock and re-entrancy hazards directly on the host, while `host-emulated-nv-store` verifies `ShutdownOS -> Dem_Shutdown -> NvM_WriteAll()` warm restarts versus cold power-loss resets over dual-bank `Fee` and async virtual NOR `Fls`.

---

## Feature Gallery

All screenshots below are captured directly from Autra's light and dark themes and adapt automatically to your GitHub color scheme.

### Communication Matrix & 8/64-Byte Signal Bit Grid

Multi-channel Classical CAN and CAN FD (up to 64 B) frame matrix with inline signal editing, 11/29-bit IDs, Intel/Motorola byte-order indicators, empty-tail folding, cross-channel PduR gateway inspection, and per-channel DBC export.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-communication-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-communication-light.png">
  <img src="docs/images/autra-communication-light.png" width="100%" alt="Autra communication matrix showing CAN FD and Classical CAN frames, inline signal editor, and 64-byte signal bit grid">
</picture>

### Interactive Virtual ECU & UDS Diagnostic Testbench

Build and run the generated C99 + FreeRTOS SC1 deterministic virtual ECU directly inside the workbench—executing the real compiled BSW stack under a millisecond-deterministic logical clock with strict `SchM` exclusive-area guards. Stimulate configured signals with live encoded payload previews, step or fast-forward virtual time, inspect cross-channel gateway forwarding, switch controller modes, drive the 5-tab UDS console (`0x10`, `0x3E`, `0x22`, `0x2E`, `0x27`, `0x31`, `0x19`, `0x14`, `0x85`) with ISO 14229-1 8-bit DTC status decoding, and test `host-emulated-nv-store` warm restarts versus cold power-loss resets.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-testbench-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-testbench-light.png">
  <img src="docs/images/autra-testbench-light.png" width="100%" alt="Autra interactive virtual ECU testbench showing running status, CAN signal sliders, encoded payload preview, UDS quick diagnostics, and live bus trace">
</picture>

### Git-Style Save Diff & Semantic Preview

Every save runs through a non-destructive preview dialog with unified and split Git-style ARXML diffs, word-level highlights, a structured business semantic summary, and byte-preserving writes for untouched files.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-diff-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-diff-light.png">
  <img src="docs/images/autra-diff-light.png" width="100%" alt="Autra Git-style save configuration dialog showing unified ARXML diff with inline highlights and semantic summary toggle">
</picture>

---

## Quick Start

### Download Desktop Installers

Prebuilt desktop installers require no Rust, Node, or Python installation (Windows requires WebView2; Linux requires WebKitGTK 4.1, Ayatana AppIndicator, and `libxml2`).

| Channel | Platforms | Updates | Download |
| --- | --- | --- | --- |
| **Nightly** *(latest preview)* | Windows (`NSIS`), Linux (`AppImage` / `deb`) | Versioned releases + signed in-app OTA with progress (`nightly` channel) | [Download Nightly](https://github.com/g1331/autra/releases/tag/nightly) |
| **Releases** *(stable channel)* | Windows (`NSIS` / `MSI`), Linux (`AppImage` / `deb`) | Signed in-app OTA with progress (`stable` channel) | [View Releases](https://github.com/g1331/autra/releases) |

### 3-Minute End-to-End Loop

1. **Create or Import** — Launch Autra and pick a built-in ECU template, import or delta-merge `.dbc` matrices (selecting your ECU node), or open a multi-file `.arxml` project.
2. **Configure Visually** — Explore the interactive architecture canvas, edit CAN/CAN FD signal bit layouts, DID/Security/`Dem`/`NvM` parameters (4-tab Diagnostics view), and OS scheduling inline with `Ctrl+Z` / `Ctrl+Shift+Z` step Undo/Redo, then confirm changes in the Git-style save diff.
3. **Verify Toolchain & Generate** — Run the one-click **Toolchain Doctor** to verify your local compiler, Ninja, and C99 smoke build, then deliver a standalone offline `C99 + CMake + Ninja + CTest` ECU project; regeneration updates generator-owned files while preserving user code under `app/`.
4. **Run Deterministic SIL & Diagnose** — Open **Interactive testbench**, build and start the deterministic virtual ECU, stimulate CAN/CAN FD signals, fast-forward logical time, exercise UDS `0x10`–`0x85` diagnostics, and verify `Dem`/`NvM` warm-restart vs cold-reset persistence.

### Build from Source

Prepare platform prerequisites in the [Environment Setup Guide](docs/development/environment.md) (toolchain versions are documented in [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)), then run:

```sh
# Frontend dependencies & browser UI preview
npm ci --prefix ui
npm run dev --prefix ui

# Full Tauri desktop workbench (dev / release bundle)
npm run tauri --prefix ui -- dev
npm run tauri --prefix ui -- build
```

---

## Capabilities and Boundaries

Autra follows a strict **"what you see is real, verified capability"** policy.

### Verified Scope on `master` (Classic AUTOSAR R24-11)

| Domain | Verified Capability |
| --- | --- |
| **Core Stack (19 BSW/MCAL + RTE)** | Original C99 Classic AUTOSAR R24-11 runtime delivering **19 BSW/MCAL modules + RTE**: `Os` (customized FreeRTOS SC1 single-core with execution-stack guard & watermark monitoring), `BswM`, `Det`, `Dcm`, `Dem`, `NvM`, `Fee` (hardware-independent dual-bank), `Fls` (async virtual NOR), `Crc`, `Com`, `PduR`, `LSduR`, `ComM`, `Nm`, `CanIf`, `CanTp`, `CanSM`, `CanNm`, and `Can`, plus `Ecu_Target` host startup/shutdown substitute and `RTE / SchM` (strict exclusive-area violation guard) |
| **CAN, CAN FD & Network Management** | Multi-channel host CAN, mixed 11-bit and 29-bit IDs, Classical CAN and CAN FD data paths (up to 64-byte padding), signed/unsigned 8/16/32-bit Intel & Motorola signal layouts, direct cross-channel `PduR / LSduR` I-PDU gateway, and `CanSM / CanNm / Nm / ComM` network management with L1/L2 Bus-Off recovery |
| **DBC & ARXML** | Multi-file `.arxml` import, layered base/override/variant configurations, safe byte-preserving save with Git-style diff, lossless DBC Delta Diff & Merge (`#785`) and per-channel `.dbc` export, workspace step Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`) |
| **Diagnostics & Persistence** | Physical Classical DoCAN UDS (`0x10`, `0x3E`, `0x22`, `0x2E`, `0x27`, `0x31`, `0x19`, `0x14`, `0x85`) with ISO 14229-1 NRCs, `Dem` fault management with 8-bit DTC status decoding, `NvM / Fee / Fls / Crc` dual-bank virtual NOR power-cycle persistence (`host-emulated-nv-store` `ShutdownOS -> Dem_Shutdown -> NvM_WriteAll()` warm restarts vs cold resets), 4-tab Diagnostics view & 5-tab Testbench UDS console |
| **Deterministic Virtual ECU (Host SIL) & C Workflow** | Standalone offline `CMakeLists.txt + Ninja + CTest` C99 packages (zero Python required), pure C `Unity` unit test harness (`just test-c`) & full-tree `clangd` compilation database, plus in-workbench deterministic virtual ECU (`HostBatchV2` / `HostBatchV3`): real C99 BSW + FreeRTOS SC1 kernel, millisecond-deterministic logical clock, strict `SchM` exclusive-area violation guard, and power-cycle NV persistence |
| **Workbench UX & Release** | Modern IDE shell with 4-tier Dark & Light themes, global zoom, restrained motion, draggable editor tabs, status-bar notification center, independent English / 简体中文 localization, interactive architecture canvas, one-click Toolchain Doctor (`#786`), versioned Nightly / Stable releases, and signed in-app OTA updater with real-time progress |

### Calibrated Roadmap (M2–M5)

| Milestone | Status | Scope & Direction |
| --- | --- | --- |
| **M2 (`v0.2.0`)** | Completed on `master` *(pending release tag)* | Extended UDS (`0x10` / `0x3E` / `0x22` / `0x2E` / `0x27` / `0x31` / `0x19` / `0x14` / `0x85`), 4-tab Diagnostics view & 5-tab Testbench UDS console, `Dem` DTC decoding; hardware-independent dual-bank `Fee` + async virtual NOR `Fls` + `NvM` / `Crc` persistence and `runtime/mcal/` layering (`#800`); `CanSM` / `CanNm` / `Nm` network management & L1/L2 Bus-Off recovery (`#774`, totaling **19 BSW/MCAL modules + RTE**); lossless DBC delta diff/merge (`#785`), step Undo/Redo, Toolchain Doctor (`#786`), versioned Nightly & real-time OTA progress; modern IDE 4-tier shell, global zoom, restrained motion, tab drag & notification center (`#824`–`#826`, `#853`, `#855`, `#857`); zero `clang-tidy` baseline (`#788`), pure C `Unity` harness & full-tree `clangd` (`#829`–`#831`, `#849`, `#858`) |
| **M3 (`v0.3.0`)** | Planned | **Multi-Task Foundation, Production CAN / Diagnostics Depth & Visual SWC Assembly**: Clear host concurrency/timing hazards (`#349`, `#364`, `#559`, `#473`, `#530`), general multi-task preemptive SC1 OS (`#198`), multi-component/multi-instance event-driven RTE (`#212`), and C partition / single-source-of-truth governance (`#865`, `#868`, `#869`); deep CAN (`#821`: `ComSignalGroup`, `QueuedReceiverComSpec`, `DIRECT/MIXED` Tx, `E2E`, Rx Deadline -> `Dem`, `CanTp` `0x7DF` & `BS > 0`, `CanIf` Range/Mask & CDD pass-through, incremental DBC channel import); production diagnostics & Bootloader handoff (`#871`: `Dem` freeze frames & aging, `0x28`, `0x10 02 / 0x11`, active UDS client); inline SWS requirement accounting (`#868`); visual multi-SWC port wiring & gateway assembly (`#872`) |
| **M4 (`v0.4.0`)** | Planned | **~30 Core MCU Modules — LIN / Watchdog / I/O Stack, Open Virtual Bus, CLI Chain & Bare-Metal SDK Contract**: `LIN + LDF` (`LinIf` / `LinSM` / `LinTrcv` / `Lin`), standard `EcuM`, `WdgM` / `WdgIf`, `CanTrcv`, `IoHwAb`, and `Dio` / `Adc` / `Pwm` / `Wdg` virtual stubs (`#873`); Linux `SocketCAN` & Windows `python-can` real-time virtual bus bridge and lightweight fault switches (`#822`); `autra-cli` headless validation/generation (`#770`), `Config-Only / GenData` (`#771`), optional `app/` SWC unit-test scaffold (`#828`), `ODX-D` export (`#787`), external chip SDK / MCAL import & verification wizard, multi-source ARXML/DBC compatibility regressions (`#64`), and `arm-none-eabi-gcc` + `QEMU Cortex-M` / `Renode` bare-metal CI gate (`#823`) |
| **M5 (`v1.0.0`)** | Planned | **Real Automotive MCU Physical-Layer Sign-Off & GA Release**: Flash projects covering the ~30 core MCU modules onto real automotive MCU dev boards over the M4 bare-metal and external SDK seam for physical CAN / LIN transceiver, hardware Bus-Off recovery, on-chip Data Flash, hardware watchdog reset, sleep/wake-up current, and hard-real-time IRQ sign-off (`#170`, `#200`, `#202`), plus signed Windows / Linux `v1.0.0` GA release (`#67`, `#69`) |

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

### Boundaries & Independence Notice

- **Host deterministic SIL scope**: Current execution targets are controlled Windows and Linux host environments. Host deterministic SIL validates protocol behavior, state machines, and logical timing; it does **not** verify physical MCU electrical characteristics, interrupt latency, hard real-time guarantees, functional safety certification, or official AUTOSAR conformance certification, and host CAN FD verification evidence does not extrapolate to real MCUs or CAN FD diagnostics. Native macOS virtual ECU builds and IPC have not been verified.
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
| [Host Runtime Scope](runtime/README.md) | C99 runtime interfaces, CAN/CAN FD data path, and diagnostic limits |
| [Controlled OS Target](runtime/os/README.md) | Customized FreeRTOS SC1 kernel, patches, and target details |
| [Standards Baseline](docs/standards/README.md) | Fixed R24-11 releases and module requirement index (Chinese) |
| [Environment Setup](docs/development/environment.md) | Local development prerequisites and platform configuration |
| [Testing & Verification](docs/development/testing/README.md) | Test layers, quality gates, native verification, and [coverage](docs/development/testing/coverage.md) |
| [Releasing & OTA](docs/development/releasing.md) | Dual-channel `stable` / `nightly` CI release pipeline and signed OTA |
| [Interface Design](DESIGN.zh-CN.md) | Workbench visual system and component standards (Chinese) |
| [Contributor Guide](CONTRIBUTING.zh-CN.md) | Workflow, versioning, and repository conventions (Chinese) |
| [Official Resources](docs/official/README.md) | Local archive placement for optional official comparison tests |

---

## License

Original source code and documentation are licensed under [Apache-2.0](LICENSE); copyright notices are in [NOTICE](NOTICE). Third-party components retain their respective licenses, and rights holders determine the licenses of user configuration and application code. Generated projects include the project license and notices. See the [Licensing Guide](docs/development/licensing.md) for distribution details.
