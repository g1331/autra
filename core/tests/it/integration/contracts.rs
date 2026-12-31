//! Component, port and service contracts derived from the sources.
use super::*;
use autosar_config_core::integration::InputSource;
use std::path::Path;

#[test]
fn explicit_bsw_mapping_keeps_one_runtime_producer_and_application_servers() {
    let sources = mapped_operation_inputs();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let composition = plan.description().composition.as_ref().unwrap();
    let process = composition
        .components
        .iter()
        .find(|component| component.component == "/Application/Process")
        .unwrap();
    let runnable = process
        .runnables
        .iter()
        .find(|runnable| runnable.path.ends_with("/ServerPing"))
        .unwrap();
    let target = runnable.bsw_target.as_ref().unwrap();
    assert_eq!(target.contract.symbol, "Can_MainFunction_Wakeup");
    assert_eq!(
        target.contract.definition_owner,
        "runtime/mcal/Can/src/Can.c"
    );
    assert_eq!(
        plan.description()
            .symbols
            .iter()
            .filter(|symbol| symbol.symbol == "Can_MainFunction_Wakeup")
            .count(),
        1
    );
    assert!(
        plan.description()
            .symbols
            .iter()
            .any(|symbol| symbol.symbol == "Process_Transform"
                && symbol.definition_owner == "application/Process.c")
    );
    let files = prepared_pipeline_files(&plan);
    let text = |name: &str| {
        String::from_utf8(
            files
                .iter()
                .find(|(path, _)| path == name)
                .unwrap()
                .1
                .clone(),
        )
        .unwrap()
    };
    let rte = text("generated/src/Rte.c");
    assert!(rte.contains("Can_MainFunction_Wakeup();"));
    let implementation = text("generated/descriptions/Host_Implementation.arxml");
    let document = roxmltree::Document::parse(&implementation).unwrap();
    let mapping = document
        .descendants()
        .find(|node| named(*node, "SWC-BSW-MAPPING", "ServiceMapping_Process_0"))
        .unwrap();
    for reference in mapping.descendants().filter(|node| {
        node.is_element()
            && matches!(
                node.tag_name().name(),
                "BSW-BEHAVIOR-REF" | "BSW-ENTITY-REF"
            )
    }) {
        let target = reference.text().unwrap();
        let matches = document
            .descendants()
            .filter(|node| node.has_tag_name(reference.attribute("DEST").unwrap()))
            .filter(|node| {
                let names = node
                    .ancestors()
                    .filter_map(|parent| {
                        parent
                            .children()
                            .find(|child| child.has_tag_name("SHORT-NAME"))
                            .and_then(|child| child.text())
                    })
                    .collect::<Vec<_>>();
                format!("/{}", names.into_iter().rev().collect::<Vec<_>>().join("/")) == target
            })
            .count();
        assert_eq!(matches, 1, "{target}");
    }
    assert!(!text("generated/include/Rte_Process.h").contains("Can_MainFunction_Wakeup("));
    assert!(!text("generated/include/Rte_Process.h").contains("RTE_RUNNABLE_ServerPing"));
    assert!(!text("generated/templates/Process.c").contains("Can_MainFunction_Wakeup("));
    assert!(
        normal_validation(&sources).diagnostics.is_empty(),
        "{:?}",
        normal_validation(&sources).diagnostics
    );
}

#[test]
fn mapped_bsw_memory_methods_compare_attributes_and_owners_are_unique() {
    let mut sources = mapped_operation_inputs();
    change(
        &mut sources,
        "types.arxml",
        "</ELEMENTS>",
        "<SW-ADDR-METHOD><SHORT-NAME>AppCode</SHORT-NAME><CATEGORY>CODE</CATEGORY><SECTION-TYPE>CODE</SECTION-TYPE></SW-ADDR-METHOD><SW-ADDR-METHOD><SHORT-NAME>BswCode</SHORT-NAME><CATEGORY>CODE</CATEGORY><SECTION-TYPE>CODE</SECTION-TYPE></SW-ADDR-METHOD></ELEMENTS>",
    );
    xml_edit(
        &mut sources,
        "process.arxml",
        |node| named(node, "RUNNABLE-ENTITY", "ServerPing"),
        |text| {
            text.replace("<CAN-BE-INVOKED-CONCURRENTLY>", "<SW-ADDR-METHOD-REF DEST=\"SW-ADDR-METHOD\">/Types/AppCode</SW-ADDR-METHOD-REF><CAN-BE-INVOKED-CONCURRENTLY>")
        },
    );
    xml_edit(
        &mut sources,
        "bsw.arxml",
        |node| {
            named(
                node,
                "BSW-SCHEDULABLE-ENTITY",
                "Can_MainFunction_Wakeup_Entity",
            )
        },
        |text| {
            text.replace("<IMPLEMENTED-ENTRY-REF", "<SW-ADDR-METHOD-REF DEST=\"SW-ADDR-METHOD\">/Types/BswCode</SW-ADDR-METHOD-REF><IMPLEMENTED-ENTRY-REF")
        },
    );
    build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "SW-ADDR-METHOD", "BswCode"),
        |text| text.replace("<CATEGORY>CODE", "<CATEGORY>OTHER"),
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "BSW_EXECUTION_CONFLICT"
                && issue.object.as_deref() == Some("/Application/DevicePollingMapping")),
        "{issues:?}"
    );

    let mut sources = mapped_operation_inputs();
    xml_edit(
        &mut sources,
        "bsw.arxml",
        |node| named(node, "BSW-IMPLEMENTATION", "Can_Implementation"),
        |text| {
            format!(
                "{text}{}",
                text.replace(
                    "<SHORT-NAME>Can_Implementation",
                    "<SHORT-NAME>OtherCanImplementation"
                )
            )
        },
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "SYMBOL_PRODUCER_DUPLICATE"
                && issue.object.as_deref() == Some("/AUTOSAR_Can/Can")),
        "{issues:?}"
    );
    let mut sources = mapped_operation_inputs();
    xml_edit(
        &mut sources,
        "bsw.arxml",
        |node| named(node, "BSW-MODULE-DESCRIPTION", "Can"),
        |text| {
            text.replace("</ENTITYS>", "<BSW-CALLED-ENTITY><SHORT-NAME>WrongKind</SHORT-NAME><IMPLEMENTED-ENTRY-REF DEST=\"BSW-MODULE-ENTRY\">/AUTOSAR_Can/BswModuleEntrys/Can_MainFunction_Wakeup</IMPLEMENTED-ENTRY-REF></BSW-CALLED-ENTITY></ENTITYS>")
        },
    );
    change(
        &mut sources,
        "process.arxml",
        "<BSW-ENTITY-REF DEST=\"BSW-SCHEDULABLE-ENTITY\">/AUTOSAR_Can/Can/Behavior/Can_MainFunction_Wakeup_Entity",
        "<BSW-ENTITY-REF DEST=\"BSW-CALLED-ENTITY\">/AUTOSAR_Can/Can/Behavior/WrongKind",
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "BSW_EXECUTION_CONFLICT"
                && issue.object.as_deref() == Some("/Application/DevicePollingMapping")),
        "{issues:?}"
    );
}

#[test]
fn bsw_role_parameters_use_the_selected_entry_names_and_native_aliases() {
    let plan =
        build(&mapped_counter_operation_inputs()).unwrap_or_else(|issues| panic!("{issues:?}"));
    let client = plan
        .description()
        .symbols
        .iter()
        .find(|symbol| symbol.symbol == "Rte_Call_Observe_ResultService_Ping")
        .unwrap();
    assert_eq!(
        client
            .arguments
            .iter()
            .map(|argument| argument.name.as_str())
            .collect::<Vec<_>>(),
        ["CounterID", "Value"]
    );
    assert_eq!(
        client
            .arguments
            .iter()
            .map(|argument| argument.native_type.as_str())
            .collect::<Vec<_>>(),
        ["uint32", "uint64 *"]
    );
    let files = prepared_pipeline_files(&plan);
    let rte = String::from_utf8(
        files
            .iter()
            .find(|(path, _)| path == "generated/src/Rte.c")
            .unwrap()
            .1
            .clone(),
    )
    .unwrap();
    assert!(rte.contains("return GetCounterValue(CounterID, Value);"));
    assert!(
        !plan
            .description()
            .symbols
            .iter()
            .any(|symbol| symbol.symbol == "GetCounterValue"
                && symbol.definition_owner.starts_with("application/"))
    );
    let mut sources = mapped_counter_operation_inputs();
    change(
        &mut sources,
        "counter-binding.arxml",
        "<SHORT-NAME>Value</SHORT-NAME>",
        "<SHORT-NAME>E_OK</SHORT-NAME>",
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "CONTRACT_NAME_COLLISION"
                && issue.object.as_deref() == Some("/Types/ScalarService/Ping")),
        "{issues:?}"
    );
}

#[test]
fn bsw_mapping_rejects_unselected_behavior_in_the_same_module() {
    // Verifies: TPS_SWCT_01408
    let sources = unselected_bsw_behavior_inputs();
    let issues = build(&sources).err().expect("unselected behavior rejected");
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "BSW_MAPPING_INVALID"
                && issue.object.as_deref() == Some("/Application/DevicePollingMapping")),
        "{issues:?}"
    );
    let diagnostics = normal_validation(&sources).diagnostics;
    assert!(
        diagnostics
            .iter()
            .any(|issue| issue.code == "BSW_MAPPING_INVALID"
                && issue.path.as_deref() == Some("/Application/DevicePollingMapping")),
        "{diagnostics:?}"
    );
}

#[test]
fn bsw_mapping_rejects_module_identity_inconsistent_with_the_producer() {
    // Verifies: TPS_BSWMDT_04138, constr_4071
    let sources = renamed_bsw_module_inputs();
    let issues = build(&sources).err().expect("module identity rejected");
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "BSW_EXECUTION_CONFLICT"
                && issue.object.as_deref() == Some("/Application/DevicePollingMapping")),
        "{issues:?}"
    );
    let diagnostics = normal_validation(&sources).diagnostics;
    assert!(
        diagnostics
            .iter()
            .any(|issue| issue.code == "BSW_EXECUTION_CONFLICT"
                && issue.path.as_deref() == Some("/Application/DevicePollingMapping")),
        "{diagnostics:?}"
    );
}

