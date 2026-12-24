//! OS counters, scheduling and status configuration of the mainline.
use super::*;
use autosar_config_core::integration::InputSource;
use autosar_config_core::target::BuildTarget;
use std::path::Path;

fn codes(sources: &[InputSource]) -> Vec<String> {
    build(sources)
        .err()
        .expect("rejected input was accepted")
        .into_iter()
        .map(|issue| issue.code)
        .collect()
}

/// The generated timer configuration and counter profile for the controlled-time target: one logical millisecond
/// per tick (ECUC OsSecondsPerTick 0.001), base 1, minimum cycle 1.
/// Verifies: SWS_Os_00370
#[test]
fn generated_counter_timebase_and_kernel_timer_configuration() {
    for (renamed, maximum) in [(false, 65535u32), (true, 65535), (false, 4095)] {
        let sources = counter_variant(renamed, maximum);
        let plan = build(&sources).unwrap();
        let schedule = &plan.description().schedule;
        assert_eq!(schedule.counter_tick_ms, 1);
        assert_eq!(schedule.counter_ticks_per_base, 1);
        assert_eq!(schedule.counter_minimum_cycle, 1);
        let scratch = Scratch::new();
        let (_, files) = project(&sources, &scratch.0, BuildTarget::LinuxX64ControlledV1);
        let counter = if renamed {
            "RenamedCounter"
        } else {
            "SystemCounter"
        };
        assert_eq!(schedule.counter.rsplit('/').next(), Some(counter));
        assert_eq!(schedule.counter_maximum, maximum);

        let kernel_config = file(&files, "os/FreeRTOSConfig.h");
        for (key, value) in [("configUSE_TIMERS", "0"), ("configTICK_RATE_HZ", "1000")] {
            assert!(
                kernel_config
                    .lines()
                    .any(|line| { line.split_whitespace().eq(["#define", key, value]) }),
                "{key}"
            );
        }
        let target: serde_json::Value = serde_json::from_str(file(&files, "target.json")).unwrap();
        assert_eq!(target["logicalClock"], "explicit controlled 1ms tick");
        assert!(
            !target["kernelSources"]
                .as_array()
                .unwrap()
                .iter()
                .any(|path| path == "timers.c")
        );
        let header = file(&files, "generated/include/Os_Counter.h");
        assert!(header.contains(&format!("OS_TICKS2NS_{counter}(ticks)")));
        assert!(header.contains("return (PhysicalTimeType)ticks * UINT64_C(1000000);"));
        assert!(header.contains(&format!("OSMAXALLOWEDVALUE_{counter}")));
        if renamed {
            assert!(!header.contains("SystemCounter"), "{header}");
        }
    }
    for resolution in ["0.002", "0.0005", "0"] {
        let mut sources = single_component_sources();
        parameter(
            &mut sources,
            "SystemCounter",
            "OsSecondsPerTick",
            resolution,
        );
        assert!(
            codes(&sources).iter().any(|code| code == "COUNTER_PROFILE"),
            "{resolution}"
        );
    }
}

/// OsStatus selects the delivered `OS_STATUS_EXTENDED` guard; literals outside
/// the ECUC enumeration (case-sensitive) are refused before generation.
#[test]
fn status_guard_and_rejections() {
    for (status, define) in [
        ("STANDARD", "#define OS_STATUS_EXTENDED STD_OFF"),
        ("EXTENDED", "#define OS_STATUS_EXTENDED STD_ON"),
    ] {
        let mut sources = single_component_sources();
        parameter(&mut sources, "OperatingSystem", "OsStatus", status);
        let scratch = Scratch::new();
        let (_, files) = project(&sources, &scratch.0, BuildTarget::LinuxX64ControlledV1);
        assert!(
            file(&files, "generated/include/Os_Cfg.h").contains(define),
            "{status}"
        );
    }
    for status in ["UNKNOWN", "standard"] {
        let mut sources = single_component_sources();
        parameter(&mut sources, "OperatingSystem", "OsStatus", status);
        rejects_in_both(&sources, "TARGET_PARAMETER_UNSUPPORTED");
    }
}

