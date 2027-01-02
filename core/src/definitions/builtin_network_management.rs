//! AUTOSAR CP R24-11 ECUC vocabulary for the supported CAN network management configuration.

use super::{AUTRA_ROOT, Author, PDU, U8, U16, ValueKind};
use crate::message::LocalizedText;

const COMM: &str = "ComM/ComMConfigSet/ComMChannel";
const DEM: &str = "Dem/DemConfigSet/DemEventParameter";

pub(super) fn populate(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    can_sm(a)?;
    can_nm(a)?;
    nm(a)?;
    osek_nm(&mut a.with_root(AUTRA_ROOT))
}

fn can_sm(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("CanSM", 0, Some(1))?;
    let general = "CanSM/CanSMGeneral";
    let configuration = "CanSM/CanSMConfiguration";
    let network = "CanSM/CanSMConfiguration/CanSMManagerNetwork";
    a.container(general, 1, Some(1))?;
    a.container(configuration, 1, Some(1))?;
    a.container(network, 1, None)?;
    a.floats(general, "CanSMMainFunctionTimePeriod", None, 1)?;
    a.integers(configuration, "CanSMModeRequestRepetitionMax", "0", U8, 1)?;
    a.floats(
        configuration,
        "CanSMModeRequestRepetitionTime",
        Some("65.535"),
        1,
    )?;
    a.booleans(general, "CanSMDevErrorDetect CanSMVersionInfoApi", 1)?;
    a.default(general, "CanSMDevErrorDetect", "false");
    a.default(general, "CanSMVersionInfoApi", "false");
    a.booleans(
        general,
        "CanSMPncSupport CanSMSetBaudrateApi CanSMTxOfflineActiveSupport",
        0,
    )?;
    a.default(general, "CanSMPncSupport", "false");
    a.default(general, "CanSMSetBaudrateApi", "false");
    a.field(
        general,
        "CanSMGetBusOffDelayFunction",
        ValueKind::FunctionName,
        0,
    )?;
    a.field(general, "CanSMGetBusOffDelayHeader", ValueKind::String, 0)?;
    a.booleans(network, "CanSMEnableBusOffDelay", 0)?;
    a.default(network, "CanSMEnableBusOffDelay", "false");
    a.reference(
        network,
        "CanSMTransceiverId",
        "CanIf/CanIfTrcvDrvCfg/CanIfTrcvCfg",
        0,
        Some(1),
    )?;
    a.integers(network, "CanSMBorCounterL1ToL2", "0", U8, 1)?;
    a.floats(
        network,
        "CanSMBorTimeL1 CanSMBorTimeL2 CanSMBorTimeTxEnsured",
        Some("65.535"),
        1,
    )?;
    a.booleans(network, "CanSMBorTxConfirmationPolling", 1)?;
    a.reference(network, "CanSMComMNetworkHandleRef", COMM, 1, Some(1))?;
    let controller = format!("{network}/CanSMController");
    a.container(&controller, 1, None)?;
    a.reference(
        &controller,
        "CanSMControllerId",
        "CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg",
        1,
        Some(1),
    )?;
    let events = format!("{network}/CanSMDemEventParameterRefs");
    a.container(&events, 0, Some(1))?;
    a.reference(&events, "CANSM_E_MODE_REQUEST_TIMEOUT", DEM, 0, Some(1))?;
    a.reference(&events, "CANSM_E_BUS_OFF", DEM, 0, Some(1))
}

