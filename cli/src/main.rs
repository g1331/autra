#![cfg_attr(
    not(test),
    deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

mod args;
mod import_dbc;

use args::{Command, ValidateOutputFormat, parse_args, usage_text};
use autosar_config_core::execution::ProcessOwner;
use autosar_config_core::generator::remove_dir_all_best_effort;
use autosar_config_core::integration::build_ecu_project;
use autosar_config_core::integration::external_sdk::{
    ExternalMcalArMinor, ExternalSdkSeamOptions, probe_external_sdk_with_options,
    verify_external_sdk_config_only_build_with_options,
};
use autosar_config_core::integration::testbench::{
    TestbenchBridgeTransport, TestbenchCatalog, TestbenchFreshness, TestbenchTraceFormat,
    VirtualBusBridgeHandle, VirtualEcuBridgeStartRequest, VirtualEcuSession,
    VirtualEcuStartOptions, VirtualEcuTraceReplayRequest, format_hex_lower, plan_build_fingerprint,
    reserve_testbench_work_directory,
};
use autosar_config_core::ldf::{
    LdfImportOptions, apply_ldf_import_to_directory, apply_ldf_import_to_workspace,
    preview_ldf_import, preview_ldf_import_into_workspace,
};
use autosar_config_core::prepared::{
    DeliveryOptions, prepare_ecu_project_for_workspace_with_options,
};
use autosar_config_core::report::{AUTRA_VERSION, ProjectInspectSummary, ValidationReport};
use autosar_config_core::target::{BuildTarget, ExecutionSettings};
use autosar_config_core::{DeliveryMode, Workspace, decode_network_text};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, Instant};

const EXIT_OK: u8 = 0;
const EXIT_VALIDATION_ERRORS: u8 = 1;
const EXIT_USAGE_ERROR: u8 = 2;
const EXIT_RUNTIME_ERROR: u8 = 3;

fn definition_cache_root() -> PathBuf {
    if let Some(dir) = std::env::var_os("AUTOSAR_CONFIG_DIR") {
        let path = PathBuf::from(dir);
        if path.is_absolute() {
            return path.join("definition-catalogs");
        }
    }
    #[cfg(windows)]
    {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            return PathBuf::from(appdata)
                .join("Autra")
                .join("definition-catalogs");
        }
    }
    #[cfg(not(windows))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
            let path = PathBuf::from(xdg);
            if path.is_absolute() {
                return path.join("autra").join("definition-catalogs");
            }
        }
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home)
                .join(".config")
                .join("autra")
                .join("definition-catalogs");
        }
    }
    std::env::temp_dir().join("autra-definition-catalogs")
}

fn open_project(path: &Path) -> Result<Workspace, String> {
    if path.is_file()
        && path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("arxml"))
    {
        return Workspace::open(vec![path.to_path_buf()]).map_err(|err| err.to_string());
    }
    let cache_root = definition_cache_root();
    Workspace::open_project_manifest(path, &cache_root).map_err(|err| err.to_string())
}

fn write_text_report_file(path: &Path, content: &str) -> Result<(), String> {
    if path.as_os_str().is_empty() {
        return Err("report output path must not be empty".to_owned());
    }
    if path.exists() && path.is_dir() {
        return Err(format!(
            "report output path is a directory, not a file: {}",
            path.display()
        ));
    }
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)
            .map_err(|err| format!("failed to create directory {}: {err}", parent.display()))?;
    }
    if let Ok(meta) = fs::symlink_metadata(path)
        && meta.file_type().is_symlink()
    {
        return Err(format!(
            "refusing to write report through symlink: {}",
            path.display()
        ));
    }
    fs::write(path, content.as_bytes())
        .map_err(|err| format!("failed to write report {}: {err}", path.display()))
}

fn render_validate_output(
    report: &ValidationReport,
    format: ValidateOutputFormat,
) -> Result<String, String> {
    match format.as_report_format() {
        Some(report_fmt) => report.render(report_fmt).map_err(|err| err.to_string()),
        None => Ok(report.to_text_summary()),
    }
}

