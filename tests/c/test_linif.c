#include "Det.h"
#include "Lin.h"
#include "LinIf.h"
#include "LinIf_Cfg.h"
#include "LinTrcv.h"
#include "Lin_Host.h"
#include "SchM_Lin.h"
#include "SchM_LinIf.h"
#include "SchM_LinTrcv.h"
#include "unity.h"

static uint32              det_count;
static uint8               last_det_error;
static uint32              lin_depth       = 0u;
static uint32              trcv_depth      = 0u;
static uint32              linif_depth     = 0u;
static uint32              wakeup_confirms = 0u;
static uint32              sleep_confirms  = 0u;
static uint32              sched_confirms  = 0u;
static LinIf_SchHandleType last_sched      = 0xFFu;
static uint32              tx_confirms     = 0u;
static uint32              triggers;
static uint32              observed_slots;
static Lin_BusEventType    last_frame;

static boolean refuse_tx;
static uint32  response_errors;
static uint32  rx_indications = 0u;
static uint8   last_rx[LIN_MAX_SDU_LENGTH];
static uint32  diag_tx_confirms    = 0u;
static uint32  diag_rx_indications = 0u;
static uint8   last_diag_rx[LIN_MAX_SDU_LENGTH];

static void
capture_frame(const Lin_BusEventType *event)
{
    ++observed_slots;
    last_frame = *event;
}

void
SchM_Enter_Lin_LIN_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    ++lin_depth;
}
void
SchM_Exit_Lin_LIN_STATE(void)
{
    --lin_depth;
}

void
SchM_Enter_LinTrcv_LINTRCV_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    ++trcv_depth;
}
void
SchM_Exit_LinTrcv_LINTRCV_STATE(void)
{
    --trcv_depth;
}

void
SchM_Enter_LinIf_LINIF_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    ++linif_depth;
}
void
SchM_Exit_LinIf_LINIF_STATE(void)
{
    --linif_depth;
}

static uint8 last_det_api;

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)InstanceId;
    last_det_api = ApiId;
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    if (ModuleId == LINTRCV_MODULE_ID)
    {
        TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_INVALID_TRCV_OPMODE, ErrorId);
        return E_OK;
    }
    TEST_ASSERT_EQUAL_UINT16(LINIF_MODULE_ID, ModuleId);
    last_det_error = ErrorId;
    ++det_count;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)InstanceId;
    (void)ApiId;
    TEST_ASSERT_EQUAL_UINT16(LINIF_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_RESPONSE, ErrorId);
    ++response_errors;
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
    return E_OK;
}

static void
on_wakeup_confirm(NetworkHandleType ch, boolean ok)
{
    (void)ch;
    TEST_ASSERT_TRUE(ok);
    ++wakeup_confirms;
}

static void
on_sleep_confirm(NetworkHandleType ch, boolean ok)
{
    (void)ch;
    TEST_ASSERT_TRUE(ok);
    ++sleep_confirms;
}

static void
on_sched_confirm(NetworkHandleType ch, LinIf_SchHandleType sch)
{
    (void)ch;
    ++sched_confirms;
    last_sched = sch;
}

static void
on_tx_confirm(PduIdType id, Std_ReturnType res)
{
    (void)id;
    TEST_ASSERT_EQUAL_UINT8(E_OK, res);
    ++tx_confirms;
}

static void
on_rx_ind(PduIdType id, const PduInfoType *info)
{
    (void)id;
    ++rx_indications;
    for (PduLengthType i = 0u; i < info->SduLength; ++i)
    {
        last_rx[i] = info->SduDataPtr[i];
    }
}

static void
on_diag_tx(NetworkHandleType ch, Std_ReturnType res)
{
    (void)ch;
    TEST_ASSERT_EQUAL_UINT8(E_OK, res);
    ++diag_tx_confirms;
}

static void
on_diag_rx(NetworkHandleType ch, const PduInfoType *info)
{
    (void)ch;
    ++diag_rx_indications;
    for (PduLengthType i = 0u; i < info->SduLength; ++i)
    {
        last_diag_rx[i] = info->SduDataPtr[i];
    }
}

