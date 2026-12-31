use super::component::milliseconds;
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

// Explicit input grammar for the selected target. These are standard ECUC
// parameter identifiers, not reference names, IDs or expected test results.
const SUPPORTED_PARAMETERS: &str = "
DetVersionInfoApi DetForwardToDlt DetReportRuntimeErrorCallout DetErrorHook DetModuleId DetInstanceId
CanBusoffProcessing CanControllerActivation CanControllerBaudRate CanControllerId
CanControllerFdBaudRate CanControllerTxBitRateSwitch CanFdPaddingValue
CanHwPnSupport CanRxProcessing CanTxProcessing CanWakeupProcessing CanWakeupSupport
CanHandleType CanHwObjectCount CanIdType CanObjectId CanObjectType
CanIfTrcvId CanIfTrcvWakeupSupport CanIfDispatchUserTrcvModeIndicationUL CanIfDispatchUserTrcvModeIndicationName
CanIfCtrlId CanIfBufferSize CanIfPublicTxBuffering CanIfDispatchUserCtrlBusOffName CanIfDispatchUserCtrlBusOffUL
CanIfDispatchUserCtrlModeIndicationName CanIfDispatchUserCtrlModeIndicationUL CanIfHrhSoftwareFilter CanIfRxPduCanId CanIfRxPduCanIdType
CanIfRxPduDataLength CanIfRxPduDataLengthCheck CanIfRxPduId CanIfRxPduReadData
CanIfRxPduReadNotifyStatus CanIfTxPduCanId CanIfTxPduCanIdType CanIfTxPduId
CanIfTxPduReadNotifyStatus CanIfTxPduTruncation CanIfTxPduType CanIfRxPduCanIdMask
CanIfHrhRangeRxPduLowerCanId CanIfHrhRangeRxPduUpperCanId CanIfHrhRangeBaseId CanIfHrhRangeMask
CanIfHrhRangeRxPduRangeCanIdType CanIfRxPduCanIdRangeLowerCanId CanIfRxPduCanIdRangeUpperCanId
CanIfMetaDataSupport PduRMetaDataSupport MetaDataItemType MetaDataItemLength
PduRCancelReceive PduRCancelTransmit PduRCommunicationInterface PduRCopyRxData PduRCopyTxData
PduRLowerModule PduRReleaseRxBuffer PduRRetransmission PduRRxIndication PduRStartOfReception
PduRTpRxIndication PduRTpTransmit PduRTpTxConfirmation PduRTransmit PduRTransportProtocol
PduRTriggertransmit PduRTxConfirmation PduRUpperModule
CanTpBs CanTpNar CanTpNbr CanTpNcr CanTpRxAddressingFormat CanTpRxNPduId CanTpRxNSduId
CanTpRxPaddingActivation CanTpRxTaType CanTpRxWftMax CanTpSTmin CanTpTxFcNPduConfirmationPduId
CanTpNas CanTpNbs CanTpNcs CanTpRxFcNPduId CanTpTc CanTpTxAddressingFormat
CanTpTxNPduConfirmationPduId CanTpTxNSduId CanTpTxPaddingActivation CanTpTxTaType
CanTpMainFunctionPeriod CanTpPaddingByte
ComIPduCallout ComTxIPduUnusedAreasDefault ComTxModeNumberOfRepetitions ComTxModeRepetitionPeriod
ComIPduDirection ComTxModeMode ComTxModeTimePeriod ComBitPosition ComBitSize ComFirstTimeout
ComRxDataTimeoutAction ComSignalEndianness ComSignalInitValue ComSignalLength ComSignalType ComTimeout ComTransferProperty
DcmDsdServiceUsed DcmDsdSidTabServiceId DcmDsdSidTabSubfuncAvail DcmDsdSubServiceId
DcmDsdSubServiceUsed DcmDsdSidTabId DcmDslBufferSize DcmDslProtocolRxAddrType DcmDslProtocolRxPduId
DcmDspComControlAllChannelUsed DcmDspComControlSpecificChannelUsed DcmDspSubnetNumber
DcmDspEcuResetId DcmResponseToEcuReset DcmDslProtocolRxTesterSourceAddr CanNmComControlEnabled NmComControlEnabled
DcmDslProtocolRxConnectionId DcmDslTxConfirmationPduId DcmDslProtocolPriority DcmDslProtocolRowUsed
DcmDslProtocolType DcmSendRespPendOnRestart DcmTimStrP2ServerAdjust DcmTimStrP2StarServerAdjust
DcmDspDataByteSize DcmDspDataConditionCheckReadFncUsed DcmDspDataEndianness DcmDspDataType
DcmDspDataUsePort DcmDspDataScalingInfoSize DcmDspDidIdentifier DcmDspDidByteOffset
DcmDspDidDynamicallyDefined DcmDspMaxDidToRead DcmDspSessionForBoot DcmDspSessionLevel
DcmDspSessionP2ServerMax DcmDspSessionP2StarServerMax DcmTaskTime PduLength
DcmDevErrorDetect DcmDspSecurityLevel DcmDspSecuritySeedSize DcmDspSecurityKeySize
DcmDspSecurityNumAttDelay DcmDspSecurityUsePort DcmDspSecurityDelayTime DcmDspSecurityDelayTimeOnBoot
DcmDspSecurityAttemptCounterEnabled DcmDspSecurityResetAttemptCounterOnTimeout
DcmDspRoutineIdentifier DcmDspRoutineUsed DcmDspRoutineUsePort DcmDspRoutineParameterSize
DcmDspRoutineSignalPos DcmDspRoutineSignalType DcmDspRoutineSignalEndianness
DcmSupportDTCSettingControlOptionRecord
OsAlarmAlarmTime OsAlarmAutostartType OsAlarmCycleTime OsAlarmCallbackName OsTimeValue OsCounterMaxAllowedValue OsCounterMinCycle
OsIsrCategory AutraIsrVector AutraIsrSource AutraIsrPriority
OsScheduleTableDuration OsScheduleTableRepeating OsScheduleTableAutostartType OsScheduleTableStartValue OsScheduleTblExpPointOffset OsScheduleTblSyncStrategy
OsCounterTicksPerBase OsCounterType OsSecondsPerTick OsEventMask OsErrorHook OsPostTaskHook
OsPreTaskHook OsProtectionHook OsShutdownHook OsStartupHook OsScalabilityClass OsStatus
OsLockTrustedFunctionCall OsStackMonitoring OsUseArti OsUseGetServiceId OsUseParameterAccess OsUseResScheduler OsTaskActivation OsTaskPriority OsTaskSchedule OsResourceProperty
GptChannelId GptChannelMode GptChannelTickFrequency GptChannelTickValueMax GptEnableWakeup GptNotification GptDeinitApi GptEnableDisableNotificationApi GptTimeElapsedApi GptTimeRemainingApi GptVersionInfoApi GptWakeupFunctionalityApi GptDevErrorDetect GptPredefTimer100us32bitEnable GptPredefTimer1usEnablingGrade GptReportWakeupSource
EcuMDevErrorDetect EcuMVersionInfoApi EcuMMainFunctionPeriod EcuMAlarmClockPresent EcuMModeHandling EcuMResetLoopDetection EcuMSetProgrammableInterrupts EcuMIgnoreWakeupEvValOffPreOS EcuMDefaultShutdownTarget EcuMSleepModeId EcuMSleepModeSuspend EcuMCheckWakeupTimeout EcuMValidationTimeout EcuMWakeupSourceId EcuMWakeupSourcePolling EcuMFlexUser EcuMResetModeId EcuMShutdownCauseId
WdgDevErrorDetect WdgDisableAllowed WdgVersionInfoApi WdgIndex WdgInitialTimeout WdgMaxTimeout WdgRunArea WdgTriggerMode WdgDefaultMode
WdgIfDevErrorDetect WdgIfVersionInfoApi WdgIfDeviceIndex
WdgMDevErrorDetect WdgMEnableTimeoutDetection WdgMVersionInfoApi WdgMImmediateReset WdgMOffModeEnabled WdgMSwClusterSupport WdgMSupervisedEntityId WdgMCheckpointId WdgMWatchdogName WdgMExpiredSupervisionCycleTol WdgMModeId WdgMExpectedAliveIndications WdgMMaxMargin WdgMMinMargin WdgMSupervisionReferenceCycle WdgMDeadlineMax WdgMDeadlineMin WdgMFailedAliveSupervisionRefCycleTol WdgMTriggerConditionValue WdgMWatchdogMode
CanTrcvDevErrorDetect CanTrcvVersionInfoApi CanTrcvIndex CanTrcvMainFunctionPeriod CanTrcvWakeUpSupport CanTrcvChannelId CanTrcvChannelUsed CanTrcvControlsPowerSupply CanTrcvHwPnSupport CanTrcvInitState CanTrcvMaxBaudrate CanTrcvWakeupByBusUsed
DioDevErrorDetect DioFlipChannelApi DioMaskedWritePortApi DioVersionInfoApi DioPortId DioChannelId DioChannelGroupIdentification DioPortMask DioPortOffset
AdcDeInitApi AdcDevErrorDetect AdcEnableLimitCheck AdcEnableQueuing AdcEnableStartStopGroupApi AdcGrpNotifCapability AdcHwTriggerApi AdcLowPowerStatesSupport AdcPowerStateAsynchTransitionMode AdcPriorityImplementation AdcReadGroupApi AdcResultAlignment AdcVersionInfoApi AdcChannelValueSigned AdcGroupFirstChannelFixed AdcMaxChannelResolution AdcPrescale AdcChannelId AdcChannelLimitCheck AdcChannelResolution AdcGroupAccessMode AdcGroupConversionMode AdcGroupId AdcGroupPriority AdcGroupReplacement AdcGroupTriggSrc AdcHwTrigSignal AdcHwTrigTimer AdcNotification AdcStreamingBufferMode AdcStreamingNumSamples
PwmDevErrorDetect PwmDutycycleUpdatedEndperiod PwmIndex PwmLowPowerStatesSupport PwmNotificationSupported PwmPeriodUpdatedEndperiod PwmPowerStateAsynchTransitionMode PwmDeInitApi PwmGetOutputState PwmSetDutyCycle PwmSetOutputToIdle PwmSetPeriodAndDuty PwmVersionInfoApi PwmChannelClass PwmChannelId PwmDutycycleDefault PwmIdleState PwmNotification PwmPeriodDefault PwmPolarity
IoHwAbDevErrorDetect IoHwAbVersionInfoApi IoHwAbSignalId IoHwAbDirection IoHwAbActiveLow IoHwAbAdcChannelIndex IoHwAbRtePortName
LinDevErrorDetect LinVersionInfoApi LinIndex LinTimeoutDuration LinChannelBaudRate LinChannelId LinChannelWakeupSupport LinNodeType
LinTrcvDevErrorDetect LinTrcvVersionInfoApi LinTrcvWakeUpSupport LinTrcvIndex LinTrcvChannelId LinTrcvChannelUsed LinTrcvWakeupByBusUsed
LinIfBusMirroringSupported LinIfDevErrorDetect LinIfMultipleDriversSupported LinIfMultipleTrcvDriverSupported LinIfNcOptionalRequestSupported LinIfTpSupported LinIfTrcvDriverSupported LinIfVersionInfoApi LinIfBusIdleTimeoutPeriod LinIfGotoSleepConfirmationUL LinIfWakeupConfirmationUL LinIfScheduleRequestConfirmationUL LinIfMainFunctionPeriod LinIfScheduleChangeNextTimeBase LinIfJitter LinIfLinProtocolVersion LinIfChecksumType LinIfFrameId LinIfFrameIndex LinIfFrameType LinIfTxPduId LinIfResumePosition LinIfRunMode LinIfScheduleTableIndex LinIfDelay LinIfEntryIndex
LinSMDevErrorDetect LinSMVersionInfoApi LinSMMainProcessingPeriod LinSMModeRequestRepetitionMax LinSMOverwritePendingScheduleRequest LinSMConfirmationTimeout LinSMNodeType LinSMSilenceAfterWakeupTimeout LinSMTransceiverPassiveMode LinSMScheduleIndex
PduRConfigurationId PduRDestPduHandleId PduRTransmissionConfirmation PduRSourcePduHandleId PduRSrcPduUpTxConf PduRDestPduDataProvision
RteBswPositionInTask RtePositionInTask RteEventIsMappedToTask RteBswEventIsMappedToTask";

