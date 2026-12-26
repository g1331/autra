use super::*;

fn descendant(n: Node<'_, '_>, tag: &str) -> Option<String> {
    n.descendants()
        .find(|c| c.has_tag_name(tag))
        .and_then(|c| c.text())
        .map(|s| s.trim().to_owned())
}

fn interface(n: Node<'_, '_>) -> PortInterface {
    let members = n
        .descendants()
        .filter(|m| {
            matches!(
                m.tag_name().name(),
                "VARIABLE-DATA-PROTOTYPE" | "CLIENT-SERVER-OPERATION"
            )
        })
        .map(|m| InterfaceMember {
            path: path_of(m),
            data_type: child_text(m, "TYPE-TREF"),
            queued: descendant(m, "SW-IMPL-POLICY").as_deref() == Some("QUEUED"),
            arguments: m
                .descendants()
                .filter(|a| a.has_tag_name("ARGUMENT-DATA-PROTOTYPE"))
                .map(|a| OperationArgument {
                    path: path_of(a),
                    direction: child_text(a, "DIRECTION").unwrap_or_default(),
                    data_type: child_text(a, "TYPE-TREF").unwrap_or_default(),
                })
                .collect(),
            errors: m
                .descendants()
                .filter(|a| a.has_tag_name("POSSIBLE-ERROR-REF"))
                .filter_map(|a| a.text().map(str::to_owned))
                .collect(),
        })
        .collect();
    PortInterface {
        path: path_of(n),
        kind: n.tag_name().name().into(),
        members,
    }
}

fn endpoint(n: Node<'_, '_>) -> PortEndpoint {
    PortEndpoint {
        context: descendant(n, "CONTEXT-COMPONENT-REF").unwrap_or_default(),
        port: descendant(n, "TARGET-P-PORT-REF")
            .or_else(|| descendant(n, "TARGET-R-PORT-REF"))
            .unwrap_or_default(),
    }
}

fn connector(n: Node<'_, '_>, composition: &str, cs: &BTreeSet<String>) -> SwcConnector {
    let delegation = n.has_tag_name("DELEGATION-SW-CONNECTOR");
    let get = |tag: &str| {
        n.children()
            .find(|c| c.has_tag_name(tag))
            .map(endpoint)
            .unwrap_or_else(|| PortEndpoint {
                context: String::new(),
                port: String::new(),
            })
    };
    let (from, to) = if delegation {
        (
            PortEndpoint {
                context: composition.into(),
                port: child_text(n, "OUTER-PORT-REF").unwrap_or_default(),
            },
            get("INNER-PORT-IREF"),
        )
    } else {
        let p = get("PROVIDER-IREF");
        let r = get("REQUESTER-IREF");
        if cs.contains(&p.port) { (r, p) } else { (p, r) }
    };
    SwcConnector {
        interface: None,
        interface_kind: None,
        path: path_of(n),
        composition: composition.into(),
        delegation,
        from,
        to,
    }
}

fn port(
    n: Node<'_, '_>,
    composition: &str,
    context: &str,
    projection: &AssemblyProjection,
    index: &XmlIndex,
) -> SwcPort {
    let endpoint = PortEndpoint {
        context: context.into(),
        port: path_of(n),
    };
    let provided = n.has_tag_name("P-PORT-PROTOTYPE");
    let interface = child_text(
        n,
        if provided {
            "PROVIDED-INTERFACE-TREF"
        } else {
            "REQUIRED-INTERFACE-TREF"
        },
    )
    .unwrap_or_default();
    let specs = n
        .children()
        .filter(|c| {
            matches!(
                c.tag_name().name(),
                "PROVIDED-COM-SPECS" | "REQUIRED-COM-SPECS"
            )
        })
        .flat_map(|c| c.children())
        .filter(Node::is_element)
        .map(|s| PortSpec {
            kind: s.tag_name().name().into(),
            member: child_text(s, "DATA-ELEMENT-REF")
                .or_else(|| child_text(s, "OPERATION-REF"))
                .unwrap_or_default(),
            queue_length: child_text(s, "QUEUE-LENGTH")
                .as_deref()
                .and_then(crate::definitions::unsigned_integer),
        })
        .collect();
    let connections = projection
        .connectors
        .iter()
        .filter(|c| c.from == endpoint || c.to == endpoint)
        .map(|c| c.path.clone())
        .collect();
    let mut port = SwcPort {
        endpoint,
        composition: composition.into(),
        direction: if provided { "P" } else { "R" }.into(),
        interface,
        specs,
        connections,
        read_only_reason: None,
    };
    port.read_only_reason = check_port(index, projection, &port).err();
    port
}

