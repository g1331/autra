use super::super::component::{DataPort, c_name};
use super::super::graph::Graph;
use super::super::{
    ContractArgument, PlanDiagnostic, SymbolContract, c_layout, comm_service, contracts,
    mode_binding, outputs, rte_types, schedule, short_name, symbolic_names,
};
use super::{Component, CompositionContract, Operation, dcm_data_type_names, fail};
use std::collections::{BTreeMap, BTreeSet};

impl Operation {
    pub(in crate::integration) fn invocation(
        &self,
        symbol: &str,
        values: &[String],
        returns: bool,
    ) -> String {
        c_layout::call(
            "    ",
            &format!("{}{symbol}", if returns { "return " } else { "" }),
            values,
            ";",
        )
    }
    pub(in crate::integration) fn server_arguments(
        &self,
        component: &Component,
    ) -> Vec<ContractArgument> {
        component
            .port_arguments
            .get(&self.port)
            .into_iter()
            .flatten()
            .enumerate()
            .map(|(index, argument)| ContractArgument {
                name: format!("portArg{index}"),
                native_type: argument.native_type.clone(),
                direction: "IN".into(),
            })
            .chain(self.arguments.iter().cloned())
            .collect()
    }
}

pub(in crate::integration) fn data_symbol(component: &Component, port: &DataPort) -> String {
    format!(
        "Rte_{}_{}_{}_{}",
        port.api_verb(),
        c_name(&component.storage_scope()),
        c_name(&port.name),
        c_name(&port.element_name),
    )
}

