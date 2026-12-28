use super::super::component::{
    DataPort, c_name, implementation, milliseconds, name, one, referenced,
};
use super::super::graph::Graph;
use super::super::{
    ContractArgument, PlanDiagnostic, catalog, component, mode_binding, rte_types, schedule,
    short_name,
};
use super::bsw_targets::zero_seconds;
use super::dcm_services::inspect_dcm_services;
use super::{
    BswTarget, Component, DataAccess, DcmModeDefinition, DiagnosticSessionPort, Endpoint,
    Operation, Runnable, fail, path,
};
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn reference_descendant(
    graph: &Graph,
    index: usize,
    tag: &str,
) -> Result<usize, Vec<PlanDiagnostic>> {
    let reference = one(
        graph,
        index,
        graph.descendants(index, tag),
        "REFERENCE_UNRESOLVED",
    )?;
    graph
        .objects
        .get(&graph.elements[reference].text)
        .copied()
        .ok_or_else(|| fail(graph, reference, "REFERENCE_UNRESOLVED"))
}

fn native_type(
    graph: &Graph,
    argument: usize,
    behavior: usize,
    arrays: &mut BTreeMap<String, String>,
    types: &[rte_types::RteDataType],
) -> Result<(String, String), Vec<PlanDiagnostic>> {
    let datatype = referenced(graph, argument, "TYPE-TREF", "TYPE_MAP_MISSING")?;
    let mapped = if graph.elements[datatype].tag == "APPLICATION-PRIMITIVE-DATA-TYPE" {
        if graph.text(datatype, "CATEGORY") != Some("VALUE") {
            return Err(fail(graph, datatype, "TYPE_CONFLICT"));
        }
        let mappings = graph
            .descendants(behavior, "DATA-TYPE-MAPPING-REF")
            .into_iter()
            .filter_map(|reference| graph.objects.get(&graph.elements[reference].text).copied())
            .flat_map(|set| graph.descendants(set, "DATA-TYPE-MAP"))
            .filter(|map| graph.target(*map, "APPLICATION-DATA-TYPE-REF") == Some(datatype))
            .collect();
        let mapping = one(graph, argument, mappings, "TYPE_MAP_MISSING")?;
        referenced(
            graph,
            mapping,
            "IMPLEMENTATION-DATA-TYPE-REF",
            "TYPE_MAP_MISSING",
        )?
    } else {
        datatype
    };
    // rte_types coalesces identical C producers across packages; retain the referenced path.
    let checked = types
        .iter()
        .find(|item| item.symbol == name(graph, mapped))
        .ok_or_else(|| fail(graph, argument, "SERVICE_TYPE_CONFLICT"))?;
    if checked.array_length.is_some() {
        // Preserve the selected fixed array C/S contract; scalar types share rte_types.
        if !types.iter().any(|leaf| {
            leaf.symbol == checked.native_type
                && leaf.native_type == "uint8"
                && leaf.array_length.is_none()
        }) || !matches!(graph.text(argument, "DIRECTION"), Some("OUT" | "IN"))
        {
            return Err(fail(graph, argument, "SERVICE_TYPE_CONFLICT"));
        }
        arrays.insert(path(graph, mapped), checked.symbol.clone());
    }
    let identity = if datatype == mapped {
        path(graph, mapped)
    } else {
        format!("{}:{}", path(graph, datatype), path(graph, mapped))
    };
    Ok((checked.symbol.clone(), identity))
}

fn application_errors(
    graph: &Graph,
    interface: usize,
    operation: usize,
) -> Result<BTreeMap<String, u8>, Vec<PlanDiagnostic>> {
    // Preserve the selected Dcm DataServices contract while ordinary interfaces use general errors.
    let interface_name = name(graph, interface);
    let dcm_read = name(graph, operation) == "ReadData"
        && interface_name.starts_with("DataServices_")
        && (graph.text(interface, "SERVICE-KIND") == Some("DIAGNOSTIC-COMMUNICATION-MANAGER")
            || graph
                .of_kind("ECUC-CONTAINER-VALUE")
                .into_iter()
                .any(|index| {
                    graph.text(index, "DEFINITION-REF")
                        == Some("/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData")
                        && interface_name == format!("DataServices_{}", name(graph, index))
                }));
    let mut errors = BTreeMap::new();
    let mut references = BTreeSet::new();
    for reference in graph.descendants(operation, "POSSIBLE-ERROR-REF") {
        let error = graph.index(&graph.elements[reference].text)?;
        let code = graph
            .text(error, "ERROR-CODE")
            .and_then(rte_types::integer_constant)
            .filter(|code| (0..=63).contains(code))
            .ok_or_else(|| fail(graph, error, "APPLICATION_ERROR_UNSUPPORTED"))?;
        if !graph.within(error, interface)
            || graph.elements[error].tag != "APPLICATION-ERROR"
            || ((code == 0) != (name(graph, error) == "E_OK"))
            || !references.insert(error)
        {
            return Err(fail(graph, reference, "APPLICATION_ERROR_UNSUPPORTED"));
        }
        errors.insert(
            format!(
                "RTE_E_{}_{}",
                c_name(&name(graph, interface)),
                c_name(&name(graph, error))
            ),
            code as u8,
        );
    }
    if dcm_read
        && (errors.len() != 1
            || errors.get(&format!("RTE_E_{}_E_NOT_OK", c_name(&interface_name))) != Some(&1))
    {
        return Err(fail(graph, operation, "APPLICATION_ERROR_UNSUPPORTED"));
    }
    Ok(errors)
}

#[derive(Clone, Copy)]
struct ComponentBehavior<'a> {
    graph: &'a Graph,
    component: usize,
    behavior: usize,
}

#[derive(Clone, Copy)]
struct PortBinding {
    port: usize,
    interface: usize,
    read: bool,
}

