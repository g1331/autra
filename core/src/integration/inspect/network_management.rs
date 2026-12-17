//! Validate the selected CAN networks and their direct CanIf-to-CanNm routes.
use super::PlanDiagnostic;
use super::can_runtime::CommunicationRuntimeContract;
use super::component::{decimal_thousandths, milliseconds};
use super::dem::DemContract;
use super::graph::Graph;
use super::mode::{ModeChannel, child, containers, fail, one, reference};
use super::routing::{GatewayEndpoint, single_frame_endpoint};
use super::schedule::{ScheduleContract, definition_is, value};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

pub(in crate::integration) const PARAMETERS: &str = "CanSMEnableBusOffDelay CanSMGetBusOffDelayFunction CanSMGetBusOffDelayHeader CanSMPncSupport CanSMSetBaudrateApi CanSMTxOfflineActiveSupport CanSMMainFunctionTimePeriod CanSMModeRequestRepetitionTime CanSMModeRequestRepetitionMax CanSMDevErrorDetect CanSMVersionInfoApi CanSMBorCounterL1ToL2 CanSMBorTimeL1 CanSMBorTimeL2 CanSMBorTimeTxEnsured CanSMBorTxConfirmationPolling CanNmMainFunctionPeriod CanNmPassiveModeEnabled CanNmNodeId CanNmImmediateNmTransmissions CanNmImmediateNmCycleTime CanNmMsgCycleTime CanNmMsgCycleOffset CanNmRepeatMessageTime CanNmTimeoutTime CanNmWaitBusSleepTime CanNmMsgTimeoutTime CanNmNodeDetectionEnabled CanNmNodeIdEnabled CanNmPduNidPosition CanNmPduCbvPosition CanNmRxPduId CanNmTxConfirmationPduId NmPassiveModeEnabled NmChannelSleepMaster NmStandardBusType NmCoordinatorSupportEnabled NmDevErrorDetect NmNumberOfChannels";
pub(super) const REFERENCES: &str = "CanSMTransceiverId CANSM_E_MODE_REQUEST_TIMEOUT CanSMComMNetworkHandleRef CanSMControllerId CANSM_E_BUS_OFF CanNmComMNetworkHandleRef CanNmRxPduRef CanNmTxPduRef NmComMChannelRef NmEcucPartitionRef BswMCanSMChannelRef";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(in crate::integration) enum NmVariant {
    #[default]
    None,
    Full,
    Passive,
}

