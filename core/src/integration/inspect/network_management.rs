//! Validate the selected CAN networks and their LSduR routes.
use super::PlanDiagnostic;
use super::can_id;
use super::can_runtime::CommunicationRuntimeContract;
use super::cdd::{self, Filter};
use super::component::{decimal_thousandths, milliseconds};
use super::dem::DemContract;
use super::graph::Graph;
use super::mode::{ModeChannel, child, containers, fail, one, reference};
use super::routing::{GatewayEndpoint, single_frame_endpoint};
use super::schedule::{ScheduleContract, definition_is, value};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

pub(in crate::integration) const PARAMETERS: &str = "CanSMEnableBusOffDelay CanSMGetBusOffDelayFunction CanSMGetBusOffDelayHeader CanSMPncSupport CanSMSetBaudrateApi CanSMTxOfflineActiveSupport CanSMMainFunctionTimePeriod CanSMModeRequestRepetitionTime CanSMModeRequestRepetitionMax CanSMDevErrorDetect CanSMVersionInfoApi CanSMBorCounterL1ToL2 CanSMBorTimeL1 CanSMBorTimeL2 CanSMBorTimeTxEnsured CanSMBorTxConfirmationPolling CanNmBusLoadReductionEnabled CanNmBusSynchronizationEnabled CanNmComUserDataSupport CanNmCoordinatorSyncSupport CanNmDevErrorDetect CanNmDynamicPncToChannelMappingSupport CanNmGlobalPnSupport CanNmImmediateRestartEnabled CanNmImmediateTxconfEnabled CanNmPduRxIndicationEnabled CanNmRemoteSleepIndEnabled CanNmStateChangeIndEnabled CanNmUserDataEnabled CanNmVersionInfoApi CanNmActiveWakeupBitEnabled CanNmAllNmMessagesKeepAwake CanNmBusLoadReductionActive CanNmCarWakeUpBitPosition CanNmCarWakeUpBytePosition CanNmCarWakeUpFilterEnabled CanNmCarWakeUpFilterNodeId CanNmCarWakeUpRxEnabled CanNmDynamicPncToChannelMappingEnabled CanNmMsgReducedTime CanNmPnEnabled CanNmPnHandleMultipleNetworkRequests CanNmRemoteSleepIndTime CanNmRepeatMsgIndEnabled CanNmStayInPbsEnabled CanNmSynchronizedPncShutdownEnabled CanNmTxUserDataPduId CanNmMainFunctionPeriod CanNmPassiveModeEnabled CanNmNodeId CanNmImmediateNmTransmissions CanNmImmediateNmCycleTime CanNmMsgCycleTime CanNmMsgCycleOffset CanNmRepeatMessageTime CanNmTimeoutTime CanNmWaitBusSleepTime CanNmMsgTimeoutTime CanNmNodeDetectionEnabled CanNmNodeIdEnabled CanNmPduNidPosition CanNmPduCbvPosition CanNmRxPduId CanNmTxConfirmationPduId NmCarWakeUpRxEnabled NmCarWakeUpCallout NmPartialNetworkSupportEnabled NmPnEnabled NmPnEraCalcEnabled NmPnEiraCalcEnabled NmPnResetTime NmPncBitVectorOffset NmPncBitVectorLength NmPnFilterMaskByteIndex NmPnFilterMaskByteValue NmPassiveModeEnabled NmChannelSleepMaster NmStandardBusType NmGenericBusNmPrefix NmGenericBusNmShutdownTime NmCoordinatorSupportEnabled NmDevErrorDetect NmNumberOfChannels OsekNmMainFunctionPeriod OsekNmDevErrorDetect OsekNmVersionInfoApi OsekNmPassiveModeEnabled OsekNmComControlEnabled OsekNmUserDataEnabled OsekNmNodeId OsekNmBaseId OsekNmTypTime OsekNmMaxTime OsekNmErrorTime OsekNmWaitBusSleepTime OsekNmRxLimit OsekNmTxLimit OsekNmUserDataInitValue OsekNmRxPduId OsekNmTxConfirmationPduId";
pub(super) const REFERENCES: &str = "CanSMTransceiverId CANSM_E_MODE_REQUEST_TIMEOUT CanSMComMNetworkHandleRef CanSMControllerId CANSM_E_BUS_OFF CanNmComMNetworkHandleRef CanNmRxPduRef CanNmTxPduRef CanNmTxUserDataPduRef NmComMChannelRef NmEcucPartitionRef BswMCanSMChannelRef OsekNmComMNetworkHandleRef OsekNmRxPduRef OsekNmTxPduRef";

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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transceiver: Option<String>,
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
    #[serde(skip)]
    pub options: CanNmOptions,
    pub channel: String,
    pub receive: Vec<GatewayEndpoint>,
    pub transmit: Option<GatewayEndpoint>,
    #[serde(skip)]
    pub rx_ids: Vec<u16>,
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

#[derive(Clone, Debug, Default)]
pub(in crate::integration) struct OsekNmOptions {
    pub dev: bool,
    pub user_enabled: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::integration) struct OsekNmChannel {
    #[serde(skip)]
    pub options: OsekNmOptions,
    pub channel: String,
    #[serde(skip)]
    pub controller: String,
    #[serde(skip)]
    pub rx_pdu: String,
    pub receive: GatewayEndpoint,
    pub transmit: Option<GatewayEndpoint>,
    #[serde(skip)]
    pub filter: Filter,
    pub rx_id: u16,
    pub confirmation: u16,
    pub node_id: u8,
    pub base_id: u32,
    pub id_mask: u32,
    pub max_node_offset: u8,
    pub extended: bool,
    pub t_typ: u32,
    pub t_max: u32,
    pub t_error: u32,
    pub t_wait_bus_sleep: u32,
    pub rx_limit: u8,
    pub tx_limit: u8,
    pub user_data_init: u8,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::integration) struct NetworkManagement {
    pub can_sm: Vec<CanSmNetwork>,
    pub can_nm: Vec<CanNmChannel>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub osek_nm: Vec<OsekNmChannel>,
    pub passive: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub osek_passive: bool,
    #[serde(skip)]
    pub com_control: bool,
    #[serde(skip)]
    pub car_wake_up_callout: Option<String>,
    pub dev_error_detect: bool,
    pub partition: Option<String>,
}