struct ComponentPorts {
    interfaces: BTreeMap<String, String>,
    data_ports: Vec<DataPort>,
    data_accesses: Vec<DataAccess>,
    operations: Vec<Operation>,
    diagnostic_session_port: Option<DiagnosticSessionPort>,
    diagnostic_mode_ports: Vec<DiagnosticSessionPort>,
    mode_ports: Vec<mode_binding::ModePort>,
}

fn inspect_component_runnables(
    graph: &Graph,
    component: usize,
    behavior: usize,
    targets: &BTreeMap<String, BswTarget>,
) -> Result<Vec<Runnable>, Vec<PlanDiagnostic>> {
    for events in graph.children(behavior, "EVENTS") {
        for event in &graph.elements[events].children {
            if !matches!(
                graph.elements[*event].tag.as_str(),
                "TIMING-EVENT" | "OPERATION-INVOKED-EVENT" | "DATA-RECEIVED-EVENT"
            ) {
                return Err(fail(graph, *event, "EVENT_UNSUPPORTED"));
            }
        }
    }
    let mut runnables = Vec::new();
    for runnable in graph.descendants(behavior, "RUNNABLE-ENTITY") {
        if !targets.contains_key(&path(graph, runnable))
            && graph.text(runnable, "SW-ADDR-METHOD-REF").is_some()
        {
            return Err(fail(graph, runnable, "UNSUPPORTED_COMPONENT_FEATURE"));
        }
        if graph
            .text(runnable, "MINIMUM-START-INTERVAL")
            .is_some_and(|value| !zero_seconds(value))
        {
            return Err(fail(graph, runnable, "MINIMUM_START_INTERVAL_UNSUPPORTED"));
        }
        if !targets.contains_key(&path(graph, runnable))
            && !matches!(
                graph.text(runnable, "CAN-BE-INVOKED-CONCURRENTLY"),
                Some("false" | "0")
            )
        {
            return Err(fail(graph, runnable, "REENTRANCY_UNSUPPORTED"));
        }
        let events = graph
            .descendants(behavior, "TIMING-EVENT")
            .into_iter()
            .chain(graph.descendants(behavior, "OPERATION-INVOKED-EVENT"))
            .chain(graph.descendants(behavior, "DATA-RECEIVED-EVENT"))
            .filter(|event| graph.target(*event, "START-ON-EVENT-REF") == Some(runnable))
            .collect::<Vec<_>>();
        // The existing Dcm client is invoked by BSW rather than an application event.
        if events.is_empty() && graph.elements[component].tag == "SERVICE-SW-COMPONENT-TYPE" {
            let symbol = graph.text(runnable, "SYMBOL").unwrap_or("").to_owned();
            if !catalog::c_identifier(&symbol) {
                return Err(fail(graph, runnable, "SYMBOL_PRODUCER_DUPLICATE"));
            }
            runnables.push(Runnable {
                path: path(graph, runnable),
                symbol,
                event: None,
                additional_events: Vec::new(),
                period_ms: None,
                bsw_target: targets.get(&path(graph, runnable)).cloned(),
            });
            continue;
        }
        if events
            .iter()
            .any(|event| graph.elements[*event].tag == "OPERATION-INVOKED-EVENT")
            && events
                .iter()
                .any(|event| graph.elements[*event].tag != "OPERATION-INVOKED-EVENT")
        {
            return Err(fail(graph, runnable, "SCHEDULE_NOT_UNIQUE"));
        }
        let event = *events
            .first()
            .ok_or_else(|| fail(graph, runnable, "SCHEDULE_NOT_UNIQUE"))?;
        let mut first_period = None;
        for &event in &events {
            if graph.elements[event].tag != "TIMING-EVENT" {
                continue;
            }
            let period = graph
                .text(event, "PERIOD")
                .and_then(milliseconds)
                .ok_or_else(|| fail(graph, event, "PERIOD_UNSUPPORTED"))?;
            if graph
                .text(event, "OFFSET")
                .is_some_and(|value| !zero_seconds(value))
            {
                return Err(fail(graph, event, "PERIOD_UNSUPPORTED"));
            }

            first_period.get_or_insert(period);
        }
        let symbol = graph.text(runnable, "SYMBOL").unwrap_or("").to_owned();
        if !catalog::c_identifier(&symbol) {
            return Err(fail(graph, runnable, "SYMBOL_PRODUCER_DUPLICATE"));
        }
        runnables.push(Runnable {
            path: path(graph, runnable),
            symbol,
            event: Some(path(graph, event)),
            additional_events: events.iter().skip(1).map(|e| path(graph, *e)).collect(),
            period_ms: first_period,
            bsw_target: targets.get(&path(graph, runnable)).cloned(),
        });
    }
    // Every event must target a runnable owned by this behavior.
    for event in graph
        .descendants(behavior, "TIMING-EVENT")
        .into_iter()
        .chain(graph.descendants(behavior, "OPERATION-INVOKED-EVENT"))
        .chain(graph.descendants(behavior, "DATA-RECEIVED-EVENT"))
    {
        if !runnables.iter().any(|runnable| {
            graph
                .target(event, "START-ON-EVENT-REF")
                .is_some_and(|target| runnable.path == path(graph, target))
        }) {
            return Err(fail(graph, event, "EVENT_OWNERSHIP"));
        }
    }
    Ok(runnables)
}