#[test]
fn bsw_mapping_rejections_locate_mapping_signature_and_service_identity() {
    for (file, before, after, code, object) in [
        (
            "process.arxml",
            "/AUTOSAR_Can/Can/Behavior</BSW-BEHAVIOR-REF>",
            "/AUTOSAR_CanIf/CanIf/Behavior</BSW-BEHAVIOR-REF>",
            "BSW_MAPPING_INVALID",
            "/Application/DevicePollingMapping",
        ),
        (
            "process.arxml",
            "<SYMBOL>Can_MainFunction_Wakeup</SYMBOL>",
            "<SYMBOL>Process_Ping</SYMBOL>",
            "BSW_EXECUTION_CONFLICT",
            "/Application/DevicePollingMapping",
        ),
        (
            "process.arxml",
            "<SWC-BEHAVIOR-REF DEST=\"SWC-INTERNAL-BEHAVIOR\">/Application/Process/Behavior",
            "<SWC-BEHAVIOR-REF DEST=\"SWC-INTERNAL-BEHAVIOR\">/Application/Observe/Behavior",
            "BSW_MAPPING_INVALID",
            "/Application/DevicePollingMapping",
        ),
        (
            "process.arxml",
            "<PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE>",
            "<PROGRAMMING-LANGUAGE>JAVA</PROGRAMMING-LANGUAGE>",
            "BSW_MAPPING_INVALID",
            "/Application/DevicePollingMapping",
        ),
    ] {
        let mut sources = mapped_operation_inputs();
        change(&mut sources, file, before, after);
        let issues = build(&sources).err().unwrap();
        assert!(
            issues
                .iter()
                .any(|issue| issue.code == code && issue.object.as_deref() == Some(object)),
            "{issues:?}"
        );
        assert!(!normal_validation(&sources).diagnostics.is_empty());
    }
    let mut sources = mapped_operation_inputs();
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "CLIENT-SERVER-OPERATION", "Ping"),
        |_| {
            r#"<CLIENT-SERVER-OPERATION><SHORT-NAME>Ping</SHORT-NAME><ARGUMENTS><ARGUMENT-DATA-PROTOTYPE><SHORT-NAME>Input</SHORT-NAME><TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint32</TYPE-TREF><DIRECTION>IN</DIRECTION></ARGUMENT-DATA-PROTOTYPE></ARGUMENTS></CLIENT-SERVER-OPERATION>"#.into()
        },
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "BSW_SIGNATURE_CONFLICT"
                && issue.object.as_deref() == Some("/Application/Process/Behavior/InvokePing")),
        "{issues:?}"
    );
    for addition in [
        "<MINIMUM-START-INTERVAL>0.001</MINIMUM-START-INTERVAL>",
        "<SW-ADDR-METHOD-REF DEST=\"SW-ADDR-METHOD\">/Types/ApplicationCode</SW-ADDR-METHOD-REF>",
    ] {
        let mut sources = mapped_operation_inputs();
        change(
            &mut sources,
            "types.arxml",
            "</ELEMENTS>",
            "<SW-ADDR-METHOD><SHORT-NAME>ApplicationCode</SHORT-NAME><SECTION-TYPE>CODE</SECTION-TYPE></SW-ADDR-METHOD></ELEMENTS>",
        );
        xml_edit(
            &mut sources,
            "process.arxml",
            |node| named(node, "RUNNABLE-ENTITY", "ServerPing"),
            |text| {
                text.replace(
                    "<CAN-BE-INVOKED-CONCURRENTLY>false",
                    &format!("{addition}<CAN-BE-INVOKED-CONCURRENTLY>false"),
                )
            },
        );
        let issues = build(&sources).err().unwrap();
        assert!(
            issues
                .iter()
                .any(|issue| issue.code == "BSW_EXECUTION_CONFLICT"
                    && issue.object.as_deref() == Some("/Application/DevicePollingMapping")),
            "{issues:?}"
        );
    }
    let mut sources = pipeline_operation_inputs();
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "CLIENT-SERVER-INTERFACE", "ScalarService"),
        |text| text.replace("<IS-SERVICE>false", "<IS-SERVICE>true"),
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "SERVICE_CONNECTION_IDENTITY"
                && issue.object.as_deref() == Some("/Application/Pipeline/Scalar")),
        "{issues:?}"
    );
}

#[test]
fn changing_a_bsw_binding_refuses_old_preview_and_preserves_output() {
    let mut sources = mapped_operation_inputs();
    let original = build(&sources).unwrap().component_contract_files().unwrap();
    let scratch = Scratch::new();
    let output = scratch.0.join("contracts");
    let preview = original.preview(&output).unwrap();
    original
        .generate_previewed(&output, &preview.revision)
        .unwrap();
    for (before, after) in [
        (
            "Can_MainFunction_Wakeup_Entity</BSW-ENTITY-REF>",
            "Can_MainFunction_Read_Entity</BSW-ENTITY-REF>",
        ),
        (
            "<SYMBOL>Can_MainFunction_Wakeup</SYMBOL>",
            "<SYMBOL>Can_MainFunction_Read</SYMBOL>",
        ),
    ] {
        change(&mut sources, "process.arxml", before, after);
    }
    let changed = build(&sources).unwrap().component_contract_files().unwrap();
    assert!(
        changed
            .generate_previewed(&output, &preview.revision)
            .is_err()
    );
    for (path, bytes) in original.files() {
        assert_eq!(&std::fs::read(output.join(path)).unwrap(), bytes);
    }
}

#[test]
fn source_derived_composition_contract_is_deterministic_and_keeps_local_identity() {
    let sources = inputs();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let description = plan.description();
    let composition = description.composition.as_ref().unwrap();
    assert_eq!(description.profile, "singlecore-ecu-v1");
    assert_eq!(composition.components.len(), 5);
    assert_eq!(composition.connections.len(), 5);
    assert_eq!(composition.network_endpoints.len(), 2);
    assert_eq!(
        description
            .schedule
            .entities
            .iter()
            .filter(|entity| entity.application)
            .map(|entity| entity.symbol.as_str())
            .collect::<Vec<_>>(),
        ["Ingress_Periodic", "Process_Periodic", "Observe_Periodic"]
    );
    for component in &composition.components {
        assert_ne!(component.component, component.instance);
        assert!(component.rte_instance.starts_with("/Configuration/Rte/"));
        if component.component.ends_with("Process") || component.component.ends_with("Observe") {
            assert!(
                !composition
                    .network_endpoints
                    .iter()
                    .any(|endpoint| endpoint.endpoint.instance == component.instance)
            );
        }
    }
    let read_values = composition
        .components
        .iter()
        .flat_map(|component| &component.data_ports)
        .filter(|port| port.name == "Value" && port.read)
        .map(|port| port.initial_value)
        .collect::<Vec<_>>();
    assert_eq!(read_values, [7, 9]);
    let server = description
        .symbols
        .iter()
        .find(|symbol| symbol.symbol == "Process_Transform")
        .unwrap();
    assert_eq!(server.return_type, "void");
    assert_eq!(
        server
            .arguments
            .iter()
            .map(|argument| (argument.native_type.as_str(), argument.direction.as_str()))
            .collect::<Vec<_>>(),
        [("uint32", "IN"), ("uint32 *", "OUT"), ("uint32 *", "INOUT")]
    );
    let files = plan.component_contract_files().unwrap();
    // The standalone kit has its own mapping-header instance, outside ECU samples.
    let mappings = files
        .files()
        .iter()
        .filter(|(path, _)| path.ends_with("_MemMap.h"))
        .collect::<Vec<_>>();
    assert_eq!(
        mappings
            .iter()
            .map(|(path, _)| path.as_str())
            .collect::<Vec<_>>(),
        [
            "include/ComMService_MemMap.h",
            "include/DcmService_MemMap.h",
            "include/Ingress_MemMap.h",
            "include/Observe_MemMap.h",
            "include/Process_MemMap.h",
            "include/Rte_MemMap.h",
        ]
    );
    for (path, bytes) in mappings {
        let header = std::str::from_utf8(bytes).unwrap();
        let file_comment = header.split_once("*/").unwrap().0;
        let normalized = file_comment
            .lines()
            .map(|line| line.trim().trim_start_matches('*').trim())
            .collect::<Vec<_>>()
            .join(" ");
        assert!(
            file_comment.starts_with("/**\n")
                && file_comment.contains("AUTO-GENERATED  |  DO NOT EDIT")
                && file_comment.contains("@file")
                && normalized.contains(
                    "MR12 DIR 4.10 VIOLATION: Re-enter for each required START/STOP request;"
                )
                && normalized.contains("consume the request, reject nested or mismatched")
                && normalized.contains("section attributes at STOP."),
            "{path}: standalone mapping requires its D4.10 file record"
        );
    }
    // Verifies: SWS_Rte_01150, SWS_Rte_02311
    for component in ["Ingress", "Process", "Observe", "DcmService"] {
        let name = format!("include/Rte_{component}.h");
        let header = &files
            .files()
            .iter()
            .find(|(path, _)| path == &name)
            .unwrap()
            .1;
        let header = String::from_utf8_lossy(header);
        let prototype = format!("typedef const Rte_CDS_{component} *Rte_Instance;");
        let contract = header
            .split(&prototype)
            .next()
            .unwrap()
            .rsplit("/**")
            .next()
            .unwrap();
        assert_eq!(
            contract.contains("cppcheck-suppress misra-c2012-5.6")
                && contract.contains("MR12 RULE 5.6 VIOLATION"),
            component != "DcmService",
            "{name}: only distinct application translation units share the fixed typedef name"
        );
        assert_eq!(
            contract.matches("*/").count(),
            if component != "DcmService" { 2 } else { 1 },
            "{name}"
        );
        assert!(contract.trim_end().ends_with("*/"), "{name}");
        assert!(header.contains(&prototype));
    }
    // Verifies: SWS_Rte_06705
    // These application runnables have neither argument symbols nor a BSW mapping.
    for (path, prototype) in [
        (
            "include/Rte_Process.h",
            "Process_SEC_CODE void Process_Transform(uint32, uint32 *, uint32 *);",
        ),
        (
            "include/Rte_Ingress.h",
            "Ingress_SEC_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType);",
        ),
    ] {
        let header = files.files().iter().find(|(name, _)| name == path).unwrap();
        let header = String::from_utf8_lossy(&header.1);
        assert!(
            header.contains(prototype),
            "{path}: nameless role parameters"
        );
        let contract = header
            .split(prototype)
            .next()
            .unwrap()
            .rsplit("/**")
            .next()
            .unwrap();
        assert!(
            contract.contains("cppcheck-suppress misra-c2012-8.2")
                && contract.contains("MR12 RULE 8.2 VIOLATION: SWS_Rte_06705 requires")
                && contract.contains("nameless")
                && contract.matches("*/").count() == 2
                && contract.trim_end().ends_with("*/"),
            "{path}: adjacent source disposition for the required nameless prototype"
        );
    }
    let mut reversed = sources.clone();
    reversed.reverse();
    assert_eq!(
        files.files(),
        build(&reversed)
            .unwrap()
            .component_contract_files()
            .unwrap()
            .files()
    );
    assert!(
        plan.ecu_integration_files(autosar_config_core::target::BuildTarget::LinuxX64ControlledV1)
            .is_err()
    );
    if let Ok(directory) = std::env::var("AUTOSAR_CONTRACT_OUTPUT") {
        let output = Path::new(&directory);
        let preview = files.preview(output).unwrap();
        files.generate_previewed(output, &preview.revision).unwrap();
    }
}

