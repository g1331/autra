use super::catalog::{SymbolContract, c_identifier};
use super::component::c_name;
use super::configuration::{ConfigurationRecord, EventAssignment};
use super::diagnostic::DiagnosticContract;
use super::routing::PduRoute;
use super::schedule::ScheduleContract;
use super::{
    ContractArgument, DiagnosticCategory, FORMAT_VERSION, InputInspection, InputSource,
    ObjectIdentity, PlanDiagnostic, SignalChannel, SourceIdentity, catalog, configuration,
    diagnostic, routing, schedule,
};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct HandleAssignment {
    pub domain: String,
    pub path: String,
    pub handle: u32,
    pub c_name: String,
}

/// Serialized description of a W2 plan. Future definition owners remain
/// explicit: this description is not evidence of a W3 runtime link.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PlanDescription {
    pub format_version: u32,
    pub profile: String,
    pub sources: Vec<SourceIdentity>,
    pub objects: Vec<ObjectIdentity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub composition: Option<super::composition::CompositionContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub com_runtime: Option<super::com::ComRuntimeContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub communication_runtime: Option<super::can_runtime::CommunicationRuntimeContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode_runtime: Option<super::mode::ModeRuntimeContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub persistence: Option<super::persistence::PersistenceContract>,
    #[serde(skip)]
    pub storage_lower: Option<super::persistence::StorageLowerContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dem: Option<super::dem::DemContract>,
    #[serde(skip)]
    pub xcp: Option<super::xcp::XcpContract>,
    #[serde(skip)]
    pub gpt: Option<super::gpt::GptContract>,
    #[serde(skip)]
    pub ecum: Option<super::ecum::EcuMContract>,
    #[serde(skip)]
    pub watchdog: super::watchdog::WatchdogStackContract,
    #[serde(skip)]
    pub cantrcv: Option<super::cantrcv::CanTrcvContract>,
    #[serde(skip)]
    pub dio: Option<super::dio::DioContract>,
    #[serde(skip)]
    pub adc: Option<super::adc::AdcContract>,
    #[serde(skip)]
    pub pwm: Option<super::pwm::PwmContract>,
    #[serde(skip)]
    pub iohwab: Option<super::iohwab::IoHwAbContract>,
    #[serde(skip)]
    pub lin: super::lin::LinStackContract,
    pub schedule: ScheduleContract,
    pub counter_service: super::composition::Component,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub additional_counter_services: Vec<super::composition::Component>,
    pub signals: Vec<SignalChannel>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diagnostic: Option<DiagnosticContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diagnostic_transport: Option<super::diagnostic::DiagnosticTransportContract>,
    #[serde(skip)]
    pub(in crate::integration) tp_clients: Vec<diagnostic::DiagnosticTransportContract>,
    pub routes: Vec<PduRoute>,
    pub configuration: Vec<ConfigurationRecord>,
    pub events: Vec<EventAssignment>,
    pub handles: Vec<HandleAssignment>,
    pub symbols: Vec<SymbolContract>,
    pub runtime_sources: BTreeMap<String, String>,
    pub validation_dependencies: BTreeMap<String, String>,
    pub rule_set_identity: crate::project_model::RuleSetIdentity,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub required_extension_definitions: Vec<crate::project_model::ExtensionDefinitionIdentity>,
}

/// ECU generation needs the component composition and its runtime contracts;
/// a plan without them only supports component contracts.
impl PlanDescription {
    pub(in crate::integration) fn det_notifications(
        &self,
    ) -> Result<configuration::DetNotifications<'_>, Vec<PlanDiagnostic>> {
        configuration::DetNotifications::from_records(&self.configuration)
    }

    pub(in crate::integration) fn transports(
        &self,
    ) -> impl Iterator<Item = &diagnostic::DiagnosticTransportContract> {
        self.diagnostic_transport
            .iter()
            .flat_map(|tp| tp.connections())
            .chain(&self.tp_clients)
    }
    pub(in crate::integration) fn has_transport(&self) -> bool {
        self.diagnostic_transport.is_some() || !self.tp_clients.is_empty()
    }

    pub(in crate::integration) fn counter_services(
        &self,
    ) -> impl Iterator<Item = &super::composition::Component> {
        std::iter::once(&self.counter_service).chain(&self.additional_counter_services)
    }

    pub(in crate::integration) fn ecu_composition(
        &self,
    ) -> Result<&super::composition::CompositionContract, Vec<PlanDiagnostic>> {
        ecu_part(self.composition.as_ref())
    }

    pub(in crate::integration) fn ecu_com(
        &self,
    ) -> Result<&super::com::ComRuntimeContract, Vec<PlanDiagnostic>> {
        ecu_part(self.com_runtime.as_ref())
    }

    pub(in crate::integration) fn ecu_communication(
        &self,
    ) -> Result<&super::can_runtime::CommunicationRuntimeContract, Vec<PlanDiagnostic>> {
        ecu_part(self.communication_runtime.as_ref())
    }

    pub(in crate::integration) fn ecu_mode(
        &self,
    ) -> Result<&super::mode::ModeRuntimeContract, Vec<PlanDiagnostic>> {
        ecu_part(self.mode_runtime.as_ref())
    }

    /// The OS event mask assigned to a scheduled entity's event.
    pub(in crate::integration) fn event_mask(
        &self,
        path: &str,
    ) -> Result<u32, Vec<PlanDiagnostic>> {
        self.events
            .iter()
            .find(|event| event.path == path)
            .map(|event| event.mask)
            .ok_or_else(|| PlanDiagnostic::plan_premise(path))
    }
}

