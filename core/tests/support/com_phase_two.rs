//! One eight-byte Rx signal group, with independent Intel, Motorola and opaque members.
use super::mainline::{named, parameter, queued_component_sources, xml_edit};
use autosar_config_core::integration::InputSource;

const MEMBERS: [(&str, &str, &str, &str, u8, u8); 3] = [
    ("Flag", "boolean", "BOOLEAN", "LITTLE_ENDIAN", 0, 1),
    ("Load", "float32", "FLOAT32", "BIG_ENDIAN", 15, 32),
    ("Bytes", "ComTestBytes", "UINT8_N", "OPAQUE", 40, 24),
];

fn properties(value: &str) -> String {
    format!(
        "<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL>{value}</SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>"
    )
}

pub(crate) fn grouped_receiver_sources(deferred: bool) -> Vec<InputSource> {
    let mut sources = queued_component_sources(deferred);
    xml_edit(
        &mut sources,
        "ingress.arxml",
        |node| named(node, "R-PORT-PROTOTYPE", "RxValue"),
        |xml| xml.replace("/Types/ValueInterface", "/Types/GroupInterface"),
    );
    for tag in ["DATA-RECEIVED-EVENT", "DATA-RECEIVE-POINT-BY-ARGUMENTS"] {
        xml_edit(
            &mut sources,
            "ingress.arxml",
            |node| node.has_tag_name(tag),
            |xml| xml.replace("/Types/ValueInterface", "/Types/GroupInterface"),
        );
    }
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "DATA-TYPE-MAPPING-SET", "ApplicationTypes"),
        |xml| {
            xml.replace("</DATA-TYPE-MAPS>", r#"<DATA-TYPE-MAP>
          <APPLICATION-DATA-TYPE-REF DEST="APPLICATION-RECORD-DATA-TYPE">/Types/ComTestApplicationRecord</APPLICATION-DATA-TYPE-REF>
          <IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/ComTestRecord</IMPLEMENTATION-DATA-TYPE-REF>
        </DATA-TYPE-MAP></DATA-TYPE-MAPS>"#)
        },
    );
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "SENDER-RECEIVER-INTERFACE", "ValueInterface"),
        |xml| {
            let mut extra = String::new();
            for (native, bits, encoding) in [("boolean", 8, "BOOLEAN"), ("float32", 32, "IEEE754")]
            {
                extra.push_str(&format!(r#"<SW-BASE-TYPE><SHORT-NAME>ComTestBase_{native}</SHORT-NAME><CATEGORY>FIXED_LENGTH</CATEGORY><BASE-TYPE-SIZE>{bits}</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>{encoding}</BASE-TYPE-ENCODING><NATIVE-DECLARATION>{native}</NATIVE-DECLARATION></SW-BASE-TYPE>
            <IMPLEMENTATION-DATA-TYPE><SHORT-NAME>ComTest_{native}</SHORT-NAME><CATEGORY>VALUE</CATEGORY>{}</IMPLEMENTATION-DATA-TYPE>
            <APPLICATION-PRIMITIVE-DATA-TYPE><SHORT-NAME>ComTestApplication_{native}</SHORT-NAME><CATEGORY>VALUE</CATEGORY></APPLICATION-PRIMITIVE-DATA-TYPE>"#, properties(&format!("<BASE-TYPE-REF DEST=\"SW-BASE-TYPE\">/Types/ComTestBase_{native}</BASE-TYPE-REF>"))));
            }
            let bytes = properties(
                r#"<IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint8</IMPLEMENTATION-DATA-TYPE-REF>"#,
            );
            extra.push_str(&format!(r#"<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>ComTestBytes</SHORT-NAME><CATEGORY>ARRAY</CATEGORY><SUB-ELEMENTS>
          <IMPLEMENTATION-DATA-TYPE-ELEMENT><SHORT-NAME>Byte</SHORT-NAME><CATEGORY>TYPE_REFERENCE</CATEGORY><ARRAY-SIZE>3</ARRAY-SIZE><ARRAY-SIZE-SEMANTICS>FIXED-SIZE</ARRAY-SIZE-SEMANTICS>{bytes}</IMPLEMENTATION-DATA-TYPE-ELEMENT>
        </SUB-ELEMENTS></IMPLEMENTATION-DATA-TYPE>
        <APPLICATION-ARRAY-DATA-TYPE><SHORT-NAME>ComTestApplication_ComTestBytes</SHORT-NAME><CATEGORY>ARRAY</CATEGORY><ELEMENT><SHORT-NAME>Byte</SHORT-NAME><CATEGORY>VALUE</CATEGORY><TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/ApplicationUint32</TYPE-TREF><ARRAY-SIZE-SEMANTICS>FIXED-SIZE</ARRAY-SIZE-SEMANTICS><MAX-NUMBER-OF-ELEMENTS>3</MAX-NUMBER-OF-ELEMENTS></ELEMENT></APPLICATION-ARRAY-DATA-TYPE>"#));
            let mut app_fields = String::new();
            let mut impl_fields = String::new();
            for (name, native, ..) in MEMBERS {
                let (kind, datatype) = if name == "Bytes" {
                    ("ARRAY", native.to_owned())
                } else {
                    ("PRIMITIVE", format!("ComTest_{native}"))
                };
                app_fields.push_str(&format!(r#"<APPLICATION-RECORD-ELEMENT><SHORT-NAME>{name}</SHORT-NAME><TYPE-TREF DEST="APPLICATION-{kind}-DATA-TYPE">/Types/ComTestApplication_{native}</TYPE-TREF></APPLICATION-RECORD-ELEMENT>"#));
                impl_fields.push_str(&format!("<IMPLEMENTATION-DATA-TYPE-ELEMENT><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>TYPE_REFERENCE</CATEGORY>{}</IMPLEMENTATION-DATA-TYPE-ELEMENT>", properties(&format!("<IMPLEMENTATION-DATA-TYPE-REF DEST=\"IMPLEMENTATION-DATA-TYPE\">/Types/{datatype}</IMPLEMENTATION-DATA-TYPE-REF>"))));
            }
            format!(
                r#"{xml}{extra}
          <APPLICATION-RECORD-DATA-TYPE><SHORT-NAME>ComTestApplicationRecord</SHORT-NAME><CATEGORY>STRUCTURE</CATEGORY><ELEMENTS>{app_fields}</ELEMENTS></APPLICATION-RECORD-DATA-TYPE>
          <IMPLEMENTATION-DATA-TYPE><SHORT-NAME>ComTestRecord</SHORT-NAME><CATEGORY>STRUCTURE</CATEGORY><SUB-ELEMENTS>{impl_fields}</SUB-ELEMENTS></IMPLEMENTATION-DATA-TYPE>
          <SENDER-RECEIVER-INTERFACE><SHORT-NAME>GroupInterface</SHORT-NAME><IS-SERVICE>false</IS-SERVICE><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Value</SHORT-NAME><TYPE-TREF DEST="APPLICATION-RECORD-DATA-TYPE">/Types/ComTestApplicationRecord</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>"#
            )
        },
    );
    xml_edit(
        &mut sources,
        "extract.arxml",
        |node| named(node, "CAN-FRAME", "RxValueFrame"),
        |xml| xml.replace("<FRAME-LENGTH>4", "<FRAME-LENGTH>8"),
    );
    xml_edit(
        &mut sources,
        "extract.arxml",
        |node| named(node, "I-SIGNAL-I-PDU", "RxValuePdu"),
        |_| {
            let mut rows = String::new();
            for (name, _, _, endian, start, _) in MEMBERS {
                let order = match endian {
                    "LITTLE_ENDIAN" => "MOST-SIGNIFICANT-BYTE-LAST",
                    "BIG_ENDIAN" => "MOST-SIGNIFICANT-BYTE-FIRST",
                    _ => "OPAQUE",
                };
                rows.push_str(&format!(r#"<I-SIGNAL-TO-I-PDU-MAPPING><SHORT-NAME>Map{name}</SHORT-NAME><I-SIGNAL-REF DEST="I-SIGNAL">/Extract/Signal{name}</I-SIGNAL-REF><PACKING-BYTE-ORDER>{order}</PACKING-BYTE-ORDER><START-POSITION>{start}</START-POSITION><TRANSFER-PROPERTY>PENDING</TRANSFER-PROPERTY></I-SIGNAL-TO-I-PDU-MAPPING>"#));
            }
            format!(
                r#"<I-SIGNAL-I-PDU><SHORT-NAME>RxValuePdu</SHORT-NAME><LENGTH>8</LENGTH><I-SIGNAL-TO-PDU-MAPPINGS>
          <I-SIGNAL-TO-I-PDU-MAPPING><SHORT-NAME>RxValueGroupMap</SHORT-NAME><I-SIGNAL-GROUP-REF DEST="I-SIGNAL-GROUP">/Extract/Group</I-SIGNAL-GROUP-REF><TRANSFER-PROPERTY>PENDING</TRANSFER-PROPERTY></I-SIGNAL-TO-I-PDU-MAPPING>{rows}
        </I-SIGNAL-TO-PDU-MAPPINGS></I-SIGNAL-I-PDU>"#
            )
        },
    );
    xml_edit(
        &mut sources,
        "extract.arxml",
        |node| named(node, "I-SIGNAL", "RxValueSignal"),
        |_| {
            let mut nodes = String::new();
            let mut system_refs = String::new();
            let mut signal_refs = String::new();
            for (name, _, _, _, _, width) in MEMBERS {
                nodes.push_str(&format!(r#"<SYSTEM-SIGNAL><SHORT-NAME>System{name}</SHORT-NAME></SYSTEM-SIGNAL>
              <I-SIGNAL><SHORT-NAME>Signal{name}</SHORT-NAME><DATA-TYPE-POLICY>NETWORK-REPRESENTATION-FROM-COM-SPEC</DATA-TYPE-POLICY><LENGTH>{width}</LENGTH><SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/System{name}</SYSTEM-SIGNAL-REF></I-SIGNAL>"#));
                system_refs.push_str(&format!(r#"<SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/System{name}</SYSTEM-SIGNAL-REF>"#));
                signal_refs.push_str(&format!(
                    r#"<I-SIGNAL-REF DEST="I-SIGNAL">/Extract/Signal{name}</I-SIGNAL-REF>"#
                ));
            }
            format!(
                r#"{nodes}<SYSTEM-SIGNAL-GROUP><SHORT-NAME>SystemGroup</SHORT-NAME><SYSTEM-SIGNAL-REFS>{system_refs}</SYSTEM-SIGNAL-REFS></SYSTEM-SIGNAL-GROUP>
          <I-SIGNAL-GROUP><SHORT-NAME>Group</SHORT-NAME><I-SIGNAL-REFS>{signal_refs}</I-SIGNAL-REFS><SYSTEM-SIGNAL-GROUP-REF DEST="SYSTEM-SIGNAL-GROUP">/Extract/SystemGroup</SYSTEM-SIGNAL-GROUP-REF></I-SIGNAL-GROUP>"#
            )
        },
    );
    for (tag, name) in [
        ("I-SIGNAL-TRIGGERING", "RxValueSignalTrigger"),
        ("I-SIGNAL-PORT", "RxValueSignalPort"),
    ] {
        xml_edit(
            &mut sources,
            "extract.arxml",
            |node| named(node, tag, name),
            |xml| {
                MEMBERS
                    .iter()
                    .map(|(name, ..)| {
                        xml.replace("RxValueSignalTrigger", &format!("Trigger{name}"))
                            .replace("RxValueSignalPort", &format!("Port{name}"))
                            .replace(
                                "/Extract/RxValueSignal<",
                                &format!("/Extract/Signal{name}<"),
                            )
                    })
                    .collect::<String>()
            },
        );
    }
    xml_edit(
        &mut sources,
        "extract.arxml",
        |node| {
            node.has_tag_name("I-SIGNAL-TRIGGERING-REF-CONDITIONAL")
                && node.children().any(|reference| {
                    reference
                        .text()
                        .is_some_and(|path| path.ends_with("/RxValueSignalTrigger"))
                })
        },
        |xml| {
            MEMBERS
                .iter()
                .map(|(name, ..)| xml.replace("RxValueSignalTrigger", &format!("Trigger{name}")))
                .collect::<String>()
        },
    );
    xml_edit(
        &mut sources,
        "extract.arxml",
        |node| {
            node.has_tag_name("SENDER-RECEIVER-TO-SIGNAL-MAPPING")
                && node
                    .descendants()
                    .any(|child| child.text() == Some("/Application/Ingress/RxValue"))
        },
        |xml| {
            let start = xml.find("<DATA-ELEMENT-IREF>").unwrap();
            let end = xml.find("</DATA-ELEMENT-IREF>").unwrap() + "</DATA-ELEMENT-IREF>".len();
            let reference = xml[start..end].replace("ValueInterface", "GroupInterface");
            let rows = MEMBERS.iter().map(|(name, ..)| format!(r#"<SENDER-REC-RECORD-ELEMENT-MAPPING>
          <IMPLEMENTATION-RECORD-ELEMENT-REF DEST="IMPLEMENTATION-DATA-TYPE-ELEMENT">/Types/ComTestRecord/{name}</IMPLEMENTATION-RECORD-ELEMENT-REF>
          <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/System{name}</SYSTEM-SIGNAL-REF></SENDER-REC-RECORD-ELEMENT-MAPPING>"#)).collect::<String>();
            format!(
                r#"<SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING>{reference}
          <SIGNAL-GROUP-REF DEST="SYSTEM-SIGNAL-GROUP">/Extract/SystemGroup</SIGNAL-GROUP-REF>
          <TYPE-MAPPING><SENDER-REC-RECORD-TYPE-MAPPING><RECORD-ELEMENT-MAPPINGS>{rows}</RECORD-ELEMENT-MAPPINGS></SENDER-REC-RECORD-TYPE-MAPPING></TYPE-MAPPING></SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING>"#
            )
        },
    );
    group_configuration(&mut sources);
    parameter(&mut sources, "RxValuePdu", "PduLength", "8");
    parameter(&mut sources, "RxValue", "CanIfRxPduDataLength", "8");
    sources
}

fn group_configuration(sources: &mut [InputSource]) {
    let com = "/AUTOSAR/EcucDefs/Com/ComConfig";
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "RxValue")
                && node
                    .children()
                    .any(|child| child.text() == Some("/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal"))
        },
        |_| {
            let group = format!("{com}/ComSignalGroup");
            let mut members = String::new();
            let parameter = |container: &str, kind: &str, name: &str, value: &str| {
                let element = if matches!(kind, "INTEGER" | "FLOAT") {
                    "NUMERICAL"
                } else {
                    "TEXTUAL"
                };
                format!(
                    r#"<ECUC-{element}-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">{container}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{element}-PARAM-VALUE>"#
                )
            };
            let reference = |container: &str, name: &str, map: &str| {
                format!(
                    r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">{container}/{name}</DEFINITION-REF><VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">/Extract/RxValuePdu/{map}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
                )
            };
            let member = format!("{group}/ComGroupSignal");
            for (name, _, ty, endian, start, width) in MEMBERS {
                let mut params =
                    parameter(&member, "INTEGER", "ComBitPosition", &start.to_string());
                params.push_str(&parameter(&member, "ENUMERATION", "ComSignalType", ty));
                params.push_str(&parameter(
                    &member,
                    "ENUMERATION",
                    "ComSignalEndianness",
                    endian,
                ));
                if ty == "UINT8_N" {
                    params.push_str(&parameter(
                        &member,
                        "INTEGER",
                        "ComSignalLength",
                        &(width / 8).to_string(),
                    ));
                } else {
                    params.push_str(&parameter(
                        &member,
                        "INTEGER",
                        "ComBitSize",
                        &width.to_string(),
                    ));
                    params.push_str(&parameter(&member, "STRING", "ComSignalInitValue", "0"));
                }
                let binding = reference(
                    &member,
                    "ComSystemTemplateSystemSignalRef",
                    &format!("Map{name}"),
                );
                members.push_str(&format!(r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{member}</DEFINITION-REF><PARAMETER-VALUES>{params}</PARAMETER-VALUES><REFERENCE-VALUES>{binding}</REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#));
            }
            let params = parameter(&group, "FLOAT", "ComFirstTimeout", "0")
                + &parameter(&group, "FLOAT", "ComTimeout", "0")
                + &parameter(&group, "ENUMERATION", "ComRxDataTimeoutAction", "NONE")
                + &parameter(&group, "ENUMERATION", "ComTransferProperty", "PENDING");
            let binding = reference(&group, "ComSystemTemplateSignalGroupRef", "RxValueGroupMap");
            format!(
                r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>RxRecordGroup</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{group}</DEFINITION-REF><PARAMETER-VALUES>{params}</PARAMETER-VALUES><REFERENCE-VALUES>{binding}</REFERENCE-VALUES><SUB-CONTAINERS>{members}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>"#
            )
        },
    );
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "RxValuePdu")
                && node
                    .children()
                    .any(|child| child.text() == Some("/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu"))
        },
        |xml| {
            xml.replace("ComIPduSignalRef", "ComIPduSignalGroupRef")
                .replace("/Com/Config/RxValue<", "/Com/Config/RxRecordGroup<")
        },
    );
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "RxValue")
                && node.children().any(|child| {
                    child.text()
                        == Some("/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal")
                })
        },
        |xml| {
            xml.replace("/ComUserSignal", "/ComUserSignalGroup")
                .replace(
                    "ComUserSystemTemplateSystemSignalRef",
                    "ComUserSystemTemplateSignalGroupRef",
                )
                .replace("/RxValueMap<", "/RxValueGroupMap<")
        },
    );
}

pub(crate) fn receiver_application(group: bool) -> String {
    let sample = if group {
        r#"    ComTestRecord sample = {TRUE, 0.0f, {0xaau, 0xbbu, 0xccu}};
    const Std_ReturnType status = Rte_Receive_RxValue_Value(&sample);
    uint32 value;
    if ((sample.Flag == TRUE) && (sample.Load == 1.0f) &&
        (sample.Bytes[0] == 0x11u) && (sample.Bytes[1] == 0x22u) && (sample.Bytes[2] == 0x33u)) {
        value = 0x11u;
    } else if ((sample.Flag == FALSE) && (sample.Load == 2.0f) &&
        (sample.Bytes[0] == 0x44u) && (sample.Bytes[1] == 0x55u) && (sample.Bytes[2] == 0x66u)) {
        value = 0x22u;
    } else if ((sample.Flag == TRUE) && (sample.Load == 0.0f) &&
        (sample.Bytes[0] == 0xaau) && (sample.Bytes[1] == 0xbbu) && (sample.Bytes[2] == 0xccu)) {
        value = 0xffu;
    } else {
        value = 0xeeu;
    }"#
    } else {
        "    uint32 value = 0xffu;\n    const Std_ReturnType status = Rte_Receive_RxValue_Value(&value);"
    };
    let code = r#"#include "Rte_Ingress.h"
#define Ingress_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"
static boolean received_event Ingress_SEC_VAR_CLEARED_UNSPECIFIED;
#define Ingress_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"
#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_SEC_CODE void Ingress_OnReceive(void)
{
    received_event = TRUE;
}
Ingress_SEC_CODE void Ingress_Periodic(void)
{
@SAMPLE@
    value |= (uint32)status << 24u;
    if (received_event) {
        value |= 0x10000u;
    }
    (void)Rte_Write_TxValue_Value(value);
}
Ingress_SEC_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType data)
{
    data[0] = 0u;
    data[1] = 0u;
    data[2] = 0u;
    data[3] = 0u;
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
"#;
    code.replace("@SAMPLE@", sample)
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
pub(crate) fn map_receive_worker(sources: &mut [InputSource], extended: bool) {
    let target = "Task_Receiver";
    let event = extended.then_some("Ev_Receive");
    let modes = if extended {
        &["OSDEFAULTAPPMODE"][..]
    } else {
        &[]
    };
    let worker = super::os_variants::task(
        target,
        "6",
        if extended { "1" } else { "3" },
        "FULL",
        event,
        &[],
        modes,
    );
    super::os_variants::insert_os(sources, &worker);
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-REFERENCE-VALUE")
                && node
                    .children()
                    .any(|child| child.text() == Some("/Configuration/Os/Ev_Receive"))
                && node
                    .ancestors()
                    .any(|owner| named(owner, "ECUC-CONTAINER-VALUE", "Task_Ecu"))
        },
        |_| String::new(),
    );
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "ReceiveValue"),
        |xml| {
            xml.replace(
                "/Configuration/Os/Task_Ecu",
                "/Configuration/Os/Task_Receiver",
            )
        },
    );
    if !extended {
        xml_edit(
            sources,
            "ecuc.arxml",
            |node| {
                node.has_tag_name("ECUC-REFERENCE-VALUE")
                    && node
                        .children()
                        .any(|child| child.text() == Some("/Configuration/Os/Ev_Receive"))
            },
            |_| String::new(),
        );
        xml_edit(
            sources,
            "ecuc.arxml",
            |node| named(node, "ECUC-CONTAINER-VALUE", "Ev_Receive"),
            |_| String::new(),
        );
    }
}

pub(crate) fn generate_analysis(
    output: &std::path::Path,
    scratch: &super::workspace::Scratch,
    target: autosar_config_core::target::BuildTarget,
) {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    let plan = super::mainline::build(&grouped_receiver_sources(true))
        .unwrap_or_else(|issues| panic!("{issues:#?}"));
    let source = scratch.0.join("ComGroupSequence.c");
    std::fs::write(&source, receiver_application(true)).unwrap();
    prepare_ecu_project_with_applications(
        &plan,
        target,
        &[ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: source,
        }],
    )
    .unwrap_or_else(|issues| panic!("{issues:#?}"))
    .generate(output)
    .unwrap();
}
