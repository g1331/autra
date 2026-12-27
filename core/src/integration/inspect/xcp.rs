//! Resolve a single XCP channel and its disjoint logical RAM windows.
use super::{
    PlanDiagnostic,
    can_runtime::{CommunicationRuntimeContract, route_controller},
    catalog::c_identifier,
    graph::Graph,
    mode::{containers, fail},
    routing::{GatewayEndpoint, single_frame_endpoint},
    schedule::{definition_is, value},
    short_name,
};

#[derive(Clone, Debug)]
pub struct Region {
    pub symbol: String,
    pub address: u32,
    pub size: u16,
    pub writable: bool,
}
#[derive(Clone, Debug)]
pub struct XcpContract {
    pub(in crate::integration) dev_error_detect: bool,
    pub rx: GatewayEndpoint,
    pub tx: GatewayEndpoint,
    pub rx_id: u16,
    pub tx_id: u16,
    pub regions: Vec<Region>,
}

fn endpoint(
    graph: &Graph,
    owner: usize,
    bus: &CommunicationRuntimeContract,
    receive: bool,
) -> Result<(GatewayEndpoint, u16, usize), Vec<PlanDiagnostic>> {
    let invalid = || fail(graph, owner, "XCP_PDU");
    let direction = if receive { "Rx" } else { "Tx" };
    let nodes = containers(graph, &format!("Xcp{direction}Pdu"));
    let [node] = nodes.as_slice() else {
        return Err(invalid());
    };
    let id = value(graph, *node, &format!("Xcp{direction}PduId"), false)
        .and_then(|v| v.parse().ok())
        .ok_or_else(invalid)?;
    let path = value(graph, *node, &format!("Xcp{direction}PduRef"), true).ok_or_else(invalid)?;
    let pdu = graph.index(path)?;
    let reference = format!("CanIf{direction}PduRef");
    let routes: Vec<_> = containers(graph, &format!("CanIf{direction}PduCfg"))
        .into_iter()
        .filter(|i| value(graph, *i, &reference, true) == Some(path))
        .collect();
    let [route] = routes.as_slice() else {
        return Err(invalid());
    };
    let endpoint = single_frame_endpoint(
        graph,
        pdu,
        *route,
        receive,
        &format!("CanIf{direction}PduId"),
        Some("XCP-PDU"),
    )?;
    let controller = route_controller(graph, *route, receive)?;
    if !graph.within(*node, owner)
        || !definition_is(graph, pdu, "Pdu")
        || endpoint.accepts_fd
        || !bus.channels.iter().any(|c| {
            c.physical_channel == endpoint.channel
                && c.controller == graph.elements[controller].object
        })
    {
        return Err(invalid());
    }
    Ok((endpoint, id, *node))
}

pub(super) fn inspect(
    graph: &Graph,
    bus: &CommunicationRuntimeContract,
) -> Result<Option<XcpContract>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|m| definition_is(graph, *m, "Xcp"))
        .collect();
    let Some(&module) = modules.first() else {
        return Ok(None);
    };
    let invalid = || fail(graph, module, "XCP_CONFIGURATION");
    let generals = containers(graph, "XcpGeneral");
    let configs = containers(graph, "XcpConfig");
    let ([general], [owner]) = (generals.as_slice(), configs.as_slice()) else {
        return Err(invalid());
    };
    let setting = |k| value(graph, *general, k, false);
    let dev_error_detect = match setting("XcpDevErrorDetect") {
        Some("true" | "1") => true,
        Some("false" | "0") => false,
        _ => return Err(invalid()),
    };
    if modules.len() != 1
        || !graph.within(*general, module)
        || !graph.within(*owner, module)
        || !matches!(setting("XcpFlashProgrammingEnabled"), Some("false" | "0"))
        || !matches!(setting("XcpOnCanEnabled"), Some("true" | "1"))
    {
        return Err(invalid());
    }
    let (rx, rx_id, rx_node) = endpoint(graph, *owner, bus, true)?;
    let (tx, tx_id, tx_node) = endpoint(graph, *owner, bus, false)?;
    let pdus = containers(graph, "XcpPdu");
    if pdus.len() > 2
        || pdus.iter().any(|pdu| {
            !graph.within(*pdu, *owner)
                || (!graph.within(rx_node, *pdu) && !graph.within(tx_node, *pdu))
        })
    {
        return Err(fail(graph, *owner, "XCP_PDU"));
    }
    if rx.channel != tx.channel
        || rx.can_id == tx.can_id
        || rx.length != tx.length
        || !matches!(rx.length, 8 | 12)
        || rx.fd_trigger != tx.fd_trigger
        || ["XcpMaxCto", "XcpMaxDto"]
            .iter()
            .any(|k| setting(k).and_then(|v| v.parse().ok()) != Some(rx.length))
    {
        return Err(invalid());
    }
    let mut regions = Vec::new();
    let mut names = std::collections::BTreeSet::new();
    for node in containers(graph, "AutraXcpMemoryRegion") {
        let bad = || fail(graph, node, "XCP_MEMORY_REGION");
        let field = |k| value(graph, node, k, false);
        let symbol = short_name(&graph.elements[node].object);
        let address: u32 = field("AutraXcpAddress")
            .and_then(|s| s.parse().ok())
            .ok_or_else(bad)?;
        let size: u16 = field("AutraXcpSize")
            .and_then(|s| s.parse().ok())
            .ok_or_else(bad)?;
        let writable = match field("AutraXcpWritable") {
            Some("true" | "1") => true,
            Some("false" | "0") => false,
            _ => return Err(bad()),
        };
        if !graph.within(node, *owner)
            || !c_identifier(symbol)
            || !names.insert(symbol)
            || size == 0
            || address.checked_add(u32::from(size) - 1).is_none()
        {
            return Err(bad());
        }
        regions.push(Region {
            symbol: format!("Xcp_Ram_{symbol}"),
            address,
            size,
            writable,
        });
    }
    regions.sort_by_key(|r| r.address);
    if regions.is_empty()
        || regions.len() > usize::from(u16::MAX)
        || regions
            .windows(2)
            .any(|pair| pair[1].address - pair[0].address < u32::from(pair[0].size))
    {
        return Err(fail(graph, *owner, "XCP_MEMORY_REGION"));
    }
    Ok(Some(XcpContract {
        dev_error_detect,
        rx,
        tx,
        rx_id,
        tx_id,
        regions,
    }))
}
