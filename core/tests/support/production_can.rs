//! Shared ECUC and app fixture for functional TP and raw CAN routing.
use super::mainline::{
    live_pipeline_workspace, named, parameter, single_component_sources, xml_edit,
};
use autosar_config_core::definitions::DefinitionCatalog;
use autosar_config_core::integration::InputSource;
use autosar_config_core::target::BuildTarget;
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

fn clone_node(
    sources: &mut [InputSource],
    file: &str,
    tag: &str,
    name: &str,
    definition: &str,
    alter: impl Fn(&str) -> String,
) {
    xml_edit(
        sources,
        file,
        |node| {
            named(node, tag, name)
                && (definition.is_empty()
                    || node.children().any(|child| {
                        child.has_tag_name("DEFINITION-REF")
                            && child.text().unwrap_or("").ends_with(definition)
                    }))
        },
        |node| format!("{node}{}", alter(node)),
    );
}

fn ecuc_clone(sources: &mut [InputSource], name: &str, kind: &str, alter: impl Fn(&str) -> String) {
    clone_node(
        sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        name,
        kind,
        alter,
    );
}

fn exact_value(xml: &str, parameter: &str, value: &str) -> String {
    let marker = format!("/{parameter}</DEFINITION-REF>");
    let at = xml.find(&marker).unwrap();
    let start = xml[at..].find("<VALUE>").unwrap() + at + "<VALUE>".len();
    let end = xml[start..].find("</VALUE>").unwrap() + start;
    format!("{}{value}{}", &xml[..start], &xml[end..])
}

fn functional(sources: &mut [InputSource], name: &str, can_id: u32, handle: u16, extended: bool) {
    let exact = can_id.to_string();
    let handle_text = handle.to_string();
    for (tag, suffix) in [
        ("FRAME-PORT", "FramePort"),
        ("I-PDU-PORT", "PduPort"),
        ("CAN-FRAME-TRIGGERING", "Trigger"),
        ("PDU-TRIGGERING", "PduTrigger"),
        ("CAN-FRAME", "Frame"),
        ("N-PDU", "Pdu"),
    ] {
        clone_node(
            sources,
            "extract.arxml",
            tag,
            &format!("DiagRequest{suffix}"),
            "",
            |node| {
                let mut renamed = node
                    .replace("DiagRequest", name)
                    .replace(">1792<", &format!(">{exact}<"));
                if extended {
                    renamed = renamed.replace(">STANDARD<", ">EXTENDED<");
                }
                renamed
            },
        );
    }
    for suffix in ["Pdu", "Sdu"] {
        ecuc_clone(sources, &format!("DiagRequest{suffix}"), "/Pdu", |node| {
            let renamed = node.replace("DiagRequest", name);
            if suffix == "Sdu" {
                exact_value(&renamed, "PduLength", "7")
            } else {
                renamed
            }
        });
    }
    ecuc_clone(sources, "DiagRequest", "/CanIfRxPduCfg", |node| {
        let renamed = node.replace("DiagRequest", name);
        let renamed = exact_value(&renamed, "CanIfRxPduId", &handle_text);
        let renamed = exact_value(&renamed, "CanIfRxPduCanId", &exact);
        if extended {
            renamed.replace("STANDARD_NO_FD_CAN", "EXTENDED_NO_FD_CAN")
        } else {
            renamed
        }
    });
    ecuc_clone(sources, "DiagRequest", "/CanTpRxNSdu", |node| {
        let flow = "                        <ECUC-CONTAINER-VALUE>\n                          <SHORT-NAME>FlowControl";
        let start = node.find(flow).unwrap();
        let end = node[start..].find("</ECUC-CONTAINER-VALUE>").unwrap()
            + start
            + "</ECUC-CONTAINER-VALUE>".len();
        let renamed = format!("{}{}", &node[..start], &node[end..])
            .replace("DiagRequest", name)
            .replace(
                "<SHORT-NAME>Frame</SHORT-NAME>",
                &format!("<SHORT-NAME>{name}Frame</SHORT-NAME>"),
            )
            .replace("CANTP_PHYSICAL", "CANTP_FUNCTIONAL");
        let renamed = exact_value(&renamed, "CanTpRxNSduId", &handle_text);
        let renamed = exact_value(&renamed, "CanTpRxNPduId", &handle_text);
        let renamed = exact_value(&renamed, "CanTpBs", "0");
        if extended {
            renamed.replace("CANTP_STANDARD", "CANTP_NORMALFIXED")
        } else {
            renamed
        }
    });
    ecuc_clone(sources, "Receive", "/DcmDslProtocolRx", |node| {
        exact_value(
            &node
                .replace(
                    "<SHORT-NAME>Receive</SHORT-NAME>",
                    &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
                )
                .replace("DCM_PHYSICAL_TYPE", "DCM_FUNCTIONAL_TYPE")
                .replace("DiagRequest", name),
            "DcmDslProtocolRxPduId",
            &handle_text,
        )
    });
    route(
        sources,
        name,
        "DiagRequest",
        &format!("{name}Sdu"),
        handle + 4,
    );
}