pub(super) fn build(ws: &Workspace, index: &XmlIndex) -> AssemblyProjection {
    let mut p = AssemblyProjection {
        revision: ws.save_revision(),
        read_only_reason: ws
            .is_layered_project()
            .then(|| readonly("layers"))
            .or_else(|| {
                ws.snapshot
                    .paths
                    .iter()
                    .find(|(_, ids)| {
                        ids.len() > 1
                            && ids
                                .iter()
                                .any(|id| ws.snapshot.objects[*id].view.kind != "AR-PACKAGE")
                    })
                    .map(|(path, _)| invalid(path))
            }),
        compositions: vec![],
        instances: vec![],
        types: vec![],
        interfaces: vec![],
        ports: vec![],
        connectors: vec![],
        tasks: vec![],
        events: vec![],
        timing_sources: vec![],
        generation_diagnostics: vec![],
    };
    let mut cs = BTreeSet::new();
    for (path, &(file, n)) in &index.paths {
        let kind = n.tag_name().name();
        match kind {
            "SW-COMPONENT-PROTOTYPE" => p.instances.push(SwcInstance {
                composition: parent(path).into(),
                path: path.clone(),
                file: ws.files[file].path.display().to_string(),
                type_path: child_text(n, "TYPE-TREF").unwrap_or_default(),
            }),
            "SENDER-RECEIVER-INTERFACE" | "CLIENT-SERVER-INTERFACE" => {
                p.interfaces.push(interface(n))
            }
            "P-PORT-PROTOTYPE"
                if child_text(n, "PROVIDED-INTERFACE-TREF")
                    .and_then(|s| index.get(&s))
                    .is_some_and(|(_, t)| t.has_tag_name(CS)) =>
            {
                cs.insert(path.clone());
            }
            _ if kind.ends_with("-SW-COMPONENT-TYPE") => {
                if kind == COMPOSITION {
                    p.compositions.push(path.clone());
                }
                p.types.push(SwcType {
                    path: path.clone(),
                    file: ws.files[file].path.display().to_string(),
                    kind: kind.into(),
                    supports_multiple_instantiation: descendant(
                        n,
                        "SUPPORTS-MULTIPLE-INSTANTIATION",
                    )
                    .as_deref()
                    .and_then(boolean),
                    instances: vec![],
                });
            }
            _ => (),
        }
    }
    for t in &mut p.types {
        t.instances = p
            .instances
            .iter()
            .filter(|i| i.type_path == t.path)
            .map(|i| i.path.clone())
            .collect();
    }
    for (path, &(_, n)) in &index.paths {
        if matches!(
            n.tag_name().name(),
            "ASSEMBLY-SW-CONNECTOR" | "DELEGATION-SW-CONNECTOR"
        ) {
            p.connectors.push(connector(n, parent(path), &cs));
        }
    }
    for (composition, context, ty) in p.compositions.iter().map(|c| (c, c, c)).chain(
        p.instances
            .iter()
            .map(|i| (&i.composition, &i.path, &i.type_path)),
    ) {
        if let Some((_, n)) = index.get(ty) {
            for child in n
                .descendants()
                .filter(|c| matches!(c.tag_name().name(), "P-PORT-PROTOTYPE" | "R-PORT-PROTOTYPE"))
            {
                p.ports.push(port(child, composition, context, &p, index));
            }
        }
    }
    p.ports.sort_by(|a, b| {
        (&a.endpoint.context, &a.endpoint.port).cmp(&(&b.endpoint.context, &b.endpoint.port))
    });
    for c in &mut p.connectors {
        if let Some(port) = p.ports.iter().find(|port| port.endpoint == c.from) {
            c.interface = Some(port.interface.clone());
            c.interface_kind = p
                .interfaces
                .iter()
                .find(|i| i.path == port.interface)
                .map(|i| i.kind.clone());
        }
    }
    let owner_path = owner_task_path(index);
    let task_infos = task_infos(index, owner_path.as_deref());
    p.tasks = task_infos.iter().map(|info| info.task.clone()).collect();
    p.events = events(index, &p.instances);
    classify_events(index, &mut p, &task_infos, owner_path.as_deref());
    for tag in ["OsAlarm", "OsScheduleTableExpiryPoint"] {
        p.timing_sources
            .extend(index.containers(tag).iter().map(|&(_, n)| path_of(n)));
    }
    p
}

const MAX_OS_TASKS: usize = 16;

struct TaskInfo {
    task: AssemblyTask,
    nonpreemptive: bool,
    has_internal_resource: bool,
    modes_valid_for_binding: bool,
    has_timing_triggers: bool,
}

#[derive(Clone, Debug)]
struct TimingTriggerInfo {
    source: String,
    task: String,
    os_event: Option<String>,
    period_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum SlotOwner {
    Timing {
        trigger: Option<String>,
        period_ms: Option<u32>,
    },
    Data {
        instance: String,
        port: String,
        member: String,
    },
}

fn owner_task_path(index: &XmlIndex) -> Option<String> {
    if let Some(path) = index
        .containers("RteBswEventToTaskMapping")
        .iter()
        .find_map(|&(_, m)| ref_value(m, "RteBswMappedToTaskRef"))
    {
        return Some(path.to_owned());
    }
    let os_tasks = index.containers("OsTask");
    if os_tasks.len() == 1 {
        Some(path_of(os_tasks[0].1))
    } else {
        None
    }
}

fn collect_timing_triggers(
    index: &XmlIndex,
) -> (Vec<TimingTriggerInfo>, BTreeSet<(String, String)>) {
    let default_mode = index
        .containers("OsAppMode")
        .iter()
        .find(|&&(_, n)| child_text(n, "SHORT-NAME").as_deref() == Some("OSDEFAULTAPPMODE"))
        .map(|&(_, n)| path_of(n));
    let mut triggers = Vec::new();
    let mut occupied_slots = BTreeSet::new();

    for &(_, alarm) in index.containers("OsAlarm") {
        let source = path_of(alarm);
        let autostarts: Vec<_> = alarm
            .descendants()
            .filter(|c| {
                c.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*c) == "OsAlarmAutostart"
            })
            .collect();
        let valid_autostart = if autostarts.len() == 1 {
            let a = autostarts[0];
            let mode_ok = default_mode
                .as_deref()
                .is_none_or(|m| ref_values(a, "OsAlarmAppModeRef").contains(&m));
            if mode_ok {
                let t = param_value(a, "OsAlarmAlarmTime")
                    .and_then(crate::definitions::unsigned_integer);
                let c = param_value(a, "OsAlarmCycleTime")
                    .and_then(crate::definitions::unsigned_integer);
                t.filter(|&v| v > 0 && Some(v) == c)
            } else {
                None
            }
        } else {
            None
        };

        for act in alarm
            .descendants()
            .filter(|c| c.has_tag_name("ECUC-CONTAINER-VALUE"))
        {
            let tail = def_tail(act);
            if tail == "OsAlarmActivateTask"
                && let Some(task) = ref_value(act, "OsAlarmActivateTaskRef")
            {
                occupied_slots.insert((task.to_owned(), String::new()));
                triggers.push(TimingTriggerInfo {
                    source: source.clone(),
                    task: task.to_owned(),
                    os_event: None,
                    period_ms: valid_autostart,
                });
            } else if tail == "OsAlarmSetEvent"
                && let (Some(task), Some(ev)) = (
                    ref_value(act, "OsAlarmSetEventTaskRef"),
                    ref_value(act, "OsAlarmSetEventRef"),
                )
            {
                occupied_slots.insert((task.to_owned(), ev.to_owned()));
                triggers.push(TimingTriggerInfo {
                    source: source.clone(),
                    task: task.to_owned(),
                    os_event: Some(ev.to_owned()),
                    period_ms: valid_autostart,
                });
            }
        }
    }

