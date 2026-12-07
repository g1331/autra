<div align="center">
  <img src="ui/public/logo-app.png" width="112" alt="Autsaro automotive icon">
  <h1>Autsaro</h1>
  <p>A configuration and code-generation workbench for AUTOSAR Classic</p>
  <p><sub>Prototype stage — not production-ready.</sub></p>
  <p>
    <a href="https://github.com/g1331/autsaro/actions/workflows/checks.yml?query=branch%3Amaster"><img src="https://github.com/g1331/autsaro/actions/workflows/checks.yml/badge.svg?branch=master" alt="Development checks on master"></a>
    <a href="https://g1331.github.io/autsaro/coverage/c/"><img src="https://g1331.github.io/autsaro/coverage/c-lines.svg" alt="C line coverage"></a>
    <a href="https://g1331.github.io/autsaro/coverage/c/"><img src="https://g1331.github.io/autsaro/coverage/c-branches.svg" alt="C branch coverage"></a>
    <a href="https://g1331.github.io/autsaro/coverage/rust/"><img src="https://g1331.github.io/autsaro/coverage/rust-core.svg" alt="Rust core line coverage"></a>
    <a href="https://g1331.github.io/autsaro/coverage/ui/"><img src="https://g1331.github.io/autsaro/coverage/ui-lines.svg" alt="UI line coverage"></a>
    <a href="https://g1331.github.io/autsaro/coverage/python/"><img src="https://g1331.github.io/autsaro/coverage/python.svg" alt="Python statement and branch coverage"></a>
  </p>
</div>

[简体中文](README.zh-CN.md) · **English**

