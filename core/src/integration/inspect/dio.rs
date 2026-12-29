//! Pre-compile configuration contract for the Digital Input/Output (Dio) MCAL driver.
use super::PlanDiagnostic;
use super::catalog::c_identifier;
use super::ecuc_helpers::{
    direct_containers, optional_bool_default, reject, required_bool, single_container,
    single_module,
};
use super::graph::Graph;
use super::schedule::value;
use serde::Serialize;
use std::collections::BTreeSet;

const CONFIG: &str = "DIO_CONFIGURATION";

/// Fixed driver capacity bounds matching `DIO_MAX_PORTS` and `DIO_MAX_CHANNELS` in `Dio.h`.
pub(in crate::integration) const MAX_DIO_PORTS: usize = 16;
pub(in crate::integration) const MAX_DIO_CHANNELS: usize = 64;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DioContract {
    pub dev_error_detect: bool,
    pub flip_channel_api: bool,
    pub version_info_api: bool,
    pub ports: Vec<DioPort>,
    pub channels: Vec<DioChannel>,
    pub channel_groups: Vec<DioChannelGroup>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DioPort {
    pub path: String,
    pub id: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DioChannel {
    pub path: String,
    pub id: u32,
    pub port_id: u32,
    pub bit_position: u8,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DioChannelGroup {
    pub path: String,
    pub identification: String,
    pub port_id: u32,
    pub mask: u32,
    pub offset: u8,
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<Option<DioContract>, Vec<PlanDiagnostic>> {
    let Some(module) = single_module(graph, "Dio", CONFIG)? else {
        return Ok(None);
    };

    let general = single_container(graph, module, "CONTAINERS", "DioGeneral", CONFIG)?;
    let dev_error_detect =
        optional_bool_default(graph, general, "DioDevErrorDetect", false, CONFIG)?;
    let flip_channel_api = required_bool(graph, general, "DioFlipChannelApi", CONFIG)?;
    if optional_bool_default(graph, general, "DioMaskedWritePortApi", false, CONFIG)? {
        return Err(reject(graph, general, "TARGET_PARAMETER_UNSUPPORTED"));
    }
    let version_info_api =
        optional_bool_default(graph, general, "DioVersionInfoApi", false, CONFIG)?;

    let cfg = single_container(graph, module, "CONTAINERS", "DioConfig", CONFIG)?;
    let mut port_nodes = direct_containers(graph, cfg, "SUB-CONTAINERS", "DioPort");
    port_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if port_nodes.is_empty() {
        return Err(reject(graph, cfg, CONFIG));
    }
    if let Some(overflow) = port_nodes.get(MAX_DIO_PORTS) {
        return Err(reject(graph, *overflow, "DIO_PORT_CAPACITY"));
    }

    let mut seen_ports = BTreeSet::new();
    let mut seen_channels = BTreeSet::new();
    let mut seen_groups = BTreeSet::new();
    let mut ports = Vec::with_capacity(port_nodes.len());
    let mut channels = Vec::new();
    let mut channel_groups = Vec::new();

    for port_node in port_nodes {
        let Some(port_id) = value(graph, port_node, "DioPortId", false)
            .and_then(crate::definitions::unsigned_integer)
        else {
            return Err(reject(graph, port_node, CONFIG));
        };
        if !seen_ports.insert(port_id) {
            return Err(reject(graph, port_node, "DIO_PORT_ID_DUPLICATE"));
        }
        ports.push(DioPort {
            path: graph.elements[port_node].object.clone(),
            id: port_id,
        });

        let mut seen_bits = BTreeSet::new();
        let mut ch_nodes = direct_containers(graph, port_node, "SUB-CONTAINERS", "DioChannel");
        ch_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
        for ch_node in ch_nodes {
            if channels.len() >= MAX_DIO_CHANNELS {
                return Err(reject(graph, ch_node, "DIO_CHANNEL_CAPACITY"));
            }
            let Some(id) = value(graph, ch_node, "DioChannelId", false)
                .and_then(crate::definitions::unsigned_integer)
            else {
                return Err(reject(graph, ch_node, CONFIG));
            };
            if !seen_channels.insert(id) {
                return Err(reject(graph, ch_node, "DIO_CHANNEL_ID_DUPLICATE"));
            }
            let bit_position = (id % 32) as u8;
            if !seen_bits.insert(bit_position) {
                return Err(reject(graph, ch_node, "DIO_CHANNEL_BIT_DUPLICATE"));
            }
            channels.push(DioChannel {
                path: graph.elements[ch_node].object.clone(),
                id,
                port_id,
                bit_position,
            });
        }

        let mut grp_nodes =
            direct_containers(graph, port_node, "SUB-CONTAINERS", "DioChannelGroup");
        grp_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
        for grp_node in grp_nodes {
            let Some(ident) = value(graph, grp_node, "DioChannelGroupIdentification", false) else {
                return Err(reject(graph, grp_node, CONFIG));
            };
            if !c_identifier(ident) || !seen_groups.insert(ident.to_owned()) {
                return Err(reject(graph, grp_node, "DIO_GROUP_IDENTIFICATION"));
            }
            let Some(mask) = value(graph, grp_node, "DioPortMask", false)
                .and_then(crate::definitions::unsigned_integer)
                .filter(|m| *m != 0)
            else {
                return Err(reject(graph, grp_node, CONFIG));
            };
            let Some(offset) = value(graph, grp_node, "DioPortOffset", false)
                .and_then(crate::definitions::unsigned_integer)
                .and_then(|v| u8::try_from(v).ok())
                .filter(|o| *o < 32)
            else {
                return Err(reject(graph, grp_node, CONFIG));
            };
            channel_groups.push(DioChannelGroup {
                path: graph.elements[grp_node].object.clone(),
                identification: ident.to_owned(),
                port_id,
                mask,
                offset,
            });
        }
    }

    ports.sort_by_key(|p| p.id);
    channels.sort_by_key(|c| c.id);
    channel_groups.sort_by(|a, b| a.identification.cmp(&b.identification));

    Ok(Some(DioContract {
        dev_error_detect,
        flip_channel_api,
        version_info_api,
        ports,
        channels,
        channel_groups,
    }))
}