pub(in crate::integration) const RUNTIME_PARAMETERS: &str = "EcucPartitionId ComIPduSignalProcessing ComMinimumDelayTime ComRetryFailedTransmitRequests ComSupportedIPduGroups ComIPduGroupHandleId ComMainRxTimeBase ComMainTxTimeBase ComUserHeaderInclude ComUserCbkHandleId ComUserCallbackName ComUserCallbackType PduIdTypeEnum PduLengthTypeEnum CanDevErrorDetect CanMainFunctionPeriod CanMainFunctionModePeriod CanMainFunctionBusoffPeriod CanTriggerTransmitEnable ComMDevErrorDetect ComMDynamicPncToChannelMappingSupport ComMModeLimitationEnabled ComMPncSupport ComMResetAfterForcingNoComm ComMSynchronousWakeUp ComMVersionInfoApi ComMWakeupInhibitionEnabled ComMEcuGroupClassification ComMTMinFullComModeDuration ComMBusType ComMChannelId ComMCDDBusPrefix ComMMainFunctionPeriod ComMFullCommRequestNotificationEnabled ComMNoCom ComMNoWakeup ComMNoWakeUpInhibitionNvmStorage ComMNmVariant ComMUserIdentifier BswMCanSMEnabled BswMComMEnabled BswMDcmEnabled BswMDevErrorDetect BswMEcuMEnabled BswMEthIfEnabled BswMEthSMEnabled BswMFrSMEnabled BswMGenericRequestEnabled BswMJ1939DcmEnabled BswMJ1939NmEnabled BswMLinSMEnabled BswMLinTPEnabled BswMNmEnabled BswMNvMEnabled BswMSdControlEnabled BswMSdEnabled BswMVersionInfoApi BswMUserIncludeFile BswMRequestProcessing BswMBswModeInitValue BswMConditionType BswMBswRequestedMode BswMLogicalOperator BswMRuleInitState BswMNestedExecutionOnly BswMUserCalloutFunction BswMActionListExecution BswMActionListPriority BswMActionListItemIndex BswMAbortOnFail";
const RUNTIME_REFERENCES: &str = "EcucPartitionCoreRef EcucPartitionSoftwareComponentInstanceRef RteComUserEcucPartitionRef ComMainRxPartitionRef ComMainTxPartitionRef ComIPduGroupRef ComIPduMainFunctionRef ComUserCallbackRef ComUserSystemTemplateSystemSignalRef CanMainFunctionRWPeriodRef ComMUserChannel BswMComMChannelRef BswMConditionMode BswMArgumentRef BswMRuleExpressionRef BswMRuleTrueActionList BswMActionListItemRef DcmDslProtocolComMChannelRef";

