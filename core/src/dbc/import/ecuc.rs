mod can;
mod com;
mod mode;
mod pdus;

use super::{AUTOSAR_HEADER, PlannedChannel, STANDARD_ECUC_XML, format_seconds};
use crate::message::LocalizedText;
use can::{render_can_module, render_canif_module};
use com::render_com_module;
use mode::{render_bswm_module, render_comm_module};
use pdus::{render_ecuc_module, render_pdur_module};
use roxmltree::Document;

fn extract_ecuc_module<'a>(
    doc: &Document<'a>,
    xml: &'a str,
    name: &str,
) -> Result<&'a str, LocalizedText> {
    doc.descendants()
        .find(|n| {
            n.has_tag_name("ECUC-MODULE-CONFIGURATION-VALUES")
                && n.children()
                    .find(|c| c.has_tag_name("SHORT-NAME"))
                    .and_then(|c| c.text())
                    == Some(name)
        })
        .map(|n| &xml[n.range()])
        .ok_or_else(|| format!("missing standard ECUC module {name}").into())
}

pub(in crate::dbc) fn render_ecuc(
    channels: &[PlannedChannel<'_>],
    tx_period_ms: u32,
    diag_req_id: u32,
    diag_resp_id: u32,
) -> Result<String, LocalizedText> {
    let std_doc = Document::parse(STANDARD_ECUC_XML).map_err(|e| e.to_string())?;
    let dcm_xml = extract_ecuc_module(&std_doc, STANDARD_ECUC_XML, "Dcm")?;
    let cantp_xml = extract_ecuc_module(&std_doc, STANDARD_ECUC_XML, "CanTp")?;
    let mcu_xml = extract_ecuc_module(&std_doc, STANDARD_ECUC_XML, "Mcu")?;
    let dem_xml = extract_ecuc_module(&std_doc, STANDARD_ECUC_XML, "Dem")?;
    let det_xml = extract_ecuc_module(&std_doc, STANDARD_ECUC_XML, "Det")?;

    let os_xml = render_os_module(&std_doc, tx_period_ms)?;
    let rte_xml = render_rte_module(&std_doc, channels)?;
    let ecuc_mod_xml = render_ecuc_module(channels);
    let com_xml = render_com_module(channels, tx_period_ms);
    let can_xml = render_can_module(channels);
    let canif_xml = render_canif_module(channels, diag_req_id, diag_resp_id);
    let pdur_xml = render_pdur_module(channels);
    let comm_xml = render_comm_module(channels);
    let bswm_xml = render_bswm_module(channels);

    Ok(format!(
        r#"{AUTOSAR_HEADER}
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Configuration</SHORT-NAME>
      <ELEMENTS>
        <SW-ADDR-METHOD>
          <SHORT-NAME>CODE</SHORT-NAME>
          <SECTION-TYPE>CODE</SECTION-TYPE>
        </SW-ADDR-METHOD>
        {os_xml}
        {rte_xml}
        {ecuc_mod_xml}
        {com_xml}
        {dcm_xml}
        {can_xml}
        {canif_xml}
        {cantp_xml}
        {pdur_xml}
        {mcu_xml}
        {dem_xml}
        {comm_xml}
        {bswm_xml}
        {det_xml}
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#
    ))
}

fn render_os_module(std_doc: &Document<'_>, tx_period_ms: u32) -> Result<String, LocalizedText> {
    let mut xml = extract_ecuc_module(std_doc, STANDARD_ECUC_XML, "Os")?.to_owned();
    if tx_period_ms != 10 {
        let doc = Document::parse(&xml).map_err(|e| e.to_string())?;
        let mut edits = Vec::new();
        if let Some(alarm_app) = doc.descendants().find(|n| {
            n.has_tag_name("ECUC-CONTAINER-VALUE")
                && n.children()
                    .find(|c| c.has_tag_name("SHORT-NAME"))
                    .and_then(|c| c.text())
                    == Some("Alarm_App")
        }) {
            for param in alarm_app
                .descendants()
                .filter(|n| n.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE"))
            {
                let def = param
                    .children()
                    .find(|c| c.has_tag_name("DEFINITION-REF"))
                    .and_then(|c| c.text())
                    .unwrap_or("");
                if (def.ends_with("/OsAlarmAlarmTime") || def.ends_with("/OsAlarmCycleTime"))
                    && let Some(val) = param.children().find(|c| c.has_tag_name("VALUE"))
                {
                    edits.push((val.range(), format!("<VALUE>{tx_period_ms}</VALUE>")));
                }
            }
        }
        edits.sort_by_key(|(range, _)| range.start);
        for (range, replacement) in edits.into_iter().rev() {
            xml.replace_range(range, &replacement);
        }
    }
    Ok(xml)
}

fn render_rte_module(
    std_doc: &Document<'_>,
    channels: &[PlannedChannel<'_>],
) -> Result<String, LocalizedText> {
    let mut xml = extract_ecuc_module(std_doc, STANDARD_ECUC_XML, "Rte")?.to_owned();

    // 1. Replace ComUserSignal list with one entry per Rx signal and Rx signal group.
    let mut user_signals = String::new();
    for ch in channels {
        for frame in &ch.frames {
            for sig in frame.signals.iter().filter(|s| s.receive && !s.grouped) {
                let handle = sig.cbk_handle_id.unwrap_or(0);
                user_signals.push_str(&format!(
                    r#"                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>{name}</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCbkHandleId</DEFINITION-REF>
                          <VALUE>{handle}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserSystemTemplateSystemSignalRef</DEFINITION-REF>
                          <VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">/Extract/{frame}Pdu/{name}Map</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Reception</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Timeout</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#,
                    name = sig.short_name,
                    frame = frame.short_name,
                ));
            }
            for group in frame.signal_groups.iter().filter(|g| g.receive) {
                let handle = group.cbk_handle_id.unwrap_or(0);
                user_signals.push_str(&format!(
                    r#"                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>{name}</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup/ComUserCbkHandleId</DEFINITION-REF>
                          <VALUE>{handle}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup/ComUserSystemTemplateSignalGroupRef</DEFINITION-REF>
                          <VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">/Extract/{frame}Pdu/{name}GroupMap</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Reception</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Timeout</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#,
                    name = group.short_name,
                    frame = frame.short_name,
                ));
            }
        }
    }
    let doc = Document::parse(&xml).map_err(|e| e.to_string())?;
    if let Some(rx_user_sig) = doc.descendants().find(|n| {
        n.has_tag_name("ECUC-CONTAINER-VALUE")
            && n.children()
                .find(|c| c.has_tag_name("DEFINITION-REF"))
                .and_then(|c| c.text())
                == Some("/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal")
    }) {
        xml.replace_range(rx_user_sig.range(), user_signals.trim_end());
    }

    // 2. Shift task positions for extra ComM channels and clone ComM_MainFunction_Host mappings.
    if channels.len() > 1 {
        let shift = channels.len() - 1;
        let doc = Document::parse(&xml).map_err(|e| e.to_string())?;
        let mut edits: Vec<(std::ops::Range<usize>, String)> = Vec::new();
        for param in doc
            .descendants()
            .filter(|n| n.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE"))
        {
            let def = param
                .children()
                .find(|c| c.has_tag_name("DEFINITION-REF"))
                .and_then(|c| c.text())
                .unwrap_or("");
            if (def.ends_with("/RteBswPositionInTask") || def.ends_with("/RtePositionInTask"))
                && let Some(val) = param.children().find(|c| c.has_tag_name("VALUE"))
                && let Some(pos) = val.text().and_then(|t| t.parse::<usize>().ok())
                && pos != 0
            {
                edits.push((val.range(), format!("<VALUE>{}</VALUE>", pos + shift)));
            }
        }
        edits.sort_by_key(|(range, _)| range.start);
        for (range, repl) in edits.into_iter().rev() {
            xml.replace_range(range, &repl);
        }

        let doc = Document::parse(&xml).map_err(|e| e.to_string())?;
        if let Some(comm_mapping) = doc.descendants().find(|n| {
            n.has_tag_name("ECUC-CONTAINER-VALUE")
                && n.children()
                    .find(|c| c.has_tag_name("SHORT-NAME"))
                    .and_then(|c| c.text())
                    == Some("ComM_MainFunction_Host")
        }) {
            let original = &xml[comm_mapping.range()];
            let mut extra = String::new();
            for ch in &channels[1..] {
                let mut cloned = original.replace(
                    "ComM_MainFunction_Host",
                    &format!("ComM_MainFunction_{}", ch.comm_name),
                );
                cloned =
                    cloned.replace("<VALUE>0</VALUE>", &format!("<VALUE>{}</VALUE>", ch.index));
                extra.push('\n');
                extra.push_str(&cloned);
            }
            xml.insert_str(comm_mapping.range().end, &extra);
        }
    }

    Ok(xml)
}
