//! Runnable scheduling, shared OS events and execution constraints.
use super::*;

#[test]
fn shared_os_event_requires_one_effective_period_and_preserves_rejected_sources() {
    let mut sources = conflicting_schedule_sources();
    for reverse in [false, true] {
        if reverse {
            sources.reverse();
        }
        rejects_in_both(&sources, "SCHEDULE_NOT_UNIQUE");
        let issues = build(&sources)
            .err()
            .expect("conflicting schedule accepted");
        assert!(
            issues
                .iter()
                .any(|issue| issue.code == "SCHEDULE_NOT_UNIQUE"
                    && issue.message
                        == autosar_config_core::product_message!(
                            "backend.integration.schedule.shared_event_period_mismatch"
                        )
                    && issue.file.as_deref() == Some("ecuc.arxml")
                    && issue
                        .object
                        .as_deref()
                        .is_some_and(|object| object.contains("/Configuration/Rte/"))),
            "{issues:?}"
        );
    }
    assert_rejected_sources_preserved(&sources);
}

#[test]
fn shared_os_event_accepts_distinct_equivalent_alarm_and_table_triggers() {
    for tables in [false, true] {
        let mut sources = equivalent_schedule_triggers(tables);
        for reverse in [false, true] {
            if reverse {
                sources.reverse();
            }
            assert!(normal_validation(&sources).diagnostics.is_empty());
            let plan = build(&sources).unwrap();
            let app = plan
                .description()
                .schedule
                .entities
                .iter()
                .filter(|entity| entity.application)
                .collect::<Vec<_>>();
            assert!(
                app.iter().all(|entity| entity.period_ms == 10
                    && entity.os_event == "/Configuration/Os/Ev_App")
            );
            if tables {
                let phases = app
                    .iter()
                    .filter_map(|entity| entity.table_start.zip(entity.expiry_offset))
                    .collect::<std::collections::BTreeSet<_>>();
                assert_eq!(phases, std::collections::BTreeSet::from([(10, 0), (8, 2)]));
            } else {
                assert_eq!(
                    app.iter()
                        .map(|entity| entity.trigger())
                        .collect::<std::collections::BTreeSet<_>>()
                        .len(),
                    2
                );
            }
        }
    }
    let mut sources = equivalent_schedule_triggers(true);
    parameter(
        &mut sources,
        "Table_Observe",
        "OsScheduleTblExpPointOffset",
        "1",
    );
    rejects_in_both(&sources, "PERIOD_SCHEDULE_TABLE_CONFLICT");
}

#[test]
fn shared_periodic_event_requires_equal_autostart_mode_sets() {
    for (tables, triggers) in [
        (false, &["Alarm_App", "Alarm_Process"][..]),
        (true, &["Table_Process", "Table_Observe", "Alarm_App"][..]),
    ] {
        let mut sources = equivalent_schedule_triggers(tables);
        insert_os(
            &mut sources,
            r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>Service</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Os/OsAppMode</DEFINITION-REF></ECUC-CONTAINER-VALUE>"#,
        );
        owner_service_mode(&mut sources, "Service");
        let include_service = |sources: &mut [autosar_config_core::integration::InputSource],
                               trigger: &str| {
            let kind = if trigger.starts_with("Table_") {
                "OsScheduleTable"
            } else {
                "OsAlarm"
            };
            xml_edit(
                sources,
                "ecuc.arxml",
                |node| {
                    named(node, "ECUC-CONTAINER-VALUE", "Autostart")
                        && node
                            .ancestors()
                            .any(|parent| named(parent, "ECUC-CONTAINER-VALUE", trigger))
                },
                |text| {
                    text.replacen("</REFERENCE-VALUES>", &format!(
                    r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Os/{kind}/{kind}Autostart/{kind}AppModeRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Service</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>"#
                ), 1)
                },
            );
        };
        include_service(&mut sources, triggers[0]);
        rejects_in_both(&sources, "SCHEDULE_NOT_UNIQUE");
        let diagnostics = build(&sources)
            .err()
            .expect("different modes shared an event");
        assert!(
            diagnostics.iter().any(|issue| issue.message
                == autosar_config_core::product_message!(
                    "backend.integration.schedule.shared_event_mode_mismatch"
                )
                && issue.file.as_deref() == Some("ecuc.arxml")
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.starts_with("/Configuration/Rte/"))),
            "{diagnostics:?}"
        );
        for trigger in &triggers[1..] {
            include_service(&mut sources, trigger);
        }
        build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    }
}

