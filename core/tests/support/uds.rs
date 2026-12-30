use super::mainline::{change, named, parameter, subtree, xml_edit};
use autosar_config_core::integration::InputSource;
use std::fmt::Write;

const DSP: &str = "Dcm/DcmConfigSet/DcmDsp";
const SERVICE: &str = "Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService";
const EXTENDED: &str = "Dcm/Config/Dsp/Sessions/DCM_EXTENDED_DIAGNOSTIC_SESSION";
const SECURITY: &str = "Dcm/Config/Dsp/Security/LevelOne";

fn field(def: &str, name: &str, kind: &str, value: &str) -> String {
    let node = if kind == "ENUMERATION" {
        "TEXTUAL"
    } else {
        "NUMERICAL"
    };
    format!(
        r#"<ECUC-{node}-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">/AUTOSAR/EcucDefs/{def}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{node}-PARAM-VALUE>"#
    )
}

fn fields(def: &str, values: &[(&str, &str, &str)]) -> String {
    values
        .iter()
        .map(|(name, kind, value)| field(def, name, kind, value))
        .collect()
}

fn reference(def: &str, key: &str, name: &str) -> String {
    format!(
        r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/{def}/{key}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/{name}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
    )
}

fn part(tag: &str, body: &str) -> String {
    if body.is_empty() {
        String::new()
    } else {
        format!("<{tag}>{body}</{tag}>")
    }
}

fn config(name: &str, def: &str, params: &str, refs: &str, children: &str) -> String {
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/{def}</DEFINITION-REF>{}{}{}</ECUC-CONTAINER-VALUE>"#,
        part("PARAMETER-VALUES", params),
        part("REFERENCE-VALUES", refs),
        part("SUB-CONTAINERS", children)
    )
}

fn append(sources: &mut [InputSource], file: &str, tag: &str, parent: &str, end: &str, data: &str) {
    xml_edit(
        sources,
        file,
        |node| named(node, tag, parent),
        |xml| {
            let end = if end == "</PARAMETER-VALUES>" {
                xml.find(end)
            } else {
                xml.rfind(end)
            }
            .unwrap();
            format!("{}{data}{}", &xml[..end], &xml[end..])
        },
    );
}

