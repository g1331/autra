use super::super::component::{one, referenced};
use super::super::graph::Graph;
use super::super::{PlanDiagnostic, component, rte_configuration, schedule, signals};
use super::ports::reference_descendant;
use super::zero_seconds;
use super::{Component, CompositionContract, Connection, Endpoint, NetworkEndpoint, fail, path};
use std::collections::{BTreeMap, BTreeSet};

impl CompositionContract {
    pub(in crate::integration) fn data_connected(&self, endpoint: &Endpoint) -> bool {
        self.network_endpoints
            .iter()
            .any(|network| &network.endpoint == endpoint)
            || self.connections.iter().any(|connection| {
                !connection.service
                    && (&connection.provider == endpoint || &connection.requester == endpoint)
            })
    }
}

pub(super) fn validate_ecu_and_rte_mappings(
    graph: &Graph,
    system: usize,
    ecu: usize,
    root: usize,
    components: &[Component],
) -> Result<(), Vec<PlanDiagnostic>> {
    for rte_instance in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| schedule::definition_is(graph, *index, "RteSwComponentInstance"))
    {
        if !components
            .iter()
            .any(|component| component.rte_instance == path(graph, rte_instance))
        {
            return Err(fail(graph, rte_instance, "INSTANCE_MAPPING"));
        }
    }
    for mapping in graph.descendants(system, "SWC-TO-ECU-MAPPING") {
        if graph.target(mapping, "ECU-INSTANCE-REF") != Some(ecu) {
            return Err(fail(graph, mapping, "ECU_MAPPING"));
        }
        let members = graph.descendants(mapping, "COMPONENT-IREF");
        if members.is_empty() {
            return Err(fail(graph, mapping, "ECU_MAPPING"));
        }
        let mut mapped_instances = BTreeSet::new();
        for iref in members {
            if graph.target(iref, "CONTEXT-COMPOSITION-REF") != Some(root)
                || !graph
                    .target(iref, "TARGET-COMPONENT-REF")
                    .is_some_and(|instance| {
                        mapped_instances.insert(instance)
                            && components.iter().any(|component| {
                                component.instance == path(graph, instance)
                                    && graph
                                        .children(iref, "CONTEXT-COMPONENT-REF")
                                        .iter()
                                        .map(|&i| &graph.elements[i].text)
                                        .eq(&component.context)
                            })
                    })
            {
                return Err(fail(graph, iref, "ECU_MAPPING"));
            }
        }
    }
    Ok(())
}

