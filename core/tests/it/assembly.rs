use super::{Scratch, change, insert_os, rte_tasks, task};
use autosar_config_core::{Workspace, arxml::assembly::*, integration::InputSource};
use std::{fs, path::PathBuf};

const ROOT: &str = "/Application/Pipeline";
fn open(dir: &Scratch, sources: Vec<InputSource>) -> (Workspace, Vec<PathBuf>) {
    let paths: Vec<_> = sources
        .iter()
        .map(|s| {
            let path = dir.0.join(s.logical_path());
            fs::write(&path, s.bytes()).unwrap();
            path
        })
        .collect();
    (Workspace::open(paths.clone()).unwrap(), paths)
}

fn apply(w: &mut Workspace, r: AssemblyChange) -> AssemblyPreview {
    let depth = w.history_state().undo_depth;
    let p = w.preview_assembly_change(&r).unwrap();
    assert!(p.blockers.is_empty(), "{:?}", p.blockers);
    assert!(!p.files.is_empty());
    assert_eq!(w.history_state().undo_depth, depth);
    assert_eq!(
        w.apply_assembly_change(&r, Some(&p.revision)).unwrap(),
        p.path
    );
    assert_eq!(w.history_state().undo_depth, depth + 1);
    p
}

fn reconnect(c: &SwcConnector) -> SwcConnectionEdit {
    SwcConnectionEdit {
        query: ConnectionQuery {
            composition: c.composition.clone(),
            delegation: c.delegation,
            from: c.from.clone(),
            replace: None,
        },
        to: c.to.clone(),
        name: c.path.rsplit('/').next().unwrap().into(),
    }
}

#[test]
fn shared_type_local_edges_and_lossless_history() {
    let dir = Scratch::new();
    let mut sources = rte_tasks::multi_sources(false);
    change(
        &mut sources,
        "composition.arxml",
        "<COMPONENTS>",
        "<COMPONENTS><!-- preserve adjacent metadata -->",
    );
    let (mut w, paths) = open(&dir, sources);
    let p = w.assembly_projection().unwrap();
    assert!(
        p.generation_diagnostics.is_empty(),
        "{:?}",
        p.generation_diagnostics
    );
    let left = format!("{ROOT}/Left");
    let right = format!("{ROOT}/Right");
    let ty = p
        .types
        .iter()
        .find(|t| t.path == "/Application/Observe")
        .unwrap();
    assert_eq!(ty.instances, [left.clone(), right.clone()]);
    assert_eq!(ty.supports_multiple_instantiation, Some(true));
    let delete = AssemblyChange::DeleteInstance { path: left.clone() };
    let blocked = w.preview_assembly_change(&delete).unwrap();
    assert!(blocked.blockers.contains(&format!("{ROOT}/IngressObserve")));
    assert!(w.apply_assembly_change(&delete, None).is_err());
    let c = p
        .connectors
        .iter()
        .find(|c| c.path.ends_with("/IngressObserve"))
        .unwrap();
    assert_eq!(c.to.context, left);
    let conn = reconnect(c);
    let choices = w.assembly_candidates(&conn.query).unwrap();
    assert!(choices.iter().any(|a| a.endpoint == c.to
        && a.status == ConnectionStatus::Connected
        && a.object_path == c.path));
    assert!(choices.iter().any(|a| a.endpoint.context == right
        && a.endpoint.port == c.to.port
        && a.status == ConnectionStatus::Connectable));
    let remove = AssemblyChange::Disconnect {
        path: c.path.clone(),
    };
    let old = w.preview_assembly_change(&remove).unwrap();
    assert!(w.apply_assembly_change(&remove, Some("stale")).is_err());
    assert!(!w.view().dirty);
    apply(&mut w, remove.clone());
    let add = AssemblyChange::Connect(conn);
    assert!(w.apply_assembly_change(&add, Some(&old.revision)).is_err());
    apply(&mut w, add);
    let ports = w.assembly_projection().unwrap().ports;
    assert_eq!(ports, p.ports);
    let rename = AssemblyChange::RenameInstance {
        path: left.clone(),
        name: "Driver".into(),
    };
    let id = |w: &Workspace, path: &str| {
        w.project_projection(&w.input_fingerprint().unwrap())
            .unwrap()
            .objects
            .into_iter()
            .find(|o| o.path == path)
            .unwrap()
            .object_id
    };
    let original_id = id(&w, &left);
    let preview = apply(&mut w, rename);
    assert_eq!(id(&w, &preview.path), original_id);
    assert_eq!(preview.files.len(), 3);
    assert!(
        preview.generation_diagnostics.is_empty(),
        "{:?}",
        preview.generation_diagnostics
    );
    assert!(preview.affected.contains(&c.path));
    assert!(
        w.apply_assembly_change(&remove, Some(&old.revision))
            .is_err()
    );
    w.undo().unwrap();
    assert_eq!(w.assembly_projection().unwrap().events, p.events);
    w.redo().unwrap();
    let save = w.preview_save().unwrap();
    w.save_previewed(&save.revision).unwrap();
    let mut w = Workspace::open(paths).unwrap();
    let p = w.assembly_projection().unwrap();
    assert!(
        p.connectors
            .iter()
            .any(|x| x.path == c.path && x.to.context == format!("{ROOT}/Driver"))
    );
    assert!(p.instances.iter().any(|i| i.path == right));
    assert!(
        fs::read_to_string(dir.0.join("composition.arxml"))
            .unwrap()
            .contains("<!-- preserve adjacent metadata -->")
    );
    let new = apply(
        &mut w,
        AssemblyChange::AddInstance {
            composition: ROOT.into(),
            name: "Third".into(),
            type_path: ty.path.clone(),
        },
    );
    assert!(!new.generation_diagnostics.is_empty());
    apply(&mut w, AssemblyChange::DeleteInstance { path: new.path });
    assert_eq!(w.assembly_projection().unwrap().types, p.types);
}