const MODULES: &[&str] = &[
    "Can", "CanIf", "CanTp", "Com", "Dcm", "EcuC", "Os", "PduR", "Rte", "Det",
];

const SUPPORTED_REFERENCES: &str = "
CanControllerDefaultBaudrate CanControllerRef CanIfBufferHthRef CanIfCtrlCanCtrlRef CanIfTrcvCanTrcvRef
CanIfHrhCanCtrlIdRef CanIfHrhIdSymRef CanIfHthCanCtrlIdRef CanIfHthIdSymRef
CanIfRxPduHrhIdRef CanIfRxPduRef CanIfTxPduBufferRef CanIfTxPduRef
CanTpRxFcNPduRef CanTpRxNPduRef CanTpRxNSduRef CanTpTxFcNPduRef CanTpTxNPduRef CanTpTxNSduRef
AutraComTimeoutEventRef ComIPduSignalRef ComIPduSignalGroupRef ComPduIdRef ComSystemTemplateSystemSignalRef ComSystemTemplateSignalGroupRef ComUserSystemTemplateSignalGroupRef
DcmDslProtocolRxBufferRef DcmDslProtocolRxPduRef DcmDslProtocolSIDTable
DcmDslProtocolTxBufferRef DcmDslProtocolTxPduRef DcmDspDataInfoRef DcmDspDidDataRef
DcmDspDidInfoRef DcmDspDidReadSessionRef OsAlarmAppModeRef OsAlarmCounterRef
DcmDsdSubServiceSessionLevelRef DcmDsdSubServiceSecurityLevelRef
BswMDcmComMChannelRef DcmDspAllComMChannelRef DcmDspSpecificComMChannelRef
DcmDsdSidTabSessionLevelRef DcmDsdSidTabSecurityLevelRef DcmDemClientRef
DcmDspDidWriteSessionRef DcmDspDidWriteSecurityLevelRef DcmDspCommonAuthorizationSessionRef
DcmDspCommonAuthorizationSecurityLevelRef DcmDspStartRoutineCommonAuthorizationRef
DcmDspStopRoutineCommonAuthorizationRef DcmDspRequestRoutineResultsCommonAuthorizationRef
OsAlarmSetEventRef OsAlarmSetEventTaskRef OsAlarmActivateTaskRef OsAlarmIncrementCounterRef OsGptChannelRef OsScheduleTableActivateTaskRef OsTaskAppModeRef OsTaskEventRef OsTaskResourceRef OsIsrResourceRef OsResourceLinkedResourceRef OsMemoryMappingCodeLocationRef
GptChannelClkSrcRef GptClockReference
EcuMDefaultAppMode EcuMOSResource EcuMDefaultResetModeRef EcuMDefaultSleepModeRef EcuMSleepModeMcuModeRef EcuMWakeupSourceMask EcuMComMChannelRef EcuMResetReasonRef EcuMNormalMcuModeRef EcuMGoDownAllowedUserRef
WdgIfDriverRef
WdgMInternalCheckpointInitialRef WdgMInternallCheckpointFinalRef WdgMOSCounter WdgMInternalTransitionSourceRef WdgMInternalTransitionDestRef WdgMWatchdogDeviceRef WdgMInitialMode WdgMAliveSupervisionCheckpointRef WdgMDeadlineStartRef WdgMDeadlineStopRef WdgMExternalCheckpointInitialRef WdgMExternalCheckpointFinalRef WdgMExternalTransitionSourceRef WdgMExternalTransitionDestRef WdgMLocalStatusSupervisedEntityRef WdgMTriggerWatchdogRef
CanTrcvWakeupSourceRef
AdcGroupDefinition PwmMcuClockReferencePoint
IoHwAbDioChannelRef IoHwAbAdcGroupRef IoHwAbPwmChannelRef
LinChannelEcuMWakeupSource LinClockRef LinTrcvWakeupSourceRef LinIfChannelRef LinIfComMNetworkHandleRef LinIfRxPduRef LinIfTxPduRef LinIfFrameRef LinIfTrcvIdRef LinSMComMNetworkHandleRef LinSMScheduleIndexRef
PduRDestPduRRef PduRDestPduRef PduRSrcPduRRef PduRSrcPduRef RteBswEventRef
RteBswImplementationRef RteBswMappedToTaskRef RteBswUsedOsAlarmRef RteBswUsedOsEventRef
RteEventRef RteMappedToTaskRef RteSoftwareComponentInstanceRef RteUsedOsAlarmRef RteUsedOsEventRef
RteUsedOsSchTblExpiryPointRef RteBswUsedOsSchTblExpiryPointRef OsScheduleTableCounterRef OsScheduleTableAppModeRef OsScheduleTableSetEventTaskRef OsScheduleTableSetEventRef
SysTPduToFrameTriggeringRef SysTPduToPduTriggeringRef PduRBswModuleRef MetaDataTypeRef";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ConfigurationRecord {
    pub path: String,
    pub definition: String,
    pub parameters: BTreeMap<String, Vec<String>>,
    pub references: BTreeMap<String, Vec<String>>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct EventAssignment {
    pub path: String,
    pub handle: u16,
    pub mask: u32,
}

/// Ordered projection of the immutable ECUC record. The public target policy
/// in det() independently selects which providers are available on this ECU.
pub(in crate::integration) struct DetNotifications<'a> {
    pub runtime: &'a [String],
    pub development: &'a [String],
}

impl<'a> DetNotifications<'a> {
    pub(in crate::integration) fn from_records(
        records: &'a [ConfigurationRecord],
    ) -> Result<Self, Vec<PlanDiagnostic>> {
        const PATH: &str = "/AUTOSAR/EcucDefs/Det/DetNotification";
        let record = records
            .iter()
            .find(|record| record.definition == PATH)
            .ok_or_else(|| PlanDiagnostic::plan_premise(PATH))?;
        let list = |name: &str| {
            record
                .parameters
                .get(&format!("{PATH}/{name}"))
                .map_or(&[][..], Vec::as_slice)
        };
        Ok(Self {
            runtime: list("DetReportRuntimeErrorCallout"),
            development: list("DetErrorHook"),
        })
    }