fn route(sources: &mut [InputSource], name: &str, template: &str, pdu: &str, handle: u16) {
    for (suffix, kind, field) in [
        ("Source", "/PduRSrcPdu", "PduRSourcePduHandleId"),
        ("Destination", "/PduRDestPdu", "PduRDestPduHandleId"),
        ("", "/PduRRoutingPath", ""),
    ] {
        ecuc_clone(sources, &format!("{template}{suffix}"), kind, |node| {
            let renamed = node
                .replace(&format!("{template}Sdu"), pdu)
                .replace(template, name);
            if field.is_empty() {
                renamed
            } else {
                exact_value(&renamed, field, &handle.to_string())
            }
        });
    }
}

const PDU_COLLECTION: &str = "/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection";

fn numeric(path: &str, name: &str, value: u32) -> String {
    format!(
        r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{path}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#
    )
}

fn boolean(path: &str, name: &str, value: bool) -> String {
    format!(
        r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{path}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#
    )
}

fn enumeration(path: &str, name: &str, value: &str) -> String {
    format!(
        r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{path}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#
    )
}

fn reference(path: &str, name: &str, kind: &str, target_kind: &str, target: &str) -> String {
    format!(
        r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="{kind}">{path}/{name}</DEFINITION-REF><VALUE-REF DEST="{target_kind}">{target}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
    )
}

fn container(path: &str, name: &str, rest: &str) -> String {
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{path}</DEFINITION-REF>{rest}</ECUC-CONTAINER-VALUE>"#
    )
}

pub(crate) fn add_unselected_buffered_tx(sources: &mut [InputSource], handle: u16) {
    ecuc_clone(sources, "TxValuePdu", "/Pdu", |node| {
        node.replace("TxValuePdu", "UnusedTxPdu")
    });
    ecuc_clone(sources, "TxValue", "/CanIfTxPduCfg", |node| {
        let renamed = node.replace("TxValue", "UnusedTx");
        exact_value(
            &exact_value(&renamed, "CanIfTxPduCanId", "902"),
            "CanIfTxPduId",
            &handle.to_string(),
        )
    });
}