/// OsUseGetServiceId and OsUseParameterAccess select whether the delivered
/// `Os_Cfg.h` provides the ErrorHook access macros.
// Verifies: SWS_Os_00439
#[test]
fn error_hook_access_switches_follow_the_configuration() {
    for (service_id, parameter_access) in [("false", "true"), ("true", "false")] {
        let mut sources = single_component_sources();
        parameter(
            &mut sources,
            "OperatingSystem",
            "OsUseGetServiceId",
            service_id,
        );
        parameter(
            &mut sources,
            "OperatingSystem",
            "OsUseParameterAccess",
            parameter_access,
        );
        let scratch = Scratch::new();
        let (_, files) = project(&sources, &scratch.0, BuildTarget::LinuxX64ControlledV1);
        let header = file(&files, "generated/include/Os_Cfg.h");
        for (name, value) in [
            ("OS_USE_GET_SERVICE_ID", service_id),
            ("OS_USE_PARAMETER_ACCESS", parameter_access),
        ] {
            let define = format!(
                "#define {name} {}",
                if value == "true" { "STD_ON" } else { "STD_OFF" }
            );
            assert!(header.contains(&define), "{define}\n{header}");
        }
    }
}

fn os_parameter(node: roxmltree::Node<'_, '_>, definition: &str) -> bool {
    (node.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE")
        || node.has_tag_name("ECUC-TEXTUAL-PARAM-VALUE"))
        && node.children().any(|child| {
            child.has_tag_name("DEFINITION-REF")
                && child.text().is_some_and(|text| {
                    text.starts_with("/AUTOSAR/EcucDefs/Os/")
                        && text.ends_with(&format!("/{definition}"))
                })
        })
}

fn edit_os_parameter(
    sources: &mut [InputSource],
    definition: &str,
    replacement: impl Fn(&str) -> String,
) {
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| os_parameter(node, definition),
        replacement,
    );
}