#[test]
fn nested_delegation_and_assembly_follow_data_and_call_directions() {
    for queued in [false, true] {
        let dir = Scratch::new();
        let (mut w, _) = open(&dir, rte_tasks::delegated_sources(queued));
        let p = w.assembly_projection().unwrap();
        for path in [
            "/Application/C/ExposeValue",
            "/Application/C/ExposeResult",
            "/Application/View/ExposeResultService",
            "/Application/Pipeline/Scalar",
            "/Application/Pipeline/IngressObserve",
        ] {
            let c = p.connectors.iter().find(|c| c.path == path).unwrap();
            let mut r = reconnect(c);
            if path.ends_with("Scalar") {
                assert_eq!(r.query.from.context, format!("{ROOT}/A"))
            }
            apply(&mut w, AssemblyChange::Disconnect { path: path.into() });
            let choices = w.assembly_candidates(&r.query).unwrap();
            let ok = choices.iter().find(|a| a.endpoint == c.to).unwrap();
            assert_eq!(ok.status, ConnectionStatus::Connectable, "{ok:?}");
            assert!(ok.generation_diagnostics.as_ref().unwrap().is_empty());
            let bad = choices
                .iter()
                .find(|a| a.status == ConnectionStatus::Blocked)
                .unwrap();
            assert!(bad.reason.is_some());
            r.to = bad.endpoint.clone();
            assert!(
                w.apply_assembly_change(&AssemblyChange::Connect(r), None)
                    .is_err()
            );
            let restored = apply(&mut w, AssemblyChange::Connect(reconnect(c)));
            assert!(
                restored.generation_diagnostics.is_empty(),
                "{:?}",
                restored.generation_diagnostics
            );
        }
    }
}

#[test]
fn type_ports_queue_constraints_and_replacement() {
    let dir = Scratch::new();
    let (mut w, _) = open(&dir, rte_tasks::multi_sources(true));
    let mut port = PortAddition {
        type_path: "/Application/Observe".into(),
        name: "Other".into(),
        provided: false,
        interface: "/Types/QueueInterface".into(),
        queue_lengths: Default::default(),
    };
    assert!(
        w.preview_assembly_change(&AssemblyChange::AddPort(port.clone()))
            .is_err()
    );
    port.queue_lengths
        .insert("/Types/QueueInterface/Value".into(), 3);
    let added = apply(&mut w, AssemblyChange::AddPort(port));
    assert_eq!(
        added.affected,
        [format!("{ROOT}/Left"), format!("{ROOT}/Right")]
    );
    let p = w.assembly_projection().unwrap();
    assert_eq!(
        p.ports
            .iter()
            .filter(|t| t.endpoint.port == added.path && t.specs[0].queue_length == Some(3))
            .count(),
        2
    );
    let c = p
        .connectors
        .iter()
        .find(|c| c.path.ends_with("/IngressObserve"))
        .unwrap();
    let mut req = reconnect(c);
    req.query.replace = Some(c.path.clone());
    req.to.port = added.path;
    req.name = "OtherSink".into();
    let result = apply(&mut w, AssemblyChange::Connect(req));
    assert_eq!(result.removed, std::slice::from_ref(&c.path));
    let now = w.assembly_projection().unwrap();
    assert_eq!(now.connectors.len(), p.connectors.len());
    assert!(now.connectors.iter().any(|x| x.path == result.path));
    w.undo().unwrap();
    assert_eq!(w.assembly_projection().unwrap().connectors, p.connectors);
}

fn binding(e: &InstanceEvent) -> EventBinding {
    EventBinding {
        instance: e.instance.clone(),
        event: e.event.clone(),
        task: e.task.clone().unwrap(),
        os_event: e.os_event.clone(),
        position: e.position.unwrap(),
        timing_source: e.timing_source.clone(),
    }
}

