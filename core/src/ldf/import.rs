//! Lossless LDF -> AUTOSAR R24-11 LIN ECUC ARXML import and diff preview engine.
//! Preserves ARXML as the Single Source of Truth and reuses `SavePreviewFile`.

use super::parse::parse_ldf;
use super::{
    LdfDiagnostic, LdfDiagnosticSeverity, LdfFrameDirection, LdfScheduleSlotKind, ParsedLdf,
};
use crate::Workspace;
use crate::dbc::xml_escape;
use crate::model::SavePreviewFile;
use crate::project_model::ValueState;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

const AUTOSAR_HEADER: &str = r#"<?xml version='1.0' encoding='utf-8'?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">"#;

/// Options controlling how an LDF file is mapped into AUTOSAR R24-11 LIN ECUC ARXML.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfImportOptions {
    pub channel_name: Option<String>,
    pub package_name: String,
    pub comm_channel_id: u8,
    pub lin_channel_id: u8,
    pub include_trcv: bool,
    pub trcv_channel_id: u8,
    pub mcu_clock_ref: String,
    pub comm_channel_ref: String,
    #[serde(default)]
    pub ecuc_pdu_collection_path: Option<String>,
}

impl Default for LdfImportOptions {
    fn default() -> Self {
        Self {
            channel_name: None,
            package_name: "LinConfig".into(),
            comm_channel_id: 1,
            lin_channel_id: 0,
            include_trcv: true,
            trcv_channel_id: 0,
            mcu_clock_ref:
                "/Mcu/McuModuleConfiguration/McuClockSettingConfig/McuClockReferencePoint".into(),
            comm_channel_ref: "/ComM/ComMConfigSet/ComMChannel_Lin0".into(),
            ecuc_pdu_collection_path: None,
        }
    }
}

/// Summary statistics of the LDF -> AUTOSAR ECUC mapping.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfImportStats {
    pub channel_name: String,
    pub protocol_version: String,
    pub speed_bps: u32,
    pub master_node: String,
    pub slave_count: usize,
    pub signal_count: usize,
    pub frame_count: usize,
    pub schedule_table_count: usize,
    pub diagnostic_slot_count: usize,
    pub warning_count: usize,
}

/// Dry-run preview of an LDF import (ARXML diff + diagnostics + validation status).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LdfImportPreview {
    pub parsed: ParsedLdf,
    pub stats: LdfImportStats,
    pub diagnostics: Vec<LdfDiagnostic>,
    pub files: Vec<SavePreviewFile>,
    pub generated_arxml: String,
    pub ecuc_pdu_xml: String,
}

pub(super) fn sanitize_short_name(raw: &str, fallback: &str) -> String {
    let mut out = String::new();
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() || out.as_bytes()[0].is_ascii_digit() {
        format!("{fallback}_{out}")
    } else {
        out
    }
}

fn num_param(def: &str, kind: &str, val: &str) -> String {
    format!(
        "                <ECUC-NUMERICAL-PARAM-VALUE>\n                  <DEFINITION-REF DEST=\"{kind}\">{def}</DEFINITION-REF>\n                  <VALUE>{}</VALUE>\n                </ECUC-NUMERICAL-PARAM-VALUE>\n",
        xml_escape(val)
    )
}

fn text_param(def: &str, kind: &str, val: &str) -> String {
    format!(
        "                <ECUC-TEXTUAL-PARAM-VALUE>\n                  <DEFINITION-REF DEST=\"{kind}\">{def}</DEFINITION-REF>\n                  <VALUE>{}</VALUE>\n                </ECUC-TEXTUAL-PARAM-VALUE>\n",
        xml_escape(val)
    )
}

fn ref_val(def: &str, target: &str) -> String {
    format!(
        "                <ECUC-REFERENCE-VALUE>\n                  <DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">{def}</DEFINITION-REF>\n                  <VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">{}</VALUE-REF>\n                </ECUC-REFERENCE-VALUE>\n",
        xml_escape(target)
    )
}

pub(super) fn render_lin_ecuc_arxml_for_workspace(
    parsed: &ParsedLdf,
    options: &LdfImportOptions,
) -> (String, String, String, usize, Vec<LdfDiagnostic>) {
    render_lin_ecuc_arxml(parsed, options)
}