[Features](#features) · [Supported capabilities](#supported-capabilities) · [Workflow](#workflow) · [Development](#local-development) · [Verification](#quality-checks) · [Documentation](#documentation) · [License](#license)

Autsaro creates ECU projects from built-in templates or imports multiple ARXML files. In a single workspace, you can edit configuration, inspect references, preview changes before saving, and generate a standalone C99 source project. The current AUTOSAR Classic release is R24-11.

Everyday configuration and source generation work offline without official XSD/MOD archives or a compiler. Native preflight, builds, and host-behavior verification require the toolchain for the selected target.

## Features

<h3><img src="docs/images/icon-configuration.svg" width="22" alt=""> Configuration editing and reference inspection</h3>

The project tree groups objects by module with monochrome technical icons and error, warning, and modified marks. When no specific container is selected, the workspace opens on the **Signal Path** schematic (`Com → PduR → CanIf → Can` plus diagnostic/system modules) and the **CAN Frame Matrix** for direct navigation. Inside a container, edit parameters inline with All / Changed / Issues filters, apply a cell with Enter, or review structured pending changes together. The inspector shows parameter metadata and references; context menus add allowed children, rename, or remove instances.

<a href="docs/images/workbench-configuration.png"><img src="docs/images/workbench-configuration.png" width="980" alt="CAN configuration workspace: project tree on the left, frame and signal tables in the center, and property and reference inspectors on the right"></a>

Multi-component applications use the same tree and inspector to edit event periods, component-instance references, and connector batches. Preview application initialization before creating each component's source; subsequent generation snapshots user source without overwriting the live files.

<a href="docs/images/workbench-component-editing-zh.png"><img src="docs/images/workbench-component-editing-zh.png" width="980" alt="Multi-component project with a saved timing event, a long object identity, and its period in the property inspector"></a>

<table>
  <tr>
    <td width="50%" valign="top">
      <h3><img src="docs/images/icon-files.svg" width="22" alt=""> Multi-file projects</h3>
      <p>Organize application, BSW, ECUC, and system descriptions in one project and inspect each file's source role.</p>
      <a href="docs/images/workbench-files.png"><img src="docs/images/workbench-files.png" width="480" alt="Standard-input view showing seven ARXML files and their source roles"></a>
    </td>
    <td width="50%" valign="top">
      <h3><img src="docs/images/icon-validation.svg" width="22" alt=""> Validation and issue navigation</h3>
      <p>Structure, definition, and generation findings share one problems table that you can sort and filter by severity, module, and text. Locating a problem focuses its parameter cell, and a rejected change lists severity, code, message, object path, and source file.</p>
      <a href="docs/images/workbench-validation.png"><img src="docs/images/workbench-validation.png" width="480" alt="Problems tool window showing validation scopes, a multiplicity error, and navigation to the actual source"></a>
    </td>
  </tr>
</table>

The screenshots show the Chinese interface.

## Supported capabilities

| Area | Support |
| --- | --- |
| Projects and ARXML | Multi-file import, cross-file references, built-in templates, project-member management, layered base/override/variant configurations with semantic diffs, and safe saving |
| Configuration editing | Object tree, field and reference inspection, batch changes, instance-structure editing, CAN channel/FD/signal-layout editing, and variant selection |
| CAN communication | Host multi-channel CAN, mixed 11/29-bit IDs, Classical and CAN FD data paths (up to 64-byte padding), signed/unsigned 8/16/32-bit Intel/Motorola signal layouts, and direct cross-channel I-PDU gateways through Com, PduR, CanIf, CanTp, and Can |
| Host diagnostics | Bounded physical Classical DoCAN: session control (0x10), TesterPresent (0x3E), and ReadDataByIdentifier (0x22, at most two DIDs per request), responding on the admitting physical connection |
| Source delivery | BSW, OS, RTE/application interfaces, configuration, and standalone `CMakeLists.txt + Ninja + ctest` packages (zero Python required) |

### AUTOSAR module coverage

<a href="https://g1331.github.io/autsaro/architecture.svg"><img src="https://g1331.github.io/autsaro/architecture.svg" width="980" alt="AUTOSAR layered view: the delivered CAN stack with a ring per module showing the verified share of its R24-11 requirements, host substitutes, and modules not provided yet"></a>

Each ring spans every item of the module's R24-11 SWS: verified, known gaps, not yet reviewed, and the rest outside the supported configuration. The diagram is drawn from the requirement accounting after each change on master; it is not a conformance claim. See the [product roadmap](docs/architecture/roadmap.md) for current scope and future milestones.

See the [runtime support scope](runtime/README.md) for diagnostic, host CAN FD data-path, and multi-channel limits. Unsupported configuration is retained as read-only or limits the corresponding operations. Saving and generation have separate checks.

Current execution targets are controlled Windows/Linux host environments. Real MCU operation, hard real-time guarantees, functional safety, and official conformance certification are not provided; host CAN FD verification evidence does not extrapolate to real MCUs or CAN FD diagnostics. Native macOS builds and IPC have not been verified; a native virtual ECU is not provided on macOS. The workbench verifies a built ECU with fixed host checks but cannot yet run it interactively ([#65](https://github.com/g1331/autsaro/issues/65)).

## Workflow

1. From the welcome window, create a project from a built-in template, reopen a recent project, or import an ECU's ARXML files via the file queue.
2. Navigate modules through the signal path and CAN frame matrix or the project tree, inspect parameters and references, and review the full impact of batch changes before applying.
3. Review and confirm file differences before saving. Previewing does not write to disk. Reimport source files if they have been modified externally.
4. Choose a directory outside the project for source delivery. Configure the target toolchain when you need a build or host verification. Keep build and source directories separate.

Projects and deliveries in unsupported formats or profiles are refused when opened and left unchanged; create the project again and import its ARXML files.

Unmodified source files retain their original bytes. Regeneration refreshes generator-owned directories while preserving user files under `app/`, keeps backups on atomic swap, and refuses unrelated directories. Application and source changes invalidate existing preflight, generation confirmation, and downstream results.

## Appearance and interface language

The workbench uses a graphite-cobalt dark theme and a crisp light theme in an Islands layout. Under **Settings → Appearance**, choose both the theme (**Follow system**, **Light**, or **Dark**) and interface language (**Follow system**, **简体中文**, or **English**). Selections preview immediately and persist after saving; closing without saving restores the previous choice. Follow-system mode uses Simplified Chinese in a Chinese-language environment and English otherwise.

Localization covers the interface, operation feedback, and the application's own errors, validation explanations, and remedies. AUTOSAR identifiers, user object names, paths, ARXML, generated source, and raw external-tool logs remain unchanged. Switching language does not change the project, field drafts, or validation/generation results. Operating-system file-dialog controls use the system language.

The complete [Chinese README](README.zh-CN.md) remains available. Linked technical documents retain their original language.

<a href="docs/images/workbench-language-en.png"><img src="docs/images/workbench-language-en.png" width="980" alt="English language settings in the browser preview, showing independent theme and language preferences"></a>

## Local development

Development is led by the maintainers. Unsolicited external pull requests are not accepted; maintainers and invited collaborators use the PR workflow. Bug reports and feature requests are welcome through Issues. Report security vulnerabilities as described in [SECURITY.md](SECURITY.md).

With Node and npm installed, install frontend dependencies and start the development server from the repository root. Version requirements are in the [contributor guide](CONTRIBUTING.zh-CN.md).

~~~sh
npm ci --prefix ui
npm run dev --prefix ui
~~~

The browser supports interface and frontend-logic development; complete file operations and IPC require the desktop application. For Rust-core and desktop development, prepare the [platform dependencies and local configuration](docs/development/environment.md), then run `npm run tauri --prefix ui -- dev`.

`.node-version` and `.python-version` provide default version selections. Supported ranges are declared in [ui/package.json](ui/package.json) and [pyproject.toml](pyproject.toml); rustup reads [rust-toolchain.toml](rust-toolchain.toml). Cargo, npm, and uv lockfiles pin dependencies. Normal development and strict native acceptance have separately documented version requirements. Official XSD/MOD archives and samples are needed only for the corresponding resource tests, not for the UI, built-in configuration tests, or everyday use.

## Quality checks

~~~sh
npm run test --prefix ui
npm run build --prefix ui
uv run --locked python -B -m unittest discover -s tests/python
cargo test --locked -p autosar-config-core
~~~

These commands run the underlying tools directly and preserve their diagnostics and exit statuses on failure. Run `uv sync --locked` before using the Python tooling. Incremental formatting checks use `autosar_tooling quality --base <baseline-commit>`; without an explicit baseline, local checks inspect pending changes relative to HEAD. `quality` also rejects development plan numbers in repository paths and text; decision records, the roadmap and vendored upstream content are exempt.

Basic tests, official comparisons, native execution, and GUI/package acceptance are separate layers; see the [testing guide](docs/development/testing/README.md). Complete resource and native checks use `uv run --locked python -m autosar_tooling verify --scope all --base <baseline-commit>`. Missing or unexecuted layers are not reported as passed.

The coverage badges link to the latest published Linux reports from master. C line and branch coverage counts instrumented project code in `runtime/{bsw,ecu,host,os}/{src,include}` and generated C, excluding upstream FreeRTOS, application sources, and test fixtures. The Rust and UI badges show line coverage for `core/` and `ui/src/` respectively. The Python badge combines statement and branch coverage for `tools/python/src/`. See the [coverage guide](docs/development/testing/coverage.md) for the test suites and measurement details.

## Build and distribution

On a native host with the platform dependencies installed, run:

```sh
npm run tauri --prefix ui -- build
```

Artifacts are written under `target/release/bundle/`. Windows is configured for NSIS and MSI (dual-channel `stable` releases publish NSIS + MSI and `nightly` publishes NSIS), Linux for deb/AppImage, and macOS for app/dmg; native macOS verification and notarization are not complete. Dual-channel GitHub Releases (`stable` / `nightly`) and signed in-app OTA updates are managed by `.github/workflows/release.yml`; see the [releasing guide](docs/development/releasing.md).

The installed application does not require Rust, Node, npm, or uv. Windows requires WebView2; Linux requires WebKitGTK 4.1, Ayatana AppIndicator, and libxml2. Packages do not include official specification archives or compilers. ECU builds and host verification require the corresponding toolchain separately.

## Project layout

| Path | Responsibility |
| --- | --- |
| `core/` | Rust configuration model, ARXML parsing, code generation, and host verification |
| `src-tauri/` | Tauri desktop backend |
| `ui/` | React/TypeScript configuration interface |
| `runtime/` | C99 host runtime delivered with generated projects |
| `scripts/` | Official-resource collection |
| `tools/python/src/` | Development quality checks, MISRA C analysis, and process supervision |
| `tests/` | Python tests and isolated desktop scenarios |
| `docs/` | Specification-resource entrypoints and technical documentation |

## Documentation

| Document | Purpose |
| --- | --- |
| [Contributor guide](CONTRIBUTING.zh-CN.md) | Development and contribution workflow (Chinese) |
| [Environment setup](docs/development/environment.md) | Zero-env-var local setup and optional capabilities |
| [Testing guide](docs/development/testing/README.md) | Local checks, test layers, and CI |
| [Host runtime](runtime/README.md) | Runtime interfaces, communication, and diagnostic scope |
| [Controlled OS target](runtime/os/README.md) | Kernel, patches, toolchains, and platform scope |
| [Specification resources](docs/official/README.md) | Local archive locations and distribution restrictions |
| [Architecture](docs/architecture/README.md) and [ADRs](docs/adr/) | Current architecture, ownership invariants, and key decisions (Chinese) |
| [Standards baseline](docs/standards/README.md) | Fixed releases and module obligation index (Chinese) |
| [Roadmap](docs/architecture/roadmap.md) | Direction and future milestones (Chinese); tasks live in GitHub Issues |
| [Interface design](DESIGN.zh-CN.md) | Visual and component standards (Chinese) |

## License

Original source and documentation are licensed under [Apache-2.0](LICENSE); copyright notices are in [NOTICE](NOTICE). Third-party components retain their respective licenses. Rights holders determine the licenses of user configuration and application code. Generated projects include the project license and notices. See the [licensing guide](docs/development/licensing.md) for distribution requirements and scope.