#[test]
fn event_bindings_reorder_and_atomic_transfer() {
    let dir = Scratch::new();
    let mut sources = rte_tasks::sources(true);
    insert_os(
        &mut sources,
        &task("Spare", "7", "1", "FULL", None, &[], &[]),
    );
    let (mut w, paths) = open(&dir, sources);
    let original = w.assembly_projection().unwrap();
    assert!(
        original.generation_diagnostics.is_empty(),
        "{:?}",
        original.generation_diagnostics
    );
    let row = |name: &str| {
        original
            .events
            .iter()
            .find(|e| e.event == format!("/Application/Process/Behavior/{name}"))
            .unwrap()
    };
    assert_eq!(row("PulseEvent").period_seconds.as_deref(), Some("0.01"));
    assert_eq!(row("Consume").position, Some(65535));
    assert_eq!(
        row("InvokeTransform").source_port.as_deref(),
        Some("/Application/Process/ResultService")
    );
    for name in ["PulseEvent", "Consume", "InvokeTransform"] {
        let e = row(name);
        apply(
            &mut w,
            AssemblyChange::Unbind {
                instance: e.instance.clone(),
                event: e.event.clone(),
            },
        );
        assert!(
            w.assembly_projection()
                .unwrap()
                .events
                .iter()
                .any(|x| x.event == e.event && x.state == BindingState::Unbound)
        );
        let restored = apply(&mut w, AssemblyChange::Bind(binding(e)));
        assert!(restored.generation_diagnostics.is_empty());
    }
    let mut b = binding(row("Consume"));
    b.position = 0;
    let order = apply(&mut w, AssemblyChange::Bind(b.clone()));
    assert_eq!(order.after[0].event, b.event);
    let before = w.assembly_projection().unwrap().events;
    let depth = w.history_state().undo_depth;
    b.os_event = None;
    assert!(
        w.apply_assembly_change(&AssemblyChange::Bind(b.clone()), None)
            .is_err()
    );
    b.task = "/Configuration/Os/Server".into();
    assert!(
        w.apply_assembly_change(&AssemblyChange::Bind(b.clone()), None)
            .is_err()
    );
    assert_eq!(w.history_state().undo_depth, depth);
    assert_eq!(w.assembly_projection().unwrap().events, before);
    b.task = "/Configuration/Os/Spare".into();
    let moved = apply(&mut w, AssemblyChange::Bind(b.clone()));
    assert_eq!(moved.affected.len(), 2);
    assert!(
        moved
            .after
            .iter()
            .any(|e| e.event == b.event && e.task.as_ref() == Some(&b.task))
    );
    let after = w.assembly_projection().unwrap().events;
    assert!(
        after
            .iter()
            .any(|e| e.event == row("Prepare").event && e.position == Some(0))
    );
    let mut back = binding(row("Consume"));
    back.position = 0;
    let returned = apply(&mut w, AssemblyChange::Bind(back));
    assert_eq!(
        returned
            .after
            .iter()
            .map(|e| e.position)
            .collect::<Vec<_>>(),
        [Some(0), Some(1), Some(2)]
    );
    assert_eq!(returned.after[0].event, b.event);
    w.undo().unwrap();
    assert_eq!(w.assembly_projection().unwrap().events, after);
    w.undo().unwrap();
    assert_eq!(w.assembly_projection().unwrap().events, before);
    w.redo().unwrap();
    let save = w.preview_save().unwrap();
    w.save_previewed(&save.revision).unwrap();
    assert_eq!(
        Workspace::open(paths)
            .unwrap()
            .assembly_projection()
            .unwrap()
            .events,
        after
    );
}

#[test]
fn missing_owner_is_unknown_and_explicitly_absent_mapping_can_be_created() {
    let dir = Scratch::new();
    let mut sources = rte_tasks::sources(true);
    super::xml_edit(
        &mut sources,
        "ecuc.arxml",
        |n| super::named(n, "ECUC-CONTAINER-VALUE", "Consume"),
        |_| String::new(),
    );
    let (mut w, _) = open(&dir, sources);
    let p = w.assembly_projection().unwrap();
    let e = p
        .events
        .iter()
        .find(|e| e.event.ends_with("/Consume"))
        .unwrap();
    assert_eq!(e.state, BindingState::Unbound);
    assert!(e.mapping.is_none());
    let b = EventBinding {
        instance: e.instance.clone(),
        event: e.event.clone(),
        task: "/Configuration/Os/Receiver".into(),
        position: 65535,
        os_event: Some("/Configuration/Os/Ev_Data".into()),
        timing_source: None,
    };
    let preview = apply(&mut w, AssemblyChange::Bind(b));
    assert!(
        preview
            .after
            .iter()
            .any(|e| e.mapping.as_ref() == Some(&preview.path) && e.state == BindingState::Bound)
    );
    let dir = Scratch::new();
    let (mut w, _) = open(&dir, rte_tasks::multi_sources(false));
    let new = apply(
        &mut w,
        AssemblyChange::AddInstance {
            composition: ROOT.into(),
            name: "Unconfigured".into(),
            type_path: "/Application/Observe".into(),
        },
    );
    let p = w.assembly_projection().unwrap();
    let unknown = p.events.iter().find(|e| e.instance == new.path).unwrap();
    assert_eq!(unknown.state, BindingState::Unknown);
    assert!(unknown.task.is_none());
    let mut b = binding(
        p.events
            .iter()
            .find(|e| e.event == unknown.event && e.state == BindingState::Bound)
            .unwrap(),
    );
    b.instance = new.path;
    assert!(
        w.apply_assembly_change(&AssemblyChange::Bind(b), None)
            .is_err()
    );
    assert_eq!(w.history_state().undo_depth, 1);
}