fn render_lin_ecuc_arxml(
    parsed: &ParsedLdf,
    options: &LdfImportOptions,
) -> (String, String, String, usize, Vec<LdfDiagnostic>) {
    let raw_channel = options
        .channel_name
        .as_deref()
        .or(parsed.channel_name.as_deref())
        .unwrap_or("LinChannel0");
    let ch_name = sanitize_short_name(raw_channel, "LinCh");
    let pkg = sanitize_short_name(&options.package_name, "LinConfig");
    let checksum = if parsed.protocol_version.starts_with("1.") {
        "CLASSIC"
    } else {
        "ENHANCED"
    };
    let main_period_s = (parsed.master.timebase_ms / 1000.0).max(0.001);
    let jitter_s = (parsed.master.jitter_ms / 1000.0).clamp(0.0, 0.255);

    let mut extra_diags = Vec::new();
    let mut pdu_xml = String::new();
    let mut frames_xml = String::new();
    let mut frame_path_by_name = std::collections::BTreeMap::new();
    // Tx PDU short names form global symbolic handles. Keep the existing
    // single-Tx path, but distinguish frames when importing multiple handles.
    let multiple_tx = parsed
        .frames
        .iter()
        .filter(|frame| frame.direction == LdfFrameDirection::Tx)
        .nth(1)
        .is_some();
    let mut tx_pdu_id = 0u16;

    let pdu_collection_base = options
        .ecuc_pdu_collection_path
        .clone()
        .unwrap_or_else(|| format!("/{pkg}/EcuC/EcucConfigSet/EcucPduCollection"));

    for frame in &parsed.frames {
        let fname = sanitize_short_name(&frame.name, "LinFrame");
        let source = format!(
            r#"<ADMIN-DATA><SDGS><SDG GID="LdfSource"><SD GID="sourceId">{}</SD></SDG></SDGS></ADMIN-DATA>"#,
            xml_escape(&frame.name)
        );
        let pdu_name = format!("Pdu_{ch_name}_{fname}");
        let pdu_path = format!("{pdu_collection_base}/{pdu_name}");
        pdu_xml.push_str(&format!(
            "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>{pdu_name}</SHORT-NAME>{source}\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu</DEFINITION-REF>\n              <PARAMETER-VALUES>\n{}              </PARAMETER-VALUES>\n            </ECUC-CONTAINER-VALUE>\n",
            num_param("/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/PduLength", "ECUC-INTEGER-PARAM-DEF", &frame.length.to_string()),
        ));

        let dir_sub = match frame.direction {
            LdfFrameDirection::Tx => {
                let tx_name = if multiple_tx {
                    fname.as_str()
                } else {
                    "LinIfTxPdu"
                };
                let id_str = tx_pdu_id.to_string();
                tx_pdu_id = tx_pdu_id.saturating_add(1);
                format!(
                    "                <ECUC-CONTAINER-VALUE>\n                  <SHORT-NAME>{tx_name}</SHORT-NAME>\n                  <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfPduDirection/LinIfTxPdu</DEFINITION-REF>\n                  <PARAMETER-VALUES>\n{}                  </PARAMETER-VALUES>\n                  <REFERENCE-VALUES>\n{}                  </REFERENCE-VALUES>\n                </ECUC-CONTAINER-VALUE>\n",
                    num_param(
                        "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfPduDirection/LinIfTxPdu/LinIfTxPduId",
                        "ECUC-INTEGER-PARAM-DEF",
                        &id_str
                    ),
                    ref_val(
                        "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfPduDirection/LinIfTxPdu/LinIfTxPduRef",
                        &pdu_path
                    ),
                )
            }
            LdfFrameDirection::Rx => format!(
                "                <ECUC-CONTAINER-VALUE>\n                  <SHORT-NAME>LinIfRxPdu</SHORT-NAME>\n                  <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfPduDirection/LinIfRxPdu</DEFINITION-REF>\n                  <REFERENCE-VALUES>\n{}                  </REFERENCE-VALUES>\n                </ECUC-CONTAINER-VALUE>\n",
                ref_val(
                    "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfPduDirection/LinIfRxPdu/LinIfRxPduRef",
                    &pdu_path
                ),
            ),
        };

        let fpath = format!("/{pkg}/LinIf/LinIfGlobalConfig/{ch_name}/{fname}");
        frame_path_by_name.insert(frame.name.clone(), fpath);
        frames_xml.push_str(&format!(
            "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>{fname}</SHORT-NAME>{source}\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame</DEFINITION-REF>\n              <PARAMETER-VALUES>\n{}{}{}              </PARAMETER-VALUES>\n              <SUB-CONTAINERS>\n                <ECUC-CONTAINER-VALUE>\n                  <SHORT-NAME>LinIfPduDirection</SHORT-NAME>\n                  <DEFINITION-REF DEST=\"ECUC-CHOICE-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfPduDirection</DEFINITION-REF>\n                  <SUB-CONTAINERS>\n{dir_sub}                  </SUB-CONTAINERS>\n                </ECUC-CONTAINER-VALUE>\n              </SUB-CONTAINERS>\n            </ECUC-CONTAINER-VALUE>\n",
            text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfChecksumType", "ECUC-ENUMERATION-PARAM-DEF", checksum),
            num_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfFrameId", "ECUC-INTEGER-PARAM-DEF", &frame.id.to_string()),
            text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfFrameType", "ECUC-ENUMERATION-PARAM-DEF", "UNCONDITIONAL"),
        ));
    }

    let mut has_mrf = false;
    let mut has_srf = false;
    let mut diag_slots = 0usize;
    for tbl in &parsed.schedule_tables {
        for entry in &tbl.entries {
            match &entry.kind {
                LdfScheduleSlotKind::MasterReq => {
                    has_mrf = true;
                    diag_slots += 1;
                }
                LdfScheduleSlotKind::SlaveResp => {
                    has_srf = true;
                    diag_slots += 1;
                }
                _ => {}
            }
        }
    }
    let mrf_path = format!("/{pkg}/LinIf/LinIfGlobalConfig/{ch_name}/MasterReq");
    let srf_path = format!("/{pkg}/LinIf/LinIfGlobalConfig/{ch_name}/SlaveResp");
    if has_mrf {
        frames_xml.push_str(&format!(
            "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>MasterReq</SHORT-NAME>\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame</DEFINITION-REF>\n              <PARAMETER-VALUES>\n{}{}{}              </PARAMETER-VALUES>\n            </ECUC-CONTAINER-VALUE>\n",
            text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfChecksumType", "ECUC-ENUMERATION-PARAM-DEF", "CLASSIC"),
            num_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfFrameId", "ECUC-INTEGER-PARAM-DEF", "60"),
            text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfFrameType", "ECUC-ENUMERATION-PARAM-DEF", "MRF"),
        ));
    }
    if has_srf {
        frames_xml.push_str(&format!(
            "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>SlaveResp</SHORT-NAME>\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame</DEFINITION-REF>\n              <PARAMETER-VALUES>\n{}{}{}              </PARAMETER-VALUES>\n            </ECUC-CONTAINER-VALUE>\n",
            text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfChecksumType", "ECUC-ENUMERATION-PARAM-DEF", "CLASSIC"),
            num_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfFrameId", "ECUC-INTEGER-PARAM-DEF", "61"),
            text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfFrame/LinIfFrameType", "ECUC-ENUMERATION-PARAM-DEF", "SRF"),
        ));
    }

    let mut scheds_xml = String::new();
    let mut linsm_scheds_xml = String::new();
    // Table 0: implicit NULL_SCHEDULE container for standard LinIf/LinSM completeness.
    scheds_xml.push_str(&format!(
        "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>NULL_SCHEDULE</SHORT-NAME>\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable</DEFINITION-REF>\n              <PARAMETER-VALUES>\n{}{}{}              </PARAMETER-VALUES>\n            </ECUC-CONTAINER-VALUE>\n",
        text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfResumePosition", "ECUC-ENUMERATION-PARAM-DEF", "START_FROM_BEGINNING"),
        text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfRunMode", "ECUC-ENUMERATION-PARAM-DEF", "RUN_CONTINUOUS"),
        num_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfScheduleTableIndex", "ECUC-INTEGER-PARAM-DEF", "0"),
    ));
    let mut used_sched_names = BTreeSet::new();
    for (idx, tbl) in parsed.schedule_tables.iter().enumerate() {
        let handle = u8::try_from(idx + 1).unwrap_or(u8::MAX);
        let base = sanitize_short_name(&tbl.name, "Schedule");
        let sname = if used_sched_names.insert(base.clone()) {
            base
        } else {
            format!("{base}_{handle}")
        };
        let spath = format!("/{pkg}/LinIf/LinIfGlobalConfig/{ch_name}/{sname}");
        let mut entries_xml = String::new();
        let mut entry_idx = 0u8;
        for entry in &tbl.entries {
            let fref = match &entry.kind {
                LdfScheduleSlotKind::Frame(name) => {
                    if let Some(path) = frame_path_by_name.get(name) {
                        path.clone()
                    } else {
                        extra_diags.push(LdfDiagnostic {
                            severity: LdfDiagnosticSeverity::Warning,
                            code: "LDF_UNKNOWN_SCHEDULE_FRAME".into(),
                            line: entry.line,
                            message: format!(
                                "schedule table '{}' references unknown frame '{name}'; slot omitted",
                                tbl.name
                            ),
                        });
                        continue;
                    }
                }
                LdfScheduleSlotKind::MasterReq => mrf_path.clone(),
                LdfScheduleSlotKind::SlaveResp => srf_path.clone(),
                LdfScheduleSlotKind::UnsupportedCommand(_) => continue,
            };
            let delay_s = (entry.delay_ms / 1000.0).clamp(0.0, 0.255);
            entries_xml.push_str(&format!(
                "                <ECUC-CONTAINER-VALUE>\n                  <SHORT-NAME>Entry_{entry_idx}</SHORT-NAME>\n                  <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfEntry</DEFINITION-REF>\n                  <PARAMETER-VALUES>\n{}{}                  </PARAMETER-VALUES>\n                  <REFERENCE-VALUES>\n{}                  </REFERENCE-VALUES>\n                </ECUC-CONTAINER-VALUE>\n",
                num_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfEntry/LinIfDelay", "ECUC-FLOAT-PARAM-DEF", &format!("{delay_s:.6}")),
                num_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfEntry/LinIfEntryIndex", "ECUC-INTEGER-PARAM-DEF", &entry_idx.to_string()),
                ref_val("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfEntry/LinIfFrameRef", &fref),
            ));
            entry_idx = entry_idx.saturating_add(1);
        }
        scheds_xml.push_str(&format!(
            "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>{sname}</SHORT-NAME>\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable</DEFINITION-REF>\n              <PARAMETER-VALUES>\n{}{}{}              </PARAMETER-VALUES>\n              <SUB-CONTAINERS>\n{entries_xml}              </SUB-CONTAINERS>\n            </ECUC-CONTAINER-VALUE>\n",
            text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfResumePosition", "ECUC-ENUMERATION-PARAM-DEF", "START_FROM_BEGINNING"),
            text_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfRunMode", "ECUC-ENUMERATION-PARAM-DEF", "RUN_CONTINUOUS"),
            num_param("/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfScheduleTableIndex", "ECUC-INTEGER-PARAM-DEF", &handle.to_string()),
        ));
        linsm_scheds_xml.push_str(&format!(
            "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>LinSMSchedule_{sname}</SHORT-NAME>\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMChannel/LinSMSchedule</DEFINITION-REF>\n              <PARAMETER-VALUES>\n{}              </PARAMETER-VALUES>\n              <REFERENCE-VALUES>\n{}              </REFERENCE-VALUES>\n            </ECUC-CONTAINER-VALUE>\n",
            num_param("/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMChannel/LinSMSchedule/LinSMScheduleIndex", "ECUC-INTEGER-PARAM-DEF", &handle.to_string()),
            ref_val("/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMChannel/LinSMSchedule/LinSMScheduleIndexRef", &spath),
        ));
    }

    let lin_ch_path = format!("/{pkg}/Lin/LinGlobalConfig/{ch_name}");
    let trcv_ch_path = format!("/{pkg}/LinTrcv/LinTrcvChannel_{ch_name}");
    let trcv_module_xml = if options.include_trcv {
        format!(
            r#"        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>LinTrcv</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/LinTrcv</DEFINITION-REF>
          <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>LinTrcvGeneral</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinTrcv/LinTrcvGeneral</DEFINITION-REF>
              <PARAMETER-VALUES>
{}{}{}{}              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>LinTrcvChannel_{ch_name}</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinTrcv/LinTrcvChannel</DEFINITION-REF>
              <PARAMETER-VALUES>
{}{}{}              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
"#,
            num_param(
                "/AUTOSAR/EcucDefs/LinTrcv/LinTrcvGeneral/LinTrcvDevErrorDetect",
                "ECUC-BOOLEAN-PARAM-DEF",
                "true"
            ),
            num_param(
                "/AUTOSAR/EcucDefs/LinTrcv/LinTrcvGeneral/LinTrcvVersionInfoApi",
                "ECUC-BOOLEAN-PARAM-DEF",
                "true"
            ),
            num_param(
                "/AUTOSAR/EcucDefs/LinTrcv/LinTrcvGeneral/LinTrcvWakeUpSupport",
                "ECUC-BOOLEAN-PARAM-DEF",
                "true"
            ),
            num_param(
                "/AUTOSAR/EcucDefs/LinTrcv/LinTrcvGeneral/LinTrcvIndex",
                "ECUC-INTEGER-PARAM-DEF",
                "0"
            ),
            num_param(
                "/AUTOSAR/EcucDefs/LinTrcv/LinTrcvChannel/LinTrcvChannelId",
                "ECUC-INTEGER-PARAM-DEF",
                &options.trcv_channel_id.to_string()
            ),
            num_param(
                "/AUTOSAR/EcucDefs/LinTrcv/LinTrcvChannel/LinTrcvChannelUsed",
                "ECUC-BOOLEAN-PARAM-DEF",
                "true"
            ),
            num_param(
                "/AUTOSAR/EcucDefs/LinTrcv/LinTrcvChannel/LinTrcvWakeupByBusUsed",
                "ECUC-BOOLEAN-PARAM-DEF",
                "true"
            ),
        )
    } else {
        String::new()
    };

    let linif_trcv_sub = if options.include_trcv {
        format!(
            "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>LinIfTransceiverDrvConfig</SHORT-NAME>\n              <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfTransceiverDrvConfig</DEFINITION-REF>\n              <REFERENCE-VALUES>\n{}              </REFERENCE-VALUES>\n            </ECUC-CONTAINER-VALUE>\n",
            ref_val(
                "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfTransceiverDrvConfig/LinIfTrcvIdRef",
                &trcv_ch_path
            ),
        )
    } else {
        String::new()
    };

    let standalone_ecuc_xml = if options.ecuc_pdu_collection_path.is_none() {
        format!(
            r#"        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>EcuC</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/EcuC</DEFINITION-REF>
          <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>EcucConfigSet</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet</DEFINITION-REF>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>EcucPduCollection</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection</DEFINITION-REF>
                  <PARAMETER-VALUES>
{}{}                  </PARAMETER-VALUES>
                  <SUB-CONTAINERS>
{pdu_xml}                  </SUB-CONTAINERS>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>EcucHardware</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucHardware</DEFINITION-REF>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>VirtualCore</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucHardware/EcucCoreDefinition</DEFINITION-REF>
                  <PARAMETER-VALUES>
{}                  </PARAMETER-VALUES>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
"#,
            text_param(
                "/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/PduIdTypeEnum",
                "ECUC-ENUMERATION-PARAM-DEF",
                "UINT16"
            ),
            text_param(
                "/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/PduLengthTypeEnum",
                "ECUC-ENUMERATION-PARAM-DEF",
                "UINT16"
            ),
            num_param(
                "/AUTOSAR/EcucDefs/EcuC/EcucHardware/EcucCoreDefinition/EcucCoreId",
                "ECUC-INTEGER-PARAM-DEF",
                "0"
            ),
        )
    } else {
        String::new()
    };

    let arxml = format!(
        r#"{AUTOSAR_HEADER}
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>{pkg}</SHORT-NAME>
      <ELEMENTS>
{standalone_ecuc_xml}        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>Lin</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Lin</DEFINITION-REF>
          <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>LinGeneral</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Lin/LinGeneral</DEFINITION-REF>
              <PARAMETER-VALUES>
{}{}{}{}              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>LinGlobalConfig</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Lin/LinGlobalConfig</DEFINITION-REF>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{ch_name}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Lin/LinGlobalConfig/LinChannel</DEFINITION-REF>
                  <PARAMETER-VALUES>
{}{}{}{}                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
{}                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
{trcv_module_xml}        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>LinIf</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/LinIf</DEFINITION-REF>
          <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>LinIfGeneral</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinIf/LinIfGeneral</DEFINITION-REF>
              <PARAMETER-VALUES>
{}{}{}{}{}{}{}{}              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>LinIfGlobalConfig</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig</DEFINITION-REF>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{ch_name}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel</DEFINITION-REF>
                  <PARAMETER-VALUES>
{}{}{}{}{}                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
{}{}                  </REFERENCE-VALUES>
                  <SUB-CONTAINERS>
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>LinIfNodeType</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-CHOICE-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfNodeType</DEFINITION-REF>
                      <SUB-CONTAINERS>
                        <ECUC-CONTAINER-VALUE>
                          <SHORT-NAME>LinIfMaster</SHORT-NAME>
                          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfNodeType/LinIfMaster</DEFINITION-REF>
                          <PARAMETER-VALUES>
{}                          </PARAMETER-VALUES>
                        </ECUC-CONTAINER-VALUE>
                      </SUB-CONTAINERS>
                    </ECUC-CONTAINER-VALUE>
{linif_trcv_sub}{frames_xml}{scheds_xml}                  </SUB-CONTAINERS>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>LinSM</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/LinSM</DEFINITION-REF>
          <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>LinSMGeneral</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinSM/LinSMGeneral</DEFINITION-REF>
              <PARAMETER-VALUES>
{}{}{}              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>LinSMConfigSet</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet</DEFINITION-REF>
              <PARAMETER-VALUES>
{}{}              </PARAMETER-VALUES>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{ch_name}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMChannel</DEFINITION-REF>
                  <PARAMETER-VALUES>
{}{}{}                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
{}                  </REFERENCE-VALUES>
                  <SUB-CONTAINERS>
{linsm_scheds_xml}                  </SUB-CONTAINERS>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#,
        num_param(
            "/AUTOSAR/EcucDefs/Lin/LinGeneral/LinDevErrorDetect",
            "ECUC-BOOLEAN-PARAM-DEF",
            "true"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/Lin/LinGeneral/LinVersionInfoApi",
            "ECUC-BOOLEAN-PARAM-DEF",
            "true"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/Lin/LinGeneral/LinIndex",
            "ECUC-INTEGER-PARAM-DEF",
            "0"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/Lin/LinGeneral/LinTimeoutDuration",
            "ECUC-INTEGER-PARAM-DEF",
            "100"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/Lin/LinGlobalConfig/LinChannel/LinChannelBaudRate",
            "ECUC-INTEGER-PARAM-DEF",
            &parsed.speed_bps.to_string()
        ),
        num_param(
            "/AUTOSAR/EcucDefs/Lin/LinGlobalConfig/LinChannel/LinChannelId",
            "ECUC-INTEGER-PARAM-DEF",
            &options.lin_channel_id.to_string()
        ),
        num_param(
            "/AUTOSAR/EcucDefs/Lin/LinGlobalConfig/LinChannel/LinChannelWakeupSupport",
            "ECUC-BOOLEAN-PARAM-DEF",
            "true"
        ),
        text_param(
            "/AUTOSAR/EcucDefs/Lin/LinGlobalConfig/LinChannel/LinNodeType",
            "ECUC-ENUMERATION-PARAM-DEF",
            "MASTER"
        ),
        ref_val(
            "/AUTOSAR/EcucDefs/Lin/LinGlobalConfig/LinChannel/LinClockRef",
            &options.mcu_clock_ref
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGeneral/LinIfBusMirroringSupported",
            "ECUC-BOOLEAN-PARAM-DEF",
            "false"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGeneral/LinIfDevErrorDetect",
            "ECUC-BOOLEAN-PARAM-DEF",
            "true"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGeneral/LinIfMultipleDriversSupported",
            "ECUC-BOOLEAN-PARAM-DEF",
            "false"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGeneral/LinIfMultipleTrcvDriverSupported",
            "ECUC-BOOLEAN-PARAM-DEF",
            "false"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGeneral/LinIfNcOptionalRequestSupported",
            "ECUC-BOOLEAN-PARAM-DEF",
            "false"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGeneral/LinIfTpSupported",
            "ECUC-BOOLEAN-PARAM-DEF",
            "false"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGeneral/LinIfTrcvDriverSupported",
            "ECUC-BOOLEAN-PARAM-DEF",
            if options.include_trcv {
                "true"
            } else {
                "false"
            }
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGeneral/LinIfVersionInfoApi",
            "ECUC-BOOLEAN-PARAM-DEF",
            "true"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfBusIdleTimeoutPeriod",
            "ECUC-FLOAT-PARAM-DEF",
            "4"
        ),
        text_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfGotoSleepConfirmationUL",
            "ECUC-ENUMERATION-PARAM-DEF",
            "LIN_SM"
        ),
        text_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfWakeupConfirmationUL",
            "ECUC-ENUMERATION-PARAM-DEF",
            "LIN_SM"
        ),
        text_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleRequestConfirmationUL",
            "ECUC-ENUMERATION-PARAM-DEF",
            "LIN_SM"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfMainFunctionPeriod",
            "ECUC-FLOAT-PARAM-DEF",
            &format!("{main_period_s:.6}")
        ),
        ref_val(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfChannelRef",
            &lin_ch_path
        ),
        ref_val(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfComMNetworkHandleRef",
            &options.comm_channel_ref
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfNodeType/LinIfMaster/LinIfJitter",
            "ECUC-FLOAT-PARAM-DEF",
            &format!("{jitter_s:.6}")
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinSM/LinSMGeneral/LinSMDevErrorDetect",
            "ECUC-BOOLEAN-PARAM-DEF",
            "true"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinSM/LinSMGeneral/LinSMVersionInfoApi",
            "ECUC-BOOLEAN-PARAM-DEF",
            "true"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinSM/LinSMGeneral/LinSMMainProcessingPeriod",
            "ECUC-FLOAT-PARAM-DEF",
            &format!("{main_period_s:.6}")
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMModeRequestRepetitionMax",
            "ECUC-INTEGER-PARAM-DEF",
            "1"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMOverwritePendingScheduleRequest",
            "ECUC-BOOLEAN-PARAM-DEF",
            "true"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMChannel/LinSMConfirmationTimeout",
            "ECUC-FLOAT-PARAM-DEF",
            "0.1"
        ),
        text_param(
            "/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMChannel/LinSMNodeType",
            "ECUC-ENUMERATION-PARAM-DEF",
            "MASTER"
        ),
        num_param(
            "/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMChannel/LinSMTransceiverPassiveMode",
            "ECUC-BOOLEAN-PARAM-DEF",
            "false"
        ),
        ref_val(
            "/AUTOSAR/EcucDefs/LinSM/LinSMConfigSet/LinSMChannel/LinSMComMNetworkHandleRef",
            &options.comm_channel_ref
        ),
    );
    (arxml, pdu_xml, ch_name, diag_slots, extra_diags)
}

