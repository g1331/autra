use crate::{
    EXIT_OK, EXIT_RUNTIME_ERROR, EXIT_USAGE_ERROR, EXIT_VALIDATION_ERRORS, args::DbcMode,
    open_project,
};
use autosar_config_core::{
    LocalizedText, NetworkTextEncoding,
    dbc::{
        DbcChannelAdditionRequest, DbcChannelInput, DbcDeltaRequest, DbcFinding, DbcImportSession,
        DbcInspectionReport, DbcProjectCreationRequest, apply_dbc_channel_addition,
        apply_dbc_delta_update, list_workspace_dbc_channels, preview_dbc_channel_addition,
        preview_dbc_delta_update,
    },
};
use serde_json::{Value, json};
use std::{
    io::{self, Write},
    path::Path,
    process::ExitCode,
};

type Failure = (u8, String);

fn runtime(error: impl ToString) -> Failure {
    (EXIT_RUNTIME_ERROR, error.to_string())
}

fn validation(error: LocalizedText) -> Failure {
    let code = match &error {
        LocalizedText::Raw(_) => EXIT_RUNTIME_ERROR,
        LocalizedText::Message(msg) if msg.key.starts_with("backend.arxml.project.") => {
            EXIT_RUNTIME_ERROR
        }
        // Publication may report both the original I/O error and failed cleanup.
        LocalizedText::Messages(messages)
            if messages.contains(&autosar_config_core::product_message!(
                "backend.arxml.project.private_staging_cleanup_failed"
            )) =>
        {
            EXIT_RUNTIME_ERROR
        }
        _ => EXIT_VALIDATION_ERRORS,
    };
    (code, error.to_string())
}

struct Report {
    written: bool,
    blocked: bool,
    stats: Value,
    diagnostics: Vec<DbcFinding>,
    files: Vec<String>,
    manifest: Option<String>,
}

fn print_report(report: &Report) {
    let action = if report.blocked {
        "BLOCKED"
    } else if report.written {
        "WROTE"
    } else {
        "CHECKED"
    };
    let mut stdout = io::stdout().lock();
    let _ = write!(stdout, "DBC {action}:");
    if let Some(stats) = report.stats.as_object() {
        for (key, value) in stats {
            if !value.is_array() && !value.is_null() {
                let _ = write!(
                    stdout,
                    " {key}={}",
                    value
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| value.to_string())
                );
            }
        }
    }
    let _ = writeln!(stdout, " diagnostics={}", report.diagnostics.len());
    if let Some(channels) = report.stats["channels"].as_array() {
        for channel in channels {
            let _ = writeln!(
                stdout,
                "  channel={} encoding={} frames={} signals={}",
                channel["channel"].as_str().unwrap_or_default(),
                channel["encoding"].as_str().unwrap_or_default(),
                channel["frames"],
                channel["signals"]
            );
        }
    }
    if let Some(path) = &report.manifest {
        let _ = writeln!(stdout, "Project: {path}");
    }
    for finding in &report.diagnostics {
        let _ = writeln!(
            io::stderr(),
            "{:?} [{}]: {}",
            finding.severity,
            finding.channel,
            finding.message
        );
    }
    if let Some(impacts) = report.stats["referenceImpacts"].as_array() {
        for impact in impacts {
            if let Some(path) = impact["referencingPath"].as_str() {
                let _ = writeln!(io::stderr(), "Reference: {path}");
            }
        }
    }
}

pub(crate) fn run(
    paths: Vec<String>,
    mode: DbcMode,
    encoding: NetworkTextEncoding,
    json: bool,
) -> ExitCode {
    let (code, payload) = match execute(paths, mode, encoding) {
        Ok(report) => {
            let code = if report.blocked {
                EXIT_VALIDATION_ERRORS
            } else {
                EXIT_OK
            };
            if !json {
                print_report(&report);
                return ExitCode::from(code);
            }
            (
                code,
                json!({
                    "written": report.written,
                    "stats": report.stats,
                    "diagnostics": report.diagnostics,
                    "files": report.files,
                    "project": report.manifest,
                }),
            )
        }
        Err((code, message)) => {
            if !json {
                let _ = writeln!(io::stderr(), "error: {message}");
                return ExitCode::from(code);
            }
            (
                code,
                json!({
                    "written": false, "files": [], "stats": {},
                    "diagnostics": [{"severity": "error", "message": message}],
                }),
            )
        }
    };
    if serde_json::to_writer_pretty(io::stdout().lock(), &payload).is_err() {
        return ExitCode::from(EXIT_RUNTIME_ERROR);
    }
    let _ = writeln!(io::stdout());
    ExitCode::from(code)
}

