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

#[derive(Clone, Debug)]
pub(crate) struct OsekNmFixtureSpec {
    pub node_id: u8,
    pub base_id: u32,
    pub max_offset: u8,
    pub use_mask: bool,
    pub extended: bool,
    pub passive: bool,
    pub t_typ_ms: u32,
    pub t_max_ms: u32,
    pub t_error_ms: u32,
    pub t_wait_bus_sleep_ms: u32,
}

impl Default for OsekNmFixtureSpec {
    fn default() -> Self {
        Self {
            node_id: 1,
            base_id: 0x400,
            max_offset: 0xFF,
            use_mask: false,
            extended: false,
            passive: false,
            t_typ_ms: 5,
            t_max_ms: 15,
            t_error_ms: 20,
            t_wait_bus_sleep_ms: 15,
        }
    }
}

fn autra_param(owner: &str, name: &str, kind: &str, value: &str) -> String {
    let value_tag = if matches!(kind, "ENUMERATION" | "STRING" | "FUNCTION-NAME") {
        "TEXTUAL"
    } else {
        "NUMERICAL"
    };
    format!(
        r#"<ECUC-{value_tag}-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">/AUTOSAR_Autra/EcucDefs/{owner}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{value_tag}-PARAM-VALUE>"#
    )
}

fn autra_ref(owner: &str, name: &str, target: &str) -> String {
    format!(
        r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR_Autra/EcucDefs/{owner}/{name}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{target}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
    )
}

fn autra_container(def: &str, name: &str, parameters: &str, refs: &str, children: &str) -> String {
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR_Autra/EcucDefs/{def}</DEFINITION-REF>{}{}{}</ECUC-CONTAINER-VALUE>"#,
        group("PARAMETER-VALUES", parameters),
        group("REFERENCE-VALUES", refs),
        group("SUB-CONTAINERS", children)
    )
}

fn autra_module(name: &str, containers: &str) -> String {
    format!(
        r#"<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR_Autra/EcucDefs/{name}</DEFINITION-REF><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS>{containers}</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>"#
    )
}

fn std_text_param(owner: &str, name: &str, kind: &str, value: &str) -> String {
    format!(
        r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">/AUTOSAR/EcucDefs/{owner}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#
    )
}

fn format_seconds(ms: u32) -> String {
    format!("{}.{:03}", ms / 1000, ms % 1000)
}

fn add_osek_nm_schedule(sources: &mut [InputSource], channels: usize, has_can_nm: bool) {
    let bsw = subtree(sources, "bsw.arxml", "AR-PACKAGE", "AUTOSAR_CanTp");
    let scheduled = replace_nodes(&bsw, |node| {
        let init_definition = named(node, "BSW-MODULE-ENTRY", "CanTp_Init");
        let init_reference = node.has_tag_name("BSW-MODULE-ENTRY-REF-CONDITIONAL")
            && node
                .children()
                .any(|child| child.text() == Some("/AUTOSAR_CanTp/BswModuleEntrys/CanTp_Init"));
        (init_definition || init_reference).then(String::new)
    });
    let clone = scheduled
        .replace("CanTp", "OsekNm")
        .replace("<MODULE-ID>35</MODULE-ID>", "<MODULE-ID>2048</MODULE-ID>");
    change(sources, "bsw.arxml", &bsw, &format!("{bsw}{clone}"));

    let insert_pos = channels + 2 + usize::from(has_can_nm);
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
                    .filter(|value| *value >= insert_pos)
                    .map(|value| format!("<VALUE>{}</VALUE>", value + 1))
            } else {
                None
            }
        })
    });
    let mapping = subtree(sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "CanTp");
    let osek_mapping = mapping.replace("CanTp", "OsekNm");
    change(
        sources,
        "ecuc.arxml",
        &mapping,
        &format!("{mapping}{osek_mapping}"),
    );
    parameter(
        sources,
        "OsekNm",
        "RteBswPositionInTask",
        &insert_pos.to_string(),
    );
}

