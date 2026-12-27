/** @file Diagnostic validation and recovery over the real Dcm, Dem and NvM modules. */
#include "ComM_Dcm.h"
#include "Dcm.h"
#include "Dcm_Externals.h"
#include "BswM_Dcm.h"
#include "Dcm_ComM.h"
#include "Dem_Cfg.h"
#include "Dem_Dcm.h"
#include "Det.h"
#include "Fee.h"
#include "MemIf.h"
#include "NvM_Cfg.h"
#include "PduR_Dcm.h"
#include "SchM_Dcm.h"
#include "SchM_Dem.h"
#include "SchM_NvM.h"
#include "unity.h"

enum
{
    PRIMARY_SLOT   = 10u,
    REDUNDANT_SLOT = 11u,
    EVENT_ID       = 4u,
    CONDITION_ID   = 6u,
    DTC            = 0x123456u,
    RX_ID          = 8u,
    NETWORK        = 1u,
    DCM_CAPACITY   = 16u
};

static const uint8 defaults[DEM_IMAGE_SIZE] = {0x12u, 0x34u};
static uint8       transfer[DEM_IMAGE_SIZE + 1u];

uint8                Dem_NvRam[DEM_IMAGE_SIZE];
uint8 *const         NvM_TransferBuffer          = transfer;
const NvM_BlockType  NvM_Blocks[NVM_BLOCK_COUNT] = {{
    .id                       = DEM_NVM_BLOCK_ID,
    .slot_a                   = PRIMARY_SLOT,
    .slot_b                   = REDUNDANT_SLOT,
    .length                   = DEM_IMAGE_SIZE,
    .crc_bytes                = 1u,
    .device_index             = 0u,
    .management               = NVM_BLOCK_REDUNDANT,
    .nv_block_num             = 2u,
    .rom_block_num            = 1u,
    .priority                 = 1u,
    .max_read_retries         = 0u,
    .max_write_retries        = 0u,
    .write_prot               = FALSE,
    .write_once               = FALSE,
    .select_read_all          = TRUE,
    .select_write_all         = TRUE,
    .select_first_init_all    = FALSE,
    .use_set_ram_block_status = FALSE,
    .auto_validation          = FALSE,
    .ram                      = Dem_NvRam,
    .rom                      = defaults,
    .single_callback          = NULL_PTR,
    .init_callback            = NULL_PTR,
}};
const NvM_ConfigType NvM_Config                  = {
    .blocks                 = NvM_Blocks,
    .block_count            = NVM_BLOCK_COUNT,
    .transfer_buffer        = transfer,
    .dataset_selection_bits = 1u,
    .polling_mode           = TRUE,
    .job_prioritization     = FALSE,
    .multi_callback         = NULL_PTR,
    .dem                    = {NULL_PTR, 0u, 0u, 0u, 0u},
};
static uint8 monitor_count;

static Std_ReturnType
monitor_changed(void)
{
    ++monitor_count;
    return E_OK;
}

static uint8                     init_count;
static Dem_InitMonitorReasonType last_reason;

static Std_ReturnType
initialize_monitor(Dem_InitMonitorReasonType reason)
{
    ++init_count;
    last_reason = reason;
    return E_OK;
}

const Dem_EventConfigType     Dem_Events[DEM_EVENT_COUNT]                        = {{
    .dtc              = DTC,
    .id               = EVENT_ID,
    .condition_count  = 1u,
    .passed_threshold = -3,
    .failed_threshold = 3,
    .increment        = 2u,
    .decrement        = 3u,
    .confirmation     = 1u,
    .init_monitor     = initialize_monitor,
    .monitor_changed  = monitor_changed,
    .policy           = DEM_DURING_SHUTDOWN,
}};
const uint8                   Dem_Cycles[DEM_CYCLE_COUNT]                        = {0u};
const Dem_ConditionConfigType Dem_Conditions[DEM_CONDITION_CAPACITY]             = {{CONDITION_ID, TRUE}};
const uint16                  Dem_EventConditionRefs[DEM_CONDITION_REF_CAPACITY] = {0u};

static struct
{
    boolean             held;
    uint8               reports;
    uint8               runtime_reports;
    uint16              module;
    uint8               service;
    uint8               error;
    uint16              slot;
    MemIf_JobResultType fee_result;
    Std_ReturnType      commit_result;
    uint8               commits;
} observed;

static Dcm_ProgConditionsType  mailbox;
static uint8                   mode_seen;
static uint8                   reset_seen;
static boolean                 store_failure;
static Std_ReturnType          confirmation = E_OK;
static const Dcm_SubAccessType rules[]      = {
    {0x10u, 1u, {0u, 0u}},
    {0x10u, 2u, {0u, 0u}},
    {0x10u, 3u, {0u, 0u}},
    {0x11u, 1u, {0u, 0u}},
    {0x11u, 3u, {0u, 0u}},
    {0x28u, 0u, {0u, 0u}},
    {0x28u, 1u, {0u, 0u}},
    {0x28u, 2u, {0u, 0u}},
    {0x28u, 3u, {0u, 0u}}};
static const Dcm_ControlConfigType control_config = {
    rules,
    9u,
    4u,
    6u,
    21u,
    241u,
    0x8005u,
    &SchM_Switch_Dcm_DcmCommunicationControl,
    &BswM_Dcm_CommunicationMode_CurrentState,
    &SchM_Switch_Dcm_DcmEcuReset,
    &Dcm_SetProgConditions,
    &Dcm_GetProgConditions};

Std_ReturnType
Dcm_SetProgConditions(Dcm_OpStatusType OpStatus, const Dcm_ProgConditionsType *ProgConditions)
{
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_EQUAL_UINT(DCM_INITIAL, OpStatus);
    if (store_failure)
    {
        return E_NOT_OK;
    }
    mailbox = *ProgConditions;
    return E_OK;
}

Dcm_EcuStartModeType
Dcm_GetProgConditions(Dcm_ProgConditionsType *ProgConditions)
{
    TEST_ASSERT_FALSE(observed.held);
    *ProgConditions = mailbox;
    return mailbox.Sid == 0u ? DCM_COLD_START : DCM_WARM_START;
}

Std_ReturnType
SchM_Switch_Dcm_DcmEcuReset(Rte_ModeType_DcmEcuReset mode)
{
    TEST_ASSERT_FALSE(observed.held);
    reset_seen = mode;
    return SCHM_E_OK;
}

Std_ReturnType
SchM_Switch_Dcm_DcmCommunicationControl(Rte_ModeType_DcmCommunicationControl mode)
{
    TEST_ASSERT_FALSE(observed.held);
    mode_seen = mode;
    return SCHM_E_OK;
}

void
BswM_Dcm_CommunicationMode_CurrentState(NetworkHandleType Network, Dcm_CommunicationModeType RequestedMode)
{
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_EQUAL_UINT(NETWORK, Network);
    TEST_ASSERT_EQUAL_UINT(mode_seen, RequestedMode);
}

static uint8         environment;
static boolean       read_failed;
static boolean       probe_capture;
static boolean       serving;
static uint8         response[DCM_CAPACITY];
static PduLengthType received;

static Std_ReturnType
read_environment(uint8 *data)
{
    TEST_ASSERT_FALSE(observed.held);
    if (probe_capture)
    {
        uint8  value = 77u;
        uint16 size  = 1u;
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_GetEventFreezeFrameDataEx(EVENT_ID, 3u, 0x1234u, &value, &size));
        TEST_ASSERT_EQUAL_UINT(77u, value);
        TEST_ASSERT_EQUAL_UINT(1u, size);
        probe_capture = FALSE;
    }
    data[0] = environment;
    return read_failed ? E_NOT_OK : E_OK;
}

static const uint8          numbers[]                    = {3u, 7u};
static const Dem_DidType    dids[]                       = {{0x1234u, 1u, read_environment}};
const Dem_HistoryConfigType Dem_History[DEM_EVENT_COUNT] = {{0u, 5u, 2u, 2u, 1u, numbers, dids, TRUE, TRUE}};

