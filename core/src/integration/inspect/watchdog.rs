//! Pre-compile configuration contracts for the Watchdog stack (Wdg, WdgIf, WdgM).
use super::component::decimal_scaled;
use super::graph::Graph;
use super::os_timing::Counter;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

const MAX_WDGIF_DEVICES: usize = 8;
const MAX_ENTITIES: usize = 16;
const MAX_ALIVE: usize = 16;
const MAX_DEADLINES: usize = 16;
const MAX_LOGICAL_GRAPHS: usize = 16;
const MAX_TRIGGERS: usize = 8;
const DEFAULT_TICK_NS: u128 = 1_000_000;

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchdogStackContract {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wdg: Option<WdgContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wdg_if: Option<WdgIfContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wdg_m: Option<WdgMContract>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WdgMode {
    Off,
    Slow,
    Fast,
}

impl WdgMode {
    pub(in crate::integration) fn c_literal(self) -> &'static str {
        match self {
            Self::Off => "WDGIF_OFF_MODE",
            Self::Slow => "WDGIF_SLOW_MODE",
            Self::Fast => "WDGIF_FAST_MODE",
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgContract {
    pub general_path: String,
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub disable_allowed: bool,
    pub index: u8,
    pub initial_timeout_ms: u16,
    pub max_timeout_ms: u16,
    pub default_mode: WdgMode,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgIfContract {
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub devices: Vec<WdgIfDevice>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgIfDevice {
    pub path: String,
    pub device_index: u8,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMContract {
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub enable_timeout_detection: bool,
    pub immediate_reset: bool,
    pub off_mode_enabled: bool,
    pub initial_mode_id: u8,
    pub entities: Vec<WdgMSupervisedEntity>,
    pub modes: Vec<WdgMMode>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMSupervisedEntity {
    pub path: String,
    pub id: u16,
    pub checkpoints: Vec<WdgMCheckpoint>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub os_counter_id: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub internal_graph: Option<WdgMLogicalGraph>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMCheckpoint {
    pub path: String,
    pub id: u16,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMMode {
    pub path: String,
    pub id: u8,
    pub expired_supervision_cycle_tol: u16,
    pub local_status_params: Vec<WdgMLocalStatusParam>,
    pub alive_supervisions: Vec<WdgMAliveRule>,
    pub deadlines: Vec<WdgMDeadlineRule>,
    pub logical_graphs: Vec<WdgMLogicalGraph>,
    pub triggers: Vec<WdgMTrigger>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMLocalStatusParam {
    pub se_id: u16,
    pub failed_alive_ref_cycle_tol: u8,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMAliveRule {
    pub se_id: u16,
    pub checkpoint_id: u16,
    pub expected_indications: u16,
    pub min_margin: u8,
    pub max_margin: u8,
    pub supervision_ref_cycle: u16,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMDeadlineRule {
    pub se_id: u16,
    pub start_cp_id: u16,
    pub stop_cp_id: u16,
    pub os_counter_id: u8,
    pub min_ticks: u32,
    pub max_ticks: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMLogicalNode {
    pub se_id: u16,
    pub checkpoint_id: u16,
    pub is_initial: bool,
    pub is_final: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMLogicalTransition {
    pub src_se_id: u16,
    pub src_cp_id: u16,
    pub dst_se_id: u16,
    pub dst_cp_id: u16,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMLogicalGraph {
    pub nodes: Vec<WdgMLogicalNode>,
    pub transitions: Vec<WdgMLogicalTransition>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WdgMTrigger {
    pub wdg_device_index: u8,
    pub wdg_mode: WdgMode,
    pub trigger_condition_ms: u16,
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
    code: &str,
) -> Result<usize, Vec<PlanDiagnostic>> {
    match direct_containers(graph, parent, tag, kind).as_slice() {
        [only] => Ok(*only),
        [_, second, ..] => Err(reject(graph, *second, code)),
        [] => Err(reject(graph, parent, code)),
    }
}

fn optional_bool_default_false(
    graph: &Graph,
    index: usize,
    name: &str,
    code: &str,
) -> Result<bool, Vec<PlanDiagnostic>> {
    match values(graph, index, name, false).as_slice() {
        [] => Ok(false),
        ["true" | "1"] => Ok(true),
        ["false" | "0"] => Ok(false),
        _ => Err(reject(graph, index, code)),
    }
}

fn required_bool(
    graph: &Graph,
    index: usize,
    name: &str,
    code: &str,
) -> Result<bool, Vec<PlanDiagnostic>> {
    match value(graph, index, name, false) {
        Some("true" | "1") => Ok(true),
        Some("false" | "0") => Ok(false),
        _ => Err(reject(graph, index, code)),
    }
}

fn parse_mode(
    graph: &Graph,
    index: usize,
    name: &str,
    code: &str,
) -> Result<WdgMode, Vec<PlanDiagnostic>> {
    match value(graph, index, name, false) {
        Some("WDGIF_OFF_MODE") => Ok(WdgMode::Off),
        Some("WDGIF_SLOW_MODE") => Ok(WdgMode::Slow),
        Some("WDGIF_FAST_MODE") => Ok(WdgMode::Fast),
        _ => Err(reject(graph, index, code)),
    }
}

fn parse_u8(
    graph: &Graph,
    index: usize,
    name: &str,
    code: &str,
) -> Result<u8, Vec<PlanDiagnostic>> {
    value(graph, index, name, false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
        .ok_or_else(|| reject(graph, index, code))
}

fn parse_u16(
    graph: &Graph,
    index: usize,
    name: &str,
    code: &str,
) -> Result<u16, Vec<PlanDiagnostic>> {
    value(graph, index, name, false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u16::try_from(v).ok())
        .ok_or_else(|| reject(graph, index, code))
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
    counters: &[Counter],
) -> Result<WatchdogStackContract, Vec<PlanDiagnostic>> {
    let wdg = inspect_wdg(graph)?;
    let wdg_if = inspect_wdg_if(graph, wdg.as_ref())?;
    let wdg_m = inspect_wdg_m(graph, wdg_if.as_ref(), counters)?;
    Ok(WatchdogStackContract { wdg, wdg_if, wdg_m })
}

fn inspect_wdg(graph: &Graph) -> Result<Option<WdgContract>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "Wdg"))
        .collect();
    let module = match modules.as_slice() {
        [] => return Ok(None),
        [only] => *only,
        [_, second, ..] => return Err(reject(graph, *second, "WDG_INSTANCE_CAPACITY")),
    };

    let general = single_container(
        graph,
        module,
        "CONTAINERS",
        "WdgGeneral",
        "WDG_CONFIGURATION",
    )?;
    let _pub_info = single_container(
        graph,
        module,
        "CONTAINERS",
        "WdgPublishedInformation",
        "WDG_CONFIGURATION",
    )?;
    let settings = single_container(
        graph,
        module,
        "CONTAINERS",
        "WdgSettingsConfig",
        "WDG_CONFIGURATION",
    )?;
    let _ = single_container(
        graph,
        settings,
        "SUB-CONTAINERS",
        "WdgSettingsFast",
        "WDG_CONFIGURATION",
    )?;
    let _ = single_container(
        graph,
        settings,
        "SUB-CONTAINERS",
        "WdgSettingsOff",
        "WDG_CONFIGURATION",
    )?;
    let _ = single_container(
        graph,
        settings,
        "SUB-CONTAINERS",
        "WdgSettingsSlow",
        "WDG_CONFIGURATION",
    )?;

    let dev_error_detect =
        optional_bool_default_false(graph, general, "WdgDevErrorDetect", "WDG_CONFIGURATION")?;
    let version_info_api =
        optional_bool_default_false(graph, general, "WdgVersionInfoApi", "WDG_CONFIGURATION")?;
    let disable_allowed = required_bool(graph, general, "WdgDisableAllowed", "WDG_CONFIGURATION")?;
    let index = parse_u8(graph, general, "WdgIndex", "WDG_CONFIGURATION")?;
    let initial_timeout_ms = value(graph, general, "WdgInitialTimeout", false)
        .and_then(|raw| decimal_scaled(raw, 3))
        .and_then(|ms| u16::try_from(ms).ok())
        .ok_or_else(|| reject(graph, general, "WDG_CONFIGURATION"))?;
    let max_timeout_ms = value(graph, general, "WdgMaxTimeout", false)
        .and_then(|raw| decimal_scaled(raw, 3))
        .and_then(|ms| u16::try_from(ms).ok())
        .filter(|ms| *ms > 0)
        .ok_or_else(|| reject(graph, general, "WDG_CONFIGURATION"))?;
    if initial_timeout_ms > max_timeout_ms {
        return Err(reject(graph, general, "WDG_TIMEOUT_RANGE"));
    }
    let default_mode = parse_mode(graph, settings, "WdgDefaultMode", "WDG_CONFIGURATION")?;
    if default_mode == WdgMode::Off && !disable_allowed {
        return Err(reject(graph, settings, "WDG_DISABLE_NOT_ALLOWED"));
    }

    Ok(Some(WdgContract {
        general_path: graph.elements[general].object.clone(),
        dev_error_detect,
        version_info_api,
        disable_allowed,
        index,
        initial_timeout_ms,
        max_timeout_ms,
        default_mode,
    }))
}

fn inspect_wdg_if(
    graph: &Graph,
    wdg: Option<&WdgContract>,
) -> Result<Option<WdgIfContract>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "WdgIf"))
        .collect();
    let module = match modules.as_slice() {
        [] => return Ok(None),
        [only] => *only,
        [_, second, ..] => return Err(reject(graph, *second, "WDGIF_CONFIGURATION")),
    };

    let general = single_container(
        graph,
        module,
        "CONTAINERS",
        "WdgIfGeneral",
        "WDGIF_CONFIGURATION",
    )?;
    let dev_error_detect =
        optional_bool_default_false(graph, general, "WdgIfDevErrorDetect", "WDGIF_CONFIGURATION")?;
    let version_info_api =
        optional_bool_default_false(graph, general, "WdgIfVersionInfoApi", "WDGIF_CONFIGURATION")?;

    let mut nodes = direct_containers(graph, module, "CONTAINERS", "WdgIfDevice");
    nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if nodes.is_empty() {
        return Err(reject(graph, module, "WDGIF_CONFIGURATION"));
    }
    if let Some(overflow) = nodes.get(MAX_WDGIF_DEVICES) {
        return Err(reject(graph, *overflow, "WDGIF_DEVICE_CAPACITY"));
    }

    let mut seen_ids = BTreeSet::new();
    let mut devices = Vec::with_capacity(nodes.len());
    for node in nodes {
        let device_index = parse_u8(graph, node, "WdgIfDeviceIndex", "WDGIF_CONFIGURATION")?;
        if !seen_ids.insert(device_index) {
            return Err(reject(graph, node, "WDGIF_DEVICE_ID_DUPLICATE"));
        }
        let driver_ref = value(graph, node, "WdgIfDriverRef", true)
            .ok_or_else(|| reject(graph, node, "WDGIF_DRIVER_REF"))?;
        if wdg.is_none_or(|driver| driver.general_path != driver_ref) {
            return Err(reject(graph, node, "WDGIF_DRIVER_REF"));
        }
        devices.push(WdgIfDevice {
            path: graph.elements[node].object.clone(),
            device_index,
        });
    }
    devices.sort_by_key(|dev| dev.device_index);

    Ok(Some(WdgIfContract {
        dev_error_detect,
        version_info_api,
        devices,
    }))
}

fn inspect_wdg_m(
    graph: &Graph,
    wdg_if: Option<&WdgIfContract>,
    counters: &[Counter],
) -> Result<Option<WdgMContract>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "WdgM"))
        .collect();
    let module = match modules.as_slice() {
        [] => return Ok(None),
        [only] => *only,
        [_, second, ..] => return Err(reject(graph, *second, "WDGM_CONFIGURATION")),
    };

    let general = single_container(
        graph,
        module,
        "CONTAINERS",
        "WdgMGeneral",
        "WDGM_CONFIGURATION",
    )?;
    let dev_error_detect =
        optional_bool_default_false(graph, general, "WdgMDevErrorDetect", "WDGM_CONFIGURATION")?;
    let version_info_api =
        optional_bool_default_false(graph, general, "WdgMVersionInfoApi", "WDGM_CONFIGURATION")?;
    let enable_timeout_detection = optional_bool_default_false(
        graph,
        general,
        "WdgMEnableTimeoutDetection",
        "WDGM_CONFIGURATION",
    )?;
    let immediate_reset =
        optional_bool_default_false(graph, general, "WdgMImmediateReset", "WDGM_CONFIGURATION")?;
    let off_mode_enabled =
        optional_bool_default_false(graph, general, "WdgMOffModeEnabled", "WDGM_CONFIGURATION")?;
    if value(graph, general, "WdgMSwClusterSupport", false) == Some("ENABLE_SW_CLUSTER_SUPPORT") {
        return Err(reject(graph, general, "TARGET_PARAMETER_UNSUPPORTED"));
    }

    let counter_map: BTreeMap<&str, (u8, u128)> = counters
        .iter()
        .map(|c| {
            (
                c.path.as_str(),
                (
                    c.id,
                    c.tick_nanoseconds
                        .map(u128::from)
                        .filter(|ns| *ns > 0)
                        .unwrap_or(DEFAULT_TICK_NS),
                ),
            )
        })
        .collect();

    let (entities, se_map, cp_map, se_counter_ns) =
        inspect_wdgm_entities(graph, general, &counter_map)?;
    let watchdog_map = inspect_wdgm_watchdogs(graph, general, wdg_if)?;

    let cfg_set = single_container(
        graph,
        module,
        "CONTAINERS",
        "WdgMConfigSet",
        "WDGM_CONFIGURATION",
    )?;
    let initial_mode_ref = value(graph, cfg_set, "WdgMInitialMode", true)
        .ok_or_else(|| reject(graph, cfg_set, "WDGM_CONFIGURATION"))?;
    let lookups = WdgMLookups {
        entities: &entities,
        se_map: &se_map,
        cp_map: &cp_map,
        se_counter_ns: &se_counter_ns,
        watchdog_map: &watchdog_map,
    };
    let modes = inspect_wdgm_modes(graph, cfg_set, off_mode_enabled, &lookups)?;
    let initial_mode_id = modes
        .iter()
        .find(|mode| mode.path == initial_mode_ref)
        .map(|mode| mode.id)
        .ok_or_else(|| reject(graph, cfg_set, "WDGM_CONFIGURATION"))?;

    Ok(Some(WdgMContract {
        dev_error_detect,
        version_info_api,
        enable_timeout_detection,
        immediate_reset,
        off_mode_enabled,
        initial_mode_id,
        entities,
        modes,
    }))
}

#[allow(clippy::type_complexity)]
fn inspect_wdgm_entities(
    graph: &Graph,
    general: usize,
    counter_map: &BTreeMap<&str, (u8, u128)>,
) -> Result<
    (
        Vec<WdgMSupervisedEntity>,
        BTreeMap<String, u16>,
        BTreeMap<String, (u16, u16)>,
        BTreeMap<u16, (u8, u128)>,
    ),
    Vec<PlanDiagnostic>,
> {
    let mut se_nodes = direct_containers(graph, general, "SUB-CONTAINERS", "WdgMSupervisedEntity");
    se_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if se_nodes.is_empty() {
        return Err(reject(graph, general, "WDGM_CONFIGURATION"));
    }
    if let Some(overflow) = se_nodes.get(MAX_ENTITIES) {
        return Err(reject(graph, *overflow, "WDGM_ENTITY_CAPACITY"));
    }
    let mut seen_se_ids = BTreeSet::new();
    let mut entities = Vec::with_capacity(se_nodes.len());
    let mut se_map = BTreeMap::new();
    let mut cp_map = BTreeMap::new();
    let mut se_counter_ns = BTreeMap::new();

    for node in se_nodes {
        let se_id = parse_u16(graph, node, "WdgMSupervisedEntityId", "WDGM_CONFIGURATION")?;
        if !seen_se_ids.insert(se_id) {
            return Err(reject(graph, node, "WDGM_ENTITY_ID_DUPLICATE"));
        }
        let se_path = graph.elements[node].object.clone();
        se_map.insert(se_path.clone(), se_id);

        let os_counter_id = match values(graph, node, "WdgMOSCounter", true).as_slice() {
            [] => None,
            [target] => {
                let Some(&(cid, tick_ns)) = counter_map.get(*target) else {
                    return Err(reject(graph, node, "WDGM_COUNTER_REF"));
                };
                se_counter_ns.insert(se_id, (cid, tick_ns));
                Some(cid)
            }
            _ => return Err(reject(graph, node, "WDGM_CONFIGURATION")),
        };

        let mut cp_nodes = direct_containers(graph, node, "SUB-CONTAINERS", "WdgMCheckpoint");
        cp_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
        if cp_nodes.is_empty() {
            return Err(reject(graph, node, "WDGM_CONFIGURATION"));
        }
        let mut seen_cps = BTreeSet::new();
        let mut checkpoints = Vec::with_capacity(cp_nodes.len());
        let mut local_cp_map = BTreeMap::new();
        for cp_node in cp_nodes {
            let cp_id = parse_u16(graph, cp_node, "WdgMCheckpointId", "WDGM_CONFIGURATION")?;
            if !seen_cps.insert(cp_id) {
                return Err(reject(graph, cp_node, "WDGM_CHECKPOINT_ID_DUPLICATE"));
            }
            let cp_path = graph.elements[cp_node].object.clone();
            cp_map.insert(cp_path.clone(), (se_id, cp_id));
            local_cp_map.insert(cp_path.clone(), cp_id);
            checkpoints.push(WdgMCheckpoint {
                path: cp_path,
                id: cp_id,
            });
        }
        checkpoints.sort_by_key(|cp| cp.id);

        let initials = values(graph, node, "WdgMInternalCheckpointInitialRef", true);
        let finals = values(graph, node, "WdgMInternallCheckpointFinalRef", true);
        let tr_nodes = direct_containers(graph, node, "SUB-CONTAINERS", "WdgMInternalTransition");
        let internal_graph = if !initials.is_empty() || !finals.is_empty() || !tr_nodes.is_empty() {
            let mut initial_set = BTreeSet::new();
            for r in initials {
                let Some(&cp_id) = local_cp_map.get(r) else {
                    return Err(reject(graph, node, "WDGM_LOGICAL_REF"));
                };
                initial_set.insert(cp_id);
            }
            let mut final_set = BTreeSet::new();
            for r in finals {
                let Some(&cp_id) = local_cp_map.get(r) else {
                    return Err(reject(graph, node, "WDGM_LOGICAL_REF"));
                };
                final_set.insert(cp_id);
            }
            let mut involved = BTreeSet::new();
            involved.extend(initial_set.iter().copied());
            involved.extend(final_set.iter().copied());
            let mut transitions = Vec::with_capacity(tr_nodes.len());
            for tr in tr_nodes {
                let src = value(graph, tr, "WdgMInternalTransitionSourceRef", true)
                    .and_then(|r| local_cp_map.get(r).copied())
                    .ok_or_else(|| reject(graph, tr, "WDGM_LOGICAL_REF"))?;
                let dst = value(graph, tr, "WdgMInternalTransitionDestRef", true)
                    .and_then(|r| local_cp_map.get(r).copied())
                    .ok_or_else(|| reject(graph, tr, "WDGM_LOGICAL_REF"))?;
                involved.insert(src);
                involved.insert(dst);
                transitions.push(WdgMLogicalTransition {
                    src_se_id: se_id,
                    src_cp_id: src,
                    dst_se_id: se_id,
                    dst_cp_id: dst,
                });
            }
            let nodes = involved
                .into_iter()
                .map(|cp_id| WdgMLogicalNode {
                    se_id,
                    checkpoint_id: cp_id,
                    is_initial: initial_set.contains(&cp_id),
                    is_final: final_set.contains(&cp_id),
                })
                .collect();
            Some(WdgMLogicalGraph { nodes, transitions })
        } else {
            None
        };

        entities.push(WdgMSupervisedEntity {
            path: se_path,
            id: se_id,
            checkpoints,
            os_counter_id,
            internal_graph,
        });
    }
    entities.sort_by_key(|se| se.id);
    Ok((entities, se_map, cp_map, se_counter_ns))
}

fn inspect_wdgm_watchdogs(
    graph: &Graph,
    general: usize,
    wdg_if: Option<&WdgIfContract>,
) -> Result<BTreeMap<String, u8>, Vec<PlanDiagnostic>> {
    let device_map: BTreeMap<&str, u8> = wdg_if
        .map(|contract| {
            contract
                .devices
                .iter()
                .map(|dev| (dev.path.as_str(), dev.device_index))
                .collect()
        })
        .unwrap_or_default();
    let mut nodes = direct_containers(graph, general, "SUB-CONTAINERS", "WdgMWatchdog");
    nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    let mut map = BTreeMap::new();
    for node in nodes {
        let dev_ref = value(graph, node, "WdgMWatchdogDeviceRef", true)
            .ok_or_else(|| reject(graph, node, "WDGM_WATCHDOG_REF"))?;
        let Some(&device_index) = device_map.get(dev_ref) else {
            return Err(reject(graph, node, "WDGM_WATCHDOG_REF"));
        };
        map.insert(graph.elements[node].object.clone(), device_index);
    }
    Ok(map)
}

struct WdgMLookups<'a> {
    entities: &'a [WdgMSupervisedEntity],
    se_map: &'a BTreeMap<String, u16>,
    cp_map: &'a BTreeMap<String, (u16, u16)>,
    se_counter_ns: &'a BTreeMap<u16, (u8, u128)>,
    watchdog_map: &'a BTreeMap<String, u8>,
}

fn inspect_wdgm_modes(
    graph: &Graph,
    cfg_set: usize,
    off_mode_enabled: bool,
    lookups: &WdgMLookups<'_>,
) -> Result<Vec<WdgMMode>, Vec<PlanDiagnostic>> {
    let entities = lookups.entities;
    let se_map = lookups.se_map;
    let cp_map = lookups.cp_map;
    let se_counter_ns = lookups.se_counter_ns;
    let watchdog_map = lookups.watchdog_map;
    let mut mode_nodes = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "WdgMMode");
    mode_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if mode_nodes.is_empty() {
        return Err(reject(graph, cfg_set, "WDGM_CONFIGURATION"));
    }
    let mut seen_mode_ids = BTreeSet::new();
    let mut modes = Vec::with_capacity(mode_nodes.len());
    for node in mode_nodes {
        let id = parse_u8(graph, node, "WdgMModeId", "WDGM_CONFIGURATION")?;
        if !seen_mode_ids.insert(id) {
            return Err(reject(graph, node, "WDGM_MODE_ID_DUPLICATE"));
        }
        let expired_supervision_cycle_tol = parse_u16(
            graph,
            node,
            "WdgMExpiredSupervisionCycleTol",
            "WDGM_CONFIGURATION",
        )?;

        let mut local_params = Vec::new();
        let mut active_se_ids = BTreeSet::new();
        for lp in direct_containers(graph, node, "SUB-CONTAINERS", "WdgMLocalStatusParams") {
            let se_id = value(graph, lp, "WdgMLocalStatusSupervisedEntityRef", true)
                .and_then(|r| se_map.get(r).copied())
                .ok_or_else(|| reject(graph, lp, "WDGM_CONFIGURATION"))?;
            let tol = parse_u8(
                graph,
                lp,
                "WdgMFailedAliveSupervisionRefCycleTol",
                "WDGM_CONFIGURATION",
            )?;
            active_se_ids.insert(se_id);
            local_params.push(WdgMLocalStatusParam {
                se_id,
                failed_alive_ref_cycle_tol: tol,
            });
        }
        local_params.sort_by_key(|p| p.se_id);

        let alive_nodes = direct_containers(graph, node, "SUB-CONTAINERS", "WdgMAliveSupervision");
        if let Some(overflow) = alive_nodes.get(MAX_ALIVE) {
            return Err(reject(graph, *overflow, "WDGM_ALIVE_CAPACITY"));
        }
        let mut alive_supervisions = Vec::with_capacity(alive_nodes.len());
        for alive in alive_nodes {
            let (se_id, checkpoint_id) =
                value(graph, alive, "WdgMAliveSupervisionCheckpointRef", true)
                    .and_then(|r| cp_map.get(r).copied())
                    .ok_or_else(|| reject(graph, alive, "WDGM_CONFIGURATION"))?;
            let expected_indications = parse_u16(
                graph,
                alive,
                "WdgMExpectedAliveIndications",
                "WDGM_CONFIGURATION",
            )?;
            let min_margin = parse_u8(graph, alive, "WdgMMinMargin", "WDGM_CONFIGURATION")?;
            let max_margin = parse_u8(graph, alive, "WdgMMaxMargin", "WDGM_CONFIGURATION")?;
            let supervision_ref_cycle = parse_u16(
                graph,
                alive,
                "WdgMSupervisionReferenceCycle",
                "WDGM_CONFIGURATION",
            )?;
            if supervision_ref_cycle == 0 {
                return Err(reject(graph, alive, "WDGM_CONFIGURATION"));
            }
            alive_supervisions.push(WdgMAliveRule {
                se_id,
                checkpoint_id,
                expected_indications,
                min_margin,
                max_margin,
                supervision_ref_cycle,
            });
        }

        let dl_nodes = direct_containers(graph, node, "SUB-CONTAINERS", "WdgMDeadlineSupervision");
        if let Some(overflow) = dl_nodes.get(MAX_DEADLINES) {
            return Err(reject(graph, *overflow, "WDGM_DEADLINE_CAPACITY"));
        }
        let mut deadlines = Vec::with_capacity(dl_nodes.len());
        for dl in dl_nodes {
            let (start_se, start_cp) = value(graph, dl, "WdgMDeadlineStartRef", true)
                .and_then(|r| cp_map.get(r).copied())
                .ok_or_else(|| reject(graph, dl, "WDGM_CONFIGURATION"))?;
            let (stop_se, stop_cp) = value(graph, dl, "WdgMDeadlineStopRef", true)
                .and_then(|r| cp_map.get(r).copied())
                .ok_or_else(|| reject(graph, dl, "WDGM_CONFIGURATION"))?;
            if start_se != stop_se {
                return Err(reject(graph, dl, "WDGM_DEADLINE_ENTITY_MISMATCH"));
            }
            let Some(&(os_counter_id, tick_ns)) = se_counter_ns.get(&start_se) else {
                return Err(reject(graph, dl, "WDGM_COUNTER_REF"));
            };
            let min_ns = value(graph, dl, "WdgMDeadlineMin", false)
                .and_then(|raw| decimal_scaled(raw, 9))
                .ok_or_else(|| reject(graph, dl, "WDGM_CONFIGURATION"))?;
            let max_ns = value(graph, dl, "WdgMDeadlineMax", false)
                .and_then(|raw| decimal_scaled(raw, 9))
                .ok_or_else(|| reject(graph, dl, "WDGM_CONFIGURATION"))?;
            if min_ns > max_ns {
                return Err(reject(graph, dl, "WDGM_DEADLINE_RANGE"));
            }
            let min_ticks = u32::try_from(min_ns / tick_ns)
                .map_err(|_| reject(graph, dl, "WDGM_CONFIGURATION"))?;
            let max_ticks = u32::try_from(max_ns.div_ceil(tick_ns))
                .map_err(|_| reject(graph, dl, "WDGM_CONFIGURATION"))?;
            deadlines.push(WdgMDeadlineRule {
                se_id: start_se,
                start_cp_id: start_cp,
                stop_cp_id: stop_cp,
                os_counter_id,
                min_ticks,
                max_ticks,
            });
        }

        // Combine internal graphs of active SEs with mode-specific external logical graphs.
        let mut logical_graphs: Vec<WdgMLogicalGraph> = entities
            .iter()
            .filter(|se| active_se_ids.contains(&se.id))
            .filter_map(|se| se.internal_graph.clone())
            .collect();
        for ext in direct_containers(
            graph,
            node,
            "SUB-CONTAINERS",
            "WdgMExternalLogicalSupervision",
        ) {
            let mut init_set = BTreeSet::new();
            for r in values(graph, ext, "WdgMExternalCheckpointInitialRef", true) {
                let Some(&pair) = cp_map.get(r) else {
                    return Err(reject(graph, ext, "WDGM_LOGICAL_REF"));
                };
                init_set.insert(pair);
            }
            let mut final_set = BTreeSet::new();
            for r in values(graph, ext, "WdgMExternalCheckpointFinalRef", true) {
                let Some(&pair) = cp_map.get(r) else {
                    return Err(reject(graph, ext, "WDGM_LOGICAL_REF"));
                };
                final_set.insert(pair);
            }
            let mut involved = BTreeSet::new();
            involved.extend(init_set.iter().copied());
            involved.extend(final_set.iter().copied());
            let mut transitions = Vec::new();
            for tr in direct_containers(graph, ext, "SUB-CONTAINERS", "WdgMExternalTransition") {
                let (src_se, src_cp) = value(graph, tr, "WdgMExternalTransitionSourceRef", true)
                    .and_then(|r| cp_map.get(r).copied())
                    .ok_or_else(|| reject(graph, tr, "WDGM_LOGICAL_REF"))?;
                let (dst_se, dst_cp) = value(graph, tr, "WdgMExternalTransitionDestRef", true)
                    .and_then(|r| cp_map.get(r).copied())
                    .ok_or_else(|| reject(graph, tr, "WDGM_LOGICAL_REF"))?;
                involved.insert((src_se, src_cp));
                involved.insert((dst_se, dst_cp));
                transitions.push(WdgMLogicalTransition {
                    src_se_id: src_se,
                    src_cp_id: src_cp,
                    dst_se_id: dst_se,
                    dst_cp_id: dst_cp,
                });
            }
            let nodes = involved
                .into_iter()
                .map(|(se_id, checkpoint_id)| WdgMLogicalNode {
                    se_id,
                    checkpoint_id,
                    is_initial: init_set.contains(&(se_id, checkpoint_id)),
                    is_final: final_set.contains(&(se_id, checkpoint_id)),
                })
                .collect();
            logical_graphs.push(WdgMLogicalGraph { nodes, transitions });
        }
        if logical_graphs.len() > MAX_LOGICAL_GRAPHS {
            return Err(reject(graph, node, "WDGM_LOGICAL_CAPACITY"));
        }

        let trigger_nodes = direct_containers(graph, node, "SUB-CONTAINERS", "WdgMTrigger");
        if let Some(overflow) = trigger_nodes.get(MAX_TRIGGERS) {
            return Err(reject(graph, *overflow, "WDGM_TRIGGER_CAPACITY"));
        }
        let mut triggers = Vec::with_capacity(trigger_nodes.len());
        for tr in trigger_nodes {
            let wdg_device_index = value(graph, tr, "WdgMTriggerWatchdogRef", true)
                .and_then(|r| watchdog_map.get(r).copied())
                .ok_or_else(|| reject(graph, tr, "WDGM_WATCHDOG_REF"))?;
            let wdg_mode = parse_mode(graph, tr, "WdgMWatchdogMode", "WDGM_CONFIGURATION")?;
            if wdg_mode == WdgMode::Off && !off_mode_enabled {
                return Err(reject(graph, tr, "WDGM_DISABLE_NOT_ALLOWED"));
            }
            let trigger_condition_ms =
                parse_u16(graph, tr, "WdgMTriggerConditionValue", "WDGM_CONFIGURATION")?;
            if trigger_condition_ms == 0 {
                return Err(reject(graph, tr, "WDGM_CONFIGURATION"));
            }
            triggers.push(WdgMTrigger {
                wdg_device_index,
                wdg_mode,
                trigger_condition_ms,
            });
        }

        modes.push(WdgMMode {
            path: graph.elements[node].object.clone(),
            id,
            expired_supervision_cycle_tol,
            local_status_params: local_params,
            alive_supervisions,
            deadlines,
            logical_graphs,
            triggers,
        });
    }
    modes.sort_by_key(|m| m.id);
    Ok(modes)
}