fn add_osek_nm_pdus(
    sources: &mut [InputSource],
    channel: usize,
    spec: &OsekNmFixtureSpec,
) -> (u16, u16) {
    let suffix = if channel == 0 {
        String::new()
    } else {
        channel.to_string()
    };
    // Ensure CanIfMetaDataSupport = true in CanIfPublicCfg.
    let meta_flag = param(
        "CanIf/CanIfPublicCfg",
        "CanIfMetaDataSupport",
        "BOOLEAN",
        "true",
    );
    super::mainline::xml_edit(
        sources,
        "ecuc.arxml",
        |node| definition(node) == "/AUTOSAR/EcucDefs/CanIf/CanIfPublicCfg",
        |xml| {
            if xml.contains("CanIfMetaDataSupport") {
                xml.to_owned()
            } else {
                xml.replacen(
                    "</PARAMETER-VALUES>",
                    &format!("{meta_flag}</PARAMETER-VALUES>"),
                    1,
                )
            }
        },
    );
    // Add MetaDataType (CAN_ID_32, length 4) if not already present.
    let meta_def = "EcuC/EcucConfigSet/EcucPduCollection/MetaDataType";
    let item_def = "EcuC/EcucConfigSet/EcucPduCollection/MetaDataType/MetaDataItem";
    let item = container(
        item_def,
        "CanId",
        &(param(item_def, "MetaDataItemType", "ENUMERATION", "CAN_ID_32")
            + &param(item_def, "MetaDataItemLength", "INTEGER", "4")),
        "",
        "",
    )
    .replacen("</SHORT-NAME>", "</SHORT-NAME><INDEX>0</INDEX>", 1);
    let meta_container = container(meta_def, "OsekNmCanIdMeta", "", "", &item);
    let rx_pdu_name = format!("RxOsekNm{channel}Pdu");
    let tx_pdu_name = format!("TxOsekNm{channel}Pdu");
    let rx_pdu = container(
        PDU,
        &rx_pdu_name,
        &param(PDU, "PduLength", "INTEGER", "8"),
        &reference(
            PDU,
            "MetaDataTypeRef",
            "/Configuration/EcuC/Config/Pdus/OsekNmCanIdMeta",
        ),
        "",
    );
    let tx_pdu = if spec.passive {
        String::new()
    } else {
        container(
            PDU,
            &tx_pdu_name,
            &param(PDU, "PduLength", "INTEGER", "8"),
            "",
            "",
        )
    };
    let anchor_pdu = subtree(
        sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        &format!("RxValue{suffix}Pdu"),
    );
    let has_meta = std::str::from_utf8(
        sources
            .iter()
            .find(|s| s.logical_path() == "ecuc.arxml")
            .unwrap()
            .bytes(),
    )
    .unwrap()
    .contains("OsekNmCanIdMeta");
    let prefix = if has_meta {
        String::new()
    } else {
        meta_container
    };
    change(
        sources,
        "ecuc.arxml",
        &anchor_pdu,
        &format!("{anchor_pdu}{prefix}{rx_pdu}{tx_pdu}"),
    );

    // If extended 29-bit CAN IDs are requested, switch controller HOHs to MIXED so Standard Com + Extended OsekNm coexist.
    if spec.extended {
        for hoh in [format!("Receive{suffix}"), format!("Transmit{suffix}")] {
            super::mainline::xml_edit(
                sources,
                "ecuc.arxml",
                |node| {
                    named(node, "ECUC-CONTAINER-VALUE", &hoh)
                        && definition(node).ends_with("/CanHardwareObject")
                },
                |xml| xml.replace("<VALUE>STANDARD</VALUE>", "<VALUE>MIXED</VALUE>"),
            );
        }
    }

    // Add CanIfHrhRangeCfg on the channel's CanIfHrhCfg.
    let hrh_name = format!("Receive{suffix}");
    let range_def = "CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhRangeCfg";
    let id_type_str = if spec.extended {
        "EXTENDED"
    } else {
        "STANDARD"
    };
    let max_id = if spec.extended {
        0x1fff_ffffu32
    } else {
        0x7ffu32
    };
    let mask = (!u32::from(spec.max_offset)) & max_id;
    let upper = spec.base_id + u32::from(spec.max_offset);
    let hrh_params = if spec.use_mask {
        param(
            range_def,
            "CanIfHrhRangeBaseId",
            "INTEGER",
            &spec.base_id.to_string(),
        ) + &param(range_def, "CanIfHrhRangeMask", "INTEGER", &mask.to_string())
            + &param(
                range_def,
                "CanIfHrhRangeRxPduRangeCanIdType",
                "ENUMERATION",
                id_type_str,
            )
    } else {
        param(
            range_def,
            "CanIfHrhRangeRxPduLowerCanId",
            "INTEGER",
            &spec.base_id.to_string(),
        ) + &param(
            range_def,
            "CanIfHrhRangeRxPduUpperCanId",
            "INTEGER",
            &upper.to_string(),
        ) + &param(
            range_def,
            "CanIfHrhRangeRxPduRangeCanIdType",
            "ENUMERATION",
            id_type_str,
        )
    };
    let hrh_range = container(
        range_def,
        &format!("OsekNmRange{channel}"),
        &hrh_params,
        "",
        "",
    );
    super::mainline::xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", &hrh_name)
                && definition(node).ends_with("/CanIfHrhCfg")
        },
        |xml| {
            if xml.contains("<SUB-CONTAINERS>") {
                xml.replacen(
                    "</SUB-CONTAINERS>",
                    &format!("{hrh_range}</SUB-CONTAINERS>"),
                    1,
                )
            } else {
                xml.replacen(
                    "</ECUC-CONTAINER-VALUE>",
                    &format!("<SUB-CONTAINERS>{hrh_range}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>"),
                    1,
                )
            }
        },
    );

    // Count existing CanIfRxPduCfg and CanIfTxPduCfg handles to append consecutively.
    let next_handle = |sources: &[InputSource], suffix_def: &str| -> u16 {
        let ecuc = sources
            .iter()
            .find(|s| s.logical_path() == "ecuc.arxml")
            .unwrap();
        let doc = Document::parse(std::str::from_utf8(ecuc.bytes()).unwrap()).unwrap();
        u16::try_from(
            doc.descendants()
                .filter(|n| {
                    n.has_tag_name("ECUC-CONTAINER-VALUE") && definition(*n).ends_with(suffix_def)
                })
                .count(),
        )
        .unwrap()
    };

    let rx_handle = next_handle(sources, "/CanIfRxPduCfg");
    let rx_cfg_def = "CanIf/CanIfInitCfg/CanIfRxPduCfg";
    let rx_id_type = if spec.extended {
        "EXTENDED_NO_FD_CAN"
    } else {
        "STANDARD_NO_FD_CAN"
    };
    let (rx_filter_params, rx_filter_child) = if spec.use_mask {
        (
            param(
                rx_cfg_def,
                "CanIfRxPduCanId",
                "INTEGER",
                &spec.base_id.to_string(),
            ) + &param(
                rx_cfg_def,
                "CanIfRxPduCanIdMask",
                "INTEGER",
                &mask.to_string(),
            ),
            String::new(),
        )
    } else {
        let range_child_def = "CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdRange";
        let child = container(
            range_child_def,
            "Range",
            &(param(
                range_child_def,
                "CanIfRxPduCanIdRangeLowerCanId",
                "INTEGER",
                &spec.base_id.to_string(),
            ) + &param(
                range_child_def,
                "CanIfRxPduCanIdRangeUpperCanId",
                "INTEGER",
                &upper.to_string(),
            )),
            "",
            "",
        );
        (String::new(), child)
    };
    let rx_cfg_params = rx_filter_params
        + &param(rx_cfg_def, "CanIfRxPduCanIdType", "ENUMERATION", rx_id_type)
        + &param(rx_cfg_def, "CanIfRxPduDataLength", "INTEGER", "8")
        + &param(rx_cfg_def, "CanIfRxPduDataLengthCheck", "BOOLEAN", "false")
        + &param(
            rx_cfg_def,
            "CanIfRxPduId",
            "INTEGER",
            &rx_handle.to_string(),
        )
        + &param(rx_cfg_def, "CanIfRxPduReadData", "BOOLEAN", "false")
        + &param(rx_cfg_def, "CanIfRxPduReadNotifyStatus", "BOOLEAN", "false");
    let rx_cfg_refs = reference(
        rx_cfg_def,
        "CanIfRxPduHrhIdRef",
        &format!("/Configuration/CanIf/Config/Handles/{hrh_name}"),
    ) + &reference(
        rx_cfg_def,
        "CanIfRxPduRef",
        &format!("/Configuration/EcuC/Config/Pdus/{rx_pdu_name}"),
    );
    let rx_cfg = container(
        rx_cfg_def,
        &format!("RxOsekNm{channel}"),
        &rx_cfg_params,
        &rx_cfg_refs,
        &rx_filter_child,
    );
    let rx_anchor_name = format!("RxValue{suffix}");
    super::mainline::xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", &rx_anchor_name)
                && definition(node).ends_with("/CanIfRxPduCfg")
        },
        |xml| format!("{xml}{rx_cfg}"),
    );

    let tx_handle = if spec.passive {
        0
    } else {
        let tx_handle = next_handle(sources, "/CanIfTxPduCfg");
        let tx_cfg_def = "CanIf/CanIfInitCfg/CanIfTxPduCfg";
        let tx_id_type = if spec.extended {
            "EXTENDED_CAN"
        } else {
            "STANDARD_CAN"
        };
        let tx_can_id = spec.base_id + u32::from(spec.node_id);
        let tx_cfg_params =
            param(
                tx_cfg_def,
                "CanIfTxPduCanId",
                "INTEGER",
                &tx_can_id.to_string(),
            ) + &param(tx_cfg_def, "CanIfTxPduCanIdType", "ENUMERATION", tx_id_type)
                + &param(
                    tx_cfg_def,
                    "CanIfTxPduId",
                    "INTEGER",
                    &tx_handle.to_string(),
                )
                + &param(tx_cfg_def, "CanIfTxPduReadNotifyStatus", "BOOLEAN", "false")
                + &param(tx_cfg_def, "CanIfTxPduTruncation", "BOOLEAN", "false")
                + &param(tx_cfg_def, "CanIfTxPduType", "ENUMERATION", "STATIC");
        let tx_cfg_refs = reference(
            tx_cfg_def,
            "CanIfTxPduBufferRef",
            &format!("/Configuration/CanIf/Config/TransmitBuffer{suffix}"),
        ) + &reference(
            tx_cfg_def,
            "CanIfTxPduRef",
            &format!("/Configuration/EcuC/Config/Pdus/{tx_pdu_name}"),
        );
        let tx_cfg = container(
            tx_cfg_def,
            &format!("TxOsekNm{channel}"),
            &tx_cfg_params,
            &tx_cfg_refs,
            "",
        );
        let tx_anchor_name = format!("TxValue{suffix}");
        super::mainline::xml_edit(
            sources,
            "ecuc.arxml",
            |node| {
                named(node, "ECUC-CONTAINER-VALUE", &tx_anchor_name)
                    && definition(node).ends_with("/CanIfTxPduCfg")
            },
            |xml| format!("{xml}{tx_cfg}"),
        );
        tx_handle
    };
    (rx_handle, tx_handle)
}

