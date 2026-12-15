use super::{ReportDiagnostic, ValidationReport};
use crate::message::LocalizedText;
use crate::model::Severity;
use serde::Serialize;
use std::collections::BTreeMap;

pub(crate) const SARIF_SCHEMA_URI: &str = "https://json.schemastore.org/sarif-2.1.0.json";
pub(crate) const SARIF_VERSION: &str = "2.1.0";
const AUTRA_INFO_URI: &str = "https://github.com/g1331/autra";

#[derive(Serialize)]
struct SarifLog<'a> {
    #[serde(rename = "$schema")]
    schema: &'static str,
    version: &'static str,
    runs: Vec<SarifRun<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifRun<'a> {
    tool: SarifTool<'a>,
    invocations: Vec<SarifInvocation>,
    artifacts: Vec<SarifArtifact>,
    results: Vec<SarifResult>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifTool<'a> {
    driver: SarifDriver<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifDriver<'a> {
    name: &'static str,
    full_name: String,
    version: &'a str,
    semantic_version: &'a str,
    information_uri: &'static str,
    rules: Vec<SarifRule>,
    properties: serde_json::Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifRule {
    id: String,
    name: String,
    short_description: SarifMessage,
    default_configuration: SarifRuleConfiguration,
    properties: serde_json::Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifRuleConfiguration {
    level: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifInvocation {
    execution_successful: bool,
    properties: serde_json::Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifArtifact {
    location: SarifArtifactLocation,
    length: u64,
    hashes: BTreeMap<&'static str, String>,
    roles: Vec<&'static str>,
    properties: serde_json::Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifArtifactLocation {
    uri: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    index: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifPhysicalLocation {
    artifact_location: SarifArtifactLocation,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifLogicalLocation {
    name: String,
    fully_qualified_name: String,
    kind: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifLocation {
    #[serde(skip_serializing_if = "Option::is_none")]
    physical_location: Option<SarifPhysicalLocation>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    logical_locations: Vec<SarifLogicalLocation>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifMessage {
    text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifResult {
    rule_id: String,
    rule_index: usize,
    level: &'static str,
    message: SarifMessage,
    locations: Vec<SarifLocation>,
    properties: serde_json::Value,
}

fn sarif_level(severity: &Severity) -> &'static str {
    match severity {
        Severity::Error => "error",
        Severity::Warning => "warning",
        Severity::Info => "note",
    }
}

fn encode_uri_segment_path(raw: &str) -> String {
    let normalized = raw.replace('\\', "/");
    let mut encoded = String::with_capacity(normalized.len());
    for byte in normalized.bytes() {
        let unreserved =
            byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~' | b'/' | b':');
        if unreserved {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn short_name_of(path: &str) -> String {
    path.rsplit('/')
        .find(|segment| !segment.is_empty())
        .unwrap_or(path)
        .to_owned()
}

fn build_rule_entry(diag: &ReportDiagnostic) -> SarifRule {
    SarifRule {
        id: diag.rule_id.clone(),
        name: diag.code.clone(),
        short_description: SarifMessage {
            text: format!("{} ({} / {})", diag.code, diag.module, diag.scope),
        },
        default_configuration: SarifRuleConfiguration {
            level: sarif_level(&diag.severity),
        },
        properties: serde_json::json!({
            "code": diag.code,
            "scope": diag.scope,
            "source": diag.source.as_str(),
            "module": diag.module,
        }),
    }
}

pub(crate) fn render_sarif_json(report: &ValidationReport) -> Result<String, LocalizedText> {
    let mut artifact_index_by_uri: BTreeMap<String, usize> = BTreeMap::new();
    let mut artifacts = Vec::with_capacity(report.inputs.len());
    for (index, input) in report.inputs.iter().enumerate() {
        let uri = encode_uri_segment_path(&input.logical_path);
        artifact_index_by_uri.insert(uri.clone(), index);
        let mut hashes = BTreeMap::new();
        hashes.insert("sha-256", input.sha256.clone());
        artifacts.push(SarifArtifact {
            location: SarifArtifactLocation { uri, index: None },
            length: input.size_bytes,
            hashes,
            roles: vec!["analysisTarget"],
            properties: serde_json::json!({
                "kind": input.kind.as_str(),
                "logicalPath": input.logical_path,
                "readonly": input.readonly,
            }),
        });
    }

    let mut rule_index_by_id: BTreeMap<String, usize> = BTreeMap::new();
    let mut rules: Vec<SarifRule> = Vec::new();
    let mut results = Vec::with_capacity(report.diagnostics.len());

    for diag in &report.diagnostics {
        let rule_index = if let Some(&existing) = rule_index_by_id.get(&diag.rule_id) {
            existing
        } else {
            let next = rules.len();
            rule_index_by_id.insert(diag.rule_id.clone(), next);
            rules.push(build_rule_entry(diag));
            next
        };

        let physical_location = diag.file.as_deref().map(|file| {
            let uri = encode_uri_segment_path(file);
            let index = artifact_index_by_uri.get(&uri).copied();
            SarifPhysicalLocation {
                artifact_location: SarifArtifactLocation { uri, index },
            }
        });

        let mut logical_locations = Vec::new();
        if let Some(path) = &diag.path {
            logical_locations.push(SarifLogicalLocation {
                name: short_name_of(path),
                fully_qualified_name: path.clone(),
                kind: "object",
            });
        } else if physical_location.is_none() {
            logical_locations.push(SarifLogicalLocation {
                name: report.project_name.clone(),
                fully_qualified_name: report.project_name.clone(),
                kind: "project",
            });
        }

        let message_text = match &diag.remedy {
            Some(remedy) => format!("{} Remedy: {}", diag.message, remedy),
            None => diag.message.clone(),
        };

        results.push(SarifResult {
            rule_id: diag.rule_id.clone(),
            rule_index,
            level: sarif_level(&diag.severity),
            message: SarifMessage { text: message_text },
            locations: vec![SarifLocation {
                physical_location,
                logical_locations,
            }],
            properties: serde_json::json!({
                "id": diag.id,
                "source": diag.source.as_str(),
                "scope": diag.scope,
                "category": diag.category,
                "code": diag.code,
                "module": diag.module,
                "path": diag.path,
                "remedy": diag.remedy,
                "witness": diag.witness,
            }),
        });
    }

    let log = SarifLog {
        schema: SARIF_SCHEMA_URI,
        version: SARIF_VERSION,
        runs: vec![SarifRun {
            tool: SarifTool {
                driver: SarifDriver {
                    name: "Autra",
                    full_name: format!("Autra {}", report.autra_version),
                    version: &report.autra_version,
                    semantic_version: &report.autra_version,
                    information_uri: AUTRA_INFO_URI,
                    rules,
                    properties: serde_json::json!({
                        "autraVersion": report.autra_version,
                        "projectName": report.project_name,
                        "release": report.release,
                        "profile": report.profile,
                        "ruleSetIdentity": report.rule_set_identity,
                        "definitionFingerprint": report.definition_fingerprint,
                        "inputFingerprint": report.input_fingerprint,
                        "verdict": report.verdict,
                        "passed": report.passed,
                        "manifest": report.manifest,
                    }),
                },
            },
            invocations: vec![SarifInvocation {
                execution_successful: true,
                properties: serde_json::json!({
                    "verdict": report.verdict,
                    "passed": report.passed,
                    "errorCount": report.summary.error_count,
                    "warningCount": report.summary.warning_count,
                    "infoCount": report.summary.info_count,
                    "totalDiagnostics": report.summary.total,
                }),
            }],
            artifacts,
            results,
        }],
    };

    let mut json =
        serde_json::to_string_pretty(&log).map_err(|err| LocalizedText::from(err.to_string()))?;
    json.push('\n');
    Ok(json)
}
