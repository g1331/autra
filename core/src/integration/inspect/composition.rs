//! Source-derived component composition contract for the bounded flat, single-owner profile.
use super::component::{DataPort, c_name, implementation, milliseconds, name, one, referenced};
use super::graph::Graph;
use super::{ContractArgument, DiagnosticCategory, PlanDiagnostic, SymbolContract};
use serde::Serialize;
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};

pub const PROFILE: &str = "singlecore-ecu-v1";

// Fixed R24-11 Dcm declarations. Dormant groups do not enable their services.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DcmModeDefinition {
    pub group: Cow<'static, str>,
    pub port: Cow<'static, str>,
    pub prototype: Cow<'static, str>,
    pub modes: &'static [&'static str],
}
pub(in crate::integration) const DCM_MODES: &[DcmModeDefinition] = &[
    DcmModeDefinition {
        group: Cow::Borrowed("DcmDiagnosticSessionControl"),
        port: Cow::Borrowed("DiagnosticSessionControlModeSwitchInterface"),
        prototype: Cow::Borrowed("diagnosticSession"),
        modes: &[
            "DCM_DEFAULT_SESSION",
            "DCM_PROGRAMMING_SESSION",
            "DCM_EXTENDED_DIAGNOSTIC_SESSION",
            "DCM_SAFETY_SYSTEM_DIAGNOSTIC_SESSION",
        ],
    },
    DcmModeDefinition {
        group: Cow::Borrowed("DcmEcuReset"),
        port: Cow::Borrowed("EcuResetModeSwitchInterface"),
        prototype: Cow::Borrowed("ecuReset"),
        modes: &[
            "DCM_NONE",
            "DCM_HARD",
            "DCM_KEYONOFF",
            "DCM_SOFT",
            "DCM_JUMPTOBOOTLOADER",
            "DCM_JUMPTOSYSSUPPLIERBOOTLOADER",
            "DCM_EXECUTE",
        ],
    },
    DcmModeDefinition {
        group: Cow::Borrowed("DcmModeRapidPowerShutDown"),
        port: Cow::Borrowed("ModeRapidPowerShutDownModeSwitchInterface"),
        prototype: Cow::Borrowed("modeRapidPowerShutDown"),
        modes: &[
            "DCM_ENABLE_RAPIDPOWERSHUTDOWN",
            "DCM_DISABLE_RAPIDPOWERSHUTDOWN",
        ],
    },
    DcmModeDefinition {
        group: Cow::Borrowed("DcmControlDTCSetting"),
        port: Cow::Borrowed("ControlDTCSettingModeSwitchInterface"),
        prototype: Cow::Borrowed("controlDTCSetting"),
        modes: &["DCM_ENABLEDTCSETTING", "DCM_DISABLEDTCSETTING"],
    },
    DcmModeDefinition {
        group: Cow::Borrowed("DcmSecurityAccess"),
        port: Cow::Borrowed("SecurityAccessModeSwitchInterface"),
        prototype: Cow::Borrowed("securityAccess"),
        modes: &["DCM_SEC_LEV_LOCKED"],
    },
];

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

impl Operation {
    pub(in crate::integration) fn invocation(
        &self,
        symbol: &str,
        values: &[String],
        returns: bool,
    ) -> String {
        super::c_layout::call(
            "    ",
            &format!("{}{symbol}", if returns { "return " } else { "" }),
            values,
            ";",
        )
    }
    pub(in crate::integration) fn server_arguments(
        &self,
        component: &Component,
    ) -> Vec<ContractArgument> {
        component
            .port_arguments
            .get(&self.port)
            .into_iter()
            .flatten()
            .enumerate()
            .map(|(index, argument)| ContractArgument {
                name: format!("portArg{index}"),
                native_type: argument.native_type.clone(),
                direction: "IN".into(),
            })
            .chain(self.arguments.iter().cloned())
            .collect()
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Runnable {
    pub path: String,
    pub symbol: String,
    pub event: Option<String>,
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

impl Component {
    pub(in crate::integration) fn bsw_mapping_xml(&self) -> Result<String, Vec<PlanDiagnostic>> {
        let mut mappings: BTreeMap<(&str, String), String> = BTreeMap::new();
        for runnable in &self.runnables {
            if let Some(target) = &runnable.bsw_target {
                // catalog::inspect fixes this entry namespace. artifacts owns the delivered
                // HostBehavior/entity names; the source BSWMD remains provenance only.
                let module = target
                    .entry
                    .split_once("/BswModuleEntrys/")
                    .and_then(|(package, _)| package.strip_prefix("/AUTOSAR_"))
                    .ok_or_else(|| PlanDiagnostic::plan_premise(&target.entry))?;
                let behavior = format!("/AUTOSAR_{module}/{module}/HostBehavior");
                let entity = format!("{behavior}/{}Entity", target.contract.symbol);
                mappings.entry((&target.mapping, behavior)).or_default().push_str(&format!(
                    "<SWC-BSW-RUNNABLE-MAPPING><BSW-ENTITY-REF DEST=\"{}\">{}</BSW-ENTITY-REF><SWC-RUNNABLE-REF DEST=\"RUNNABLE-ENTITY\">{}</SWC-RUNNABLE-REF></SWC-BSW-RUNNABLE-MAPPING>",
                    target.entity_kind, super::xml_text(&entity), super::xml_text(&runnable.path)));
            }
        }
        Ok(mappings.into_iter().enumerate().map(|(index, ((_mapping, behavior), rows))| {
            let name = format!("ServiceMapping_{}_{index}", c_name(super::short_name(&self.component)));
            format!(
                "<SWC-BSW-MAPPING><SHORT-NAME>{name}</SHORT-NAME><BSW-BEHAVIOR-REF DEST=\"BSW-INTERNAL-BEHAVIOR\">{}</BSW-BEHAVIOR-REF><RUNNABLE-MAPPINGS>{rows}</RUNNABLE-MAPPINGS><SWC-BEHAVIOR-REF DEST=\"SWC-INTERNAL-BEHAVIOR\">{}</SWC-BEHAVIOR-REF></SWC-BSW-MAPPING>",
                super::xml_text(&behavior), super::xml_text(&self.behavior))
        }).collect())
    }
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

pub(in crate::integration) fn dcm_data_type_names(data: &str) -> [String; 3] {
    let data = c_name(super::short_name(data));
    [
        format!("Dcm_DataElement_{data}Type"),
        format!("Dcm_DataElement_{data}_ArrayType"),
        format!("Dcm_DataArrayTypeUint8_{data}Type"),
    ]
}

fn type_tokens(native: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    for (index, part) in native.split('*').enumerate() {
        if index != 0 {
            tokens.push("*".into());
        }
        tokens.extend(part.split_whitespace().map(str::to_owned));
    }
    tokens
}

fn canonical_type(native: &str, aliases: &BTreeMap<String, String>) -> String {
    let mut current = type_tokens(native);
    for _ in 0..=aliases.len() {
        let next = current
            .iter()
            .flat_map(|token| type_tokens(aliases.get(token).unwrap_or(token)))
            .collect::<Vec<_>>();
        if next == current {
            break;
        }
        current = next;
    }
    current.join(" ")
}

impl CompositionContract {
    pub(in crate::integration) fn bind_bsw(
        &mut self,
        graph: &Graph,
        symbols: &[SymbolContract],
        catalog: &super::catalog::RuntimeCatalog,
    ) -> Result<(), Vec<PlanDiagnostic>> {
        super::mode_binding::validate_owners(graph, self, symbols, catalog)?;
        super::comm_service::inspect_bindings(graph, self)?;
        let inventory = crate::resources::AssetInventory::embedded();
        let headers = inventory
            .entries()
            .iter()
            .filter(|asset| asset.relative_path.ends_with(".h"))
            .map(|asset| (asset.relative_path, asset.bytes))
            .collect();
        let mut aliases = super::module_contracts::native_aliases(&headers)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&self.composition))?;
        for kind in &self.types {
            if kind.symbol != kind.native_type {
                aliases.insert(
                    kind.symbol.clone(),
                    format!(
                        "{}{}",
                        kind.native_type,
                        if kind.array_length.is_some() {
                            " *"
                        } else {
                            ""
                        }
                    ),
                );
            }
        }
        for component in &mut self.components {
            for runnable in &component.runnables {
                let Some(target) = &runnable.bsw_target else {
                    continue;
                };
                let entry = graph.index(&target.entry)?;
                let selected = symbols
                    .iter()
                    .find(|symbol| {
                        symbol.symbol == target.contract.symbol
                            && symbol.consumers.contains(&target.entry)
                    })
                    .ok_or_else(|| fail(graph, entry, "BSW_ENTRY_MISSING"))?;
                let mapping = graph.index(&target.mapping)?;
                let behavior = graph.index(&target.behavior)?;
                let owner = graph
                    .ancestor(behavior, "BSW-MODULE-DESCRIPTION")
                    .ok_or_else(|| fail(graph, mapping, "BSW_MAPPING_INVALID"))?;
                // TPS_SWCT_01408: the mapping selects the behavior implemented by
                // the unique C producer already checked by catalog::inspect.
                let implementation = graph
                    .of_kind("BSW-IMPLEMENTATION")
                    .into_iter()
                    .find(|implementation| {
                        graph
                            .target(*implementation, "BEHAVIOR-REF")
                            .is_some_and(|candidate| graph.within(candidate, owner))
                    })
                    .ok_or_else(|| fail(graph, mapping, "BSW_MAPPING_INVALID"))?;
                if graph.target(implementation, "BEHAVIOR-REF") != Some(behavior) {
                    return Err(fail(graph, mapping, "BSW_MAPPING_INVALID"));
                }
                // TPS_BSWMDT_04138 / constr_4071: the fixed producer's module
                // identity determines the entry prefix, alongside the source
                // entry/runnable symbol checks in bsw_targets.
                if graph.text(owner, "SHORT-NAME") != catalog.module(&selected.symbol) {
                    return Err(fail(graph, mapping, "BSW_EXECUTION_CONFLICT"));
                }
                let servers = component
                    .operations
                    .iter()
                    .filter(|operation| !operation.read && operation.runnable == runnable.path)
                    .collect::<Vec<_>>();
                if servers.is_empty() || runnable.period_ms.is_some() {
                    return Err(fail(
                        graph,
                        graph.index(&runnable.path)?,
                        "BSW_MAPPING_INVALID",
                    ));
                }
                for server in servers {
                    let arguments = server.server_arguments(component);
                    if arguments.len() != selected.arguments.len()
                        || arguments
                            .iter()
                            .zip(&selected.arguments)
                            .any(|(actual, expected)| {
                                canonical_type(&actual.native_type, &aliases)
                                    != canonical_type(&expected.native_type, &aliases)
                                    || actual.direction != expected.direction
                            })
                        || if server.application_errors.is_empty() {
                            selected.return_type != "void"
                        } else {
                            canonical_type(&selected.return_type, &aliases)
                                != canonical_type("Std_ReturnType", &aliases)
                        }
                    {
                        return Err(fail(
                            graph,
                            graph.index(server.event.as_deref().unwrap_or(&server.port))?,
                            "BSW_SIGNATURE_CONFLICT",
                        ));
                    }
                }
            }
            for runnable in &mut component.runnables {
                if let Some(target) = &mut runnable.bsw_target {
                    let entry = graph.index(&target.entry)?;
                    let selected = symbols
                        .iter()
                        .find(|symbol| symbol.symbol == target.contract.symbol)
                        .ok_or_else(|| fail(graph, entry, "BSW_ENTRY_MISSING"))?;
                    target.contract = selected.clone();
                }
            }
        }
        let mut roles = BTreeMap::new();
        for component in &self.components {
            for operation in component
                .operations
                .iter()
                .filter(|operation| !operation.read)
            {
                if let Some(target) = component
                    .runnables
                    .iter()
                    .find(|runnable| runnable.path == operation.runnable)
                    .and_then(|runnable| runnable.bsw_target.as_ref())
                {
                    let constants = component
                        .port_arguments
                        .get(&operation.port)
                        .map_or(0, Vec::len);
                    roles.insert(
                        (
                            component.instance.clone(),
                            operation.port.clone(),
                            operation.operation.clone(),
                        ),
                        target.contract.arguments[constants..]
                            .iter()
                            .map(|argument| argument.name.clone())
                            .collect::<Vec<_>>(),
                    );
                }
            }
        }
        for component in &mut self.components {
            for operation in component
                .operations
                .iter_mut()
                .filter(|operation| operation.read)
            {
                if let Some(connection) = self.connections.iter().find(|connection| {
                    connection.requester.instance == component.instance
                        && connection.requester.port == operation.port
                        && connection.requester.member == operation.operation
                }) && let Some(names) = roles.get(&(
                    connection.provider.instance.clone(),
                    connection.provider.port.clone(),
                    connection.provider.member.clone(),
                )) {
                    for (argument, name) in operation.arguments.iter_mut().zip(names) {
                        argument.name.clone_from(name);
                    }
                }
            }
        }
        check_names(graph, self)
    }
    pub(in crate::integration) fn data_connected(&self, endpoint: &Endpoint) -> bool {
        self.network_endpoints
            .iter()
            .any(|network| &network.endpoint == endpoint)
            || self.connections.iter().any(|connection| {
                !connection.service
                    && (&connection.provider == endpoint || &connection.requester == endpoint)
            })
    }
    /// Standard names for the implemented four-byte synchronous Dcm data interface.
    pub(in crate::integration) fn diagnostic_types(
        &self,
        diagnostic: &super::diagnostic::DiagnosticContract,
    ) -> Result<(String, String), Vec<PlanDiagnostic>> {
        let native = self
            .components
            .iter()
            .flat_map(|component| &component.operations)
            .find(|operation| operation.port == diagnostic.client_port)
            .and_then(|operation| operation.arguments.first())
            .map(|argument| argument.native_type.clone())
            .ok_or_else(|| PlanDiagnostic::plan_premise(&diagnostic.client_port))?;
        let mut parameter = native;
        let mut typedefs = String::new();
        for alias in dcm_data_type_names(&diagnostic.data) {
            // Rte_Type.h already declares source array types, all checked as uint8[4].
            if !self.array_types.values().any(|native| native == &alias) {
                typedefs.push_str(&format!("/** Alias of the selected four-byte synchronous diagnostic data element.\n * MR12 RULE 2.3 VIOLATION: the selected Dcm interface publishes each required array type name.\n */\ntypedef {parameter} {alias};\n"));
                parameter = alias;
            }
        }
        let declarations = if typedefs.is_empty() {
            typedefs
        } else {
            format!(
                "/** Selected UINT8_N data (SWS_Dcm_91051, SWS_Dcm_91063, SWS_Dcm_01121). */\n{typedefs}"
            )
        };
        Ok((declarations, parameter))
    }

    /// The Dcm authentication state mode group every planned composition declares.
    pub(in crate::integration) fn authentication_modes(
        &self,
    ) -> Result<&DcmModeDefinition, Vec<PlanDiagnostic>> {
        self.dcm_modes
            .iter()
            .find(|definition| definition.group.starts_with("DcmAuthenticationState_"))
            .ok_or_else(|| PlanDiagnostic::plan_premise(&self.composition))
    }
}

fn fail(graph: &Graph, index: usize, code: &str) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        crate::product_message!("backend.integration.composition.contract_invalid", "code" => code),
        crate::product_message!("backend.integration.composition.repair_contract"),
    )]
}