fn can_nm(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("CanNm", 0, Some(1))?;
    let global = "CanNm/CanNmGlobalConfig";
    let channel = "CanNm/CanNmGlobalConfig/CanNmChannelConfig";
    a.container(global, 1, Some(1))?;
    a.container(channel, 1, None)?;
    a.floats(global, "CanNmMainFunctionPeriod", None, 1)?;
    a.booleans(global, "CanNmComControlEnabled CanNmPassiveModeEnabled", 1)?;
    a.booleans(global,"CanNmBusLoadReductionEnabled CanNmBusSynchronizationEnabled CanNmComUserDataSupport CanNmCoordinatorSyncSupport CanNmDevErrorDetect CanNmDynamicPncToChannelMappingSupport CanNmGlobalPnSupport CanNmImmediateRestartEnabled CanNmImmediateTxconfEnabled CanNmPduRxIndicationEnabled CanNmRemoteSleepIndEnabled CanNmStateChangeIndEnabled CanNmUserDataEnabled CanNmVersionInfoApi",1)?;
    for name in [
        "CanNmDevErrorDetect",
        "CanNmGlobalPnSupport",
        "CanNmVersionInfoApi",
    ] {
        a.default(global, name, "false");
    }
    a.booleans(channel,"CanNmBusLoadReductionActive CanNmCarWakeUpRxEnabled CanNmRepeatMsgIndEnabled CanNmStayInPbsEnabled",1)?;
    for name in [
        "CanNmActiveWakeupBitEnabled",
        "CanNmAllNmMessagesKeepAwake",
        "CanNmCarWakeUpFilterEnabled",
        "CanNmDynamicPncToChannelMappingEnabled",
        "CanNmPnEnabled",
        "CanNmPnHandleMultipleNetworkRequests",
        "CanNmSynchronizedPncShutdownEnabled",
    ] {
        a.booleans(channel, name, 0)?;
        a.default(channel, name, "false");
    }
    for name in ["CanNmCarWakeUpRxEnabled", "CanNmStayInPbsEnabled"] {
        a.default(channel, name, "false");
    }
    a.integers(
        channel,
        "CanNmCarWakeUpBitPosition CanNmCarWakeUpBytePosition",
        "0",
        "7",
        0,
    )?;
    a.integers(channel, "CanNmCarWakeUpFilterNodeId", "0", U8, 0)?;
    a.floats_min(channel, "CanNmMsgReducedTime", "0.001", Some("65.535"), 1)?;
    a.floats_min(
        channel,
        "CanNmRemoteSleepIndTime",
        "0.001",
        Some("65.535"),
        0,
    )?;
    let user = format!("{channel}/CanNmUserDataTxPdu");
    a.container(&user, 0, Some(1))?;
    a.integers(&user, "CanNmTxUserDataPduId", "0", U16, 1)?;
    a.reference(&user, "CanNmTxUserDataPduRef", PDU, 1, Some(1))?;
    a.integers(channel, "CanNmImmediateNmTransmissions", "0", U8, 1)?;
    a.integers(channel, "CanNmNodeId", "0", U8, 1)?;
    a.floats(channel, "CanNmRepeatMessageTime", Some("65.535"), 1)?;
    a.floats_min(channel, "CanNmTimeoutTime", "0.002", Some("65.535"), 1)?;
    a.floats_min(channel, "CanNmMsgCycleTime", "0.001", Some("65.535"), 1)?;
    a.floats(channel, "CanNmMsgCycleOffset", Some("65.535"), 1)?;
    a.floats_min(
        channel,
        "CanNmWaitBusSleepTime CanNmImmediateNmCycleTime CanNmMsgTimeoutTime",
        "0.001",
        Some("65.535"),
        0,
    )?;
    a.booleans(channel, "CanNmNodeDetectionEnabled CanNmNodeIdEnabled", 1)?;
    a.enumeration(
        channel,
        "CanNmPduNidPosition CanNmPduCbvPosition",
        "CANNM_PDU_BYTE_0 CANNM_PDU_BYTE_1 CANNM_PDU_OFF",
        1,
    )?;
    a.reference(channel, "CanNmComMNetworkHandleRef", COMM, 1, Some(1))?;
    let receive = format!("{channel}/CanNmRxPdu");
    let transmit = format!("{channel}/CanNmTxPdu");
    a.container(&receive, 1, None)?;
    a.container(&transmit, 0, Some(1))?;
    a.integers(&receive, "CanNmRxPduId", "0", U16, 1)?;
    a.integers(&transmit, "CanNmTxConfirmationPduId", "0", U16, 1)?;
    a.reference(&receive, "CanNmRxPduRef", PDU, 1, Some(1))?;
    a.reference(&transmit, "CanNmTxPduRef", PDU, 1, Some(1))
}