pub(in crate::integration) struct NmApi {
    pub com_control: bool,
    pub pn: bool,
    pub wake: bool,
    pub remote: bool,
    pub coord: bool,
    pub timeout: bool,
    pub repeat: bool,
    pub node: bool,
}

impl NetworkManagement {
    pub(in crate::integration) fn nm_api(&self) -> NmApi {
        let any = |test: fn(&CanNmChannel) -> bool| self.can_nm.iter().any(test);
        NmApi {
            com_control: self.com_control,
            pn: any(|ch| ch.options.pn_length != 0),
            wake: any(|ch| ch.options.wake_mask != 0),
            remote: any(|ch| ch.options.remote != 0),
            coord: any(|ch| ch.options.coordinator),
            timeout: !self.passive && any(|ch| !ch.options.confirm),
            repeat: any(|ch| ch.node_detection),
            node: !self.osek_nm.is_empty() || any(|ch| ch.nid != "CANNM_PDU_OFF"),
        }
    }

    pub(in crate::integration) fn has_nm(&self) -> bool {
        !self.can_nm.is_empty() || !self.osek_nm.is_empty()
    }
}

#[derive(Clone, Debug, Default)]
pub(in crate::integration) struct CanNmOptions {
    pub dev: bool,
    pub user: Option<(String, u16)>,
    pub user_enabled: bool,
    pub user_offset: u8,
    pub user_length: u8,
    pub immediate: u8,
    pub fast_cycle: u32,
    pub reduced: u32,
    pub restart: bool,
    pub active: bool,
    pub confirm: bool,
    pub remote: u32,
    pub coordinator: bool,
    pub synchronize: bool,
    pub wake_byte: u8,
    pub wake_mask: u8,
    pub filter: bool,
    pub wake_node: u8,
    pub pn_length: u8,
    pub keep_awake: bool,
    pub multiple: bool,
    pub message_timeout: u32,
    pub mask: u8,
    pub reset: u32,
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
    if (flag(graph, general, "CanSMPncSupport") == Some(true))
        != containers(graph, "CanNmGlobalConfig")
            .into_iter()
            .any(|g| flag(graph, g, "CanNmGlobalPnSupport") == Some(true))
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
    let mut transceivers = BTreeSet::new();
    let mut controllers = BTreeSet::new();
    let mut event_ids = BTreeSet::new();
    for network in containers(graph, "CanSMManagerNetwork") {
        let comm = reference(graph, network, "CanSMComMNetworkHandleRef", "ComMChannel")?;
        let channel = channels
            .get_mut(&comm)
            .filter(|channel| channel.can_bus && channel.can_if_controller.is_empty())
            .ok_or_else(|| invalid(graph, network))?;
        let transceiver = if value(graph, network, "CanSMTransceiverId", true).is_some() {
            let target = reference(graph, network, "CanSMTransceiverId", "CanIfTrcvCfg")?;
            if !transceivers.insert(target) {
                return Err(invalid(graph, network));
            }
            Some(graph.elements[target].object.clone())
        } else {
            None
        };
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
            transceiver,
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

fn can_nm_options(
    graph: &Graph,
    global: usize,
    index: usize,
    period: u32,
    passive: bool,
    channel: &CanNmChannel,
) -> Result<CanNmOptions, Vec<PlanDiagnostic>> {
    let enabled = |name| flag(graph, global, name) == Some(true);
    let selected = |name| flag(graph, index, name) == Some(true);
    if [
        "CanNmVersionInfoApi",
        "CanNmDynamicPncToChannelMappingSupport",
        "CanNmPduRxIndicationEnabled",
        "CanNmStateChangeIndEnabled",
    ]
    .into_iter()
    .any(enabled)
        || (passive
            && [
                "CanNmComUserDataSupport",
                "CanNmImmediateRestartEnabled",
                "CanNmImmediateTxconfEnabled",
                "CanNmBusSynchronizationEnabled",
                "CanNmBusLoadReductionEnabled",
                "CanNmComControlEnabled",
                "CanNmCoordinatorSyncSupport",
                "CanNmRemoteSleepIndEnabled",
            ]
            .into_iter()
            .any(enabled))
    {
        return Err(invalid(graph, global));
    }
    if [
        "CanNmDynamicPncToChannelMappingEnabled",
        "CanNmSynchronizedPncShutdownEnabled",
        "CanNmRepeatMsgIndEnabled",
        "CanNmStayInPbsEnabled",
    ]
    .into_iter()
    .any(selected)
    {
        return Err(invalid(graph, index));
    }
    let mut o = CanNmOptions {
        dev: enabled("CanNmDevErrorDetect"),
        user_enabled: enabled("CanNmUserDataEnabled"),
        restart: enabled("CanNmImmediateRestartEnabled"),
        active: selected("CanNmActiveWakeupBitEnabled"),
        confirm: enabled("CanNmImmediateTxconfEnabled"),
        coordinator: enabled("CanNmCoordinatorSyncSupport"),
        synchronize: enabled("CanNmBusSynchronizationEnabled"),
        filter: selected("CanNmCarWakeUpFilterEnabled"),
        pn_length: u8::from(selected("CanNmPnEnabled")),
        keep_awake: selected("CanNmAllNmMessagesKeepAwake"),
        multiple: selected("CanNmPnHandleMultipleNetworkRequests"),
        ..Default::default()
    };
    let nid = channel.nid != "CANNM_PDU_OFF";
    let cbv = channel.cbv != "CANNM_PDU_OFF";
    if (o.active && passive) || (!cbv && (o.coordinator || o.active || o.pn_length != 0)) {
        return Err(invalid(graph, index));
    }
    if selected("CanNmBusLoadReductionActive") {
        if !enabled("CanNmBusLoadReductionEnabled") {
            return Err(invalid(graph, index));
        }
        o.reduced = ticks(graph, index, "CanNmMsgReducedTime", period, None)?;
    }
    if enabled("CanNmRemoteSleepIndEnabled") {
        o.remote = ticks(graph, index, "CanNmRemoteSleepIndTime", period, None)?;
    } else if value(graph, index, "CanNmRemoteSleepIndTime", false).is_some() {
        return Err(invalid(graph, index));
    }
    let wake = selected("CanNmCarWakeUpRxEnabled");
    if wake {
        o.wake_byte = number::<u8>(graph, index, "CanNmCarWakeUpBytePosition")
            .filter(|b| *b < channel.length)
            .ok_or_else(|| invalid(graph, index))?;
        let bit = number::<u8>(graph, index, "CanNmCarWakeUpBitPosition")
            .filter(|b| *b < 8)
            .ok_or_else(|| invalid(graph, index))?;
        o.wake_mask = 1u8 << bit;
    } else if o.filter
        || ["CanNmCarWakeUpBytePosition", "CanNmCarWakeUpBitPosition"]
            .into_iter()
            .any(|name| value(graph, index, name, false).is_some())
    {
        return Err(invalid(graph, index));
    }
    if o.filter {
        o.wake_node = number(graph, index, "CanNmCarWakeUpFilterNodeId")
            .filter(|_: &u8| nid)
            .ok_or_else(|| invalid(graph, index))?;
    } else if value(graph, index, "CanNmCarWakeUpFilterNodeId", false).is_some() {
        return Err(invalid(graph, index));
    }
    o.user_offset = u8::from(nid) + u8::from(cbv);
    let user = containers(graph, "CanNmUserDataTxPdu")
        .into_iter()
        .find(|p| graph.within(*p, index));
    if enabled("CanNmComUserDataSupport") != user.is_some() {
        return Err(invalid(graph, index));
    }
    if let Some(pdu) = user {
        let target = reference(graph, pdu, "CanNmTxUserDataPduRef", "Pdu")?;
        let id =
            number::<u16>(graph, pdu, "CanNmTxUserDataPduId").ok_or_else(|| invalid(graph, pdu))?;
        o.user = Some((graph.elements[target].object.clone(), id));
    }
    if o.user_enabled || o.user.is_some() {
        o.user_length = channel
            .length
            .checked_sub(o.user_offset + o.pn_length)
            .filter(|len| *len > 0)
            .ok_or_else(|| invalid(graph, index))?;
    }
    Ok(o)
}

fn nm_timing(
    graph: &Graph,
    index: usize,
    channel: &mut CanNmChannel,
    period: u32,
    passive: bool,
) -> Result<(), Vec<PlanDiagnostic>> {
    let options = &mut channel.options;
    options.immediate = number(graph, index, "CanNmImmediateNmTransmissions")
        .ok_or_else(|| invalid(graph, index))?;
    if (options.immediate != 0) != value(graph, index, "CanNmImmediateNmCycleTime", false).is_some()
        || (passive && options.immediate != 0)
    {
        return Err(fail(graph, index, "NM_IMMEDIATE_TRANSMISSION_UNSUPPORTED"));
    }
    options.fast_cycle = ticks(graph, index, "CanNmImmediateNmCycleTime", period, Some(0))?;
    if value(graph, index, "CanNmMsgTimeoutTime", false).is_some()
        && (options.pn_length == 0 || options.confirm || passive)
    {
        return Err(fail(graph, index, "NM_PARTIAL_NETWORKING_UNSUPPORTED"));
    }
    options.message_timeout = ticks(graph, index, "CanNmMsgTimeoutTime", period, Some(0))?;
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
                || options.message_timeout >= channel.cycle
                || options.reduced >= channel.cycle
                || (options.reduced != 0 && options.reduced < channel.cycle.div_ceil(2))
                || channel.timeout <= channel.cycle
                || !channel.repeat.is_multiple_of(channel.cycle)))
    {
        return Err(fail(graph, index, "NM_TIMEBASE"));
    }
    Ok(())
}

