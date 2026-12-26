#include "Det.h"
#include "Lin.h"
#include "Lin_Cfg.h"
#include "Lin_Host.h"
#include "SchM_Lin.h"
#include "unity.h"

static uint8                last_det_api;
static uint32               area_depth           = 0u;
static uint32               det_count            = 0u;
static uint8                last_det_error       = 0u;
static uint32               wakeup_notified_mask = 0u;
static uint32               obs_count            = 0u;
static Lin_FramePidType     obs_pid              = 0u;
static Lin_FrameCsModelType obs_cs_model         = LIN_ENHANCED_CS;
static uint8                obs_checksum         = 0u;
static uint8                obs_data[LIN_MAX_SDU_LENGTH];

void
SchM_Enter_Lin_LIN_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++area_depth;
}

void
SchM_Exit_Lin_LIN_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(1u, area_depth);
    --area_depth;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    last_det_api = ApiId;
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++det_count;
    last_det_error = ErrorId;
    return E_OK;
}

static void
on_wakeup(uint32 mask)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    wakeup_notified_mask |= mask;
}

static void
on_bus_frame(
    uint8                 channel,
    Lin_FramePidType      pid,
    Lin_FrameCsModelType  cs,
    Lin_FrameResponseType drc,
    Lin_FrameDlType       dl,
    const uint8          *sdu,
    uint8                 checksum)
{
    (void)channel;
    (void)drc;
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++obs_count;
    obs_pid      = pid;
    obs_cs_model = cs;
    obs_checksum = checksum;
    for (uint8 i = 0u; (i < dl) && (i < LIN_MAX_SDU_LENGTH); ++i)
    {
        obs_data[i] = sdu[i];
    }
}

void
setUp(void)
{
    area_depth           = 0u;
    det_count            = 0u;
    last_det_error       = 0u;
    wakeup_notified_mask = 0u;
    obs_count            = 0u;
    obs_pid              = 0u;
    obs_checksum         = 0u;
    Lin_HostRegisterObserver(NULL_PTR);
}

void
tearDown(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
}

/* Verifies: SWS_Lin_00019 */
static void
test_pid_and_checksum_vectors(void)
{
    TEST_ASSERT_EQUAL_HEX8(0x80u, Lin_ComputePid(0x00u));
    TEST_ASSERT_EQUAL_HEX8(0x50u, Lin_ComputePid(0x10u));
    TEST_ASSERT_EQUAL_HEX8(0x3Cu, Lin_ComputePid(0x3Cu));
    TEST_ASSERT_EQUAL_HEX8(0x7Du, Lin_ComputePid(0x3Du));

    const uint8 sleep_payload[8] = {0x00u, 0xFFu, 0xFFu, 0xFFu, 0xFFu, 0xFFu, 0xFFu, 0xFFu};
    TEST_ASSERT_EQUAL_HEX8(0x00u, Lin_ComputeChecksum(0x3Cu, sleep_payload, 8u, LIN_CLASSIC_CS));

    const uint8            data[4]  = {0x11u, 0x22u, 0x33u, 0x44u};
    const Lin_FramePidType pid      = Lin_ComputePid(0x10u);
    const uint8            classic  = Lin_ComputeChecksum(pid, data, 4u, LIN_CLASSIC_CS);
    const uint8            enhanced = Lin_ComputeChecksum(pid, data, 4u, LIN_ENHANCED_CS);
    TEST_ASSERT_EQUAL_HEX8(0x55u, classic);
    TEST_ASSERT_EQUAL_HEX8(0x05u, enhanced);
}