fn ecu_part<T>(part: Option<&T>) -> Result<&T, Vec<PlanDiagnostic>> {
    part.ok_or_else(|| {
        super::ecu::reject(crate::product_message!(
            "backend.integration.composition.consumer_unsupported"
        ))
    })
}

/// All fields are private and construction only follows the checked path.
/// Consumers borrow its description and original source bytes; there is no
/// mutable accessor, unchecked constructor or Deserialize implementation.
pub struct ValidatedIntegrationPlan {
    description: PlanDescription,
    pub(in crate::integration) crc_runtime_modes: BTreeSet<&'static str>,
    inputs: Vec<InputSource>,
}

impl ValidatedIntegrationPlan {
    pub(crate) fn bind_application_identity(&mut self, identity: String) {
        self.description
            .validation_dependencies
            .insert("project.application.sha256".into(), identity);
    }

    pub fn description(&self) -> &PlanDescription {
        &self.description
    }
    pub fn sources(&self) -> &[InputSource] {
        &self.inputs
    }
}

// Both normal definition validation and plan construction consume this closure.
#[derive(Clone)]
pub(crate) struct CompositionInputs {
    com_runtime: super::com::ComRuntimeContract,
    communication_runtime: super::can_runtime::CommunicationRuntimeContract,
    mode_runtime: super::mode::ModeRuntimeContract,
    composition: super::composition::CompositionContract,
    persistence: Option<super::persistence::PersistenceContract>,
    storage_lower: Option<super::persistence::StorageLowerContract>,
    dem: Option<super::dem::DemContract>,
    xcp: Option<super::xcp::XcpContract>,
    gpt: Option<super::gpt::GptContract>,
    ecum: Option<super::ecum::EcuMContract>,
    watchdog: super::watchdog::WatchdogStackContract,
    cantrcv: Option<super::cantrcv::CanTrcvContract>,
    dio: Option<super::dio::DioContract>,
    adc: Option<super::adc::AdcContract>,
    pwm: Option<super::pwm::PwmContract>,
    iohwab: Option<super::iohwab::IoHwAbContract>,
    lin: super::lin::LinStackContract,
    schedule: ScheduleContract,
    signals: Vec<SignalChannel>,
    diagnostic: Option<DiagnosticContract>,
    diagnostic_transport: Option<super::diagnostic::DiagnosticTransportContract>,
    tp_clients: Vec<diagnostic::DiagnosticTransportContract>,
    routes: Vec<PduRoute>,
    configuration: configuration::Configuration,
    events: Vec<EventAssignment>,
    handles: Vec<HandleAssignment>,
    symbols: Vec<SymbolContract>,
}