#[test]
fn queue_policy_mismatch_blocks_the_exact_receiver() {
    let dir = Scratch::new();
    let mut sources = rte_tasks::sources(true);
    super::xml_edit(
        &mut sources,
        "process.arxml",
        |n| n.has_tag_name("QUEUED-RECEIVER-COM-SPEC"),
        |xml| {
            xml.replace("QUEUED-RECEIVER", "NONQUEUED-RECEIVER")
                .replace("<QUEUE-LENGTH>1</QUEUE-LENGTH>", "")
        },
    );
    let (mut w, _) = open(&dir, sources);
    let p = w.assembly_projection().unwrap();
    let c = p
        .connectors
        .iter()
        .find(|c| c.path.ends_with("/IngressProcess"))
        .unwrap();
    let mut r = reconnect(c);
    r.query.replace = Some(c.path.clone());
    let choices = w.assembly_candidates(&r.query).unwrap();
    let blocked = choices.iter().find(|a| a.endpoint == c.to).unwrap();
    assert_eq!(blocked.status, ConnectionStatus::Blocked);
    assert_eq!(blocked.object_path, c.to.port);
    assert!(format!("{:?}", blocked.reason).contains("backend.assembly.queue"));
    assert!(
        w.apply_assembly_change(&AssemblyChange::Connect(r), None)
            .is_err()
    );
    assert!(!w.view().dirty);
}

#[test]
fn port_creation_preserves_unrelated_extension_and_rejects_another_interface_path() {
    let dir = Scratch::new();
    let mut sources = rte_tasks::multi_sources(false);
    let extension =
        r#"<SDGS><SDG GID="Vendor"><SD GID="Unknown">keep &amp; preserve</SD></SDG></SDGS>"#;
    change(
        &mut sources,
        "observe.arxml",
        "<PORTS>",
        &format!("<ADMIN-DATA>{extension}</ADMIN-DATA><PORTS>"),
    );
    let interface = super::subtree(
        &sources,
        "types.arxml",
        "SENDER-RECEIVER-INTERFACE",
        "ValueInterface",
    );
    super::xml_edit(
        &mut sources,
        "types.arxml",
        |n| n.has_tag_name("AR-PACKAGES"),
        |xml| {
            xml.replace("</AR-PACKAGES>",&format!("<AR-PACKAGE><SHORT-NAME>Other</SHORT-NAME><ELEMENTS>{interface}</ELEMENTS></AR-PACKAGE></AR-PACKAGES>"))
        },
    );
    let (mut w, paths) = open(&dir, sources);
    for (name, provided, interface) in [
        ("Extra", false, "/Other/ValueInterface"),
        ("Send", true, "/Types/ValueInterface"),
        ("Call", false, "/Types/ScalarService"),
        ("Serve", true, "/Types/ScalarService"),
    ] {
        let req = AssemblyChange::AddPort(PortAddition {
            type_path: "/Application/Observe".into(),
            name: name.into(),
            provided,
            interface: interface.into(),
            queue_lengths: Default::default(),
        });
        w.apply_assembly_change(&req, None).unwrap();
    }
    let p = w.assembly_projection().unwrap();
    let c = p
        .connectors
        .iter()
        .find(|c| c.path.ends_with("/IngressObserve"))
        .unwrap();
    let choices = w.assembly_candidates(&reconnect(c).query).unwrap();
    let other = choices
        .iter()
        .find(|a| a.endpoint.port == "/Application/Observe/Extra")
        .unwrap();
    assert_eq!(other.status, ConnectionStatus::Blocked);
    assert_eq!(other.object_path, "/Other/ValueInterface");
    let save = w.preview_save().unwrap();
    w.save_previewed(&save.revision).unwrap();
    assert!(
        fs::read_to_string(dir.0.join("observe.arxml"))
            .unwrap()
            .contains(extension)
    );
    assert_eq!(
        Workspace::open(paths)
            .unwrap()
            .assembly_projection()
            .unwrap()
            .ports,
        p.ports
    );
}

