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
    p.tasks = tasks(index);
    p.events = events(index, &p.instances);
    for tag in ["OsAlarm", "OsScheduleTableExpiryPoint"] {
        p.timing_sources
            .extend(index.containers(tag).iter().map(|&(_, n)| path_of(n)));
    }
    p
}

fn tasks(index: &XmlIndex) -> Vec<AssemblyTask> {
    index
        .containers("OsTask")
        .iter()
        .map(|&(_, n)| {
            let path = path_of(n);
            let os_events: Vec<_> = ref_values(n, "OsTaskEventRef")
                .into_iter()
                .map(str::to_owned)
                .collect();
            let reserved_positions = index
                .containers("RteBswEventToTaskMapping")
                .iter()
                .filter(|&&(_, m)| ref_value(m, "RteBswMappedToTaskRef") == Some(&path))
                .filter_map(|&(_, m)| {
                    param_value(m, "RteBswPositionInTask")
                        .and_then(crate::definitions::unsigned_integer)
                })
                .collect();
            AssemblyTask {
                path,
                extended: !os_events.is_empty(),
                os_events,
                reserved_positions,
            }
        })
        .collect()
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