static void
enter_area(void)
{
    TEST_ASSERT_FALSE(observed.held);
    observed.held = TRUE;
}

static void
exit_area(void)
{
    TEST_ASSERT_TRUE(observed.held);
    observed.held = FALSE;
}

void
SchM_Enter_NvM_NVM_STATE(void)
{
    enter_area();
}
void
SchM_Exit_NvM_NVM_STATE(void)
{
    exit_area();
}
void
SchM_Enter_Dem_DEM_STATE(void)
{
    enter_area();
}
void
SchM_Exit_Dem_DEM_STATE(void)
{
    exit_area();
}
void
SchM_Enter_Dcm_DCM_STATE(void)
{
    enter_area();
}
void
SchM_Exit_Dcm_DCM_STATE(void)
{
    exit_area();
}

/* Production DET halts on development errors. Observe reports at the module boundary. */
Std_ReturnType
Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    ++observed.reports;
    observed.module  = module;
    observed.service = service;
    observed.error   = error;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_EQUAL_UINT(54u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    TEST_ASSERT_EQUAL_UINT(0x04u, service);
    TEST_ASSERT_EQUAL_UINT(0x21u, error);
    ++observed.runtime_reports;
    return E_OK;
}

Std_ReturnType
Fee_Read(uint16 slot, uint16 offset, uint8 *buffer, uint16 count)
{
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_EQUAL_UINT(0u, offset);
    TEST_ASSERT_EQUAL_UINT(sizeof(transfer), count);
    /* Both copies have an invalid CRC. */
    TEST_ASSERT_EQUAL_PTR(transfer, buffer);
    buffer[0]     = 0u;
    buffer[1]     = 0u;
    buffer[2]     = 0u;
    observed.slot = slot;
    return E_OK;
}

Std_ReturnType
Fee_Write(uint16 slot, const uint8 *buffer)
{
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_EQUAL_PTR(transfer, buffer);
    observed.slot = slot;
    return E_OK;
}

MemIf_JobResultType
Fee_GetJobResult(void)
{
    TEST_ASSERT_FALSE(observed.held);
    return observed.fee_result;
}

static const MemIf_DeviceConfigType diag_memif_devices[] = {{
    0u,
    Fee_Read,
    Fee_Write,
    NULL_PTR,
    NULL_PTR,
    Fee_GetJobResult,
    NULL_PTR,
    NULL_PTR,
}};

#define MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"
const MEMIF_SEC_CONFIG_DATA MemIf_ConfigType MemIf_Config = {diag_memif_devices, 1u, TRUE};
#define MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"

Std_ReturnType
Dem_CommitNvStore(void)
{
    TEST_ASSERT_FALSE(observed.held);
    ++observed.commits;
    return observed.commit_result;
}

void
ComM_DCM_ActiveDiagnostic(NetworkHandleType channel)
{
    TEST_ASSERT_TRUE(serving);
    TEST_ASSERT_EQUAL_UINT(NETWORK, channel);
    TEST_ASSERT_FALSE(observed.held);
}

void
ComM_DCM_InactiveDiagnostic(NetworkHandleType channel)
{
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_EQUAL_UINT(NETWORK, channel);
}

Std_ReturnType
PduR_DcmTransmit(PduIdType id, const PduInfoType *info)
{
    (void)id;
    TEST_ASSERT_TRUE(serving);
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_TRUE(info->SduLength <= sizeof(response));
    received             = info->SduLength;
    PduInfoType   output = {.SduDataPtr = response, .SduLength = received};
    PduLengthType remaining;
    TEST_ASSERT_EQUAL_UINT(BUFREQ_OK, Dcm_CopyTxData(0u, &output, NULL_PTR, &remaining));
    TEST_ASSERT_EQUAL_UINT(0u, remaining);
    Dcm_TpTxConfirmation(0u, confirmation);
    return E_OK;
}

Std_ReturnType
SchM_Switch_Dcm_DcmDiagnosticSessionControl(Rte_ModeType_DcmDiagnosticSessionControl mode)
{
    TEST_ASSERT_FALSE(observed.held);
    if (serving && (mode == RTE_MODE_DcmDiagnosticSessionControl_DCM_EXTENDED_DIAGNOSTIC_SESSION))
    {
        return SCHM_E_OK;
    }
    TEST_ASSERT_EQUAL_UINT(RTE_MODE_DcmDiagnosticSessionControl_DCM_DEFAULT_SESSION, mode);
    return SCHM_E_OK;
}

static void
authentication_mode(uint8 mode)
{
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_EQUAL_UINT(0u, mode);
}

void
setUp(void)
{
    observed.reports         = 0u;
    observed.runtime_reports = 0u;
    observed.slot            = 0u;
    observed.fee_result      = MEMIF_JOB_OK;
    observed.commit_result   = E_OK;
    observed.commits         = 0u;
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(observed.held);
    TEST_ASSERT_EQUAL_UINT(0u, observed.runtime_reports);
}

static void
expect_development_error(uint16 module, uint8 service, uint8 error)
{
#if (DEM_DEV_ERROR_DETECT == STD_OFF)
    if (module == DEM_MODULE_ID)
    {
        TEST_ASSERT_EQUAL_UINT(0u, observed.reports);
        return;
    }
#endif
    TEST_ASSERT_EQUAL_UINT(1u, observed.reports);
    TEST_ASSERT_EQUAL_UINT(module, observed.module);
    TEST_ASSERT_EQUAL_HEX8(service, observed.service);
    TEST_ASSERT_EQUAL_HEX8(error, observed.error);
    observed.reports = 0u;
}

static void
expect_event_status(uint8 expected)
{
    Dem_UdsStatusByteType status = 0xffu;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetEventUdsStatus(EVENT_ID, &status));
    TEST_ASSERT_EQUAL_HEX8(expected, status);
}

/* Verifies: SWS_Dem_00124, 00167, 00169, 00180, 00340, 01212, 01213, 01289 */
static void
test_SWS_Dem_00179_preinit_accepts_a_bsw_report(void)
{
    Dem_UdsStatusByteType status = 0xffu;
    Dem_NvRam[0]                 = 0u;
    Dem_NvRam[1]                 = 0u;
    Dem_PreInit();
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_ResetEventDebounceStatus(EVENT_ID, 1u));
    monitor_count = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    TEST_ASSERT_EQUAL_UINT(0u, monitor_count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_GetEventUdsStatus(EVENT_ID, &status));
    expect_development_error(DEM_MODULE_ID, 0xB6u, 0x20u);
    TEST_ASSERT_EQUAL_HEX8(0xffu, status);
    Dem_Init(NULL_PTR);
    Dem_MainFunction();
    expect_event_status(0x2fu);
    TEST_ASSERT_EQUAL_UINT(0u, monitor_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PASSED));
    TEST_ASSERT_EQUAL_UINT(1u, monitor_count);
}

/* Verifies: SWS_Dem_01286, 91035 */
/* Verifies[Dem]: SWS_BSW_00219, 00222 */
static void
test_uds_queue_limit_is_reported_outside_the_exclusive_area(void)
{
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    for (uint32 i = 0u; i < 65535u; ++i)
    {
        const Dem_EventStatusType status = ((i % 2u) == 0u) ? DEM_EVENT_STATUS_PASSED : DEM_EVENT_STATUS_FAILED;
        TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, status));
    }
    TEST_ASSERT_EQUAL_UINT(0u, observed.runtime_reports);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    TEST_ASSERT_EQUAL_UINT(1u, observed.runtime_reports);
    observed.runtime_reports = 0u;
    Dem_MainFunction();
    expect_event_status(0x2eu);
}