fn osek_nm_containers(
    channel: usize,
    spec: &OsekNmFixtureSpec,
    rx_id: u16,
    tx_id: u16,
) -> (String, String) {
    let suffix = if channel == 0 {
        String::new()
    } else {
        channel.to_string()
    };
    let comm = format!("/Configuration/ComM/Config/Host{suffix}");
    let ch_def = "OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig";
    let rx_def = format!("{ch_def}/OsekNmRxPdu");
    let tx_def = format!("{ch_def}/OsekNmTxPdu");
    let rx = autra_container(
        &rx_def,
        "Rx",
        &autra_param(&rx_def, "OsekNmRxPduId", "INTEGER", &rx_id.to_string()),
        &autra_ref(
            &rx_def,
            "OsekNmRxPduRef",
            &format!("/Configuration/EcuC/Config/Pdus/RxOsekNm{channel}Pdu"),
        ),
        "",
    );
    let tx = if spec.passive {
        String::new()
    } else {
        autra_container(
            &tx_def,
            "Tx",
            &autra_param(
                &tx_def,
                "OsekNmTxConfirmationPduId",
                "INTEGER",
                &tx_id.to_string(),
            ),
            &autra_ref(
                &tx_def,
                "OsekNmTxPduRef",
                &format!("/Configuration/EcuC/Config/Pdus/TxOsekNm{channel}Pdu"),
            ),
            "",
        )
    };
    let params = autra_param(ch_def, "OsekNmNodeId", "INTEGER", &spec.node_id.to_string())
        + &autra_param(ch_def, "OsekNmBaseId", "INTEGER", &spec.base_id.to_string())
        + &autra_param(
            ch_def,
            "OsekNmTypTime",
            "FLOAT",
            &format_seconds(spec.t_typ_ms),
        )
        + &autra_param(
            ch_def,
            "OsekNmMaxTime",
            "FLOAT",
            &format_seconds(spec.t_max_ms),
        )
        + &autra_param(
            ch_def,
            "OsekNmErrorTime",
            "FLOAT",
            &format_seconds(spec.t_error_ms),
        )
        + &autra_param(
            ch_def,
            "OsekNmWaitBusSleepTime",
            "FLOAT",
            &format_seconds(spec.t_wait_bus_sleep_ms),
        )
        + &autra_param(ch_def, "OsekNmRxLimit", "INTEGER", "4")
        + &autra_param(ch_def, "OsekNmTxLimit", "INTEGER", "8")
        + &autra_param(ch_def, "OsekNmUserDataInitValue", "INTEGER", "255");
    let osek_channel = autra_container(
        ch_def,
        &format!("OsekChannel{channel}"),
        &params,
        &autra_ref(ch_def, "OsekNmComMNetworkHandleRef", &comm),
        &(rx + &tx),
    );
    let nm_ch_def = "Nm/NmChannelConfig";
    let generic_def = "Nm/NmChannelConfig/NmBusType/NmGenericBusNmConfig";
    let generic = container(
        generic_def,
        "Osek",
        &(std_text_param(generic_def, "NmGenericBusNmPrefix", "STRING", "OsekNm")
            + &param(
                generic_def,
                "NmGenericBusNmShutdownTime",
                "FLOAT",
                &format_seconds(spec.t_wait_bus_sleep_ms),
            )),
        "",
        "",
    );
    let passive_str = if spec.passive { "true" } else { "false" };
    let nm_channel = container(
        nm_ch_def,
        &format!("Channel{channel}"),
        &(param(nm_ch_def, "NmPncBitVectorLength", "INTEGER", "0")
            + &param(nm_ch_def, "NmPassiveModeEnabled", "BOOLEAN", passive_str)
            + &param(nm_ch_def, "NmChannelSleepMaster", "BOOLEAN", "false")),
        &reference(nm_ch_def, "NmComMChannelRef", &comm),
        &container("Nm/NmChannelConfig/NmBusType", "Bus", "", "", &generic),
    );
    (osek_channel, nm_channel)
}