#[test]
fn directly_invoked_did_and_comm_callbacks_are_separated_and_reject_owner_task() {
    use autosar_config_core::arxml::diagnostics::DiagnosticChange;

    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let did: DiagnosticChange = serde_json::from_value(serde_json::json!({
        "did": {
            "name": "SoftwareVersion",
            "id": "0xF195",
            "length": 8,
            "writable": false
        }
    }))
    .unwrap();
    w.apply_diagnostic_change(&did, None).unwrap();

    let p = w.assembly_projection().unwrap();
    assert!(
        p.generation_diagnostics.is_empty(),
        "{:?}",
        p.generation_diagnostics
    );

    let owner_task = p.tasks.iter().find(|t| t.is_owner).unwrap();
    assert_eq!(owner_task.path, "/Configuration/Os/Task_Ecu");

    // Read-only DID 0xF195 (SoftwareVersion) is directly invoked and cannot bind to Task_Ecu.
    let sw_ver = p
        .events
        .iter()
        .find(|e| {
            e.event
                .ends_with("/InvokeDataServices_SoftwareVersionData_ReadData")
        })
        .expect("SoftwareVersion DID event");
    assert_eq!(sw_ver.binding_mode, EventBindingMode::DirectlyInvoked);
    assert!(sw_ver.compatible_tasks.is_empty());
    assert!(!sw_ver.can_create_compatible_task);
    assert!(sw_ver.compatibility_reason.is_some());

    // ComMService.GetCurrentComMode is directly invoked and cannot bind to Task_Ecu.
    let comm_mode = p
        .events
        .iter()
        .find(|e| e.event == "/Services/ComMService/Behavior/InvokeGetCurrentComMode")
        .expect("ComMService.GetCurrentComMode event");
    assert_eq!(comm_mode.binding_mode, EventBindingMode::DirectlyInvoked);
    assert!(comm_mode.compatible_tasks.is_empty());
    assert!(!comm_mode.can_create_compatible_task);
    assert!(comm_mode.compatibility_reason.is_some());

    // Normal periodic timing event remains MustBind and compatible with Task_Ecu.
    let periodic = p
        .events
        .iter()
        .find(|e| e.event.ends_with("/Periodic10ms"))
        .expect("Periodic10ms timing event");
    assert_eq!(periodic.binding_mode, EventBindingMode::MustBind);
    assert!(periodic.compatible_tasks.contains(&owner_task.path));

    // Submitting Task_Ecu for directly invoked callbacks is still rejected with SERVER_TASK_MAPPING.
    for ev in [sw_ver, comm_mode] {
        let err = w
            .apply_assembly_change(
                &AssemblyChange::Bind(EventBinding {
                    instance: ev.instance.clone(),
                    event: ev.event.clone(),
                    task: owner_task.path.clone(),
                    os_event: owner_task.os_events.first().cloned(),
                    position: 99,
                    timing_source: None,
                }),
                None,
            )
            .unwrap_err();
        assert!(
            format!("{err}").contains("SERVER_TASK_MAPPING"),
            "expected SERVER_TASK_MAPPING for {}, got: {err}",
            ev.event
        );
    }
}

#[test]
fn server_event_filters_out_owner_task_and_supports_dedicated_task_creation() {
    let dir = Scratch::new();
    let (mut w, _) = open(&dir, rte_tasks::sources(true));
    let initial = w.assembly_projection().unwrap();
    let invoke = initial
        .events
        .iter()
        .find(|e| e.event == "/Application/Process/Behavior/InvokeTransform")
        .unwrap()
        .clone();

    // Unbind InvokeTransform and verify Task_Ecu and Receiver are filtered out, while Server remains compatible.
    apply(
        &mut w,
        AssemblyChange::Unbind {
            instance: invoke.instance.clone(),
            event: invoke.event.clone(),
        },
    );
    let after_unbind = w.assembly_projection().unwrap();
    let unbound_invoke = after_unbind
        .events
        .iter()
        .find(|e| e.event == invoke.event)
        .unwrap();
    assert_eq!(
        unbound_invoke.binding_mode,
        EventBindingMode::DirectlyInvoked
    );
    assert!(
        !unbound_invoke
            .compatible_tasks
            .contains(&"/Configuration/Os/Task_Ecu".to_string())
    );
    assert!(
        !unbound_invoke
            .compatible_tasks
            .contains(&"/Configuration/Os/Receiver".to_string())
    );
    assert!(
        unbound_invoke
            .compatible_tasks
            .contains(&"/Configuration/Os/Server".to_string())
    );
    assert!(unbound_invoke.can_create_compatible_task);

    // Create a brand new dedicated higher-priority task via AssemblyChange::AddTask and bind InvokeTransform to it.
    let created = apply(
        &mut w,
        AssemblyChange::AddTask {
            name: "DedicatedServer".into(),
            priority: 9,
        },
    );
    assert_eq!(created.path, "/Configuration/Os/DedicatedServer");

    let with_new_task = w.assembly_projection().unwrap();
    let refresh_invoke = with_new_task
        .events
        .iter()
        .find(|e| e.event == invoke.event)
        .unwrap();
    assert!(
        refresh_invoke
            .compatible_tasks
            .contains(&"/Configuration/Os/DedicatedServer".to_string())
    );

    let bound = apply(
        &mut w,
        AssemblyChange::Bind(EventBinding {
            instance: invoke.instance.clone(),
            event: invoke.event.clone(),
            task: created.path.clone(),
            os_event: None,
            position: 0,
            timing_source: None,
        }),
    );
    assert!(
        bound.generation_diagnostics.is_empty(),
        "{:?}",
        bound.generation_diagnostics
    );

    // Undo bind + undo AddTask cleanly restores previous task set.
    w.undo().unwrap();
    w.undo().unwrap();
    assert!(
        !w.assembly_projection()
            .unwrap()
            .tasks
            .iter()
            .any(|t| t.path == "/Configuration/Os/DedicatedServer")
    );
}

