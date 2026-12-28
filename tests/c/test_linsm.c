#include "BswM.h"
#include "BswM_LinSM.h"
#include "Det.h"
#include "Lin.h"
#include "LinIf.h"
#include "LinSM.h"
#include "LinSM_Cfg.h"
#include "LinSM_Cbk.h"
#include "SchM_BswM.h"
#include "SchM_Lin.h"
#include "SchM_LinIf.h"
#include "SchM_LinSM.h"
#include "SchM_LinTrcv.h"
#include "unity.h"

static uint32        det_count;
static uint8         last_det_error;
static uint32        area_depth     = 0u;
static uint32        runtime_errors = 0u;
static uint32        comm_ind_count = 0u;
static ComM_ModeType last_comm_mode = COMM_NO_COMMUNICATION;

void
SchM_Enter_Lin_LIN_STATE(void)
{
    ++area_depth;
}
void
SchM_Exit_Lin_LIN_STATE(void)
{
    --area_depth;
}
void
SchM_Enter_LinTrcv_LINTRCV_STATE(void)
{
    ++area_depth;
}
void
SchM_Exit_LinTrcv_LINTRCV_STATE(void)
{
    --area_depth;
}
void
SchM_Enter_LinIf_LINIF_STATE(void)
{
    ++area_depth;
}
void
SchM_Exit_LinIf_LINIF_STATE(void)
{
    --area_depth;
}
void
SchM_Enter_LinSM_LINSM_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++area_depth;
}
void
SchM_Exit_LinSM_LINSM_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(1u, area_depth);
    --area_depth;
}
void
SchM_Enter_BswM_BSWM_STATE(void)
{
    ++area_depth;
}
void
SchM_Exit_BswM_BSWM_STATE(void)
{
    --area_depth;
}

/* Unused BswM DCM CommControl hooks satisfied so BswM.c links standalone. */
void
Com_IpduGroupStart(uint16 group_id, boolean initialize)
{
    (void)group_id;
    (void)initialize;
}
void
Com_IpduGroupStop(uint16 group_id)
{
    (void)group_id;
}
void
Com_EnableReceptionDM(uint16 group_id)
{
    (void)group_id;
}
void
CanNm_SetRxDisabled(NetworkHandleType network, boolean disabled)
{
    (void)network;
    (void)disabled;
}
void
OsekNm_SetRxDisabled(NetworkHandleType network, boolean disabled)
{
    (void)network;
    (void)disabled;
}
boolean
OsekNm_HasChannel(NetworkHandleType network)
{
    (void)network;
    return FALSE;
}
Std_ReturnType
Nm_DisableCommunication(NetworkHandleType network)
{
    (void)network;
    return E_OK;
}
Std_ReturnType
Nm_EnableCommunication(NetworkHandleType network)
{
    (void)network;
    return E_OK;
}

static uint8 last_det_api;

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)InstanceId;
    last_det_api = ApiId;
    TEST_ASSERT_EQUAL_UINT16(LINSM_MODULE_ID, ModuleId);
    last_det_error = ErrorId;
    ++det_count;
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_CONFIRMATION_TIMEOUT, ErrorId);
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++runtime_errors;
    return E_OK;
}

static void
on_comm_ind(NetworkHandleType ch, ComM_ModeType mode)
{
    (void)ch;
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++comm_ind_count;
    last_comm_mode = mode;
}

void
setUp(void)
{
    det_count      = 0u;
    area_depth     = 0u;
    runtime_errors = 0u;
    comm_ind_count = 0u;
    last_comm_mode = COMM_NO_COMMUNICATION;
}

void
tearDown(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
}