    for &(_, point) in index.containers("OsScheduleTableExpiryPoint") {
        let source = path_of(point);
        let table = point
            .ancestors()
            .find(|a| a.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*a) == "OsScheduleTable");
        let valid_period = table.and_then(|tbl| {
            let repeating = matches!(
                param_value(tbl, "OsScheduleTableRepeating"),
                Some("true" | "1")
            );
            let duration = param_value(tbl, "OsScheduleTableDuration")
                .and_then(crate::definitions::unsigned_integer)?;
            let offset = param_value(point, "OsScheduleTblExpPointOffset")
                .and_then(crate::definitions::unsigned_integer)?;
            let autostarts: Vec<_> = tbl
                .descendants()
                .filter(|c| {
                    c.has_tag_name("ECUC-CONTAINER-VALUE")
                        && def_tail(*c) == "OsScheduleTableAutostart"
                })
                .collect();
            if !repeating || autostarts.len() != 1 || offset >= duration {
                return None;
            }
            let a = autostarts[0];
            let mode_ok = default_mode
                .as_deref()
                .is_none_or(|m| ref_values(a, "OsScheduleTableAppModeRef").contains(&m));
            let start = param_value(a, "OsScheduleTableStartValue")
                .and_then(crate::definitions::unsigned_integer)?;
            (mode_ok && start > 0 && start.checked_add(offset) == Some(duration))
                .then_some(duration)
        });

        for act in point
            .descendants()
            .filter(|c| c.has_tag_name("ECUC-CONTAINER-VALUE"))
        {
            let tail = def_tail(act);
            if tail == "OsScheduleTableTaskActivation"
                && let Some(task) = ref_value(act, "OsScheduleTableActivateTaskRef")
            {
                occupied_slots.insert((task.to_owned(), String::new()));
                triggers.push(TimingTriggerInfo {
                    source: source.clone(),
                    task: task.to_owned(),
                    os_event: None,
                    period_ms: valid_period,
                });
            } else if tail == "OsScheduleTableEventSetting"
                && let (Some(task), Some(ev)) = (
                    ref_value(act, "OsScheduleTableSetEventTaskRef"),
                    ref_value(act, "OsScheduleTableSetEventRef"),
                )
            {
                occupied_slots.insert((task.to_owned(), ev.to_owned()));
                triggers.push(TimingTriggerInfo {
                    source: source.clone(),
                    task: task.to_owned(),
                    os_event: Some(ev.to_owned()),
                    period_ms: valid_period,
                });
            }
        }
    }

    (triggers, occupied_slots)
}

fn collect_bsw_slot_owners(index: &XmlIndex) -> BTreeMap<(String, String), Vec<SlotOwner>> {
    let mut owners: BTreeMap<(String, String), Vec<SlotOwner>> = BTreeMap::new();
    for &(_, m) in index.containers("RteBswEventToTaskMapping") {
        let Some(task) = ref_value(m, "RteBswMappedToTaskRef") else {
            continue;
        };
        let bit = ref_value(m, "RteBswUsedOsEventRef")
            .unwrap_or_default()
            .to_owned();
        let trigger = ref_value(m, "RteBswUsedOsAlarmRef")
            .or_else(|| ref_value(m, "RteBswUsedOsSchTblExpiryPointRef"))
            .map(str::to_owned);
        let period_ms = ref_value(m, "RteBswEventRef")
            .and_then(|path| index.get(path))
            .and_then(|(_, ev)| child_text(ev, "PERIOD"))
            .and_then(|raw| crate::integration::milliseconds(&raw));
        owners
            .entry((task.to_owned(), bit))
            .or_default()
            .push(SlotOwner::Timing { trigger, period_ms });
    }
    owners
}