#[test]
fn duplicate_call_point_in_single_runnable_disables_server_task_binding() {
    // Baseline: single call point allows dedicated server task binding & creation.
    let dir_ok = Scratch::new();
    let (w_ok, _) = open(&dir_ok, rte_tasks::sources(true));
    let invoke_ok = w_ok
        .assembly_projection()
        .unwrap()
        .events
        .into_iter()
        .find(|e| e.event == "/Application/Process/Behavior/InvokeTransform")
        .unwrap();
    assert!(
        invoke_ok
            .compatible_tasks
            .contains(&"/Configuration/Os/Server".to_string())
    );
    assert!(invoke_ok.can_create_compatible_task);

    // Duplicate SYNCHRONOUS-SERVER-CALL-POINT inside the same client runnable -> rejected.
    let dir_dup = Scratch::new();
    let mut dup_sources = rte_tasks::sources(true);
    super::xml_edit(
        &mut dup_sources,
        "observe.arxml",
        |n| n.has_tag_name("SYNCHRONOUS-SERVER-CALL-POINT"),
        |xml| {
            let second = xml.replace(
                "<SHORT-NAME>CallTransform</SHORT-NAME>",
                "<SHORT-NAME>CallTransformAgain</SHORT-NAME>",
            );
            format!("{xml}{second}")
        },
    );
    let (w_dup, _) = open(&dir_dup, dup_sources);
    let p_dup = w_dup.assembly_projection().unwrap();
    assert!(
        p_dup
            .generation_diagnostics
            .iter()
            .any(|d| d.code == "SERVER_TASK_MAPPING"),
        "expected dispatch.rs to reject duplicate call points with SERVER_TASK_MAPPING: {:?}",
        p_dup.generation_diagnostics
    );
    let invoke_dup = p_dup
        .events
        .into_iter()
        .find(|e| e.event == "/Application/Process/Behavior/InvokeTransform")
        .unwrap();
    assert!(
        invoke_dup.compatible_tasks.is_empty(),
        "expected no compatible server tasks for 2 call points in 1 runnable, got {:?}",
        invoke_dup.compatible_tasks
    );
    assert!(!invoke_dup.can_create_compatible_task);
}

#[test]
fn data_received_and_timing_filter_activation_sources_event_bits_shared_runnables_and_triggers() {
    // 1. Basic task Pulse running PulseEvent via Alarm_Pulse must not be offered for Consume.
    let dir_basic = Scratch::new();
    let (w_basic, _) = open(&dir_basic, rte_tasks::sources(false));
    let p_basic = w_basic.assembly_projection().unwrap();
    let consume_basic = p_basic
        .events
        .iter()
        .find(|e| e.event == "/Application/Process/Behavior/Consume")
        .unwrap();
    assert!(
        !consume_basic
            .compatible_tasks
            .contains(&"/Configuration/Os/Pulse".to_string()),
        "Basic task Pulse with Alarm_Pulse must be excluded from Consume: {:?}",
        consume_basic.compatible_tasks
    );

    // 2. Extended task Receiver: Ev_Pulse (owned by PulseEvent/Alarm_Pulse) must be excluded for Consume.
    // 3. Shared runnable PrepareValue (Prepare + PulseEvent): moving Prepare must stay pinned to Receiver.
    // 4. Free Basic task Spare without matching Alarm/ScheduleTable must be excluded from PulseEvent.
    let dir_ext = Scratch::new();
    let mut sources = rte_tasks::sources(true);
    insert_os(
        &mut sources,
        &task("Spare", "7", "1", "FULL", None, &[], &[]),
    );
    let (w_ext, _) = open(&dir_ext, sources);
    let p_ext = w_ext.assembly_projection().unwrap();

    let consume_ext = p_ext
        .events
        .iter()
        .find(|e| e.event == "/Application/Process/Behavior/Consume")
        .unwrap();
    let receiver_opt = consume_ext
        .compatible_task_options
        .iter()
        .find(|o| o.task == "/Configuration/Os/Receiver")
        .expect("Receiver must be compatible for Consume");
    assert!(
        !receiver_opt
            .os_events
            .contains(&"/Configuration/Os/Ev_Pulse".to_string()),
        "Ev_Pulse owned by PulseEvent must be excluded for Consume: {:?}",
        receiver_opt.os_events
    );
    assert!(
        receiver_opt
            .os_events
            .contains(&"/Configuration/Os/Ev_Data".to_string())
    );

    let prepare_ext = p_ext
        .events
        .iter()
        .find(|e| e.event == "/Application/Process/Behavior/Prepare")
        .unwrap();
    assert_eq!(
        prepare_ext.compatible_tasks,
        vec!["/Configuration/Os/Receiver".to_string()],
        "Prepare shares runnable PrepareValue with PulseEvent on Receiver and must not split"
    );

    let pulse_ext = p_ext
        .events
        .iter()
        .find(|e| e.event == "/Application/Process/Behavior/PulseEvent")
        .unwrap();
    assert!(
        !pulse_ext
            .compatible_tasks
            .contains(&"/Configuration/Os/Spare".to_string()),
        "Free task Spare without matching Alarm/ScheduleTable must be excluded from PulseEvent: {:?}",
        pulse_ext.compatible_tasks
    );
    let pulse_recv_opt = pulse_ext
        .compatible_task_options
        .iter()
        .find(|o| o.task == "/Configuration/Os/Receiver")
        .expect("Receiver must be compatible for PulseEvent via Alarm_Pulse");
    assert!(
        pulse_recv_opt
            .timing_sources
            .iter()
            .any(|s| s.source == "/Configuration/Os/Alarm_Pulse"
                && s.os_event.as_deref() == Some("/Configuration/Os/Ev_Pulse"))
    );
    assert!(
        !pulse_recv_opt
            .timing_sources
            .iter()
            .any(|s| s.source == "/Configuration/Os/Alarm_App")
    );
}

