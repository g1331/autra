//! Pre-compile configuration contract for the Pulse Width Modulation (Pwm) MCAL driver.
use super::PlanDiagnostic;
use super::ecuc_helpers::{
    direct_containers, optional_bool_default, reject, required_bool, single_container,
    single_module,
};
use super::graph::Graph;
use super::schedule::{definition_is, value};
use serde::Serialize;
use std::collections::BTreeSet;

const CONFIG: &str = "PWM_CONFIGURATION";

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

fn pwm_level(graph: &Graph, index: usize, name: &str) -> Result<bool, Vec<PlanDiagnostic>> {
    match value(graph, index, name, false) {
        Some("PWM_HIGH") => Ok(true),
        Some("PWM_LOW") => Ok(false),
        _ => Err(reject(graph, index, CONFIG)),
    }
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<Option<PwmContract>, Vec<PlanDiagnostic>> {
    let Some(module) = single_module(graph, "Pwm", "PWM_INSTANCE_CAPACITY")? else {
        return Ok(None);
    };

    let general = single_container(graph, module, "CONTAINERS", "PwmGeneral", CONFIG)?;
    let dev_error_detect =
        optional_bool_default(graph, general, "PwmDevErrorDetect", false, CONFIG)?;
    let _ = required_bool(graph, general, "PwmDutycycleUpdatedEndperiod", CONFIG)?;
    let _ = required_bool(graph, general, "PwmPeriodUpdatedEndperiod", CONFIG)?;
    let Some(index) =
        value(graph, general, "PwmIndex", false).and_then(crate::definitions::unsigned_integer)
    else {
        return Err(reject(graph, general, CONFIG));
    };
    if required_bool(graph, general, "PwmNotificationSupported", CONFIG)?
        || optional_bool_default(graph, general, "PwmLowPowerStatesSupport", false, CONFIG)?
        || optional_bool_default(
            graph,
            general,
            "PwmPowerStateAsynchTransitionMode",
            false,
            CONFIG,
        )?
    {
        return Err(reject(graph, general, "TARGET_PARAMETER_UNSUPPORTED"));
    }

    let opt = single_container(
        graph,
        module,
        "CONTAINERS",
        "PwmConfigurationOfOptApiServices",
        CONFIG,
    )?;
    let deinit_api = required_bool(graph, opt, "PwmDeInitApi", CONFIG)?;
    let get_output_state_api = required_bool(graph, opt, "PwmGetOutputState", CONFIG)?;
    let set_duty_cycle_api = required_bool(graph, opt, "PwmSetDutyCycle", CONFIG)?;
    let set_output_to_idle_api = required_bool(graph, opt, "PwmSetOutputToIdle", CONFIG)?;
    let set_period_and_duty_api = required_bool(graph, opt, "PwmSetPeriodAndDuty", CONFIG)?;
    let version_info_api = optional_bool_default(graph, opt, "PwmVersionInfoApi", false, CONFIG)?;

    let cfg_set = single_container(graph, module, "CONTAINERS", "PwmChannelConfigSet", CONFIG)?;
    let mut nodes = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "PwmChannel");
    nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if nodes.is_empty() {
        return Err(reject(graph, cfg_set, CONFIG));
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
            return Err(reject(graph, node, CONFIG));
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
            _ => return Err(reject(graph, node, CONFIG)),
        };
        if value(graph, node, "PwmNotification", false).is_some() {
            return Err(reject(graph, node, "TARGET_PARAMETER_UNSUPPORTED"));
        }
        let Some(default_duty_cycle) = value(graph, node, "PwmDutycycleDefault", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u16::try_from(v).ok())
            .filter(|v| *v <= 0x8000)
        else {
            return Err(reject(graph, node, CONFIG));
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
            return Err(reject(graph, node, CONFIG));
        };
        let raw_ticks = (period_sec * freq_hz).round();
        if !raw_ticks.is_finite() || raw_ticks < 0.0 || raw_ticks > f64::from(u32::MAX) {
            return Err(reject(graph, node, CONFIG));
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