static Std_ReturnType
on_trigger_tx(PduIdType id, PduInfoType *info)
{
    TEST_ASSERT_EQUAL_UINT16(10u, id);
    TEST_ASSERT_NOT_NULL(info->SduDataPtr);
    TEST_ASSERT_EQUAL_UINT16(2u, info->SduLength);
    ++triggers;
    if (refuse_tx)
    {
        return E_NOT_OK;
    }
    info->SduDataPtr[0] = 0x5Au;
    info->SduDataPtr[1] = 0xA5u;
    info->SduLength     = 2u;
    return E_OK;
}

void
setUp(void)
{
    det_count           = 0u;
    triggers            = 0u;
    observed_slots      = 0u;
    refuse_tx           = FALSE;
    response_errors     = 0u;
    lin_depth           = 0u;
    trcv_depth          = 0u;
    linif_depth         = 0u;
    wakeup_confirms     = 0u;
    sleep_confirms      = 0u;
    sched_confirms      = 0u;
    last_sched          = 0xFFu;
    tx_confirms         = 0u;
    rx_indications      = 0u;
    diag_tx_confirms    = 0u;
    diag_rx_indications = 0u;
}

void
tearDown(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, lin_depth + trcv_depth + linif_depth);
}

/* Verifies: SWS_LinIf_00023, 00028, 00033, 00128, 00225, 00226 */
/* Verifies: SWS_LinIf_00231, 00233, 00263, 00373, 00389, 00419 */
/* Verifies: SWS_LinIf_00105, 00478, 00488, 00495, 00496, 00541, 00557, 00706 */
static void
test_linif_schedule_unconditional_and_diagnostic_frames(void)
{
    const Lin_ChannelConfigType lin_ch[1] = {
        {0u, 19200u, TRUE, 0u, NULL_PTR}
    };
    const Lin_ConfigType lin_cfg = {lin_ch, 1u, TRUE};
    Lin_Init(&lin_cfg);

    const LinTrcv_ChannelConfigType trcv_ch[1] = {
        {0u, TRUE, TRUE, 0u, NULL_PTR}
    };
    const LinTrcv_ConfigType trcv_cfg = {trcv_ch, 1u, TRUE, TRUE};
    LinTrcv_Init(&trcv_cfg);

    const LinIf_FrameConfigType frames[4] = {
        {Lin_ComputePid(0x10u), LIN_ENHANCED_CS, 2u, LINIF_FRAME_UNCONDITIONAL, LINIF_PDU_TX, 0u, 10u, TRUE,  0u                          },
        {Lin_ComputePid(0x11u),
         LIN_ENHANCED_CS,                        2u,
         LINIF_FRAME_UNCONDITIONAL,                                             LINIF_PDU_RX,
         0u,                                                                                      11u,
         FALSE,                                                                                               LINIF_INVALID_TX_BUFFER_SLOT},
        {Lin_ComputePid(0x3Cu), LIN_CLASSIC_CS,  8u, LINIF_FRAME_MRF,           LINIF_PDU_TX, 1u, 12u, FALSE, 1u                          },
        {Lin_ComputePid(0x3Du),
         LIN_CLASSIC_CS,                         8u,
         LINIF_FRAME_SRF,                                                       LINIF_PDU_RX,
         0u,                                                                                      13u,
         FALSE,                                                                                               LINIF_INVALID_TX_BUFFER_SLOT},
    };
    const LinIf_ScheduleEntryType entries[4] = {
        {0u, 1u},
        {1u, 1u},
        {2u, 1u},
        {3u, 1u}
    };
    const LinIf_ScheduleTableType schedules[2] = {
        {1u, LINIF_RUN_CONTINUOUS, LINIF_START_FROM_BEGINNING, 0u, 2u},
        {2u, LINIF_RUN_ONCE,       LINIF_START_FROM_BEGINNING, 2u, 2u},
    };
    const LinIf_ChannelConfigType channels[1] = {
        {0u, 0u, TRUE, 0u, 0u, 4u, 0u, 2u}
    };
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
    Lin_HostRegisterEventObserver(&capture_frame);
    LinIf_Init(&cfg);
    LinIf_ChannelRuntimeStateType state;
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &state));
    TEST_ASSERT_FALSE(state.operational);
    TEST_ASSERT_EQUAL_UINT8(LINIF_NULL_SCHEDULE, state.active_schedule);

    /* Reject schedule request while asleep. */
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_ScheduleRequest(0u, 1u));

    /* Wakeup transitions LinTrcv to NORMAL and confirms wakeup. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Wakeup(0u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, wakeup_confirms);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &state));
    TEST_ASSERT_TRUE(state.operational);
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(0u, triggers);
    TEST_ASSERT_EQUAL_UINT32(0u, observed_slots);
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
    TEST_ASSERT_EQUAL_UINT32(1u, triggers);
    TEST_ASSERT_EQUAL_UINT32(1u, observed_slots);
    TEST_ASSERT_EQUAL_HEX8(0x50u, last_frame.pid);
    TEST_ASSERT_TRUE(last_frame.has_wire_bytes);
    TEST_ASSERT_EQUAL_HEX8(0x5Au, last_frame.sdu[0]);
    TEST_ASSERT_EQUAL_HEX8(0xA5u, last_frame.sdu[1]);
    LinIf_MainFunction(); /* Confirms TX 0x10, sends RX header 0x11 */
    TEST_ASSERT_EQUAL_UINT32(1u, tx_confirms);
    LinIf_MainFunction(); /* Delivers RX 0x11, wraps to TX 0x10 */
    TEST_ASSERT_EQUAL_UINT32(1u, rx_indications);
    TEST_ASSERT_EQUAL_HEX8(0x12u, last_rx[0]);
    TEST_ASSERT_EQUAL_HEX8(0x34u, last_rx[1]);
    TEST_ASSERT_EQUAL_UINT32(2u, triggers);

    /* A corrupt response must not reach the upper layer. Refuse the next TX. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostSetSlaveResponse(0u, 0x11u, slave_data, 2u, TRUE));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(4u, observed_slots);
    refuse_tx = TRUE;
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, response_errors);
    TEST_ASSERT_EQUAL_UINT32(1u, rx_indications);
    TEST_ASSERT_EQUAL_UINT32(3u, triggers);
    TEST_ASSERT_EQUAL_UINT32(4u, observed_slots);
    uint8 *data = NULL_PTR;
    TEST_ASSERT_EQUAL_INT(LIN_RX_ERROR, Lin_GetStatus(0u, &data));

    /* Diagnostic MRF 0x3C + SRF 0x3D on RUN_ONCE schedule table 2. */
    uint8       mrf_req[8] = {0x01u, 0x02u, 0xB2u, 0x00u, 0xFFu, 0xFFu, 0xFFu, 0xFFu};
    PduInfoType mrf_pdu    = {mrf_req, NULL_PTR, 8u};
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Transmit(1u, &mrf_pdu));
    const uint8 srf_resp[8] = {0x01u, 0x06u, 0xF2u, 0x34u, 0x56u, 0x78u, 0x9Au, 0xBCu};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostSetSlaveResponse(0u, 0x3Du, srf_resp, 8u, FALSE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 2u));
    LinIf_MainFunction(); /* Switches to table 2, sends MRF 0x3C */
    TEST_ASSERT_EQUAL_UINT8(2u, last_sched);
    TEST_ASSERT_EQUAL_HEX8(0x3Cu, last_frame.pid);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(mrf_req, last_frame.sdu, 8u);
    TEST_ASSERT_EQUAL_UINT32(2u, tx_confirms);
    LinIf_MainFunction(); /* Confirms MRF, sends SRF 0x3D, last RUN_ONCE slot */
    TEST_ASSERT_EQUAL_HEX8(0x7Du, last_frame.pid);
    TEST_ASSERT_EQUAL_UINT32(1u, diag_tx_confirms);
    TEST_ASSERT_EQUAL_UINT8(2u, last_sched);
    refuse_tx = FALSE;
    LinIf_MainFunction(); /* Delivers SRF and restarts the continuous table. */
    TEST_ASSERT_EQUAL_UINT8(1u, last_sched);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &state));
    TEST_ASSERT_EQUAL_UINT16(0u, state.last_entry);
    TEST_ASSERT_EQUAL_UINT32(1u, diag_rx_indications);
    TEST_ASSERT_EQUAL_HEX8(0xF2u, last_diag_rx[2]);

    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 1u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(1u, last_sched);

    /* Sleep transitions LinTrcv to SLEEP and confirms sleep. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GotoSleep(0u));
    LinIf_MainFunction();
    Lin_HostRegisterEventObserver(NULL_PTR);
    TEST_ASSERT_TRUE(last_frame.is_sleep_frame);
    TEST_ASSERT_EQUAL_UINT32(1u, sleep_confirms);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &state));
    TEST_ASSERT_FALSE(state.operational);
    TEST_ASSERT_EQUAL_UINT8(LINIF_NULL_SCHEDULE, state.active_schedule);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetTrcvMode(0u, &trcv_mode));
    TEST_ASSERT_EQUAL_INT(LINTRCV_TRCV_MODE_SLEEP, trcv_mode);
}

static uint32                linif_observed_frames;
static LinIf_SlotContextType linif_last_slot_ctx;

static void
on_linif_bus_event(const Lin_BusEventType *event)
{
    if ((event != NULL_PTR) && (event->is_sleep_frame == FALSE))
    {
        ++linif_observed_frames;
        (void)LinIf_GetCurrentSlotContext(event->channel, &linif_last_slot_ctx);
    }
}

static void
test_linif_slot_context_and_idle_mrf_skips_frame(void)
{
    static const Lin_ChannelConfigType lin_ch[1] = {
        {0u, 19200u, TRUE, 0x01u, NULL_PTR}
    };
    static const Lin_ConfigType            lin_cfg    = {lin_ch, 1u, TRUE};
    static const LinTrcv_ChannelConfigType trcv_ch[1] = {
        {0u, TRUE, TRUE, 0x01u, NULL_PTR}
    };
    static const LinTrcv_ConfigType    trcv_cfg  = {trcv_ch, 1u, TRUE, TRUE};
    static const LinIf_FrameConfigType frames[2] = {
        {0x3Cu, LIN_CLASSIC_CS, 8u, LINIF_FRAME_MRF, LINIF_PDU_TX, 1u, 1u, FALSE, 0u                          },
        {0x7Du, LIN_CLASSIC_CS, 8u, LINIF_FRAME_SRF, LINIF_PDU_RX, 0u, 0u, FALSE, LINIF_INVALID_TX_BUFFER_SLOT}
    };
    static const LinIf_ScheduleEntryType entries[2] = {
        {0u, 1u},
        {1u, 1u}
    };
    static const LinIf_ScheduleTableType tables[1] = {
        {2u, LINIF_RUN_ONCE, LINIF_START_FROM_BEGINNING, 0u, 2u}
    };
    static const LinIf_ChannelConfigType if_ch[1] = {
        {0u, 0u, TRUE, 0u, 0u, 2u, 0u, 1u}
    };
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
     * then transitions to NULL_SCHEDULE at the next boundary. */
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, linif_observed_frames);
    TEST_ASSERT_EQUAL_UINT8(TRUE, linif_last_slot_ctx.valid);
    TEST_ASSERT_EQUAL_UINT8(2u, linif_last_slot_ctx.schedule_handle);
    TEST_ASSERT_EQUAL_UINT16(1u, linif_last_slot_ctx.entry_index);

    LinIf_MainFunction();
    LinIf_ChannelRuntimeStateType rt_st;
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &rt_st));
    TEST_ASSERT_EQUAL_UINT8(TRUE, rt_st.operational);
    TEST_ASSERT_EQUAL_UINT8(LINIF_NULL_SCHEDULE, rt_st.active_schedule);
    TEST_ASSERT_EQUAL_UINT8(TRUE, rt_st.has_last_slot);
    TEST_ASSERT_EQUAL_UINT8(2u, rt_st.last_schedule);
    TEST_ASSERT_EQUAL_UINT16(1u, rt_st.last_entry);
    Lin_HostRegisterEventObserver(NULL_PTR);
}

