//! Desktop transactional LDF workspace import: validation, candidate resolution,
//! red/green multi-file diff preview, and atomic single-step Undo/Redo commit.

use super::import::{
    LdfImportOptions, merge_ecuc_pdus_into_xml, render_lin_ecuc_arxml_for_workspace,
};
use super::parse::parse_ldf;
use super::{LdfDiagnosticSeverity, LdfScheduleSlotKind, ParsedLdf};
use crate::Workspace;
use crate::arxml::NewWorkspaceSource;
use crate::dbc::xml_escape;
use crate::message::LocalizedText;
use crate::model::{SavePreviewFile, WorkspaceView};
use crate::project_model::ValueState;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

const MAX_LDF_BYTES: usize = 50 * 1024 * 1024;
const SUPPORTED_VERSIONS: [&str; 2] = ["2.1", "2.2"];

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LdfWorkspaceImportRequest {
    pub ldf_path: String,
    #[serde(default)]
    pub channel_name: Option<String>,
    #[serde(default)]
    pub package_name: Option<String>,
    #[serde(default)]
    pub lin_channel_id: Option<u8>,
    #[serde(default = "default_true")]
    pub include_trcv: bool,
    #[serde(default)]
    pub trcv_channel_id: Option<u8>,
    #[serde(default)]
    pub mcu_clock_ref: Option<String>,
    #[serde(default)]
    pub comm_channel_ref: Option<String>,
    #[serde(default)]
    pub ecuc_pdu_collection_path: Option<String>,
    #[serde(default)]
    pub allow_partial_import: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum LdfCommChannelMode {
    Existing,
    AutoCreate,
    Ambiguous,
    Missing,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LdfWorkspaceDiagnostic {
    pub severity: LdfDiagnosticSeverity,
    pub code: String,
    pub line: u32,
    pub file_name: String,
    pub object: Option<String>,
    pub raw_message: String,
    pub message: LocalizedText,
    pub remedy: LocalizedText,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LdfImportBlocker {
    pub code: String,
    pub line: Option<u32>,
    pub object: Option<String>,
    pub file_path: Option<String>,
    pub original_value: Option<String>,
    pub target_value: Option<String>,
    pub message: LocalizedText,
    pub remedy: LocalizedText,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LdfTimingQuantizationNote {
    pub schedule_name: String,
    pub slot_index: u32,
    pub line: u32,
    pub configured_delay_ms: f64,
    pub main_period_ms: f64,
    pub effective_ticks: u32,
    pub effective_delay_ms: f64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LdfUnconsumedSectionInfo {
    pub section_name: String,
    pub line: u32,
    pub item_count: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LdfWorkspaceCandidates {
    pub mcu_clocks: Vec<String>,
    pub comm_lin_channels: Vec<String>,
    pub ecuc_pdu_collections: Vec<String>,
    pub suggested_channel_name: String,
    pub suggested_lin_channel_id: u8,
    pub suggested_trcv_channel_id: u8,
    pub suggested_package_name: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LdfWorkspaceImportStats {
    pub protocol_version: String,
    pub language_version: String,
    pub speed_bps: u32,
    pub master_node: String,
    pub master_timebase_ms: f64,
    pub master_jitter_ms: f64,
    pub in_file_slave_count: u32,
    pub in_file_signal_count: u32,
    pub in_file_frame_count: u32,
    pub in_file_schedule_count: u32,
    pub in_file_diagnostic_slot_count: u32,
    pub will_write_frame_count: u32,
    pub will_write_schedule_count: u32,
    pub will_write_diagnostic_slot_count: u32,
    pub will_write_pdu_count: u32,
    pub omitted_slot_count: u32,
    pub effective_channel_name: String,
    pub effective_package_name: String,
    pub effective_lin_channel_id: u8,
    pub effective_trcv_channel_id: u8,
    pub include_trcv: bool,
    pub effective_target_file: String,
    pub effective_lin_if_channel_path: String,
    pub effective_mcu_clock_ref: Option<String>,
    pub effective_comm_channel_ref: Option<String>,
    pub comm_channel_mode: LdfCommChannelMode,
    pub auto_created_comm_channel_id: Option<u8>,
    pub effective_ecuc_pdu_collection_path: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LdfWorkspaceImportPreview {
    pub revision: String,
    pub ldf_file_name: String,
    pub ldf_path: String,
    pub ldf_sha256: String,
    pub source_lines: Vec<String>,
    pub can_apply: bool,
    pub has_changes: bool,
    pub requires_partial_import_confirmation: bool,
    pub stats: LdfWorkspaceImportStats,
    pub candidates: LdfWorkspaceCandidates,
    pub diagnostics: Vec<LdfWorkspaceDiagnostic>,
    pub blockers: Vec<LdfImportBlocker>,
    pub quantization_notes: Vec<LdfTimingQuantizationNote>,
    pub unconsumed_sections: Vec<LdfUnconsumedSectionInfo>,
    pub files: Vec<SavePreviewFile>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LdfWorkspaceImportApplyStats {
    pub channel_name: String,
    pub lin_if_channel_path: String,
    pub changed_files: Vec<String>,
    pub frame_count: u32,
    pub schedule_table_count: u32,
}

struct ComputedWorkspaceLdfImport {
    preview: LdfWorkspaceImportPreview,
    replacements: BTreeMap<usize, String>,
    additions: Vec<NewWorkspaceSource>,
}

fn sanitize_short_name(raw: &str, fallback: &str) -> String {
    let mut out = String::new();
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let trimmed = out.trim_matches('_');
    if trimmed.is_empty() || trimmed.as_bytes()[0].is_ascii_digit() {
        format!("{fallback}_{trimmed}")
    } else {
        trimmed.to_owned()
    }
}

fn read_ldf_bounded(path: &Path) -> Result<(String, String), LocalizedText> {
    if path.as_os_str().is_empty() {
        return Err(crate::product_message!("backend.ldf.file_required"));
    }
    let bytes = crate::arxml::read_bounded_file(path)?;
    if bytes.len() > MAX_LDF_BYTES {
        return Err(crate::product_message!(
            "backend.ldf.file_too_large",
            "path" => path.display()
        ));
    }
    let sha = hex::encode(Sha256::digest(&bytes));
    let text = crate::network_text::decode(&bytes).into_owned();
    Ok((text, sha))
}

fn count_section_items(source: &str, section_line: usize) -> Option<u32> {
    let lines: Vec<&str> = source.lines().collect();
    let start_idx = section_line.saturating_sub(1);
    if start_idx >= lines.len() {
        return None;
    }
    let mut depth = 0i32;
    let mut started = false;
    let mut count = 0u32;
    for line in &lines[start_idx..] {
        let stripped = line.split("//").next().unwrap_or("").trim();
        for ch in stripped.chars() {
            if ch == '{' {
                depth += 1;
                started = true;
            } else if ch == '}' {
                depth -= 1;
            }
        }
        if started && depth == 1 && stripped.contains(':') {
            count = count.saturating_add(1);
        }
        if started && depth <= 0 {
            return Some(count);
        }
    }
    None
}

fn extract_section_name(raw_message: &str) -> String {
    if raw_message.contains("Event_triggered_frames") {
        "Event_triggered_frames".into()
    } else if raw_message.contains("Sporadic_frames") {
        "Sporadic_frames".into()
    } else if raw_message.contains("Configurable_frames") {
        "Configurable_frames".into()
    } else {
        raw_message
            .split('\'')
            .nth(1)
            .unwrap_or("section")
            .to_owned()
    }
}

fn localize_ldf_diagnostic(
    code: &str,
    line: usize,
    raw_message: &str,
    file_name: &str,
) -> (LocalizedText, LocalizedText, Option<String>) {
    let line_str = line.to_string();
    match code {
        "LDF_UNCONSUMED_SECTION" => {
            let section = extract_section_name(raw_message);
            (
                crate::product_message!(
                    "backend.ldf.diag.unconsumed_section",
                    "line" => &line_str,
                    "section" => &section
                ),
                crate::product_message!("backend.ldf.remedy.unconsumed_section"),
                Some(section),
            )
        }
        "LDF_UNCONSUMED_SCHEDULE_COMMAND" => (
            crate::product_message!(
                "backend.ldf.diag.unconsumed_schedule_command",
                "line" => &line_str,
                "detail" => raw_message
            ),
            crate::product_message!("backend.ldf.remedy.fix_schedule_source"),
            None,
        ),
        "LDF_UNKNOWN_SCHEDULE_FRAME" => (
            crate::product_message!(
                "backend.ldf.diag.unknown_schedule_frame",
                "line" => &line_str,
                "detail" => raw_message
            ),
            crate::product_message!("backend.ldf.remedy.fix_schedule_source"),
            None,
        ),
        "LDF_UNCONSUMED_CONFIGURABLE_FRAMES" => (
            crate::product_message!(
                "backend.ldf.diag.unconsumed_configurable_frames",
                "line" => &line_str
            ),
            crate::product_message!("backend.ldf.remedy.unconsumed_section"),
            Some("Configurable_frames".into()),
        ),
        _ => (
            crate::product_message!(
                "backend.ldf.diag.generic",
                "file" => file_name,
                "line" => &line_str,
                "detail" => raw_message
            ),
            crate::product_message!("backend.ldf.remedy.check_source"),
            None,
        ),
    }
}

fn build_comm_lin_channel_xml(
    channel_short: &str,
    comm_channel_id: u8,
    period_s: &str,
    user_ref: Option<&str>,
) -> String {
    let user_mapping = user_ref
        .map(|uref| {
            format!(
                "    <ECUC-CONTAINER-VALUE>\n      <SHORT-NAME>LinUserMapping_{channel_short}</SHORT-NAME>\n      <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMUserPerChannel</DEFINITION-REF>\n      <REFERENCE-VALUES>\n        <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMUserPerChannel/ComMUserChannel</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">{}</VALUE-REF></ECUC-REFERENCE-VALUE>\n      </REFERENCE-VALUES>\n    </ECUC-CONTAINER-VALUE>\n",
                xml_escape(uref)
            )
        })
        .unwrap_or_default();
    format!(
        "\n            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>{channel_short}</SHORT-NAME>\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel</DEFINITION-REF>\n              <PARAMETER-VALUES>\n                <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-ENUMERATION-PARAM-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMBusType</DEFINITION-REF><VALUE>COMM_BUS_TYPE_LIN</VALUE></ECUC-TEXTUAL-PARAM-VALUE>\n                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMChannelId</DEFINITION-REF><VALUE>{comm_channel_id}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>\n                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-FLOAT-PARAM-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMMainFunctionPeriod</DEFINITION-REF><VALUE>{period_s}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>\n                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-BOOLEAN-PARAM-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMFullCommRequestNotificationEnabled</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>\n                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-BOOLEAN-PARAM-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNoCom</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>\n                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-BOOLEAN-PARAM-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNoWakeup</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>\n                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-BOOLEAN-PARAM-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNoWakeUpInhibitionNvmStorage</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>\n              </PARAMETER-VALUES>\n              <SUB-CONTAINERS>\n                <ECUC-CONTAINER-VALUE>\n                  <SHORT-NAME>NetworkManagement</SHORT-NAME>\n                  <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNetworkManagement</DEFINITION-REF>\n                  <PARAMETER-VALUES>\n                    <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-ENUMERATION-PARAM-DEF\">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNetworkManagement/ComMNmVariant</DEFINITION-REF><VALUE>NONE</VALUE></ECUC-TEXTUAL-PARAM-VALUE>\n                  </PARAMETER-VALUES>\n                </ECUC-CONTAINER-VALUE>\n{user_mapping}              </SUB-CONTAINERS>\n            </ECUC-CONTAINER-VALUE>\n"
    )
}

fn build_bswm_lin_port_xml(channel_short: &str, comm_channel_ref: &str) -> String {
    format!(
        "\n            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>CurrentMode{channel_short}</SHORT-NAME>\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort</DEFINITION-REF>\n              <PARAMETER-VALUES>\n                <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-ENUMERATION-PARAM-DEF\">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMRequestProcessing</DEFINITION-REF><VALUE>BSWM_IMMEDIATE</VALUE></ECUC-TEXTUAL-PARAM-VALUE>\n              </PARAMETER-VALUES>\n              <SUB-CONTAINERS>\n                <ECUC-CONTAINER-VALUE>\n                  <SHORT-NAME>Initial</SHORT-NAME>\n                  <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeInitValue</DEFINITION-REF>\n                  <PARAMETER-VALUES>\n                    <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-STRING-PARAM-DEF\">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeInitValue/BswMBswModeInitValue</DEFINITION-REF><VALUE>COMM_NO_COMMUNICATION</VALUE></ECUC-TEXTUAL-PARAM-VALUE>\n                  </PARAMETER-VALUES>\n                </ECUC-CONTAINER-VALUE>\n                <ECUC-CONTAINER-VALUE>\n                  <SHORT-NAME>Source</SHORT-NAME>\n                  <DEFINITION-REF DEST=\"ECUC-CHOICE-CONTAINER-DEF\">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeRequestSource</DEFINITION-REF>\n                  <SUB-CONTAINERS>\n                    <ECUC-CONTAINER-VALUE>\n                      <SHORT-NAME>ComM</SHORT-NAME>\n                      <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeRequestSource/BswMComMIndication</DEFINITION-REF>\n                      <REFERENCE-VALUES>\n                        <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeRequestSource/BswMComMIndication/BswMComMChannelRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">{}</VALUE-REF></ECUC-REFERENCE-VALUE>\n                      </REFERENCE-VALUES>\n                    </ECUC-CONTAINER-VALUE>\n                  </SUB-CONTAINERS>\n                </ECUC-CONTAINER-VALUE>\n              </SUB-CONTAINERS>\n            </ECUC-CONTAINER-VALUE>\n",
        xml_escape(comm_channel_ref)
    )
}

fn splice_container_into_subcontainers(
    xml: &str,
    parent_def_suffix: &str,
    snippet: &str,
) -> Option<String> {
    let doc = roxmltree::Document::parse(xml).ok()?;
    let parent = doc.descendants().find(|n| {
        n.has_tag_name("ECUC-CONTAINER-VALUE")
            && n.children()
                .find(|c| c.has_tag_name("DEFINITION-REF"))
                .and_then(|c| c.text())
                .is_some_and(|d| d.ends_with(parent_def_suffix))
    })?;
    let sub = parent
        .children()
        .find(|c| c.has_tag_name("SUB-CONTAINERS"))?;
    let insert_pos = xml[..sub.range().end].rfind("</SUB-CONTAINERS>")?;
    let mut updated = xml.to_owned();
    updated.insert_str(insert_pos, snippet);
    Some(updated)
}

fn enable_bswm_linsm(xml: &str) -> String {
    let Ok(doc) = roxmltree::Document::parse(xml) else {
        return xml.to_owned();
    };
    let Some(param) = doc.descendants().find(|n| {
        n.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE")
            && n.children().any(|c| {
                c.has_tag_name("DEFINITION-REF")
                    && c.text().map(str::trim)
                        == Some("/AUTOSAR/EcucDefs/BswM/BswMGeneral/BswMLinSMEnabled")
            })
    }) else {
        return xml.to_owned();
    };
    let mut updated = xml.to_owned();
    if let Some(value) = param.children().find(|c| c.has_tag_name("VALUE")) {
        if let Some(text) = value.children().find(|c| c.is_text())
            && matches!(text.text().map(str::trim), Some("false" | "0"))
        {
            updated.replace_range(text.range(), "true");
        }
    } else if let Some(end) = xml[param.range()].rfind("</") {
        updated.insert_str(param.range().start + end, "<VALUE>true</VALUE>");
    }
    updated
}

fn clone_comm_main_function_in_rte(
    xml: &str,
    template_short: &str,
    new_short: &str,
) -> Option<String> {
    let template_symbol = format!("ComM_MainFunction_{template_short}");
    let new_symbol = format!("ComM_MainFunction_{new_short}");
    if xml.contains(&new_symbol) {
        return Some(xml.to_owned());
    }
    let doc = roxmltree::Document::parse(xml).ok()?;
    let template_node = doc.descendants().find(|n| {
        n.has_tag_name("ECUC-CONTAINER-VALUE")
            && n.children()
                .find(|c| c.has_tag_name("SHORT-NAME"))
                .and_then(|c| c.text())
                == Some(template_symbol.as_str())
    })?;
    // Find the position value inside template_node so we place the new mapping right after it.
    let template_pos = template_node
        .descendants()
        .find(|n| {
            n.children()
                .find(|c| c.has_tag_name("DEFINITION-REF"))
                .and_then(|c| c.text())
                .is_some_and(|d| d.ends_with("/RteBswPositionInTask"))
        })
        .and_then(|n| n.children().find(|c| c.has_tag_name("VALUE")))
        .and_then(|v| v.text())
        .and_then(|t| t.trim().parse::<usize>().ok())
        .unwrap_or(0);
    let target_pos = template_pos + 1;

    let mut updated = xml.to_owned();
    let mut shifts: Vec<(std::ops::Range<usize>, usize)> = doc
        .descendants()
        .filter(|n| {
            n.children()
                .find(|c| c.has_tag_name("DEFINITION-REF"))
                .and_then(|c| c.text())
                .is_some_and(|d| {
                    d.ends_with("/RteBswPositionInTask") || d.ends_with("/RtePositionInTask")
                })
        })
        .filter_map(|n| n.children().find(|c| c.has_tag_name("VALUE")))
        .filter_map(|v| {
            let num = v.text()?.trim().parse::<usize>().ok()?;
            (num >= target_pos).then(|| (v.range(), num + 1))
        })
        .collect();
    shifts.sort_by_key(|a| std::cmp::Reverse(a.0.start));
    for (range, next_pos) in shifts {
        updated.replace_range(range, &format!("<VALUE>{next_pos}</VALUE>"));
    }

    let doc2 = roxmltree::Document::parse(&updated).ok()?;
    let template_node2 = doc2.descendants().find(|n| {
        n.has_tag_name("ECUC-CONTAINER-VALUE")
            && n.children()
                .find(|c| c.has_tag_name("SHORT-NAME"))
                .and_then(|c| c.text())
                == Some(template_symbol.as_str())
    })?;
    let mut cloned = updated[template_node2.range()].replace(&template_symbol, &new_symbol);
    let old_val = format!("<VALUE>{template_pos}</VALUE>");
    let new_val = format!("<VALUE>{target_pos}</VALUE>");
    if let Some(pos_ref) = cloned.find("RteBswPositionInTask")
        && let Some(rel) = cloned[pos_ref..].find(&old_val)
    {
        cloned.replace_range(pos_ref + rel..pos_ref + rel + old_val.len(), &new_val);
    }
    updated.insert_str(template_node2.range().end, &format!("\n{cloned}"));
    Some(updated)
}

fn clone_comm_main_function_in_bsw(
    xml: &str,
    template_short: &str,
    new_short: &str,
) -> Option<String> {
    let template_symbol = format!("ComM_MainFunction_{template_short}");
    let new_symbol = format!("ComM_MainFunction_{new_short}");
    if !xml.contains(&template_symbol) {
        return None;
    }
    let doc = roxmltree::Document::parse(xml).ok()?;
    let mut edits: Vec<(usize, String)> = Vec::new();
    for node in doc.descendants().filter(|n| n.is_element()) {
        let short = node
            .children()
            .find(|c| c.has_tag_name("SHORT-NAME"))
            .and_then(|c| c.text());
        // A co-located RTE mapping has the same short name as the BSW entry.
        if node.has_tag_name("ECUC-CONTAINER-VALUE") {
            continue;
        }
        if node.has_tag_name("BSW-MODULE-ENTRY") && short == Some(new_symbol.as_str()) {
            return None;
        }
        let is_entry_ref = node.has_tag_name("BSW-MODULE-ENTRY-REF-CONDITIONAL")
            && node
                .children()
                .find(|c| c.has_tag_name("BSW-MODULE-ENTRY-REF"))
                .and_then(|c| c.text())
                .is_some_and(|r| r.ends_with(&format!("/{template_symbol}")));
        if short.is_some_and(|s| {
            s == template_symbol
                || s.strip_prefix(&template_symbol)
                    .is_some_and(|tail| tail.starts_with('_'))
        }) || is_entry_ref
        {
            edits.push((
                node.range().end,
                format!(
                    "\n{}",
                    xml[node.range()].replace(&template_symbol, &new_symbol)
                ),
            ));
        }
    }
    if edits.is_empty() {
        return None;
    }
    edits.sort_by_key(|a| std::cmp::Reverse(a.0));
    let mut updated = xml.to_owned();
    for (pos, chunk) in edits {
        updated.insert_str(pos, &chunk);
    }
    Some(updated)
}

fn compute_workspace_import(
    workspace: &Workspace,
    request: &LdfWorkspaceImportRequest,
    override_source: Option<(&str, &str)>,
) -> Result<ComputedWorkspaceLdfImport, LocalizedText> {
    workspace.ensure_current_for_edit()?;
    if workspace.is_layered_project() {
        return Err(crate::product_message!(
            "backend.dbc.delta.layered_project_unsupported"
        ));
    }

    let ldf_path_trimmed = request.ldf_path.trim();
    let (ldf_text, ldf_sha256) = match override_source {
        Some((text, sha)) => (text.to_owned(), sha.to_owned()),
        None => read_ldf_bounded(Path::new(ldf_path_trimmed))?,
    };
    let ldf_file_name = Path::new(ldf_path_trimmed)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("input.ldf")
        .to_owned();
    let source_lines: Vec<String> = ldf_text.lines().map(str::to_owned).collect();

    let parsed: ParsedLdf = parse_ldf(&ldf_text).map_err(|err| {
        crate::product_message!(
            "backend.ldf.parse_failed",
            "file" => &ldf_file_name,
            "line" => err.line.to_string(),
            "detail" => &err.message
        )
    })?;

    let ws_fp = workspace.input_fingerprint()?;
    let projection = workspace.project_projection(&ws_fp)?;
    let source_files = workspace.source_files_with_paths();

    let mut mcu_clocks: Vec<String> = projection
        .objects
        .iter()
        .filter(|o| {
            o.definition_id
                .as_deref()
                .is_some_and(|d| d.ends_with("/McuClockReferencePoint"))
        })
        .map(|o| o.path.clone())
        .collect();
    mcu_clocks.sort();

    let mut comm_lin_channels: Vec<String> = projection
        .objects
        .iter()
        .filter(|o| {
            o.definition_id
                .as_deref()
                .is_some_and(|d| d.ends_with("/ComMChannel"))
                && projection.fields.iter().any(|f| {
                    f.object_id == o.object_id
                        && f.definition.definition_id.ends_with("/ComMBusType")
                        && matches!(
                            &f.current,
                            ValueState::Explicit { value } if value.lexeme == "COMM_BUS_TYPE_LIN"
                        )
                })
        })
        .map(|o| o.path.clone())
        .collect();
    comm_lin_channels.sort();

    let mut ecuc_pdu_collections: Vec<String> = projection
        .objects
        .iter()
        .filter(|o| {
            o.definition_id
                .as_deref()
                .is_some_and(|d| d.ends_with("/EcucPduCollection"))
        })
        .map(|o| o.path.clone())
        .collect();
    ecuc_pdu_collections.sort();

    let used_lin_channel_ids: BTreeSet<u8> = projection
        .fields
        .iter()
        .filter(|f| f.definition.definition_id.ends_with("/LinChannelId"))
        .filter_map(|f| match &f.current {
            ValueState::Explicit { value } => value.lexeme.trim().parse::<u8>().ok(),
            _ => None,
        })
        .collect();
    let suggested_lin_channel_id = (0u8..=u8::MAX)
        .find(|id| !used_lin_channel_ids.contains(id))
        .unwrap_or(0);

    let used_trcv_channel_ids: BTreeSet<u8> = projection
        .fields
        .iter()
        .filter(|f| f.definition.definition_id.ends_with("/LinTrcvChannelId"))
        .filter_map(|f| match &f.current {
            ValueState::Explicit { value } => value.lexeme.trim().parse::<u8>().ok(),
            _ => None,
        })
        .collect();
    let suggested_trcv_channel_id = (0u8..=u8::MAX)
        .find(|id| !used_trcv_channel_ids.contains(id))
        .unwrap_or(0);

    let suggested_package_name = if projection
        .objects
        .iter()
        .any(|o| o.path.starts_with("/Configuration/"))
    {
        "Configuration".to_owned()
    } else {
        "LinConfig".to_owned()
    };

    let raw_channel = request
        .channel_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(parsed.channel_name.as_deref())
        .unwrap_or("LinChannel0");
    let effective_channel_name = sanitize_short_name(raw_channel, "LinCh");
    let effective_package_name = request
        .package_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|p| sanitize_short_name(p, "LinConfig"))
        .unwrap_or_else(|| suggested_package_name.clone());
    let effective_lin_channel_id = request.lin_channel_id.unwrap_or(suggested_lin_channel_id);
    let effective_trcv_channel_id = request.trcv_channel_id.unwrap_or(suggested_trcv_channel_id);

    let mut blockers: Vec<LdfImportBlocker> = Vec::new();
    let mut diagnostics: Vec<LdfWorkspaceDiagnostic> = Vec::new();
    let mut quantization_notes: Vec<LdfTimingQuantizationNote> = Vec::new();
    let mut unconsumed_sections: Vec<LdfUnconsumedSectionInfo> = Vec::new();

    // 1. Strict 2.1 / 2.2 protocol & language version enforcement
    if !SUPPORTED_VERSIONS.contains(&parsed.protocol_version.as_str())
        || !SUPPORTED_VERSIONS.contains(&parsed.language_version.as_str())
    {
        let version_label = format!("{} / {}", parsed.protocol_version, parsed.language_version);
        blockers.push(LdfImportBlocker {
            code: "LDF_UNSUPPORTED_VERSION".into(),
            line: Some(1),
            object: Some(version_label.clone()),
            file_path: Some(ldf_file_name.clone()),
            original_value: Some(version_label.clone()),
            target_value: Some("2.1 / 2.2".into()),
            message: crate::product_message!(
                "backend.ldf.blocker.unsupported_version",
                "version" => &version_label
            ),
            remedy: crate::product_message!("backend.ldf.remedy.unsupported_version"),
        });
    }

    // 2. Collect parser diagnostics + classify unconsumed sections & dropped schedule commands
    let mut requires_partial_import_confirmation = false;
    let mut omitted_slot_count = 0u32;

    for diag in &parsed.diagnostics {
        let (msg, remedy, obj) =
            localize_ldf_diagnostic(&diag.code, diag.line, &diag.message, &ldf_file_name);
        diagnostics.push(LdfWorkspaceDiagnostic {
            severity: diag.severity,
            code: diag.code.clone(),
            line: u32::try_from(diag.line).unwrap_or(0),
            file_name: ldf_file_name.clone(),
            object: obj.clone(),
            raw_message: diag.message.clone(),
            message: msg,
            remedy,
        });
        if diag.code == "LDF_UNCONSUMED_SECTION" {
            requires_partial_import_confirmation = true;
            let section_name = obj.unwrap_or_else(|| extract_section_name(&diag.message));
            unconsumed_sections.push(LdfUnconsumedSectionInfo {
                section_name,
                line: u32::try_from(diag.line).unwrap_or(0),
                item_count: count_section_items(&ldf_text, diag.line),
            });
        }
    }

    // 3. Timing truncation, dropped schedule slots, and index saturation checks
    if parsed.master.timebase_ms < 1.0 || parsed.master.timebase_ms > 255.0 {
        let orig = format!("{} ms", parsed.master.timebase_ms);
        let target = format!("{} ms", parsed.master.timebase_ms.clamp(1.0, 255.0));
        blockers.push(LdfImportBlocker {
            code: "LDF_TIMING_OUT_OF_RANGE".into(),
            line: None,
            object: Some(parsed.master.name.clone()),
            file_path: Some(ldf_file_name.clone()),
            original_value: Some(orig.clone()),
            target_value: Some(target.clone()),
            message: crate::product_message!(
                "backend.ldf.blocker.timing_out_of_range",
                "object" => &parsed.master.name,
                "original" => &orig,
                "target" => &target
            ),
            remedy: crate::product_message!("backend.ldf.remedy.timing_out_of_range"),
        });
    }
    if parsed.master.jitter_ms < 0.0 || parsed.master.jitter_ms > 255.0 {
        let orig = format!("{} ms", parsed.master.jitter_ms);
        let target = format!("{} ms", parsed.master.jitter_ms.clamp(0.0, 255.0));
        blockers.push(LdfImportBlocker {
            code: "LDF_TIMING_OUT_OF_RANGE".into(),
            line: None,
            object: Some(parsed.master.name.clone()),
            file_path: Some(ldf_file_name.clone()),
            original_value: Some(orig.clone()),
            target_value: Some(target.clone()),
            message: crate::product_message!(
                "backend.ldf.blocker.timing_out_of_range",
                "object" => &parsed.master.name,
                "original" => &orig,
                "target" => &target
            ),
            remedy: crate::product_message!("backend.ldf.remedy.timing_out_of_range"),
        });
    }

    if parsed.schedule_tables.len() > 254 {
        blockers.push(LdfImportBlocker {
            code: "LDF_INDEX_SATURATION".into(),
            line: None,
            object: Some("Schedule_tables".into()),
            file_path: Some(ldf_file_name.clone()),
            original_value: Some(parsed.schedule_tables.len().to_string()),
            target_value: Some("254".into()),
            message: crate::product_message!("backend.ldf.blocker.schedule_table_overflow"),
            remedy: crate::product_message!("backend.ldf.remedy.fix_schedule_source"),
        });
    }

    let known_frames: BTreeSet<&str> = parsed.frames.iter().map(|f| f.name.as_str()).collect();
    let main_period_ms = parsed.master.timebase_ms.max(1.0);
    let mut in_file_diag_slots = 0u32;

    for tbl in &parsed.schedule_tables {
        if tbl.entries.len() > 255 {
            blockers.push(LdfImportBlocker {
                code: "LDF_INDEX_SATURATION".into(),
                line: Some(u32::try_from(tbl.line).unwrap_or(0)),
                object: Some(tbl.name.clone()),
                file_path: Some(ldf_file_name.clone()),
                original_value: Some(tbl.entries.len().to_string()),
                target_value: Some("255".into()),
                message: crate::product_message!(
                    "backend.ldf.blocker.schedule_entry_overflow",
                    "table" => &tbl.name
                ),
                remedy: crate::product_message!("backend.ldf.remedy.fix_schedule_source"),
            });
        }
        for (slot_idx, entry) in tbl.entries.iter().enumerate() {
            match &entry.kind {
                LdfScheduleSlotKind::MasterReq | LdfScheduleSlotKind::SlaveResp => {
                    in_file_diag_slots = in_file_diag_slots.saturating_add(1);
                }
                LdfScheduleSlotKind::UnsupportedCommand(cmd) => {
                    omitted_slot_count = omitted_slot_count.saturating_add(1);
                    let line_u32 = u32::try_from(entry.line).unwrap_or(0);
                    blockers.push(LdfImportBlocker {
                        code: "LDF_SCHEDULE_SLOT_DROPPED".into(),
                        line: Some(line_u32),
                        object: Some(format!("{} / {}", tbl.name, cmd)),
                        file_path: Some(ldf_file_name.clone()),
                        original_value: Some(format!("{} ms", entry.delay_ms)),
                        target_value: None,
                        message: crate::product_message!(
                            "backend.ldf.blocker.schedule_slot_dropped",
                            "table" => &tbl.name,
                            "line" => line_u32.to_string(),
                            "item" => cmd
                        ),
                        remedy: crate::product_message!("backend.ldf.remedy.fix_schedule_source"),
                    });
                }
                LdfScheduleSlotKind::Frame(frame_name) => {
                    if !known_frames.contains(frame_name.as_str()) {
                        omitted_slot_count = omitted_slot_count.saturating_add(1);
                        let line_u32 = u32::try_from(entry.line).unwrap_or(0);
                        blockers.push(LdfImportBlocker {
                            code: "LDF_SCHEDULE_SLOT_DROPPED".into(),
                            line: Some(line_u32),
                            object: Some(format!("{} / {}", tbl.name, frame_name)),
                            file_path: Some(ldf_file_name.clone()),
                            original_value: Some(format!("{} ms", entry.delay_ms)),
                            target_value: None,
                            message: crate::product_message!(
                                "backend.ldf.blocker.schedule_slot_dropped",
                                "table" => &tbl.name,
                                "line" => line_u32.to_string(),
                                "item" => frame_name
                            ),
                            remedy: crate::product_message!(
                                "backend.ldf.remedy.fix_schedule_source"
                            ),
                        });
                    }
                }
            }
            if entry.delay_ms < 1.0 || entry.delay_ms > 255.0 {
                let line_u32 = u32::try_from(entry.line).unwrap_or(0);
                let orig = format!("{} ms", entry.delay_ms);
                let clamped = format!("{} ms", entry.delay_ms.clamp(1.0, 255.0));
                blockers.push(LdfImportBlocker {
                    code: "LDF_TIMING_OUT_OF_RANGE".into(),
                    line: Some(line_u32),
                    object: Some(format!("{}[{}]", tbl.name, slot_idx + 1)),
                    file_path: Some(ldf_file_name.clone()),
                    original_value: Some(orig.clone()),
                    target_value: Some(clamped.clone()),
                    message: crate::product_message!(
                        "backend.ldf.blocker.timing_out_of_range",
                        "object" => format!("{} #{}", tbl.name, slot_idx + 1),
                        "original" => &orig,
                        "target" => &clamped
                    ),
                    remedy: crate::product_message!("backend.ldf.remedy.timing_out_of_range"),
                });
            } else {
                let ticks = (entry.delay_ms / main_period_ms).ceil().max(1.0) as u32;
                let effective_ms = f64::from(ticks) * main_period_ms;
                if (effective_ms - entry.delay_ms).abs() > 1e-6 {
                    quantization_notes.push(LdfTimingQuantizationNote {
                        schedule_name: tbl.name.clone(),
                        slot_index: u32::try_from(slot_idx + 1).unwrap_or(1),
                        line: u32::try_from(entry.line).unwrap_or(0),
                        configured_delay_ms: entry.delay_ms,
                        main_period_ms,
                        effective_ticks: ticks,
                        effective_delay_ms: effective_ms,
                    });
                }
            }
        }
    }

    if requires_partial_import_confirmation && !request.allow_partial_import {
        blockers.push(LdfImportBlocker {
            code: "LDF_PARTIAL_IMPORT_CONFIRMATION_REQUIRED".into(),
            line: unconsumed_sections.first().map(|s| s.line),
            object: unconsumed_sections.first().map(|s| s.section_name.clone()),
            file_path: Some(ldf_file_name.clone()),
            original_value: None,
            target_value: None,
            message: crate::product_message!("backend.ldf.blocker.partial_import_required"),
            remedy: crate::product_message!("backend.ldf.remedy.partial_import_required"),
        });
    }

    // 4. Resolve MCU clock candidate
    let effective_mcu_clock_ref = match request
        .mcu_clock_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(selected) if mcu_clocks.iter().any(|c| c == selected) => Some(selected.to_owned()),
        Some(selected) => {
            blockers.push(LdfImportBlocker {
                code: "LDF_DANGLING_MCU_CLOCK".into(),
                line: None,
                object: Some(selected.to_owned()),
                file_path: None,
                original_value: Some(selected.to_owned()),
                target_value: None,
                message: crate::product_message!(
                    "backend.ldf.blocker.dangling_reference",
                    "target" => selected
                ),
                remedy: crate::product_message!("backend.ldf.remedy.select_valid_candidate"),
            });
            None
        }
        None => match mcu_clocks.as_slice() {
            [only] => Some(only.clone()),
            [] => {
                blockers.push(LdfImportBlocker {
                    code: "LDF_MISSING_MCU_CLOCK".into(),
                    line: None,
                    object: Some("McuClockReferencePoint".into()),
                    file_path: None,
                    original_value: None,
                    target_value: None,
                    message: crate::product_message!("backend.ldf.blocker.missing_mcu_clock"),
                    remedy: crate::product_message!("backend.ldf.remedy.missing_mcu_clock"),
                });
                None
            }
            _ => {
                blockers.push(LdfImportBlocker {
                    code: "LDF_AMBIGUOUS_MCU_CLOCK".into(),
                    line: None,
                    object: Some("McuClockReferencePoint".into()),
                    file_path: None,
                    original_value: None,
                    target_value: None,
                    message: crate::product_message!("backend.ldf.blocker.ambiguous_mcu_clock"),
                    remedy: crate::product_message!("backend.ldf.remedy.select_valid_candidate"),
                });
                None
            }
        },
    };

    // 5. Resolve ComM LIN channel (Coordinator approved Scheme 1)
    let comm_config_sets: Vec<_> = projection
        .objects
        .iter()
        .filter(|o| {
            o.definition_id
                .as_deref()
                .is_some_and(|d| d.ends_with("/ComMConfigSet"))
        })
        .collect();
    let comm_config_source_ids: BTreeSet<&str> = comm_config_sets
        .iter()
        .map(|o| o.source_id.as_str())
        .collect();

    let mut auto_created_comm_channel_id: Option<u8> = None;
    let mut auto_create_comm_source_idx: Option<usize> = None;
    let (comm_channel_mode, effective_comm_channel_ref) = match request
        .comm_channel_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(selected) if comm_lin_channels.iter().any(|c| c == selected) => {
            (LdfCommChannelMode::Existing, Some(selected.to_owned()))
        }
        Some(selected) => {
            blockers.push(LdfImportBlocker {
                code: "LDF_DANGLING_COMM_CHANNEL".into(),
                line: None,
                object: Some(selected.to_owned()),
                file_path: None,
                original_value: Some(selected.to_owned()),
                target_value: None,
                message: crate::product_message!(
                    "backend.ldf.blocker.dangling_reference",
                    "target" => selected
                ),
                remedy: crate::product_message!("backend.ldf.remedy.select_valid_candidate"),
            });
            (LdfCommChannelMode::Missing, None)
        }
        None => match comm_lin_channels.as_slice() {
            [only] => (LdfCommChannelMode::Existing, Some(only.clone())),
            [] => {
                if comm_config_sets.len() == 1 && comm_config_source_ids.len() == 1 {
                    let cfg_set = comm_config_sets[0];
                    let src_idx = projection
                        .sources
                        .iter()
                        .position(|s| s.source_id == cfg_set.source_id);
                    let used_comm_ids: BTreeSet<u8> = projection
                        .fields
                        .iter()
                        .filter(|f| f.definition.definition_id.ends_with("/ComMChannelId"))
                        .filter_map(|f| match &f.current {
                            ValueState::Explicit { value } => {
                                value.lexeme.trim().parse::<u8>().ok()
                            }
                            _ => None,
                        })
                        .collect();
                    let next_comm_id = (0u8..=u8::MAX).find(|id| !used_comm_ids.contains(id));
                    match (src_idx, next_comm_id) {
                        (Some(idx), Some(comm_id)) => {
                            let new_ref = format!("{}/{effective_channel_name}", cfg_set.path);
                            auto_created_comm_channel_id = Some(comm_id);
                            auto_create_comm_source_idx = Some(idx);
                            (LdfCommChannelMode::AutoCreate, Some(new_ref))
                        }
                        _ => {
                            blockers.push(LdfImportBlocker {
                                code: "LDF_COMM_CHANNEL_SATURATION".into(),
                                line: None,
                                object: Some(cfg_set.path.clone()),
                                file_path: None,
                                original_value: None,
                                target_value: None,
                                message: crate::product_message!(
                                    "backend.ldf.blocker.missing_comm_config"
                                ),
                                remedy: crate::product_message!(
                                    "backend.ldf.remedy.missing_comm_config"
                                ),
                            });
                            (LdfCommChannelMode::Missing, None)
                        }
                    }
                } else if comm_config_sets.len() > 1 {
                    blockers.push(LdfImportBlocker {
                        code: "LDF_AMBIGUOUS_COMM_LOCATION".into(),
                        line: None,
                        object: Some(
                            comm_config_sets
                                .iter()
                                .map(|c| c.path.as_str())
                                .collect::<Vec<_>>()
                                .join(", "),
                        ),
                        file_path: None,
                        original_value: None,
                        target_value: None,
                        message: crate::product_message!(
                            "backend.ldf.blocker.ambiguous_comm_location"
                        ),
                        remedy: crate::product_message!(
                            "backend.ldf.remedy.ambiguous_comm_location"
                        ),
                    });
                    (LdfCommChannelMode::Ambiguous, None)
                } else {
                    blockers.push(LdfImportBlocker {
                        code: "LDF_MISSING_COMM_CONFIG".into(),
                        line: None,
                        object: Some("ComMConfigSet".into()),
                        file_path: None,
                        original_value: None,
                        target_value: None,
                        message: crate::product_message!("backend.ldf.blocker.missing_comm_config"),
                        remedy: crate::product_message!("backend.ldf.remedy.missing_comm_config"),
                    });
                    (LdfCommChannelMode::Missing, None)
                }
            }
            _ => {
                blockers.push(LdfImportBlocker {
                    code: "LDF_AMBIGUOUS_COMM_CHANNEL".into(),
                    line: None,
                    object: Some("ComMChannel".into()),
                    file_path: None,
                    original_value: None,
                    target_value: None,
                    message: crate::product_message!("backend.ldf.blocker.ambiguous_comm_channel"),
                    remedy: crate::product_message!("backend.ldf.remedy.select_valid_candidate"),
                });
                (LdfCommChannelMode::Ambiguous, None)
            }
        },
    };

    // 6. Resolve EcuC PDU collection candidate
    let effective_ecuc_pdu_collection_path = match request
        .ecuc_pdu_collection_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(selected) if ecuc_pdu_collections.iter().any(|c| c == selected) => {
            Some(selected.to_owned())
        }
        Some(selected) => {
            blockers.push(LdfImportBlocker {
                code: "LDF_DANGLING_PDU_COLLECTION".into(),
                line: None,
                object: Some(selected.to_owned()),
                file_path: None,
                original_value: Some(selected.to_owned()),
                target_value: None,
                message: crate::product_message!(
                    "backend.ldf.blocker.dangling_reference",
                    "target" => selected
                ),
                remedy: crate::product_message!("backend.ldf.remedy.select_valid_candidate"),
            });
            None
        }
        None => match ecuc_pdu_collections.as_slice() {
            [only] => Some(only.clone()),
            [] => None,
            _ => {
                blockers.push(LdfImportBlocker {
                    code: "LDF_AMBIGUOUS_PDU_COLLECTION".into(),
                    line: None,
                    object: Some("EcucPduCollection".into()),
                    file_path: None,
                    original_value: None,
                    target_value: None,
                    message: crate::product_message!(
                        "backend.ldf.blocker.ambiguous_pdu_collection"
                    ),
                    remedy: crate::product_message!("backend.ldf.remedy.select_valid_candidate"),
                });
                None
            }
        },
    };

    // 7. Duplicate channel IDs, channel short names, target file existence, and PDU collisions
    if used_lin_channel_ids.contains(&effective_lin_channel_id) {
        blockers.push(LdfImportBlocker {
            code: "LDF_DUPLICATE_CHANNEL_ID".into(),
            line: None,
            object: Some(format!("LinChannelId={effective_lin_channel_id}")),
            file_path: None,
            original_value: Some(effective_lin_channel_id.to_string()),
            target_value: Some(suggested_lin_channel_id.to_string()),
            message: crate::product_message!(
                "backend.ldf.blocker.duplicate_channel_id",
                "id" => effective_lin_channel_id.to_string()
            ),
            remedy: crate::product_message!("backend.ldf.remedy.change_channel_id"),
        });
    }
    if request.include_trcv && used_trcv_channel_ids.contains(&effective_trcv_channel_id) {
        blockers.push(LdfImportBlocker {
            code: "LDF_DUPLICATE_TRCV_CHANNEL_ID".into(),
            line: None,
            object: Some(format!("LinTrcvChannelId={effective_trcv_channel_id}")),
            file_path: None,
            original_value: Some(effective_trcv_channel_id.to_string()),
            target_value: Some(suggested_trcv_channel_id.to_string()),
            message: crate::product_message!(
                "backend.ldf.blocker.duplicate_trcv_channel_id",
                "id" => effective_trcv_channel_id.to_string()
            ),
            remedy: crate::product_message!("backend.ldf.remedy.change_channel_id"),
        });
    }

    let effective_lin_if_channel_path =
        format!("/{effective_package_name}/LinIf/LinIfGlobalConfig/{effective_channel_name}");
    if projection.objects.iter().any(|o| {
        o.definition_id
            .as_deref()
            .is_some_and(|d| d.ends_with("/LinIfChannel") || d.ends_with("/LinChannel"))
            && o.short_name == effective_channel_name
    }) {
        blockers.push(LdfImportBlocker {
            code: "LDF_DUPLICATE_CHANNEL_NAME".into(),
            line: None,
            object: Some(effective_channel_name.clone()),
            file_path: None,
            original_value: Some(effective_channel_name.clone()),
            target_value: None,
            message: crate::product_message!(
                "backend.ldf.blocker.duplicate_channel_name",
                "name" => &effective_channel_name
            ),
            remedy: crate::product_message!("backend.ldf.remedy.rename_channel"),
        });
    }

    // Target file location inside workspace root (never silently overwrite existing files)
    let file_base = format!("{}.arxml", effective_channel_name.to_ascii_lowercase());
    let project_root = workspace
        .project_root()
        .map(Path::to_path_buf)
        .or_else(|| {
            source_files
                .first()
                .and_then(|(p, _)| Path::new(p).parent().map(Path::to_path_buf))
        })
        .unwrap_or_else(|| PathBuf::from("."));
    let target_abs_path = project_root.join(&file_base);
    let target_exists_in_ws = source_files.iter().any(|(p, _)| {
        Path::new(p)
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case(&file_base))
    });
    if target_exists_in_ws || target_abs_path.exists() {
        blockers.push(LdfImportBlocker {
            code: "LDF_TARGET_FILE_EXISTS".into(),
            line: None,
            object: Some(file_base.clone()),
            file_path: Some(target_abs_path.display().to_string()),
            original_value: Some(file_base.clone()),
            target_value: None,
            message: crate::product_message!(
                "backend.ldf.blocker.target_file_exists",
                "file" => &file_base
            ),
            remedy: crate::product_message!("backend.ldf.remedy.rename_channel"),
        });
    }

    // Check PDU short-name collisions in existing EcuC PDU collection
    if let Some(coll_path) = effective_ecuc_pdu_collection_path.as_deref() {
        let existing_pdus: BTreeSet<&str> = projection
            .objects
            .iter()
            .filter(|o| o.path.starts_with(&format!("{coll_path}/")))
            .map(|o| o.short_name.as_str())
            .collect();
        for frame in &parsed.frames {
            let fname = super::import::sanitize_short_name(&frame.name, "LinFrame");
            let pdu_name = format!("Pdu_{effective_channel_name}_{fname}");
            if existing_pdus.contains(pdu_name.as_str()) {
                blockers.push(LdfImportBlocker {
                    code: "LDF_DUPLICATE_PDU_NAME".into(),
                    line: Some(u32::try_from(frame.line).unwrap_or(0)),
                    object: Some(pdu_name.clone()),
                    file_path: Some(coll_path.to_owned()),
                    original_value: Some(pdu_name.clone()),
                    target_value: None,
                    message: crate::product_message!(
                        "backend.ldf.blocker.duplicate_pdu_name",
                        "name" => &pdu_name
                    ),
                    remedy: crate::product_message!("backend.ldf.remedy.rename_channel"),
                });
            }
        }
    }

    // 8. Render LIN ECUC ARXML + build in-memory multi-file edits (using current in-memory workspace texts!)
    let render_options = LdfImportOptions {
        channel_name: Some(effective_channel_name.clone()),
        package_name: effective_package_name.clone(),
        comm_channel_id: auto_created_comm_channel_id.unwrap_or(1),
        lin_channel_id: effective_lin_channel_id,
        include_trcv: request.include_trcv,
        trcv_channel_id: effective_trcv_channel_id,
        mcu_clock_ref: effective_mcu_clock_ref
            .clone()
            .unwrap_or_else(|| "/Configuration/Mcu/Module/Clock/ClockReference".into()),
        comm_channel_ref: effective_comm_channel_ref
            .clone()
            .unwrap_or_else(|| format!("/Configuration/ComM/Config/{effective_channel_name}")),
        ecuc_pdu_collection_path: effective_ecuc_pdu_collection_path.clone(),
    };
    let (generated_arxml, ecuc_pdu_xml, _ch, diag_slots, extra_diags) =
        render_lin_ecuc_arxml_for_workspace(&parsed, &render_options);
    for diag in &extra_diags {
        let (msg, remedy, obj) =
            localize_ldf_diagnostic(&diag.code, diag.line, &diag.message, &ldf_file_name);
        diagnostics.push(LdfWorkspaceDiagnostic {
            severity: diag.severity,
            code: diag.code.clone(),
            line: u32::try_from(diag.line).unwrap_or(0),
            file_name: ldf_file_name.clone(),
            object: obj,
            raw_message: diag.message.clone(),
            message: msg,
            remedy,
        });
    }

    // Build replacements map from current IN-MEMORY workspace texts (never stale disk!)
    let mut replacements: BTreeMap<usize, String> = BTreeMap::new();
    let get_working_text = |idx: usize, repls: &BTreeMap<usize, String>| -> Option<String> {
        repls
            .get(&idx)
            .cloned()
            .or_else(|| source_files.get(idx).map(|(_, text)| text.clone()))
    };

    // 8a. Merge EcuC PDUs into in-memory EcuC file
    if let Some(coll_path) = effective_ecuc_pdu_collection_path.as_deref()
        && !ecuc_pdu_xml.is_empty()
        && let Some(coll_obj) = projection.objects.iter().find(|o| o.path == coll_path)
        && let Some(src_idx) = projection
            .sources
            .iter()
            .position(|s| s.source_id == coll_obj.source_id)
        && let Some(current_text) = get_working_text(src_idx, &replacements)
        && let Some(merged) =
            merge_ecuc_pdus_into_xml(&current_text, &coll_obj.short_name, &ecuc_pdu_xml)
        && merged != current_text
    {
        replacements.insert(src_idx, merged);
    }

    // 8b. Auto-create ComM LIN channel + BswM + Rte/Bsw wiring when Scheme 1 AutoCreate applies
    if comm_channel_mode == LdfCommChannelMode::AutoCreate
        && let (Some(comm_src_idx), Some(comm_id), Some(comm_ref)) = (
            auto_create_comm_source_idx,
            auto_created_comm_channel_id,
            effective_comm_channel_ref.as_deref(),
        )
        && let Some(mut ecuc_xml) = get_working_text(comm_src_idx, &replacements)
    {
        // Infer ComMMainFunctionPeriod and template ComMChannel/ComMUser from existing workspace
        let existing_comm_channel = projection.objects.iter().find(|o| {
            o.definition_id
                .as_deref()
                .is_some_and(|d| d.ends_with("/ComMChannel"))
        });
        let template_comm_short = existing_comm_channel.map(|o| o.short_name.as_str());
        let period_s = existing_comm_channel
            .and_then(|ch| {
                projection.fields.iter().find(|f| {
                    f.object_id == ch.object_id
                        && f.definition
                            .definition_id
                            .ends_with("/ComMMainFunctionPeriod")
                })
            })
            .and_then(|f| match &f.current {
                ValueState::Explicit { value } => Some(value.lexeme.as_str()),
                _ => None,
            })
            .unwrap_or("0.001");
        let existing_user = projection
            .objects
            .iter()
            .find(|o| {
                o.definition_id
                    .as_deref()
                    .is_some_and(|d| d.ends_with("/ComMUser"))
            })
            .map(|o| o.path.as_str());

        let comm_snippet =
            build_comm_lin_channel_xml(&effective_channel_name, comm_id, period_s, existing_user);
        if let Some(updated) =
            splice_container_into_subcontainers(&ecuc_xml, "/ComMConfigSet", &comm_snippet)
        {
            ecuc_xml = updated;
        }
        ecuc_xml = enable_bswm_linsm(&ecuc_xml);
        let bswm_port = build_bswm_lin_port_xml(&effective_channel_name, comm_ref);
        if let Some(updated) =
            splice_container_into_subcontainers(&ecuc_xml, "/BswMArbitration", &bswm_port)
        {
            ecuc_xml = updated;
        }
        if let Some(tmpl_short) = template_comm_short
            && let Some(updated) =
                clone_comm_main_function_in_rte(&ecuc_xml, tmpl_short, &effective_channel_name)
        {
            ecuc_xml = updated;
        }
        replacements.insert(comm_src_idx, ecuc_xml);
        if let Some(tmpl_short) = template_comm_short {
            for (idx, (_, original)) in source_files.iter().enumerate() {
                let current = replacements.get(&idx).unwrap_or(original);
                if let Some(updated) =
                    clone_comm_main_function_in_bsw(current, tmpl_short, &effective_channel_name)
                {
                    replacements.insert(idx, updated);
                }
            }
        }
    }

    let addition = NewWorkspaceSource {
        path: target_abs_path.clone(),
        relative_manifest_path: file_base.clone(),
        role_hint: "source".into(),
        text: generated_arxml.clone(),
    };

    // 9. Build SavePreviewFile diffs (only changed files enter preview)
    let mut files: Vec<SavePreviewFile> = vec![SavePreviewFile {
        path: target_abs_path.display().to_string(),
        changed: true,
        before: None,
        after: Some(generated_arxml),
    }];
    for (&idx, next_text) in &replacements {
        if let Some((path, before_text)) = source_files.get(idx)
            && before_text != next_text
        {
            files.push(SavePreviewFile {
                path: path.clone(),
                changed: true,
                before: Some(before_text.clone()),
                after: Some(next_text.clone()),
            });
        }
    }

    // Include manifest diff when workspace has a project manifest
    if let Some((manifest_path, manifest_before)) = workspace.manifest_contents()
        && let Some(mut manifest) = workspace.project_manifest().cloned()
        && !manifest.inputs.iter().any(|input| input.path == file_base)
    {
        manifest.inputs.push(crate::arxml::ProjectInput {
            path: file_base.clone(),
            readonly: false,
            role_hint: Some("source".into()),
        });
        if let Ok(manifest_after) = serde_json::to_string_pretty(&manifest) {
            let manifest_after = format!("{manifest_after}\n");
            if manifest_after != manifest_before {
                files.push(SavePreviewFile {
                    path: manifest_path.display().to_string(),
                    changed: true,
                    before: Some(manifest_before.to_owned()),
                    after: Some(manifest_after),
                });
            }
        }
    }

    let additions = vec![addition];

    // 10. In-memory transaction dry-run when no prior blockers exist (catches dangling refs & schema issues)
    if blockers.is_empty() {
        let mut dry_run = workspace.clone();
        if let Err(err) = dry_run.apply_source_transaction(
            &replacements,
            &additions,
            crate::product_message!("backend.operation.apply_ldf_import"),
        ) {
            blockers.push(LdfImportBlocker {
                code: "LDF_WORKSPACE_VALIDATION_FAILED".into(),
                line: None,
                object: Some(effective_channel_name.clone()),
                file_path: Some(target_abs_path.display().to_string()),
                original_value: None,
                target_value: None,
                message: err,
                remedy: crate::product_message!("backend.ldf.remedy.check_source"),
            });
        }
    }

    let has_changes = files.iter().any(|f| f.changed);
    let can_apply = has_changes && blockers.is_empty();

    // 11. Compute cryptographic preview revision token binding workspace + source + options + pre-images
    let mut rev_hasher = Sha256::new();
    for part in [
        ws_fp.as_bytes(),
        &workspace.revision().to_le_bytes(),
        ldf_sha256.as_bytes(),
        effective_channel_name.as_bytes(),
        effective_package_name.as_bytes(),
        &[
            effective_lin_channel_id,
            effective_trcv_channel_id,
            u8::from(request.include_trcv),
            u8::from(request.allow_partial_import),
        ],
        effective_mcu_clock_ref.as_deref().unwrap_or("").as_bytes(),
        effective_comm_channel_ref
            .as_deref()
            .unwrap_or("")
            .as_bytes(),
        effective_ecuc_pdu_collection_path
            .as_deref()
            .unwrap_or("")
            .as_bytes(),
    ] {
        rev_hasher.update((part.len() as u64).to_le_bytes());
        rev_hasher.update(part);
    }
    for file in &files {
        rev_hasher.update(file.path.as_bytes());
        let before = file.before.as_deref().unwrap_or("");
        rev_hasher.update((before.len() as u64).to_le_bytes());
        rev_hasher.update(before.as_bytes());
    }
    let revision = hex::encode(rev_hasher.finalize());

    let will_write_frame_count = u32::try_from(parsed.frames.len()).unwrap_or(0);
    let will_write_schedule_count = u32::try_from(parsed.schedule_tables.len()).unwrap_or(0);

    let stats = LdfWorkspaceImportStats {
        protocol_version: parsed.protocol_version,
        language_version: parsed.language_version,
        speed_bps: parsed.speed_bps,
        master_node: parsed.master.name,
        master_timebase_ms: parsed.master.timebase_ms,
        master_jitter_ms: parsed.master.jitter_ms,
        in_file_slave_count: u32::try_from(parsed.slaves.len()).unwrap_or(0),
        in_file_signal_count: u32::try_from(parsed.signals.len()).unwrap_or(0),
        in_file_frame_count: will_write_frame_count,
        in_file_schedule_count: will_write_schedule_count,
        in_file_diagnostic_slot_count: in_file_diag_slots,
        will_write_frame_count,
        will_write_schedule_count,
        will_write_diagnostic_slot_count: u32::try_from(diag_slots).unwrap_or(0),
        will_write_pdu_count: will_write_frame_count,
        omitted_slot_count,
        effective_channel_name: effective_channel_name.clone(),
        effective_package_name,
        effective_lin_channel_id,
        effective_trcv_channel_id,
        include_trcv: request.include_trcv,
        effective_target_file: file_base,
        effective_lin_if_channel_path,
        effective_mcu_clock_ref,
        effective_comm_channel_ref,
        comm_channel_mode,
        auto_created_comm_channel_id,
        effective_ecuc_pdu_collection_path,
    };

    let candidates = LdfWorkspaceCandidates {
        mcu_clocks,
        comm_lin_channels,
        ecuc_pdu_collections,
        suggested_channel_name: parsed
            .channel_name
            .unwrap_or_else(|| "LinChannel0".to_owned()),
        suggested_lin_channel_id,
        suggested_trcv_channel_id,
        suggested_package_name,
    };

    Ok(ComputedWorkspaceLdfImport {
        preview: LdfWorkspaceImportPreview {
            revision,
            ldf_file_name,
            ldf_path: ldf_path_trimmed.to_owned(),
            ldf_sha256,
            source_lines,
            can_apply,
            has_changes,
            requires_partial_import_confirmation,
            stats,
            candidates,
            diagnostics,
            blockers,
            quantization_notes,
            unconsumed_sections,
            files,
        },
        replacements,
        additions,
    })
}

pub fn preview_ldf_workspace_import(
    workspace: &Workspace,
    request: &LdfWorkspaceImportRequest,
) -> Result<LdfWorkspaceImportPreview, LocalizedText> {
    Ok(compute_workspace_import(workspace, request, None)?.preview)
}

pub fn preview_ldf_workspace_import_text(
    workspace: &Workspace,
    request: &LdfWorkspaceImportRequest,
    ldf_source: &str,
) -> Result<LdfWorkspaceImportPreview, LocalizedText> {
    let sha = hex::encode(Sha256::digest(ldf_source.as_bytes()));
    Ok(compute_workspace_import(workspace, request, Some((ldf_source, &sha)))?.preview)
}

pub fn apply_ldf_workspace_import(
    workspace: &mut Workspace,
    request: &LdfWorkspaceImportRequest,
    revision: &str,
) -> Result<(WorkspaceView, LdfWorkspaceImportApplyStats), LocalizedText> {
    let computed = compute_workspace_import(workspace, request, None)?;
    apply_computed(workspace, computed, revision)
}

pub fn apply_ldf_workspace_import_text(
    workspace: &mut Workspace,
    request: &LdfWorkspaceImportRequest,
    ldf_source: &str,
    revision: &str,
) -> Result<(WorkspaceView, LdfWorkspaceImportApplyStats), LocalizedText> {
    let sha = hex::encode(Sha256::digest(ldf_source.as_bytes()));
    let computed = compute_workspace_import(workspace, request, Some((ldf_source, &sha)))?;
    apply_computed(workspace, computed, revision)
}

fn apply_computed(
    workspace: &mut Workspace,
    computed: ComputedWorkspaceLdfImport,
    revision: &str,
) -> Result<(WorkspaceView, LdfWorkspaceImportApplyStats), LocalizedText> {
    if computed.preview.revision != revision {
        return Err(crate::product_message!("backend.ldf.preview_stale"));
    }
    if !computed.preview.can_apply {
        let messages = computed
            .preview
            .blockers
            .into_iter()
            .map(|b| b.message)
            .collect::<Vec<_>>();
        return Err(if messages.is_empty() {
            crate::product_message!("backend.dbc.delta.no_changes")
        } else {
            LocalizedText::messages(messages)
        });
    }
    let changed_files: Vec<String> = computed
        .preview
        .files
        .iter()
        .filter(|f| f.changed)
        .map(|f| f.path.clone())
        .collect();
    workspace.apply_source_transaction(
        &computed.replacements,
        &computed.additions,
        crate::product_message!("backend.operation.apply_ldf_import"),
    )?;
    Ok((
        workspace.view(),
        LdfWorkspaceImportApplyStats {
            channel_name: computed.preview.stats.effective_channel_name,
            lin_if_channel_path: computed.preview.stats.effective_lin_if_channel_path,
            changed_files,
            frame_count: computed.preview.stats.will_write_frame_count,
            schedule_table_count: computed.preview.stats.will_write_schedule_count,
        },
    ))
}

#[test]
fn missing_linsm_value_leaves_neighbor_untouched() {
    let xml = concat!(
        "<PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE>",
        "<DEFINITION-REF>/AUTOSAR/EcucDefs/BswM/BswMGeneral/BswMLinSMEnabled</DEFINITION-REF>",
        "</ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE>",
        "<DEFINITION-REF>Other</DEFINITION-REF><VALUE>false</VALUE>",
        "</ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES>",
    );
    assert_eq!(
        enable_bswm_linsm(xml),
        xml.replacen(
            "</DEFINITION-REF>",
            "</DEFINITION-REF><VALUE>true</VALUE>",
            1
        )
    );
}
