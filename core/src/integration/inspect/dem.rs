//! Validate the Dem primary event memory and its permanent NvM image.
use super::graph::Graph;
use super::persistence::PersistenceContract;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

pub(in crate::integration) mod fim;

pub(super) const PARAMETERS: &str = "DemCallbackInitMForEFnc DemCallbackMonitorStatusChangedFnc DemCallbackEventUdsStatusChangedFnc DemAgingRequiresNotFailedCycle DemAgingRequiresTestedCycle DemAvailabilitySupport DemClearDTCBehavior DemClearDTCLimitation DemDataElementDefaultEndianness DemDebounceCounterBasedSupport DemDebounceTimeBasedSupport DemDevErrorDetect DemEventCombinationSupport DemGeneralInterfaceSupport DemMaxNumberPrestoredFF DemOBDSupport DemPTOSupport DemResetConfirmedBitOnOverflow DemResetPendingBitOnOverflow DemStatusBitHandlingTestFailedSinceLastClear DemStatusBitStorageTestFailed DemSuppressionSupport DemTaskTime DemTriggerFiMReports DemTriggerMonitorInitBeforeClearOk DemVersionInfoApi DemClientFunctionality DemClientId DemClientUsesRte DemMaxNumberEventEntryPermanent DemTypeOfDTCSupported DemDtcStatusAvailabilityMask DemEventDisplacementStrategy DemEventMemoryEntryStorageTrigger DemMaxNumberEventEntryPrimary DemOccurrenceCounterProcessing DemTypeOfFreezeFrameRecordNumeration DemOperationCycleId DemEnableConditionId DemEnableConditionStatus DemDebounceCounterFailedThreshold DemDebounceCounterPassedThreshold DemDebounceCounterIncrementStepSize DemDebounceCounterDecrementStepSize DemDebounceCounterJumpDown DemDebounceCounterJumpUp DemDebounceCounterStorage DemDebounceBehavior DemDTCPriority DemDtcValue DemNvStorageStrategy DemEventAvailable DemEventConfirmationThreshold DemEventId DemEventKind DemEventReportingType DemFFPrestorageSupported DemAgingCycleCounterThreshold DemDataElementArraySize DemDataElementDataType DemDataElementUsePort DemDataElementProvideMonitorData DemDataElementReadFnc DemDidIdentifier DemFreezeFrameRecordNumber DemFreezeFrameRecordTrigger DemFreezeFrameRecordUpdate";
pub(super) const REFERENCES: &str = "DemEventMemorySetRef DemNvRamBlockIdRef DemMemoryDestinationRef DemDTCAttributesRef DemDTCRef DemOperationCycleRef DemEnableConditionGroupRef DemEnableConditionRef DemDebounceCounterBasedClassRef DemAgingCycleRef DemDidDataElementClassRef DemDidClassRef DemFreezeFrameRecordClassRef DemFreezeFrameClassRef DemFreezeFrameRecNumClassRef";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DemContract {
    #[serde(skip)]
    pub(in crate::integration) dev_error_detect: bool,
    #[serde(skip)]
    pub(in crate::integration) fim: Option<fim::FiMContract>,
    pub block_id: u16,
    #[serde(skip)]
    pub aging_requires_test: bool,
    #[serde(skip)]
    pub aging_requires_clean: bool,
    pub client_id: u8,
    pub status_mask: u8,
    pub cycles: Vec<u8>,
    pub conditions: Vec<DemEnableCondition>,
    pub events: Vec<DemEvent>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DemEnableCondition {
    pub id: u8,
    pub initial: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DemEvent {
    pub id: u16,
    #[serde(skip)]
    pub(in crate::integration) name: String,
    pub dtc: u32,
    pub immediate: bool,
    pub confirmation: u8,
    pub cycle: u16,
    pub conditions: Vec<u16>,
    pub debounce: DemDebounce,
    #[serde(skip)]
    pub callbacks: [Option<String>; 3],
    #[serde(skip)]
    pub aging_threshold: Option<u8>,
    #[serde(skip)]
    pub records: Vec<u8>,
    #[serde(skip)]
    pub dids: Vec<DemDid>,
}

#[derive(Clone, Debug)]
pub struct DemDid {
    pub id: u16,
    pub name: String,
    pub length: u16,
    pub symbol: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DemDebounce {
    pub passed: i16,
    pub failed: i16,
    pub increment: u16,
    pub decrement: u16,
}

fn diagnostic_info_errors(symbol: &str, errors: &BTreeMap<String, u8>) -> bool {
    let extra: &[(&str, u8)] = match symbol {
        "Dem_GetDTCOfEvent" => &[("DEM_E_NO_DTC_AVAILABLE", 10)],
        "Dem_GetFaultDetectionCounter" => &[("DEM_E_NO_FDC_AVAILABLE", 14)],
        "Dem_GetEventExtendedDataRecordEx" | "Dem_GetEventFreezeFrameDataEx" => {
            &[("DEM_BUFFER_TOO_SMALL", 21), ("DEM_NO_SUCH_ELEMENT", 48)]
        }
        _ => &[],
    };
    errors.len() == 2 + extra.len()
        && [("E_OK", 0), ("E_NOT_OK", 1)]
            .iter()
            .chain(extra)
            .all(|(name, code)| errors.get(&format!("RTE_E_DiagnosticInfo_{name}")) == Some(code))
}

impl DemContract {
    pub(in crate::integration) fn max_data_size(&self) -> usize {
        self.events
            .iter()
            .map(DemEvent::frame_size)
            .max()
            .unwrap_or(0)
            .max(1)
    }

    pub(super) fn validate_bindings(
        &self,
        graph: &Graph,
        composition: &super::composition::CompositionContract,
    ) -> Result<(), Vec<PlanDiagnostic>> {
        for data in composition
            .types
            .iter()
            .filter(|data| data.symbol == "Dem_MaxDataValueType")
        {
            if data.native_type != "uint8"
                || data.array_length != u32::try_from(self.max_data_size()).ok()
            {
                return Err(reject(
                    graph,
                    graph.index(&data.path)?,
                    "DEM_SERVICE_BINDING",
                ));
            }
        }
        for symbol in self
            .events
            .iter()
            .flat_map(|e| e.callbacks.iter().flatten())
        {
            if composition
                .components
                .iter()
                .flat_map(|c| &c.runnables)
                .any(|r| r.symbol == *symbol)
            {
                return Err(reject(
                    graph,
                    graph.context()?,
                    "DEM_CALLBACK_CONFIGURATION",
                ));
            }
        }
        for component in &composition.components {
            let mut diagnostic_ports = BTreeMap::new();
            for operation in component
                .operations
                .iter()
                .filter(|operation| !operation.read)
            {
                let Some(target) = component
                    .runnables
                    .iter()
                    .find(|runnable| runnable.path == operation.runnable)
                    .and_then(|runnable| runnable.bsw_target.as_ref())
                else {
                    continue;
                };
                let symbol = target.contract.symbol.as_str();
                let interface = match symbol {
                    "FiM_GetFunctionPermission" => "FunctionInhibition",
                    "Dem_SetEventStatus" => "DiagnosticMonitor",
                    "Dem_GetEventUdsStatus"
                    | "Dem_GetDTCOfEvent"
                    | "Dem_GetDebouncingOfEvent"
                    | "Dem_GetEventAvailable"
                    | "Dem_GetEventExtendedDataRecordEx"
                    | "Dem_GetEventFreezeFrameDataEx"
                    | "Dem_GetFaultDetectionCounter"
                    | "Dem_GetMonitorStatus" => "DiagnosticInfo",
                    "Dem_RestartOperationCycle" | "Dem_SetOperationCycleState" => "OperationCycle",
                    "Dem_SetEnableCondition" => "EnableCondition",
                    _ => continue,
                };
                let handle = component
                    .port_arguments
                    .get(&operation.port)
                    .and_then(|arguments| match arguments.as_slice() {
                        [argument] => argument.value.strip_suffix('U')?.parse::<u16>().ok(),
                        _ => None,
                    });
                if interface == "FunctionInhibition" {
                    if !handle.is_some_and(|id| {
                        self.fim.as_ref().is_some_and(|config| {
                            config.functions.iter().any(|(name, handle)| {
                                *handle == id
                                    && super::short_name(&operation.port).strip_prefix("Func_")
                                        == Some(name.as_str())
                            })
                        })
                    }) || super::short_name(&component.component) != "FiM"
                        || super::short_name(&operation.interface) != interface
                        || super::short_name(&operation.operation) != "GetFunctionPermission"
                        || operation.application_errors.len() != 2
                        || operation
                            .application_errors
                            .get("RTE_E_FunctionInhibition_E_OK")
                            != Some(&0)
                        || operation
                            .application_errors
                            .get("RTE_E_FunctionInhibition_E_NOT_OK")
                            != Some(&1)
                    {
                        return Err(reject(
                            graph,
                            graph.index(&operation.port)?,
                            "FIM_SERVICE_BINDING",
                        ));
                    }
                    continue;
                }
                let valid = handle.is_some_and(|id| match interface {
                    "DiagnosticMonitor" | "DiagnosticInfo" => self.events.iter().any(|event| {
                        event.id == id
                            && (symbol != "Dem_GetDebouncingOfEvent"
                                || event.debounce.increment != 0)
                    }),
                    "OperationCycle" => self.cycles.iter().any(|cycle| u16::from(*cycle) == id),
                    _ => self
                        .conditions
                        .iter()
                        .any(|condition| u16::from(condition.id) == id),
                });
                if interface == "DiagnosticInfo"
                    && let Some(id) = handle
                    && diagnostic_ports
                        .insert(id, &operation.port)
                        .is_some_and(|previous| previous != &operation.port)
                {
                    return Err(reject(
                        graph,
                        graph.index(&operation.port)?,
                        "DEM_SERVICE_BINDING",
                    ));
                }
                if !valid
                    || (interface == "DiagnosticInfo"
                        && (!diagnostic_info_errors(symbol, &operation.application_errors)
                            || (matches!(
                                symbol,
                                "Dem_GetEventFreezeFrameDataEx"
                                    | "Dem_GetEventExtendedDataRecordEx"
                            ) && !operation
                                .arguments
                                .iter()
                                .any(|arg| arg.native_type == "Dem_MaxDataValueType"))))
                    || super::short_name(&component.component) != "Dem"
                    || super::short_name(&operation.interface) != interface
                    || super::short_name(&operation.operation) != &symbol[4..]
                {
                    return Err(reject(
                        graph,
                        graph.index(&operation.port)?,
                        "DEM_SERVICE_BINDING",
                    ));
                }
            }
        }
        Ok(())
    }
}

pub(super) fn configured(graph: &Graph) -> bool {
    graph
        .objects
        .contains_key("/AUTOSAR_Dem/BswModuleEntrys/Dem_MainFunction")
        || graph
            .of_kind("ECUC-CONTAINER-VALUE")
            .into_iter()
            .any(|index| {
                ["DemNvRamBlockId", "DemDTC"]
                    .iter()
                    .any(|kind| definition_is(graph, index, kind))
            })
}

fn reject(graph: &Graph, index: usize, code: &str) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        crate::product_message!("backend.integration.composition.contract_invalid", "code" => code),
        crate::product_message!("backend.integration.composition.repair_contract"),
    )]
}