fn ecu_config(sources: &mut [InputSource]) {
    let rows = [
        (0x14, &[][..]),
        (0x19, &[1, 2][..]),
        (0x27, &[1, 2][..]),
        (0x2e, &[][..]),
        (0x31, &[1, 2, 3][..]),
        (0x85, &[1, 2][..]),
    ];
    let dsd: String = rows
        .into_iter()
        .map(|(id, sub)| {
            let def = format!("{SERVICE}/DcmDsdSubService");
            let subfunctions: String = sub
                .iter()
                .map(|id| {
                    config(
                        &format!("Sub{id}"),
                        &def,
                        &fields(
                            &def,
                            &[
                                ("DcmDsdSubServiceId", "INTEGER", &id.to_string()),
                                ("DcmDsdSubServiceUsed", "BOOLEAN", "true"),
                            ],
                        ),
                        "",
                        "",
                    )
                })
                .collect();
            let session = if matches!(id, 0x27 | 0x85) {
                reference(SERVICE, "DcmDsdSidTabSessionLevelRef", EXTENDED)
            } else {
                String::new()
            };
            config(
                &format!("Sid{id:02X}"),
                SERVICE,
                &fields(
                    SERVICE,
                    &[
                        ("DcmDsdSidTabServiceId", "INTEGER", &id.to_string()),
                        ("DcmDsdServiceUsed", "BOOLEAN", "true"),
                        (
                            "DcmDsdSidTabSubfuncAvail",
                            "BOOLEAN",
                            if sub.is_empty() { "false" } else { "true" },
                        ),
                    ],
                ),
                &session,
                &subfunctions,
            )
        })
        .collect();
    append(
        sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "Services",
        "</SUB-CONTAINERS>",
        &dsd,
    );
    let write = format!("{DSP}/DcmDspDidInfo/DcmDspDidWrite");
    let refs = reference(&write, "DcmDspDidWriteSessionRef", EXTENDED)
        + &reference(&write, "DcmDspDidWriteSecurityLevelRef", SECURITY);
    append(
        sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "ApplicationDidInfo",
        "</SUB-CONTAINERS>",
        &config("Write", &write, "", &refs, ""),
    );
    let security = format!("{DSP}/DcmDspSecurity");
    let row = format!("{security}/DcmDspSecurityRow");
    let level = config(
        "LevelOne",
        &row,
        &fields(
            &row,
            &[
                ("DcmDspSecurityLevel", "INTEGER", "1"),
                ("DcmDspSecuritySeedSize", "INTEGER", "4"),
                ("DcmDspSecurityKeySize", "INTEGER", "4"),
                ("DcmDspSecurityNumAttDelay", "INTEGER", "2"),
                (
                    "DcmDspSecurityUsePort",
                    "ENUMERATION",
                    "USE_ASYNCH_CLIENT_SERVER",
                ),
                ("DcmDspSecurityAttemptCounterEnabled", "BOOLEAN", "false"),
                ("DcmDspSecurityDelayTime", "FLOAT", "0.2"),
                ("DcmDspSecurityDelayTimeOnBoot", "FLOAT", "0"),
            ],
        ),
        "",
        "",
    );
    let previous = subtree(sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Security");
    change(
        sources,
        "ecuc.arxml",
        &previous,
        &config(
            "Security",
            &security,
            &field(
                &security,
                "DcmDspSecurityResetAttemptCounterOnTimeout",
                "BOOLEAN",
                "true",
            ),
            "",
            &level,
        ),
    );
    let auth = format!("{DSP}/DcmDspCommonAuthorization");
    let auth_ref = "Dcm/Config/Dsp/RoutineAccess";
    let common = config(
        "RoutineAccess",
        &auth,
        "",
        &(reference(&auth, "DcmDspCommonAuthorizationSessionRef", EXTENDED)
            + &reference(&auth, "DcmDspCommonAuthorizationSecurityLevelRef", SECURITY)),
        "",
    );
    let routine = format!("{DSP}/DcmDspRoutine");
    let operations: String = [
        ("StartRoutine", "StartRoutine", Some("In")),
        ("StopRoutine", "StopRoutine", None),
        (
            "RequestRoutineResults",
            "RequestRoutineResults",
            Some("Out"),
        ),
    ]
    .into_iter()
    .map(|(name, prefix, direction)| {
        let action = format!("{routine}/DcmDsp{name}");
        let parameter = direction
            .map(|direction| {
                let container = format!("{action}/DcmDsp{prefix}{direction}");
                let signal = format!("{container}/DcmDsp{name}{direction}Signal");
                config(
                    direction,
                    &container,
                    "",
                    "",
                    &config(
                        "Bytes",
                        &signal,
                        &fields(
                            &signal,
                            &[
                                ("DcmDspRoutineParameterSize", "INTEGER", "2"),
                                ("DcmDspRoutineSignalPos", "INTEGER", "0"),
                                ("DcmDspRoutineSignalType", "ENUMERATION", "UINT8_N"),
                                ("DcmDspRoutineSignalEndianness", "ENUMERATION", "OPAQUE"),
                            ],
                        ),
                        "",
                        "",
                    ),
                )
            })
            .unwrap_or_default();
        config(
            name,
            &action,
            "",
            &reference(
                &action,
                &format!("DcmDsp{name}CommonAuthorizationRef"),
                auth_ref,
            ),
            &parameter,
        )
    })
    .collect();
    let routine = config(
        "SampleRoutine",
        &routine,
        &fields(
            &routine,
            &[
                ("DcmDspRoutineIdentifier", "INTEGER", "513"),
                ("DcmDspRoutineUsed", "BOOLEAN", "true"),
                ("DcmDspRoutineUsePort", "BOOLEAN", "true"),
            ],
        ),
        "",
        &operations,
    );
    let dtc: String = [
        "DcmDspClearDTC",
        "DcmDspReadDTCInformation",
        "DcmDspControlDTCSetting",
    ]
    .into_iter()
    .map(|name| config(name, &format!("{DSP}/{name}"), "", "", ""))
    .collect();
    append(
        sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "Dsp",
        "</SUB-CONTAINERS>",
        &(common + &routine + &dtc),
    );
    parameter(sources, "General", "DcmDevErrorDetect", "true");
}

fn argument(name: &str, kind: &str, direction: &str) -> String {
    format!(
        r#"<ARGUMENT-DATA-PROTOTYPE><SHORT-NAME>{name}</SHORT-NAME><TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/Types/{kind}</TYPE-TREF><DIRECTION>{direction}</DIRECTION><SERVER-ARGUMENT-IMPL-POLICY>USE-ARGUMENT-TYPE</SERVER-ARGUMENT-IMPL-POLICY></ARGUMENT-DATA-PROTOTYPE>"#
    )
}

pub(super) fn array_type(name: &str, length: u8) -> String {
    format!(
        r#"<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>ARRAY</CATEGORY><SUB-ELEMENTS><IMPLEMENTATION-DATA-TYPE-ELEMENT><SHORT-NAME>Byte</SHORT-NAME><CATEGORY>TYPE_REFERENCE</CATEGORY><ARRAY-SIZE>{length}</ARRAY-SIZE><ARRAY-SIZE-SEMANTICS>FIXED-SIZE</ARRAY-SIZE-SEMANTICS><SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint8</IMPLEMENTATION-DATA-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS></IMPLEMENTATION-DATA-TYPE-ELEMENT></SUB-ELEMENTS></IMPLEMENTATION-DATA-TYPE>"#
    )
}

fn service_types() -> String {
    let arrays: String = [
        ("Dcm_SeedArray_LevelOneType", 4),
        ("Dcm_KeyArray_LevelOneType", 4),
        ("Dcm_StartDataIn_SampleRoutine_BytesType", 2),
        ("Dcm_RequestDataOut_SampleRoutine_BytesType", 2),
    ]
    .into_iter()
    .map(|(name, length)| array_type(name, length))
    .collect();
    let primitives: String = ["Dcm_OpStatusType", "Dcm_NegativeResponseCodeType"].into_iter().map(|name| format!(
        r#"<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>VALUE</CATEGORY><SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">/Types/Base_uint8</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS><TYPE-EMITTER>Rte_Dcm_Type.h</TYPE-EMITTER></IMPLEMENTATION-DATA-TYPE>"#
    )).collect();
    arrays + &primitives
}

fn operation(name: &str, interface: &str, args: &str) -> String {
    let mut e = format!(
        r#"<POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/Types/{interface}/E_NOT_OK</POSSIBLE-ERROR-REF>"#
    );
    if name == "CompareKey" {
        write!(e, r#"<POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/Types/{interface}/DCM_E_COMPARE_KEY_FAILED</POSSIBLE-ERROR-REF>"#).unwrap();
    }
    format!(
        "<CLIENT-SERVER-OPERATION><SHORT-NAME>{name}</SHORT-NAME><ARGUMENTS>{args}</ARGUMENTS><POSSIBLE-ERROR-REFS>{e}</POSSIBLE-ERROR-REFS></CLIENT-SERVER-OPERATION>"
    )
}

fn add_bindings(sources: &mut [InputSource]) {
    let err = argument("ErrorCode", "Dcm_NegativeResponseCodeType", "OUT");
    let status = argument("OpStatus", "Dcm_OpStatusType", "IN");
    let write = "DataServices_ApplicationValue";
    let groups = [
        (
            write,
            "ApplicationValue",
            vec![(
                "WriteData",
                argument("Data", "Dcm_DataElement_ApplicationValueType", "IN") + &err,
            )],
        ),
        (
            "SecurityAccess_LevelOne",
            "LevelOne",
            vec![
                (
                    "GetSeed",
                    status.clone() + &argument("Seed", "Dcm_SeedArray_LevelOneType", "OUT") + &err,
                ),
                (
                    "CompareKey",
                    argument("Key", "Dcm_KeyArray_LevelOneType", "IN") + &status + &err,
                ),
            ],
        ),
        (
            "RoutineServices_SampleRoutine",
            "SampleRoutine",
            vec![
                (
                    "Start",
                    argument(
                        "DataIn_Bytes",
                        "Dcm_StartDataIn_SampleRoutine_BytesType",
                        "IN",
                    ) + &status
                        + &err,
                ),
                ("Stop", status.clone() + &err),
                (
                    "RequestResults",
                    status
                        + &argument(
                            "DataOut_Bytes",
                            "Dcm_RequestDataOut_SampleRoutine_BytesType",
                            "OUT",
                        )
                        + &err,
                ),
            ],
        ),
    ];
    let mut types = service_types();
    let mut server_runnables = String::new();
    let mut client_runnables = String::new();
    let mut server_events = String::new();
    let mut mappings = String::new();
    let mut connectors = String::new();
    for (interface, port, operations) in groups {
        let mut specs = String::new();
        let mut clients = String::new();
        let mut declarations = String::new();
        for (name, args) in operations {
            let op = format!("/Types/{interface}/{name}");
            declarations.push_str(&operation(name, interface, &args));
            write!(specs, r#"<SERVER-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op}</OPERATION-REF><QUEUE-LENGTH>1</QUEUE-LENGTH></SERVER-COM-SPEC>"#).unwrap();
            write!(clients, r#"<CLIENT-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op}</OPERATION-REF></CLIENT-COM-SPEC>"#).unwrap();
            write!(client_runnables, r#"<RUNNABLE-ENTITY><SHORT-NAME>Dcm{name}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><SERVER-CALL-POINTS><SYNCHRONOUS-SERVER-CALL-POINT><SHORT-NAME>Call{name}</SHORT-NAME><OPERATION-IREF><CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Services/DcmService/{interface}</CONTEXT-R-PORT-REF><TARGET-REQUIRED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op}</TARGET-REQUIRED-OPERATION-REF></OPERATION-IREF></SYNCHRONOUS-SERVER-CALL-POINT></SERVER-CALL-POINTS><SYMBOL>DcmService_{name}</SYMBOL></RUNNABLE-ENTITY>"#).unwrap();
            write!(server_runnables, r#"<RUNNABLE-ENTITY><SHORT-NAME>Server{name}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><SYMBOL>Ingress_{name}</SYMBOL></RUNNABLE-ENTITY>"#).unwrap();
            let event = format!("/Application/Ingress/Behavior/Invoke{name}");
            write!(server_events, r#"<OPERATION-INVOKED-EVENT><SHORT-NAME>Invoke{name}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/Application/Ingress/Behavior/Server{name}</START-ON-EVENT-REF><OPERATION-IREF><CONTEXT-P-PORT-REF DEST="P-PORT-PROTOTYPE">/Application/Ingress/{port}</CONTEXT-P-PORT-REF><TARGET-PROVIDED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op}</TARGET-PROVIDED-OPERATION-REF></OPERATION-IREF></OPERATION-INVOKED-EVENT>"#).unwrap();
            write!(mappings, r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>Invoke{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="OPERATION-INVOKED-EVENT">{event}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#).unwrap();
        }
        if interface == write {
            append(
                sources,
                "types.arxml",
                "CLIENT-SERVER-INTERFACE",
                interface,
                "</OPERATIONS>",
                &declarations,
            );
            append(
                sources,
                "services.arxml",
                "R-PORT-PROTOTYPE",
                interface,
                "</REQUIRED-COM-SPECS>",
                &clients,
            );
            append(
                sources,
                "ingress.arxml",
                "P-PORT-PROTOTYPE",
                port,
                "</PROVIDED-COM-SPECS>",
                &specs,
            );
        } else {
            let bad_key = if port == "LevelOne" {
                "<APPLICATION-ERROR><SHORT-NAME>DCM_E_COMPARE_KEY_FAILED</SHORT-NAME><ERROR-CODE>11</ERROR-CODE></APPLICATION-ERROR>"
            } else {
                ""
            };
            write!(types, r#"<CLIENT-SERVER-INTERFACE><SHORT-NAME>{interface}</SHORT-NAME><IS-SERVICE>true</IS-SERVICE><SERVICE-KIND>DIAGNOSTIC-COMMUNICATION-MANAGER</SERVICE-KIND><OPERATIONS>{declarations}</OPERATIONS><POSSIBLE-ERRORS><APPLICATION-ERROR><SHORT-NAME>E_NOT_OK</SHORT-NAME><ERROR-CODE>1</ERROR-CODE></APPLICATION-ERROR>{bad_key}</POSSIBLE-ERRORS></CLIENT-SERVER-INTERFACE>"#).unwrap();
            append(
                sources,
                "services.arxml",
                "SERVICE-SW-COMPONENT-TYPE",
                "DcmService",
                "</PORTS>",
                &format!(
                    r#"<R-PORT-PROTOTYPE><SHORT-NAME>{interface}</SHORT-NAME><REQUIRED-COM-SPECS>{clients}</REQUIRED-COM-SPECS><REQUIRED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/Types/{interface}</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>"#
                ),
            );
            append(
                sources,
                "ingress.arxml",
                "APPLICATION-SW-COMPONENT-TYPE",
                "Ingress",
                "</PORTS>",
                &format!(
                    r#"<P-PORT-PROTOTYPE><SHORT-NAME>{port}</SHORT-NAME><PROVIDED-COM-SPECS>{specs}</PROVIDED-COM-SPECS><PROVIDED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/Types/{interface}</PROVIDED-INTERFACE-TREF></P-PORT-PROTOTYPE>"#
                ),
            );
            write!(connectors, r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>Dcm{port}</SHORT-NAME><PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/IngressInstance</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">/Application/Ingress/{port}</TARGET-P-PORT-REF></PROVIDER-IREF><REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/DcmService</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Services/DcmService/{interface}</TARGET-R-PORT-REF></REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR>"#).unwrap();
        }
    }
    append(
        sources,
        "types.arxml",
        "AR-PACKAGE",
        "Types",
        "</ELEMENTS>",
        &types,
    );
    let dcm = subtree(
        sources,
        "services.arxml",
        "SERVICE-SW-COMPONENT-TYPE",
        "DcmService",
    );
    let at = dcm.find("</RUNNABLES>").unwrap();
    change(
        sources,
        "services.arxml",
        &dcm,
        &format!("{}{client_runnables}{}", &dcm[..at], &dcm[at..]),
    );
    append(
        sources,
        "ingress.arxml",
        "APPLICATION-SW-COMPONENT-TYPE",
        "Ingress",
        "</RUNNABLES>",
        &server_runnables,
    );
    append(
        sources,
        "ingress.arxml",
        "APPLICATION-SW-COMPONENT-TYPE",
        "Ingress",
        "</EVENTS>",
        &server_events,
    );
    append(
        sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "Ingress",
        "</SUB-CONTAINERS>",
        &mappings,
    );
    change(
        sources,
        "composition.arxml",
        "</CONNECTORS>",
        &format!("{connectors}</CONNECTORS>"),
    );
}

fn add_second_did(sources: &mut [InputSource]) {
    fn duplicate(
        sources: &mut [InputSource],
        file: &str,
        tag: &str,
        name: &str,
        edits: &[(&str, &str)],
    ) {
        let base = subtree(sources, file, tag, name);
        let second = edits
            .iter()
            .fold(base.clone(), |xml, (from, to)| xml.replace(from, to));
        assert_ne!(base, second);
        change(sources, file, &base, &format!("{base}{second}"));
    }
    duplicate(
        sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "ApplicationDid",
        &[
            ("ApplicationDid", "SecondaryDid"),
            ("ApplicationValue", "SecondaryValue"),
            ("4660", "4661"),
        ],
    );
    duplicate(
        sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "ApplicationDidInfo",
        &[("ApplicationDidInfo", "SecondaryDidInfo")],
    );
    duplicate(
        sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "ApplicationValue",
        &[
            ("ApplicationValue", "SecondaryValue"),
            ("SecondaryValueInfo", "ApplicationValueInfo"),
            ("<VALUE>4</VALUE>", "<VALUE>2</VALUE>"),
        ],
    );
    duplicate(
        sources,
        "types.arxml",
        "IMPLEMENTATION-DATA-TYPE",
        "Dcm_DataElement_ApplicationValueType",
        &[
            ("ApplicationValue", "SecondaryValue"),
            ("<ARRAY-SIZE>4</ARRAY-SIZE>", "<ARRAY-SIZE>2</ARRAY-SIZE>"),
        ],
    );
    duplicate(
        sources,
        "types.arxml",
        "CLIENT-SERVER-INTERFACE",
        "DataServices_ApplicationValue",
        &[("ApplicationValue", "SecondaryValue")],
    );
    duplicate(
        sources,
        "services.arxml",
        "R-PORT-PROTOTYPE",
        "DataServices_ApplicationValue",
        &[("ApplicationValue", "SecondaryValue")],
    );
    duplicate(
        sources,
        "ingress.arxml",
        "P-PORT-PROTOTYPE",
        "ApplicationValue",
        &[("ApplicationValue", "SecondaryValue")],
    );
    for op in ["ReadData", "WriteData"] {
        let client = format!("Dcm{op}");
        let client_symbol = format!("DcmService_{op}");
        let server = format!("Server{op}");
        let server_symbol = format!("Ingress_{op}");
        let event = format!("Invoke{op}");
        duplicate(
            sources,
            "services.arxml",
            "RUNNABLE-ENTITY",
            &client,
            &[
                ("ApplicationValue", "SecondaryValue"),
                (&client, &format!("{client}Secondary")),
                (&client_symbol, &format!("{client_symbol}Secondary")),
            ],
        );
        duplicate(
            sources,
            "ingress.arxml",
            "RUNNABLE-ENTITY",
            &server,
            &[
                (&server, &format!("{server}Secondary")),
                (&server_symbol, &format!("{server_symbol}Secondary")),
            ],
        );
        duplicate(
            sources,
            "ingress.arxml",
            "OPERATION-INVOKED-EVENT",
            &event,
            &[
                ("ApplicationValue", "SecondaryValue"),
                (&server, &format!("{server}Secondary")),
                (&event, &format!("{event}Secondary")),
            ],
        );
        let mapping = if op == "ReadData" {
            "ReadApplicationValue"
        } else {
            &event
        };
        duplicate(
            sources,
            "ecuc.arxml",
            "ECUC-CONTAINER-VALUE",
            mapping,
            &[
                (
                    &format!(">/Application/Ingress/Behavior/{event}<"),
                    &format!(">/Application/Ingress/Behavior/{event}Secondary<"),
                ),
                (
                    &format!("<SHORT-NAME>{mapping}<"),
                    &format!("<SHORT-NAME>{mapping}Secondary<"),
                ),
            ],
        );
    }
    duplicate(
        sources,
        "composition.arxml",
        "ASSEMBLY-SW-CONNECTOR",
        "Diagnostic",
        &[
            ("ApplicationValue", "SecondaryValue"),
            (
                "<SHORT-NAME>Diagnostic<",
                "<SHORT-NAME>DiagnosticSecondary<",
            ),
        ],
    );
}

pub(crate) fn sources() -> Vec<InputSource> {
    with_dcm(super::dem::sources())
}

fn with_dcm(mut sources: Vec<InputSource>) -> Vec<InputSource> {
    ecu_config(&mut sources);
    add_bindings(&mut sources);
    add_second_did(&mut sources);
    sources
}

pub(crate) fn application() -> autosar_config_core::ApplicationSource {
    autosar_config_core::ApplicationSource {
        component_instance: "/Application/Pipeline/IngressInstance".into(),
        path: std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/bsw-contracts/uds_application.c"),
    }
}

pub(crate) fn deadline_sources(first: &str) -> Vec<InputSource> {
    let mut sources = sources();
    change(
        &mut sources,
        "ingress.arxml",
        "<ALIVE-TIMEOUT>0.03",
        "<ALIVE-TIMEOUT>0.25",
    );
    change(
        &mut sources,
        "extract.arxml",
        "<TIMEOUT>0.03",
        "<TIMEOUT>0.25",
    );
    change(
        &mut sources,
        "extract.arxml",
        "<FIRST-TIMEOUT>0",
        &format!("<FIRST-TIMEOUT>{first}"),
    );
    parameter(&mut sources, "RxValue", "ComTimeout", "0.25");
    parameter(&mut sources, "RxValue", "ComFirstTimeout", first);
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "RxValue")
                && node.children().any(|child| {
                    child
                        .text()
                        .is_some_and(|text| text.ends_with("/ComSignal"))
                })
        },
        |xml| {
            xml.replace(
                "</REFERENCE-VALUES>",
                &format!(
                    "{}</REFERENCE-VALUES>",
                    reference(
                        "Com/ComConfig/ComSignal",
                        "AutraComTimeoutEventRef",
                        "Dem/Config/ShutdownMonitor"
                    )
                ),
            )
        },
    );
    sources
}

pub(crate) fn snapshot_records(sources: Vec<InputSource>, threshold: &str) -> Vec<InputSource> {
    let mut sources = with_snapshot(sources, threshold);
    xml_edit(
        &mut sources,
        "services.arxml",
        |node| named(node, "IMPLEMENTATION-DATA-TYPE", "Dem_MaxDataValueType"),
        |xml| xml.replace("<ARRAY-SIZE>1</ARRAY-SIZE>", "<ARRAY-SIZE>8</ARRAY-SIZE>"),
    );
    sources
}

// Keep the Dcm readers but omit optional RTE ports whose array type fixes the frame width.
pub(crate) fn editable_snapshot() -> Vec<InputSource> {
    with_snapshot(with_dcm(super::dem::without_services()), "1")
}

fn with_snapshot(mut sources: Vec<InputSource>, threshold: &str) -> Vec<InputSource> {
    let sub = format!("{SERVICE}/DcmDsdSubService");
    append(
        &mut sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "Sid19",
        "</SUB-CONTAINERS>",
        &config(
            "Sub4",
            &sub,
            &fields(
                &sub,
                &[
                    ("DcmDsdSubServiceId", "INTEGER", "4"),
                    ("DcmDsdSubServiceUsed", "BOOLEAN", "true"),
                ],
            ),
            "",
            "",
        ),
    );
    let element = "Dem/DemGeneral/DemDataElementClass/DemExternalCSDataElementClass";
    let did = "Dem/DemGeneral/DemDidClass";
    let frame = "Dem/DemGeneral/DemFreezeFrameClass";
    let record = "Dem/DemGeneral/DemFreezeFrameRecordClass";
    let list = "Dem/DemGeneral/DemFreezeFrameRecNumClass";
    let data = config(
        "Environment",
        element,
        &fields(
            element,
            &[
                ("DemDataElementArraySize", "INTEGER", "4"),
                ("DemDataElementDataType", "ENUMERATION", "UINT8_N"),
                ("DemDataElementProvideMonitorData", "BOOLEAN", "false"),
                ("DemDataElementUsePort", "BOOLEAN", "false"),
            ],
        ),
        "",
        "",
    );
    let data=data.replace("</PARAMETER-VALUES>",&format!(r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FUNCTION-NAME-DEF">/AUTOSAR/EcucDefs/{element}/DemDataElementReadFnc</DEFINITION-REF><VALUE>DcmService_ReadData</VALUE></ECUC-TEXTUAL-PARAM-VALUE></PARAMETER-VALUES>"#));
    let definitions = [
        data,
        config(
            "ValueDid",
            did,
            &field(did, "DemDidIdentifier", "INTEGER", "4660"),
            &reference(did, "DemDidDataElementClassRef", "Dem/General/Environment"),
            "",
        ),
        config(
            "Frame",
            frame,
            "",
            &reference(frame, "DemDidClassRef", "Dem/General/ValueDid"),
            "",
        ),
        config(
            "Record",
            record,
            &fields(
                record,
                &[
                    ("DemFreezeFrameRecordNumber", "INTEGER", "3"),
                    (
                        "DemFreezeFrameRecordTrigger",
                        "ENUMERATION",
                        "DEM_TRIGGER_ON_CONFIRMED",
                    ),
                    (
                        "DemFreezeFrameRecordUpdate",
                        "ENUMERATION",
                        "DEM_UPDATE_RECORD_NO",
                    ),
                ],
            ),
            "",
            "",
        ),
        config(
            "Numbers",
            list,
            "",
            &reference(list, "DemFreezeFrameRecordClassRef", "Dem/General/Record"),
            "",
        ),
    ]
    .concat();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |n| {
            named(n, "ECUC-CONTAINER-VALUE", "General")
                && n.children()
                    .any(|c| c.text() == Some("/AUTOSAR/EcucDefs/Dem/DemGeneral"))
        },
        |xml| {
            let pos = xml.rfind("</SUB-CONTAINERS>").unwrap();
            format!("{}{definitions}{}", &xml[..pos], &xml[pos..])
        },
    );
    parameter(
        &mut sources,
        "General",
        "DemAgingRequiresNotFailedCycle",
        "true",
    );
    let attrs = "Dem/DemConfigSet/DemDTCAttributes";
    let a = config(
        "SnapshotAttributes",
        attrs,
        &fields(
            attrs,
            &[
                ("DemDTCPriority", "INTEGER", "1"),
                ("DemAgingCycleCounterThreshold", "INTEGER", threshold),
            ],
        ),
        &[
            reference(
                attrs,
                "DemMemoryDestinationRef",
                "Dem/General/MemorySet/Primary",
            )
            .replace("ECUC-REFERENCE-DEF", "ECUC-CHOICE-REFERENCE-DEF"),
            reference(attrs, "DemAgingCycleRef", "Dem/General/OperationCycle"),
            reference(attrs, "DemFreezeFrameClassRef", "Dem/General/Frame"),
            reference(attrs, "DemFreezeFrameRecNumClassRef", "Dem/General/Numbers"),
        ]
        .concat(),
        "",
    );
    let old = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Immediate");
    change(
        &mut sources,
        "ecuc.arxml",
        &old,
        &format!(
            "{a}{}",
            old.replace("Dem/Config/Attributes", "Dem/Config/SnapshotAttributes")
        ),
    );
    parameter(
        &mut sources,
        "General",
        "DemAgingRequiresTestedCycle",
        "true",
    );
    parameter(&mut sources, "Redundant", "NvMNvBlockLength", "33");
    parameter(
        &mut sources,
        "Redundant",
        "AutraNvMRomDefaultHex",
        &"00".repeat(33),
    );
    sources
}

pub(crate) fn control_sources() -> Vec<InputSource> {
    let mut s = super::nm::attach(sources(), 1, 1, false, false);
    let tag = "ECUC-CONTAINER-VALUE";
    let file = "ecuc.arxml";
    let children = "</SUB-CONTAINERS>";
    let params = "</PARAMETER-VALUES>";
    let sub = format!("{SERVICE}/DcmDsdSubService");
    let make_sub = |sid: u8, id: u8| {
        let access = match (sid, id) {
            (40, 1) => reference(&sub, "DcmDsdSubServiceSecurityLevelRef", SECURITY),
            (40, 2) => reference(
                &sub,
                "DcmDsdSubServiceSessionLevelRef",
                "Dcm/Config/Dsp/Sessions/DCM_DEFAULT_SESSION",
            ),
            _ => String::new(),
        };
        config(
            &format!("Control{id}"),
            &sub,
            &fields(
                &sub,
                &[
                    ("DcmDsdSubServiceId", "INTEGER", &id.to_string()),
                    ("DcmDsdSubServiceUsed", "BOOLEAN", "true"),
                ],
            ),
            &access,
            "",
        )
    };
    append(
        &mut s,
        file,
        tag,
        "SessionControl",
        children,
        &make_sub(16, 2),
    );
    for (id, subs) in [(17, &[1, 3][..]), (40, &[0, 1, 2, 3][..])] {
        let rights = if id == 40 {
            reference(SERVICE, "DcmDsdSidTabSessionLevelRef", EXTENDED)
        } else {
            String::new()
        };
        let row = config(
            &format!("Sid{id:02X}"),
            SERVICE,
            &fields(
                SERVICE,
                &[
                    ("DcmDsdSidTabServiceId", "INTEGER", &id.to_string()),
                    ("DcmDsdServiceUsed", "BOOLEAN", "true"),
                    ("DcmDsdSidTabSubfuncAvail", "BOOLEAN", "true"),
                ],
            ),
            &rights,
            &subs
                .iter()
                .copied()
                .map(|sub| make_sub(id, sub))
                .collect::<String>(),
        );
        append(&mut s, file, tag, "Services", children, &row);
    }
    let session = subtree(&s, file, tag, "DCM_EXTENDED_DIAGNOSTIC_SESSION")
        .replace("DCM_EXTENDED_DIAGNOSTIC_SESSION", "DCM_PROGRAMMING_SESSION")
        .replace("<VALUE>3</VALUE>", "<VALUE>2</VALUE>")
        .replace("DCM_NO_BOOT", "DCM_OEM_BOOT");
    append(&mut s, file, tag, "Sessions", children, &session);
    let main = "Dcm/DcmConfigSet/DcmDsl/DcmDslProtocol/DcmDslProtocolRow/DcmDslConnection/DcmDslMainConnection";
    append(
        &mut s,
        file,
        tag,
        "Physical",
        params,
        &field(main, "DcmDslProtocolRxTesterSourceAddr", "INTEGER", "241"),
    );
    let reset = format!("{DSP}/DcmDspEcuReset");
    let row = format!("{reset}/DcmDspEcuResetRow");
    let rows = [("1", "AFTER_RESET"), ("3", "BEFORE_RESET")]
        .map(|(id, timing)| {
            config(
                &format!("Reset{id}"),
                &row,
                &fields(
                    &row,
                    &[
                        ("DcmDspEcuResetId", "INTEGER", id),
                        ("DcmResponseToEcuReset", "ENUMERATION", timing),
                    ],
                ),
                "",
                "",
            )
        })
        .concat();
    append(
        &mut s,
        file,
        tag,
        "Dsp",
        children,
        &config("Reset", &reset, "", "", &rows),
    );
    parameter(&mut s, "Features", "NmComControlEnabled", "true");
    let control = format!("{DSP}/DcmDspComControl");
    let rows = ["All", "Specific"]
        .map(|kind| {
            let row = format!("{control}/DcmDspComControl{kind}Channel");
            let mut params = field(
                &row,
                &format!("DcmDspComControl{kind}ChannelUsed"),
                "BOOLEAN",
                "true",
            );
            if kind == "Specific" {
                params += &field(&row, "DcmDspSubnetNumber", "INTEGER", "2");
            }
            config(
                kind,
                &row,
                &params,
                &reference(
                    &row,
                    &format!("DcmDsp{kind}ComMChannelRef"),
                    "ComM/Config/Host",
                ),
                "",
            )
        })
        .concat();
    append(
        &mut s,
        file,
        tag,
        "Dsp",
        children,
        &config("Control", &control, "", "", &rows),
    );
    parameter(&mut s, "General", "ComSupportedIPduGroups", "2");
    let rx = subtree(&s, file, tag, "RxGroup");
    let tx = rx
        .replace("RxGroup", "TxGroup")
        .replace("<VALUE>0</VALUE>", "<VALUE>1</VALUE>");
    change(&mut s, file, &rx, &format!("{rx}{tx}"));
    xml_edit(
        &mut s,
        file,
        |n| {
            named(n, tag, "TxValuePdu")
                && n.children()
                    .any(|c| c.text().is_some_and(|t| t.ends_with("/ComIPdu")))
        },
        |xml| {
            xml.replace(
                "</REFERENCE-VALUES>",
                &format!(
                    "{}</REFERENCE-VALUES>",
                    reference(
                        "Com/ComConfig/ComIPdu",
                        "ComIPduGroupRef",
                        "Com/Config/TxGroup"
                    )
                ),
            )
        },
    );
    for flag in ["BswMDcmEnabled", "BswMNmEnabled"] {
        parameter(&mut s, "General", flag, "true");
    }
    let port = subtree(&s, file, tag, "CurrentMode")
        .replace("CurrentMode", "DiagnosticMode")
        .replace("BswMComMIndication", "BswMDcmComModeRequest")
        .replace("BswMComMChannelRef", "BswMDcmComMChannelRef")
        .replace("COMM_NO_COMMUNICATION", "DCM_ENABLE_RX_TX_NORM_NM");
    append(&mut s, file, tag, "Arbitration", children, &port);
    parameter(&mut s, "Global", "CanNmComControlEnabled", "true");
    s
}
