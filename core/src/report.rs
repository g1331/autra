#![cfg_attr(
    not(test),
    deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

//! Unified validation reporting (JSON, SARIF 2.1.0, self-contained HTML) and
//! machine-readable project inspection shared by desktop GUI and `autra-cli`.

mod html;
mod inspect;
mod sarif;

pub use inspect::{
    InspectCommunicationStats, InspectDiagnosticsStats, InspectEcuDiagnosticsStats,
    ProjectInspectSummary,
};

use crate::Workspace;
use crate::arxml::safe_path;
use crate::integration::DiagnosticCategory;
use crate::message::LocalizedText;
use crate::model::Severity;
use crate::project_model::{
    ExtensionDefinitionIdentity, ObjectProjection, RuleSetIdentity, ValidationScope,
    ValidationStatus, ValidationWitness,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

pub const VALIDATION_REPORT_FORMAT_VERSION: u32 = 1;
pub const VALIDATION_REPORT_SCHEMA: &str = "autra-validation-report-v1";
pub const AUTRA_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Exportable validation report format shared across GUI and CLI.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ReportFormat {
    Json,
    Sarif,
    Html,
}

impl ReportFormat {
    pub const fn extension(self) -> &'static str {
        match self {
            Self::Json => "json",
            Self::Sarif => "sarif",
            Self::Html => "html",
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::Json => "JSON",
            Self::Sarif => "SARIF 2.1.0",
            Self::Html => "HTML",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "json" => Some(Self::Json),
            "sarif" | "sarif2" | "sarif-2.1.0" => Some(Self::Sarif),
            "html" | "htm" => Some(Self::Html),
            _ => None,
        }
    }

    pub fn suggested_file_name(self, project_name: &str) -> String {
        let mut stem = String::with_capacity(project_name.len());
        for ch in project_name.trim().chars() {
            if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
                stem.push(ch);
            } else if matches!(ch, ' ' | '.' | '/' | '\\')
                && !stem.ends_with('-')
                && !stem.is_empty()
            {
                stem.push('-');
            }
        }
        let stem = stem.trim_matches(['-', '_']);
        let stem = if stem.is_empty() {
            "autra-project"
        } else {
            stem
        };
        format!("{stem}-validation-report.{}", self.extension())
    }
}

/// 0-Error sign-off gate conclusion.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ReportGateVerdict {
    Pass,
    Fail,
}

/// Kind of traced project input file.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ReportInputKind {
    Manifest,
    Arxml,
    Application,
}

impl ReportInputKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Manifest => "manifest",
            Self::Arxml => "arxml",
            Self::Application => "application",
        }
    }
}

/// Origin pipeline of a unified diagnostic entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ReportDiagnosticSource {
    Configuration,
    Workspace,
    Integration,
}

impl ReportDiagnosticSource {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Configuration => "configuration",
            Self::Workspace => "workspace",
            Self::Integration => "integration",
        }
    }
}

/// Manifest traceability metadata included when the project is manifest-backed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ReportManifestInfo {
    pub file_name: String,
    pub sha256: String,
    pub format_version: u32,
    pub declared_release: String,
    pub profile_hint: String,
    pub input_count: u32,
    pub application_input_count: u32,
    pub accepted_extension_definitions: Vec<ExtensionDefinitionIdentity>,
}

/// One traced project input file with its SHA-256 digest.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ReportInputFile {
    pub logical_path: String,
    pub kind: ReportInputKind,
    pub sha256: String,
    pub size_bytes: u64,
    pub readonly: bool,
}

/// Validation status summary for one automatic check scope.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ReportScopeSummary {
    pub scope: ValidationScope,
    pub status: ValidationStatus,
    pub diagnostic_count: u32,
    pub supported_rules: u32,
    pub unsupported_rules: u32,
}

/// Severity counts grouped by ECUC module (or `General`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ModuleDiagnosticSummary {
    pub module: String,
    pub total: u32,
    pub error_count: u32,
    pub warning_count: u32,
    pub info_count: u32,
}

