use super::{ReportDiagnostic, ReportGateVerdict, ValidationReport};
use crate::model::Severity;
use crate::project_model::{ValidationScope, ValidationStatus};
use std::collections::BTreeMap;
use std::fmt::Write as _;

pub(crate) fn escape_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            other => out.push(other),
        }
    }
    out
}

fn scope_display(scope: ValidationScope) -> &'static str {
    match scope {
        ValidationScope::SourceSafety => "Source Safety",
        ValidationScope::Schema => "ARXML Schema",
        ValidationScope::Definition => "ECUC Definition",
        ValidationScope::TargetGeneration => "Target Generation",
    }
}

fn status_display(status: ValidationStatus) -> (&'static str, &'static str) {
    match status {
        ValidationStatus::Passed => ("PASSED", "badge-pass"),
        ValidationStatus::Failed => ("FAILED", "badge-fail"),
        ValidationStatus::Unsupported => ("UNSUPPORTED", "badge-warn"),
        ValidationStatus::NotRun => ("NOT RUN", "badge-muted"),
    }
}

fn severity_badge(severity: &Severity) -> (&'static str, &'static str) {
    match severity {
        Severity::Error => ("ERROR", "badge-fail"),
        Severity::Warning => ("WARNING", "badge-warn"),
        Severity::Info => ("INFO", "badge-info"),
    }
}

