//! Pre-compile configuration contract for the CAN Transceiver Driver (CanTrcv).
use super::PlanDiagnostic;
use super::ecuc_helpers::{
    direct_containers, optional_bool_default, reject, single_container, single_module,
};
use super::ecum::EcuMContract;
use super::graph::Graph;
use super::schedule::{value, values};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

const CONFIG: &str = "CANTRCV_CONFIGURATION";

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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub can_if: Option<(String, u8)>,
    pub used: bool,
    pub init_sleep: bool,
    pub max_baudrate_kbps: u16,
    pub wakeup_by_bus_used: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wakeup_source_id: Option<u8>,
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
    ecum: Option<&EcuMContract>,
) -> Result<Option<CanTrcvContract>, Vec<PlanDiagnostic>> {
    let Some(module) = single_module(graph, "CanTrcv", "CANTRCV_INSTANCE_CAPACITY")? else {
        if let Some(node) = graph.containers("CanIfTrcvDrvCfg").first() {
            return Err(reject(graph, *node, CONFIG));
        }
        return Ok(None);
    };

    let general = single_container(graph, module, "CONTAINERS", "CanTrcvGeneral", CONFIG)?;
    let dev_error_detect =
        optional_bool_default(graph, general, "CanTrcvDevErrorDetect", false, CONFIG)?;
    let version_info_api =
        optional_bool_default(graph, general, "CanTrcvVersionInfoApi", false, CONFIG)?;
    let index = value(graph, general, "CanTrcvIndex", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
        .ok_or_else(|| reject(graph, general, CONFIG))?;
    let wakeup_by_polling = match value(graph, general, "CanTrcvWakeUpSupport", false) {
        Some("CANTRCV_WAKEUP_BY_POLLING") => true,
        Some("CANTRCV_WAKEUP_NOT_SUPPORTED") => false,
        _ => return Err(reject(graph, general, CONFIG)),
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

    let cfg_set = single_container(graph, module, "CONTAINERS", "CanTrcvConfigSet", CONFIG)?;
    let mut nodes = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "CanTrcvChannel");
    nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if nodes.is_empty() {
        return Err(reject(graph, cfg_set, CONFIG));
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
            .ok_or_else(|| reject(graph, node, CONFIG))?;
        if !seen_ids.insert(id) {
            return Err(reject(graph, node, "CANTRCV_CHANNEL_ID_DUPLICATE"));
        }
        let used = optional_bool_default(graph, node, "CanTrcvChannelUsed", true, CONFIG)?;
        if optional_bool_default(graph, node, "CanTrcvControlsPowerSupply", false, CONFIG)?
            || optional_bool_default(graph, node, "CanTrcvHwPnSupport", false, CONFIG)?
        {
            return Err(reject(graph, node, "TARGET_PARAMETER_UNSUPPORTED"));
        }
        let init_sleep = match value(graph, node, "CanTrcvInitState", false) {
            Some("CANTRCV_OP_MODE_SLEEP") => true,
            Some("CANTRCV_OP_MODE_STANDBY") => false,
            _ => return Err(reject(graph, node, CONFIG)),
        };
        let max_baudrate_kbps = value(graph, node, "CanTrcvMaxBaudrate", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u16::try_from(v).ok())
            .filter(|v| *v <= 20_000)
            .ok_or_else(|| reject(graph, node, CONFIG))?;
        let wakeup_by_bus_used =
            optional_bool_default(graph, node, "CanTrcvWakeupByBusUsed", false, CONFIG)?;
        let wakeup_source_id = match values(graph, node, "CanTrcvWakeupSourceRef", true).as_slice()
        {
            [] => None,
            [target] => {
                let Some(&source_id) = wakeup_sources.get(*target) else {
                    return Err(reject(graph, node, "CANTRCV_WAKEUP_SOURCE_REF"));
                };
                Some(source_id)
            }
            _ => return Err(reject(graph, node, CONFIG)),
        };
        channels.push(CanTrcvChannel {
            path: graph.elements[node].object.clone(),
            id,
            can_if: None,
            used,
            init_sleep,
            max_baudrate_kbps,
            wakeup_by_bus_used,
            wakeup_source_id,
        });
    }
    bind_can_if(graph, &mut channels)?;
    channels.sort_by_key(|ch| ch.id);

    Ok(Some(CanTrcvContract {
        dev_error_detect,
        version_info_api,
        index,
        wakeup_by_polling,
        channels,
    }))
}

fn bind_can_if(graph: &Graph, channels: &mut [CanTrcvChannel]) -> Result<(), Vec<PlanDiagnostic>> {
    if let Some(extra) = graph.containers("CanIfTrcvDrvCfg").get(1) {
        return Err(reject(graph, *extra, CONFIG));
    }
    let bindings = graph.containers("CanIfTrcvCfg");
    let mut ids = BTreeSet::new();
    for &node in bindings {
        let id = value(graph, node, "CanIfTrcvId", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|n| u8::try_from(n).ok())
            .filter(|id| usize::from(*id) < bindings.len() && ids.insert(*id))
            .ok_or_else(|| reject(graph, node, CONFIG))?;
        if optional_bool_default(graph, node, "CanIfTrcvWakeupSupport", false, CONFIG)? {
            return Err(reject(graph, node, "TARGET_PARAMETER_UNSUPPORTED"));
        }
        let target = value(graph, node, "CanIfTrcvCanTrcvRef", true);
        let channel = channels
            .iter_mut()
            .find(|ch| ch.used && ch.can_if.is_none() && Some(ch.path.as_str()) == target)
            .ok_or_else(|| reject(graph, node, CONFIG))?;
        channel.can_if = Some((graph.elements[node].object.clone(), id));
    }
    Ok(())
}