fn path(graph: &Graph, index: usize) -> String {
    graph.elements[index].object.clone()
}

fn bsw_targets(graph: &Graph) -> Result<BTreeMap<String, BswTarget>, Vec<PlanDiagnostic>> {
    let mut targets = BTreeMap::new();
    for mapping in graph.of_kind("SWC-BSW-MAPPING") {
        let rows = graph.descendants(mapping, "SWC-BSW-RUNNABLE-MAPPING");
        if rows.is_empty() {
            continue;
        }
        let swc = referenced(graph, mapping, "SWC-BEHAVIOR-REF", "BSW_MAPPING_INVALID")?;
        let bsw = referenced(graph, mapping, "BSW-BEHAVIOR-REF", "BSW_MAPPING_INVALID")?;
        if graph.ancestor(swc, "SERVICE-SW-COMPONENT-TYPE").is_none() {
            return Err(fail(graph, mapping, "BSW_MAPPING_INVALID"));
        }
        let implementations = graph
            .of_kind("SWC-IMPLEMENTATION")
            .into_iter()
            .filter(|implementation| {
                graph.target(*implementation, "BEHAVIOR-REF") == Some(swc)
                    && graph.text(*implementation, "PROGRAMMING-LANGUAGE") == Some("C")
            })
            .count();
        if implementations != 1 {
            return Err(fail(graph, mapping, "BSW_MAPPING_INVALID"));
        }
        for row in rows {
            let runnable = referenced(graph, row, "SWC-RUNNABLE-REF", "BSW_MAPPING_INVALID")?;
            let entity = referenced(graph, row, "BSW-ENTITY-REF", "BSW_MAPPING_INVALID")?;
            let entry = referenced(
                graph,
                entity,
                "IMPLEMENTED-ENTRY-REF",
                "BSW_MAPPING_INVALID",
            )?;
            if !graph.within(runnable, swc)
                || !graph.within(entity, bsw)
                || !matches!(
                    graph.elements[entity].tag.as_str(),
                    "BSW-CALLED-ENTITY" | "BSW-SCHEDULABLE-ENTITY"
                )
            {
                return Err(fail(graph, row, "BSW_MAPPING_INVALID"));
            }
            if (graph.elements[entity].tag == "BSW-SCHEDULABLE-ENTITY")
                != (graph.text(entry, "CALL-TYPE") == Some("SCHEDULED"))
            {
                return Err(fail(graph, row, "BSW_EXECUTION_CONFLICT"));
            }
            let owner = graph
                .ancestor(bsw, "BSW-MODULE-DESCRIPTION")
                .ok_or_else(|| fail(graph, row, "BSW_MAPPING_INVALID"))?;
            if !graph
                .descendants(owner, "BSW-MODULE-ENTRY-REF")
                .into_iter()
                .any(|reference| graph.elements[reference].text == path(graph, entry))
            {
                return Err(fail(graph, row, "BSW_MAPPING_INVALID"));
            }
            if let Some(prefix) = graph.target(entity, "SCHEDULER-NAME-PREFIX-REF")
                && graph.text(prefix, "SYMBOL") != graph.text(owner, "SHORT-NAME")
            {
                return Err(fail(graph, row, "BSW_EXECUTION_CONFLICT"));
            }
            let reentrant = matches!(graph.text(entry, "IS-REENTRANT"), Some("true" | "1"));
            let synchronous = matches!(graph.text(entry, "IS-SYNCHRONOUS"), Some("true" | "1"));
            let minimum = graph.text(entity, "MINIMUM-START-INTERVAL").unwrap_or("0");
            let swc_minimum = graph
                .text(runnable, "MINIMUM-START-INTERVAL")
                .unwrap_or("0");
            let memory_matches = match (
                graph.target(runnable, "SW-ADDR-METHOD-REF"),
                graph.target(entity, "SW-ADDR-METHOD-REF"),
            ) {
                (None, _) => true,
                (Some(swc), Some(bsw)) => ["CATEGORY", "SECTION-TYPE"]
                    .iter()
                    .all(|field| graph.text(swc, field) == graph.text(bsw, field)),
                _ => false,
            };
            if graph.text(runnable, "SYMBOL") != graph.text(entry, "SHORT-NAME")
                || reentrant
                    != matches!(
                        graph.text(runnable, "CAN-BE-INVOKED-CONCURRENTLY"),
                        Some("true" | "1")
                    )
                || !synchronous
                || !zero_seconds(minimum)
                || !zero_seconds(swc_minimum)
                || !memory_matches
                || !graph
                    .descendants(runnable, "EXECUTABLE-ENTITY-ACTIVATION-REASON")
                    .is_empty()
                || !graph
                    .descendants(entity, "EXECUTABLE-ENTITY-ACTIVATION-REASON")
                    .is_empty()
            {
                return Err(fail(graph, row, "BSW_EXECUTION_CONFLICT"));
            }
            let arguments = graph
                .descendants(entry, "SW-SERVICE-ARG")
                .into_iter()
                .map(|argument| {
                    Ok(ContractArgument {
                        name: name(graph, argument),
                        native_type: super::catalog::native_type(graph, argument)
                            .ok_or_else(|| fail(graph, argument, "BSW_SIGNATURE_CONFLICT"))?,
                        direction: graph.text(argument, "DIRECTION").unwrap_or("").into(),
                    })
                })
                .collect::<Result<Vec<_>, Vec<PlanDiagnostic>>>()?;
            let returns = graph.children(entry, "RETURN-TYPE");
            let return_type = match returns.as_slice() {
                [] => "void".into(),
                [returns] => super::catalog::native_type(graph, *returns)
                    .ok_or_else(|| fail(graph, entry, "BSW_SIGNATURE_CONFLICT"))?,
                _ => return Err(fail(graph, entry, "BSW_SIGNATURE_CONFLICT")),
            };
            let target = BswTarget {
                mapping: path(graph, mapping),
                behavior: path(graph, bsw),
                entity: path(graph, entity),
                entity_kind: graph.elements[entity].tag.clone(),
                entry: path(graph, entry),
                reentrant,
                synchronous,
                execution_context: graph.text(entry, "EXECUTION-CONTEXT").unwrap_or("").into(),
                minimum_start_interval: minimum.into(),
                contract: SymbolContract {
                    symbol: name(graph, entry),
                    return_type,
                    arguments,
                    declaration_owner: String::new(),
                    definition_owner: String::new(),
                    consumers: vec![path(graph, runnable)],
                },
            };
            if targets.insert(path(graph, runnable), target).is_some() {
                return Err(fail(graph, row, "BSW_MAPPING_INVALID"));
            }
        }
    }
    Ok(targets)
}