/// Aggregate counts across severity, module, and diagnostic source.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ValidationReportSummary {
    pub total: u32,
    pub error_count: u32,
    pub warning_count: u32,
    pub info_count: u32,
    pub by_module: Vec<ModuleDiagnosticSummary>,
    pub by_source: BTreeMap<String, u32>,
}

/// Rendered witness evidence for a rule diagnostic.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ReportWitness {
    pub rule_id: String,
    pub subjects: Vec<String>,
    pub constraint: String,
    pub counterexample: String,
}

/// One normalized, traceable diagnostic item in the validation report.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ReportDiagnostic {
    pub id: String,
    pub source: ReportDiagnosticSource,
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    pub rule_id: String,
    pub code: String,
    pub severity: Severity,
    pub module: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remedy: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub witness: Option<ReportWitness>,
}

/// Complete traceable validation report shared by JSON, SARIF 2.1.0, and HTML exporters.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ValidationReport {
    pub format_version: u32,
    pub schema: String,
    pub autra_version: String,
    pub project_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_path: Option<String>,
    pub release: String,
    pub profile: String,
    pub integration_candidate: bool,
    pub dirty: bool,
    pub rule_set_identity: RuleSetIdentity,
    pub definition_fingerprint: String,
    pub input_fingerprint: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub manifest: Option<ReportManifestInfo>,
    pub inputs: Vec<ReportInputFile>,
    pub verdict: ReportGateVerdict,
    pub passed: bool,
    pub scopes: Vec<ReportScopeSummary>,
    pub summary: ValidationReportSummary,
    pub diagnostics: Vec<ReportDiagnostic>,
}

/// Outcome returned when writing a validation report file to disk (desktop IPC and CLI).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ReportExportOutcome {
    pub format: ReportFormat,
    pub output_path: String,
    pub bytes_written: u64,
    pub passed: bool,
    pub verdict: ReportGateVerdict,
    pub error_count: u32,
    pub warning_count: u32,
    pub info_count: u32,
    pub total_diagnostics: u32,
}

impl ValidationReport {
    pub fn render(&self, format: ReportFormat) -> Result<String, LocalizedText> {
        match format {
            ReportFormat::Json => self.to_json_pretty(),
            ReportFormat::Sarif => self.to_sarif_json(),
            ReportFormat::Html => Ok(self.to_html()),
        }
    }

    pub fn to_json_pretty(&self) -> Result<String, LocalizedText> {
        let mut text = serde_json::to_string_pretty(self)
            .map_err(|err| LocalizedText::from(err.to_string()))?;
        text.push('\n');
        Ok(text)
    }

    pub fn to_sarif_json(&self) -> Result<String, LocalizedText> {
        sarif::render_sarif_json(self)
    }

    pub fn to_html(&self) -> String {
        html::render_html(self)
    }

    pub fn to_text_summary(&self) -> String {
        let mut out = String::new();
        out.push_str(&format!(
            "Autra {} validation report — {} ({})\n",
            self.autra_version, self.project_name, self.release
        ));
        out.push_str(&format!(
            "Verdict: {} (errors: {}, warnings: {}, info: {}, total: {})\n",
            if self.passed { "PASS" } else { "FAIL" },
            self.summary.error_count,
            self.summary.warning_count,
            self.summary.info_count,
            self.summary.total
        ));
        out.push_str(&format!(
            "Rule set: {} v{} (sha256:{})\n",
            self.rule_set_identity.release,
            self.rule_set_identity.rules_version,
            self.rule_set_identity.sha256
        ));
        out.push_str(&format!("Input fingerprint: {}\n", self.input_fingerprint));
        out.push_str(&format!("Inputs traced: {}\n", self.inputs.len()));
        if !self.diagnostics.is_empty() {
            out.push('\n');
            for diag in &self.diagnostics {
                let sev = match diag.severity {
                    Severity::Error => "ERROR",
                    Severity::Warning => "WARN ",
                    Severity::Info => "INFO ",
                };
                let loc = match (&diag.file, &diag.path) {
                    (Some(file), Some(path)) => format!(" [{file} :: {path}]"),
                    (Some(file), None) => format!(" [{file}]"),
                    (None, Some(path)) => format!(" [{path}]"),
                    (None, None) => String::new(),
                };
                out.push_str(&format!(
                    "  [{sev}] ({}/{}) {}{loc}: {}\n",
                    diag.module, diag.code, diag.rule_id, diag.message
                ));
                if let Some(remedy) = &diag.remedy {
                    out.push_str(&format!("          remedy: {remedy}\n"));
                }
            }
        }
        out
    }
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub(crate) fn normalize_report_path(raw: &str, project_root: Option<&Path>) -> String {
    let candidate = Path::new(raw);
    if let Some(root) = project_root
        && let Ok(rel) = candidate.strip_prefix(root)
    {
        return rel.to_string_lossy().replace('\\', "/");
    }
    raw.replace('\\', "/")
}

pub(crate) fn module_name_from_definition(definition_id: Option<&str>) -> Option<String> {
    let def = definition_id?;
    let marker = "/EcucDefs/";
    let idx = def.find(marker)?;
    let rest = &def[idx + marker.len()..];
    let module = rest.split('/').next().unwrap_or_default().trim();
    (!module.is_empty()).then(|| module.to_owned())
}

fn scope_label(scope: ValidationScope) -> &'static str {
    match scope {
        ValidationScope::SourceSafety => "source-safety",
        ValidationScope::Schema => "schema",
        ValidationScope::Definition => "definition",
        ValidationScope::TargetGeneration => "target-generation",
    }
}