/// Boolean literal forms of OsUseResScheduler and the OS configuration
/// parameters the selected SC1 kernel requires (ECUC Os module definition).
#[test]
fn scheduler_configuration_rejections() {
    for (value, resource) in [("false", false), ("true", false), ("0", false), ("1", true)] {
        build(&scheduler_variant(value, resource))
            .unwrap_or_else(|issues| panic!("{value}: {issues:?}"));
    }
    // With OsUseResScheduler FALSE an explicit RES_SCHEDULER is an ordinary
    // resource (SWS_Os_00854). This fixture leaves it without accessors.
    assert_rejected(&scheduler_variant("0", true), "OS_RESOURCE_PROFILE");
    // XSD boolean literals are case-sensitive; other integers are outside it.
    let mut upper = single_component_sources();
    parameter(&mut upper, "OperatingSystem", "OsUseResScheduler", "TRUE");
    assert_rejected(&upper, "NATIVE_UNSUPPORTED");
    let mut two = single_component_sources();
    parameter(&mut two, "OperatingSystem", "OsUseResScheduler", "2");
    assert_rejected(&two, "OS_CONFIGURATION");
    let mut missing = single_component_sources();
    edit_os_parameter(&mut missing, "OsUseResScheduler", |_| String::new());
    assert_rejected(&missing, "OS_CONFIGURATION");
    let mut duplicated = single_component_sources();
    edit_os_parameter(&mut duplicated, "OsUseResScheduler", |text| text.repeat(2));
    assert_rejected(&duplicated, "OS_CONFIGURATION");
    let wrong_definition = replaced(
        &single_component_sources(),
        "/Os/OsOS/OsUseResScheduler<",
        "/Os/OsOS/OsHooks/OsUseResScheduler<",
    );
    assert_rejected(&wrong_definition, "REFERENCE_UNRESOLVED");
    // A valid OsOS definition reference placed inside the OsHooks container.
    let mut misplaced = single_component_sources();
    let mut moved = String::new();
    {
        let text = std::str::from_utf8(
            misplaced
                .iter()
                .find(|source| source.logical_path() == "ecuc.arxml")
                .unwrap()
                .bytes(),
        )
        .unwrap();
        let document = roxmltree::Document::parse(text).unwrap();
        let node = document
            .descendants()
            .find(|node| os_parameter(*node, "OsUseResScheduler"))
            .unwrap();
        moved.push_str(&text[node.range()]);
    }
    edit_os_parameter(&mut misplaced, "OsUseResScheduler", |_| String::new());
    edit_os_parameter(&mut misplaced, "OsStartupHook", |text| {
        format!("{moved}{text}")
    });
    assert_rejected(&misplaced, "DEFINITION_PARENT");
    assert_rejected(&misplaced, "OS_CONFIGURATION");
    for name in [
        "OsStatus",
        "OsScalabilityClass",
        "OsUseGetServiceId",
        "OsUseParameterAccess",
        "OsLockTrustedFunctionCall",
        "OsStackMonitoring",
        "OsUseArti",
        "OsStartupHook",
        "OsErrorHook",
    ] {
        let mut sources = single_component_sources();
        edit_os_parameter(&mut sources, name, |_| String::new());
        assert_rejected(&sources, "OS_CONFIGURATION");
    }
    for parameter_name in ["OsUseResScheduler", "OsUseGetServiceId", "OsErrorHook"] {
        let definition = format!(
            r#"<ECUC-MODULE-DEF><SHORT-NAME>VendorOs</SHORT-NAME><LOWER-MULTIPLICITY>0</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><POST-BUILD-VARIANT-SUPPORT>false</POST-BUILD-VARIANT-SUPPORT><SUPPORTED-CONFIG-VARIANTS><SUPPORTED-CONFIG-VARIANT>VARIANT-PRE-COMPILE</SUPPORTED-CONFIG-VARIANT></SUPPORTED-CONFIG-VARIANTS><CONTAINERS><ECUC-PARAM-CONF-CONTAINER-DEF><SHORT-NAME>OsOS</SHORT-NAME><LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><ORIGIN>Vendor</ORIGIN><PARAMETERS><ECUC-BOOLEAN-PARAM-DEF><SHORT-NAME>{parameter_name}</SHORT-NAME><LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><SCOPE>LOCAL</SCOPE><ORIGIN>Vendor</ORIGIN><POST-BUILD-VARIANT-VALUE>false</POST-BUILD-VARIANT-VALUE><VALUE-CONFIG-CLASSES><ECUC-VALUE-CONFIGURATION-CLASS><CONFIG-CLASS>PRE-COMPILE</CONFIG-CLASS><CONFIG-VARIANT>VARIANT-PRE-COMPILE</CONFIG-VARIANT></ECUC-VALUE-CONFIGURATION-CLASS></VALUE-CONFIG-CLASSES><SYMBOLIC-NAME-VALUE>false</SYMBOLIC-NAME-VALUE><DEFAULT-VALUE>true</DEFAULT-VALUE></ECUC-BOOLEAN-PARAM-DEF></PARAMETERS></ECUC-PARAM-CONF-CONTAINER-DEF></CONTAINERS></ECUC-MODULE-DEF>"#
        );
        let mut added = single_component_sources();
        change(
            &mut added,
            "ecuc.arxml",
            "</ELEMENTS>",
            &format!("{definition}</ELEMENTS>"),
        );
        // A vendor module with the same parameter names is retained unchanged.
        build(&added).unwrap_or_else(|issues| panic!("{parameter_name}: {issues:?}"));
        let official = format!(
            "/AUTOSAR/EcucDefs/Os/OsOS/{}{parameter_name}<",
            if parameter_name == "OsErrorHook" {
                "OsHooks/"
            } else {
                ""
            }
        );
        let aliased = replaced(
            &added,
            &official,
            &format!("/Configuration/VendorOs/OsOS/{parameter_name}<"),
        );
        // A vendor definition cannot stand in for the standard OS policy. The
        // normal (native) catalog refuses the foreign definition reference;
        // the official MOD path reports OS_CONFIGURATION for the same input.
        assert_rejected(&aliased, "NATIVE_UNSUPPORTED");
    }
}

