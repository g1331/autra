//! Source-backed Classical CAN NM fixtures built on the existing ECU samples.
use super::mainline::{change, named, parameter, subtree};
use autosar_config_core::integration::InputSource;
use roxmltree::{Document, Node};

const PDU: &str = "EcuC/EcucConfigSet/EcucPduCollection/Pdu";
const SM: &str = "CanSM/CanSMConfiguration/CanSMManagerNetwork";
const NM: &str = "CanNm/CanNmGlobalConfig/CanNmChannelConfig";

fn definition<'a>(node: Node<'a, '_>) -> &'a str {
    node.children()
        .find(|child| child.has_tag_name("DEFINITION-REF"))
        .and_then(|child| child.text())
        .unwrap_or_default()
}

fn param(owner: &str, name: &str, kind: &str, value: &str) -> String {
    let value_tag = if kind == "ENUMERATION" {
        "TEXTUAL"
    } else {
        "NUMERICAL"
    };
    format!(
        r#"<ECUC-{value_tag}-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">/AUTOSAR/EcucDefs/{owner}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{value_tag}-PARAM-VALUE>"#
    )
}

fn reference(owner: &str, name: &str, target: &str) -> String {
    format!(
        r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/{owner}/{name}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{target}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
    )
}

fn group(tag: &str, body: &str) -> String {
    if body.is_empty() {
        String::new()
    } else {
        format!("<{tag}>{body}</{tag}>")
    }
}

fn container(def: &str, name: &str, parameters: &str, refs: &str, children: &str) -> String {
    let kind = if def.ends_with("/NmBusType") || def.ends_with("/XcpPdu") {
        "CHOICE"
    } else {
        "PARAM-CONF"
    };
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-{kind}-CONTAINER-DEF">/AUTOSAR/EcucDefs/{def}</DEFINITION-REF>{}{}{}</ECUC-CONTAINER-VALUE>"#,
        group("PARAMETER-VALUES", parameters),
        group("REFERENCE-VALUES", refs),
        group("SUB-CONTAINERS", children)
    )
}

fn module(name: &str, containers: &str) -> String {
    format!(
        r#"<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/{name}</DEFINITION-REF><CONTAINERS>{containers}</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>"#
    )
}

fn edit(source: &mut InputSource, rule: impl FnOnce(&str) -> String) {
    let text = std::str::from_utf8(source.bytes()).unwrap();
    *source = InputSource::new(source.logical_path(), rule(text).into_bytes()).unwrap();
}

fn replace_nodes(input: &str, replacements: impl Fn(Node<'_, '_>) -> Option<String>) -> String {
    let parsed = Document::parse(input).unwrap();
    let edits = parsed
        .descendants()
        .filter_map(|node| replacements(node).map(|replacement| (node.range(), replacement)))
        .collect::<Vec<_>>();
    let mut output = input.to_owned();
    for (range, replacement) in edits.into_iter().rev() {
        output.replace_range(range, &replacement);
    }
    output
}