/* Verifies: SWS_LinIf_00539, 00546, 00549, 00563, 00564, 00565, 00570 */
/* Verifies: SWS_LinIf_00571, 00573, 00575, 00595, 00640 */
static void
test_channel_pointer_and_pdu_errors(void)
{
    static const LinIf_ChannelConfigType channels[] = {
        {0u, 0u, TRUE, 0u, 0u, 0u, 0u, 0u}
    };
    static const LinIf_ConfigType cfg = {.channels = channels, .channel_count = 1u, .dev_error_detect = TRUE};
    LinTrcv_TrcvModeType          mode;
    LinTrcv_TrcvWakeupReasonType  reason;
    uint8                         byte = 0u;
    const PduInfoType             info = {&byte, NULL_PTR, 1u};
    LinIf_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_ScheduleRequest(1u, 0u));
    TEST_ASSERT_EQUAL_UINT32(1u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_NONEXISTENT_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_GotoSleep(1u));
    TEST_ASSERT_EQUAL_UINT32(2u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_NONEXISTENT_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_Wakeup(1u));
    TEST_ASSERT_EQUAL_UINT32(3u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_NONEXISTENT_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_SetTrcvMode(1u, LINTRCV_TRCV_MODE_SLEEP));
    TEST_ASSERT_EQUAL_UINT32(4u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_NONEXISTENT_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_GetTrcvMode(1u, &mode));
    TEST_ASSERT_EQUAL_UINT32(5u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_NONEXISTENT_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_GetTrcvWakeupReason(1u, &reason));
    TEST_ASSERT_EQUAL_UINT32(6u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_NONEXISTENT_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_SetTrcvWakeupMode(1u, LINTRCV_WUMODE_CLEAR));
    TEST_ASSERT_EQUAL_UINT32(7u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_NONEXISTENT_CHANNEL, last_det_error);
    LinIf_GetVersionInfo(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT32(8u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_PARAM_POINTER, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_Transmit(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT32(9u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_PARAM_POINTER, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_GetTrcvMode(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT32(10u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_PARAM_POINTER, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_GetTrcvWakeupReason(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT32(11u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_PARAM_POINTER, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_Transmit(9u, &info));
    TEST_ASSERT_EQUAL_UINT32(12u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_PARAMETER, last_det_error);
}

/* Verifies: SWS_LinIf_00290, 00386, 00536, 00538, 00540, 00548 */
static void
test_separate_networks_and_transceiver_mapping(void)
{
    static const Lin_ChannelConfigType lin[] = {
        {0u, 19200u, FALSE, 0u, NULL_PTR},
        {1u, 19200u, FALSE, 0u, NULL_PTR}
    };
    static const Lin_ConfigType            driver = {lin, 2u, TRUE};
    static const LinTrcv_ChannelConfigType trcv[] = {
        {0u, TRUE, FALSE, 0u, NULL_PTR},
        {1u, TRUE, FALSE, 0u, NULL_PTR}
    };
    static const LinTrcv_ConfigType      transceivers = {trcv, 2u, TRUE, FALSE};
    static const LinIf_ChannelConfigType channels[]   = {
        {3u, 0u, TRUE, 1u, 0u, 0u, 0u, 0u},
        {4u, 1u, TRUE, 0u, 0u, 0u, 0u, 0u}
    };
    static const LinIf_ConfigType cfg = {.channels = channels, .channel_count = 2u, .dev_error_detect = TRUE};
    LinIf_ChannelRuntimeStateType state;
    LinTrcv_TrcvModeType          mode;
    LinTrcv_TrcvWakeupReasonType  reason;
    Lin_Init(&driver);
    LinTrcv_Init(&transceivers);
    LinIf_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Wakeup(3u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Wakeup(4u));
    LinIf_MainFunctionChannel(3u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(3u, &state));
    TEST_ASSERT_TRUE(state.operational);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(4u, &state));
    TEST_ASSERT_FALSE(state.operational);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetTrcvWakeupReason(3u, &reason));
    TEST_ASSERT_EQUAL_INT(LINTRCV_WU_INTERNALLY, reason);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_SetTrcvMode(3u, LINTRCV_TRCV_MODE_STANDBY));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_GetOpMode(1u, &mode));
    TEST_ASSERT_EQUAL_INT(LINTRCV_TRCV_MODE_STANDBY, mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_INT(LINTRCV_TRCV_MODE_SLEEP, mode);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_SetTrcvMode(3u, (LinTrcv_TrcvModeType)99u));
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_TRCV_INV_MODE, last_det_error);
}

static void
test_tx_slot_boundary_and_invalid_mappings(void)
{
    static const Lin_ChannelConfigType lin[] = {
        {0u, 19200u, FALSE, 0u, NULL_PTR}
    };
    static const Lin_ConfigType          driver     = {lin, 1u, TRUE};
    static const LinIf_ChannelConfigType channels[] = {
        {0u, 0u, FALSE, 0u, 0u, 2u, 0u, 1u}
    };
    static const LinIf_ScheduleEntryType entries[] = {
        {0u, 1u}
    };
    static const LinIf_ScheduleTableType tables[] = {
        {1u, LINIF_RUN_CONTINUOUS, LINIF_START_FROM_BEGINNING, 0u, 1u}
    };
    static LinIf_FrameConfigType frames[] = {
        {0x50u, LIN_ENHANCED_CS, 2u, LINIF_FRAME_UNCONDITIONAL, LINIF_PDU_TX, 7u, 10u, FALSE, 31u},
        {0x3Cu, LIN_CLASSIC_CS,  8u, LINIF_FRAME_MRF,           LINIF_PDU_TX, 8u, 12u, FALSE, 31u}
    };
    static const LinIf_ConfigType cfg = {
        .channels         = channels,
        .channel_count    = 1u,
        .frames           = frames,
        .frame_count      = 2u,
        .schedules        = tables,
        .schedule_count   = 1u,
        .entries          = entries,
        .entry_count      = 1u,
        .tx_confirmation  = &on_tx_confirm,
        .dev_error_detect = TRUE};
    uint8       bytes[] = {0x12u, 0x34u};
    PduInfoType info    = {bytes, NULL_PTR, 2u};
    Lin_Init(&driver);
    Lin_HostRegisterEventObserver(&capture_frame);
    LinIf_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(LINIF_E_INIT_FAILED, last_det_error);
    frames[1].tx_buffer_slot = LINIF_MAX_TX_BUFFERS;
    LinIf_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT32(2u, det_count);
    frames[1].tx_buffer_slot = 0u;
    frames[1].tx_pdu_id      = 7u;
    LinIf_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT32(3u, det_count);
    frames[1].tx_pdu_id = 8u;
    LinIf_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT32(3u, det_count);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Wakeup(0u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 1u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(0u, observed_slots);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Transmit(7u, &info));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, observed_slots);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(bytes, last_frame.sdu, 2u);

    /* Fault injection after init exercises the read and write guards independently of validation. */
    frames[0].tx_buffer_slot = LINIF_MAX_TX_BUFFERS;
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_Transmit(7u, &info));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, tx_confirms);
    TEST_ASSERT_EQUAL_UINT32(1u, observed_slots);
    frames[0].tx_buffer_slot = LINIF_INVALID_TX_BUFFER_SLOT;
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(1u, observed_slots);
}