pub(in crate::integration) fn inspect_composition(
    graph: &super::graph::Graph,
    definition_catalog: &crate::definitions::DefinitionCatalog,
) -> Result<CompositionInputs, Vec<PlanDiagnostic>> {
    let mut composition = super::composition::inspect(graph)?;
    let bindings: Vec<_> = composition
        .components
        .iter()
        .map(|component| (component.instance.as_str(), component.behavior.as_str()))
        .collect();
    let periodic: Vec<_> = composition
        .components
        .iter()
        .flat_map(|component| &component.runnables)
        .flat_map(|runnable| runnable.event.iter().chain(&runnable.additional_events))
        .filter(|event| graph.elements[graph.objects[*event]].tag == "TIMING-EVENT")
        .cloned()
        .collect();
    let servers: Vec<_> = composition
        .components
        .iter()
        .flat_map(|component| &component.runnables)
        .filter(|runnable| {
            runnable
                .event
                .as_ref()
                .and_then(|event| graph.objects.get(event))
                .is_some_and(|event| graph.elements[*event].tag == "OPERATION-INVOKED-EVENT")
        })
        .map(|runnable| runnable.path.clone())
        .collect();
    let (persistence, storage_lower) = super::persistence::inspect(graph)?;
    let dem = super::dem::inspect(graph, definition_catalog, persistence.as_ref())?;
    let gpt = super::gpt::inspect(graph)?;
    let ecum = super::ecum::inspect(graph)?;
    let cantrcv = super::cantrcv::inspect(graph, ecum.as_ref())?;
    let dio = super::dio::inspect(graph)?;
    let adc = super::adc::inspect(graph)?;
    let pwm = super::pwm::inspect(graph)?;
    let iohwab = super::iohwab::inspect(
        graph,
        &composition,
        dio.as_ref(),
        adc.as_ref(),
        pwm.as_ref(),
    )?;
    let lin = super::lin::inspect(graph, ecum.as_ref())?;
    configuration::reject_unsupported_modules(graph)?;
    let mut schedule =
        schedule::inspect_events(graph, &bindings, &periodic, &servers, gpt.as_ref())?;
    let watchdog = super::watchdog::inspect(graph, &schedule.timing.counters)?;
    schedule::validate_dispatch(graph, &schedule, &composition)?;
    for component in &composition.components {
        for runnable in &component.runnables {
            for event in runnable.event.iter().chain(&runnable.additional_events) {
                let index = graph.index(event)?;
                if graph.elements[index].tag != "DATA-RECEIVED-EVENT" {
                    continue;
                }
                let activation = schedule.data_received.iter().find(|activation| {
                    activation.instance == component.instance && activation.event == *event
                });
                if !activation.is_some_and(|activation| {
                    activation.runnable == runnable.path
                        && component.data_ports.iter().any(|port| {
                            port.path == activation.port
                                && port.element == activation.element
                                && port.read
                                && (port.queue_length.is_some() || activation.task == schedule.task)
                                && (component.instance_id.is_some()
                                    || composition.data_connected(&super::composition::Endpoint {
                                        instance: component.instance.clone(),
                                        port: port.path.clone(),
                                        member: port.element.clone(),
                                    }))
                        })
                }) {
                    return Err(super::composition::fail(
                        graph,
                        index,
                        "DATA_RECEIVED_MAPPING",
                    ));
                }
            }
        }
    }
    let signals: Vec<_> = composition
        .network_endpoints
        .iter()
        .map(|endpoint| endpoint.transport.clone())
        .collect();
    super::signals::validate_layouts(graph, &signals)?;
    let cdd = super::cdd::Cdd::inspect(graph, definition_catalog)?;
    let tp_clients = diagnostic::inspect_clients(graph, cdd.as_ref())?;
    let mut diagnostic_transport = if !tp_clients.is_empty()
        && !graph
            .of_kind("ECUC-CONTAINER-VALUE")
            .into_iter()
            .any(|index| schedule::definition_is(graph, index, "DcmDslProtocolRow"))
    {
        None
    } else {
        Some(diagnostic::inspect_transport(
            graph,
            graph.index(&composition.composition)?,
        )?)
    };
    diagnostic::validate_connections(
        graph,
        &diagnostic_transport
            .iter()
            .flat_map(|tp| tp.connections())
            .chain(&tp_clients)
            .collect::<Vec<_>>(),
    )?;
    let mut uds_clients = diagnostic_transport
        .as_mut()
        .map(|tp| tp.uds.bind(graph, &composition, dem.as_ref()))
        .transpose()?
        .unwrap_or_default();
    let mut diagnostic = None;
    for (data, did) in diagnostic::uds::read_pairs(graph)? {
        let service_name = graph.text(data, "SHORT-NAME").unwrap_or("");
        let mut clients = Vec::new();
        for connection in composition
            .connections
            .iter()
            .filter(|connection| connection.service)
        {
            let requester = composition
                .components
                .iter()
                .find(|component| component.instance == connection.requester.instance)
                .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.requester.instance))?;
            let operation = requester
                .operations
                .iter()
                .find(|operation| {
                    operation.port == connection.requester.port
                        && operation.operation == connection.requester.member
                })
                .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.requester.member))?;
            let interface = graph.index(&operation.interface)?;
            if graph.elements[graph.index(&requester.component)?].tag == "SERVICE-SW-COMPONENT-TYPE"
                && matches!(graph.text(interface, "IS-SERVICE"), Some("true" | "1"))
                && graph.text(interface, "SERVICE-KIND") == Some("DIAGNOSTIC-COMMUNICATION-MANAGER")
                && requester.runnables.iter().any(|runnable| {
                    runnable.event.is_none() && operation.callers.contains(&runnable.path)
                })
                && connection.requester.port.rsplit('/').next()
                    == Some(format!("DataServices_{service_name}").as_str())
                && operation.interface.rsplit('/').next()
                    == Some(format!("DataServices_{service_name}").as_str())
                && operation.operation.rsplit('/').next() == Some("ReadData")
            {
                clients.push(connection);
            }
        }
        if clients.len() != 1 {
            return Err(vec![graph.diagnostic(data, DiagnosticCategory::Input, "SERVICE_CLIENT_MISSING", crate::product_message!("backend.integration.composition.contract_invalid", "code" => "SERVICE_CLIENT_MISSING"), crate::product_message!("backend.integration.composition.repair_contract"))]);
        }
        let client = clients[0];
        let component = composition
            .components
            .iter()
            .find(|component| component.instance == client.provider.instance)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&client.provider.instance))?;
        let operation = component
            .operations
            .iter()
            .find(|operation| {
                operation.port == client.provider.port
                    && operation.operation == client.provider.member
            })
            .ok_or_else(|| PlanDiagnostic::plan_premise(&client.provider.member))?;
        let server = diagnostic_transport
            .as_mut()
            .ok_or_else(|| PlanDiagnostic::plan_premise(&composition.composition))?;
        let (checked, length) =
            diagnostic::inspect_service(graph, data, did, &client.requester.port, server)?;
        if operation.arguments.len() != 1
            || operation.arguments[0].direction != "OUT"
            || !composition.types.iter().any(|kind| {
                kind.symbol == operation.arguments[0].native_type
                    && kind.array_length == Some(u32::from(length))
            })
        {
            return Err(vec![graph.diagnostic(data, DiagnosticCategory::Input, "SERVICE_TYPE_CONFLICT", crate::product_message!("backend.integration.composition.contract_invalid", "code" => "SERVICE_TYPE_CONFLICT"), crate::product_message!("backend.integration.composition.repair_contract"))]);
        }
        let requester = composition
            .components
            .iter()
            .find(|component| component.instance == client.requester.instance)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&client.requester.instance))?;
        let runnable = requester
            .runnables
            .iter()
            .find(|runnable| {
                runnable.event.is_none()
                    && requester.operations.iter().any(|operation| {
                        operation.read
                            && operation.port == client.requester.port
                            && operation.operation == client.requester.member
                            && operation.callers.as_slice() == [runnable.path.as_str()]
                    })
            })
            .ok_or_else(|| PlanDiagnostic::plan_premise(&client.requester.port))?;
        uds_clients.insert(runnable.path.clone());
        server.uds.reads.push(diagnostic::uds::ReadDid {
            id: checked.did,
            name: super::short_name(&checked.did_object).to_owned(),
            length,
            symbol: runnable.symbol.clone(),
        });
        if diagnostic.is_none() {
            diagnostic = Some(checked);
        }
    }
    if let Some(config) = &dem {
        config.validate_readers(
            graph,
            diagnostic_transport
                .as_ref()
                .map_or(&[], |tp| tp.uds.reads.as_slice()),
        )?;
    }
    // Only checked Dcm requesters may be called from BSW without an event.
    for component in &composition.components {
        for runnable in component
            .runnables
            .iter()
            .filter(|runnable| runnable.event.is_none())
        {
            if !uds_clients.contains(&runnable.path) {
                return Err(vec![graph.diagnostic(graph.index(&runnable.path)?, DiagnosticCategory::Input, "SERVICE_CLIENT_MISSING", crate::product_message!("backend.integration.composition.contract_invalid", "code" => "SERVICE_CLIENT_MISSING"), crate::product_message!("backend.integration.composition.repair_contract"))]);
            }
        }
    }
    let dcm_client = |component: &super::composition::Component| {
        component
            .runnables
            .iter()
            .any(|runnable| uds_clients.contains(&runnable.path))
    };
    if let Some(service) = composition
        .components
        .iter()
        .find(|component| dcm_client(component))
    {
        if service.diagnostic_session_port.is_none()
            || service.diagnostic_mode_ports.len() != composition.dcm_modes.len()
            || composition.components.iter().any(|component| {
                component.instance != service.instance
                    && (component.diagnostic_session_port.is_some() || dcm_client(component))
            })
        {
            return Err(vec![graph.diagnostic(graph.index(&service.component)?, DiagnosticCategory::Input, "SERVICE_TYPE_CONFLICT", crate::product_message!("backend.integration.composition.contract_invalid", "code" => "SERVICE_TYPE_CONFLICT"), crate::product_message!("backend.integration.composition.repair_contract"))]);
        }
    } else if composition
        .components
        .iter()
        .any(|component| component.diagnostic_session_port.is_some())
    {
        return Err(vec![graph.diagnostic(graph.index(&composition.composition)?, DiagnosticCategory::Input, "SERVICE_TYPE_CONFLICT", crate::product_message!("backend.integration.composition.contract_invalid", "code" => "SERVICE_TYPE_CONFLICT"), crate::product_message!("backend.integration.composition.repair_contract"))]);
    }
    let Some(com_runtime) = super::com::inspect(graph, &signals, &schedule, dem.as_ref())? else {
        return Err(vec![graph.diagnostic(
            graph.index(&composition.composition)?,
            DiagnosticCategory::Input,
            "COM_CONFIGURATION",
            crate::product_message!("backend.integration.composition.contract_invalid", "code" => "COM_CONFIGURATION"),
            crate::product_message!("backend.integration.composition.repair_contract"),
        )]);
    };
    let routed_transport = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .any(|index| {
            [
                ("PduRSrcPdu", "PduRSrcPduRef"),
                ("PduRDestPdu", "PduRDestPduRef"),
            ]
            .iter()
            .any(|(kind, reference)| {
                schedule::definition_is(graph, index, kind)
                    && schedule::value(graph, index, reference, true).is_some_and(|pdu| {
                        diagnostic_transport
                            .iter()
                            .flat_map(|tp| tp.connections())
                            .any(|tp| {
                                pdu == tp.rx_sdu
                                    || pdu == tp.tx_sdu
                                    || tp.functional_receives.iter().any(|rx| pdu == rx.rx_sdu)
                            })
                    })
            })
        });
    if !routed_transport
        && diagnostic_transport
            .as_ref()
            .is_some_and(|tp| !tp.uds.services.is_empty())
    {
        return Err(PlanDiagnostic::plan_premise(&composition.composition));
    }
    let diagnostic_transport =
        diagnostic_transport.filter(|_| routed_transport || diagnostic.is_some());
    let transports = || {
        diagnostic_transport
            .iter()
            .flat_map(|tp| tp.connections())
            .chain(&tp_clients)
    };
    let routes = routing::inspect_transport(graph, cdd.as_ref(), &signals, transports())?;
    let mut communication_runtime =
        super::can_runtime::inspect(graph, &schedule, &composition, transports(), &routes)?;
    for tp in transports() {
        if tp.request_accepts_fd
            && communication_runtime.channels.iter().any(|channel| {
                channel.physical_channel == tp.physical_channel && channel.data_bitrate.is_some()
            })
        {
            return Err(vec![graph.diagnostic(
                graph.index(&tp.can_if_rx_pdu)?,
                DiagnosticCategory::Unsupported,
                "CAN_FD_CONFIGURATION",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_npdu_frame_format_required"
                ),
                crate::product_message!("backend.integration.composition.repair_contract"),
            )]);
        }
    }
    let mode_runtime = super::mode::inspect(
        graph,
        &schedule,
        &communication_runtime,
        diagnostic_transport.as_ref(),
        dem.as_ref(),
    )?;
    for nm in &mode_runtime.network.can_nm {
        if let Some((path, _)) = &nm.options.user
            && !signals.iter().any(|signal| {
                !signal.receive
                    && &signal.global_pdu == path
                    && signal.pdu_length == nm.options.user_length
            })
        {
            return Err(super::mode::fail(
                graph,
                graph.index(path)?,
                "NM_CONFIGURATION",
            ));
        }
    }
    let configuration = configuration::inspect_native(graph, definition_catalog, &schedule.task)?;
    let events = super::os_tasks::events(graph, &schedule.os.tasks)?;
    let selected_runtime = catalog::bsw_catalog(graph, &com_runtime, &mode_runtime)?;
    let mut symbols = catalog::inspect(graph, &selected_runtime)?;
    let reserved = composition.bind_bsw(graph, &symbols, &selected_runtime)?;
    if let Some(config) = &dem {
        config.validate_bindings(graph, &composition)?;
    }
    for runnable in composition
        .components
        .iter()
        .flat_map(|component| &component.runnables)
    {
        if let Some(target) = &runnable.bsw_target
            && let Some(symbol) = symbols
                .iter_mut()
                .find(|symbol| symbol.symbol == target.contract.symbol)
        {
            symbol.consumers.push(runnable.path.clone());
        }
    }
    symbols.extend(super::composition::symbols(&composition));
    let mut callbacks = vec!["Rte_COMCbk", "Rte_COMCbkRxTOut"];
    if !com_runtime.acknowledgements.is_empty() {
        callbacks.push("Rte_COMCbkTAck");
    }
    for symbol in callbacks {
        symbols.push(SymbolContract {
            symbol: symbol.into(),
            return_type: "void".into(),
            arguments: vec![ContractArgument {
                name: "HandleId".into(),
                native_type: "CbkHandleIdType".into(),
                direction: "IN".into(),
            }],
            declaration_owner: "include/Rte_Com.h".into(),
            definition_owner: "src/Rte.c".into(),
            consumers: if symbol == "Rte_COMCbkTAck" {
                com_runtime.acknowledgements.values().cloned().collect()
            } else {
                com_runtime
                    .receptions
                    .iter()
                    .map(|reception| reception.user_signal.clone())
                    .collect()
            },
        });
    }
    if diagnostic_transport.is_none() {
        // Preserve the raw source descriptors, but the effective selected plan
        // schedules only initialized producers with an actual routing path.
        let unbound = |symbol: &str| {
            symbol == "Dcm_MainFunction"
                || (symbol == "CanTp_MainFunction" && tp_clients.is_empty())
        };
        let removed: BTreeSet<_> = schedule
            .entities
            .iter()
            .filter(|entity| unbound(&entity.symbol))
            .map(|entity| (entity.trigger().to_owned(), entity.os_event.clone()))
            .collect();
        schedule.entities.retain(|entity| !unbound(&entity.symbol));
        let retained: BTreeSet<_> = schedule
            .entities
            .iter()
            .map(|entity| (entity.trigger(), entity.os_event.as_str()))
            .collect();
        let effective = |path: &str, action: &super::os_timing::Action| {
            if let super::os_timing::Action::SetEvent { task: 0, event } = action {
                retained.contains(&(path, event.as_str()))
                    || !removed
                        .iter()
                        .any(|(trigger, configured)| trigger == path && configured == event)
            } else {
                true
            }
        };
        schedule
            .timing
            .alarms
            .retain(|alarm| effective(&alarm.path, &alarm.action));
        // Any pruned RTE table fires every millisecond. Its single zero-offset
        // point either retains other actions or leaves the table empty.
        schedule.timing.tables.retain_mut(|table| {
            table.points.retain_mut(|point| {
                point
                    .actions
                    .retain(|action| effective(&point.path, action));
                !point.actions.is_empty()
            });
            !table.points.is_empty()
        });
    }
    let mut names = BTreeSet::new();
    for symbol in &symbols {
        if !c_identifier(&symbol.symbol) || !names.insert(symbol.symbol.clone()) {
            return Err(vec![graph.diagnostic(graph.index(&composition.composition)?, DiagnosticCategory::Input, "SYMBOL_PRODUCER_DUPLICATE", crate::product_message!("backend.integration.plan.external_c_symbol_invalid_or_multiple_producers", "value0" => symbol.symbol), crate::product_message!("backend.integration.plan.resolve_c_symbol_and_producer_conflicts"))]);
        }
    }
    // Keep reserved macros separate: handle allocation below registers their producers.
    configuration::DetNotifications::from_records(&configuration.records)?
        .reserve(&mut names, &reserved)?;
    schedule
        .timing
        .validate_names(graph, &schedule.os, &composition, &names)?;
    let mut handles: Vec<_> = schedule
        .os
        .isrs
        .iter()
        .map(|isr| HandleAssignment {
            domain: "os_isr".into(),
            path: isr.path.clone(),
            c_name: isr.handle(),
            handle: u32::from(isr.vector),
        })
        .collect();
    for (domain, paths) in [
        (
            "os_task",
            schedule
                .os
                .tasks
                .iter()
                .map(|task| task.path.clone())
                .collect::<Vec<_>>(),
        ),
        (
            "os_counter",
            schedule
                .timing
                .counters
                .iter()
                .map(|counter| counter.path.clone())
                .collect(),
        ),
        (
            "os_event",
            events.iter().map(|event| event.path.clone()).collect(),
        ),
        (
            "os_alarm",
            schedule
                .timing
                .alarms
                .iter()
                .map(|alarm| alarm.path.clone())
                .collect(),
        ),
        (
            "os_schedule_table",
            schedule
                .timing
                .tables
                .iter()
                .map(|table| table.path.clone())
                .collect(),
        ),
        (
            "os_expiry_point",
            schedule
                .timing
                .tables
                .iter()
                .flat_map(|table| &table.points)
                .map(|point| point.path.clone())
                .collect(),
        ),
        (
            "com_signal",
            signals
                .iter()
                .map(|signal| signal.com_signal.clone())
                .collect(),
        ),
        (
            "com_signal_group",
            signals
                .iter()
                .filter_map(|signal| signal.group_member.as_ref())
                .map(|member| member.group.clone())
                .collect(),
        ),
    ] {
        let paths = if matches!(
            domain,
            "os_task" | "os_counter" | "os_alarm" | "os_schedule_table"
        ) {
            paths
        } else {
            paths
                .into_iter()
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect()
        };
        for (handle, path) in paths.into_iter().enumerate() {
            if matches!(domain, "com_signal" | "com_signal_group")
                && handle >= usize::from(u16::MAX)
            {
                return Err(super::signals::field(
                    graph,
                    graph.index(&path)?,
                    "COM_SIGNAL_HANDLE_WIDTH",
                    "ComHandleId",
                ));
            }
            let native = if matches!(domain, "com_signal" | "com_signal_group") {
                super::com::symbolic_name(&path)
            } else {
                format!("{}_{}", domain, c_name(path.trim_start_matches('/')))
            };
            if !names.insert(native.clone()) {
                return Err(vec![graph.diagnostic(
                    graph.index(&path)?,
                    DiagnosticCategory::Input,
                    "SYMBOL_NORMALIZATION_COLLISION",
                    crate::product_message!(
                        "backend.integration.plan.normalized_object_c_identifier_collision"
                    ),
                    crate::product_message!(
                        "backend.integration.plan.rename_object_to_avoid_c_normalization_collision"
                    ),
                )]);
            }
            handles.push(HandleAssignment {
                domain: domain.into(),
                path,
                c_name: native,
                handle: handle as u32,
            });
        }
    }
    let mut can_ids = BTreeSet::new();
    let mut can_handles = BTreeSet::new();
    let xcp = super::xcp::inspect(graph, &communication_runtime)?;
    let signal_endpoints = super::signals::pdus(&signals)
        .map(|signal| {
            let trigger = graph.index(&signal.trigger)?;
            let channel = graph
                .ancestor(trigger, "CAN-PHYSICAL-CHANNEL")
                .ok_or_else(|| PlanDiagnostic::plan_premise(&signal.trigger))?;
            Ok((
                signal.can_if_pdu.as_str(),
                graph.elements[channel].object.as_str(),
                signal.encoded_id(),
                signal.can_if_handle,
                signal.receive,
                signal.accepts_fd,
                signal.fd,
            ))
        })
        .collect::<Result<Vec<_>, Vec<PlanDiagnostic>>>()?;
    let mut shared_tx = BTreeSet::new();
    let diagnostic_endpoints = transports()
        .flat_map(|diagnostic| {
            [
                (
                    diagnostic.can_if_rx_pdu.as_str(),
                    diagnostic.physical_channel.as_str(),
                    diagnostic.encoded_request_id(),
                    diagnostic.request_can_if_handle,
                    true,
                    diagnostic.request_accepts_fd,
                    false,
                ),
                (
                    diagnostic.can_if_tx_pdu.as_str(),
                    diagnostic.physical_channel.as_str(),
                    diagnostic.encoded_response_id(),
                    diagnostic.response_can_if_handle,
                    false,
                    false,
                    false,
                ),
            ]
            .into_iter()
            .chain(diagnostic.functional_receives.iter().map(|rx| {
                (
                    rx.can_if_pdu.as_str(),
                    diagnostic.physical_channel.as_str(),
                    rx.can_id,
                    rx.can_if_handle,
                    true,
                    false,
                    false,
                )
            }))
        })
        .filter(|(object, _, _, _, receive, _, _)| *receive || shared_tx.insert(*object));
    let gateway_endpoints = routes
        .iter()
        .filter_map(|route| route.gateway.as_ref())
        .flat_map(|gateway| {
            [(&gateway.receive, true), (&gateway.transmit, false)].map(|(endpoint, receive)| {
                (
                    endpoint.can_if_pdu.as_str(),
                    endpoint.channel.as_str(),
                    endpoint.can_id,
                    endpoint.handle,
                    receive,
                    endpoint.accepts_fd,
                    endpoint.fd_trigger,
                )
            })
        });
    let nm_endpoints = mode_runtime
        .network
        .can_nm
        .iter()
        .flat_map(|nm| {
            nm.receive
                .iter()
                .map(|route| (route, true))
                .chain(nm.transmit.iter().map(|route| (route, false)))
        })
        .chain(mode_runtime.network.osek_nm.iter().flat_map(|nm| {
            std::iter::once((&nm.receive, true))
                .chain(nm.transmit.iter().map(|route| (route, false)))
        }))
        .map(|(route, receive)| {
            (
                route.can_if_pdu.as_str(),
                route.channel.as_str(),
                route.can_id,
                route.handle,
                receive,
                false,
                false,
            )
        });
    let xcp_endpoints = xcp
        .iter()
        .flat_map(|x| [(&x.rx, true), (&x.tx, false)])
        .map(|(p, rx)| {
            (
                p.can_if_pdu.as_str(),
                p.channel.as_str(),
                p.can_id,
                p.handle,
                rx,
                false,
                p.fd_trigger,
            )
        });
    let mut filtered_rx = BTreeSet::new();
    for nm in &mode_runtime.network.osek_nm {
        filtered_rx.insert(nm.receive.can_if_pdu.as_str());
    }
    let mut cdd_endpoints = Vec::new();
    let mut cdd_rx_checks = Vec::new();
    for route in &routes {
        let Some(cdd) = &route.cdd else {
            continue;
        };
        let index = graph.index(&cdd.can_if_pdu)?;
        let controller = super::can_runtime::route_controller(graph, index, route.receive)?;
        let channel = communication_runtime
            .channels
            .iter()
            .find(|channel| channel.controller == graph.elements[controller].object)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&cdd.can_if_pdu))?;
        if cdd.filter != super::cdd::Filter::Exact {
            filtered_rx.insert(cdd.can_if_pdu.as_str());
        }
        if route.receive {
            cdd_rx_checks.push(super::cdd::RxRouteCheck {
                can_if_pdu: cdd.can_if_pdu.as_str(),
                channel: channel.physical_channel.as_str(),
                can_id: cdd.can_id,
                accepts_fd: cdd.accepts_fd,
                filter: cdd.filter,
                strict_against_exact: false,
            });
        }
        cdd_endpoints.push((
            cdd.can_if_pdu.as_str(),
            channel.physical_channel.as_str(),
            cdd.can_id,
            cdd.handle,
            route.receive,
            cdd.accepts_fd,
            false,
        ));
    }
    let all_endpoints: Vec<_> = signal_endpoints
        .into_iter()
        .chain(diagnostic_endpoints)
        .chain(gateway_endpoints)
        .chain(xcp_endpoints)
        .chain(nm_endpoints)
        .chain(cdd_endpoints)
        .collect();
    let mut rx_checks = Vec::new();
    for nm in &mode_runtime.network.osek_nm {
        rx_checks.push(super::cdd::RxRouteCheck {
            can_if_pdu: nm.receive.can_if_pdu.as_str(),
            channel: nm.receive.channel.as_str(),
            can_id: nm.receive.can_id,
            accepts_fd: false,
            filter: nm.filter,
            strict_against_exact: true,
        });
    }
    rx_checks.extend(cdd_rx_checks);
    let checked_pdus: BTreeSet<&str> = rx_checks.iter().map(|r| r.can_if_pdu).collect();
    for &(object, channel, id, _, receive, dual, _) in &all_endpoints {
        if receive && !checked_pdus.contains(object) {
            rx_checks.push(super::cdd::RxRouteCheck {
                can_if_pdu: object,
                channel,
                can_id: id,
                accepts_fd: dual,
                filter: super::cdd::Filter::Exact,
                strict_against_exact: false,
            });
        }
    }
    super::cdd::validate_receives(graph, &routes, &mode_runtime.network.osek_nm, &rx_checks)?;
    for (object, channel, id, handle, receive, dual, fd_trigger) in all_endpoints {
        let supports_fd = communication_runtime.channels.iter().any(|controller| {
            controller.physical_channel == channel && controller.data_bitrate.is_some()
        });
        if ((id & super::can_id::FD != 0) || fd_trigger) && !supports_fd {
            return Err(vec![graph.diagnostic(
                graph.index(object)?,
                DiagnosticCategory::Input,
                "CAN_FD_CONFIGURATION",
                crate::product_message!("backend.integration.composition.contract_invalid", "code" => "CAN_FD_CONFIGURATION"),
                crate::product_message!("backend.integration.composition.repair_contract"),
            )]);
        }
        let dual_on_fd_controller = dual && supports_fd;
        if (!filtered_rx.contains(object)
            && (!can_ids.insert((channel, receive, id))
                || (dual_on_fd_controller
                    && !can_ids.insert((channel, receive, id | super::can_id::FD)))))
            || !can_handles.insert((receive, handle))
        {
            return Err(vec![graph.diagnostic(
                graph.index(object)?,
                DiagnosticCategory::Input,
                "CAN_ID_CONFLICT",
                crate::product_message!(
                    "backend.integration.plan.selected_channel_identifier_or_handle_collision"
                ),
                crate::product_message!(
                    "backend.integration.plan.assign_distinct_can_identifiers_and_pdu_handles"
                ),
            )]);
        }
    }
    communication_runtime.tx_buffer_routes = can_if_buffer_routes(
        graph,
        &signals,
        transports(),
        &routes,
        &mode_runtime,
        xcp.as_ref(),
    )?;
    symbols.sort_by(|left, right| left.symbol.cmp(&right.symbol));
    Ok(CompositionInputs {
        com_runtime,
        communication_runtime,
        mode_runtime,
        composition,
        persistence,
        storage_lower,
        dem,
        xcp,
        gpt,
        ecum,
        watchdog,
        cantrcv,
        dio,
        adc,
        pwm,
        iohwab,
        lin,
        schedule,
        signals,
        diagnostic,
        diagnostic_transport,
        tp_clients,
        routes,
        configuration,
        events,
        handles,
        symbols,
    })
}