fn project_name(node: &str) -> String {
    let mut name = String::new();
    if !node.starts_with(|c: char| c.is_ascii_alphabetic()) {
        name.push_str("Ecu_");
    }
    for c in node.chars().take(128 - name.len()) {
        name.push(if c.is_ascii_alphanumeric() { c } else { '_' });
    }
    name
}

fn execute(
    paths: Vec<String>,
    mode: DbcMode,
    encoding: NetworkTextEncoding,
) -> Result<Report, Failure> {
    // Keep symlinks and parent components visible to the core path checks.
    let cwd = std::env::current_dir().map_err(runtime)?;
    let channels: Vec<_> = paths
        .into_iter()
        .map(|path| {
            let path = cwd
                .join(path)
                .into_os_string()
                .into_string()
                .map_err(|_| runtime("DBC path is not valid Unicode"))?;
            Ok(DbcChannelInput {
                path,
                channel_name: String::new(),
            })
        })
        .collect::<Result<_, Failure>>()?;
    match mode {
        DbcMode::Check => {
            let session = DbcImportSession::read(&channels, encoding).map_err(validation)?;
            let report = session.inspect(None).map_err(validation)?;
            Ok(inspection(
                report,
                vec![],
                None,
                session.channel_signal_counts(),
            ))
        }
        DbcMode::Create { out, ecu } => {
            let session = DbcImportSession::read(&channels, encoding).map_err(validation)?;
            let ecu_node = match ecu {
                Some(name) => name,
                None => {
                    // The unfiltered report includes layout conflicts outside a candidate's traffic.
                    let report = session.inspect(None).map_err(validation)?;
                    let mut selected = None;
                    let mut fallback = None;
                    for node in &report.nodes {
                        let candidate = session.inspect(Some(node)).map_err(validation)?;
                        if candidate.can_import && fallback.is_none() {
                            fallback = Some(node.clone());
                        }
                        if candidate.can_import && candidate.rx_signals > 0 {
                            selected = Some(node.clone());
                            break;
                        }
                    }
                    let selected = selected.or(fallback);
                    if selected.is_none() && !report.conflicts.is_empty() {
                        return Ok(inspection(
                            report,
                            vec![],
                            None,
                            session.channel_signal_counts(),
                        ));
                    }
                    selected.ok_or_else(|| {
                        (
                            EXIT_VALIDATION_ERRORS,
                            "no suitable ECU node found for --ecu".into(),
                        )
                    })?
                }
            };
            let request = DbcProjectCreationRequest {
                directory: out,
                name: project_name(&ecu_node),
                ecu_node,
                channels,
                encoding: Some(encoding),
            };
            let (preview, mut workspace) = session.create_project(&request).map_err(validation)?;
            let app = workspace.initialize_application().map_err(runtime)?;
            let manifest = workspace
                .project_manifest_path()
                .map(|p| p.display().to_string());
            Ok(inspection(
                preview.inspection,
                preview
                    .project
                    .files
                    .into_iter()
                    .chain(app.files)
                    .map(|f| f.path)
                    .collect(),
                manifest,
                session.channel_signal_counts(),
            ))
        }
        DbcMode::Sync {
            project,
            channel,
            write,
        } => sync(&project, &channels[0].path, channel, write, encoding),
    }
}

