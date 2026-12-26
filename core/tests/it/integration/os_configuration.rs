//! OS configuration outside the selected SC1 single-core profile is rejected
//! at its source object before generation, never ignored.
use super::single_component::{add_to_container, rejected_at, rejected_with};
use super::*;
use autosar_config_core::integration::InputSource;
use autosar_config_core::target::BuildTarget;

const OS: &str = "/AUTOSAR/EcucDefs/Os";

#[test]
fn sc1_isrs_generate_one_identity_across_c_and_descriptions() {
    let scratch = Scratch::new();
    let (_, files) = project(
        &sc1_isr_variant(),
        &scratch.0,
        BuildTarget::LinuxX64ControlledV1,
    );
    let header = super::collapse_c_ws(file(&files, "generated/include/Os_Cfg.h"));
    assert!(header.contains("#define OS_ISR_ID_ProbeCat1 4u"));
    assert!(header.contains("#define OS_ISR_ID_ProbeCat2 31u"));
    let config = super::collapse_c_ws(file(&files, "generated/src/Ecu_Config.c"));
    assert!(config.contains(".category1_isrs = UINT32_C(16)"));
    assert!(config.contains("[OS_ISR_ID_ProbeCat1] = &OS_ISR_ENTRY(ProbeCat1)"));
    assert!(config.contains("[OS_ISR_ID_ProbeCat2] = &OS_ISR_ENTRY(ProbeCat2)"));
    let arti = file(&files, "generated/descriptions/Os_Arti.arxml");
    assert!(arti.contains("/Configuration/Os/ProbeCat1</VALUE-REF>"));
    assert!(arti.contains("/Configuration/Os/ProbeCat2</VALUE-REF>"));
    assert!(arti.contains("<VALUE>Os_IsrEntry_ProbeCat2</VALUE>"));
    let service = file(&files, "generated/descriptions/Os_Service.arxml");
    assert!(service.contains("<SHORT-NAME>OS_ISR_ID_ProbeCat2</SHORT-NAME><VALUE-SPEC><NUMERICAL-VALUE-SPECIFICATION><VALUE>31</VALUE>"));
    assert!(!service.contains("OS_ISR_ID_ProbeCat1"));
    let metadata: serde_json::Value =
        serde_json::from_str(file(&files, "meta/integration.json")).unwrap();
    let os = &metadata["plan"]["schedule"]["os"];
    assert_eq!(os["isrs"][0]["category1"], true);
    assert_eq!(os["isrs"][1]["vector"], 31);
    assert_eq!(os["resources"][0]["isrAccess"], 0);
    assert_eq!(os["resources"][1]["isrAccess"], 1u32 << 31);
    assert_eq!(os["resources"][0]["ceiling"], 5);
    assert_eq!(os["resources"][1]["ceiling"], 5);
}

#[test]
fn isr_vectors_and_source_ids_are_unique_and_respect_reserved_slots() {
    for (vector, source) in [
        (None, None),
        (Some("0"), None),
        (Some("1"), None),
        (Some("30"), None),
        (None, Some("32")),
        (Some("2"), Some("3")),
    ] {
        let mut sources = single_component_sources();
        insert_os(
            &mut sources,
            &isr("Probe", "CATEGORY_2", vector, source, "1", &[]),
        );
        rejected_at(
            &sources,
            "OS_ISR_VECTOR",
            "ecuc.arxml",
            "/Configuration/Os/Probe",
        );
    }
    let mut sources = single_component_sources();
    insert_os(
        &mut sources,
        &[
            isr("A", "CATEGORY_1", Some("2"), None, "1", &[]),
            isr("B", "CATEGORY_2", None, Some("2"), "1", &[]),
        ]
        .concat(),
    );
    rejected_at(
        &sources,
        "OS_ISR_VECTOR_DUPLICATE",
        "ecuc.arxml",
        "/Configuration/Os/B",
    );
    let mut sources = single_component_sources();
    insert_os(
        &mut sources,
        &isr("Probe", "CATEGORY_2", None, Some("2"), "1", &[]),
    );
    assert_eq!(
        build(&sources).unwrap().description().schedule.os.isrs[0].vector,
        2
    );
    let mut sources = single_component_sources();
    let all = (2..32)
        .filter(|vector| *vector != 30)
        .map(|vector| {
            isr(
                &format!("Vector{vector:02}"),
                "CATEGORY_2",
                Some(&vector.to_string()),
                None,
                "1",
                &[],
            )
        })
        .collect::<String>();
    insert_os(&mut sources, &all);
    assert_eq!(
        build(&sources)
            .unwrap()
            .description()
            .schedule
            .os
            .isrs
            .len(),
        29
    );
    insert_os(
        &mut sources,
        &isr("ZExtra", "CATEGORY_1", Some("2"), None, "1", &[]),
    );
    rejected_at(
        &sources,
        "OS_ISR_CAPACITY",
        "ecuc.arxml",
        "/Configuration/Os/ZExtra",
    );
}

#[test]
fn isrs_reject_invalid_category_priority_and_conflicting_c_names() {
    for (name, category, priority, code) in [
        ("Probe", "CATEGORY_3", "1", "VALUE_RANGE"),
        ("Probe", "CATEGORY_2", "0", "OS_ISR_PRIORITY"),
        ("Probe", "CATEGORY_2", "32", "OS_ISR_PRIORITY"),
        ("GetISRID", "CATEGORY_2", "1", "OS_ISR_SYMBOL"),
        ("ClearPendingInterrupt", "CATEGORY_2", "1", "OS_ISR_SYMBOL"),
        ("INVALID_ISR", "CATEGORY_2", "1", "OS_ISR_SYMBOL"),
        ("Ingress_Periodic", "CATEGORY_2", "1", "OS_ISR_SYMBOL"),
    ] {
        let mut sources = single_component_sources();
        insert_os(
            &mut sources,
            &isr(name, category, Some("2"), None, priority, &[]),
        );
        rejected_at(
            &sources,
            code,
            "ecuc.arxml",
            &format!("/Configuration/Os/{name}"),
        );
    }
}