#[test]
fn network_freshness_and_runnable_execution_constraints_are_explicit() {
    let mut sources = inputs();
    change(
        &mut sources,
        "ingress.arxml",
        "<HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE>",
        "<HANDLE-TIMEOUT-TYPE>REPLACE</HANDLE-TIMEOUT-TYPE>",
    );
    rejects_in_both(&sources, "NETWORK_FRESHNESS_UNSUPPORTED");

    let mut sources = inputs();
    change(
        &mut sources,
        "process.arxml",
        "<CAN-BE-INVOKED-CONCURRENTLY>false",
        "<MINIMUM-START-INTERVAL>0</MINIMUM-START-INTERVAL><CAN-BE-INVOKED-CONCURRENTLY>false",
    );
    assert!(build(&sources).is_ok());
    change(
        &mut sources,
        "process.arxml",
        "<MINIMUM-START-INTERVAL>0",
        "<MINIMUM-START-INTERVAL>0.001",
    );
    rejects_in_both(&sources, "MINIMUM_START_INTERVAL_UNSUPPORTED");
    let mut sources = inputs();
    change(
        &mut sources,
        "process.arxml",
        "<EVENTS>",
        "<EXCLUSIVE-AREAS><EXCLUSIVE-AREA><SHORT-NAME>Lock</SHORT-NAME></EXCLUSIVE-AREA></EXCLUSIVE-AREAS><EVENTS>",
    );
    change(
        &mut sources,
        "process.arxml",
        "<CAN-BE-INVOKED-CONCURRENTLY>false",
        "<CAN-ENTER-EXCLUSIVE-AREA-REFS><CAN-ENTER-EXCLUSIVE-AREA-REF DEST=\"EXCLUSIVE-AREA\">/Application/Process/Behavior/Lock</CAN-ENTER-EXCLUSIVE-AREA-REF></CAN-ENTER-EXCLUSIVE-AREA-REFS><CAN-BE-INVOKED-CONCURRENTLY>false",
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.file.as_deref() == Some("process.arxml")),
        "{issues:?}"
    );
    // The bounded normal grammar rejects this official declaration before semantic planning.
    assert!(!normal_validation(&sources).diagnostics.is_empty());
}

#[test]
fn template_rejects_nonzero_execution_constraints_and_keeps_exact_zero() {
    for (index, sources) in template_execution_variants().into_iter().enumerate() {
        // The mainline schedules every timing event on one zero-phase period.
        let expected = if index == 0 {
            "PERIOD_UNSUPPORTED"
        } else {
            "MINIMUM_START_INTERVAL_UNSUPPORTED"
        };
        let issues = build(&sources)
            .err()
            .expect("template execution constraint accepted");
        assert!(
            issues.iter().any(|issue| issue.code == expected),
            "{issues:?}"
        );
        let mut zero = sources;
        replace_all(&mut zero, "<OFFSET>0.001</OFFSET>", "<OFFSET>0e1</OFFSET>");
        replace_all(
            &mut zero,
            "<MINIMUM-START-INTERVAL>0.001</MINIMUM-START-INTERVAL>",
            "<MINIMUM-START-INTERVAL>0.000</MINIMUM-START-INTERVAL>",
        );
        assert!(build(&zero).is_ok());
        assert!(normal_validation(&zero).diagnostics.is_empty());
    }
}

/// The BSW Scheduler activates only BswTimingEvents: background events and BSW
/// client-server through SchM are refused at the source event, so no entity can
/// run before SchM_Init or after SchM_Deinit through them.
#[test]
fn bsw_background_and_operation_invoked_events_are_refused_at_their_source() {
    for (kind, name) in [
        ("BSW-BACKGROUND-EVENT", "Background"),
        ("BSW-OPERATION-INVOKED-EVENT", "Invoked"),
    ] {
        let mut sources = inputs();
        let anchor = "<BSW-TIMING-EVENT>\n                  <SHORT-NAME>Can_MainFunction_Wakeup_1ms</SHORT-NAME>";
        change(
            &mut sources,
            "bsw.arxml",
            anchor,
            &format!(
                "<{kind}><SHORT-NAME>{name}</SHORT-NAME><STARTS-ON-EVENT-REF DEST=\"BSW-SCHEDULABLE-ENTITY\">/AUTOSAR_Can/Can/Behavior/Can_MainFunction_Wakeup_Entity</STARTS-ON-EVENT-REF></{kind}>{anchor}"
            ),
        );
        let issues = build(&sources)
            .err()
            .unwrap_or_else(|| panic!("{kind} accepted"));
        assert!(
            issues.iter().any(|issue| issue.code == "NATIVE_UNSUPPORTED"
                && issue.file.as_deref() == Some("bsw.arxml")
                && issue.object.as_deref() == Some(&format!("/AUTOSAR_Can/Can/Behavior/{name}"))),
            "{kind}: {issues:?}"
        );
    }
}