/* Verifies: SWS_Dem_00438, 01318, 01326 */
static void
test_restart_before_init_runs_on_first_main(void)
{
    Dem_PreInit();
    init_count = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_RestartOperationCycle(0u));
    Dem_Init(NULL_PTR);
    expect_event_status(0x2fu);
    TEST_ASSERT_EQUAL_UINT(0u, init_count);
    Dem_MainFunction();
    expect_event_status(0x6du);
    TEST_ASSERT_EQUAL_UINT(1u, init_count);
    TEST_ASSERT_EQUAL_UINT(2u, last_reason);
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, init_count);
}

/* Verifies: SWS_Dem_00368 */
/* Verifies[Dem]: SWS_BSW_00037 */
static void
test_SWS_Dem_00182_shutdown_stops_reporting_until_reinitialized(void)
{
    Dem_NvRam[0] = 0u;
    Dem_NvRam[1] = 0u;
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    expect_event_status(0x50u);
    Dem_Shutdown();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, observed.reports);
    uint8 status = 0xA5u;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_GetEventUdsStatus(EVENT_ID, &status));
    expect_development_error(DEM_MODULE_ID, 0xB6u, 0x20u);
    TEST_ASSERT_EQUAL_HEX8(0xA5u, status);
    Dem_Init(NULL_PTR);
    expect_event_status(0x50u);
}

/* Verifies: SWS_Dem_00413–00417, 00419, 00420, 00421, 01276 */
static void
test_SWS_Dem_00418_counter_qualifies_at_both_configured_limits(void)
{
    Dem_NvRam[0] = 0u;
    Dem_NvRam[1] = 0u;
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    expect_event_status(0x50u);

    /* +2, -1 and then -4 saturated to -3. Only the last report completes the test. */
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREPASSED));
    expect_event_status(0x50u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREPASSED));
    Dem_MainFunction();
    expect_event_status(0x00u);

    /* From -3, three increments reach +3. Starting at -4 would leave TestFailed clear. */
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    Dem_MainFunction();
    expect_event_status(0x00u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    Dem_MainFunction();
    expect_event_status(0x2fu);

    /* Overshoot +3, then check that two decrements from the saturated value reach -3. */
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREPASSED));
    Dem_MainFunction();
    expect_event_status(0x2fu);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREPASSED));
    Dem_MainFunction();
    expect_event_status(0x2eu);
}

static void
nvm_rejects_requests_before_init(void)
{
    NvM_RequestResultType result = NVM_REQ_PENDING;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_GetErrorStatus(DEM_NVM_BLOCK_ID, &result));
    expect_development_error(NVM_MODULE_ID, 0x04u, 0x14u);
    TEST_ASSERT_EQUAL_UINT(NVM_REQ_PENDING, result);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_ReadBlock(DEM_NVM_BLOCK_ID, NULL_PTR));
    expect_development_error(NVM_MODULE_ID, 0x06u, 0x14u);
    NvM_ReadAll();
    expect_development_error(NVM_MODULE_ID, 0x0Cu, 0x14u);
}

static void
nvm_preserves_pending_read_and_restores_defaults_after_both_crc_failures(void)
{
    uint8                 readback[DEM_IMAGE_SIZE] = {0u};
    NvM_RequestResultType result                   = NVM_REQ_OK;
    NvM_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_GetErrorStatus(DEM_NVM_BLOCK_ID, NULL_PTR));
    expect_development_error(NVM_MODULE_ID, 0x04u, 0x0Eu);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_WriteBlock(9u, NULL_PTR));
    expect_development_error(NVM_MODULE_ID, 0x07u, 0x0Au);

    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(DEM_NVM_BLOCK_ID, readback));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_WriteBlock(DEM_NVM_BLOCK_ID, NULL_PTR));
    expect_development_error(NVM_MODULE_ID, 0x07u, 0x15u);
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(PRIMARY_SLOT, observed.slot);
    observed.fee_result = MEMIF_JOB_PENDING;
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_GetErrorStatus(DEM_NVM_BLOCK_ID, &result));
    TEST_ASSERT_EQUAL_UINT(NVM_REQ_PENDING, result);

    observed.fee_result = MEMIF_JOB_OK;
    NvM_MainFunction();
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(REDUNDANT_SLOT, observed.slot);
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_GetErrorStatus(DEM_NVM_BLOCK_ID, &result));
    TEST_ASSERT_EQUAL_UINT(NVM_REQ_RESTORED_DEFAULTS, result);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(defaults, readback, sizeof(readback));
}

/* Verifies: SWS_Dem_00364 */
static void
dem_rejects_invalid_calls_and_preserves_the_event_status(void)
{
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, observed.reports);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_ResetEventDebounceStatus(EVENT_ID, 1u));
    expect_development_error(DEM_MODULE_ID, 0x09u, 0x20u);
    Dem_UdsStatusByteType status = 0xffu;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_GetEventUdsStatus(EVENT_ID, &status));
    expect_development_error(DEM_MODULE_ID, 0xB6u, 0x20u);
    TEST_ASSERT_EQUAL_HEX8(0xffu, status);
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_GetEventUdsStatus(EVENT_ID, NULL_PTR));
    expect_development_error(DEM_MODULE_ID, 0xB6u, 0x11u);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_SetEventStatus(0u, DEM_EVENT_STATUS_FAILED));
    expect_development_error(DEM_MODULE_ID, 0x04u, 0x12u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEnableCondition(CONDITION_ID, FALSE));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetEventUdsStatus(EVENT_ID, &status));
    TEST_ASSERT_BITS_LOW(DEM_UDS_STATUS_TF, status);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEnableCondition(CONDITION_ID, TRUE));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetEventUdsStatus(EVENT_ID, &status));
    TEST_ASSERT_BITS_HIGH(DEM_UDS_STATUS_TF, status);
    TEST_ASSERT_EQUAL_UINT(0u, observed.reports);
}

static void
select_dtc(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SelectDTC(DEM_CLIENT_ID, DTC, DEM_DTC_FORMAT_UDS, DEM_DTC_ORIGIN_PRIMARY_MEMORY));
}

