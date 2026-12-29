//! Pre-compile configuration contract for the GPT MCAL channel driver.
use super::PlanDiagnostic;
use super::catalog::c_identifier;
use super::ecuc_helpers::{
    direct_containers, optional_bool_default, reject, required_bool, single_container,
    single_module,
};
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use serde::Serialize;
use std::collections::BTreeSet;

const CONFIG: &str = "GPT_CONFIGURATION";

/// Fixed driver channel slot capacity matching `GPT_MAX_CHANNELS` in `Gpt.h`.
pub(in crate::integration) const MAX_GPT_CHANNELS: usize = 16;
/// Maximum supported tick frequency (1 GHz), matching `GPT_MAX_FREQUENCY_HZ` in `Gpt.c`.
const MAX_GPT_FREQUENCY_HZ: u32 = 1_000_000_000;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GptContract {
    pub dev_error_detect: bool,
    pub deinit_api: bool,
    pub enable_disable_notification_api: bool,
    pub time_elapsed_api: bool,
    pub time_remaining_api: bool,
    pub version_info_api: bool,
    pub channels: Vec<GptChannel>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GptChannel {
    pub path: String,
    pub id: u32,
    pub continuous: bool,
    pub tick_frequency_hz: u32,
    pub tick_value_max: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notification: Option<String>,
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<Option<GptContract>, Vec<PlanDiagnostic>> {
    let Some(module) = single_module(graph, "Gpt", CONFIG)? else {
        return Ok(None);
    };

    let config_set = single_container(graph, module, "CONTAINERS", "GptChannelConfigSet", CONFIG)?;
    let opt_api = single_container(
        graph,
        module,
        "CONTAINERS",
        "GptConfigurationOfOptApiServices",
        CONFIG,
    )?;
    let driver = single_container(
        graph,
        module,
        "CONTAINERS",
        "GptDriverConfiguration",
        CONFIG,
    )?;

    let deinit_api = required_bool(graph, opt_api, "GptDeinitApi", CONFIG)?;
    let enable_disable_notification_api =
        required_bool(graph, opt_api, "GptEnableDisableNotificationApi", CONFIG)?;
    let time_elapsed_api = required_bool(graph, opt_api, "GptTimeElapsedApi", CONFIG)?;
    let time_remaining_api = required_bool(graph, opt_api, "GptTimeRemainingApi", CONFIG)?;
    let version_info_api =
        optional_bool_default(graph, opt_api, "GptVersionInfoApi", false, CONFIG)?;
    if required_bool(graph, opt_api, "GptWakeupFunctionalityApi", CONFIG)? {
        return Err(reject(graph, opt_api, "TARGET_PARAMETER_UNSUPPORTED"));
    }

    let dev_error_detect =
        optional_bool_default(graph, driver, "GptDevErrorDetect", false, CONFIG)?;
    if required_bool(graph, driver, "GptPredefTimer100us32bitEnable", CONFIG)?
        || required_bool(graph, driver, "GptReportWakeupSource", CONFIG)?
        || value(graph, driver, "GptPredefTimer1usEnablingGrade", false)
            != Some("GPT_PREDEF_TIMER_1US_DISABLED")
    {
        return Err(reject(graph, driver, "TARGET_PARAMETER_UNSUPPORTED"));
    }

    let clock_nodes = direct_containers(graph, driver, "SUB-CONTAINERS", "GptClockReferencePoint");
    if clock_nodes.is_empty() {
        return Err(reject(graph, driver, "GPT_CLOCK_REFERENCE"));
    }
    let mut clock_points = BTreeSet::new();
    for clock in clock_nodes {
        let Some(mcu_ref) = value(graph, clock, "GptClockReference", true) else {
            return Err(reject(graph, clock, "GPT_CLOCK_REFERENCE"));
        };
        let Some(target) = graph.objects.get(mcu_ref).copied() else {
            return Err(reject(graph, clock, "GPT_CLOCK_REFERENCE"));
        };
        if !definition_is(graph, target, "McuClockReferencePoint") {
            return Err(reject(graph, clock, "GPT_CLOCK_REFERENCE"));
        }
        clock_points.insert(graph.elements[clock].object.clone());
    }

    let mut channel_nodes = direct_containers(
        graph,
        config_set,
        "SUB-CONTAINERS",
        "GptChannelConfiguration",
    );
    channel_nodes.sort_by_key(|index| &graph.elements[*index].object);
    if channel_nodes.is_empty() {
        return Err(reject(graph, config_set, CONFIG));
    }
    if let Some(overflow) = channel_nodes.get(MAX_GPT_CHANNELS) {
        return Err(reject(graph, *overflow, "GPT_CHANNEL_CAPACITY"));
    }

    let mut seen_ids = BTreeSet::new();
    let mut channels = Vec::with_capacity(channel_nodes.len());
    for index in channel_nodes {
        let Some(id) = value(graph, index, "GptChannelId", false)
            .and_then(crate::definitions::unsigned_integer)
        else {
            return Err(reject(graph, index, CONFIG));
        };
        if !seen_ids.insert(id) {
            return Err(reject(graph, index, "GPT_CHANNEL_ID_DUPLICATE"));
        }
        let continuous = match value(graph, index, "GptChannelMode", false) {
            Some("GPT_CH_MODE_CONTINUOUS") => true,
            Some("GPT_CH_MODE_ONESHOT") => false,
            _ => return Err(reject(graph, index, CONFIG)),
        };
        let Some(tick_frequency_hz) = value(graph, index, "GptChannelTickFrequency", false)
            .and_then(|raw| super::component::decimal_scaled(raw, 0))
            .and_then(|hz| u32::try_from(hz).ok())
            .filter(|hz| (1..=MAX_GPT_FREQUENCY_HZ).contains(hz))
        else {
            return Err(reject(graph, index, "GPT_CHANNEL_FREQUENCY"));
        };
        let Some(tick_value_max) = value(graph, index, "GptChannelTickValueMax", false)
            .and_then(crate::definitions::unsigned_integer)
            .filter(|max| *max > 0)
        else {
            return Err(reject(graph, index, "GPT_CHANNEL_MAX_VALUE"));
        };
        if required_bool(graph, index, "GptEnableWakeup", CONFIG)? {
            return Err(reject(graph, index, "TARGET_PARAMETER_UNSUPPORTED"));
        }
        let Some(clk_ref) = value(graph, index, "GptChannelClkSrcRef", true) else {
            return Err(reject(graph, index, "GPT_CLOCK_REFERENCE"));
        };
        if !clock_points.contains(clk_ref) {
            return Err(reject(graph, index, "GPT_CLOCK_REFERENCE"));
        }
        let notification = match values(graph, index, "GptNotification", false).as_slice() {
            [] => None,
            [symbol] => {
                if !c_identifier(symbol) {
                    return Err(reject(graph, index, "GPT_NOTIFICATION_SYMBOL"));
                }
                Some((*symbol).to_owned())
            }
            _ => return Err(reject(graph, index, CONFIG)),
        };
        channels.push(GptChannel {
            path: graph.elements[index].object.clone(),
            id,
            continuous,
            tick_frequency_hz,
            tick_value_max,
            notification,
        });
    }
    channels.sort_by_key(|channel| channel.id);

    Ok(Some(GptContract {
        dev_error_detect,
        deinit_api,
        enable_disable_notification_api,
        time_elapsed_api,
        time_remaining_api,
        version_info_api,
        channels,
    }))
}