#[test]
fn server_task_priority_31_above_30_and_true_priority_and_capacity_ceilings() {
    // 1. Owner priority 30 -> AddTask with priority 31 succeeds via dense ranking!
    let dir_30 = Scratch::new();
    let mut sources_30 = rte_tasks::sources(true);
    super::xml_edit(
        &mut sources_30,
        "ecuc.arxml",
        |n| super::named(n, "ECUC-CONTAINER-VALUE", "Task_Ecu"),
        |xml| {
            xml.replace("<VALUE>1</VALUE>", "<VALUE>30</VALUE>")
                // Keep OsTaskActivation = 1 intact while setting OsTaskPriority = 30
                .replacen("<VALUE>30</VALUE>", "<VALUE>1</VALUE>", 1)
        },
    );
    // Remove Server mapping and Server task so InvokeTransform has 0 compatible tasks initially.
    super::xml_edit(
        &mut sources_30,
        "ecuc.arxml",
        |n| super::named(n, "ECUC-CONTAINER-VALUE", "InvokeTransform"),
        |_| String::new(),
    );
    super::xml_edit(
        &mut sources_30,
        "ecuc.arxml",
        |n| super::named(n, "ECUC-CONTAINER-VALUE", "Server"),
        |_| String::new(),
    );
    let (mut w_30, _) = open(&dir_30, sources_30);
    let p_30 = w_30.assembly_projection().unwrap();
    let owner_30 = p_30.tasks.iter().find(|t| t.is_owner).unwrap();
    assert_eq!(owner_30.priority, Some(30));
    let invoke_30 = p_30
        .events
        .iter()
        .find(|e| e.event == "/Application/Process/Behavior/InvokeTransform")
        .unwrap()
        .clone();
    assert!(invoke_30.compatible_tasks.is_empty());
    assert!(invoke_30.can_create_compatible_task);
    assert!(invoke_30.can_configure_in_os);

    let created_31 = apply(
        &mut w_30,
        AssemblyChange::AddTask {
            name: "Server31".into(),
            priority: 31,
        },
    );
    assert_eq!(created_31.path, "/Configuration/Os/Server31");
    let bound_31 = apply(
        &mut w_30,
        AssemblyChange::Bind(EventBinding {
            instance: invoke_30.instance.clone(),
            event: invoke_30.event.clone(),
            task: created_31.path.clone(),
            os_event: None,
            position: 0,
            timing_source: None,
        }),
    );
    assert!(
        bound_31.generation_diagnostics.is_empty(),
        "{:?}",
        bound_31.generation_diagnostics
    );

    // 2. Owner priority u32::MAX -> priority ceiling blocks inline creation, keeps Os navigation enabled.
    let dir_max = Scratch::new();
    let mut sources_max = rte_tasks::sources(true);
    super::xml_edit(
        &mut sources_max,
        "ecuc.arxml",
        |n| super::named(n, "ECUC-CONTAINER-VALUE", "Task_Ecu"),
        |xml| {
            xml.replace("<VALUE>1</VALUE>", "<VALUE>4294967295</VALUE>")
                .replacen("<VALUE>4294967295</VALUE>", "<VALUE>1</VALUE>", 1)
        },
    );
    super::xml_edit(
        &mut sources_max,
        "ecuc.arxml",
        |n| super::named(n, "ECUC-CONTAINER-VALUE", "InvokeTransform"),
        |_| String::new(),
    );
    super::xml_edit(
        &mut sources_max,
        "ecuc.arxml",
        |n| super::named(n, "ECUC-CONTAINER-VALUE", "Server"),
        |_| String::new(),
    );
    let (w_max, _) = open(&dir_max, sources_max);
    let invoke_max = w_max
        .assembly_projection()
        .unwrap()
        .events
        .into_iter()
        .find(|e| e.event == "/Application/Process/Behavior/InvokeTransform")
        .unwrap();
    assert!(invoke_max.compatible_tasks.is_empty());
    assert!(!invoke_max.can_create_compatible_task);
    assert!(invoke_max.can_configure_in_os);
    assert!(
        format!("{:?}", invoke_max.compatibility_reason).contains("server_priority_ceiling"),
        "{:?}",
        invoke_max.compatibility_reason
    );

    // 3. 16-task capacity ceiling -> blocks inline creation, keeps Os navigation enabled.
    let dir_cap = Scratch::new();
    let mut sources_cap = rte_tasks::sources(true);
    super::xml_edit(
        &mut sources_cap,
        "ecuc.arxml",
        |n| super::named(n, "ECUC-CONTAINER-VALUE", "InvokeTransform"),
        |_| String::new(),
    );
    super::xml_edit(
        &mut sources_cap,
        "ecuc.arxml",
        |n| super::named(n, "ECUC-CONTAINER-VALUE", "Server"),
        |_| String::new(),
    );
    // Task_Ecu + Receiver = 2 tasks; add 14 low-priority tasks to reach 16 total with 0 compatible server tasks.
    for idx in 0..14 {
        insert_os(
            &mut sources_cap,
            &task(&format!("LowTask{idx}"), "1", "1", "FULL", None, &[], &[]),
        );
    }
    let (mut w_cap, _) = open(&dir_cap, sources_cap);
    let p_cap = w_cap.assembly_projection().unwrap();
    assert_eq!(p_cap.tasks.len(), 16);
    let invoke_cap = p_cap
        .events
        .iter()
        .find(|e| e.event == "/Application/Process/Behavior/InvokeTransform")
        .unwrap();
    assert!(invoke_cap.compatible_tasks.is_empty());
    assert!(!invoke_cap.can_create_compatible_task);
    assert!(invoke_cap.can_configure_in_os);
    assert!(
        format!("{:?}", invoke_cap.compatibility_reason).contains("task_capacity_ceiling"),
        "{:?}",
        invoke_cap.compatibility_reason
    );
    assert!(
        w_cap
            .apply_assembly_change(
                &AssemblyChange::AddTask {
                    name: "OverflowTask".into(),
                    priority: 9,
                },
                None,
            )
            .is_err()
    );
}