/* Verifies: SWS_Dem_00171, 00172, 01177 */
/* Verifies: SWS_Dem_00059, 00212, 00231, 00665, 01168, 01181, 01182, 01342, 91016 */
/* Verifies: SWS_Dem_01253, 01254, 01256–01262, 01296, 01299, 01305, 01306, 91020, 91023 */
static void
test_selection_is_replaced_even_when_the_new_dtc_is_unknown(void)
{
    Std_ReturnType (*select_code)(uint8, uint32, Dem_DTCFormatType, Dem_DTCOriginType) = Dem_SelectDTC;
    Std_ReturnType (*selection)(uint8)                                                 = Dem_GetDTCSelectionResult;
    Std_ReturnType (*check_clear)(uint8)     = Dem_GetDTCSelectionResultForClearDTC;
    Std_ReturnType (*status)(uint8, uint8 *) = Dem_GetStatusOfDTC;
    Std_ReturnType (*clear)(uint8)           = Dem_ClearDTC;
    uint8 byte                               = 0xa5u;
    NvM_Init(NULL_PTR);
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(1u, Dem_GetTranslationType(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetDTCSeverityAvailabilityMask(0u, &byte));
    TEST_ASSERT_EQUAL_UINT(0u, byte);
    byte = 0xa5u;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_GetDTCStatusAvailabilityMask(0u, &byte, 99u));
    expect_development_error(54u, 0x16u, 0x12u);
    TEST_ASSERT_EQUAL_UINT(DEM_WRONG_DTC, selection(0u));
    expect_development_error(54u, 0xb8u, 0x40u);
    select_dtc();
    TEST_ASSERT_EQUAL_UINT(E_OK, selection(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, select_code(0u, 42u, 1u, 1u));
    TEST_ASSERT_EQUAL_UINT(DEM_WRONG_DTC, check_clear(0u));
    TEST_ASSERT_EQUAL_UINT(DEM_WRONG_DTC, clear(0u));
    TEST_ASSERT_EQUAL_UINT(DEM_WRONG_DTC, status(0u, &byte));
    TEST_ASSERT_EQUAL_HEX8(0xa5u, byte);
    TEST_ASSERT_EQUAL_UINT(E_OK, select_code(0u, DTC, 1u, 99u));
    TEST_ASSERT_EQUAL_UINT(DEM_WRONG_DTCORIGIN, selection(0u));
    TEST_ASSERT_EQUAL_UINT(DEM_WRONG_DTCORIGIN, clear(0u));
    TEST_ASSERT_EQUAL_UINT(DEM_WRONG_DTCORIGIN, status(0u, &byte));
    TEST_ASSERT_EQUAL_UINT(E_OK, select_code(0u, DEM_DTC_GROUP_ALL_DTCS, 1u, 1u));
    TEST_ASSERT_EQUAL_UINT(DEM_WRONG_DTC, status(0u, &byte));
    TEST_ASSERT_EQUAL_HEX8(0xa5u, byte);
    select_dtc();
    TEST_ASSERT_EQUAL_UINT(E_OK, check_clear(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, status(0u, &byte));
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, clear(0u));
    TEST_ASSERT_EQUAL_UINT(DEM_BUSY, selection(0u));
    TEST_ASSERT_EQUAL_UINT(DEM_BUSY, status(0u, &byte));
    TEST_ASSERT_EQUAL_UINT(DEM_BUSY, select_code(0u, 42u, 1u, 1u));
    Dem_Shutdown();
    Dem_Init(NULL_PTR);
    expect_event_status(0x50u);
}

/* Verifies: SWS_Dem_00343, 00344, 00679–00682, 01046, 00447, 00449, 00450, 00655, 00678 */
static void
test_reenable_is_coalesced_with_restart_or_clear(void)
{
    sint8 count = 0;
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    init_count = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEnableCondition(CONDITION_ID, FALSE));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEnableCondition(CONDITION_ID, TRUE));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, init_count);
    TEST_ASSERT_EQUAL_UINT(3u, last_reason);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_DisableDTCSetting(0u));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PASSED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_EnableDTCSetting(0u));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(2u, init_count);
    TEST_ASSERT_EQUAL_UINT(3u, last_reason);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetFaultDetectionCounter(EVENT_ID, &count));
    TEST_ASSERT_EQUAL_INT8(84, count);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_RestartOperationCycle(0u));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(3u, init_count);
    TEST_ASSERT_EQUAL_UINT(2u, last_reason);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetFaultDetectionCounter(EVENT_ID, &count));
    TEST_ASSERT_EQUAL_INT8(0, count);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_RestartOperationCycle(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    select_dtc();
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, Dem_ClearDTC(0u));
    Dem_Shutdown();
    TEST_ASSERT_EQUAL_UINT(4u, init_count);
    TEST_ASSERT_EQUAL_UINT(1u, last_reason);
    Dem_Init(NULL_PTR);
    expect_event_status(0x50u);
}

/* Verifies: SWS_Dem_01198, 01203, 01337 */
/* Verifies: SWS_Dem_00397, 00398, 00559, 00651, 00652, 00785 */
static void
test_primary_memory_counts_only_confirmed_dtcs(void)
{
    Std_ReturnType (*entries)(uint8, Dem_DTCOriginType, uint8 *)    = Dem_GetNumberOfEventMemoryEntries;
    Std_ReturnType (*overflow)(uint8, Dem_DTCOriginType, boolean *) = Dem_GetEventMemoryOverflow;
    boolean full                                                    = TRUE;
    uint8   count                                                   = 0xa5u;
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, entries(0u, 2u, &count));
    expect_development_error(54u, 0x35u, 0x12u);
    TEST_ASSERT_EQUAL_UINT(0xa5u, count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, overflow(0u, 1u, NULL_PTR));
    expect_development_error(54u, 0x32u, 0x11u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, entries(0u, 1u, &count));
    TEST_ASSERT_EQUAL_UINT(1u, count);
    TEST_ASSERT_EQUAL_UINT(E_OK, overflow(0u, 1u, &full));
    TEST_ASSERT_FALSE(full);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SelectDTC(0u, DEM_DTC_GROUP_ALL_DTCS, 1u, 1u));
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, Dem_ClearDTC(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, entries(0u, 1u, &count));
    TEST_ASSERT_EQUAL_UINT(0u, count);
    Dem_Shutdown();
}

/* Verifies: SWS_Dem_00209, 00224, 00225, 00595, 00650, 01312, 01313, 91191 */
/* Verifies: SWS_Dem_00479, 00564, 00991, 01062, 01191 */
static void
test_snapshot_filter_and_event_did_are_independent(void)
{
    Std_ReturnType (*set)(uint8, Dem_DTCFormatType)                           = Dem_SetFreezeFrameRecordFilter;
    Std_ReturnType (*count)(uint8, uint16 *)                                  = Dem_GetNumberOfFreezeFrameRecords;
    Std_ReturnType (*next)(uint8, uint32 *, uint8 *)                          = Dem_GetNextFilteredRecord;
    Std_ReturnType (*read)(Dem_EventIdType, uint8, uint16, uint8 *, uint16 *) = Dem_GetEventFreezeFrameDataEx;
    uint32 code                                                               = 42u;
    uint8  record                                                             = 11u;
    uint16 total                                                              = 99u;
    uint8  data[2]                                                            = {0xAAu, 0xBBu};
    uint16 size                                                               = 2u;
    NvM_Init(NULL_PTR);
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, next(0u, &code, &record));
    expect_development_error(54u, 0x3Au, 0x40u);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, count(0u, &total));
    expect_development_error(54u, 0x5Au, 0x40u);
    TEST_ASSERT_EQUAL_UINT(99u, total);
    TEST_ASSERT_EQUAL_UINT(E_OK, set(0u, DEM_DTC_FORMAT_UDS));
    environment = 58u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    TEST_ASSERT_EQUAL_UINT(48u, read(EVENT_ID, 3u, 0x1234u, data, &size));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, next(0u, &code, &record));
    TEST_ASSERT_EQUAL_UINT(42u, code);
    TEST_ASSERT_EQUAL_UINT(11u, record);
    TEST_ASSERT_EQUAL_UINT(E_OK, set(0u, DEM_DTC_FORMAT_UDS));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, next(0u, NULL_PTR, &record));
    expect_development_error(54u, 0x3Au, 0x11u);
    TEST_ASSERT_EQUAL_UINT(E_OK, next(0u, &code, &record));
    TEST_ASSERT_EQUAL_UINT(DTC, code);
    TEST_ASSERT_EQUAL_UINT(3u, record);
    TEST_ASSERT_EQUAL_UINT(E_OK, count(0u, &total));
    TEST_ASSERT_EQUAL_UINT(2u, total);
    TEST_ASSERT_EQUAL_UINT(E_OK, next(0u, &code, &record));
    TEST_ASSERT_EQUAL_UINT(7u, record);
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, next(0u, &code, &record));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, read(EVENT_ID, 3u, 0x1234u, NULL_PTR, &size));
    expect_development_error(54u, 0x6Eu, 0x11u);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, read(EVENT_ID, 0xffu, 0x1234u, data, &size));
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, read(EVENT_ID, 7u, 0x1235u, data, &size));
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, read(EVENT_ID, 8u, 0x1234u, data, &size));
    TEST_ASSERT_EQUAL_UINT(2u, size);
    size = 0u;
    TEST_ASSERT_EQUAL_UINT(DEM_BUFFER_TOO_SMALL, read(EVENT_ID, 7u, 0x1234u, data, &size));
    TEST_ASSERT_EQUAL_UINT(0u, size);
    TEST_ASSERT_EQUAL_UINT(0xAAu, data[0]);
    size = 2u;
    TEST_ASSERT_EQUAL_UINT(E_OK, read(EVENT_ID, 7u, 0x1234u, data, &size));
    TEST_ASSERT_EQUAL_UINT(1u, size);
    TEST_ASSERT_EQUAL_UINT(58u, data[0]);
    TEST_ASSERT_EQUAL_UINT(0xBBu, data[1]);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, set(0u, 99u));
    expect_development_error(54u, 0x3fu, 0x12u);
}