fn record_members(
    graph: &Graph,
    application: usize,
    implementation: usize,
    specification: usize,
    queued: bool,
) -> Result<Vec<component::RecordMember>, Vec<PlanDiagnostic>> {
    let app = graph.descendants(application, "APPLICATION-RECORD-ELEMENT");
    let implementation_members =
        graph.descendants(implementation, "IMPLEMENTATION-DATA-TYPE-ELEMENT");
    let records = graph.descendants(specification, "RECORD-VALUE-SPECIFICATION");
    let fields = records
        .first()
        .and_then(|record| graph.children(*record, "FIELDS").first().copied())
        .map(|fields| graph.elements[fields].children.as_slice())
        .unwrap_or_default();
    if app.is_empty()
        || app.len() != implementation_members.len()
        || (!queued && (records.len() != 1 || fields.len() != app.len()))
    {
        return Err(fail(graph, specification, "COM_GROUP_RECORD"));
    }
    app.into_iter()
        .zip(implementation_members)
        .enumerate()
        .map(|(index, (app, member))| {
            let leaf = reference_descendant(graph, member, "IMPLEMENTATION-DATA-TYPE-REF")?;
            let signal_type = component::SignalType::read(graph, leaf)?;
            let initializer = if queued {
                "0".to_owned()
            } else if signal_type.native == "uint8_n" {
                let values = graph.descendants(fields[index], "VALUE");
                if values.len() != usize::from(signal_type.bits / 8) {
                    return Err(fail(graph, fields[index], "INIT_VALUE_REQUIRED"));
                }
                let bytes = values
                    .iter()
                    .map(|value| {
                        rte_types::integer_constant(&graph.elements[*value].text)
                            .and_then(|value| u8::try_from(value).ok())
                            .map(|byte| format!("{byte}u"))
                            .ok_or_else(|| fail(graph, *value, "INIT_VALUE_REQUIRED"))
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                format!("{{{}}}", bytes.join(", "))
            } else {
                let text = graph
                    .text(fields[index], "VALUE")
                    .and_then(|text| signal_type.constant(text, signal_type.bits))
                    .ok_or_else(|| fail(graph, fields[index], "INIT_VALUE_REQUIRED"))?;
                component::scalar_initializer(signal_type.native, text)
            };
            Ok(component::RecordMember {
                field: name(graph, member),
                application_path: path(graph, app),
                implementation_path: path(graph, member),
                implementation_type: path(graph, leaf),
                initializer,
            })
        })
        .collect()
}

#[derive(Default)]
struct BehaviorIndex<'a> {
    accesses: BTreeMap<&'a str, Vec<usize>>,
    mapping_sets: Vec<usize>,
}

impl<'a> BehaviorIndex<'a> {
    fn new(graph: &'a Graph, behavior: usize) -> Self {
        let mut index = Self::default();
        for reference in graph.descendants(behavior, "PORT-PROTOTYPE-REF") {
            index
                .accesses
                .entry(&graph.elements[reference].text)
                .or_default()
                .push(reference);
        }
        index.mapping_sets = graph
            .descendants(behavior, "DATA-TYPE-MAPPING-REF")
            .into_iter()
            .filter_map(|reference| graph.objects.get(&graph.elements[reference].text).copied())
            .collect();
        index
    }
}

fn inspect_sender_receiver_port(
    graph: &Graph,
    instance: usize,
    behavior: &BehaviorIndex<'_>,
    binding: PortBinding,
    runnables: &[Runnable],
    ports: &mut ComponentPorts,
) -> Result<(), Vec<PlanDiagnostic>> {
    let PortBinding {
        port,
        interface,
        read,
    } = binding;
    let element = one(
        graph,
        port,
        graph.descendants(interface, "VARIABLE-DATA-PROTOTYPE"),
        "TYPE_CONFLICT",
    )?;
    let application = referenced(graph, element, "TYPE-TREF", "TYPE_MAP_MISSING")?;
    let category = match (
        graph.elements[application].tag.as_str(),
        graph.text(application, "CATEGORY"),
    ) {
        ("APPLICATION-PRIMITIVE-DATA-TYPE", Some("VALUE")) => "VALUE",
        ("APPLICATION-ARRAY-DATA-TYPE", Some("ARRAY")) => "ARRAY",
        ("APPLICATION-RECORD-DATA-TYPE", Some("STRUCTURE")) => "STRUCTURE",
        _ => return Err(fail(graph, element, "TYPE_CONFLICT")),
    };
    let (implementation, mapping_set) =
        implementation(graph, port, &behavior.mapping_sets, application)?;
    if graph.text(implementation, "CATEGORY") != Some(category) {
        return Err(fail(graph, element, "TYPE_CONFLICT"));
    }
    let queued = graph.descendants(
        port,
        if read {
            "QUEUED-RECEIVER-COM-SPEC"
        } else {
            "QUEUED-SENDER-COM-SPEC"
        },
    );
    let is_queued = !queued.is_empty();
    let specification = one(
        graph,
        port,
        graph
            .descendants(
                port,
                if read {
                    "NONQUEUED-RECEIVER-COM-SPEC"
                } else {
                    "NONQUEUED-SENDER-COM-SPEC"
                },
            )
            .into_iter()
            .chain(queued.iter().copied())
            .collect(),
        "TYPE_CONFLICT",
    )?;
    let queue_length = if !read || !is_queued {
        None
    } else {
        Some(
            graph
                .text(specification, "QUEUE-LENGTH")
                .and_then(|length| length.parse::<u16>().ok())
                .filter(|length| *length != 0)
                .ok_or_else(|| fail(graph, specification, "QUEUE_LENGTH"))?,
        )
    };
    let policies = graph.descendants(element, "SW-IMPL-POLICY");
    match policies.as_slice() {
        [] if !is_queued || read => {}
        [policy] if (graph.elements[*policy].text == "QUEUED") == is_queued => {}
        _ => return Err(fail(graph, element, "QUEUE_POLICY")),
    }
    let record_members = if category == "STRUCTURE" {
        record_members(graph, application, implementation, specification, is_queued)?
    } else {
        Vec::new()
    };
    let initial = graph.descendants(specification, "VALUE");
    let (initial_value, array_initial) = if category == "STRUCTURE" {
        (0, Vec::new())
    } else if category == "ARRAY" {
        let signal_type = component::SignalType::read(graph, implementation)?;
        if is_queued {
            (0, vec![0; usize::from(signal_type.bits / 8)])
        } else {
            let values = initial
                .iter()
                .map(|index| {
                    rte_types::integer_constant(&graph.elements[*index].text)
                        .and_then(|value| u8::try_from(value).ok())
                        .ok_or_else(|| fail(graph, *index, "INIT_VALUE_REQUIRED"))
                })
                .collect::<Result<Vec<_>, _>>()?;
            if values.len() != usize::from(signal_type.bits / 8) {
                return Err(fail(graph, specification, "INIT_VALUE_REQUIRED"));
            }
            (0, values)
        }
    } else if is_queued {
        component::SignalType::read(graph, implementation)?;
        (0, Vec::new())
    } else {
        let signal_type = component::SignalType::read(graph, implementation)?;
        let initial = one(graph, specification, initial, "INIT_VALUE_REQUIRED")?;
        let value = signal_type
            .constant(&graph.elements[initial].text, signal_type.bits)
            .ok_or_else(|| fail(graph, initial, "INIT_VALUE_REQUIRED"))?;
        (value, Vec::new())
    };
    if graph.target(specification, "DATA-ELEMENT-REF") != Some(element)
        || !graph.descendants(interface, "INVALID-VALUE").is_empty()
        || !graph.descendants(application, "INVALID-VALUE").is_empty()
        || !graph
            .descendants(implementation, "INVALID-VALUE")
            .is_empty()
    {
        return Err(fail(graph, specification, "TYPE_CONFLICT"));
    }
    let Some(accesses) = behavior.accesses.get(graph.elements[port].object.as_str()) else {
        return Err(fail(graph, port, "PORT_ACCESS_MISSING"));
    };
    let mut owners = BTreeSet::new();
    for &access in accesses {
        let owner = graph
            .ancestor(access, "RUNNABLE-ENTITY")
            .ok_or_else(|| fail(graph, access, "PORT_ACCESS_OWNERSHIP"))?;
        let variable = graph
            .ancestor(access, "VARIABLE-ACCESS")
            .ok_or_else(|| fail(graph, access, "PORT_ACCESS_OWNERSHIP"))?;
        if reference_descendant(graph, variable, "TARGET-DATA-PROTOTYPE-REF")? != element
            || !runnables
                .iter()
                .any(|runnable| runnable.path == path(graph, owner))
            || graph
                .ancestor(
                    access,
                    if read {
                        "DATA-RECEIVE-POINT-BY-ARGUMENTS"
                    } else {
                        "DATA-SEND-POINTS"
                    },
                )
                .is_none()
        {
            return Err(fail(graph, access, "PORT_ACCESS_OWNERSHIP"));
        }
        ports.data_accesses.push(DataAccess {
            path: path(graph, variable),
            endpoint: Endpoint {
                instance: path(graph, instance),
                port: path(graph, port),
                member: path(graph, element),
            },
            runnable: path(graph, owner),
            read,
        });
        owners.insert(path(graph, owner));
    }
    // Every port access above recorded its owning runnable.
    let Some(runnable) = owners.into_iter().next() else {
        return Err(fail(graph, port, "PORT_ACCESS_OWNERSHIP"));
    };
    ports.data_ports.push(DataPort {
        path: path(graph, port),
        name: name(graph, port),
        element: path(graph, element),
        element_name: name(graph, element),
        application_type: path(graph, application),
        implementation_type: path(graph, implementation),
        mapping_set: path(graph, mapping_set),
        c_type: c_name(&name(graph, implementation)),
        read,
        api_symbol: format!(
            "Rte_{}_{}_{}",
            if is_queued && !read {
                "Send"
            } else if is_queued {
                "Receive"
            } else if read {
                "Read"
            } else {
                "Write"
            },
            c_name(&name(graph, port)),
            c_name(&name(graph, element))
        ),
        runnable,
        initial_value,
        array_initial,
        queued_sender: is_queued && !read,
        queue_length,
        record_members,
        handle_never_received: read
            && matches!(
                graph.text(specification, "HANDLE-NEVER-RECEIVED"),
                Some("true" | "1")
            ),
        alive_timeout_ms: if read && queue_length.is_none() {
            let value = graph
                .text(specification, "ALIVE-TIMEOUT")
                .ok_or_else(|| fail(graph, specification, "FRESHNESS_REQUIRED"))?;
            if zero_seconds(value) {
                Some(0)
            } else {
                Some(
                    milliseconds(value)
                        .ok_or_else(|| fail(graph, specification, "FRESHNESS_REQUIRED"))?,
                )
            }
        } else {
            None
        },
    });
    Ok(())
}

fn inspect_client_server_port(
    owner: ComponentBehavior<'_>,
    binding: PortBinding,
    runnables: &[Runnable],
    rte_types: &[rte_types::RteDataType],
    arrays: &mut BTreeMap<String, String>,
    ports: &mut ComponentPorts,
) -> Result<(), Vec<PlanDiagnostic>> {
    let ComponentBehavior {
        graph,
        component,
        behavior,
    } = owner;
    let PortBinding {
        port,
        interface,
        read,
    } = binding;
    let interface_operations = graph.descendants(interface, "CLIENT-SERVER-OPERATION");
    if interface_operations.is_empty() {
        return Err(fail(graph, interface, "SERVICE_TYPE_CONFLICT"));
    }
    let specs = graph.descendants(
        port,
        if read {
            "CLIENT-COM-SPEC"
        } else {
            "SERVER-COM-SPEC"
        },
    );
    let mut specified = BTreeSet::new();
    for spec in &specs {
        let operation = graph.target(*spec, "OPERATION-REF");
        if !operation.is_some_and(|operation| {
            interface_operations.contains(&operation) && specified.insert(operation)
        }) {
            return Err(fail(graph, *spec, "SERVICE_TYPE_CONFLICT"));
        }
    }
    for operation in interface_operations {
        let application_errors = application_errors(graph, interface, operation)?;
        if graph
            .text(operation, "NO-RETURN-VALUE-PROVIDED")
            .is_some_and(|value| !matches!(value, "false" | "0"))
        {
            return Err(fail(graph, operation, "APPLICATION_ERROR_UNSUPPORTED"));
        }
        let specs = graph
            .descendants(
                port,
                if read {
                    "CLIENT-COM-SPEC"
                } else {
                    "SERVER-COM-SPEC"
                },
            )
            .into_iter()
            .filter(|spec| graph.target(*spec, "OPERATION-REF") == Some(operation))
            .collect();
        let spec = one(graph, port, specs, "SERVICE_TYPE_CONFLICT")?;
        if !read && graph.text(spec, "QUEUE-LENGTH") != Some("1") {
            return Err(fail(graph, spec, "SERVICE_TYPE_CONFLICT"));
        }
        let mut arguments = Vec::new();
        let mut argument_types = Vec::new();
        for argument in graph.descendants(operation, "ARGUMENT-DATA-PROTOTYPE") {
            if graph
                .text(argument, "SERVER-ARGUMENT-IMPL-POLICY")
                .is_some_and(|policy| policy != "USE-ARGUMENT-TYPE")
            {
                return Err(fail(graph, argument, "SERVICE_TYPE_CONFLICT"));
            }
            let direction = graph.text(argument, "DIRECTION").unwrap_or("");
            if !matches!(direction, "IN" | "OUT" | "INOUT") {
                return Err(fail(graph, argument, "ARGUMENT_DIRECTION"));
            }
            let (native, identity) = native_type(graph, argument, behavior, arrays, rte_types)?;
            arguments.push(ContractArgument {
                name: c_name(&name(graph, argument)),
                native_type: match (arrays.values().any(|array| array == &native), direction) {
                    (true, "IN") => format!("const {native}"),
                    (false, "OUT" | "INOUT") => format!("{native} *"),
                    _ => native,
                },
                direction: direction.into(),
            });
            argument_types.push(identity);
        }
        let mut callers = Vec::new();
        let mut call_points = Vec::new();
        let (runnable, event) = if read {
            let calls = graph
                .descendants(behavior, "SYNCHRONOUS-SERVER-CALL-POINT")
                .into_iter()
                .filter(|call| {
                    graph
                        .descendants(*call, "CONTEXT-R-PORT-REF")
                        .iter()
                        .any(|reference| graph.elements[*reference].text == path(graph, port))
                        && graph
                            .descendants(*call, "TARGET-REQUIRED-OPERATION-REF")
                            .iter()
                            .any(|reference| {
                                graph.elements[*reference].text == path(graph, operation)
                            })
                })
                .collect::<Vec<_>>();
            if calls.is_empty() {
                return Err(fail(graph, port, "SERVICE_CLIENT_MISSING"));
            }
            for call in &calls {
                let owner = graph
                    .ancestor(*call, "RUNNABLE-ENTITY")
                    .ok_or_else(|| fail(graph, *call, "SERVICE_CLIENT_MISSING"))?;
                if !graph.within(owner, behavior)
                    || (graph.elements[component].tag == "APPLICATION-SW-COMPONENT-TYPE"
                        && !runnables
                            .iter()
                            .any(|runnable| runnable.path == path(graph, owner)))
                {
                    return Err(fail(graph, *call, "CALL_POINT_OWNERSHIP"));
                }
                callers.push(path(graph, owner));
                call_points.push(path(graph, *call));
            }
            (callers[0].clone(), None)
        } else {
            let events = graph
                .descendants(behavior, "OPERATION-INVOKED-EVENT")
                .into_iter()
                .filter(|event| {
                    graph
                        .descendants(*event, "CONTEXT-P-PORT-REF")
                        .iter()
                        .any(|reference| graph.elements[*reference].text == path(graph, port))
                        && graph
                            .descendants(*event, "TARGET-PROVIDED-OPERATION-REF")
                            .iter()
                            .any(|reference| {
                                graph.elements[*reference].text == path(graph, operation)
                            })
                })
                .collect();
            let event = one(graph, port, events, "SERVICE_CLIENT_MISSING")?;
            let runnable = referenced(graph, event, "START-ON-EVENT-REF", "EVENT_OWNERSHIP")?;
            (path(graph, runnable), Some(path(graph, event)))
        };
        let api = format!(
            "Rte_Call_{}_{}",
            c_name(&name(graph, port)),
            c_name(&name(graph, operation))
        );
        ports.operations.push(Operation {
            port: path(graph, port),
            interface: path(graph, interface),
            operation: path(graph, operation),
            application_errors,
            read,
            api_symbol: api.clone(),
            implementation_symbol: format!(
                "Rte_Call_{}_{}",
                c_name(&name(graph, component)),
                api.trim_start_matches("Rte_Call_")
            ),
            arguments,
            argument_types,
            runnable,
            callers,
            call_points,
            event,
        });
    }
    Ok(())
}

fn inspect_mode_switch_port(
    owner: ComponentBehavior<'_>,
    binding: PortBinding,
    dcm_modes: &[DcmModeDefinition],
    ports: &mut ComponentPorts,
) -> Result<(), Vec<PlanDiagnostic>> {
    let ComponentBehavior {
        graph,
        component,
        behavior,
    } = owner;
    let PortBinding {
        port,
        interface,
        read,
    } = binding;
    let dcm_interface = !read
        && dcm_modes
            .iter()
            .any(|definition| name(graph, interface) == format!("Dcm_{}", definition.port));
    let mode = mode_binding::port(graph, port, interface).map_err(|issues| {
        if dcm_interface {
            fail(graph, port, "TYPE_CONFLICT")
        } else {
            issues
        }
    })?;
    let fixed = dcm_interface
        || (!read
            && dcm_modes
                .iter()
                .any(|definition| mode.group == format!("/AUTOSAR_Dcm/{}", definition.group)));
    ports.mode_ports.push(mode);
    if !fixed {
        return Ok(());
    }
    if read
        || graph.elements[component].tag != "SERVICE-SW-COMPONENT-TYPE"
        || ports
            .diagnostic_mode_ports
            .iter()
            .any(|mode: &DiagnosticSessionPort| mode.interface == path(graph, interface))
        || graph.text(interface, "IS-SERVICE") != Some("true")
    {
        return Err(fail(graph, port, "TYPE_CONFLICT"));
    }
    let prototype = one(
        graph,
        interface,
        graph.descendants(interface, "MODE-GROUP"),
        "TYPE_CONFLICT",
    )?;
    let group = referenced(graph, prototype, "TYPE-TREF", "TYPE_CONFLICT")?;
    let dcm = graph
        .objects
        .get("/AUTOSAR_Dcm/Dcm")
        .copied()
        .ok_or_else(|| fail(graph, port, "TYPE_CONFLICT"))?;
    let definition = dcm_modes
        .iter()
        .find(|definition| path(graph, group) == format!("/AUTOSAR_Dcm/{}", definition.group))
        .ok_or_else(|| fail(graph, port, "TYPE_CONFLICT"))?;
    let provided = one(
        graph,
        dcm,
        graph
            .descendants(dcm, "MODE-DECLARATION-GROUP-PROTOTYPE")
            .into_iter()
            .filter(|index| name(graph, *index) == definition.group)
            .collect(),
        "TYPE_CONFLICT",
    )?;
    let spec = one(
        graph,
        port,
        graph.descendants(port, "MODE-SWITCH-SENDER-COM-SPEC"),
        "TYPE_CONFLICT",
    )?;
    if name(graph, provided) != definition.group
        || graph.target(provided, "TYPE-TREF") != Some(group)
        || graph.target(spec, "MODE-GROUP-REF") != Some(prototype)
        || graph.text(spec, "ENHANCED-MODE-API") != Some("false")
        || path(graph, group) != format!("/AUTOSAR_Dcm/{}", definition.group)
    {
        return Err(fail(graph, port, "TYPE_CONFLICT"));
    }
    let modes = graph.descendants(group, "MODE-DECLARATION");
    if modes.len() != definition.modes.len()
        || !definition.modes.iter().enumerate().all(|(value, mode)| {
            modes.iter().any(|index| {
                name(graph, *index) == *mode
                    && graph.text(*index, "VALUE") == Some(value.to_string().as_str())
            })
        })
        || graph.target(group, "INITIAL-MODE-REF").is_none_or(|index| {
            !modes.contains(&index) || name(graph, index) != definition.modes[0]
        })
        || name(graph, port) != definition.port
        || name(graph, interface) != format!("Dcm_{}", definition.port)
        || name(graph, prototype) != definition.prototype
        || graph.text(group, "CATEGORY") != Some("EXPLICIT_ORDER")
        || graph.text(group, "ON-TRANSITION-VALUE") != Some("255")
    {
        return Err(fail(graph, port, "TYPE_CONFLICT"));
    }
    let maps: Vec<_> = graph
        .descendants(behavior, "DATA-TYPE-MAPPING-REF")
        .into_iter()
        .filter_map(|reference| graph.objects.get(&graph.elements[reference].text).copied())
        .flat_map(|mapping| graph.descendants(mapping, "MODE-REQUEST-TYPE-MAP"))
        .filter(|mapping| graph.target(*mapping, "MODE-GROUP-REF") == Some(group))
        .collect();
    let mapping = one(graph, prototype, maps, "TYPE_CONFLICT")?;
    let mode_type = referenced(
        graph,
        mapping,
        "IMPLEMENTATION-DATA-TYPE-REF",
        "TYPE_CONFLICT",
    )?;
    let base_ref = one(
        graph,
        mode_type,
        graph.descendants(mode_type, "BASE-TYPE-REF"),
        "TYPE_CONFLICT",
    )?;
    let base = graph
        .objects
        .get(&graph.elements[base_ref].text)
        .copied()
        .ok_or_else(|| fail(graph, base_ref, "TYPE_CONFLICT"))?;
    if name(graph, mode_type) != format!("Rte_ModeType_{}", definition.group)
        || graph.text(mode_type, "CATEGORY") != Some("VALUE")
        || graph.text(base, "BASE-TYPE-SIZE") != Some("8")
        || graph.text(base, "BASE-TYPE-ENCODING") != Some("NONE")
        || graph.text(base, "NATIVE-DECLARATION") != Some("uint8")
    {
        return Err(fail(graph, mode_type, "TYPE_CONFLICT"));
    }
    let mode = DiagnosticSessionPort {
        port: path(graph, port),
        interface: path(graph, interface),
        prototype: path(graph, prototype),
        mode_group: path(graph, group),
        mode_type: path(graph, mode_type),
    };
    if definition.group == "DcmDiagnosticSessionControl" {
        ports.diagnostic_session_port = Some(mode.clone());
    }
    ports.diagnostic_mode_ports.push(mode);
    Ok(())
}

fn validate_component_behavior_closure(
    graph: &Graph,
    component: usize,
    behavior: usize,
    runnables: &[Runnable],
    port_options: &BTreeMap<String, Vec<rte_types::PortDefinedArgument>>,
    ports: &ComponentPorts,
) -> Result<(), Vec<PlanDiagnostic>> {
    if !ports.diagnostic_mode_ports.is_empty()
        || ports.operations.iter().any(|operation| {
            !operation.read
                && (short_name(&operation.interface) == "DCMServices"
                    || short_name(&operation.port) == "DCMServices")
        })
    {
        inspect_dcm_services(graph, component, &ports.operations, runnables, port_options)?;
    }
    for runnable in runnables {
        let servers: Vec<_> = ports
            .operations
            .iter()
            .filter(|operation| !operation.read && operation.runnable == runnable.path)
            .collect();
        if let Some(first) = servers.first() {
            for server in servers.iter().skip(1) {
                if server.argument_types != first.argument_types
                    || server
                        .arguments
                        .iter()
                        .map(|arg| (&arg.native_type, &arg.direction))
                        .ne(first
                            .arguments
                            .iter()
                            .map(|arg| (&arg.native_type, &arg.direction)))
                    || port_options
                        .get(&server.port)
                        .into_iter()
                        .flatten()
                        .map(|arg| &arg.type_identity)
                        .ne(port_options
                            .get(&first.port)
                            .into_iter()
                            .flatten()
                            .map(|arg| &arg.type_identity))
                    || server.application_errors.is_empty() != first.application_errors.is_empty()
                {
                    return Err(fail(
                        graph,
                        graph.index(server.event.as_deref().unwrap_or(&server.port))?,
                        "SERVICE_TYPE_CONFLICT",
                    ));
                }
            }
        }
    }
    for event in graph.descendants(behavior, "OPERATION-INVOKED-EVENT") {
        if ports
            .operations
            .iter()
            .filter(|operation| {
                !operation.read
                    && operation.event.as_deref() == Some(graph.elements[event].object.as_str())
            })
            .count()
            != 1
        {
            return Err(fail(graph, event, "EVENT_OWNERSHIP"));
        }
    }
    let mut access_counts = BTreeMap::new();
    for checked in &ports.data_accesses {
        *access_counts.entry(&checked.path).or_insert(0usize) += 1;
    }
    for access in graph.descendants(behavior, "VARIABLE-ACCESS") {
        if access_counts.get(&graph.elements[access].object) != Some(&1) {
            return Err(fail(graph, access, "PORT_ACCESS_OWNERSHIP"));
        }
    }
    for runnable in runnables.iter().filter(|runnable| runnable.event.is_none()) {
        if ports
            .operations
            .iter()
            .filter(|operation| operation.read && operation.callers.contains(&runnable.path))
            .count()
            != 1
        {
            return Err(fail(
                graph,
                graph.index(&runnable.path)?,
                "SERVICE_CLIENT_MISSING",
            ));
        }
    }
    for call in graph.descendants(behavior, "SYNCHRONOUS-SERVER-CALL-POINT") {
        if !ports
            .operations
            .iter()
            .any(|operation| operation.call_points.contains(&path(graph, call)))
        {
            return Err(fail(graph, call, "CALL_POINT_OWNERSHIP"));
        }
    }
    Ok(())
}

pub(super) struct ComponentInspector<'a> {
    scope: super::EcuComposition<'a>,
    targets: &'a BTreeMap<String, BswTarget>,
    dcm_modes: &'a [DcmModeDefinition],
    rte_types: &'a [rte_types::RteDataType],
    types: BTreeSet<usize>,
    arrays: BTreeMap<String, String>,
}