    pub(in crate::integration) fn names(&self) -> impl Iterator<Item = &'a str> {
        self.runtime
            .iter()
            .chain(self.development)
            .map(String::as_str)
    }

    pub(in crate::integration) fn section(name: &str) -> String {
        format!("{}_CODE", name.to_ascii_uppercase())
    }

    pub(super) fn reserve(
        &self,
        names: &mut BTreeSet<String>,
        reserved: &BTreeSet<String>,
    ) -> Result<(), Vec<PlanDiagnostic>> {
        if self.runtime.len() > usize::from(u16::MAX)
            || self.development.len() > usize::from(u16::MAX)
        {
            return Err(PlanDiagnostic::plan_premise("DetNotification"));
        }
        let mut sections = BTreeSet::new();
        for name in self.names() {
            if !super::catalog::c_identifier(name)
                || super::contracts::reserved_identifier(name)
                || name.starts_with("Rte_")
                || name.starts_with("SchM_")
                || matches!(
                    name,
                    "Det_Init"
                        | "Det_Start"
                        | "Det_ReportError"
                        | "Det_ReportRuntimeError"
                        | "Ecu_TargetReportTransportTimeout"
                        | "det_config"
                        | "det_runtime_callouts"
                        | "det_error_hooks"
                )
                || reserved.contains(name)
                || !names.insert(name.to_owned())
                || !sections.insert(Self::section(name))
            {
                return Err(vec![PlanDiagnostic::dependency(
                    "SYMBOL_PRODUCER_DUPLICATE",
                    crate::product_message!("backend.integration.plan.external_c_symbol_invalid_or_multiple_producers", "value0" => name),
                    crate::product_message!(
                        "backend.integration.plan.resolve_c_symbol_and_producer_conflicts"
                    ),
                )]);
            }
        }
        Ok(())
    }
}

#[derive(Clone)]
pub(in crate::integration) struct Configuration {
    pub records: Vec<ConfigurationRecord>,
}

fn reject(
    graph: &Graph,
    index: usize,
    code: &str,
    message: crate::message::LocalizedText,
) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Unsupported,
        code,
        message,
        crate::product_message!(
            "backend.integration.configuration.fixed_target_implementation_contract_required"
        ),
    )]
}

fn one(graph: &Graph, context: usize, kind: &str) -> Result<usize, Vec<PlanDiagnostic>> {
    let found: Vec<_> = graph.containers(kind).to_vec();
    if found.len() == 1 {
        Ok(found[0])
    } else {
        Err(reject(
            graph,
            context,
            "CONFIGURATION_NOT_UNIQUE",
            crate::product_message!(
                "backend.integration.configuration.physical_configuration_object_missing_or_duplicate"
            ),
        ))
    }
}

fn reference(graph: &Graph, index: usize, parameter: &str) -> Result<usize, Vec<PlanDiagnostic>> {
    value(graph, index, parameter, true)
        .and_then(|path| graph.objects.get(path).copied())
        .ok_or_else(|| {
            reject(
                graph,
                index,
                "CONFIGURATION_REFERENCE",
                crate::product_message!("backend.integration.configuration.physical_configuration_reference_missing_or_duplicate"),
            )
        })
}

fn physical(graph: &Graph, context: usize) -> Result<(), Vec<PlanDiagnostic>> {
    let general = one(graph, context, "CanGeneral")?;
    let driver = one(graph, general, "CanIfCtrlDrvCfg")?;
    let mut used = BTreeSet::new();
    for abstract_controller in graph.containers("CanIfCtrlCfg").iter().copied() {
        let controller = reference(graph, abstract_controller, "CanIfCtrlCanCtrlRef")?;
        if !graph.within(abstract_controller, driver)
            || !definition_is(graph, controller, "CanController")
            || !used.insert(controller)
        {
            return Err(reject(
                graph,
                abstract_controller,
                "CONTROLLER_MAPPING",
                crate::product_message!(
                    "backend.integration.configuration.canif_controller_binding_required"
                ),
            ));
        }
    }
    let handles = reference(graph, driver, "CanIfCtrlDrvInitHohConfigRef")?;
    if reference(graph, driver, "CanIfCtrlDrvNameRef")? != general
        || !definition_is(graph, handles, "CanIfInitHohCfg")
    {
        return Err(reject(
            graph,
            driver,
            "CONTROLLER_MAPPING",
            crate::product_message!(
                "backend.integration.configuration.canif_controller_binding_required"
            ),
        ));
    }
    let dispatch = one(graph, driver, "CanIfDispatchCfg")?;
    let bus_types: BTreeSet<_> = super::mode::containers(graph, "ComMChannel")
        .into_iter()
        .filter_map(|channel| value(graph, channel, "ComMBusType", false))
        .filter(|bus_type| *bus_type != "COMM_BUS_TYPE_LIN")
        .collect();
    let dispatch_mode = if bus_types.contains("COMM_BUS_TYPE_CAN") {
        if bus_types.contains("COMM_BUS_TYPE_CDD") {
            "CDD"
        } else {
            "CAN_SM"
        }
    } else {
        "CDD"
    };
    let prefix = if dispatch_mode == "CAN_SM" {
        "CanSM"
    } else if bus_types.contains("COMM_BUS_TYPE_CAN") {
        "Ecu"
    } else {
        "Ecu_HostBusSM"
    };
    for (user, name, suffix) in [
        (
            "CanIfDispatchUserCtrlBusOffUL",
            "CanIfDispatchUserCtrlBusOffName",
            "ControllerBusOff",
        ),
        (
            "CanIfDispatchUserCtrlModeIndicationUL",
            "CanIfDispatchUserCtrlModeIndicationName",
            "ControllerModeIndication",
        ),
    ] {
        let function = format!("{prefix}_{suffix}");
        let callback = value(graph, dispatch, name, false);
        if value(graph, dispatch, user, false) != Some(dispatch_mode)
            || (callback != Some(function.as_str())
                && !(dispatch_mode == "CAN_SM" && callback.is_none()))
        {
            let remedy = if bus_types.contains("COMM_BUS_TYPE_CAN") {
                crate::product_message!(
                    "backend.integration.configuration.canif_dispatch_mode_required",
                    "setting" => user, "mode" => dispatch_mode, "callback" => function
                )
            } else {
                crate::product_message!(
                    "backend.integration.configuration.canif_dispatch_host_cdd_required"
                )
            };
            return Err(reject(graph, dispatch, "CANIF_DISPATCH", remedy));
        }
    }
    let trcv_ul = value(
        graph,
        dispatch,
        "CanIfDispatchUserTrcvModeIndicationUL",
        false,
    );
    let trcv_name = value(
        graph,
        dispatch,
        "CanIfDispatchUserTrcvModeIndicationName",
        false,
    );
    if (trcv_ul.is_some() || trcv_name.is_some())
        && (graph.containers("CanIfTrcvCfg").is_empty()
            || dispatch_mode != "CAN_SM"
            || !graph
                .containers("CanSMManagerNetwork")
                .iter()
                .any(|&network| value(graph, network, "CanSMTransceiverId", true).is_some())
            || trcv_ul != Some("CAN_SM")
            || trcv_name.is_some_and(|n| n != "CanSM_TransceiverModeIndication"))
    {
        return Err(super::ecuc_helpers::reject(
            graph,
            dispatch,
            "TARGET_PARAMETER_UNSUPPORTED",
        ));
    }
    canif_hardware(graph, handles)
}