/* Verifies: SWS_Dem_00227, 00228, 00518, 01058 */
static void
test_fdc_iterator_preserves_outputs_and_filters_provisional_results(void)
{
    Std_ReturnType (*next)(uint8, uint32 *, sint8 *) = Dem_GetNextFilteredDTCAndFDC;
    uint32 code                                      = 42u;
    sint8  counter                                   = -1;
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetDTCFilter(0u, 0u, 1u, 1u, FALSE, 0u, FALSE));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, next(0u, &code, &counter));
    expect_development_error(54u, 0x3Bu, 0x40u);
    TEST_ASSERT_EQUAL_UINT(42u, code);
    TEST_ASSERT_EQUAL_INT8(-1, counter);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PREFAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetDTCFilter(0u, 0xC0u, 1u, 1u, FALSE, 0u, TRUE));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    TEST_ASSERT_EQUAL_UINT(E_OK, next(0u, &code, &counter));
    TEST_ASSERT_EQUAL_UINT(DTC, code);
    TEST_ASSERT_EQUAL_INT8(84, counter);
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, next(0u, &code, &counter));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetDTCFilter(0u, 0u, 1u, 1u, FALSE, 0u, TRUE));
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, next(0u, &code, &counter));
    TEST_ASSERT_EQUAL_INT8(84, counter);
}

/* Verifies: SWS_Dem_00057, 00649, 00653, 01066, 01067, 01252, 01263, 01266, 01300, 01363 */
static void
test_filter_request_replaces_the_previous_iterator(void)
{
    uint16 count  = 42u;
    uint32 code   = 0u;
    uint8  status = 0u;
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_GetNumberOfFilteredDTC(0u, &count));
    expect_development_error(54u, 0x17u, 0x40u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetDTCFilter(0u, 0u, 1u, 1u, FALSE, 0u, FALSE));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetNextFilteredDTC(0u, &code, &status));
    TEST_ASSERT_EQUAL_UINT(DTC, code);
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, Dem_GetNextFilteredDTC(0u, &code, &status));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_SetDTCFilter(1u, 0u, 1u, 1u, FALSE, 0u, FALSE));
    expect_development_error(54u, 0x13u, 0x10u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetDTCFilter(0u, 0u, 1u, 1u, FALSE, 0u, FALSE));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetNextFilteredDTC(0u, &code, &status));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_SetDTCFilter(0u, 0u, 1u, 99u, FALSE, 0u, FALSE));
    expect_development_error(54u, 0x13u, 0x10u);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_GetNumberOfFilteredDTC(0u, &count));
    expect_development_error(54u, 0x17u, 0x40u);
    TEST_ASSERT_EQUAL_UINT(42u, count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_SetDTCFilter(0u, 0u, 99u, 1u, FALSE, 0u, FALSE));
    expect_development_error(54u, 0x13u, 0x10u);
}

/* Verifies: SWS_Dem_00198, 00203, 00204, 00269, 00683–00685 */
/* Verifies: SWS_Dem_00051, 01278, 01279, 01401, 91007, 91196 */
/* Verifies: SWS_Dem_00102, 00181, 00185, 00187, 00638, 00730, 01280, 01285, 01287, 01324, 01390 */
static void
test_monitor_is_synchronous_and_uds_reset_runs_on_main(void)
{
    Std_ReturnType (*monitor)(Dem_EventIdType, Dem_MonitorStatusType *)    = Dem_GetMonitorStatus;
    Std_ReturnType (*debounce)(Dem_EventIdType, Dem_DebouncingStateType *) = Dem_GetDebouncingOfEvent;
    Std_ReturnType (*fdc)(Dem_EventIdType, sint8 *)                        = Dem_GetFaultDetectionCounter;
    Std_ReturnType (*reset)(Dem_EventIdType, Dem_DebounceResetStatusType)  = Dem_ResetEventDebounceStatus;
    Std_ReturnType (*dtc)(Dem_EventIdType, Dem_DTCFormatType, uint32 *)    = Dem_GetDTCOfEvent;
    uint32 code                                                            = 0u;
    uint8  bits                                                            = 0xa5u;
    sint8  count                                                           = 0;
    Dem_PreInit();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, monitor(EVENT_ID, &bits));
    expect_development_error(54u, 0xb5u, 0x20u);
    TEST_ASSERT_EQUAL_UINT(0xa5u, bits);
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_OK, dtc(EVENT_ID, 1u, &code));
    TEST_ASSERT_EQUAL_UINT(DTC, code);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, 3u));
    TEST_ASSERT_EQUAL_UINT(E_OK, reset(EVENT_ID, 0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, fdc(EVENT_ID, &count));
    TEST_ASSERT_EQUAL_INT8(84, count);
    TEST_ASSERT_EQUAL_UINT(E_OK, debounce(EVENT_ID, &bits));
    TEST_ASSERT_EQUAL_UINT(1u, bits);
    TEST_ASSERT_EQUAL_UINT(E_OK, reset(EVENT_ID, 1u));
    TEST_ASSERT_EQUAL_UINT(E_OK, fdc(EVENT_ID, &count));
    TEST_ASSERT_EQUAL_INT8(0, count);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, 1u));
    TEST_ASSERT_EQUAL_UINT(E_OK, monitor(EVENT_ID, &bits));
    TEST_ASSERT_EQUAL_UINT(1u, bits);
    expect_event_status(0x50u);
    Dem_MainFunction();
    expect_event_status(0x2fu);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_ResetMonitorStatus(EVENT_ID));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_ResetEventStatus(EVENT_ID));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_RestartOperationCycle(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_ResetEventStatus(EVENT_ID));
    expect_event_status(0x6du);
    Dem_MainFunction();
    expect_event_status(0x6cu);
    TEST_ASSERT_EQUAL_UINT(E_OK, monitor(EVENT_ID, &bits));
    TEST_ASSERT_EQUAL_UINT(3u, bits);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_ResetMonitorStatus(EVENT_ID));
    TEST_ASSERT_EQUAL_UINT(E_OK, monitor(EVENT_ID, &bits));
    TEST_ASSERT_EQUAL_UINT(2u, bits);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, 0u));
    Dem_Shutdown();
    Dem_Init(NULL_PTR);
    expect_event_status(0x6cu);
}

static void
finish_clear_write(void)
{
    Dem_MainFunction();
    /* Submit and complete each configured NvM copy. */
    for (uint8 step = 0u; step < 4u; ++step)
    {
        NvM_MainFunction();
    }
    Dem_MainFunction();
}

/* Verifies: SWS_Dem_00385, 00572, 01284, 01304 */
static void
test_SWS_Dem_01057_clear_reports_commit_failure_and_allows_a_retry(void)
{
    NvM_Init(NULL_PTR);
    Dem_NvRam[0] = 0u;
    Dem_NvRam[1] = 0u;
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    expect_event_status(0x2fu);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_ClearDTC(DEM_CLIENT_ID));
    expect_development_error(DEM_MODULE_ID, 0x23u, 0x40u);
    select_dtc();
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, Dem_ClearDTC(DEM_CLIENT_ID));
    TEST_ASSERT_EQUAL_UINT(
        DEM_BUSY,
        Dem_SelectDTC(DEM_CLIENT_ID, DTC, DEM_DTC_FORMAT_UDS, DEM_DTC_ORIGIN_PRIMARY_MEMORY));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));

    observed.commit_result = E_NOT_OK;
    finish_clear_write();
    TEST_ASSERT_EQUAL_UINT(1u, observed.commits);
    TEST_ASSERT_EQUAL_UINT(DEM_CLEAR_MEMORY_ERROR, Dem_ClearDTC(DEM_CLIENT_ID));
    select_dtc();
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, Dem_ClearDTC(DEM_CLIENT_ID));
    observed.commit_result = E_OK;
    finish_clear_write();
    TEST_ASSERT_EQUAL_UINT(2u, observed.commits);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_ClearDTC(DEM_CLIENT_ID));
    expect_event_status(0x50u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetDTCSelectionResult(DEM_CLIENT_ID));
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, Dem_ClearDTC(DEM_CLIENT_ID));
    uint8 monitor = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_GetMonitorStatus(EVENT_ID, &monitor));
    TEST_ASSERT_EQUAL_HEX8(2u, monitor);
    finish_clear_write();
    /* A completed clear need not be polled before selecting again. */
    select_dtc();
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, Dem_ClearDTC(DEM_CLIENT_ID));
    Dem_Shutdown();
    TEST_ASSERT_EQUAL_UINT(0u, observed.reports);
}