#[test]
fn isr_resource_references_are_category_specific_and_exclude_the_scheduler_group() {
    for (category, property, references) in [
        ("CATEGORY_1", "STANDARD", vec!["Extra"]),
        ("CATEGORY_2", "INTERNAL", vec!["Extra"]),
        ("CATEGORY_2", "STANDARD", vec!["Extra", "Extra"]),
    ] {
        let mut sources = single_component_sources();
        insert_os(
            &mut sources,
            &[
                resource("Extra", property, None),
                isr("Probe", category, Some("2"), None, "1", &references),
            ]
            .concat(),
        );
        rejected_at(
            &sources,
            "OS_ISR_RESOURCE",
            "ecuc.arxml",
            "/Configuration/Os/Probe",
        );
    }
    for name in ["RES_SCHEDULER", "Alias"] {
        let mut sources = scheduler_variant("true", false);
        insert_os(
            &mut sources,
            &[
                resource("RES_SCHEDULER", "STANDARD", None),
                resource("Alias", "LINKED", Some("RES_SCHEDULER")),
                isr("Probe", "CATEGORY_2", Some("2"), None, "1", &[name]),
            ]
            .concat(),
        );
        rejected_at(
            &sources,
            "OS_ISR_RESOURCE",
            "ecuc.arxml",
            "/Configuration/Os/Probe",
        );
    }
}

#[test]
fn unsupported_isr_period_and_timing_protection_are_rejected() {
    for (closing, path, xml) in [
        // Rejects: ECUC_Os_00326
        (
            "</ECUC-CONTAINER-VALUE>",
            "/Configuration/Os/ProbeCat1/Timing",
            format!(
                "<SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Timing</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{OS}/OsIsr/OsIsrTimingProtection</DEFINITION-REF></ECUC-CONTAINER-VALUE></SUB-CONTAINERS>"
            ),
        ),
        // Rejects: ECUC_Os_00403
        (
            "</PARAMETER-VALUES>",
            "/Configuration/Os/ProbeCat1",
            format!(
                "<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-FLOAT-PARAM-DEF\">{OS}/OsIsr/OsIsrPeriod</DEFINITION-REF><VALUE>0.01</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"
            ),
        ),
    ] {
        let mut sources = sc1_isr_variant();
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| named(node, "ECUC-CONTAINER-VALUE", "ProbeCat1"),
            |text| text.replace(closing, &format!("{xml}{closing}")),
        );
        rejected_with(
            &sources,
            ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
            "ecuc.arxml",
            path,
        );
    }
}

#[test]
fn time_constant_cannot_redeclare_a_generated_application_type() {
    let mut sources = sc1_timing_variant();
    replace_all(&mut sources, "/Types/uint32", "/Types/Payload");
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "IMPLEMENTATION-DATA-TYPE", "uint32"),
        |text| {
            text.replace(
                "<SHORT-NAME>uint32</SHORT-NAME>",
                "<SHORT-NAME>Payload</SHORT-NAME>",
            )
        },
    );
    assert!(
        build(&sources).is_ok(),
        "the receive port accepts the renamed type"
    );
    let sources = replaced(
        &sources,
        "<SHORT-NAME>SecondaryThreshold</SHORT-NAME>",
        "<SHORT-NAME>Payload</SHORT-NAME>",
    );
    rejected_at(
        &sources,
        "OS_TIME_CONSTANT_NAME",
        "ecuc.arxml",
        "/Configuration/Os/Secondary/Payload",
    );
}

/// Adds a top-level container of `definition` named `name` to the Os module.
fn add_os_container(sources: &mut [InputSource], name: &str, definition: &str, content: &str) {
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "OSDEFAULTAPPMODE"),
        |text| {
            format!(
                "<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{OS}/{definition}</DEFINITION-REF>{content}</ECUC-CONTAINER-VALUE>{text}"
            )
        },
    );
}

/// Unselected OS features have no definition in the selected catalog.
#[test]
fn unselected_os_features_have_no_definition() {
    for (name, definition) in [
        // Rejects: ECUC_Os_00114
        ("Application", "OsApplication"),
        // Rejects: ECUC_Os_01000
        ("Ioc", "OsIoc"),
        // Rejects: ECUC_Os_00397
        ("Peripheral", "OsPeripheralArea"),
        // Rejects: ECUC_Os_00258
        ("Spinlock", "OsSpinlock"),
    ] {
        let mut sources = single_component_sources();
        add_os_container(&mut sources, name, definition, "");
        rejected_with(
            &sources,
            ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
            "ecuc.arxml",
            &format!("/Configuration/Os/{name}"),
        );
    }
    for (tables, owner, path, object, name, value) in [
        // Rejects: ECUC_Os_00325
        (
            false,
            "Task_Ecu",
            "OsTask",
            "/Configuration/Os/Task_Ecu",
            "OsTaskTimingProtection",
            "",
        ),
        // Rejects: ECUC_Os_00404
        (
            false,
            "Task_Ecu",
            "OsTask",
            "/Configuration/Os/Task_Ecu",
            "OsTaskPeriod",
            "FLOAT:0.01",
        ),
        // Rejects: ECUC_Os_01019
        (
            false,
            "OperatingSystem",
            "OsOS",
            "/Configuration/Os/OperatingSystem",
            "OsNumberOfCores",
            "INTEGER:1",
        ),
        // Rejects: ECUC_Os_00068
        (
            true,
            "Point",
            "OsScheduleTable/OsScheduleTableExpiryPoint",
            "/Configuration/Os/Table_Work/Point",
            "OsScheduleTblAdjustableExpPoint",
            "",
        ),
        // Rejects: ECUC_Os_00064
        (
            true,
            "Sync",
            "OsScheduleTable/OsScheduleTableSync",
            "/Configuration/Os/Table_Work/Sync",
            "OsScheduleTblExplicitPrecision",
            "INTEGER:1",
        ),
    ] {
        let mut sources = if tables {
            schedule_table_variant()
        } else {
            single_component_sources()
        };
        add_to_container(
            &mut sources,
            owner,
            &format!("{OS}/{path}"),
            name,
            value,
            "",
        );
        let object = if value.is_empty() {
            format!("{object}/{name}")
        } else {
            object.to_owned()
        };
        rejected_with(
            &sources,
            ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
            "ecuc.arxml",
            &object,
        );
    }
}