fn assert_rejected(sources: &[InputSource], code: &str) {
    let actual = codes(sources);
    assert!(
        actual.iter().any(|actual| actual == code),
        "{code}: {actual:?}"
    );
}

/// Os_Service.arxml: the OS counter service SWC description (IS-SERVICE
/// OPERATING-SYSTEM; GetCounterValue/GetElapsedValue with
/// TimeInMicrosecondsType arguments and the E_OS_ID/E_OS_VALUE errors of
/// SWS_Os_00377/SWS_Os_00381/SWS_Os_00391).
// Verifies: SWS_Os_00560, 91027
#[test]
fn counter_service_description() {
    for counter in ["SystemCounter", "AuxClock"] {
        let mut sources = single_component_sources();
        parameter(
            &mut sources,
            "SystemCounter",
            "OsCounterMaxAllowedValue",
            "15",
        );
        if counter != "SystemCounter" {
            sources = replaced(&sources, "SystemCounter", counter);
        }
        let scratch = Scratch::new();
        let (_, files) = project(&sources, &scratch.0, BuildTarget::LinuxX64ControlledV1);
        // Verifies: SWS_MemMap_00003
        let header = file(&files, "generated/include/Rte_Os.h");
        let start = header.find("#define RTE_Rte_START_SEC_CODE\n").unwrap();
        let stop = header.find("#define RTE_Rte_STOP_SEC_CODE\n").unwrap();
        assert_eq!(
            header.matches("#define RTE_Rte_START_SEC_CODE\n").count(),
            1
        );
        assert_eq!(header.matches("#define RTE_Rte_STOP_SEC_CODE\n").count(), 1);
        let declarations = header[start..stop].split_whitespace().collect::<String>();
        for operation in ["GetCounterValue", "GetElapsedValue"] {
            let declaration = format!("RTE_Rte_CODEStatusTypeOsService_{counter}_{operation}(");
            assert!(
                declarations.contains(&declaration),
                "Rte_Os.h: unmapped provider declaration: {declaration}"
            );
        }
        let xml = file(&files, "generated/descriptions/Os_Service.arxml");
        let doc = roxmltree::Document::parse(xml).unwrap();
        let text = |tag: &str| {
            doc.descendants()
                .filter(|node| node.has_tag_name(tag))
                .filter_map(|node| node.text())
                .collect::<Vec<_>>()
        };
        assert_eq!(text("IS-SERVICE"), ["true"]);
        assert_eq!(text("SERVICE-KIND"), ["OPERATING-SYSTEM"]);
        assert_eq!(text("DIRECTION"), ["OUT", "INOUT", "OUT"]);
        assert_eq!(text("TYPE-TREF"), ["/OsServices/TimeInMicrosecondsType"; 3]);
        assert_eq!(text("VALUE-TYPE-TREF"), ["/OsServices/CounterType"]);
        assert_eq!(
            text("PROVIDED-INTERFACE-TREF"),
            [format!("/OsServices/OsService_{counter}")]
        );
        assert_eq!(text("PORT-REF"), ["/OsServices/Os/OsService"]);
        assert_eq!(
            text("POSSIBLE-ERROR-REF"),
            [
                format!("/OsServices/OsService_{counter}/E_OS_ID"),
                format!("/OsServices/OsService_{counter}/E_OS_ID"),
                format!("/OsServices/OsService_{counter}/E_OS_VALUE"),
            ]
        );
        assert_eq!(text("BASE-TYPE-SIZE"), ["32", "64"]);
        assert_eq!(text("ERROR-CODE"), ["1", "3", "7", "8"]);
        assert_eq!(text("VALUE"), ["0"]);
        assert_eq!(text("SYMBOL"), ["GetCounterValue", "GetElapsedValue"]);
        assert_eq!(
            text("BSW-ENTITY-REF"),
            [
                "/AUTOSAR_Os/Os/HostBehavior/GetCounterValueEntity",
                "/AUTOSAR_Os/Os/HostBehavior/GetElapsedValueEntity",
            ]
        );
        let host = roxmltree::Document::parse(file(
            &files,
            "generated/descriptions/Host_Implementation.arxml",
        ))
        .unwrap();
        for reference in doc
            .descendants()
            .filter(|node| node.is_element() && node.attribute("DEST").is_some())
        {
            let path = reference.text().unwrap();
            let matches = doc
                .descendants()
                .chain(host.descendants())
                .filter(|node| node.has_tag_name(reference.attribute("DEST").unwrap()))
                .filter(|target| {
                    let names = target
                        .ancestors()
                        .filter_map(|parent| {
                            parent
                                .children()
                                .find(|child| child.has_tag_name("SHORT-NAME"))
                                .and_then(|child| child.text())
                        })
                        .collect::<Vec<_>>();
                    format!("/{}", names.into_iter().rev().collect::<Vec<_>>().join("/")) == path
                })
                .count();
            assert_eq!(matches, 1, "unresolved or ambiguous reference: {path}");
        }
    }
    // The generated service and inline client producers own these names (os_service.rs);
    // a runnable or component may not shadow them.
    for symbol in [
        "OsService_SystemCounter_GetCounterValue",
        "OsService_SystemCounter_GetElapsedValue",
        "Rte_Call_OsService_GetCounterValue",
    ] {
        let sources = replaced(
            &single_component_sources(),
            "<SYMBOL>Ingress_Periodic</SYMBOL>",
            &format!("<SYMBOL>{symbol}</SYMBOL>"),
        );
        rejects_in_both(&sources, "SYMBOL_PRODUCER_DUPLICATE");
    }
    let component = replaced(&single_component_sources(), "Ingress", "Os");
    assert_rejected(&component, "CONTRACT_NAME_COLLISION");
}