// Verify each PDU through its own HRH or Tx buffer/HTH reference chain
// (SWS_CANIF_00466–00468).
fn canif_hardware(graph: &Graph, handles: usize) -> Result<(), Vec<PlanDiagnostic>> {
    let mut hardware_objects = BTreeMap::new();
    for (kind, symbol_ref, controller_ref, direction) in [
        (
            "CanIfHrhCfg",
            "CanIfHrhIdSymRef",
            "CanIfHrhCanCtrlIdRef",
            "RECEIVE",
        ),
        (
            "CanIfHthCfg",
            "CanIfHthIdSymRef",
            "CanIfHthCanCtrlIdRef",
            "TRANSMIT",
        ),
    ] {
        for handle in graph.containers(kind).iter().copied() {
            let hardware = reference(graph, handle, symbol_ref)?;
            let abstract_controller = reference(graph, handle, controller_ref)?;
            if !graph.within(handle, handles)
                || !definition_is(graph, hardware, "CanHardwareObject")
                || !definition_is(graph, abstract_controller, "CanIfCtrlCfg")
                || reference(graph, hardware, "CanControllerRef")?
                    != reference(graph, abstract_controller, "CanIfCtrlCanCtrlRef")?
                || value(graph, hardware, "CanObjectType", false) != Some(direction)
            {
                return Err(reject(
                    graph,
                    handle,
                    "CONTROLLER_MAPPING",
                    crate::product_message!(
                        "backend.integration.configuration.can_hardware_controller_direction_mismatch"
                    ),
                ));
            }
            hardware_objects.insert(handle, (hardware, direction == "RECEIVE"));
        }
    }
    for pdu in graph.of_kind("ECUC-CONTAINER-VALUE") {
        let receive = definition_is(graph, pdu, "CanIfRxPduCfg");
        let handle = if receive {
            reference(graph, pdu, "CanIfRxPduHrhIdRef")?
        } else if definition_is(graph, pdu, "CanIfTxPduCfg") {
            let buffer = reference(graph, pdu, "CanIfTxPduBufferRef")?;
            reference(graph, buffer, "CanIfBufferHthRef")?
        } else {
            continue;
        };
        let Some(&(hardware, _)) = hardware_objects
            .get(&handle)
            .filter(|(_, rx)| *rx == receive)
        else {
            return Err(reject(
                graph,
                pdu,
                "CONTROLLER_MAPPING",
                crate::product_message!(
                    "backend.integration.configuration.pdu_hardware_handle_mismatch"
                ),
            ));
        };
        let hardware_format = value(graph, hardware, "CanIdType", false);
        if !super::can_id::pdu_id(graph, pdu, receive).is_some_and(
            |(id, _)| match hardware_format {
                Some("MIXED") => true,
                Some("STANDARD") => id & super::can_id::EXTENDED == 0,
                Some("EXTENDED") => id & super::can_id::EXTENDED != 0,
                _ => false,
            },
        ) {
            return Err(reject(
                graph,
                pdu,
                "CAN_ID_CONFLICT",
                crate::product_message!(
                    "backend.integration.communication.canif_identifier_or_addressing_type_mismatch"
                ),
            ));
        }
    }
    Ok(())
}

// The controlled ECU keeps the timeout-receipt callout; arbitrary application
// hooks and VFB services need their own source and RTE bindings before selection.
fn det(graph: &Graph, module: usize) -> Result<(), Vec<PlanDiagnostic>> {
    let invalid = |index| {
        reject(
            graph,
            index,
            "DET_CONFIGURATION",
            crate::product_message!("backend.integration.composition.contract_invalid", "code" => "DET_CONFIGURATION"),
        )
    };
    let mut general = None;
    let mut notification = None;
    let mut config_set = None;
    for container in graph.of_kind("ECUC-CONTAINER-VALUE") {
        if !graph.within(container, module) {
            continue;
        }
        let owner = graph.elements[container]
            .parent
            .and_then(|parent| graph.elements[parent].parent);
        if owner != Some(module) {
            return Err(invalid(container));
        }
        match graph.text(container, "DEFINITION-REF") {
            Some("/AUTOSAR/EcucDefs/Det/DetGeneral") if general.is_none() => {
                general = Some(container);
            }
            Some("/AUTOSAR/EcucDefs/Det/DetNotification") if notification.is_none() => {
                notification = Some(container);
            }
            Some("/AUTOSAR/EcucDefs/Det/DetConfigSet") if config_set.is_none() => {
                config_set = Some(container);
            }
            _ => return Err(invalid(container)),
        }
    }
    let general = general.ok_or_else(|| invalid(module))?;
    if !matches!(
        value(graph, general, "DetVersionInfoApi", false),
        Some("false" | "0")
    ) {
        return Err(invalid(general));
    }
    if !matches!(
        value(graph, general, "DetForwardToDlt", false),
        None | Some("false" | "0")
    ) {
        return Err(invalid(general));
    }
    let notification = notification.ok_or_else(|| invalid(module))?;
    if values(graph, notification, "DetReportRuntimeErrorCallout", false)
        != ["Ecu_DetRuntimeCallout"]
        || !values(graph, notification, "DetErrorHook", false).is_empty()
    {
        return Err(invalid(notification));
    }
    Ok(())
}

/// The library is available to Com and NvM even without a dedicated ECUC module.
/// SWS Crc section 10 selects TABLE for omitted modes.
pub(super) fn crc_runtime_modes(
    graph: &Graph,
) -> Result<BTreeSet<&'static str>, Vec<PlanDiagnostic>> {
    let invalid = |index| {
        reject(
            graph,
            index,
            "CRC_CONFIGURATION",
            crate::product_message!("backend.integration.crc.unsupported"),
        )
    };
    let mut runtime = BTreeSet::new();
    let mut modules = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter(|index| graph.text(*index, "DEFINITION-REF") == Some("/AUTOSAR/EcucDefs/Crc"));
    let Some(module) = modules.next() else {
        return Ok(runtime);
    };
    let containers = graph.descendants(module, "ECUC-CONTAINER-VALUE");
    let [general] = containers.as_slice() else {
        return Err(invalid(module));
    };
    if modules.next().is_some()
        || graph.text(*general, "DEFINITION-REF") != Some("/AUTOSAR/EcucDefs/Crc/CrcGeneral")
    {
        return Err(invalid(module));
    }
    for (parameter, prefix) in crate::definitions::CRC_MODES {
        if let Some(mode) = value(graph, *general, parameter, false) {
            if mode == format!("{prefix}_RUNTIME") {
                runtime.insert(prefix);
            } else if mode != format!("{prefix}_TABLE") {
                return Err(invalid(*general));
            }
        }
    }
    Ok(runtime)
}

pub(super) fn reject_unsupported_modules(graph: &Graph) -> Result<(), Vec<PlanDiagnostic>> {
    let modules = graph.of_kind("ECUC-MODULE-CONFIGURATION-VALUES");
    if let Some(module) = modules.iter().copied().find(|module| {
        graph.text(*module, "DEFINITION-REF").is_some_and(|def| {
            def == "/AUTOSAR/EcucDefs/LSduR"
                || (def.ends_with("/OsekNm") && def != "/AUTOSAR_Autra/EcucDefs/OsekNm")
        })
    }) {
        return Err(reject(
            graph,
            module,
            "MODULE_UNSUPPORTED",
            crate::product_message!(
                "backend.integration.configuration.fixed_target_implementation_contract_required"
            ),
        ));
    }
    Ok(())
}

