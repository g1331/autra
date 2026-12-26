//! Pre-compile configuration contracts for the R24-11 LIN stack (Lin, LinTrcv, LinIf, LinSM).
use super::component::milliseconds;
use super::ecum::EcuMContract;
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

const MAX_LIN_CHANNELS: usize = 8;
// Shared runtime pool across all channels (LINIF_MAX_TX_BUFFERS).
const MAX_LINIF_TX_BUFFERS: u8 = 32;

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinStackContract {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lin: Option<LinContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lin_trcv: Option<LinTrcvContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lin_if: Option<LinIfContract>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lin_sm: Option<LinSMContract>,
}

impl LinStackContract {
    pub fn is_empty(&self) -> bool {
        self.lin.is_none()
            && self.lin_trcv.is_none()
            && self.lin_if.is_none()
            && self.lin_sm.is_none()
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinContract {
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub index: u8,
    pub timeout_duration: u16,
    pub channels: Vec<LinChannelContract>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinChannelContract {
    pub path: String,
    pub id: u8,
    pub baudrate: u32,
    pub wakeup_support: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wakeup_source_id: Option<u8>,
    pub clock_ref: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinTrcvContract {
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub index: u8,
    pub wakeup_support: bool,
    pub channels: Vec<LinTrcvChannelContract>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinTrcvChannelContract {
    pub path: String,
    pub id: u8,
    pub used: bool,
    pub wakeup_by_bus_used: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wakeup_source_id: Option<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LinIfFrameKind {
    Unconditional,
    Mrf,
    Srf,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LinIfFrameDirection {
    Tx,
    Rx,
    Internal,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinIfFrameContract {
    pub path: String,
    pub frame_id: u8,
    pub pid: u8,
    pub enhanced_checksum: bool,
    pub dl: u8,
    pub kind: LinIfFrameKind,
    pub direction: LinIfFrameDirection,
    pub tx_pdu_id: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tx_buffer_slot: Option<u8>,
    pub upper_pdu_id: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pdu_ref: Option<String>,
    pub use_trigger_transmit: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinIfScheduleEntryContract {
    pub entry_index: u8,
    pub frame_index: u16,
    pub delay_ticks: u16,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinIfScheduleContract {
    pub path: String,
    pub handle: u8,
    pub run_once: bool,
    pub continue_at_it_point: bool,
    pub entries: Vec<LinIfScheduleEntryContract>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinIfChannelContract {
    pub path: String,
    pub short_name: String,
    pub comm_channel_path: String,
    pub comm_channel_handle: u8,
    pub lin_channel_path: String,
    pub lin_channel_id: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trcv_channel_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trcv_channel_id: Option<u8>,
    pub main_period_ms: u32,
    pub frames: Vec<LinIfFrameContract>,
    pub schedules: Vec<LinIfScheduleContract>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinIfContract {
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub trcv_driver_supported: bool,
    pub channels: Vec<LinIfChannelContract>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinSMScheduleContract {
    pub path: String,
    pub index: u8,
    pub schedule_table_path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinSMChannelContract {
    pub path: String,
    pub comm_channel_path: String,
    pub comm_channel_handle: u8,
    pub confirmation_timeout_ticks: u32,
    pub trcv_passive_mode: bool,
    pub max_schedule_index: u8,
    pub schedules: Vec<LinSMScheduleContract>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinSMContract {
    pub dev_error_detect: bool,
    pub version_info_api: bool,
    pub main_period_ms: u32,
    pub repetition_max: u8,
    pub overwrite_pending_schedule: bool,
    pub channels: Vec<LinSMChannelContract>,
}

pub(crate) fn compute_lin_pid(frame_id: u8) -> u8 {
    let id = frame_id & 0x3F;
    let b0 = id & 1;
    let b1 = (id >> 1) & 1;
    let b2 = (id >> 2) & 1;
    let b3 = (id >> 3) & 1;
    let b4 = (id >> 4) & 1;
    let b5 = (id >> 5) & 1;
    let p0 = (b0 ^ b1 ^ b2 ^ b4) & 1;
    let p1 = ((b1 ^ b3 ^ b4 ^ b5) ^ 1) & 1;
    id | (p0 << 6) | (p1 << 7)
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

fn optional_bool_default(
    graph: &Graph,
    index: usize,
    name: &str,
    default: bool,
    code: &str,
) -> Result<bool, Vec<PlanDiagnostic>> {
    match values(graph, index, name, false).as_slice() {
        [] => Ok(default),
        ["true" | "1"] => Ok(true),
        ["false" | "0"] => Ok(false),
        _ => Err(reject(graph, index, code)),
    }
}

fn single_module(
    graph: &Graph,
    name: &str,
    cap_code: &str,
) -> Result<Option<usize>, Vec<PlanDiagnostic>> {
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, name))
        .collect();
    match modules.as_slice() {
        [] => Ok(None),
        [only] => Ok(Some(*only)),
        [_, second, ..] => Err(reject(graph, *second, cap_code)),
    }
}

fn inspect_lin(
    graph: &Graph,
    wakeup_sources: &BTreeMap<&str, u8>,
) -> Result<Option<LinContract>, Vec<PlanDiagnostic>> {
    let Some(module) = single_module(graph, "Lin", "LIN_INSTANCE_CAPACITY")? else {
        return Ok(None);
    };
    let general = single_container(
        graph,
        module,
        "CONTAINERS",
        "LinGeneral",
        "LIN_CONFIGURATION",
    )?;
    let dev_error_detect = optional_bool_default(
        graph,
        general,
        "LinDevErrorDetect",
        false,
        "LIN_CONFIGURATION",
    )?;
    let version_info_api = optional_bool_default(
        graph,
        general,
        "LinVersionInfoApi",
        false,
        "LIN_CONFIGURATION",
    )?;
    let index = value(graph, general, "LinIndex", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
        .ok_or_else(|| reject(graph, general, "LIN_CONFIGURATION"))?;
    let timeout_duration = value(graph, general, "LinTimeoutDuration", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u16::try_from(v).ok())
        .ok_or_else(|| reject(graph, general, "LIN_CONFIGURATION"))?;

    let global = single_container(
        graph,
        module,
        "CONTAINERS",
        "LinGlobalConfig",
        "LIN_CONFIGURATION",
    )?;
    let mut nodes = direct_containers(graph, global, "SUB-CONTAINERS", "LinChannel");
    nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if nodes.is_empty() {
        return Err(reject(graph, global, "LIN_CONFIGURATION"));
    }
    if let Some(overflow) = nodes.get(MAX_LIN_CHANNELS) {
        return Err(reject(graph, *overflow, "LIN_CHANNEL_CAPACITY"));
    }

    let mut seen_ids = BTreeSet::new();
    let mut channels = Vec::with_capacity(nodes.len());
    for node in nodes {
        match value(graph, node, "LinNodeType", false) {
            Some("MASTER") => {}
            Some("SLAVE") => return Err(reject(graph, node, "TARGET_PARAMETER_UNSUPPORTED")),
            _ => return Err(reject(graph, node, "LIN_CONFIGURATION")),
        }
        let id = value(graph, node, "LinChannelId", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u8::try_from(v).ok())
            .ok_or_else(|| reject(graph, node, "LIN_CONFIGURATION"))?;
        if !seen_ids.insert(id) {
            return Err(reject(graph, node, "LIN_CHANNEL_ID_DUPLICATE"));
        }
        let baudrate = value(graph, node, "LinChannelBaudRate", false)
            .and_then(crate::definitions::unsigned_integer)
            .filter(|&v| (1000..=20_000).contains(&v))
            .ok_or_else(|| reject(graph, node, "LIN_CONFIGURATION"))?;
        let wakeup_support = optional_bool_default(
            graph,
            node,
            "LinChannelWakeupSupport",
            false,
            "LIN_CONFIGURATION",
        )?;
        let clock_ref = value(graph, node, "LinClockRef", true)
            .filter(|target| {
                graph
                    .objects
                    .get(*target)
                    .is_some_and(|idx| definition_is(graph, *idx, "McuClockReferencePoint"))
            })
            .ok_or_else(|| reject(graph, node, "LIN_CLOCK_REF"))?
            .to_owned();
        let wakeup_source_id =
            match values(graph, node, "LinChannelEcuMWakeupSource", true).as_slice() {
                [] => None,
                [target] => {
                    let Some(&source_id) = wakeup_sources.get(*target) else {
                        return Err(reject(graph, node, "LIN_WAKEUP_SOURCE_REF"));
                    };
                    Some(source_id)
                }
                _ => return Err(reject(graph, node, "LIN_CONFIGURATION")),
            };
        channels.push(LinChannelContract {
            path: graph.elements[node].object.clone(),
            id,
            baudrate,
            wakeup_support,
            wakeup_source_id,
            clock_ref,
        });
    }
    channels.sort_by_key(|ch| ch.id);
    Ok(Some(LinContract {
        dev_error_detect,
        version_info_api,
        index,
        timeout_duration,
        channels,
    }))
}

fn inspect_lin_trcv(
    graph: &Graph,
    wakeup_sources: &BTreeMap<&str, u8>,
) -> Result<Option<LinTrcvContract>, Vec<PlanDiagnostic>> {
    let Some(module) = single_module(graph, "LinTrcv", "LINTRCV_INSTANCE_CAPACITY")? else {
        return Ok(None);
    };
    let general = single_container(
        graph,
        module,
        "CONTAINERS",
        "LinTrcvGeneral",
        "LINTRCV_CONFIGURATION",
    )?;
    let dev_error_detect = optional_bool_default(
        graph,
        general,
        "LinTrcvDevErrorDetect",
        false,
        "LINTRCV_CONFIGURATION",
    )?;
    let version_info_api = optional_bool_default(
        graph,
        general,
        "LinTrcvVersionInfoApi",
        false,
        "LINTRCV_CONFIGURATION",
    )?;
    let wakeup_support = optional_bool_default(
        graph,
        general,
        "LinTrcvWakeUpSupport",
        false,
        "LINTRCV_CONFIGURATION",
    )?;
    let index = value(graph, general, "LinTrcvIndex", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
        .ok_or_else(|| reject(graph, general, "LINTRCV_CONFIGURATION"))?;

    let mut nodes = direct_containers(graph, module, "CONTAINERS", "LinTrcvChannel");
    nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if nodes.is_empty() {
        return Err(reject(graph, module, "LINTRCV_CONFIGURATION"));
    }
    if let Some(overflow) = nodes.get(MAX_LIN_CHANNELS) {
        return Err(reject(graph, *overflow, "LINTRCV_CHANNEL_CAPACITY"));
    }

    let mut seen_ids = BTreeSet::new();
    let mut channels = Vec::with_capacity(nodes.len());
    for node in nodes {
        let id = value(graph, node, "LinTrcvChannelId", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|v| u8::try_from(v).ok())
            .ok_or_else(|| reject(graph, node, "LINTRCV_CONFIGURATION"))?;
        if !seen_ids.insert(id) {
            return Err(reject(graph, node, "LINTRCV_CHANNEL_ID_DUPLICATE"));
        }
        let used = optional_bool_default(
            graph,
            node,
            "LinTrcvChannelUsed",
            true,
            "LINTRCV_CONFIGURATION",
        )?;
        let wakeup_by_bus_used = optional_bool_default(
            graph,
            node,
            "LinTrcvWakeupByBusUsed",
            false,
            "LINTRCV_CONFIGURATION",
        )?;
        let wakeup_source_id = match values(graph, node, "LinTrcvWakeupSourceRef", true).as_slice()
        {
            [] => None,
            [target] => {
                let Some(&source_id) = wakeup_sources.get(*target) else {
                    return Err(reject(graph, node, "LINTRCV_WAKEUP_SOURCE_REF"));
                };
                Some(source_id)
            }
            _ => return Err(reject(graph, node, "LINTRCV_CONFIGURATION")),
        };
        channels.push(LinTrcvChannelContract {
            path: graph.elements[node].object.clone(),
            id,
            used,
            wakeup_by_bus_used,
            wakeup_source_id,
        });
    }
    channels.sort_by_key(|ch| ch.id);
    Ok(Some(LinTrcvContract {
        dev_error_detect,
        version_info_api,
        index,
        wakeup_support,
        channels,
    }))
}

fn pdu_length_for(graph: &Graph, pdu_path: &str) -> Option<u8> {
    let idx = *graph.objects.get(pdu_path)?;
    if !definition_is(graph, idx, "Pdu") {
        return None;
    }
    value(graph, idx, "PduLength", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
        .filter(|&len| (1..=8).contains(&len))
}

// Keep the explicit NULL_SCHEDULE for reference validation, even though
// LinIf implements handle zero implicitly and emits no table for it.
type ScheduleTables<'a> = BTreeMap<u8, BTreeMap<u8, &'a str>>;

fn inspect_lin_if<'a>(
    graph: &'a Graph,
    lin: Option<&LinContract>,
    lin_trcv: Option<&LinTrcvContract>,
    comm_lin_channels: &BTreeMap<String, u8>,
    tables: &mut ScheduleTables<'a>,
) -> Result<Option<LinIfContract>, Vec<PlanDiagnostic>> {
    let Some(module) = single_module(graph, "LinIf", "LINIF_INSTANCE_CAPACITY")? else {
        return Ok(None);
    };
    let general = single_container(
        graph,
        module,
        "CONTAINERS",
        "LinIfGeneral",
        "LINIF_CONFIGURATION",
    )?;
    for unsupported in [
        "LinIfBusMirroringSupported",
        "LinIfMultipleDriversSupported",
        "LinIfMultipleTrcvDriverSupported",
        "LinIfNcOptionalRequestSupported",
        "LinIfTpSupported",
    ] {
        if optional_bool_default(graph, general, unsupported, false, "LINIF_CONFIGURATION")? {
            return Err(reject(graph, general, "TARGET_PARAMETER_UNSUPPORTED"));
        }
    }
    let dev_error_detect = optional_bool_default(
        graph,
        general,
        "LinIfDevErrorDetect",
        false,
        "LINIF_CONFIGURATION",
    )?;
    let version_info_api = optional_bool_default(
        graph,
        general,
        "LinIfVersionInfoApi",
        false,
        "LINIF_CONFIGURATION",
    )?;
    let trcv_driver_supported = optional_bool_default(
        graph,
        general,
        "LinIfTrcvDriverSupported",
        false,
        "LINIF_CONFIGURATION",
    )?;

    let lin_channels: BTreeMap<&str, u8> = lin
        .map(|c| {
            c.channels
                .iter()
                .map(|ch| (ch.path.as_str(), ch.id))
                .collect()
        })
        .unwrap_or_default();
    let trcv_channels: BTreeMap<&str, u8> = lin_trcv
        .map(|c| {
            c.channels
                .iter()
                .map(|ch| (ch.path.as_str(), ch.id))
                .collect()
        })
        .unwrap_or_default();

    let global = single_container(
        graph,
        module,
        "CONTAINERS",
        "LinIfGlobalConfig",
        "LINIF_CONFIGURATION",
    )?;
    let mut ch_nodes = direct_containers(graph, global, "SUB-CONTAINERS", "LinIfChannel");
    ch_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if ch_nodes.is_empty() {
        return Err(reject(graph, global, "LINIF_CONFIGURATION"));
    }
    if let Some(overflow) = ch_nodes.get(MAX_LIN_CHANNELS) {
        return Err(reject(graph, *overflow, "LINIF_CHANNEL_CAPACITY"));
    }

    let mut channels = Vec::with_capacity(ch_nodes.len());
    let mut seen_comm = BTreeSet::new();
    let mut seen_tx_ids = BTreeSet::new();
    let mut next_upper_rx = 0u16;
    let mut tx_count = 0u8;
    for ch_node in ch_nodes {
        let short_name = graph
            .text(ch_node, "SHORT-NAME")
            .filter(|name| super::catalog::c_identifier(name))
            .ok_or_else(|| reject(graph, ch_node, "LINIF_CONFIGURATION"))?
            .to_owned();
        let main_period_ms = value(graph, ch_node, "LinIfMainFunctionPeriod", false)
            .and_then(milliseconds)
            .filter(|&ms| ms > 0)
            .ok_or_else(|| reject(graph, ch_node, "LINIF_CONFIGURATION"))?;
        for ul_param in ["LinIfGotoSleepConfirmationUL", "LinIfWakeupConfirmationUL"] {
            if value(graph, ch_node, ul_param, false) != Some("LIN_SM") {
                return Err(reject(graph, ch_node, "TARGET_PARAMETER_UNSUPPORTED"));
            }
        }
        if matches!(
            value(graph, ch_node, "LinIfScheduleRequestConfirmationUL", false),
            Some("CDD")
        ) {
            return Err(reject(graph, ch_node, "TARGET_PARAMETER_UNSUPPORTED"));
        }
        let lin_channel_path = value(graph, ch_node, "LinIfChannelRef", true)
            .ok_or_else(|| reject(graph, ch_node, "LINIF_CHANNEL_REF"))?;
        let Some(&lin_channel_id) = lin_channels.get(lin_channel_path) else {
            return Err(reject(graph, ch_node, "LINIF_CHANNEL_REF"));
        };
        let comm_channel_path = value(graph, ch_node, "LinIfComMNetworkHandleRef", true)
            .ok_or_else(|| reject(graph, ch_node, "LINIF_COMM_REF"))?;
        let Some(&comm_channel_handle) = comm_lin_channels.get(comm_channel_path) else {
            return Err(reject(graph, ch_node, "LINIF_COMM_REF"));
        };
        if !seen_comm.insert(comm_channel_handle) {
            return Err(reject(graph, ch_node, "LINIF_COMM_DUPLICATE"));
        }

        let node_type = single_container(
            graph,
            ch_node,
            "SUB-CONTAINERS",
            "LinIfNodeType",
            "LINIF_CONFIGURATION",
        )?;
        if !direct_containers(graph, node_type, "SUB-CONTAINERS", "LinIfSlave").is_empty() {
            return Err(reject(graph, node_type, "TARGET_PARAMETER_UNSUPPORTED"));
        }
        let _master = single_container(
            graph,
            node_type,
            "SUB-CONTAINERS",
            "LinIfMaster",
            "LINIF_CONFIGURATION",
        )?;

        let trcv_cfgs = direct_containers(
            graph,
            ch_node,
            "SUB-CONTAINERS",
            "LinIfTransceiverDrvConfig",
        );
        let (trcv_channel_path, trcv_channel_id) = match trcv_cfgs.as_slice() {
            [] => (None, None),
            [trcv_cfg] => {
                if !trcv_driver_supported {
                    return Err(reject(graph, *trcv_cfg, "LINIF_TRCV_REF"));
                }
                let target = value(graph, *trcv_cfg, "LinIfTrcvIdRef", true)
                    .ok_or_else(|| reject(graph, *trcv_cfg, "LINIF_TRCV_REF"))?;
                let Some(&id) = trcv_channels.get(target) else {
                    return Err(reject(graph, *trcv_cfg, "LINIF_TRCV_REF"));
                };
                (Some(target.to_owned()), Some(id))
            }
            [_, second, ..] => return Err(reject(graph, *second, "LINIF_CONFIGURATION")),
        };

        let mut frame_nodes = direct_containers(graph, ch_node, "SUB-CONTAINERS", "LinIfFrame");
        frame_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
        let mut frame_index_by_path = BTreeMap::new();
        let mut frames = Vec::with_capacity(frame_nodes.len());
        for (local_idx, fnode) in frame_nodes.into_iter().enumerate() {
            let kind = match value(graph, fnode, "LinIfFrameType", false) {
                Some("UNCONDITIONAL") => LinIfFrameKind::Unconditional,
                Some("MRF") => LinIfFrameKind::Mrf,
                Some("SRF") => LinIfFrameKind::Srf,
                Some(_) => return Err(reject(graph, fnode, "TARGET_PARAMETER_UNSUPPORTED")),
                None => return Err(reject(graph, fnode, "LINIF_CONFIGURATION")),
            };
            let frame_id = match kind {
                LinIfFrameKind::Mrf => 0x3Cu8,
                LinIfFrameKind::Srf => 0x3Du8,
                LinIfFrameKind::Unconditional => value(graph, fnode, "LinIfFrameId", false)
                    .and_then(crate::definitions::unsigned_integer)
                    .and_then(|v| u8::try_from(v).ok())
                    .filter(|&id| id <= 59)
                    .ok_or_else(|| reject(graph, fnode, "LINIF_CONFIGURATION"))?,
            };
            let enhanced_checksum = match (kind, value(graph, fnode, "LinIfChecksumType", false)) {
                (LinIfFrameKind::Mrf | LinIfFrameKind::Srf, _) => false,
                (_, Some("CLASSIC")) => false,
                (_, Some("ENHANCED") | None) => true,
                _ => return Err(reject(graph, fnode, "LINIF_CONFIGURATION")),
            };
            let dir_nodes = direct_containers(graph, fnode, "SUB-CONTAINERS", "LinIfPduDirection");
            let (direction, dl, tx_pdu_id, upper_pdu_id, pdu_ref) =
                match (kind, dir_nodes.as_slice()) {
                    (LinIfFrameKind::Mrf, []) => {
                        // Resolve after collecting explicit handles from every channel.
                        (LinIfFrameDirection::Tx, 8u8, 0, 0, None)
                    }
                    (LinIfFrameKind::Srf, []) => {
                        let rx_id = next_upper_rx;
                        next_upper_rx = next_upper_rx.saturating_add(1);
                        (LinIfFrameDirection::Rx, 8u8, 0u16, rx_id, None)
                    }
                    (_, [dir_node]) => {
                        let tx =
                            direct_containers(graph, *dir_node, "SUB-CONTAINERS", "LinIfTxPdu");
                        let rx =
                            direct_containers(graph, *dir_node, "SUB-CONTAINERS", "LinIfRxPdu");
                        let internal = direct_containers(
                            graph,
                            *dir_node,
                            "SUB-CONTAINERS",
                            "LinIfInternalPdu",
                        );
                        let s2s = direct_containers(
                            graph,
                            *dir_node,
                            "SUB-CONTAINERS",
                            "LinIfSlaveToSlavePdu",
                        );
                        if let [tx_node] = tx.as_slice() {
                            let tx_id = value(graph, *tx_node, "LinIfTxPduId", false)
                                .and_then(crate::definitions::unsigned_integer)
                                .and_then(|v| u16::try_from(v).ok())
                                .ok_or_else(|| reject(graph, *tx_node, "LINIF_CONFIGURATION"))?;
                            if !seen_tx_ids.insert(tx_id) {
                                return Err(reject(graph, *tx_node, "LINIF_TX_PDU_ID_DUPLICATE"));
                            }
                            let pref = value(graph, *tx_node, "LinIfTxPduRef", true)
                                .ok_or_else(|| reject(graph, *tx_node, "LINIF_PDU_REF"))?;
                            let len = pdu_length_for(graph, pref)
                                .ok_or_else(|| reject(graph, *tx_node, "LINIF_PDU_REF"))?;
                            (
                                LinIfFrameDirection::Tx,
                                len,
                                tx_id,
                                tx_id,
                                Some(pref.to_owned()),
                            )
                        } else if let [rx_node] = rx.as_slice() {
                            let pref = value(graph, *rx_node, "LinIfRxPduRef", true)
                                .ok_or_else(|| reject(graph, *rx_node, "LINIF_PDU_REF"))?;
                            let len = pdu_length_for(graph, pref)
                                .ok_or_else(|| reject(graph, *rx_node, "LINIF_PDU_REF"))?;
                            let rx_id = next_upper_rx;
                            next_upper_rx = next_upper_rx.saturating_add(1);
                            (
                                LinIfFrameDirection::Rx,
                                len,
                                0u16,
                                rx_id,
                                Some(pref.to_owned()),
                            )
                        } else if !internal.is_empty() || !s2s.is_empty() {
                            (LinIfFrameDirection::Internal, 8u8, 0u16, 0u16, None)
                        } else {
                            return Err(reject(graph, *dir_node, "LINIF_CONFIGURATION"));
                        }
                    }
                    _ => return Err(reject(graph, fnode, "LINIF_CONFIGURATION")),
                };
            if kind == LinIfFrameKind::Mrf && (direction != LinIfFrameDirection::Tx || dl != 8) {
                return Err(reject(graph, fnode, "LINIF_CONFIGURATION"));
            }
            let tx_buffer_slot = if direction == LinIfFrameDirection::Tx {
                if tx_count == MAX_LINIF_TX_BUFFERS {
                    return Err(reject(graph, fnode, "LINIF_TX_BUFFER_CAPACITY"));
                }
                let slot = tx_count;
                tx_count += 1;
                Some(slot)
            } else {
                None
            };
            let fpath = graph.elements[fnode].object.clone();
            frame_index_by_path.insert(fpath.clone(), local_idx as u16);
            frames.push(LinIfFrameContract {
                path: fpath,
                frame_id,
                pid: compute_lin_pid(frame_id),
                enhanced_checksum,
                dl,
                kind,
                direction,
                tx_pdu_id,
                tx_buffer_slot,
                upper_pdu_id,
                pdu_ref,
                use_trigger_transmit: false,
            });
        }

        let mut sched_nodes =
            direct_containers(graph, ch_node, "SUB-CONTAINERS", "LinIfScheduleTable");
        sched_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
        let channel_tables = tables.entry(comm_channel_handle).or_default();
        let mut schedules = Vec::new();
        for snode in sched_nodes {
            let handle = value(graph, snode, "LinIfScheduleTableIndex", false)
                .and_then(crate::definitions::unsigned_integer)
                .and_then(|v| u8::try_from(v).ok())
                .ok_or_else(|| reject(graph, snode, "LINIF_CONFIGURATION"))?;
            if channel_tables
                .insert(handle, &graph.elements[snode].object)
                .is_some()
            {
                return Err(reject(graph, snode, "LINIF_SCHEDULE_INDEX_DUPLICATE"));
            }
            let run_once = match value(graph, snode, "LinIfRunMode", false) {
                Some("RUN_CONTINUOUS") => false,
                Some("RUN_ONCE") => true,
                _ => return Err(reject(graph, snode, "LINIF_CONFIGURATION")),
            };
            let continue_at_it_point = match value(graph, snode, "LinIfResumePosition", false) {
                Some("START_FROM_BEGINNING") => false,
                Some("CONTINUE_AT_IT_POINT") => true,
                _ => return Err(reject(graph, snode, "LINIF_CONFIGURATION")),
            };
            if handle == 0 {
                // NULL_SCHEDULE is implicit handle 0 in LinIf runtime; ignore empty table 0 entry.
                continue;
            }
            let mut entry_nodes = direct_containers(graph, snode, "SUB-CONTAINERS", "LinIfEntry");
            let mut entries = Vec::with_capacity(entry_nodes.len());
            for enode in entry_nodes.drain(..) {
                let entry_index = value(graph, enode, "LinIfEntryIndex", false)
                    .and_then(crate::definitions::unsigned_integer)
                    .and_then(|v| u8::try_from(v).ok())
                    .ok_or_else(|| reject(graph, enode, "LINIF_CONFIGURATION"))?;
                let delay_ms = value(graph, enode, "LinIfDelay", false)
                    .and_then(milliseconds)
                    .ok_or_else(|| reject(graph, enode, "LINIF_CONFIGURATION"))?;
                let ticks = delay_ms.div_ceil(main_period_ms).max(1);
                let delay_ticks = u16::try_from(ticks)
                    .map_err(|_| reject(graph, enode, "LINIF_CONFIGURATION"))?;
                let frame_ref = value(graph, enode, "LinIfFrameRef", true)
                    .ok_or_else(|| reject(graph, enode, "LINIF_FRAME_REF"))?;
                let Some(&local_frame_idx) = frame_index_by_path.get(frame_ref) else {
                    return Err(reject(graph, enode, "LINIF_FRAME_REF"));
                };
                entries.push(LinIfScheduleEntryContract {
                    entry_index,
                    frame_index: local_frame_idx,
                    delay_ticks,
                });
            }
            entries.sort_by_key(|e| e.entry_index);
            schedules.push(LinIfScheduleContract {
                path: graph.elements[snode].object.clone(),
                handle,
                run_once,
                continue_at_it_point,
                entries,
            });
        }
        schedules.sort_by_key(|s| s.handle);
        channels.push(LinIfChannelContract {
            path: graph.elements[ch_node].object.clone(),
            short_name,
            comm_channel_path: comm_channel_path.to_owned(),
            comm_channel_handle,
            lin_channel_path: lin_channel_path.to_owned(),
            lin_channel_id,
            trcv_channel_path,
            trcv_channel_id,
            main_period_ms,
            frames,
            schedules,
        });
    }
    channels.sort_by_key(|ch| ch.comm_channel_handle);
    // LDF import already materializes normal Tx IDs in declaration order.
    // Only directionless MRFs need a handle, independent of frame short-name order.
    let mut free_ids = (0..=u16::MAX).filter(|id| !seen_tx_ids.contains(id));
    for frame in channels.iter_mut().flat_map(|ch| &mut ch.frames) {
        if frame.kind == LinIfFrameKind::Mrf && frame.pdu_ref.is_none() {
            let id = free_ids
                .next()
                .ok_or_else(|| reject(graph, global, "LINIF_TX_BUFFER_CAPACITY"))?;
            frame.tx_pdu_id = id;
            frame.upper_pdu_id = id;
        }
    }
    Ok(Some(LinIfContract {
        dev_error_detect,
        version_info_api,
        trcv_driver_supported,
        channels,
    }))
}

fn inspect_lin_sm(
    graph: &Graph,
    tables: &ScheduleTables<'_>,
    comm_lin_channels: &BTreeMap<String, u8>,
) -> Result<Option<LinSMContract>, Vec<PlanDiagnostic>> {
    let Some(module) = single_module(graph, "LinSM", "LINSM_INSTANCE_CAPACITY")? else {
        return Ok(None);
    };
    let general = single_container(
        graph,
        module,
        "CONTAINERS",
        "LinSMGeneral",
        "LINSM_CONFIGURATION",
    )?;
    let dev_error_detect = optional_bool_default(
        graph,
        general,
        "LinSMDevErrorDetect",
        false,
        "LINSM_CONFIGURATION",
    )?;
    let version_info_api = optional_bool_default(
        graph,
        general,
        "LinSMVersionInfoApi",
        false,
        "LINSM_CONFIGURATION",
    )?;
    let main_period_ms = value(graph, general, "LinSMMainProcessingPeriod", false)
        .and_then(milliseconds)
        .filter(|&ms| ms > 0)
        .ok_or_else(|| reject(graph, general, "LINSM_CONFIGURATION"))?;

    let cfg_set = single_container(
        graph,
        module,
        "CONTAINERS",
        "LinSMConfigSet",
        "LINSM_CONFIGURATION",
    )?;
    let repetition_max = value(graph, cfg_set, "LinSMModeRequestRepetitionMax", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
        .ok_or_else(|| reject(graph, cfg_set, "LINSM_CONFIGURATION"))?;
    let overwrite_pending_schedule = optional_bool_default(
        graph,
        cfg_set,
        "LinSMOverwritePendingScheduleRequest",
        false,
        "LINSM_CONFIGURATION",
    )?;

    let mut ch_nodes = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "LinSMChannel");
    ch_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
    if ch_nodes.is_empty() {
        return Err(reject(graph, cfg_set, "LINSM_CONFIGURATION"));
    }
    if let Some(overflow) = ch_nodes.get(MAX_LIN_CHANNELS) {
        return Err(reject(graph, *overflow, "LINSM_CHANNEL_CAPACITY"));
    }

    let mut seen_nets = BTreeSet::new();
    let mut channels = Vec::with_capacity(ch_nodes.len());
    for node in ch_nodes {
        match value(graph, node, "LinSMNodeType", false) {
            Some("MASTER") => {}
            Some("SLAVE") => return Err(reject(graph, node, "TARGET_PARAMETER_UNSUPPORTED")),
            _ => return Err(reject(graph, node, "LINSM_CONFIGURATION")),
        }
        let comm_channel_path = value(graph, node, "LinSMComMNetworkHandleRef", true)
            .ok_or_else(|| reject(graph, node, "LINSM_COMM_REF"))?;
        let Some(&comm_channel_handle) = comm_lin_channels.get(comm_channel_path) else {
            return Err(reject(graph, node, "LINSM_COMM_REF"));
        };
        if !seen_nets.insert(comm_channel_handle) {
            return Err(reject(graph, node, "LINSM_COMM_DUPLICATE"));
        }
        let timeout_ms = value(graph, node, "LinSMConfirmationTimeout", false)
            .and_then(milliseconds)
            .ok_or_else(|| reject(graph, node, "LINSM_CONFIGURATION"))?;
        let confirmation_timeout_ticks = timeout_ms.div_ceil(main_period_ms).max(1);
        let trcv_passive_mode = optional_bool_default(
            graph,
            node,
            "LinSMTransceiverPassiveMode",
            false,
            "LINSM_CONFIGURATION",
        )?;

        let mut sch_nodes = direct_containers(graph, node, "SUB-CONTAINERS", "LinSMSchedule");
        sch_nodes.sort_by_key(|idx| &graph.elements[*idx].object);
        let mut schedules = Vec::with_capacity(sch_nodes.len());
        let channel_tables = tables.get(&comm_channel_handle);
        let max_schedule_index = channel_tables
            .and_then(|t| t.keys().next_back())
            .copied()
            .unwrap_or(0);
        let mut seen_indices = BTreeSet::new();
        for snode in sch_nodes {
            let index = value(graph, snode, "LinSMScheduleIndex", false)
                .and_then(crate::definitions::unsigned_integer)
                .and_then(|v| u8::try_from(v).ok())
                .ok_or_else(|| reject(graph, snode, "LINSM_CONFIGURATION"))?;
            if !seen_indices.insert(index) {
                return Err(reject(graph, snode, "LINSM_SCHEDULE_INDEX_DUPLICATE"));
            }
            let target = value(graph, snode, "LinSMScheduleIndexRef", true)
                .ok_or_else(|| reject(graph, snode, "LINSM_SCHEDULE_REF"))?;
            // ECUC_LinSM_00001: LinSM forwards the numerical index to LinIf.
            if channel_tables.and_then(|t| t.get(&index)).copied() != Some(target) {
                return Err(reject(graph, snode, "LINSM_SCHEDULE_REF"));
            }
            schedules.push(LinSMScheduleContract {
                path: graph.elements[snode].object.clone(),
                index,
                schedule_table_path: target.to_owned(),
            });
        }
        channels.push(LinSMChannelContract {
            path: graph.elements[node].object.clone(),
            comm_channel_path: comm_channel_path.to_owned(),
            comm_channel_handle,
            confirmation_timeout_ticks,
            trcv_passive_mode,
            max_schedule_index,
            schedules,
        });
    }
    channels.sort_by_key(|ch| ch.comm_channel_handle);
    Ok(Some(LinSMContract {
        dev_error_detect,
        version_info_api,
        main_period_ms,
        repetition_max,
        overwrite_pending_schedule,
        channels,
    }))
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
    ecum: Option<&EcuMContract>,
) -> Result<LinStackContract, Vec<PlanDiagnostic>> {
    let wakeup_sources: BTreeMap<&str, u8> = ecum
        .map(|contract| {
            contract
                .wakeup_sources
                .iter()
                .map(|src| (src.path.as_str(), src.id))
                .collect()
        })
        .unwrap_or_default();

    let mut comm_lin_channels = BTreeMap::new();
    for ch in graph.of_kind("ECUC-CONTAINER-VALUE") {
        if definition_is(graph, ch, "ComMChannel")
            && value(graph, ch, "ComMBusType", false) == Some("COMM_BUS_TYPE_LIN")
            && let Some(handle) =
                value(graph, ch, "ComMChannelId", false).and_then(|raw| raw.parse::<u8>().ok())
        {
            comm_lin_channels.insert(graph.elements[ch].object.clone(), handle);
        }
    }

    let lin = inspect_lin(graph, &wakeup_sources)?;
    let lin_trcv = inspect_lin_trcv(graph, &wakeup_sources)?;
    let mut tables = ScheduleTables::new();
    let lin_if = inspect_lin_if(
        graph,
        lin.as_ref(),
        lin_trcv.as_ref(),
        &comm_lin_channels,
        &mut tables,
    )?;
    let lin_sm = inspect_lin_sm(graph, &tables, &comm_lin_channels)?;

    Ok(LinStackContract {
        lin,
        lin_trcv,
        lin_if,
        lin_sm,
    })
}
