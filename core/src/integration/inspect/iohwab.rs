//! Pre-compile configuration contract for the I/O Hardware Abstraction (IoHwAb) module.
use super::adc::AdcContract;
use super::composition::{CompositionContract, data_symbol};
use super::dio::DioContract;
use super::graph::Graph;
use super::pwm::PwmContract;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic, short_name};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

/// Fixed per-category signal capacity matching `IOHWAB_MAX_SIGNALS` in `IoHwAb.h`.
pub(in crate::integration) const MAX_IOHWAB_SIGNALS: usize = 64;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IoHwAbContract {
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub digital_signals: Vec<IoHwAbDigitalSignal>,
    pub analog_signals: Vec<IoHwAbAnalogSignal>,
    pub pwm_signals: Vec<IoHwAbPwmSignal>,
    pub has_sr_bridge: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IoHwAbDigitalSignal {
    pub path: String,
    pub signal_id: u16,
    pub dio_channel_id: u32,
    pub output: bool,
    pub active_low: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rte_api_symbol: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IoHwAbAnalogSignal {
    pub path: String,
    pub signal_id: u16,
    pub adc_group_id: u16,
    pub channel_index: u16,
    pub group_channel_count: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rte_api_symbol: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IoHwAbPwmSignal {
    pub path: String,
    pub signal_id: u16,
    pub pwm_channel_id: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rte_api_symbol: Option<String>,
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
        [_, second, ..] => Err(reject(graph, *second, "IOHWAB_CONFIGURATION")),
        [] => Err(reject(graph, parent, "IOHWAB_CONFIGURATION")),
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
        _ => Err(reject(graph, index, "IOHWAB_CONFIGURATION")),
    }
}

fn resolve_sr_port(
    graph: &Graph,
    index: usize,
    composition: &CompositionContract,
    port_name: &str,
    expect_read: bool,
    allowed_native_types: &[&str],
) -> Result<String, Vec<PlanDiagnostic>> {
    let Some(service) = composition
        .components
        .iter()
        .find(|component| short_name(&component.component) == "IoHwAb")
    else {
        return Err(reject(graph, index, "IOHWAB_RTE_PORT_UNRESOLVED"));
    };
    let matching: Vec<_> = service
        .data_ports
        .iter()
        .filter(|port| short_name(&port.path) == port_name)
        .collect();
    let [port] = matching.as_slice() else {
        return Err(reject(graph, index, "IOHWAB_RTE_PORT_UNRESOLVED"));
    };
    let native = composition
        .types
        .iter()
        .find(|ty| ty.symbol == port.c_type)
        .map(|ty| ty.native_type.as_str())
        .unwrap_or(port.c_type.as_str());
    if port.read != expect_read
        || !port.array_initial.is_empty()
        || !port.record_members.is_empty()
        || !allowed_native_types.contains(&native)
    {
        return Err(reject(graph, index, "IOHWAB_RTE_PORT_TYPE"));
    }
    Ok(data_symbol(service, port))
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
    composition: &CompositionContract,
    dio: Option<&DioContract>,
    adc: Option<&AdcContract>,
    pwm: Option<&PwmContract>,
) -> Result<Option<IoHwAbContract>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "IoHwAb"))
        .collect();
    let module = match modules.as_slice() {
        [] => return Ok(None),
        [only] => *only,
        [_, second, ..] => return Err(reject(graph, *second, "IOHWAB_CONFIGURATION")),
    };

    let general = single_container(graph, module, "CONTAINERS", "IoHwAbGeneral")?;
    let dev_error_detect = optional_bool_default(graph, general, "IoHwAbDevErrorDetect", false)?;
    let version_info_api = optional_bool_default(graph, general, "IoHwAbVersionInfoApi", false)?;

    let cfg_set = single_container(graph, module, "CONTAINERS", "IoHwAbConfigSet")?;

    let dio_channels: BTreeMap<&str, u32> = dio
        .map(|c| {
            c.channels
                .iter()
                .map(|ch| (ch.path.as_str(), ch.id))
                .collect()
        })
        .unwrap_or_default();
    let adc_groups: BTreeMap<&str, (u16, u16)> = adc
        .map(|c| {
            c.groups
                .iter()
                .map(|g| (g.path.as_str(), (g.id, g.channel_ids.len() as u16)))
                .collect()
        })
        .unwrap_or_default();
    let pwm_channels: BTreeMap<&str, u16> = pwm
        .map(|c| {
            c.channels
                .iter()
                .map(|ch| (ch.path.as_str(), ch.id))
                .collect()
        })
        .unwrap_or_default();

    let mut dig_nodes = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "IoHwAbDigitalSignal");
    dig_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if let Some(overflow) = dig_nodes.get(MAX_IOHWAB_SIGNALS) {
        return Err(reject(graph, *overflow, "IOHWAB_SIGNAL_CAPACITY"));
    }
    let mut seen_dig = BTreeSet::new();
    let mut digital_signals = Vec::with_capacity(dig_nodes.len());
    let mut has_sr_bridge = false;

    for node in dig_nodes {
        let Some(signal_id) = value(graph, node, "IoHwAbSignalId", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u16::try_from(v).ok())
        else {
            return Err(reject(graph, node, "IOHWAB_CONFIGURATION"));
        };
        if !seen_dig.insert(signal_id) {
            return Err(reject(graph, node, "IOHWAB_SIGNAL_ID_DUPLICATE"));
        }
        let Some(ch_ref) = value(graph, node, "IoHwAbDioChannelRef", true) else {
            return Err(reject(graph, node, "IOHWAB_DIO_CHANNEL_REF"));
        };
        let Some(&dio_channel_id) = dio_channels.get(ch_ref) else {
            return Err(reject(graph, node, "IOHWAB_DIO_CHANNEL_REF"));
        };
        let output = match value(graph, node, "IoHwAbDirection", false) {
            Some("IOHWAB_INPUT") => false,
            Some("IOHWAB_OUTPUT") => true,
            _ => return Err(reject(graph, node, "IOHWAB_CONFIGURATION")),
        };
        let active_low = optional_bool_default(graph, node, "IoHwAbActiveLow", false)?;
        let rte_api_symbol = match value(graph, node, "IoHwAbRtePortName", false) {
            Some(port_name) => {
                has_sr_bridge = true;
                Some(resolve_sr_port(
                    graph,
                    node,
                    composition,
                    port_name,
                    output,
                    &["uint8", "boolean"],
                )?)
            }
            None => None,
        };
        digital_signals.push(IoHwAbDigitalSignal {
            path: graph.elements[node].object.clone(),
            signal_id,
            dio_channel_id,
            output,
            active_low,
            rte_api_symbol,
        });
    }
    digital_signals.sort_by_key(|s| s.signal_id);

    let mut ana_nodes = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "IoHwAbAnalogSignal");
    ana_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if let Some(overflow) = ana_nodes.get(MAX_IOHWAB_SIGNALS) {
        return Err(reject(graph, *overflow, "IOHWAB_SIGNAL_CAPACITY"));
    }
    let mut seen_ana = BTreeSet::new();
    let mut analog_signals = Vec::with_capacity(ana_nodes.len());
    for node in ana_nodes {
        let Some(signal_id) = value(graph, node, "IoHwAbSignalId", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u16::try_from(v).ok())
        else {
            return Err(reject(graph, node, "IOHWAB_CONFIGURATION"));
        };
        if !seen_ana.insert(signal_id) {
            return Err(reject(graph, node, "IOHWAB_SIGNAL_ID_DUPLICATE"));
        }
        let Some(grp_ref) = value(graph, node, "IoHwAbAdcGroupRef", true) else {
            return Err(reject(graph, node, "IOHWAB_ADC_GROUP_REF"));
        };
        let Some(&(adc_group_id, group_channel_count)) = adc_groups.get(grp_ref) else {
            return Err(reject(graph, node, "IOHWAB_ADC_GROUP_REF"));
        };
        let Some(channel_index) = value(graph, node, "IoHwAbAdcChannelIndex", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u16::try_from(v).ok())
            .filter(|idx| *idx < group_channel_count)
        else {
            return Err(reject(graph, node, "IOHWAB_ADC_CHANNEL_INDEX"));
        };
        let rte_api_symbol = match value(graph, node, "IoHwAbRtePortName", false) {
            Some(port_name) => {
                has_sr_bridge = true;
                Some(resolve_sr_port(
                    graph,
                    node,
                    composition,
                    port_name,
                    false,
                    &["uint16"],
                )?)
            }
            None => None,
        };
        analog_signals.push(IoHwAbAnalogSignal {
            path: graph.elements[node].object.clone(),
            signal_id,
            adc_group_id,
            channel_index,
            group_channel_count,
            rte_api_symbol,
        });
    }
    analog_signals.sort_by_key(|s| s.signal_id);

    let mut pwm_nodes = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "IoHwAbPwmSignal");
    pwm_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if let Some(overflow) = pwm_nodes.get(MAX_IOHWAB_SIGNALS) {
        return Err(reject(graph, *overflow, "IOHWAB_SIGNAL_CAPACITY"));
    }
    let mut seen_pwm = BTreeSet::new();
    let mut pwm_signals = Vec::with_capacity(pwm_nodes.len());
    for node in pwm_nodes {
        let Some(signal_id) = value(graph, node, "IoHwAbSignalId", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u16::try_from(v).ok())
        else {
            return Err(reject(graph, node, "IOHWAB_CONFIGURATION"));
        };
        if !seen_pwm.insert(signal_id) {
            return Err(reject(graph, node, "IOHWAB_SIGNAL_ID_DUPLICATE"));
        }
        let Some(ch_ref) = value(graph, node, "IoHwAbPwmChannelRef", true) else {
            return Err(reject(graph, node, "IOHWAB_PWM_CHANNEL_REF"));
        };
        let Some(&pwm_channel_id) = pwm_channels.get(ch_ref) else {
            return Err(reject(graph, node, "IOHWAB_PWM_CHANNEL_REF"));
        };
        let rte_api_symbol = match value(graph, node, "IoHwAbRtePortName", false) {
            Some(port_name) => {
                has_sr_bridge = true;
                Some(resolve_sr_port(
                    graph,
                    node,
                    composition,
                    port_name,
                    true,
                    &["uint16"],
                )?)
            }
            None => None,
        };
        pwm_signals.push(IoHwAbPwmSignal {
            path: graph.elements[node].object.clone(),
            signal_id,
            pwm_channel_id,
            rte_api_symbol,
        });
    }
    pwm_signals.sort_by_key(|s| s.signal_id);

    Ok(Some(IoHwAbContract {
        dev_error_detect,
        version_info_api,
        digital_signals,
        analog_signals,
        pwm_signals,
        has_sr_bridge,
    }))
}