static void
dcm_rejects_invalid_or_busy_rx_and_releases_failed_requests(void)
{
    static const Dcm_ConnectionConfigType connection = {.receive = RX_ID, .channel = NETWORK};
    static const Dcm_ConfigType           config     = {
        .connections         = &connection,
        .connection_count    = 1u,
        .did                 = 0xF190u,
        .p2_ticks            = 1u,
        .s3_ticks            = 1u,
        .buffer_length       = DCM_CAPACITY,
        .authentication_mode = authentication_mode,
    };
    uint8             payload[] = {0x22u, 0xF1u, 0x90u};
    const PduInfoType info      = {.SduDataPtr = payload, .SduLength = sizeof(payload)};
    const PduInfoType invalid   = {.SduDataPtr = NULL_PTR, .SduLength = sizeof(payload)};
    PduLengthType     available = 99u;

    Dcm_Init(NULL_PTR);
    expect_development_error(DCM_MODULE_ID, 0x01u, 0x08u);
    TEST_ASSERT_EQUAL_INT(BUFREQ_E_NOT_OK, Dcm_StartOfReception(RX_ID, &info, 3u, &available));
    Dcm_Init(&config);
    TEST_ASSERT_EQUAL_INT(BUFREQ_E_NOT_OK, Dcm_StartOfReception(RX_ID, &info, 3u, &available));
    Dcm_ComM_FullComModeEntered(NETWORK);
    TEST_ASSERT_EQUAL_INT(BUFREQ_E_NOT_OK, Dcm_StartOfReception(RX_ID, &info, 3u, NULL_PTR));
    TEST_ASSERT_EQUAL_INT(BUFREQ_E_NOT_OK, Dcm_StartOfReception(RX_ID, &invalid, 3u, &available));
    TEST_ASSERT_EQUAL_INT(BUFREQ_E_OVFL, Dcm_StartOfReception(RX_ID, &info, DCM_CAPACITY + 1u, &available));
    TEST_ASSERT_EQUAL_UINT(99u, available);

    TEST_ASSERT_EQUAL_INT(BUFREQ_OK, Dcm_StartOfReception(RX_ID, &info, 3u, &available));
    TEST_ASSERT_EQUAL_UINT(DCM_CAPACITY, available);
    TEST_ASSERT_EQUAL_INT(BUFREQ_E_NOT_OK, Dcm_StartOfReception(RX_ID, &info, 3u, &available));
    TEST_ASSERT_EQUAL_INT(BUFREQ_E_NOT_OK, Dcm_CopyRxData(RX_ID, &invalid, &available));
    TEST_ASSERT_EQUAL_UINT(DCM_CAPACITY, available);
    TEST_ASSERT_EQUAL_INT(BUFREQ_OK, Dcm_CopyRxData(RX_ID, &info, &available));
    TEST_ASSERT_EQUAL_UINT(DCM_CAPACITY - sizeof(payload), available);
    Dcm_TpRxIndication(RX_ID, E_NOT_OK);
    TEST_ASSERT_EQUAL_INT(BUFREQ_OK, Dcm_StartOfReception(RX_ID, &info, 3u, &available));
    Dcm_TpRxIndication(RX_ID, E_OK);
    TEST_ASSERT_EQUAL_INT(BUFREQ_OK, Dcm_StartOfReception(RX_ID, &info, 3u, &available));
    Dcm_TpRxIndication(RX_ID, E_NOT_OK);
    TEST_ASSERT_EQUAL_UINT(0u, observed.reports);
}

static void
request(uint8 *data, PduLengthType len)
{
    const PduInfoType input = {.SduDataPtr = data, .SduLength = len};
    PduLengthType     available;
    received = 0u;
    TEST_ASSERT_EQUAL_UINT(BUFREQ_OK, Dcm_StartOfReception(RX_ID, &input, len, &available));
    TEST_ASSERT_EQUAL_UINT(BUFREQ_OK, Dcm_CopyRxData(RX_ID, &input, &available));
    Dcm_TpRxIndication(RX_ID, E_OK);
    Dcm_MainFunction();
}

static void
passed_cycle(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PASSED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetOperationCycleState(0u, DEM_CYCLE_STATE_END));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetOperationCycleState(0u, DEM_CYCLE_STATE_START));
}