fn number(graph: &Graph, index: usize, field: &str) -> Option<u32> {
    crate::definitions::unsigned_integer(value(graph, index, field, false)?)
}

fn target(graph: &Graph, index: usize, field: &str) -> Option<usize> {
    graph
        .objects
        .get(value(graph, index, field, true)?)
        .copied()
}

fn select(graph: &Graph, containers: &[usize], kind: &str) -> Vec<usize> {
    containers
        .iter()
        .copied()
        .filter(|index| definition_is(graph, *index, kind))
        .collect()
}

fn one(
    graph: &Graph,
    context: usize,
    containers: &[usize],
    kind: &str,
) -> Result<usize, Vec<PlanDiagnostic>> {
    let found = select(graph, containers, kind);
    match found.as_slice() {
        [index] => Ok(*index),
        _ => Err(reject(graph, context, "DEM_CONFIGURATION")),
    }
}

fn debounce(
    graph: &Graph,
    event: usize,
    classes: &BTreeSet<usize>,
) -> Result<DemDebounce, Vec<PlanDiagnostic>> {
    let configs = graph.descendants(event, "ECUC-CONTAINER-VALUE");
    if !select(graph, &configs, "DemDebounceMonitorInternal").is_empty() {
        return Ok(DemDebounce {
            passed: -1,
            failed: 1,
            increment: 0,
            decrement: 0,
        });
    }
    let counter = one(graph, event, &configs, "DemDebounceCounterBased")?;
    let class = target(graph, counter, "DemDebounceCounterBasedClassRef")
        .filter(|class| classes.contains(class))
        .ok_or_else(|| reject(graph, counter, "DEM_DEBOUNCE_REFERENCE"))?;
    let field = |name| value(graph, class, name, false);
    let invalid = || reject(graph, class, "DEM_DEBOUNCE_CONFIGURATION");
    // Rejects: ECUC_Dem_00791 => SWS_Dem_00674–00676
    if [
        "DemDebounceCounterJumpDown",
        "DemDebounceCounterJumpUp",
        "DemDebounceCounterStorage",
    ]
    .iter()
    .any(|name| !matches!(field(name), None | Some("false" | "0")))
        || !matches!(field("DemDebounceBehavior"), Some("DEM_DEBOUNCE_FREEZE"))
    {
        return Err(invalid());
    }
    let signed = |name| field(name).and_then(|raw| raw.parse::<i16>().ok());
    let step = |name| {
        number(graph, class, name)
            .and_then(|n| u16::try_from(n).ok())
            .filter(|n| *n > 0)
    };
    Ok(DemDebounce {
        passed: signed("DemDebounceCounterPassedThreshold")
            .filter(|n| *n < 0)
            .ok_or_else(invalid)?,
        failed: signed("DemDebounceCounterFailedThreshold")
            .filter(|n| *n > 0)
            .ok_or_else(invalid)?,
        increment: step("DemDebounceCounterIncrementStepSize").ok_or_else(invalid)?,
        decrement: step("DemDebounceCounterDecrementStepSize").ok_or_else(invalid)?,
    })
}