fn configure_modes(sources: &mut [InputSource], passive: bool, nm_count: usize) {
    let ecuc = sources
        .iter_mut()
        .find(|source| source.logical_path() == "ecuc.arxml")
        .unwrap();
    edit(ecuc, |input| {
        let changed = replace_nodes(input, |node| {
            let def = definition(node);
            if [
                "/ComMCDDBusPrefix",
                "/BswMUserIncludeFiles",
                "/BswMRule",
                "/BswMModeCondition",
                "/BswMLogicalExpression",
                "/BswMAction",
                "/BswMActionList",
                "/CanIfDispatchUserCtrlModeIndicationName",
                "/CanIfDispatchUserCtrlBusOffName",
            ]
            .iter()
            .any(|suffix| def.ends_with(suffix))
            {
                Some(String::new())
            } else if def.ends_with("/BswMModeRequestPort") {
                let xml = &input[node.range()];
                let can_sm = xml
                    .replace("CurrentMode", "CanSMMode")
                    .replace("BswMComMIndication", "BswMCanSMIndication")
                    .replace("BswMComMChannelRef", "BswMCanSMChannelRef")
                    .replace("COMM_NO_COMMUNICATION", "CANSM_BSWM_NO_COMMUNICATION");
                Some(format!("{xml}{can_sm}"))
            } else if def.ends_with("/ComMNmVariant") || def.ends_with("/ComMUserChannel") {
                let channel = node
                    .ancestors()
                    .find(|owner| definition(*owner).ends_with("/ComMChannel"))
                    .unwrap();
                let short = channel
                    .children()
                    .find(|child| child.has_tag_name("SHORT-NAME"))
                    .unwrap()
                    .text()
                    .unwrap();
                let ordinal = short
                    .strip_prefix("Host")
                    .and_then(|suffix| suffix.parse::<usize>().ok())
                    .unwrap_or(0);
                let xml = &input[node.range()];
                if def.ends_with("/ComMUserChannel") {
                    return (ordinal != 0)
                        .then(|| xml.replace("/HostUser</VALUE-REF>", "/SecondUser</VALUE-REF>"));
                }
                let value = if ordinal >= nm_count {
                    "NONE"
                } else if passive {
                    "PASSIVE"
                } else {
                    "FULL"
                };
                Some(xml.replace("<VALUE>NONE</VALUE>", &format!("<VALUE>{value}</VALUE>")))
            } else {
                let change = if def.ends_with("/ComMBusType") {
                    Some(("COMM_BUS_TYPE_CDD", "COMM_BUS_TYPE_CAN"))
                } else if def.ends_with("/BswMCanSMEnabled") {
                    Some(("false", "true"))
                } else if def.ends_with("/CanIfDispatchUserCtrlModeIndicationUL")
                    || def.ends_with("/CanIfDispatchUserCtrlBusOffUL")
                {
                    Some(("CDD", "CAN_SM"))
                } else {
                    None
                };
                change.map(|(from, to)| {
                    input[node.range()].replace(
                        &format!("<VALUE>{from}</VALUE>"),
                        &format!("<VALUE>{to}</VALUE>"),
                    )
                })
            }
        });
        replace_nodes(&changed, |node| {
            (node.has_tag_name("SUB-CONTAINERS")
                && !node.children().any(|child| child.is_element()))
            .then(String::new)
        })
    });
}

fn schedule(sources: &mut [InputSource], count: usize, can_nm: bool, pn: bool) {
    let bsw = subtree(sources, "bsw.arxml", "AR-PACKAGE", "AUTOSAR_CanTp");
    let scheduled = replace_nodes(&bsw, |node| {
        let init_definition = named(node, "BSW-MODULE-ENTRY", "CanTp_Init");
        let init_reference = node.has_tag_name("BSW-MODULE-ENTRY-REF-CONDITIONAL")
            && node
                .children()
                .any(|child| child.text() == Some("/AUTOSAR_CanTp/BswModuleEntrys/CanTp_Init"));
        (init_definition || init_reference).then(String::new)
    });
    let mapping = subtree(sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "CanTp");
    let added = if can_nm { 3 } else { 2 } + usize::from(pn);
    let ecuc = sources
        .iter_mut()
        .find(|source| source.logical_path() == "ecuc.arxml")
        .unwrap();
    edit(ecuc, |input| {
        replace_nodes(input, |node| {
            let def = definition(node.parent()?);
            if node.has_tag_name("VALUE")
                && (def.ends_with("/RteBswPositionInTask") || def.ends_with("/RtePositionInTask"))
            {
                node.text()?
                    .parse::<usize>()
                    .ok()
                    .filter(|value| *value > count)
                    .map(|value| format!("<VALUE>{}</VALUE>", value + added))
            } else {
                None
            }
        })
    });
    let current_mapping = subtree(sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "CanTp");
    let mut mappings = String::new();
    let mut position = count + 1;
    for (module, module_id) in [("CanSM", 140), ("CanNm", 31), ("Nm", 29), ("BswM", 42)] {
        if (module == "CanNm" && !can_nm) || (module == "Nm" && !pn) {
            continue;
        }
        let clone = scheduled.replace("CanTp", module).replace(
            "<MODULE-ID>35</MODULE-ID>",
            &format!("<MODULE-ID>{module_id}</MODULE-ID>"),
        );
        change(sources, "bsw.arxml", &bsw, &format!("{bsw}{clone}"));
        mappings.push_str(&mapping.replace("CanTp", module));
        position += 1;
    }
    change(
        sources,
        "ecuc.arxml",
        &current_mapping,
        &format!("{current_mapping}{mappings}"),
    );
    let mut position = position - added;
    for module in ["CanSM", "CanNm", "Nm", "BswM"] {
        if (module != "CanNm" || can_nm) && (module != "Nm" || pn) {
            parameter(
                sources,
                module,
                "RteBswPositionInTask",
                &position.to_string(),
            );
            position += 1;
        }
    }
}