/* Verifies: SWS_Dem_00074, 00270, 00271, 00630, 00996, 01270, 01271, 01348, 01389, 00233, 00234 */
/* Verifies: SWS_Dem_00071, 00236, 00238, 01268, 01269, 91015, 01075 */
static void
dem_record_selection_protects_a_consistent_view(void)
{
    Std_ReturnType (*lock)(uint8)                    = Dem_DisableDTCRecordUpdate;
    Std_ReturnType (*unlock)(uint8)                  = Dem_EnableDTCRecordUpdate;
    Std_ReturnType (*select_record)(uint8, uint8)    = Dem_SelectFreezeFrameData;
    Std_ReturnType (*measure)(uint8, uint32 *)       = Dem_GetSizeOfFreezeFrameSelection;
    Std_ReturnType (*next)(uint8, uint8 *, uint16 *) = Dem_GetNextFreezeFrameData;
    uint8  frame[5]                                  = {99u};
    uint16 length                                    = 5u;
    uint32 total                                     = 99u;
    NvM_Init(NULL_PTR);
    for (uint16 i = 0u; i < DEM_IMAGE_SIZE; ++i)
    {
        Dem_NvRam[i] = 0u;
    }
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SelectDTC(0u, 0xffffffu, 1u, 1u));
    TEST_ASSERT_EQUAL_UINT(DEM_WRONG_DTC, select_record(0u, 3u));
    select_dtc();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, measure(0u, &total));
    expect_development_error(DEM_MODULE_ID, 0x1fu, 0x40u);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, next(0u, frame, &length));
    expect_development_error(DEM_MODULE_ID, 0x1du, 0x40u);
    TEST_ASSERT_EQUAL_UINT(E_OK, select_record(0u, 4u));
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, measure(0u, &total));
    TEST_ASSERT_EQUAL_UINT(99u, total);
    TEST_ASSERT_EQUAL_UINT(E_OK, lock(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, select_record(0u, 3u));
    environment   = 55u;
    probe_capture = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    TEST_ASSERT_FALSE(probe_capture);
    Dem_MainFunction();
    expect_event_status(0x2fu);
    TEST_ASSERT_EQUAL_UINT(E_OK, measure(0u, &total));
    TEST_ASSERT_EQUAL_UINT(0u, total);
    TEST_ASSERT_EQUAL_UINT(E_OK, next(0u, frame, &length));
    TEST_ASSERT_EQUAL_UINT(0u, length);
    TEST_ASSERT_EQUAL_UINT(99u, frame[0]);
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, next(0u, frame, &length));
    TEST_ASSERT_EQUAL_UINT(E_OK, unlock(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, lock(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, select_record(0u, 255u));
    TEST_ASSERT_EQUAL_UINT(E_OK, measure(0u, &total));
    TEST_ASSERT_EQUAL_UINT(10u, total);
    TEST_ASSERT_EQUAL_UINT(DEM_BUSY, Dem_ClearDTC(0u));
    length = 4u;
    TEST_ASSERT_EQUAL_UINT(DEM_BUFFER_TOO_SMALL, next(0u, frame, &length));
    TEST_ASSERT_EQUAL_UINT(99u, frame[0]);
    TEST_ASSERT_EQUAL_UINT(4u, length);
    length = 5u;
    TEST_ASSERT_EQUAL_UINT(E_OK, next(0u, frame, &length));
    TEST_ASSERT_EQUAL_UINT(3u, frame[0]);
    TEST_ASSERT_EQUAL_UINT(55u, frame[4]);
    passed_cycle();
    passed_cycle();
    passed_cycle();
    TEST_ASSERT_EQUAL_UINT(E_OK, next(0u, frame, &length));
    TEST_ASSERT_EQUAL_UINT(7u, frame[0]);
    TEST_ASSERT_EQUAL_UINT(55u, frame[4]);
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, next(0u, frame, &length));
    TEST_ASSERT_EQUAL_UINT(E_OK, unlock(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, measure(0u, &total));
    TEST_ASSERT_EQUAL_UINT(0u, total);
}

/* Verifies: SWS_Dem_01358–01360, 00011, 00523, 00580, 00625, 00218, 00221, 00935 */
static void
dem_stored_counters_saturate_and_survive_restart(void)
{
    Std_ReturnType (*query)(uint8, Dem_DTCRequestType, uint32 *) = Dem_GetDTCByOccurrenceTime;
    uint32 dtc                                                   = 99u;
    NvM_Init(NULL_PTR);
    for (uint16 i = 0u; i < DEM_IMAGE_SIZE; ++i)
    {
        Dem_NvRam[i] = 0u;
    }
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(DEM_NO_SUCH_ELEMENT, query(0u, 1u, &dtc));
    TEST_ASSERT_EQUAL_UINT(99u, dtc);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    Dem_Shutdown();
    const uint8 initial[] = {1u, 0u, 0u, 0u};
    TEST_ASSERT_EQUAL_HEX8_ARRAY(initial, &Dem_NvRam[13], 4u);
    Dem_Init(NULL_PTR);
    for (uint16 i = 0u; i < 257u; ++i)
    {
        TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_PASSED));
        TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
        TEST_ASSERT_EQUAL_UINT(E_OK, Dem_RestartOperationCycle(0u));
    }
    Dem_Shutdown();
    const uint8 failed[] = {255u, 255u, 1u, 255u};
    TEST_ASSERT_EQUAL_HEX8_ARRAY(failed, &Dem_NvRam[13], 4u);
    Dem_Init(NULL_PTR);
    for (uint16 i = 0u; i < 256u; ++i)
    {
        TEST_ASSERT_EQUAL_UINT(E_OK, Dem_RestartOperationCycle(0u));
    }
    TEST_ASSERT_EQUAL_UINT(E_OK, query(0u, 4u, &dtc));
    TEST_ASSERT_EQUAL_UINT(DTC, dtc);
    Dem_Shutdown();
    const uint8 saturated[] = {255u, 255u, 255u, 255u};
    TEST_ASSERT_EQUAL_HEX8_ARRAY(saturated, &Dem_NvRam[13], 4u);
}

static void
expect_reply(const uint8 *expected, uint32 length)
{
    TEST_ASSERT_EQUAL_UINT(length, received);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, response, length);
}