static void
expect_det(uint32 count, uint8 api, uint8 error)
{
    if (LINIF_DEV_ERROR_DETECT == STD_OFF)
    {
        TEST_ASSERT_EQUAL_UINT32(0u, det_count);
        return;
    }
    TEST_ASSERT_EQUAL_UINT32(count, det_count);
    TEST_ASSERT_EQUAL_UINT8(api, last_det_api);
    TEST_ASSERT_EQUAL_UINT8(error, last_det_error);
}

static void
test_preinit_det(void)
{
    LinTrcv_TrcvModeType         mode;
    LinTrcv_TrcvWakeupReasonType reason;
    PduInfoType                  info = {0};
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_ScheduleRequest(0u, 1u));
    expect_det(1u, 0x05u, LINIF_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_GotoSleep(0u));
    expect_det(2u, 0x06u, LINIF_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_Wakeup(0u));
    expect_det(3u, 0x07u, LINIF_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_SetTrcvMode(0u, LINTRCV_TRCV_MODE_NORMAL));
    expect_det(4u, 0x08u, LINIF_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_GetTrcvMode(0u, &mode));
    expect_det(5u, 0x09u, LINIF_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_GetTrcvWakeupReason(0u, &reason));
    expect_det(6u, 0x0Au, LINIF_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_SetTrcvWakeupMode(0u, LINTRCV_WUMODE_ENABLE));
    expect_det(7u, 0x0Bu, LINIF_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinIf_Transmit(0u, &info));
    expect_det(8u, 0x49u, LINIF_E_UNINIT);
    LinIf_Init(NULL_PTR);
    expect_det(9u, 0x01u, LINIF_E_INIT_FAILED);
    LinIf_GetVersionInfo(NULL_PTR);
    expect_det(10u, 0x03u, LINIF_E_PARAM_POINTER);
}