fn frame_routes(
    sources: &mut [InputSource],
    count: usize,
    passive: bool,
    kind: &str,
    length: &str,
) -> Vec<(u16, u16)> {
    let mut handles = Vec::new();
    for channel in 0..count {
        let suffix = if channel == 0 {
            String::new()
        } else {
            channel.to_string()
        };
        let mut ids = (0, 0);
        for (direction, id) in [("Rx", 0x510), ("Tx", 0x511)] {
            if passive && direction == "Tx" {
                continue;
            }
            let original = format!("{direction}Value{suffix}");
            let nm = format!("{direction}{kind}{channel}");
            let tag_name = format!("{}-PDU", kind.to_ascii_uppercase());
            for (tag, tail) in [
                ("CAN-FRAME-TRIGGERING", "Trigger"),
                ("PDU-TRIGGERING", "PduTrigger"),
                ("CAN-FRAME", "Frame"),
                ("I-SIGNAL-I-PDU", "Pdu"),
                ("FRAME-PORT", "FramePort"),
                ("I-PDU-PORT", "PduPort"),
            ] {
                let base = subtree(sources, "extract.arxml", tag, &format!("{original}{tail}"));
                let mut clone = base.replace(&original, &nm);
                clone = clone.replace("LENGTH>4<", &format!("LENGTH>{length}<"));
                if length == "12" {
                    clone =
                        clone.replace("<CAN-FD-FRAME-SUPPORT>false", "<CAN-FD-FRAME-SUPPORT>true");
                }
                let clone = if tag == "CAN-FRAME-TRIGGERING" {
                    replace_nodes(&clone, |node| {
                        node.has_tag_name("IDENTIFIER")
                            .then(|| format!("<IDENTIFIER>{id}</IDENTIFIER>"))
                    })
                } else {
                    clone
                };
                let clone = replace_nodes(&clone, |node| {
                    matches!(
                        node.tag_name().name(),
                        "I-SIGNAL-TO-PDU-MAPPINGS" | "I-SIGNAL-TRIGGERINGS"
                    )
                    .then(String::new)
                });
                let clone = if tag == "I-SIGNAL-I-PDU" {
                    clone.replace("I-SIGNAL-I-PDU", &tag_name)
                } else {
                    clone.replace("DEST=\"I-SIGNAL-I-PDU\"", &format!("DEST=\"{tag_name}\""))
                };
                change(sources, "extract.arxml", &base, &format!("{base}{clone}"));
            }
            let network = if channel == 0 {
                "ReferenceCan".into()
            } else {
                format!("ReferenceCan{channel}")
            };
            let pdu = subtree(
                sources,
                "ecuc.arxml",
                "ECUC-CONTAINER-VALUE",
                &format!("{original}Pdu"),
            );
            let pdu = pdu.replace(&original, &nm);
            let global = pdu.replace("</ECUC-CONTAINER-VALUE>", &format!(
                r#"<REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/{PDU}/SysTPduToFrameTriggeringRef</DEFINITION-REF><VALUE-REF DEST="CAN-FRAME-TRIGGERING">/Extract/{network}/Channel/{nm}Trigger</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#
            ));
            let base = subtree(
                sources,
                "ecuc.arxml",
                "ECUC-CONTAINER-VALUE",
                &format!("{original}Pdu"),
            );
            change(sources, "ecuc.arxml", &base, &format!("{base}{global}"));
            let kind = format!("/CanIf{direction}PduCfg");
            let ecuc = sources
                .iter()
                .find(|source| source.logical_path() == "ecuc.arxml")
                .unwrap();
            let source = std::str::from_utf8(ecuc.bytes()).unwrap();
            let doc = Document::parse(source).unwrap();
            let routes: Vec<_> = doc
                .descendants()
                .filter(|node| {
                    node.has_tag_name("ECUC-CONTAINER-VALUE") && definition(*node).ends_with(&kind)
                })
                .collect();
            let new_handle = u16::try_from(routes.len()).unwrap();
            let route = routes
                .into_iter()
                .find(|node| named(*node, "ECUC-CONTAINER-VALUE", &original))
                .unwrap_or_else(|| panic!("missing {kind}/{original}"));
            let base = source[route.range()].to_owned();
            let clone = base.replace(&original, &nm);
            change(sources, "ecuc.arxml", &base, &format!("{base}{clone}"));
            parameter(
                sources,
                &nm,
                &format!("CanIf{direction}PduId"),
                &new_handle.to_string(),
            );
            parameter(
                sources,
                &nm,
                &format!("CanIf{direction}PduCanId"),
                &id.to_string(),
            );
            if direction == "Rx" {
                ids.0 = new_handle;
            } else {
                ids.1 = new_handle;
            }
        }
        handles.push(ids);
    }
    handles
}