/// The selected kernel drives schedule tables only as repeating, implicitly
/// unsynchronized tables started at a first expiry point of offset 0, owned
/// by the mapped task, on the software SystemCounter.
#[test]
fn schedule_table_rejections() {
    let sources = schedule_table_variant();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    assert!(
        plan.description()
            .schedule
            .entities
            .iter()
            .all(|entity| entity.alarm.is_empty() && entity.expiry_point.is_some())
    );
    // Each table no longer yields one fixed period/phase per OS event.
    for (name, before, after, code) in [
        (
            "not-repeating",
            "OsScheduleTableRepeating</DEFINITION-REF><VALUE>true</VALUE>",
            "OsScheduleTableRepeating</DEFINITION-REF><VALUE>false</VALUE>",
            "PERIOD_SCHEDULE_TABLE_CONFLICT",
        ),
        (
            "wrong-first-offset",
            "OsScheduleTblExpPointOffset</DEFINITION-REF><VALUE>0</VALUE>",
            "OsScheduleTblExpPointOffset</DEFINITION-REF><VALUE>1</VALUE>",
            "PERIOD_SCHEDULE_TABLE_CONFLICT",
        ),
        (
            "wrong-owner",
            "OsScheduleTableSetEventTaskRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Configuration/Os/Task_Ecu<",
            "OsScheduleTableSetEventTaskRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Configuration/Os/SystemCounter<",
            "REFERENCE_TARGET",
        ),
    ] {
        let mut changed = sources.clone();
        change(&mut changed, "ecuc.arxml", before, after);
        assert!(build(&changed).is_err(), "accepted {name}");
        rejects_in_both(&changed, code);
    }
    let mut hardware = sources.clone();
    parameter(&mut hardware, "SystemCounter", "OsCounterType", "HARDWARE");
    rejects_in_both(&hardware, "COUNTER_PROFILE");
}