/* Verifies: SWS_Lin_00001, 00016, 00022, 00024, 00025, 00089, 00091 */
/* Verifies: SWS_Lin_00092, 00095, 00096, 00140, 00174, 00261, 00265 */
static void
test_tx_rx_checksum_and_sleep_wakeup(void)
{
    const Lin_ChannelConfigType channels[1] = {{0u, 19200u, TRUE, 0x04u, &on_wakeup}};
    const Lin_ConfigType        cfg         = {channels, 1u, TRUE};
    Lin_Init(&cfg);
    Lin_HostRegisterObserver(&on_bus_frame);

    Std_VersionInfoType ver;
    Lin_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(LIN_MODULE_ID, ver.moduleID);
    TEST_ASSERT_EQUAL_UINT16(0u, ver.vendorID);
    TEST_ASSERT_EQUAL_UINT8(LIN_SW_MAJOR_VERSION, ver.sw_major_version);
    TEST_ASSERT_EQUAL_UINT8(LIN_SW_MINOR_VERSION, ver.sw_minor_version);
    TEST_ASSERT_EQUAL_UINT8(LIN_SW_PATCH_VERSION, ver.sw_patch_version);

    uint8       tx_bytes[4] = {0x11u, 0x22u, 0x33u, 0x44u};
    Lin_PduType tx_pdu      = {Lin_ComputePid(0x10u), LIN_ENHANCED_CS, LIN_FRAMERESPONSE_TX, 4u, tx_bytes};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_SendFrame(0u, &tx_pdu));
    uint8 *sdu_ptr = NULL_PTR;
    TEST_ASSERT_EQUAL_INT(LIN_TX_OK, Lin_GetStatus(0u, &sdu_ptr));
    TEST_ASSERT_EQUAL_UINT32(1u, obs_count);
    TEST_ASSERT_EQUAL_HEX8(0x50u, obs_pid);
    TEST_ASSERT_EQUAL_HEX8(0x05u, obs_checksum);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(tx_bytes, obs_data, 4u);

    /* Corrupt PID parity fails with LIN_TX_HEADER_ERROR. */
    Lin_PduType bad_pid = {0x10u, LIN_ENHANCED_CS, LIN_FRAMERESPONSE_TX, 4u, tx_bytes};
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_SendFrame(0u, &bad_pid));
    TEST_ASSERT_EQUAL_INT(LIN_TX_HEADER_ERROR, Lin_GetStatus(0u, &sdu_ptr));

    /* Slave RX without response -> LIN_RX_NO_RESPONSE. */
    Lin_PduType rx_pdu = {Lin_ComputePid(0x12u), LIN_ENHANCED_CS, LIN_FRAMERESPONSE_RX, 2u, NULL_PTR};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_SendFrame(0u, &rx_pdu));
    TEST_ASSERT_EQUAL_INT(LIN_RX_NO_RESPONSE, Lin_GetStatus(0u, &sdu_ptr));

    /* Staged valid slave response -> LIN_RX_OK. */
    const uint8 slave_resp[2] = {0xABu, 0xCDu};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostSetSlaveResponse(0u, 0x12u, slave_resp, 2u, FALSE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_SendFrame(0u, &rx_pdu));
    TEST_ASSERT_EQUAL_INT(LIN_RX_OK, Lin_GetStatus(0u, &sdu_ptr));
    TEST_ASSERT_NOT_NULL(sdu_ptr);
    TEST_ASSERT_EQUAL_HEX8(0xABu, sdu_ptr[0]);
    TEST_ASSERT_EQUAL_HEX8(0xCDu, sdu_ptr[1]);

    /* Corrupt checksum -> LIN_RX_ERROR. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostSetSlaveResponse(0u, 0x12u, slave_resp, 2u, TRUE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_SendFrame(0u, &rx_pdu));
    TEST_ASSERT_EQUAL_INT(LIN_RX_ERROR, Lin_GetStatus(0u, &sdu_ptr));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostClearSlaveResponse(0u, 0x12u));

    /* Sleep, send-while-asleep rejection, wakeup pulse + CheckWakeup, and wakeup. */
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_Wakeup(0u));
    TEST_ASSERT_EQUAL_UINT8(LIN_E_STATE_TRANSITION, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_GoToSleep(0u));
    TEST_ASSERT_EQUAL_INT(LIN_CH_SLEEP, Lin_GetStatus(0u, &sdu_ptr));
    TEST_ASSERT_EQUAL_HEX8(0x3Cu, obs_pid);
    const uint8 sleep[8] = {0u, 255u, 255u, 255u, 255u, 255u, 255u, 255u};
    TEST_ASSERT_EQUAL_HEX8_ARRAY(sleep, obs_data, 8u);
    TEST_ASSERT_EQUAL_INT(LIN_CLASSIC_CS, obs_cs_model);
    TEST_ASSERT_EQUAL_HEX8(0x00u, obs_checksum);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_SendFrame(0u, &tx_pdu));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostTriggerWakeup(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_CheckWakeup(0u));
    TEST_ASSERT_EQUAL_HEX32(0x04u, wakeup_notified_mask);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_Wakeup(0u));
    TEST_ASSERT_EQUAL_INT(LIN_OPERATIONAL, Lin_GetStatus(0u, &sdu_ptr));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_GoToSleepInternal(0u));
    TEST_ASSERT_EQUAL_INT(LIN_CH_SLEEP, Lin_GetStatus(0u, &sdu_ptr));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_WakeupInternal(0u));
    TEST_ASSERT_EQUAL_INT(LIN_OPERATIONAL, Lin_GetStatus(0u, &sdu_ptr));
}

static Lin_BusEventType last_bus_event;
static uint32           bus_event_count;

