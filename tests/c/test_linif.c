#include "Det.h"
#include "Lin.h"
#include "LinIf.h"
#include "LinTrcv.h"
#include "Lin_Host.h"
#include "SchM_Lin.h"
#include "SchM_LinIf.h"
#include "SchM_LinTrcv.h"
#include "unity.h"

static uint32 lin_depth = 0u;
static uint32 trcv_depth = 0u;
static uint32 linif_depth = 0u;
static uint32 wakeup_confirms = 0u;
static uint32 sleep_confirms = 0u;
static uint32 sched_confirms = 0u;
static LinIf_SchHandleType last_sched = 0xFFu;
static uint32 tx_confirms = 0u;
static uint32 rx_indications = 0u;
static uint8 last_rx[LIN_MAX_SDU_LENGTH];
static uint32 diag_tx_confirms = 0u;
static uint32 diag_rx_indications = 0u;
static uint8 last_diag_rx[LIN_MAX_SDU_LENGTH];

void SchM_Enter_Lin_LIN_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    ++lin_depth;
}
void SchM_Exit_Lin_LIN_STATE(void) { --lin_depth; }

void SchM_Enter_LinTrcv_LINTRCV_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    ++trcv_depth;
}
void SchM_Exit_LinTrcv_LINTRCV_STATE(void) { --trcv_depth; }

void SchM_Enter_LinIf_LINIF_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    ++linif_depth;
}
void SchM_Exit_LinIf_LINIF_STATE(void) { --linif_depth; }

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    return E_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    return E_OK;
}

static void on_wakeup_confirm(NetworkHandleType ch, boolean ok)
{
    (void)ch;
    TEST_ASSERT_TRUE(ok);
    ++wakeup_confirms;
}

static void on_sleep_confirm(NetworkHandleType ch, boolean ok)
{
    (void)ch;
    TEST_ASSERT_TRUE(ok);
    ++sleep_confirms;
}

static void on_sched_confirm(NetworkHandleType ch, LinIf_SchHandleType sch)
{
    (void)ch;
    ++sched_confirms;
    last_sched = sch;
}

static void on_tx_confirm(PduIdType id, Std_ReturnType res)
{
    (void)id;
    TEST_ASSERT_EQUAL_UINT8(E_OK, res);
    ++tx_confirms;
}

static void on_rx_ind(PduIdType id, const PduInfoType *info)
{
    (void)id;
    ++rx_indications;
    for (PduLengthType i = 0u; i < info->SduLength; ++i) {
        last_rx[i] = info->SduDataPtr[i];
    }
}

static void on_diag_tx(NetworkHandleType ch, Std_ReturnType res)
{
    (void)ch;
    TEST_ASSERT_EQUAL_UINT8(E_OK, res);
    ++diag_tx_confirms;
}

static void on_diag_rx(NetworkHandleType ch, const PduInfoType *info)
{
    (void)ch;
    ++diag_rx_indications;
    for (PduLengthType i = 0u; i < info->SduLength; ++i) {
        last_diag_rx[i] = info->SduDataPtr[i];
    }
}

static Std_ReturnType on_trigger_tx(PduIdType id, PduInfoType *info)
{
    (void)id;
    info->SduDataPtr[0] = 0x5Au;
    info->SduDataPtr[1] = 0xA5u;
    info->SduLength = 2u;
    return E_OK;
}

void setUp(void)
{
    lin_depth = 0u;
    trcv_depth = 0u;
    linif_depth = 0u;
    wakeup_confirms = 0u;
    sleep_confirms = 0u;
    sched_confirms = 0u;
    last_sched = 0xFFu;
    tx_confirms = 0u;
    rx_indications = 0u;
    diag_tx_confirms = 0u;
    diag_rx_indications = 0u;
}

void tearDown(void) { TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth); }