// These are the actual delivered OS/target and locked FreeRTOS symbol families.
// Source component names cannot claim a producer in those existing namespaces.
pub(in crate::integration) fn runtime_namespace(name: &str) -> bool {
    [
        // Generated OS counter service producers (os_service.rs):
        // OsService_<Counter>_<Operation> and its Rte_Call_OsService_ port API.
        "rte_server_",
        "OsService_",
        "Rte_Call_OsService_",
        "Os_",
        "OS_",
        "FiM_",
        "Dem_",
        "DEM_",
        "Ecu_",
        "Arti_",
        "ARTI_",
        "E_OS_",
        "OSMEMORY_",
        "OSServiceId_",
        "OSError_",
        "eTask",
        "pcQueue",
        "pcTask",
        "pcTimer",
        "pvPort",
        "pvTask",
        "pvTimer",
        "pxPort",
        "ucQueue",
        "ucStreamBuffer",
        "ulPort",
        "ulTask",
        "uxEventGroup",
        "uxList",
        "uxQueue",
        "uxStreamBuffer",
        "uxTask",
        "uxTimer",
        "vEventGroup",
        "vList",
        "vMessageBuffer",
        "vPort",
        "vQueue",
        "vStreamBuffer",
        "vTask",
        "vTimer",
        "xEventGroup",
        "xMessageBuffer",
        "xPort",
        "xQueue",
        "xStreamBuffer",
        "xTask",
        "xTimer",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
}

// These actual generated runtime scopes have fixed MemMap producer ownership.
// Component and partition scopes must not merge with their sections or prefixes.
pub(in crate::integration) fn reserved_memory_scope(name: &str) -> bool {
    matches!(
        name,
        "Rte"
            | "Os"
            | "Det"
            | "Ecu"
            | "Can"
            | "CanIf"
            | "CanTp"
            | "Crc"
            | "E2E"
            | "Fee"
            | "Fls"
            | "MemIf"
            | "MemAcc"
            | "NvM"
            | "FiM"
            | "Dem"
            | "EcuM"
            | "CRC"
            | "FEE"
            | "MEMIF"
            | "MEMACC"
            | "NVM"
            | "DEM"
            | "ECUM"
            | "Com"
            | "Dcm"
            | "PduR"
            | "LSduR"
            | "ComM"
            | "BswM"
            | "Ecu_HostBusSM"
    )
}

pub(in crate::integration) fn seed_reserved_namespace(
    graph: &Graph,
    plan: &CompositionContract,
) -> Result<(BTreeSet<String>, BTreeSet<String>), Vec<PlanDiagnostic>> {
    // Public version assets introduce filenames, guards and macros into the
    // application namespace. Read the real producers rather than duplicate them.
    let mut version_names = BTreeSet::new();
    let mut version_files = BTreeSet::new();
    for asset in crate::resources::AssetInventory::embedded().entries() {
        let filename = short_name(asset.relative_path);
        if !filename.ends_with("_Version.h")
            && !matches!(filename, "Std_Types.h" | "Platform_Types.h")
        {
            continue;
        }
        version_files.insert(format!("include/{filename}").to_uppercase());
        for line in outputs::trusted_text(asset.relative_path)?.lines() {
            if let Some(definition) = line.strip_prefix("#define ")
                && let Some(name) = definition.split_whitespace().next()
            {
                version_names.insert(name.to_owned());
            }
        }
    }
    let mut filenames = BTreeSet::from([
        "INCLUDE/RTE.H".to_owned(),
        "INCLUDE/RTE_TYPE.H".to_owned(),
        "INCLUDE/RTE_DATAHANDLETYPE.H".to_owned(),
        "INCLUDE/RTE_CFG.H".to_owned(),
        "INCLUDE/RTE_COM.H".to_owned(),
        "INCLUDE/RTE_MAIN.H".to_owned(),
        "INCLUDE/RTE_MEMMAP.H".to_owned(),
        "INCLUDE/RTE_DEMCALLBACKS.H".to_owned(),
        "INCLUDE/RTE_DCM_TYPE.H".to_owned(),
        "INCLUDE/RTE_COMM_TYPE.H".to_owned(),
        "INCLUDE/STD_TYPES.H".to_owned(),
    ]);
    let mut names: BTreeSet<String> = "RTE_H RTE_TYPE_H RTE_COM_H Rte_COMCbk Rte_COMCbkRxTOut CbkHandleIdType STD_TYPES_H NULL_PTR uint8 uint16 uint32 uint64 sint8 sint16 sint32 sint64 Ecu_StatusType boolean Std_ReturnType Std_VersionInfoType TRUE FALSE E_OK E_NOT_OK RTE_E_COM_STOPPED RTE_E_NEVER_RECEIVED RTE_E_MAX_AGE_EXCEEDED intptr_t uintptr_t intmax_t uintmax_t INTMAX_MIN INTMAX_MAX UINTMAX_MAX INTPTR_MIN INTPTR_MAX UINTPTR_MAX PTRDIFF_MIN PTRDIFF_MAX SIZE_MAX SIG_ATOMIC_MIN SIG_ATOMIC_MAX WCHAR_MIN WCHAR_MAX WINT_MIN WINT_MAX INTMAX_C UINTMAX_C".split_whitespace().map(str::to_owned).collect();
    names.extend("CANIF_UL_LSDUR NvM_BlockIdType NvM_RequestResultType NvM_BlockRequestType NvM_MultiBlockRequestType NvM_InitBlockRequestType NvM_BlockManagementType NvM_SingleBlockCallbackType NvM_MultiBlockCallbackType NvM_InitBlockCallbackType NvM_ReportEventType NvM_DemEventsType NvM_BlockType NvM_ConfigType Fee_ConfigType MemIf_StatusType MemIf_JobResultType MemIf_ConfigType MemIf_DeviceType MemAcc_AddressAreaIdType MemAcc_AddressType MemAcc_LengthType MemAcc_JobStatusType MemAcc_JobResultType MemAcc_ConfigType EcuM_StartupTwo Ecu_HostGoDown Crc_CalculateCRC8 Crc_CalculateCRC8H2F Crc_CalculateCRC16 Crc_CalculateCRC16ARC Crc_CalculateCRC32 Crc_CalculateCRC32P4 Crc_CalculateCRC32P76 Crc_CalculateCRC64 Crc_GetVersionInfo NvM_Init NvM_ReadAll NvM_WriteAll NvM_CancelWriteAll NvM_ValidateAll NvM_FirstInitAll NvM_ReadBlock NvM_WriteBlock NvM_RestoreBlockDefaults NvM_ReadPRAMBlock NvM_WritePRAMBlock NvM_RestorePRAMBlockDefaults NvM_EraseNvBlock NvM_InvalidateNvBlock NvM_SetDataIndex NvM_GetDataIndex NvM_SetBlockProtection NvM_SetRamBlockStatus NvM_CancelJobs NvM_GetErrorStatus NvM_JobEndNotification NvM_JobErrorNotification NvM_MainFunction MemIf_Read MemIf_Write MemIf_Cancel MemIf_GetStatus MemIf_GetJobResult MemIf_InvalidateBlock MemIf_EraseImmediateBlock Fee_Init Fee_Read Fee_Write Fee_Cancel Fee_InvalidateBlock Fee_EraseImmediateBlock Fee_GetStatus Fee_GetJobResult Fee_MainFunction Fee_JobEndNotification Fee_MemAccJobEndNotification MemAcc_Init MemAcc_DeInit MemAcc_GetJobResult MemAcc_GetJobStatus MemAcc_GetMemoryInfo MemAcc_GetProcessedLength MemAcc_GetJobInfo MemAcc_Read MemAcc_Write MemAcc_Erase MemAcc_Compare MemAcc_BlankCheck MemAcc_Cancel MemAcc_RequestLock MemAcc_ReleaseLock MemAcc_ActivateMem MemAcc_DeactivateMem MemAcc_HwSpecificService MemAcc_MainFunction Fls_Init Fls_MainFunction".split_whitespace().map(str::to_owned));
    names.extend("float32 float64 VoidPtr ConstVoidPtr sint8_least sint16_least sint32_least uint8_least uint16_least uint32_least PLATFORM_TYPES_H CPU_TYPE_8 CPU_TYPE_16 CPU_TYPE_32 CPU_TYPE_64 CPU_TYPE MSB_FIRST LSB_FIRST CPU_BIT_ORDER HIGH_BYTE_FIRST LOW_BYTE_FIRST CPU_BYTE_ORDER PLATFORM_AR_RELEASE_MAJOR_VERSION PLATFORM_AR_RELEASE_MINOR_VERSION PLATFORM_AR_RELEASE_REVISION_VERSION STD_TYPES_AR_RELEASE_MAJOR_VERSION STD_TYPES_AR_RELEASE_MINOR_VERSION STD_TYPES_AR_RELEASE_REVISION_VERSION COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION COMSTACKTYPE_AR_RELEASE_MINOR_VERSION COMSTACKTYPE_AR_RELEASE_REVISION_VERSION".split_whitespace().map(str::to_owned));
    names.extend("DCM_INITIAL DCM_PENDING DCM_CANCEL DCM_FORCE_RCRRP_OK DCM_RES_POS_OK DCM_RES_POS_NOT_OK DCM_RES_NEG_OK DCM_RES_NEG_NOT_OK DCM_OBD_ON_CAN DCM_OBD_ON_FLEXRAY DCM_OBD_ON_IP DCM_UDS_ON_CAN DCM_UDS_ON_FLEXRAY DCM_UDS_ON_IP DCM_ROE_ON_CAN DCM_ROE_ON_FLEXRAY DCM_ROE_ON_IP DCM_PERIODICTRANS_ON_CAN DCM_PERIODICTRANS_ON_FLEXRAY DCM_PERIODICTRANS_ON_IP DCM_NO_ACTIVE_PROTOCOL DCM_UDS_ON_LIN DCM_SUPPLIER_1 DCM_SUPPLIER_2 DCM_SUPPLIER_3 DCM_SUPPLIER_4 DCM_SUPPLIER_5 DCM_SUPPLIER_6 DCM_SUPPLIER_7 DCM_SUPPLIER_8 DCM_SUPPLIER_9 DCM_SUPPLIER_10 DCM_SUPPLIER_11 DCM_SUPPLIER_12 DCM_SUPPLIER_13 DCM_SUPPLIER_14 DCM_SUPPLIER_15 DCM_POS_RESP DCM_E_GENERALREJECT DCM_E_SERVICENOTSUPPORTED DCM_E_SUBFUNCTIONNOTSUPPORTED DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT DCM_E_RESPONSETOOLONG DCM_E_BUSYREPEATREQUEST DCM_E_CONDITIONSNOTCORRECT DCM_E_REQUESTSEQUENCEERROR DCM_E_NORESPONSEFROMSUBNETCOMPONENT DCM_E_FAILUREPREVENTSEXECUTIONOFREQUESTEDACTION DCM_E_REQUESTOUTOFRANGE DCM_E_SECURITYACCESSDENIED DCM_E_INVALIDKEY DCM_E_EXCEEDNUMBEROFATTEMPTS DCM_E_REQUIREDTIMEDELAYNOTEXPIRED DCM_E_UPLOADDOWNLOADNOTACCEPTED DCM_E_TRANSFERDATASUSPENDED DCM_E_GENERALPROGRAMMINGFAILURE DCM_E_WRONGBLOCKSEQUENCECOUNTER DCM_E_SUBFUNCTIONNOTSUPPORTEDINACTIVESESSION DCM_E_SERVICENOTSUPPORTEDINACTIVESESSION DCM_E_RPMTOOHIGH DCM_E_RPMTOOLOW DCM_E_ENGINEISRUNNING DCM_E_ENGINEISNOTRUNNING DCM_E_ENGINERUNTIMETOOLOW DCM_E_TEMPERATURETOOHIGH DCM_E_TEMPERATURETOOLOW DCM_E_VEHICLESPEEDTOOHIGH DCM_E_VEHICLESPEEDTOOLOW DCM_E_THROTTLE_PEDALTOOHIGH DCM_E_THROTTLE_PEDALTOOLOW DCM_E_TRANSMISSIONRANGENOTINNEUTRAL DCM_E_TRANSMISSIONRANGENOTINGEAR DCM_E_BRAKESWITCH_NOTCLOSED DCM_E_SHIFTERLEVERNOTINPARK DCM_E_TORQUECONVERTERCLUTCHLOCKED DCM_E_VOLTAGETOOHIGH DCM_E_VOLTAGETOOLOW DCM_E_VMSCNC_0 DCM_E_VMSCNC_1 DCM_E_VMSCNC_2 DCM_E_VMSCNC_3 DCM_E_VMSCNC_4 DCM_E_VMSCNC_5 DCM_E_VMSCNC_6 DCM_E_VMSCNC_7 DCM_E_VMSCNC_8 DCM_E_VMSCNC_9 DCM_E_VMSCNC_A DCM_E_VMSCNC_B DCM_E_VMSCNC_C DCM_E_VMSCNC_D DCM_E_VMSCNC_E DCM_SEC_LEV_LOCKED DCM_DEFAULT_SESSION DCM_PROGRAMMING_SESSION DCM_EXTENDED_DIAGNOSTIC_SESSION DCM_SAFETY_SYSTEM_DIAGNOSTIC_SESSION".split_whitespace().map(str::to_owned));
    names.extend("Dcm_OpStatusType Dcm_ConfirmationStatusType Dcm_ProtocolType Dcm_NegativeResponseCodeType Dcm_ConfigType Dcm_ConnectionConfigType Dcm_MsgItemType Dcm_MsgType Dcm_MsgLenType Dcm_MsgAddInfoType Dcm_IdContextType Dcm_MsgContextType Dcm_ReadDidType Dcm_AccessType Dcm_ServiceConfigType Dcm_ReadDidConfigType Dcm_WriteDidType Dcm_GetSeedType Dcm_CompareKeyType Dcm_RoutineOperationType Dcm_WriteDidConfigType Dcm_SecurityConfigType Dcm_RoutineActionType Dcm_RoutineConfigType Dcm_UdsConfigType Ecu_DcmAuthenticationModeType".split_whitespace().map(str::to_owned));
    names.extend("DCM_DSPTYPES_H DCM_BUFFER_CAPACITY DCM_SECURITY_CAPACITY DCM_ROUTINE_CAPACITY DCM_DEM_SUPPORT DCM_SNAPSHOT_SUPPORT DCM_DEV_ERROR_DETECT dcm_services dcm_reads dcm_writes dcm_security dcm_routines dcm_uds".split_whitespace().map(str::to_owned));
    names.extend("Dem_DTCRequestType Dem_MaxDataValueType Dem_DisableDTCRecordUpdate Dem_EnableDTCRecordUpdate Dem_SelectFreezeFrameData Dem_GetSizeOfFreezeFrameSelection Dem_GetNextFreezeFrameData Dem_GetDTCByOccurrenceTime Dem_GetEventAvailable Dem_GetEventExtendedDataRecordEx Dem_EventIdType Dem_EventStatusType Dem_UdsStatusByteType Dem_OperationCycleStateType Dem_DTCFormatType Dem_DTCOriginType Dem_DTCSeverityType Dem_ConfigType Dem_SetFreezeFrameRecordFilter Dem_GetNumberOfFreezeFrameRecords Dem_GetNextFilteredRecord Dem_GetEventFreezeFrameDataEx Dem_GetNextFilteredDTCAndFDC Dem_DTCTranslationFormatType Dem_GetTranslationType Dem_GetDTCSeverityAvailabilityMask Dem_GetStatusOfDTC Dem_GetDTCSelectionResult Dem_GetDTCSelectionResultForClearDTC Dem_GetMonitorStatus Dem_GetDebouncingOfEvent Dem_GetFaultDetectionCounter Dem_GetDTCOfEvent Dem_ResetEventDebounceStatus Dem_ResetEventStatus Dem_ResetMonitorStatus Dem_MonitorStatusType Dem_DebounceResetStatusType Dem_DebouncingStateType Dem_InitMonitorReasonType Dem_PreInit Dem_Init Dem_Shutdown Dem_MainFunction Dem_SetEventStatus Dem_GetEventUdsStatus Dem_SetOperationCycleState Dem_RestartOperationCycle Dem_SetEnableCondition Dem_SetDTCFilter Dem_GetNumberOfFilteredDTC Dem_GetNextFilteredDTC Dem_GetDTCStatusAvailabilityMask Dem_SelectDTC Dem_ClearDTC Dem_DisableDTCSetting Dem_EnableDTCSetting Dem_NvRam Dem_CommitNvStore".split_whitespace().map(str::to_owned));
    names.extend("RTE_CORE RTE_MAIN_H RTE_CFG_H RTE_E_OK RTE_E_LIMIT Rte_Start Rte_Stop SchM_ConfigType SchM_Init SchM_Start SchM_StartTiming SchM_Deinit RTE_SEC_CODE SCHM_LIFECYCLE_UNALLOCATED SCHM_LIFECYCLE_INITIALIZED SCHM_LIFECYCLE_STARTED SCHM_LIFECYCLE_TIMING SCHM_LIFECYCLE_RETIRED schm_lifecycle RTE_E_UNCONNECTED rte_lifecycle RTE_LIFECYCLE_UNALLOCATED RTE_LIFECYCLE_STARTED RTE_LIFECYCLE_STOPPED SchM_Switch_Dcm_DcmDiagnosticSessionControl SchM_Mode_Dcm_DcmDiagnosticSessionControl Dcm_SecLevelType Dcm_SesCtrlType Rte_ModeType_DcmDiagnosticSessionControl Dcm_GetSecurityLevel Dcm_GetSesCtrlType Dcm_ResetToDefaultSession Can_HostTransmitToken Can_HostCompleteTransmit CanIf_GetControllerRxErrorCounter CanIf_GetControllerTxErrorCounter CanTp_CancelReceive CanTp_CancelTransmit Com_TriggerIPDUSend ComM_GetInhibitionStatus ComM_SetECUGroupClassification ComM_GetCurrentPNCComMode ComM_EcuM_WakeUpIndication".split_whitespace().map(str::to_owned));
    names.extend("COM_UINT8 COM_UINT16 COM_UINT32 COM_SINT8 COM_SINT16 COM_SINT32 Com_IntegerType Com_SignalConfigType COM_SIGNAL_CAPACITY COM_PDU_CAPACITY COM_PAYLOAD_CAPACITY CANIF_TX_CAPACITY".split_whitespace().map(str::to_owned));
    names.extend("COM_BOOLEAN COM_FLOAT32 COM_UINT8_N COM_ARRAY_CAPACITY COM_GROUP_CAPACITY COM_DEFERRED_CAPACITY COM_SNAPSHOT_CAPACITY COM_SNAPSHOT_VALUE_CAPACITY Com_SignalGroupIdType Com_SignalGroupConfigType Com_SendSignalGroup Com_ReceiveSignalGroup Ecu_ComReadGroup Ecu_ComWriteGroup Ecu_ComReadNotification Ecu_StackRunDataReceived ECU_TARGET_EVENT_DATA_RECEIVED RTE_E_NO_DATA RTE_E_LOST_DATA float32".split_whitespace().map(str::to_owned));
    names.extend("ECU_COM_REJECTION_H ECU_COM_REJECTION_CAPACITY Ecu_ComRecordRejection Ecu_ComDrainRejections Com_TxRejectionType COM_H COMSTACK_TYPES_H COMSTACK_CFG_H ECU_TARGET_H ECU_HOST_BATCH_H ECU_STATUS_H AUTOSAR_OS_TARGET_H AUTOSAR_OS_H AUTOSAR_OS_TIME_H STD_HIGH STD_LOW STD_ACTIVE STD_IDLE STD_ON STD_OFF COM_SERVICE_NOT_AVAILABLE COM_BUSY COM_UNINIT COM_INIT ECU_TARGET_UNPREPARED ECU_TARGET_INITIALIZING ECU_TARGET_READY ECU_TARGET_FAILED ECU_TARGET_CLOSED ECU_TARGET_OUTPUT_CAPACITY ECU_BATCH_CAPACITY ECU_BATCH_MAX_SPAN ECU_BATCH_LINE_CAPACITY ECU_BATCH_WATCHDOG_MS ECU_BATCH_BEGIN ECU_BATCH_RX ECU_BATCH_COMMIT RTE_MEMMAP_ACTIVE Ecu_TargetIsOwner Ecu_TargetCheckLifecycleContext Com_SendSignal Com_ReceiveSignal PduIdType PduLengthType PduInfoType BufReq_ReturnType TpDataStateType RetryInfoType NetworkHandleType Com_StatusType Com_SignalIdType Com_IpduGroupIdType Com_PduConfigType Com_NotificationType Com_TransmitType Com_ConfigType OS_MAX_TASKS OS_MAX_PRIORITY OS_MAX_ACTIVATIONS OS_BASIC_TASK OS_EXTENDED_TASK OS_MAX_RESOURCES OS_MAX_INTERNAL_RESOURCES OS_MAX_INTERRUPTS OS_MAX_ISR_PRIORITY OS_SCHEDULE_FULL OS_SCHEDULE_NON".split_whitespace().map(str::to_owned));
    for index in 0..plan
        .components
        .iter()
        .map(|component| component.data_ports.iter().filter(|port| port.read).count())
        .sum::<usize>()
    {
        for suffix in [
            "",
            "_received",
            "_expired",
            "_fifo",
            "_head",
            "_count",
            "_lost",
            "_notify",
        ] {
            names.insert(format!("rte_value_{index}{suffix}"));
        }
    }
    names.extend("StatusType TaskType TaskRefType TaskStateType TaskStateRefType AppModeType OSDEFAULTAPPMODE DONOTCARE TotalNumberOfCores ResourceType EventMaskType EventMaskRefType CounterType TimeInMicrosecondsType AlarmType ApplicationType INVALID_OSAPPLICATION ApplicationStateType ApplicationStateRefType APPLICATION_ACCESSIBLE APPLICATION_TERMINATED TrustedFunctionIndexType TrustedFunctionParameterRefType AccessType OSMEMORY_IS_READABLE OSMEMORY_IS_WRITEABLE OSMEMORY_IS_EXECUTABLE OSMEMORY_IS_STACKSPACE ObjectAccessType ACCESS NO_ACCESS ObjectTypeType OBJECT_TASK OBJECT_ISR OBJECT_ALARM OBJECT_RESOURCE OBJECT_COUNTER OBJECT_SCHEDULETABLE MemoryStartAddressType MemorySizeType ISRType INVALID_ISR INVALID_TASK ProtectionReturnType PRO_IGNORE PRO_TERMINATETASKISR PRO_TERMINATEAPPL PRO_SHUTDOWN PRO_PREVENT_ARRIVAL_RATE RestartType PhysicalTimeType CoreIdType SpinlockIdType INVALID_SPINLOCK TryToGetSpinlockType TRYTOGETSPINLOCK_NOSUCCESS TRYTOGETSPINLOCK_SUCCESS IdleModeType IDLE_NO_HALT AreaIdType OSServiceIdType ScheduleTableType ScheduleTableStatusType ScheduleTableStatusRefType SCHEDULETABLE_STOPPED SCHEDULETABLE_NEXT SCHEDULETABLE_WAITING SCHEDULETABLE_RUNNING SCHEDULETABLE_RUNNING_AND_SYNCHRONOUS TickType TickRefType AlarmBaseType AlarmBaseRefType RES_SCHEDULER RUNNING WAITING READY SUSPENDED".split_whitespace().map(str::to_owned));
    names.extend("ActivateTask CancelAlarm ChainTask ClearEvent ClearPendingInterrupt ControlIdle DisableAllInterrupts DisableInterruptSource EnableAllInterrupts EnableInterruptSource GetActiveApplicationMode GetAlarm GetAlarmBase GetCoreID GetCounterValue GetElapsedValue GetEvent GetISRID GetResource GetScheduleTableStatus GetTaskID GetTaskState IncrementCounter NextScheduleTable ReleaseResource ResumeAllInterrupts ResumeOSInterrupts Schedule SetAbsAlarm SetRelAlarm SetEvent ShutdownHook ShutdownOS StartOS StartScheduleTableAbs StartScheduleTableRel StartupHook StopScheduleTable SuspendAllInterrupts SuspendOSInterrupts TerminateTask WaitEvent isOsStarted ErrorHook PostTaskHook PreTaskHook".split_whitespace().map(str::to_owned));
    names.extend("main abort exit _Exit malloc calloc realloc free memcpy memmove memset memcmp memchr strlen strcpy strncpy strcat strncat strcmp strncmp strchr strrchr strspn strcspn strpbrk strstr strtok strcoll strxfrm strerror printf fprintf sprintf snprintf vprintf vfprintf vsprintf vsnprintf scanf fscanf sscanf getchar putchar puts fputs fgets fopen fclose freopen fread fwrite fflush feof ferror clearerr fseek ftell rewind fgetpos fsetpos remove rename tmpfile tmpnam setbuf setvbuf ungetc fgetc getc fputc putc perror atoi atol atoll atof strtol strtoul strtoll strtoull strtod strtof strtold rand srand getenv system bsearch qsort abs labs llabs div ldiv lldiv mblen mbtowc wctomb mbstowcs wcstombs signal raise setjmp longjmp assert atexit clock time difftime mktime asctime ctime gmtime localtime strftime size_t ptrdiff_t wchar_t FILE fpos_t tm jmp_buf va_list sig_atomic_t clock_t time_t div_t ldiv_t lldiv_t".split_whitespace().map(str::to_owned));
    for width in [8, 16, 32, 64] {
        for signedness in ["int", "uint"] {
            for size in ["", "_least", "_fast"] {
                names.insert(format!("{signedness}{size}{width}_t"));
            }
        }
        for prefix in [
            "INT",
            "UINT",
            "INT_LEAST",
            "UINT_LEAST",
            "INT_FAST",
            "UINT_FAST",
        ] {
            names.insert(format!("{prefix}{width}_MAX"));
            names.insert(format!("{prefix}{width}_MIN"));
        }
        names.insert(format!("INT{width}_C"));
        names.insert(format!("UINT{width}_C"));
    }
    for module in ["COM", "OS"] {
        for field in ["MAJOR", "MINOR", "REVISION"] {
            names.insert(format!("{module}_AR_RELEASE_{field}_VERSION"));
        }
    }
    names.insert("LSDUR_VERSION_INFO_API".to_owned());
    for module in ["CANIF", "PDUR", "LSDUR"] {
        names.insert(format!("{module}_CFG_H"));
    }
    filenames.extend(version_files);
    names.extend(version_names);
    let routed_sources: BTreeSet<_> = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| schedule::definition_is(graph, *index, "PduRRoutingPath"))
        .filter_map(|index| schedule::value(graph, index, "PduRSrcPduRRef", true))
        .collect();
    for container in graph.of_kind("ECUC-CONTAINER-VALUE") {
        let Some(definition) = graph.text(container, "DEFINITION-REF") else {
            continue;
        };
        if !symbolic_names::configured_kind(definition) {
            continue;
        }
        let module = definition.split('/').nth(3).unwrap_or("");
        let kind = short_name(definition);
        names.insert(format!("{}_CFG_H", module.to_uppercase()));
        let path = &graph.elements[container].object;
        // SWS_Com_00402 applies to the source short name before adding ComConf_.
        if module == "Com" && contracts::reserved_identifier(short_name(path)) {
            return Err(fail(graph, container, "CONTRACT_NAME_COLLISION"));
        }
        let mut generated = vec![symbolic_names::name(module, kind, path)];
        if kind == "PduRSrcPdu" && routed_sources.contains(path.as_str()) {
            generated.push(symbolic_names::name("LSduR", "LSduRPathSourcePdu", path));
        }
        for symbol in generated {
            if !names.insert(symbol) {
                return Err(fail(graph, container, "CONTRACT_NAME_COLLISION"));
            }
        }
    }
    for component in &plan.components {
        let type_name = component
            .header
            .trim_start_matches("include/Rte_")
            .trim_end_matches(".h");
        names.insert(format!("{type_name}_MEMMAP_ACTIVE"));
        for segment in ["CODE", "VAR_CLEARED_UNSPECIFIED"] {
            names.insert(format!("{type_name}_SEC_{segment}"));
            names.insert(format!("{type_name}_{segment}_ACTIVE"));
            for direction in ["START", "STOP"] {
                names.insert(format!("{type_name}_{direction}_SEC_{segment}"));
            }
        }
        for segment in [
            "CODE",
            "VAR_CLEARED_UNSPECIFIED",
            "VAR_INIT_UNSPECIFIED",
            "CONST_UNSPECIFIED",
        ] {
            names.insert(format!("RTE_{type_name}_SEC_{segment}"));
            names.insert(format!("RTE_{type_name}_{segment}_ACTIVE"));
            for direction in ["START", "STOP"] {
                names.insert(format!("RTE_{type_name}_{direction}_SEC_{segment}"));
            }
        }
    }
    names.extend(
        rte_types::STATUSES
            .iter()
            .map(|(name, _)| (*name).to_owned()),
    );
    names.extend(
        [
            "RTE_APPLICATION_HEADER_FILE",
            "RTE_DATA_HANDLE_TYPE_H",
            "SCHM_CAN_TYPE_H",
            "SCHM_CANIF_TYPE_H",
            "SCHM_CANTP_TYPE_H",
            "SCHM_COM_TYPE_H",
            "SCHM_COMM_TYPE_H",
            "SCHM_BSWM_TYPE_H",
            "SCHM_DCM_TYPE_H",
            "SCHM_DET_TYPE_H",
            "SCHM_PDUR_TYPE_H",
            "SCHM_LSDUR_TYPE_H",
            "Rte_Instance",
            "Rte_IsInfrastructureError",
            "Rte_HasOverlayedError",
            "Rte_ApplicationError",
        ]
        .into_iter()
        .map(str::to_owned),
    );
    for component in &plan.components {
        let scope = short_name(&component.component);
        for prefix in ["Rte_CDS", "Rte_Instance", "Rte_Inst"] {
            names.insert(format!("{prefix}_{scope}"));
        }
        names.insert(format!("RTE_{scope}_TYPE_H"));
        for runnable in &component.runnables {
            names.insert(format!("RTE_RUNNABLE_{}", short_name(&runnable.path)));
        }
        for port in &component.data_ports {
            names.insert(format!("Rte_InitValue_{}_{}", port.name, port.element_name));
        }
    }
    names.extend(
        [
            "ComM_UserModeType",
            "ComM_UserModeConfigType",
            "comm_user_modes",
            "comm_channel_config",
            "bswm_comm_channels",
            "bus_channels",
            "Ecu_HostBusSM_ChannelConfigType",
            "ComM_ChannelConfigType",
        ]
        .into_iter()
        .map(str::to_owned),
    );
    for user in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| schedule::definition_is(graph, *index, "ComMUser"))
    {
        names.insert(comm_service::callback_name(&graph.elements[user].object));
        if let Some(handle) = schedule::value(graph, user, "ComMUserIdentifier", false)
            .and_then(|value| value.parse().ok())
        {
            names.insert(comm_service::channels_name(handle));
        }
    }
    names.extend(
        "E2E_GetVersionInfo E2E_SMCheckInit E2E_SMCheck E2E_CheckSequence"
            .split_whitespace()
            .map(str::to_owned),
    );
    for profile in ["P01", "P02", "P05"] {
        for service in [
            "ProtectInit",
            "Protect",
            "CheckInit",
            "Check",
            "MapStatusToSM",
        ] {
            names.insert(format!("E2E_{profile}{service}"));
        }
    }
    names.extend("COM_EXTENDED COM_RETRY_FAILED_TRANSMIT_REQUESTS COM_P01 COM_P02 COM_P05 COM_E2E_ERROR COM_E2E_OK COM_E2E_REPEATED COM_E2E_WRONG_SEQUENCE Com_ProfileType Com_CheckType Com_ProtectionType Com_PolicyType Com_TransferType Com_RxCalloutType Com_TxCalloutType Rte_COMCbkTAck Ecu_ComTxAcknowledged com_policies com_transfers".split_whitespace().map(str::to_owned));
    let mut hooks = BTreeSet::new();
    for pdu in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| schedule::definition_is(graph, *index, "ComIPdu"))
    {
        if let Some(hook) = schedule::value(graph, pdu, "ComIPduCallout", false)
            && !hook.starts_with("E2E_")
            && hooks.insert(hook)
            && !names.insert(hook.to_owned())
        {
            return Err(fail(graph, pdu, "CONTRACT_NAME_COLLISION"));
        }
    }
    Ok((filenames, names))
}