static void
on_bus_event(const Lin_BusEventType *event)
{
    if (event != NULL_PTR)
    {
        last_bus_event = *event;
        ++bus_event_count;
    }
}

static void
test_same_slot_event_observer_and_id_range_guard(void)
{
    static const Lin_ChannelConfigType channels[1] = {{0u, 19200u, TRUE, 0x04u, NULL_PTR}};
    static const Lin_ConfigType        cfg         = {channels, 1u, TRUE};
    Lin_Init(&cfg);
    bus_event_count = 0u;
    Lin_HostRegisterEventObserver(&on_bus_event);

    /* Reject PID-as-ID (> 0x3F) without bitmask truncation. */
    const uint8 zeros[2] = {0x00u, 0x00u};
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_HostSetSlaveResponse(0u, Lin_ComputePid(0x12u), zeros, 2u, FALSE));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_HostClearSlaveResponse(0u, Lin_ComputePid(0x12u)));

    /* No response must report LIN_RX_NO_RESPONSE with has_wire_bytes == FALSE. */
    Lin_PduType rx_pdu = {Lin_ComputePid(0x12u), LIN_ENHANCED_CS, LIN_FRAMERESPONSE_RX, 2u, NULL_PTR};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_SendFrame(0u, &rx_pdu));
    TEST_ASSERT_EQUAL_UINT32(1u, bus_event_count);
    TEST_ASSERT_EQUAL_INT(LIN_RX_NO_RESPONSE, last_bus_event.status);
    TEST_ASSERT_EQUAL_UINT8(FALSE, last_bus_event.has_wire_bytes);
    TEST_ASSERT_EQUAL_UINT8(FALSE, last_bus_event.payload_valid);

    /* Legitimate all-zero payload must still report LIN_RX_OK and payload_valid == TRUE. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostSetSlaveResponse(0u, 0x12u, zeros, 2u, FALSE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_SendFrame(0u, &rx_pdu));
    TEST_ASSERT_EQUAL_UINT32(2u, bus_event_count);
    TEST_ASSERT_EQUAL_INT(LIN_RX_OK, last_bus_event.status);
    TEST_ASSERT_EQUAL_UINT8(TRUE, last_bus_event.has_wire_bytes);
    TEST_ASSERT_EQUAL_UINT8(TRUE, last_bus_event.payload_valid);
    TEST_ASSERT_EQUAL_HEX8(0x00u, last_bus_event.sdu[0]);
    TEST_ASSERT_EQUAL_HEX8(0x00u, last_bus_event.sdu[1]);

    /* Corrupt checksum must keep raw wire bytes (has_wire_bytes == TRUE) with payload_valid ==
     * FALSE. */
    const uint8 sample[2] = {0x55u, 0xAAu};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostSetSlaveResponse(0u, 0x12u, sample, 2u, TRUE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_SendFrame(0u, &rx_pdu));
    TEST_ASSERT_EQUAL_UINT32(3u, bus_event_count);
    TEST_ASSERT_EQUAL_INT(LIN_RX_ERROR, last_bus_event.status);
    TEST_ASSERT_EQUAL_UINT8(TRUE, last_bus_event.has_wire_bytes);
    TEST_ASSERT_EQUAL_UINT8(FALSE, last_bus_event.payload_valid);
    TEST_ASSERT_EQUAL_HEX8(0x55u, last_bus_event.sdu[0]);
    TEST_ASSERT_EQUAL_HEX8(0xAAu, last_bus_event.sdu[1]);

    /* Sleep frame and diagnostic channel state snapshot. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_GoToSleep(0u));
    TEST_ASSERT_EQUAL_UINT32(4u, bus_event_count);
    TEST_ASSERT_EQUAL_UINT8(TRUE, last_bus_event.is_sleep_frame);
    Lin_ChannelDiagStateType diag_st;
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostGetChannelState(0u, &diag_st));
    TEST_ASSERT_EQUAL_INT(LIN_CH_SLEEP, diag_st.status);
    TEST_ASSERT_EQUAL_UINT8(TRUE, diag_st.wakeup_support);
    TEST_ASSERT_EQUAL_UINT8(FALSE, diag_st.wakeup_pending);

    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostTriggerWakeup(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_HostGetChannelState(0u, &diag_st));
    TEST_ASSERT_EQUAL_UINT8(TRUE, diag_st.wakeup_pending);
    Lin_HostRegisterEventObserver(NULL_PTR);
}

/* Verifies: SWS_Lin_00131, 00135, 00139, 00143, 00144, 00197, 00198 */
/* Verifies: SWS_Lin_00199, 00248, 00251, 00259, 00260 */
static void
test_channel_and_pointer_errors(void)
{
    static const Lin_ChannelConfigType channels[] = {{0u, 19200u, TRUE, 4u, &on_wakeup}};
    Lin_ConfigType                     cfg        = {channels, 1u, TRUE};
    const Lin_PduType                  pdu        = {0x50u, LIN_ENHANCED_CS, LIN_FRAMERESPONSE_RX, 2u, NULL_PTR};
    uint8                             *data       = NULL_PTR;
    Lin_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_GoToSleep(1u));
    TEST_ASSERT_EQUAL_UINT32(1u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_INVALID_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_GoToSleepInternal(1u));
    TEST_ASSERT_EQUAL_UINT32(2u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_INVALID_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_Wakeup(1u));
    TEST_ASSERT_EQUAL_UINT32(3u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_INVALID_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_WakeupInternal(1u));
    TEST_ASSERT_EQUAL_UINT32(4u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_INVALID_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_CheckWakeup(1u));
    TEST_ASSERT_EQUAL_UINT32(5u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_INVALID_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_SendFrame(1u, &pdu));
    TEST_ASSERT_EQUAL_UINT32(6u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_INVALID_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_INT(LIN_NOT_OK, Lin_GetStatus(1u, &data));
    TEST_ASSERT_EQUAL_UINT32(7u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_INVALID_CHANNEL, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_SendFrame(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT32(8u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_PARAM_POINTER, last_det_error);
    TEST_ASSERT_EQUAL_INT(LIN_NOT_OK, Lin_GetStatus(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT32(9u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_PARAM_POINTER, last_det_error);
    Lin_GetVersionInfo(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT32(10u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_PARAM_POINTER, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_WakeupInternal(0u));
    TEST_ASSERT_EQUAL_UINT32(11u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LIN_E_STATE_TRANSITION, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_GoToSleepInternal(0u));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_SendFrame(0u, &pdu));
    TEST_ASSERT_EQUAL_UINT8(LIN_E_STATE_TRANSITION, last_det_error);
    TEST_ASSERT_EQUAL_UINT32(12u, det_count);

    cfg.dev_error_detect = FALSE;
    Lin_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_CheckWakeup(1u));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_SendFrame(1u, &pdu));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_SendFrame(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_INT(LIN_NOT_OK, Lin_GetStatus(1u, &data));
    TEST_ASSERT_EQUAL_INT(LIN_NOT_OK, Lin_GetStatus(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Lin_GoToSleepInternal(0u));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_SendFrame(0u, &pdu));
    TEST_ASSERT_EQUAL_UINT32(12u, det_count);
}

static void
expect_det(uint32 count, uint8 api, uint8 error)
{
    if ((LIN_DEV_ERROR_DETECT == STD_OFF) && (error == LIN_E_UNINIT))
    {
        TEST_ASSERT_EQUAL_UINT32(0u, det_count);
        return;
    }
    TEST_ASSERT_EQUAL_UINT32(count, det_count);
    TEST_ASSERT_EQUAL_UINT8(api, last_det_api);
    TEST_ASSERT_EQUAL_UINT8(error, last_det_error);
}

/* Verifies: SWS_Lin_00107, 00129, 00133, 00137, 00141, 00195, 00258 */
static void
test_preinit_det(void)
{
    uint8      *data  = NULL_PTR;
    Lin_PduType frame = {0};
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_SendFrame(0u, &frame));
    expect_det(1u, 0x04u, LIN_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_GoToSleep(0u));
    expect_det(2u, 0x06u, LIN_E_UNINIT);
    TEST_ASSERT_EQUAL_INT(LIN_NOT_OK, Lin_GetStatus(0u, &data));
    expect_det(3u, 0x08u, LIN_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_GoToSleepInternal(0u));
    expect_det(4u, 0x09u, LIN_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_Wakeup(0u));
    expect_det(5u, 0x07u, LIN_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_WakeupInternal(0u));
    expect_det(6u, 0x0Bu, LIN_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Lin_CheckWakeup(0u));
    expect_det(7u, 0x0Au, LIN_E_UNINIT);
    const uint32 before_init = det_count;
    Lin_Init(NULL_PTR);
    expect_det(before_init + 1u, 0x00u, LIN_E_INVALID_POINTER);
    Lin_GetVersionInfo(NULL_PTR);
    expect_det(before_init + 2u, 0x01u, LIN_E_PARAM_POINTER);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_preinit_det);
    RUN_TEST(test_pid_and_checksum_vectors);
    RUN_TEST(test_tx_rx_checksum_and_sleep_wakeup);
    RUN_TEST(test_same_slot_event_observer_and_id_range_guard);
    RUN_TEST(test_channel_and_pointer_errors);
    return UNITY_END();
}