/// Values outside the selected profile are refused at the owning container:
/// SC1 only, no ProtectionHook, stack monitoring and ARTI always on, a
/// software system counter and unsynchronized schedule tables.
#[test]
fn os_policy_values_outside_the_profile_are_rejected() {
    for (tables, owner, name, value, code, object) in [
        // Rejects: ECUC_Os_00259
        (
            false,
            "OperatingSystem",
            "OsScalabilityClass",
            "SC2",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/OperatingSystem",
        ),
        (
            false,
            "OperatingSystem",
            "OsScalabilityClass",
            "SC3",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/OperatingSystem",
        ),
        (
            false,
            "OperatingSystem",
            "OsScalabilityClass",
            "SC4",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/OperatingSystem",
        ),
        // Rejects: ECUC_Os_00214
        (
            false,
            "Hooks",
            "OsProtectionHook",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/OperatingSystem/Hooks",
        ),
        // Rejects: ECUC_Os_00307
        (
            false,
            "OperatingSystem",
            "OsStackMonitoring",
            "false",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/OperatingSystem",
        ),
        // Rejects: ECUC_Os_00406
        (
            false,
            "OperatingSystem",
            "OsUseArti",
            "false",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/OperatingSystem",
        ),
        // Rejects: ECUC_Os_00255
        (
            false,
            "SystemCounter",
            "OsCounterType",
            "HARDWARE",
            "COUNTER_PROFILE",
            "/Configuration/Os/SystemCounter",
        ),
        // Rejects: ECUC_Os_00056
        (
            true,
            "Autostart",
            "OsScheduleTableAutostartType",
            "SYNCHRON",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/Table_Work/Autostart",
        ),
        // Rejects: ECUC_Os_00065
        (
            true,
            "Sync",
            "OsScheduleTblSyncStrategy",
            "EXPLICIT",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/Table_Work/Sync",
        ),
        (
            true,
            "Sync",
            "OsScheduleTblSyncStrategy",
            "IMPLICIT",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/Table_Work/Sync",
        ),
    ] {
        let mut sources = if tables {
            schedule_table_variant()
        } else {
            single_component_sources()
        };
        parameter(&mut sources, owner, name, value);
        rejected_at(&sources, code, "ecuc.arxml", object);
    }
    // OsLockTrustedFunctionCall has no effect without trusted functions.
    let mut unlocked = single_component_sources();
    parameter(
        &mut unlocked,
        "OperatingSystem",
        "OsLockTrustedFunctionCall",
        "false",
    );
    build(&unlocked).unwrap_or_else(|issues| panic!("{issues:?}"));
}

/// Appends a copy of the OS container `original` named `copy`.
fn copy_os_container(sources: &mut [InputSource], original: &str, copy: &str) {
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", original),
        |text| {
            let renamed = text.replacen(
                &format!("<SHORT-NAME>{original}</SHORT-NAME>"),
                &format!("<SHORT-NAME>{copy}</SHORT-NAME>"),
                1,
            );
            format!("{text}{renamed}")
        },
    );
}

#[test]
fn sc1_tasks_modes_and_resource_links_are_validated_and_emitted() {
    use crate::support::os_variants;
    let sources = os_variants::sc1_tasks_variant();
    let plan = build(&sources).unwrap();
    let description = plan.description();
    let os = &description.schedule.os;
    assert_eq!(description.schedule.task, "/Configuration/Os/Task_Ecu");
    assert_eq!(
        os.tasks
            .iter()
            .map(|task| (
                task.priority,
                task.activation,
                task.modes,
                task.nonpreemptive
            ))
            .collect::<Vec<_>>(),
        [
            (1, 1, 3, false),
            (2, 1, 1, false),
            (3, 1, 2, true),
            (5, 1, 3, false),
            (4, 2, 0, false)
        ]
    );
    assert_eq!(
        os.resources
            .iter()
            .map(|resource| (
                resource.ceiling,
                resource.access,
                resource.link,
                resource.root_slot
            ))
            .collect::<Vec<_>>(),
        [(5, 12, None, 0), (5, 0, Some(0), 0), (5, 20, Some(1), 0)]
    );
    assert_eq!(
        (
            os.internal_resources[0].id,
            os.internal_resources[0].ceiling
        ),
        (1, 4)
    );
    let files = prepared_pipeline_files(&plan);
    let arti = os_variants::file(&files, "generated/descriptions/Os_Arti.arxml");
    let xml = roxmltree::Document::parse(arti).unwrap();
    for (name, value) in [
        (
            "Task4CurrentActivationsExpression",
            "Os_ArtiTasks[4].activations",
        ),
        ("TaskStacksAddress4Expression", "Os_ArtiTaskStacks[4]"),
        (
            "OS_RESOURCE_ID_GateServiceLockerExpression",
            "Os_ArtiResourceOwners[0]",
        ),
    ] {
        let item = xml
            .descendants()
            .find(|node| named(*node, "ECUC-CONTAINER-VALUE", name))
            .unwrap();
        assert!(
            item.descendants().any(|node| node.text() == Some(value)),
            "{name}"
        );
    }
    assert!(arti.contains("/Configuration/Os/WorkGroup"));
    assert!(arti.contains("/Configuration/Os/Service"));
}

#[test]
fn invalid_sc1_task_and_resource_configurations_are_rejected() {
    use crate::support::os_variants::{insert_os, replaced, resource, sc1_tasks_variant, task};
    for (name, activation, event) in [
        ("Task_Overflow", "33", None),
        ("Task_Extended", "2", Some("Ev_Work")),
    ] {
        let mut sources = single_component_sources();
        insert_os(
            &mut sources,
            &task(name, "0", activation, "NON", event, &[], &[]),
        );
        rejected_at(
            &sources,
            "TASK_PROFILE",
            "ecuc.arxml",
            &format!("/Configuration/Os/{name}"),
        );
    }
    let mut sources = single_component_sources();
    let extra: String = (1..=15)
        .map(|id| {
            task(
                &format!("Task_Spare_{id:02}"),
                "4294967295",
                "1",
                "FULL",
                None,
                &[],
                &[],
            )
        })
        .collect();
    insert_os(&mut sources, &extra);
    assert_eq!(
        build(&sources)
            .unwrap()
            .description()
            .schedule
            .os
            .tasks
            .len(),
        16
    );
    insert_os(
        &mut sources,
        &task("Task_Spare_16", "0", "1", "FULL", None, &[], &[]),
    );
    rejected_at(
        &sources,
        "OS_TASK_CAPACITY",
        "ecuc.arxml",
        "/Configuration/Os/Task_Spare_16",
    );
    let mut sources = sc1_tasks_variant();
    add_os_container(&mut sources, "ZThirdMode", "OsAppMode", "");
    rejected_at(
        &sources,
        "OS_APP_MODE_CAPACITY",
        "ecuc.arxml",
        "/Configuration/Os/ZThirdMode",
    );

    let mut sources = sc1_tasks_variant();
    parameter(&mut sources, "Task_Worker", "OsTaskSchedule", "NON");
    rejected_at(
        &sources,
        "OS_TASK_RESOURCE",
        "ecuc.arxml",
        "/Configuration/Os/Task_Worker",
    );
    let mut sources = single_component_sources();
    insert_os(
        &mut sources,
        &task(
            "Task_BadPriority",
            "4294967296",
            "1",
            "FULL",
            None,
            &[],
            &[],
        ),
    );
    rejected_at(
        &sources,
        "VALUE_RANGE",
        "ecuc.arxml",
        "/Configuration/Os/Task_BadPriority",
    );

    let sources = sc1_tasks_variant();
    for (from, to) in [("Gate", "GateService"), ("Gate", "WorkGroup")] {
        let changed = replaced(
            &sources,
            &resource("GateAlias", "LINKED", Some(from)),
            &resource("GateAlias", "LINKED", Some(to)),
        );
        rejected_at(
            &changed,
            "OS_RESOURCE_LINK",
            "ecuc.arxml",
            "/Configuration/Os/GateAlias",
        );
    }
    let changed = replaced(
        &sources,
        &resource("GateAlias", "LINKED", Some("Gate")),
        &resource("GateAlias", "LINKED", None),
    );
    rejected_at(
        &changed,
        "OS_RESOURCE_LINK",
        "ecuc.arxml",
        "/Configuration/Os/GateAlias",
    );
    let mut sources = single_component_sources();
    let excess: String = (0..3)
        .map(|index| resource(&format!("Internal{index}"), "INTERNAL", None))
        .collect();
    insert_os(&mut sources, &excess);
    rejected_at(
        &sources,
        "OS_RESOURCE_CAPACITY",
        "ecuc.arxml",
        "/Configuration/Os/Internal2",
    );
    let mut sources = single_component_sources();
    let excess: String = (0..9)
        .map(|index| resource(&format!("Standard{index}"), "STANDARD", None))
        .collect();
    insert_os(&mut sources, &excess);
    rejected_at(
        &sources,
        "OS_RESOURCE_CAPACITY",
        "ecuc.arxml",
        "/Configuration/Os/Standard8",
    );
}