fn raw_can(sources: &mut [InputSource], scratch: &Path) -> DefinitionCatalog {
    parameter(sources, "Public", "CanIfPublicTxBuffering", "true");
    parameter(sources, "TransmitBuffer", "CanIfBufferSize", "3");
    parameter(sources, "General", "PduRMetaDataSupport", "true");
    let rx = "/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg";
    let filter = format!("{rx}/CanIfRxPduCanIdRange");
    let fields = numeric(&filter, "CanIfRxPduCanIdRangeLowerCanId", 0x700)
        + &numeric(&filter, "CanIfRxPduCanIdRangeUpperCanId", 0x70f);
    let filter = container(
        &filter,
        "Range",
        &format!("<PARAMETER-VALUES>{fields}</PARAMETER-VALUES>"),
    );
    ecuc_clone(sources, "DiagRequest", "/CanIfRxPduCfg", |node| {
        let renamed = node
            .replace("DiagRequest", "RawRx")
            .replace("/RawRxPdu</VALUE-REF>", "/RawRx</VALUE-REF>");
        let renamed = exact_value(
            &exact_value(&renamed, "CanIfRxPduId", "4"),
            "CanIfRxPduDataLengthCheck",
            "false",
        );
        let at = renamed.find("/CanIfRxPduCanId</DEFINITION-REF>").unwrap();
        let start = renamed[..at].rfind("<ECUC-NUMERICAL-PARAM-VALUE>").unwrap();
        let end = renamed[at..].find("</ECUC-NUMERICAL-PARAM-VALUE>").unwrap()
            + at
            + "</ECUC-NUMERICAL-PARAM-VALUE>".len();
        format!(
            "{}{}<SUB-CONTAINERS>{filter}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>",
            &renamed[..start],
            renamed[end..]
                .strip_suffix("</ECUC-CONTAINER-VALUE>")
                .unwrap()
        )
    });
    let hrh = "/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhRangeCfg";
    let fields = numeric(hrh, "CanIfHrhRangeRxPduLowerCanId", 0x700)
        + &numeric(hrh, "CanIfHrhRangeRxPduUpperCanId", 0x70f)
        + &enumeration(hrh, "CanIfHrhRangeRxPduRangeCanIdType", "STANDARD");
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "Receive")
                && node
                    .children()
                    .any(|child| child.text().unwrap_or("").ends_with("/CanIfHrhCfg"))
        },
        |node| {
            format!(
                "{}<SUB-CONTAINERS>{}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>",
                node.strip_suffix("</ECUC-CONTAINER-VALUE>").unwrap(),
                container(
                    hrh,
                    "RawRange",
                    &format!("<PARAMETER-VALUES>{fields}</PARAMETER-VALUES>")
                )
            )
        },
    );
    let meta = format!("{PDU_COLLECTION}/MetaDataType");
    let item = format!("{meta}/MetaDataItem");
    let fields = numeric(&item, "MetaDataItemLength", 4)
        + &enumeration(&item, "MetaDataItemType", "CAN_ID_32");
    let item = container(
        &item,
        "CanId",
        &format!("<PARAMETER-VALUES>{fields}</PARAMETER-VALUES>"),
    )
    .replacen("</SHORT-NAME>", "</SHORT-NAME><INDEX>0</INDEX>", 1);
    let meta = container(
        &meta,
        "CanIdMetaData",
        &format!("<SUB-CONTAINERS>{item}</SUB-CONTAINERS>"),
    );
    let metadata = reference(
        &format!("{PDU_COLLECTION}/Pdu"),
        "MetaDataTypeRef",
        "ECUC-REFERENCE-DEF",
        "ECUC-CONTAINER-VALUE",
        "/Configuration/EcuC/Config/Pdus/CanIdMetaData",
    );
    ecuc_clone(sources, "DiagRequestPdu", "/Pdu", |node| {
        format!(
            "{meta}{}<REFERENCE-VALUES>{metadata}</REFERENCE-VALUES></ECUC-CONTAINER-VALUE>",
            node.replace("DiagRequestPdu", "RawRx")
                .strip_suffix("</ECUC-CONTAINER-VALUE>")
                .unwrap()
        )
    });
    route(sources, "RawRx", "DiagRequest", "RawRx", 11);
    for (name, id, can_if, pdur) in [("RawTxA", "900", "2", 12), ("RawTxB", "901", "3", 13)] {
        ecuc_clone(sources, "DiagResponsePdu", "/Pdu", |node| {
            node.replace("DiagResponsePdu", name)
        });
        ecuc_clone(sources, "DiagResponse", "/CanIfTxPduCfg", |node| {
            let renamed = node
                .replace("DiagResponsePdu", name)
                .replace("DiagResponse", name);
            exact_value(
                &exact_value(&renamed, "CanIfTxPduCanId", id),
                "CanIfTxPduId",
                can_if,
            )
        });
        route(sources, name, "DiagResponse", name, pdur);
    }
    add_unselected_buffered_tx(sources, 4);
    cdd(sources, scratch, &["RawRx", "RawTxA", "RawTxB"], false)
}