/// Check selected Rx and Tx handles (SWS_Comtype_00007) and allocate the selected Tx buffers.
fn can_if_buffer_routes<'a>(
    graph: &super::graph::Graph,
    signals: &[SignalChannel],
    transport: impl Iterator<Item = &'a diagnostic::DiagnosticTransportContract> + Clone,
    routes: &[PduRoute],
    mode: &super::mode::ModeRuntimeContract,
    xcp: Option<&super::xcp::XcpContract>,
) -> Result<Vec<super::can_runtime::TxBufferRoute>, Vec<PlanDiagnostic>> {
    let mut buffers = Vec::new();
    for receive in [true, false] {
        let mut handles: Vec<(u16, &str)> = super::signals::pdus(signals)
            .filter(|signal| signal.receive == receive)
            .map(|signal| (signal.can_if_handle, signal.can_if_pdu.as_str()))
            .collect();
        for tp in transport.clone() {
            handles.push(if receive {
                (tp.request_can_if_handle, tp.can_if_rx_pdu.as_str())
            } else {
                (tp.response_can_if_handle, tp.can_if_tx_pdu.as_str())
            });
            if receive {
                handles.extend(
                    tp.functional_receives
                        .iter()
                        .map(|rx| (rx.can_if_handle, rx.can_if_pdu.as_str())),
                );
            }
        }
        handles.extend(
            routes
                .iter()
                .filter_map(|route| route.gateway.as_ref())
                .map(|gateway| {
                    let endpoint = if receive {
                        &gateway.receive
                    } else {
                        &gateway.transmit
                    };
                    (endpoint.handle, endpoint.can_if_pdu.as_str())
                }),
        );
        handles.extend(
            routes
                .iter()
                .filter(|route| route.receive == receive)
                .filter_map(|route| route.cdd.as_ref())
                .map(|endpoint| (endpoint.handle, endpoint.can_if_pdu.as_str())),
        );
        handles.extend(
            mode.network
                .can_nm
                .iter()
                .flat_map(|nm| {
                    if receive {
                        nm.receive.as_slice()
                    } else {
                        nm.transmit.as_slice()
                    }
                })
                .chain(mode.network.osek_nm.iter().flat_map(|nm| {
                    if receive {
                        std::slice::from_ref(&nm.receive)
                    } else {
                        nm.transmit.as_slice()
                    }
                }))
                .map(|endpoint| (endpoint.handle, endpoint.can_if_pdu.as_str())),
        );
        if let Some(x) = xcp {
            let endpoint = if receive { &x.rx } else { &x.tx };
            handles.push((endpoint.handle, &endpoint.can_if_pdu));
        }
        handles.sort_unstable();
        handles.dedup();
        let count = handles.len();
        if count > usize::from(u16::MAX) {
            return Err(PlanDiagnostic::plan_premise(
                handles[usize::from(u16::MAX)].1,
            ));
        }
        for &(handle, object) in &handles {
            let (category, code, message, repair) = if usize::from(handle) >= count {
                (
                    DiagnosticCategory::Input,
                    "CANIF_HANDLE_SEQUENCE",
                    crate::product_message!(
                        "backend.integration.plan.canif_pdu_handles_not_consecutive"
                    ),
                    crate::product_message!(
                        "backend.integration.plan.number_canif_handles_consecutively"
                    ),
                )
            } else {
                continue;
            };
            return Err(vec![graph.diagnostic(
                graph.index(object)?,
                category,
                code,
                message,
                repair,
            )]);
        }
        if !receive {
            buffers = super::can_runtime::tx_buffer_routes(graph, &handles)?;
        }
    }
    Ok(buffers)
}