#[test]
fn malformed_composition_contracts_are_rejected_at_real_source_objects() {
    let vectors = [
        (
            "composition.arxml",
            "/Application/Process/Value</TARGET-R-PORT-REF>",
            "/Application/Process/Result</TARGET-R-PORT-REF>",
            "direction",
        ),
        (
            "composition.arxml",
            "/Application/Process/Value</TARGET-R-PORT-REF>",
            "/Application/Observe/Value</TARGET-R-PORT-REF>",
            "ownership",
        ),
        (
            "composition.arxml",
            "/Application/Process/Value</TARGET-R-PORT-REF>",
            "/Application/Missing/Value</TARGET-R-PORT-REF>",
            "dangling",
        ),
        (
            "composition.arxml",
            "<SHORT-NAME>ProcessInstance</SHORT-NAME>",
            "<SHORT-NAME>IngressInstance</SHORT-NAME>",
            "duplicate instance",
        ),
        (
            "process.arxml",
            "<SHORT-NAME>Process</SHORT-NAME>",
            "<SHORT-NAME>ingress</SHORT-NAME>",
            "case collision",
        ),
        (
            "process.arxml",
            "/Types/ApplicationTypes</DATA-TYPE-MAPPING-REF>",
            "/Types/MissingMapping</DATA-TYPE-MAPPING-REF>",
            "mapping",
        ),
        (
            "types.arxml",
            "<DIRECTION>INOUT</DIRECTION>",
            "<DIRECTION>INVALID</DIRECTION>",
            "parameter direction",
        ),
        (
            "types.arxml",
            "<ARRAY-SIZE>4</ARRAY-SIZE>",
            "<ARRAY-SIZE>5</ARRAY-SIZE>",
            "array length",
        ),
        (
            "process.arxml",
            "<ALIVE-TIMEOUT>0</ALIVE-TIMEOUT>",
            "<ALIVE-TIMEOUT>1e-999</ALIVE-TIMEOUT>",
            "timeout underflow",
        ),
        (
            "process.arxml",
            "<ALIVE-TIMEOUT>0</ALIVE-TIMEOUT>",
            "<ALIVE-TIMEOUT>invalid</ALIVE-TIMEOUT>",
            "malformed timeout",
        ),
        (
            "process.arxml",
            "<VALUE>7</VALUE>",
            "<VALUE>-1</VALUE>",
            "initial value",
        ),
        (
            "process.arxml",
            "<PERIOD>0.01</PERIOD>",
            "<PERIOD>0.02</PERIOD>",
            "period mismatch",
        ),
        (
            "ecuc.arxml",
            "<VALUE>5</VALUE>",
            "<VALUE>4</VALUE>",
            "position",
        ),
        (
            "ecuc.arxml",
            "RteEventIsMappedToTask</DEFINITION-REF>\n                      <VALUE>false</VALUE>",
            "RteEventIsMappedToTask</DEFINITION-REF>\n                      <VALUE>true</VALUE>",
            "server task mapping",
        ),
    ];
    for (file, before, after, label) in vectors {
        let mut sources = inputs();
        change(&mut sources, file, before, after);
        let original = sources
            .iter()
            .map(|source| source.bytes().to_vec())
            .collect::<Vec<_>>();
        let issues = build(&sources)
            .err()
            .unwrap_or_else(|| panic!("{label} accepted"));
        assert!(
            issues
                .iter()
                .any(|issue| issue.file.is_some() && issue.object.is_some()),
            "{label}: {issues:?}"
        );
        assert_eq!(
            original,
            sources
                .iter()
                .map(|source| source.bytes().to_vec())
                .collect::<Vec<_>>()
        );
    }
}

#[test]
fn collisions_are_rejected_with_all_references_still_valid() {
    let vectors = [
        ("Dcm_DataElement_ApplicationValueType", "boolean"),
        (
            "Dcm_DataElement_ApplicationValueType",
            "Std_VersionInfoType",
        ),
        ("Dcm_DataElement_ApplicationValueType", "UINT32_MAX"),
        ("Dcm_DataElement_ApplicationValueType", "uint_fast32_t"),
        ("Process", "ingress"),
        ("Process_Periodic", "Rte_Read_Value_Value"),
        ("Process_Periodic", "Rte_COMCbk"),
        ("Process_Periodic", "Rte_COMCbkRxTOut"),
        ("Process_Periodic", "Com_MainFunctionRx_Rx"),
        ("Process_Periodic", "Com_MainFunctionTx_Tx"),
        (
            "<SHORT-NAME>Input</SHORT-NAME>",
            "<SHORT-NAME>uint32</SHORT-NAME>",
        ),
        (
            "<SHORT-NAME>Input</SHORT-NAME>",
            "<SHORT-NAME>Std_ReturnType</SHORT-NAME>",
        ),
        (
            "<SHORT-NAME>Input</SHORT-NAME>",
            "<SHORT-NAME>E_OK</SHORT-NAME>",
        ),
    ];
    for (before, after) in vectors {
        let mut sources = inputs();
        if before == "Process" {
            replace_all(&mut sources, "/Application/Process", "/Application/ingress");
            replace_all(
                &mut sources,
                "<SHORT-NAME>Process</SHORT-NAME>",
                "<SHORT-NAME>ingress</SHORT-NAME>",
            );
        } else {
            replace_all(&mut sources, before, after);
        }
        let issues = build(&sources)
            .err()
            .unwrap_or_else(|| panic!("{after} accepted"));
        if after == "boolean" {
            // DCMServices now imports the canonical scalar boolean. The renamed
            // array conflicts with that producer before the C namespace check.
            assert!(
                issues
                    .iter()
                    .any(|issue| issue.code == "RTE_TYPE_UNSUPPORTED"
                        && issue.file.as_deref() == Some("types.arxml")
                        && issue.object.as_deref() == Some("/Types/boolean")),
                "{issues:?}"
            );
        } else {
            assert!(
                issues.iter().any(|issue| matches!(
                    issue.code.as_str(),
                    "CONTRACT_NAME_COLLISION"
                        | "SYMBOL_NORMALIZATION_COLLISION"
                        | "SYMBOL_PRODUCER_DUPLICATE"
                )),
                "{after}: {issues:?}"
            );
        }
        assert!(
            !issues
                .iter()
                .any(|issue| issue.code == "REFERENCE_UNRESOLVED"),
            "{after}: dangling references mask collision"
        );
    }
}

#[test]
fn service_argument_names_cannot_shadow_selected_runtime_and_component_producers() {
    let baseline = build(&inputs()).unwrap();
    let bridge = baseline
        .description()
        .composition
        .as_ref()
        .unwrap()
        .components
        .iter()
        .flat_map(|component| &component.operations)
        .find(|operation| operation.read && operation.implementation_symbol.contains("DcmService"))
        .unwrap()
        .implementation_symbol
        .clone();
    for name in [
        "Ecu_TargetIsOwner",
        "Dcm_MsgContextType",
        "Dcm_MsgLenType",
        "Dcm_DataArrayTypeUint8_ApplicationValueType",
        "RTE_E_DataServices_ApplicationValue_E_NOT_OK",
        "Process_Transform",
        "DcmService_ReadData",
        &bridge,
        "RTE_INGRESS_H",
        "NULL_PTR",
        "RTE_Process_SEC_CODE",
        "RTE_SEC_CODE",
        "RTE_MEMMAP_ACTIVE",
        "RTE_Process_CODE_ACTIVE",
        "Process_SEC_CODE",
        "Process_MEMMAP_ACTIVE",
        "Process_START_SEC_CODE",
        "RTE_Process_SEC_VAR_INIT_UNSPECIFIED",
        "RTE_E_UNCONNECTED",
        "COM_H",
        "ECU_TARGET_H",
        "COM_SERVICE_NOT_AVAILABLE",
        "COM_BUSY",
        "STD_ON",
        "COMSTACK_TYPES_H",
        "ECU_TARGET_READY",
        "RTE_Ingress_SEC_VAR_CLEARED_UNSPECIFIED",
    ] {
        for reverse in [false, true] {
            let mut sources = inputs();
            change(
                &mut sources,
                "types.arxml",
                "<SHORT-NAME>Input</SHORT-NAME>",
                &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
            );
            if reverse {
                sources.reverse();
            }
            super::single_component::rejected_at(
                &sources,
                "CONTRACT_NAME_COLLISION",
                "types.arxml",
                "/Types/ScalarService/Transform",
            );
            if name == "Ecu_TargetIsOwner" && !reverse {
                assert_rejected_sources_preserved(&sources);
            }
            assert!(
                !normal_validation(&sources)
                    .diagnostics
                    .iter()
                    .any(|issue| issue.code == "REFERENCE_UNRESOLVED")
            );
        }
    }
}

#[test]
fn service_argument_runtime_like_prefixes_without_producers_remain_legal() {
    for name in ["Ecu_sample", "Os_sample", "xTask_sample"] {
        let mut sources = inputs();
        change(
            &mut sources,
            "types.arxml",
            "<SHORT-NAME>Input</SHORT-NAME>",
            &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
        );
        assert!(normal_validation(&sources).diagnostics.is_empty());
        build(&sources).unwrap();
    }
}

#[test]
fn missing_and_duplicate_relations_are_rejected_before_emission() {
    let cases = [
        ("process.arxml", "INIT-VALUE", None, false),
        ("process.arxml", "DATA-TYPE-MAPPING-REFS", None, false),
        ("process.arxml", "TIMING-EVENT", Some("Periodic10ms"), false),
        ("process.arxml", "TIMING-EVENT", Some("Periodic10ms"), true),
        ("ecuc.arxml", "ECUC-CONTAINER-VALUE", Some("Process"), false),
        (
            "ecuc.arxml",
            "ECUC-CONTAINER-VALUE",
            Some("ReadApplicationValue"),
            false,
        ),
        (
            "composition.arxml",
            "ASSEMBLY-SW-CONNECTOR",
            Some("IngressProcess"),
            true,
        ),
    ];
    for (file, tag, short_name, duplicate) in cases {
        let mut sources = inputs();
        let source = sources
            .iter_mut()
            .find(|source| source.logical_path() == file)
            .unwrap();
        let text = std::str::from_utf8(source.bytes()).unwrap();
        let document = roxmltree::Document::parse(text).unwrap();
        let node = document
            .descendants()
            .find(|node| {
                node.tag_name().name() == tag
                    && short_name.is_none_or(|name| {
                        node.children().any(|child| {
                            child.tag_name().name() == "SHORT-NAME" && child.text() == Some(name)
                        })
                    })
            })
            .unwrap();
        let range = node.range();
        let replacement = if duplicate {
            format!(
                "{}{}",
                &text[range.clone()],
                text[range.clone()].replacen(
                    &format!("<SHORT-NAME>{}</SHORT-NAME>", short_name.unwrap()),
                    "<SHORT-NAME>Duplicate</SHORT-NAME>",
                    1
                )
            )
        } else {
            String::new()
        };
        let mutated = format!(
            "{}{}{}",
            &text[..range.start],
            replacement,
            &text[range.end..]
        );
        *source = InputSource::new(file, mutated.into_bytes()).unwrap();
        let issues = build(&sources)
            .err()
            .unwrap_or_else(|| panic!("{file}/{tag} duplicate={duplicate} accepted"));
        assert!(
            issues
                .iter()
                .any(|issue| issue.file.is_some() && issue.object.is_some()),
            "{issues:?}"
        );
    }
}

#[test]
fn renamed_component_and_port_contracts_follow_full_source_identity() {
    let mut sources = inputs();
    replace_all(&mut sources, "Ingress", "Gateway");
    replace_all(
        &mut sources,
        "/Application/Process/Value",
        "/Application/Process/InputValue",
    );
    change(
        &mut sources,
        "process.arxml",
        "<SHORT-NAME>Value</SHORT-NAME>",
        "<SHORT-NAME>InputValue</SHORT-NAME>",
    );
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let composition = plan.description().composition.as_ref().unwrap();
    let gateway = composition
        .components
        .iter()
        .find(|component| component.component == "/Application/Gateway")
        .unwrap();
    assert_eq!(gateway.instance, "/Application/Pipeline/GatewayInstance");
    assert_eq!(gateway.header, "include/Rte_Gateway.h");
    let process = composition
        .components
        .iter()
        .find(|component| component.component == "/Application/Process")
        .unwrap();
    assert_eq!(
        process
            .data_ports
            .iter()
            .find(|port| port.read)
            .unwrap()
            .api_symbol,
        "Rte_Read_InputValue_Value"
    );
    assert!(
        composition
            .connections
            .iter()
            .any(|connection| connection.requester.port == "/Application/Process/InputValue")
    );
    assert!(
        plan.component_contract_files()
            .unwrap()
            .files()
            .iter()
            .any(|(file, _)| file == "include/Rte_Gateway.h")
    );
}