/// The phase-two timing boundaries and the ECU owner input role still apply.
#[test]
fn unsupported_sc1_timing_shapes_are_rejected() {
    const TASK: &str = "/Configuration/Os/Task_Ecu";
    // Rejects: ECUC_Os_00030
    let mut sources = single_component_sources();
    parameter(&mut sources, "SystemCounter", "OsSecondsPerTick", "0.01");
    rejected_at(
        &sources,
        "COUNTER_PROFILE",
        "ecuc.arxml",
        "/Configuration/Os/SystemCounter",
    );
    // The alarm period is the period of the RTE events mapped to it; a cycle
    // that differs is refused at the mapped event.
    // Rejects: ECUC_Os_00012
    let mut sources = single_component_sources();
    parameter(&mut sources, "Alarm_Work", "OsAlarmCycleTime", "2");
    rejected_at(
        &sources,
        "PERIOD_ALARM_CONFLICT",
        "bsw.arxml",
        "/AUTOSAR_Can/Can/Behavior/Can_MainFunction_BusOff_1ms",
    );
    // Rejects: ECUC_Os_00078
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-REFERENCE-VALUE")
                && node.descendants().any(|child| {
                    child.has_tag_name("VALUE-REF")
                        && child.text() == Some("/Configuration/Os/Ev_IO")
                })
        },
        |_| String::new(),
    );
    rejected_at(&sources, "TASK_PROFILE", "ecuc.arxml", TASK);
    // Rejects: ECUC_Os_00003
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "Autostart")
                && node
                    .ancestors()
                    .any(|ancestor| named(ancestor, "ECUC-CONTAINER-VALUE", "Alarm_Work"))
        },
        |_| String::new(),
    );
    rejected_at(
        &sources,
        "PERIOD_ALARM_CONFLICT",
        "ecuc.arxml",
        "/Configuration/Os/Alarm_Work",
    );
    let mut sources = schedule_table_variant();
    parameter(
        &mut sources,
        "Table_Work",
        "OsScheduleTableRepeating",
        "false",
    );
    rejected_at(
        &sources,
        "PERIOD_SCHEDULE_TABLE_CONFLICT",
        "ecuc.arxml",
        "/Configuration/Os/Table_Work",
    );
    let mut sources = schedule_table_variant();
    copy_os_container(&mut sources, "Point", "SecondPoint");
    rejected_at(
        &sources,
        "OS_EXPIRY_OFFSET",
        "ecuc.arxml",
        "/Configuration/Os/Table_Work/SecondPoint",
    );
}

/// The default application mode is mandatory even when custom modes are configured.
// Verifies: ECUC_Os_00022
#[test]
fn default_application_mode_is_required() {
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| node.has_tag_name("AUTOSAR"),
        |text| text.replace("OSDEFAULTAPPMODE", "NormalMode"),
    );
    rejected_at(
        &sources,
        "OS_DEFAULT_APP_MODE_REQUIRED",
        "ecuc.arxml",
        "/Configuration/Os/NormalMode",
    );
}

#[test]
fn unused_events_and_unmapped_triggers_for_the_ecu_owner_are_rejected() {
    for (original, extra, code) in [
        ("Alarm_Work", "Alarm_Spare", "OS_TIMING_OWNER_EVENT"),
        ("Ev_Work", "Ev_Spare", "OS_OBJECT_UNUSED"),
    ] {
        let mut sources = single_component_sources();
        copy_os_container(&mut sources, original, extra);
        rejected_at(
            &sources,
            code,
            "ecuc.arxml",
            &format!("/Configuration/Os/{extra}"),
        );
    }
    let mut sources = schedule_table_variant();
    copy_os_container(&mut sources, "Table_Work", "Table_Spare");
    rejected_at(
        &sources,
        "OS_TIMING_OWNER_EVENT",
        "ecuc.arxml",
        "/Configuration/Os/Table_Spare/Point",
    );
}

#[test]
fn sc1_general_timing_is_part_of_the_validated_plan() {
    let sources = sc1_timing_variant();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let description = plan.description();
    let timing = &description.schedule.timing;
    let counters = timing
        .counters
        .iter()
        .map(|counter| {
            (
                counter.path.rsplit('/').next().unwrap(),
                counter.id,
                counter.hardware,
            )
        })
        .collect::<Vec<_>>();
    assert_eq!(
        counters,
        [
            ("SystemCounter", 0, false),
            ("Hardware", 1, true),
            ("Secondary", 2, false)
        ]
    );
    assert_eq!(timing.counters[2].constants[0].ticks, 3);
    assert_eq!(timing.alarms.len(), 6);
    assert_eq!(timing.tables.len(), 2);
    assert_eq!(
        timing.tables[0]
            .points
            .iter()
            .map(|point| point.offset)
            .collect::<Vec<_>>(),
        [0, 2]
    );
    assert_eq!(timing.tables[0].points[0].actions.len(), 2);
    assert_eq!(timing.tables[1].autostart.as_ref().unwrap().modes, 3);
    assert_eq!(description.additional_counter_services.len(), 2);
    for (id, counter) in timing.counters.iter().enumerate() {
        assert!(
            description
                .handles
                .iter()
                .any(|handle| handle.domain == "os_counter"
                    && handle.path == counter.path
                    && handle.handle as usize == id)
        );
    }
}

