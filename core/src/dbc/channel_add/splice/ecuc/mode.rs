use super::super::edit_fragment;
use super::{ChannelPatch, child, definition, missing, parse, sibling_snippet};
use crate::dbc::diff_merge::index::{child_text, ecuc_param_text};
use crate::dbc::diff_merge::patch::FilePatchSet;
use crate::dbc::import::{PlannedChannel, xml_escape};
use crate::message::LocalizedText;
use roxmltree::Document;

pub(super) fn append(
    patch: &mut ChannelPatch<'_, '_>,
    doc: &Document<'_>,
    plan: &PlannedChannel<'_>,
    comm_id: u32,
) -> Result<(), LocalizedText> {
    let xml = patch.xml;
    let config = xml.locate("ComMConfigSet")?;
    let users: Vec<_> = xml
        .nodes()
        .filter(|node| definition(*node) == Some("ComMUser"))
        .collect();
    let user = users
        .iter()
        .copied()
        .find(|node| child_text(*node, "SHORT-NAME") == Some("HostUser"))
        .or_else(|| users.first().copied().filter(|_| users.len() == 1))
        .ok_or_else(|| missing("ComMUser"))?;
    patch.bind("/Configuration/ComM/Config/HostUser", user);
    let period = xml
        .nodes()
        .find(|node| definition(*node) == Some("ComMChannel"))
        .and_then(|channel| ecuc_param_text(channel, "/ComMMainFunctionPeriod"))
        .or_else(|| {
            xml.nodes()
                .find(|node| definition(*node) == Some("CanMainFunctionRWPeriods"))
                .and_then(|rw| ecuc_param_text(rw, "/CanMainFunctionPeriod"))
        })
        .unwrap_or("0.001");
    let can_sm = xml
        .nodes()
        .find(|node| definition(*node) == Some("CanSMConfiguration"));
    let new_channel = doc
        .descendants()
        .find(|node| definition(*node) == Some("ComMChannel"))
        .ok_or_else(|| missing("ComMChannel"))?;
    let generated = edit_fragment(new_channel, |node| {
        if !node.has_tag_name("VALUE") {
            return None;
        }
        match node.parent().and_then(definition) {
            Some("ComMChannelId") => Some(comm_id.to_string()),
            Some("ComMMainFunctionPeriod") => Some(period.to_owned()),
            Some("ComMBusType") if can_sm.is_some() => Some("COMM_BUS_TYPE_CAN".to_owned()),
            _ => None,
        }
    })?;
    let generated = parse(&generated)?;
    let root = generated.root_element();
    let mut removals = FilePatchSet::default();
    if can_sm.is_some() {
        let prefix = root
            .descendants()
            .find(|node| definition(*node) == Some("ComMCDDBusPrefix"))
            .ok_or_else(|| missing("ComMCDDBusPrefix"))?;
        removals.replace_range(prefix.range(), String::new());
    }
    let snippet = removals.apply_to(generated.input_text())?;
    let parsed = parse(&snippet)?;
    let body = patch.retarget(parsed.root_element())?;
    patch.append_child(config, "SUB-CONTAINERS", &body)?;

    let arbitration = "/Configuration/BswM/Config/Arbitration";
    if let Some(can_sm) = can_sm {
        let port = child(super::named(doc, arbitration)?, "SUB-CONTAINERS")?
            .children()
            .find(|node| definition(*node) == Some("BswMModeRequestPort"))
            .ok_or_else(|| missing("BswMModeRequestPort"))?;
        let comm_port = patch.retarget(port)?;
        let can_port = comm_port
            .replacen("<SHORT-NAME>CurrentMode", "<SHORT-NAME>CanSMMode", 1)
            .replace("BswMComMIndication", "BswMCanSMIndication")
            .replace("BswMComMChannelRef", "BswMCanSMChannelRef")
            .replace("COMM_NO_COMMUNICATION", "CANSM_BSWM_NO_COMMUNICATION");
        patch.append_child(
            xml.locate("BswMArbitration")?,
            "SUB-CONTAINERS",
            &(comm_port + &can_port),
        )?;
        append_network(patch, can_sm, config, plan)?;
    } else {
        sibling_snippet(patch, doc, arbitration, "SUB-CONTAINERS")?;
        let control_path = "/Configuration/BswM/Config/Control";
        let source = child(super::named(doc, control_path)?, "SUB-CONTAINERS")?;
        let mut body = patch.fragments(source.children().filter(roxmltree::Node::is_element))?;
        if plan.index as u32 != comm_id {
            body = body.replace(
                &format!("Ecu_HostBusSM_ConfirmControllerMode({}u, ", plan.index),
                &format!("Ecu_HostBusSM_ConfirmControllerMode({comm_id}u, "),
            );
        }
        let target = patch
            .references
            .get(control_path)
            .and_then(|path| patch.xml.at(path))
            .ok_or_else(|| missing(control_path))?;
        patch.append_child(target, "SUB-CONTAINERS", &body)?;
    }
    Ok(())
}

