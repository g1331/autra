/** @file Classical CAN transport segmentation and flow control tests. */
#include "CanTp.h"
#include "Det.h"
#include "LSduR_CanTp.h"
#include "PduR_CanTp.h"
#include "SchM_CanTp.h"
#include "unity.h"

enum {
    RX_NSDU = 4u,
    TX_NSDU = 6u,
    RX_NPDU = 2u,
    TX_NPDU = 3u,
    UPPER_RX = 21u,
    UPPER_TX = 23u,
    FRAME_BYTES = 8u,
    PADDING = 0xCCu,
    FLOW_CONTROL_TIMEOUT_TICKS = 5u,
    CANTP_RUNTIME_MODULE_ID = 35u,
    CANTP_MAIN_SERVICE_ID = 0x06u,
    CANTP_TX_COMMUNICATION_ERROR = 0xD0u
};

static const CanTp_ConnectionConfigType connection = {
    .receive = RX_NSDU,
    .transmit = TX_NSDU,
    .lower_receive = RX_NPDU,
    .lower_transmit = TX_NPDU,
    .maximum_length = FRAME_BYTES,
    .n_as = 5u,
    .n_ar = 5u,
    .n_bs = FLOW_CONTROL_TIMEOUT_TICKS,
    .n_br = 5u,
    .n_cr = 5u,
    .n_cs = 5u,
    .main_period_ms = 1u,
    .wait_frame_max = 1u,
    .padding = PADDING,
    .upper_receive = UPPER_RX,
    .upper_transmit = UPPER_TX,
    .tx_dl = FRAME_BYTES,
    .rx_max_dl = FRAME_BYTES};
static const CanTp_ConfigType config = {.connections = &connection, .connection_count = 1u};
static const uint8 payload[] = {0xA1u, 0xA2u, 0xA3u, 0xA4u, 0xA5u, 0xA6u, 0xA7u, 0xA8u};

static struct {
    uint8 last_frame[FRAME_BYTES];
    PduLengthType payload_offset;
    uint8 frame_count;
    uint8 confirmation_count;
    Std_ReturnType confirmation_result;
    uint8 error_count;
    uint8 error_service;
    uint8 error_id;
    boolean area_held;
} observed; /**< Single-threaded test double state, reset by setUp. */

void SchM_Enter_CanTp_CANTP_STATE(void)
{
    TEST_ASSERT_FALSE(observed.area_held);
    observed.area_held = TRUE;
}

void SchM_Exit_CanTp_CANTP_STATE(void)
{
    TEST_ASSERT_TRUE(observed.area_held);
    observed.area_held = FALSE;
}

Std_ReturnType LSduR_CanTpTransmit(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_EQUAL_UINT(TX_NPDU, id);
    TEST_ASSERT_EQUAL_UINT(FRAME_BYTES, info->SduLength);
    TEST_ASSERT_NULL(info->MetaDataPtr);
    for (PduLengthType i = 0u; i < info->SduLength; ++i) {
        observed.last_frame[i] = info->SduDataPtr[i];
    }
    ++observed.frame_count;
    return E_OK;
}

BufReq_ReturnType PduR_CanTpCopyTxData(
    PduIdType id,
    const PduInfoType *info,
    const RetryInfoType *retry,
    PduLengthType *available)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_EQUAL_UINT(UPPER_TX, id);
    TEST_ASSERT_NULL(retry);
    TEST_ASSERT_UINT_WITHIN(sizeof(payload), 0u, observed.payload_offset + info->SduLength);
    for (PduLengthType i = 0u; i < info->SduLength; ++i) {
        info->SduDataPtr[i] = payload[observed.payload_offset + i];
    }
    observed.payload_offset += info->SduLength;
    *available = sizeof(payload) - observed.payload_offset;
    return BUFREQ_OK;
}

void PduR_CanTpTxConfirmation(PduIdType id, Std_ReturnType result)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_EQUAL_UINT(UPPER_TX, id);
    ++observed.confirmation_count;
    observed.confirmation_result = result;
}

BufReq_ReturnType PduR_CanTpStartOfReception(
    PduIdType id,
    const PduInfoType *info,
    PduLengthType length,
    PduLengthType *available)
{
    (void)id;
    (void)info;
    (void)length;
    (void)available;
    TEST_FAIL_MESSAGE("Flow control must not start reception of an N-SDU");
    return BUFREQ_E_NOT_OK;
}

BufReq_ReturnType PduR_CanTpCopyRxData(
    PduIdType id,
    const PduInfoType *info,
    PduLengthType *available)
{
    (void)id;
    (void)info;
    (void)available;
    TEST_FAIL_MESSAGE("Flow control must not deliver data to PduR");
    return BUFREQ_E_NOT_OK;
}