pub(super) fn inspect_nm_globals(
    graph: &Graph,
    partition: &str,
    count: usize,
    com_control: bool,
) -> Result<bool, Vec<PlanDiagnostic>> {
    if count == 0 {
        return Ok(false);
    }
    let global = one(graph, "NmGlobalConfig")?;
    let features = child(graph, global, "NmGlobalFeatures")?;
    let constants = child(graph, global, "NmGlobalConstants")?;
    let properties = child(graph, global, "NmGlobalProperties")?;
    if value(graph, global, "NmEcucPartitionRef", true).is_some_and(|path| path != partition) {
        return Err(invalid(graph, global));
    }
    if number::<usize>(graph, constants, "NmNumberOfChannels") != Some(count) {
        return Err(invalid(graph, constants));
    }
    if flag(graph, features, "NmCoordinatorSupportEnabled") != Some(false)
        || flag(graph, features, "NmComControlEnabled") != Some(com_control)
    {
        return Err(invalid(graph, features));
    }
    flag(graph, properties, "NmDevErrorDetect").ok_or_else(|| invalid(graph, properties))
}

pub(super) struct NmInspection {
    pub car_wake_up_callout: Option<String>,
    pub can_nm: Vec<CanNmChannel>,
    pub osek_nm: Vec<OsekNmChannel>,
    pub passive: bool,
    pub osek_passive: bool,
}

