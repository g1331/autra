use super::graph::Graph;
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

fn module_source(module: &str) -> Result<&'static str, Vec<PlanDiagnostic>> {
    crate::resources::runtime_module_source(module)
        .map(|asset| asset.relative_path)
        .ok_or_else(|| PlanDiagnostic::plan_premise(module))
}

fn module_header(source: &str, name: &str) -> Result<String, Vec<PlanDiagnostic>> {
    let (directory, _) = source
        .rsplit_once("/src/")
        .ok_or_else(|| PlanDiagnostic::plan_premise(source))?;
    Ok(format!("{directory}/include/{name}"))
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ContractArgument {
    pub name: String,
    pub native_type: String,
    pub direction: String,
}

#[derive(Clone)]
struct Entry {
    module: String,
    return_type: String,
    arguments: Vec<ContractArgument>,
    header: String,
    source: String,
    reentrant: bool,
    synchronous: bool,
}

/// Source-derived producer inventory selected for one mainline plan.
pub(in crate::integration) struct RuntimeCatalog {
    entries: BTreeMap<String, Entry>,
}

impl RuntimeCatalog {
    pub(in crate::integration) fn module(&self, symbol: &str) -> Option<&str> {
        self.entries.get(symbol).map(|entry| entry.module.as_str())
    }
}

/// The composition producer selects its actual R24-11 interfaces from the
/// active BSW catalog. Generated instance wrappers retain their real
/// declaration/definition owners; immutable BSW bytes come from AssetInventory.
pub(in crate::integration) fn bsw_catalog(
    graph: &Graph,
    com: &super::com::ComRuntimeContract,
    mode: &super::mode::ModeRuntimeContract,
) -> Result<RuntimeCatalog, Vec<PlanDiagnostic>> {
    let mut entries = BTreeMap::new();
    let mut add = |symbol: &str,
                   module: &str,
                   returns: &str,
                   arguments: &[(&str, &str, &str)],
                   header: &str,
                   source: &str| {
        entries.insert(
            symbol.into(),
            Entry {
                module: module.into(),
                return_type: returns.into(),
                arguments: arguments
                    .iter()
                    .map(|(name, native, direction)| ContractArgument {
                        name: (*name).into(),
                        native_type: (*native).into(),
                        direction: (*direction).into(),
                    })
                    .collect(),
                header: header.into(),
                source: source.into(),
                reentrant: selected_behavior(symbol).0,
                synchronous: selected_behavior(symbol).1,
            },
        );
    };
    for (operation, arguments) in [
        (
            "GetSecurityLevel",
            vec![("SecLevel", "Dcm_SecLevelType *", "OUT")],
        ),
        (
            "GetSesCtrlType",
            vec![("SesCtrlType", "Dcm_SesCtrlType *", "OUT")],
        ),
        ("ResetToDefaultSession", vec![]),
        ("SetActiveDiagnostic", vec![("active", "boolean", "IN")]),
    ] {
        add(
            &format!("Dcm_{operation}"),
            "Dcm",
            "Std_ReturnType",
            &arguments,
            "runtime/bsw/diag/Dcm/include/Dcm.h",
            "runtime/bsw/diag/Dcm/src/Dcm.c",
        );
    }
    let iohwab_configured = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .any(|index| super::schedule::definition_is(graph, index, "IoHwAb"));
    if iohwab_configured {
        for (operation, arguments) in [
            (
                "ReadDigital",
                vec![
                    ("SignalId", "IoHwAb_SignalIdType", "IN"),
                    ("Level", "IoHwAb_LevelType *", "OUT"),
                ],
            ),
            (
                "WriteDigital",
                vec![
                    ("SignalId", "IoHwAb_SignalIdType", "IN"),
                    ("Level", "IoHwAb_LevelType", "IN"),
                ],
            ),
            (
                "ReadAnalog",
                vec![
                    ("SignalId", "IoHwAb_SignalIdType", "IN"),
                    ("Value", "IoHwAb_AnalogValueType *", "OUT"),
                ],
            ),
            (
                "SetPwmDuty",
                vec![
                    ("SignalId", "IoHwAb_SignalIdType", "IN"),
                    ("DutyCycle", "IoHwAb_DutyCycleType", "IN"),
                ],
            ),
            (
                "SetPwmPeriodAndDuty",
                vec![
                    ("SignalId", "IoHwAb_SignalIdType", "IN"),
                    ("Period", "IoHwAb_PeriodType", "IN"),
                    ("DutyCycle", "IoHwAb_DutyCycleType", "IN"),
                ],
            ),
            (
                "SetPwmOutputToIdle",
                vec![("SignalId", "IoHwAb_SignalIdType", "IN")],
            ),
        ] {
            let symbol = format!("IoHwAb_{operation}");
            if graph
                .objects
                .contains_key(&format!("/AUTOSAR_IoHwAb/BswModuleEntrys/{symbol}"))
            {
                add(
                    &symbol,
                    "IoHwAb",
                    "Std_ReturnType",
                    &arguments,
                    "runtime/bsw/io/IoHwAb/include/IoHwAb.h",
                    "runtime/bsw/io/IoHwAb/src/IoHwAb.c",
                );
            }
        }
    }
    add(
        "ComM_BusSM_ModeIndication",
        "ComM",
        "void",
        &[
            ("Channel", "NetworkHandleType", "IN"),
            ("ComMode", "ComM_ModeType", "IN"),
        ],
        "runtime/bsw/comm/ComM/include/ComM.h",
        "runtime/bsw/comm/ComM/src/ComM.c",
    );
    for operation in [
        "RequestComMode",
        "GetRequestedComMode",
        "GetCurrentComMode",
        "GetCurrentPNCComMode",
        "GetMaxComMode",
    ] {
        let request = operation == "RequestComMode";
        add(
            &format!("ComM_{operation}"),
            "ComM",
            "Std_ReturnType",
            &[
                ("User", "ComM_UserHandleType", "IN"),
                (
                    "ComMode",
                    if request {
                        "ComM_ModeType"
                    } else {
                        "ComM_ModeType *"
                    },
                    if request { "IN" } else { "OUT" },
                ),
            ],
            "runtime/bsw/comm/ComM/include/ComM.h",
            "runtime/bsw/comm/ComM/src/ComM.c",
        );
    }
    add(
        "Can_Init",
        "Can",
        "void",
        &[("Config", "const Can_ConfigType *", "IN")],
        "runtime/mcal/Can/include/Can.h",
        "runtime/mcal/Can/src/Can.c",
    );
    // SchM_Can.h is RTE-generated (SWS_Rte_07501), delivered under generated/.
    for symbol in [
        "Can_MainFunction_Wakeup",
        "Can_MainFunction_Read",
        "Can_MainFunction_Write",
        "Can_MainFunction_Mode",
        "Can_MainFunction_BusOff",
    ] {
        add(
            symbol,
            "Can",
            "void",
            &[],
            "include/SchM_Can.h",
            "runtime/mcal/Can/src/Can.c",
        );
    }
    for (module, config) in [
        ("CanIf", "const CanIf_ConfigType *"),
        ("CanTp", "const CanTp_ConfigType *"),
        ("Com", "const Com_ConfigType *"),
        ("Dcm", "const Dcm_ConfigType *"),
        ("PduR", "const PduR_PBConfigType *"),
    ] {
        let source = module_source(module)?;
        add(
            &format!("{module}_Init"),
            module,
            "void",
            &[("Config", config, "IN")],
            &module_header(source, &format!("{module}.h"))?,
            source,
        );
    }
    for (symbol, module, header) in [
        ("CanIf_Transmit", "CanIf", "CanIf.h"),
        ("PduR_ComTransmit", "PduR", "PduR_Com.h"),
    ] {
        let source = module_source(module)?;
        add(
            symbol,
            module,
            "Std_ReturnType",
            &[
                ("PduId", "PduIdType", "IN"),
                ("PduInfo", "const PduInfoType *", "IN"),
            ],
            &module_header(source, header)?,
            source,
        );
    }
    add(
        "Com_ReceiveSignal",
        "Com",
        "uint8",
        &[
            ("SignalId", "Com_SignalIdType", "IN"),
            ("SignalData", "void *", "OUT"),
        ],
        "runtime/bsw/comm/Com/include/Com.h",
        "runtime/bsw/comm/Com/src/Com.c",
    );
    add(
        "Com_SendSignal",
        "Com",
        "uint8",
        &[
            ("SignalId", "Com_SignalIdType", "IN"),
            ("SignalData", "const void *", "IN"),
        ],
        "runtime/bsw/comm/Com/include/Com.h",
        "runtime/bsw/comm/Com/src/Com.c",
    );
    // Both scheduler headers are delivered as generated files.
    let memory_modules = ["Fee", "NvM", "Dem", "FiM"].into_iter().filter(|module| {
        if *module == "Dem" {
            return super::dem::configured(graph);
        }
        graph
            .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
            .into_iter()
            .any(|index| super::schedule::definition_is(graph, index, module))
    });
    let network_modules = [
        ("CanSM", !mode.network.can_sm.is_empty()),
        ("CanNm", !mode.network.can_nm.is_empty()),
        ("OsekNm", !mode.network.osek_nm.is_empty()),
        (
            "Nm",
            graph
                .objects
                .contains_key("/AUTOSAR_Nm/BswModuleEntrys/Nm_MainFunction"),
        ),
        (
            "BswM",
            graph
                .objects
                .contains_key("/AUTOSAR_BswM/BswModuleEntrys/BswM_MainFunction"),
        ),
    ]
    .into_iter()
    .filter_map(|(module, selected)| selected.then_some(module));
    for module in ["CanTp", "Dcm"]
        .into_iter()
        .chain(memory_modules)
        .chain(network_modules)
    {
        let source = module_source(module)?;
        add(
            &format!("{module}_MainFunction"),
            module,
            "void",
            &[],
            &if matches!(module, "Fee" | "NvM") {
                module_header(source, &format!("{module}.h"))?
            } else {
                format!("include/SchM_{module}.h")
            },
            source,
        );
    }
    if graph
        .objects
        .contains_key("/AUTOSAR_FiM/BswModuleEntrys/FiM_GetFunctionPermission")
        && graph
            .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
            .into_iter()
            .any(|m| super::schedule::definition_is(graph, m, "FiM"))
    {
        add(
            "FiM_GetFunctionPermission",
            "FiM",
            "Std_ReturnType",
            &[
                ("FID", "FiM_FunctionIdType", "IN"),
                ("Permission", "boolean *", "OUT"),
            ],
            "runtime/bsw/diag/FiM/include/FiM.h",
            "runtime/bsw/diag/FiM/src/FiM.c",
        );
    }
    for (symbol, args) in [
        (
            "Dem_SetEventStatus",
            vec![
                ("EventId", "Dem_EventIdType", "IN"),
                ("EventStatus", "Dem_EventStatusType", "IN"),
            ],
        ),
        (
            "Dem_GetEventUdsStatus",
            vec![
                ("EventId", "Dem_EventIdType", "IN"),
                ("UdsStatusByte", "Dem_UdsStatusByteType *", "OUT"),
            ],
        ),
        (
            "Dem_GetEventAvailable",
            vec![
                ("EventId", "Dem_EventIdType", "IN"),
                ("AvailableStatus", "boolean *", "OUT"),
            ],
        ),
        (
            "Dem_GetMonitorStatus",
            vec![
                ("EventID", "Dem_EventIdType", "IN"),
                ("MonitorStatus", "Dem_MonitorStatusType *", "OUT"),
            ],
        ),
        (
            "Dem_GetDTCOfEvent",
            vec![
                ("EventId", "Dem_EventIdType", "IN"),
                ("DTCFormat", "Dem_DTCFormatType", "IN"),
                ("DTCOfEvent", "uint32 *", "OUT"),
            ],
        ),
        (
            "Dem_GetFaultDetectionCounter",
            vec![
                ("EventId", "Dem_EventIdType", "IN"),
                ("FaultDetectionCounter", "sint8 *", "OUT"),
            ],
        ),
        (
            "Dem_GetDebouncingOfEvent",
            vec![
                ("EventId", "Dem_EventIdType", "IN"),
                ("DebouncingState", "Dem_DebouncingStateType *", "OUT"),
            ],
        ),
        (
            "Dem_GetEventExtendedDataRecordEx",
            vec![
                ("EventId", "Dem_EventIdType", "IN"),
                ("RecordNumber", "uint8", "IN"),
                ("DestBuffer", "uint8 *", "OUT"),
                ("BufSize", "uint16 *", "INOUT"),
            ],
        ),
        (
            "Dem_GetEventFreezeFrameDataEx",
            vec![
                ("EventId", "Dem_EventIdType", "IN"),
                ("RecordNumber", "uint8", "IN"),
                ("DataId", "uint16", "IN"),
                ("DestBuffer", "uint8 *", "OUT"),
                ("BufSize", "uint16 *", "INOUT"),
            ],
        ),
        (
            "Dem_RestartOperationCycle",
            vec![("OperationCycleId", "uint8", "IN")],
        ),
        (
            "Dem_SetOperationCycleState",
            vec![
                ("OperationCycleId", "uint8", "IN"),
                ("CycleState", "Dem_OperationCycleStateType", "IN"),
            ],
        ),
        (
            "Dem_SetEnableCondition",
            vec![
                ("EnableConditionId", "uint8", "IN"),
                ("ConditionFulfilled", "boolean", "IN"),
            ],
        ),
    ] {
        if super::dem::configured(graph)
            && graph
                .objects
                .contains_key(&format!("/AUTOSAR_Dem/BswModuleEntrys/{symbol}"))
        {
            add(
                symbol,
                "Dem",
                "Std_ReturnType",
                &args,
                "runtime/bsw/diag/Dem/include/Dem.h",
                "runtime/bsw/diag/Dem/src/Dem.c",
            );
        }
    }
    for (symbol, module) in [
        (&com.receive_main.symbol, "Com"),
        (&com.transmit_main.symbol, "Com"),
    ]
    .into_iter()
    .chain(
        mode.channels
            .iter()
            .map(|channel| (&channel.main_symbol, "ComM")),
    ) {
        add(
            symbol,
            module,
            "void",
            &[],
            &format!("include/SchM_{module}.h"),
            "src/Ecu_RuntimeConfig.c",
        );
    }
    for contract in counter_entries() {
        if graph
            .objects
            .contains_key(&format!("/AUTOSAR_Os/BswModuleEntrys/{}", contract.symbol))
        {
            entries.insert(
                contract.symbol.clone(),
                Entry {
                    module: "Os".into(),
                    return_type: contract.return_type,
                    arguments: contract.arguments,
                    header: contract.declaration_owner,
                    source: contract.definition_owner,
                    reentrant: true,
                    synchronous: true,
                },
            );
        }
    }
    Ok(RuntimeCatalog { entries })
}

pub(in crate::integration) fn counter_entries() -> Vec<SymbolContract> {
    [
        ("GetCounterValue", vec![("Value", "OUT")]),
        (
            "GetElapsedValue",
            vec![("Value", "INOUT"), ("ElapsedValue", "OUT")],
        ),
    ]
    .into_iter()
    .map(|(symbol, outputs)| SymbolContract {
        symbol: symbol.into(),
        return_type: "StatusType".into(),
        arguments: std::iter::once(ContractArgument {
            name: "CounterID".into(),
            native_type: "CounterType".into(),
            direction: "IN".into(),
        })
        .chain(
            outputs
                .into_iter()
                .map(|(name, direction)| ContractArgument {
                    name: name.into(),
                    native_type: "TickRefType".into(),
                    direction: direction.into(),
                }),
        )
        .collect(),
        declaration_owner: "runtime/os/include/Os.h".into(),
        definition_owner: "runtime/os/include/Os.h".into(),
        consumers: vec![format!("/AUTOSAR_Os/BswModuleEntrys/{symbol}")],
    })
    .collect()
}

// Reentrancy is qualified by different PduIds/signals in the standard API
// contracts; source descriptions carry the boolean capability, not permission
// for unsynchronized calls on one object. COM SendSignal is asynchronous.
pub(in crate::integration) fn module_id(module: &str) -> Option<u32> {
    match module {
        "Can" => Some(80),
        "Fls" => Some(92),
        "Det" => Some(15),
        "CanIf" => Some(60),
        "CanSM" => Some(140),
        "CanNm" => Some(31),
        "OsekNm" => Some(2048),
        "Nm" => Some(29),
        "CanTp" => Some(35),
        "Crc" => Some(201),
        "E2E" => Some(207),
        "Fee" => Some(21),
        "MemIf" => Some(22),
        "MemAcc" => Some(41),
        "NvM" => Some(20),
        "EcuM" => Some(10),
        "WdgM" => Some(13),
        "WdgIf" => Some(43),
        "CanTrcv" => Some(70),
        "Lin" => Some(82),
        "LinTrcv" => Some(64),
        "LinIf" => Some(62),
        "LinSM" => Some(141),
        "Gpt" => Some(100),
        "Wdg" => Some(102),
        "Dio" => Some(120),
        "Pwm" => Some(121),
        "Adc" => Some(123),
        "IoHwAb" => Some(254),
        "Com" => Some(50),
        "ComM" => Some(12),
        "Dcm" => Some(53),
        "Dem" => Some(54),
        "FiM" => Some(11),
        "Xcp" => Some(212),
        "PduR" => Some(51),
        "Rte" => Some(2),
        "Os" => Some(1),
        "BswM" => Some(42),
        "LSduR" => Some(132),
        "Arti" => Some(5),
        "Ecu_HostBusSM" => Some(255),
        _ => None,
    }
}

pub(in crate::integration) fn nm_callback(symbol: &str) -> bool {
    matches!(
        symbol,
        "Nm_NetworkStartIndication"
            | "Nm_NetworkMode"
            | "Nm_BusSleepMode"
            | "Nm_PrepareBusSleepMode"
            | "Nm_TxTimeoutException"
            | "Nm_CarWakeUpIndication"
            | "Nm_CoordReadyToSleepIndication"
            | "Nm_CoordReadyToSleepCancellation"
            | "Nm_RemoteSleepIndication"
            | "Nm_RemoteSleepCancellation"
            | "Nm_UpdateIRA"
            | "Nm_PncBitVectorRxIndication"
            | "Nm_PncBitVectorTxConfirmation"
            | "Nm_PncBitVectorTxIndication"
    )
}

pub(in crate::integration) fn selected_behavior(symbol: &str) -> (bool, bool) {
    // Reentrant on distinct network handles counts as a capability here.
    match symbol {
        "CanIf_TrcvModeIndication" | "CanSM_TransceiverModeIndication" | "CanTrcv_GetOpMode" => {
            return (true, true);
        }
        "Nm_CarWakeUpIndication"
        | "BswM_Nm_CarWakeUpIndication"
        | "BswM_TakeCarWakeUp"
        | "Nm_UpdateIRA"
        | "Nm_PncBitVectorRxIndication"
        | "Nm_PncBitVectorTxIndication"
        | "Nm_PncBitVectorTxConfirmation" => return (true, true),
        "Nm_CoordReadyToSleepIndication" | "Nm_CoordReadyToSleepCancellation" => {
            return (false, true);
        }
        "CanIf_SetTrcvMode" => return (false, false),
        "CanTrcv_SetOpMode" => return (true, false),
        "CanSM_RequestComMode" => return (true, false),
        "CanSM_GetCurrentComMode"
        | "CanSM_GetBusOffCount"
        | "CanSM_SetBaudrate"
        | "CanSM_TxTimeoutException"
        | "CanSM_ControllerBusOff"
        | "CanSM_ControllerModeIndication" => return (true, true),
        _ => {}
    }
    if let Some(service) = symbol
        .strip_prefix("Nm_")
        .or_else(|| symbol.strip_prefix("CanNm_"))
        .or_else(|| symbol.strip_prefix("OsekNm_"))
    {
        match service {
            "GetUserData"
            | "CheckRemoteSleepIndication"
            | "TriggerTransmit"
            | "GetPduData"
            | "GetNodeIdentifier"
            | "GetLocalNodeIdentifier"
            | "GetState"
            | "HasChannel" => {
                return (true, true);
            }
            "SetUserData"
            | "RequestBusSynchronization"
            | "SetSleepReadyBit"
            | "PassiveStartUp"
            | "NetworkRequest"
            | "NetworkRelease"
            | "RepeatMessageRequest"
            | "DisableCommunication"
            | "EnableCommunication"
            | "SetRxDisabled"
            | "BusOff" => return (true, false),
            _ => {}
        }
    }
    if nm_callback(symbol) {
        return (true, false);
    }
    if symbol.starts_with("Crc_CalculateCRC")
        || symbol == "Crc_GetVersionInfo"
        || symbol.starts_with("E2E_")
    {
        return (true, true);
    }
    (
        matches!(
            symbol,
            "Can_DisableControllerInterrupts"
                | "Arti_GetVersionInfo"
                | "Arti_Record"
                | "Arti_CaptureAddress"
                | "Arti_CaptureServiceStatus"
                | "Arti_SaveAddressCapture"
                | "Arti_RestoreAddressCapture"
                | "Ecu_HostBusSM_RequestComMode"
                | "Ecu_HostBusSM_GetCurrentComMode"
                | "Ecu_HostBusSM_ApplyMode"
                | "Ecu_HostBusSM_ConfirmMode"
                | "Ecu_HostBusSM_ConfirmControllerMode"
                | "Ecu_HostBusSM_ControllerModeIndication"
                | "Ecu_HostBusSM_ControllerBusOff"
                | "isOsStarted"
                | "GetCoreID"
                | "GetISRID"
                | "EnableAllInterrupts"
                | "DisableAllInterrupts"
                | "ResumeAllInterrupts"
                | "SuspendAllInterrupts"
                | "ResumeOSInterrupts"
                | "SuspendOSInterrupts"
                | "EnableInterruptSource"
                | "DisableInterruptSource"
                | "ClearPendingInterrupt"
                | "StartScheduleTableRel"
                | "StartScheduleTableAbs"
                | "StopScheduleTable"
                | "NextScheduleTable"
                | "GetScheduleTableStatus"
                | "ShutdownOS"
                | "GetTaskID"
                | "GetActiveApplicationMode"
                | "GetTaskState"
                | "ActivateTask"
                | "TerminateTask"
                | "ChainTask"
                | "GetResource"
                | "ReleaseResource"
                | "Schedule"
                | "WaitEvent"
                | "ClearEvent"
                | "Os_SetEvent"
                | "GetEvent"
                | "IncrementCounter"
                | "GetAlarmBase"
                | "GetAlarm"
                | "SetRelAlarm"
                | "SetAbsAlarm"
                | "CancelAlarm"
                | "Can_EnableControllerInterrupts"
                | "CanTp_CancelTransmit"
                | "Com_GetStatus"
                | "Com_InvalidateSignal"
                | "Com_IpduGroupStart"
                | "Com_IpduGroupStop"
                | "Com_EnableReceptionDM"
                | "Com_DisableReceptionDM"
                | "Com_SwitchIpduTxMode"
                | "ComM_RequestComMode"
                | "ComM_GetRequestedComMode"
                | "ComM_GetCurrentComMode"
                | "ComM_GetCurrentPNCComMode"
                | "ComM_GetMaxComMode"
                | "ComM_EcuM_WakeUpIndication"
                | "Dcm_GetSecurityLevel"
                | "FiM_GetFunctionPermission"
                | "Dem_ClearDTC"
                | "Dem_GetEventMemoryOverflow"
                | "Dem_GetNumberOfEventMemoryEntries"
                | "Dem_DisableDTCRecordUpdate"
                | "Dem_EnableDTCRecordUpdate"
                | "Dem_SelectFreezeFrameData"
                | "Dem_GetSizeOfFreezeFrameSelection"
                | "Dem_GetNextFreezeFrameData"
                | "Dem_GetDTCByOccurrenceTime"
                | "Dem_GetEventAvailable"
                | "Dem_GetEventExtendedDataRecordEx"
                | "Dem_GetFaultDetectionCounter"
                | "Dem_GetDTCStatusAvailabilityMask"
                | "Dem_GetNextFilteredDTC"
                | "Dem_GetNextFilteredDTCAndFDC"
                | "Dem_GetNextFilteredRecord"
                | "Dem_GetNumberOfFreezeFrameRecords"
                | "Dem_SetFreezeFrameRecordFilter"
                | "Dem_GetEventFreezeFrameDataEx"
                | "Dem_GetTranslationType"
                | "Dem_GetDTCSeverityAvailabilityMask"
                | "Dem_SelectDTC"
                | "Dem_GetDTCSelectionResult"
                | "Dem_GetDTCSelectionResultForClearDTC"
                | "Dem_GetStatusOfDTC"
                | "Dem_GetMonitorStatus"
                | "Dem_GetDebouncingOfEvent"
                | "Dem_GetDTCOfEvent"
                | "Dem_ResetEventDebounceStatus"
                | "Dem_ResetEventStatus"
                | "Dem_ResetMonitorStatus"
                | "Dem_GetNumberOfFilteredDTC"
                | "Dem_SetDTCFilter"
                | "Dem_EnableDTCSetting"
                | "Dem_DisableDTCSetting"
                | "Dem_SetEventStatus"
                | "Dem_GetEventUdsStatus"
                | "Dem_RestartOperationCycle"
                | "Dem_SetOperationCycleState"
                | "Dem_SetEnableCondition"
                | "Det_ReportError"
                | "Det_ReportRuntimeError"
                | "Fls_GetStatus"
                | "Fls_GetJobResult"
                | "LSduR_GetConfigurationId"
                | "PduR_GetConfigurationId"
                | "PduR_EnableRouting"
                | "PduR_DisableRouting"
                | "CanIf_Transmit"
                | "Can_Write"
                | "Can_GetControllerErrorState"
                | "Can_GetControllerRxErrorCounter"
                | "Can_GetControllerTxErrorCounter"
                | "Dcm_StartOfReception"
                | "Dcm_CopyRxData"
                | "Dcm_TpRxIndication"
                | "Dcm_CopyTxData"
                | "PduR_CanIfRxIndication"
                | "PduR_CanIfTxConfirmation"
                | "PduR_CanIfTriggerTransmit"
                | "PduR_CanTpStartOfReception"
                | "PduR_CanTpCopyRxData"
                | "PduR_CanTpRxIndication"
                | "PduR_CanTpCopyTxData"
                | "PduR_CanTpTxConfirmation"
                | "Com_RxIndication"
                | "Com_TxConfirmation"
                | "Com_TriggerTransmit"
                | "ComM_BusSM_ModeIndication"
                | "BswM_ComM_CurrentMode"
                | "LSduR_PduRTransmit"
                | "LSduR_CanTpTransmit"
                | "LSduR_OsekNmTransmit"
                | "LSduR_CanIfRxIndication"
                | "LSduR_CanIfTxConfirmation"
                | "LSduR_CanIfTriggerTransmit"
                | "CanIf_SetControllerMode"
                | "CanIf_GetControllerErrorState"
                | "CanIf_GetPduMode"
                | "CanIf_RxIndication"
                | "CanIf_TriggerTransmit"
                | "CanIf_TxConfirmation"
                | "CanIf_ControllerModeIndication"
                | "CanIf_ControllerBusOff"
                | "CanTp_Transmit"
                | "CanTp_RxIndication"
                | "CanTp_TxConfirmation"
                | "PduR_DcmTransmit"
                | "ComM_DCM_ActiveDiagnostic"
                | "ComM_DCM_InactiveDiagnostic"
                | "PduR_ComTransmit"
                | "Com_ReceiveSignal"
                | "Com_SendSignal"
                | "Dcm_ResetToDefaultSession"
                | "Dcm_GetSesCtrlType"
                | "Dcm_SetActiveDiagnostic"
                | "GetCounterValue"
                | "GetElapsedValue"
                | "Dcm_TpTxConfirmation"
                | "Dcm_ComM_NoComModeEntered"
                | "Dcm_ComM_SilentComModeEntered"
                | "Dcm_ComM_FullComModeEntered"
                | "IoHwAb_ReadDigital"
                | "IoHwAb_WriteDigital"
                | "IoHwAb_ReadAnalog"
                | "IoHwAb_SetPwmDuty"
                | "IoHwAb_SetPwmPeriodAndDuty"
                | "IoHwAb_SetPwmOutputToIdle"
        ),
        !matches!(
            symbol,
            "Com_SendSignal"
                | "Com_InvalidateSignal"
                | "ComM_CommunicationAllowed"
                | "Can_SetControllerMode"
                | "CanIf_SetControllerMode"
                | "ComM_BusSM_ModeIndication"
                | "Fls_Erase"
                | "Fls_Write"
                | "Fls_Read"
                | "Fls_Compare"
                | "Dem_ClearDTC"
                | "Dem_GetDTCSelectionResult"
                | "Dem_GetDTCSelectionResultForClearDTC"
                | "Dem_GetStatusOfDTC"
                | "Dem_DisableDTCRecordUpdate"
                | "Dem_EnableDTCRecordUpdate"
                | "Dem_SelectFreezeFrameData"
                | "Dem_GetSizeOfFreezeFrameSelection"
                | "Dem_GetNextFreezeFrameData"
                | "Dem_ResetEventStatus"
                | "Dem_GetNumberOfFilteredDTC"
                | "Dem_GetNextFilteredDTC"
                | "Dem_GetNextFilteredDTCAndFDC"
                | "Dem_GetNextFilteredRecord"
                | "Dem_GetNumberOfFreezeFrameRecords"
                | "Dem_EnableDTCSetting"
                | "Dem_DisableDTCSetting"
                | "Dem_SetEnableCondition"
                | "Dem_RestartOperationCycle"
                | "Fls_BlankCheck"
        ),
    )
}

pub(in crate::integration) fn runtime_source_identities() -> BTreeMap<String, String> {
    crate::resources::AssetInventory::embedded()
        .entries()
        .iter()
        .filter(|asset| {
            asset.relative_path.starts_with("runtime/common/")
                || asset.relative_path.starts_with("runtime/bsw/")
                || asset.relative_path.starts_with("runtime/mcal/")
                || asset.relative_path.starts_with("runtime/host/")
        })
        .map(|asset| (asset.relative_path.into(), asset.sha256.into()))
        .collect()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SymbolContract {
    pub symbol: String,
    pub return_type: String,
    pub arguments: Vec<ContractArgument>,
    pub declaration_owner: String,
    pub definition_owner: String,
    pub consumers: Vec<String>,
}

pub(in crate::integration) fn c_identifier(value: &str) -> bool {
    let mut bytes = value.bytes();
    matches!(bytes.next(), Some(b'a'..=b'z' | b'A'..=b'Z' | b'_'))
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

pub(in crate::integration) fn native_type(graph: &Graph, context: usize) -> Option<String> {
    let references = graph.descendants(context, "BASE-TYPE-REF");
    if references.len() != 1 {
        return None;
    }
    let base = graph.objects.get(&graph.elements[references[0]].text)?;
    graph
        .text(*base, "NATIVE-DECLARATION")
        .map(|value| value.split_whitespace().collect::<Vec<_>>().join(" "))
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
    catalog: &RuntimeCatalog,
) -> Result<Vec<SymbolContract>, Vec<PlanDiagnostic>> {
    let mut symbols = Vec::new();
    let mut used_owners = BTreeSet::new();
    let context = graph.context()?;
    let all_entries = graph.of_kind("BSW-MODULE-ENTRY");
    for (symbol, current) in &catalog.entries {
        let found: Vec<_> = all_entries
            .iter()
            .copied()
            .filter(|index| graph.text(*index, "SHORT-NAME") == Some(symbol))
            .collect();
        if found.is_empty() {
            // Locate the module description reference that names the missing
            // entry, as the reference audit does, rather than an unrelated object.
            let reference = graph.elements.iter().position(|element| {
                element.tag == "BSW-MODULE-ENTRY-REF"
                    && element.text.rsplit('/').next() == Some(symbol.as_str())
            });
            let mut issue = graph.diagnostic(
                reference.unwrap_or(context),
                DiagnosticCategory::Input,
                "BSW_ENTRY_MISSING",
                crate::product_message!("backend.integration.catalog.bsw_entry_description_and_producer_required", "symbol" => symbol),
                crate::product_message!("backend.integration.catalog.bsw_entry_description_supply"),
            );
            if let Some(reference) = reference {
                issue.object = Some(graph.elements[reference].text.clone());
            }
            return Err(vec![issue]);
        }
        if found.len() != 1 {
            return Err(vec![graph.diagnostic(found[0],
                DiagnosticCategory::Input, "SYMBOL_PRODUCER_DUPLICATE",
                crate::product_message!("backend.integration.catalog.bsw_entry_description_and_producer_required", "symbol" => symbol),
                crate::product_message!("backend.integration.catalog.bsw_entry_description_supply"))]);
        }
        let entry = found[0];
        if graph.elements[entry].object
            != format!("/AUTOSAR_{}/BswModuleEntrys/{symbol}", current.module)
        {
            return Err(vec![graph.diagnostic(entry, DiagnosticCategory::Input, "BSW_ENTRY_IDENTITY", crate::product_message!("backend.integration.catalog.bsw_entry_description_and_producer_required", "symbol" => symbol), crate::product_message!("backend.integration.catalog.bsw_entry_description_supply"))]);
        }
        // TPS_BSWMDT constr_10260..10264 require explicit interface properties.
        // The selected producers are ordinary concrete functions, not macros or inline APIs.
        if [
            "IS-REENTRANT",
            "IS-SYNCHRONOUS",
            "CALL-TYPE",
            "EXECUTION-CONTEXT",
        ]
        .iter()
        .any(|field| graph.text(entry, field).is_none())
            || graph.text(entry, "CALL-TYPE")
                != Some(if symbol.contains("_MainFunction") {
                    "SCHEDULED"
                } else {
                    "REGULAR"
                })
            || graph.text(entry, "SW-SERVICE-IMPL-POLICY") != Some("STANDARD")
            || graph
                .text(entry, "BSW-ENTRY-KIND")
                .is_some_and(|kind| kind != "CONCRETE")
        {
            return Err(vec![graph.diagnostic(entry, DiagnosticCategory::Input, "BSW_SIGNATURE_CONFLICT",
                crate::product_message!("backend.integration.catalog.bsw_description_source_contract_mismatch", "symbol" => symbol),
                crate::product_message!("backend.integration.catalog.bsw_abi_contract_correct"))]);
        }
        let returns = graph.children(entry, "RETURN-TYPE");
        let return_type = if returns.is_empty() {
            Some("void".into())
        } else if returns.len() == 1 {
            native_type(graph, returns[0])
        } else {
            None
        };
        let arguments = graph.descendants(entry, "SW-SERVICE-ARG");
        let mut actual = Vec::new();
        for argument in arguments {
            let native = native_type(graph, argument).ok_or_else(|| {
                vec![graph.diagnostic(
                    argument,
                    DiagnosticCategory::Input,
                    "BSW_SIGNATURE_CONFLICT",
                    crate::product_message!(
                        "backend.integration.catalog.bsw_argument_native_type_not_unique"
                    ),
                    crate::product_message!(
                        "backend.integration.catalog.bsw_matching_base_type_declaration_supply"
                    ),
                )]
            })?;
            actual.push(ContractArgument {
                name: graph.text(argument, "SHORT-NAME").unwrap_or("").into(),
                native_type: native,
                direction: graph.text(argument, "DIRECTION").unwrap_or("").into(),
            });
        }
        if return_type.as_deref() != Some(current.return_type.as_str())
            || actual.len() != current.arguments.len()
            || actual
                .iter()
                .zip(&current.arguments)
                .any(|(actual, expected)| {
                    actual.native_type != expected.native_type
                        || actual.direction != expected.direction
                })
            || matches!(graph.text(entry, "IS-SYNCHRONOUS"), Some("true" | "1"))
                != current.synchronous
            || matches!(graph.text(entry, "IS-REENTRANT"), Some("true" | "1")) != current.reentrant
        {
            return Err(vec![graph.diagnostic(entry, DiagnosticCategory::Input, "BSW_SIGNATURE_CONFLICT",
                crate::product_message!("backend.integration.catalog.bsw_description_source_contract_mismatch", "symbol" => symbol),
                crate::product_message!("backend.integration.catalog.bsw_abi_contract_correct"))]);
        }
        let owners: Vec<_> = graph
            .of_kind("BSW-MODULE-DESCRIPTION")
            .into_iter()
            .filter(|owner| {
                graph
                    .descendants(*owner, "BSW-MODULE-ENTRY-REF")
                    .into_iter()
                    .any(|reference| graph.elements[reference].text == graph.elements[entry].object)
            })
            .collect();
        if owners.len() != 1 {
            return Err(vec![graph.diagnostic(
                entry,
                DiagnosticCategory::Input,
                "SYMBOL_PRODUCER_DUPLICATE",
                crate::product_message!(
                    "backend.integration.catalog.bsw_entry_module_description_required"
                ),
                crate::product_message!(
                    "backend.integration.catalog.bsw_implemented_entry_relationship_supply"
                ),
            )]);
        }
        let owner = owners[0];
        if graph.text(owner, "CATEGORY") != Some("BSW_MODULE")
            || graph
                .text(owner, "MODULE-ID")
                .and_then(|value| value.parse::<u32>().ok())
                != module_id(&current.module)
        {
            return Err(vec![graph.diagnostic(owner, DiagnosticCategory::Input, "BSW_ENTRY_IDENTITY", crate::product_message!("backend.integration.catalog.bsw_entry_description_and_producer_required", "symbol" => symbol), crate::product_message!("backend.integration.catalog.bsw_entry_description_supply"))]);
        }
        used_owners.insert(owner);
        let implementations: Vec<_> = graph
            .of_kind("BSW-IMPLEMENTATION")
            .into_iter()
            .filter(|implementation| {
                graph
                    .target(*implementation, "BEHAVIOR-REF")
                    .is_some_and(|behavior| graph.within(behavior, owner))
            })
            .collect();
        if implementations.len() != 1
            || graph.text(implementations[0], "PROGRAMMING-LANGUAGE") != Some("C")
        {
            return Err(vec![graph.diagnostic(
                owner,
                DiagnosticCategory::Input,
                "SYMBOL_PRODUCER_DUPLICATE",
                crate::product_message!(
                    "backend.integration.catalog.bsw_matching_c_implementation_required"
                ),
                crate::product_message!(
                    "backend.integration.catalog.bsw_c_implementation_and_behavior_supply"
                ),
            )]);
        }
        symbols.push(SymbolContract {
            symbol: symbol.clone(),
            return_type: current.return_type.clone(),
            arguments: actual,
            declaration_owner: current.header.clone(),
            definition_owner: current.source.clone(),
            consumers: vec![graph.elements[entry].object.clone()],
        });
    }
    for owner in used_owners {
        for reference in graph.descendants(owner, "BSW-MODULE-ENTRY-REF") {
            let entry = graph.index(&graph.elements[reference].text)?;
            let symbol = graph.text(entry, "SHORT-NAME").unwrap_or("");
            if !catalog.entries.contains_key(symbol) {
                return Err(vec![graph.diagnostic(
                    entry,
                    DiagnosticCategory::Input,
                    "BSW_ENTRY_MISSING",
                    crate::product_message!(
                        "backend.integration.catalog.bsw_selected_entry_source_producer_missing"
                    ),
                    crate::product_message!(
                        "backend.integration.catalog.bsw_entry_source_type_contract_supply"
                    ),
                )]);
            }
        }
    }
    Ok(symbols)
}