/* Verifies: SWS_Dem_00019, 00489, 00493, 00494, 00498, 00802, 00803, 00826, 00985, 01214 */
/* Verifies: SWS_Dem_00039, 00582, 00261 */
static void
test_SWS_Dcm_01623_snapshot_records_and_aging(void)
{
    static const Dcm_ConnectionConfigType connection = {.receive = RX_ID, .channel = NETWORK};
    static const Dcm_ServiceConfigType    services[] = {{.sid = 0x19u, .subfunctions = 22u}, {.sid = 0x14u}};
    static const Dcm_UdsConfigType        uds    = {.services = services, .service_count = 2u, .p2_star_ticks = 100u};
    Dcm_ConfigType                        config = {
        .connections         = &connection,
        .connection_count    = 1u,
        .p2_ticks            = 50u,
        .s3_ticks            = 100u,
        .buffer_length       = DCM_CAPACITY,
        .authentication_mode = authentication_mode,
        .uds                 = &uds};
    uint8       read[]  = {0x19u, 4u, 0x12u, 0x34u, 0x56u, 3u};
    uint8       clear[] = {0x14u, 0x12u, 0x34u, 0x56u};
    const uint8 all[]   = {0x59u, 4u, 0x12u, 0x34u, 0x56u, 0x2fu, 3u, 1u, 0x12u, 0x34u, 42u, 7u, 1u, 0x12u, 0x34u, 42u};
    const uint8 empty[] = {0x59u, 4u, 0x12u, 0x34u, 0x56u, 0x50u};
    const uint8 invalid[]  = {0x7fu, 0x19u, 0x31u};
    const uint8 length[]   = {0x7fu, 0x19u, 0x13u};
    const uint8 overflow[] = {0x7fu, 0x19u, 0x14u};
    serving                = TRUE;
    NvM_Init(NULL_PTR);
    for (uint16 i = 0u; i < DEM_IMAGE_SIZE; ++i)
    {
        Dem_NvRam[i] = 0u;
    }
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    Dcm_Init(&config);
    Dcm_ComM_FullComModeEntered(NETWORK);
    request(read, 6u);
    expect_reply(empty, 6u);
    request(read, 5u);
    expect_reply(length, 3u);
    read[4] = 0u;
    request(read, 6u);
    expect_reply(invalid, 3u);
    read[4] = 0x56u;
    read[5] = 4u;
    request(read, 6u);
    expect_reply(invalid, 3u);
    environment = 42u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    environment = 77u;
    Dem_MainFunction();
    read[5] = 3u;
    request(read, 6u);
    expect_reply(all, 11u);
    read[5] = 0xffu;
    request(read, 6u);
    expect_reply(all, 16u);
    config.buffer_length = 15u;
    request(read, 6u);
    expect_reply(overflow, 3u);
    config.buffer_length = 16u;
    Dem_Shutdown();
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    request(read, 6u);
    TEST_ASSERT_EQUAL_UINT(16u, received);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(&all[6], &response[6], 10u);
    passed_cycle();
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_RestartOperationCycle(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    passed_cycle();
    passed_cycle();
    request(read, 6u);
    TEST_ASSERT_EQUAL_UINT(16u, received);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(&all[6], &response[6], 10u);
    passed_cycle();
    request(read, 6u);
    TEST_ASSERT_EQUAL_UINT(6u, received);
    expect_event_status(0x60u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    request(read, 6u);
    TEST_ASSERT_EQUAL_UINT(16u, received);
    TEST_ASSERT_EQUAL_UINT(77u, response[10]);
    request(clear, 4u);
    finish_clear_write();
    Dcm_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, received);
    TEST_ASSERT_EQUAL_HEX8(0x54u, response[0]);
    request(read, 6u);
    expect_reply(empty, 6u);
    read_failed = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(EVENT_ID, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    request(read, 6u);
    TEST_ASSERT_EQUAL_UINT(6u, received);
    TEST_ASSERT_EQUAL_HEX8(0x2fu, response[5]);
    read_failed = FALSE;
    serving     = FALSE;
}

static void
test_SWS_Dcm_00512_control_and_restart(void)
{
    static const Dcm_ConnectionConfigType connection = {.receive = RX_ID, .channel = NETWORK};
    static const Dcm_ServiceConfigType    services[] = {
        {.sid = 0x10u, .subfunctions = 14u},
        {.sid = 0x11u, .subfunctions = 10u},
        {.sid = 0x28u, .access = {8u, 0u}, .subfunctions = 15u}};
    static const Dcm_UdsConfigType uds =
        {.services = services, .service_count = 3u, .control = &control_config, .p2_star_ticks = 100u};
    static const Dcm_ConfigType config = {
        .connections         = &connection,
        .connection_count    = 1u,
        .p2_ticks            = 50u,
        .s3_ticks            = 3u,
        .buffer_length       = DCM_CAPACITY,
        .authentication_mode = authentication_mode,
        .uds                 = &uds};
    uint8 control[] = {0x28u, 0u, 1u};
    uint8 session[] = {0x10u, 3u};
    serving         = TRUE;
    Dcm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(8u, mode_seen);
    Dcm_ComM_FullComModeEntered(NETWORK);
    request(control, 3u);
    expect_reply((uint8[]){0x7fu, 0x28u, 0x7fu}, 3u);
    request(session, 2u);
    for (uint8 kind = 1u; kind <= 3u; ++kind)
    {
        for (uint8 op = 0u; op < 4u; ++op)
        {
            control[1] = op;
            control[2] = kind;
            request(control, 3u);
            expect_reply((uint8[]){0x68u, op}, 2u);
            TEST_ASSERT_EQUAL_UINT(((kind - 1u) * 4u) + op, mode_seen);
        }
    }
    request(control, 2u);
    expect_reply((uint8[]){0x7fu, 0x28u, 0x13u}, 3u);
    control[1] = 4u;
    request(control, 3u);
    expect_reply((uint8[]){0x7fu, 0x28u, 0x12u}, 3u);
    control[1] = 0u;
    control[2] = 0x13u;
    request(control, 3u);
    expect_reply((uint8[]){0x7fu, 0x28u, 0x31u}, 3u);
    control[2] = 4u;
    request(control, 3u);
    expect_reply((uint8[]){0x7fu, 0x28u, 0x31u}, 3u);
    control[2]   = 0xf3u;
    confirmation = E_NOT_OK;
    request(control, 3u);
    TEST_ASSERT_EQUAL_UINT(11u, mode_seen);
    confirmation = E_OK;
    Dcm_MainFunction();
    Dcm_MainFunction();
    Dcm_MainFunction();
    TEST_ASSERT_EQUAL_UINT(8u, mode_seen);
    request(session, 2u);
    request((uint8[]){0x28u, 0x83u, 1u}, 3u);
    TEST_ASSERT_EQUAL_UINT(0u, received);
    TEST_ASSERT_EQUAL_UINT(3u, mode_seen);
    request((uint8[]){0x10u, 1u}, 2u);
    TEST_ASSERT_EQUAL_UINT(8u, mode_seen);
    session[1]    = 2u;
    store_failure = TRUE;
    request(session, 2u);
    expect_reply((uint8[]){0x7fu, 0x10u, 0x22u}, 3u);
    TEST_ASSERT_EQUAL_UINT(0u, reset_seen);
    TEST_ASSERT_EQUAL_UINT(9u, observed.error);
    store_failure = FALSE;
    for (uint8 sid = 0x10u; sid <= 0x11u; ++sid)
    {
        const uint8 sub = sid == 0x10u ? 2u : 1u;
        request((uint8[]){sid, sub}, 2u);
        TEST_ASSERT_EQUAL_UINT(0u, received);
        TEST_ASSERT_EQUAL_UINT(6u, reset_seen);
        TEST_ASSERT_EQUAL_UINT(21u, mailbox.ConnectionId);
        TEST_ASSERT_EQUAL_UINT(241u, mailbox.TesterAddress);
        TEST_ASSERT_EQUAL_UINT(sid == 0x10u, mailbox.ReprogrammingRequest);
        TEST_ASSERT_TRUE(mailbox.ResponseRequired);
        Dcm_Init(&config);
        Dcm_MainFunction();
        TEST_ASSERT_EQUAL_UINT(0u, received);
        Dcm_ComM_FullComModeEntered(NETWORK);
        Dcm_MainFunction();
        TEST_ASSERT_EQUAL_UINT(sid + 0x40u, response[0]);
        TEST_ASSERT_EQUAL_UINT(sub, response[1]);
        TEST_ASSERT_EQUAL_UINT(0u, mailbox.Sid);
    }
    confirmation = E_NOT_OK;
    request((uint8[]){0x11u, 3u}, 2u);
    TEST_ASSERT_EQUAL_UINT(0u, reset_seen);
    TEST_ASSERT_EQUAL_UINT(0u, mailbox.Sid);
    confirmation  = E_OK;
    store_failure = TRUE;
    request((uint8[]){0x11u, 3u}, 2u);
    TEST_ASSERT_EQUAL_UINT(0u, reset_seen);
    TEST_ASSERT_EQUAL_UINT(0u, mailbox.Sid);
    store_failure = FALSE;
    request((uint8[]){0x11u, 3u}, 2u);
    expect_reply((uint8[]){0x51u, 3u}, 2u);
    TEST_ASSERT_FALSE(mailbox.ResponseRequired);
    TEST_ASSERT_EQUAL_UINT(6u, reset_seen);
    const PduInfoType info      = {.SduDataPtr = session, .SduLength = sizeof(session)};
    PduLengthType     available = 0u;
    TEST_ASSERT_EQUAL_INT(BUFREQ_E_NOT_OK, Dcm_StartOfReception(RX_ID, &info, 2u, &available));
    Dcm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(0u, mailbox.Sid);
    Dcm_ComM_FullComModeEntered(NETWORK);
    request((uint8[]){0x10u, 0x82u}, 2u);
    TEST_ASSERT_TRUE(mailbox.ReprogrammingRequest);
    TEST_ASSERT_FALSE(mailbox.ResponseRequired);
    TEST_ASSERT_EQUAL_UINT(2u, mailbox.SubFncId);
    TEST_ASSERT_EQUAL_UINT(0u, received);
    Dcm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(0u, mailbox.Sid);
    serving = FALSE;
}

int
main(void)
{
    (void)UNITY_BEGIN();
    /* NvM has no Deinit, so observe startup before the first Init. */
    RUN_TEST(nvm_rejects_requests_before_init);
    RUN_TEST(nvm_preserves_pending_read_and_restores_defaults_after_both_crc_failures);
    RUN_TEST(dem_rejects_invalid_calls_and_preserves_the_event_status);
    RUN_TEST(test_SWS_Dem_00179_preinit_accepts_a_bsw_report);
    RUN_TEST(test_restart_before_init_runs_on_first_main);
    RUN_TEST(test_SWS_Dem_00182_shutdown_stops_reporting_until_reinitialized);
    RUN_TEST(test_SWS_Dem_00418_counter_qualifies_at_both_configured_limits);
    RUN_TEST(test_reenable_is_coalesced_with_restart_or_clear);
    RUN_TEST(test_primary_memory_counts_only_confirmed_dtcs);
    RUN_TEST(test_snapshot_filter_and_event_did_are_independent);
    RUN_TEST(test_fdc_iterator_preserves_outputs_and_filters_provisional_results);
    RUN_TEST(test_uds_queue_limit_is_reported_outside_the_exclusive_area);
    RUN_TEST(test_filter_request_replaces_the_previous_iterator);
    RUN_TEST(test_selection_is_replaced_even_when_the_new_dtc_is_unknown);
    RUN_TEST(test_monitor_is_synchronous_and_uds_reset_runs_on_main);
    RUN_TEST(dem_record_selection_protects_a_consistent_view);
    RUN_TEST(dem_stored_counters_saturate_and_survive_restart);
    RUN_TEST(test_SWS_Dem_01057_clear_reports_commit_failure_and_allows_a_retry);
    RUN_TEST(dcm_rejects_invalid_or_busy_rx_and_releases_failed_requests);
    RUN_TEST(test_SWS_Dcm_01623_snapshot_records_and_aging);
    RUN_TEST(test_SWS_Dcm_00512_control_and_restart);
    return UNITY_END();
}