fn osek_nm_rx_endpoint(
    graph: &Graph,
    rx_cfg: usize,
    controller: &str,
    physical: &str,
) -> Result<(String, GatewayEndpoint, Filter), Vec<PlanDiagnostic>> {
    let pdu = reference(graph, rx_cfg, "OsekNmRxPduRef", "Pdu")?;
    let pdu_path = graph.elements[pdu].object.clone();
    let matches: Vec<_> = containers(graph, "CanIfRxPduCfg")
        .into_iter()
        .filter(|candidate| value(graph, *candidate, "CanIfRxPduRef", true) == Some(&pdu_path))
        .collect();
    let [can_if] = matches.as_slice() else {
        return Err(invalid(graph, rx_cfg));
    };
    let hrh = reference(graph, *can_if, "CanIfRxPduHrhIdRef", "CanIfHrhCfg")?;
    if value(graph, hrh, "CanIfHrhCanCtrlIdRef", true) != Some(controller) {
        return Err(invalid(graph, rx_cfg));
    }
    let (can_id, accepts_fd) =
        can_id::pdu_id(graph, *can_if, true).ok_or_else(|| invalid(graph, *can_if))?;
    // OSEK Direct NM 2.5.3 operates over Classical CAN only (reject CAN FD and dual-FD Rx types).
    if (can_id & can_id::FD != 0) || accepts_fd {
        return Err(invalid(graph, *can_if));
    }
    if let Some(target) = can_id::pdu_trigger_reference(graph, pdu)? {
        let fd_trigger = graph
            .of_kind("CAN-FRAME-TRIGGERING")
            .into_iter()
            .filter(|trigger| can_id::trigger_references(graph, *trigger, target))
            .any(|trigger| {
                can_id::trigger_id(graph, trigger).is_some_and(|id| (id & can_id::FD) != 0)
            });
        if fd_trigger {
            return Err(invalid(graph, pdu));
        }
    }
    let length = number::<u8>(graph, pdu, "PduLength")
        .filter(|len| (2..=8).contains(len))
        .ok_or_else(|| invalid(graph, pdu))?;
    // CanIf synthesizes CAN_ID_32 metadata only for an explicit filter with frame_length == 0.
    if flag(graph, *can_if, "CanIfRxPduDataLengthCheck") == Some(true)
        && number::<u8>(graph, *can_if, "CanIfRxPduDataLength").unwrap_or(0) != 0
    {
        return Err(invalid(graph, *can_if));
    }
    cdd::check_can_id_32_metadata(graph, pdu, true)?;
    let filter = cdd::inspect_filter(graph, *can_if, can_id)?;
    if filter == Filter::Exact {
        return Err(fail(graph, *can_if, "CANIF_RX_FILTER"));
    }
    let handle =
        number::<u16>(graph, *can_if, "CanIfRxPduId").ok_or_else(|| invalid(graph, *can_if))?;
    Ok((
        pdu_path,
        GatewayEndpoint {
            can_if_pdu: graph.elements[*can_if].object.clone(),
            channel: physical.to_owned(),
            can_id,
            accepts_fd: false,
            fd_trigger: false,
            handle,
            length,
        },
        filter,
    ))
}

fn osek_nm_tx_endpoint(
    graph: &Graph,
    tx_cfg: usize,
    controller: &str,
    physical: &str,
    expected_extended: bool,
    expected_raw_id: u32,
) -> Result<(GatewayEndpoint, u16), Vec<PlanDiagnostic>> {
    let pdu = reference(graph, tx_cfg, "OsekNmTxPduRef", "Pdu")?;
    let pdu_path = graph.elements[pdu].object.as_str();
    if value(graph, pdu, "MetaDataTypeRef", true).is_some() {
        return Err(invalid(graph, pdu));
    }
    let matches: Vec<_> = containers(graph, "CanIfTxPduCfg")
        .into_iter()
        .filter(|candidate| value(graph, *candidate, "CanIfTxPduRef", true) == Some(pdu_path))
        .collect();
    let [can_if] = matches.as_slice() else {
        return Err(invalid(graph, tx_cfg));
    };
    let buffer = reference(graph, *can_if, "CanIfTxPduBufferRef", "CanIfBufferCfg")?;
    let hth = reference(graph, buffer, "CanIfBufferHthRef", "CanIfHthCfg")?;
    if value(graph, hth, "CanIfHthCanCtrlIdRef", true) != Some(controller) {
        return Err(invalid(graph, tx_cfg));
    }
    let (can_id, _) =
        can_id::pdu_id(graph, *can_if, false).ok_or_else(|| invalid(graph, *can_if))?;
    if (can_id & can_id::FD != 0)
        || ((can_id & can_id::EXTENDED != 0) != expected_extended)
        || ((can_id & can_id::EXTENDED_MAX) != expected_raw_id)
    {
        return Err(invalid(graph, *can_if));
    }
    if let Some(target) = can_id::pdu_trigger_reference(graph, pdu)? {
        let fd_trigger = graph
            .of_kind("CAN-FRAME-TRIGGERING")
            .into_iter()
            .filter(|trigger| can_id::trigger_references(graph, *trigger, target))
            .any(|trigger| {
                can_id::trigger_id(graph, trigger).is_some_and(|id| (id & can_id::FD) != 0)
            });
        if fd_trigger {
            return Err(invalid(graph, pdu));
        }
    }
    let length = number::<u8>(graph, pdu, "PduLength")
        .filter(|len| *len == 8)
        .ok_or_else(|| invalid(graph, pdu))?;
    let handle =
        number::<u16>(graph, *can_if, "CanIfTxPduId").ok_or_else(|| invalid(graph, *can_if))?;
    let confirmation = number::<u16>(graph, tx_cfg, "OsekNmTxConfirmationPduId")
        .ok_or_else(|| invalid(graph, tx_cfg))?;
    Ok((
        GatewayEndpoint {
            can_if_pdu: graph.elements[*can_if].object.clone(),
            channel: physical.to_owned(),
            can_id,
            accepts_fd: false,
            fd_trigger: false,
            handle,
            length,
        },
        confirmation,
    ))
}