fn task_infos(index: &XmlIndex, owner_path: Option<&str>) -> Vec<TaskInfo> {
    let app_mode_count = index.containers("OsAppMode").len();
    let internal_resources: BTreeSet<String> = index
        .containers("OsResource")
        .iter()
        .filter(|&&(_, r)| param_value(r, "OsResourceProperty") == Some("INTERNAL"))
        .map(|&(_, r)| path_of(r))
        .collect();
    let mut timing_triggered_tasks = BTreeSet::new();
    for (container, field) in [
        ("OsAlarmActivateTask", "OsAlarmActivateTaskRef"),
        ("OsAlarmSetEvent", "OsAlarmSetEventTaskRef"),
        (
            "OsScheduleTableTaskActivation",
            "OsScheduleTableActivateTaskRef",
        ),
        (
            "OsScheduleTableEventSetting",
            "OsScheduleTableSetEventTaskRef",
        ),
    ] {
        for &(_, n) in index.containers(container) {
            if let Some(target) = ref_value(n, field) {
                timing_triggered_tasks.insert(target.to_owned());
            }
        }
    }

    index
        .containers("OsTask")
        .iter()
        .map(|&(_, n)| {
            let path = path_of(n);
            let os_events: Vec<_> = ref_values(n, "OsTaskEventRef")
                .into_iter()
                .map(str::to_owned)
                .collect();
            let extended = !os_events.is_empty();
            let priority =
                param_value(n, "OsTaskPriority").and_then(crate::definitions::unsigned_integer);
            let nonpreemptive = param_value(n, "OsTaskSchedule") == Some("NON");
            let has_internal_resource = ref_values(n, "OsTaskResourceRef")
                .into_iter()
                .any(|r| internal_resources.contains(r));
            let autostart_modes: BTreeSet<&str> = n
                .descendants()
                .filter(|c| {
                    c.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*c) == "OsTaskAutostart"
                })
                .flat_map(|c| ref_values(c, "OsTaskAppModeRef"))
                .collect();
            let modes_valid_for_binding = if extended {
                app_mode_count == 0 || autostart_modes.len() == app_mode_count
            } else {
                autostart_modes.is_empty()
            };
            let reserved_positions = index
                .containers("RteBswEventToTaskMapping")
                .iter()
                .filter(|&&(_, m)| ref_value(m, "RteBswMappedToTaskRef") == Some(&path))
                .filter_map(|&(_, m)| {
                    param_value(m, "RteBswPositionInTask")
                        .and_then(crate::definitions::unsigned_integer)
                })
                .collect();
            let has_timing_triggers = timing_triggered_tasks.contains(&path);
            let is_owner = owner_path == Some(path.as_str());
            TaskInfo {
                task: AssemblyTask {
                    path,
                    extended,
                    os_events,
                    reserved_positions,
                    priority,
                    is_owner,
                },
                nonpreemptive,
                has_internal_resource,
                modes_valid_for_binding,
                has_timing_triggers,
            }
        })
        .collect()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ServerEligibility {
    Eligible,
    OwnerBlocked,
    NotSupported,
}

fn short_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn port_is_queued(p: &AssemblyProjection, instance: &str, port_path: &str) -> bool {
    p.ports
        .iter()
        .find(|port| port.endpoint.context == instance && port.endpoint.port == port_path)
        .is_some_and(|port| {
            port.specs.iter().any(|s| s.queue_length.is_some())
                || p.interfaces
                    .iter()
                    .find(|i| i.path == port.interface)
                    .is_some_and(|i| i.members.iter().any(|m| m.queued))
        })
}

fn runnable_remote_incompatible(
    index: &XmlIndex,
    p: &AssemblyProjection,
    instance: &str,
    runnable_path: &str,
) -> bool {
    let Some((_, runnable)) = index.get(runnable_path) else {
        return false;
    };
    if runnable
        .descendants()
        .any(|n| n.has_tag_name("SYNCHRONOUS-SERVER-CALL-POINT"))
    {
        return true;
    }
    for group in runnable.children().filter(|c| {
        matches!(
            c.tag_name().name(),
            "DATA-READ-ACCESSS"
                | "DATA-WRITE-ACCESSS"
                | "DATA-SEND-POINTS"
                | "DATA-RECEIVE-POINT-BY-ARGUMENTS"
                | "DATA-RECEIVE-POINT-BY-VALUES"
        )
    }) {
        for port_ref in group
            .descendants()
            .filter(|n| n.has_tag_name("PORT-PROTOTYPE-REF"))
            .filter_map(|n| n.text().map(str::trim))
        {
            if !port_is_queued(p, instance, port_ref) {
                return true;
            }
        }
    }
    false
}

fn server_requester_routes(p: &AssemblyProjection, provider: &PortEndpoint) -> Vec<PortEndpoint> {
    let mut visited = BTreeSet::new();
    let mut stack = vec![provider.clone()];
    let mut requesters = Vec::new();
    while let Some(cur) = stack.pop() {
        let key = (cur.context.clone(), cur.port.clone());
        if !visited.insert(key) {
            continue;
        }
        for conn in &p.connectors {
            if conn.delegation {
                if conn.to == cur {
                    stack.push(conn.from.clone());
                }
            } else if conn.to == cur {
                // Follow any delegation chains on the requester side down to the leaf SWC instance.
                let mut req_stack = vec![conn.from.clone()];
                let mut req_seen = BTreeSet::new();
                while let Some(req) = req_stack.pop() {
                    if !req_seen.insert((req.context.clone(), req.port.clone())) {
                        continue;
                    }
                    let delegated: Vec<_> = p
                        .connectors
                        .iter()
                        .filter(|d| d.delegation && d.from == req)
                        .map(|d| d.to.clone())
                        .collect();
                    if delegated.is_empty() {
                        requesters.push(req);
                    } else {
                        req_stack.extend(delegated);
                    }
                }
            }
        }
    }
    requesters
}