impl NmVariant {
    pub(in crate::integration) fn c_name(self) -> &'static str {
        match self {
            Self::None => "COMM_NM_NONE",
            Self::Full => "COMM_NM_FULL",
            Self::Passive => "COMM_NM_PASSIVE",
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::integration) struct CanSmNetwork {
    pub network: String,
    pub controller: String,
    pub controllers: Vec<String>,
    pub retry_ticks: u32,
    pub retry_max: u8,
    pub dev: bool,
    pub baud: bool,
    pub passive: bool,
    pub polling: bool,
    pub timeout: Option<u16>,
    pub delay: Option<(String, String)>,
    #[serde(skip)]
    pub rates: Vec<(String, u16, u32)>,
    pub threshold: u8,
    pub l1: u32,
    pub l2: u32,
    pub tx_ensured: u32,
    pub dem: Option<u16>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::integration) struct CanNmChannel {
    pub channel: String,
    pub receive: Vec<GatewayEndpoint>,
    pub transmit: Option<GatewayEndpoint>,
    pub confirmation: u16,
    pub length: u8,
    pub node_id: u8,
    pub nid: &'static str,
    pub cbv: &'static str,
    pub node_detection: bool,
    pub offset: u32,
    pub cycle: u32,
    pub repeat: u32,
    pub timeout: u32,
    pub wait_sleep: u32,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::integration) struct NetworkManagement {
    pub can_sm: Vec<CanSmNetwork>,
    pub can_nm: Vec<CanNmChannel>,
    pub passive: bool,
    pub dev_error_detect: bool,
    pub partition: Option<String>,
}

fn invalid(graph: &Graph, index: usize) -> Vec<PlanDiagnostic> {
    fail(graph, index, "NM_CONFIGURATION")
}

fn flag(graph: &Graph, object: usize, name: &str) -> Option<bool> {
    match value(graph, object, name, false) {
        Some("true" | "1") => Some(true),
        Some("false" | "0") => Some(false),
        _ => None,
    }
}

fn number<T: TryFrom<u32>>(graph: &Graph, object: usize, name: &str) -> Option<T> {
    let raw = value(graph, object, name, false)?;
    T::try_from(crate::definitions::unsigned_integer(raw)?).ok()
}

fn main_period(
    graph: &Graph,
    config: usize,
    parameter: &str,
    symbol: &str,
    schedule: &ScheduleContract,
) -> Result<u32, Vec<PlanDiagnostic>> {
    let period = value(graph, config, parameter, false)
        .and_then(milliseconds)
        .filter(|period| *period != 0 && *period == schedule.counter_tick_ms)
        .ok_or_else(|| fail(graph, config, "NM_TIMEBASE"))?;
    if !schedule
        .entities
        .iter()
        .any(|entity| !entity.application && entity.symbol == symbol && entity.period_ms == period)
    {
        return Err(fail(graph, config, "NM_TIMEBASE"));
    }
    Ok(period)
}

fn ticks(
    graph: &Graph,
    object: usize,
    name: &str,
    period: u32,
    default: Option<u32>,
) -> Result<u32, Vec<PlanDiagnostic>> {
    let ms = match value(graph, object, name, false) {
        Some(duration) if name == "CanNmMsgCycleOffset" || name.starts_with("CanSM") => {
            decimal_thousandths(duration)
        }
        Some(duration) => milliseconds(duration),
        None => default,
    };
    ms.filter(|ms| ms.is_multiple_of(period))
        .map(|ms| ms / period)
        .ok_or_else(|| fail(graph, object, "NM_TIMEBASE"))
}

pub(super) fn inspect_can_sm(
    graph: &Graph,
    schedule: &ScheduleContract,
    channels: &mut BTreeMap<usize, ModeChannel>,
    communication: &CommunicationRuntimeContract,
    dem: Option<&DemContract>,
) -> Result<Vec<CanSmNetwork>, Vec<PlanDiagnostic>> {
    if channels.values().all(|channel| !channel.can_bus) {
        return if let Some(object) = containers(graph, "CanSMManagerNetwork").first() {
            Err(invalid(graph, *object))
        } else {
            Ok(Vec::new())
        };
    }
    let general = one(graph, "CanSMGeneral")?;
    let period = main_period(
        graph,
        general,
        "CanSMMainFunctionTimePeriod",
        "CanSM_MainFunction",
        schedule,
    )?;
    // Version information requires the registered AUTOSAR vendor identity.
    if flag(graph, general, "CanSMPncSupport") == Some(true)
        || flag(graph, general, "CanSMVersionInfoApi") == Some(true)
    {
        return Err(invalid(graph, general));
    }
    let config = one(graph, "CanSMConfiguration")?;
    let retry_max = number(graph, config, "CanSMModeRequestRepetitionMax")
        .ok_or_else(|| invalid(graph, config))?;
    let retry_ticks = ticks(
        graph,
        config,
        "CanSMModeRequestRepetitionTime",
        period,
        None,
    )?;
    let callout = match (
        value(graph, general, "CanSMGetBusOffDelayFunction", false),
        value(graph, general, "CanSMGetBusOffDelayHeader", false),
    ) {
        (Some(f), Some(h))
            if super::catalog::c_identifier(f)
                && h.strip_suffix(".h")
                    .is_some_and(super::catalog::c_identifier) =>
        {
            Some((f.to_owned(), h.to_owned()))
        }
        (None, None) => None,
        _ => return Err(invalid(graph, general)),
    };
    let baud = flag(graph, general, "CanSMSetBaudrateApi") == Some(true);
    let mut result = Vec::new();
    let mut controllers = BTreeSet::new();
    let mut event_ids = BTreeSet::new();
    for network in containers(graph, "CanSMManagerNetwork") {
        let comm = reference(graph, network, "CanSMComMNetworkHandleRef", "ComMChannel")?;
        let channel = channels
            .get_mut(&comm)
            .filter(|channel| channel.can_bus && channel.can_if_controller.is_empty())
            .ok_or_else(|| invalid(graph, network))?;
        if value(graph, network, "CanSMTransceiverId", true).is_some() {
            return Err(invalid(graph, network));
        }
        let mut members = Vec::new();
        let mut rates = Vec::new();
        for binding in containers(graph, "CanSMController")
            .into_iter()
            .filter(|b| graph.within(*b, network))
        {
            let controller = reference(graph, binding, "CanSMControllerId", "CanIfCtrlCfg")?;
            let path = &graph.elements[controller].object;
            let driver = communication
                .channels
                .iter()
                .find(|entry| &entry.can_if_controller == path)
                .ok_or_else(|| invalid(graph, binding))?;
            if !controllers.insert(path) {
                return Err(invalid(graph, binding));
            }
            members.push(path.clone());
            if baud {
                let owner = graph.index(&driver.controller)?;
                let mut ids = BTreeSet::new();
                for rate in containers(graph, "CanControllerBaudrateConfig")
                    .into_iter()
                    .filter(|r| graph.within(*r, owner))
                {
                    let id = number::<u16>(graph, rate, "CanControllerBaudRateConfigID")
                        .filter(|id| ids.insert(*id))
                        .ok_or_else(|| invalid(graph, rate))?;
                    let speed = value(graph, rate, "CanControllerBaudRate", false)
                        .and_then(super::native_configuration::baudrate_kbit)
                        .and_then(|n| n.checked_mul(1000))
                        .filter(|n| *n != 0)
                        .ok_or_else(|| invalid(graph, rate))?;
                    rates.push((driver.controller.clone(), id, speed));
                }
                if ids.is_empty() {
                    return Err(invalid(graph, owner));
                }
            }
        }
        let controller = members.first().ok_or_else(|| invalid(graph, network))?;
        let delay = if flag(graph, network, "CanSMEnableBusOffDelay") == Some(true) {
            Some(callout.clone().ok_or_else(|| invalid(graph, network))?)
        } else {
            None
        };
        let event = containers(graph, "CanSMDemEventParameterRefs")
            .into_iter()
            .find(|event| graph.within(*event, network));
        let mut event_id = |key| {
            event
                .and_then(|event| value(graph, event, key, true))
                .map(|path| {
                    let object = graph.index(path)?;
                    number::<u16>(graph, object, "DemEventId")
                        .filter(|id| {
                            dem.is_some_and(|dem| {
                                dem.events
                                    .iter()
                                    .any(|event| event.id == *id && event.debounce.increment != 0)
                            })
                        })
                        .filter(|id| event_ids.insert(*id))
                        .ok_or_else(|| invalid(graph, object))
                })
                .transpose()
        };
        let dem_id = event_id("CANSM_E_BUS_OFF")?;
        let timeout = event_id("CANSM_E_MODE_REQUEST_TIMEOUT")?;
        let l1 = ticks(graph, network, "CanSMBorTimeL1", period, None)?;
        let l2 = ticks(graph, network, "CanSMBorTimeL2", period, None)?;
        if l2 < l1 {
            return Err(fail(graph, network, "NM_TIMEBASE"));
        }
        channel.can_if_controller.clone_from(controller);
        result.push(CanSmNetwork {
            network: channel.channel.clone(),
            controller: controller.clone(),
            controllers: members,
            retry_max,
            retry_ticks,
            baud,
            delay,
            rates,
            timeout,
            dev: flag(graph, general, "CanSMDevErrorDetect") == Some(true),
            passive: flag(graph, general, "CanSMTxOfflineActiveSupport") == Some(true),
            polling: flag(graph, network, "CanSMBorTxConfirmationPolling") == Some(true),
            threshold: number(graph, network, "CanSMBorCounterL1ToL2")
                .ok_or_else(|| invalid(graph, network))?,
            l1,
            l2,
            tx_ensured: ticks(graph, network, "CanSMBorTimeTxEnsured", period, None)?,
            dem: dem_id,
        });
    }
    if let Some((&object, _)) = channels
        .iter()
        .find(|(_, channel)| channel.can_bus && channel.can_if_controller.is_empty())
    {
        return Err(invalid(graph, object));
    }
    if callout.is_some() && !result.iter().any(|n| n.delay.is_some()) {
        return Err(invalid(graph, general));
    }
    result.sort_by(|a, b| a.network.cmp(&b.network));
    Ok(result)
}

fn position(
    graph: &Graph,
    channel: usize,
    name: &str,
) -> Result<&'static str, Vec<PlanDiagnostic>> {
    match value(graph, channel, name, false) {
        Some("CANNM_PDU_BYTE_0") => Ok("CANNM_PDU_BYTE_0"),
        Some("CANNM_PDU_BYTE_1") => Ok("CANNM_PDU_BYTE_1"),
        Some("CANNM_PDU_OFF") => Ok("CANNM_PDU_OFF"),
        _ => Err(invalid(graph, channel)),
    }
}