#[test]
fn every_call_point_and_actual_server_recursion_are_checked() {
    let mut sources = inputs();
    let call = subtree(
        &sources,
        "observe.arxml",
        "SYNCHRONOUS-SERVER-CALL-POINT",
        "CallTransform",
    );
    let foreign = call
        .replace("CallTransform", "ForeignCall")
        .replace(
            "/Application/Observe/ResultService",
            "/Services/DcmService/DataServices_ApplicationValue",
        )
        .replace(
            "/Types/ScalarService/Transform",
            "/Types/DataServices_ApplicationValue/ReadData",
        );
    change(
        &mut sources,
        "observe.arxml",
        "</SERVER-CALL-POINTS>",
        &format!("{foreign}</SERVER-CALL-POINTS>"),
    );
    let issues = build(&sources)
        .err()
        .expect("Foreign second call point accepted");
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "CALL_POINT_OWNERSHIP"),
        "{issues:?}"
    );

    let mut sources = inputs();
    let port = subtree(
        &sources,
        "observe.arxml",
        "R-PORT-PROTOTYPE",
        "ResultService",
    )
    .replace(
        "<SHORT-NAME>ResultService</SHORT-NAME>",
        "<SHORT-NAME>LoopClient</SHORT-NAME>",
    );
    change(
        &mut sources,
        "process.arxml",
        "</PORTS>",
        &format!("{port}</PORTS>"),
    );
    let recursive_call = call.replace("CallTransform", "RecursiveCall").replace(
        "/Application/Observe/ResultService",
        "/Application/Process/LoopClient",
    );
    change(
        &mut sources,
        "process.arxml",
        "<SYMBOL>Process_Transform</SYMBOL>",
        &format!(
            "<SERVER-CALL-POINTS>{recursive_call}</SERVER-CALL-POINTS><SYMBOL>Process_Transform</SYMBOL>"
        ),
    );
    let connector = subtree(
        &sources,
        "composition.arxml",
        "ASSEMBLY-SW-CONNECTOR",
        "Scalar",
    )
    .replace(
        "<SHORT-NAME>Scalar</SHORT-NAME>",
        "<SHORT-NAME>Recursive</SHORT-NAME>",
    )
    .replace(
        "/Application/Pipeline/ObserveInstance",
        "/Application/Pipeline/ProcessInstance",
    )
    .replace(
        "/Application/Observe/ResultService",
        "/Application/Process/LoopClient",
    );
    change(
        &mut sources,
        "composition.arxml",
        "</CONNECTORS>",
        &format!("{connector}</CONNECTORS>"),
    );
    let issues = build(&sources)
        .err()
        .expect("Recursive server call accepted");
    assert!(
        issues.iter().any(|issue| issue.code == "SERVICE_RECURSION"),
        "{issues:?}"
    );
    assert!(
        normal_validation(&sources)
            .diagnostics
            .iter()
            .any(|issue| issue.code == "SERVICE_RECURSION")
    );
}

#[test]
fn equal_width_implementation_types_and_network_local_double_binding_are_rejected() {
    let mut sources = inputs();
    let implementation = subtree(
        &sources,
        "types.arxml",
        "IMPLEMENTATION-DATA-TYPE",
        "uint32",
    )
    .replace(
        "<SHORT-NAME>uint32</SHORT-NAME>",
        "<SHORT-NAME>OtherUint32</SHORT-NAME>",
    );
    let mapping = subtree(
        &sources,
        "types.arxml",
        "DATA-TYPE-MAPPING-SET",
        "ApplicationTypes",
    )
    .replace(
        "<SHORT-NAME>ApplicationTypes</SHORT-NAME>",
        "<SHORT-NAME>OtherTypes</SHORT-NAME>",
    )
    .replace(
        "/Types/uint32</IMPLEMENTATION-DATA-TYPE-REF>",
        "/Types/OtherUint32</IMPLEMENTATION-DATA-TYPE-REF>",
    );
    change(
        &mut sources,
        "types.arxml",
        "</ELEMENTS>",
        &format!("{implementation}{mapping}</ELEMENTS>"),
    );
    change(
        &mut sources,
        "process.arxml",
        "/Types/ApplicationTypes</DATA-TYPE-MAPPING-REF>",
        "/Types/OtherTypes</DATA-TYPE-MAPPING-REF>",
    );
    let issues = build(&sources)
        .err()
        .expect("Equal-width distinct implementation types accepted");
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "TYPE_CONFLICT" || issue.code == "SERVICE_TYPE_CONFLICT"),
        "{issues:?}"
    );
    assert!(
        !issues
            .iter()
            .any(|issue| issue.code == "REFERENCE_UNRESOLVED")
    );

    let mut sources = inputs();
    let connector = subtree(
        &sources,
        "composition.arxml",
        "ASSEMBLY-SW-CONNECTOR",
        "IngressProcess",
    )
    .replace(
        "/Application/Pipeline/ProcessInstance",
        "/Application/Pipeline/IngressInstance",
    )
    .replace("/Application/Process/Value", "/Application/Ingress/RxValue");
    let original = subtree(
        &sources,
        "composition.arxml",
        "ASSEMBLY-SW-CONNECTOR",
        "IngressProcess",
    );
    change(&mut sources, "composition.arxml", &original, &connector);
    let issues = build(&sources)
        .err()
        .expect("Local and network producer accepted");
    assert!(
        issues.iter().any(|issue| issue.code == "ENDPOINT_BINDING"),
        "{issues:?}"
    );
    assert!(
        normal_validation(&sources)
            .diagnostics
            .iter()
            .any(|issue| issue.code == "ENDPOINT_BINDING")
    );
}

#[test]
fn unsigned_contract_rejects_conflicting_base_encodings_with_valid_references() {
    for native in ["uint8", "uint32"] {
        for encoding in ["2C", "IEEE754"] {
            let mut sources = inputs();
            change(
                &mut sources,
                "types.arxml",
                &format!(
                    "<BASE-TYPE-ENCODING>NONE</BASE-TYPE-ENCODING>\n          <NATIVE-DECLARATION>{native}</NATIVE-DECLARATION>"
                ),
                &format!(
                    "<BASE-TYPE-ENCODING>{encoding}</BASE-TYPE-ENCODING>\n          <NATIVE-DECLARATION>{native}</NATIVE-DECLARATION>"
                ),
            );
            let issues = build(&sources)
                .err()
                .expect("conflicting encoding rejected");
            assert!(
                issues
                    .iter()
                    .any(|issue| issue.code == "RTE_TYPE_UNSUPPORTED"),
                "{issues:?}"
            );
            assert!(
                !issues.iter().any(|issue| issue.code.contains("UNRESOLVED")),
                "{issues:?}"
            );
        }
    }
}

#[test]
fn client_server_sets_close_in_both_directions_and_empty_interfaces_are_rejected() {
    for file in ["process.arxml", "observe.arxml"] {
        for foreign in [false, true] {
            let mut sources = inputs();
            let tag = if file == "process.arxml" {
                "SERVER-COM-SPEC"
            } else {
                "CLIENT-COM-SPEC"
            };
            xml_edit(
                &mut sources,
                file,
                |node| node.tag_name().name() == tag,
                |original| {
                    format!(
                        "{original}{}",
                        if foreign {
                            original.replace(
                                "/Types/ScalarService/Transform",
                                "/Types/DataServices_ApplicationValue/ReadData",
                            )
                        } else {
                            original.into()
                        }
                    )
                },
            );
            rejects_in_both(&sources, "SERVICE_TYPE_CONFLICT");
        }
    }
    let mut sources = inputs();
    xml_edit(
        &mut sources,
        "process.arxml",
        |node| named(node, "OPERATION-INVOKED-EVENT", "InvokeTransform"),
        |original| {
            format!(
                "{original}<OPERATION-INVOKED-EVENT><SHORT-NAME>InvokeUnbound</SHORT-NAME><START-ON-EVENT-REF DEST=\"RUNNABLE-ENTITY\">/Application/Process/Behavior/Unbound</START-ON-EVENT-REF><OPERATION-IREF><CONTEXT-P-PORT-REF DEST=\"P-PORT-PROTOTYPE\">/Application/Process/ResultService</CONTEXT-P-PORT-REF><TARGET-PROVIDED-OPERATION-REF DEST=\"CLIENT-SERVER-OPERATION\">/Types/DataServices_ApplicationValue/ReadData</TARGET-PROVIDED-OPERATION-REF></OPERATION-IREF></OPERATION-INVOKED-EVENT>"
            )
        },
    );
    change(
        &mut sources,
        "process.arxml",
        "</RUNNABLES>",
        "<RUNNABLE-ENTITY><SHORT-NAME>Unbound</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><SYMBOL>Process_Unbound</SYMBOL></RUNNABLE-ENTITY></RUNNABLES>",
    );
    rejects_in_both(&sources, "EVENT_OWNERSHIP");
    let mut sources = inputs();
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "CLIENT-SERVER-INTERFACE", "ScalarService"),
        |_| {
            "<CLIENT-SERVER-INTERFACE><SHORT-NAME>ScalarService</SHORT-NAME><IS-SERVICE>false</IS-SERVICE></CLIENT-SERVER-INTERFACE>".into()
        },
    );
    for (file, tag) in [
        ("process.arxml", "PROVIDED-COM-SPECS"),
        ("observe.arxml", "REQUIRED-COM-SPECS"),
        ("process.arxml", "OPERATION-IREF"),
        ("observe.arxml", "OPERATION-IREF"),
    ] {
        xml_edit(
            &mut sources,
            file,
            |node| {
                node.tag_name().name() == tag
                    && (tag == "OPERATION-IREF"
                        || node.ancestors().any(|ancestor| {
                            named(ancestor, "P-PORT-PROTOTYPE", "ResultService")
                                || named(ancestor, "R-PORT-PROTOTYPE", "ResultService")
                        }))
            },
            |_| String::new(),
        );
    }
    rejects_in_both(&sources, "SERVICE_TYPE_CONFLICT");
}

#[test]
fn every_operation_has_its_own_spec_call_and_event_and_void_is_valid() {
    let sources = pipeline_operation_inputs();
    assert!(normal_validation(&sources).diagnostics.is_empty());
    let plan = build(&sources).unwrap();
    let files = plan.component_contract_files().unwrap();
    assert!(
        std::str::from_utf8(
            &files
                .files()
                .iter()
                .find(|(path, _)| path == "include/Rte_Process.h")
                .unwrap()
                .1
        )
        .unwrap()
        .contains("void Process_Ping(void);")
    );
    for (file, tag, code) in [
        ("process.arxml", "SERVER-COM-SPEC", "SERVICE_TYPE_CONFLICT"),
        ("observe.arxml", "CLIENT-COM-SPEC", "SERVICE_TYPE_CONFLICT"),
        (
            "observe.arxml",
            "SYNCHRONOUS-SERVER-CALL-POINT",
            "SERVICE_CLIENT_MISSING",
        ),
        (
            "process.arxml",
            "OPERATION-INVOKED-EVENT",
            "SERVICE_CLIENT_MISSING",
        ),
    ] {
        let mut changed = sources.clone();
        xml_edit(
            &mut changed,
            file,
            |node| {
                node.tag_name().name() == tag
                    && node.descendants().any(|child| {
                        child
                            .text()
                            .is_some_and(|text| text.ends_with("/Ping") || text == "InvokePing")
                    })
            },
            |_| String::new(),
        );
        if tag == "OPERATION-INVOKED-EVENT" {
            xml_edit(
                &mut changed,
                "ecuc.arxml",
                |node| named(node, "ECUC-CONTAINER-VALUE", "InvokePing"),
                |_| String::new(),
            );
            xml_edit(
                &mut changed,
                "process.arxml",
                |node| named(node, "RUNNABLE-ENTITY", "ServerPing"),
                |_| String::new(),
            );
        }
        rejects_in_both(&changed, code);
    }
}

