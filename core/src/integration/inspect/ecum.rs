//! Pre-compile configuration contract for the ECU State Manager (EcuM).
use super::component::decimal_scaled;
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

/// Capacity limits matching `EcuM.h`.
const MAX_USERS: usize = 32;
const MAX_SLEEP_MODES: usize = 16;
const MAX_RESET_MODES: usize = 16;
const MAX_WAKEUP_SOURCES: usize = 32;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EcuMContract {
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub main_function_period_ms: u32,
    pub ignore_wakeup_val_off_pre_os: bool,
    pub default_shutdown_target: EcuMShutdownTarget,
    pub default_shutdown_mode: u16,
    pub users: Vec<EcuMUser>,
    pub sleep_modes: Vec<EcuMSleepMode>,
    pub reset_modes: Vec<EcuMResetMode>,
    pub wakeup_sources: Vec<EcuMWakeupSource>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EcuMShutdownTarget {
    Sleep,
    Reset,
    Off,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EcuMUser {
    pub path: String,
    pub id: u8,
    pub godown_allowed: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EcuMSleepMode {
    pub path: String,
    pub id: u16,
    pub suspend: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EcuMResetMode {
    pub path: String,
    pub id: u16,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EcuMWakeupSource {
    pub path: String,
    pub id: u8,
    pub polling: bool,
    pub validation_timeout_cycles: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comm_channel: Option<u8>,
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
        [_, second, ..] => Err(reject(graph, *second, "ECUM_CONFIGURATION")),
        [] => Err(reject(graph, parent, "ECUM_CONFIGURATION")),
    }
}

fn optional_container(
    graph: &Graph,
    parent: usize,
    tag: &str,
    kind: &str,
) -> Result<Option<usize>, Vec<PlanDiagnostic>> {
    match direct_containers(graph, parent, tag, kind).as_slice() {
        [] => Ok(None),
        [only] => Ok(Some(*only)),
        [_, second, ..] => Err(reject(graph, *second, "ECUM_CONFIGURATION")),
    }
}

fn optional_bool_default_false(
    graph: &Graph,
    index: usize,
    name: &str,
) -> Result<bool, Vec<PlanDiagnostic>> {
    match values(graph, index, name, false).as_slice() {
        [] => Ok(false),
        ["true" | "1"] => Ok(true),
        ["false" | "0"] => Ok(false),
        _ => Err(reject(graph, index, "ECUM_CONFIGURATION")),
    }
}

fn required_bool(graph: &Graph, index: usize, name: &str) -> Result<bool, Vec<PlanDiagnostic>> {
    match value(graph, index, name, false) {
        Some("true" | "1") => Ok(true),
        Some("false" | "0") => Ok(false),
        _ => Err(reject(graph, index, "ECUM_CONFIGURATION")),
    }
}

fn parse_u8(graph: &Graph, index: usize, name: &str) -> Result<u8, Vec<PlanDiagnostic>> {
    value(graph, index, name, false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
        .ok_or_else(|| reject(graph, index, "ECUM_CONFIGURATION"))
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<Option<EcuMContract>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "EcuM"))
        .collect();
    let module = match modules.as_slice() {
        [] => return Ok(None),
        [only] => *only,
        [_, second, ..] => return Err(reject(graph, *second, "ECUM_CONFIGURATION")),
    };

    let general = single_container(graph, module, "CONTAINERS", "EcuMGeneral")?;
    let dev_error_detect = optional_bool_default_false(graph, general, "EcuMDevErrorDetect")?;
    let version_info_api = optional_bool_default_false(graph, general, "EcuMVersionInfoApi")?;
    let main_period_us = value(graph, general, "EcuMMainFunctionPeriod", false)
        .and_then(|raw| decimal_scaled(raw, 6))
        .filter(|us| *us > 0)
        .ok_or_else(|| reject(graph, general, "ECUM_CONFIGURATION"))?;
    let main_function_period_ms = u32::try_from(main_period_us.div_ceil(1_000))
        .ok()
        .filter(|ms| *ms > 0)
        .ok_or_else(|| reject(graph, general, "ECUM_CONFIGURATION"))?;

    if let Some(flex_general) = optional_container(graph, module, "CONTAINERS", "EcuMFlexGeneral")?
        && (required_bool(graph, flex_general, "EcuMAlarmClockPresent")?
            || optional_bool_default_false(graph, flex_general, "EcuMResetLoopDetection")?
            || optional_bool_default_false(graph, flex_general, "EcuMSetProgrammableInterrupts")?)
    {
        return Err(reject(graph, flex_general, "TARGET_PARAMETER_UNSUPPORTED"));
    }

    let cfg = single_container(graph, module, "CONTAINERS", "EcuMConfiguration")?;
    let common = single_container(graph, cfg, "SUB-CONTAINERS", "EcuMCommonConfiguration")?;
    let ignore_wakeup_val_off_pre_os =
        optional_bool_default_false(graph, common, "EcuMIgnoreWakeupEvValOffPreOS")?;

    let app_mode_ref = value(graph, common, "EcuMDefaultAppMode", true)
        .ok_or_else(|| reject(graph, common, "ECUM_CONFIGURATION"))?;
    if !graph
        .objects
        .get(app_mode_ref)
        .is_some_and(|idx| definition_is(graph, *idx, "OsAppMode"))
    {
        return Err(reject(graph, common, "ECUM_CONFIGURATION"));
    }
    let os_resources = values(graph, common, "EcuMOSResource", true);
    if os_resources.is_empty()
        || !os_resources.iter().all(|target| {
            graph
                .objects
                .get(*target)
                .is_some_and(|idx| definition_is(graph, *idx, "OsResource"))
        })
    {
        return Err(reject(graph, common, "ECUM_CONFIGURATION"));
    }

    let wakeup_sources = inspect_wakeup_sources(graph, common, main_period_us)?;
    let wakeup_paths: BTreeSet<&str> = wakeup_sources.iter().map(|s| s.path.as_str()).collect();
    let sleep_modes = inspect_sleep_modes(graph, common, &wakeup_paths)?;
    let sleep_map: BTreeMap<&str, u16> = sleep_modes
        .iter()
        .map(|mode| (mode.path.as_str(), mode.id))
        .collect();

    let (users, reset_modes) = inspect_flex_config(graph, cfg)?;
    let reset_map: BTreeMap<&str, u16> = reset_modes
        .iter()
        .map(|mode| (mode.path.as_str(), mode.id))
        .collect();

    let target_node =
        single_container(graph, common, "SUB-CONTAINERS", "EcuMDefaultShutdownTarget")?;
    let (default_shutdown_target, default_shutdown_mode) =
        inspect_default_target(graph, target_node, &sleep_map, &reset_map)?;

    Ok(Some(EcuMContract {
        dev_error_detect,
        version_info_api,
        main_function_period_ms,
        ignore_wakeup_val_off_pre_os,
        default_shutdown_target,
        default_shutdown_mode,
        users,
        sleep_modes,
        reset_modes,
        wakeup_sources,
    }))
}

fn inspect_wakeup_sources(
    graph: &Graph,
    common: usize,
    main_period_us: u128,
) -> Result<Vec<EcuMWakeupSource>, Vec<PlanDiagnostic>> {
    let mut nodes = direct_containers(graph, common, "SUB-CONTAINERS", "EcuMWakeupSource");
    nodes.sort_by_key(|index| &graph.elements[*index].object);
    if nodes.is_empty() {
        return Err(reject(graph, common, "ECUM_CONFIGURATION"));
    }
    if let Some(overflow) = nodes.get(MAX_WAKEUP_SOURCES) {
        return Err(reject(graph, *overflow, "ECUM_WAKEUP_CAPACITY"));
    }
    let mut seen_ids = BTreeSet::new();
    let mut result = Vec::with_capacity(nodes.len());
    for node in nodes {
        let id = parse_u8(graph, node, "EcuMWakeupSourceId")?;
        if !(5..=31).contains(&id) || !seen_ids.insert(id) {
            return Err(reject(graph, node, "ECUM_WAKEUP_SOURCE_ID"));
        }
        let polling = required_bool(graph, node, "EcuMWakeupSourcePolling")?;
        let validation_timeout_cycles =
            match values(graph, node, "EcuMValidationTimeout", false).as_slice() {
                [] => 0,
                [raw] => {
                    let us = decimal_scaled(raw, 6)
                        .ok_or_else(|| reject(graph, node, "ECUM_CONFIGURATION"))?;
                    if us == 0 {
                        0
                    } else {
                        u16::try_from(us.div_ceil(main_period_us))
                            .map_err(|_| reject(graph, node, "ECUM_CONFIGURATION"))?
                    }
                }
                _ => return Err(reject(graph, node, "ECUM_CONFIGURATION")),
            };
        let comm_refs = values(graph, node, "EcuMComMChannelRef", true);
        let comm_channel = match comm_refs.as_slice() {
            [] => None,
            [target] => {
                let Some(idx) = graph.objects.get(*target).copied() else {
                    return Err(reject(graph, node, "ECUM_CONFIGURATION"));
                };
                if !definition_is(graph, idx, "ComMChannel") {
                    return Err(reject(graph, node, "ECUM_CONFIGURATION"));
                }
                Some(parse_u8(graph, idx, "ComMChannelId")?)
            }
            _ => return Err(reject(graph, node, "TARGET_PARAMETER_UNSUPPORTED")),
        };
        result.push(EcuMWakeupSource {
            path: graph.elements[node].object.clone(),
            id,
            polling,
            validation_timeout_cycles,
            comm_channel,
        });
    }
    result.sort_by_key(|src| src.id);
    Ok(result)
}

fn inspect_sleep_modes(
    graph: &Graph,
    common: usize,
    wakeup_paths: &BTreeSet<&str>,
) -> Result<Vec<EcuMSleepMode>, Vec<PlanDiagnostic>> {
    let mut nodes = direct_containers(graph, common, "SUB-CONTAINERS", "EcuMSleepMode");
    nodes.sort_by_key(|index| &graph.elements[*index].object);
    if nodes.is_empty() {
        return Err(reject(graph, common, "ECUM_CONFIGURATION"));
    }
    if let Some(overflow) = nodes.get(MAX_SLEEP_MODES) {
        return Err(reject(graph, *overflow, "ECUM_SLEEP_MODE_CAPACITY"));
    }
    let mut seen_ids = BTreeSet::new();
    let mut modes = Vec::with_capacity(nodes.len());
    for node in nodes {
        let id = u16::from(parse_u8(graph, node, "EcuMSleepModeId")?);
        if !seen_ids.insert(id) {
            return Err(reject(graph, node, "ECUM_SLEEP_MODE_ID"));
        }
        let suspend = required_bool(graph, node, "EcuMSleepModeSuspend")?;
        let mcu_ref = value(graph, node, "EcuMSleepModeMcuModeRef", true)
            .ok_or_else(|| reject(graph, node, "ECUM_CONFIGURATION"))?;
        if !graph
            .objects
            .get(mcu_ref)
            .is_some_and(|idx| definition_is(graph, *idx, "McuModeSettingConf"))
        {
            return Err(reject(graph, node, "ECUM_CONFIGURATION"));
        }
        let masks = values(graph, node, "EcuMWakeupSourceMask", true);
        if masks.is_empty() || !masks.iter().all(|path| wakeup_paths.contains(*path)) {
            return Err(reject(graph, node, "ECUM_CONFIGURATION"));
        }
        modes.push(EcuMSleepMode {
            path: graph.elements[node].object.clone(),
            id,
            suspend,
        });
    }
    modes.sort_by_key(|mode| mode.id);
    Ok(modes)
}

fn inspect_flex_config(
    graph: &Graph,
    cfg: usize,
) -> Result<(Vec<EcuMUser>, Vec<EcuMResetMode>), Vec<PlanDiagnostic>> {
    let Some(flex) = optional_container(graph, cfg, "SUB-CONTAINERS", "EcuMFlexConfiguration")?
    else {
        return Ok((Vec::new(), Vec::new()));
    };
    let normal_mcu = value(graph, flex, "EcuMNormalMcuModeRef", true)
        .ok_or_else(|| reject(graph, flex, "ECUM_CONFIGURATION"))?;
    if !graph
        .objects
        .get(normal_mcu)
        .is_some_and(|idx| definition_is(graph, *idx, "McuModeSettingConf"))
    {
        return Err(reject(graph, flex, "ECUM_CONFIGURATION"));
    }

    let allowed_set =
        match optional_container(graph, flex, "SUB-CONTAINERS", "EcuMGoDownAllowedUsers")? {
            Some(node) => {
                let refs = values(graph, node, "EcuMGoDownAllowedUserRef", true);
                if refs.is_empty() {
                    return Err(reject(graph, node, "ECUM_CONFIGURATION"));
                }
                Some(refs.into_iter().collect::<BTreeSet<_>>())
            }
            None => None,
        };

    let mut user_nodes = direct_containers(graph, flex, "SUB-CONTAINERS", "EcuMFlexUserConfig");
    user_nodes.sort_by_key(|index| &graph.elements[*index].object);
    if user_nodes.is_empty() {
        return Err(reject(graph, flex, "ECUM_CONFIGURATION"));
    }
    if let Some(overflow) = user_nodes.get(MAX_USERS) {
        return Err(reject(graph, *overflow, "ECUM_USER_CAPACITY"));
    }
    let mut seen_users = BTreeSet::new();
    let mut users = Vec::with_capacity(user_nodes.len());
    for node in user_nodes {
        let id = parse_u8(graph, node, "EcuMFlexUser")?;
        if !seen_users.insert(id) {
            return Err(reject(graph, node, "ECUM_USER_ID"));
        }
        let path = graph.elements[node].object.clone();
        let godown_allowed = allowed_set
            .as_ref()
            .is_none_or(|allowed| allowed.contains(path.as_str()));
        users.push(EcuMUser {
            path,
            id,
            godown_allowed,
        });
    }
    users.sort_by_key(|u| u.id);

    let mut reset_nodes = direct_containers(graph, flex, "SUB-CONTAINERS", "EcuMResetMode");
    reset_nodes.sort_by_key(|index| &graph.elements[*index].object);
    if reset_nodes.is_empty() {
        return Err(reject(graph, flex, "ECUM_CONFIGURATION"));
    }
    if let Some(overflow) = reset_nodes.get(MAX_RESET_MODES) {
        return Err(reject(graph, *overflow, "ECUM_RESET_MODE_CAPACITY"));
    }
    let mut seen_resets = BTreeSet::new();
    let mut reset_modes = Vec::with_capacity(reset_nodes.len());
    for node in reset_nodes {
        let raw_id = parse_u8(graph, node, "EcuMResetModeId")?;
        if !seen_resets.insert(raw_id) {
            return Err(reject(graph, node, "ECUM_RESET_MODE_ID"));
        }
        reset_modes.push(EcuMResetMode {
            path: graph.elements[node].object.clone(),
            // SWS_EcuM_04040: reset modes occupy 256 + EcuMResetModeId.
            id: 256u16 + u16::from(raw_id),
        });
    }
    reset_modes.sort_by_key(|m| m.id);

    let cause_nodes = direct_containers(graph, flex, "SUB-CONTAINERS", "EcuMShutdownCause");
    if cause_nodes.is_empty() {
        return Err(reject(graph, flex, "ECUM_CONFIGURATION"));
    }
    let mut seen_causes = BTreeSet::new();
    for node in cause_nodes {
        let id = parse_u8(graph, node, "EcuMShutdownCauseId")?;
        if !seen_causes.insert(id) {
            return Err(reject(graph, node, "ECUM_SHUTDOWN_CAUSE_ID"));
        }
    }

    Ok((users, reset_modes))
}

fn inspect_default_target(
    graph: &Graph,
    target_node: usize,
    sleep_map: &BTreeMap<&str, u16>,
    reset_map: &BTreeMap<&str, u16>,
) -> Result<(EcuMShutdownTarget, u16), Vec<PlanDiagnostic>> {
    let target = match value(graph, target_node, "EcuMDefaultShutdownTarget", false) {
        Some("EcuMShutdownTargetOff") => EcuMShutdownTarget::Off,
        Some("EcuMShutdownTargetReset") => EcuMShutdownTarget::Reset,
        Some("EcuMShutdownTargetSleep") => EcuMShutdownTarget::Sleep,
        _ => return Err(reject(graph, target_node, "ECUM_CONFIGURATION")),
    };
    let sleep_ref = value(graph, target_node, "EcuMDefaultSleepModeRef", true)
        .ok_or_else(|| reject(graph, target_node, "ECUM_CONFIGURATION"))?;
    let Some(&sleep_id) = sleep_map.get(sleep_ref) else {
        return Err(reject(graph, target_node, "ECUM_CONFIGURATION"));
    };
    let reset_ref = value(graph, target_node, "EcuMDefaultResetModeRef", true)
        .ok_or_else(|| reject(graph, target_node, "ECUM_CONFIGURATION"))?;
    let Some(&reset_id) = reset_map.get(reset_ref) else {
        return Err(reject(graph, target_node, "ECUM_CONFIGURATION"));
    };
    let mode_id = match target {
        EcuMShutdownTarget::Sleep => sleep_id,
        EcuMShutdownTarget::Reset => reset_id,
        EcuMShutdownTarget::Off => 0,
    };
    Ok((target, mode_id))
}