fn can_if_pdu(
    graph: &Graph,
    nm_pdu: usize,
    controller: &str,
    physical: &str,
    receive: bool,
) -> Result<GatewayEndpoint, Vec<PlanDiagnostic>> {
    let (nm_ref, kind, pdu_ref, handle) = if receive {
        (
            "CanNmRxPduRef",
            "CanIfRxPduCfg",
            "CanIfRxPduRef",
            "CanIfRxPduId",
        )
    } else {
        (
            "CanNmTxPduRef",
            "CanIfTxPduCfg",
            "CanIfTxPduRef",
            "CanIfTxPduId",
        )
    };
    let pdu = reference(graph, nm_pdu, nm_ref, "Pdu")?;
    let matches: Vec<_> = containers(graph, kind)
        .into_iter()
        .filter(|candidate| {
            value(graph, *candidate, pdu_ref, true) == Some(graph.elements[pdu].object.as_str())
        })
        .collect();
    let [can_if] = matches.as_slice() else {
        return Err(invalid(graph, nm_pdu));
    };
    let hardware = if receive {
        reference(graph, *can_if, "CanIfRxPduHrhIdRef", "CanIfHrhCfg")?
    } else {
        let buffer = reference(graph, *can_if, "CanIfTxPduBufferRef", "CanIfBufferCfg")?;
        reference(graph, buffer, "CanIfBufferHthRef", "CanIfHthCfg")?
    };
    let controller_ref = if receive {
        "CanIfHrhCanCtrlIdRef"
    } else {
        "CanIfHthCanCtrlIdRef"
    };
    let endpoint = single_frame_endpoint(graph, pdu, *can_if, receive, handle, Some("NM-PDU"))?;
    if value(graph, hardware, controller_ref, true) != Some(controller)
        || endpoint.channel != physical
        || endpoint.accepts_fd
        || endpoint.fd_trigger
        || !(1..=8).contains(&endpoint.length)
        || (receive && number(graph, nm_pdu, "CanNmRxPduId") != Some(endpoint.handle))
    {
        return Err(invalid(graph, nm_pdu));
    }
    Ok(endpoint)
}