/// Preview parsing and lossless AUTOSAR R24-11 LIN ECUC ARXML mapping from LDF text.
pub fn preview_ldf_import(
    ldf_source: &str,
    options: &LdfImportOptions,
) -> Result<LdfImportPreview, LdfDiagnostic> {
    let parsed = parse_ldf(ldf_source)?;
    let (generated_arxml, ecuc_pdu_xml, channel_name, diag_slots, extra_diags) =
        render_lin_ecuc_arxml(&parsed, options);
    let mut diagnostics = parsed.diagnostics.clone();
    diagnostics.extend(extra_diags);
    let warning_count = diagnostics
        .iter()
        .filter(|d| d.severity == LdfDiagnosticSeverity::Warning)
        .count();

    let file_name = format!("{}.arxml", channel_name.to_ascii_lowercase());
    let files = vec![SavePreviewFile {
        path: file_name.clone(),
        changed: true,
        before: None,
        after: Some(generated_arxml.clone()),
    }];

    let stats = LdfImportStats {
        channel_name,
        protocol_version: parsed.protocol_version.clone(),
        speed_bps: parsed.speed_bps,
        master_node: parsed.master.name.clone(),
        slave_count: parsed.slaves.len(),
        signal_count: parsed.signals.len(),
        frame_count: parsed.frames.len(),
        schedule_table_count: parsed.schedule_tables.len(),
        diagnostic_slot_count: diag_slots,
        warning_count,
    };

    Ok(LdfImportPreview {
        parsed,
        stats,
        diagnostics,
        files,
        generated_arxml,
        ecuc_pdu_xml,
    })
}