fn register_plan_and_component_symbols(
    graph: &Graph,
    plan: &CompositionContract,
    filenames: &mut BTreeSet<String>,
    names: &mut BTreeSet<String>,
) -> Result<(), Vec<PlanDiagnostic>> {
    for datatype in plan.types.iter().filter(|datatype| {
        datatype.array_length.is_some() || datatype.symbol != datatype.native_type
    }) {
        // Validated against the selected record width by DemContract.
        if datatype.symbol == "Dem_MaxDataValueType" && super::super::dem::configured(graph) {
            continue;
        }
        if c_name(&datatype.symbol) != datatype.symbol
            || contracts::reserved_identifier(&datatype.symbol)
            || runtime_namespace(&datatype.symbol)
            || !names.insert(datatype.symbol.clone())
        {
            return Err(fail(
                graph,
                graph.index(&datatype.path)?,
                "CONTRACT_NAME_COLLISION",
            ));
        }
    }
    let mut mode_groups = BTreeSet::new();
    for machine in &plan.mode_machines {
        if !mode_binding::fixed_dcm(machine) {
            for name in [
                &machine.switch_symbol,
                &machine.mode_symbol,
                &machine.variable,
            ] {
                if !names.insert(name.clone()) {
                    return Err(fail(
                        graph,
                        graph.index(&machine.publisher.port)?,
                        "CONTRACT_NAME_COLLISION",
                    ));
                }
            }
            if mode_groups.insert(&machine.group) {
                for name in std::iter::once(machine.native_type()).chain(
                    machine
                        .values
                        .iter()
                        .map(|(mode, _)| format!("RTE_MODE_{}_{mode}", short_name(&machine.group))),
                ) {
                    if !names.insert(name) {
                        return Err(fail(
                            graph,
                            graph.index(&machine.group)?,
                            "CONTRACT_NAME_COLLISION",
                        ));
                    }
                }
            }
        }
    }
    let mut errors = BTreeMap::new();
    for operation in plan
        .components
        .iter()
        .flat_map(|component| &component.operations)
    {
        for (symbol, code) in &operation.application_errors {
            if errors
                .insert(symbol, *code)
                .is_some_and(|previous| previous != *code)
            {
                return Err(fail(
                    graph,
                    graph.index(&operation.operation)?,
                    "CONTRACT_NAME_COLLISION",
                ));
            }
        }
    }
    for error in errors.into_keys() {
        if !names.insert(error.clone()) {
            return Err(fail(
                graph,
                graph.index(&plan.composition)?,
                "CONTRACT_NAME_COLLISION",
            ));
        }
    }
    for data in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| {
            graph.text(*index, "DEFINITION-REF")
                == Some("/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData")
        })
    {
        for alias in dcm_data_type_names(&graph.elements[data].object) {
            if !plan.array_types.values().any(|native| native == &alias) && !names.insert(alias) {
                return Err(fail(graph, data, "CONTRACT_NAME_COLLISION"));
            }
        }
    }
    for component in &plan.components {
        let index = graph.index(&component.component)?;
        let type_name = component
            .header
            .trim_start_matches("include/Rte_")
            .trim_end_matches(".h");
        let guard = format!("RTE_{}_H", type_name.to_uppercase());
        let first = component.instance_id.is_none_or(|id| id == 0);
        if component.instance_id.is_some()
            && !names.insert(format!("Rte_Instance_{}", component.storage_scope()))
        {
            return Err(fail(graph, index, "CONTRACT_NAME_COLLISION"));
        }
        let diagnostic_service = matches!(type_name, "Dem" | "FiM")
            && !component.runnables.is_empty()
            && component.runnables.iter().all(|r| {
                r.bsw_target.as_ref().is_some_and(|t| {
                    t.entry
                        .starts_with(&format!("/AUTOSAR_{type_name}/BswModuleEntrys/"))
                })
            });
        let iohwab_service =
            type_name == "IoHwAb" && graph.elements[index].tag == "SERVICE-SW-COMPONENT-TYPE";
        if first
            && (contracts::reserved_identifier(type_name)
                || (reserved_memory_scope(type_name) && !diagnostic_service && !iohwab_service)
                || !filenames.insert(component.header.to_uppercase())
                || !filenames.insert(format!("INCLUDE/RTE_{}_TYPE.H", type_name.to_uppercase()))
                || (!diagnostic_service
                    && !iohwab_service
                    && !filenames.insert(format!("INCLUDE/{}_MEMMAP.H", type_name.to_uppercase())))
                || !names.insert(guard.clone()))
        {
            return Err(fail(graph, index, "CONTRACT_NAME_COLLISION"));
        }
        let mut aliases = BTreeSet::new();
        for port in &component.data_ports {
            if !aliases.insert(port.api_symbol.clone())
                || !names.insert(data_symbol(component, port))
            {
                return Err(fail(graph, index, "SYMBOL_NORMALIZATION_COLLISION"));
            }
        }
        for operation in component
            .operations
            .iter()
            .filter(|operation| operation.read)
        {
            if !aliases.insert(operation.api_symbol.clone())
                || !names.insert(operation.implementation_symbol.clone())
            {
                return Err(fail(graph, index, "SYMBOL_NORMALIZATION_COLLISION"));
            }
        }
        if !first {
            continue;
        }
        let mut mode_symbols = BTreeSet::new();
        for api in plan
            .mode_machines
            .iter()
            .flat_map(|machine| &machine.apis)
            .filter(|api| {
                component
                    .mode_ports
                    .iter()
                    .any(|port| port.port == api.port)
            })
        {
            if mode_symbols.insert(&api.symbol)
                && (!aliases.insert(api.alias.clone()) || !names.insert(api.symbol.clone()))
            {
                return Err(fail(
                    graph,
                    graph.index(&api.port)?,
                    "SYMBOL_NORMALIZATION_COLLISION",
                ));
            }
        }
        for runnable in &component.runnables {
            if runnable.bsw_target.is_some() {
                continue;
            }
            if contracts::reserved_identifier(&runnable.symbol)
                || runtime_namespace(&runnable.symbol)
                || !names.insert(runnable.symbol.clone())
            {
                return Err(fail(
                    graph,
                    graph.index(&runnable.path)?,
                    "SYMBOL_PRODUCER_DUPLICATE",
                ));
            }
        }
    }
    Ok(())
}