#[test]
fn invalid_general_os_timing_is_rejected_at_the_source() {
    for (owner, field, value, code, object) in [
        (
            "Secondary",
            "OsCounterMinCycle",
            "32",
            "COUNTER_PROFILE",
            "Secondary",
        ),
        (
            "Hardware",
            "OsSecondsPerTick",
            "0.002",
            "COUNTER_PROFILE",
            "Hardware",
        ),
        (
            "SecondaryThreshold",
            "OsTimeValue",
            "0",
            "OS_TIME_CONSTANT",
            "Secondary/SecondaryThreshold",
        ),
        (
            "SecondaryThreshold",
            "OsTimeValue",
            "0.0001",
            "OS_TIME_CONSTANT",
            "Secondary/SecondaryThreshold",
        ),
        (
            "SecondaryThreshold",
            "OsTimeValue",
            "0.08",
            "OS_TIME_CONSTANT",
            "Secondary/SecondaryThreshold",
        ),
        (
            "Alarm_Activation",
            "OsAlarmAlarmTime",
            "32",
            "OS_TIMING_AUTOSTART",
            "Alarm_Activation/Autostart",
        ),
        (
            "Alarm_Activation",
            "OsAlarmCycleTime",
            "1",
            "OS_ALARM_CYCLE",
            "Alarm_Activation/Autostart",
        ),
        (
            "Table_Repeat",
            "OsScheduleTableDuration",
            "3",
            "OS_SCHEDULE_FINAL_DELAY",
            "Table_Repeat",
        ),
        (
            "RepeatLast",
            "OsScheduleTblExpPointOffset",
            "1",
            "OS_EXPIRY_OFFSET",
            "Table_Repeat/RepeatLast",
        ),
    ] {
        let mut sources = sc1_timing_variant();
        parameter(&mut sources, owner, field, value);
        rejected_at(
            &sources,
            code,
            "ecuc.arxml",
            &format!("/Configuration/Os/{object}"),
        );
    }
    let sources = sc1_timing_variant();
    let source = |name| format!("/Configuration/Os/{name}</VALUE-REF>");
    for (before, after, code, object) in [
        (
            "Task_Observer",
            "Task_Activation",
            "OS_TIMING_TASK_ACTION",
            "Alarm_Observer/Action/SetEvent",
        ),
        (
            "Secondary",
            "Hardware",
            "OS_ALARM_INCREMENT_HARDWARE",
            "Alarm_Drive/Action/Increment",
        ),
        // Verifies: SWS_Os_00303
        ("Secondary", "SystemCounter", "SWS_Os_00303", "Alarm_Drive"),
    ] {
        let mut changed = sources.clone();
        let container = if before == "Task_Observer" {
            "Alarm_Observer"
        } else {
            "Alarm_Drive"
        };
        xml_edit(
            &mut changed,
            "ecuc.arxml",
            |node| named(node, "ECUC-CONTAINER-VALUE", container),
            |text| text.replace(&source(before), &source(after)),
        );
        rejected_at(
            &changed,
            code,
            "ecuc.arxml",
            &format!("/Configuration/Os/{object}"),
        );
    }
}

#[test]
fn sc1_timing_capacity_and_indirect_increment_cycles_are_rejected() {
    for (original, count, code) in [
        ("Hardware", 6, "OS_COUNTER_CAPACITY"),
        ("Alarm_Manual", 11, "OS_ALARM_CAPACITY"),
    ] {
        let mut sources = sc1_timing_variant();
        for index in 0..count {
            copy_os_container(&mut sources, original, &format!("ZTiming{index:02}"));
        }
        rejected_at(
            &sources,
            code,
            "ecuc.arxml",
            &format!("/Configuration/Os/ZTiming{:02}", count - 1),
        );
    }

    let mut sources = sc1_timing_variant();
    copy_os_container(&mut sources, "Alarm_Drive", "Alarm_Return");
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "Alarm_Return"),
        |text| {
            text.replace("/Configuration/Os/SystemCounter", "/Configuration/Os/Swap")
                .replace(
                    "/Configuration/Os/Secondary",
                    "/Configuration/Os/SystemCounter",
                )
                .replace("/Configuration/Os/Swap", "/Configuration/Os/Secondary")
                .replace(
                    "/OsAlarmCycleTime</DEFINITION-REF><VALUE>1</VALUE>",
                    "/OsAlarmCycleTime</DEFINITION-REF><VALUE>2</VALUE>",
                )
        },
    );
    for alarm in ["Alarm_Drive", "Alarm_Return"] {
        rejected_at(
            &sources,
            "SWS_Os_00303",
            "ecuc.arxml",
            &format!("/Configuration/Os/{alarm}"),
        );
    }
}

#[test]
fn counter_macros_keep_compatibility_aliases_and_reject_colliding_names() {
    let mut sources = sc1_timing_variant();
    let scratch = Scratch::new();
    let (_, files) = project(&sources, &scratch.0, BuildTarget::LinuxX64ControlledV1);
    let header = super::collapse_c_ws(file(&files, "generated/include/Os_Counter.h"));
    for prefix in ["OSMAXALLOWEDVALUE", "OSTICKSPERBASE", "OSMINCYCLE"] {
        assert!(header.contains(&format!(
            "#define {prefix}_OS_COUNTER_ID_Hardware {prefix}_Hardware"
        )));
    }
    copy_os_container(&mut sources, "Hardware", "OS_COUNTER_ID_Hardware");
    rejected_at(
        &sources,
        "OS_COUNTER_MACRO_COLLISION",
        "ecuc.arxml",
        "/Configuration/Os/OS_COUNTER_ID_Hardware",
    );
}

#[test]
fn time_constants_cannot_shadow_generated_os_names() {
    for name in [
        "OS_COUNTER_ID_Secondary",
        "OSMAXALLOWEDVALUE_Secondary",
        "OSTICKSPERBASE_OS_COUNTER_ID_Secondary",
        "OSTICKDURATION",
        "OS_TICKS2MS_Secondary",
        "OS_ALARM_ID_Alarm_Manual",
        "OS_SCHEDULE_TABLE_ID_Table_Once",
        "OS_TASK_ID_Task_Once",
        "OS_EVENT_MASK_Ev_First",
        "OS_APP_MODE_Service",
    ] {
        let sources = replaced(
            &sc1_timing_variant(),
            "<SHORT-NAME>SecondaryThreshold</SHORT-NAME>",
            &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
        );
        rejected_at(
            &sources,
            "OS_TIME_CONSTANT_NAME",
            "ecuc.arxml",
            &format!("/Configuration/Os/Secondary/{name}"),
        );
    }
    let mut sources = sc1_tasks_variant();
    let constant = subtree(
        &sc1_timing_variant(),
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "SecondaryThreshold",
    );
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "SystemCounter"),
        |text| {
            let constant = constant.replace("SecondaryThreshold", "OS_RESOURCE_ID_Gate");
            text.replace(
                "</PARAMETER-VALUES>",
                &format!("</PARAMETER-VALUES><SUB-CONTAINERS>{constant}</SUB-CONTAINERS>"),
            )
        },
    );
    rejected_at(
        &sources,
        "OS_TIME_CONSTANT_NAME",
        "ecuc.arxml",
        "/Configuration/Os/SystemCounter/OS_RESOURCE_ID_Gate",
    );
}