pub(in crate::integration) fn inspect_native(
    graph: &Graph,
    catalog: &crate::definitions::DefinitionCatalog,
    owner_task: &str,
) -> Result<Configuration, Vec<PlanDiagnostic>> {
    let mut allowed: BTreeSet<_> = SUPPORTED_PARAMETERS.split_whitespace().collect();
    allowed.extend(crate::definitions::CRC_MODES.map(|(name, _)| name));
    allowed.extend(RUNTIME_PARAMETERS.split_ascii_whitespace());
    allowed.extend(super::persistence::NVM_PARAMETERS.split_ascii_whitespace());
    let mut allowed_references: BTreeSet<_> = SUPPORTED_REFERENCES.split_whitespace().collect();
    allowed_references.extend(RUNTIME_REFERENCES.split_ascii_whitespace());
    allowed.extend("FiMAvailabilitySupport FiMDevErrorDetect FiMEventUpdateTriggeredByDem FiMVersionInfoApi FiMMainFunctionPeriod FiMMaxSummaryEvents FiMMaxEventsPerFidInhibitionConfiguration FiMMaxFiMInhibitionConfigurations FiMMaxInputEventsPerSummaryEvents FiMMaxSumEventsPerFidInhibitionConfiguration FiMFunctionId FiMInhInhibitionMask".split_ascii_whitespace());
    allowed_references.extend(
        "FiMInputEventRef FiMInhFunctionIdRef FiMInhEventRef FiMInhSumRef".split_ascii_whitespace(),
    );
    allowed.extend(super::dem::PARAMETERS.split_ascii_whitespace());
    allowed_references.extend(super::dem::REFERENCES.split_ascii_whitespace());
    allowed.extend("XcpOnCanEnabled XcpFlashProgrammingEnabled XcpDevErrorDetect XcpMaxCto XcpMaxDto XcpRxPduId XcpTxPduId AutraXcpAddress AutraXcpSize AutraXcpWritable".split_ascii_whitespace());
    allowed_references.extend(["XcpRxPduRef", "XcpTxPduRef"]);
    allowed.extend(super::network_management::PARAMETERS.split_ascii_whitespace());
    allowed_references.extend(super::network_management::REFERENCES.split_ascii_whitespace());
    allowed_references.extend(super::persistence::NVM_REFERENCES.split_ascii_whitespace());
    allowed.extend(super::persistence::LOWER_PARAMETERS.split_ascii_whitespace());
    allowed_references.extend(super::persistence::LOWER_REFERENCES.split_ascii_whitespace());
    let modules = graph.of_kind("ECUC-MODULE-CONFIGURATION-VALUES");
    reject_unsupported_modules(graph)?;
    let context = graph.context()?;
    physical(graph, context)?;
    let mut selected = Vec::new();
    for module in MODULES {
        let definition = format!("/AUTOSAR/EcucDefs/{module}");
        let found: Vec<_> = modules
            .iter()
            .copied()
            .filter(|index| graph.text(*index, "DEFINITION-REF") == Some(definition.as_str()))
            .collect();
        if found.len() != 1 {
            return Err(reject(
                graph,
                found.first().copied().unwrap_or(context),
                "MODULE_NOT_UNIQUE",
                crate::product_message!(
                    "backend.integration.configuration.module_configuration_value_set_required"
                ),
            ));
        }
        if *module == "Det" {
            det(graph, found[0])?;
        }
        if *module == "Rte" {
            let mut policies = BTreeSet::new();
            for initialization in graph
                .descendants(found[0], "ECUC-CONTAINER-VALUE")
                .into_iter()
                .filter(|index| definition_is(graph, *index, "RteInitializationBehavior"))
            {
                if let Some(policy) = value(
                    graph,
                    initialization,
                    "RteSectionInitializationPolicy",
                    false,
                ) && !policies.insert(policy)
                {
                    return Err(reject(
                        graph,
                        initialization,
                        "RTE_INITIALIZATION_POLICY",
                        crate::product_message!(
                            "backend.integration.configuration.explicit_parameter_implementation_unsupported"
                        ),
                    ));
                }
            }
            if policies
                .iter()
                .all(|policy| matches!(*policy, "INIT" | "CLEARED"))
                && policies != BTreeSet::from(["INIT", "CLEARED"])
            {
                return Err(reject(
                    graph,
                    found[0],
                    "RTE_INITIALIZATION_POLICY",
                    crate::product_message!(
                        "backend.integration.configuration.explicit_parameter_implementation_unsupported"
                    ),
                ));
            }
        }
        selected.push(found[0]);
    }
    for name in ["ComM", "BswM"] {
        let definition = format!("/AUTOSAR/EcucDefs/{name}");
        let found: Vec<_> = modules
            .iter()
            .copied()
            .filter(|index| graph.text(*index, "DEFINITION-REF") == Some(definition.as_str()))
            .collect();
        if found.len() != 1 {
            return Err(reject(
                graph,
                context,
                "MODE_CONFIGURATION",
                crate::product_message!("backend.integration.composition.contract_invalid", "code" => "MODE_CONFIGURATION"),
            ));
        }
        selected.push(found[0]);
    }
    selected.extend(modules.iter().copied().filter(|index| {
        definition_is(graph, *index, "Crc")
            || definition_is(graph, *index, "Gpt")
            || definition_is(graph, *index, "EcuM")
            || definition_is(graph, *index, "Wdg")
            || definition_is(graph, *index, "WdgIf")
            || definition_is(graph, *index, "WdgM")
            || definition_is(graph, *index, "CanTrcv")
            || definition_is(graph, *index, "Dio")
            || definition_is(graph, *index, "Adc")
            || definition_is(graph, *index, "Pwm")
            || definition_is(graph, *index, "IoHwAb")
            || definition_is(graph, *index, "Lin")
            || definition_is(graph, *index, "LinTrcv")
            || definition_is(graph, *index, "LinIf")
            || definition_is(graph, *index, "LinSM")
            || definition_is(graph, *index, "NvM")
            || definition_is(graph, *index, "MemIf")
            || definition_is(graph, *index, "Fee")
            || definition_is(graph, *index, "MemAcc")
            || definition_is(graph, *index, "Fls")
            || ["CanSM", "CanNm", "Nm"]
                .iter()
                .any(|module| definition_is(graph, *index, module))
            || graph.text(*index, "DEFINITION-REF") == Some("/AUTOSAR_Autra/EcucDefs/OsekNm")
            || definition_is(graph, *index, "FiM")
            || definition_is(graph, *index, "Xcp")
            || (super::dem::configured(graph) && definition_is(graph, *index, "Dem"))
    }));
    // All configuration is generated before compilation; link-time and post-build
    // variants are not offered (e.g. SWS_CANIF_00378 applies to link time).
    if let Some(module) = selected.iter().copied().find(|module| {
        graph
            .text(*module, "IMPLEMENTATION-CONFIG-VARIANT")
            .is_some_and(|variant| variant != "VARIANT-PRE-COMPILE")
    }) {
        return Err(reject(
            graph,
            module,
            "TARGET_PARAMETER_UNSUPPORTED",
            crate::product_message!(
                "backend.integration.configuration.pre_compile_variant_required"
            ),
        ));
    }
    let os = one(graph, context, "OsOS")?;
    for owner in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| {
            definition_is(graph, *index, "OsTask")
                || definition_is(graph, *index, "OsAlarmCallback")
        })
    {
        if graph.elements[owner].object != owner_task
            && values(graph, owner, "OsMemoryMappingCodeLocationRef", true).is_empty()
        {
            continue;
        }
        let method = reference(graph, owner, "OsMemoryMappingCodeLocationRef")?;
        if graph.elements[method].tag != "SW-ADDR-METHOD"
            || graph.text(method, "SHORT-NAME") != Some("CODE")
            || graph.text(method, "SECTION-TYPE") != Some("CODE")
        {
            return Err(reject(
                graph,
                owner,
                "RTE_OS_MEMORY_METHOD",
                crate::product_message!(
                    "backend.integration.configuration.explicit_parameter_implementation_unsupported"
                ),
            ));
        }
    }
    let hooks = one(graph, os, "OsHooks")?;
    let os_module = MODULES
        .iter()
        .zip(&selected)
        .find_map(|(module, index)| (*module == "Os").then_some(*index))
        .ok_or_else(|| PlanDiagnostic::plan_premise("/AUTOSAR/EcucDefs/Os"))?;
    let owner = |index: usize| {
        graph.elements[index]
            .parent
            .and_then(|parent| graph.elements[parent].parent)
    };
    if owner(hooks) != Some(os) || owner(os) != Some(os_module) {
        return Err(reject(
            graph,
            hooks,
            "OS_CONFIGURATION",
            crate::product_message!(
                "backend.integration.configuration.os_hooks_ownership_mismatch"
            ),
        ));
    }
    let os_policies = [
        (
            os,
            &[
                "OsStatus",
                "OsScalabilityClass",
                "OsLockTrustedFunctionCall",
                "OsStackMonitoring",
                "OsUseArti",
                "OsUseGetServiceId",
                "OsUseParameterAccess",
                "OsUseResScheduler",
            ][..],
        ),
        (
            hooks,
            &[
                "OsErrorHook",
                "OsPostTaskHook",
                "OsPreTaskHook",
                "OsProtectionHook",
                "OsShutdownHook",
                "OsStartupHook",
            ][..],
        ),
    ];
    for (container, parameters) in os_policies {
        if parameters
            .iter()
            .any(|parameter| value(graph, container, parameter, false).is_none())
        {
            return Err(reject(
                graph,
                container,
                "OS_CONFIGURATION",
                crate::product_message!(
                    "backend.integration.configuration.os_configuration_parameter_missing_or_duplicate"
                ),
            ));
        }
    }
    if !matches!(
        value(graph, os, "OsUseResScheduler", false),
        Some("true" | "false" | "1" | "0")
    ) {
        return Err(reject(
            graph,
            os,
            "OS_CONFIGURATION",
            crate::product_message!(
                "backend.integration.configuration.scheduler_resource_explicit_boolean_required"
            ),
        ));
    }
    let mut records = Vec::new();
    for container in graph.of_kind("ECUC-CONTAINER-VALUE") {
        if !selected
            .iter()
            .any(|module| graph.within(container, *module))
        {
            continue;
        }
        // The virtual scheduler descriptor replaces this explicit instance.
        if definition_is(graph, container, "OsResource")
            && graph.text(container, "SHORT-NAME") == Some("RES_SCHEDULER")
            && matches!(
                value(graph, os, "OsUseResScheduler", false),
                Some("true" | "1")
            )
        {
            continue;
        }
        let mut parameters = BTreeMap::<String, Vec<String>>::new();
        let mut references = BTreeMap::<String, Vec<String>>::new();
        for (group, target, reference) in [
            ("PARAMETER-VALUES", &mut parameters, false),
            ("REFERENCE-VALUES", &mut references, true),
        ] {
            for group in graph.children(container, group) {
                for index in &graph.elements[group].children {
                    let definition = graph.text(*index, "DEFINITION-REF").unwrap_or("");
                    let name = definition.rsplit('/').next().unwrap_or("");
                    let text = graph
                        .text(*index, if reference { "VALUE-REF" } else { "VALUE" })
                        .unwrap_or("");
                    if (!reference
                        && !allowed.contains(name)
                        && !super::persistence::inactive_parameter(definition, text))
                        || (reference && !allowed_references.contains(name))
                    {
                        if super::native_configuration::descriptor_only(
                            graph, *index, catalog, reference,
                        ) {
                            // Preserve accepted descriptor-only values for the selected
                            // configuration/manual; they still enable no runtime feature.
                            target
                                .entry(definition.into())
                                .or_default()
                                .push(text.into());
                            continue;
                        }
                        return Err(reject(
                            graph,
                            *index,
                            "TARGET_PARAMETER_UNSUPPORTED",
                            crate::product_message!(
                                "backend.integration.configuration.explicit_parameter_implementation_unsupported"
                            ),
                        ));
                    }
                    if graph.elements[*index].tag == "ECUC-INSTANCE-REFERENCE-VALUE" {
                        // Preserve both actual IREF members; the typed partition contract
                        // separately proves their root composition and instance ownership.
                        for iref in graph.children(*index, "VALUE-IREF") {
                            for member in &graph.elements[iref].children {
                                target
                                    .entry(format!("{definition}/{}", graph.elements[*member].tag))
                                    .or_default()
                                    .push(graph.elements[*member].text.clone());
                            }
                        }
                        continue;
                    }
                    target
                        .entry(definition.into())
                        .or_default()
                        .push(text.into());
                }
            }
        }
        if parameters.values().any(|values| values.len() != 1) {
            return Err(reject(
                graph,
                container,
                "PARAMETER_NOT_UNIQUE",
                crate::product_message!(
                    "backend.integration.configuration.scalar_configuration_parameter_duplicate"
                ),
            ));
        }
        records.push(ConfigurationRecord {
            path: graph.elements[container].object.clone(),
            definition: graph.text(container, "DEFINITION-REF").unwrap_or("").into(),
            parameters,
            references,
        });
    }
    // Fixed policies are explicit target choices; numeric identifiers and
    // symbolic names remain user inputs, checked separately in their domains.
    let fixed = [
        ("CanBusoffProcessing", "POLLING"),
        ("CanRxProcessing", "POLLING"),
        ("CanTxProcessing", "POLLING"),
        ("CanWakeupProcessing", "POLLING"),
        ("CanHandleType", "BASIC"),
        ("CanHwObjectCount", "1"),
        ("CanIfTxPduType", "STATIC"),
        ("ComRxDataTimeoutAction", "NONE"),
        ("OsScalabilityClass", "SC1"),
        ("OsScheduleTblSyncStrategy", "NONE"),
        (
            "GptPredefTimer1usEnablingGrade",
            "GPT_PREDEF_TIMER_1US_DISABLED",
        ),
        ("WdgMSwClusterSupport", "DISABLE_SW_CLUSTER_SUPPORT"),
        ("AdcPriorityImplementation", "ADC_PRIORITY_NONE"),
        ("AdcResultAlignment", "ADC_ALIGN_RIGHT"),
        ("AdcGroupTriggSrc", "ADC_TRIGG_SRC_SW"),
        ("PduRDestPduDataProvision", "PDUR_DIRECT"),
        ("DcmDspDataScalingInfoSize", "0"),
        ("DcmDspMaxDidToRead", "2"),
    ];
    let booleans = [
        ("CanControllerActivation", true),
        ("CanHwPnSupport", false),
        ("CanWakeupSupport", false),
        // The BasicCAN HRH filters in software (SWS_CANIF_00663, 00469).
        ("CanIfHrhSoftwareFilter", true),
        ("CanIfRxPduReadData", false),
        ("CanIfRxPduReadNotifyStatus", false),
        ("CanIfTxPduReadNotifyStatus", false),
        ("CanIfTxPduTruncation", false),
        ("OsErrorHook", true),
        ("OsPostTaskHook", true),
        ("OsPreTaskHook", true),
        ("OsProtectionHook", false),
        ("OsShutdownHook", true),
        ("OsStartupHook", true),
        // The runtime always monitors task stacks and always emits ARTI hooks.
        ("OsStackMonitoring", true),
        ("OsUseArti", true),
        ("GptEnableWakeup", false),
        ("GptWakeupFunctionalityApi", false),
        ("GptReportWakeupSource", false),
        ("GptPredefTimer100us32bitEnable", false),
        ("EcuMAlarmClockPresent", false),
        ("EcuMResetLoopDetection", false),
        ("EcuMSetProgrammableInterrupts", false),
        ("CanTrcvControlsPowerSupply", false),
        ("CanTrcvHwPnSupport", false),
        ("DioMaskedWritePortApi", false),
        ("AdcEnableLimitCheck", false),
        ("AdcEnableQueuing", false),
        ("AdcHwTriggerApi", false),
        ("AdcLowPowerStatesSupport", false),
        ("AdcPowerStateAsynchTransitionMode", false),
        ("AdcChannelValueSigned", false),
        ("AdcChannelLimitCheck", false),
        ("PwmLowPowerStatesSupport", false),
        ("PwmNotificationSupported", false),
        ("PwmPowerStateAsynchTransitionMode", false),
        ("LinIfBusMirroringSupported", false),
        ("LinIfMultipleDriversSupported", false),
        ("LinIfMultipleTrcvDriverSupported", false),
        ("LinIfNcOptionalRequestSupported", false),
        ("LinIfTpSupported", false),
    ];
    let tx_buffering = records.iter().any(|record| {
        graph.objects.get(&record.path).is_some_and(|index| {
            matches!(
                value(graph, *index, "CanIfPublicTxBuffering", false),
                Some("true" | "1")
            )
        })
    });
    for record in &records {
        let index = graph.index(&record.path)?;
        // Avoid traversing the entire parameter list for absent policy fields.
        // Present fields still go through the same namespace and uniqueness checks.
        let names: std::collections::HashSet<_> = graph
            .children(index, "PARAMETER-VALUES")
            .into_iter()
            .flat_map(|group| &graph.elements[group].children)
            .filter_map(|entry| graph.text(*entry, "DEFINITION-REF")?.rsplit('/').next())
            .collect();
        let parameter_value = |name: &str| {
            names
                .contains(name)
                .then(|| value(graph, index, name, false))
                .flatten()
        };
        for definition in record.parameters.keys().filter(|definition| {
            definition.starts_with("/AUTOSAR/EcucDefs/Os/OsOS/")
                || os_policies
                    .iter()
                    .any(|(_, names)| names.contains(&definition.rsplit('/').next().unwrap_or("")))
        }) {
            let expected = definition
                .rsplit_once('/')
                .map_or(definition.as_str(), |(container, _)| container);
            if record.definition != expected {
                return Err(reject(
                    graph,
                    index,
                    "OS_CONFIGURATION",
                    crate::product_message!(
                        "backend.integration.configuration.os_policy_container_mismatch"
                    ),
                ));
            }
        }
        if let Some(status) = parameter_value("OsStatus")
            && !matches!(status, "STANDARD" | "EXTENDED")
        {
            return Err(reject(
                graph,
                index,
                "TARGET_PARAMETER_UNSUPPORTED",
                crate::product_message!(
                    "backend.integration.configuration.sc1_os_status_unsupported"
                ),
            ));
        }
        for (parameter, expected) in fixed {
            if let Some(actual) = parameter_value(parameter)
                && actual != expected
            {
                return Err(reject(
                    graph,
                    index,
                    "TARGET_PARAMETER_UNSUPPORTED",
                    crate::product_message!(
                        "backend.integration.configuration.fixed_target_policy_value_mismatch"
                    ),
                ));
            }
        }
        if definition_is(graph, index, "CanIfBufferCfg")
            && parameter_value("CanIfBufferSize")
                .and_then(crate::definitions::unsigned_integer)
                .is_some_and(|size| size > 0)
            && !tx_buffering
        {
            return Err(reject(
                graph,
                index,
                "TARGET_PARAMETER_UNSUPPORTED",
                crate::product_message!(
                    "backend.integration.configuration.fixed_target_policy_value_mismatch"
                ),
            ));
        }
        for (parameter, expected) in booleans {
            if let Some(actual) = parameter_value(parameter) {
                let boolean = match actual {
                    "true" | "1" => Some(true),
                    "false" | "0" => Some(false),
                    _ => None,
                };
                if boolean != Some(expected) {
                    return Err(reject(
                        graph,
                        index,
                        "TARGET_PARAMETER_UNSUPPORTED",
                        crate::product_message!(
                            "backend.integration.configuration.fixed_target_boolean_policy_mismatch"
                        ),
                    ));
                }
            }
        }
        for parameter in ["CanTpMainFunctionPeriod", "DcmTaskTime"] {
            if parameter_value(parameter).is_some()
                && parameter_value(parameter).and_then(milliseconds) != Some(1)
            {
                return Err(reject(
                    graph,
                    index,
                    "PERIOD_ALARM_CONFLICT",
                    crate::product_message!(
                        "backend.integration.configuration.bsw_main_function_period_mismatch"
                    ),
                ));
            }
        }
        for (definition, literals) in &record.parameters {
            let name = definition.rsplit('/').next().unwrap_or("");
            // CAN identifiers are bus values validated against the PDU format above.
            if !matches!(
                name,
                "CanIfRxPduCanId"
                    | "CanIfTxPduCanId"
                    | "CanIfHrhRangeBaseId"
                    | "CanIfHrhRangeRxPduLowerCanId"
                    | "CanIfHrhRangeRxPduUpperCanId"
                    | "CanIfRxPduCanIdRangeLowerCanId"
                    | "CanIfRxPduCanIdRangeUpperCanId"
                    | "OsekNmBaseId"
            ) && (name.ends_with("Id") || name.ends_with("HandleId"))
                && graph.external.get(definition).map(String::as_str)
                    == Some("ECUC-INTEGER-PARAM-DEF")
                && crate::definitions::unsigned_integer(&literals[0])
                    .is_none_or(|value| value > u16::MAX.into())
            {
                return Err(reject(
                    graph,
                    index,
                    "CONFIGURATION_IDENTIFIER",
                    crate::product_message!(
                        "backend.integration.configuration.public_identifier_out_of_range"
                    ),
                ));
            }
        }
    }
    Ok(Configuration { records })
}