fn check_component_aliases_and_parameters(
    graph: &Graph,
    plan: &CompositionContract,
    names: &BTreeSet<String>,
) -> Result<(), Vec<PlanDiagnostic>> {
    // RTE wrappers include every component header and call other components.
    // Check parameters only after registering the complete producer namespace.
    for component in &plan.components {
        let index = graph.index(&component.component)?;
        let aliases = component
            .data_ports
            .iter()
            .map(|port| port.api_symbol.clone())
            .chain(
                component
                    .operations
                    .iter()
                    .filter(|operation| operation.read)
                    .map(|operation| operation.api_symbol.clone()),
            )
            .chain(
                plan.mode_machines
                    .iter()
                    .flat_map(|machine| &machine.apis)
                    .filter(|api| {
                        component
                            .mode_ports
                            .iter()
                            .any(|port| port.port == api.port)
                    })
                    .map(|api| api.alias.clone()),
            )
            .collect::<BTreeSet<_>>();
        if aliases.iter().any(|alias| names.contains(alias)) {
            return Err(fail(graph, index, "CONTRACT_NAME_COLLISION"));
        }
        let mut local_names = names.clone();
        local_names.extend(aliases);
        for operation in &component.operations {
            let mut arguments = BTreeSet::new();
            if component.instance_id.is_some() {
                arguments.insert("self".into());
            }
            if operation
                .server_arguments(component)
                .iter()
                .any(|argument| {
                    contracts::reserved_identifier(&argument.name)
                        || argument.name.starts_with("rte_server_")
                        || local_names.contains(&argument.name)
                        || !arguments.insert(argument.name.clone())
                })
            {
                return Err(fail(
                    graph,
                    graph.index(&operation.operation)?,
                    "CONTRACT_NAME_COLLISION",
                ));
            }
        }
    }
    Ok(())
}