fn reference_descendant(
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

pub(in crate::integration) fn zero_seconds(value: &str) -> bool {
    let mantissa = match value.split_once(['e', 'E']) {
        Some((mantissa, exponent)) if exponent.parse::<i32>().is_ok() => mantissa,
        Some(_) => return false,
        None => value,
    };
    let mantissa = mantissa
        .strip_prefix('+')
        .or_else(|| mantissa.strip_prefix('-'))
        .unwrap_or(mantissa);
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    (!whole.is_empty() || !fraction.is_empty())
        && whole
            .bytes()
            .chain(fraction.bytes())
            .all(|byte| byte == b'0')
}

fn native_type(
    graph: &Graph,
    argument: usize,
    behavior: usize,
    arrays: &mut BTreeMap<String, String>,
    types: &[super::rte_types::RteDataType],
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
        }) || graph.text(argument, "DIRECTION") != Some("OUT")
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
            .and_then(super::rte_types::integer_constant)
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

pub(in crate::integration) fn dcm_mode_definitions(
    graph: &Graph,
    context: usize,
) -> Result<Vec<DcmModeDefinition>, Vec<PlanDiagnostic>> {
    let connections = graph.of_kind("ECUC-CONTAINER-VALUE").into_iter().filter(|index| {
        graph.text(*index, "DEFINITION-REF") == Some("/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsl/DcmDslProtocol/DcmDslProtocolRow/DcmDslConnection/DcmDslMainConnection")
    });
    // The selected protocol exports one deauthenticated mode, bound by its BSW declaration.
    let declared: BTreeMap<_, _> = connections
        .map(|index| (name(graph, index), index))
        .filter(|(suffix, _)| {
            graph
                .objects
                .contains_key(&format!("/AUTOSAR_Dcm/DcmAuthenticationState_{suffix}"))
        })
        .collect();
    let connection = one(
        graph,
        context,
        declared.into_values().collect(),
        "DIAGNOSTIC_REFERENCE",
    )?;
    let suffix = name(graph, connection);
    let mut definitions = DCM_MODES.to_vec();
    definitions.push(DcmModeDefinition {
        group: Cow::Owned(format!("DcmAuthenticationState_{suffix}")),
        port: Cow::Owned(format!("AuthenticationStateModeSwitchInterface_{suffix}")),
        prototype: Cow::Borrowed("authenticationState"),
        modes: &["DCM_DEAUTHENTICATED", "DCM_AUTHENTICATED"],
    });
    Ok(definitions)
}