#[test]
fn multi_instance_binding_requires_repair_of_the_unbound_periodic_mapping() {
    let dir = Scratch::new();
    let (mut w, _) = open(&dir, rte_tasks::multi_sources(false));
    let original = w.assembly_projection().unwrap();
    let right = original
        .events
        .iter()
        .find(|e| e.instance.ends_with("/ServerRight") && e.kind == "TIMING-EVENT")
        .unwrap();
    let left = original
        .events
        .iter()
        .find(|e| e.instance.ends_with("/ServerLeft") && e.event == right.event)
        .unwrap();
    apply(
        &mut w,
        AssemblyChange::Unbind {
            instance: right.instance.clone(),
            event: right.event.clone(),
        },
    );
    let p = w.assembly_projection().unwrap();
    let diagnostic = &p.generation_diagnostics[0];
    assert_eq!(diagnostic.code, "INSTANCE_MAPPING");
    assert_eq!(diagnostic.object, right.mapping);
    let second = AssemblyChange::Unbind {
        instance: left.instance.clone(),
        event: left.event.clone(),
    };
    assert_eq!(
        w.preview_assembly_change(&second).unwrap().blockers,
        [right.mapping.clone().unwrap()]
    );
    let error = w.apply_assembly_change(&second, None).unwrap_err();
    assert_eq!(
        error,
        autosar_config_core::product_message!(
            "backend.assembly.unbind_blocked_by_pending_mapping",
            "path" => right.mapping.as_ref().unwrap()
        )
    );
    let request = AssemblyChange::Bind(binding(left));
    assert!(w.preview_assembly_change(&request).is_err());
    assert!(w.apply_assembly_change(&request, None).is_err());
    assert_eq!(w.assembly_projection().unwrap().events, p.events);
    // Unbind compacts the task. The dialog appends at the free application
    // position before the next reserved BSW slot.
    let mut repair = binding(right);
    assert_eq!(repair.position, 7);
    repair.position = 8;
    let restored = apply(&mut w, AssemblyChange::Bind(repair));
    assert!(restored.generation_diagnostics.is_empty());
    assert!(w.assembly_projection().unwrap().events.contains(left));

    let server = original
        .events
        .iter()
        .find(|e| e.instance.ends_with("/ServerLeft") && e.runnable.ends_with("/ServerTransform"))
        .unwrap();
    let direct = |p: &AssemblyProjection| {
        p.events
            .iter()
            .filter(|e| e.binding_mode == EventBindingMode::DirectlyInvoked)
            .count()
    };
    assert_eq!(direct(&original), 12);
    let created = apply(
        &mut w,
        AssemblyChange::AddTask {
            name: "DedicatedServer".into(),
            priority: 9,
        },
    );
    apply(
        &mut w,
        AssemblyChange::Bind(EventBinding {
            instance: server.instance.clone(),
            event: server.event.clone(),
            task: created.path,
            os_event: None,
            position: 0,
            timing_source: None,
        }),
    );
    assert_eq!(direct(&w.assembly_projection().unwrap()), 11);
}

#[test]
fn missing_timing_mapping_also_blocks_a_second_required_unbind() {
    let dir = Scratch::new();
    let mut sources = rte_tasks::multi_sources(false);
    super::xml_edit(
        &mut sources,
        "ecuc.arxml",
        |n| {
            super::named(n, "ECUC-CONTAINER-VALUE", "Periodic10ms")
                && n.ancestors()
                    .any(|a| super::named(a, "ECUC-CONTAINER-VALUE", "ProcessRight"))
        },
        |_| String::new(),
    );
    let (mut w, _) = open(&dir, sources);
    let p = w.assembly_projection().unwrap();
    let pending = p
        .events
        .iter()
        .find(|e| e.instance.ends_with("/ServerRight") && e.kind == "TIMING-EVENT")
        .unwrap();
    assert_eq!(pending.state, BindingState::Unbound);
    assert!(pending.mapping.is_none());
    let request = AssemblyChange::Unbind {
        instance: format!("{ROOT}/ServerLeft"),
        event: pending.event.clone(),
    };
    assert_eq!(
        w.preview_assembly_change(&request).unwrap().blockers,
        std::slice::from_ref(&pending.event)
    );
    assert!(w.apply_assembly_change(&request, None).is_err());
    assert_eq!(w.assembly_projection().unwrap().events, p.events);
}