#[test]
fn argument_policy_explicit_task_flags_offset_and_concurrency_are_checked() {
    let mut sources = inputs();
    change(&mut sources, "types.arxml", "USE-ARGUMENT-TYPE", "USE-VOID");
    rejects_in_both(&sources, "SERVICE_TYPE_CONFLICT");
    for prefix in ["Rte", "RteBsw"] {
        for remove in [false, true] {
            let mut sources = inputs();
            xml_edit(
                &mut sources,
                "ecuc.arxml",
                |node| {
                    node.tag_name().name() == "ECUC-NUMERICAL-PARAM-VALUE"
                        && node.children().any(|child| {
                            child.text().is_some_and(|text| {
                                text.ends_with(&format!("/{prefix}EventIsMappedToTask"))
                            })
                        })
                        && node.children().any(|child| child.text() == Some("true"))
                },
                |original| {
                    if remove {
                        String::new()
                    } else {
                        original.replace("<VALUE>true</VALUE>", "<VALUE>false</VALUE>")
                    }
                },
            );
            rejects_in_both(&sources, "INSTANCE_MAPPING");
        }
    }
    for name in ["Periodic", "ServerTransform"] {
        let mut sources = inputs();
        xml_edit(
            &mut sources,
            "process.arxml",
            |node| named(node, "RUNNABLE-ENTITY", name),
            |original| {
                original.replace(
                    "<CAN-BE-INVOKED-CONCURRENTLY>false",
                    "<CAN-BE-INVOKED-CONCURRENTLY>true",
                )
            },
        );
        rejects_in_both(&sources, "REENTRANCY_UNSUPPORTED");
    }
    let mut sources = inputs();
    change(
        &mut sources,
        "process.arxml",
        "<PERIOD>0.01</PERIOD>",
        "<OFFSET>0</OFFSET><PERIOD>0.01</PERIOD>",
    );
    assert!(build(&sources).is_ok());
    assert!(normal_validation(&sources).diagnostics.is_empty());
    change(
        &mut sources,
        "process.arxml",
        "<OFFSET>0</OFFSET>",
        "<OFFSET>0.001</OFFSET>",
    );
    rejects_in_both(&sources, "PERIOD_UNSUPPORTED");
}

#[test]
fn contract_provenance_preserves_complete_rule_and_extension_identities() {
    let plan = build(&inputs()).unwrap();
    let files = plan.component_contract_files().unwrap();
    let json: serde_json::Value = serde_json::from_slice(
        &files
            .files()
            .iter()
            .find(|(path, _)| path == "contract.json")
            .unwrap()
            .1,
    )
    .unwrap();
    assert_eq!(
        json["ruleSetIdentity"],
        serde_json::to_value(&plan.description().rule_set_identity).unwrap()
    );
    assert_eq!(
        json["requiredExtensionDefinitions"],
        serde_json::to_value(&plan.description().required_extension_definitions).unwrap()
    );
    assert_eq!(
        json["validationDependencies"],
        serde_json::to_value(&plan.description().validation_dependencies).unwrap()
    );
}

#[test]
fn type_categories_are_required_with_valid_references_in_both_entrances() {
    for category in [None, Some("VALUE")] {
        let mut sources = inputs();
        xml_edit(
            &mut sources,
            "types.arxml",
            |node| node.tag_name().name() == "IMPLEMENTATION-DATA-TYPE-ELEMENT",
            |original| {
                original.replace(
                    "<CATEGORY>TYPE_REFERENCE</CATEGORY>",
                    &category
                        .map(|value| format!("<CATEGORY>{value}</CATEGORY>"))
                        .unwrap_or_default(),
                )
            },
        );
        rejects_in_both(&sources, "RTE_TYPE_UNSUPPORTED");
    }
    for base in ["Base_uint8", "Base_uint32"] {
        for category in [None, Some("VARIABLE_LENGTH")] {
            let mut sources = inputs();
            xml_edit(
                &mut sources,
                "types.arxml",
                |node| named(node, "SW-BASE-TYPE", base),
                |original| {
                    original.replace(
                        "<CATEGORY>FIXED_LENGTH</CATEGORY>",
                        &category
                            .map(|value| format!("<CATEGORY>{value}</CATEGORY>"))
                            .unwrap_or_default(),
                    )
                },
            );
            rejects_in_both(&sources, "RTE_TYPE_UNSUPPORTED");
        }
    }
}

#[test]
fn serialized_symbol_consumers_include_all_runnable_accesses_and_client_callers() {
    let mut sources = inputs();
    let accesses = format!(
        "<DATA-RECEIVE-POINT-BY-ARGUMENTS>{}</DATA-RECEIVE-POINT-BY-ARGUMENTS>",
        subtree(&sources, "process.arxml", "VARIABLE-ACCESS", "RValue")
    );
    xml_edit(
        &mut sources,
        "process.arxml",
        |node| named(node, "RUNNABLE-ENTITY", "ServerTransform"),
        |original| original.replace("<SYMBOL>", &format!("{accesses}<SYMBOL>")),
    );
    xml_edit(
        &mut sources,
        "observe.arxml",
        |node| named(node, "RUNNABLE-ENTITY", "Periodic"),
        |original| {
            format!(
                "{original}{}",
                original
                    .replace(
                        "<SHORT-NAME>Periodic</SHORT-NAME>",
                        "<SHORT-NAME>ExtraPeriodic</SHORT-NAME>"
                    )
                    .replace(
                        "<SYMBOL>Observe_Periodic</SYMBOL>",
                        "<SYMBOL>Observe_ExtraPeriodic</SYMBOL>"
                    )
            )
        },
    );
    xml_edit(
        &mut sources,
        "observe.arxml",
        |node| named(node, "TIMING-EVENT", "Periodic10ms"),
        |original| {
            format!(
                "{original}{}",
                original
                    .replace("Periodic10ms", "Extra10ms")
                    .replace("/Behavior/Periodic", "/Behavior/ExtraPeriodic")
            )
        },
    );
    parameter(&mut sources, "Transmit10ms", "RteBswPositionInTask", "8");
    parameter(&mut sources, "Dcm", "RteBswPositionInTask", "9");
    for (name, position) in [
        ("Can_MainFunction_Read", "10"),
        ("Can_MainFunction_Write", "11"),
        ("Can_MainFunction_Mode", "12"),
        ("Can_MainFunction_BusOff", "13"),
    ] {
        parameter(&mut sources, name, "RteBswPositionInTask", position);
    }
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "Periodic10ms")
                && node
                    .ancestors()
                    .any(|ancestor| named(ancestor, "ECUC-CONTAINER-VALUE", "Observe"))
        },
        |original| {
            format!(
                "{original}{}",
                original
                    .replace(
                        "<SHORT-NAME>Periodic10ms</SHORT-NAME>",
                        "<SHORT-NAME>Extra10ms</SHORT-NAME>"
                    )
                    .replace(
                        "/Observe/Behavior/Periodic10ms",
                        "/Observe/Behavior/Extra10ms"
                    )
                    .replace("<VALUE>6</VALUE>", "<VALUE>7</VALUE>")
            )
        },
    );
    assert!(normal_validation(&sources).diagnostics.is_empty());
    let files = build(&sources).unwrap().component_contract_files().unwrap();
    let json: serde_json::Value = serde_json::from_slice(
        &files
            .files()
            .iter()
            .find(|(file, _)| file == "contract.json")
            .unwrap()
            .1,
    )
    .unwrap();
    for (symbol, expected) in [
        (
            "Rte_Read_Process_Value_Value",
            vec![
                "/Application/Process/Behavior/Periodic",
                "/Application/Process/Behavior/ServerTransform",
            ],
        ),
        (
            "Rte_Call_Observe_ResultService_Transform",
            vec![
                "/Application/Observe/Behavior/ExtraPeriodic",
                "/Application/Observe/Behavior/Periodic",
            ],
        ),
    ] {
        let actual = json["symbols"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["symbol"] == symbol)
            .unwrap()["consumers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry.as_str().unwrap())
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(actual, expected.into_iter().collect());
    }
}

#[test]
fn actual_runtime_source_owners_derive_all_application_slots_and_keep_service_generated() {
    let plan = build(&inputs()).unwrap();
    let slots = plan.application_slot_descriptors().unwrap();
    assert_eq!(slots.len(), 3);
    assert_eq!(
        slots
            .iter()
            .map(|slot| slot.source_paths[0].as_str())
            .collect::<Vec<_>>(),
        [
            "application/Ingress.c",
            "application/Process.c",
            "application/Observe.c"
        ]
    );
    for slot in &slots {
        assert!(
            slot.producer_slot
                .starts_with("singlecore-ecu-v1:/Application/Pipeline/")
        );
        assert!(!slot.entry_symbols.is_empty());
        assert!(
            slot.entry_symbols.iter().all(|entry| plan
                .description()
                .symbols
                .iter()
                .any(|symbol| symbol.symbol == *entry
                    && symbol.definition_owner == slot.source_paths[0]))
        );
    }
    assert!(
        plan.description()
            .symbols
            .iter()
            .any(|symbol| symbol.symbol == "DcmService_ReadData"
                && symbol.definition_owner == "src/Rte.c")
    );
    let files = prepared_pipeline_files(&plan);
    assert!(files.iter().any(|(path, _)| path == "generated/src/Rte.c"));
}

#[test]
fn component_memory_scopes_cannot_alias_selected_runtime_producers() {
    for name in [
        "Rte",
        "Ecu",
        "Com",
        "ComM",
        "Can",
        "CanIf",
        "CanTp",
        "Dcm",
        "PduR",
        "LSduR",
        "BswM",
        "Ecu_HostBusSM",
    ] {
        let mut sources = inputs();
        replace_all(
            &mut sources,
            "/Application/Process",
            &format!("/Application/{name}"),
        );
        change(
            &mut sources,
            "process.arxml",
            "<SHORT-NAME>Process</SHORT-NAME>",
            &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
        );
        rejects_in_both(&sources, "CONTRACT_NAME_COLLISION");
        let mut partition_sources = inputs();
        replace_all(&mut partition_sources, "OwnerPartition", name);
        rejects_in_both(&partition_sources, "CONTRACT_NAME_COLLISION");
    }
}

#[test]
fn shared_rte_lifecycle_os_target_kernel_and_c_runtime_producers_cannot_be_shadowed() {
    for symbol in [
        "Rte_Start",
        "Rte_Stop",
        "SchM_Init",
        "SchM_StartTiming",
        "Dcm_GetSesCtrlType",
        "CanTp_CancelReceive",
        "StartOS",
        "ShutdownOS",
        "Ecu_TargetTask",
        "xTaskCreate",
        "Os_TargetPrepare",
        "Arti_Trace",
        "main",
        "memcpy",
        "printf",
        "abort",
        "TaskType",
        "SCHEDULETABLE_STOPPED",
    ] {
        let mut sources = inputs();
        change(
            &mut sources,
            "ingress.arxml",
            "<SYMBOL>Ingress_Periodic</SYMBOL>",
            &format!("<SYMBOL>{symbol}</SYMBOL>"),
        );
        super::single_component::rejected_at(
            &sources,
            "SYMBOL_PRODUCER_DUPLICATE",
            "ingress.arxml",
            "/Application/Ingress/Behavior/Periodic",
        );
    }
}

