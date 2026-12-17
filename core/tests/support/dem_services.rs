//! The standard Dem C/S port arguments supply configured handles to BSW.
use super::mainline::{change, named, subtree, xml_edit};
use autosar_config_core::integration::InputSource;
use std::fmt::Write;

struct Operation {
    name: &'static str,
    // Argument name, C/S type, BSW base type and direction.
    args: &'static [(&'static str, &'static str, &'static str, &'static str)],
    errors: &'static [(&'static str, u8)],
}

struct Service {
    name: &'static str,
    handle_type: &'static str,
    handle_base: &'static str,
    ports: &'static [(&'static str, u16)],
    operations: &'static [Operation],
}

const RECORD_ERRORS: &[(&str, u8)] = &[("DEM_BUFFER_TOO_SMALL", 21), ("DEM_NO_SUCH_ELEMENT", 48)];
const SERVICES: &[Service] = &[
    Service {
        name: "DiagnosticMonitor",
        handle_type: "Dem_EventIdType",
        handle_base: "/AUTOSAR_Dem/EventId",
        ports: &[("", 1)],
        operations: &[Operation {
            name: "SetEventStatus",
            args: &[(
                "EventStatus",
                "Dem_EventStatusType",
                "/AUTOSAR_Dem/EventStatus",
                "IN",
            )],
            errors: &[],
        }],
    },
    Service {
        name: "DiagnosticInfo",
        handle_type: "Dem_EventIdType",
        handle_base: "/AUTOSAR_Dem/EventId",
        ports: &[("", 1), ("Shutdown", 2)],
        operations: &[
            Operation {
                name: "GetEventUdsStatus",
                args: &[(
                    "UdsStatusByte",
                    "Dem_UdsStatusByteType",
                    "/AUTOSAR_Dem/UdsStatus",
                    "OUT",
                )],
                errors: &[],
            },
            Operation {
                name: "GetEventAvailable",
                args: &[(
                    "AvailableStatus",
                    "boolean",
                    "/AUTOSAR_Dem/Available",
                    "OUT",
                )],
                errors: &[],
            },
            Operation {
                name: "GetMonitorStatus",
                args: &[(
                    "MonitorStatus",
                    "Dem_MonitorStatusType",
                    "/AUTOSAR_Dem/MonitorStatus",
                    "OUT",
                )],
                errors: &[],
            },
            Operation {
                name: "GetDTCOfEvent",
                args: &[
                    (
                        "DTCFormat",
                        "Dem_DTCFormatType",
                        "/AUTOSAR_Dem/Format",
                        "IN",
                    ),
                    ("DTCOfEvent", "uint32", "/AUTOSAR_Dem/Dtc", "OUT"),
                ],
                errors: &[("DEM_E_NO_DTC_AVAILABLE", 10)],
            },
            Operation {
                name: "GetFaultDetectionCounter",
                args: &[(
                    "FaultDetectionCounter",
                    "sint8",
                    "/AUTOSAR_Dem/Counter",
                    "OUT",
                )],
                errors: &[("DEM_E_NO_FDC_AVAILABLE", 14)],
            },
            Operation {
                name: "GetEventExtendedDataRecordEx",
                args: &[
                    ("RecordNumber", "uint8", "/SelectedBswTypes/Native7", "IN"),
                    (
                        "DestBuffer",
                        "Dem_MaxDataValueType",
                        "/AUTOSAR_Dem/Data",
                        "OUT",
                    ),
                    ("BufSize", "uint16", "/AUTOSAR_Dem/Length", "INOUT"),
                ],
                errors: RECORD_ERRORS,
            },
            Operation {
                name: "GetEventFreezeFrameDataEx",
                args: &[
                    ("RecordNumber", "uint8", "/SelectedBswTypes/Native7", "IN"),
                    ("DataId", "uint16", "/AUTOSAR_Dem/UInt16", "IN"),
                    (
                        "DestBuffer",
                        "Dem_MaxDataValueType",
                        "/AUTOSAR_Dem/Data",
                        "OUT",
                    ),
                    ("BufSize", "uint16", "/AUTOSAR_Dem/Length", "INOUT"),
                ],
                errors: RECORD_ERRORS,
            },
        ],
    },
    Service {
        name: "OperationCycle",
        handle_type: "uint8",
        handle_base: "/SelectedBswTypes/Native7",
        ports: &[("", 0)],
        operations: &[Operation {
            name: "RestartOperationCycle",
            args: &[],
            errors: &[],
        }],
    },
    Service {
        name: "EnableCondition",
        handle_type: "uint8",
        handle_base: "/SelectedBswTypes/Native7",
        ports: &[("", 3)],
        operations: &[Operation {
            name: "SetEnableCondition",
            args: &[(
                "ConditionFulfilled",
                "boolean",
                "/Services/BooleanBase",
                "IN",
            )],
            errors: &[],
        }],
    },
];