fn import_blocked(message: String) -> LdfDiagnostic {
    LdfDiagnostic {
        severity: LdfDiagnosticSeverity::Error,
        code: "LDF_WORKSPACE_ERROR".into(),
        line: 0,
        message,
    }
}

fn check_workspace_import(workspace: &Workspace) -> Result<(), LdfDiagnostic> {
    if workspace.is_layered_project() {
        return Err(import_blocked(
            "Use layer operations to edit a layered project.".into(),
        ));
    }
    workspace
        .ensure_current_for_edit()
        .map_err(|err| import_blocked(err.to_string()))
}

fn check_import_target(
    source: &crate::project_model::SourceProjection,
) -> Result<(), LdfDiagnostic> {
    if source.readonly {
        return Err(import_blocked(crate::product_message!("backend.arxml.projection.readonly_source","path" => source.path).to_string()));
    }
    Ok(())
}

/// Preview importing an LDF into an existing AUTOSAR workspace (detects existing MCU clock,
/// ComM channel, and EcuC PDU collection paths when available, emitting `SavePreviewFile` diffs).
pub fn preview_ldf_import_into_workspace(
    workspace: &Workspace,
    ldf_source: &str,
    mut options: LdfImportOptions,
) -> Result<LdfImportPreview, LdfDiagnostic> {
    check_workspace_import(workspace)?;
    let projection = workspace
        .project_projection("")
        .map_err(|err| LdfDiagnostic {
            severity: LdfDiagnosticSeverity::Error,
            code: "LDF_WORKSPACE_ERROR".into(),
            line: 0,
            message: err.to_string(),
        })?;
    if let Some(clock) = projection.objects.iter().find(|o| {
        o.definition_id
            .as_deref()
            .is_some_and(|d| d.ends_with("/McuClockReferencePoint"))
    }) {
        options.mcu_clock_ref = clock.path.clone();
    }
    if let Some(lin_comm) = projection.objects.iter().find(|o| {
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
    }) {
        options.comm_channel_ref = lin_comm.path.clone();
    }
    let existing_ecuc_coll = projection.objects.iter().find(|o| {
        o.definition_id
            .as_deref()
            .is_some_and(|d| d.ends_with("/EcucPduCollection"))
    });
    if let Some(coll) = existing_ecuc_coll {
        options.ecuc_pdu_collection_path = Some(coll.path.clone());
    }
    let mut preview = preview_ldf_import(ldf_source, &options)?;
    if let Some(existing) = projection.sources.iter().find(|src| {
        Path::new(&src.path)
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n == preview.files[0].path)
    }) {
        check_import_target(existing)?;
        let before = Some(
            fs::read_to_string(&existing.path)
                .map_err(|err| import_blocked(format!("{}: {err}", existing.path)))?,
        );
        let changed = before.as_deref() != Some(preview.generated_arxml.as_str());
        preview.files[0] = SavePreviewFile {
            path: existing.path.clone(),
            changed,
            before,
            after: Some(preview.generated_arxml.clone()),
        };
    }
    if let Some(coll) = existing_ecuc_coll
        && !preview.ecuc_pdu_xml.is_empty()
        && let Some(src) = projection
            .sources
            .iter()
            .find(|s| s.source_id == coll.source_id)
    {
        check_import_target(src)?;
        let before_ecuc = fs::read_to_string(&src.path)
            .map_err(|err| import_blocked(format!("{}: {err}", src.path)))?;
        let Some(merged) = merge_ecuc_pdus(&before_ecuc, &coll.short_name, &preview.ecuc_pdu_xml)
        else {
            return Err(import_blocked(format!(
                "Cannot merge PDUs into {}",
                src.path
            )));
        };
        let changed = merged != before_ecuc;
        preview.files.push(SavePreviewFile {
            path: src.path.clone(),
            changed,
            before: Some(before_ecuc),
            after: Some(merged),
        });
    }
    Ok(preview)
}