fn category_label(category: DiagnosticCategory) -> &'static str {
    match category {
        DiagnosticCategory::Input => "input",
        DiagnosticCategory::Unsupported => "unsupported",
        DiagnosticCategory::Dependency => "dependency",
        DiagnosticCategory::Tool => "tool",
    }
}

fn severity_rank(severity: &Severity) -> u8 {
    match severity {
        Severity::Error => 0,
        Severity::Warning => 1,
        Severity::Info => 2,
    }
}

fn non_empty_trimmed(text: String) -> Option<String> {
    let trimmed = text.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

fn convert_witness(witness: &ValidationWitness) -> ReportWitness {
    ReportWitness {
        rule_id: witness.rule_id.clone(),
        subjects: witness.subjects.clone(),
        constraint: witness.constraint.to_string(),
        counterexample: witness.counterexample.to_string(),
    }
}

pub(crate) fn collect_traced_inputs(
    workspace: &Workspace,
) -> (Option<ReportManifestInfo>, Vec<ReportInputFile>) {
    let project_root = workspace.project_root();
    let mut inputs = Vec::new();
    let manifest_info = workspace.project_manifest().and_then(|manifest| {
        let (manifest_path, manifest_text) = workspace.manifest_contents()?;
        let bytes = manifest_text.as_bytes();
        let sha = sha256_hex(bytes);
        let file_name = manifest_path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| {
                normalize_report_path(&manifest_path.display().to_string(), project_root)
            });
        inputs.push(ReportInputFile {
            logical_path: normalize_report_path(&manifest_path.display().to_string(), project_root),
            kind: ReportInputKind::Manifest,
            sha256: sha.clone(),
            size_bytes: bytes.len() as u64,
            readonly: true,
        });
        Some(ReportManifestInfo {
            file_name,
            sha256: sha,
            format_version: manifest.format_version,
            declared_release: manifest.declared_release.clone(),
            profile_hint: manifest.profile_hint.clone(),
            input_count: manifest.inputs.len() as u32,
            application_input_count: manifest.application_inputs.len() as u32,
            accepted_extension_definitions: manifest.accepted_extension_definitions.clone(),
        })
    });

    for (path, text) in workspace.source_files_for_report() {
        let bytes = text.as_bytes();
        inputs.push(ReportInputFile {
            logical_path: normalize_report_path(&path.display().to_string(), project_root),
            kind: ReportInputKind::Arxml,
            sha256: sha256_hex(bytes),
            size_bytes: bytes.len() as u64,
            readonly: true,
        });
    }

    if let Some(app_bytes) = workspace.application_input_bytes() {
        for (logical_path, bytes) in app_bytes {
            inputs.push(ReportInputFile {
                logical_path: logical_path.replace('\\', "/"),
                kind: ReportInputKind::Application,
                sha256: sha256_hex(bytes),
                size_bytes: bytes.len() as u64,
                readonly: true,
            });
        }
    }

    inputs.sort_by(|left, right| {
        left.kind
            .cmp(&right.kind)
            .then_with(|| left.logical_path.cmp(&right.logical_path))
    });
    (manifest_info, inputs)
}