pub(super) fn inspect_assembly_connectors(
    graph: &Graph,
    hierarchy: &super::hierarchy::Hierarchy,
    components: &[Component],
) -> Result<(Vec<Connection>, Vec<Connection>), Vec<PlanDiagnostic>> {
    let mut connections = Vec::new();
    let mut mode_connections = Vec::new();
    let mut receivers = BTreeSet::new();
    for &(owner, connector) in &hierarchy.assemblies {
        let provider = one(
            graph,
            connector,
            graph.children(connector, "PROVIDER-IREF"),
            "CONNECTOR_OWNERSHIP",
        )?;
        let requester = one(
            graph,
            connector,
            graph.children(connector, "REQUESTER-IREF"),
            "CONNECTOR_OWNERSHIP",
        )?;
        let (p_instance, p_port) = hierarchy.endpoint(graph, owner, provider, true)?;
        let (r_instance, r_port) = hierarchy.endpoint(graph, owner, requester, false)?;
        let p_component = components
            .iter()
            .find(|component| component.instance == path(graph, p_instance))
            .ok_or_else(|| fail(graph, provider, "CONNECTOR_OWNERSHIP"))?;
        let r_component = components
            .iter()
            .find(|component| component.instance == path(graph, r_instance))
            .ok_or_else(|| fail(graph, requester, "CONNECTOR_OWNERSHIP"))?;
        if graph.elements[p_port].tag != "P-PORT-PROTOTYPE"
            || graph.elements[r_port].tag != "R-PORT-PROTOTYPE"
            || graph.target(p_port, "PROVIDED-INTERFACE-TREF")
                != graph.target(r_port, "REQUIRED-INTERFACE-TREF")
        {
            return Err(fail(graph, connector, "TYPE_CONFLICT"));
        }
        if let Some(p) = p_component
            .data_ports
            .iter()
            .find(|port| port.path == path(graph, p_port))
        {
            let r = r_component
                .data_ports
                .iter()
                .find(|port| port.path == path(graph, r_port))
                .ok_or_else(|| fail(graph, connector, "TYPE_CONFLICT"))?;
            if p.queued_sender != r.queue_length.is_some() {
                return Err(fail(graph, connector, "QUEUE_POLICY"));
            }
            if p.element != r.element
                || p.application_type != r.application_type
                || p.implementation_type != r.implementation_type
            {
                return Err(fail(graph, connector, "TYPE_CONFLICT"));
            }
            let endpoint = Endpoint {
                instance: r_component.instance.clone(),
                port: r.path.clone(),
                member: r.element.clone(),
            };
            if !receivers.insert(endpoint.clone()) {
                return Err(fail(graph, connector, "MULTIPLE_PRODUCERS"));
            }
            connections.push(Connection {
                path: path(graph, connector),
                provider: Endpoint {
                    instance: p_component.instance.clone(),
                    port: p.path.clone(),
                    member: p.element.clone(),
                },
                requester: endpoint,
                service: false,
            });
        } else if let Some(p) = p_component
            .mode_ports
            .iter()
            .find(|port| port.port == path(graph, p_port))
        {
            let r = r_component
                .mode_ports
                .iter()
                .find(|port| port.port == path(graph, r_port))
                .ok_or_else(|| fail(graph, connector, "MODE_TYPE_CONFLICT"))?;
            if p.group != r.group {
                return Err(fail(graph, connector, "MODE_TYPE_CONFLICT"));
            }
            let endpoint = Endpoint {
                instance: r_component.instance.clone(),
                port: r.port.clone(),
                member: r.prototype.clone(),
            };
            if !receivers.insert(endpoint.clone()) {
                return Err(fail(graph, connector, "MODE_MULTIPLE_PUBLISHERS"));
            }
            mode_connections.push(Connection {
                path: path(graph, connector),
                provider: Endpoint {
                    instance: p_component.instance.clone(),
                    port: p.port.clone(),
                    member: p.prototype.clone(),
                },
                requester: endpoint,
                service: false,
            });
        } else {
            let interface = graph
                .target(p_port, "PROVIDED-INTERFACE-TREF")
                .ok_or_else(|| fail(graph, connector, "SERVICE_TYPE_CONFLICT"))?;
            if matches!(graph.text(interface, "IS-SERVICE"), Some("true" | "1"))
                && graph.elements[graph.index(&p_component.component)?].tag
                    != "SERVICE-SW-COMPONENT-TYPE"
                && graph.elements[graph.index(&r_component.component)?].tag
                    != "SERVICE-SW-COMPONENT-TYPE"
            {
                return Err(fail(graph, connector, "SERVICE_CONNECTION_IDENTITY"));
            }
            for r in r_component
                .operations
                .iter()
                .filter(|operation| operation.port == path(graph, r_port))
            {
                let p = p_component
                    .operations
                    .iter()
                    .find(|operation| {
                        operation.port == path(graph, p_port) && operation.operation == r.operation
                    })
                    .ok_or_else(|| fail(graph, connector, "SERVICE_TYPE_CONFLICT"))?;
                if p.argument_types != r.argument_types
                    || p.arguments
                        .iter()
                        .map(|argument| (&argument.native_type, &argument.direction))
                        .collect::<Vec<_>>()
                        != r.arguments
                            .iter()
                            .map(|argument| (&argument.native_type, &argument.direction))
                            .collect::<Vec<_>>()
                {
                    return Err(fail(graph, connector, "SERVICE_TYPE_CONFLICT"));
                }
                let endpoint = Endpoint {
                    instance: r_component.instance.clone(),
                    port: r.port.clone(),
                    member: r.operation.clone(),
                };
                if !receivers.insert(endpoint.clone()) {
                    return Err(fail(graph, connector, "MULTIPLE_PRODUCERS"));
                }
                connections.push(Connection {
                    path: path(graph, connector),
                    provider: Endpoint {
                        instance: p_component.instance.clone(),
                        port: p.port.clone(),
                        member: p.operation.clone(),
                    },
                    requester: endpoint,
                    service: true,
                });
            }
        }
    }
    Ok((connections, mode_connections))
}

