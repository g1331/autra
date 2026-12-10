use super::{PlannedChannel, STANDARD_BSW_XML, format_seconds};
use crate::message::LocalizedText;
use roxmltree::Document;

pub(super) fn render_bsw(
    channels: &[PlannedChannel<'_>],
    tx_period_ms: u32,
) -> Result<String, LocalizedText> {
    let mut xml = STANDARD_BSW_XML.to_owned();
    let period_s = format_seconds(tx_period_ms);
    if tx_period_ms != 10 {
        let doc = Document::parse(&xml).map_err(|e| e.to_string())?;
        if let Some(event) = doc.descendants().find(|n| {
            n.has_tag_name("BSW-TIMING-EVENT")
                && n.children()
                    .find(|c| c.has_tag_name("SHORT-NAME"))
                    .and_then(|c| c.text())
                    == Some("Com_MainFunctionTx_Tx_10ms")
        }) && let Some(period) = event.children().find(|c| c.has_tag_name("PERIOD"))
        {
            xml.replace_range(period.range(), &format!("<PERIOD>{period_s}</PERIOD>"));
        }
    }
    if channels.len() > 1 {
        let doc = Document::parse(&xml).map_err(|e| e.to_string())?;
        let mut insertions: Vec<(usize, String)> = Vec::new();
        for node in doc.descendants().filter(|n| n.is_element()) {
            let short = node
                .children()
                .find(|c| c.has_tag_name("SHORT-NAME"))
                .and_then(|c| c.text())
                .unwrap_or("");
            let is_comm_host = short.starts_with("ComM_MainFunction_Host")
                || (node.has_tag_name("BSW-MODULE-ENTRY-REF-CONDITIONAL")
                    && node
                        .children()
                        .find(|c| c.has_tag_name("BSW-MODULE-ENTRY-REF"))
                        .and_then(|c| c.text())
                        == Some("/AUTOSAR_ComM/BswModuleEntrys/ComM_MainFunction_Host"));
            if is_comm_host {
                let block = &xml[node.range()];
                let mut cloned = String::new();
                for ch in &channels[1..] {
                    cloned.push('\n');
                    cloned.push_str(&block.replace(
                        "ComM_MainFunction_Host",
                        &format!("ComM_MainFunction_{}", ch.comm_name),
                    ));
                }
                insertions.push((node.range().end, cloned));
            }
        }
        insertions.sort_by_key(|(pos, _)| *pos);
        for (pos, addition) in insertions.into_iter().rev() {
            xml.insert_str(pos, &addition);
        }
    }
    Ok(xml)
}
