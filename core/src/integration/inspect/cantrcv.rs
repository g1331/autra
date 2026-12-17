//! Pre-compile configuration contract for the CAN Transceiver Driver (CanTrcv).
use super::ecum::EcuMContract;
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

const MAX_CANTRCV_CHANNELS: usize = 8;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanTrcvContract {
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub index: u8,
    pub wakeup_by_polling: bool,
    pub channels: Vec<CanTrcvChannel>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanTrcvChannel {
    pub path: String,
    pub id: u8,
    pub used: bool,
    pub init_sleep: bool,
    pub max_baudrate_kbps: u16,
    pub wakeup_by_bus_used: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wakeup_source_id: Option<u8>,
}

fn reject(graph: &Graph, index: usize, code: &str) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        crate::product_message!(
            "backend.integration.composition.contract_invalid",
            "code" => code
        ),
        crate::product_message!(
            "backend.integration.configuration.fixed_target_implementation_contract_required"
        ),
    )]
}

fn direct_containers(graph: &Graph, parent: usize, tag: &str, kind: &str) -> Vec<usize> {
    graph
        .children(parent, tag)
        .into_iter()
        .flat_map(|group| graph.children(group, "ECUC-CONTAINER-VALUE"))
        .filter(|index| definition_is(graph, *index, kind))
        .collect()
}

fn single_container(
    graph: &Graph,
    parent: usize,
    tag: &str,
    kind: &str,
) -> Result<usize, Vec<PlanDiagnostic>> {
    match direct_containers(graph, parent, tag, kind).as_slice() {
        [only] => Ok(*only),
        [_, second, ..] => Err(reject(graph, *second, "CANTRCV_CONFIGURATION")),
        [] => Err(reject(graph, parent, "CANTRCV_CONFIGURATION")),
    }
}

fn optional_bool_default(
    graph: &Graph,
    index: usize,
    name: &str,
    default: bool,
) -> Result<bool, Vec<PlanDiagnostic>> {
    match values(graph, index, name, false).as_slice() {
        [] => Ok(default),
        ["true" | "1"] => Ok(true),
        ["false" | "0"] => Ok(false),
        _ => Err(reject(graph, index, "CANTRCV_CONFIGURATION")),
    }
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
    ecum: Option<&EcuMContract>,
) -> Result<Option<CanTrcvContract>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "CanTrcv"))
        .collect();
    let module = match modules.as_slice() {
        [] => return Ok(None),
        [only] => *only,
        [_, second, ..] => return Err(reject(graph, *second, "CANTRCV_INSTANCE_CAPACITY")),
    };

    let general = single_container(graph, module, "CONTAINERS", "CanTrcvGeneral")?;
    let dev_error_detect = optional_bool_default(graph, general, "CanTrcvDevErrorDetect", false)?;
    let version_info_api = optional_bool_default(graph, general, "CanTrcvVersionInfoApi", false)?;
    let index = value(graph, general, "CanTrcvIndex", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
        .ok_or_else(|| reject(graph, general, "CANTRCV_CONFIGURATION"))?;
    let wakeup_by_polling = match value(graph, general, "CanTrcvWakeUpSupport", false) {
        Some("CANTRCV_WAKEUP_BY_POLLING") => true,
        Some("CANTRCV_WAKEUP_NOT_SUPPORTED") => false,
        _ => return Err(reject(graph, general, "CANTRCV_CONFIGURATION")),
    };

    let wakeup_sources: BTreeMap<&str, u8> = ecum
        .map(|contract| {
            contract
                .wakeup_sources
                .iter()
                .map(|src| (src.path.as_str(), src.id))
                .collect()
        })
        .unwrap_or_default();

    let cfg_set = single_container(graph, module, "CONTAINERS", "CanTrcvConfigSet")?;
    let mut nodes = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "CanTrcvChannel");
    nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if nodes.is_empty() {
        return Err(reject(graph, cfg_set, "CANTRCV_CONFIGURATION"));
    }
    if let Some(overflow) = nodes.get(MAX_CANTRCV_CHANNELS) {
        return Err(reject(graph, *overflow, "CANTRCV_CHANNEL_CAPACITY"));
    }

    let mut seen_ids = BTreeSet::new();
    let mut channels = Vec::with_capacity(nodes.len());
    for node in nodes {
        let id = value(graph, node, "CanTrcvChannelId", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u8::try_from(v).ok())
            .ok_or_else(|| reject(graph, node, "CANTRCV_CONFIGURATION"))?;
        if !seen_ids.insert(id) {
            return Err(reject(graph, node, "CANTRCV_CHANNEL_ID_DUPLICATE"));
        }
        let used = optional_bool_default(graph, node, "CanTrcvChannelUsed", true)?;
        if optional_bool_default(graph, node, "CanTrcvControlsPowerSupply", false)?
            || optional_bool_default(graph, node, "CanTrcvHwPnSupport", false)?
        {
            return Err(reject(graph, node, "TARGET_PARAMETER_UNSUPPORTED"));
        }
        let init_sleep = match value(graph, node, "CanTrcvInitState", false) {
            Some("CANTRCV_OP_MODE_SLEEP") => true,
            Some("CANTRCV_OP_MODE_STANDBY") => false,
            _ => return Err(reject(graph, node, "CANTRCV_CONFIGURATION")),
        };
        let max_baudrate_kbps = value(graph, node, "CanTrcvMaxBaudrate", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u16::try_from(v).ok())
            .filter(|v| *v <= 20_000)
            .ok_or_else(|| reject(graph, node, "CANTRCV_CONFIGURATION"))?;
        let wakeup_by_bus_used =
            optional_bool_default(graph, node, "CanTrcvWakeupByBusUsed", false)?;
        let wakeup_source_id = match values(graph, node, "CanTrcvWakeupSourceRef", true).as_slice()
        {
            [] => None,
            [target] => {
                let Some(&source_id) = wakeup_sources.get(*target) else {
                    return Err(reject(graph, node, "CANTRCV_WAKEUP_SOURCE_REF"));
                };
                Some(source_id)
            }
            _ => return Err(reject(graph, node, "CANTRCV_CONFIGURATION")),
        };
        channels.push(CanTrcvChannel {
            path: graph.elements[node].object.clone(),
            id,
            used,
            init_sleep,
            max_baudrate_kbps,
            wakeup_by_bus_used,
            wakeup_source_id,
        });
    }
    channels.sort_by_key(|ch| ch.id);

    Ok(Some(CanTrcvContract {
        dev_error_detect,
        version_info_api,
        index,
        wakeup_by_polling,
        channels,
    }))
}