fn inspection(
    report: DbcInspectionReport,
    files: Vec<String>,
    manifest: Option<String>,
    signal_counts: impl Iterator<Item = u32>,
) -> Report {
    let channels: Vec<_> = report
        .channels
        .iter()
        .zip(signal_counts)
        .map(|(c, signal_count)| {
            json!({
                "channel": c.channel_name,
                "encoding": c.detected_encoding,
                "frames": c.total_messages,
                "signals": signal_count,
            })
        })
        .collect();
    Report {
        written: manifest.is_some(),
        blocked: !report.conflicts.is_empty(),
        stats: json!({
            "frames": report.total_messages, "signals": report.total_signals,
            "importedSignalCount": report.imported_signal_count,
            "skippedSignalCount": report.skipped_signal_count,
            "channels": channels, "ecu": report.selected_ecu_node, "nodes": report.nodes,
        }),
        diagnostics: report
            .conflicts
            .into_iter()
            .chain(report.unsupported_items)
            .collect(),
        files,
        manifest,
    }
}

fn sync(
    project: &Path,
    path: &str,
    channel: Option<String>,
    write: bool,
    encoding: NetworkTextEncoding,
) -> Result<Report, Failure> {
    let mut workspace = open_project(project).map_err(runtime)?;
    let channels = list_workspace_dbc_channels(&workspace).map_err(runtime)?;
    let stem = Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    let matches = |name: &str| {
        channels.iter().any(|c| {
            c.channel_name.eq_ignore_ascii_case(name)
                || c.cluster_short_name.eq_ignore_ascii_case(name)
                || c.cluster_path == name
        })
    };
    let target = match channel {
        Some(name) => name.trim().to_owned(),
        None if matches(stem) => stem.to_owned(),
        None if channels.len() == 1 => channels[0].cluster_path.clone(),
        None => {
            return Err((
                EXIT_USAGE_ERROR,
                "specify --channel to select a target".into(),
            ));
        }
    };
    let (stats, diagnostics, files, blocked, written) = if matches(&target) {
        let request = DbcDeltaRequest {
            target_channel: target,
            dbc_path: path.into(),
            ecu_node: None,
            encoding: Some(encoding),
        };
        let p = preview_dbc_delta_update(&workspace, &request).map_err(validation)?;
        let written = write && p.can_apply;
        if written {
            apply_dbc_delta_update(&mut workspace, &request, &p.revision).map_err(runtime)?;
        }
        let blocked = !p.conflicts.is_empty() || p.reference_impacts.iter().any(|i| i.blocking);
        let mut stats = json!(p.stats);
        stats["channel"] = json!(p.target_channel);
        stats["encoding"] = json!(p.detected_encoding);
        stats["referenceImpacts"] = json!(p.reference_impacts);
        (
            stats,
            p.conflicts.into_iter().chain(p.unsupported_items).collect(),
            p.files,
            blocked,
            written,
        )
    } else {
        let request = DbcChannelAdditionRequest {
            channel_name: target,
            dbc_path: path.into(),
            ecu_node: None,
            encoding: Some(encoding),
            fd_enabled: None,
            nominal_bitrate: None,
            data_bitrate: None,
        };
        let p = preview_dbc_channel_addition(&workspace, &request).map_err(validation)?;
        let written = write && p.can_apply;
        if written {
            apply_dbc_channel_addition(&mut workspace, &request, &p.revision).map_err(runtime)?;
        }
        (
            json!({
                "channel": p.channel_name, "encoding": p.detected_encoding,
                "addedMessages": p.rx_frame_count + p.tx_frame_count,
                "addedSignals": p.mapped_signal_count, "newChannel": true,
            }),
            p.findings,
            p.files,
            !p.can_apply,
            written,
        )
    };
    if written {
        workspace.save().map_err(runtime)?;
    }
    Ok(Report {
        written,
        blocked,
        stats,
        diagnostics,
        files: files
            .into_iter()
            .filter(|f| f.changed)
            .map(|f| f.path)
            .collect(),
        manifest: workspace
            .project_manifest_path()
            .map(|p| p.display().to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_publication_and_cleanup_remain_a_runtime_error() {
        let failure = LocalizedText::messages([
            "publish failed".into(),
            autosar_config_core::product_message!(
                "backend.arxml.project.private_staging_cleanup_failed"
            ),
            "cleanup failed".into(),
        ]);
        assert_eq!(validation(failure).0, EXIT_RUNTIME_ERROR);
        let blocked = LocalizedText::messages([
            autosar_config_core::product_message!("backend.dbc.import_blocked_by_conflicts", "count" => 1),
        ]);
        assert_eq!(validation(blocked).0, EXIT_VALIDATION_ERRORS);
    }
}