fn osek_nm_module(passive: bool, channels_xml: &str) -> String {
    let global = "OsekNm/OsekNmGlobalConfig";
    let passive_str = if passive { "true" } else { "false" };
    let params = autra_param(global, "OsekNmMainFunctionPeriod", "FLOAT", "0.001")
        + &autra_param(global, "OsekNmDevErrorDetect", "BOOLEAN", "true")
        + &autra_param(global, "OsekNmVersionInfoApi", "BOOLEAN", "false")
        + &autra_param(global, "OsekNmPassiveModeEnabled", "BOOLEAN", passive_str)
        + &autra_param(global, "OsekNmComControlEnabled", "BOOLEAN", "false")
        + &autra_param(global, "OsekNmUserDataEnabled", "BOOLEAN", "true");
    autra_module(
        "OsekNm",
        &autra_container(global, "Global", &params, "", channels_xml),
    )
}

/// Build a single-channel OSEK Direct NM 2.5.3 (OsekNm-only) ECU fixture.
pub(crate) fn osek_nm_sources(spec: &OsekNmFixtureSpec) -> Vec<InputSource> {
    let mut sources = super::multichannel::multichannel_sources(1);
    configure_modes(&mut sources, spec.passive, 1);
    schedule(&mut sources, 1, false, false);
    add_osek_nm_schedule(&mut sources, 1, false);
    let (rx_handle, tx_handle) = add_osek_nm_pdus(&mut sources, 0, spec);
    let networks = cansm(0, false);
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
    let (osek_ch, nm_ch) = osek_nm_containers(0, spec, rx_handle, tx_handle);
    modules.push_str(&osek_nm_module(spec.passive, &osek_ch));
    let features = "Nm/NmGlobalConfig/NmGlobalFeatures";
    let constants = "Nm/NmGlobalConfig/NmGlobalConstants";
    let properties = "Nm/NmGlobalConfig/NmGlobalProperties";
    let globals = container(
        constants,
        "Constants",
        &param(constants, "NmNumberOfChannels", "INTEGER", "1"),
        "",
        "",
    ) + &container(
        features,
        "Features",
        &(param(features, "NmComControlEnabled", "BOOLEAN", "false")
            + &param(features, "NmCoordinatorSupportEnabled", "BOOLEAN", "false")),
        "",
        "",
    ) + &container(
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
    modules.push_str(&module("Nm", &format!("{nm_global}{nm_ch}")));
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

/// Build a 2-channel Dual-BusNm ECU fixture: Ch0 = CanNm (NM_BUSNM_CANNM), Ch1 = OsekNm.
pub(crate) fn dual_bus_nm_sources(osek_spec: &OsekNmFixtureSpec) -> Vec<InputSource> {
    // Start with 2 CanSM channels where only Ch0 has CanNm.
    let mut sources = sources(2, 1, false, false);
    // Upgrade Ch1's ComMNmVariant from NONE to FULL (or PASSIVE).
    let osek_variant = if osek_spec.passive { "PASSIVE" } else { "FULL" };
    super::mainline::xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "Host1")
                && definition(node).ends_with("/ComMChannel")
        },
        |xml| {
            xml.replace(
                "<VALUE>NONE</VALUE>",
                &format!("<VALUE>{osek_variant}</VALUE>"),
            )
        },
    );
    add_osek_nm_schedule(&mut sources, 2, true);
    let (rx_handle, tx_handle) = add_osek_nm_pdus(&mut sources, 1, osek_spec);
    let (osek_ch, nm_ch) = osek_nm_containers(1, osek_spec, rx_handle, tx_handle);
    let osek_mod = osek_nm_module(osek_spec.passive, &osek_ch);
    // Update NmNumberOfChannels from 1 to 2 and append Ch1 NmChannelConfig.
    parameter(&mut sources, "Constants", "NmNumberOfChannels", "2");
    super::mainline::xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "Nm")
                && definition(node) == "/AUTOSAR/EcucDefs/Nm"
        },
        |xml| xml.replacen("</CONTAINERS>", &format!("{nm_ch}</CONTAINERS>"), 1),
    );
    let original = subtree(
        &sources,
        "ecuc.arxml",
        "ECUC-MODULE-CONFIGURATION-VALUES",
        "CanNm",
    );
    change(
        &mut sources,
        "ecuc.arxml",
        &original,
        &format!("{original}{osek_mod}"),
    );
    sources
}