pub(crate) fn compute_content_input_fingerprint(inputs: &[ReportInputFile]) -> String {
    let mut hasher = Sha256::new();
    for input in inputs {
        hasher.update(input.kind.as_str().as_bytes());
        hasher.update(b":");
        hasher.update(input.logical_path.as_bytes());
        hasher.update(b":");
        hasher.update(input.sha256.as_bytes());
        hasher.update(b"\n");
    }
    hex::encode(hasher.finalize())
}

pub fn build_validation_report(workspace: &Workspace) -> Result<ValidationReport, LocalizedText> {
    // Opening and each accepted edit already validate this immutable snapshot.
    // Recheck live sources and explicit workspace issues before planning.
    let issues = workspace.validation_issues()?;
    let validation = workspace.validation_scopes();
    let (profile, integration_candidate) = workspace.report_profile();
    let identity = crate::rules::rule_set_identity()?;
    let project_root = workspace.project_root();

    let (manifest, inputs) = collect_traced_inputs(workspace);
    let input_fingerprint = compute_content_input_fingerprint(&inputs);

    let objects_by_id: BTreeMap<&str, &ObjectProjection> = workspace
        .report_objects()
        .map(|obj| (obj.object_id.as_str(), obj))
        .collect();
    let objects_by_path: BTreeMap<&str, &ObjectProjection> = workspace
        .report_objects()
        .map(|obj| (obj.path.as_str(), obj))
        .collect();
    let field_owner_by_id: BTreeMap<&str, &str> = workspace
        .report_fields()
        .map(|field| (field.field_id.as_str(), field.object_id.as_str()))
        .collect();

    let resolve_module = |object_id: Option<&str>, field_id: Option<&str>, path: Option<&str>| {
        let obj = object_id
            .and_then(|id| objects_by_id.get(id).copied())
            .or_else(|| {
                field_id
                    .and_then(|id| field_owner_by_id.get(id).copied())
                    .and_then(|owner_id| objects_by_id.get(owner_id).copied())
            })
            .or_else(|| path.and_then(|p| objects_by_path.get(p).copied()));
        obj.and_then(|item| module_name_from_definition(item.definition_id.as_deref()))
            .unwrap_or_else(|| "General".to_owned())
    };

    let mut raw_diagnostics: Vec<ReportDiagnostic> = Vec::new();

    // 1. Automatic configuration / schema / definition diagnostics from projection.
    for diag in validation.iter().flat_map(|scope| &scope.diagnostics) {
        let resolved_path = diag.path.clone().or_else(|| {
            diag.object_id
                .as_deref()
                .and_then(|id| objects_by_id.get(id))
                .map(|obj| obj.path.clone())
        });
        let module = resolve_module(
            diag.object_id.as_deref(),
            diag.field_id.as_deref(),
            resolved_path.as_deref(),
        );
        let file = diag
            .file
            .as_deref()
            .map(|raw| normalize_report_path(raw, project_root));
        raw_diagnostics.push(ReportDiagnostic {
            id: String::new(),
            source: ReportDiagnosticSource::Configuration,
            scope: scope_label(diag.scope).to_owned(),
            category: None,
            rule_id: if diag.rule_id.trim().is_empty() {
                diag.code.clone()
            } else {
                diag.rule_id.clone()
            },
            code: diag.code.clone(),
            severity: diag.severity.clone(),
            module,
            path: resolved_path,
            file,
            message: diag.message.to_string(),
            remedy: non_empty_trimmed(diag.remedy.to_string()),
            witness: diag.witness.as_ref().map(convert_witness),
        });
    }

    // 2. Explicit workspace validation issues (unresolved references, variation points).
    for issue in &issues {
        let module = resolve_module(None, None, issue.path.as_deref());
        let file = issue
            .file
            .as_deref()
            .map(|raw| normalize_report_path(raw, project_root));
        raw_diagnostics.push(ReportDiagnostic {
            id: String::new(),
            source: ReportDiagnosticSource::Workspace,
            scope: "workspace".to_owned(),
            category: None,
            rule_id: format!("workspace.{}", issue.code.to_ascii_lowercase()),
            code: issue.code.clone(),
            severity: issue.severity.clone(),
            module,
            path: issue.path.clone(),
            file,
            message: issue.message.to_string(),
            remedy: None,
            witness: None,
        });
    }

    // 3. Full ECU integration plan diagnostics for integration candidates (matching desktop GUI).
    if integration_candidate {
        type IntegrationDiagKey = (String, String, Option<String>, Option<String>, String);
        let diagnostics = workspace.integration_plan().err().unwrap_or_default();
        let mut seen_integration: BTreeSet<IntegrationDiagKey> = BTreeSet::new();
        for diag in diagnostics {
            let category = category_label(diag.category).to_owned();
            let file = diag
                .file
                .as_deref()
                .map(|raw| normalize_report_path(raw, project_root));
            let message = diag.message.to_string();
            let key = (
                category.clone(),
                diag.code.clone(),
                file.clone(),
                diag.object.clone(),
                message.clone(),
            );
            if !seen_integration.insert(key) {
                continue;
            }
            let module = resolve_module(None, None, diag.object.as_deref());
            raw_diagnostics.push(ReportDiagnostic {
                id: String::new(),
                source: ReportDiagnosticSource::Integration,
                scope: "integration".to_owned(),
                category: Some(category),
                rule_id: format!("integration.{}", diag.code.to_ascii_lowercase()),
                code: diag.code,
                severity: Severity::Error,
                module,
                path: diag.object,
                file,
                message,
                remedy: non_empty_trimmed(diag.remedy.to_string()),
                witness: None,
            });
        }
    }

    // Deterministic sorting: Errors first, then Warning, then Info, then module, code, file, path.
    raw_diagnostics.sort_by(|left, right| {
        severity_rank(&left.severity)
            .cmp(&severity_rank(&right.severity))
            .then_with(|| left.module.cmp(&right.module))
            .then_with(|| left.code.cmp(&right.code))
            .then_with(|| left.file.cmp(&right.file))
            .then_with(|| left.path.cmp(&right.path))
            .then_with(|| left.message.cmp(&right.message))
    });

    for (index, diag) in raw_diagnostics.iter_mut().enumerate() {
        diag.id = format!("D{:04}", index + 1);
    }

    let mut error_count = 0u32;
    let mut warning_count = 0u32;
    let mut info_count = 0u32;
    let mut module_buckets: BTreeMap<String, (u32, u32, u32)> = BTreeMap::new();
    let mut by_source: BTreeMap<String, u32> = BTreeMap::from([
        (ReportDiagnosticSource::Configuration.as_str().to_owned(), 0),
        (ReportDiagnosticSource::Workspace.as_str().to_owned(), 0),
        (ReportDiagnosticSource::Integration.as_str().to_owned(), 0),
    ]);

    for diag in &raw_diagnostics {
        let entry = module_buckets
            .entry(diag.module.clone())
            .or_insert((0, 0, 0));
        match diag.severity {
            Severity::Error => {
                error_count = error_count.saturating_add(1);
                entry.0 = entry.0.saturating_add(1);
            }
            Severity::Warning => {
                warning_count = warning_count.saturating_add(1);
                entry.1 = entry.1.saturating_add(1);
            }
            Severity::Info => {
                info_count = info_count.saturating_add(1);
                entry.2 = entry.2.saturating_add(1);
            }
        }
        if let Some(count) = by_source.get_mut(diag.source.as_str()) {
            *count = count.saturating_add(1);
        }
    }

    let by_module: Vec<ModuleDiagnosticSummary> = module_buckets
        .into_iter()
        .map(
            |(module, (errors, warnings, infos))| ModuleDiagnosticSummary {
                module,
                total: errors.saturating_add(warnings).saturating_add(infos),
                error_count: errors,
                warning_count: warnings,
                info_count: infos,
            },
        )
        .collect();

    let scopes: Vec<ReportScopeSummary> = validation
        .iter()
        .map(|scope| {
            let supported_rules =
                scope.coverage.iter().filter(|rule| rule.supported).count() as u32;
            let unsupported_rules =
                scope.coverage.iter().filter(|rule| !rule.supported).count() as u32;
            ReportScopeSummary {
                scope: scope.scope,
                status: scope.status,
                diagnostic_count: scope.diagnostics.len() as u32,
                supported_rules,
                unsupported_rules,
            }
        })
        .collect();

    let passed = error_count == 0;
    let verdict = if passed {
        ReportGateVerdict::Pass
    } else {
        ReportGateVerdict::Fail
    };

    let summary = ValidationReportSummary {
        total: raw_diagnostics.len() as u32,
        error_count,
        warning_count,
        info_count,
        by_module,
        by_source,
    };

    Ok(ValidationReport {
        format_version: VALIDATION_REPORT_FORMAT_VERSION,
        schema: VALIDATION_REPORT_SCHEMA.to_owned(),
        autra_version: AUTRA_VERSION.to_owned(),
        project_name: workspace.display_name(),
        project_path: workspace
            .project_manifest_path()
            .map(|path| path.display().to_string()),
        release: identity.release.clone(),
        profile: profile.into(),
        integration_candidate,
        dirty: workspace.is_dirty(),
        rule_set_identity: identity,
        definition_fingerprint: workspace.definition_fingerprint()?,
        input_fingerprint,
        manifest,
        inputs,
        verdict,
        passed,
        scopes,
        summary,
        diagnostics: raw_diagnostics,
    })
}