pub(crate) fn xcp_sources(fd: bool) -> Vec<InputSource> {
    let mut sources = super::multichannel::multichannel_sources(1);
    let length = if fd { "12" } else { "8" };
    if fd {
        super::mainline::enable_can_fd(&mut sources, "");
    }
    frame_routes(&mut sources, 1, false, "Xcp", length);
    for direction in ["Rx", "Tx"] {
        parameter(
            &mut sources,
            &format!("{direction}Xcp0Pdu"),
            "PduLength",
            length,
        );
        if fd {
            parameter(
                &mut sources,
                &format!("{direction}Xcp0"),
                &format!("CanIf{direction}PduCanIdType"),
                "STANDARD_FD_CAN",
            );
        }
    }
    parameter(&mut sources, "RxXcp0", "CanIfRxPduDataLength", length);
    let general = "Xcp/XcpGeneral";
    let settings = [
        ("XcpOnCanEnabled", "BOOLEAN", "true"),
        ("XcpDevErrorDetect", "BOOLEAN", "true"),
        ("XcpFlashProgrammingEnabled", "BOOLEAN", "false"),
        ("XcpMaxCto", "INTEGER", length),
        ("XcpMaxDto", "INTEGER", length),
    ]
    .into_iter()
    .map(|(field, kind, val)| param(general, field, kind, val))
    .collect::<String>();
    let mut children = String::new();
    for direction in ["Rx", "Tx"] {
        let def = format!("Xcp/XcpConfig/XcpPdu/Xcp{direction}Pdu");
        let pdu = container(
            &def,
            direction,
            &param(&def, &format!("Xcp{direction}PduId"), "INTEGER", "0"),
            &reference(
                &def,
                &format!("Xcp{direction}PduRef"),
                &format!("/Configuration/EcuC/Config/Pdus/{direction}Xcp0Pdu"),
            ),
            "",
        );
        children += &container(
            "Xcp/XcpConfig/XcpPdu",
            &format!("{direction}Choice"),
            "",
            "",
            &pdu,
        );
    }
    let ram = "Xcp/XcpConfig/AutraXcpMemoryRegion";
    for (name, address, write) in [("Gain", "8192", "true"), ("Speed", "4096", "false")] {
        let params = param(ram, "AutraXcpAddress", "INTEGER", address)
            + &param(ram, "AutraXcpSize", "INTEGER", "4")
            + &param(ram, "AutraXcpWritable", "BOOLEAN", write);
        children += &container(ram, name, &params, "", "");
    }
    let config = container(general, "XcpGeneral", &settings, "", "")
        + &container("Xcp/XcpConfig", "Config", "", "", &children);
    let original = subtree(
        &sources,
        "ecuc.arxml",
        "ECUC-MODULE-CONFIGURATION-VALUES",
        "BswM",
    );
    let module = module("Xcp", &config);
    change(
        &mut sources,
        "ecuc.arxml",
        &original,
        &format!("{original}{module}"),
    );
    sources
}