const REPORT_CSS: &str = r#"
:root {
  --bg: #f6f8fa;
  --surface: #ffffff;
  --surface-alt: #f0f3f7;
  --ink: #16202a;
  --muted: #526171;
  --border: #d5dde6;
  --accent: #1d4ed8;
  --pass-bg: #e7f6ec;
  --pass-ink: #146c38;
  --fail-bg: #fdecec;
  --fail-ink: #b42318;
  --warn-bg: #fef4e2;
  --warn-ink: #9a5b00;
  --info-bg: #e8f1fd;
  --info-ink: #1d4ed8;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 28px 24px 48px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink);
  background: var(--bg);
}
.report-shell {
  max-width: 1180px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.report-header {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 22px 24px;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
}
.report-eyebrow {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
  margin: 0 0 4px;
}
.report-header h1 {
  margin: 0 0 6px;
  font-size: 22px;
  line-height: 1.25;
}
.report-subtitle {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
}
.verdict-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-radius: 999px;
  font-weight: 700;
  font-size: 13px;
  letter-spacing: 0.04em;
  border: 1px solid transparent;
  white-space: nowrap;
}
.verdict-pass { background: var(--pass-bg); color: var(--pass-ink); border-color: #b7e4c7; }
.verdict-fail { background: var(--fail-bg); color: var(--fail-ink); border-color: #f5b8b4; }
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
}
.kpi-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 16px;
}
.kpi-label { font-size: 12px; color: var(--muted); margin-bottom: 4px; }
.kpi-value { font-size: 24px; font-weight: 700; line-height: 1.2; }
.kpi-error { color: var(--fail-ink); }
.kpi-warn { color: var(--warn-ink); }
.kpi-info { color: var(--info-ink); }
.kpi-pass { color: var(--pass-ink); }
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 18px 20px;
}
.card h2 {
  margin: 0 0 12px;
  font-size: 15px;
  font-weight: 700;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.card h3 {
  margin: 16px 0 8px;
  font-size: 13px;
  font-weight: 700;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 10px 20px;
  margin: 0;
}
.meta-row { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.meta-row dt { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
.meta-row dd { margin: 0; font-size: 13px; word-break: break-all; }
.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 12px;
}
.table-wrap { overflow-x: auto; }
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
th, td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}
th {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
  background: var(--surface-alt);
}
tbody tr:last-child td { border-bottom: none; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.03em;
  white-space: nowrap;
}
.badge-pass { background: var(--pass-bg); color: var(--pass-ink); }
.badge-fail { background: var(--fail-bg); color: var(--fail-ink); }
.badge-warn { background: var(--warn-bg); color: var(--warn-ink); }
.badge-info { background: var(--info-bg); color: var(--info-ink); }
.badge-muted { background: var(--surface-alt); color: var(--muted); }
.diag-module-block + .diag-module-block { margin-top: 16px; }
.diag-module-block td { overflow-wrap: anywhere; }
.diag-module-block td.diag-id { white-space: nowrap; overflow-wrap: normal; }
.diag-remedy { margin-top: 4px; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.diag-witness {
  margin-top: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--surface-alt);
  font-size: 12px;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.empty-ok {
  margin: 4px 0 0;
  padding: 14px 16px;
  border-radius: 8px;
  background: var(--pass-bg);
  color: var(--pass-ink);
  font-weight: 600;
}
.report-footer {
  text-align: center;
  color: var(--muted);
  font-size: 12px;
}
@media print {
  body { background: #ffffff; padding: 0; font-size: 12px; }
  .card, .report-header, .kpi-card { break-inside: avoid; border-color: #cbd5e1; }
}
"#;

pub(crate) fn render_html(report: &ValidationReport) -> String {
    let mut out = String::with_capacity(8192);
    let title = format!("Autra Validation Report — {}", report.project_name);
    let (verdict_text, verdict_class) = match report.verdict {
        ReportGateVerdict::Pass => ("PASS · 0-Error Gate Cleared", "verdict-pass"),
        ReportGateVerdict::Fail => ("FAIL · Blocking Errors Present", "verdict-fail"),
    };

    let _ = write!(
        out,
        "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>{}</title>\n<style>{}</style>\n</head>\n<body>\n<main class=\"report-shell\">\n",
        escape_html(&title),
        REPORT_CSS
    );

    // Header
    let _ = write!(
        out,
        "<header class=\"report-header\">\n<div>\n<p class=\"report-eyebrow\">Autra Validation Sign-Off Report · v{}</p>\n<h1>{}</h1>\n<p class=\"report-subtitle\">AUTOSAR {} · Profile: {} · Schema: {}</p>\n</div>\n<div class=\"verdict-pill {}\">{}</div>\n</header>\n",
        escape_html(&report.autra_version),
        escape_html(&report.project_name),
        escape_html(&report.release),
        escape_html(&report.profile),
        escape_html(&report.schema),
        verdict_class,
        verdict_text
    );

    // Executive KPI summary
    let _ = write!(
        out,
        "<section class=\"kpi-grid\" aria-label=\"Summary\">\n\
         <div class=\"kpi-card\"><div class=\"kpi-label\">Gate Verdict</div><div class=\"kpi-value {}\">{}</div></div>\n\
         <div class=\"kpi-card\"><div class=\"kpi-label\">Errors</div><div class=\"kpi-value {}\">{}</div></div>\n\
         <div class=\"kpi-card\"><div class=\"kpi-label\">Warnings</div><div class=\"kpi-value {}\">{}</div></div>\n\
         <div class=\"kpi-card\"><div class=\"kpi-label\">Info</div><div class=\"kpi-value kpi-info\">{}</div></div>\n\
         <div class=\"kpi-card\"><div class=\"kpi-label\">Total Findings</div><div class=\"kpi-value\">{}</div></div>\n\
         <div class=\"kpi-card\"><div class=\"kpi-label\">Traced Inputs</div><div class=\"kpi-value\">{}</div></div>\n\
         </section>\n",
        if report.passed {
            "kpi-pass"
        } else {
            "kpi-error"
        },
        if report.passed { "PASS" } else { "FAIL" },
        if report.summary.error_count > 0 {
            "kpi-error"
        } else {
            "kpi-pass"
        },
        report.summary.error_count,
        if report.summary.warning_count > 0 {
            "kpi-warn"
        } else {
            ""
        },
        report.summary.warning_count,
        report.summary.info_count,
        report.summary.total,
        report.inputs.len()
    );

    // Traceability & rule-set identity
    out.push_str("<section class=\"card\">\n<h2>Traceability &amp; Rule-Set Identity</h2>\n<dl class=\"meta-grid\">\n");
    let _ = writeln!(
        out,
        "<div class=\"meta-row\"><dt>Autra Version</dt><dd class=\"mono\">{}</dd></div>",
        escape_html(&report.autra_version)
    );
    let _ = writeln!(
        out,
        "<div class=\"meta-row\"><dt>Rule-Set Release / Version</dt><dd class=\"mono\">{} / {}</dd></div>",
        escape_html(&report.rule_set_identity.release),
        escape_html(&report.rule_set_identity.rules_version)
    );
    let _ = writeln!(
        out,
        "<div class=\"meta-row\"><dt>Rule-Set SHA-256</dt><dd class=\"mono\">{}</dd></div>",
        escape_html(&report.rule_set_identity.sha256)
    );
    let _ = writeln!(
        out,
        "<div class=\"meta-row\"><dt>Definition Fingerprint</dt><dd class=\"mono\">{}</dd></div>",
        escape_html(&report.definition_fingerprint)
    );
    let _ = writeln!(
        out,
        "<div class=\"meta-row\"><dt>Input Fingerprint</dt><dd class=\"mono\">{}</dd></div>",
        escape_html(&report.input_fingerprint)
    );
    let _ = writeln!(
        out,
        "<div class=\"meta-row\"><dt>Workspace State</dt><dd>{}</dd></div>",
        if report.dirty {
            "Unsaved in-memory edits present"
        } else {
            "Clean saved snapshot"
        }
    );
    if let Some(manifest) = &report.manifest {
        let _ = writeln!(
            out,
            "<div class=\"meta-row\"><dt>Project Manifest</dt><dd class=\"mono\">{} (v{}, {} ARXML, {} App)</dd></div>",
            escape_html(&manifest.file_name),
            manifest.format_version,
            manifest.input_count,
            manifest.application_input_count
        );
        let _ = writeln!(
            out,
            "<div class=\"meta-row\"><dt>Manifest SHA-256</dt><dd class=\"mono\">{}</dd></div>",
            escape_html(&manifest.sha256)
        );
    }
    out.push_str("</dl>\n</section>\n");

    // Input file SHA-256 manifest table
    out.push_str("<section class=\"card\">\n<h2>Project Manifest &amp; Input File SHA-256 Fingerprints</h2>\n<div class=\"table-wrap\">\n<table>\n<thead><tr><th>Logical Path</th><th>Kind</th><th class=\"num\">Bytes</th><th>SHA-256</th></tr></thead>\n<tbody>\n");
    for input in &report.inputs {
        let _ = writeln!(
            out,
            "<tr><td class=\"mono\">{}</td><td><span class=\"badge badge-muted\">{}</span></td><td class=\"num mono\">{}</td><td class=\"mono\">{}</td></tr>",
            escape_html(&input.logical_path),
            escape_html(input.kind.as_str()),
            input.size_bytes,
            escape_html(&input.sha256)
        );
    }
    out.push_str("</tbody>\n</table>\n</div>\n</section>\n");

    // Scope coverage & module breakdown
    out.push_str("<section class=\"card\">\n<h2>Validation Scopes &amp; Module Summary</h2>\n<div class=\"table-wrap\">\n<table>\n<thead><tr><th>Scope</th><th>Status</th><th class=\"num\">Findings</th><th class=\"num\">Supported Rules</th><th class=\"num\">Unsupported Rules</th></tr></thead>\n<tbody>\n");
    for scope in &report.scopes {
        let (label, badge_class) = status_display(scope.status);
        let _ = writeln!(
            out,
            "<tr><td>{}</td><td><span class=\"badge {}\">{}</span></td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td></tr>",
            escape_html(scope_display(scope.scope)),
            badge_class,
            label,
            scope.diagnostic_count,
            scope.supported_rules,
            scope.unsupported_rules
        );
    }
    out.push_str("</tbody>\n</table>\n</div>\n");

    if !report.summary.by_module.is_empty() {
        out.push_str("<h3>Diagnostics by Module</h3>\n<div class=\"table-wrap\">\n<table>\n<thead><tr><th>Module</th><th class=\"num\">Errors</th><th class=\"num\">Warnings</th><th class=\"num\">Info</th><th class=\"num\">Total</th></tr></thead>\n<tbody>\n");
        for row in &report.summary.by_module {
            let _ = writeln!(
                out,
                "<tr><td><strong>{}</strong></td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\"><strong>{}</strong></td></tr>",
                escape_html(&row.module),
                row.error_count,
                row.warning_count,
                row.info_count,
                row.total
            );
        }
        out.push_str("</tbody>\n</table>\n</div>\n");
    }
    out.push_str("</section>\n");

    // Detailed diagnostics grouped by module
    out.push_str("<section class=\"card\">\n<h2>Detailed Diagnostics</h2>\n");
    if report.diagnostics.is_empty() {
        out.push_str(
            "<p class=\"empty-ok\">0 diagnostics reported. All active checks cleared the 0-Error release gate.</p>\n",
        );
    } else {
        let mut by_module: BTreeMap<&str, Vec<&ReportDiagnostic>> = BTreeMap::new();
        for diag in &report.diagnostics {
            by_module
                .entry(diag.module.as_str())
                .or_default()
                .push(diag);
        }
        for (module, items) in by_module {
            let _ = write!(
                out,
                "<div class=\"diag-module-block\">\n<h3>{} ({})</h3>\n<div class=\"table-wrap\">\n<table>\n<thead><tr><th>ID</th><th>Severity</th><th>Code / Rule</th><th>Location</th><th>Message &amp; Remedy</th></tr></thead>\n<tbody>\n",
                escape_html(module),
                items.len()
            );
            for diag in items {
                let (sev_label, sev_class) = severity_badge(&diag.severity);
                let mut location_parts = Vec::new();
                if let Some(path) = &diag.path {
                    location_parts.push(format!("<div>{}</div>", escape_html(path)));
                }
                if let Some(file) = &diag.file {
                    location_parts.push(format!(
                        "<div class=\"diag-remedy\">{}</div>",
                        escape_html(file)
                    ));
                }
                let location_html = if location_parts.is_empty() {
                    "—".to_owned()
                } else {
                    location_parts.join("")
                };

                let mut message_html = format!("<div>{}</div>", escape_html(&diag.message));
                if let Some(remedy) = &diag.remedy {
                    let _ = write!(
                        message_html,
                        "<div class=\"diag-remedy\"><strong>Remedy:</strong> {}</div>",
                        escape_html(remedy)
                    );
                }
                if let Some(witness) = &diag.witness {
                    let _ = write!(
                        message_html,
                        "<div class=\"diag-witness\"><strong>Constraint:</strong> {}<br><strong>Counterexample:</strong> {}</div>",
                        escape_html(&witness.constraint),
                        escape_html(&witness.counterexample)
                    );
                }

                let scope_note = match &diag.category {
                    Some(cat) => format!("{} · {}", diag.scope, cat),
                    None => diag.scope.clone(),
                };
                let _ = writeln!(
                    out,
                    "<tr><td class=\"mono diag-id\">{}</td><td><span class=\"badge {}\">{}</span></td><td class=\"mono\"><div><strong>{}</strong></div><div class=\"diag-remedy\">{} ({})</div></td><td class=\"mono\">{}</td><td>{}</td></tr>",
                    escape_html(&diag.id),
                    sev_class,
                    sev_label,
                    escape_html(&diag.code),
                    escape_html(&diag.rule_id),
                    escape_html(&scope_note),
                    location_html,
                    message_html
                );
            }
            out.push_str("</tbody>\n</table>\n</div>\n</div>\n");
        }
    }
    out.push_str("</section>\n");

    let _ = write!(
        out,
        "<footer class=\"report-footer\">Generated offline by Autra {} · Self-contained archival report (zero external dependencies)</footer>\n</main>\n</body>\n</html>\n",
        escape_html(&report.autra_version)
    );
    out
}