#[test]
fn alarm_callbacks_reserve_os_symbols_and_may_share_an_application_body() {
    for name in [
        "GetCounterValue",
        "StartOS",
        "Os_TaskEntry_OS_TASK_ID_Task_Ecu",
        "configured_alarms",
        "Ingress_Periodic",
    ] {
        let mut sources = sc1_timing_variant();
        parameter(&mut sources, "Callback", "OsAlarmCallbackName", name);
        rejected_at(
            &sources,
            "OS_ALARM_CALLBACK",
            "ecuc.arxml",
            "/Configuration/Os/Alarm_Manual/Action/Callback",
        );
    }
    let mut sources = sc1_timing_variant();
    copy_os_container(&mut sources, "Alarm_Manual", "Alarm_SharedCallback");
    let scratch = Scratch::new();
    let (_, files) = project(&sources, &scratch.0, BuildTarget::LinuxX64ControlledV1);
    let config = file(&files, "generated/src/Ecu_Config.c");
    assert_eq!(
        config
            .matches("OS_SEC_CODE void TimingCallback(void);")
            .count(),
        1
    );
    assert_eq!(config.matches("&TimingCallback").count(), 2);
}

#[test]
fn long_decimal_trailing_zeros_preserve_counter_resolution_and_rounding() {
    let mut sources = sc1_timing_variant();
    let padding = "0".repeat(80);
    parameter(
        &mut sources,
        "SystemCounter",
        "OsSecondsPerTick",
        &format!("0.001{padding}"),
    );
    parameter(
        &mut sources,
        "SecondaryThreshold",
        "OsTimeValue",
        &format!("625{padding}e-85"),
    );
    let plan = build(&sources).unwrap();
    assert_eq!(
        plan.description().schedule.timing.counters[0].tick_nanoseconds,
        Some(1_000_000)
    );
    assert_eq!(
        plan.description().schedule.timing.counters[2].constants[0].ticks,
        3
    );
}

#[test]
fn alarms_and_tables_cannot_reactivate_the_resident_ecu_owner() {
    for (container, from, path) in [
        (
            "Alarm_Activation",
            "Task_Activation",
            "Alarm_Activation/Action/Activate",
        ),
        ("Table_Once", "Task_Once", "Table_Once/First/Activate"),
    ] {
        let mut sources = sc1_timing_variant();
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| named(node, "ECUC-CONTAINER-VALUE", container),
            |text| {
                text.replace(
                    &format!("/Configuration/Os/{from}</VALUE-REF>"),
                    "/Configuration/Os/Task_Ecu</VALUE-REF>",
                )
            },
        );
        rejected_at(
            &sources,
            "OS_TIMING_TASK_ACTION",
            "ecuc.arxml",
            &format!("/Configuration/Os/{path}"),
        );
    }
}

#[test]
fn alarm_actions_accept_direct_and_wrapped_forms_but_refuse_mixed_forms() {
    let wrapped = single_component_sources();
    let plan = build(&wrapped).unwrap();
    let wrapper = |node: roxmltree::Node<'_, '_>| {
        named(node, "ECUC-CONTAINER-VALUE", "Action")
            && node
                .ancestors()
                .any(|ancestor| named(ancestor, "ECUC-CONTAINER-VALUE", "Alarm_Work"))
    };
    let contents = |text: &str| {
        text.split_once("<SUB-CONTAINERS>")
            .unwrap()
            .1
            .rsplit_once("</SUB-CONTAINERS>")
            .unwrap()
            .0
            .to_owned()
    };
    let mut direct = wrapped.clone();
    xml_edit(&mut direct, "ecuc.arxml", wrapper, contents);
    let direct_plan = build(&direct).unwrap();
    assert_eq!(
        serde_json::to_value(&direct_plan.description().schedule.timing).unwrap(),
        serde_json::to_value(&plan.description().schedule.timing).unwrap()
    );

    let mut mixed = wrapped;
    xml_edit(&mut mixed, "ecuc.arxml", wrapper, |text| {
        format!("{text}{}", contents(text))
    });
    rejected_with(
        &mixed,
        ("OS_ALARM_ACTION", "MULTIPLICITY"),
        "ecuc.arxml",
        "/Configuration/Os/Alarm_Work",
    );
}

