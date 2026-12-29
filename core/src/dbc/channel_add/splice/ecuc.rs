mod mode;

use super::{ChannelPatch, capacity, child, definition, missing, named, parse};
use crate::dbc::diff_merge::index::child_text;
use crate::dbc::diff_merge::patch::FilePatchSet;
use crate::dbc::import::{PlannedChannel, render_ecuc};
use crate::message::LocalizedText;
use roxmltree::{Document, Node};

const ANCHORS: &[(&str, &str)] = &[
    ("/Configuration/Can/Config", "CanConfigSet"),
    (
        "/Configuration/Can/General/Polling",
        "CanMainFunctionRWPeriods",
    ),
    ("/Configuration/CanIf/Config", "CanIfInitCfg"),
    ("/Configuration/CanIf/Config/Handles", "CanIfInitHohCfg"),
    ("/Configuration/CanIf/Controller", "CanIfCtrlDrvCfg"),
    ("/Configuration/Com/Config", "ComConfig"),
    ("/Configuration/Com/Config/Rx", "ComMainFunctionRx"),
    ("/Configuration/Com/Config/Tx", "ComMainFunctionTx"),
    ("/Configuration/Com/Config/RxGroup", "ComIPduGroup"),
    ("/Configuration/EcuC/Config/Pdus", "EcucPduCollection"),
    ("/Configuration/PduR/Routes", "PduRRoutingPaths"),
    ("/Configuration/Rte/ComUser/Callbacks", "ComUserModuleCnf"),
    ("/Configuration/ComM/Config", "ComMConfigSet"),
    ("/Configuration/BswM/Config/Arbitration", "BswMArbitration"),
    ("/Configuration/BswM/Config/Control", "BswMModeControl"),
];

pub(super) fn append(
    patch: &mut ChannelPatch<'_, '_>,
    channel: &PlannedChannel<'_>,
    controller_id: u32,
    can_if_id: u32,
) -> Result<(), LocalizedText> {
    let xml = patch.xml;
    for (path, kind) in ANCHORS {
        patch.bind(path, xml.locate(kind)?);
    }
    let mut plan = channel.clone();
    let comm_id = xml.next_id("ComMChannelId")?;
    plan.index = comm_id.max(1) as usize;
    let generated = render_ecuc(std::slice::from_ref(&plan), xml.model.tx_period_ms, 0, 0)?;
    let doc = parse(&generated)?;
    let generated = allocate_handles(xml, &doc, controller_id, can_if_id)?;
    let doc = parse(&generated)?;

    let tx = channel.frames.iter().any(|frame| !frame.receive);
    let groups: &[(&str, &[&str])] = &[
        ("CanConfigSet", &["CanController", "CanHardwareObject"]),
        (
            "CanIfInitCfg",
            &["CanIfRxPduCfg", "CanIfTxPduCfg", "CanIfBufferCfg"],
        ),
        ("CanIfInitHohCfg", &["CanIfHrhCfg", "CanIfHthCfg"]),
        ("CanIfCtrlDrvCfg", &["CanIfCtrlCfg"]),
        ("ComConfig", &["ComSignal", "ComSignalGroup", "ComIPdu"]),
        ("EcucPduCollection", &["Pdu"]),
        (
            "PduRRoutingPaths",
            &["PduRRoutingPath", "PduRSrcPdu", "PduRDestPdu"],
        ),
        ("ComUserModuleCnf", &["ComUserSignal", "ComUserSignalGroup"]),
    ];
    let mut sources = std::collections::HashMap::new();
    for node in doc.descendants().filter(Node::is_element) {
        if let Some(kind) = definition(node) {
            sources.entry(kind).or_insert(node);
        }
    }
    for (kind, added) in groups {
        let source = sources.get(kind).copied().ok_or_else(|| missing(kind))?;
        let snippets = child(source, "SUB-CONTAINERS")?.children().filter(|node| {
            let Some(name) = child_text(*node, "SHORT-NAME") else {
                return false;
            };
            let Some(def) = definition(*node) else {
                return false;
            };
            added.contains(&def)
                && !matches!(
                    name,
                    "DiagRequest"
                        | "DiagResponse"
                        | "DiagRequestPdu"
                        | "DiagResponsePdu"
                        | "DiagRequestSdu"
                        | "DiagResponseSdu"
                )
                && (tx || def != "CanIfBufferCfg")
        });
        let body = patch.fragments(snippets)?;
        patch.append_child(xml.locate(kind)?, "SUB-CONTAINERS", &body)?;
    }
    mode::append(patch, &doc, &plan, comm_id)
}

fn allocate_handles(
    xml: &super::WorkspaceXml<'_>,
    doc: &Document<'_>,
    controller_id: u32,
    can_if_id: u32,
) -> Result<String, LocalizedText> {
    let pdur = xml
        .next_id("PduRSourcePduHandleId")?
        .max(xml.next_id("PduRDestPduHandleId")?);
    let offsets = [
        ("CanIfRxPduId", xml.next_id("CanIfRxPduId")?),
        ("CanIfTxPduId", xml.next_id("CanIfTxPduId")?),
        ("PduRSourcePduHandleId", pdur),
        ("PduRDestPduHandleId", pdur),
        ("ComUserCbkHandleId", xml.next_id("ComUserCbkHandleId")?),
    ];
    let mut hoh = xml.next_id("CanObjectId")?;
    let mut edits = FilePatchSet::default();
    for node in doc.descendants().filter(|node| node.has_tag_name("VALUE")) {
        let Some(parameter) = node.parent().and_then(definition) else {
            continue;
        };
        let value = match parameter {
            "CanControllerId" => controller_id,
            "CanIfCtrlId" => can_if_id,
            "CanObjectId" => {
                let value = hoh;
                hoh = hoh.checked_add(1).ok_or_else(capacity)?;
                value
            }
            _ => {
                let Some((_, base)) = offsets.iter().find(|(name, _)| *name == parameter) else {
                    continue;
                };
                let ordinal = node
                    .text()
                    .and_then(crate::definitions::unsigned_integer)
                    .ok_or_else(|| missing(parameter))?;
                base.checked_add(ordinal).ok_or_else(capacity)?
            }
        };
        edits.replace_range(node.range(), format!("<VALUE>{value}</VALUE>"));
    }
    edits.apply_to(doc.input_text())
}

fn sibling_snippet(
    patch: &mut ChannelPatch<'_, '_>,
    doc: &Document<'_>,
    path: &str,
    child_tag: &str,
) -> Result<(), LocalizedText> {
    let source = child(named(doc, path)?, child_tag)?;
    let body = patch.fragments(source.children().filter(Node::is_element))?;
    let target = patch
        .references
        .get(path)
        .and_then(|path| patch.xml.at(path))
        .ok_or_else(|| missing(path))?;
    patch.append_child(target, child_tag, &body)
}