#[test]
fn local_queue_and_server_mappings_preserve_source_identity() {
    use crate::support::rte_tasks;
    for extended in [true, false] {
        let sources = rte_tasks::sources(extended);
        build(&sources).unwrap_or_else(|e| panic!("{e:#?}"));
        for (file, before, after, code, path) in [
            (
                "process.arxml",
                "<QUEUE-LENGTH>1",
                "<QUEUE-LENGTH>0",
                "QUEUE_LENGTH",
                "/Process/Value",
            ),
            (
                "observe.arxml",
                "<QUEUE-LENGTH>2",
                "<QUEUE-LENGTH>65536",
                "QUEUE_LENGTH",
                "/Observe/Value",
            ),
            (
                "types.arxml",
                ">QUEUED<",
                ">STANDARD<",
                "QUEUE_POLICY",
                "/QueueInterface/Value",
            ),
            (
                "ecuc.arxml",
                ">65535</VALUE></ECUC-NUMERICAL-PARAM-VALUE>\n</PARAMETER-VALUES>",
                ">0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>\n</PARAMETER-VALUES>",
                "DATA_RECEIVED_MAPPING",
                "/Process/Prepare",
            ),
        ] {
            let mut bad = sources.clone();
            change(&mut bad, file, before, after);
            let issues = build(&bad).err().expect("invalid mapping");
            assert!(
                issues
                    .iter()
                    .any(|e| e.code == code
                        && e.object.as_deref().is_some_and(|p| p.ends_with(path))),
                "{issues:?}"
            );
        }
    }
}

#[test]
fn task_bound_events_refuse_missing_wakeups_and_unsafe_dispatch() {
    use crate::support::rte_tasks;
    for (object, code, path) in [
        ("Consume", "DATA_RECEIVED_MAPPING", "/Process/Consume"),
        (
            "Server",
            "SERVER_TASK_MAPPING",
            "/Process/Behavior/InvokeTransform",
        ),
        ("PulseEvent", "SCHEDULE_NOT_UNIQUE", "/Process/PulseEvent"),
    ] {
        let mut sources = rte_tasks::sources(true);
        if object == "Server" {
            parameter(&mut sources, "Server", "OsTaskPriority", "1");
        } else {
            xml_edit(
                &mut sources,
                "ecuc.arxml",
                |n| {
                    n.has_tag_name("ECUC-REFERENCE-VALUE")
                        && n.ancestors()
                            .any(|a| named(a, "ECUC-CONTAINER-VALUE", object))
                        && n.children().any(|child| {
                            child
                                .text()
                                .is_some_and(|text| text.ends_with("/RteUsedOsEventRef"))
                        })
                },
                |_| String::new(),
            );
        }
        let issues = build(&sources).err().expect("unsafe task mapping");
        assert!(
            issues
                .iter()
                .any(|e| e.code == code && e.object.as_deref().is_some_and(|p| p.ends_with(path))),
            "{issues:?}"
        );
    }
}

#[test]
fn mixed_operations_split_runnables_and_inconsistent_com_specs_are_refused() {
    for (target, code, path) in [
        ("Periodic", "DATA_RECEIVED_MAPPING", "/Process/Prepare"),
        (
            "ServerTransform",
            "SCHEDULE_NOT_UNIQUE",
            "/Behavior/ServerTransform",
        ),
    ] {
        let mut sources = crate::support::rte_tasks::sources(true);
        xml_edit(
            &mut sources,
            "process.arxml",
            |n| named(n, "DATA-RECEIVED-EVENT", "Prepare"),
            |xml| xml.replace("/PrepareValue", &format!("/{target}")),
        );
        let issues = build(&sources).err().expect("invalid event combination");
        assert!(
            issues
                .iter()
                .any(|e| e.code == code && e.object.as_deref().is_some_and(|p| p.ends_with(path))),
            "{issues:?}"
        );
    }

    let mut sources = crate::support::rte_tasks::sources(true);
    xml_edit(
        &mut sources,
        "process.arxml",
        |n| n.has_tag_name("QUEUED-RECEIVER-COM-SPEC"),
        |xml| {
            xml.replace("QUEUED-RECEIVER", "NONQUEUED-RECEIVER")
                .replace("<QUEUE-LENGTH>1</QUEUE-LENGTH>", "")
        },
    );
    let issues = build(&sources).err().expect("inconsistent queuing policy");
    assert!(
        issues.iter().any(|e| e.code == "QUEUE_POLICY"
            && e.object.as_deref() == Some("/Types/QueueInterface/Value")),
        "{issues:?}"
    );
}

// Verifies: SWS_Rte_02529
#[test]
fn mapped_operation_rejects_zero_server_depth() {
    let mut sources = crate::support::rte_tasks::sources(true);
    xml_edit(
        &mut sources,
        "process.arxml",
        |n| n.has_tag_name("SERVER-COM-SPEC"),
        |xml| xml.replace("<QUEUE-LENGTH>1", "<QUEUE-LENGTH>0"),
    );
    let issues = build(&sources)
        .err()
        .expect("zero server queue length accepted");
    assert!(
        issues.iter().any(|e| e.code == "SERVICE_TYPE_CONFLICT"
            && e.object.as_deref() == Some("/Application/Process/ResultService")),
        "{issues:?}"
    );
}