void PduR_CanTpRxIndication(PduIdType id, Std_ReturnType result)
{
    (void)id;
    (void)result;
    TEST_FAIL_MESSAGE("Only the transmit path is active");
}

Std_ReturnType Det_ReportRuntimeError(uint16_t module, uint8_t instance, uint8_t api, uint8_t error)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_EQUAL_UINT(CANTP_RUNTIME_MODULE_ID, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    ++observed.error_count;
    observed.error_service = api;
    observed.error_id = error;
    return E_OK;
}

void setUp(void)
{
    /* The previous test can abort at any assertion, including inside the area double. */
    observed.area_held = FALSE;
    observed.payload_offset = 0u;
    observed.frame_count = 0u;
    observed.confirmation_count = 0u;
    observed.error_count = 0u;
}

void tearDown(void) {}

static void test_SWS_CanTp_00267_public_version_macros(void)
{
    TEST_ASSERT_EQUAL_UINT(4u, CANTP_AR_RELEASE_MAJOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(10u, CANTP_AR_RELEASE_MINOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(0u, CANTP_AR_RELEASE_REVISION_VERSION);
    TEST_ASSERT_EQUAL_UINT(AUTSARO_SW_MAJOR_VERSION, CANTP_SW_MAJOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(AUTSARO_SW_MINOR_VERSION, CANTP_SW_MINOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(AUTSARO_SW_PATCH_VERSION, CANTP_SW_PATCH_VERSION);
}

static void start_segmented_transmission(void)
{
    const PduInfoType request = {.SduLength = sizeof(payload)};
    const uint8 first[] = {0x10u, sizeof(payload), 0xA1u, 0xA2u, 0xA3u, 0xA4u, 0xA5u, 0xA6u};
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTp_Transmit(TX_NSDU, &request));
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(first, observed.last_frame, FRAME_BYTES);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
}

static void test_SWS_CanTp_00282_waits_for_flow_control_and_pads_the_last_frame(void)
{
    uint8 flow[] = {0x30u, 0u, 0u, PADDING, PADDING, PADDING, PADDING, PADDING};
    const PduInfoType received = {.SduDataPtr = flow, .SduLength = sizeof(flow)};
    const uint8 last[] = {0x21u, 0xA7u, 0xA8u, PADDING, PADDING, PADDING, PADDING, PADDING};

    CanTp_Init(&config);
    start_segmented_transmission();
    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    TEST_ASSERT_EQUAL_UINT(0u, observed.confirmation_count);

    CanTp_RxIndication(RX_NPDU, &received);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(last, observed.last_frame, FRAME_BYTES);
    TEST_ASSERT_EQUAL_UINT(0u, observed.confirmation_count);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(1u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.confirmation_result);
    TEST_ASSERT_EQUAL_UINT(0u, observed.error_count);
}

static void cantp_times_out_without_flow_control(void)
{
    CanTp_Init(&config);
    start_segmented_transmission();
    for (uint8 tick = 1u; tick < FLOW_CONTROL_TIMEOUT_TICKS; ++tick) {
        CanTp_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(0u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(0u, observed.error_count);

    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    TEST_ASSERT_EQUAL_UINT(1u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, observed.confirmation_result);
    TEST_ASSERT_EQUAL_UINT(1u, observed.error_count);
    TEST_ASSERT_EQUAL_HEX8(CANTP_MAIN_SERVICE_ID, observed.error_service);
    TEST_ASSERT_EQUAL_HEX8(CANTP_TX_COMMUNICATION_ERROR, observed.error_id);
}

/* Verifies: SWS_CanTp_00340 */
static void test_SWS_CanTp_00161_accepts_requests_only_with_a_valid_configuration(void)
{
    const PduInfoType request = {.SduLength = sizeof(payload)};
    const CanTp_ConfigType invalid = {.connections = NULL_PTR, .connection_count = 1u};

    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTp_Transmit(TX_NSDU, &request));
    CanTp_Init(&invalid);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTp_Transmit(TX_NSDU, &request));
    TEST_ASSERT_EQUAL_UINT(0u, observed.frame_count);
    CanTp_Init(&config);
    start_segmented_transmission();
    CanTp_Shutdown();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTp_Transmit(TX_NSDU, &request));
}

int main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_SWS_CanTp_00267_public_version_macros);
    RUN_TEST(test_SWS_CanTp_00161_accepts_requests_only_with_a_valid_configuration);
    RUN_TEST(test_SWS_CanTp_00282_waits_for_flow_control_and_pads_the_last_frame);
    RUN_TEST(cantp_times_out_without_flow_control);
    return UNITY_END();
}