fn inspect_osek_nm(
    graph: &Graph,
    schedule: &ScheduleContract,
    channels: &BTreeMap<usize, ModeChannel>,
    communication: &CommunicationRuntimeContract,
    bindings: &BTreeMap<usize, (usize, usize)>,
) -> Result<(Vec<OsekNmChannel>, bool), Vec<PlanDiagnostic>> {
    let global = one(graph, "OsekNmGlobalConfig")?;
    let period = main_period(
        graph,
        global,
        "OsekNmMainFunctionPeriod",
        "OsekNm_MainFunction",
        schedule,
    )?;
    let passive =
        flag(graph, global, "OsekNmPassiveModeEnabled").ok_or_else(|| invalid(graph, global))?;
    let dev = flag(graph, global, "OsekNmDevErrorDetect").ok_or_else(|| invalid(graph, global))?;
    let user_enabled =
        flag(graph, global, "OsekNmUserDataEnabled").ok_or_else(|| invalid(graph, global))?;
    let com_control =
        flag(graph, global, "OsekNmComControlEnabled").ok_or_else(|| invalid(graph, global))?;
    // UDS 0x28 CommunicationControl is unsupported on OsekNm channels (matching uds.rs),
    // so reject OsekNmComControlEnabled = true rather than silently accepting a no-op.
    if flag(graph, global, "OsekNmVersionInfoApi") == Some(true) || com_control {
        return Err(invalid(graph, global));
    }
    let mut remaining: BTreeSet<usize> = bindings.keys().copied().collect();
    let mut result = Vec::new();
    let mut rx_handles = BTreeSet::new();
    let mut confirmations = BTreeSet::new();
    for index in containers(graph, "OsekNmChannelConfig") {
        let comm = reference(graph, index, "OsekNmComMNetworkHandleRef", "ComMChannel")?;
        if !remaining.remove(&comm) || (channels[&comm].nm_variant == NmVariant::Passive) != passive
        {
            return Err(invalid(graph, index));
        }
        let &(nm_binding, generic_binding) =
            bindings.get(&comm).ok_or_else(|| invalid(graph, index))?;
        if flag(graph, nm_binding, "NmPassiveModeEnabled") != Some(passive) {
            return Err(invalid(graph, nm_binding));
        }
        let channel = &channels[&comm];
        let bus = communication
            .channels
            .iter()
            .find(|bus| bus.can_if_controller == channel.can_if_controller)
            .ok_or_else(|| invalid(graph, index))?;
        let rx_cfgs: Vec<_> = containers(graph, "OsekNmRxPdu")
            .into_iter()
            .filter(|pdu| graph.within(*pdu, index))
            .collect();
        let [rx_cfg] = rx_cfgs.as_slice() else {
            return Err(invalid(graph, index));
        };
        let rx_id = number::<u16>(graph, *rx_cfg, "OsekNmRxPduId")
            .ok_or_else(|| invalid(graph, *rx_cfg))?;
        if !rx_handles.insert(rx_id) || u32::from(rx_id) > communication.pdu_id_type.maximum() {
            return Err(invalid(graph, *rx_cfg));
        }
        let (rx_pdu, receive, filter) = osek_nm_rx_endpoint(
            graph,
            *rx_cfg,
            &bus.can_if_controller,
            &bus.physical_channel,
        )?;
        let extended = (receive.can_id & can_id::EXTENDED) != 0;
        let max_can_id = if extended {
            can_id::EXTENDED_MAX
        } else {
            0x7ff
        };
        let base_id =
            number::<u32>(graph, index, "OsekNmBaseId").ok_or_else(|| invalid(graph, index))?;
        let node_id =
            number::<u8>(graph, index, "OsekNmNodeId").ok_or_else(|| invalid(graph, index))?;
        if base_id > max_can_id || (receive.can_id & can_id::EXTENDED_MAX) != base_id {
            return Err(invalid(graph, index));
        }
        let (id_mask, max_node_offset) = match filter {
            Filter::Range(upper) => {
                let offset = upper
                    .checked_sub(base_id)
                    .ok_or_else(|| invalid(graph, index))?;
                if upper > max_can_id || offset > 255 || u32::from(node_id) > offset {
                    return Err(invalid(graph, index));
                }
                (0u32, offset as u8)
            }
            Filter::Mask(mask) => {
                let wildcard = (!mask) & max_can_id;
                if mask == 0
                    || (mask & !max_can_id) != 0
                    || (wildcard & wildcard.wrapping_add(1)) != 0
                    || wildcard > 255
                    || (base_id & wildcard) != 0
                    || max_can_id - base_id < wildcard
                    || u32::from(node_id) > wildcard
                {
                    return Err(invalid(graph, index));
                }
                (mask, wildcard as u8)
            }
            Filter::Exact => return Err(fail(graph, index, "CANIF_RX_FILTER")),
        };
        let tx_cfgs: Vec<_> = containers(graph, "OsekNmTxPdu")
            .into_iter()
            .filter(|pdu| graph.within(*pdu, index))
            .collect();
        let (transmit, confirmation) = match (passive, tx_cfgs.as_slice()) {
            (true, []) => (None, 0u16),
            (false, [tx_cfg]) => {
                let expected_tx_raw = base_id + u32::from(node_id);
                let (endpoint, confirmation) = osek_nm_tx_endpoint(
                    graph,
                    *tx_cfg,
                    &bus.can_if_controller,
                    &bus.physical_channel,
                    extended,
                    expected_tx_raw,
                )?;
                if !confirmations.insert(confirmation)
                    || u32::from(confirmation) > communication.pdu_id_type.maximum()
                {
                    return Err(invalid(graph, *tx_cfg));
                }
                (Some(endpoint), confirmation)
            }
            _ => return Err(invalid(graph, index)),
        };
        let t_typ = ticks(graph, index, "OsekNmTypTime", period, None)?;
        let t_max = ticks(graph, index, "OsekNmMaxTime", period, None)?;
        let t_error = ticks(graph, index, "OsekNmErrorTime", period, None)?;
        let t_wait_bus_sleep = ticks(graph, index, "OsekNmWaitBusSleepTime", period, None)?;
        let shutdown_ticks = ticks(
            graph,
            generic_binding,
            "NmGenericBusNmShutdownTime",
            period,
            None,
        )?;
        if t_typ == 0
            || t_max <= t_typ
            || t_error == 0
            || t_wait_bus_sleep == 0
            || shutdown_ticks != t_wait_bus_sleep
        {
            return Err(fail(graph, index, "NM_TIMEBASE"));
        }
        let rx_limit = number::<u8>(graph, index, "OsekNmRxLimit").unwrap_or(4);
        let tx_limit = number::<u8>(graph, index, "OsekNmTxLimit").unwrap_or(8);
        if rx_limit == 0 || tx_limit == 0 {
            return Err(invalid(graph, index));
        }
        let user_data_init = number::<u8>(graph, index, "OsekNmUserDataInitValue").unwrap_or(255);
        result.push(OsekNmChannel {
            options: OsekNmOptions { dev, user_enabled },
            channel: channel.channel.clone(),
            controller: bus.can_if_controller.clone(),
            rx_pdu,
            receive,
            transmit,
            filter,
            rx_id,
            confirmation,
            node_id,
            base_id,
            id_mask,
            max_node_offset,
            extended,
            t_typ,
            t_max,
            t_error,
            t_wait_bus_sleep,
            rx_limit,
            tx_limit,
            user_data_init,
        });
    }
    if !remaining.is_empty() {
        return Err(invalid(graph, global));
    }
    result.sort_by(|a, b| a.channel.cmp(&b.channel));
    Ok((result, passive))
}