pub(super) fn inspect_network_endpoints(
    scope: super::EcuComposition<'_>,
    hierarchy: &super::hierarchy::Hierarchy,
    generation: &rte_configuration::RteGenerationContract,
    components: &[Component],
    connections: &[Connection],
    include_transport: bool,
) -> Result<Vec<NetworkEndpoint>, Vec<PlanDiagnostic>> {
    let super::EcuComposition {
        graph,
        system,
        ecu,
        root,
        composition,
    } = scope;
    let mut network_endpoints = Vec::new();
    for component in components {
        let mut network_ports = Vec::new();
        for port in &component.data_ports {
            let endpoint = Endpoint {
                instance: component.instance.clone(),
                port: port.path.clone(),
                member: port.element.clone(),
            };
            let mappings = graph
                .descendants(system, "SENDER-RECEIVER-TO-SIGNAL-MAPPING")
                .into_iter()
                .chain(graph.descendants(system, "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"))
                .filter(|mapping| {
                    graph
                        .descendants(*mapping, "CONTEXT-COMPONENT-REF")
                        .iter()
                        .any(|reference| graph.elements[*reference].text == component.instance)
                        && graph
                            .descendants(*mapping, "CONTEXT-PORT-REF")
                            .iter()
                            .any(|reference| graph.elements[*reference].text == port.path)
                })
                .collect::<Vec<_>>();
            let local = connections.iter().any(|connection| {
                connection.provider == endpoint || connection.requester == endpoint
            });
            if !mappings.is_empty()
                && (!component.context.is_empty()
                    || hierarchy
                        .is_delegated(graph.index(&component.instance)?, graph.index(&port.path)?))
            {
                return Err(fail(graph, mappings[0], "SIGNAL_MAPPING"));
            }
            if mappings.len() > 1 || (!mappings.is_empty() && local) {
                return Err(fail(graph, graph.index(&port.path)?, "ENDPOINT_BINDING"));
            }
            let queued = port.queued_sender || port.queue_length.is_some();
            if (component.instance_id.is_some() && !mappings.is_empty())
                || (port.queued_sender && !local && component.instance_id.is_none())
                || (mappings.is_empty()
                    && (queued || !port.record_members.is_empty())
                    && !(queued && (local || component.instance_id.is_some())))
            {
                return Err(fail(
                    graph,
                    graph.index(&port.path)?,
                    "QUEUE_NETWORK_BINDING",
                ));
            }
            if mappings.is_empty()
                && !local
                && port.read
                && generation.strict_unconnected_r_port_check
                && !matches!(
                    graph.text(graph.index(&port.path)?, "MAY-BE-UNCONNECTED"),
                    Some("true" | "1")
                )
            {
                return Err(fail(graph, graph.index(&port.path)?, "UNCONNECTED_R_PORT"));
            }
            if mappings.is_empty() {
                let context = graph.index(&port.path)?;
                if port.read && port.queue_length.is_none() {
                    let spec = one(
                        graph,
                        context,
                        graph.descendants(context, "NONQUEUED-RECEIVER-COM-SPEC"),
                        "TYPE_CONFLICT",
                    )?;
                    if local
                        && (!graph.text(spec, "ALIVE-TIMEOUT").is_some_and(zero_seconds)
                            || graph.text(spec, "HANDLE-TIMEOUT-TYPE") != Some("NONE"))
                    {
                        return Err(fail(graph, spec, "LOCAL_FRESHNESS_UNSUPPORTED"));
                    }
                }
            } else {
                if port.read && port.queue_length.is_none() {
                    let context = graph.index(&port.path)?;
                    let spec = one(
                        graph,
                        context,
                        graph.descendants(context, "NONQUEUED-RECEIVER-COM-SPEC"),
                        "TYPE_CONFLICT",
                    )?;
                    if graph.text(spec, "HANDLE-TIMEOUT-TYPE") != Some("NONE") {
                        return Err(fail(graph, spec, "NETWORK_FRESHNESS_UNSUPPORTED"));
                    }
                }
                network_ports.push(port.clone());
            }
        }
        // Live-source ownership needs application identities, not target transport eligibility.
        if include_transport {
            let signals = signals::inspect_ports(
                graph,
                &network_ports,
                &component.instance,
                &component.runnables,
            )?;
            for transport in signals {
                let channel = graph
                    .ancestor(graph.index(&transport.trigger)?, "CAN-PHYSICAL-CHANNEL")
                    .ok_or_else(|| fail(graph, composition, "SIGNAL_MAPPING"))?;
                let network = graph
                    .ancestor(channel, "CAN-CLUSTER")
                    .ok_or_else(|| fail(graph, channel, "SIGNAL_MAPPING"))?;
                let port = component
                    .data_ports
                    .iter()
                    .find(|port| port.path == transport.port)
                    .ok_or_else(|| PlanDiagnostic::plan_premise(&transport.port))?;
                network_endpoints.push(NetworkEndpoint {
                    endpoint: Endpoint {
                        instance: component.instance.clone(),
                        port: port.path.clone(),
                        member: port.element.clone(),
                    },
                    network: path(graph, network),
                    channel: path(graph, channel),
                    transport,
                });
            }
        }
        for operation in component
            .operations
            .iter()
            .filter(|operation| operation.read)
        {
            if generation.strict_unconnected_r_port_check
                && !connections.iter().any(|connection| {
                    connection.requester
                        == (Endpoint {
                            instance: component.instance.clone(),
                            port: operation.port.clone(),
                            member: operation.operation.clone(),
                        })
                })
                && !matches!(
                    graph.text(graph.index(&operation.port)?, "MAY-BE-UNCONNECTED"),
                    Some("true" | "1")
                )
            {
                return Err(fail(
                    graph,
                    graph.index(&operation.port)?,
                    "UNCONNECTED_R_PORT",
                ));
            }
        }
    }
    for mapping in graph
        .descendants(system, "SENDER-RECEIVER-TO-SIGNAL-MAPPING")
        .into_iter()
        .chain(graph.descendants(system, "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"))
    {
        let iref = one(
            graph,
            mapping,
            graph.children(mapping, "DATA-ELEMENT-IREF"),
            "SIGNAL_MAPPING",
        )?;
        let instance = reference_descendant(graph, iref, "CONTEXT-COMPONENT-REF")?;
        let port = referenced(graph, iref, "CONTEXT-PORT-REF", "SIGNAL_MAPPING")?;
        let member = referenced(graph, iref, "TARGET-DATA-PROTOTYPE-REF", "SIGNAL_MAPPING")?;
        if graph.target(iref, "CONTEXT-COMPOSITION-REF") != Some(root)
            || if include_transport {
                !network_endpoints.iter().any(|checked| {
                    checked.endpoint
                        == (Endpoint {
                            instance: path(graph, instance),
                            port: path(graph, port),
                            member: path(graph, member),
                        })
                })
            } else {
                !components.iter().any(|component| {
                    component.instance == path(graph, instance)
                        && component.data_ports.iter().any(|data| {
                            data.path == path(graph, port) && data.element == path(graph, member)
                        })
                })
            }
        {
            return Err(fail(graph, mapping, "SIGNAL_MAPPING"));
        }
    }
    let selected_channels = component::selected_channels(graph, ecu);
    for endpoint in &network_endpoints {
        let entry = graph.index(&endpoint.channel)?;
        if !selected_channels.contains(&entry) {
            return Err(fail(graph, entry, "SIGNAL_MAPPING"));
        }
    }
    Ok(network_endpoints)
}