fn cansm(channel: usize, dem: bool) -> String {
    let suffix = if channel == 0 {
        String::new()
    } else {
        channel.to_string()
    };
    let controller = container(
        &format!("{SM}/CanSMController"),
        "Controller",
        "",
        &reference(
            &format!("{SM}/CanSMController"),
            "CanSMControllerId",
            &format!("/Configuration/CanIf/Controller/Controller{suffix}"),
        ),
        "",
    );
    let event_owner = format!("{SM}/CanSMDemEventParameterRefs");
    let event = if dem {
        container(
            &event_owner,
            "Monitor",
            "",
            &reference(
                &event_owner,
                "CANSM_E_BUS_OFF",
                "/Configuration/Dem/Config/CounterMonitor",
            ),
            "",
        )
    } else {
        String::new()
    };
    let mut params = param(SM, "CanSMBorCounterL1ToL2", "INTEGER", "2");
    params.push_str(&param(
        SM,
        "CanSMBorTxConfirmationPolling",
        "BOOLEAN",
        "false",
    ));
    for (name, time) in [
        ("CanSMBorTimeL1", "0.004"),
        ("CanSMBorTimeL2", "0.012"),
        ("CanSMBorTimeTxEnsured", "0.030"),
    ] {
        params.push_str(&param(SM, name, "FLOAT", time));
    }
    container(
        SM,
        &format!("Network{channel}"),
        &params,
        &reference(
            SM,
            "CanSMComMNetworkHandleRef",
            &format!("/Configuration/ComM/Config/Host{suffix}"),
        ),
        &(controller + &event),
    )
}

fn cannm(channel: usize, passive: bool, rx: u16, tx: u16) -> (String, String) {
    let suffix = if channel == 0 {
        String::new()
    } else {
        channel.to_string()
    };
    let comm = format!("/Configuration/ComM/Config/Host{suffix}");
    let rx_def = format!("{NM}/CanNmRxPdu");
    let tx_def = format!("{NM}/CanNmTxPdu");
    let r = container(
        &rx_def,
        "Rx",
        &param(&rx_def, "CanNmRxPduId", "INTEGER", &rx.to_string()),
        &reference(
            &rx_def,
            "CanNmRxPduRef",
            &format!("/Configuration/EcuC/Config/Pdus/RxNm{channel}Pdu"),
        ),
        "",
    );
    let t = if passive {
        String::new()
    } else {
        container(
            &tx_def,
            "Tx",
            &param(
                &tx_def,
                "CanNmTxConfirmationPduId",
                "INTEGER",
                &tx.to_string(),
            ),
            &reference(
                &tx_def,
                "CanNmTxPduRef",
                &format!("/Configuration/EcuC/Config/Pdus/TxNm{channel}Pdu"),
            ),
            "",
        )
    };
    let params = [
        ("CanNmBusLoadReductionActive", "BOOLEAN", "false"),
        ("CanNmCarWakeUpRxEnabled", "BOOLEAN", "false"),
        ("CanNmRepeatMsgIndEnabled", "BOOLEAN", "false"),
        ("CanNmStayInPbsEnabled", "BOOLEAN", "false"),
        ("CanNmMsgReducedTime", "FLOAT", "0.008"),
        ("CanNmNodeId", "INTEGER", "7"),
        ("CanNmNodeIdEnabled", "BOOLEAN", "true"),
        (
            "CanNmNodeDetectionEnabled",
            "BOOLEAN",
            if passive { "false" } else { "true" },
        ),
        ("CanNmPduNidPosition", "ENUMERATION", "CANNM_PDU_BYTE_0"),
        ("CanNmPduCbvPosition", "ENUMERATION", "CANNM_PDU_BYTE_1"),
        ("CanNmImmediateNmTransmissions", "INTEGER", "0"),
        ("CanNmMsgCycleTime", "FLOAT", "0.005"),
        ("CanNmMsgCycleOffset", "FLOAT", "0.001"),
        ("CanNmRepeatMessageTime", "FLOAT", "0.010"),
        ("CanNmTimeoutTime", "FLOAT", "0.020"),
        ("CanNmWaitBusSleepTime", "FLOAT", "0.015"),
    ]
    .into_iter()
    .map(|(name, kind, value)| param(NM, name, kind, value))
    .collect::<String>();
    let channel_config = container(
        NM,
        &format!("Channel{channel}"),
        &params,
        &reference(NM, "CanNmComMNetworkHandleRef", &comm),
        &(r + &t),
    );
    let channel_def = "Nm/NmChannelConfig";
    let bus_def = "Nm/NmChannelConfig/NmBusType/NmStandardBusNmConfig";
    let bus = container(
        bus_def,
        "CAN",
        &param(
            bus_def,
            "NmStandardBusType",
            "ENUMERATION",
            "NM_BUSNM_CANNM",
        ),
        "",
        "",
    );
    let passive = if passive { "true" } else { "false" };
    let nm = container(
        channel_def,
        &format!("Channel{channel}"),
        &(param(channel_def, "NmPncBitVectorLength", "INTEGER", "0")
            + &param(channel_def, "NmPassiveModeEnabled", "BOOLEAN", passive)
            + &param(channel_def, "NmChannelSleepMaster", "BOOLEAN", "false")),
        &reference(channel_def, "NmComMChannelRef", &comm),
        &container("Nm/NmChannelConfig/NmBusType", "Bus", "", "", &bus),
    );
    (channel_config, nm)
}