pub(super) fn inspect_nm(
    graph: &Graph,
    schedule: &ScheduleContract,
    channels: &BTreeMap<usize, ModeChannel>,
    communication: &CommunicationRuntimeContract,
    com_control: bool,
) -> Result<NmInspection, Vec<PlanDiagnostic>> {
    let expected: BTreeSet<_> = channels
        .iter()
        .filter_map(|(index, channel)| (channel.nm_variant != NmVariant::None).then_some(*index))
        .collect();
    let can_nm_modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "CanNm"))
        .collect();
    let osek_nm_modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| {
            graph.text(*index, "DEFINITION-REF") == Some("/AUTOSAR_Autra/EcucDefs/OsekNm")
        })
        .collect();
    let nm_modules: Vec<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "Nm"))
        .collect();
    if expected.is_empty() {
        return match can_nm_modules
            .first()
            .or_else(|| osek_nm_modules.first())
            .or_else(|| nm_modules.first())
        {
            Some(index) => Err(invalid(graph, *index)),
            None => Ok(NmInspection {
                car_wake_up_callout: None,
                can_nm: Vec::new(),
                osek_nm: Vec::new(),
                passive: false,
                osek_passive: false,
            }),
        };
    }
    let features = one(graph, "NmGlobalFeatures")?;
    let properties = one(graph, "NmGlobalProperties")?;
    let mut can_nm_bindings = BTreeMap::new();
    let mut osek_nm_bindings = BTreeMap::new();
    let mut mapped = BTreeSet::new();
    for nm in containers(graph, "NmChannelConfig") {
        let comm = reference(graph, nm, "NmComMChannelRef", "ComMChannel")?;
        if !expected.contains(&comm)
            || !mapped.insert(comm)
            || flag(graph, nm, "NmChannelSleepMaster") == Some(true)
        {
            return Err(invalid(graph, nm));
        }
        let std_buses: Vec<_> = containers(graph, "NmStandardBusNmConfig")
            .into_iter()
            .filter(|bus| graph.within(*bus, nm))
            .collect();
        let generic_buses: Vec<_> = containers(graph, "NmGenericBusNmConfig")
            .into_iter()
            .filter(|bus| graph.within(*bus, nm))
            .collect();
        match (std_buses.as_slice(), generic_buses.as_slice()) {
            ([bus], []) => {
                if value(graph, *bus, "NmStandardBusType", false) != Some("NM_BUSNM_CANNM") {
                    return Err(invalid(graph, nm));
                }
                can_nm_bindings.insert(comm, nm);
            }
            ([], [generic]) => {
                if value(graph, *generic, "NmGenericBusNmPrefix", false) != Some("OsekNm") {
                    return Err(invalid(graph, nm));
                }
                let masks = containers(graph, "NmPnFilterMaskByte")
                    .into_iter()
                    .any(|m| graph.within(m, nm));
                // Partial Networking is unsupported on OsekNm channels.
                if flag(graph, nm, "NmPnEnabled") == Some(true)
                    || flag(graph, nm, "NmPnEraCalcEnabled") == Some(true)
                    || number::<u8>(graph, nm, "NmPncBitVectorLength").unwrap_or(0) != 0
                    || masks
                {
                    return Err(invalid(graph, nm));
                }
                osek_nm_bindings.insert(comm, (nm, *generic));
            }
            _ => return Err(invalid(graph, nm)),
        }
    }
    if mapped != expected {
        return Err(invalid(graph, features));
    }
    let (can_nm, passive) = if can_nm_bindings.is_empty() {
        if let Some(index) = can_nm_modules.first() {
            return Err(invalid(graph, *index));
        }
        if flag(graph, features, "NmPartialNetworkSupportEnabled") == Some(true) {
            return Err(invalid(graph, features));
        }
        if flag(graph, properties, "NmPnEiraCalcEnabled") == Some(true)
            || value(graph, properties, "NmPnResetTime", false).is_some()
            || number::<u8>(graph, properties, "NmPncBitVectorOffset").unwrap_or(0) != 0
        {
            return Err(invalid(graph, properties));
        }
        (Vec::new(), false)
    } else {
        inspect_can_nm_channels(
            graph,
            schedule,
            channels,
            communication,
            (features, properties),
            &can_nm_bindings,
            com_control,
        )?
    };
    let (osek_nm, osek_passive) = if osek_nm_bindings.is_empty() {
        if let Some(index) = osek_nm_modules.first() {
            return Err(invalid(graph, *index));
        }
        (Vec::new(), false)
    } else {
        if osek_nm_modules.len() != 1 {
            return Err(invalid(
                graph,
                osek_nm_modules.first().copied().unwrap_or(features),
            ));
        }
        inspect_osek_nm(graph, schedule, channels, communication, &osek_nm_bindings)?
    };
    let wake = can_nm.iter().any(|ch| ch.options.wake_mask != 0);
    let callout = value(graph, features, "NmCarWakeUpCallout", false);
    if flag(graph, features, "NmCarWakeUpRxEnabled") != Some(wake)
        || callout.is_some_and(|name| !wake || !super::catalog::c_identifier(name))
    {
        return Err(invalid(graph, features));
    }
    Ok(NmInspection {
        car_wake_up_callout: callout.map(str::to_owned),
        can_nm,
        osek_nm,
        passive,
        osek_passive,
    })
}