fn condition_refs(
    graph: &Graph,
    event: usize,
    groups: &BTreeSet<usize>,
    conditions: &BTreeMap<usize, u16>,
) -> Result<Vec<u16>, Vec<PlanDiagnostic>> {
    if values(graph, event, "DemEnableConditionGroupRef", true).is_empty() {
        return Ok(Vec::new());
    }
    let group = target(graph, event, "DemEnableConditionGroupRef")
        .filter(|index| groups.contains(index))
        .ok_or_else(|| reject(graph, event, "DEM_ENABLE_CONDITION_REFERENCE"))?;
    let paths = values(graph, group, "DemEnableConditionRef", true);
    let refs = paths
        .iter()
        .filter_map(|path| graph.objects.get(*path))
        .filter_map(|index| conditions.get(index).copied())
        .collect::<BTreeSet<_>>();
    if refs.is_empty() || refs.len() != paths.len() {
        return Err(reject(graph, group, "DEM_ENABLE_CONDITION_REFERENCE"));
    }
    Ok(refs.into_iter().collect())
}

pub(super) fn inspect(
    graph: &Graph,
    catalog: &crate::definitions::DefinitionCatalog,
    persistence: Option<&PersistenceContract>,
) -> Result<Option<DemContract>, Vec<PlanDiagnostic>> {
    let fim = select(
        graph,
        &graph.of_kind("ECUC-MODULE-CONFIGURATION-VALUES"),
        "FiM",
    );
    if !configured(graph) {
        if let Some(module) = fim.first() {
            return Err(reject(graph, *module, "FIM_DEM_REQUIRED"));
        }
        return Ok(None);
    }
    let modules = graph.of_kind("ECUC-MODULE-CONFIGURATION-VALUES");
    let module = one(graph, graph.context()?, &modules, "Dem")?;
    let configs = graph.descendants(module, "ECUC-CONTAINER-VALUE");
    // Reject whole branches, including empty containers and fields described
    // only by an extension. Their presence must not silently enable a feature.
    let mut unsupported = Vec::new();
    for reference in graph.descendants(module, "DEFINITION-REF") {
        let path = &graph.elements[reference].text;
        if !catalog.is_builtin_definition(path) {
            unsupported.push(graph.diagnostic(
                reference, DiagnosticCategory::Unsupported, "DEM_DEFINITION_UNSUPPORTED",
                crate::product_message!("backend.integration.dem.unsupported_definition", "definition" => path),
                crate::product_message!("backend.integration.dem.remove_unsupported_definition"),
            ));
        }
    }
    if !unsupported.is_empty() {
        return Err(unsupported);
    }
    let general = one(graph, module, &configs, "DemGeneral")?;
    let profile = |name| value(graph, general, name, false);
    let dev_error_detect = match profile("DemDevErrorDetect") {
        Some("true" | "1") => true,
        Some("false" | "0") => false,
        _ => return Err(reject(graph, general, "DEM_RUNTIME_PROFILE")),
    };
    // Rejects: ECUC_Dem_00721 => SWS_Dem_00177
    let unsupported_features = [
        "DemResetConfirmedBitOnOverflow",
        "DemResetPendingBitOnOverflow",
        "DemDebounceTimeBasedSupport",
        "DemGeneralInterfaceSupport",
        "DemPTOSupport",
        "DemStatusBitStorageTestFailed",
        "DemTriggerMonitorInitBeforeClearOk",
        "DemVersionInfoApi",
    ];
    if matches!(profile("DemTriggerFiMReports"), Some("true" | "1")) != (fim.len() == 1)
        || fim.len() > 1
        || profile("DemAvailabilitySupport") != Some("DEM_NO_AVAILABILITY")
        || profile("DemStatusBitHandlingTestFailedSinceLastClear") != Some("DEM_STATUS_BIT_NORMAL")
        || number(graph, general, "DemMaxNumberPrestoredFF") != Some(0)
        || profile("DemClearDTCBehavior") != Some("DEM_CLRRESP_NONVOLATILE_FINISH")
        || profile("DemClearDTCLimitation") != Some("DEM_ALL_SUPPORTED_DTCS")
        || profile("DemEventCombinationSupport") != Some("DEM_EVCOMB_DISABLED")
        || profile("DemDataElementDefaultEndianness") != Some("LITTLE_ENDIAN")
        || profile("DemOBDSupport") != Some("DEM_OBD_NO_OBD_SUPPORT")
        || unsupported_features
            .iter()
            .any(|name| !matches!(profile(name), None | Some("false" | "0")))
        || profile("DemSuppressionSupport") != Some("DEM_NO_SUPPRESSION")
    {
        return Err(reject(graph, general, "DEM_RUNTIME_PROFILE"));
    }
    let clients = select(graph, &configs, "DemClient");
    let [client] = clients.as_slice() else {
        return Err(reject(graph, general, "DEM_CLIENT_CONFIGURATION"));
    };
    let client = *client;
    if !matches!(
        value(graph, client, "DemClientUsesRte", false),
        Some("false" | "0")
    ) {
        return Err(reject(graph, client, "DEM_CLIENT_CONFIGURATION"));
    }
    let client_id = number(graph, client, "DemClientId")
        .and_then(|n| u8::try_from(n).ok())
        .ok_or_else(|| reject(graph, client, "DEM_CLIENT_CONFIGURATION"))?;
    let memory = one(graph, general, &configs, "DemEventMemorySet")?;
    let primary = one(graph, memory, &configs, "DemPrimaryMemory")?;
    if number(graph, memory, "DemMaxNumberEventEntryPermanent") != Some(0)
        || value(graph, primary, "DemOccurrenceCounterProcessing", false)
            != Some("DEM_PROCESS_OCCCTR_CDTC")
        || value(
            graph,
            primary,
            "DemTypeOfFreezeFrameRecordNumeration",
            false,
        ) != Some("DEM_FF_RECNUM_CONFIGURED")
        || target(graph, client, "DemEventMemorySetRef") != Some(memory)
        || value(graph, client, "DemClientFunctionality", false)
            != Some("DEM_CLIENT_USES_FULL_FUNCTIONALITY")
        || value(graph, memory, "DemTypeOfDTCSupported", false)
            != Some("DEM_DTC_TRANSLATION_ISO14229_1")
        || value(graph, primary, "DemEventDisplacementStrategy", false)
            != Some("DEM_DISPLACEMENT_NONE")
        || value(graph, primary, "DemEventMemoryEntryStorageTrigger", false)
            != Some("DEM_TRIGGER_ON_CONFIRMED")
    {
        return Err(reject(graph, primary, "DEM_MEMORY_CONFIGURATION"));
    }
    let status_mask = number(graph, primary, "DemDtcStatusAvailabilityMask")
        .filter(|n| *n <= 0x7f)
        .and_then(|n| u8::try_from(n).ok())
        .ok_or_else(|| reject(graph, primary, "DEM_STATUS_MASK"))?;
    let (cycles, cycle_indices) = ids(graph, &configs, "DemOperationCycle", "DemOperationCycleId")?;
    if cycles.is_empty() {
        return Err(reject(graph, general, "DEM_CYCLE_CONFIGURATION"));
    }
    let (ids, condition_indices) = ids(
        graph,
        &configs,
        "DemEnableCondition",
        "DemEnableConditionId",
    )?;
    let mut conditions = vec![
        DemEnableCondition {
            id: 0,
            initial: false
        };
        ids.len()
    ];
    for (node, position) in &condition_indices {
        let initial = match value(graph, *node, "DemEnableConditionStatus", false) {
            Some("true" | "1") => true,
            Some("false" | "0") => false,
            _ => return Err(reject(graph, *node, "DEM_ENABLE_CONDITION_CONFIGURATION")),
        };
        conditions[usize::from(*position)] = DemEnableCondition {
            id: ids[usize::from(*position)],
            initial,
        };
    }
    let events = events(graph, &configs, primary, &cycle_indices, &condition_indices)?;
    if events.iter().any(|e| e.debounce.increment != 0)
        && !matches!(
            profile("DemDebounceCounterBasedSupport"),
            Some("true" | "1")
        )
    {
        return Err(reject(graph, general, "DEM_DEBOUNCE_CONFIGURATION"));
    }
    if events.is_empty()
        || number(graph, primary, "DemMaxNumberEventEntryPrimary")
            .is_none_or(|n| (n as usize) < events.iter().filter(|event| event.dtc != 0).count())
    {
        return Err(reject(graph, primary, "DEM_EVENT_MEMORY_CAPACITY"));
    }
    let block = one(graph, general, &configs, "DemNvRamBlockId")?;
    let block_id = target(graph, block, "DemNvRamBlockIdRef")
        .filter(|index| definition_is(graph, *index, "NvMBlockDescriptor"))
        .and_then(|index| number(graph, index, "NvMNvramBlockIdentifier"))
        .and_then(|id| u16::try_from(id).ok())
        .ok_or_else(|| reject(graph, block, "DEM_NVM_BLOCK_REFERENCE"))?;
    let ram = persistence
        .and_then(|config| config.blocks.iter().find(|item| item.id == block_id))
        .ok_or_else(|| reject(graph, block, "DEM_NVM_BLOCK_REFERENCE"))?;
    if ram.rom.len() != events.iter().map(DemEvent::image_size).sum::<usize>()
        || ram.rom.iter().any(|byte| *byte != 0)
    {
        return Err(reject(graph, block, "DEM_NVM_BLOCK_LAYOUT"));
    }
    let fim = fim
        .first()
        .map(|m| fim::inspect(graph, catalog, *m, module, &events))
        .transpose()?;
    Ok(Some(DemContract {
        dev_error_detect,
        fim,
        block_id,
        aging_requires_test: matches!(profile("DemAgingRequiresTestedCycle"), Some("true" | "1")),
        aging_requires_clean: matches!(
            profile("DemAgingRequiresNotFailedCycle"),
            Some("true" | "1")
        ),
        client_id,
        status_mask,
        cycles,
        conditions,
        events,
    }))
}