/* Verifies: SWS_LinSM_00027, 00033, 00049, 00079, 00180, 00181, 00192 */
/* Verifies: SWS_LinSM_00193, 00206, 10211 */
static void
check_full_com_schedule_sleep_and_timeout(boolean overwrite)
{
    const NetworkHandleType bswm_channels[1] = {0u};
    const BswM_ConfigType   bswm_cfg         = {bswm_channels, 1u, NULL_PTR, NULL_PTR};
    BswM_Init(&bswm_cfg);

    const Lin_ChannelConfigType lin_ch[1] = {
        {0u, 19200u, TRUE, 0u, NULL_PTR}
    };
    const Lin_ConfigType lin_cfg = {lin_ch, 1u, TRUE};
    Lin_Init(&lin_cfg);

    const LinIf_FrameConfigType frames[1] = {
        {Lin_ComputePid(0x20u), LIN_ENHANCED_CS, 2u, LINIF_FRAME_UNCONDITIONAL, LINIF_PDU_TX, 0u, 0u, FALSE, 0u}
    };
    const LinIf_ScheduleEntryType entries[1] = {
        {0u, 1u}
    };
    const LinIf_ScheduleTableType schedules[1] = {
        {1u, LINIF_RUN_CONTINUOUS, LINIF_START_FROM_BEGINNING, 0u, 1u}
    };
    const LinIf_ChannelConfigType linif_ch[1] = {
        {0u, 0u, FALSE, 0u, 0u, 1u, 0u, 1u}
    };
    const LinIf_ConfigType linif_cfg = {
        linif_ch,
        1u,
        frames,
        1u,
        schedules,
        1u,
        entries,
        1u,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        &LinSM_WakeupConfirmation,
        &LinSM_GotoSleepConfirmation,
        &LinSM_ScheduleRequestConfirmation,
        TRUE};
    LinIf_Init(&linif_cfg);

    const LinSM_ChannelConfigType linsm_ch[1] = {
        {0u, 2u, FALSE, 1u}
    };
    const LinSM_ConfigType linsm_cfg =
        {linsm_ch, 1u, 1u, overwrite, TRUE, &on_comm_ind, &BswM_LinSM_CurrentState, &BswM_LinSM_CurrentSchedule};
    LinSM_Init(&linsm_cfg);

    ComM_ModeType cur = COMM_FULL_COMMUNICATION;
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetCurrentComMode(0u, &cur));
    TEST_ASSERT_EQUAL_UINT8(COMM_NO_COMMUNICATION, cur);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_ScheduleRequest(0u, 1u));

    /* Request FULL_COM -> LinIf_MainFunction confirms wakeup -> FULL_COM + BswM state. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_RequestComMode(0u, COMM_FULL_COMMUNICATION));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetCurrentComMode(0u, &cur));
    TEST_ASSERT_EQUAL_UINT8(COMM_FULL_COMMUNICATION, cur);
    TEST_ASSERT_EQUAL_UINT8(COMM_FULL_COMMUNICATION, last_comm_mode);
    TEST_ASSERT_EQUAL_UINT32(1u, comm_ind_count);

    LinSM_ModeType bswm_state = LINSM_NO_COM;
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMState(0u, &bswm_state));
    TEST_ASSERT_EQUAL_UINT8(LINSM_FULL_COM, bswm_state);

    /* Schedule request confirmed to BswM. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_ScheduleRequest(0u, overwrite ? LINIF_NULL_SCHEDULE : 1u));
    if (overwrite)
    {
        TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_ScheduleRequest(0u, 1u));
    }
    else
    {
        /* SWS_LinSM_00163: preserve the first pending request through confirmation. */
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_ScheduleRequest(0u, LINIF_NULL_SCHEDULE));
    }
    LinSM_ChannelDiagStateType diag_st;
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetChannelState(0u, &diag_st));
    TEST_ASSERT_EQUAL_UINT8(LINSM_FULL_COM, diag_st.mode);
    TEST_ASSERT_EQUAL_UINT8(TRUE, diag_st.schedule_pending);
    TEST_ASSERT_EQUAL_UINT8(1u, diag_st.pending_schedule);
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetChannelState(0u, &diag_st));
    TEST_ASSERT_EQUAL_UINT8(FALSE, diag_st.schedule_pending);
    TEST_ASSERT_EQUAL_UINT8(1u, diag_st.active_schedule);
    LinIf_SchHandleType bswm_sched = 0u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMSchedule(0u, &bswm_sched));
    TEST_ASSERT_EQUAL_UINT8(1u, bswm_sched);

    /* SILENT_COM accepted without changing state. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_RequestComMode(0u, COMM_SILENT_COMMUNICATION));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetCurrentComMode(0u, &cur));
    TEST_ASSERT_EQUAL_UINT8(COMM_FULL_COMMUNICATION, cur);

    /* Timeout test: request NO_COM without ticking LinIf -> retry then timeout -> NO_COM. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_RequestComMode(0u, COMM_NO_COMMUNICATION));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_ScheduleRequest(0u, 1u));
    LinSM_MainFunction();
    LinSM_MainFunction(); /* Retry 1 */
    TEST_ASSERT_EQUAL_UINT32(0u, runtime_errors);
    LinSM_MainFunction();
    LinSM_MainFunction(); /* Timeout exhausted -> runtime error + NO_COM */
    TEST_ASSERT_EQUAL_UINT32(1u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT32(2u, comm_ind_count);
    TEST_ASSERT_EQUAL_UINT8(COMM_NO_COMMUNICATION, last_comm_mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetCurrentComMode(0u, &cur));
    TEST_ASSERT_EQUAL_UINT8(COMM_NO_COMMUNICATION, cur);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMState(0u, &bswm_state));
    TEST_ASSERT_EQUAL_UINT8(LINSM_NO_COM, bswm_state);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMSchedule(0u, &bswm_sched));
    TEST_ASSERT_EQUAL_UINT8(LINIF_NULL_SCHEDULE, bswm_sched);
}