pub(crate) fn sources(
    channels: usize,
    nm_count: usize,
    passive: bool,
    dem: bool,
) -> Vec<InputSource> {
    let mut sources = if dem {
        super::dem::sources()
    } else {
        super::multichannel::multichannel_sources(channels)
    };
    if dem {
        parameter(&mut sources, "Enabled", "DemEnableConditionStatus", "true");
        parameter(
            &mut sources,
            "CounterMonitor",
            "DemEventConfirmationThreshold",
            "1",
        );
    }
    if channels == 2 {
        super::mainline::add_second_comm_user(&mut sources);
    }
    attach(sources, channels, nm_count, passive, dem)
}

/// Enable the two optional CanSM services in a real single-channel project.
pub(crate) fn cansm_services(dem: bool) -> Vec<InputSource> {
    let mut inputs = sources(1, 1, false, dem);
    let general = "CanSM/CanSMGeneral";
    let services = param(general, "CanSMTxOfflineActiveSupport", "BOOLEAN", "true")
        + &param(general, "CanSMSetBaudrateApi", "BOOLEAN", "true");
    super::mainline::xml_edit(
        &mut inputs,
        "ecuc.arxml",
        |node| definition(node).ends_with("/CanSMGeneral"),
        |text| {
            text.replace(
                "</PARAMETER-VALUES>",
                &format!("{services}</PARAMETER-VALUES>"),
            )
        },
    );
    inputs
}

pub(crate) fn grouped_controllers() -> Vec<InputSource> {
    let sources = super::multichannel::controller_sources(2, 1);
    let mut sources = attach(sources, 1, 0, false, false);
    let binding = |node: roxmltree::Node<'_, '_>| {
        named(node, "ECUC-CONTAINER-VALUE", "Controller")
            && node
                .children()
                .any(|n| n.text().is_some_and(|t| t.ends_with("/CanSMController")))
    };
    super::mainline::xml_edit(&mut sources, "ecuc.arxml", binding, |text| {
        format!(
            "{text}{}",
            text.replace("<SHORT-NAME>Controller<", "<SHORT-NAME>Secondary<")
                .replace("/Controller/Controller<", "/Controller/Controller1<")
        )
    });
    sources
}

pub(crate) fn attach(
    sources: Vec<InputSource>,
    channels: usize,
    nm_count: usize,
    passive: bool,
    dem: bool,
) -> Vec<InputSource> {
    attach_network(sources, channels, nm_count, passive, dem, false)
}

