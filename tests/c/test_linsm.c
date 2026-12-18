#include "BswM.h"
#include "BswM_LinSM.h"
#include "Det.h"
#include "Lin.h"
#include "LinIf.h"
#include "LinSM.h"
#include "LinSM_Cbk.h"
#include "SchM_BswM.h"
#include "SchM_Lin.h"
#include "SchM_LinIf.h"
#include "SchM_LinSM.h"
#include "SchM_LinTrcv.h"
#include "unity.h"

static uint32 area_depth = 0u;
static uint32 runtime_errors = 0u;
static uint32 comm_ind_count = 0u;
static ComM_ModeType last_comm_mode = COMM_NO_COMMUNICATION;

void SchM_Enter_Lin_LIN_STATE(void) { ++area_depth; }
void SchM_Exit_Lin_LIN_STATE(void) { --area_depth; }
void SchM_Enter_LinTrcv_LINTRCV_STATE(void) { ++area_depth; }
void SchM_Exit_LinTrcv_LINTRCV_STATE(void) { --area_depth; }
void SchM_Enter_LinIf_LINIF_STATE(void) { ++area_depth; }
void SchM_Exit_LinIf_LINIF_STATE(void) { --area_depth; }
void SchM_Enter_LinSM_LINSM_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++area_depth;
}
void SchM_Exit_LinSM_LINSM_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(1u, area_depth);
    --area_depth;
}
void SchM_Enter_BswM_BSWM_STATE(void) { ++area_depth; }
void SchM_Exit_BswM_BSWM_STATE(void) { --area_depth; }

/* Unused BswM DCM CommControl hooks satisfied so BswM.c links standalone. */
void Com_IpduGroupStart(uint16 group_id, boolean initialize)
{
    (void)group_id;
    (void)initialize;
}
void Com_IpduGroupStop(uint16 group_id) { (void)group_id; }
void Com_EnableReceptionDM(uint16 group_id) { (void)group_id; }
void CanNm_SetRxDisabled(NetworkHandleType network, boolean disabled)
{
    (void)network;
    (void)disabled;
}
Std_ReturnType Nm_DisableCommunication(NetworkHandleType network)
{
    (void)network;
    return E_OK;
}
Std_ReturnType Nm_EnableCommunication(NetworkHandleType network)
{
    (void)network;
    return E_OK;
}

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    return E_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++runtime_errors;
    return E_OK;
}

static void on_comm_ind(NetworkHandleType ch, ComM_ModeType mode)
{
    (void)ch;
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++comm_ind_count;
    last_comm_mode = mode;
}

void setUp(void)
{
    area_depth = 0u;
    runtime_errors = 0u;
    comm_ind_count = 0u;
    last_comm_mode = COMM_NO_COMMUNICATION;
}

void tearDown(void) { TEST_ASSERT_EQUAL_UINT32(0u, area_depth); }

static void test_linsm_full_com_schedule_sleep_and_timeout(void)
{
    const NetworkHandleType bswm_channels[1] = {0u};
    const BswM_ConfigType bswm_cfg = {bswm_channels, 1u, NULL_PTR, NULL_PTR};
    BswM_Init(&bswm_cfg);

    const Lin_ChannelConfigType lin_ch[1] = {{0u, 19200u, TRUE, 0u, NULL_PTR}};
    const Lin_ConfigType lin_cfg = {lin_ch, 1u, TRUE};
    Lin_Init(&lin_cfg);

    const LinIf_FrameConfigType frames[1] = {
        {Lin_ComputePid(0x20u),
         LIN_ENHANCED_CS,
         2u,
         LINIF_FRAME_UNCONDITIONAL,
         LINIF_PDU_TX,
         0u,
         0u,
         FALSE}};
    const LinIf_ScheduleEntryType entries[1] = {{0u, 1u}};
    const LinIf_ScheduleTableType schedules[1] = {
        {1u, LINIF_RUN_CONTINUOUS, LINIF_START_FROM_BEGINNING, 0u, 1u}};
    const LinIf_ChannelConfigType linif_ch[1] = {{0u, 0u, FALSE, 0u, 0u, 1u, 0u, 1u}};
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

    const LinSM_ChannelConfigType linsm_ch[1] = {{0u, 2u, FALSE, 1u}};
    const LinSM_ConfigType linsm_cfg = {
        linsm_ch,
        1u,
        1u,
        TRUE,
        TRUE,
        &on_comm_ind,
        &BswM_LinSM_CurrentState,
        &BswM_LinSM_CurrentSchedule};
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

    LinSM_ModeType bswm_state = LINSM_NO_COM;
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMState(0u, &bswm_state));
    TEST_ASSERT_EQUAL_UINT8(LINSM_FULL_COM, bswm_state);

    /* Schedule request confirmed to BswM. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_ScheduleRequest(0u, 1u));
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
    LinSM_MainFunction();
    LinSM_MainFunction(); /* Retry 1 */
    TEST_ASSERT_EQUAL_UINT32(0u, runtime_errors);
    LinSM_MainFunction();
    LinSM_MainFunction(); /* Timeout exhausted -> runtime error + NO_COM */
    TEST_ASSERT_EQUAL_UINT32(1u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinSM_GetCurrentComMode(0u, &cur));
    TEST_ASSERT_EQUAL_UINT8(COMM_NO_COMMUNICATION, cur);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMState(0u, &bswm_state));
    TEST_ASSERT_EQUAL_UINT8(LINSM_NO_COM, bswm_state);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMSchedule(0u, &bswm_sched));
    TEST_ASSERT_EQUAL_UINT8(LINIF_NULL_SCHEDULE, bswm_sched);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_linsm_full_com_schedule_sleep_and_timeout);
    return UNITY_END();
}
