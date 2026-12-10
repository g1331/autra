//! OS configuration outside the selected SC1 single-core profile is rejected
//! at its source object before generation, never ignored.
use super::single_component::{add_to_container, rejected_at, rejected_with};
use super::*;
use autosar_config_core::integration::InputSource;

const OS: &str = "/AUTOSAR/EcucDefs/Os";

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

/// Containers and parameters of unselected OS features (OS-Applications, ISRs,
/// IOC, memory/timing protection, spinlocks, multicore, alarm actions other
/// than SetEvent, hardware counter drivers, adjustable or precision-bound
/// schedule tables) have no definition in the selected catalog.
#[test]
fn unselected_os_features_have_no_definition() {
    for (name, definition) in [
        // Rejects: ECUC_Os_00114
        ("Application", "OsApplication"),
        // Rejects: ECUC_Os_00041
        ("Isr", "OsIsr"),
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
        // Rejects: ECUC_Os_00371
        (
            false,
            "SystemCounter",
            "OsCounter",
            "/Configuration/Os/SystemCounter",
            "OsDriver",
            "",
        ),
        // Rejects: ECUC_Os_00386
        (
            false,
            "SystemCounter",
            "OsCounter",
            "/Configuration/Os/SystemCounter",
            "OsTimeConstant",
            "",
        ),
        // Rejects: ECUC_Os_00007
        (
            false,
            "Action",
            "OsAlarm/OsAlarmAction",
            "/Configuration/Os/Alarm_Work/Action",
            "OsAlarmActivateTask",
            "",
        ),
        // Rejects: ECUC_Os_00014
        (
            false,
            "Action",
            "OsAlarm/OsAlarmAction",
            "/Configuration/Os/Alarm_Work/Action",
            "OsAlarmCallback",
            "",
        ),
        // Rejects: ECUC_Os_00302
        (
            false,
            "Action",
            "OsAlarm/OsAlarmAction",
            "/Configuration/Os/Alarm_Work/Action",
            "OsAlarmIncrementCounter",
            "",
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
/// software counter, relative autostart and unsynchronized schedule tables.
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
        // Rejects: ECUC_Os_00011
        (
            false,
            "Autostart",
            "OsAlarmAutostartType",
            "ABSOLUTE",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/Os/Alarm_Work/Autostart",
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
        (
            true,
            "Autostart",
            "OsScheduleTableAutostartType",
            "ABSOLUTE",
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

/// Phase two still owns schedule-table task activation.
#[test]
fn schedule_table_task_activation_is_rejected() {
    let mut sources = schedule_table_variant();
    // Rejects: ECUC_Os_00066
    add_to_container(
        &mut sources,
        "Point",
        &format!("{OS}/OsScheduleTable/OsScheduleTableExpiryPoint"),
        "OsScheduleTableTaskActivation",
        "",
        "",
    );
    rejected_with(
        &sources,
        ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
        "ecuc.arxml",
        "/Configuration/Os/Table_Work/Point/OsScheduleTableTaskActivation",
    );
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
    const COUNTER: &str = "/Configuration/Os/SystemCounter";
    for (owner, name, value, code, object) in [
        // Rejects: ECUC_Os_00028
        (
            "SystemCounter",
            "OsCounterMinCycle",
            "2",
            "COUNTER_PROFILE",
            COUNTER,
        ),
        // Rejects: ECUC_Os_00029
        (
            "SystemCounter",
            "OsCounterTicksPerBase",
            "2",
            "COUNTER_PROFILE",
            COUNTER,
        ),
        // Rejects: ECUC_Os_00030
        (
            "SystemCounter",
            "OsSecondsPerTick",
            "0.01",
            "COUNTER_PROFILE",
            COUNTER,
        ),
    ] {
        let mut sources = single_component_sources();
        parameter(&mut sources, owner, name, value);
        rejected_at(&sources, code, "ecuc.arxml", object);
    }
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
    // Rejects: ECUC_Os_00026
    let mut sources = single_component_sources();
    copy_os_container(&mut sources, "SystemCounter", "SpareCounter");
    rejected_at(
        &sources,
        "SCHEDULE_NOT_UNIQUE",
        "ecuc.arxml",
        "/Configuration/Os/SpareCounter",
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
    // Rejects: ECUC_Os_00144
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
    // Rejects: ECUC_Os_00143
    let mut sources = schedule_table_variant();
    copy_os_container(&mut sources, "Point", "SecondPoint");
    rejected_at(
        &sources,
        "PERIOD_SCHEDULE_TABLE_CONFLICT",
        "ecuc.arxml",
        "/Configuration/Os/Table_Work",
    );
    // Rejects: ECUC_Os_00059
    let mut sources = schedule_table_variant();
    copy_os_container(&mut sources, "SetEvent", "SecondSetEvent");
    rejected_at(
        &sources,
        "PERIOD_ALARM_CONFLICT",
        "ecuc.arxml",
        "/Configuration/Os/Table_Work/Point",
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

/// Unused alarms, events and timing tables still fail at their source.
#[test]
fn unused_os_objects_are_rejected() {
    for (original, extra) in [("Alarm_Work", "Alarm_Spare"), ("Ev_Work", "Ev_Spare")] {
        let mut sources = single_component_sources();
        copy_os_container(&mut sources, original, extra);
        rejected_at(
            &sources,
            "OS_OBJECT_UNUSED",
            "ecuc.arxml",
            &format!("/Configuration/Os/{extra}"),
        );
    }
    let mut sources = schedule_table_variant();
    copy_os_container(&mut sources, "Table_Work", "Table_Spare");
    rejected_at(
        &sources,
        "SCHEDULE_TABLE_UNBOUND",
        "ecuc.arxml",
        "/Configuration/Os/Table_Spare",
    );
}