fn attach_network(
    mut sources: Vec<InputSource>,
    channels: usize,
    nm_count: usize,
    passive: bool,
    dem: bool,
    pn: bool,
) -> Vec<InputSource> {
    configure_modes(&mut sources, passive, nm_count);
    schedule(&mut sources, channels, nm_count != 0, pn);
    let handles = frame_routes(&mut sources, nm_count, passive, "Nm", "4");
    let networks = (0..channels)
        .map(|channel| cansm(channel, dem))
        .collect::<String>();
    let general = "CanSM/CanSMGeneral";
    let configuration = "CanSM/CanSMConfiguration";
    let general_params = param(general, "CanSMMainFunctionTimePeriod", "FLOAT", "0.001")
        + &param(general, "CanSMDevErrorDetect", "BOOLEAN", "true")
        + &param(general, "CanSMVersionInfoApi", "BOOLEAN", "false");
    let config_params = param(
        configuration,
        "CanSMModeRequestRepetitionMax",
        "INTEGER",
        "0",
    ) + &param(
        configuration,
        "CanSMModeRequestRepetitionTime",
        "FLOAT",
        "0",
    );
    let mut modules = module(
        "CanSM",
        &format!(
            "{}{}",
            container(general, "General", &general_params, "", ""),
            container(configuration, "Config", &config_params, "", &networks)
        ),
    );
    if !handles.is_empty() {
        let (can_nm, nm): (Vec<_>, Vec<_>) = handles
            .into_iter()
            .enumerate()
            .map(|(channel, (rx, tx))| cannm(channel, passive, rx, tx))
            .unzip();
        let global = "CanNm/CanNmGlobalConfig";
        let switches = "CanNmBusLoadReductionEnabled CanNmBusSynchronizationEnabled CanNmComUserDataSupport CanNmCoordinatorSyncSupport CanNmDevErrorDetect CanNmDynamicPncToChannelMappingSupport CanNmGlobalPnSupport CanNmImmediateRestartEnabled CanNmImmediateTxconfEnabled CanNmPduRxIndicationEnabled CanNmRemoteSleepIndEnabled CanNmStateChangeIndEnabled CanNmUserDataEnabled CanNmVersionInfoApi".split_whitespace().map(|name|param(global,name,"BOOLEAN","false")).collect::<String>();
        let params = switches
            + &param(global, "CanNmMainFunctionPeriod", "FLOAT", "0.001")
            + &param(global, "CanNmComControlEnabled", "BOOLEAN", "false")
            + &param(
                global,
                "CanNmPassiveModeEnabled",
                "BOOLEAN",
                if passive { "true" } else { "false" },
            );
        modules.push_str(&module(
            "CanNm",
            &container(global, "Global", &params, "", &can_nm.concat()),
        ));
        let features = "Nm/NmGlobalConfig/NmGlobalFeatures";
        let nm_features = container(
            features,
            "Features",
            &(param(features, "NmComControlEnabled", "BOOLEAN", "false")
                + &param(features, "NmCoordinatorSupportEnabled", "BOOLEAN", "false")),
            "",
            "",
        );
        let constants = "Nm/NmGlobalConfig/NmGlobalConstants";
        let properties = "Nm/NmGlobalConfig/NmGlobalProperties";
        let globals = container(
            constants,
            "Constants",
            &param(
                constants,
                "NmNumberOfChannels",
                "INTEGER",
                &nm.len().to_string(),
            ),
            "",
            "",
        ) + &nm_features
            + &container(
                properties,
                "Properties",
                &param(properties, "NmDevErrorDetect", "BOOLEAN", "true"),
                "",
                "",
            );
        let nm_global = container(
            "Nm/NmGlobalConfig",
            "Global",
            "",
            &reference(
                "Nm/NmGlobalConfig",
                "NmEcucPartitionRef",
                "/Configuration/EcuC/Partitions/OwnerPartition",
            ),
            &globals,
        );
        modules.push_str(&module("Nm", &format!("{nm_global}{}", nm.concat())));
    }
    let original = subtree(
        &sources,
        "ecuc.arxml",
        "ECUC-MODULE-CONFIGURATION-VALUES",
        "BswM",
    );
    change(
        &mut sources,
        "ecuc.arxml",
        &original,
        &format!("{original}{modules}"),
    );
    sources
}