fn cdd(sources: &mut [InputSource], scratch: &Path, pdus: &[&str], tp: bool) -> DefinitionCatalog {
    let module = "/AUTOSAR/EcucDefs/PduR/PduRBswModules";
    let fields: String = [
        "PduRUpperModule",
        "PduRCommunicationInterface",
        "PduRRxIndication",
        "PduRTxConfirmation",
        "PduRTransmit",
        "PduRLowerModule",
        "PduRTransportProtocol",
        "PduRTriggertransmit",
        "PduRCancelReceive",
        "PduRCancelTransmit",
        "PduRCopyRxData",
        "PduRCopyTxData",
        "PduRReleaseRxBuffer",
        "PduRRetransmission",
        "PduRStartOfReception",
        "PduRTpRxIndication",
        "PduRTpTransmit",
        "PduRTpTxConfirmation",
    ]
    .into_iter()
    .enumerate()
    .map(|(index, name)| {
        boolean(
            module,
            name,
            if tp {
                matches!(index, 0 | 6 | 8..=11 | 14..=17)
            } else {
                index < 5
            },
        )
    })
    .collect();
    let module_ref = reference(
        module,
        "PduRBswModuleRef",
        "ECUC-FOREIGN-REFERENCE-DEF",
        "ECUC-MODULE-CONFIGURATION-VALUES",
        "/Configuration/RawCan",
    );
    let binding = container(
        module,
        "RawCan",
        &format!(
            "<PARAMETER-VALUES>{fields}</PARAMETER-VALUES><REFERENCE-VALUES>{module_ref}</REFERENCE-VALUES>"
        ),
    );
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "Routes")
                && node
                    .children()
                    .any(|child| child.text().unwrap_or("").ends_with("/PduRRoutingPaths"))
        },
        |node| format!("{node}{binding}"),
    );
    let references: String = pdus
        .iter()
        .map(|name| {
            reference(
                "/Vendor/RawCan/Config",
                "PduRef",
                "ECUC-REFERENCE-DEF",
                "ECUC-CONTAINER-VALUE",
                &format!("/Configuration/EcuC/Config/Pdus/{name}"),
            )
        })
        .collect();
    let config = container(
        "/Vendor/RawCan/Config",
        "Config",
        &format!("<REFERENCE-VALUES>{references}</REFERENCE-VALUES>"),
    );
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "PduR"),
        |node| {
            format!(
                r#"{node}<ECUC-MODULE-CONFIGURATION-VALUES>
        <SHORT-NAME>RawCan</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/Vendor/RawCan</DEFINITION-REF>
        <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
        <CONTAINERS>{config}</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>"#
            )
        },
    );
    let definitions = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Vendor</SHORT-NAME>
<ELEMENTS><ECUC-MODULE-DEF><SHORT-NAME>RawCan</SHORT-NAME><LOWER-MULTIPLICITY>0</LOWER-MULTIPLICITY>
<UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><API-SERVICE-PREFIX>Cdd</API-SERVICE-PREFIX><CONTAINERS>
<ECUC-PARAM-CONF-CONTAINER-DEF><SHORT-NAME>Config</SHORT-NAME><LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY>
<UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><REFERENCES><ECUC-REFERENCE-DEF><SHORT-NAME>PduRef</SHORT-NAME>
<LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY-INFINITE>true</UPPER-MULTIPLICITY-INFINITE>
<DESTINATION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{PDU_COLLECTION}/Pdu</DESTINATION-REF>
</ECUC-REFERENCE-DEF></REFERENCES></ECUC-PARAM-CONF-CONTAINER-DEF></CONTAINERS></ECUC-MODULE-DEF></ELEMENTS>
</AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#
    );
    let inventory = serde_json::json!({
        "formatVersion": 1, "catalogId": "raw-can", "release": "R24-11", "version": "1.0.0",
        "files": [{"path": "definitions.arxml", "sha256": hex::encode(Sha256::digest(definitions.as_bytes()))}]
    });
    let vendor = scratch.join("vendor");
    fs::create_dir_all(&vendor).unwrap();
    let path = vendor.join("catalog.json");
    fs::write(vendor.join("definitions.arxml"), &definitions).unwrap();
    fs::write(&path, serde_json::to_vec(&inventory).unwrap()).unwrap();
    let mut catalog = DefinitionCatalog::builtin().unwrap();
    catalog
        .accept_extension(&path, &scratch.join("catalog-cache"))
        .unwrap();
    catalog
}

pub(crate) fn inputs(scratch: &Path) -> (Vec<InputSource>, DefinitionCatalog) {
    let mut sources = single_component_sources();
    parameter(&mut sources, "DiagRequest", "CanTpBs", "1");
    // Omit the optional DID limit so three reads can produce a two-block response.
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE")
                && node.children().any(|child| {
                    child
                        .text()
                        .is_some_and(|text| text.ends_with("/DcmDspMaxDidToRead"))
                })
        },
        |_| String::new(),
    );
    parameter(&mut sources, "Receive", "CanIdType", "MIXED");
    functional(&mut sources, "Functional11", 0x7df, 2, false);
    functional(&mut sources, "Functional29", 0x18db33f1, 3, true);
    let catalog = raw_can(&mut sources, scratch);
    (sources, catalog)
}