#[test]
fn selected_catalog_binds_standard_signatures_and_actual_periodic_producers() {
    let plan = build(&inputs()).unwrap();
    let description = plan.description();
    assert_eq!(
        description
            .schedule
            .entities
            .iter()
            .map(|entity| (entity.position, entity.symbol.as_str()))
            .collect::<Vec<_>>(),
        [
            (0, "ComM_MainFunction_Host"),
            (1, "Can_MainFunction_Wakeup"),
            (2, "CanTp_MainFunction"),
            (3, "Com_MainFunctionRx_Rx"),
            (4, "Ingress_Periodic"),
            (5, "Process_Periodic"),
            (6, "Observe_Periodic"),
            (7, "Com_MainFunctionTx_Tx"),
            (8, "Dcm_MainFunction"),
            (9, "Can_MainFunction_Read"),
            (10, "Can_MainFunction_Write"),
            (11, "Can_MainFunction_Mode"),
            (12, "Can_MainFunction_BusOff"),
        ]
    );
    assert!(
        description
            .runtime_sources
            .contains_key("runtime/bsw/comm/Com/src/Com.c")
    );
    for name in [
        "Com_MainFunctionRx_Rx",
        "Com_MainFunctionTx_Tx",
        "ComM_MainFunction_Host",
    ] {
        let symbol = description
            .symbols
            .iter()
            .find(|symbol| symbol.symbol == name)
            .unwrap();
        assert_eq!(symbol.return_type, "void");
        assert!(symbol.arguments.is_empty());
        assert_eq!(symbol.definition_owner, "src/Ecu_RuntimeConfig.c");
    }
    let transmit = description
        .symbols
        .iter()
        .find(|symbol| symbol.symbol == "CanIf_Transmit")
        .unwrap();
    assert_eq!(transmit.return_type, "Std_ReturnType");
    assert_eq!(
        transmit
            .arguments
            .iter()
            .map(|argument| argument.native_type.as_str())
            .collect::<Vec<_>>(),
        ["PduIdType", "const PduInfoType *"]
    );
    for (name, field, old, new) in [
        ("Com_SendSignal", "IS-SYNCHRONOUS", "false", "true"),
        ("Com_ReceiveSignal", "IS-REENTRANT", "true", "false"),
        ("CanIf_Transmit", "IS-REENTRANT", "true", "false"),
    ] {
        let mut sources = inputs();
        xml_edit(
            &mut sources,
            "bsw.arxml",
            |node| named(node, "BSW-MODULE-ENTRY", name),
            |text| {
                text.replace(
                    &format!("<{field}>{old}</{field}>"),
                    &format!("<{field}>{new}</{field}>"),
                )
            },
        );
        rejects_in_both(&sources, "BSW_SIGNATURE_CONFLICT");
    }
    for (field, value) in [
        ("IS-REENTRANT", "false"),
        ("IS-SYNCHRONOUS", "true"),
        ("CALL-TYPE", "REGULAR"),
        ("EXECUTION-CONTEXT", "UNSPECIFIED"),
        ("SW-SERVICE-IMPL-POLICY", "STANDARD"),
    ] {
        let mut sources = inputs();
        xml_edit(
            &mut sources,
            "bsw.arxml",
            |node| named(node, "BSW-MODULE-ENTRY", "Can_Init"),
            |text| text.replace(&format!("<{field}>{value}</{field}>"), ""),
        );
        rejects_in_both(&sources, "BSW_SIGNATURE_CONFLICT");
    }
    for (field, old, new) in [
        ("CALL-TYPE", "REGULAR", "CALLBACK"),
        ("SW-SERVICE-IMPL-POLICY", "STANDARD", "MACRO"),
        ("BSW-ENTRY-KIND", "CONCRETE", "ABSTRACT"),
    ] {
        let mut sources = inputs();
        xml_edit(
            &mut sources,
            "bsw.arxml",
            |node| named(node, "BSW-MODULE-ENTRY", "Can_Init"),
            |text| {
                text.replace(
                    &format!("<{field}>{old}</{field}>"),
                    &format!("<{field}>{new}</{field}>"),
                )
            },
        );
        rejects_in_both(&sources, "BSW_SIGNATURE_CONFLICT");
    }
    for (old, new) in [
        ("<MODULE-ID>80</MODULE-ID>", "<MODULE-ID>60</MODULE-ID>"),
        ("<CATEGORY>BSW_MODULE</CATEGORY>", "<CATEGORY></CATEGORY>"),
    ] {
        let mut sources = inputs();
        change(&mut sources, "bsw.arxml", old, new);
        rejects_in_both(&sources, "BSW_ENTRY_IDENTITY");
    }
    let pdu_router = description
        .symbols
        .iter()
        .find(|symbol| symbol.symbol == "PduR_ComTransmit")
        .unwrap();
    assert_eq!(
        pdu_router.declaration_owner,
        "runtime/bsw/comm/PduR/include/PduR_Com.h"
    );
    let mut sources = inputs();
    replace_all(
        &mut sources,
        "AUTOSAR_Com</SHORT-NAME>",
        "Vendor_Com</SHORT-NAME>",
    );
    replace_all(&mut sources, "/AUTOSAR_Com/", "/Vendor_Com/");
    rejects_in_both(&sources, "BSW_ENTRY_IDENTITY");
}

#[test]
fn plural_application_preparation_freezes_every_real_producer_and_refuses_bad_members() {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    let scratch = Scratch::new();
    let plan = build(&inputs()).unwrap();
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/component-pipeline/applications");
    let sources: Vec<_> = plan
        .application_slot_descriptors()
        .unwrap()
        .iter()
        .map(|slot| {
            let file = slot.source_paths[0].rsplit('/').next().unwrap();
            let path = scratch.0.join(file);
            std::fs::copy(fixture.join(file), &path).unwrap();
            ApplicationSource {
                component_instance: slot
                    .producer_slot
                    .strip_prefix("singlecore-ecu-v1:")
                    .unwrap()
                    .into(),
                path,
            }
        })
        .collect();
    let prepare = |members: &[ApplicationSource]| {
        prepare_ecu_project_with_applications(
            &plan,
            autosar_config_core::target::BuildTarget::LinuxX64ControlledV1,
            members,
        )
    };
    assert!(prepare(&sources[..2]).is_err());
    let mut wrong = sources.clone();
    wrong[1].component_instance = wrong[0].component_instance.clone();
    assert!(prepare(&wrong).is_err());
    wrong = sources.clone();
    wrong[1].path = wrong[0].path.clone();
    assert!(prepare(&wrong).is_err());
    wrong = sources.clone();
    wrong[0].component_instance = "/Application/Pipeline/Unexpected".into();
    assert!(prepare(&wrong).is_err());
    wrong = sources.clone();
    wrong.push(sources[0].clone());
    assert!(prepare(&wrong).is_err());
    let first: std::collections::BTreeMap<_, _> = prepare(&sources)
        .unwrap()
        .into_files()
        .into_iter()
        .collect();
    let mut reversed = sources.clone();
    reversed.reverse();
    assert_eq!(
        first,
        prepare(&reversed)
            .unwrap()
            .into_files()
            .into_iter()
            .collect()
    );
    for source in &sources {
        let file = source.path.file_name().unwrap().to_str().unwrap();
        assert_eq!(
            first[&format!("app/{}/{file}", file.trim_end_matches(".c"))],
            std::fs::read(&source.path).unwrap()
        );
        assert!(!first.contains_key(&format!("application/{file}")));
    }
    // Each independent caller source is checked again at the normal staging
    // boundary; a stale later member must not publish a partial project.
    for (index, source) in sources.iter().enumerate() {
        let prepared = prepare(&sources).unwrap();
        let original = std::fs::read(&source.path).unwrap();
        let mut changed = original.clone();
        changed.extend_from_slice(b"\n/* changed after preparation */\n");
        std::fs::write(&source.path, changed).unwrap();
        let output = scratch.0.join(format!("stale-{index}"));
        assert!(prepared.generate(&output).is_err());
        assert!(!output.exists());
        std::fs::write(&source.path, original).unwrap();
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let linked = scratch.0.join("linked.c");
        symlink(&sources[0].path, &linked).unwrap();
        wrong = sources.clone();
        wrong[1].path = linked;
        assert!(prepare(&wrong).is_err());
    }
}