impl<'a> ComponentInspector<'a> {
    pub(super) fn new(
        scope: super::EcuComposition<'a>,
        targets: &'a BTreeMap<String, BswTarget>,
        dcm_modes: &'a [DcmModeDefinition],
        rte_types: &'a [rte_types::RteDataType],
    ) -> Self {
        Self {
            scope,
            targets,
            dcm_modes,
            rte_types,
            types: BTreeSet::new(),
            arrays: BTreeMap::new(),
        }
    }

    pub(super) fn into_findings(self) -> (BTreeSet<usize>, BTreeMap<String, String>) {
        (self.types, self.arrays)
    }

    pub(super) fn inspect_instance(
        &mut self,
        instance: usize,
        context: Vec<String>,
    ) -> Result<Component, Vec<PlanDiagnostic>> {
        let super::EcuComposition {
            graph, system, ecu, ..
        } = self.scope;
        let Self {
            targets,
            dcm_modes,
            rte_types,
            types,
            arrays,
            ..
        } = self;
        let component = referenced(graph, instance, "TYPE-TREF", "MULTIPLE_INSTANCES")?;
        if !matches!(
            graph.elements[component].tag.as_str(),
            "APPLICATION-SW-COMPONENT-TYPE" | "SERVICE-SW-COMPONENT-TYPE"
        ) {
            return Err(fail(graph, instance, "MULTIPLE_INSTANCES"));
        }
        let behavior = one(
            graph,
            component,
            graph.descendants(component, "SWC-INTERNAL-BEHAVIOR"),
            "TYPE_CONFLICT",
        )?;
        let multiple = match graph.text(behavior, "SUPPORTS-MULTIPLE-INSTANTIATION") {
            Some("false" | "0") => false,
            Some("true" | "1")
                if graph.elements[component].tag == "APPLICATION-SW-COMPONENT-TYPE" =>
            {
                true
            }
            _ => return Err(fail(graph, behavior, "MULTIPLE_INSTANCES")),
        };
        if !types.insert(component) && !multiple {
            return Err(fail(graph, instance, "MULTIPLE_INSTANCES"));
        }
        for tag in [
            "WAIT-POINT",
            "ASYNCHRONOUS-SERVER-CALL-POINT",
            "DATA-READ-ACCESSS",
            "DATA-WRITE-ACCESSS",
            "VARIATION-POINT",
            "EXCLUSIVE-AREA",
            "EXCLUSIVE-AREA-REF",
            "CAN-ENTER-EXCLUSIVE-AREA-REF",
            "RUNS-INSIDE-EXCLUSIVE-AREA-REF",
            "EXCLUSIVE-AREA-NESTING-ORDER-REF",
        ] {
            if let Some(index) = graph.descendants(component, tag).first() {
                return Err(fail(graph, *index, "UNSUPPORTED_COMPONENT_FEATURE"));
            }
        }
        let mapping = one(
            graph,
            instance,
            graph
                .descendants(system, "SWC-TO-ECU-MAPPING")
                .into_iter()
                .filter(|mapping| {
                    graph
                        .descendants(*mapping, "TARGET-COMPONENT-REF")
                        .iter()
                        .any(|reference| graph.elements[*reference].text == path(graph, instance))
                })
                .collect(),
            "ECU_MAPPING",
        )?;
        if graph.target(mapping, "ECU-INSTANCE-REF") != Some(ecu) {
            return Err(fail(graph, mapping, "ECU_MAPPING"));
        }
        let rte_instance = one(
            graph,
            instance,
            graph
                .of_kind("ECUC-CONTAINER-VALUE")
                .into_iter()
                .filter(|index| {
                    schedule::definition_is(graph, *index, "RteSwComponentInstance")
                        && schedule::value(graph, *index, "RteSoftwareComponentInstanceRef", true)
                            == Some(graph.elements[instance].object.as_str())
                })
                .collect(),
            "INSTANCE_MAPPING",
        )?;
        let runnables = inspect_component_runnables(graph, component, behavior, targets)?;
        let port_options = rte_types::port_arguments(graph, behavior, component, rte_types)?;
        let owner = ComponentBehavior {
            graph,
            component,
            behavior,
        };
        let mut ports = ComponentPorts {
            interfaces: BTreeMap::new(),
            data_ports: Vec::new(),
            data_accesses: Vec::new(),
            operations: Vec::new(),
            diagnostic_session_port: None,
            diagnostic_mode_ports: Vec::new(),
            mode_ports: Vec::new(),
        };
        let behavior_index = BehaviorIndex::new(graph, behavior);
        let mut interface_names = BTreeMap::new();
        for port in graph
            .descendants(component, "P-PORT-PROTOTYPE")
            .into_iter()
            .chain(graph.descendants(component, "R-PORT-PROTOTYPE"))
        {
            let read = graph.elements[port].tag == "R-PORT-PROTOTYPE";
            let interface = referenced(
                graph,
                port,
                if read {
                    "REQUIRED-INTERFACE-TREF"
                } else {
                    "PROVIDED-INTERFACE-TREF"
                },
                "TYPE_CONFLICT",
            )?;
            if multiple
                && (graph.elements[interface].tag == "MODE-SWITCH-INTERFACE"
                    || matches!(graph.text(interface, "IS-SERVICE"), Some("true" | "1")))
            {
                return Err(fail(graph, port, "UNSUPPORTED_COMPONENT_FEATURE"));
            }
            if multiple {
                let field = name(graph, port);
                if super::super::contracts::reserved_identifier(&field)
                    || field == "Instance_Id"
                    || interface_names
                        .insert((read, name(graph, interface)), interface)
                        .is_some_and(|previous| previous != interface)
                {
                    return Err(fail(graph, port, "CONTRACT_NAME_COLLISION"));
                }
            }
            ports
                .interfaces
                .insert(path(graph, port), path(graph, interface));
            let binding = PortBinding {
                port,
                interface,
                read,
            };
            match graph.elements[interface].tag.as_str() {
                "SENDER-RECEIVER-INTERFACE" => inspect_sender_receiver_port(
                    graph,
                    instance,
                    &behavior_index,
                    binding,
                    &runnables,
                    &mut ports,
                )?,
                "CLIENT-SERVER-INTERFACE" => inspect_client_server_port(
                    owner, binding, &runnables, rte_types, arrays, &mut ports,
                )?,
                "MODE-SWITCH-INTERFACE" => {
                    inspect_mode_switch_port(owner, binding, dcm_modes, &mut ports)?
                }
                _ => return Err(fail(graph, port, "TYPE_CONFLICT")),
            }
        }
        validate_component_behavior_closure(
            graph,
            component,
            behavior,
            &runnables,
            &port_options,
            &ports,
        )?;
        if multiple {
            if runnables
                .iter()
                .any(|r| r.bsw_target.is_some() || r.event.is_none())
            {
                return Err(fail(graph, behavior, "UNSUPPORTED_COMPONENT_FEATURE"));
            }
            for operation in &mut ports.operations {
                if operation.read {
                    operation.implementation_symbol.push_str(&format!(
                        "_{}",
                        super::instance_suffix(&context, &path(graph, instance))
                    ));
                }
            }
        }
        Ok(Component {
            instance_id: multiple.then_some(0),
            context,
            component: path(graph, component),
            instance: path(graph, instance),
            ecu: path(graph, ecu),
            ecu_mapping: path(graph, mapping),
            rte_instance: path(graph, rte_instance),
            behavior: path(graph, behavior),
            header: format!("include/Rte_{}.h", c_name(&name(graph, component))),
            interfaces: ports.interfaces,
            diagnostic_session_port: ports.diagnostic_session_port,
            diagnostic_mode_ports: ports.diagnostic_mode_ports,
            mode_ports: ports.mode_ports,
            data_ports: ports.data_ports,
            data_accesses: ports.data_accesses,
            operations: ports.operations,
            port_arguments: port_options,
            runnables,
        })
    }
}