fn nm(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("Nm", 0, Some(1))?;
    a.container("Nm/NmGlobalConfig", 1, Some(1))?;
    let features = "Nm/NmGlobalConfig/NmGlobalFeatures";
    a.container(features, 1, Some(1))?;
    a.booleans(features, "NmPartialNetworkSupportEnabled", 0)?;
    a.default(features, "NmPartialNetworkSupportEnabled", "false");
    a.booleans(features, "NmCarWakeUpRxEnabled", 1)?;
    a.default(features, "NmCarWakeUpRxEnabled", "false");
    a.field(features, "NmCarWakeUpCallout", ValueKind::FunctionName, 0)?;
    a.booleans(features, "NmComControlEnabled", 1)?;
    a.booleans(features, "NmCoordinatorSupportEnabled", 1)?;
    a.default(features, "NmCoordinatorSupportEnabled", "false");
    let constants = "Nm/NmGlobalConfig/NmGlobalConstants";
    a.container(constants, 1, Some(1))?;
    a.integers(constants, "NmNumberOfChannels", "1", U8, 1)?;
    let properties = "Nm/NmGlobalConfig/NmGlobalProperties";
    a.container(properties, 1, Some(1))?;
    a.integers(properties, "NmPncBitVectorOffset", "0", "63", 0)?;
    a.default(properties, "NmPncBitVectorOffset", "0");
    a.booleans(properties, "NmPnEiraCalcEnabled", 0)?;
    a.default(properties, "NmPnEiraCalcEnabled", "false");
    a.floats_min(properties, "NmPnResetTime", "0.001", Some("65535"), 0)?;
    a.booleans(properties, "NmDevErrorDetect", 1)?;
    a.default(properties, "NmDevErrorDetect", "false");
    a.reference(
        "Nm/NmGlobalConfig",
        "NmEcucPartitionRef",
        "EcuC/EcucPartitionCollection/EcucPartition",
        0,
        Some(1),
    )?;
    let channel = "Nm/NmChannelConfig";
    let bus_type = "Nm/NmChannelConfig/NmBusType";
    let bus = "Nm/NmChannelConfig/NmBusType/NmStandardBusNmConfig";
    let generic = "Nm/NmChannelConfig/NmBusType/NmGenericBusNmConfig";
    a.container(channel, 1, None)?;
    a.integers(channel, "NmPncBitVectorLength", "0", "63", 1)?;
    a.default(channel, "NmPncBitVectorLength", "0");
    for name in ["NmPnEnabled", "NmPnEraCalcEnabled"] {
        a.booleans(channel, name, 0)?;
        a.default(channel, name, "false");
    }
    let filter = "Nm/NmChannelConfig/NmPnFilterMaskByte";
    a.container(filter, 0, Some(63))?;
    a.integers(filter, "NmPnFilterMaskByteIndex", "0", "62", 1)?;
    a.integers(filter, "NmPnFilterMaskByteValue", "0", U8, 1)?;
    a.default(filter, "NmPnFilterMaskByteValue", "0");
    a.choice(bus_type, 1, Some(1))?;
    a.container(bus, 0, Some(1))?;
    a.enumeration(
        bus,
        "NmStandardBusType",
        "NM_BUSNM_CANNM NM_BUSNM_FRNM NM_BUSNM_J1939NM NM_BUSNM_LOCALNM NM_BUSNM_UDPNM",
        1,
    )?;
    a.container(generic, 0, Some(1))?;
    a.field(generic, "NmGenericBusNmPrefix", ValueKind::String, 1)?;
    a.floats(generic, "NmGenericBusNmShutdownTime", None, 1)?;
    a.reference(channel, "NmComMChannelRef", COMM, 1, Some(1))?;
    a.booleans(channel, "NmPassiveModeEnabled NmChannelSleepMaster", 1)?;
    Ok(())
}

fn osek_nm(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("OsekNm", 0, Some(1))?;
    let global = "OsekNm/OsekNmGlobalConfig";
    let channel = "OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig";
    a.container(global, 1, Some(1))?;
    a.container(channel, 1, None)?;
    a.floats_min(
        global,
        "OsekNmMainFunctionPeriod",
        "0.001",
        Some("65.535"),
        1,
    )?;
    let flags = "OsekNmDevErrorDetect OsekNmVersionInfoApi OsekNmPassiveModeEnabled OsekNmComControlEnabled OsekNmUserDataEnabled";
    a.booleans(global, flags, 1)?;
    for name in flags.split_whitespace() {
        a.default(global, name, "false");
    }
    a.reference(channel, "OsekNmComMNetworkHandleRef", COMM, 1, Some(1))?;
    a.integers(channel, "OsekNmNodeId", "0", U8, 1)?;
    a.integers(channel, "OsekNmBaseId", "0", "536870911", 1)?;
    a.floats_min(channel, "OsekNmTypTime", "0.001", Some("65.535"), 1)?;
    a.floats_min(channel, "OsekNmMaxTime", "0.002", Some("65.535"), 1)?;
    a.floats_min(
        channel,
        "OsekNmErrorTime OsekNmWaitBusSleepTime",
        "0.001",
        Some("65.535"),
        1,
    )?;
    a.integers(channel, "OsekNmRxLimit OsekNmTxLimit", "1", U8, 0)?;
    a.default(channel, "OsekNmRxLimit", "4");
    a.default(channel, "OsekNmTxLimit", "8");
    a.integers(channel, "OsekNmUserDataInitValue", "0", U8, 0)?;
    a.default(channel, "OsekNmUserDataInitValue", "255");
    let receive = format!("{channel}/OsekNmRxPdu");
    let transmit = format!("{channel}/OsekNmTxPdu");
    a.container(&receive, 1, Some(1))?;
    a.container(&transmit, 0, Some(1))?;
    a.integers(&receive, "OsekNmRxPduId", "0", U16, 1)?;
    a.reference(&receive, "OsekNmRxPduRef", PDU, 1, Some(1))?;
    a.integers(&transmit, "OsekNmTxConfirmationPduId", "0", U16, 1)?;
    a.reference(&transmit, "OsekNmTxPduRef", PDU, 1, Some(1))
}