fn nm_pdus(
    graph: &Graph,
    index: usize,
    controller: &str,
    physical: &str,
    passive: bool,
) -> Result<(Vec<GatewayEndpoint>, Option<GatewayEndpoint>, u16), Vec<PlanDiagnostic>> {
    let mut receive = Vec::new();
    for pdu in containers(graph, "CanNmRxPdu")
        .into_iter()
        .filter(|pdu| graph.within(*pdu, index))
    {
        receive.push(can_if_pdu(graph, pdu, controller, physical, true)?);
    }
    let tx = containers(graph, "CanNmTxPdu")
        .into_iter()
        .find(|pdu| graph.within(*pdu, index));
    match (passive, tx) {
        (true, None) if !receive.is_empty() => Ok((receive, None, 0)),
        (false, Some(pdu)) if !receive.is_empty() => Ok((
            receive,
            Some(can_if_pdu(graph, pdu, controller, physical, false)?),
            number(graph, pdu, "CanNmTxConfirmationPduId").ok_or_else(|| invalid(graph, pdu))?,
        )),
        _ => Err(invalid(graph, index)),
    }
}

fn nm_timing(
    graph: &Graph,
    index: usize,
    channel: &mut CanNmChannel,
    period: u32,
    passive: bool,
) -> Result<(), Vec<PlanDiagnostic>> {
    // Rejects: ECUC_CanNm_00056 => SWS_CanNm_00334
    // Rejects: ECUC_CanNm_00057 => ECUC_CanNm_00057
    if number::<u8>(graph, index, "CanNmImmediateNmTransmissions") != Some(0)
        || value(graph, index, "CanNmImmediateNmCycleTime", false).is_some()
    {
        return Err(fail(graph, index, "NM_IMMEDIATE_TRANSMISSION_UNSUPPORTED"));
    }
    // Rejects: ECUC_CanNm_00030 => ECUC_CanNm_00030, SWS_CanNm_00064, 00065
    if value(graph, index, "CanNmMsgTimeoutTime", false).is_some() {
        return Err(fail(graph, index, "NM_PARTIAL_NETWORKING_UNSUPPORTED"));
    }
    if passive {
        channel.cycle = 0;
        channel.offset = 0;
    } else {
        channel.cycle = ticks(graph, index, "CanNmMsgCycleTime", period, None)?;
        channel.offset = ticks(graph, index, "CanNmMsgCycleOffset", period, None)?;
    }
    channel.repeat = ticks(graph, index, "CanNmRepeatMessageTime", period, None)?;
    channel.timeout = ticks(graph, index, "CanNmTimeoutTime", period, None)?;
    channel.wait_sleep = ticks(graph, index, "CanNmWaitBusSleepTime", period, None)?;
    if channel.repeat == 0
        || channel.timeout == 0
        || (!passive
            && (channel.cycle == 0
                || channel.offset >= channel.cycle
                || channel.timeout <= channel.cycle
                || !channel.repeat.is_multiple_of(channel.cycle)))
    {
        return Err(fail(graph, index, "NM_TIMEBASE"));
    }
    Ok(())
}