static void test_linif_schedule_unconditional_and_diagnostic_frames(void)
{
    const Lin_ChannelConfigType lin_ch[1] = {{0u, 19200u, TRUE, 0u, NULL_PTR}};
    const Lin_ConfigType lin_cfg = {lin_ch, 1u, TRUE};
    Lin_Init(&lin_cfg);

    const LinTrcv_ChannelConfigType trcv_ch[1] = {{0u, TRUE, TRUE, 0u, NULL_PTR}};
    const LinTrcv_ConfigType trcv_cfg = {trcv_ch, 1u, TRUE, TRUE};
    LinTrcv_Init(&trcv_cfg);

    const LinIf_FrameConfigType frames[4] = {
        {Lin_ComputePid(0x10u),
         LIN_ENHANCED_CS,
         2u,
         LINIF_FRAME_UNCONDITIONAL,
         LINIF_PDU_TX,
         0u,
         10u,
         TRUE},
        {Lin_ComputePid(0x11u),
         LIN_ENHANCED_CS,
         2u,
         LINIF_FRAME_UNCONDITIONAL,
         LINIF_PDU_RX,
         0u,
         11u,
         FALSE},
        {Lin_ComputePid(0x3Cu), LIN_CLASSIC_CS, 8u, LINIF_FRAME_MRF, LINIF_PDU_TX, 1u, 12u, FALSE},
        {Lin_ComputePid(0x3Du), LIN_CLASSIC_CS, 8u, LINIF_FRAME_SRF, LINIF_PDU_RX, 0u, 13u, FALSE},
    };
    const LinIf_ScheduleEntryType entries[4] = {{0u, 1u}, {1u, 1u}, {2u, 1u}, {3u, 1u}};
    const LinIf_ScheduleTableType schedules[2] = {
        {1u, LINIF_RUN_CONTINUOUS, LINIF_START_FROM_BEGINNING, 0u, 2u},
        {2u, LINIF_RUN_ONCE, LINIF_START_FROM_BEGINNING, 2u, 2u},
    };
    const LinIf_ChannelConfigType channels[1] = {{0u, 0u, TRUE, 0u, 0u, 4u, 0u, 2u}};
    const LinIf_ConfigType cfg = {
        channels,
        1u,
        frames,
        4u,
        schedules,
        2u,
        entries,
        4u,
        &on_rx_ind,
        &on_tx_confirm,
        &on_trigger_tx,
        &on_diag_rx,
        &on_diag_tx,
        &on_wakeup_confirm,
        &on_sleep_confirm,
        &on_sched_confirm,
        TRUE};
    LinIf_Init(&cfg);

    /* Reject schedule request while asleep. */
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_ScheduleRequest(0u, 1u));

    /* Wakeup transitions LinTrcv to NORMAL and confirms wakeup. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Wakeup(0u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, wakeup_confirms);
    LinTrcv_TrcvModeType trcv_mode = LINTRCV_TRCV_MODE_SLEEP;
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetTrcvMode(0u, &trcv_mode));
    TEST_ASSERT_EQUAL_INT(LINTRCV_TRCV_MODE_NORMAL, trcv_mode);

    /* Stage slave response for 0x11 and run continuous schedule table 1. */
    const uint8 slave_data[2] = {0x12u, 0x34u};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostSetSlaveResponse(0u, 0x11u, slave_data, 2u, FALSE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 1u));
    LinIf_MainFunction(); /* Switches to table 1, sends TX frame 0x10 */
    TEST_ASSERT_EQUAL_UINT32(1u, sched_confirms);
    TEST_ASSERT_EQUAL_UINT8(1u, last_sched);
    LinIf_MainFunction(); /* Confirms TX 0x10, sends RX header 0x11 */
    TEST_ASSERT_EQUAL_UINT32(1u, tx_confirms);
    LinIf_MainFunction(); /* Delivers RX 0x11, wraps to TX 0x10 */
    TEST_ASSERT_EQUAL_UINT32(1u, rx_indications);
    TEST_ASSERT_EQUAL_HEX8(0x12u, last_rx[0]);
    TEST_ASSERT_EQUAL_HEX8(0x34u, last_rx[1]);

    /* Diagnostic MRF 0x3C + SRF 0x3D on RUN_ONCE schedule table 2. */
    uint8 mrf_req[8] = {0x01u, 0x02u, 0xB2u, 0x00u, 0xFFu, 0xFFu, 0xFFu, 0xFFu};
    PduInfoType mrf_pdu = {mrf_req, NULL_PTR, 8u};
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Transmit(1u, &mrf_pdu));
    const uint8 srf_resp[8] = {0x01u, 0x06u, 0xF2u, 0x34u, 0x56u, 0x78u, 0x9Au, 0xBCu};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostSetSlaveResponse(0u, 0x3Du, srf_resp, 8u, FALSE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 2u));
    LinIf_MainFunction(); /* Switches to table 2, sends MRF 0x3C */
    LinIf_MainFunction(); /* Confirms MRF, sends SRF 0x3D, RUN_ONCE ends -> NULL_SCHEDULE */
    TEST_ASSERT_EQUAL_UINT32(1u, diag_tx_confirms);
    TEST_ASSERT_EQUAL_UINT8(LINIF_NULL_SCHEDULE, last_sched);
    LinIf_MainFunction(); /* Delivers SRF 0x3D */
    TEST_ASSERT_EQUAL_UINT32(1u, diag_rx_indications);
    TEST_ASSERT_EQUAL_HEX8(0xF2u, last_diag_rx[2]);

    /* Sleep transitions LinTrcv to SLEEP and confirms sleep. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GotoSleep(0u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, sleep_confirms);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetTrcvMode(0u, &trcv_mode));
    TEST_ASSERT_EQUAL_INT(LINTRCV_TRCV_MODE_SLEEP, trcv_mode);
}

static uint32 linif_observed_frames;
static LinIf_SlotContextType linif_last_slot_ctx;

static void on_linif_bus_event(const Lin_BusEventType *event)
{
    if ((event != NULL_PTR) && (event->is_sleep_frame == FALSE)) {
        ++linif_observed_frames;
        (void)LinIf_GetCurrentSlotContext(event->channel, &linif_last_slot_ctx);
    }
}

static void test_linif_slot_context_and_idle_mrf_skips_frame(void)
{
    static const Lin_ChannelConfigType lin_ch[1] = {{0u, 19200u, TRUE, 0x01u, NULL_PTR}};
    static const Lin_ConfigType lin_cfg = {lin_ch, 1u, TRUE};
    static const LinTrcv_ChannelConfigType trcv_ch[1] = {{0u, TRUE, TRUE, 0x01u, NULL_PTR}};
    static const LinTrcv_ConfigType trcv_cfg = {trcv_ch, 1u, TRUE, TRUE};
    static const LinIf_FrameConfigType frames[2] = {
        {0x3Cu, LIN_CLASSIC_CS, 8u, LINIF_FRAME_MRF, LINIF_PDU_TX, 1u, 1u, FALSE},
        {0x7Du, LIN_CLASSIC_CS, 8u, LINIF_FRAME_SRF, LINIF_PDU_RX, 0u, 0u, FALSE}};
    static const LinIf_ScheduleEntryType entries[2] = {{0u, 1u}, {1u, 1u}};
    static const LinIf_ScheduleTableType tables[1] = {
        {2u, LINIF_RUN_ONCE, LINIF_START_FROM_BEGINNING, 0u, 2u}};
    static const LinIf_ChannelConfigType if_ch[1] = {{0u, 0u, TRUE, 0u, 0u, 2u, 0u, 1u}};
    static const LinIf_ConfigType if_cfg = {
        if_ch,
        1u,
        frames,
        2u,
        tables,
        1u,
        entries,
        2u,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        TRUE};

    Lin_Init(&lin_cfg);
    LinTrcv_Init(&trcv_cfg);
    LinIf_Init(&if_cfg);
    linif_observed_frames = 0u;
    Lin_HostRegisterEventObserver(&on_linif_bus_event);

    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Wakeup(0u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 2u));

    /* Idle MRF slot (no staged diagnostic request) must NOT emit a bus frame. */
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(0u, linif_observed_frames);

    /* Next slot is SRF (entry 1 of RUN_ONCE table 2): emits real frame with slot context (2, 1),
     * then transitions active_schedule to NULL_SCHEDULE. */
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, linif_observed_frames);
    TEST_ASSERT_EQUAL_UINT8(TRUE, linif_last_slot_ctx.valid);
    TEST_ASSERT_EQUAL_UINT8(2u, linif_last_slot_ctx.schedule_handle);
    TEST_ASSERT_EQUAL_UINT16(1u, linif_last_slot_ctx.entry_index);

    LinIf_ChannelRuntimeStateType rt_st;
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &rt_st));
    TEST_ASSERT_EQUAL_UINT8(TRUE, rt_st.operational);
    TEST_ASSERT_EQUAL_UINT8(LINIF_NULL_SCHEDULE, rt_st.active_schedule);
    TEST_ASSERT_EQUAL_UINT8(TRUE, rt_st.has_last_slot);
    TEST_ASSERT_EQUAL_UINT8(2u, rt_st.last_schedule);
    TEST_ASSERT_EQUAL_UINT16(1u, rt_st.last_entry);
    Lin_HostRegisterEventObserver(NULL_PTR);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_linif_schedule_unconditional_and_diagnostic_frames);
    RUN_TEST(test_linif_slot_context_and_idle_mrf_skips_frame);
    return UNITY_END();
}