/// Verifies: ECUC_Os_00032, 00371
#[test]
fn gpt_os_driver_hardware_counter_binding_and_generation_contracts() {
    use autosar_config_core::arxml::DeliveryMode;
    use autosar_config_core::prepared::prepare_ecu_project_for_mode;

    let scratch = Scratch::new();
    let sources = gpt_hardware_counter_variant();
    let plan = build(&sources).unwrap();
    let gpt = plan.description().gpt.as_ref().unwrap();
    assert_eq!(gpt.channels.len(), 2);
    assert!(gpt.channels[0].continuous);
    assert!(!gpt.channels[1].continuous);

    let gpt_counter = plan
        .description()
        .schedule
        .timing
        .counters
        .iter()
        .find(|counter| counter.path.ends_with("/GptHwCounter"))
        .unwrap();
    let driver = gpt_counter.gpt_driver.as_ref().unwrap();
    assert_eq!(driver.channel_id, 0);
    assert_eq!(driver.target_ticks, 2);
    assert_eq!(
        driver.notification_symbol,
        "Os_GptNotification_GptHwCounter"
    );
    assert_eq!(gpt_counter.tick_nanoseconds, Some(2_000_000));

    let gpt_dir = scratch.0.join("gpt");
    std::fs::create_dir_all(&gpt_dir).unwrap();
    let (_, standalone_files) = project(&sources, &gpt_dir, BuildTarget::LinuxX64ControlledV1);
    let gpt_cfg = super::collapse_c_ws(file(&standalone_files, "generated/include/Gpt_Cfg.h"));
    assert!(gpt_cfg.contains("#define GPT_DEV_ERROR_DETECT STD_ON"));
    assert!(gpt_cfg.contains("#define GPT_CHANNEL_COUNT 2u"));
    assert!(gpt_cfg.contains("#define GptConf_GptChannelConfiguration_GptCh_Os2ms 0u"));
    assert!(gpt_cfg.contains("#define GptConf_GptChannelConfiguration_GptCh_OneShot 1u"));
    assert!(gpt_cfg.contains("GPT_SEC_CODE void Os_GptNotification_GptHwCounter(void);"));

    let gpt_pbcfg = file(&standalone_files, "generated/src/Gpt_PBcfg.c");
    assert!(gpt_pbcfg.contains("GptConf_GptChannelConfiguration_GptCh_Os2ms"));
    assert!(gpt_pbcfg.contains("GPT_CH_MODE_CONTINUOUS"));
    assert!(gpt_pbcfg.contains("GPT_CH_MODE_ONESHOT"));
    assert!(gpt_pbcfg.contains("&Os_GptNotification_GptHwCounter"));

    let ecu_cfg = super::collapse_c_ws(file(&standalone_files, "generated/src/Ecu_Config.c"));
    assert!(ecu_cfg.contains(".external_driver = 1u"));
    assert!(ecu_cfg.contains(".hardware_tick = &Ecu_GptHardwareTick"));
    assert!(ecu_cfg.contains("Gpt_HostAdvanceNanoseconds(UINT64_C(1000000));"));
    assert!(ecu_cfg.contains("Os_TargetAdvanceHardwareCounter(OS_COUNTER_ID_GptHwCounter)"));

    let runtime_cfg = file(&standalone_files, "generated/src/Ecu_RuntimeConfig.c");
    assert!(runtime_cfg.contains("Gpt_Init(&Gpt_Config);"));
    assert!(
        runtime_cfg
            .contains("Gpt_EnableNotification(GptConf_GptChannelConfiguration_GptCh_Os2ms);")
    );
    assert!(
        runtime_cfg.contains("Gpt_StartTimer(GptConf_GptChannelConfiguration_GptCh_Os2ms, 2u);")
    );
    assert!(runtime_cfg.contains("Gpt_StopTimer(GptConf_GptChannelConfiguration_GptCh_Os2ms);"));
    assert!(runtime_cfg.contains("Gpt_DeInit();"));

    // Config-Only mode emits pure standard C99 Gpt_Cfg.h / Gpt_PBcfg.c / Gpt_MemMap.h / SchM_Gpt.h
    // with zero host headers or Ecu_Config.c.
    let config_only = prepare_ecu_project_for_mode(
        &plan,
        BuildTarget::LinuxX64ControlledV1,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .into_files();
    assert!(
        config_only
            .iter()
            .any(|(p, _)| p == "generated/include/Gpt_Cfg.h")
    );
    assert!(
        config_only
            .iter()
            .any(|(p, _)| p == "generated/src/Gpt_PBcfg.c")
    );
    assert!(
        config_only
            .iter()
            .any(|(p, _)| p == "generated/include/Gpt_MemMap.h")
    );
    assert!(
        config_only
            .iter()
            .any(|(p, _)| p == "generated/include/SchM_Gpt.h")
    );
    assert!(!config_only.iter().any(|(p, _)| p.contains("Gpt_Host")));
    assert!(
        !config_only
            .iter()
            .any(|(p, _)| p == "generated/src/Ecu_Config.c")
    );

    // Projects without Gpt remain 100% backward-compatible with zero Gpt files emitted.
    let legacy_dir = scratch.0.join("legacy");
    std::fs::create_dir_all(&legacy_dir).unwrap();
    let (_, legacy_files) = project(
        &single_component_sources(),
        &legacy_dir,
        BuildTarget::LinuxX64ControlledV1,
    );
    assert!(!legacy_files.iter().any(|(p, _)| p.contains("Gpt")));
    let legacy_ecu_cfg = super::collapse_c_ws(file(&legacy_files, "generated/src/Ecu_Config.c"));
    assert!(legacy_ecu_cfg.contains(".hardware_tick = NULL"));
    assert!(!legacy_ecu_cfg.contains(".external_driver = 1u"));
}

#[test]
fn gpt_and_os_driver_rejection_boundaries() {
    // 1. Software counter with OsDriver is rejected at OsDriver (ECUC_Os_00371).
    let mut software_driver = gpt_hardware_counter_variant();
    xml_edit(
        &mut software_driver,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "SystemCounter"),
        |text| {
            text.replacen(
                "</ECUC-CONTAINER-VALUE>",
                &format!(
                    "{}</ECUC-CONTAINER-VALUE>",
                    os_driver_xml(Some("/Configuration/Gpt/ChannelConfigSet/GptCh_Os2ms"))
                ),
                1,
            )
        },
    );
    rejected_at(
        &software_driver,
        "OS_COUNTER_DRIVER_TYPE",
        "ecuc.arxml",
        "/Configuration/Os/SystemCounter/OsDriver",
    );

    // 2. Empty OsDriver without OsGptChannelRef is rejected at OsDriver.
    let mut empty_driver = counter_variant(false, 65535);
    insert_os(
        &mut empty_driver,
        &timing_counter("EmptyDriverHw", true, "0.001", &os_driver_xml(None)),
    );
    rejected_at(
        &empty_driver,
        "OS_COUNTER_DRIVER_UNSUPPORTED",
        "ecuc.arxml",
        "/Configuration/Os/EmptyDriverHw/OsDriver",
    );

    // 3. Dangling OsGptChannelRef is rejected at source.
    let mut dangling = gpt_hardware_counter_variant();
    dangling = replaced(
        &dangling,
        "/Configuration/Gpt/ChannelConfigSet/GptCh_Os2ms",
        "/Configuration/Gpt/ChannelConfigSet/GptCh_Missing",
    );
    rejected_at(
        &dangling,
        "REFERENCE_UNRESOLVED",
        "ecuc.arxml",
        "/Configuration/Os/GptHwCounter/OsDriver",
    );

    // 4. Two OsCounters sharing the same GptChannelConfiguration is rejected.
    let mut shared = gpt_hardware_counter_variant();
    insert_os(
        &mut shared,
        &timing_counter(
            "ZDuplicateGptHw",
            true,
            "0.002",
            &os_driver_xml(Some("/Configuration/Gpt/ChannelConfigSet/GptCh_Os2ms")),
        ),
    );
    rejected_at(
        &shared,
        "OS_GPT_CHANNEL_CONFLICT",
        "ecuc.arxml",
        "/Configuration/Os/ZDuplicateGptHw/OsDriver",
    );

    // 5. OsGptChannelRef targeting a GPT_CH_MODE_ONESHOT channel is rejected.
    let mut oneshot_ref = gpt_hardware_counter_variant();
    oneshot_ref = replaced(
        &oneshot_ref,
        "/Configuration/Gpt/ChannelConfigSet/GptCh_Os2ms",
        "/Configuration/Gpt/ChannelConfigSet/GptCh_OneShot",
    );
    rejected_at(
        &oneshot_ref,
        "OS_GPT_CHANNEL_MODE",
        "ecuc.arxml",
        "/Configuration/Os/GptHwCounter/OsDriver",
    );

    // 6. Non-integer tick period (0.0015 s at 1000 Hz = 1.5 ticks) is rejected.
    let mut bad_period = gpt_hardware_counter_variant();
    bad_period = replaced(&bad_period, "<VALUE>0.002</VALUE>", "<VALUE>0.0015</VALUE>");
    rejected_at(
        &bad_period,
        "OS_GPT_TIMING_MISMATCH",
        "ecuc.arxml",
        "/Configuration/Os/GptHwCounter/OsDriver",
    );

    // 7. Target ticks exceeding GptChannelTickValueMax (2000 ticks > max 1000) is rejected.
    let mut exceeds_max = gpt_hardware_counter_variant();
    exceeds_max = replaced(&exceeds_max, "<VALUE>0.002</VALUE>", "<VALUE>2.0</VALUE>");
    rejected_at(
        &exceeds_max,
        "OS_GPT_TIMING_MISMATCH",
        "ecuc.arxml",
        "/Configuration/Os/GptHwCounter/OsDriver",
    );

    // 8. Conflicting custom GptNotification on OS-bound channel is rejected.
    let mut bad_notif = counter_variant(false, 65535);
    let ch_custom = gpt_channel_xml(
        "GptCh_Os2ms",
        "0",
        "GPT_CH_MODE_CONTINUOUS",
        "1000",
        "1000",
        "false",
        Some("User_CustomTimerCbk"),
    );
    insert_ecuc_module(
        &mut bad_notif,
        &gpt_module_xml(
            &ch_custom,
            "true",
            "false",
            "false",
            "GPT_PREDEF_TIMER_1US_DISABLED",
            "false",
        ),
    );
    insert_os(
        &mut bad_notif,
        &timing_counter(
            "GptHwCounter",
            true,
            "0.002",
            &os_driver_xml(Some("/Configuration/Gpt/ChannelConfigSet/GptCh_Os2ms")),
        ),
    );
    rejected_at(
        &bad_notif,
        "OS_GPT_NOTIFICATION_CONFLICT",
        "ecuc.arxml",
        "/Configuration/Os/GptHwCounter/OsDriver",
    );

    // 9. GptEnableDisableNotificationApi=false on OS-bound channel is rejected.
    let mut notif_disabled = counter_variant(false, 65535);
    let ch_plain = gpt_channel_xml(
        "GptCh_Os2ms",
        "0",
        "GPT_CH_MODE_CONTINUOUS",
        "1000",
        "1000",
        "false",
        None,
    );
    insert_ecuc_module(
        &mut notif_disabled,
        &gpt_module_xml(
            &ch_plain,
            "false",
            "false",
            "false",
            "GPT_PREDEF_TIMER_1US_DISABLED",
            "false",
        ),
    );
    insert_os(
        &mut notif_disabled,
        &timing_counter(
            "GptHwCounter",
            true,
            "0.002",
            &os_driver_xml(Some("/Configuration/Gpt/ChannelConfigSet/GptCh_Os2ms")),
        ),
    );
    rejected_at(
        &notif_disabled,
        "OS_GPT_NOTIFICATION_API_DISABLED",
        "ecuc.arxml",
        "/Configuration/Os/GptHwCounter/OsDriver",
    );

    // 10. Duplicate GptChannelId is rejected at second channel.
    let mut dup_id = counter_variant(false, 65535);
    let ch_a = gpt_channel_xml(
        "GptCh_A",
        "3",
        "GPT_CH_MODE_CONTINUOUS",
        "1000",
        "1000",
        "false",
        None,
    );
    let ch_b = gpt_channel_xml(
        "GptCh_B",
        "3",
        "GPT_CH_MODE_CONTINUOUS",
        "1000",
        "1000",
        "false",
        None,
    );
    insert_ecuc_module(
        &mut dup_id,
        &gpt_module_xml(
            &format!("{ch_a}{ch_b}"),
            "true",
            "false",
            "false",
            "GPT_PREDEF_TIMER_1US_DISABLED",
            "false",
        ),
    );
    rejected_at(
        &dup_id,
        "GPT_CHANNEL_ID_DUPLICATE",
        "ecuc.arxml",
        "/Configuration/Gpt/ChannelConfigSet/GptCh_B",
    );

    // 11. Unsupported wakeup / predef timer parameters are rejected at owning container.
    // Rejects: ECUC_Gpt_00311 => SWS_Gpt_00127
    // Rejects: ECUC_Gpt_00320 => SWS_Gpt_00289, 00290
    // Rejects: ECUC_Gpt_00322 => SWS_Gpt_00328
    // Rejects: ECUC_Gpt_00334, ECUC_Gpt_00335 => SWS_Gpt_00394
    for (wakeup, wakeup_api, predef_100us, predef_1us, report_wakeup, object) in [
        (
            "true",
            "false",
            "false",
            "GPT_PREDEF_TIMER_1US_DISABLED",
            "false",
            "/Configuration/Gpt/ChannelConfigSet/GptCh_A",
        ),
        (
            "false",
            "true",
            "false",
            "GPT_PREDEF_TIMER_1US_DISABLED",
            "false",
            "/Configuration/Gpt/OptApiServices",
        ),
        (
            "false",
            "false",
            "true",
            "GPT_PREDEF_TIMER_1US_DISABLED",
            "false",
            "/Configuration/Gpt/DriverConfiguration",
        ),
        (
            "false",
            "false",
            "false",
            "GPT_PREDEF_TIMER_1US_16BIT_ENABLED",
            "false",
            "/Configuration/Gpt/DriverConfiguration",
        ),
        (
            "false",
            "false",
            "false",
            "GPT_PREDEF_TIMER_1US_DISABLED",
            "true",
            "/Configuration/Gpt/DriverConfiguration",
        ),
    ] {
        let mut unsupported = counter_variant(false, 65535);
        let ch = gpt_channel_xml(
            "GptCh_A",
            "0",
            "GPT_CH_MODE_CONTINUOUS",
            "1000",
            "1000",
            wakeup,
            None,
        );
        insert_ecuc_module(
            &mut unsupported,
            &gpt_module_xml(
                &ch,
                "true",
                wakeup_api,
                predef_100us,
                predef_1us,
                report_wakeup,
            ),
        );
        rejected_at(
            &unsupported,
            "TARGET_PARAMETER_UNSUPPORTED",
            "ecuc.arxml",
            object,
        );
    }
}