fn assemble_composition(
    inspection: InputInspection,
) -> Result<ValidatedIntegrationPlan, Vec<PlanDiagnostic>> {
    let CompositionInputs {
        com_runtime,
        communication_runtime,
        mode_runtime,
        composition,
        persistence,
        storage_lower,
        dem,
        xcp,
        gpt,
        ecum,
        watchdog,
        cantrcv,
        dio,
        adc,
        pwm,
        iohwab,
        lin,
        schedule,
        signals,
        diagnostic,
        diagnostic_transport,
        tp_clients,
        routes,
        configuration,
        events,
        handles,
        symbols,
    } = match inspection.composition {
        Some(ref composition) => composition.as_ref().clone(),
        None => inspect_composition(&inspection.graph, &inspection.definition_catalog)?,
    };
    let objects = inspection.objects();
    Ok(ValidatedIntegrationPlan {
        crc_runtime_modes: configuration::crc_runtime_modes(&inspection.graph)?,
        description: PlanDescription {
            format_version: FORMAT_VERSION,
            profile: super::composition::PROFILE.into(),
            sources: inspection.identities,
            objects,
            composition: Some(composition),
            com_runtime: Some(com_runtime),
            communication_runtime: Some(communication_runtime),
            mode_runtime: Some(mode_runtime),
            counter_service: super::os_service::contract(super::short_name(&schedule.counter), 0),
            additional_counter_services: schedule.timing.counters[1..]
                .iter()
                .filter(|counter| counter.resolution_configured)
                .map(|counter| {
                    super::os_service::contract(super::short_name(&counter.path), counter.id)
                })
                .collect(),
            persistence,
            storage_lower,
            dem,
            xcp,
            gpt,
            ecum,
            watchdog,
            cantrcv,
            dio,
            adc,
            pwm,
            iohwab,
            lin,
            schedule,
            signals,
            diagnostic,
            diagnostic_transport,
            tp_clients,
            routes,
            configuration: configuration.records,
            events,
            handles,
            symbols,
            runtime_sources: catalog::runtime_source_identities(),
            validation_dependencies: inspection.validation_dependencies,
            rule_set_identity: inspection.rule_set_identity,
            required_extension_definitions: inspection.required_extension_definitions,
        },
        inputs: inspection.sources,
    })
}

pub(crate) fn build_workspace_plan(
    workspace: &crate::Workspace,
    sources: &[InputSource],
    catalog: &crate::definitions::DefinitionCatalog,
) -> Result<ValidatedIntegrationPlan, Vec<PlanDiagnostic>> {
    assemble_composition(crate::integration::inspect_inputs(
        sources,
        catalog,
        Some(workspace),
    )?)
}

/// Construct the same finite target plan using product-native validation.
pub fn build_plan_native(
    sources: &[InputSource],
    catalog: &crate::definitions::DefinitionCatalog,
) -> Result<ValidatedIntegrationPlan, Vec<PlanDiagnostic>> {
    assemble_composition(super::inspect_inputs_native(sources, catalog)?)
}

#[cfg(test)]
mod det_tests;