#[test]
fn prepared_bsw_entries_describe_actual_call_mechanisms_and_implementation_policy() {
    let plan = build(&inputs()).unwrap();
    let files = prepared_pipeline_files(&plan);
    let bytes = &files
        .iter()
        .find(|(path, _)| path == "generated/descriptions/Host_Implementation.arxml")
        .unwrap()
        .1;
    let document = roxmltree::Document::parse(std::str::from_utf8(bytes).unwrap()).unwrap();
    let imported_refs: Vec<_> = document
        .descendants()
        .filter(|node| node.has_tag_name("EXPECTED-ENTRYS"))
        .flat_map(|node| {
            node.descendants()
                .filter(|child| child.has_tag_name("BSW-MODULE-ENTRY-REF"))
        })
        .map(|node| node.text().unwrap())
        .collect();
    for required in [
        "/AUTOSAR_Can/BswModuleEntrys/Can_Write",
        "/AUTOSAR_CanIf/BswModuleEntrys/CanIf_RxIndication",
        "/AUTOSAR_CanTp/BswModuleEntrys/CanTp_Transmit",
        "/AUTOSAR_Dcm/BswModuleEntrys/Dcm_StartOfReception",
        "/AUTOSAR_ComM/BswModuleEntrys/ComM_DCM_ActiveDiagnostic",
        "/AUTOSAR_PduR/BswModuleEntrys/PduR_CanTpCopyTxData",
        "/AUTOSAR_LSduR/BswModuleEntrys/LSduR_CanTpTransmit",
        "/AUTOSAR_Os/BswModuleEntrys/GetElapsedValue",
    ] {
        assert!(imported_refs.contains(&required), "{required}");
    }
    let actual_entries: std::collections::BTreeMap<_, _> = document
        .descendants()
        .filter(|node| node.has_tag_name("BSW-MODULE-ENTRY"))
        .map(|node| {
            let mut packages: Vec<_> = node
                .ancestors()
                .filter(|ancestor| ancestor.has_tag_name("AR-PACKAGE"))
                .map(|package| {
                    package
                        .children()
                        .find(|child| child.has_tag_name("SHORT-NAME"))
                        .unwrap()
                        .text()
                        .unwrap()
                })
                .collect();
            packages.reverse();
            let name = node
                .children()
                .find(|child| child.has_tag_name("SHORT-NAME"))
                .unwrap()
                .text()
                .unwrap();
            (format!("/{}/{name}", packages.join("/")), node)
        })
        .collect();
    for reference in document
        .descendants()
        .filter(|node| node.has_tag_name("BSW-MODULE-ENTRY-REF"))
    {
        assert_eq!(reference.attribute("DEST"), Some("BSW-MODULE-ENTRY"));
        assert!(
            actual_entries.contains_key(reference.text().unwrap()),
            "{}",
            reference.text().unwrap()
        );
    }
    // Verifies: SWS_CANIF_00040: CanIf expects every mandatory lower interface, and reaches
    // the controller only through Can services (Verifies: SWS_CANIF_00023).
    let can_if = document
        .descendants()
        .find(|node| {
            node.has_tag_name("BSW-MODULE-DESCRIPTION")
                && node
                    .children()
                    .any(|child| child.has_tag_name("SHORT-NAME") && child.text() == Some("CanIf"))
        })
        .unwrap();
    let expected: Vec<_> = can_if
        .descendants()
        .filter(|node| node.has_tag_name("EXPECTED-ENTRYS"))
        .flat_map(|node| {
            node.descendants()
                .filter(|child| child.has_tag_name("BSW-MODULE-ENTRY-REF"))
        })
        .filter_map(|node| node.text()?.rsplit('/').next())
        .collect();
    for mandatory in [
        "Can_GetControllerErrorState",
        "Can_GetControllerRxErrorCounter",
        "Can_GetControllerTxErrorCounter",
        "Can_SetControllerMode",
        "Can_Write",
        "Det_ReportRuntimeError",
    ] {
        assert!(expected.contains(&mandatory), "{mandatory}: {expected:?}");
    }
    assert!(
        expected
            .iter()
            .all(|entry| ["Can_", "Det_", "LSduR_", "SchM_"]
                .iter()
                .any(|prefix| entry.starts_with(prefix))),
        "{expected:?}"
    );
    for (module, name, reentrant, synchronous, call_type) in [
        ("Can", "Can_Write", "true", "true", "REGULAR"),
        ("Can", "Can_SetControllerMode", "false", "false", "REGULAR"),
        ("Can", "Can_GetControllerMode", "false", "true", "REGULAR"),
        (
            "Can",
            "Can_GetControllerErrorState",
            "true",
            "true",
            "REGULAR",
        ),
        (
            "Can",
            "Can_GetControllerRxErrorCounter",
            "true",
            "true",
            "REGULAR",
        ),
        (
            "Can",
            "Can_GetControllerTxErrorCounter",
            "true",
            "true",
            "REGULAR",
        ),
        (
            "CanIf",
            "CanIf_SetControllerMode",
            "true",
            "false",
            "REGULAR",
        ),
        (
            "CanIf",
            "CanIf_GetControllerMode",
            "false",
            "true",
            "REGULAR",
        ),
        (
            "CanIf",
            "CanIf_GetControllerErrorState",
            "true",
            "true",
            "REGULAR",
        ),
        ("CanIf", "CanIf_GetPduMode", "true", "true", "REGULAR"),
        ("CanIf", "CanIf_SetPduMode", "false", "true", "REGULAR"),
        ("CanIf", "CanIf_RxIndication", "true", "true", "CALLBACK"),
        ("CanIf", "CanIf_TriggerTransmit", "true", "true", "CALLBACK"),
        ("CanIf", "CanIf_TxConfirmation", "true", "true", "CALLBACK"),
        (
            "CanIf",
            "CanIf_ControllerModeIndication",
            "true",
            "true",
            "CALLBACK",
        ),
        (
            "CanIf",
            "CanIf_ControllerBusOff",
            "true",
            "true",
            "CALLBACK",
        ),
        ("CanTp", "CanTp_Transmit", "true", "true", "REGULAR"),
        ("CanTp", "CanTp_RxIndication", "true", "true", "CALLBACK"),
        ("CanTp", "CanTp_TxConfirmation", "true", "true", "CALLBACK"),
        ("Dcm", "Dcm_CopyTxData", "true", "true", "CALLBACK"),
        ("PduR", "PduR_CanTpCopyTxData", "true", "true", "CALLBACK"),
        ("PduR", "PduR_CanIfRxIndication", "true", "true", "CALLBACK"),
        ("PduR", "PduR_DcmTransmit", "true", "true", "REGULAR"),
        ("LSduR", "LSduR_CanTpTransmit", "true", "true", "REGULAR"),
        (
            "LSduR",
            "LSduR_CanIfTxConfirmation",
            "true",
            "true",
            "CALLBACK",
        ),
        ("Com", "Com_SendSignal", "true", "false", "REGULAR"),
        ("Com", "Com_TriggerTransmit", "true", "true", "CALLBACK"),
        (
            "ComM",
            "ComM_DCM_ActiveDiagnostic",
            "true",
            "true",
            "CALLBACK",
        ),
        (
            "ComM",
            "ComM_BusSM_ModeIndication",
            "true",
            "false",
            "CALLBACK",
        ),
        ("BswM", "BswM_ComM_CurrentMode", "true", "true", "CALLBACK"),
        ("Rte", "Rte_COMCbk", "false", "true", "CALLBACK"),
    ] {
        let path = format!("/AUTOSAR_{module}/BswModuleEntrys/{name}");
        let entry = actual_entries[&path];
        for (tag, expected) in [
            ("IS-REENTRANT", reentrant),
            ("IS-SYNCHRONOUS", synchronous),
            ("CALL-TYPE", call_type),
        ] {
            assert_eq!(
                entry
                    .children()
                    .find(|child| child.has_tag_name(tag))
                    .unwrap()
                    .text(),
                Some(expected),
                "{path}: {tag}"
            );
        }
    }
    for entry in document
        .descendants()
        .filter(|node| node.has_tag_name("BSW-MODULE-ENTRY"))
    {
        let field = |tag| {
            entry
                .children()
                .find(|child| child.has_tag_name(tag))
                .and_then(|child| child.text())
                .unwrap()
        };
        let name = field("SHORT-NAME");
        assert_eq!(field("SW-SERVICE-IMPL-POLICY"), "STANDARD", "{name}");
        assert_eq!(field("BSW-ENTRY-KIND"), "CONCRETE", "{name}");
        for tag in [
            "IS-REENTRANT",
            "IS-SYNCHRONOUS",
            "CALL-TYPE",
            "EXECUTION-CONTEXT",
        ] {
            assert!(!field(tag).is_empty(), "{name}: {tag}");
        }
        if matches!(
            name,
            "Rte_COMCbk"
                | "Rte_COMCbkRxTOut"
                | "Dcm_TpTxConfirmation"
                | "Dcm_ComM_NoComModeEntered"
                | "Dcm_ComM_SilentComModeEntered"
                | "Dcm_ComM_FullComModeEntered"
        ) {
            assert_eq!(field("CALL-TYPE"), "CALLBACK", "{name}");
        }
        if matches!(
            name,
            "Dcm_ResetToDefaultSession" | "GetCounterValue" | "GetElapsedValue"
        ) {
            assert_eq!(field("IS-REENTRANT"), "true", "{name}");
            assert_eq!(field("IS-SYNCHRONOUS"), "true", "{name}");
            assert_eq!(field("CALL-TYPE"), "REGULAR", "{name}");
        }
        if name == "Dcm_MainFunction" {
            assert_eq!(field("CALL-TYPE"), "SCHEDULED");
        }
    }
    // ADR 0018: `canEnter` only on entries that enter their module's area, so an
    // entity using SchM_Enter_/SchM_Exit_ always declares it (SWS_Rte_CONSTR_09046,
    // 09048) and the counters that only report E_NOT_OK declare none.
    let can_enter = |entry: &str| {
        let entity = document
            .descendants()
            .find(|node| {
                node.has_tag_name("IMPLEMENTED-ENTRY-REF")
                    && node
                        .text()
                        .is_some_and(|path| path.ends_with(&format!("/{entry}")))
            })
            .and_then(|node| node.parent())
            .unwrap();
        entity
            .children()
            .any(|child| child.has_tag_name("CAN-ENTERS"))
    };
    for entry in [
        "Can_Write",
        "Can_MainFunction_Mode",
        "CanIf_Transmit",
        "Com_MainFunctionRx_Rx",
    ] {
        assert!(can_enter(entry), "{entry}");
    }
    for entry in [
        "Can_GetControllerRxErrorCounter",
        "Can_GetControllerTxErrorCounter",
    ] {
        assert!(!can_enter(entry), "{entry}");
    }
}

/// CanIf.h declares only the CanIf services and callbacks of the selected
/// configuration over standard types; host adaptation stays outside
/// (Verifies: SWS_CANIF_00672). Disabled services are absent, such as
/// CanIf_TrcvModeIndication without CanIfTrcvDrvCfg and CanIf_TriggerTransmit
/// without its support (Verifies: SWS_CANIF_00730, 00884).
#[test]
fn canif_header_declares_only_standard_services() {
    let header = include_str!("../../../../runtime/bsw/comm/CanIf/include/CanIf.h");
    let declared: std::collections::BTreeSet<_> = header
        .lines()
        // Declarations start at column 0; continuation lines are indented.
        .filter(|line| {
            line.starts_with(|c: char| c.is_ascii_alphabetic())
                && !line.starts_with("typedef")
                && line.contains('(')
        })
        .filter_map(|line| line.split_once('(')?.0.split_whitespace().last())
        .collect();
    let standard: std::collections::BTreeSet<_> = [
        "CanIf_Init",
        "CanIf_SetTrcvMode",
        "CanIf_GetTrcvMode",
        "CanIf_TrcvModeIndication",
        "CanIf_DeInit",
        "CanIf_Transmit",
        "CanIf_SetControllerMode",
        "CanIf_GetControllerMode",
        "CanIf_GetControllerErrorState",
        "CanIf_GetControllerRxErrorCounter",
        "CanIf_GetControllerTxErrorCounter",
        "CanIf_SetPduMode",
        "CanIf_GetPduMode",
        "CanIf_SetBaudrate",
        "CanIf_GetTxConfirmationState",
        "CanIf_RxIndication",
        "CanIf_TriggerTransmit",
        "CanIf_TxConfirmation",
        "CanIf_ControllerModeIndication",
        "CanIf_ControllerBusOff",
    ]
    .into_iter()
    .collect();
    assert_eq!(declared, standard);
    let includes: Vec<_> = header
        .lines()
        .filter(|line| line.starts_with("#include"))
        .collect();
    assert_eq!(
        includes,
        [
            "#include \"CanIf_Version.h\"",
            "#include \"Std_Types.h\"",
            "#include \"ComStack_Types.h\"",
            "#include \"Can_GeneralTypes.h\"",
            "#include \"MemMap_Version.h\"",
            "#include \"Bsw_ProfileConfig.h\"",
            "#include \"CanIf_MemMap.h\"",
            "#include \"CanIf_MemMap.h\"",
            "#include \"CanIf_MemMap.h\"",
            "#include \"CanIf_MemMap.h\""
        ]
    );
}

#[test]
fn dcm_entities_declare_both_modes_for_every_possible_publisher() {
    // Verifies: SWS_Dcm_00806, SWS_Dcm_01478
    let plan = build(&inputs()).unwrap();
    let files = prepared_pipeline_files(&plan);
    let bytes = &files
        .iter()
        .find(|(path, _)| path == "generated/descriptions/Host_Implementation.arxml")
        .unwrap()
        .1;
    let document = roxmltree::Document::parse(std::str::from_utf8(bytes).unwrap()).unwrap();
    let publishers = [
        "Dcm_InitEntity",
        "Dcm_ResetToDefaultSessionEntity",
        "Dcm_MainFunctionEntity",
        "Dcm_TpRxIndicationEntity",
        "Dcm_TpTxConfirmationEntity",
    ];
    for name in publishers {
        let entity = document
            .descendants()
            .find(|node| {
                matches!(
                    node.tag_name().name(),
                    "BSW-CALLED-ENTITY" | "BSW-SCHEDULABLE-ENTITY"
                ) && node
                    .children()
                    .any(|child| child.has_tag_name("SHORT-NAME") && child.text() == Some(name))
            })
            .unwrap_or_else(|| panic!("missing {name}"));
        let groups: Vec<_> = entity
            .descendants()
            .filter(|node| node.has_tag_name("MODE-DECLARATION-GROUP-PROTOTYPE-REF"))
            .map(|node| node.text().unwrap())
            .collect();
        assert_eq!(groups.len(), 2, "{name}: {groups:?}");
        assert!(
            groups.contains(&"/AUTOSAR_Dcm/Dcm/DcmDiagnosticSessionControl"),
            "{name}"
        );
        assert!(
            groups
                .iter()
                .any(|group| group.starts_with("/AUTOSAR_Dcm/Dcm/DcmAuthenticationState_")),
            "{name}"
        );
    }
}

#[test]
fn argument_symbols_are_rejected_before_nameless_runnable_disposition() {
    let mut sources = inputs();
    change(
        &mut sources,
        "process.arxml",
        "<SHORT-NAME>ServerTransform</SHORT-NAME>",
        "<SHORT-NAME>ServerTransform</SHORT-NAME><ARGUMENTS><RUNNABLE-ENTITY-ARGUMENT><SYMBOL>sourceValue</SYMBOL></RUNNABLE-ENTITY-ARGUMENT><RUNNABLE-ENTITY-ARGUMENT><SYMBOL>targetValue</SYMBOL></RUNNABLE-ENTITY-ARGUMENT><RUNNABLE-ENTITY-ARGUMENT><SYMBOL>updatedValue</SYMBOL></RUNNABLE-ENTITY-ARGUMENT></ARGUMENTS>",
    );
    // A named-argument input must not receive the SWS_Rte_06705 disposition.
    let issues = build(&sources)
        .err()
        .expect("unsupported argument symbols accepted");
    assert!(
        issues.iter().any(|issue| issue.code == "NATIVE_UNSUPPORTED"
            && issue.file.as_deref() == Some("process.arxml")
            && issue.object.as_deref() == Some("/Application/Process/Behavior/ServerTransform")),
        "{issues:#?}"
    );
}