fn append_network(
    patch: &mut ChannelPatch<'_, '_>,
    config: roxmltree::Node<'_, '_>,
    comm: roxmltree::Node<'_, '_>,
    plan: &PlannedChannel<'_>,
) -> Result<(), LocalizedText> {
    let def = "/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork";
    let controller = format!("{def}/CanSMController");
    let example = config
        .descendants()
        .find(|node| definition(*node) == Some("CanSMManagerNetwork"));
    let mut params = String::new();
    for (field, kind, default) in [
        ("CanSMBorCounterL1ToL2", "INTEGER", "2"),
        ("CanSMBorTxConfirmationPolling", "BOOLEAN", "false"),
        ("CanSMBorTimeL1", "FLOAT", "0.004"),
        ("CanSMBorTimeL2", "FLOAT", "0.012"),
        ("CanSMBorTimeTxEnsured", "FLOAT", "0.030"),
    ] {
        let value = example
            .and_then(|node| ecuc_param_text(node, &format!("/{field}")))
            .unwrap_or(default);
        params.push_str(&format!(r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">{def}/{field}</DEFINITION-REF><VALUE>{}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#, xml_escape(value)));
    }
    let comm_path = super::super::named_path(comm);
    let if_path = patch
        .references
        .get("/Configuration/CanIf/Controller")
        .ok_or_else(|| missing("CanIfCtrlDrvCfg"))?;
    let network_name = &plan.comm_name;
    let if_controller = &plan.ecuc_controller_name;
    let body = format!(
        r#"<ECUC-CONTAINER-VALUE>
<SHORT-NAME>{network_name}</SHORT-NAME>
<DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{def}</DEFINITION-REF>
<PARAMETER-VALUES>{params}</PARAMETER-VALUES>
<REFERENCE-VALUES><ECUC-REFERENCE-VALUE>
<DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{def}/CanSMComMNetworkHandleRef</DEFINITION-REF>
<VALUE-REF DEST="ECUC-CONTAINER-VALUE">{comm_path}/{network_name}</VALUE-REF>
</ECUC-REFERENCE-VALUE></REFERENCE-VALUES>
<SUB-CONTAINERS><ECUC-CONTAINER-VALUE>
<SHORT-NAME>Controller</SHORT-NAME>
<DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{controller}</DEFINITION-REF>
<REFERENCE-VALUES><ECUC-REFERENCE-VALUE>
<DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{controller}/CanSMControllerId</DEFINITION-REF>
<VALUE-REF DEST="ECUC-CONTAINER-VALUE">{if_path}/{if_controller}</VALUE-REF>
</ECUC-REFERENCE-VALUE></REFERENCE-VALUES>
</ECUC-CONTAINER-VALUE></SUB-CONTAINERS>
</ECUC-CONTAINER-VALUE>"#
    );
    patch.append_child(config, "SUB-CONTAINERS", &body)
}