type HandleIndices = BTreeMap<usize, u16>;

fn ids(
    graph: &Graph,
    configs: &[usize],
    kind: &str,
    field: &str,
) -> Result<(Vec<u8>, HandleIndices), Vec<PlanDiagnostic>> {
    let mut ids = Vec::new();
    let mut indices = BTreeMap::new();
    let mut used = BTreeSet::new();
    for index in select(graph, configs, kind) {
        let id = number(graph, index, field)
            .and_then(|n| u8::try_from(n).ok())
            .filter(|id| used.insert(*id))
            .ok_or_else(|| reject(graph, index, "DEM_DUPLICATE_OR_INVALID_HANDLE"))?;
        indices.insert(index, ids.len() as u16);
        ids.push(id);
    }
    Ok((ids, indices))
}

fn events(
    graph: &Graph,
    configs: &[usize],
    primary: usize,
    cycles: &BTreeMap<usize, u16>,
    conditions: &BTreeMap<usize, u16>,
) -> Result<Vec<DemEvent>, Vec<PlanDiagnostic>> {
    let classes = select(graph, configs, "DemDebounceCounterBasedClass")
        .into_iter()
        .collect();
    let groups = select(graph, configs, "DemEnableConditionGroup")
        .into_iter()
        .collect();
    // Every DTC has a reserved entry. No priority arbitration is available.
    for attrs in select(graph, configs, "DemDTCAttributes") {
        if number(graph, attrs, "DemDTCPriority") != Some(1) {
            return Err(reject(graph, attrs, "DEM_MEMORY_CONFIGURATION"));
        }
    }
    let mut codes = BTreeMap::new();
    let mut used_dtcs = BTreeSet::new();
    for index in select(graph, configs, "DemDTC") {
        let dtc = number(graph, index, "DemDtcValue")
            .filter(|n| (0x100..0xffffff).contains(n) && used_dtcs.insert(*n))
            .ok_or_else(|| reject(graph, index, "DEM_DUPLICATE_OR_INVALID_DTC"))?;
        let immediate = match value(graph, index, "DemNvStorageStrategy", false) {
            Some("IMMEDIATE_AT_FIRST_OCCURRENCE") => true,
            Some("DURING_SHUTDOWN") => false,
            _ => return Err(reject(graph, index, "DEM_STORAGE_POLICY")),
        };
        if target(graph, index, "DemDTCAttributesRef")
            .and_then(|attrs| target(graph, attrs, "DemMemoryDestinationRef"))
            != Some(primary)
        {
            return Err(reject(graph, index, "DEM_MEMORY_CONFIGURATION"));
        }
        codes.insert(index, (dtc, immediate));
    }
    let mut events = Vec::new();
    let mut used_ids = BTreeSet::new();
    let mut symbols = BTreeSet::new();
    let mut record_classes = BTreeMap::new();
    for index in select(graph, configs, "DemEventParameter") {
        let mut callbacks = [None, None, None];
        let children = graph.descendants(index, "ECUC-CONTAINER-VALUE");
        for (slot, name) in callbacks.iter_mut().zip([
            "DemCallbackInitMForE",
            "DemCallbackEventUdsStatusChanged",
            "DemCallbackMonitorStatusChanged",
        ]) {
            let nodes = select(graph, &children, name);
            if nodes.is_empty() {
                continue;
            }
            let [node] = nodes.as_slice() else {
                return Err(reject(graph, index, "DEM_CALLBACK_CONFIGURATION"));
            };
            let symbol = value(graph, *node, &format!("{name}Fnc"), false)
                .filter(|s| {
                    super::catalog::c_identifier(s)
                        && !super::contracts::reserved_identifier(s)
                        && s.starts_with("App_Dem")
                        && symbols.insert(s.to_string())
                })
                .ok_or_else(|| reject(graph, *node, "DEM_CALLBACK_CONFIGURATION"))?;
            *slot = Some(symbol.to_owned());
        }
        let id = number(graph, index, "DemEventId")
            .and_then(|n| u16::try_from(n).ok())
            .filter(|id| *id != 0 && used_ids.insert(*id))
            .ok_or_else(|| reject(graph, index, "DEM_DUPLICATE_OR_INVALID_EVENT_ID"))?;
        if value(graph, index, "DemEventKind", false) != Some("DEM_EVENT_KIND_BSW")
            || !matches!(
                value(graph, index, "DemEventAvailable", false),
                Some("true" | "1")
            )
            || value(graph, index, "DemEventReportingType", false) != Some("STANDARD_REPORTING")
            || !matches!(
                value(graph, index, "DemFFPrestorageSupported", false),
                Some("false" | "0")
            )
        {
            return Err(reject(graph, index, "DEM_EVENT_CONFIGURATION"));
        }
        let (dtc, immediate) = if values(graph, index, "DemDTCRef", true).is_empty() {
            (0, false)
        } else {
            target(graph, index, "DemDTCRef")
                .and_then(|dtc| codes.remove(&dtc))
                .ok_or_else(|| reject(graph, index, "DEM_EVENT_DTC_REFERENCE"))?
        };
        let cycle = target(graph, index, "DemOperationCycleRef")
            .and_then(|cycle| cycles.get(&cycle).copied())
            .ok_or_else(|| reject(graph, index, "DEM_CYCLE_REFERENCE"))?;
        let confirmation = number(graph, index, "DemEventConfirmationThreshold")
            .and_then(|n| u8::try_from(n).ok())
            .filter(|n| *n > 0)
            .ok_or_else(|| reject(graph, index, "DEM_CONFIRMATION_THRESHOLD"))?;
        let mut event = DemEvent {
            id,
            name: graph.text(index, "SHORT-NAME").unwrap_or("").to_owned(),
            dtc,
            immediate,
            confirmation,
            cycle,
            conditions: condition_refs(graph, index, &groups, conditions)?,
            callbacks,
            debounce: debounce(graph, index, &classes)?,
            aging_threshold: None,
            records: Vec::new(),
            dids: Vec::new(),
        };
        if let Some(attrs) = target(graph, index, "DemDTCRef")
            .and_then(|dtc| target(graph, dtc, "DemDTCAttributesRef"))
        {
            event.configure_memory(graph, attrs, primary, cycles, &mut record_classes)?;
        }
        events.push(event);
    }
    if let Some((&index, _)) = codes.first_key_value() {
        return Err(reject(graph, index, "DEM_DTC_WITHOUT_EVENT"));
    }
    events.sort_by_key(|event| event.id);
    Ok(events)
}

