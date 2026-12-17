//! The standard Dem C/S port arguments supply configured handles to BSW.
use super::mainline::{change, named, subtree, xml_edit};
use autosar_config_core::integration::InputSource;
use std::fmt::Write;

struct Service {
    interface: &'static str,
    operation: &'static str,
    handle_type: &'static str,
    handle_base: &'static str,
    handle: u16,
    argument: Option<(&'static str, &'static str, &'static str)>,
}

const SERVICES: &[Service] = &[
    Service {
        interface: "DiagnosticMonitor",
        operation: "SetEventStatus",
        handle_type: "Dem_EventIdType",
        handle_base: "/AUTOSAR_Dem/EventId",
        handle: 1,
        argument: Some((
            "EventStatus",
            "Dem_EventStatusType",
            "/AUTOSAR_Dem/EventStatus",
        )),
    },
    Service {
        interface: "OperationCycle",
        operation: "RestartOperationCycle",
        handle_type: "uint8",
        handle_base: "/SelectedBswTypes/Native7",
        handle: 0,
        argument: None,
    },
    Service {
        interface: "EnableCondition",
        operation: "SetEnableCondition",
        handle_type: "uint8",
        handle_base: "/SelectedBswTypes/Native7",
        handle: 3,
        argument: Some(("ConditionFulfilled", "boolean", "/Services/BooleanBase")),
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
        let name = service.interface;
        let op = service.operation;
        let symbol = format!("Dem_{op}");
        let path = format!("/AUTOSAR_Dem/BswModuleEntrys/{symbol}");
        let p = format!("/DemServices/DemService/{name}");
        let r = format!("/Application/Ingress/{name}");
        let operation = format!("/DemServices/{name}/{op}");
        let runnable = format!("/DemServices/DemService/Behavior/{op}");
        let event = format!("/DemServices/DemService/Behavior/Invoke{op}");
        let mut bsw_args = bsw_arg("Handle", service.handle_base);
        let mut cs_args = String::new();
        if let Some((argument, kind, base)) = service.argument {
            bsw_args.push_str(&bsw_arg(argument, base));
            let package = if kind == "boolean" {
                "Services"
            } else {
                "DemServices"
            };
            cs_args = format!(
                r#"<ARGUMENTS><ARGUMENT-DATA-PROTOTYPE><SHORT-NAME>{argument}</SHORT-NAME><TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/{package}/{kind}</TYPE-TREF><DIRECTION>IN</DIRECTION></ARGUMENT-DATA-PROTOTYPE></ARGUMENTS>"#
            );
        }
        let synchronous = !matches!(op, "SetEnableCondition" | "RestartOperationCycle");
        write!(entries, r#"<BSW-MODULE-ENTRY><SHORT-NAME>{symbol}</SHORT-NAME><IS-REENTRANT>true</IS-REENTRANT><IS-SYNCHRONOUS>{synchronous}</IS-SYNCHRONOUS><CALL-TYPE>REGULAR</CALL-TYPE><EXECUTION-CONTEXT>UNSPECIFIED</EXECUTION-CONTEXT><SW-SERVICE-IMPL-POLICY>STANDARD</SW-SERVICE-IMPL-POLICY><BSW-ENTRY-KIND>CONCRETE</BSW-ENTRY-KIND><RETURN-TYPE><SHORT-NAME>result</SHORT-NAME><CATEGORY>VALUE</CATEGORY>{}</RETURN-TYPE><ARGUMENTS>{bsw_args}</ARGUMENTS></BSW-MODULE-ENTRY>"#, properties("/SelectedBswTypes/Native1")).unwrap();
        write!(refs, r#"<BSW-MODULE-ENTRY-REF-CONDITIONAL><BSW-MODULE-ENTRY-REF DEST="BSW-MODULE-ENTRY">{path}</BSW-MODULE-ENTRY-REF></BSW-MODULE-ENTRY-REF-CONDITIONAL>"#).unwrap();
        write!(entities, r#"<BSW-CALLED-ENTITY><SHORT-NAME>{symbol}Entity</SHORT-NAME><IMPLEMENTED-ENTRY-REF DEST="BSW-MODULE-ENTRY">{path}</IMPLEMENTED-ENTRY-REF></BSW-CALLED-ENTITY>"#).unwrap();
        write!(options, r#"<PORT-API-OPTION><PORT-ARG-VALUES><PORT-DEFINED-ARGUMENT-VALUE><VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>{}</VALUE></NUMERICAL-VALUE-SPECIFICATION></VALUE><VALUE-TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/DemServices/{}</VALUE-TYPE-TREF></PORT-DEFINED-ARGUMENT-VALUE></PORT-ARG-VALUES><PORT-REF DEST="P-PORT-PROTOTYPE">{p}</PORT-REF></PORT-API-OPTION>"#, service.handle, service.handle_type).unwrap();
        write!(events, r#"<OPERATION-INVOKED-EVENT><SHORT-NAME>Invoke{op}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">{runnable}</START-ON-EVENT-REF><OPERATION-IREF><CONTEXT-P-PORT-REF DEST="P-PORT-PROTOTYPE">{p}</CONTEXT-P-PORT-REF><TARGET-PROVIDED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{operation}</TARGET-PROVIDED-OPERATION-REF></OPERATION-IREF></OPERATION-INVOKED-EVENT>"#).unwrap();
        write!(runnables, "<RUNNABLE-ENTITY><SHORT-NAME>{op}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>true</CAN-BE-INVOKED-CONCURRENTLY><SYMBOL>{symbol}</SYMBOL></RUNNABLE-ENTITY>").unwrap();
        write!(mappings, r#"<SWC-BSW-RUNNABLE-MAPPING><BSW-ENTITY-REF DEST="BSW-CALLED-ENTITY">/AUTOSAR_Dem/Dem/Behavior/{symbol}Entity</BSW-ENTITY-REF><SWC-RUNNABLE-REF DEST="RUNNABLE-ENTITY">{runnable}</SWC-RUNNABLE-REF></SWC-BSW-RUNNABLE-MAPPING>"#).unwrap();
        write!(interfaces, r#"<CLIENT-SERVER-INTERFACE><SHORT-NAME>{name}</SHORT-NAME><IS-SERVICE>true</IS-SERVICE><SERVICE-KIND>DIAGNOSTIC-EVENT-MANAGER</SERVICE-KIND><OPERATIONS><CLIENT-SERVER-OPERATION><SHORT-NAME>{op}</SHORT-NAME>{cs_args}<POSSIBLE-ERROR-REFS><POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/DemServices/{name}/E_OK</POSSIBLE-ERROR-REF><POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/DemServices/{name}/E_NOT_OK</POSSIBLE-ERROR-REF></POSSIBLE-ERROR-REFS></CLIENT-SERVER-OPERATION></OPERATIONS><POSSIBLE-ERRORS><APPLICATION-ERROR><SHORT-NAME>E_OK</SHORT-NAME><ERROR-CODE>0</ERROR-CODE></APPLICATION-ERROR><APPLICATION-ERROR><SHORT-NAME>E_NOT_OK</SHORT-NAME><ERROR-CODE>1</ERROR-CODE></APPLICATION-ERROR></POSSIBLE-ERRORS></CLIENT-SERVER-INTERFACE>"#).unwrap();
        write!(provider_ports, r#"<P-PORT-PROTOTYPE><SHORT-NAME>{name}</SHORT-NAME><PROVIDED-COM-SPECS><SERVER-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{operation}</OPERATION-REF><QUEUE-LENGTH>1</QUEUE-LENGTH></SERVER-COM-SPEC></PROVIDED-COM-SPECS><PROVIDED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/DemServices/{name}</PROVIDED-INTERFACE-TREF></P-PORT-PROTOTYPE>"#).unwrap();
        write!(client_ports, r#"<R-PORT-PROTOTYPE><SHORT-NAME>{name}</SHORT-NAME><REQUIRED-COM-SPECS><CLIENT-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{operation}</OPERATION-REF></CLIENT-COM-SPEC></REQUIRED-COM-SPECS><REQUIRED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/DemServices/{name}</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>"#).unwrap();
        write!(calls, r#"<SYNCHRONOUS-SERVER-CALL-POINT><SHORT-NAME>Call{op}</SHORT-NAME><OPERATION-IREF><CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">{r}</CONTEXT-R-PORT-REF><TARGET-REQUIRED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{operation}</TARGET-REQUIRED-OPERATION-REF></OPERATION-IREF></SYNCHRONOUS-SERVER-CALL-POINT>"#).unwrap();
        write!(connectors, r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>Dem{name}</SHORT-NAME><PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/DemService</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">{p}</TARGET-P-PORT-REF></PROVIDER-IREF><REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/IngressInstance</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">{r}</TARGET-R-PORT-REF></REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR>"#).unwrap();
        write!(rte_mappings, r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{op}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="OPERATION-INVOKED-EVENT">{event}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#).unwrap();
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
            "<ELEMENTS>{}{}{}",
            base("EventId", "Dem_EventIdType", 16),
            base("EventStatus", "Dem_EventStatusType", 8),
            base("UInt16", "uint16", 16)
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
        datatype("uint8", "/SelectedBswTypes/Native7", "RTE"),
    ]
    .concat();
    let service = format!(
        r#"<AR-PACKAGE><SHORT-NAME>DemServices</SHORT-NAME><ELEMENTS>{types}{interfaces}
<SERVICE-SW-COMPONENT-TYPE><SHORT-NAME>DemService</SHORT-NAME><PORTS>{provider_ports}</PORTS><INTERNAL-BEHAVIORS><SWC-INTERNAL-BEHAVIOR><SHORT-NAME>Behavior</SHORT-NAME><EVENTS>{events}</EVENTS><PORT-API-OPTIONS>{options}</PORT-API-OPTIONS><RUNNABLES>{runnables}</RUNNABLES><SUPPORTS-MULTIPLE-INSTANTIATION>false</SUPPORTS-MULTIPLE-INSTANTIATION></SWC-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS></SERVICE-SW-COMPONENT-TYPE>
<SWC-IMPLEMENTATION><SHORT-NAME>DemImplementation</SHORT-NAME><PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE><BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/DemServices/DemService/Behavior</BEHAVIOR-REF></SWC-IMPLEMENTATION>
<SWC-BSW-MAPPING><SHORT-NAME>DemMethods</SHORT-NAME><BSW-BEHAVIOR-REF DEST="BSW-INTERNAL-BEHAVIOR">/AUTOSAR_Dem/Dem/Behavior</BSW-BEHAVIOR-REF><RUNNABLE-MAPPINGS>{mappings}</RUNNABLE-MAPPINGS><SWC-BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/DemServices/DemService/Behavior</SWC-BEHAVIOR-REF></SWC-BSW-MAPPING>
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
        .replace("/Services/", "/DemServices/");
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