fn append_child(sources: &mut [InputSource], owner: &str, child: &str) {
    super::mainline::xml_edit(
        sources,
        "ecuc.arxml",
        |node| definition(node) == format!("/AUTOSAR/EcucDefs/{owner}"),
        |xml| xml.replacen("<SUB-CONTAINERS>", &format!("<SUB-CONTAINERS>{child}"), 1),
    );
}

pub(crate) fn partial_network() -> Vec<InputSource> {
    let mut inputs = attach_network(
        super::multichannel::multichannel_sources(1),
        1,
        1,
        false,
        false,
        true,
    );
    let mask = "Nm/NmChannelConfig/NmPnFilterMaskByte";
    append_child(
        &mut inputs,
        "Nm/NmChannelConfig",
        &container(
            mask,
            "Mask0",
            &(param(mask, "NmPnFilterMaskByteIndex", "INTEGER", "0")
                + &param(mask, "NmPnFilterMaskByteValue", "INTEGER", "5")),
            "",
            "",
        ),
    );
    parameter(&mut inputs, "Channel0", "NmPncBitVectorLength", "1");
    parameter(&mut inputs, "Global", "CanNmGlobalPnSupport", "true");
    for (owner, name, kind, value) in [
        ("CanSM/CanSMGeneral", "CanSMPncSupport", "BOOLEAN", "true"),
        (
            "Nm/NmGlobalConfig/NmGlobalFeatures",
            "NmPartialNetworkSupportEnabled",
            "BOOLEAN",
            "true",
        ),
        (
            "Nm/NmGlobalConfig/NmGlobalProperties",
            "NmPnEiraCalcEnabled",
            "BOOLEAN",
            "true",
        ),
        (
            "Nm/NmGlobalConfig/NmGlobalProperties",
            "NmPnResetTime",
            "FLOAT",
            "0.012",
        ),
        (
            "Nm/NmGlobalConfig/NmGlobalProperties",
            "NmPncBitVectorOffset",
            "INTEGER",
            "3",
        ),
        ("Nm/NmChannelConfig", "NmPnEnabled", "BOOLEAN", "true"),
        (
            "Nm/NmChannelConfig",
            "NmPnEraCalcEnabled",
            "BOOLEAN",
            "true",
        ),
        (NM, "CanNmPnEnabled", "BOOLEAN", "true"),
        (NM, "CanNmMsgTimeoutTime", "FLOAT", "0.003"),
        (NM, "CanNmAllNmMessagesKeepAwake", "BOOLEAN", "false"),
        (
            NM,
            "CanNmPnHandleMultipleNetworkRequests",
            "BOOLEAN",
            "true",
        ),
        (NM, "CanNmImmediateNmCycleTime", "FLOAT", "0.002"),
    ] {
        super::mainline::xml_edit(
            &mut inputs,
            "ecuc.arxml",
            |node| definition(node) == format!("/AUTOSAR/EcucDefs/{owner}"),
            |xml| {
                xml.replacen(
                    "<PARAMETER-VALUES>",
                    &format!("<PARAMETER-VALUES>{}", param(owner, name, kind, value)),
                    1,
                )
            },
        );
    }
    parameter(
        &mut inputs,
        "Channel0",
        "CanNmImmediateNmTransmissions",
        "2",
    );
    inputs
}

pub(crate) fn user_data() -> Vec<InputSource> {
    let mut inputs = sources(1, 1, false, false);
    let tx = "CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmUserDataTxPdu";
    append_child(
        &mut inputs,
        NM,
        &container(
            tx,
            "UserTx",
            &param(tx, "CanNmTxUserDataPduId", "INTEGER", "37"),
            &reference(
                tx,
                "CanNmTxUserDataPduRef",
                "/Configuration/EcuC/Config/Pdus/TxValuePdu",
            ),
            "",
        ),
    );
    parameter(&mut inputs, "Global", "CanNmComUserDataSupport", "true");
    for (name, value) in [
        ("CanNmNodeDetectionEnabled", "false"),
        ("CanNmNodeIdEnabled", "false"),
        ("CanNmPduNidPosition", "CANNM_PDU_OFF"),
        ("CanNmPduCbvPosition", "CANNM_PDU_OFF"),
    ] {
        parameter(&mut inputs, "Channel0", name, value);
    }
    inputs
}