#[test]
fn typed_servers_keep_port_constants_private_and_share_one_implementation() {
    let sources = typed_operation_inputs();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let symbols = &plan.description().symbols;
    let server = symbols
        .iter()
        .find(|symbol| symbol.symbol == "Process_Transform")
        .unwrap();
    assert_eq!(server.return_type, "Std_ReturnType");
    assert_eq!(
        server
            .arguments
            .iter()
            .map(|arg| arg.native_type.as_str())
            .collect::<Vec<_>>(),
        ["uint8", "uint8", "uint8", "uint32 *", "boolean *"]
    );
    assert_eq!(
        symbols
            .iter()
            .filter(|symbol| symbol.symbol == "Process_Transform")
            .count(),
        1
    );
    let ping = symbols
        .iter()
        .find(|symbol| symbol.symbol == "Process_Ping")
        .unwrap();
    assert_eq!(ping.return_type, "Std_ReturnType");
    let client = symbols
        .iter()
        .find(|symbol| symbol.symbol == "Rte_Call_Observe_ResultService_Transform")
        .unwrap();
    assert_eq!(client.arguments.len(), 3);
    let files = plan.component_contract_files().unwrap();
    let header = &files
        .files()
        .iter()
        .find(|(path, _)| path == "include/Rte_Process.h")
        .unwrap()
        .1;
    let header = std::str::from_utf8(header).unwrap();
    // Verifies: SWS_Rte_02575, SWS_Rte_02576, SWS_Rte_07143
    for error in ["Busy", "Denied", "E_OK"] {
        assert_eq!(
            header
                .matches(&format!("#define RTE_E_ScalarService_{error}"))
                .count(),
            1
        );
    }
}

#[test]
fn invalid_port_arguments_and_shared_server_signatures_locate_the_source() {
    for (file, before, after, object) in [
        (
            "process.arxml",
            "<VALUE>13</VALUE>",
            "<VALUE>256</VALUE>",
            "/Application/Process/Behavior",
        ),
        (
            "process.arxml",
            "<VALUE>13</VALUE>",
            "<VALUE>-1</VALUE>",
            "/Application/Process/Behavior",
        ),
        (
            "process.arxml",
            "<VALUE>13</VALUE>",
            "<VALUE>1.5</VALUE>",
            "/Application/Process/Behavior",
        ),
        (
            "process.arxml",
            "<VALUE>13</VALUE>",
            "",
            "/Application/Process/Behavior",
        ),
        (
            "process.arxml",
            "<PORT-REF DEST=\"P-PORT-PROTOTYPE\">/Application/Process/ResultService",
            "<PORT-REF DEST=\"R-PORT-PROTOTYPE\">/Application/Process/Value",
            "/Application/Process/Behavior",
        ),
        (
            "process.arxml",
            "/Types/uint8</VALUE-TYPE-TREF>",
            "/Types/Dcm_DataElement_ApplicationValueType</VALUE-TYPE-TREF>",
            "/Application/Process/Behavior",
        ),
        (
            "types.arxml",
            "<ERROR-CODE>63</ERROR-CODE>",
            "<ERROR-CODE>64</ERROR-CODE>",
            "/Types/ScalarService/Denied",
        ),
        (
            "process.arxml",
            "<VALUE-TYPE-TREF DEST=\"IMPLEMENTATION-DATA-TYPE\">/Types/uint8</VALUE-TYPE-TREF>",
            "",
            "/Application/Process/Behavior",
        ),
        (
            "types.arxml",
            "<ERROR-CODE>0</ERROR-CODE>",
            "<ERROR-CODE>3</ERROR-CODE>",
            "/Types/ScalarService/Transform",
        ),
        (
            "types.arxml",
            "/Types/ScalarService/Busy</POSSIBLE-ERROR-REF>",
            "/Types/DataServices_ApplicationValue/E_NOT_OK</POSSIBLE-ERROR-REF>",
            "/Types/ScalarService/Transform",
        ),
    ] {
        let mut sources = typed_operation_inputs();
        change(&mut sources, file, before, after);
        let issues = build(&sources)
            .err()
            .expect("invalid typed contract accepted");
        assert!(
            issues
                .iter()
                .any(|issue| issue.file.as_deref() == Some(file)
                    && issue
                        .object
                        .as_deref()
                        .is_some_and(|path| path.starts_with(object))),
            "{before}: {issues:?}"
        );
    }
    let mut sources = typed_operation_inputs();
    xml_edit(
        &mut sources,
        "process.arxml",
        |node| named(node, "OPERATION-INVOKED-EVENT", "OtherPing"),
        |original| original.replace("/ServerPing", "/ServerTransform"),
    );
    let issues = build(&sources)
        .err()
        .expect("invalid typed contract accepted");
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "SERVICE_TYPE_CONFLICT"
                && issue.object.as_deref() == Some("/Application/Process/Behavior/OtherPing")),
        "{issues:?}"
    );
}

#[test]
fn changing_a_port_constant_rejects_an_old_preview_and_preserves_delivery() {
    let mut sources = typed_operation_inputs();
    let first_plan = build(&sources).unwrap();
    let first = first_plan.component_contract_files().unwrap();
    let scratch = Scratch::new();
    let output = scratch.0.join("contracts");
    let preview = first.preview(&output).unwrap();
    first
        .generate_previewed(&output, &preview.revision)
        .unwrap();
    let old: Vec<_> = first
        .files()
        .iter()
        .map(|(path, _)| (path.clone(), std::fs::read(output.join(path)).unwrap()))
        .collect();
    change(
        &mut sources,
        "process.arxml",
        "<VALUE>13</VALUE>",
        "<VALUE>17</VALUE>",
    );
    let changed_plan = build(&sources).unwrap();
    let changed = changed_plan.component_contract_files().unwrap();
    assert!(
        changed
            .generate_previewed(&output, &preview.revision)
            .is_err()
    );
    for (path, bytes) in old {
        assert_eq!(std::fs::read(output.join(&path)).unwrap(), bytes, "{path}");
    }
    use autosar_config_core::target::BuildTarget;
    for target in [
        BuildTarget::LinuxX64ControlledV1,
        BuildTarget::WindowsX64ControlledV1,
    ] {
        let output = scratch.0.join(target.spec().id);
        let preview = prepared_typed_pipeline(&first_plan, target)
            .preview(&output)
            .unwrap();
        prepared_typed_pipeline(&first_plan, target)
            .generate_previewed(&output, &preview.revision)
            .unwrap();
        let before: Vec<_> = preview
            .files
            .iter()
            .map(|file| {
                (
                    file.path.clone(),
                    std::fs::read(output.join(&file.path)).unwrap(),
                )
            })
            .collect();
        assert!(
            prepared_typed_pipeline(&changed_plan, target)
                .generate_previewed(&output, &preview.revision)
                .is_err()
        );
        for (path, bytes) in before {
            assert_eq!(std::fs::read(output.join(&path)).unwrap(), bytes, "{path}");
        }
    }
}

#[test]
fn typed_service_references_keep_identity_when_c_type_producers_are_coalesced() {
    let mut sources = typed_operation_inputs();
    let datatype = subtree(&sources, "types.arxml", "IMPLEMENTATION-DATA-TYPE", "uint8");
    let document = std::str::from_utf8(
        sources
            .iter()
            .find(|source| source.logical_path() == "types.arxml")
            .unwrap()
            .bytes(),
    )
    .unwrap();
    let prefix = document.split_once("<AR-PACKAGES>").unwrap().0;
    let alias = format!(
        "{prefix}<AR-PACKAGES>\
        <AR-PACKAGE><SHORT-NAME>ZTypes</SHORT-NAME><ELEMENTS>{datatype}</ELEMENTS>\
        </AR-PACKAGE></AR-PACKAGES></AUTOSAR>"
    );
    sources.push(InputSource::new("zz-types.arxml", alias.into_bytes()).unwrap());
    replace_all(
        &mut sources,
        "/Types/uint8</TYPE-TREF>",
        "/ZTypes/uint8</TYPE-TREF>",
    );
    replace_all(
        &mut sources,
        "/Types/uint8</VALUE-TYPE-TREF>",
        "/ZTypes/uint8</VALUE-TYPE-TREF>",
    );
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let component = plan
        .description()
        .composition
        .as_ref()
        .unwrap()
        .components
        .iter()
        .find(|component| component.component == "/Application/Process")
        .unwrap();
    assert_eq!(
        component.port_arguments["/Application/Process/ResultService"][0].type_identity,
        "/ZTypes/uint8"
    );
    assert!(
        component
            .operations
            .iter()
            .filter(|operation| !operation.read)
            .any(|operation| operation
                .argument_types
                .iter()
                .any(|path| path == "/ZTypes/uint8"))
    );
}

#[test]
fn distinct_error_producers_cannot_assign_different_values_to_the_same_public_macro() {
    let mut sources = typed_operation_inputs();
    let interface = subtree(
        &sources,
        "types.arxml",
        "CLIENT-SERVER-INTERFACE",
        "ScalarService",
    )
    .replace("/Types/ScalarService", "/ZTypes/ScalarService")
    .replace("<ERROR-CODE>7</ERROR-CODE>", "<ERROR-CODE>8</ERROR-CODE>");
    let document = std::str::from_utf8(
        sources
            .iter()
            .find(|source| source.logical_path() == "types.arxml")
            .unwrap()
            .bytes(),
    )
    .unwrap();
    let prefix = document.split_once("<AR-PACKAGES>").unwrap().0;
    let extra = format!(
        "{prefix}<AR-PACKAGES>\
        <AR-PACKAGE><SHORT-NAME>ZTypes</SHORT-NAME><ELEMENTS>{interface}</ELEMENTS>\
        </AR-PACKAGE></AR-PACKAGES></AUTOSAR>"
    );
    sources.push(InputSource::new("other-service.arxml", extra.into_bytes()).unwrap());
    for (file, tag, name) in [
        ("process.arxml", "P-PORT-PROTOTYPE", "OtherService"),
        ("observe.arxml", "R-PORT-PROTOTYPE", "OtherService"),
        ("process.arxml", "OPERATION-INVOKED-EVENT", "OtherTransform"),
        ("process.arxml", "OPERATION-INVOKED-EVENT", "OtherPing"),
        (
            "observe.arxml",
            "SYNCHRONOUS-SERVER-CALL-POINT",
            "OtherTransform",
        ),
        (
            "observe.arxml",
            "SYNCHRONOUS-SERVER-CALL-POINT",
            "OtherPing",
        ),
    ] {
        xml_edit(
            &mut sources,
            file,
            |node| named(node, tag, name),
            |original| original.replace("/Types/ScalarService", "/ZTypes/ScalarService"),
        );
    }
    let issues = build(&sources)
        .err()
        .expect("conflicting error macro accepted");
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "CONTRACT_NAME_COLLISION"
                && issue.object.as_deref() == Some("/ZTypes/ScalarService/Transform")),
        "{issues:?}"
    );
}

#[test]
fn application_error_aliases_can_share_a_numeric_code() {
    let mut sources = typed_operation_inputs();
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "APPLICATION-ERROR", "Busy"),
        |original| {
            format!(
                "{original}{}",
                original.replace(
                    "<SHORT-NAME>Busy</SHORT-NAME>",
                    "<SHORT-NAME>BusyAlias</SHORT-NAME>"
                )
            )
        },
    );
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "CLIENT-SERVER-OPERATION", "Transform"),
        |original| {
            original.replace(
                "</POSSIBLE-ERROR-REFS>",
                "<POSSIBLE-ERROR-REF DEST=\"APPLICATION-ERROR\">\
            /Types/ScalarService/BusyAlias</POSSIBLE-ERROR-REF></POSSIBLE-ERROR-REFS>",
            )
        },
    );
    build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
}