fn base(name: &str, native: &str, size: u8) -> String {
    format!(
        r#"<SW-BASE-TYPE><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>FIXED_LENGTH</CATEGORY><BASE-TYPE-SIZE>{size}</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>NONE</BASE-TYPE-ENCODING><NATIVE-DECLARATION>{native}</NATIVE-DECLARATION></SW-BASE-TYPE>"#
    )
}

fn properties(base: &str) -> String {
    format!(
        r#"<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">{base}</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>"#
    )
}

fn datatype(name: &str, base: &str, emitter: &str) -> String {
    format!(
        "<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>VALUE</CATEGORY>{}<TYPE-EMITTER>{emitter}</TYPE-EMITTER></IMPLEMENTATION-DATA-TYPE>",
        properties(base)
    )
}

fn bsw_arg(name: &str, base: &str) -> String {
    format!(
        "<SW-SERVICE-ARG><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>VALUE</CATEGORY><DIRECTION>IN</DIRECTION>{}</SW-SERVICE-ARG>",
        properties(base)
    )
}

pub(super) fn with_services(mut sources: Vec<InputSource>) -> Vec<InputSource> {
    let mut entries = String::new();
    let mut refs = String::new();
    let mut entities = String::new();
    let mut options = String::new();
    let mut events = String::new();
    let mut runnables = String::new();
    let mut mappings = String::new();
    let mut interfaces = String::new();
    let mut provider_ports = String::new();
    let mut client_ports = String::new();
    let mut calls = String::new();
    let mut connectors = String::new();
    let mut rte_mappings = String::new();
    for service in SERVICES {
        let name = service.name;
        let mut operations = String::new();
        let mut servers = String::new();
        let mut clients = String::new();
        let mut errors = std::collections::BTreeMap::new();
        for method in service.operations {
            let op = method.name;
            let symbol = format!("Dem_{op}");
            let path = format!("/AUTOSAR_Dem/BswModuleEntrys/{symbol}");
            let operation = format!("/DemServices/{name}/{op}");
            let runnable = format!("/DemServices/Dem/Behavior/{op}");
            let mut bsw_args = bsw_arg("Handle", service.handle_base);
            let mut cs_args = String::new();
            for &(argument, kind, base, direction) in method.args {
                bsw_args
                    .push_str(&bsw_arg(argument, base).replace(">IN<", &format!(">{direction}<")));
                let package = if kind == "boolean" {
                    "Services"
                } else {
                    "DemServices"
                };
                write!(cs_args, r#"<ARGUMENT-DATA-PROTOTYPE><SHORT-NAME>{argument}</SHORT-NAME><TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/{package}/{kind}</TYPE-TREF><DIRECTION>{direction}</DIRECTION></ARGUMENT-DATA-PROTOTYPE>"#).unwrap();
            }
            if !cs_args.is_empty() {
                cs_args = format!("<ARGUMENTS>{cs_args}</ARGUMENTS>");
            }
            let synchronous = !matches!(op, "SetEnableCondition" | "RestartOperationCycle");
            write!(entries, r#"<BSW-MODULE-ENTRY><SHORT-NAME>{symbol}</SHORT-NAME><IS-REENTRANT>true</IS-REENTRANT><IS-SYNCHRONOUS>{synchronous}</IS-SYNCHRONOUS><CALL-TYPE>REGULAR</CALL-TYPE><EXECUTION-CONTEXT>UNSPECIFIED</EXECUTION-CONTEXT><SW-SERVICE-IMPL-POLICY>STANDARD</SW-SERVICE-IMPL-POLICY><BSW-ENTRY-KIND>CONCRETE</BSW-ENTRY-KIND><RETURN-TYPE><SHORT-NAME>result</SHORT-NAME><CATEGORY>VALUE</CATEGORY>{}</RETURN-TYPE><ARGUMENTS>{bsw_args}</ARGUMENTS></BSW-MODULE-ENTRY>"#, properties("/SelectedBswTypes/Native1")).unwrap();
            write!(refs, r#"<BSW-MODULE-ENTRY-REF-CONDITIONAL><BSW-MODULE-ENTRY-REF DEST="BSW-MODULE-ENTRY">{path}</BSW-MODULE-ENTRY-REF></BSW-MODULE-ENTRY-REF-CONDITIONAL>"#).unwrap();
            write!(entities, r#"<BSW-CALLED-ENTITY><SHORT-NAME>{symbol}Entity</SHORT-NAME><IMPLEMENTED-ENTRY-REF DEST="BSW-MODULE-ENTRY">{path}</IMPLEMENTED-ENTRY-REF></BSW-CALLED-ENTITY>"#).unwrap();
            write!(runnables, "<RUNNABLE-ENTITY><SHORT-NAME>{op}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>true</CAN-BE-INVOKED-CONCURRENTLY><SYMBOL>{symbol}</SYMBOL></RUNNABLE-ENTITY>").unwrap();
            write!(mappings, r#"<SWC-BSW-RUNNABLE-MAPPING><BSW-ENTITY-REF DEST="BSW-CALLED-ENTITY">/AUTOSAR_Dem/Dem/Behavior/{symbol}Entity</BSW-ENTITY-REF><SWC-RUNNABLE-REF DEST="RUNNABLE-ENTITY">{runnable}</SWC-RUNNABLE-REF></SWC-BSW-RUNNABLE-MAPPING>"#).unwrap();
            let mut error_refs = String::new();
            for &(error, code) in [("E_OK", 0), ("E_NOT_OK", 1)].iter().chain(method.errors) {
                errors.insert(error, code);
                write!(error_refs,r#"<POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/DemServices/{name}/{error}</POSSIBLE-ERROR-REF>"#).unwrap();
            }
            write!(operations,r#"<CLIENT-SERVER-OPERATION><SHORT-NAME>{op}</SHORT-NAME>{cs_args}<POSSIBLE-ERROR-REFS>{error_refs}</POSSIBLE-ERROR-REFS></CLIENT-SERVER-OPERATION>"#).unwrap();
            write!(servers, r#"<SERVER-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{operation}</OPERATION-REF><QUEUE-LENGTH>1</QUEUE-LENGTH></SERVER-COM-SPEC>"#).unwrap();
            write!(clients, r#"<CLIENT-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{operation}</OPERATION-REF></CLIENT-COM-SPEC>"#).unwrap();
            for &(suffix, _) in service.ports {
                let p = format!("/DemServices/Dem/{name}{suffix}");
                let r = format!("/Application/Ingress/{name}{suffix}");
                let event = format!("/DemServices/Dem/Behavior/Invoke{op}{suffix}");
                write!(events, r#"<OPERATION-INVOKED-EVENT><SHORT-NAME>Invoke{op}{suffix}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">{runnable}</START-ON-EVENT-REF><OPERATION-IREF><CONTEXT-P-PORT-REF DEST="P-PORT-PROTOTYPE">{p}</CONTEXT-P-PORT-REF><TARGET-PROVIDED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{operation}</TARGET-PROVIDED-OPERATION-REF></OPERATION-IREF></OPERATION-INVOKED-EVENT>"#).unwrap();
                write!(calls, r#"<SYNCHRONOUS-SERVER-CALL-POINT><SHORT-NAME>Call{op}{suffix}</SHORT-NAME><OPERATION-IREF><CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">{r}</CONTEXT-R-PORT-REF><TARGET-REQUIRED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{operation}</TARGET-REQUIRED-OPERATION-REF></OPERATION-IREF></SYNCHRONOUS-SERVER-CALL-POINT>"#).unwrap();
                write!(rte_mappings, r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{op}{suffix}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="OPERATION-INVOKED-EVENT">{event}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#).unwrap();
            }
        }
        let possible:String = errors.into_iter().map(|(error,code)|format!("<APPLICATION-ERROR><SHORT-NAME>{error}</SHORT-NAME><ERROR-CODE>{code}</ERROR-CODE></APPLICATION-ERROR>")).collect();
        write!(interfaces, r#"<CLIENT-SERVER-INTERFACE><SHORT-NAME>{name}</SHORT-NAME><IS-SERVICE>true</IS-SERVICE><SERVICE-KIND>DIAGNOSTIC-EVENT-MANAGER</SERVICE-KIND><OPERATIONS>{operations}</OPERATIONS><POSSIBLE-ERRORS>{possible}</POSSIBLE-ERRORS></CLIENT-SERVER-INTERFACE>"#).unwrap();
        for &(suffix, handle) in service.ports {
            let p = format!("/DemServices/Dem/{name}{suffix}");
            let r = format!("/Application/Ingress/{name}{suffix}");
            write!(options, r#"<PORT-API-OPTION><PORT-ARG-VALUES><PORT-DEFINED-ARGUMENT-VALUE><VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>{}</VALUE></NUMERICAL-VALUE-SPECIFICATION></VALUE><VALUE-TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/DemServices/{}</VALUE-TYPE-TREF></PORT-DEFINED-ARGUMENT-VALUE></PORT-ARG-VALUES><PORT-REF DEST="P-PORT-PROTOTYPE">{p}</PORT-REF></PORT-API-OPTION>"#, handle, service.handle_type).unwrap();
            write!(provider_ports, r#"<P-PORT-PROTOTYPE><SHORT-NAME>{name}{suffix}</SHORT-NAME><PROVIDED-COM-SPECS>{servers}</PROVIDED-COM-SPECS><PROVIDED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/DemServices/{name}</PROVIDED-INTERFACE-TREF></P-PORT-PROTOTYPE>"#).unwrap();
            write!(client_ports, r#"<R-PORT-PROTOTYPE><SHORT-NAME>{name}{suffix}</SHORT-NAME><REQUIRED-COM-SPECS>{clients}</REQUIRED-COM-SPECS><REQUIRED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/DemServices/{name}</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>"#).unwrap();
            write!(connectors, r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>Dem{name}{suffix}</SHORT-NAME><PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/DemService</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">{p}</TARGET-P-PORT-REF></PROVIDER-IREF><REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/IngressInstance</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">{r}</TARGET-R-PORT-REF></REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR>"#).unwrap();
        }
    }
    for (marker, append) in [("</IMPLEMENTED-ENTRYS>", refs), ("</ENTITYS>", entities)] {
        change(
            &mut sources,
            "Dem.arxml",
            marker,
            &format!("{append}{marker}"),
        );
    }
    change(
        &mut sources,
        "Dem.arxml",
        "<ELEMENTS>",
        &format!(
            "<ELEMENTS>{}{}{}{}{}{}{}{}{}{}{}{}{}",
            base("UdsStatus", "Dem_UdsStatusByteType *", 64),
            base("EventId", "Dem_EventIdType", 16),
            base("EventStatus", "Dem_EventStatusType", 8),
            base("UInt16", "uint16", 16),
            base("UInt32", "uint32", 32),
            base("Sint8", "sint8", 8).replace(">NONE<", ">2C<"),
            base("MonitorStatus", "Dem_MonitorStatusType *", 64),
            base("Format", "Dem_DTCFormatType", 8),
            base("Available", "boolean *", 64),
            base("Data", "uint8 *", 64),
            base("Length", "uint16 *", 64),
            base("Dtc", "uint32 *", 64),
            base("Counter", "sint8 *", 64)
        ),
    );
    change(
        &mut sources,
        "Dem.arxml",
        "<BSW-MODULE-ENTRY>",
        &format!("{entries}<BSW-MODULE-ENTRY>"),
    );
    let types = [
        datatype("Dem_EventIdType", "/AUTOSAR_Dem/UInt16", "Rte_Dem_Type.h"),
        datatype(
            "Dem_EventStatusType",
            "/SelectedBswTypes/Native7",
            "Rte_Dem_Type.h",
        ),
        datatype(
            "Dem_UdsStatusByteType",
            "/SelectedBswTypes/Native7",
            "Rte_Dem_Type.h",
        ),
        datatype(
            "Dem_MonitorStatusType",
            "/SelectedBswTypes/Native7",
            "Rte_Dem_Type.h",
        ),
        datatype(
            "Dem_DTCFormatType",
            "/SelectedBswTypes/Native7",
            "Rte_Dem_Type.h",
        ),
        datatype("uint16", "/AUTOSAR_Dem/UInt16", "RTE"),
        datatype("uint32", "/AUTOSAR_Dem/UInt32", "RTE"),
        datatype("sint8", "/AUTOSAR_Dem/Sint8", "RTE"),
        super::uds::array_type("Dem_MaxDataValueType", 1)
            .replace("/Types/uint8", "/DemServices/uint8")
            .replace(
                "</IMPLEMENTATION-DATA-TYPE>",
                "<TYPE-EMITTER>Rte_Dem_Type.h</TYPE-EMITTER></IMPLEMENTATION-DATA-TYPE>",
            ),
        datatype("uint8", "/SelectedBswTypes/Native7", "RTE"),
    ]
    .concat();
    let service = format!(
        r#"<AR-PACKAGE><SHORT-NAME>DemServices</SHORT-NAME><ELEMENTS>{types}{interfaces}
<SERVICE-SW-COMPONENT-TYPE><SHORT-NAME>Dem</SHORT-NAME><PORTS>{provider_ports}</PORTS><INTERNAL-BEHAVIORS><SWC-INTERNAL-BEHAVIOR><SHORT-NAME>Behavior</SHORT-NAME><EVENTS>{events}</EVENTS><PORT-API-OPTIONS>{options}</PORT-API-OPTIONS><RUNNABLES>{runnables}</RUNNABLES><SUPPORTS-MULTIPLE-INSTANTIATION>false</SUPPORTS-MULTIPLE-INSTANTIATION></SWC-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS></SERVICE-SW-COMPONENT-TYPE>
<SWC-IMPLEMENTATION><SHORT-NAME>DemImplementation</SHORT-NAME><PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE><BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/DemServices/Dem/Behavior</BEHAVIOR-REF></SWC-IMPLEMENTATION>
<SWC-BSW-MAPPING><SHORT-NAME>DemMethods</SHORT-NAME><BSW-BEHAVIOR-REF DEST="BSW-INTERNAL-BEHAVIOR">/AUTOSAR_Dem/Dem/Behavior</BSW-BEHAVIOR-REF><RUNNABLE-MAPPINGS>{mappings}</RUNNABLE-MAPPINGS><SWC-BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/DemServices/Dem/Behavior</SWC-BEHAVIOR-REF></SWC-BSW-MAPPING>
</ELEMENTS></AR-PACKAGE>"#
    );
    change(
        &mut sources,
        "services.arxml",
        "<AR-PACKAGES>",
        &format!("<AR-PACKAGES>{service}"),
    );
    change(
        &mut sources,
        "ingress.arxml",
        "</PORTS>",
        &format!("{client_ports}</PORTS>"),
    );
    xml_edit(
        &mut sources,
        "ingress.arxml",
        |node| named(node, "RUNNABLE-ENTITY", "Periodic"),
        |xml| {
            xml.replace(
                "<SYMBOL>",
                &format!("<SERVER-CALL-POINTS>{calls}</SERVER-CALL-POINTS><SYMBOL>"),
            )
        },
    );
    let instance = subtree(
        &sources,
        "composition.arxml",
        "SW-COMPONENT-PROTOTYPE",
        "DcmService",
    );
    let dem_instance = instance
        .replace("DcmService", "DemService")
        .replace("/Services/DemService", "/DemServices/Dem");
    change(
        &mut sources,
        "composition.arxml",
        &instance,
        &format!("{instance}{dem_instance}"),
    );
    change(
        &mut sources,
        "composition.arxml",
        "</CONNECTORS>",
        &format!("{connectors}</CONNECTORS>"),
    );
    xml_edit(
        &mut sources,
        "extract.arxml",
        |node| {
            node.has_tag_name("COMPONENT-IREF")
                && node
                    .descendants()
                    .any(|child| child.text() == Some("/Application/Pipeline/DcmService"))
        },
        |xml| format!("{xml}{}", xml.replace("DcmService", "DemService")),
    );
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-INSTANCE-REFERENCE-VALUE")
                && node
                    .descendants()
                    .any(|child| child.text() == Some("/Application/Pipeline/DcmService"))
        },
        |xml| format!("{xml}{}", xml.replace("DcmService", "DemService")),
    );
    let dcm = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "DcmService");
    let boundary = dcm.find("<SUB-CONTAINERS>").unwrap();
    let instance = dcm[..boundary].replace("DcmService", "DemService");
    change(
        &mut sources,
        "ecuc.arxml",
        &dcm,
        &format!(
            "{dcm}{instance}<SUB-CONTAINERS>{rte_mappings}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>"
        ),
    );
    sources
}
