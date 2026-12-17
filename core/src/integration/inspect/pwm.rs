//! Pre-compile configuration contract for the Pulse Width Modulation (Pwm) MCAL driver.
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::BTreeSet;

/// Fixed driver channel slot capacity matching `PWM_MAX_CHANNELS` in `Pwm.h`.
pub(in crate::integration) const MAX_PWM_CHANNELS: usize = 16;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PwmContract {
    pub dev_error_detect: bool,
    pub index: u32,
    pub deinit_api: bool,
    pub get_output_state_api: bool,
    pub set_duty_cycle_api: bool,
    pub set_output_to_idle_api: bool,
    pub set_period_and_duty_api: bool,
    pub version_info_api: bool,
    pub channels: Vec<PwmChannel>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PwmChannel {
    pub path: String,
    pub id: u16,
    pub variable_period: bool,
    pub default_period_ticks: u32,
    pub default_duty_cycle: u16,
    pub polarity_high: bool,
    pub idle_high: bool,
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
        [_, second, ..] => Err(reject(graph, *second, "PWM_CONFIGURATION")),
        [] => Err(reject(graph, parent, "PWM_CONFIGURATION")),
    }
}

fn required_bool(graph: &Graph, index: usize, name: &str) -> Result<bool, Vec<PlanDiagnostic>> {
    match value(graph, index, name, false) {
        Some("true" | "1") => Ok(true),
        Some("false" | "0") => Ok(false),
        _ => Err(reject(graph, index, "PWM_CONFIGURATION")),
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
        _ => Err(reject(graph, index, "PWM_CONFIGURATION")),
    }
}