pub(super) fn check_synchronous_call_cycles(
    graph: &Graph,
    components: &[Component],
    connections: &[Connection],
) -> Result<(), Vec<PlanDiagnostic>> {
    // Traverse actual runnable call edges, including every synchronous call point.
    let mut calls: BTreeMap<_, Vec<_>> = BTreeMap::new();
    for connection in connections.iter().filter(|connection| connection.service) {
        let provider = components
            .iter()
            .find(|component| component.instance == connection.provider.instance)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.provider.instance))?;
        let requester = components
            .iter()
            .find(|component| component.instance == connection.requester.instance)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.requester.instance))?;
        let server = provider
            .operations
            .iter()
            .find(|operation| {
                operation.port == connection.provider.port
                    && operation.operation == connection.provider.member
            })
            .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.provider.member))?;
        let client = requester
            .operations
            .iter()
            .find(|operation| {
                operation.port == connection.requester.port
                    && operation.operation == connection.requester.member
            })
            .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.requester.member))?;
        for caller in &client.callers {
            calls
                .entry((&requester.instance, caller))
                .or_default()
                .push((&provider.instance, &server.runnable));
        }
    }
    for origin in calls.keys() {
        let mut pending = vec![origin];
        let mut visited = BTreeSet::new();
        while let Some(runnable) = pending.pop() {
            if !visited.insert(runnable) {
                continue;
            }
            for target in calls.get(runnable).into_iter().flatten() {
                if target == origin {
                    return Err(fail(graph, graph.index(origin.1)?, "SERVICE_RECURSION"));
                }
                pending.push(target);
            }
        }
    }
    Ok(())
}
