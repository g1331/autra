use super::super::component::{c_name, name, referenced};
use super::super::graph::Graph;
use super::super::{
    ContractArgument, PlanDiagnostic, SymbolContract, catalog, comm_service, mode_binding,
    module_contracts, short_name, xml_text,
};
use super::symbols::check_names;
use super::{BswTarget, Component, CompositionContract, fail, path};
use std::collections::{BTreeMap, BTreeSet};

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
                    target.entity_kind, xml_text(&entity), xml_text(&runnable.path)));
            }
        }
        Ok(mappings.into_iter().enumerate().map(|(index, ((_mapping, behavior), rows))| {
            let name = format!("ServiceMapping_{}_{index}", c_name(short_name(&self.component)));
            format!(
                "<SWC-BSW-MAPPING><SHORT-NAME>{name}</SHORT-NAME><BSW-BEHAVIOR-REF DEST=\"BSW-INTERNAL-BEHAVIOR\">{}</BSW-BEHAVIOR-REF><RUNNABLE-MAPPINGS>{rows}</RUNNABLE-MAPPINGS><SWC-BEHAVIOR-REF DEST=\"SWC-INTERNAL-BEHAVIOR\">{}</SWC-BEHAVIOR-REF></SWC-BSW-MAPPING>",
                xml_text(&behavior), xml_text(&self.behavior))
        }).collect())
    }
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
        catalog: &catalog::RuntimeCatalog,
    ) -> Result<BTreeSet<String>, Vec<PlanDiagnostic>> {
        mode_binding::validate_owners(graph, self, symbols, catalog)?;
        comm_service::inspect_bindings(graph, self)?;
        let inventory = crate::resources::AssetInventory::embedded();
        let headers = inventory
            .entries()
            .iter()
            .filter(|asset| asset.relative_path.ends_with(".h"))
            .map(|asset| (asset.relative_path, asset.bytes))
            .collect();
        let mut aliases = module_contracts::native_aliases(&headers)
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
}

pub(super) fn bsw_targets(
    graph: &Graph,
) -> Result<BTreeMap<String, BswTarget>, Vec<PlanDiagnostic>> {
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
            // Dem accepts the request synchronously, then dispatches monitor
            // initialization from Dem_MainFunction.
            let deferred_notification = graph.text(owner, "SHORT-NAME") == Some("Dem")
                && matches!(
                    graph.text(entry, "SHORT-NAME"),
                    Some("Dem_SetEnableCondition" | "Dem_RestartOperationCycle")
                );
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
                || (!synchronous && !deferred_notification)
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
                        native_type: catalog::native_type(graph, argument)
                            .ok_or_else(|| fail(graph, argument, "BSW_SIGNATURE_CONFLICT"))?,
                        direction: graph.text(argument, "DIRECTION").unwrap_or("").into(),
                    })
                })
                .collect::<Result<Vec<_>, Vec<PlanDiagnostic>>>()?;
            let returns = graph.children(entry, "RETURN-TYPE");
            let return_type = match returns.as_slice() {
                [] => "void".into(),
                [returns] => catalog::native_type(graph, *returns)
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