pub fn export_validation_report_to_file(
    workspace: &Workspace,
    format: ReportFormat,
    output_path: &Path,
) -> Result<ReportExportOutcome, LocalizedText> {
    if output_path.as_os_str().is_empty() {
        return Err(crate::product_message!(
            "backend.report.output_path_required"
        ));
    }
    if output_path
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(crate::product_message!(
            "backend.arxml.project.parent_traversal_forbidden"
        ));
    }
    let resolved = if output_path.is_relative() {
        std::env::current_dir()
            .map_err(|error| error.to_string())?
            .join(output_path)
    } else {
        output_path.to_owned()
    };
    if resolved.is_dir() {
        return Err(crate::product_message!(
            "backend.report.output_path_is_directory",
            "path" => output_path.display()
        ));
    }
    // safe_path permits only a missing leaf. Validate the nearest existing
    // ancestor (including broken links) before creating any directories.
    for prefix in resolved.ancestors() {
        if fs::symlink_metadata(prefix).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
            continue;
        }
        safe_path(prefix, false)?;
        break;
    }
    if let Some(parent) = resolved.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            crate::product_message!(
                "backend.report.write_failed",
                "path" => output_path.display(),
                "detail" => err.to_string()
            )
        })?;
    }
    safe_path(&resolved, true)?;

    let report = build_validation_report(workspace)?;
    let rendered = report.render(format)?;
    let bytes = rendered.as_bytes();
    fs::write(&resolved, bytes).map_err(|err| {
        crate::product_message!(
            "backend.report.write_failed",
            "path" => output_path.display(),
            "detail" => err.to_string()
        )
    })?;

    Ok(ReportExportOutcome {
        format,
        output_path: output_path.display().to_string(),
        bytes_written: bytes.len() as u64,
        passed: report.passed,
        verdict: report.verdict,
        error_count: report.summary.error_count,
        warning_count: report.summary.warning_count,
        info_count: report.summary.info_count,
        total_diagnostics: report.summary.total,
    })
}