fn pwm_level(graph: &Graph, index: usize, name: &str) -> Result<bool, Vec<PlanDiagnostic>> {
    match value(graph, index, name, false) {
        Some("PWM_HIGH") => Ok(true),
        Some("PWM_LOW") => Ok(false),
        _ => Err(reject(graph, index, "PWM_CONFIGURATION")),
    }
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<Option<PwmContract>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "Pwm"))
        .collect();
    let module = match modules.as_slice() {
        [] => return Ok(None),
        [only] => *only,
        [_, second, ..] => return Err(reject(graph, *second, "PWM_INSTANCE_CAPACITY")),
    };

    let general = single_container(graph, module, "CONTAINERS", "PwmGeneral")?;
    let dev_error_detect = optional_bool_default(graph, general, "PwmDevErrorDetect", false)?;
    let _ = required_bool(graph, general, "PwmDutycycleUpdatedEndperiod")?;
    let _ = required_bool(graph, general, "PwmPeriodUpdatedEndperiod")?;
    let Some(index) =
        value(graph, general, "PwmIndex", false).and_then(crate::definitions::unsigned_integer)
    else {
        return Err(reject(graph, general, "PWM_CONFIGURATION"));
    };
    if required_bool(graph, general, "PwmNotificationSupported")?
        || optional_bool_default(graph, general, "PwmLowPowerStatesSupport", false)?
        || optional_bool_default(graph, general, "PwmPowerStateAsynchTransitionMode", false)?
    {
        return Err(reject(graph, general, "TARGET_PARAMETER_UNSUPPORTED"));
    }

    let opt = single_container(
        graph,
        module,
        "CONTAINERS",
        "PwmConfigurationOfOptApiServices",
    )?;
    let deinit_api = required_bool(graph, opt, "PwmDeInitApi")?;
    let get_output_state_api = required_bool(graph, opt, "PwmGetOutputState")?;
    let set_duty_cycle_api = required_bool(graph, opt, "PwmSetDutyCycle")?;
    let set_output_to_idle_api = required_bool(graph, opt, "PwmSetOutputToIdle")?;
    let set_period_and_duty_api = required_bool(graph, opt, "PwmSetPeriodAndDuty")?;
    let version_info_api = optional_bool_default(graph, opt, "PwmVersionInfoApi", false)?;

    let cfg_set = single_container(graph, module, "CONTAINERS", "PwmChannelConfigSet")?;
    let mut nodes = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "PwmChannel");
    nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if nodes.is_empty() {
        return Err(reject(graph, cfg_set, "PWM_CONFIGURATION"));
    }
    if let Some(overflow) = nodes.get(MAX_PWM_CHANNELS) {
        return Err(reject(graph, *overflow, "PWM_CHANNEL_CAPACITY"));
    }

    let mut seen_ids = BTreeSet::new();
    let mut channels = Vec::with_capacity(nodes.len());
    for node in nodes {
        let Some(id) = value(graph, node, "PwmChannelId", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u16::try_from(v).ok())
        else {
            return Err(reject(graph, node, "PWM_CONFIGURATION"));
        };
        if !seen_ids.insert(id) {
            return Err(reject(graph, node, "PWM_CHANNEL_ID_DUPLICATE"));
        }
        let variable_period = match value(graph, node, "PwmChannelClass", false) {
            None | Some("PWM_VARIABLE_PERIOD") => true,
            Some("PWM_FIXED_PERIOD") => false,
            Some("PWM_FIXED_PERIOD_SHIFTED") => {
                return Err(reject(graph, node, "TARGET_PARAMETER_UNSUPPORTED"));
            }
            _ => return Err(reject(graph, node, "PWM_CONFIGURATION")),
        };
        if value(graph, node, "PwmNotification", false).is_some() {
            return Err(reject(graph, node, "TARGET_PARAMETER_UNSUPPORTED"));
        }
        let Some(default_duty_cycle) = value(graph, node, "PwmDutycycleDefault", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u16::try_from(v).ok())
            .filter(|v| *v <= 0x8000)
        else {
            return Err(reject(graph, node, "PWM_CONFIGURATION"));
        };
        let idle_high = pwm_level(graph, node, "PwmIdleState")?;
        let polarity_high = pwm_level(graph, node, "PwmPolarity")?;
        let Some(clk_ref) = value(graph, node, "PwmMcuClockReferencePoint", true) else {
            return Err(reject(graph, node, "PWM_CLOCK_REFERENCE"));
        };
        let Some(clk_node) = graph.objects.get(clk_ref).copied() else {
            return Err(reject(graph, node, "PWM_CLOCK_REFERENCE"));
        };
        if !definition_is(graph, clk_node, "McuClockReferencePoint") {
            return Err(reject(graph, node, "PWM_CLOCK_REFERENCE"));
        }
        let Some(freq_hz) = value(graph, clk_node, "McuClockReferencePointFrequency", false)
            .and_then(|raw| raw.parse::<f64>().ok())
            .filter(|hz| hz.is_finite() && *hz > 0.0)
        else {
            return Err(reject(graph, node, "PWM_CLOCK_REFERENCE"));
        };
        let Some(period_sec) = value(graph, node, "PwmPeriodDefault", false)
            .and_then(|raw| raw.parse::<f64>().ok())
            .filter(|sec| sec.is_finite() && *sec >= 0.0)
        else {
            return Err(reject(graph, node, "PWM_CONFIGURATION"));
        };
        let raw_ticks = (period_sec * freq_hz).round();
        if !raw_ticks.is_finite() || raw_ticks < 0.0 || raw_ticks > f64::from(u32::MAX) {
            return Err(reject(graph, node, "PWM_CONFIGURATION"));
        }
        let default_period_ticks = raw_ticks as u32;
        channels.push(PwmChannel {
            path: graph.elements[node].object.clone(),
            id,
            variable_period,
            default_period_ticks,
            default_duty_cycle,
            polarity_high,
            idle_high,
        });
    }
    channels.sort_by_key(|ch| ch.id);

    Ok(Some(PwmContract {
        dev_error_detect,
        index,
        deinit_api,
        get_output_state_api,
        set_duty_cycle_api,
        set_output_to_idle_api,
        set_period_and_duty_api,
        version_info_api,
        channels,
    }))
}
