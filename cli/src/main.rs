#![cfg_attr(
    not(test),
    deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

mod args;

use args::{Command, ValidateOutputFormat, parse_args, usage_text};
use autosar_config_core::prepared::{
    DeliveryOptions, prepare_ecu_project_for_workspace_with_options,
};
use autosar_config_core::report::{AUTRA_VERSION, ProjectInspectSummary, ValidationReport};
use autosar_config_core::{DeliveryMode, Workspace};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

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
        Err(err) => {
            let _ = writeln!(io::stderr(), "error: {err}");
            let _ = writeln!(io::stderr(), "Run `autra --help` for usage.");
            ExitCode::from(EXIT_USAGE_ERROR)
        }
    }
}