pub(super) fn merge_ecuc_pdus_into_xml(
    ecuc_xml: &str,
    collection_short_name: &str,
    pdu_xml: &str,
) -> Option<String> {
    merge_ecuc_pdus(ecuc_xml, collection_short_name, pdu_xml)
}

fn merge_ecuc_pdus(ecuc_xml: &str, collection_short_name: &str, pdu_xml: &str) -> Option<String> {
    let doc = roxmltree::Document::parse(ecuc_xml).ok()?;
    let coll_node = doc.descendants().find(|n| {
        n.has_tag_name("ECUC-CONTAINER-VALUE")
            && n.children()
                .find(|c| c.has_tag_name("SHORT-NAME"))
                .and_then(|c| c.text())
                == Some(collection_short_name)
    })?;
    let sub_node = coll_node
        .children()
        .find(|c| c.has_tag_name("SUB-CONTAINERS"))?;
    let insert_pos = ecuc_xml[..sub_node.range().end].rfind("</SUB-CONTAINERS>")?;
    let mut updated = ecuc_xml.to_owned();
    updated.insert_str(insert_pos, pdu_xml);
    Some(updated)
}

/// Write previewed LIN ECUC ARXML into a target output directory.
pub fn apply_ldf_import_to_directory(
    ldf_source: &str,
    options: &LdfImportOptions,
    out_dir: &Path,
) -> Result<LdfImportPreview, LdfDiagnostic> {
    let preview = preview_ldf_import(ldf_source, options)?;
    fs::create_dir_all(out_dir).map_err(|err| LdfDiagnostic {
        severity: LdfDiagnosticSeverity::Error,
        code: "LDF_IO_ERROR".into(),
        line: 0,
        message: format!(
            "failed to create output directory '{}': {err}",
            out_dir.display()
        ),
    })?;
    let target = out_dir.join(&preview.files[0].path);
    fs::write(&target, preview.generated_arxml.as_bytes()).map_err(|err| LdfDiagnostic {
        severity: LdfDiagnosticSeverity::Error,
        code: "LDF_IO_ERROR".into(),
        line: 0,
        message: format!("failed to write ARXML '{}': {err}", target.display()),
    })?;
    Ok(preview)
}