fn inspect_can_nm_com_control(
    graph: &Graph,
    global: usize,
    com_control: bool,
) -> Result<(), Vec<PlanDiagnostic>> {
    if flag(graph, global, "CanNmComControlEnabled") != Some(com_control) {
        return Err(invalid(graph, global));
    }
    Ok(())
}

fn inspect_can_nm_channels(
    graph: &Graph,
    schedule: &ScheduleContract,
    channels: &BTreeMap<usize, ModeChannel>,
    communication: &CommunicationRuntimeContract,
    (features, properties): (usize, usize),
    bindings: &BTreeMap<usize, usize>,
    com_control: bool,
) -> Result<(Vec<CanNmChannel>, bool), Vec<PlanDiagnostic>> {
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
    inspect_can_nm_com_control(graph, global, com_control)?;
    let pn = flag(graph, global, "CanNmGlobalPnSupport") == Some(true);
    if pn != (flag(graph, features, "NmPartialNetworkSupportEnabled") == Some(true)) {
        return Err(invalid(graph, features));
    }
    if pn != (flag(graph, properties, "NmPnEiraCalcEnabled") == Some(true))
        || (!pn
            && (value(graph, properties, "NmPnResetTime", false).is_some()
                || number::<u8>(graph, properties, "NmPncBitVectorOffset").unwrap_or(0) != 0))
    {
        return Err(invalid(graph, properties));
    }
    if pn
        && !schedule
            .entities
            .iter()
            .any(|e| !e.application && e.symbol == "Nm_MainFunction" && e.period_ms == period)
    {
        return Err(fail(graph, global, "NM_TIMEBASE"));
    }
    for &nm in bindings.values() {
        if flag(graph, nm, "NmPassiveModeEnabled") != Some(passive) {
            return Err(invalid(graph, nm));
        }
    }
    let mut expected: BTreeSet<usize> = bindings.keys().copied().collect();
    let mut result = Vec::new();
    let mut confirmations = BTreeSet::new();
    let mut rx_handles = BTreeSet::new();
    let mut users = BTreeSet::new();
    let mut user_ids = BTreeSet::new();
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
        let mut rx_ids = Vec::new();
        for pdu in containers(graph, "CanNmRxPdu")
            .into_iter()
            .filter(|pdu| graph.within(*pdu, index))
        {
            let id =
                number::<u16>(graph, pdu, "CanNmRxPduId").ok_or_else(|| invalid(graph, pdu))?;
            if !rx_handles.insert(id) || u32::from(id) > communication.pdu_id_type.maximum() {
                return Err(invalid(graph, pdu));
            }
            rx_ids.push(id);
        }
        let mut nm = CanNmChannel {
            options: CanNmOptions::default(),
            rx_ids,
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
        nm.options = can_nm_options(graph, global, index, period, passive, &nm)?;
        let binding = bindings[&comm];
        let enabled = nm.options.pn_length != 0;
        let masks: Vec<_> = containers(graph, "NmPnFilterMaskByte")
            .into_iter()
            .filter(|m| graph.within(*m, binding))
            .collect();
        if enabled != (flag(graph, binding, "NmPnEnabled") == Some(true))
            || enabled != (flag(graph, binding, "NmPnEraCalcEnabled") == Some(true))
            || number::<u8>(graph, binding, "NmPncBitVectorLength").unwrap_or(0)
                != u8::from(enabled)
            || masks.len() != usize::from(enabled)
        {
            return Err(invalid(graph, binding));
        }
        if enabled {
            if !pn
                || passive
                || number::<u8>(graph, properties, "NmPncBitVectorOffset") != Some(length - 1)
                || nm.options.user_offset >= length
                || number::<u8>(graph, masks[0], "NmPnFilterMaskByteIndex") != Some(0)
            {
                return Err(invalid(graph, index));
            }
            nm.options.mask = number::<u8>(graph, masks[0], "NmPnFilterMaskByteValue")
                .filter(|v| *v != 0)
                .ok_or_else(|| invalid(graph, masks[0]))?;
            nm.options.reset = ticks(graph, properties, "NmPnResetTime", period, None)?;
        } else if nm.options.keep_awake || nm.options.multiple {
            return Err(invalid(graph, index));
        }
        if let Some((path, id)) = &nm.options.user
            && (!users.insert(path.clone())
                || !user_ids.insert(*id)
                || u32::from(*id) > communication.pdu_id_type.maximum())
        {
            return Err(invalid(graph, index));
        }
        nm_timing(graph, index, &mut nm, period, passive)?;
        if enabled
            && (nm.options.reset <= nm.cycle
                || nm.options.reset >= nm.timeout
                || (nm.options.multiple && nm.options.immediate == 0))
        {
            return Err(invalid(graph, index));
        }
        result.push(nm);
    }
    if !expected.is_empty() || pn != result.iter().any(|nm| nm.options.pn_length != 0) {
        return Err(invalid(graph, global));
    }
    result.sort_by(|a, b| a.channel.cmp(&b.channel));
    Ok((result, passive))
}

