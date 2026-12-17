//! Pre-compile configuration contract for the Analog-to-Digital Converter (Adc) MCAL driver.
use super::catalog::c_identifier;
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

/// Fixed driver capacity bounds matching `Adc.h`.
pub(in crate::integration) const MAX_ADC_GROUPS: usize = 16;
pub(in crate::integration) const MAX_ADC_CHANNELS: usize = 64;
const MAX_GROUP_CHANNELS: usize = 16;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdcContract {
    pub dev_error_detect: bool,
    pub deinit_api: bool,
    pub enable_start_stop_group_api: bool,
    pub grp_notif_capability: bool,
    pub read_group_api: bool,
    pub version_info_api: bool,
    pub max_channel_resolution: u8,
    pub groups: Vec<AdcGroup>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdcGroup {
    pub path: String,
    pub id: u16,
    pub channel_ids: Vec<u16>,
    pub continuous: bool,
    pub streaming: bool,
    pub circular: bool,
    pub stream_num_samples: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notification: Option<String>,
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
        [_, second, ..] => Err(reject(graph, *second, "ADC_CONFIGURATION")),
        [] => Err(reject(graph, parent, "ADC_CONFIGURATION")),
    }
}

fn required_bool(graph: &Graph, index: usize, name: &str) -> Result<bool, Vec<PlanDiagnostic>> {
    match value(graph, index, name, false) {
        Some("true" | "1") => Ok(true),
        Some("false" | "0") => Ok(false),
        _ => Err(reject(graph, index, "ADC_CONFIGURATION")),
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
        _ => Err(reject(graph, index, "ADC_CONFIGURATION")),
    }
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<Option<AdcContract>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "Adc"))
        .collect();
    let module = match modules.as_slice() {
        [] => return Ok(None),
        [only] => *only,
        [_, second, ..] => return Err(reject(graph, *second, "ADC_CONFIGURATION")),
    };

    let general = single_container(graph, module, "CONTAINERS", "AdcGeneral")?;
    let deinit_api = required_bool(graph, general, "AdcDeInitApi")?;
    let dev_error_detect = optional_bool_default(graph, general, "AdcDevErrorDetect", false)?;
    let enable_start_stop_group_api = required_bool(graph, general, "AdcEnableStartStopGroupApi")?;
    let grp_notif_capability = required_bool(graph, general, "AdcGrpNotifCapability")?;
    let read_group_api = required_bool(graph, general, "AdcReadGroupApi")?;
    let version_info_api = optional_bool_default(graph, general, "AdcVersionInfoApi", false)?;

    if required_bool(graph, general, "AdcEnableLimitCheck")?
        || required_bool(graph, general, "AdcEnableQueuing")?
        || required_bool(graph, general, "AdcHwTriggerApi")?
        || optional_bool_default(graph, general, "AdcLowPowerStatesSupport", false)?
        || optional_bool_default(graph, general, "AdcPowerStateAsynchTransitionMode", false)?
        || value(graph, general, "AdcPriorityImplementation", false) != Some("ADC_PRIORITY_NONE")
        || value(graph, general, "AdcResultAlignment", false) != Some("ADC_ALIGN_RIGHT")
    {
        return Err(reject(graph, general, "TARGET_PARAMETER_UNSUPPORTED"));
    }

    let pub_info = single_container(graph, module, "CONTAINERS", "AdcPublishedInformation")?;
    if required_bool(graph, pub_info, "AdcChannelValueSigned")? {
        return Err(reject(graph, pub_info, "TARGET_PARAMETER_UNSUPPORTED"));
    }
    let _ = required_bool(graph, pub_info, "AdcGroupFirstChannelFixed")?;
    let Some(max_channel_resolution) = value(graph, pub_info, "AdcMaxChannelResolution", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
        .filter(|v| (1..=63).contains(v))
    else {
        return Err(reject(graph, pub_info, "ADC_CONFIGURATION"));
    };

    let cfg_set = single_container(graph, module, "CONTAINERS", "AdcConfigSet")?;
    let mut hw_units = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "AdcHwUnit");
    hw_units.sort_by_key(|idx| &graph.elements[*idx].object);
    if hw_units.is_empty() {
        return Err(reject(graph, cfg_set, "ADC_CONFIGURATION"));
    }

    let mut seen_group_ids = BTreeSet::new();
    let mut seen_channel_ids = BTreeSet::new();
    let mut groups = Vec::new();

    for unit in hw_units {
        let mut ch_nodes = direct_containers(graph, unit, "SUB-CONTAINERS", "AdcChannel");
        ch_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
        if ch_nodes.is_empty() {
            return Err(reject(graph, unit, "ADC_CONFIGURATION"));
        }
        let mut unit_channels = BTreeMap::new();
        for ch_node in ch_nodes {
            let Some(ch_id) = value(graph, ch_node, "AdcChannelId", false)
                .and_then(crate::definitions::unsigned_integer)
                .and_then(|v| u16::try_from(v).ok())
                .filter(|id| usize::from(*id) < MAX_ADC_CHANNELS)
            else {
                return Err(reject(graph, ch_node, "ADC_CHANNEL_CAPACITY"));
            };
            if !seen_channel_ids.insert(ch_id) {
                return Err(reject(graph, ch_node, "ADC_CHANNEL_ID_DUPLICATE"));
            }
            if optional_bool_default(graph, ch_node, "AdcChannelLimitCheck", false)? {
                return Err(reject(graph, ch_node, "TARGET_PARAMETER_UNSUPPORTED"));
            }
            if let Some(raw_res) = value(graph, ch_node, "AdcChannelResolution", false) {
                let Some(res) = crate::definitions::unsigned_integer(raw_res)
                    .and_then(|v| u8::try_from(v).ok())
                    .filter(|v| *v >= 1 && *v <= max_channel_resolution)
                else {
                    return Err(reject(graph, ch_node, "ADC_CONFIGURATION"));
                };
                let _ = res;
            }
            unit_channels.insert(graph.elements[ch_node].object.clone(), ch_id);
        }

        let mut grp_nodes = direct_containers(graph, unit, "SUB-CONTAINERS", "AdcGroup");
        grp_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
        if grp_nodes.is_empty() {
            return Err(reject(graph, unit, "ADC_CONFIGURATION"));
        }
        for grp_node in grp_nodes {
            if groups.len() >= MAX_ADC_GROUPS {
                return Err(reject(graph, grp_node, "ADC_GROUP_CAPACITY"));
            }
            let Some(group_id) = value(graph, grp_node, "AdcGroupId", false)
                .and_then(crate::definitions::unsigned_integer)
                .and_then(|v| u16::try_from(v).ok())
                .filter(|id| *id <= 1023)
            else {
                return Err(reject(graph, grp_node, "ADC_CONFIGURATION"));
            };
            if !seen_group_ids.insert(group_id) {
                return Err(reject(graph, grp_node, "ADC_GROUP_ID_DUPLICATE"));
            }
            if value(graph, grp_node, "AdcGroupTriggSrc", false) != Some("ADC_TRIGG_SRC_SW")
                || value(graph, grp_node, "AdcGroupPriority", false).is_some()
                || value(graph, grp_node, "AdcGroupReplacement", false).is_some()
                || value(graph, grp_node, "AdcHwTrigSignal", false).is_some()
                || value(graph, grp_node, "AdcHwTrigTimer", false).is_some()
            {
                return Err(reject(graph, grp_node, "TARGET_PARAMETER_UNSUPPORTED"));
            }
            let streaming = match value(graph, grp_node, "AdcGroupAccessMode", false) {
                Some("ADC_ACCESS_MODE_SINGLE") => false,
                Some("ADC_ACCESS_MODE_STREAMING") => true,
                _ => return Err(reject(graph, grp_node, "ADC_CONFIGURATION")),
            };
            let continuous = match value(graph, grp_node, "AdcGroupConversionMode", false) {
                Some("ADC_CONV_MODE_ONESHOT") => false,
                Some("ADC_CONV_MODE_CONTINUOUS") => true,
                _ => return Err(reject(graph, grp_node, "ADC_CONFIGURATION")),
            };
            let circular = match value(graph, grp_node, "AdcStreamingBufferMode", false) {
                Some("ADC_STREAM_BUFFER_LINEAR") => false,
                Some("ADC_STREAM_BUFFER_CIRCULAR") => true,
                _ => return Err(reject(graph, grp_node, "ADC_CONFIGURATION")),
            };
            let stream_num_samples =
                match values(graph, grp_node, "AdcStreamingNumSamples", false).as_slice() {
                    [] => 1u16,
                    [raw] => crate::definitions::unsigned_integer(raw)
                        .and_then(|v| u16::try_from(v).ok())
                        .filter(|v| (1..=255).contains(v))
                        .ok_or_else(|| reject(graph, grp_node, "ADC_CONFIGURATION"))?,
                    _ => return Err(reject(graph, grp_node, "ADC_CONFIGURATION")),
                };
            if !streaming && stream_num_samples != 1 {
                return Err(reject(graph, grp_node, "ADC_CONFIGURATION"));
            }
            let notification = match values(graph, grp_node, "AdcNotification", false).as_slice() {
                [] => None,
                [symbol] => {
                    if !grp_notif_capability || !c_identifier(symbol) {
                        return Err(reject(graph, grp_node, "ADC_NOTIFICATION_SYMBOL"));
                    }
                    Some((*symbol).to_owned())
                }
                _ => return Err(reject(graph, grp_node, "ADC_CONFIGURATION")),
            };
            let channel_refs = values(graph, grp_node, "AdcGroupDefinition", true);
            if channel_refs.is_empty() || channel_refs.len() > MAX_GROUP_CHANNELS {
                return Err(reject(graph, grp_node, "ADC_GROUP_CHANNELS"));
            }
            let mut channel_ids = Vec::with_capacity(channel_refs.len());
            for ch_ref in channel_refs {
                let Some(&ch_id) = unit_channels.get(ch_ref) else {
                    return Err(reject(graph, grp_node, "ADC_GROUP_CHANNELS"));
                };
                channel_ids.push(ch_id);
            }
            groups.push(AdcGroup {
                path: graph.elements[grp_node].object.clone(),
                id: group_id,
                channel_ids,
                continuous,
                streaming,
                circular,
                stream_num_samples,
                notification,
            });
        }
    }

    groups.sort_by_key(|g| g.id);

    Ok(Some(AdcContract {
        dev_error_detect,
        deinit_api,
        enable_start_stop_group_api,
        grp_notif_capability,
        read_group_api,
        version_info_api,
        max_channel_resolution,
        groups,
    }))
}