fn classify_events(
    index: &XmlIndex,
    p: &mut AssemblyProjection,
    task_infos: &[TaskInfo],
    owner_path: Option<&str>,
) {
    let bsw_mapped_runnables: BTreeSet<String> = index
        .by_tag("SWC-BSW-RUNNABLE-MAPPING")
        .iter()
        .filter_map(|&(_, n)| child_text(n, "SWC-RUNNABLE-REF"))
        .collect();
    let type_kind_by_instance: BTreeMap<&str, &str> = p
        .instances
        .iter()
        .filter_map(|inst| {
            p.types
                .iter()
                .find(|t| t.path == inst.type_path)
                .map(|t| (inst.path.as_str(), t.kind.as_str()))
        })
        .collect();
    let type_path_by_instance: BTreeMap<&str, &str> = p
        .instances
        .iter()
        .map(|inst| (inst.path.as_str(), inst.type_path.as_str()))
        .collect();

    let mut bound_non_server_by_task: BTreeSet<String> = BTreeSet::new();
    let mut bound_servers_by_task: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    let mut bound_owner_timing_runnables: BTreeSet<(String, String)> = BTreeSet::new();
    let mut event_count_by_instance_runnable: BTreeMap<(String, String), usize> = BTreeMap::new();

    for ev in &p.events {
        *event_count_by_instance_runnable
            .entry((ev.instance.clone(), ev.runnable.clone()))
            .or_insert(0) += 1;
        if ev.state == BindingState::Bound
            && let Some(task) = &ev.task
        {
            if ev.kind == "OPERATION-INVOKED-EVENT" {
                bound_servers_by_task
                    .entry(task.clone())
                    .or_default()
                    .push((ev.instance.clone(), ev.event.clone()));
            } else {
                bound_non_server_by_task.insert(task.clone());
                if ev.kind == "TIMING-EVENT"
                    && owner_path == Some(task.as_str())
                    && type_kind_by_instance.get(ev.instance.as_str()).copied() == Some(APPLICATION)
                {
                    bound_owner_timing_runnables.insert((ev.instance.clone(), ev.runnable.clone()));
                }
            }
        }
    }

    let owner_info = owner_path.and_then(|op| task_infos.iter().find(|t| t.task.path == op));
    let owner_short = owner_path.map(short_name).unwrap_or("OsTask");
    let owner_priority = owner_info.and_then(|o| o.task.priority);
    let (timing_triggers, timing_trigger_slots) = collect_timing_triggers(index);
    let bsw_slot_owners = collect_bsw_slot_owners(index);

    let ctx = ClassificationContext {
        index,
        projection: p,
        owner_info,
        bsw_mapped_runnables: &bsw_mapped_runnables,
        type_kind_by_instance: &type_kind_by_instance,
        type_path_by_instance: &type_path_by_instance,
        bound_owner_timing_runnables: &bound_owner_timing_runnables,
        event_count_by_instance_runnable: &event_count_by_instance_runnable,
    };

    let events_snapshot = p.events.clone();
    let mut updated = Vec::with_capacity(events_snapshot.len());

    for mut ev in events_snapshot {
        if ev.state == BindingState::Unknown {
            ev.binding_mode = EventBindingMode::NeedsConfirmation;
            ev.compatible_tasks = Vec::new();
            ev.compatible_task_options = Vec::new();
            ev.can_create_compatible_task = false;
            ev.can_configure_in_os = false;
            ev.compatibility_reason = Some(crate::product_message!(
                "backend.assembly.unknown",
                "path" => &ev.instance
            ));
            updated.push(ev);
            continue;
        }

        let remote_incompatible =
            runnable_remote_incompatible(index, p, &ev.instance, &ev.runnable);

        // Compute slot ownership & runnable-to-task pinning excluding the edited event itself.
        let mut slot_owners = bsw_slot_owners.clone();
        let mut pinned_task: Option<String> = None;
        for other in &p.events {
            if other.instance == ev.instance && other.event == ev.event {
                continue;
            }
            if other.state != BindingState::Bound {
                continue;
            }
            let Some(other_task) = &other.task else {
                continue;
            };
            if other.kind != "OPERATION-INVOKED-EVENT" {
                if other.instance == ev.instance && other.runnable == ev.runnable {
                    pinned_task = Some(other_task.clone());
                }
                let bit = other.os_event.clone().unwrap_or_default();
                let owner_entry = if other.kind == "DATA-RECEIVED-EVENT" {
                    SlotOwner::Data {
                        instance: other.instance.clone(),
                        port: other.source_port.clone().unwrap_or_default(),
                        member: other.member.clone().unwrap_or_default(),
                    }
                } else {
                    SlotOwner::Timing {
                        trigger: other.timing_source.clone(),
                        period_ms: other
                            .period_seconds
                            .as_deref()
                            .and_then(crate::integration::milliseconds),
                    }
                };
                slot_owners
                    .entry((other_task.clone(), bit))
                    .or_default()
                    .push(owner_entry);
            }
        }
        let owner_used_bits: BTreeSet<&str> = owner_path
            .map(|op| {
                slot_owners
                    .keys()
                    .filter(|(task, bit)| task == op && !bit.is_empty())
                    .map(|(_, bit)| bit.as_str())
                    .collect()
            })
            .unwrap_or_default();
        let owner_bit_budget_allows = |t: &TaskInfo, bit: &str| -> bool {
            if !t.task.is_owner || !t.task.extended {
                return true;
            }
            if owner_used_bits.contains(bit) {
                return true;
            }
            // Reserve at least one unused OsEvent bit on the ECU owner task for input_event.
            owner_used_bits.len() + 1 < t.task.os_events.len()
        };

        match ev.kind.as_str() {
            "OPERATION-INVOKED-EVENT" => {
                let eligibility = server_eligibility(&ctx, &ev, remote_incompatible);
                ev.binding_mode = if ev.state == BindingState::Bound {
                    EventBindingMode::MustBind
                } else if ev.mapping.is_some() {
                    EventBindingMode::DirectlyInvoked
                } else if eligibility == ServerEligibility::Eligible {
                    EventBindingMode::MustBind
                } else {
                    EventBindingMode::NeedsConfirmation
                };
                match eligibility {
                    ServerEligibility::NotSupported => {
                        ev.compatible_tasks = Vec::new();
                        ev.compatible_task_options = Vec::new();
                        ev.can_create_compatible_task = false;
                        ev.can_configure_in_os = false;
                        ev.compatibility_reason = Some(crate::product_message!(
                            "backend.assembly.event.directly_invoked_no_task"
                        ));
                    }
                    ServerEligibility::OwnerBlocked => {
                        ev.compatible_tasks = Vec::new();
                        ev.compatible_task_options = Vec::new();
                        ev.can_create_compatible_task = false;
                        ev.can_configure_in_os = true;
                        ev.compatibility_reason = Some(crate::product_message!(
                            "backend.assembly.event.server_owner_blocked",
                            "ownerTask" => owner_short
                        ));
                    }
                    ServerEligibility::Eligible => {
                        let options: Vec<CompatibleTaskOption> = task_infos
                            .iter()
                            .filter(|t| {
                                !t.task.is_owner
                                    && t.modes_valid_for_binding
                                    && t.task.priority.is_some_and(|prio| {
                                        owner_priority.is_some_and(|op| prio > op)
                                    })
                                    && t.task.reserved_positions.is_empty()
                                    && !t.has_timing_triggers
                                    && !bound_non_server_by_task.contains(&t.task.path)
                                    && bound_servers_by_task.get(&t.task.path).is_none_or(|list| {
                                        list.iter()
                                            .all(|(inst, e)| inst == &ev.instance && e == &ev.event)
                                    })
                            })
                            .map(|t| CompatibleTaskOption {
                                task: t.task.path.clone(),
                                os_events: if t.task.extended {
                                    t.task.os_events.clone()
                                } else {
                                    Vec::new()
                                },
                                timing_sources: Vec::new(),
                            })
                            .collect();
                        let at_task_capacity = task_infos.len() >= MAX_OS_TASKS;
                        let at_priority_ceiling = owner_priority == Some(u32::MAX);
                        let next_priority = owner_priority.and_then(|op| op.checked_add(1));
                        ev.compatible_tasks = options.iter().map(|o| o.task.clone()).collect();
                        ev.compatible_task_options = options;
                        ev.can_create_compatible_task =
                            next_priority.is_some() && !at_task_capacity;
                        ev.can_configure_in_os = true;
                        ev.compatibility_reason = if ev.compatible_tasks.is_empty() {
                            if at_task_capacity {
                                Some(crate::product_message!(
                                    "backend.assembly.event.task_capacity_ceiling",
                                    "limit" => MAX_OS_TASKS.to_string()
                                ))
                            } else if at_priority_ceiling {
                                Some(crate::product_message!(
                                    "backend.assembly.event.server_priority_ceiling",
                                    "ownerTask" => owner_short,
                                    "ownerPriority" => u32::MAX.to_string()
                                ))
                            } else {
                                Some(crate::product_message!(
                                    "backend.assembly.event.server_task_required",
                                    "ownerTask" => owner_short,
                                    "ownerPriority" => owner_priority.unwrap_or(1).to_string()
                                ))
                            }
                        } else {
                            None
                        };
                    }
                }
            }
            "TIMING-EVENT" => {
                ev.binding_mode = EventBindingMode::MustBind;
                let ev_period_ms = ev
                    .period_seconds
                    .as_deref()
                    .and_then(crate::integration::milliseconds);
                let mut options = Vec::new();
                for t in task_infos {
                    if !t.modes_valid_for_binding
                        || bound_servers_by_task
                            .get(&t.task.path)
                            .is_some_and(|list| !list.is_empty())
                        || pinned_task
                            .as_deref()
                            .is_some_and(|pt| pt != t.task.path.as_str())
                        || (remote_incompatible && owner_path.is_some() && !t.task.is_owner)
                    {
                        continue;
                    }
                    let mut matching_sources = Vec::new();
                    let mut legal_bits = Vec::new();
                    for trig in &timing_triggers {
                        if trig.task != t.task.path {
                            continue;
                        }
                        if ev_period_ms.is_some() && trig.period_ms != ev_period_ms {
                            continue;
                        }
                        if t.task.extended {
                            let Some(bit) = trig.os_event.as_deref() else {
                                continue;
                            };
                            if !t.task.os_events.iter().any(|b| b == bit) {
                                continue;
                            }
                            if !owner_bit_budget_allows(t, bit) {
                                continue;
                            }
                            let existing = slot_owners.get(&(t.task.path.clone(), bit.to_owned()));
                            let slot_ok = existing.is_none_or(|list| {
                                list.iter().all(|o| {
                                    matches!(
                                        o,
                                        SlotOwner::Timing { period_ms, .. }
                                            if *period_ms == ev_period_ms
                                    )
                                })
                            });
                            if !slot_ok {
                                continue;
                            }
                            if !legal_bits.iter().any(|b| b == bit) {
                                legal_bits.push(bit.to_owned());
                            }
                            matching_sources.push(CompatibleTimingSource {
                                source: trig.source.clone(),
                                os_event: Some(bit.to_owned()),
                            });
                        } else {
                            if trig.os_event.is_some() {
                                continue;
                            }
                            let existing = slot_owners.get(&(t.task.path.clone(), String::new()));
                            let slot_ok = existing.is_none_or(|list| {
                                list.iter().all(|o| {
                                    matches!(
                                        o,
                                        SlotOwner::Timing { trigger, period_ms }
                                            if trigger.as_deref() == Some(trig.source.as_str())
                                                && *period_ms == ev_period_ms
                                    )
                                })
                            });
                            if !slot_ok {
                                continue;
                            }
                            matching_sources.push(CompatibleTimingSource {
                                source: trig.source.clone(),
                                os_event: None,
                            });
                        }
                    }
                    if !matching_sources.is_empty() {
                        options.push(CompatibleTaskOption {
                            task: t.task.path.clone(),
                            os_events: legal_bits,
                            timing_sources: matching_sources,
                        });
                    }
                }
                ev.compatible_tasks = options.iter().map(|o| o.task.clone()).collect();
                ev.compatible_task_options = options;
                // Creating a bare OsTask without a matching OsAlarm/OsScheduleTable cannot satisfy schedule.rs.
                ev.can_create_compatible_task = false;
                ev.can_configure_in_os = true;
                ev.compatibility_reason = if ev.compatible_tasks.is_empty() {
                    Some(crate::product_message!(
                        "backend.assembly.event.no_compatible_task_timing"
                    ))
                } else {
                    None
                };
            }
            "DATA-RECEIVED-EVENT" => {
                ev.binding_mode = EventBindingMode::MustBind;
                let is_queued = ev
                    .source_port
                    .as_deref()
                    .is_some_and(|port| port_is_queued(p, &ev.instance, port));
                let owner_only = !is_queued || remote_incompatible;
                let my_data = SlotOwner::Data {
                    instance: ev.instance.clone(),
                    port: ev.source_port.clone().unwrap_or_default(),
                    member: ev.member.clone().unwrap_or_default(),
                };
                let mut options = Vec::new();
                for t in task_infos {
                    if !t.modes_valid_for_binding
                        || bound_servers_by_task
                            .get(&t.task.path)
                            .is_some_and(|list| !list.is_empty())
                        || pinned_task
                            .as_deref()
                            .is_some_and(|pt| pt != t.task.path.as_str())
                        || (owner_only && owner_path.is_some() && !t.task.is_owner)
                    {
                        continue;
                    }
                    if t.task.extended {
                        let mut legal_bits = Vec::new();
                        for bit in &t.task.os_events {
                            let key = (t.task.path.clone(), bit.clone());
                            if timing_trigger_slots.contains(&key) {
                                continue;
                            }
                            if !owner_bit_budget_allows(t, bit) {
                                continue;
                            }
                            let slot_ok = slot_owners
                                .get(&key)
                                .is_none_or(|list| list.iter().all(|o| *o == my_data));
                            if slot_ok {
                                legal_bits.push(bit.clone());
                            }
                        }
                        if !legal_bits.is_empty() {
                            options.push(CompatibleTaskOption {
                                task: t.task.path.clone(),
                                os_events: legal_bits,
                                timing_sources: Vec::new(),
                            });
                        }
                    } else {
                        let key = (t.task.path.clone(), String::new());
                        if timing_trigger_slots.contains(&key) {
                            continue;
                        }
                        let slot_ok = slot_owners
                            .get(&key)
                            .is_none_or(|list| list.iter().all(|o| *o == my_data));
                        if slot_ok {
                            options.push(CompatibleTaskOption {
                                task: t.task.path.clone(),
                                os_events: Vec::new(),
                                timing_sources: Vec::new(),
                            });
                        }
                    }
                }
                let at_task_capacity = task_infos.len() >= MAX_OS_TASKS;
                ev.compatible_tasks = options.iter().map(|o| o.task.clone()).collect();
                ev.compatible_task_options = options;
                ev.can_create_compatible_task = (!owner_only || owner_path.is_none())
                    && pinned_task.is_none()
                    && !at_task_capacity;
                ev.can_configure_in_os = true;
                ev.compatibility_reason = if ev.compatible_tasks.is_empty() {
                    if at_task_capacity && !owner_only && pinned_task.is_none() {
                        Some(crate::product_message!(
                            "backend.assembly.event.task_capacity_ceiling",
                            "limit" => MAX_OS_TASKS.to_string()
                        ))
                    } else {
                        Some(crate::product_message!(
                            "backend.assembly.event.no_compatible_task_data"
                        ))
                    }
                } else {
                    None
                };
            }
            _ => {
                ev.binding_mode = EventBindingMode::NeedsConfirmation;
                ev.compatible_tasks = Vec::new();
                ev.compatible_task_options = Vec::new();
                ev.can_create_compatible_task = false;
                ev.can_configure_in_os = false;
                ev.compatibility_reason = Some(crate::product_message!(
                    "backend.assembly.unknown",
                    "path" => &ev.instance
                ));
            }
        }
        updated.push(ev);
    }
    p.events = updated;
}