/* Verifies: SWS_LinIf_00393, 00397, 00444, 00485 */
static void
test_continue_and_pending_schedule(void)
{
    static const Lin_ChannelConfigType lin[] = {
        {0u, 19200u, FALSE, 0u, NULL_PTR}
    };
    static const Lin_ConfigType          driver     = {lin, 1u, TRUE};
    static const LinIf_ChannelConfigType channels[] = {
        {0u, 0u, FALSE, 0u, 0u, 1u, 0u, 2u}
    };
    static const LinIf_ScheduleEntryType entries[] = {
        {0u, 1u},
        {0u, 1u}
    };
    static const LinIf_ScheduleTableType tables[] = {
        {1u, LINIF_RUN_CONTINUOUS, LINIF_CONTINUE_AT_IT_POINT, 0u, 2u},
        {2u, LINIF_RUN_ONCE,       LINIF_START_FROM_BEGINNING, 0u, 2u}
    };
    static const LinIf_FrameConfigType frames[] = {
        {0x50u,
         LIN_ENHANCED_CS, 2u,
         LINIF_FRAME_UNCONDITIONAL, LINIF_PDU_RX,
         7u, 10u,
         FALSE, LINIF_INVALID_TX_BUFFER_SLOT}
    };
    static const LinIf_ConfigType cfg = {
        .channels         = channels,
        .channel_count    = 1u,
        .frames           = frames,
        .frame_count      = 1u,
        .schedules        = tables,
        .schedule_count   = 2u,
        .entries          = entries,
        .entry_count      = 2u,
        .dev_error_detect = TRUE};
    LinIf_ChannelRuntimeStateType state;
    Lin_Init(&driver);
    LinIf_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_Wakeup(0u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 1u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 2u));
    LinIf_MainFunction();
    LinIf_MainFunction();
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &state));
    TEST_ASSERT_EQUAL_UINT8(1u, state.active_schedule);
    TEST_ASSERT_EQUAL_UINT16(0u, state.next_entry);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 2u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 1u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &state));
    TEST_ASSERT_EQUAL_UINT8(2u, state.last_schedule);
    TEST_ASSERT_EQUAL_UINT16(1u, state.last_entry);
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &state));
    TEST_ASSERT_EQUAL_UINT8(1u, state.active_schedule);
    TEST_ASSERT_EQUAL_UINT16(1u, state.next_entry);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, 2u));
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_ScheduleRequest(0u, LINIF_NULL_SCHEDULE));
    LinIf_MainFunction();
    LinIf_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinIf_GetChannelRuntimeState(0u, &state));
    TEST_ASSERT_EQUAL_UINT8(LINIF_NULL_SCHEDULE, state.active_schedule);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_preinit_det);
    RUN_TEST(test_linif_schedule_unconditional_and_diagnostic_frames);
    RUN_TEST(test_linif_slot_context_and_idle_mrf_skips_frame);
    RUN_TEST(test_channel_pointer_and_pdu_errors);
    RUN_TEST(test_separate_networks_and_transceiver_mapping);
    RUN_TEST(test_tx_slot_boundary_and_invalid_mappings);
    RUN_TEST(test_continue_and_pending_schedule);
    return UNITY_END();
}