pub(crate) fn generate(project: &Path, scratch: &Path, target: BuildTarget) {
    let (sources, _) = inputs(scratch);
    generate_with_app(project, scratch, target, &sources, None);
}

fn generate_with_app(
    project: &Path,
    scratch: &Path,
    target: BuildTarget,
    sources: &[InputSource],
    client: Option<&str>,
) {
    let live = scratch.join("live");
    let cache = scratch.join("catalog-cache");
    let mut workspace = live_pipeline_workspace(&live, sources);
    workspace
        .accept_definition_catalog(&scratch.join("vendor/catalog.json"), &cache)
        .unwrap();
    let save = workspace.preview_integration_save().unwrap();
    workspace
        .save_integration_previewed(&save.revision)
        .unwrap();
    let initialization = workspace.preview_application_initialization().unwrap();
    workspace
        .initialize_application_previewed(&initialization)
        .unwrap();
    let [source] = initialization.files.as_slice() else {
        panic!("expected one application slot");
    };
    let app = live.join(&source.path);
    let application = include_str!("../fixtures/component-pipeline/applications/Ingress.c")
        .replace("        (void)Rte_Write_Value_Value(value);\n", "");
    let (application, callbacks) = if let Some(client) = client {
        (application.replace("        (void)Rte_Write_TxValue_Value(value);", "        Client_Command(value);")
            .replace("Ingress_SEC_CODE void\nIngress_Periodic(void)", "static void Client_Command(uint32 value);\nIngress_SEC_CODE void\nIngress_Periodic(void)"), client)
    } else {
        (application, RAW_APP)
    };
    fs::write(&app, format!("{application}\n{callbacks}")).unwrap();
    let workspace = autosar_config_core::Workspace::open_project_manifest(
        &live.join("workbench-project.json"),
        &cache,
    )
    .unwrap();
    let plan = workspace
        .saved_integration_plan()
        .unwrap_or_else(|issues| panic!("{issues:?}"));
    autosar_config_core::prepared::prepare_ecu_project_for_workspace(
        &workspace, &plan, target, true,
    )
    .unwrap()
    .generate(project)
    .unwrap();
}

const RAW_APP: &str = r#"#include "PduR_Cfg.h"
static uint8 confirmations;
void Cdd_TxConfirmation(PduIdType id, Std_ReturnType result)
{
    if (((id == 12u) || (id == 13u)) && (result == E_OK)) {
        ++confirmations;
    }
}
void Cdd_RxIndication(PduIdType id, const PduInfoType *info)
{
    if ((id == 11u) && (info->SduLength == 3u) && (info->MetaDataPtr != NULL_PTR)) {
        uint8 payload[] = {info->MetaDataPtr[0], info->MetaDataPtr[1], info->SduDataPtr[0], confirmations};
        const PduInfoType reply = {payload, NULL_PTR, sizeof(payload)};
        if (PduR_CddTransmit(12u, &reply) == E_OK) {
            uint8 followup[] = {info->MetaDataPtr[0], info->MetaDataPtr[1], info->SduDataPtr[2], confirmations};
            const PduInfoType next = {followup, NULL_PTR, sizeof(followup)};
            if (PduR_CddTransmit(13u, &next) != E_OK) {
                confirmations = 0u;
            }
        }
    }
}
"#;