fn run_validate(
    project: &Path,
    format: ValidateOutputFormat,
    report_path: Option<&Path>,
) -> ExitCode {
    let workspace = match open_project(project) {
        Ok(ws) => ws,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: failed to load project: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    if let Some(path) = report_path {
        if let Some(report_fmt) = format.as_report_format() {
            match workspace.export_validation_report(report_fmt, path) {
                Ok(outcome) => {
                    let _ = writeln!(
                        io::stdout(),
                        "Validation {}: errors={}, warnings={}, info={} — wrote {}",
                        if outcome.passed { "PASSED" } else { "FAILED" },
                        outcome.error_count,
                        outcome.warning_count,
                        outcome.info_count,
                        outcome.output_path
                    );
                    return if outcome.passed {
                        ExitCode::from(EXIT_OK)
                    } else {
                        ExitCode::from(EXIT_VALIDATION_ERRORS)
                    };
                }
                Err(err) => {
                    let _ = writeln!(io::stderr(), "error: {err}");
                    return ExitCode::from(EXIT_RUNTIME_ERROR);
                }
            }
        }
        let report = match workspace.validation_report() {
            Ok(report) => report,
            Err(err) => {
                let _ = writeln!(io::stderr(), "error: validation failed: {err}");
                return ExitCode::from(EXIT_RUNTIME_ERROR);
            }
        };
        let rendered = report.to_text_summary();
        if let Err(err) = write_text_report_file(path, &rendered) {
            let _ = writeln!(io::stderr(), "error: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
        let _ = writeln!(
            io::stdout(),
            "Validation {}: errors={}, warnings={}, info={} — wrote {}",
            if report.passed { "PASSED" } else { "FAILED" },
            report.summary.error_count,
            report.summary.warning_count,
            report.summary.info_count,
            path.display()
        );
        return if report.passed {
            ExitCode::from(EXIT_OK)
        } else {
            ExitCode::from(EXIT_VALIDATION_ERRORS)
        };
    }

    let report = match workspace.validation_report() {
        Ok(report) => report,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: validation failed: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    let rendered = match render_validate_output(&report, format) {
        Ok(text) => text,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: failed to render report: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    if let Err(err) = io::stdout().write_all(rendered.as_bytes()) {
        let _ = writeln!(io::stderr(), "error: failed to write stdout: {err}");
        return ExitCode::from(EXIT_RUNTIME_ERROR);
    }

    if report.passed {
        ExitCode::from(EXIT_OK)
    } else {
        ExitCode::from(EXIT_VALIDATION_ERRORS)
    }
}

fn run_generate(
    project: &Path,
    out: &Path,
    mode: Option<DeliveryMode>,
    target: autosar_config_core::target::BuildTarget,
    handoff: bool,
    with_app_tests: bool,
) -> ExitCode {
    let workspace = match open_project(project) {
        Ok(ws) => ws,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: failed to load project: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    let effective_mode = mode.unwrap_or_else(|| workspace.default_delivery_mode());
    if with_app_tests && effective_mode.is_config_only() {
        let _ = writeln!(
            io::stderr(),
            "error: conflicting options: '--with-app-tests' cannot be used with config-only delivery mode (switch to --mode standalone-virtual-ecu)"
        );
        return ExitCode::from(EXIT_USAGE_ERROR);
    }
    let effective_with_app_tests = if mode.is_some_and(DeliveryMode::is_config_only) {
        false
    } else {
        with_app_tests || workspace.default_with_app_tests()
    };

    let plan = match workspace.saved_integration_plan() {
        Ok(plan) => plan,
        Err(diagnostics) => {
            let _ = writeln!(
                io::stderr(),
                "error: integration validation failed with {} diagnostic(s):",
                diagnostics.len()
            );
            for diag in diagnostics {
                let _ = writeln!(io::stderr(), "  [{}] {}", diag.code, diag.message);
            }
            return ExitCode::from(EXIT_VALIDATION_ERRORS);
        }
    };

    let prepared = match prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        target,
        DeliveryOptions {
            delivery_mode: effective_mode,
            handoff,
            with_app_tests: effective_with_app_tests,
        },
    ) {
        Ok(prepared) => prepared,
        Err(diagnostics) => {
            let _ = writeln!(
                io::stderr(),
                "error: ECU generation preparation failed with {} diagnostic(s):",
                diagnostics.len()
            );
            for diag in diagnostics {
                let _ = writeln!(io::stderr(), "  [{}] {}", diag.code, diag.message);
            }
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    match prepared.generate(out) {
        Ok(report) => {
            if effective_mode.is_config_only() {
                let _ = writeln!(
                    io::stdout(),
                    "Generated config-only GenData delivery to {} ({} files)",
                    report.output_directory,
                    report.files.len()
                );
            } else {
                let _ = writeln!(
                    io::stdout(),
                    "Generated standalone ECU delivery ({}) to {} ({} files)",
                    target.spec().id,
                    report.output_directory,
                    report.files.len()
                );
            }
            ExitCode::from(EXIT_OK)
        }
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: generation failed: {err}");
            ExitCode::from(EXIT_RUNTIME_ERROR)
        }
    }
}

fn run_export_dbc(project: &Path, out: &Path) -> ExitCode {
    let workspace = match open_project(project) {
        Ok(ws) => ws,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: failed to load project: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    match workspace.export_dbc_to_directory(out) {
        Ok(report) => {
            let _ = writeln!(
                io::stdout(),
                "Exported {} DBC file(s) to {}:",
                report.files.len(),
                report.directory
            );
            for file in &report.files {
                let _ = writeln!(
                    io::stdout(),
                    "  {} -> {} ({} frames, {} signals)",
                    file.channel_name,
                    file.path,
                    file.frame_count,
                    file.signal_count
                );
            }
            ExitCode::from(EXIT_OK)
        }
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: DBC export failed: {err}");
            ExitCode::from(EXIT_RUNTIME_ERROR)
        }
    }
}

fn run_export_odx(project: &Path, out: &Path) -> ExitCode {
    let workspace = match open_project(project) {
        Ok(ws) => ws,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: failed to load project: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    match workspace.export_odx_d_to_file(out) {
        Ok(outcome) => {
            let _ = writeln!(
                io::stdout(),
                "Exported ODX-D ({}) for {} to {} ({} bytes, {} DIDs, {} DTCs, {} services)",
                autosar_config_core::odx::ODX_MODEL_VERSION,
                outcome.ecu_name,
                outcome.output_path,
                outcome.bytes_written,
                outcome.summary.did_count,
                outcome.summary.dtc_count,
                outcome.summary.service_count
            );
            ExitCode::from(EXIT_OK)
        }
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: ODX-D export failed: {err}");
            ExitCode::from(EXIT_RUNTIME_ERROR)
        }
    }
}

fn format_inspect_text(summary: &ProjectInspectSummary) -> String {
    let mut out = String::new();
    out.push_str(&format!(
        "Project: {} (Autra {}, AUTOSAR {})\n",
        summary.project_name, summary.autra_version, summary.release
    ));
    out.push_str(&format!("Profile: {}\n", summary.profile));
    out.push_str(&format!(
        "Input fingerprint: {}\n",
        summary.input_fingerprint
    ));
    out.push_str(&format!(
        "Rule set: {} v{} (sha256:{})\n",
        summary.rule_set_identity.release,
        summary.rule_set_identity.rules_version,
        summary.rule_set_identity.sha256
    ));
    out.push_str(&format!(
        "Modules ({}): {}\n",
        summary.modules.len(),
        if summary.modules.is_empty() {
            "none".to_owned()
        } else {
            summary.modules.join(", ")
        }
    ));
    out.push_str(&format!(
        "Communication: {} channel(s), {} frame(s), {} signal(s), {} PDU(s)\n",
        summary.communication.channel_count,
        summary.communication.frame_count,
        summary.communication.signal_count,
        summary.communication.pdu_count
    ));
    out.push_str(&format!(
        "ECU Diagnostics: {} Dcm service(s), {} DID(s), {} Dem event(s), {} NvM block(s)\n",
        summary.ecu_diagnostics.dcm_services,
        summary.ecu_diagnostics.dids,
        summary.ecu_diagnostics.dem_events,
        summary.ecu_diagnostics.nvm_blocks
    ));
    out.push_str(&format!(
        "Validation: {} (errors={}, warnings={}, info={}, total={})\n",
        if summary.diagnostics.passed {
            "PASS"
        } else {
            "FAIL"
        },
        summary.diagnostics.error_count,
        summary.diagnostics.warning_count,
        summary.diagnostics.info_count,
        summary.diagnostics.total
    ));
    out.push_str(&format!("Inputs ({}):\n", summary.inputs.len()));
    for input in &summary.inputs {
        out.push_str(&format!(
            "  [{}] {} ({} bytes, sha256:{})\n",
            input.kind.as_str(),
            input.logical_path,
            input.size_bytes,
            input.sha256
        ));
    }
    out
}

fn run_inspect(project: &Path, json: bool) -> ExitCode {
    let workspace = match open_project(project) {
        Ok(ws) => ws,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: failed to load project: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    let summary = match workspace.inspect_summary() {
        Ok(summary) => summary,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: project inspection failed: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    let rendered = if json {
        match summary.to_json_pretty() {
            Ok(text) => text,
            Err(err) => {
                let _ = writeln!(io::stderr(), "error: failed to serialize JSON: {err}");
                return ExitCode::from(EXIT_RUNTIME_ERROR);
            }
        }
    } else {
        format_inspect_text(&summary)
    };

    if let Err(err) = io::stdout().write_all(rendered.as_bytes()) {
        let _ = writeln!(io::stderr(), "error: failed to write stdout: {err}");
        return ExitCode::from(EXIT_RUNTIME_ERROR);
    }
    ExitCode::from(EXIT_OK)
}

struct CliEcuLaunch {
    session: Option<VirtualEcuSession>,
    managed_root: Option<PathBuf>,
}

impl CliEcuLaunch {
    fn take_parts(&mut self) -> Option<(VirtualEcuSession, Option<PathBuf>)> {
        let session = self.session.take()?;
        let root = self.managed_root.take();
        Some((session, root))
    }
}

impl Drop for CliEcuLaunch {
    fn drop(&mut self) {
        if let Some(mut session) = self.session.take() {
            let _ = session.stop();
        }
        if let Some(root) = self.managed_root.take() {
            remove_dir_all_best_effort(&root);
        }
    }
}

fn default_native_target() -> BuildTarget {
    if cfg!(windows) {
        BuildTarget::WindowsX64ControlledV1
    } else {
        BuildTarget::LinuxX64ControlledV1
    }
}

fn launch_cli_virtual_ecu(
    project: &Path,
    binary_override: Option<&Path>,
) -> Result<CliEcuLaunch, String> {
    let workspace = open_project(project)?;
    let plan = workspace.saved_integration_plan().map_err(|diags| {
        let list: Vec<String> = diags
            .into_iter()
            .map(|d| format!("[{}] {}", d.code, d.message))
            .collect();
        format!("integration validation failed:\n  {}", list.join("\n  "))
    })?;
    let target = default_native_target();
    let ws_fp = workspace
        .input_fingerprint()
        .map_err(|err| err.to_string())?;
    let plan_fp = plan_build_fingerprint(plan.description(), &ws_fp, target.spec().id)
        .map_err(|err| err.to_string())?;
    let catalog = TestbenchCatalog::from_plan(plan.description());

    let (binary_path, source_dir, build_dir, managed_root, python_path): (
        PathBuf,
        PathBuf,
        PathBuf,
        Option<PathBuf>,
        Option<PathBuf>,
    ) = if let Some(bin) = binary_override {
        if !bin.is_file() {
            return Err(format!(
                "specified --binary does not exist: {}",
                bin.display()
            ));
        }
        let parent = bin.parent().unwrap_or_else(|| Path::new(".")).to_path_buf();
        (bin.to_path_buf(), parent.clone(), parent, None, None)
    } else {
        let tools = ExecutionSettings::from_environment().map_err(|err| err.to_string())?;
        let root = reserve_testbench_work_directory().map_err(|err| err.to_string())?;
        let src = root.join("source");
        let bld = root.join("build");
        fs::create_dir_all(&src).map_err(|err| err.to_string())?;

        let prepared = prepare_ecu_project_for_workspace_with_options(
            &workspace,
            &plan,
            target,
            DeliveryOptions {
                delivery_mode: DeliveryMode::StandaloneVirtualEcu,
                handoff: false,
                with_app_tests: false,
            },
        )
        .map_err(|diags| {
            let list: Vec<String> = diags
                .into_iter()
                .map(|d| format!("[{}] {}", d.code, d.message))
                .collect();
            format!("ECU generation failed:\n  {}", list.join("\n  "))
        })?;
        prepared.generate(&src).map_err(|err| err.to_string())?;
        let expected = prepare_ecu_project_for_workspace_with_options(
            &workspace,
            &plan,
            target,
            DeliveryOptions {
                delivery_mode: DeliveryMode::StandaloneVirtualEcu,
                handoff: false,
                with_app_tests: false,
            },
        )
        .map_err(|_| "failed to prepare expected file inventory".to_owned())?
        .into_files();

        let owner = ProcessOwner::with_python(&tools.python).map_err(|err| err.to_string())?;
        let build_res = build_ecu_project(&expected, &src, &bld, &tools, &owner);
        let report = match build_res {
            Ok(r) => r,
            Err(err) => {
                remove_dir_all_best_effort(&root);
                return Err(format!("virtual ECU build failed: {err}"));
            }
        };
        (
            PathBuf::from(report.binary_path),
            src,
            bld,
            Some(root),
            Some(tools.python),
        )
    };

    let session = VirtualEcuSession::start_with_options(
        binary_path,
        source_dir,
        build_dir,
        plan_fp,
        catalog,
        python_path.as_deref(),
        VirtualEcuStartOptions::default(),
    )
    .map_err(|err| {
        if let Some(root) = &managed_root {
            remove_dir_all_best_effort(root);
        }
        err.to_string()
    })?;

    Ok(CliEcuLaunch {
        session: Some(session),
        managed_root,
    })
}

fn run_bridge(
    project: &Path,
    transport: TestbenchBridgeTransport,
    endpoint: &str,
    channel_id: u8,
    tick_ms: u32,
    binary: Option<&Path>,
    duration_ms: Option<u64>,
) -> ExitCode {
    let mut launch = match launch_cli_virtual_ecu(project, binary) {
        Ok(l) => l,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };
    let Some((session, managed_root)) = launch.take_parts() else {
        return ExitCode::from(EXIT_RUNTIME_ERROR);
    };
    let req = VirtualEcuBridgeStartRequest {
        transport,
        endpoint: endpoint.to_owned(),
        channel_id,
        tick_ms: Some(tick_ms),
    };
    let mut handle = match VirtualBusBridgeHandle::start_owned(session, &req) {
        Ok(h) => h,
        Err(err) => {
            if let Some(root) = managed_root {
                remove_dir_all_best_effort(&root);
            }
            let _ = writeln!(io::stderr(), "error: failed to start bridge: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    let transport_name = match transport {
        TestbenchBridgeTransport::TcpJsonl => "tcp-jsonl",
        TestbenchBridgeTransport::SocketCan => "socketcan",
    };
    let resolved = handle.endpoint().unwrap_or_else(|| endpoint.to_owned());
    let _ = writeln!(
        io::stdout(),
        "Virtual bus bridge running ({transport_name}) on {resolved} (CAN{channel_id}, tick={tick_ms} ms)"
    );
    let _ = io::stdout().flush();

    let started = Instant::now();
    while handle.is_running() {
        if let Some(limit) = duration_ms
            && started.elapsed() >= Duration::from_millis(limit)
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }

    let final_status = handle.stop();
    if let Some(root) = managed_root {
        remove_dir_all_best_effort(&root);
    }
    let _ = writeln!(
        io::stdout(),
        "Bridge stopped: rx={}, tx={}, dropped={}",
        final_status.rx_frames,
        final_status.tx_frames,
        final_status.dropped_frames
    );
    if let Some(err) = final_status.last_error {
        let _ = writeln!(io::stderr(), "warning: bridge reported error: {err}");
    }
    ExitCode::from(EXIT_OK)
}

struct ReplayOptions<'a> {
    project: &'a Path,
    trace_path: &'a Path,
    format: TestbenchTraceFormat,
    out_path: Option<&'a Path>,
    chunk_ms: Option<u32>,
    max_batch: Option<u16>,
    binary: Option<&'a Path>,
    json: bool,
}

fn run_replay(opts: ReplayOptions<'_>) -> ExitCode {
    let ReplayOptions {
        project,
        trace_path,
        format,
        out_path,
        chunk_ms,
        max_batch,
        binary,
        json,
    } = opts;
    let trace_content = match fs::read_to_string(trace_path) {
        Ok(text) => text,
        Err(err) => {
            let _ = writeln!(
                io::stderr(),
                "error: failed to read trace {}: {err}",
                trace_path.display()
            );
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    let mut launch = match launch_cli_virtual_ecu(project, binary) {
        Ok(l) => l,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    let source_label = trace_path
        .file_name()
        .and_then(|s| s.to_str())
        .map(str::to_owned);
    let req = VirtualEcuTraceReplayRequest {
        content: trace_content,
        source_label,
        format: Some(format),
        chunk_span_ms: chunk_ms,
        max_frames_per_chunk: max_batch,
    };

    let Some(session) = launch.session.as_mut() else {
        return ExitCode::from(EXIT_RUNTIME_ERROR);
    };
    let (_turn, output) = match session.replay_trace(&req, TestbenchFreshness::Fresh, None) {
        Ok(res) => res,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: trace replay failed: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    if let Some(path) = out_path {
        let mut lines = String::new();
        for rec in &output.tx_records {
            let row = serde_json::json!({
                "timestamp_ms": rec.epoch,
                "channel": rec.channel,
                "can_id": rec.id,
                "extended": rec.extended,
                "fd": rec.fd,
                "direction": "tx",
                "dlc": rec.data.len(),
                "data": format_hex_lower(&rec.data),
            });
            lines.push_str(&row.to_string());
            lines.push('\n');
        }
        if let Err(err) = write_text_report_file(path, &lines) {
            let _ = writeln!(io::stderr(), "error: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    }

    if json {
        match serde_json::to_string_pretty(&output.summary) {
            Ok(rendered) => {
                let _ = writeln!(io::stdout(), "{rendered}");
            }
            Err(err) => {
                let _ = writeln!(io::stderr(), "error: failed to serialize summary: {err}");
                return ExitCode::from(EXIT_RUNTIME_ERROR);
            }
        }
    } else {
        let s = &output.summary;
        let _ = writeln!(
            io::stdout(),
            "Replayed {} ({}): {}/{} Rx frames across {} segment(s), duration {} ms, {} Tx frame(s) captured (muted={}, rejected={})",
            s.source_label,
            s.format,
            s.dispatched_frames,
            s.total_frames,
            s.segments_executed,
            s.duration_ms,
            s.tx_frames,
            s.muted_frames,
            s.rejected_frames
        );
    }
    ExitCode::from(EXIT_OK)
}

fn run_sdk_check(
    project: &Path,
    sdk_dir: Option<&Path>,
    external_mcal_ar_minor: Option<ExternalMcalArMinor>,
    json: bool,
    verify_build: bool,
) -> ExitCode {
    let workspace = match open_project(project) {
        Ok(ws) => ws,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: failed to load project: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    let resolved_sdk_dir = match sdk_dir {
        Some(path) => path.to_path_buf(),
        None => match workspace.default_external_sdk() {
            Some(binding) => {
                let candidate = PathBuf::from(binding.path.trim());
                if candidate.is_absolute() {
                    candidate
                } else if let Some(root) = workspace.project_root() {
                    root.join(candidate)
                } else {
                    candidate
                }
            }
            None => {
                let _ = writeln!(
                    io::stderr(),
                    "error: missing required --sdk-dir <path> (and project manifest has no delivery.externalSdk.path)"
                );
                return ExitCode::from(EXIT_USAGE_ERROR);
            }
        },
    };

    let plan = match workspace.saved_integration_plan() {
        Ok(plan) => plan,
        Err(diagnostics) => {
            let _ = writeln!(
                io::stderr(),
                "error: integration validation failed with {} diagnostic(s):",
                diagnostics.len()
            );
            for diag in &diagnostics {
                let _ = writeln!(io::stderr(), "  [{}] {}", diag.code, diag.message);
            }
            return ExitCode::from(EXIT_VALIDATION_ERRORS);
        }
    };

    let target = if cfg!(windows) {
        BuildTarget::WindowsX64ControlledV1
    } else {
        BuildTarget::LinuxX64ControlledV1
    };
    let settings_opt = ExecutionSettings::from_environment().ok();
    let seam_options = ExternalSdkSeamOptions {
        external_mcal_ar_minor,
    };

    let report = match probe_external_sdk_with_options(
        &plan,
        &resolved_sdk_dir,
        settings_opt.as_ref(),
        seam_options,
    ) {
        Ok(report) => report,
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: failed to probe external SDK: {err}");
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };

    let build_report = if verify_build {
        let Some(settings) = settings_opt.as_ref() else {
            let _ = writeln!(
                io::stderr(),
                "error: host CMake/C compiler toolchain not found for --verify-build"
            );
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        };
        let owner = match ProcessOwner::with_python(&settings.python) {
            Ok(owner) => owner,
            Err(err) => {
                let _ = writeln!(
                    io::stderr(),
                    "error: failed to start process supervisor: {err}"
                );
                return ExitCode::from(EXIT_RUNTIME_ERROR);
            }
        };
        match verify_external_sdk_config_only_build_with_options(
            &workspace,
            &plan,
            target,
            &resolved_sdk_dir,
            settings,
            &owner,
            seam_options,
        ) {
            Ok(build) => Some(build),
            Err(err) => {
                let _ = writeln!(
                    io::stderr(),
                    "error: Config-Only external SDK verification failed to execute: {err}"
                );
                return ExitCode::from(EXIT_RUNTIME_ERROR);
            }
        }
    } else {
        None
    };

    let passed = report.ready_for_config_only_build
        && build_report.as_ref().is_none_or(|build| build.passed);

    if json {
        let rendered = if let Some(build) = &build_report {
            serde_json::to_string_pretty(&serde_json::json!({
                "probe": report,
                "build": build,
            }))
        } else {
            serde_json::to_string_pretty(&report)
        };
        match rendered {
            Ok(text) => {
                let _ = writeln!(io::stdout(), "{text}");
            }
            Err(err) => {
                let _ = writeln!(io::stderr(), "error: failed to serialize report: {err}");
                return ExitCode::from(EXIT_RUNTIME_ERROR);
            }
        }
    } else {
        let _ = writeln!(io::stdout(), "External SDK: {}", report.sdk_root);
        let _ = writeln!(
            io::stdout(),
            "Readiness: {} (scanned {} entries, skipped {} symlinks{})",
            if report.ready_for_config_only_build {
                "READY"
            } else {
                "INCOMPLETE"
            },
            report.scanned_entries,
            report.skipped_symlinks,
            if report.truncated { ", truncated" } else { "" }
        );
        let _ = writeln!(
            io::stdout(),
            "Enabled modules: {}",
            report.enabled_modules.join(", ")
        );
        if let Some(override_rel) = external_mcal_ar_minor {
            let _ = writeln!(
                io::stdout(),
                "AUTOSAR release: {} (explicit override)",
                override_rel.release_label()
            );
        } else if let Some(detected) = &report.detected_autosar_release {
            let _ = writeln!(io::stdout(), "AUTOSAR release: {detected} (auto-detected)");
        } else {
            let _ = writeln!(io::stdout(), "AUTOSAR release: 4.10 (default)");
        }
        if let Some(diag) = &report.autosar_release_diagnostic {
            let _ = writeln!(io::stdout(), "AUTOSAR release issue: {diag}");
        }
        for item in &report.required_headers {
            let status = if item.found { "FOUND" } else { "MISSING" };
            let detail = if item.relative_paths.is_empty() {
                "-".to_owned()
            } else {
                item.relative_paths.join(", ")
            };
            let _ = writeln!(
                io::stdout(),
                "  [required] {:<18} {:<7} ({}) {}",
                item.header,
                status,
                item.module,
                detail
            );
        }
        let found_optional: Vec<&str> = report
            .optional_headers
            .iter()
            .filter(|item| item.found)
            .map(|item| item.header.as_str())
            .collect();
        let _ = writeln!(
            io::stdout(),
            "Optional MCAL/platform headers found: {}",
            if found_optional.is_empty() {
                "(none)".to_owned()
            } else {
                found_optional.join(", ")
            }
        );
        let _ = writeln!(
            io::stdout(),
            "Startup files: {}",
            if report.startup_files.is_empty() {
                "(none)".to_owned()
            } else {
                report.startup_files.join(", ")
            }
        );
        let _ = writeln!(
            io::stdout(),
            "Linker scripts: {}",
            if report.linker_scripts.is_empty() {
                "(none)".to_owned()
            } else {
                report.linker_scripts.join(", ")
            }
        );
        let _ = writeln!(
            io::stdout(),
            "CMake entrypoints: {}",
            if report.cmake_files.is_empty() {
                "(none)".to_owned()
            } else {
                report.cmake_files.join(", ")
            }
        );
        for tool in &report.toolchains {
            let _ = writeln!(
                io::stdout(),
                "Toolchain {:<18}: {}",
                tool.name,
                tool.path.as_deref().unwrap_or("not installed")
            );
        }
        if let Some(build) = &build_report {
            let _ = writeln!(
                io::stdout(),
                "Config-Only CMake seam build: {} ({} unit(s), {} ms) — {}",
                if build.passed { "PASSED" } else { "FAILED" },
                build.compiled_units,
                build.duration_ms,
                build.summary
            );
        }
        let _ = writeln!(io::stdout(), "Boundary: {}", report.boundary_notice);
    }

    if passed {
        ExitCode::from(EXIT_OK)
    } else {
        ExitCode::from(EXIT_VALIDATION_ERRORS)
    }
}

fn run_import_ldf(
    ldf: &Path,
    project: Option<&Path>,
    out: Option<&Path>,
    check: bool,
    write: bool,
    json: bool,
) -> ExitCode {
    let bytes = match fs::read(ldf) {
        Ok(bytes) => bytes,
        Err(err) => {
            let _ = writeln!(
                io::stderr(),
                "error: failed to read LDF {}: {err}",
                ldf.display()
            );
            return ExitCode::from(EXIT_RUNTIME_ERROR);
        }
    };
    let source = decode_network_text(&bytes);
    let should_write = !check && (write || out.is_some());
    let options = LdfImportOptions::default();

    let preview = if let Some(proj_path) = project {
        let workspace = match open_project(proj_path) {
            Ok(ws) => ws,
            Err(err) => {
                let _ = writeln!(io::stderr(), "error: failed to load project: {err}");
                return ExitCode::from(EXIT_RUNTIME_ERROR);
            }
        };
        if should_write {
            apply_ldf_import_to_workspace(&workspace, &source, options)
        } else {
            preview_ldf_import_into_workspace(&workspace, &source, options)
        }
    } else if let Some(dir) = out.filter(|_| should_write) {
        apply_ldf_import_to_directory(&source, &options, dir)
    } else {
        preview_ldf_import(&source, &options)
    };

    let preview = match preview {
        Ok(p) => p,
        Err(diag) => {
            if json {
                if let Ok(rendered) = serde_json::to_string_pretty(&diag) {
                    let _ = writeln!(io::stdout(), "{rendered}");
                }
            } else {
                let _ = writeln!(
                    io::stderr(),
                    "error [{}] line {}: {}",
                    diag.code,
                    diag.line,
                    diag.message
                );
            }
            return ExitCode::from(if diag.code == "LDF_IO_ERROR" {
                EXIT_RUNTIME_ERROR
            } else {
                EXIT_VALIDATION_ERRORS
            });
        }
    };

    if json {
        let payload = serde_json::json!({
            "written": should_write,
            "stats": preview.stats,
            "diagnostics": preview.diagnostics,
            "files": preview.files,
        });
        match serde_json::to_string_pretty(&payload) {
            Ok(text) => {
                let _ = writeln!(io::stdout(), "{text}");
            }
            Err(err) => {
                let _ = writeln!(io::stderr(), "error: failed to render JSON: {err}");
                return ExitCode::from(EXIT_RUNTIME_ERROR);
            }
        }
    } else {
        let mode = if should_write { "WROTE" } else { "CHECKED" };
        let _ = writeln!(
            io::stdout(),
            "LDF {mode}: channel={} protocol={} speed={}bps master={} slaves={} frames={} signals={} schedules={} warnings={}",
            preview.stats.channel_name,
            preview.stats.protocol_version,
            preview.stats.speed_bps,
            preview.stats.master_node,
            preview.stats.slave_count,
            preview.stats.frame_count,
            preview.stats.signal_count,
            preview.stats.schedule_table_count,
            preview.stats.warning_count
        );
        for diag in &preview.diagnostics {
            let _ = writeln!(
                io::stdout(),
                "  [{:?}] {} line {}: {}",
                diag.severity,
                diag.code,
                diag.line,
                diag.message
            );
        }
        for file in &preview.files {
            let _ = writeln!(
                io::stdout(),
                "  file: {} (created={}, changed={})",
                file.path,
                file.before.is_none(),
                file.changed
            );
        }
    }
    ExitCode::from(EXIT_OK)
}

fn main() -> ExitCode {
    let raw_args: Vec<String> = std::env::args().skip(1).collect();
    match parse_args(&raw_args) {
        Ok(Command::Help(topic)) => {
            let _ = io::stdout().write_all(usage_text(topic).as_bytes());
            ExitCode::from(EXIT_OK)
        }
        Ok(Command::Version) => {
            let _ = writeln!(io::stdout(), "autra {}", AUTRA_VERSION);
            ExitCode::from(EXIT_OK)
        }
        Ok(Command::Validate {
            project,
            format,
            report,
        }) => run_validate(&project, format, report.as_deref()),
        Ok(Command::Generate {
            project,
            out,
            mode,
            target,
            handoff,
            with_app_tests,
        }) => run_generate(&project, &out, mode, target, handoff, with_app_tests),
        Ok(Command::ExportDbc { project, out }) => run_export_dbc(&project, &out),
        Ok(Command::ExportOdx { project, out }) => run_export_odx(&project, &out),
        Ok(Command::Inspect { project, json }) => run_inspect(&project, json),
        Ok(Command::Bridge {
            project,
            transport,
            endpoint,
            channel_id,
            tick_ms,
            binary,
            duration_ms,
        }) => run_bridge(
            &project,
            transport,
            &endpoint,
            channel_id,
            tick_ms,
            binary.as_deref(),
            duration_ms,
        ),
        Ok(Command::Replay {
            project,
            trace,
            format,
            out,
            chunk_ms,
            max_batch,
            binary,
            json,
        }) => run_replay(ReplayOptions {
            project: &project,
            trace_path: &trace,
            format,
            out_path: out.as_deref(),
            chunk_ms,
            max_batch,
            binary: binary.as_deref(),
            json,
        }),
        Ok(Command::SdkCheck {
            project,
            sdk_dir,
            external_mcal_ar_minor,
            json,
            verify_build,
        }) => run_sdk_check(
            &project,
            sdk_dir.as_deref(),
            external_mcal_ar_minor,
            json,
            verify_build,
        ),
        Ok(Command::ImportDbc {
            paths,
            mode,
            encoding,
            json,
        }) => import_dbc::run(paths, mode, encoding, json),
        Ok(Command::ImportLdf {
            ldf,
            project,
            out,
            check,
            write,
            json,
        }) => run_import_ldf(&ldf, project.as_deref(), out.as_deref(), check, write, json),
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: {err}");
            let _ = writeln!(io::stderr(), "Run `autra --help` for usage.");
            ExitCode::from(EXIT_USAGE_ERROR)
        }
    }
}