#[cfg(test)]
mod tests {
    use super::super::graph::Graph;
    use super::{inspect_can_nm_com_control, inspect_nm_globals, one};
    use crate::definitions::DefinitionCatalog;
    use crate::integration::InputSource;

    fn nm_graph(nm_com_control: bool, cannm_com_control: bool) -> Graph {
        let xml = format!(
            r#"<AUTOSAR xmlns="http://autosar.org/schema/r4.0">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Configuration</SHORT-NAME>
      <ELEMENTS>
        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>Nm</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Nm</DEFINITION-REF>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>Global</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Nm/NmGlobalConfig</DEFINITION-REF>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>Constants</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Nm/NmGlobalConfig/NmGlobalConstants</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Nm/NmGlobalConfig/NmGlobalConstants/NmNumberOfChannels</DEFINITION-REF>
                      <VALUE>1</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>Features</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Nm/NmGlobalConfig/NmGlobalFeatures</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Nm/NmGlobalConfig/NmGlobalFeatures/NmCarWakeUpRxEnabled</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Nm/NmGlobalConfig/NmGlobalFeatures/NmComControlEnabled</DEFINITION-REF>
                      <VALUE>{nm_com_control}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Nm/NmGlobalConfig/NmGlobalFeatures/NmCoordinatorSupportEnabled</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>Properties</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Nm/NmGlobalConfig/NmGlobalProperties</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Nm/NmGlobalConfig/NmGlobalProperties/NmDevErrorDetect</DEFINITION-REF>
                      <VALUE>true</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>CanNm</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/CanNm</DEFINITION-REF>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>Global</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig</DEFINITION-REF>
              <PARAMETER-VALUES>
                <ECUC-NUMERICAL-PARAM-VALUE>
                  <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmComControlEnabled</DEFINITION-REF>
                  <VALUE>{cannm_com_control}</VALUE>
                </ECUC-NUMERICAL-PARAM-VALUE>
              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>"#
        );
        let source = InputSource::new("ecuc.arxml", xml.into_bytes()).unwrap();
        let catalog = DefinitionCatalog::builtin().unwrap();
        Graph::from_catalog_target_scope(&[source], &catalog).unwrap()
    }

    #[test]
    fn nm_and_cannm_com_control_flags_must_match_diagnostic_control_without_dcm_protocol_row() {
        let disabled = nm_graph(false, false);
        assert!(inspect_nm_globals(&disabled, "/Partition", 1, false).unwrap());
        let cannm_global = one(&disabled, "CanNmGlobalConfig").unwrap();
        inspect_can_nm_com_control(&disabled, cannm_global, false).unwrap();

        let nm_only_enabled = nm_graph(true, false);
        let issues = inspect_nm_globals(&nm_only_enabled, "/Partition", 1, false).unwrap_err();
        assert!(issues.iter().any(|issue| {
            issue.code == "NM_CONFIGURATION"
                && issue.object.as_deref() == Some("/Configuration/Nm/Global/Features")
        }));
        assert!(inspect_nm_globals(&nm_only_enabled, "/Partition", 1, true).is_ok());

        let cannm_only_enabled = nm_graph(false, true);
        let cannm_global = one(&cannm_only_enabled, "CanNmGlobalConfig").unwrap();
        let issues =
            inspect_can_nm_com_control(&cannm_only_enabled, cannm_global, false).unwrap_err();
        assert!(issues.iter().any(|issue| {
            issue.code == "NM_CONFIGURATION"
                && issue.object.as_deref() == Some("/Configuration/CanNm/Global")
        }));
        assert!(inspect_can_nm_com_control(&cannm_only_enabled, cannm_global, true).is_ok());
    }
}