pub(crate) fn client_inputs(scratch: &Path, server: bool) -> (Vec<InputSource>, DefinitionCatalog) {
    let mut sources = single_component_sources();
    for (target, handle) in [("A", 2u16), ("B", 3)] {
        for (direction, template, base, offset) in [
            ("Rx", "DiagRequest", 1792, 8),
            ("Tx", "DiagResponse", 1800, 0),
        ] {
            let name = format!("Client{target}{direction}");
            let id = (0x700 + 16 * handle + offset).to_string();
            for (tag, suffix) in [
                ("FRAME-PORT", "FramePort"),
                ("I-PDU-PORT", "PduPort"),
                ("CAN-FRAME-TRIGGERING", "Trigger"),
                ("PDU-TRIGGERING", "PduTrigger"),
                ("CAN-FRAME", "Frame"),
                ("N-PDU", "Pdu"),
            ] {
                clone_node(
                    &mut sources,
                    "extract.arxml",
                    tag,
                    &format!("{template}{suffix}"),
                    "",
                    |node| {
                        node.replace(template, &name)
                            .replace(&format!(">{base}<"), &format!(">{id}<"))
                    },
                );
            }
            for suffix in ["Pdu", "Sdu"] {
                ecuc_clone(
                    &mut sources,
                    &format!("{template}{suffix}"),
                    "/Pdu",
                    |node| node.replace(template, &name),
                );
            }
            let kind = format!("CanIf{direction}Pdu");
            ecuc_clone(&mut sources, template, &format!("/{kind}Cfg"), |node| {
                let renamed = node.replace(template, &name);
                let selected_handle = if server { handle } else { handle - 1 };
                let renamed =
                    exact_value(&renamed, &format!("{kind}Id"), &selected_handle.to_string());
                exact_value(&renamed, &format!("{kind}CanId"), &id)
            });
            route(
                &mut sources,
                &name,
                template,
                &format!("{name}Sdu"),
                if direction == "Rx" {
                    10 + handle
                } else {
                    20 + handle
                },
            );
        }
        ecuc_clone(&mut sources, "PhysicalChannel", "/CanTpChannel", |node| {
            let mut renamed = node
                .replace("PhysicalChannel", &format!("Client{target}"))
                .replace(">Frame<", &format!(">Frame{target}<"))
                .replace(">FlowControl<", &format!(">FlowControl{target}<"))
                .replace("DiagRequest", &format!("Client{target}Rx"))
                .replace("DiagResponse", &format!("Client{target}Tx"));
            for field in [
                "CanTpRxNSduId",
                "CanTpRxNPduId",
                "CanTpTxFcNPduConfirmationPduId",
                "CanTpTxNSduId",
                "CanTpTxNPduConfirmationPduId",
                "CanTpRxFcNPduId",
            ] {
                renamed = exact_value(&renamed, field, &handle.to_string());
            }
            exact_value(&renamed, "CanTpTc", "true")
        });
    }
    if !server {
        super::mainline::remove_application_did(&mut sources, false);
        parameter(&mut sources, "DiagRequest", "CanIfRxPduId", "3");
        parameter(&mut sources, "DiagResponse", "CanIfTxPduId", "3");
        xml_edit(
            &mut sources,
            "composition.arxml",
            |node| node.has_tag_name("CONNECTORS"),
            |_| String::new(),
        );
    }
    let catalog = cdd(
        &mut sources,
        scratch,
        &[
            "ClientARxSdu",
            "ClientATxSdu",
            "ClientBRxSdu",
            "ClientBTxSdu",
        ],
        true,
    );
    (sources, catalog)
}

pub(crate) fn generate_client(
    project: &Path,
    scratch: &Path,
    target: BuildTarget,
    server: bool,
    fd: bool,
) {
    let (mut sources, _) = client_inputs(scratch, server);
    if fd {
        super::mainline::enable_can_fd(&mut sources, "");
        for (name, direction) in [("ClientARx", "Rx"), ("ClientATx", "Tx")] {
            parameter(&mut sources, &format!("{name}Pdu"), "PduLength", "12");
            parameter(
                &mut sources,
                name,
                &format!("CanIf{direction}PduCanIdType"),
                "STANDARD_FD_CAN",
            );
            for (tag, suffix) in [
                ("CAN-FRAME-TRIGGERING", "Trigger"),
                ("CAN-FRAME", "Frame"),
                ("N-PDU", "Pdu"),
            ] {
                xml_edit(
                    &mut sources,
                    "extract.arxml",
                    |node| named(node, tag, &format!("{name}{suffix}")),
                    |xml| {
                        xml.replace("<CAN-FD-FRAME-SUPPORT>false", "<CAN-FD-FRAME-SUPPORT>true")
                            .replace("<FRAME-LENGTH>8", "<FRAME-LENGTH>12")
                            .replace("<LENGTH>8", "<LENGTH>12")
                    },
                );
            }
        }
        parameter(
            &mut sources,
            "ClientARx",
            "CanIfRxPduDataLengthCheck",
            "false",
        );
    }
    generate_with_app(
        project,
        scratch,
        target,
        &sources,
        Some(include_str!("../fixtures/bsw-contracts/uds_client.c")),
    );
}
