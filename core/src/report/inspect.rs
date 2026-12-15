use super::{
    AUTRA_VERSION, ModuleDiagnosticSummary, ReportInputFile, build_validation_report,
    module_name_from_definition,
};
use crate::Workspace;
use crate::dbc::WorkspaceDbcChannelInfo;
use crate::message::LocalizedText;
use crate::project_model::RuleSetIdentity;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const PROJECT_INSPECT_FORMAT_VERSION: u32 = 1;
pub const PROJECT_INSPECT_SCHEMA: &str = "autra-project-inspect-v1";

/// Communication totals across CAN channels, frames, signals, and PDUs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct InspectCommunicationStats {
    pub channel_count: u32,
    pub frame_count: u32,
    pub signal_count: u32,
    pub pdu_count: u32,
}

/// Validation diagnostic counts included in `autra inspect --json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct InspectDiagnosticsStats {
    pub passed: bool,
    pub total: u32,
    pub error_count: u32,
    pub warning_count: u32,
    pub info_count: u32,
    pub by_module: Vec<ModuleDiagnosticSummary>,
    pub by_source: BTreeMap<String, u32>,
}

/// Configured AUTOSAR ECU diagnostic/persistence entry counts (Dcm/Dem/NvM).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct InspectEcuDiagnosticsStats {
    pub dcm_services: u32,
    pub dids: u32,
    pub dem_events: u32,
    pub nvm_blocks: u32,
}

/// Machine-readable project summary emitted by `autra inspect <project> --json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ProjectInspectSummary {
    pub format_version: u32,
    pub schema: String,
    pub autra_version: String,
    pub project_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_path: Option<String>,
    pub release: String,
    pub profile: String,
    pub integration_candidate: bool,
    pub application_initialized: bool,
    pub dirty: bool,
    pub rule_set_identity: RuleSetIdentity,
    pub definition_fingerprint: String,
    pub input_fingerprint: String,
    pub inputs: Vec<ReportInputFile>,
    pub modules: Vec<String>,
    pub channels: Vec<WorkspaceDbcChannelInfo>,
    pub communication: InspectCommunicationStats,
    pub ecu_diagnostics: InspectEcuDiagnosticsStats,
    pub diagnostics: InspectDiagnosticsStats,
}

impl ProjectInspectSummary {
    pub fn to_json_pretty(&self) -> Result<String, LocalizedText> {
        let mut text = serde_json::to_string_pretty(self)
            .map_err(|err| LocalizedText::from(err.to_string()))?;
        text.push('\n');
        Ok(text)
    }
}

pub(crate) fn build_project_inspect_summary(
    workspace: &Workspace,
) -> Result<ProjectInspectSummary, LocalizedText> {
    let report = build_validation_report(workspace)?;
    let view = workspace.view();
    let projection = workspace.project_projection(&report.input_fingerprint)?;

    let mut modules: BTreeSet<String> = BTreeSet::new();
    let mut pdu_count = 0u32;
    let mut dcm_services = 0u32;
    let mut dids = 0u32;
    let mut dem_events = 0u32;
    let mut nvm_blocks = 0u32;

    for obj in &projection.objects {
        if obj.kind == "ECUC-MODULE-CONFIGURATION-VALUES" {
            let name = module_name_from_definition(obj.definition_id.as_deref())
                .unwrap_or_else(|| obj.short_name.clone());
            modules.insert(name);
        }
        if obj.kind == "I-SIGNAL-I-PDU" {
            pdu_count = pdu_count.saturating_add(1);
        }
        if let Some(def) = obj.definition_id.as_deref() {
            if def.ends_with("/DcmDsdService") {
                dcm_services = dcm_services.saturating_add(1);
            } else if def.ends_with("/DcmDspDid") {
                dids = dids.saturating_add(1);
            } else if def.ends_with("/DemEventParameter") {
                dem_events = dem_events.saturating_add(1);
            } else if def.ends_with("/NvMBlockDescriptor") {
                nvm_blocks = nvm_blocks.saturating_add(1);
            }
        }
    }

    let channels = workspace.list_dbc_channels().unwrap_or_default();
    let frame_count = channels
        .iter()
        .fold(0u32, |acc, ch| acc.saturating_add(ch.frame_count));
    let signal_count = channels
        .iter()
        .fold(0u32, |acc, ch| acc.saturating_add(ch.signal_count));

    Ok(ProjectInspectSummary {
        format_version: PROJECT_INSPECT_FORMAT_VERSION,
        schema: PROJECT_INSPECT_SCHEMA.to_owned(),
        autra_version: AUTRA_VERSION.to_owned(),
        project_name: report.project_name,
        project_path: report.project_path,
        release: report.release,
        profile: report.profile,
        integration_candidate: view.integration_candidate,
        application_initialized: view.application_initialized,
        dirty: view.dirty,
        rule_set_identity: report.rule_set_identity,
        definition_fingerprint: report.definition_fingerprint,
        input_fingerprint: report.input_fingerprint,
        inputs: report.inputs,
        modules: modules.into_iter().collect(),
        communication: InspectCommunicationStats {
            channel_count: channels.len() as u32,
            frame_count,
            signal_count,
            pdu_count,
        },
        channels,
        ecu_diagnostics: InspectEcuDiagnosticsStats {
            dcm_services,
            dids,
            dem_events,
            nvm_blocks,
        },
        diagnostics: InspectDiagnosticsStats {
            passed: report.passed,
            total: report.summary.total,
            error_count: report.summary.error_count,
            warning_count: report.summary.warning_count,
            info_count: report.summary.info_count,
            by_module: report.summary.by_module,
            by_source: report.summary.by_source,
        },
    })
}