pub(super) fn check_names(
    graph: &Graph,
    plan: &CompositionContract,
) -> Result<BTreeSet<String>, Vec<PlanDiagnostic>> {
    let (mut filenames, mut names) = seed_reserved_namespace(graph, plan)?;
    register_plan_and_component_symbols(graph, plan, &mut filenames, &mut names)?;
    check_component_aliases_and_parameters(graph, plan, &names)?;
    Ok(names)
}

pub(in crate::integration) fn symbols(plan: &CompositionContract) -> Vec<SymbolContract> {
    let mut symbols = mode_binding::symbols(plan);
    for component in &plan.components {
        for port in &component.data_ports {
            symbols.push(SymbolContract {
                symbol: data_symbol(component, port),
                return_type: "Std_ReturnType".into(),
                arguments: vec![ContractArgument {
                    name: "data".into(),
                    native_type: port.parameter_type(),
                    direction: if port.read { "OUT" } else { "IN" }.into(),
                }],
                declaration_owner: component.header.clone(),
                definition_owner: "src/Rte.c".into(),
                consumers: component
                    .data_accesses
                    .iter()
                    .filter(|access| access.endpoint.port == port.path)
                    .map(|access| access.runnable.clone())
                    .collect(),
            });
        }
        for operation in component
            .operations
            .iter()
            .filter(|operation| operation.read)
        {
            symbols.push(SymbolContract {
                symbol: operation.implementation_symbol.clone(),
                return_type: "Std_ReturnType".into(),
                arguments: operation.arguments.clone(),
                declaration_owner: component.header.clone(),
                definition_owner: "src/Rte.c".into(),
                consumers: operation.callers.clone(),
            });
        }
        for runnable in &component.runnables {
            if runnable.bsw_target.is_some() {
                continue;
            }
            if component.instance_id.is_some_and(|id| id != 0) {
                continue;
            }
            let operation = component.operations.iter().find(|operation| {
                operation.runnable == runnable.path && (!operation.read || runnable.event.is_none())
            });
            symbols.push(SymbolContract {
                symbol: runnable.symbol.clone(),
                return_type: if runnable.event.is_none()
                    || operation.is_some_and(|operation| !operation.application_errors.is_empty())
                {
                    "Std_ReturnType"
                } else {
                    "void"
                }
                .into(),
                arguments: component
                    .instance_id
                    .map(|_| ContractArgument {
                        name: "self".into(),
                        native_type: "Rte_Instance".into(),
                        direction: "IN".into(),
                    })
                    .into_iter()
                    .chain(
                        operation
                            .map(|op| op.server_arguments(component))
                            .unwrap_or_default(),
                    )
                    .collect(),
                declaration_owner: component.header.clone(),
                definition_owner: if runnable.event.is_none() {
                    "src/Rte.c".into()
                } else if short_name(&component.component) == "IoHwAb"
                    && runnable.symbol == "IoHwAb_MainFunction"
                {
                    "src/IoHwAb_PBcfg.c".into()
                } else {
                    format!("application/{}.c", c_name(short_name(&component.component)))
                },
                consumers: if runnable.event.is_none() {
                    vec!["runtime/bsw/diag/Dcm/src/Dcm.c".into()]
                } else if let Some(operation) = operation {
                    plan.connections
                        .iter()
                        .filter(|connection| {
                            // One server symbol owns calls to every prototype of its type.
                            component.operations.iter().any(|server| {
                                !server.read
                                    && server.runnable == operation.runnable
                                    && connection.provider.port == server.port
                                    && connection.provider.member == server.operation
                            })
                        })
                        .map(|connection| connection.requester.port.clone())
                        .collect()
                } else {
                    runnable
                        .event
                        .iter()
                        .chain(&runnable.additional_events)
                        .cloned()
                        .collect()
                },
            });
        }
    }
    symbols
}