static void
test_linsm_full_com_schedule_sleep_and_timeout(void)
{
    check_full_com_schedule_sleep_and_timeout(TRUE);
}

static void
test_reject_pending_schedule_overwrite(void)
{
    check_full_com_schedule_sleep_and_timeout(FALSE);
}

/* Verifies: SWS_LinSM_00019, 00021, 00025, 00114, 00115, 00123, 00124 */
/* Verifies: SWS_LinSM_00127, 00130, 00133, 00136, 00152, 00160, 00191 */
/* Verifies: SWS_LinSM_00216 */
static void
test_independent_networks_and_reinitialization(void)
{
    static const LinSM_ChannelConfigType channels[] = {
        {0u, 2u, FALSE, 1u},
        {1u, 2u, FALSE, 1u}
    };
    static const LinSM_ConfigType cfg = {channels, 2u, 1u, TRUE, TRUE, NULL_PTR, NULL_PTR, NULL_PTR};
    ComM_ModeType                 mode;
    LinSM_ChannelDiagStateType    state;
    LinSM_Init(&cfg);
    LinSM_WakeupConfirmation(0u, TRUE);
    LinSM_ScheduleRequestConfirmation(0u, 1u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetCurrentComMode(0u, &mode));
    TEST_ASSERT_EQUAL_UINT8(COMM_FULL_COMMUNICATION, mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetCurrentComMode(1u, &mode));
    TEST_ASSERT_EQUAL_UINT8(COMM_NO_COMMUNICATION, mode);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_ScheduleRequest(2u, 0u));
    TEST_ASSERT_EQUAL_UINT32(1u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_NONEXISTENT_NETWORK, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_GetCurrentComMode(2u, &mode));
    TEST_ASSERT_EQUAL_UINT32(2u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_NONEXISTENT_NETWORK, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_RequestComMode(2u, COMM_FULL_COMMUNICATION));
    TEST_ASSERT_EQUAL_UINT32(3u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_NONEXISTENT_NETWORK, last_det_error);
    LinSM_ScheduleRequestConfirmation(2u, 0u);
    TEST_ASSERT_EQUAL_UINT32(4u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_NONEXISTENT_NETWORK, last_det_error);
    LinSM_GotoSleepConfirmation(2u, TRUE);
    TEST_ASSERT_EQUAL_UINT32(5u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_NONEXISTENT_NETWORK, last_det_error);
    LinSM_WakeupConfirmation(2u, TRUE);
    TEST_ASSERT_EQUAL_UINT32(6u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_NONEXISTENT_NETWORK, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_GetCurrentComMode(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT32(7u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_PARAM_POINTER, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_RequestComMode(0u, (ComM_ModeType)99u));
    TEST_ASSERT_EQUAL_UINT32(8u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_PARAMETER, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_ScheduleRequest(0u, 2u));
    TEST_ASSERT_EQUAL_UINT32(9u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINSM_E_PARAMETER, last_det_error);

    LinSM_Init(&cfg);
    for (NetworkHandleType i = 0u; i < 2u; ++i)
    {
        TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetChannelState(i, &state));
        TEST_ASSERT_EQUAL_UINT8(LINSM_NO_COM, state.mode);
        TEST_ASSERT_EQUAL_UINT8(LINIF_NULL_SCHEDULE, state.active_schedule);
        TEST_ASSERT_FALSE(state.schedule_pending);
        TEST_ASSERT_FALSE(state.sleep_pending);
        TEST_ASSERT_FALSE(state.wakeup_pending);
    }
}