pub(super) fn inspect_nm_globals(
    graph: &Graph,
    communication: &CommunicationRuntimeContract,
    count: usize,
) -> Result<bool, Vec<PlanDiagnostic>> {
    if count == 0 {
        return Ok(false);
    }
    let global = one(graph, "NmGlobalConfig")?;
    let features = child(graph, global, "NmGlobalFeatures")?;
    let constants = child(graph, global, "NmGlobalConstants")?;
    let properties = child(graph, global, "NmGlobalProperties")?;
    if value(graph, global, "NmEcucPartitionRef", true)
        .is_some_and(|path| path != communication.partition.path)
    {
        return Err(invalid(graph, global));
    }
    if number::<usize>(graph, constants, "NmNumberOfChannels") != Some(count) {
        return Err(invalid(graph, constants));
    }
    if flag(graph, features, "NmCoordinatorSupportEnabled") != Some(false) {
        return Err(invalid(graph, features));
    }
    flag(graph, properties, "NmDevErrorDetect").ok_or_else(|| invalid(graph, properties))
}

pub(super) fn inspect_can_nm(
    graph: &Graph,
    schedule: &ScheduleContract,
    channels: &BTreeMap<usize, ModeChannel>,
    communication: &CommunicationRuntimeContract,
) -> Result<(Vec<CanNmChannel>, bool), Vec<PlanDiagnostic>> {
    let mut expected: BTreeSet<_> = channels
        .iter()
        .filter_map(|(index, channel)| (channel.nm_variant != NmVariant::None).then_some(*index))
        .collect();
    let modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "CanNm") || definition_is(graph, *index, "Nm"))
        .collect();
    if expected.is_empty() {
        return match modules.first() {
            Some(index) => Err(invalid(graph, *index)),
            None => Ok((Vec::new(), false)),
        };
    }
    let global = one(graph, "CanNmGlobalConfig")?;
    let period = main_period(
        graph,
        global,
        "CanNmMainFunctionPeriod",
        "CanNm_MainFunction",
        schedule,
    )?;
    let passive =
        flag(graph, global, "CanNmPassiveModeEnabled").ok_or_else(|| invalid(graph, global))?;
    let mut mapped = BTreeSet::new();
    for nm in containers(graph, "NmChannelConfig") {
        let comm = reference(graph, nm, "NmComMChannelRef", "ComMChannel")?;
        let bus = child(graph, nm, "NmStandardBusNmConfig")?;
        if !expected.contains(&comm)
            || !mapped.insert(comm)
            || flag(graph, nm, "NmPassiveModeEnabled") != Some(passive)
            || flag(graph, nm, "NmChannelSleepMaster") == Some(true)
            || value(graph, bus, "NmStandardBusType", false) != Some("NM_BUSNM_CANNM")
        {
            return Err(invalid(graph, nm));
        }
    }
    if mapped != expected {
        return Err(invalid(graph, global));
    }
    let mut result = Vec::new();
    let mut confirmations = BTreeSet::new();
    for index in containers(graph, "CanNmChannelConfig") {
        let comm = reference(graph, index, "CanNmComMNetworkHandleRef", "ComMChannel")?;
        if !expected.remove(&comm) || (channels[&comm].nm_variant == NmVariant::Passive) != passive
        {
            return Err(invalid(graph, index));
        }
        let channel = &channels[&comm];
        let bus = communication
            .channels
            .iter()
            .find(|bus| bus.can_if_controller == channel.can_if_controller)
            .ok_or_else(|| invalid(graph, index))?;
        let (receive, transmit, confirmation) = nm_pdus(
            graph,
            index,
            &bus.can_if_controller,
            &bus.physical_channel,
            passive,
        )?;
        let length = receive[0].length;
        let nid = position(graph, index, "CanNmPduNidPosition")?;
        let cbv = position(graph, index, "CanNmPduCbvPosition")?;
        let node_detection =
            flag(graph, index, "CanNmNodeDetectionEnabled").ok_or_else(|| invalid(graph, index))?;
        if receive
            .iter()
            .chain(transmit.iter())
            .any(|pdu| pdu.length != length)
            || (!passive
                && (!confirmations.insert(confirmation)
                    || u32::from(confirmation) > communication.pdu_id_type.maximum()))
            || (node_detection && (passive || nid == "CANNM_PDU_OFF" || cbv == "CANNM_PDU_OFF"))
            || (nid != "CANNM_PDU_OFF" && nid == cbv)
            || (length == 1 && [nid, cbv].contains(&"CANNM_PDU_BYTE_1"))
            || (nid == "CANNM_PDU_OFF" && cbv == "CANNM_PDU_BYTE_1")
            || (nid == "CANNM_PDU_BYTE_1" && cbv == "CANNM_PDU_OFF")
            || flag(graph, index, "CanNmNodeIdEnabled") != Some(nid != "CANNM_PDU_OFF")
        {
            return Err(invalid(graph, index));
        }
        let mut nm = CanNmChannel {
            channel: channel.channel.clone(),
            receive,
            transmit,
            confirmation,
            length,
            node_id: match (nid, number(graph, index, "CanNmNodeId")) {
                ("CANNM_PDU_OFF", _) => 0,
                (_, Some(id)) => id,
                _ => return Err(invalid(graph, index)),
            },
            nid,
            cbv,
            node_detection,
            offset: 0,
            cycle: 0,
            repeat: 0,
            timeout: 0,
            wait_sleep: 0,
        };
        nm_timing(graph, index, &mut nm, period, passive)?;
        result.push(nm);
    }
    if !expected.is_empty() {
        return Err(invalid(graph, global));
    }
    result.sort_by(|a, b| a.channel.cmp(&b.channel));
    Ok((result, passive))
}