/// Write previewed LIN ECUC ARXML into the directory of an existing workspace.
pub fn apply_ldf_import_to_workspace(
    workspace: &Workspace,
    ldf_source: &str,
    options: LdfImportOptions,
) -> Result<LdfImportPreview, LdfDiagnostic> {
    // Preflight every destination before creating directories or writing the first file.
    let preview = preview_ldf_import_into_workspace(workspace, ldf_source, options)?;
    check_workspace_import(workspace)?;
    for file in &preview.files {
        let path = workspace
            .project_root()
            .map(|root| root.join(&file.path))
            .unwrap_or_else(|| Path::new(&file.path).to_owned());
        workspace
            .ensure_import_target_writable(&path)
            .map_err(|err| import_blocked(err.to_string()))?;
    }
    for file in &preview.files {
        let Some(after) = &file.after else {
            continue;
        };
        if !file.changed {
            continue;
        }
        let target = if file.before.is_none() {
            workspace
                .project_root()
                .map(|root| root.join(&file.path))
                .unwrap_or_else(|| Path::new(&file.path).to_path_buf())
        } else {
            Path::new(&file.path).to_path_buf()
        };
        if let Some(parent) = target.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent).map_err(|err| LdfDiagnostic {
                severity: LdfDiagnosticSeverity::Error,
                code: "LDF_IO_ERROR".into(),
                line: 0,
                message: format!("failed to create directory '{}': {err}", parent.display()),
            })?;
        }
        fs::write(&target, after.as_bytes()).map_err(|err| LdfDiagnostic {
            severity: LdfDiagnosticSeverity::Error,
            code: "LDF_IO_ERROR".into(),
            line: 0,
            message: format!("failed to write ARXML '{}': {err}", target.display()),
        })?;
    }
    Ok(preview)
}