/* Verifies: SWS_LinSM_00102, 00154, 00162, 00175 */
static void
test_independent_wakeup_timers(void)
{
    static const LinIf_ChannelConfigType networks[] = {
        {0u, 0u, FALSE, 0u, 0u, 0u, 0u, 0u},
        {1u, 1u, FALSE, 0u, 0u, 0u, 0u, 0u}
    };
    static const LinIf_ConfigType interface_cfg = {.channels = networks, .channel_count = 2u, .dev_error_detect = TRUE};
    static const LinSM_ChannelConfigType channels[] = {
        {0u, 2u, FALSE, 1u},
        {1u, 3u, FALSE, 1u}
    };
    static const LinSM_ConfigType cfg = {channels, 2u, 0u, TRUE, TRUE, NULL_PTR, NULL_PTR, NULL_PTR};
    LinSM_ChannelDiagStateType    state;
    LinIf_Init(&interface_cfg);
    LinSM_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_RequestComMode(0u, COMM_FULL_COMMUNICATION));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_RequestComMode(1u, COMM_FULL_COMMUNICATION));
    LinSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(0u, runtime_errors);
    LinSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetChannelState(0u, &state));
    TEST_ASSERT_FALSE(state.wakeup_pending);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetChannelState(1u, &state));
    TEST_ASSERT_TRUE(state.wakeup_pending);
    LinSM_WakeupConfirmation(1u, TRUE);
    LinSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetChannelState(1u, &state));
    TEST_ASSERT_FALSE(state.wakeup_pending);
    TEST_ASSERT_EQUAL_UINT8(LINSM_FULL_COM, state.mode);
}

