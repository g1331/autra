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
  <img src="docs/images/autra-architecture-light.png" width="100%" alt="Autra living layered architecture canvas showing Application SWCs, RTE, Classic AUTOSAR BSW modules, and Virtual Host Runtime with live signal-path highlighting">
</picture>

<br>

**Autra** unifies an original **Classic AUTOSAR R24-11** C99 base software stack with a desktop workbench for visual configuration, `.dbc` / `.arxml` round-tripping, standalone `CMake` project generation, and an in-app **interactive virtual ECU testbench**. Everyday configuration and C99 code generation run completely offline—without official AUTOSAR XSD/MOD archives or a preinstalled compiler.

---

## Why Autra

- **Living Layered Architecture Canvas** — Navigate an interactive `Application SWCs → RTE → BSW → Virtual Host Runtime` stack diagram with live signal-path illumination. Every visual workspace stays two-way synchronized with the underlying standard AUTOSAR ECUC/ARXML model as the single source of truth.
- **DBC Import & Per-Channel Export** — Bridge existing vehicle communication matrices directly into Classic AUTOSAR: import multi-channel `.dbc` files with ECU node selection and conflict inspection, edit visually, and export clean per-channel `.dbc` files back out.
- **8/64-Byte Visual Signal Bit Grid & Git-Style Diff Preview** — Inspect and edit Classical CAN and CAN FD (up to 64 B) layouts inline with real-time overlap/DLC detection, alongside dedicated Diagnostics and Scheduling views. Review a Git-style ARXML diff and semantic summary before writing a single byte to disk.
- **Standalone C99/CMake Delivery & Interactive Virtual ECU Testbench** — Generate self-contained offline `CMakeLists.txt + Ninja + CTest` ECU packages (zero Python required) that preserve user application code under `app/`, then compile and run the virtual ECU (`HostBatchV2`) inside Autra to drive CAN/CAN FD signals and UDS diagnostics live.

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

Build and run the generated C99 + FreeRTOS SC1 virtual ECU directly inside the workbench. Stimulate configured signals with live encoded payload previews, step virtual time, inspect cross-channel gateway forwarding, switch controller modes, and send UDS `0x10` / `0x3E` / `0x22` requests with decoded positive and ISO 14229-1 negative responses.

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
| **Nightly** *(latest preview)* | Windows (`NSIS`), Linux (`AppImage` / `deb`) | Signed in-app OTA (`nightly` channel) | [Download Nightly](https://github.com/g1331/autra/releases/tag/nightly) |
| **Releases** *(stable channel)* | Windows (`NSIS` / `MSI`), Linux (`AppImage` / `deb`) | Signed in-app OTA (`stable` channel) | [View Releases](https://github.com/g1331/autra/releases) |

### 3-Minute End-to-End Loop

1. **Create or Import** — Launch Autra and pick a built-in ECU template, import one or more `.dbc` matrices (selecting your ECU node), or open a multi-file `.arxml` project.
2. **Configure Visually** — Explore the living architecture canvas, adjust CAN/CAN FD signal bit layouts, diagnostics, and OS scheduling inline, and confirm your changes in the Git-style save diff.
3. **Generate & Build** — Deliver a standalone offline `C99 + CMake + Ninja + CTest` ECU project to an external directory; regeneration updates generator-owned files while preserving user code under `app/`.
4. **Run & Diagnose** — Open **Interactive testbench**, build and start the virtual ECU, stimulate CAN/CAN FD signals, observe live bus traces and gateway forwarding, and verify UDS `0x10` / `0x3E` / `0x22` responses.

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

### Verified M1 Scope (Classic AUTOSAR R24-11)

| Domain | Verified Capability |
| --- | --- |
| **Core Stack** | Original C99 Classic AUTOSAR R24-11 runtime: `Os` (customized FreeRTOS SC1 single-core), `Rte` / `SchM`, `Com`, `PduR`, `CanIf`, `CanTp`, `Dcm`, `EcuM`, `BswM`, `Det`, plus host `Can` driver |
| **CAN & CAN FD** | Multi-channel host CAN, mixed 11-bit and 29-bit IDs, Classical CAN and CAN FD data paths (up to 64-byte padding), signed/unsigned 8/16/32-bit Intel & Motorola signal layouts, direct cross-channel `PduR` I-PDU gateway |
| **DBC & ARXML** | Multi-file `.arxml` import, layered base/override/variant configurations, safe byte-preserving save with Git-style diff, `.dbc` multi-channel import (with ECU node selection & conflict checks) and per-channel `.dbc` export |
| **Diagnostics (UDS / DoCAN)** | Bounded physical Classical DoCAN: `0x10` DiagnosticSessionControl, `0x3E` TesterPresent, and `0x22` ReadDataByIdentifier (up to 2 DIDs/request, including built-in `0xF186` and ISO 14229-1 NRCs) |
| **Delivery & Virtual ECU** | Standalone offline `CMakeLists.txt + Ninja + CTest` C99 packages (zero Python required) + in-workbench interactive virtual ECU runtime (`HostBatchV2`) for live CAN stimulus and UDS testing |
| **Workbench UX** | Graphite-cobalt dark & paper-white light themes, independent English / 简体中文 UI localization, centered dual-pane shell, living architecture canvas, and signed dual-channel OTA updates |

### Planned Roadmap (M2)

| Track | Planned Scope *(not yet enabled in M1)* |
| --- | --- |
| **M2-A · Diagnostics & Storage** | Extended UDS services (`0x2E` WriteDataByIdentifier, `0x27` SecurityAccess, `0x31` RoutineControl, `0x19` ReadDTCInformation, `0x14` ClearDiagnosticInformation), `Dem` fault management, and `NvM` / `MemIf` / `Fls` non-volatile persistence |
| **M2-B · Network Management** | Full AUTOSAR bus lifecycle and network management (`CanSM`, `ComM`, `CanNm`) |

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

- **Host target scope**: Current execution targets are controlled Windows and Linux host environments. Real MCU execution, hard real-time guarantees, functional safety certification, and official AUTOSAR conformance certification are **not** provided; host CAN FD verification evidence does not extrapolate to real MCUs or CAN FD diagnostics. Native macOS virtual ECU builds and IPC have not been verified.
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