impl Workspace {
    /// Run full workspace, schema/definition, and integration validation and return a traceable report.
    pub fn validation_report(&self) -> Result<ValidationReport, LocalizedText> {
        build_validation_report(self)
    }

    /// Export a validation report directly to `output_path` in the requested format.
    pub fn export_validation_report(
        &self,
        format: ReportFormat,
        output_path: &Path,
    ) -> Result<ReportExportOutcome, LocalizedText> {
        export_validation_report_to_file(self, format, output_path)
    }

    /// Produce a machine-readable project inspection summary (modules, channels, frames/signals, diagnostics, input hashes).
    pub fn inspect_summary(&self) -> Result<ProjectInspectSummary, LocalizedText> {
        inspect::build_project_inspect_summary(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dbc::{DbcChannelInput, DbcProjectCreationRequest};
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "autra-report-test-{label}-{}-{seq}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn report_path_preserves_the_callers_relative_spelling() {
        let dir = temp_dir("relative");
        let ws = create_sample_workspace(&dir, "Relative");
        let relative = Path::new(".").join(dir.file_name().unwrap());
        let path = relative.join("nested/report.json");
        assert!(!relative.exists());
        let outcome = ws
            .export_validation_report(ReportFormat::Json, &path)
            .unwrap();
        assert_eq!(outcome.output_path, path.display().to_string());
        assert_eq!(fs::metadata(&path).unwrap().len(), outcome.bytes_written);
        fs::remove_dir_all(relative).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn report_path_rejects_traversal_before_creation() {
        let dir = temp_dir("traversal");
        let ws = create_sample_workspace(&dir, "Traversal");
        let path = dir.join("new/../other/report.html");
        export_validation_report_to_file(&ws, ReportFormat::Html, &path).unwrap_err();
        assert!(!dir.join("new").exists() && !dir.join("other").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn report_path_rejects_symlink_before_creation() {
        let dir = temp_dir("symlink");
        let ws = create_sample_workspace(&dir, "Symlink");
        std::os::unix::fs::symlink(&dir, dir.join("link")).unwrap();
        let path = dir.join("link/new/sub/report.html");
        export_validation_report_to_file(&ws, ReportFormat::Html, &path).unwrap_err();
        assert!(!dir.join("new").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    fn create_sample_workspace(dir: &Path, name: &str) -> Workspace {
        let dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Sensor
BO_ 256 SpeedMsg: 8 Sensor
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
BO_ 512 StatusMsg: 8 BodyEcu
 SG_ State : 0|8@1+ (1,0) [0|255] "" Sensor
"#;
        let dbc_path = dir.join("body.dbc");
        fs::write(&dbc_path, dbc).unwrap();
        let project_dir = dir.join("project");
        let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
            directory: project_dir.to_string_lossy().into_owned(),
            name: name.to_owned(),
            ecu_node: "BodyEcu".to_owned(),
            channels: vec![DbcChannelInput {
                channel_name: "MainCan".to_owned(),
                path: dbc_path.to_string_lossy().into_owned(),
            }],
            encoding: None,
        })
        .unwrap();
        Workspace::create_dbc_project_previewed(&preview).unwrap()
    }

    #[test]
    fn validation_report_json_sarif_and_html_cover_clean_project() {
        let dir = temp_dir("clean");
        let ws = create_sample_workspace(&dir, "CleanBodyEcu");
        let report = ws.validation_report().unwrap();

        assert_eq!(report.format_version, VALIDATION_REPORT_FORMAT_VERSION);
        assert_eq!(report.schema, VALIDATION_REPORT_SCHEMA);
        assert_eq!(report.autra_version, AUTRA_VERSION);
        assert_eq!(report.project_name, "CleanBodyEcu");
        assert!(
            report.passed,
            "unexpected diagnostics: {:?}",
            report.diagnostics
        );
        assert_eq!(report.verdict, ReportGateVerdict::Pass);
        assert_eq!(report.summary.error_count, 0);
        assert!(!report.rule_set_identity.sha256.is_empty());
        assert!(!report.inputs.is_empty());
        assert!(report.inputs.iter().all(|f| f.sha256.len() == 64));
        assert!(report.manifest.is_some());

        // JSON round-trip
        let json_text = report.to_json_pretty().unwrap();
        let parsed: ValidationReport = serde_json::from_str(&json_text).unwrap();
        assert_eq!(parsed, report);

        // SARIF 2.1.0 structure
        let sarif_text = report.to_sarif_json().unwrap();
        let sarif_val: serde_json::Value = serde_json::from_str(&sarif_text).unwrap();
        assert_eq!(sarif_val["version"], "2.1.0");
        assert_eq!(
            sarif_val["$schema"],
            "https://json.schemastore.org/sarif-2.1.0.json"
        );
        assert_eq!(sarif_val["runs"][0]["tool"]["driver"]["name"], "Autra");
        assert_eq!(
            sarif_val["runs"][0]["tool"]["driver"]["version"],
            AUTRA_VERSION
        );
        assert!(sarif_val["runs"][0]["artifacts"].as_array().unwrap().len() == report.inputs.len());
        assert!(
            sarif_val["runs"][0]["results"]
                .as_array()
                .unwrap()
                .is_empty()
        );

        // HTML self-contained check (no external links or scripts)
        let html_text = report.to_html();
        assert!(html_text.starts_with("<!DOCTYPE html>"));
        assert!(html_text.contains("CleanBodyEcu"));
        assert!(html_text.contains("PASS"));
        assert!(!html_text.contains("<script"));
        assert!(!html_text.contains("http://"));
        assert!(!html_text.contains("https://"));

        // Export to disk
        let out_html = dir.join("reports/nested/signoff.html");
        let outcome = ws
            .export_validation_report(ReportFormat::Html, &out_html)
            .unwrap();
        assert!(outcome.passed);
        assert_eq!(outcome.format, ReportFormat::Html);
        assert_eq!(fs::read_to_string(&out_html).unwrap(), html_text);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validation_report_detects_errors_in_sarif_and_escapes_html_xss() {
        let dir = temp_dir("broken-xss");
        let broken_arxml = r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Ecuc</SHORT-NAME>
      <ELEMENTS>
        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>Com</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Com</DEFINITION-REF>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>ComConfig</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig</DEFINITION-REF>
              <REFERENCE-VALUES>
                <ECUC-REFERENCE-VALUE>
                  <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu</DEFINITION-REF>
                  <VALUE-REF DEST="I-SIGNAL-I-PDU">/Missing/&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;</VALUE-REF>
                </ECUC-REFERENCE-VALUE>
              </REFERENCE-VALUES>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#;
        let file_path = dir.join("Broken.arxml");
        fs::write(&file_path, broken_arxml).unwrap();
        let ws = Workspace::open(vec![file_path]).unwrap();
        let report = ws.validation_report().unwrap();

        assert!(!report.passed);
        assert_eq!(report.verdict, ReportGateVerdict::Fail);
        assert!(report.summary.error_count > 0);
        assert!(
            report
                .diagnostics
                .iter()
                .any(|d| d.code == "UNRESOLVED_REF" && d.message.contains("<script>"))
        );

        let sarif_val: serde_json::Value =
            serde_json::from_str(&report.to_sarif_json().unwrap()).unwrap();
        let results = sarif_val["runs"][0]["results"].as_array().unwrap();
        assert!(!results.is_empty());
        assert!(results.iter().any(|r| {
            r["level"] == "error"
                && r["ruleId"].is_string()
                && r["message"]["text"].is_string()
                && !r["locations"].as_array().unwrap().is_empty()
        }));

        let html_text = report.to_html();
        assert!(html_text.contains("FAIL"));
        assert!(!html_text.contains("<script>alert("));
        assert!(html_text.contains("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn inspect_summary_collects_modules_channels_frames_signals_and_hashes() {
        let dir = temp_dir("inspect");
        let ws = create_sample_workspace(&dir, "InspectEcu");
        let summary = ws.inspect_summary().unwrap();

        assert_eq!(summary.autra_version, AUTRA_VERSION);
        assert_eq!(summary.project_name, "InspectEcu");
        assert!(summary.diagnostics.passed);
        assert_eq!(summary.diagnostics.error_count, 0);
        assert!(!summary.modules.is_empty());
        assert_eq!(summary.communication.channel_count, 1);
        assert_eq!(summary.communication.frame_count, 2);
        assert_eq!(summary.communication.signal_count, 2);
        assert_eq!(summary.channels.len(), 1);
        assert_eq!(summary.channels[0].channel_name, "MainCan");
        assert!(!summary.inputs.is_empty());
        assert!(summary.inputs.iter().all(|f| f.sha256.len() == 64));

        let _ = fs::remove_dir_all(&dir);
    }
}