impl DemContract {
    pub(super) fn validate_readers(
        &self,
        graph: &Graph,
        reads: &[super::diagnostic::uds::ReadDid],
    ) -> Result<(), Vec<PlanDiagnostic>> {
        for event in &self.events {
            for did in &event.dids {
                if !reads
                    .iter()
                    .any(|r| r.id == did.id && r.length == did.length && r.symbol == did.symbol)
                {
                    return Err(reject(graph, graph.context()?, "DEM_FREEZE_FRAME_READER"));
                }
            }
        }
        Ok(())
    }
}

fn linked(
    graph: &Graph,
    node: usize,
    field: &str,
    kind: &str,
) -> Result<Vec<usize>, Vec<PlanDiagnostic>> {
    values(graph, node, field, true)
        .into_iter()
        .map(|path| {
            graph
                .objects
                .get(path)
                .copied()
                .filter(|i| definition_is(graph, *i, kind))
                .ok_or_else(|| reject(graph, node, "DEM_FREEZE_FRAME_REFERENCE"))
        })
        .collect()
}

impl DemEvent {
    pub(in crate::integration) fn frame_size(&self) -> usize {
        if self.dids.is_empty() {
            0
        } else {
            2 + self
                .dids
                .iter()
                .map(|did| 2 + usize::from(did.length))
                .sum::<usize>()
        }
    }
    pub(in crate::integration) fn image_size(&self) -> usize {
        crate::DEM_ENTRY_BYTES
            + usize::from(self.aging_threshold.is_some())
            + self.records.len() * self.frame_size()
    }
    fn configure_memory(
        &mut self,
        graph: &Graph,
        attrs: usize,
        primary: usize,
        cycles: &HandleIndices,
        record_classes: &mut BTreeMap<u8, usize>,
    ) -> Result<(), Vec<PlanDiagnostic>> {
        let invalid = || reject(graph, attrs, "DEM_AGING_CONFIGURATION");
        if value(graph, attrs, "DemAgingCycleCounterThreshold", false).is_some() {
            self.aging_threshold = Some(
                number(graph, attrs, "DemAgingCycleCounterThreshold")
                    .and_then(|v| u8::try_from(v).ok())
                    .filter(|v| *v > 0)
                    .ok_or_else(invalid)?,
            );
            if target(graph, attrs, "DemAgingCycleRef").and_then(|n| cycles.get(&n))
                != Some(&self.cycle)
            {
                return Err(invalid());
            }
        } else if value(graph, attrs, "DemAgingCycleRef", true).is_some() {
            return Err(invalid());
        }
        let frames = linked(
            graph,
            attrs,
            "DemFreezeFrameClassRef",
            "DemFreezeFrameClass",
        )?;
        let numbers = linked(
            graph,
            attrs,
            "DemFreezeFrameRecNumClassRef",
            "DemFreezeFrameRecNumClass",
        )?;
        if frames.is_empty() && numbers.is_empty() {
            return Ok(());
        }
        let invalid = || reject(graph, attrs, "DEM_FREEZE_FRAME_CONFIGURATION");
        let ([frame], [list]) = (frames.as_slice(), numbers.as_slice()) else {
            return Err(invalid());
        };
        if value(
            graph,
            primary,
            "DemTypeOfFreezeFrameRecordNumeration",
            false,
        ) != Some("DEM_FF_RECNUM_CONFIGURED")
        {
            return Err(invalid());
        }
        for record in linked(
            graph,
            *list,
            "DemFreezeFrameRecordClassRef",
            "DemFreezeFrameRecordClass",
        )? {
            let id = number(graph, record, "DemFreezeFrameRecordNumber")
                .filter(|id| (1..=254).contains(id))
                .ok_or_else(invalid)? as u8;
            // References may share a class, but two classes in the primary
            // memory cannot assign the same record number.
            if record_classes
                .insert(id, record)
                .is_some_and(|previous| previous != record)
                || self.records.contains(&id)
                || value(graph, record, "DemFreezeFrameRecordTrigger", false)
                    != Some("DEM_TRIGGER_ON_CONFIRMED")
                || value(graph, record, "DemFreezeFrameRecordUpdate", false)
                    != Some("DEM_UPDATE_RECORD_NO")
            {
                return Err(invalid());
            }
            self.records.push(id);
        }
        for did in linked(graph, *frame, "DemDidClassRef", "DemDidClass")? {
            let id = number(graph, did, "DemDidIdentifier")
                .and_then(|v| u16::try_from(v).ok())
                .ok_or_else(invalid)?;
            let elements = linked(
                graph,
                did,
                "DemDidDataElementClassRef",
                "DemExternalCSDataElementClass",
            )?;
            let [data] = elements.as_slice() else {
                return Err(invalid());
            };
            let field = |name| value(graph, *data, name, false);
            if self.dids.iter().any(|d| d.id == id)
                || field("DemDataElementDataType") != Some("UINT8_N")
                || !matches!(field("DemDataElementUsePort"), Some("false" | "0"))
                || !matches!(
                    field("DemDataElementProvideMonitorData"),
                    Some("false" | "0")
                )
            {
                return Err(invalid());
            }
            let length = number(graph, *data, "DemDataElementArraySize")
                .and_then(|v| u16::try_from(v).ok())
                .filter(|v| *v != 0)
                .ok_or_else(invalid)?;
            self.dids.push(DemDid {
                id,
                name: graph.text(did, "SHORT-NAME").unwrap_or("").to_owned(),
                length,
                symbol: field("DemDataElementReadFnc")
                    .ok_or_else(invalid)?
                    .to_owned(),
            });
        }
        if self.records.is_empty() || !(1..=255).contains(&self.dids.len()) {
            return Err(invalid());
        }
        Ok(())
    }
}