static void
check_reversal(ComM_ModeType target)
{
    static const NetworkHandleType       networks[]    = {0u};
    static const BswM_ConfigType         bsw           = {networks, 1u, NULL_PTR, NULL_PTR};
    static const Lin_ChannelConfigType   channel       = {0u, 19200u, TRUE, 0u, NULL_PTR};
    static const Lin_ConfigType          driver        = {&channel, 1u, TRUE};
    static const LinIf_ChannelConfigType bus           = {0u, 0u, FALSE, 0u, 0u, 0u, 0u, 0u};
    static const LinIf_ConfigType        interface_cfg = {
        .channels            = &bus,
        .channel_count       = 1u,
        .wakeup_confirmation = LinSM_WakeupConfirmation,
        .sleep_confirmation  = LinSM_GotoSleepConfirmation};
    static const LinSM_ChannelConfigType ch = {0u, 2u, FALSE, 1u};
    static const LinSM_ConfigType cfg       = {&ch, 1u, 0u, TRUE, TRUE, on_comm_ind, BswM_LinSM_CurrentState, NULL_PTR};
    ComM_ModeType                 current;
    LinSM_ModeType                observed;
    BswM_Init(&bsw);
    Lin_Init(&driver);
    LinIf_Init(&interface_cfg);
    LinSM_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_RequestComMode(0u, COMM_FULL_COMMUNICATION));
    if (target == COMM_FULL_COMMUNICATION)
    {
        LinIf_MainFunction();
        TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_RequestComMode(0u, COMM_NO_COMMUNICATION));
    }
    const uint32 before = comm_ind_count;
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_RequestComMode(0u, target));
    if (target == COMM_FULL_COMMUNICATION)
    {
        LinSM_ChannelDiagStateType state;
        TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetChannelState(0u, &state));
        TEST_ASSERT_EQUAL_UINT8(LINSM_FULL_COM, state.mode);
        TEST_ASSERT_TRUE(state.wakeup_pending);
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_ScheduleRequest(0u, LINIF_NULL_SCHEDULE));
        TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetChannelState(0u, &state));
        TEST_ASSERT_TRUE(state.wakeup_pending);
        TEST_ASSERT_FALSE(state.schedule_pending);
        LinSM_GotoSleepConfirmation(0u, TRUE);
    }
    else
    {
        LinSM_WakeupConfirmation(0u, TRUE);
    }
    TEST_ASSERT_EQUAL_UINT32(before, comm_ind_count);
    LinIf_MainFunction();
    LinSM_MainFunction();
    LinSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(0u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT32(before + 1u, comm_ind_count);
    TEST_ASSERT_EQUAL_UINT8(target, last_comm_mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetCurrentComMode(0u, &current));
    TEST_ASSERT_EQUAL_UINT8(target, current);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMState(0u, &observed));
    TEST_ASSERT_EQUAL_UINT8((target == COMM_FULL_COMMUNICATION) ? LINSM_FULL_COM : LINSM_NO_COM, observed);
}

static void
test_reverse_pending_wakeup(void)
{
    check_reversal(COMM_NO_COMMUNICATION);
}

static void
test_reverse_pending_sleep(void)
{
    check_reversal(COMM_FULL_COMMUNICATION);
}

static void
expect_det(uint32 count, uint8 api, uint8 error)
{
    if (LINSM_DEV_ERROR_DETECT == STD_OFF)
    {
        TEST_ASSERT_EQUAL_UINT32(0u, det_count);
        return;
    }
    TEST_ASSERT_EQUAL_UINT32(count, det_count);
    TEST_ASSERT_EQUAL_UINT8(api, last_det_api);
    TEST_ASSERT_EQUAL_UINT8(error, last_det_error);
}

/* Verifies: SWS_LinSM_00116, 00125, 00128, 00131, 00134, 00137, 00182 */
static void
test_preinit_det(void)
{
    ComM_ModeType mode = COMM_FULL_COMMUNICATION;
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_ScheduleRequest(0u, 1u));
    expect_det(1u, 0x10u, LINSM_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_GetCurrentComMode(0u, &mode));
    expect_det(2u, 0x11u, LINSM_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(COMM_NO_COMMUNICATION, mode);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinSM_RequestComMode(0u, COMM_FULL_COMMUNICATION));
    expect_det(3u, 0x12u, LINSM_E_UNINIT);
    LinSM_ScheduleRequestConfirmation(0u, 1u);
    expect_det(4u, 0x20u, LINSM_E_UNINIT);
    LinSM_WakeupConfirmation(0u, TRUE);
    expect_det(5u, 0x21u, LINSM_E_UNINIT);
    LinSM_GotoSleepConfirmation(0u, TRUE);
    expect_det(6u, 0x22u, LINSM_E_UNINIT);
    LinSM_Init(NULL_PTR);
    expect_det(7u, 0x01u, LINSM_E_INIT_FAILED);
    LinSM_GetVersionInfo(NULL_PTR);
    expect_det(8u, 0x02u, LINSM_E_PARAM_POINTER);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_preinit_det);
    RUN_TEST(test_reverse_pending_wakeup);
    RUN_TEST(test_reverse_pending_sleep);
    RUN_TEST(test_linsm_full_com_schedule_sleep_and_timeout);
    RUN_TEST(test_reject_pending_schedule_overwrite);
    RUN_TEST(test_independent_networks_and_reinitialization);
    RUN_TEST(test_independent_wakeup_timers);
    return UNITY_END();
}
