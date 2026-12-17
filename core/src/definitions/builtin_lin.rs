//! AUTOSAR CP R24-11 ECUC vocabulary for Lin, LinTrcv, LinIf, and LinSM.

use super::{Author, PDU, U8, U16};
use crate::message::LocalizedText;

const COMM_CHANNEL: &str = "ComM/ComMConfigSet/ComMChannel";
const ECUM_WAKEUP: &str = "EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMWakeupSource";
const MCU_CLOCK_REF: &str =
    "Mcu/McuModuleConfiguration/McuClockSettingConfig/McuClockReferencePoint";

pub(super) fn populate(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    lin(a)?;
    lin_trcv(a)?;
    lin_if(a)?;
    lin_sm(a)
}

fn lin(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("Lin", 0, None)?;

    let general = "Lin/LinGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "LinDevErrorDetect LinVersionInfoApi", 1)?;
    a.default(general, "LinDevErrorDetect", "false");
    a.default(general, "LinVersionInfoApi", "false");
    a.integers(general, "LinIndex", "0", U8, 1)?;
    a.integers(general, "LinTimeoutDuration", "0", U16, 1)?;

    let global = "Lin/LinGlobalConfig";
    a.container(global, 1, Some(1))?;
    let channel = "Lin/LinGlobalConfig/LinChannel";
    a.container(channel, 1, None)?;
    a.integers(channel, "LinChannelBaudRate", "1000", "20000", 1)?;
    a.integers(channel, "LinChannelId", "0", U16, 1)?;
    a.booleans(channel, "LinChannelWakeupSupport", 1)?;
    a.enumeration(channel, "LinNodeType", "MASTER SLAVE", 1)?;
    a.reference(
        channel,
        "LinChannelEcuMWakeupSource",
        ECUM_WAKEUP,
        0,
        Some(1),
    )?;
    a.reference(channel, "LinClockRef", MCU_CLOCK_REF, 1, Some(1))
}

fn lin_trcv(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("LinTrcv", 0, None)?;

    let general = "LinTrcv/LinTrcvGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "LinTrcvDevErrorDetect LinTrcvVersionInfoApi LinTrcvWakeUpSupport",
        1,
    )?;
    a.default(general, "LinTrcvDevErrorDetect", "false");
    a.default(general, "LinTrcvVersionInfoApi", "false");
    a.integers(general, "LinTrcvIndex", "0", U8, 1)?;

    let channel = "LinTrcv/LinTrcvChannel";
    a.container(channel, 1, None)?;
    a.integers(channel, "LinTrcvChannelId", "0", U8, 1)?;
    a.booleans(channel, "LinTrcvChannelUsed LinTrcvWakeupByBusUsed", 1)?;
    a.default(channel, "LinTrcvChannelUsed", "true");
    a.default(channel, "LinTrcvWakeupByBusUsed", "false");
    a.reference(channel, "LinTrcvWakeupSourceRef", ECUM_WAKEUP, 0, Some(1))
}

