//! Source-derived component composition contract for the bounded single-owner profile.

mod bsw_targets;
mod connections;
mod dcm_services;
mod hierarchy;
mod ports;
mod symbols;

pub(in crate::integration) use bsw_targets::zero_seconds;
pub(in crate::integration) use dcm_services::{
    DCM_MODES, dcm_data_type_names, dcm_mode_definitions,
};
pub(in crate::integration) use symbols::{
    data_symbol, reserved_memory_scope, runtime_namespace, seed_reserved_namespace, symbols,
};

use super::component::{DataPort, one, referenced};
use super::graph::Graph;
use super::{ContractArgument, DiagnosticCategory, PlanDiagnostic, SymbolContract};
use bsw_targets::bsw_targets;
use connections::{
    check_synchronous_call_cycles, inspect_assembly_connectors, inspect_network_endpoints,
    validate_ecu_and_rte_mappings,
};
use dcm_services::inspect_dcm_declarations;
use ports::ComponentInspector;
use serde::Serialize;
use std::borrow::Cow;
use std::collections::BTreeMap;
use symbols::check_names;

pub const PROFILE: &str = "singlecore-ecu-v1";

// Keep the IPC types at their original module path for Specta.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DcmModeDefinition {
    pub group: Cow<'static, str>,
    pub port: Cow<'static, str>,
    pub prototype: Cow<'static, str>,
    pub modes: &'static [&'static str],
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Endpoint {
    pub instance: String,
    pub port: String,
    pub member: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Connection {
    pub path: String,
    pub provider: Endpoint,
    pub requester: Endpoint,
    pub service: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Operation {
    pub port: String,
    pub interface: String,
    pub operation: String,
    pub application_errors: BTreeMap<String, u8>,
    pub read: bool,
    pub api_symbol: String,
    pub implementation_symbol: String,
    pub arguments: Vec<ContractArgument>,
    pub argument_types: Vec<String>,
    pub runnable: String,
    pub callers: Vec<String>,
    pub call_points: Vec<String>,
    pub event: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Runnable {
    pub path: String,
    pub symbol: String,
    pub event: Option<String>,
    #[serde(skip)]
    pub(in crate::integration) additional_events: Vec<String>,
    pub period_ms: Option<u32>,
    pub bsw_target: Option<BswTarget>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct BswTarget {
    pub mapping: String,
    pub behavior: String,
    pub entity: String,
    pub entity_kind: String,
    pub entry: String,
    pub reentrant: bool,
    pub synchronous: bool,
    pub execution_context: String,
    pub minimum_start_interval: String,
    pub contract: SymbolContract,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DataAccess {
    pub path: String,
    pub endpoint: Endpoint,
    pub runnable: String,
    pub read: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DiagnosticSessionPort {
    pub port: String,
    pub interface: String,
    pub prototype: String,
    pub mode_group: String,
    pub mode_type: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Component {
    #[serde(skip)]
    pub(crate) instance_id: Option<u8>,
    #[serde(skip)]
    pub(crate) context: Vec<String>,
    pub component: String,
    pub instance: String,
    pub ecu: String,
    pub ecu_mapping: String,
    pub rte_instance: String,
    pub behavior: String,
    pub header: String,
    pub interfaces: BTreeMap<String, String>,
    pub diagnostic_session_port: Option<DiagnosticSessionPort>,
    pub diagnostic_mode_ports: Vec<DiagnosticSessionPort>,
    pub mode_ports: Vec<super::mode_binding::ModePort>,
    pub data_ports: Vec<DataPort>,
    pub data_accesses: Vec<DataAccess>,
    pub operations: Vec<Operation>,
    pub port_arguments: BTreeMap<String, Vec<super::rte_types::PortDefinedArgument>>,
    pub runnables: Vec<Runnable>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct NetworkEndpoint {
    pub endpoint: Endpoint,
    pub network: String,
    pub channel: String,
    pub transport: super::SignalChannel,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompositionContract {
    pub system: String,
    pub composition: String,
    pub ecu: String,
    pub generation: super::rte_configuration::RteGenerationContract,
    pub components: Vec<Component>,
    pub connections: Vec<Connection>,
    pub network_endpoints: Vec<NetworkEndpoint>,
    pub array_types: BTreeMap<String, String>,
    pub types: Vec<super::rte_types::RteDataType>,
    pub dcm_modes: Vec<DcmModeDefinition>,
    pub mode_machines: Vec<super::mode_binding::ModeMachine>,
    pub mode_connections: Vec<Connection>,
}

pub(super) fn fail(graph: &Graph, index: usize, code: &str) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        crate::product_message!("backend.integration.composition.contract_invalid", "code" => code),
        match code {
            "COMPOSITION_CYCLE"
            | "DELEGATION_AMBIGUOUS"
            | "DELEGATION_MISSING"
            | "CONNECTOR_DIRECTION"
            | "CONNECTOR_OWNERSHIP" => {
                crate::product_message!("backend.integration.composition.repair_delegation")
            }
            "INSTANCE_MAPPING" | "ECU_MAPPING" => {
                crate::product_message!("backend.integration.composition.repair_instance")
            }
            _ => crate::product_message!("backend.integration.composition.repair_contract"),
        },
    )]
}

fn path(graph: &Graph, index: usize) -> String {
    graph.elements[index].object.clone()
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<CompositionContract, Vec<PlanDiagnostic>> {
    inspect_with_transport(graph, true)
}

pub(in crate::integration) fn inspect_ownership(
    graph: &Graph,
) -> Result<CompositionContract, Vec<PlanDiagnostic>> {
    inspect_with_transport(graph, false)
}

#[derive(Clone, Copy)]
struct EcuComposition<'a> {
    graph: &'a Graph,
    system: usize,
    ecu: usize,
    root: usize,
    composition: usize,
}

fn inspect_with_transport(
    graph: &Graph,
    include_transport: bool,
) -> Result<CompositionContract, Vec<PlanDiagnostic>> {
    let generation = super::rte_configuration::inspect(graph)?;
    let targets = bsw_targets(graph)?;
    let context = *graph
        .objects
        .values()
        .next()
        .ok_or_else(Vec::<PlanDiagnostic>::new)?;
    let dcm_modes = dcm_mode_definitions(graph, context)?;
    inspect_dcm_declarations(graph, context, &dcm_modes)?;
    let system = one(graph, context, graph.of_kind("SYSTEM"), "TARGET_NOT_UNIQUE")?;
    if graph.text(system, "CATEGORY") != Some("ECU_EXTRACT") {
        return Err(fail(graph, system, "TARGET_CATEGORY"));
    }
    let ecu = one(
        graph,
        system,
        graph.of_kind("ECU-INSTANCE"),
        "TARGET_NOT_UNIQUE",
    )?;
    let root = one(
        graph,
        system,
        graph.descendants(system, "ROOT-SW-COMPOSITION-PROTOTYPE"),
        "MULTIPLE_INSTANCES",
    )?;
    let composition = referenced(
        graph,
        root,
        "SOFTWARE-COMPOSITION-TREF",
        "MULTIPLE_INSTANCES",
    )?;
    let mut hierarchy = hierarchy::Hierarchy::inspect(graph, composition)?;
    if !hierarchy.leaves.iter().any(|(instance, _)| {
        graph
            .target(*instance, "TYPE-TREF")
            .is_some_and(|component| {
                graph.elements[component].tag == "APPLICATION-SW-COMPONENT-TYPE"
            })
    }) {
        return Err(fail(graph, composition, "APPLICATION_COMPONENT_MISSING"));
    }
    let mut components = Vec::new();
    let scope = EcuComposition {
        graph,
        system,
        ecu,
        root,
        composition,
    };
    let rte_types = super::rte_types::inspect(graph)?;
    let mut inspector = ComponentInspector::new(scope, &targets, &dcm_modes, &rte_types);
    for (instance, context) in hierarchy.leaves.drain(..) {
        components.push(inspector.inspect_instance(instance, context)?);
    }
    // SWS_Rte_07839 orders prototypes within their type independently of XML order.
    let mut groups: BTreeMap<_, Vec<_>> = BTreeMap::new();
    for component in &mut components {
        if component.instance_id.is_some() {
            groups
                .entry(component.component.clone())
                .or_default()
                .push(component);
        }
    }
    for group in groups.values_mut() {
        group.sort_by(|a, b| {
            super::short_name(&a.instance)
                .cmp(super::short_name(&b.instance))
                .then_with(|| a.context.cmp(&b.context))
        });
        for (id, component) in group.iter_mut().enumerate() {
            let index = graph.index(&component.instance)?;
            component.instance_id =
                Some(u8::try_from(id).map_err(|_| fail(graph, index, "MULTIPLE_INSTANCES"))?);
        }
    }
    let (types, arrays) = inspector.into_findings();
    validate_ecu_and_rte_mappings(graph, system, ecu, root, &components)?;
    let (connections, mode_connections) =
        inspect_assembly_connectors(graph, &hierarchy, &components)?;
    let network_endpoints = inspect_network_endpoints(
        scope,
        &hierarchy,
        &generation,
        &components,
        &connections,
        include_transport,
    )?;
    for component in graph.of_kind("APPLICATION-SW-COMPONENT-TYPE") {
        if !types.contains(&component) {
            return Err(fail(graph, component, "UNINSTANTIATED_COMPONENT"));
        }
    }
    check_synchronous_call_cycles(graph, &components, &connections)?;
    let mut plan = CompositionContract {
        system: path(graph, system),
        composition: path(graph, composition),
        ecu: path(graph, ecu),
        generation,
        components,
        connections,
        network_endpoints,
        array_types: arrays,
        types: rte_types,
        dcm_modes,
        mode_machines: Vec::new(),
        mode_connections,
    };
    super::comm_service::inspect(graph, &plan)?;
    plan.mode_machines = super::mode_binding::inspect(graph, &plan)?;
    check_names(graph, &plan)?;
    Ok(plan)
}

fn instance_suffix(context: &[String], instance: &str) -> String {
    let leaf = super::short_name(instance);
    if context.is_empty() {
        return leaf.to_owned();
    }
    // Lengths separate segments even when short names contain underscores.
    context
        .iter()
        .map(|p| super::short_name(p))
        .chain([leaf])
        .map(|name| format!("{}_{name}", name.len()))
        .collect()
}

impl Component {
    pub(in crate::integration) fn storage_scope(&self) -> String {
        let scope = super::short_name(&self.component);
        if self.instance_id.is_some() {
            format!("{scope}_{}", instance_suffix(&self.context, &self.instance))
        } else {
            scope.to_owned()
        }
    }

    pub(in crate::integration) fn handle(&self) -> Option<String> {
        self.instance_id
            .map(|_| format!("&Rte_Instance_{}", self.storage_scope()))
    }
}

impl CompositionContract {
    pub(in crate::integration) fn component_types(&self) -> impl Iterator<Item = &Component> {
        self.components
            .iter()
            .filter(|c| c.instance_id.is_none_or(|id| id == 0))
    }

    pub(in crate::integration) fn invocation(&self, instance: &str, symbol: &str) -> String {
        let handle = self
            .components
            .iter()
            .find(|c| c.instance == instance)
            .and_then(Component::handle)
            .unwrap_or_default();
        format!("{symbol}({handle});")
    }
}

/// The same ordered fields drive the application header, ECU initializer and BSWMD.
pub(in crate::integration) struct PortFunction {
    pub alias: String,
    pub symbol: String,
}

impl Component {
    // SWS_Rte_02618: PDS type, port short name, then function table member.
    pub(in crate::integration) fn port_tables(
        &self,
    ) -> BTreeMap<(String, String), BTreeMap<String, PortFunction>> {
        let mut tables = BTreeMap::new();
        let mut add = |path: &str, read: bool, member: String, alias: &str, symbol: String| {
            let ty = format!(
                "Rte_PDS_{}_{}_{}",
                super::short_name(&self.component),
                super::short_name(&self.interfaces[path]),
                if read { "R" } else { "P" }
            );
            tables
                .entry((ty, super::short_name(path).to_owned()))
                .or_insert_with(BTreeMap::new)
                .insert(
                    member,
                    PortFunction {
                        alias: alias.to_owned(),
                        symbol,
                    },
                );
        };
        for p in &self.data_ports {
            add(
                &p.path,
                p.read,
                format!("{}_{}", p.api_verb(), p.element_name),
                &p.api_symbol,
                data_symbol(self, p),
            );
        }
        for op in self.operations.iter().filter(|op| op.read) {
            add(
                &op.port,
                true,
                format!("Call_{}", super::short_name(&op.operation)),
                &op.api_symbol,
                op.implementation_symbol.clone(),
            );
        }
        tables
    }
}