struct ClassificationContext<'a> {
    index: &'a XmlIndex<'a>,
    projection: &'a AssemblyProjection,
    owner_info: Option<&'a TaskInfo>,
    bsw_mapped_runnables: &'a BTreeSet<String>,
    type_kind_by_instance: &'a BTreeMap<&'a str, &'a str>,
    type_path_by_instance: &'a BTreeMap<&'a str, &'a str>,
    bound_owner_timing_runnables: &'a BTreeSet<(String, String)>,
    event_count_by_instance_runnable: &'a BTreeMap<(String, String), usize>,
}

fn server_eligibility(
    ctx: &ClassificationContext<'_>,
    ev: &InstanceEvent,
    remote_incompatible: bool,
) -> ServerEligibility {
    let Some(owner) = ctx.owner_info else {
        return ServerEligibility::NotSupported;
    };
    if ctx.type_kind_by_instance.get(ev.instance.as_str()).copied() != Some(APPLICATION)
        || ctx.bsw_mapped_runnables.contains(&ev.runnable)
        || remote_incompatible
        || ctx
            .event_count_by_instance_runnable
            .get(&(ev.instance.clone(), ev.runnable.clone()))
            .copied()
            .unwrap_or(0)
            != 1
    {
        return ServerEligibility::NotSupported;
    }
    let (Some(port), Some(member)) = (ev.source_port.as_deref(), ev.member.as_deref()) else {
        return ServerEligibility::NotSupported;
    };
    let routes = server_requester_routes(
        ctx.projection,
        &PortEndpoint {
            context: ev.instance.clone(),
            port: port.to_owned(),
        },
    );
    if routes.len() != 1 {
        return ServerEligibility::NotSupported;
    }
    let requester = &routes[0];
    if ctx
        .type_kind_by_instance
        .get(requester.context.as_str())
        .copied()
        != Some(APPLICATION)
    {
        return ServerEligibility::NotSupported;
    }
    let Some(client_type_path) = ctx.type_path_by_instance.get(requester.context.as_str()) else {
        return ServerEligibility::NotSupported;
    };
    let Some((_, client_type)) = ctx.index.get(client_type_path) else {
        return ServerEligibility::NotSupported;
    };
    let mut callers = Vec::new();
    for runnable in client_type
        .descendants()
        .filter(|n| n.has_tag_name("RUNNABLE-ENTITY"))
    {
        let runnable_path = path_of(runnable);
        for call in runnable
            .descendants()
            .filter(|c| c.has_tag_name("SYNCHRONOUS-SERVER-CALL-POINT"))
        {
            if descendant(call, "CONTEXT-R-PORT-REF").as_deref() == Some(requester.port.as_str())
                && descendant(call, "TARGET-REQUIRED-OPERATION-REF").as_deref() == Some(member)
            {
                callers.push(runnable_path.clone());
            }
        }
    }
    if callers.len() != 1
        || !ctx
            .bound_owner_timing_runnables
            .contains(&(requester.context.clone(), callers[0].clone()))
    {
        return ServerEligibility::NotSupported;
    }
    if owner.nonpreemptive || owner.has_internal_resource {
        return ServerEligibility::OwnerBlocked;
    }
    ServerEligibility::Eligible
}