fn lin_if(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("LinIf", 0, Some(1))?;

    let general = "LinIf/LinIfGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "LinIfBusMirroringSupported LinIfDevErrorDetect LinIfMultipleDriversSupported \
         LinIfMultipleTrcvDriverSupported LinIfNcOptionalRequestSupported LinIfTpSupported \
         LinIfTrcvDriverSupported LinIfVersionInfoApi",
        1,
    )?;
    a.default(general, "LinIfBusMirroringSupported", "false");
    a.default(general, "LinIfDevErrorDetect", "false");
    a.default(general, "LinIfVersionInfoApi", "false");

    let global = "LinIf/LinIfGlobalConfig";
    a.container(global, 1, Some(1))?;
    let channel = "LinIf/LinIfGlobalConfig/LinIfChannel";
    a.container(channel, 1, None)?;
    a.floats_min(channel, "LinIfBusIdleTimeoutPeriod", "0.1", None, 1)?;
    a.default(channel, "LinIfBusIdleTimeoutPeriod", "4");
    a.enumeration(
        channel,
        "LinIfGotoSleepConfirmationUL LinIfWakeupConfirmationUL",
        "CDD LIN_SM",
        1,
    )?;
    a.enumeration(
        channel,
        "LinIfScheduleRequestConfirmationUL",
        "CDD LIN_SM",
        0,
    )?;
    a.floats(channel, "LinIfMainFunctionPeriod", None, 1)?;
    a.booleans(channel, "LinIfScheduleChangeNextTimeBase", 0)?;
    a.reference(
        channel,
        "LinIfChannelRef",
        "Lin/LinGlobalConfig/LinChannel",
        1,
        Some(1),
    )?;
    a.reference(
        channel,
        "LinIfComMNetworkHandleRef",
        COMM_CHANNEL,
        1,
        Some(1),
    )?;

    let node_type = format!("{channel}/LinIfNodeType");
    a.choice(&node_type, 1, Some(1))?;
    let master = format!("{node_type}/LinIfMaster");
    a.container(&master, 0, Some(1))?;
    a.floats(&master, "LinIfJitter", Some("0.255"), 1)?;
    let slave = format!("{node_type}/LinIfSlave");
    a.container(&slave, 0, Some(1))?;
    a.enumeration(
        &slave,
        "LinIfLinProtocolVersion",
        "ISO17987 LIN13 LIN20 LIN21 LIN22",
        1,
    )?;

    let frame = format!("{channel}/LinIfFrame");
    a.container(&frame, 0, None)?;
    a.enumeration(&frame, "LinIfChecksumType", "CLASSIC ENHANCED", 0)?;
    a.integers(&frame, "LinIfFrameId LinIfFrameIndex", "0", "63", 0)?;
    a.enumeration(
        &frame,
        "LinIfFrameType",
        "ASSIGN ASSIGN_FRAME_ID_RANGE ASSIGN_NAD CONDITIONAL EVENT_TRIGGERED FREE MRF \
         SAVE_CONFIGURATION SPORADIC SRF UNASSIGN UNCONDITIONAL",
        1,
    )?;

    let direction = format!("{frame}/LinIfPduDirection");
    a.choice(&direction, 0, Some(1))?;
    a.container(&format!("{direction}/LinIfInternalPdu"), 0, Some(1))?;
    a.container(&format!("{direction}/LinIfSlaveToSlavePdu"), 0, Some(1))?;
    let rx_pdu = format!("{direction}/LinIfRxPdu");
    a.container(&rx_pdu, 0, Some(1))?;
    a.reference(&rx_pdu, "LinIfRxPduRef", PDU, 1, Some(1))?;
    let tx_pdu = format!("{direction}/LinIfTxPdu");
    a.container(&tx_pdu, 0, Some(1))?;
    a.integers(&tx_pdu, "LinIfTxPduId", "0", U16, 1)?;
    a.reference(&tx_pdu, "LinIfTxPduRef", PDU, 1, Some(1))?;

    let schedule = format!("{channel}/LinIfScheduleTable");
    a.container(&schedule, 0, None)?;
    a.enumeration(
        &schedule,
        "LinIfResumePosition",
        "CONTINUE_AT_IT_POINT START_FROM_BEGINNING",
        1,
    )?;
    a.enumeration(&schedule, "LinIfRunMode", "RUN_CONTINUOUS RUN_ONCE", 1)?;
    a.integers(&schedule, "LinIfScheduleTableIndex", "0", U8, 1)?;

    let entry = format!("{schedule}/LinIfEntry");
    a.container(&entry, 0, None)?;
    a.floats(&entry, "LinIfDelay", Some("0.255"), 1)?;
    a.integers(&entry, "LinIfEntryIndex", "0", U8, 1)?;
    a.reference(&entry, "LinIfFrameRef", &frame, 1, Some(1))?;

    let trcv_cfg = format!("{channel}/LinIfTransceiverDrvConfig");
    a.container(&trcv_cfg, 0, Some(1))?;
    a.reference(
        &trcv_cfg,
        "LinIfTrcvIdRef",
        "LinTrcv/LinTrcvChannel",
        1,
        Some(1),
    )
}

fn lin_sm(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("LinSM", 0, Some(1))?;

    let general = "LinSM/LinSMGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "LinSMDevErrorDetect LinSMVersionInfoApi", 1)?;
    a.default(general, "LinSMDevErrorDetect", "false");
    a.default(general, "LinSMVersionInfoApi", "false");
    a.floats(general, "LinSMMainProcessingPeriod", None, 1)?;

    let cfg_set = "LinSM/LinSMConfigSet";
    a.container(cfg_set, 1, Some(1))?;
    a.integers(cfg_set, "LinSMModeRequestRepetitionMax", "0", U8, 1)?;
    a.booleans(cfg_set, "LinSMOverwritePendingScheduleRequest", 1)?;
    a.default(cfg_set, "LinSMOverwritePendingScheduleRequest", "false");

    let channel = "LinSM/LinSMConfigSet/LinSMChannel";
    a.container(channel, 1, None)?;
    a.floats(channel, "LinSMConfirmationTimeout", None, 1)?;
    a.enumeration(channel, "LinSMNodeType", "MASTER SLAVE", 1)?;
    a.floats(channel, "LinSMSilenceAfterWakeupTimeout", None, 0)?;
    a.booleans(channel, "LinSMTransceiverPassiveMode", 0)?;
    a.reference(
        channel,
        "LinSMComMNetworkHandleRef",
        COMM_CHANNEL,
        1,
        Some(1),
    )?;

    let schedule = format!("{channel}/LinSMSchedule");
    a.container(&schedule, 0, None)?;
    a.integers(&schedule, "LinSMScheduleIndex", "0", U8, 1)?;
    a.reference(
        &schedule,
        "LinSMScheduleIndexRef",
        "LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable",
        1,
        Some(1),
    )
}