/// CanIf PDU handles stay inside the selected handle width, and
/// RteBswPositionInTask keeps the BSW main-function chain order (receive
/// processing before transmission, SWS_Rte_07800 position ordering).
#[test]
fn handle_width_and_schedule_order() {
    // 256 fits the configured UINT16 PduIdType but leaves a gap.
    let mut wide = single_component_sources();
    parameter(&mut wide, "TxValue", "CanIfTxPduId", "256");
    rejects_in_both(&wide, "CANIF_HANDLE_SEQUENCE");
    let issues = build(&wide).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "CANIF_HANDLE_SEQUENCE"
                && issue.object.as_deref() == Some("/Configuration/CanIf/Config/TxValue")),
        "{issues:?}"
    );
    let mut reordered = single_component_sources();
    parameter(
        &mut reordered,
        "Can_MainFunction_Read",
        "RteBswPositionInTask",
        "10",
    );
    parameter(
        &mut reordered,
        "Can_MainFunction_Write",
        "RteBswPositionInTask",
        "9",
    );
    rejects_in_both(&reordered, "SCHEDULE_ORDER");
}

/// The public OS/RTE type headers are delivered byte-identical to the runtime.
#[test]
fn public_os_headers_are_delivered_unchanged_and_rte_types_have_an_includes_banner() {
    let scratch = Scratch::new();
    let (_, files) = project(
        &single_component_sources(),
        &scratch.0,
        BuildTarget::LinuxX64ControlledV1,
    );
    let runtime = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("runtime/os/include");
    for header in ["Os.h", "Os_Types.h"] {
        assert_eq!(
            file(&files, &format!("os/include/{header}")).as_bytes(),
            std::fs::read(runtime.join(header)).unwrap(),
            "{header}"
        );
    }
    // The RTE-generated header (SWS_Rte_07120) retains the exact declarations
    // from the OS template with the generated AUTRA banner and canonical [01] INCLUDES divider.
    let template = std::fs::read_to_string(runtime.join("Rte_Os_Type.h")).unwrap();
    let generated = file(&files, "generated/include/Rte_Os_Type.h");
    assert!(generated.contains("AUTO-GENERATED  |  DO NOT EDIT"));
    assert!(generated.contains("@file       Rte_Os_Type.h"));
    assert!(generated.contains(
        "/* ============================================================================\n *  [01] INCLUDES\n * ============================================================================ */\n\n#include \"Rte_Version.h\""
    ));
    let template_body = template.split_once("*/\n").unwrap().1;
    let generated_body = generated.split_once("*/\n").unwrap().1;
    let expected_body = template_body.replace(
        "#include \"Rte_Version.h\"",
        "\n/* ============================================================================\n *  [01] INCLUDES\n * ============================================================================ */\n\n#include \"Rte_Version.h\"",
    );
    assert_eq!(generated_body, expected_body);
}

/// Every generated Task (and ISR) body is wrapped in the OS code section markers,
/// so `Os_MemMap.h` places it with the OS entries.
// Verifies: SWS_Os_00815
#[test]
fn generated_task_entries_are_wrapped_in_os_memory_mapping() {
    let plan = build(&inputs()).unwrap();
    let files = prepared_pipeline_files(&plan);
    let config = files
        .iter()
        .find(|(path, _)| path == "generated/src/Ecu_Config.c")
        .map(|(_, bytes)| String::from_utf8(bytes.clone()).unwrap())
        .unwrap();
    let lines: Vec<_> = config.lines().collect();
    let entries: Vec<_> = (0..lines.len())
        .filter(|at| lines[*at].starts_with("TASK(") || lines[*at].starts_with("ISR("))
        .collect();
    assert!(!entries.is_empty(), "{config}");
    for at in entries {
        assert_eq!(
            lines[at - 2..at],
            ["#define OS_START_SEC_CODE", "#include \"Os_MemMap.h\""],
            "{config}"
        );
        let close = (at + 1..lines.len())
            .find(|&idx| lines[idx] == "}")
            .unwrap_or_else(|| panic!("unclosed entry at line {at}: {config}"));
        assert_eq!(
            lines[close + 1..close + 3],
            ["#define OS_STOP_SEC_CODE", "#include \"Os_MemMap.h\""],
            "{config}"
        );
    }
}