fn boolean(raw: &str) -> Option<bool> {
    match raw {
        "true" | "1" => Some(true),
        "false" | "0" => Some(false),
        _ => None,
    }
}

pub(super) fn events(index: &XmlIndex, instances: &[SwcInstance]) -> Vec<InstanceEvent> {
    let mut rows = Vec::new();
    for i in instances {
        let Some((_, ty)) = index.get(&i.type_path) else {
            continue;
        };
        let owners: Vec<_> = index
            .containers("RteSwComponentInstance")
            .iter()
            .filter(|&&(_, n)| ref_value(n, "RteSoftwareComponentInstanceRef") == Some(&i.path))
            .collect();
        let owner = match owners.as_slice() {
            [(_, n)] if ref_values(*n, "RteSoftwareComponentInstanceRef").len() == 1 => Some(*n),
            _ => None,
        };
        let maps: Vec<_> = owner
            .into_iter()
            .flat_map(|o| o.descendants())
            .filter(|m| {
                m.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*m) == "RteEventToTaskMapping"
            })
            .collect();
        let ambiguous = owner.is_none()
            || maps.iter().any(|m| {
                let refs = ref_values(*m, "RteEventRef");
                let [path] = refs.as_slice() else { return true };
                !index
                    .get(path)
                    .is_some_and(|(_, event)| event.ancestors().any(|a| a == ty))
            });
        for e in ty.descendants().filter(|n| {
            matches!(
                n.tag_name().name(),
                "TIMING-EVENT" | "DATA-RECEIVED-EVENT" | "OPERATION-INVOKED-EVENT"
            )
        }) {
            let event = path_of(e);
            let matching: Vec<_> = maps
                .iter()
                .copied()
                .filter(|m| ref_value(*m, "RteEventRef") == Some(&event))
                .collect();
            let mapping = match matching.as_slice() {
                [m] => Some(*m),
                _ => None,
            };
            let field = |key: &str| mapping.and_then(|m| ref_value(m, key)).map(str::to_owned);
            let task = field("RteMappedToTaskRef");
            let os_event = field("RteUsedOsEventRef");
            let timing_source =
                field("RteUsedOsAlarmRef").or_else(|| field("RteUsedOsSchTblExpiryPointRef"));
            let position = mapping
                .and_then(|m| param_value(m, "RtePositionInTask"))
                .and_then(crate::definitions::unsigned_integer);
            let flag = mapping
                .and_then(|m| param_value(m, "RteEventIsMappedToTask"))
                .and_then(boolean);
            let conflicting_refs = mapping.is_some_and(|m| {
                ref_values(m, "RteMappedToTaskRef").len() > 1
                    || ref_values(m, "RteUsedOsEventRef").len() > 1
                    || ref_values(m, "RteUsedOsAlarmRef").len()
                        + ref_values(m, "RteUsedOsSchTblExpiryPointRef").len()
                        > 1
            });
            let state = if ambiguous || matching.len() > 1 || conflicting_refs {
                BindingState::Unknown
            } else if matching.is_empty()
                || (flag == Some(false)
                    && task.is_none()
                    && position.is_none()
                    && os_event.is_none()
                    && timing_source.is_none())
            {
                BindingState::Unbound
            } else if flag == Some(true)
                && position.is_some()
                && task
                    .as_ref()
                    .and_then(|t| index.get(t))
                    .is_some_and(|(_, n)| def_tail(n) == "OsTask")
            {
                BindingState::Bound
            } else {
                BindingState::Unknown
            };
            rows.push(InstanceEvent {
                instance: i.path.clone(),
                event,
                kind: e.tag_name().name().into(),
                runnable: child_text(e, "START-ON-EVENT-REF").unwrap_or_default(),
                period_seconds: child_text(e, "PERIOD"),
                source_port: descendant(e, "CONTEXT-R-PORT-REF")
                    .or_else(|| descendant(e, "CONTEXT-P-PORT-REF")),
                member: descendant(e, "TARGET-DATA-ELEMENT-REF")
                    .or_else(|| descendant(e, "TARGET-PROVIDED-OPERATION-REF")),
                owner: owner.map(path_of),
                mapping: mapping.map(path_of),
                state,
                task,
                os_event,
                position,
                timing_source,
                binding_mode: EventBindingMode::NeedsConfirmation,
                compatible_tasks: Vec::new(),
                compatible_task_options: Vec::new(),
                can_create_compatible_task: false,
                can_configure_in_os: false,
                compatibility_reason: None,
            });
        }
    }
    rows.sort_by(|a, b| {
        (&a.task, a.position, &a.instance, &a.event).cmp(&(
            &b.task,
            b.position,
            &b.instance,
            &b.event,
        ))
    });
    rows
}