fn inspect_dcm_declarations(
    graph: &Graph,
    context: usize,
    definitions: &[DcmModeDefinition],
) -> Result<(), Vec<PlanDiagnostic>> {
    let dcm = graph
        .objects
        .get("/AUTOSAR_Dcm/Dcm")
        .copied()
        .ok_or_else(|| fail(graph, context, "TYPE_CONFLICT"))?;
    let provided = graph.descendants(dcm, "MODE-DECLARATION-GROUP-PROTOTYPE");
    if provided.len() != definitions.len() {
        return Err(fail(graph, dcm, "TYPE_CONFLICT"));
    }
    for definition in definitions {
        let group = graph
            .objects
            .get(&format!("/AUTOSAR_Dcm/{}", definition.group))
            .copied()
            .ok_or_else(|| fail(graph, dcm, "TYPE_CONFLICT"))?;
        let prototype = one(
            graph,
            dcm,
            provided
                .iter()
                .copied()
                .filter(|index| name(graph, *index) == definition.group)
                .collect(),
            "TYPE_CONFLICT",
        )?;
        let modes = graph.descendants(group, "MODE-DECLARATION");
        if graph.target(prototype, "TYPE-TREF") != Some(group)
            || graph.text(group, "CATEGORY") != Some("EXPLICIT_ORDER")
            || graph.text(group, "ON-TRANSITION-VALUE") != Some("255")
            || graph.target(group, "INITIAL-MODE-REF").is_none_or(|index| {
                !modes.contains(&index) || name(graph, index) != definition.modes[0]
            })
            || modes.len() != definition.modes.len()
            || !definition.modes.iter().enumerate().all(|(value, mode)| {
                modes.iter().any(|index| {
                    name(graph, *index) == *mode
                        && graph.text(*index, "VALUE") == Some(value.to_string().as_str())
                })
            })
        {
            return Err(fail(graph, group, "TYPE_CONFLICT"));
        }
    }
    Ok(())
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<CompositionContract, Vec<PlanDiagnostic>> {
    inspect_with_transport(graph, true)
}

/// SWS_Dcm_00698 / 01030: the standard service is stricter than a C signature.
fn inspect_dcm_services(
    graph: &Graph,
    component: usize,
    operations: &[Operation],
    runnables: &[Runnable],
    port_arguments: &BTreeMap<String, Vec<super::rte_types::PortDefinedArgument>>,
) -> Result<(), Vec<PlanDiagnostic>> {
    let port = one(
        graph,
        component,
        graph
            .descendants(component, "P-PORT-PROTOTYPE")
            .into_iter()
            .filter(|port| name(graph, *port) == "DCMServices")
            .collect(),
        "SERVICE_TYPE_CONFLICT",
    )?;
    let interface = referenced(
        graph,
        port,
        "PROVIDED-INTERFACE-TREF",
        "SERVICE_TYPE_CONFLICT",
    )?;
    if name(graph, interface) != "DCMServices"
        || graph.text(interface, "IS-SERVICE") != Some("true")
        || port_arguments
            .get(&path(graph, port))
            .is_some_and(|args| !args.is_empty())
    {
        return Err(fail(graph, port, "SERVICE_TYPE_CONFLICT"));
    }
    let errors: BTreeMap<_, _> = graph
        .descendants(interface, "APPLICATION-ERROR")
        .into_iter()
        .map(|error| {
            (
                name(graph, error),
                graph
                    .text(error, "ERROR-CODE")
                    .and_then(super::rte_types::integer_constant),
            )
        })
        .collect();
    if errors != BTreeMap::from([("E_OK".into(), Some(0)), ("E_NOT_OK".into(), Some(1))]) {
        return Err(fail(graph, interface, "SERVICE_TYPE_CONFLICT"));
    }
    let servers: Vec<_> = operations
        .iter()
        .filter(|op| op.port == path(graph, port))
        .collect();
    if servers.len() != 4 {
        return Err(fail(graph, interface, "SERVICE_TYPE_CONFLICT"));
    }
    for (operation, arguments) in [
        (
            "GetSecurityLevel",
            vec![("SecLevel", "Dcm_SecLevelType *", "OUT")],
        ),
        (
            "GetSesCtrlType",
            vec![("SesCtrlType", "Dcm_SesCtrlType *", "OUT")],
        ),
        ("ResetToDefaultSession", vec![]),
        ("SetActiveDiagnostic", vec![("active", "boolean", "IN")]),
    ] {
        let server = servers
            .iter()
            .find(|server| server.operation == format!("{}/{operation}", path(graph, interface)))
            .ok_or_else(|| fail(graph, interface, "SERVICE_TYPE_CONFLICT"))?;
        let source = graph.index(&format!("{}/{operation}", path(graph, interface)))?;
        let expected_errors = if operation == "SetActiveDiagnostic" {
            BTreeMap::from([("RTE_E_DCMServices_E_OK".into(), 0)])
        } else {
            BTreeMap::from([
                ("RTE_E_DCMServices_E_OK".into(), 0),
                ("RTE_E_DCMServices_E_NOT_OK".into(), 1),
            ])
        };
        if server
            .arguments
            .iter()
            .map(|arg| {
                (
                    arg.name.as_str(),
                    arg.native_type.as_str(),
                    arg.direction.as_str(),
                )
            })
            .ne(arguments)
            || server.application_errors != expected_errors
        {
            return Err(fail(graph, source, "SERVICE_TYPE_CONFLICT"));
        }
        let target = runnables
            .iter()
            .find(|runnable| runnable.path == server.runnable)
            .and_then(|runnable| runnable.bsw_target.as_ref());
        if target.is_none_or(|target| target.contract.symbol != format!("Dcm_{operation}")) {
            return Err(fail(graph, source, "BSW_MAPPING_INVALID"));
        }
    }
    Ok(())
}

pub(in crate::integration) fn inspect_ownership(
    graph: &Graph,
) -> Result<CompositionContract, Vec<PlanDiagnostic>> {
    inspect_with_transport(graph, false)
}

struct ComponentPorts {
    interfaces: BTreeMap<String, String>,
    data_ports: Vec<DataPort>,
    data_accesses: Vec<DataAccess>,
    operations: Vec<Operation>,
    diagnostic_session_port: Option<DiagnosticSessionPort>,
    diagnostic_mode_ports: Vec<DiagnosticSessionPort>,
    mode_ports: Vec<super::mode_binding::ModePort>,
}

fn inspect_component_runnables(
    graph: &Graph,
    component: usize,
    behavior: usize,
    targets: &BTreeMap<String, BswTarget>,
    common_period: &mut Option<u32>,
) -> Result<Vec<Runnable>, Vec<PlanDiagnostic>> {
    for events in graph.children(behavior, "EVENTS") {
        for event in &graph.elements[events].children {
            if !matches!(
                graph.elements[*event].tag.as_str(),
                "TIMING-EVENT" | "OPERATION-INVOKED-EVENT"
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
            .filter(|event| graph.target(*event, "START-ON-EVENT-REF") == Some(runnable))
            .collect::<Vec<_>>();
        // The existing Dcm client is invoked by BSW rather than an application event.
        if events.is_empty() && graph.elements[component].tag == "SERVICE-SW-COMPONENT-TYPE" {
            let symbol = graph.text(runnable, "SYMBOL").unwrap_or("").to_owned();
            if !super::catalog::c_identifier(&symbol) {
                return Err(fail(graph, runnable, "SYMBOL_PRODUCER_DUPLICATE"));
            }
            runnables.push(Runnable {
                path: path(graph, runnable),
                symbol,
                event: None,
                period_ms: None,
                bsw_target: targets.get(&path(graph, runnable)).cloned(),
            });
            continue;
        }
        if events.len() > 1
            && events
                .iter()
                .any(|event| graph.elements[*event].tag != "OPERATION-INVOKED-EVENT")
        {
            return Err(fail(graph, runnable, "SCHEDULE_NOT_UNIQUE"));
        }
        let event = *events
            .first()
            .ok_or_else(|| fail(graph, runnable, "SCHEDULE_NOT_UNIQUE"))?;
        let period = if graph.elements[event].tag == "TIMING-EVENT" {
            let period = graph
                .text(event, "PERIOD")
                .and_then(milliseconds)
                .ok_or_else(|| fail(graph, event, "PERIOD_UNSUPPORTED"))?;
            if graph
                .text(event, "OFFSET")
                .is_some_and(|value| !zero_seconds(value))
                || common_period.is_some_and(|value| value != period)
            {
                return Err(fail(graph, event, "PERIOD_UNSUPPORTED"));
            }
            *common_period = Some(period);
            Some(period)
        } else {
            None
        };
        let symbol = graph.text(runnable, "SYMBOL").unwrap_or("").to_owned();
        if !super::catalog::c_identifier(&symbol) {
            return Err(fail(graph, runnable, "SYMBOL_PRODUCER_DUPLICATE"));
        }
        runnables.push(Runnable {
            path: path(graph, runnable),
            symbol,
            event: Some(path(graph, event)),
            period_ms: period,
            bsw_target: targets.get(&path(graph, runnable)).cloned(),
        });
    }
    // Every event must target a runnable owned by this behavior.
    for event in graph
        .descendants(behavior, "TIMING-EVENT")
        .into_iter()
        .chain(graph.descendants(behavior, "OPERATION-INVOKED-EVENT"))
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

#[allow(clippy::too_many_arguments)]
fn inspect_sender_receiver_port(
    graph: &Graph,
    instance: usize,
    behavior: usize,
    port: usize,
    interface: usize,
    read: bool,
    runnables: &[Runnable],
    ports: &mut ComponentPorts,
) -> Result<(), Vec<PlanDiagnostic>> {
    let element = one(
        graph,
        port,
        graph.descendants(interface, "VARIABLE-DATA-PROTOTYPE"),
        "TYPE_CONFLICT",
    )?;
    let application = referenced(graph, element, "TYPE-TREF", "TYPE_MAP_MISSING")?;
    if graph.elements[application].tag != "APPLICATION-PRIMITIVE-DATA-TYPE"
        || graph.text(application, "CATEGORY") != Some("VALUE")
    {
        return Err(fail(graph, element, "TYPE_CONFLICT"));
    }
    let (implementation, mapping_set) = implementation(graph, port, behavior, application)?;
    let integer = super::component::SignalInteger::read(graph, implementation)?;
    let specification = one(
        graph,
        port,
        graph.descendants(
            port,
            if read {
                "NONQUEUED-RECEIVER-COM-SPEC"
            } else {
                "NONQUEUED-SENDER-COM-SPEC"
            },
        ),
        "TYPE_CONFLICT",
    )?;
    let initial = one(
        graph,
        specification,
        graph.descendants(specification, "VALUE"),
        "INIT_VALUE_REQUIRED",
    )?;
    let initial_value = super::rte_types::integer_constant(&graph.elements[initial].text)
        .and_then(|value| i64::try_from(value).ok())
        .filter(|value| integer.contains(*value, integer.bits))
        .ok_or_else(|| fail(graph, initial, "INIT_VALUE_REQUIRED"))?;
    if graph.target(specification, "DATA-ELEMENT-REF") != Some(element)
        || !graph.descendants(interface, "INVALID-VALUE").is_empty()
        || !graph.descendants(application, "INVALID-VALUE").is_empty()
        || !graph
            .descendants(implementation, "INVALID-VALUE")
            .is_empty()
    {
        return Err(fail(graph, specification, "TYPE_CONFLICT"));
    }
    let accesses = graph
        .descendants(behavior, "PORT-PROTOTYPE-REF")
        .into_iter()
        .filter(|reference| graph.elements[*reference].text == path(graph, port))
        .collect::<Vec<_>>();
    if accesses.is_empty() {
        return Err(fail(graph, port, "PORT_ACCESS_MISSING"));
    }
    let mut owners = BTreeSet::new();
    for access in accesses {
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
            if read { "Read" } else { "Write" },
            c_name(&name(graph, port)),
            c_name(&name(graph, element))
        ),
        runnable,
        initial_value,
        handle_never_received: read
            && matches!(
                graph.text(specification, "HANDLE-NEVER-RECEIVED"),
                Some("true" | "1")
            ),
        alive_timeout_ms: if read {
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

#[allow(clippy::too_many_arguments)]
fn inspect_client_server_port(
    graph: &Graph,
    component: usize,
    behavior: usize,
    port: usize,
    interface: usize,
    read: bool,
    runnables: &[Runnable],
    rte_types: &[super::rte_types::RteDataType],
    arrays: &mut BTreeMap<String, String>,
    ports: &mut ComponentPorts,
) -> Result<(), Vec<PlanDiagnostic>> {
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
                native_type: if !arrays.values().any(|array| array == &native) && direction != "IN"
                {
                    format!("{native} *")
                } else {
                    native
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

#[allow(clippy::too_many_arguments)]
fn inspect_mode_switch_port(
    graph: &Graph,
    component: usize,
    behavior: usize,
    port: usize,
    interface: usize,
    read: bool,
    dcm_modes: &[DcmModeDefinition],
    ports: &mut ComponentPorts,
) -> Result<(), Vec<PlanDiagnostic>> {
    let dcm_interface = !read
        && dcm_modes
            .iter()
            .any(|definition| name(graph, interface) == format!("Dcm_{}", definition.port));
    let mode = super::mode_binding::port(graph, port, interface).map_err(|issues| {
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
    port_options: &BTreeMap<String, Vec<super::rte_types::PortDefinedArgument>>,
    ports: &ComponentPorts,
) -> Result<(), Vec<PlanDiagnostic>> {
    if !ports.diagnostic_mode_ports.is_empty()
        || ports.operations.iter().any(|operation| {
            !operation.read
                && (super::short_name(&operation.interface) == "DCMServices"
                    || super::short_name(&operation.port) == "DCMServices")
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
    for access in graph.descendants(behavior, "VARIABLE-ACCESS") {
        if ports
            .data_accesses
            .iter()
            .filter(|checked| checked.path == path(graph, access))
            .count()
            != 1
        {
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

#[allow(clippy::too_many_arguments)]
fn inspect_component_instance(
    graph: &Graph,
    system: usize,
    ecu: usize,
    instance: usize,
    targets: &BTreeMap<String, BswTarget>,
    dcm_modes: &[DcmModeDefinition],
    rte_types: &[super::rte_types::RteDataType],
    types: &mut BTreeSet<usize>,
    arrays: &mut BTreeMap<String, String>,
    common_period: &mut Option<u32>,
) -> Result<Component, Vec<PlanDiagnostic>> {
    let component = referenced(graph, instance, "TYPE-TREF", "MULTIPLE_INSTANCES")?;
    if !matches!(
        graph.elements[component].tag.as_str(),
        "APPLICATION-SW-COMPONENT-TYPE" | "SERVICE-SW-COMPONENT-TYPE"
    ) || !types.insert(component)
    {
        return Err(fail(graph, instance, "MULTIPLE_INSTANCES"));
    }
    let behavior = one(
        graph,
        component,
        graph.descendants(component, "SWC-INTERNAL-BEHAVIOR"),
        "TYPE_CONFLICT",
    )?;
    if !matches!(
        graph.text(behavior, "SUPPORTS-MULTIPLE-INSTANTIATION"),
        Some("false" | "0")
    ) {
        return Err(fail(graph, behavior, "MULTIPLE_INSTANCES"));
    }
    for tag in [
        "QUEUED-RECEIVER-COM-SPEC",
        "QUEUED-SENDER-COM-SPEC",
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
                super::schedule::definition_is(graph, *index, "RteSwComponentInstance")
                    && super::schedule::value(
                        graph,
                        *index,
                        "RteSoftwareComponentInstanceRef",
                        true,
                    ) == Some(graph.elements[instance].object.as_str())
            })
            .collect(),
        "INSTANCE_MAPPING",
    )?;
    let runnables =
        inspect_component_runnables(graph, component, behavior, targets, common_period)?;
    let port_options = super::rte_types::port_arguments(graph, behavior, component, rte_types)?;
    let mut ports = ComponentPorts {
        interfaces: BTreeMap::new(),
        data_ports: Vec::new(),
        data_accesses: Vec::new(),
        operations: Vec::new(),
        diagnostic_session_port: None,
        diagnostic_mode_ports: Vec::new(),
        mode_ports: Vec::new(),
    };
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
        ports
            .interfaces
            .insert(path(graph, port), path(graph, interface));
        match graph.elements[interface].tag.as_str() {
            "SENDER-RECEIVER-INTERFACE" => inspect_sender_receiver_port(
                graph, instance, behavior, port, interface, read, &runnables, &mut ports,
            )?,
            "CLIENT-SERVER-INTERFACE" => inspect_client_server_port(
                graph, component, behavior, port, interface, read, &runnables, rte_types, arrays,
                &mut ports,
            )?,
            "MODE-SWITCH-INTERFACE" => inspect_mode_switch_port(
                graph, component, behavior, port, interface, read, dcm_modes, &mut ports,
            )?,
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
    Ok(Component {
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

fn validate_ecu_and_rte_mappings(
    graph: &Graph,
    system: usize,
    ecu: usize,
    root: usize,
    components: &[Component],
) -> Result<(), Vec<PlanDiagnostic>> {
    for rte_instance in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| super::schedule::definition_is(graph, *index, "RteSwComponentInstance"))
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
                            && components
                                .iter()
                                .any(|component| component.instance == path(graph, instance))
                    })
            {
                return Err(fail(graph, iref, "ECU_MAPPING"));
            }
        }
    }
    Ok(())
}

fn inspect_assembly_connectors(
    graph: &Graph,
    composition: usize,
    components: &[Component],
) -> Result<(Vec<Connection>, Vec<Connection>), Vec<PlanDiagnostic>> {
    let mut connections = Vec::new();
    let mut mode_connections = Vec::new();
    let mut receivers = BTreeSet::new();
    for connector in graph.descendants(composition, "ASSEMBLY-SW-CONNECTOR") {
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
        let p_instance = referenced(
            graph,
            provider,
            "CONTEXT-COMPONENT-REF",
            "CONNECTOR_OWNERSHIP",
        )?;
        let r_instance = referenced(
            graph,
            requester,
            "CONTEXT-COMPONENT-REF",
            "CONNECTOR_OWNERSHIP",
        )?;
        let p_port = referenced(graph, provider, "TARGET-P-PORT-REF", "CONNECTOR_DIRECTION")?;
        let r_port = referenced(graph, requester, "TARGET-R-PORT-REF", "CONNECTOR_DIRECTION")?;
        let p_component = components
            .iter()
            .find(|component| component.instance == path(graph, p_instance))
            .ok_or_else(|| fail(graph, provider, "CONNECTOR_OWNERSHIP"))?;
        let r_component = components
            .iter()
            .find(|component| component.instance == path(graph, r_instance))
            .ok_or_else(|| fail(graph, requester, "CONNECTOR_OWNERSHIP"))?;
        if !graph.within(p_port, graph.index(&p_component.component)?)
            || !graph.within(r_port, graph.index(&r_component.component)?)
            || graph.elements[p_port].tag != "P-PORT-PROTOTYPE"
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

#[allow(clippy::too_many_arguments)]
fn inspect_network_endpoints(
    graph: &Graph,
    system: usize,
    ecu: usize,
    root: usize,
    composition: usize,
    generation: &super::rte_configuration::RteGenerationContract,
    components: &[Component],
    connections: &[Connection],
    common_period: Option<u32>,
    include_transport: bool,
) -> Result<Vec<NetworkEndpoint>, Vec<PlanDiagnostic>> {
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
            if mappings.len() > 1 || (!mappings.is_empty() && local) {
                return Err(fail(graph, graph.index(&port.path)?, "ENDPOINT_BINDING"));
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
                if port.read {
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
                if port.read {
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
            let signals = super::signals::inspect_ports(
                graph,
                &network_ports,
                &component.instance,
                common_period.ok_or_else(|| fail(graph, composition, "SCHEDULE_NOT_UNIQUE"))?,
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
    for mapping in graph.descendants(system, "SENDER-RECEIVER-TO-SIGNAL-MAPPING") {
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
    let selected_channels = super::component::selected_channels(graph, ecu);
    for endpoint in &network_endpoints {
        let entry = graph.index(&endpoint.channel)?;
        if !selected_channels.contains(&entry) {
            return Err(fail(graph, entry, "SIGNAL_MAPPING"));
        }
    }
    Ok(network_endpoints)
}

fn check_synchronous_call_cycles(
    graph: &Graph,
    components: &[Component],
    connections: &[Connection],
) -> Result<(), Vec<PlanDiagnostic>> {
    // Traverse actual runnable call edges, including every synchronous call point.
    let mut calls: BTreeMap<String, Vec<String>> = BTreeMap::new();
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
                .entry(caller.clone())
                .or_default()
                .push(server.runnable.clone());
        }
    }
    for origin in calls.keys() {
        let mut pending = vec![origin.as_str()];
        let mut visited = BTreeSet::new();
        while let Some(runnable) = pending.pop() {
            if !visited.insert(runnable) {
                continue;
            }
            for target in calls.get(runnable).into_iter().flatten() {
                if target == origin {
                    return Err(fail(graph, graph.index(origin)?, "SERVICE_RECURSION"));
                }
                pending.push(target);
            }
        }
    }
    Ok(())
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
    if graph.elements[composition].tag != "COMPOSITION-SW-COMPONENT-TYPE"
        || !graph
            .descendants(composition, "DELEGATION-SW-CONNECTOR")
            .is_empty()
    {
        return Err(fail(graph, composition, "NESTED_COMPOSITION_UNSUPPORTED"));
    }
    // N >= 1: service components alone own no periodic schedule. Unresolved
    // types are left to the per-instance reference diagnostics below.
    if !graph
        .descendants(composition, "SW-COMPONENT-PROTOTYPE")
        .into_iter()
        .any(|instance| {
            graph.target(instance, "TYPE-TREF").is_none_or(|component| {
                graph.elements[component].tag == "APPLICATION-SW-COMPONENT-TYPE"
            })
        })
    {
        return Err(fail(graph, composition, "APPLICATION_COMPONENT_MISSING"));
    }
    let mut components = Vec::new();
    let mut types = BTreeSet::new();
    let rte_types = super::rte_types::inspect(graph)?;
    let mut arrays = BTreeMap::new();
    let mut common_period = None;
    for instance in graph.descendants(composition, "SW-COMPONENT-PROTOTYPE") {
        components.push(inspect_component_instance(
            graph,
            system,
            ecu,
            instance,
            &targets,
            &dcm_modes,
            &rte_types,
            &mut types,
            &mut arrays,
            &mut common_period,
        )?);
    }
    validate_ecu_and_rte_mappings(graph, system, ecu, root, &components)?;
    let (connections, mode_connections) =
        inspect_assembly_connectors(graph, composition, &components)?;
    let network_endpoints = inspect_network_endpoints(
        graph,
        system,
        ecu,
        root,
        composition,
        &generation,
        &components,
        &connections,
        common_period,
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

pub(in crate::integration) fn data_symbol(component: &Component, port: &DataPort) -> String {
    format!(
        "Rte_{}_{}_{}_{}",
        if port.read { "Read" } else { "Write" },
        c_name(super::short_name(&component.component)),
        c_name(&port.name),
        c_name(&port.element_name),
    )
}

// These are the actual delivered OS/target and locked FreeRTOS symbol families.
// Source component names cannot claim a producer in those existing namespaces.
fn runtime_namespace(name: &str) -> bool {
    [
        // Generated OS counter service producers (os_service.rs):
        // OsService_<Counter>_<Operation> and its Rte_Call_OsService_ port API.
        "OsService_",
        "Rte_Call_OsService_",
        "Os_",
        "OS_",
        "Ecu_",
        "Arti_",
        "ARTI_",
        "E_OS_",
        "OSMEMORY_",
        "OSServiceId_",
        "OSError_",
        "eTask",
        "pcQueue",
        "pcTask",
        "pcTimer",
        "pvPort",
        "pvTask",
        "pvTimer",
        "pxPort",
        "ucQueue",
        "ucStreamBuffer",
        "ulPort",
        "ulTask",
        "uxEventGroup",
        "uxList",
        "uxQueue",
        "uxStreamBuffer",
        "uxTask",
        "uxTimer",
        "vEventGroup",
        "vList",
        "vMessageBuffer",
        "vPort",
        "vQueue",
        "vStreamBuffer",
        "vTask",
        "vTimer",
        "xEventGroup",
        "xMessageBuffer",
        "xPort",
        "xQueue",
        "xStreamBuffer",
        "xTask",
        "xTimer",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
}

// These actual generated runtime scopes have fixed MemMap producer ownership.
// Component and partition scopes must not merge with their sections or prefixes.
pub(in crate::integration) fn reserved_memory_scope(name: &str) -> bool {
    matches!(
        name,
        "Rte"
            | "Os"
            | "Det"
            | "Ecu"
            | "Can"
            | "CanIf"
            | "CanTp"
            | "Com"
            | "Dcm"
            | "PduR"
            | "LSduR"
            | "ComM"
            | "BswM"
            | "Ecu_HostBusSM"
    )
}

fn seed_reserved_namespace(
    graph: &Graph,
    plan: &CompositionContract,
) -> Result<(BTreeSet<String>, BTreeSet<String>), Vec<PlanDiagnostic>> {
    // Public version assets introduce filenames, guards and macros into the
    // application namespace. Read the real producers rather than duplicate them.
    let mut version_names = BTreeSet::new();
    let mut version_files = BTreeSet::new();
    for asset in crate::resources::AssetInventory::embedded().entries() {
        let filename = super::short_name(asset.relative_path);
        if !filename.ends_with("_Version.h")
            && !matches!(filename, "Std_Types.h" | "Platform_Types.h")
        {
            continue;
        }
        version_files.insert(format!("include/{filename}").to_uppercase());
        for line in super::outputs::trusted_text(asset.relative_path)?.lines() {
            if let Some(definition) = line.strip_prefix("#define ")
                && let Some(name) = definition.split_whitespace().next()
            {
                version_names.insert(name.to_owned());
            }
        }
    }
    let mut filenames = BTreeSet::from([
        "INCLUDE/RTE.H".to_owned(),
        "INCLUDE/RTE_TYPE.H".to_owned(),
        "INCLUDE/RTE_DATAHANDLETYPE.H".to_owned(),
        "INCLUDE/RTE_CFG.H".to_owned(),
        "INCLUDE/RTE_COM.H".to_owned(),
        "INCLUDE/RTE_MAIN.H".to_owned(),
        "INCLUDE/RTE_MEMMAP.H".to_owned(),
        "INCLUDE/RTE_DCM_TYPE.H".to_owned(),
        "INCLUDE/RTE_COMM_TYPE.H".to_owned(),
        "INCLUDE/STD_TYPES.H".to_owned(),
    ]);
    let mut names: BTreeSet<String> = "RTE_H RTE_TYPE_H RTE_COM_H Rte_COMCbk Rte_COMCbkRxTOut CbkHandleIdType STD_TYPES_H NULL_PTR uint8 uint16 uint32 uint64 sint8 sint16 sint32 sint64 EcuStatus boolean Std_ReturnType Std_VersionInfoType TRUE FALSE E_OK E_NOT_OK RTE_E_COM_STOPPED RTE_E_NEVER_RECEIVED RTE_E_MAX_AGE_EXCEEDED intptr_t uintptr_t intmax_t uintmax_t INTMAX_MIN INTMAX_MAX UINTMAX_MAX INTPTR_MIN INTPTR_MAX UINTPTR_MAX PTRDIFF_MIN PTRDIFF_MAX SIZE_MAX SIG_ATOMIC_MIN SIG_ATOMIC_MAX WCHAR_MIN WCHAR_MAX WINT_MIN WINT_MAX INTMAX_C UINTMAX_C".split_whitespace().map(str::to_owned).collect();
    names.extend("float32 float64 VoidPtr ConstVoidPtr sint8_least sint16_least sint32_least uint8_least uint16_least uint32_least PLATFORM_TYPES_H CPU_TYPE_8 CPU_TYPE_16 CPU_TYPE_32 CPU_TYPE_64 CPU_TYPE MSB_FIRST LSB_FIRST CPU_BIT_ORDER HIGH_BYTE_FIRST LOW_BYTE_FIRST CPU_BYTE_ORDER PLATFORM_AR_RELEASE_MAJOR_VERSION PLATFORM_AR_RELEASE_MINOR_VERSION PLATFORM_AR_RELEASE_REVISION_VERSION STD_TYPES_AR_RELEASE_MAJOR_VERSION STD_TYPES_AR_RELEASE_MINOR_VERSION STD_TYPES_AR_RELEASE_REVISION_VERSION COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION COMSTACKTYPE_AR_RELEASE_MINOR_VERSION COMSTACKTYPE_AR_RELEASE_REVISION_VERSION".split_whitespace().map(str::to_owned));
    names.extend("DCM_INITIAL DCM_PENDING DCM_CANCEL DCM_FORCE_RCRRP_OK DCM_RES_POS_OK DCM_RES_POS_NOT_OK DCM_RES_NEG_OK DCM_RES_NEG_NOT_OK DCM_OBD_ON_CAN DCM_OBD_ON_FLEXRAY DCM_OBD_ON_IP DCM_UDS_ON_CAN DCM_UDS_ON_FLEXRAY DCM_UDS_ON_IP DCM_ROE_ON_CAN DCM_ROE_ON_FLEXRAY DCM_ROE_ON_IP DCM_PERIODICTRANS_ON_CAN DCM_PERIODICTRANS_ON_FLEXRAY DCM_PERIODICTRANS_ON_IP DCM_NO_ACTIVE_PROTOCOL DCM_UDS_ON_LIN DCM_SUPPLIER_1 DCM_SUPPLIER_2 DCM_SUPPLIER_3 DCM_SUPPLIER_4 DCM_SUPPLIER_5 DCM_SUPPLIER_6 DCM_SUPPLIER_7 DCM_SUPPLIER_8 DCM_SUPPLIER_9 DCM_SUPPLIER_10 DCM_SUPPLIER_11 DCM_SUPPLIER_12 DCM_SUPPLIER_13 DCM_SUPPLIER_14 DCM_SUPPLIER_15 DCM_POS_RESP DCM_E_GENERALREJECT DCM_E_SERVICENOTSUPPORTED DCM_E_SUBFUNCTIONNOTSUPPORTED DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT DCM_E_RESPONSETOOLONG DCM_E_BUSYREPEATREQUEST DCM_E_CONDITIONSNOTCORRECT DCM_E_REQUESTSEQUENCEERROR DCM_E_NORESPONSEFROMSUBNETCOMPONENT DCM_E_FAILUREPREVENTSEXECUTIONOFREQUESTEDACTION DCM_E_REQUESTOUTOFRANGE DCM_E_SECURITYACCESSDENIED DCM_E_INVALIDKEY DCM_E_EXCEEDNUMBEROFATTEMPTS DCM_E_REQUIREDTIMEDELAYNOTEXPIRED DCM_E_UPLOADDOWNLOADNOTACCEPTED DCM_E_TRANSFERDATASUSPENDED DCM_E_GENERALPROGRAMMINGFAILURE DCM_E_WRONGBLOCKSEQUENCECOUNTER DCM_E_SUBFUNCTIONNOTSUPPORTEDINACTIVESESSION DCM_E_SERVICENOTSUPPORTEDINACTIVESESSION DCM_E_RPMTOOHIGH DCM_E_RPMTOOLOW DCM_E_ENGINEISRUNNING DCM_E_ENGINEISNOTRUNNING DCM_E_ENGINERUNTIMETOOLOW DCM_E_TEMPERATURETOOHIGH DCM_E_TEMPERATURETOOLOW DCM_E_VEHICLESPEEDTOOHIGH DCM_E_VEHICLESPEEDTOOLOW DCM_E_THROTTLE_PEDALTOOHIGH DCM_E_THROTTLE_PEDALTOOLOW DCM_E_TRANSMISSIONRANGENOTINNEUTRAL DCM_E_TRANSMISSIONRANGENOTINGEAR DCM_E_BRAKESWITCH_NOTCLOSED DCM_E_SHIFTERLEVERNOTINPARK DCM_E_TORQUECONVERTERCLUTCHLOCKED DCM_E_VOLTAGETOOHIGH DCM_E_VOLTAGETOOLOW DCM_E_VMSCNC_0 DCM_E_VMSCNC_1 DCM_E_VMSCNC_2 DCM_E_VMSCNC_3 DCM_E_VMSCNC_4 DCM_E_VMSCNC_5 DCM_E_VMSCNC_6 DCM_E_VMSCNC_7 DCM_E_VMSCNC_8 DCM_E_VMSCNC_9 DCM_E_VMSCNC_A DCM_E_VMSCNC_B DCM_E_VMSCNC_C DCM_E_VMSCNC_D DCM_E_VMSCNC_E DCM_SEC_LEV_LOCKED DCM_DEFAULT_SESSION DCM_PROGRAMMING_SESSION DCM_EXTENDED_DIAGNOSTIC_SESSION DCM_SAFETY_SYSTEM_DIAGNOSTIC_SESSION".split_whitespace().map(str::to_owned));
    names.extend("Dcm_OpStatusType Dcm_ConfirmationStatusType Dcm_ProtocolType Dcm_NegativeResponseCodeType Dcm_ConfigType Dcm_ConnectionConfigType Dcm_MsgItemType Dcm_MsgType Dcm_MsgLenType Dcm_MsgAddInfoType Dcm_IdContextType Dcm_MsgContextType Dcm_ReadDidType Ecu_DcmAuthenticationModeType".split_whitespace().map(str::to_owned));
    names.extend("RTE_CORE RTE_MAIN_H RTE_CFG_H RTE_E_OK RTE_E_LIMIT Rte_Start Rte_Stop SchM_ConfigType SchM_Init SchM_Start SchM_StartTiming SchM_Deinit RTE_CODE SCHM_LIFECYCLE_UNALLOCATED SCHM_LIFECYCLE_INITIALIZED SCHM_LIFECYCLE_STARTED SCHM_LIFECYCLE_TIMING SCHM_LIFECYCLE_RETIRED schm_lifecycle RTE_E_UNCONNECTED rte_lifecycle RTE_LIFECYCLE_UNALLOCATED RTE_LIFECYCLE_STARTED RTE_LIFECYCLE_STOPPED SchM_Switch_Dcm_DcmDiagnosticSessionControl SchM_Mode_Dcm_DcmDiagnosticSessionControl Dcm_SecLevelType Dcm_SesCtrlType Rte_ModeType_DcmDiagnosticSessionControl Dcm_GetSecurityLevel Dcm_GetSesCtrlType Dcm_ResetToDefaultSession Can_HostTransmitToken Can_HostCompleteTransmit CanIf_GetControllerRxErrorCounter CanIf_GetControllerTxErrorCounter CanTp_CancelReceive CanTp_CancelTransmit Com_TriggerIPDUSend ComM_GetInhibitionStatus ComM_SetECUGroupClassification ComM_GetCurrentPNCComMode ComM_EcuM_WakeUpIndication".split_whitespace().map(str::to_owned));
    names.extend("COM_UINT8 COM_UINT16 COM_UINT32 COM_SINT8 COM_SINT16 COM_SINT32 Com_IntegerType Com_SignalConfigType COM_SIGNAL_CAPACITY COM_PDU_CAPACITY COM_PAYLOAD_CAPACITY CANIF_TX_CAPACITY".split_whitespace().map(str::to_owned));
    names.extend("ECU_COM_REJECTION_H ECU_COM_REJECTION_CAPACITY Ecu_ComRecordRejection Ecu_ComDrainRejections Com_TxRejectionType COM_H COMSTACK_TYPES_H COMSTACK_CFG_H ECU_TARGET_H ECU_HOST_BATCH_H ECU_STATUS_H AUTOSAR_OS_TARGET_H AUTOSAR_OS_H AUTOSAR_OS_TIME_H STD_HIGH STD_LOW STD_ACTIVE STD_IDLE STD_ON STD_OFF COM_SERVICE_NOT_AVAILABLE COM_BUSY COM_UNINIT COM_INIT ECU_TARGET_UNPREPARED ECU_TARGET_INITIALIZING ECU_TARGET_READY ECU_TARGET_FAILED ECU_TARGET_CLOSED ECU_TARGET_OUTPUT_CAPACITY ECU_BATCH_CAPACITY ECU_BATCH_MAX_SPAN ECU_BATCH_LINE_CAPACITY ECU_BATCH_WATCHDOG_MS ECU_BATCH_BEGIN ECU_BATCH_RX ECU_BATCH_COMMIT RTE_MEMMAP_ACTIVE Ecu_TargetIsOwner Ecu_TargetCheckLifecycleContext Com_SendSignal Com_ReceiveSignal PduIdType PduLengthType PduInfoType BufReq_ReturnType TpDataStateType RetryInfoType NetworkHandleType Com_StatusType Com_SignalIdType Com_IpduGroupIdType Com_PduConfigType Com_NotificationType Com_TransmitType Com_ConfigType OS_MAX_TASKS OS_MAX_PRIORITY OS_MAX_ACTIVATIONS OS_BASIC_TASK OS_EXTENDED_TASK OS_MAX_RESOURCES OS_MAX_INTERNAL_RESOURCES OS_MAX_INTERRUPTS OS_MAX_ISR_PRIORITY OS_SCHEDULE_FULL OS_SCHEDULE_NON".split_whitespace().map(str::to_owned));
    for index in 0..plan
        .components
        .iter()
        .map(|component| component.data_ports.iter().filter(|port| port.read).count())
        .sum::<usize>()
    {
        for suffix in ["", "_received", "_expired"] {
            names.insert(format!("rte_value_{index}{suffix}"));
        }
    }
    names.extend("StatusType TaskType TaskRefType TaskStateType TaskStateRefType AppModeType OSDEFAULTAPPMODE DONOTCARE TotalNumberOfCores ResourceType EventMaskType EventMaskRefType CounterType TimeInMicrosecondsType AlarmType ApplicationType INVALID_OSAPPLICATION ApplicationStateType ApplicationStateRefType APPLICATION_ACCESSIBLE APPLICATION_TERMINATED TrustedFunctionIndexType TrustedFunctionParameterRefType AccessType OSMEMORY_IS_READABLE OSMEMORY_IS_WRITEABLE OSMEMORY_IS_EXECUTABLE OSMEMORY_IS_STACKSPACE ObjectAccessType ACCESS NO_ACCESS ObjectTypeType OBJECT_TASK OBJECT_ISR OBJECT_ALARM OBJECT_RESOURCE OBJECT_COUNTER OBJECT_SCHEDULETABLE MemoryStartAddressType MemorySizeType ISRType INVALID_ISR INVALID_TASK ProtectionReturnType PRO_IGNORE PRO_TERMINATETASKISR PRO_TERMINATEAPPL PRO_SHUTDOWN PRO_PREVENT_ARRIVAL_RATE RestartType PhysicalTimeType CoreIdType SpinlockIdType INVALID_SPINLOCK TryToGetSpinlockType TRYTOGETSPINLOCK_NOSUCCESS TRYTOGETSPINLOCK_SUCCESS IdleModeType IDLE_NO_HALT AreaIdType OSServiceIdType ScheduleTableType ScheduleTableStatusType ScheduleTableStatusRefType SCHEDULETABLE_STOPPED SCHEDULETABLE_NEXT SCHEDULETABLE_WAITING SCHEDULETABLE_RUNNING SCHEDULETABLE_RUNNING_AND_SYNCHRONOUS TickType TickRefType AlarmBaseType AlarmBaseRefType RES_SCHEDULER RUNNING WAITING READY SUSPENDED".split_whitespace().map(str::to_owned));
    names.extend("ActivateTask CancelAlarm ChainTask ClearEvent ClearPendingInterrupt ControlIdle DisableAllInterrupts DisableInterruptSource EnableAllInterrupts EnableInterruptSource GetActiveApplicationMode GetAlarm GetAlarmBase GetCoreID GetCounterValue GetElapsedValue GetEvent GetISRID GetResource GetScheduleTableStatus GetTaskID GetTaskState IncrementCounter NextScheduleTable ReleaseResource ResumeAllInterrupts ResumeOSInterrupts Schedule SetAbsAlarm SetRelAlarm SetEvent ShutdownHook ShutdownOS StartOS StartScheduleTableAbs StartScheduleTableRel StartupHook StopScheduleTable SuspendAllInterrupts SuspendOSInterrupts TerminateTask WaitEvent isOsStarted ErrorHook PostTaskHook PreTaskHook".split_whitespace().map(str::to_owned));
    names.extend("main abort exit _Exit malloc calloc realloc free memcpy memmove memset memcmp memchr strlen strcpy strncpy strcat strncat strcmp strncmp strchr strrchr strspn strcspn strpbrk strstr strtok strcoll strxfrm strerror printf fprintf sprintf snprintf vprintf vfprintf vsprintf vsnprintf scanf fscanf sscanf getchar putchar puts fputs fgets fopen fclose freopen fread fwrite fflush feof ferror clearerr fseek ftell rewind fgetpos fsetpos remove rename tmpfile tmpnam setbuf setvbuf ungetc fgetc getc fputc putc perror atoi atol atoll atof strtol strtoul strtoll strtoull strtod strtof strtold rand srand getenv system bsearch qsort abs labs llabs div ldiv lldiv mblen mbtowc wctomb mbstowcs wcstombs signal raise setjmp longjmp assert atexit clock time difftime mktime asctime ctime gmtime localtime strftime size_t ptrdiff_t wchar_t FILE fpos_t tm jmp_buf va_list sig_atomic_t clock_t time_t div_t ldiv_t lldiv_t".split_whitespace().map(str::to_owned));
    for width in [8, 16, 32, 64] {
        for signedness in ["int", "uint"] {
            for size in ["", "_least", "_fast"] {
                names.insert(format!("{signedness}{size}{width}_t"));
            }
        }
        for prefix in [
            "INT",
            "UINT",
            "INT_LEAST",
            "UINT_LEAST",
            "INT_FAST",
            "UINT_FAST",
        ] {
            names.insert(format!("{prefix}{width}_MAX"));
            names.insert(format!("{prefix}{width}_MIN"));
        }
        names.insert(format!("INT{width}_C"));
        names.insert(format!("UINT{width}_C"));
    }
    for module in ["COM", "OS"] {
        for field in ["MAJOR", "MINOR", "REVISION"] {
            names.insert(format!("{module}_AR_RELEASE_{field}_VERSION"));
        }
    }
    names.insert("LSDUR_VERSION_INFO_API".to_owned());
    for module in ["CANIF", "PDUR", "LSDUR"] {
        names.insert(format!("{module}_CFG_H"));
    }
    filenames.extend(version_files);
    names.extend(version_names);
    let routed_sources: BTreeSet<_> = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| super::schedule::definition_is(graph, *index, "PduRRoutingPath"))
        .filter_map(|index| super::schedule::value(graph, index, "PduRSrcPduRRef", true))
        .collect();
    for container in graph.of_kind("ECUC-CONTAINER-VALUE") {
        let Some(definition) = graph.text(container, "DEFINITION-REF") else {
            continue;
        };
        if !super::symbolic_names::configured_kind(definition) {
            continue;
        }
        let module = definition.split('/').nth(3).unwrap_or("");
        let kind = super::short_name(definition);
        names.insert(format!("{}_CFG_H", module.to_uppercase()));
        let path = &graph.elements[container].object;
        // SWS_Com_00402 applies to the source short name before adding ComConf_.
        if module == "Com" && super::contracts::reserved_identifier(super::short_name(path)) {
            return Err(fail(graph, container, "CONTRACT_NAME_COLLISION"));
        }
        let mut generated = vec![super::symbolic_names::name(module, kind, path)];
        if kind == "PduRSrcPdu" && routed_sources.contains(path.as_str()) {
            generated.push(super::symbolic_names::name(
                "LSduR",
                "LSduRPathSourcePdu",
                path,
            ));
        }
        for symbol in generated {
            if !names.insert(symbol) {
                return Err(fail(graph, container, "CONTRACT_NAME_COLLISION"));
            }
        }
    }
    for component in &plan.components {
        let type_name = component
            .header
            .trim_start_matches("include/Rte_")
            .trim_end_matches(".h");
        names.insert(format!("{type_name}_MEMMAP_ACTIVE"));
        for segment in ["CODE", "VAR_CLEARED_UNSPECIFIED"] {
            for suffix in ["", "_ACTIVE"] {
                names.insert(format!("{type_name}_{segment}{suffix}"));
            }
            for direction in ["START", "STOP"] {
                names.insert(format!("{type_name}_{direction}_SEC_{segment}"));
            }
        }
        for segment in [
            "CODE",
            "VAR_CLEARED_UNSPECIFIED",
            "VAR_INIT_UNSPECIFIED",
            "CONST_UNSPECIFIED",
        ] {
            names.insert(format!("RTE_{type_name}_{segment}"));
            names.insert(format!("RTE_{type_name}_{segment}_ACTIVE"));
            for direction in ["START", "STOP"] {
                names.insert(format!("RTE_{type_name}_{direction}_SEC_{segment}"));
            }
        }
    }
    names.extend(
        super::rte_types::STATUSES
            .iter()
            .map(|(name, _)| (*name).to_owned()),
    );
    names.extend(
        [
            "RTE_APPLICATION_HEADER_FILE",
            "RTE_DATA_HANDLE_TYPE_H",
            "SCHM_CAN_TYPE_H",
            "SCHM_CANIF_TYPE_H",
            "SCHM_CANTP_TYPE_H",
            "SCHM_COM_TYPE_H",
            "SCHM_COMM_TYPE_H",
            "SCHM_BSWM_TYPE_H",
            "SCHM_DCM_TYPE_H",
            "SCHM_DET_TYPE_H",
            "SCHM_PDUR_TYPE_H",
            "SCHM_LSDUR_TYPE_H",
            "Rte_Instance",
            "Rte_IsInfrastructureError",
            "Rte_HasOverlayedError",
            "Rte_ApplicationError",
        ]
        .into_iter()
        .map(str::to_owned),
    );
    for component in &plan.components {
        let scope = super::short_name(&component.component);
        for prefix in ["Rte_CDS", "Rte_Instance", "Rte_Inst"] {
            names.insert(format!("{prefix}_{scope}"));
        }
        names.insert(format!("RTE_{scope}_TYPE_H"));
        for runnable in &component.runnables {
            names.insert(format!(
                "RTE_RUNNABLE_{}",
                super::short_name(&runnable.path)
            ));
        }
        for port in &component.data_ports {
            names.insert(format!("Rte_InitValue_{}_{}", port.name, port.element_name));
        }
    }
    names.extend(
        [
            "ComM_UserModeType",
            "ComM_UserModeConfigType",
            "comm_user_modes",
            "comm_channel_config",
            "bswm_comm_channels",
            "bus_channels",
            "Ecu_HostBusSM_ChannelConfigType",
            "ComM_ChannelConfigType",
        ]
        .into_iter()
        .map(str::to_owned),
    );
    for user in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| super::schedule::definition_is(graph, *index, "ComMUser"))
    {
        names.insert(super::comm_service::callback_name(
            &graph.elements[user].object,
        ));
        if let Some(handle) = super::schedule::value(graph, user, "ComMUserIdentifier", false)
            .and_then(|value| value.parse().ok())
        {
            names.insert(super::comm_service::channels_name(handle));
        }
    }
    Ok((filenames, names))
}

fn register_plan_and_component_symbols(
    graph: &Graph,
    plan: &CompositionContract,
    filenames: &mut BTreeSet<String>,
    names: &mut BTreeSet<String>,
) -> Result<(), Vec<PlanDiagnostic>> {
    for datatype in plan.types.iter().filter(|datatype| {
        datatype.array_length.is_some() || datatype.symbol != datatype.native_type
    }) {
        if c_name(&datatype.symbol) != datatype.symbol
            || super::contracts::reserved_identifier(&datatype.symbol)
            || runtime_namespace(&datatype.symbol)
            || !names.insert(datatype.symbol.clone())
        {
            return Err(fail(
                graph,
                graph.index(&datatype.path)?,
                "CONTRACT_NAME_COLLISION",
            ));
        }
    }
    let mut mode_groups = BTreeSet::new();
    for machine in &plan.mode_machines {
        if !super::mode_binding::fixed_dcm(machine) {
            for name in [
                &machine.switch_symbol,
                &machine.mode_symbol,
                &machine.variable,
            ] {
                if !names.insert(name.clone()) {
                    return Err(fail(
                        graph,
                        graph.index(&machine.publisher.port)?,
                        "CONTRACT_NAME_COLLISION",
                    ));
                }
            }
            if mode_groups.insert(&machine.group) {
                for name in std::iter::once(machine.native_type()).chain(machine.values.iter().map(
                    |(mode, _)| format!("RTE_MODE_{}_{mode}", super::short_name(&machine.group)),
                )) {
                    if !names.insert(name) {
                        return Err(fail(
                            graph,
                            graph.index(&machine.group)?,
                            "CONTRACT_NAME_COLLISION",
                        ));
                    }
                }
            }
        }
    }
    let mut errors = BTreeMap::new();
    for operation in plan
        .components
        .iter()
        .flat_map(|component| &component.operations)
    {
        for (symbol, code) in &operation.application_errors {
            if errors
                .insert(symbol, *code)
                .is_some_and(|previous| previous != *code)
            {
                return Err(fail(
                    graph,
                    graph.index(&operation.operation)?,
                    "CONTRACT_NAME_COLLISION",
                ));
            }
        }
    }
    for error in errors.into_keys() {
        if !names.insert(error.clone()) {
            return Err(fail(
                graph,
                graph.index(&plan.composition)?,
                "CONTRACT_NAME_COLLISION",
            ));
        }
    }
    for data in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| {
            graph.text(*index, "DEFINITION-REF")
                == Some("/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData")
        })
    {
        for alias in dcm_data_type_names(&graph.elements[data].object) {
            if !plan.array_types.values().any(|native| native == &alias) && !names.insert(alias) {
                return Err(fail(graph, data, "CONTRACT_NAME_COLLISION"));
            }
        }
    }
    for component in &plan.components {
        let index = graph.index(&component.component)?;
        let type_name = component
            .header
            .trim_start_matches("include/Rte_")
            .trim_end_matches(".h");
        let guard = format!("RTE_{}_H", type_name.to_uppercase());
        if super::contracts::reserved_identifier(type_name)
            || reserved_memory_scope(type_name)
            || !filenames.insert(component.header.to_uppercase())
            || !filenames.insert(format!("INCLUDE/RTE_{}_TYPE.H", type_name.to_uppercase()))
            || !filenames.insert(format!("INCLUDE/{}_MEMMAP.H", type_name.to_uppercase()))
            || !names.insert(guard.clone())
        {
            return Err(fail(graph, index, "CONTRACT_NAME_COLLISION"));
        }
        let mut aliases = BTreeSet::new();
        for port in &component.data_ports {
            if !aliases.insert(port.api_symbol.clone())
                || !names.insert(data_symbol(component, port))
            {
                return Err(fail(graph, index, "SYMBOL_NORMALIZATION_COLLISION"));
            }
        }
        for operation in component
            .operations
            .iter()
            .filter(|operation| operation.read)
        {
            if !aliases.insert(operation.api_symbol.clone())
                || !names.insert(operation.implementation_symbol.clone())
            {
                return Err(fail(graph, index, "SYMBOL_NORMALIZATION_COLLISION"));
            }
        }
        let mut mode_symbols = BTreeSet::new();
        for api in plan
            .mode_machines
            .iter()
            .flat_map(|machine| &machine.apis)
            .filter(|api| {
                component
                    .mode_ports
                    .iter()
                    .any(|port| port.port == api.port)
            })
        {
            if mode_symbols.insert(&api.symbol)
                && (!aliases.insert(api.alias.clone()) || !names.insert(api.symbol.clone()))
            {
                return Err(fail(
                    graph,
                    graph.index(&api.port)?,
                    "SYMBOL_NORMALIZATION_COLLISION",
                ));
            }
        }
        for runnable in &component.runnables {
            if runnable.bsw_target.is_some() {
                continue;
            }
            if super::contracts::reserved_identifier(&runnable.symbol)
                || runtime_namespace(&runnable.symbol)
                || !names.insert(runnable.symbol.clone())
            {
                return Err(fail(
                    graph,
                    graph.index(&runnable.path)?,
                    "SYMBOL_PRODUCER_DUPLICATE",
                ));
            }
        }
    }
    Ok(())
}

fn check_component_aliases_and_parameters(
    graph: &Graph,
    plan: &CompositionContract,
    names: &BTreeSet<String>,
) -> Result<(), Vec<PlanDiagnostic>> {
    // RTE wrappers include every component header and call other components.
    // Check parameters only after registering the complete producer namespace.
    for component in &plan.components {
        let index = graph.index(&component.component)?;
        let aliases = component
            .data_ports
            .iter()
            .map(|port| port.api_symbol.clone())
            .chain(
                component
                    .operations
                    .iter()
                    .filter(|operation| operation.read)
                    .map(|operation| operation.api_symbol.clone()),
            )
            .chain(
                plan.mode_machines
                    .iter()
                    .flat_map(|machine| &machine.apis)
                    .filter(|api| {
                        component
                            .mode_ports
                            .iter()
                            .any(|port| port.port == api.port)
                    })
                    .map(|api| api.alias.clone()),
            )
            .collect::<BTreeSet<_>>();
        if aliases.iter().any(|alias| names.contains(alias)) {
            return Err(fail(graph, index, "CONTRACT_NAME_COLLISION"));
        }
        let mut local_names = names.clone();
        local_names.extend(aliases);
        for operation in &component.operations {
            let mut arguments = BTreeSet::new();
            if operation
                .server_arguments(component)
                .iter()
                .any(|argument| {
                    super::contracts::reserved_identifier(&argument.name)
                        || local_names.contains(&argument.name)
                        || !arguments.insert(argument.name.clone())
                })
            {
                return Err(fail(
                    graph,
                    graph.index(&operation.operation)?,
                    "CONTRACT_NAME_COLLISION",
                ));
            }
        }
    }
    Ok(())
}

fn check_names(graph: &Graph, plan: &CompositionContract) -> Result<(), Vec<PlanDiagnostic>> {
    let (mut filenames, mut names) = seed_reserved_namespace(graph, plan)?;
    register_plan_and_component_symbols(graph, plan, &mut filenames, &mut names)?;
    check_component_aliases_and_parameters(graph, plan, &names)
}

pub(in crate::integration) fn symbols(plan: &CompositionContract) -> Vec<SymbolContract> {
    let mut symbols = super::mode_binding::symbols(plan);
    for component in &plan.components {
        for port in &component.data_ports {
            symbols.push(SymbolContract {
                symbol: data_symbol(component, port),
                return_type: "Std_ReturnType".into(),
                arguments: vec![ContractArgument {
                    name: "data".into(),
                    native_type: if port.read {
                        format!("{} *", port.c_type)
                    } else {
                        port.c_type.clone()
                    },
                    direction: if port.read { "OUT" } else { "IN" }.into(),
                }],
                declaration_owner: component.header.clone(),
                definition_owner: "src/Rte.c".into(),
                consumers: component
                    .data_accesses
                    .iter()
                    .filter(|access| access.endpoint.port == port.path)
                    .map(|access| access.runnable.clone())
                    .collect(),
            });
        }
        for operation in component
            .operations
            .iter()
            .filter(|operation| operation.read)
        {
            symbols.push(SymbolContract {
                symbol: operation.implementation_symbol.clone(),
                return_type: "Std_ReturnType".into(),
                arguments: operation.arguments.clone(),
                declaration_owner: component.header.clone(),
                definition_owner: "src/Rte.c".into(),
                consumers: operation.callers.clone(),
            });
        }
        for runnable in &component.runnables {
            if runnable.bsw_target.is_some() {
                continue;
            }
            let operation = component.operations.iter().find(|operation| {
                operation.runnable == runnable.path && (!operation.read || runnable.event.is_none())
            });
            symbols.push(SymbolContract {
                symbol: runnable.symbol.clone(),
                return_type: if runnable.event.is_none()
                    || operation.is_some_and(|operation| !operation.application_errors.is_empty())
                {
                    "Std_ReturnType"
                } else {
                    "void"
                }
                .into(),
                arguments: operation
                    .map(|operation| operation.server_arguments(component))
                    .unwrap_or_default(),
                declaration_owner: component.header.clone(),
                definition_owner: if runnable.event.is_none() {
                    "src/Rte.c".into()
                } else {
                    format!(
                        "application/{}.c",
                        c_name(super::short_name(&component.component))
                    )
                },
                consumers: if runnable.event.is_none() {
                    vec!["runtime/bsw/src/Dcm.c".into()]
                } else if let Some(operation) = operation {
                    plan.connections
                        .iter()
                        .filter(|connection| {
                            connection.provider.instance == component.instance
                                && component.operations.iter().any(|server| {
                                    !server.read
                                        && server.runnable == operation.runnable
                                        && connection.provider.port == server.port
                                        && connection.provider.member == server.operation
                                })
                        })
                        .map(|connection| connection.requester.port.clone())
                        .collect()
                } else {
                    runnable.event.iter().cloned().collect()
                },
            });
        }
    }
    symbols
}
