/** @file COM type layout, receive boundaries, and callback behavior. */
#include "Com.h"
#include "Com_Internal.h"
#include "SchM_Com.h"
#include "unity.h"

static unsigned int locked;
static unsigned int notifications;
static boolean read_in_callback;
static boolean callback_value;

void SchM_Enter_Com_COM_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    locked = 1;
}

void SchM_Exit_Com_COM_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT(1, locked);
    locked = 0;
}

static void notify(CbkHandleIdType handle)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    TEST_ASSERT_GREATER_OR_EQUAL_UINT(2, handle);
    ++notifications;
    if (read_in_callback && handle == 2u) {
        TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, &callback_value));
    }
}

static Std_ReturnType transmit(PduIdType id, const PduInfoType *info)
{
    (void)id;
    (void)info;
    return E_OK;
}

static void reject_tx(PduIdType id, Std_ReturnType status)
{
    (void)id;
    (void)status;
    TEST_FAIL_MESSAGE("Unexpected transmit rejection");
}

static void unexpected_timeout(CbkHandleIdType handle)
{
    (void)handle;
    TEST_FAIL_MESSAGE("Unexpected receive timeout");
}

void setUp(void)
{
    notifications = 0;
    read_in_callback = FALSE;
    callback_value = FALSE;
}

void tearDown(void) { Com_DeInit(); }

static void verify_scalar_types(boolean motorola, uint8 *wire)
{
    const Com_PduConfigType pdus[] = {
        {0u, FALSE, 5u, 0u, 0u, 2u, 0u},
        {0u, TRUE, 5u, 0u, 2u, 2u, 0u}};
    const uint16 boolean_bit = motorola ? 7u : 2u;
    const Com_SignalConfigType signals[] = {
        {0u, COM_BOOLEAN, boolean_bit, 1u, motorola, 0u, 0u, 0u, NULL_PTR, 0u},
        {1u, COM_FLOAT32, 5u, 32u, motorola, 0u, 0u, 0u, NULL_PTR, 0u},
        {2u, COM_BOOLEAN, boolean_bit, 1u, motorola, 0u, 0u, 2u, NULL_PTR, 0u},
        {3u, COM_FLOAT32, 5u, 32u, motorola, 0u, 0u, 3u, NULL_PTR, 0u},
    };
    const Com_ConfigType config =
        {pdus, 2u, signals, 4u, 0u, notify, unexpected_timeout, transmit, reject_tx, NULL_PTR, 0u};
    const uint8 noncanonical[sizeof(boolean)] = {0x80u};
    const float32 source = 1.0f;
    float32 received = 0.0f;
    uint8 packed[5] = {0u};
    PduInfoType output = {packed, NULL_PTR, sizeof(packed)};
    PduInfoType input = {wire, NULL_PTR, 0u};
    Com_Init(&config);
    TEST_ASSERT_EQUAL_INT(COM_INIT, Com_GetStatus());
    Com_IpduGroupStart(0u, TRUE);
    read_in_callback = TRUE;
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_SendSignal(0u, noncanonical));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_SendSignal(1u, &source));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_TriggerTransmit(0u, &output));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(wire, packed, sizeof(packed));
    Com_RxIndication(0u, &input);
    TEST_ASSERT_EQUAL_UINT(0, notifications);
    input.SduLength = 1u;
    Com_RxIndication(0u, &input);
    TEST_ASSERT_EQUAL_UINT(1, notifications);
    TEST_ASSERT_TRUE(callback_value);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(3u, &received));
    TEST_ASSERT_TRUE(received == 0.0f);
    input.SduLength = sizeof(packed);
    Com_RxIndication(0u, &input);
    TEST_ASSERT_EQUAL_UINT(3, notifications);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(3u, &received));
    TEST_ASSERT_TRUE(received == 1.0f);
    wire[0] = 0u;
    Com_RxIndication(0u, &input);
    TEST_ASSERT_FALSE(callback_value);
}

/* Verifies: SWS_Com_00810, SWS_Com_00579, SWS_Com_00580, SWS_Com_00300 */
static void test_binary32_and_boolean_in_both_byte_orders(void)
{
    uint8 intel[] = {0x04u, 0x00u, 0x00u, 0xf0u, 0x07u};
    uint8 motorola[] = {0x8fu, 0xe0u, 0x00u, 0x00u, 0x00u};
    verify_scalar_types(FALSE, intel);
    notifications = 0;
    verify_scalar_types(TRUE, motorola);
}

/* Verifies: SWS_Com_00472, SWS_Com_00105, SWS_Com_00443, SWS_Com_00553 */
static void test_opaque_array_at_can_fd_limit(void)
{
    const Com_PduConfigType pdus[] = {
        {0u, FALSE, 64u, 0u, 0u, 1u, 0u},
        {0u, TRUE, 64u, 0u, 1u, 1u, 0u}};
    const uint8 initial[64] = {91u};
    Com_SignalConfigType signals[] = {
        {1u, COM_UINT8_N, 0u, 512u, FALSE, 0u, 0u, 0u, NULL_PTR, 0u},
        {2u, COM_UINT8_N, 0u, 512u, FALSE, 0u, 0u, 2u, initial, 0u},
    };
    const Com_ConfigType config =
        {pdus, 2u, signals, 2u, 0u, notify, unexpected_timeout, transmit, reject_tx, NULL_PTR, 0u};
    uint8 source[64];
    uint8 received[64] = {0u};
    PduInfoType output = {received, NULL_PTR, sizeof(received)};
    PduInfoType input = {source, NULL_PTR, sizeof(source) - 1u};
    for (uint8 byte = 0u; byte < sizeof(source); ++byte) {
        source[byte] = byte;
    }
    Com_Init(&config);
    TEST_ASSERT_EQUAL_INT(COM_INIT, Com_GetStatus());
    Com_IpduGroupStart(0u, TRUE);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_SendSignal(1u, source));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_TriggerTransmit(0u, &output));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(source, received, sizeof(source));
    Com_RxIndication(0u, &input);
    TEST_ASSERT_EQUAL_UINT(0, notifications);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, received));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(initial, received, sizeof(initial));
    input.SduLength = sizeof(source);
    Com_RxIndication(0u, &input);
    TEST_ASSERT_EQUAL_UINT(1, notifications);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, received));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(source, received, sizeof(source));
    signals[0].start_bit = 1u;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_INT(COM_UNINIT, Com_GetStatus());
    signals[0].start_bit = 8u;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_INT(COM_UNINIT, Com_GetStatus());
}

/* Verifies: SWS_Com_00484, SWS_Com_00050, SWS_Com_00051, SWS_Com_00635, SWS_Com_00638,
 * SWS_Com_00200, SWS_Com_00201, SWS_Com_00637, SWS_Com_00639, SWS_Com_00461, SWS_Com_00575 */
static void test_group_shadow_separates_pdu_and_member_access(void)
{
    const Com_PduConfigType pdus[] = {
        {0u, FALSE, 2u, 0u, 0u, 2u, 0u},
        {0u, TRUE, 2u, 0u, 2u, 2u, 0u}};
    const Com_SignalConfigType signals[] = {
        {0u, COM_UINT8, 0u, 8u, FALSE, 11u, 0u, 0u, NULL_PTR, 0u},
        {1u, COM_UINT8, 8u, 8u, FALSE, 22u, 0u, 0u, NULL_PTR, 0u},
        {2u, COM_UINT8, 0u, 8u, FALSE, 11u, 0u, 2u, NULL_PTR, 0u},
        {3u, COM_UINT8, 8u, 8u, FALSE, 22u, 0u, 3u, NULL_PTR, 0u},
    };
    const Com_SignalGroupConfigType groups[] = {{0u, 0u, 2u}, {1u, 2u, 2u}};
    const Com_ConfigType config =
        {pdus, 2u, signals, 4u, 0u, notify, unexpected_timeout, transmit, reject_tx, groups, 2u};
    const uint8 first = 30u;
    const uint8 second = 70u;
    uint8 bytes[2] = {0u};
    PduInfoType pdu = {bytes, NULL_PTR, sizeof(bytes)};
    uint8 actual = 0u;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_INT(COM_INIT, Com_GetStatus());
    Com_IpduGroupStart(0u, TRUE);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_SendSignal(0u, &first));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_TriggerTransmit(0u, &pdu));
    TEST_ASSERT_EQUAL_UINT8(11u, bytes[0]);
    TEST_ASSERT_EQUAL_UINT8(22u, bytes[1]);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_SendSignal(1u, &second));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_SendSignalGroup(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_TriggerTransmit(0u, &pdu));
    TEST_ASSERT_EQUAL_UINT8(first, bytes[0]);
    TEST_ASSERT_EQUAL_UINT8(second, bytes[1]);
    Com_RxIndication(0u, &pdu);
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignalGroup(1u));
    bytes[0] = 99u;
    pdu.SduLength = 1u;
    Com_RxIndication(0u, &pdu);
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignalGroup(1u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, &actual));
    TEST_ASSERT_EQUAL_UINT8(first, actual);
    bytes[1] = 100u;
    pdu.SduLength = 2u;
    Com_RxIndication(0u, &pdu);
    TEST_ASSERT_EQUAL_UINT(2u, notifications);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(3u, &actual));
    TEST_ASSERT_EQUAL_UINT8(second, actual);
    Com_IpduGroupStop(0u);
    TEST_ASSERT_EQUAL_UINT8(COM_SERVICE_NOT_AVAILABLE, Com_ReceiveSignalGroup(1u));
    TEST_ASSERT_EQUAL_UINT8(COM_SERVICE_NOT_AVAILABLE, Com_ReceiveSignal(2u, &actual));
    TEST_ASSERT_EQUAL_UINT8(99u, actual);
    TEST_ASSERT_EQUAL_UINT8(COM_SERVICE_NOT_AVAILABLE, Com_ReceiveSignal(3u, &actual));
    TEST_ASSERT_EQUAL_UINT8(100u, actual);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Com_ReceiveSignalGroup(0u));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Com_SendSignalGroup(2u));
}

static uint8 delivered[3];
static boolean losses[3];

static void snapshot_notify(CbkHandleIdType handle)
{
    const unsigned int index = notifications;
    TEST_ASSERT_EQUAL_UINT(0u, locked);
    TEST_ASSERT_EQUAL_UINT(2u, handle);
    TEST_ASSERT_LESS_THAN_UINT(3u, index);
    if (index == 0u) {
        uint8 value;
        const PduInfoType pdu = {&value, NULL_PTR, 1u};
        for (value = 2u; value <= 4u; ++value) {
            Com_RxIndication(0u, &pdu);
        }
    }
    TEST_ASSERT_TRUE(Ecu_ComReadNotification(2u, &delivered[index], &losses[index]));
    ++notifications;
}

static void test_snapshot_ring_keeps_oldest_frames_and_reports_loss(void)
{
    const Com_PduConfigType pdus[] = {{0u, TRUE, 1u, 0u, 0u, 1u, 0u}};
    const Com_SignalConfigType signals[] = {
        {2u, COM_UINT8, 0u, 8u, FALSE, 0u, 0u, 2u, NULL_PTR, 2u}};
    const Com_ConfigType config = {
        pdus,
        1u,
        signals,
        1u,
        0u,
        snapshot_notify,
        unexpected_timeout,
        NULL_PTR,
        NULL_PTR,
        NULL_PTR,
        0u};
    uint8 input = 1u;
    const PduInfoType pdu = {&input, NULL_PTR, 1u};
    const uint8 expected[] = {1u, 2u, 3u};
    uint8 latest = 0u;
    boolean lost = FALSE;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_INT(COM_INIT, Com_GetStatus());
    Com_IpduGroupStart(0u, TRUE);
    Com_RxIndication(0u, &pdu);
    TEST_ASSERT_EQUAL_UINT(3u, notifications);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(expected, delivered, 3u);
    TEST_ASSERT_FALSE(losses[0]);
    TEST_ASSERT_TRUE(losses[1]);
    TEST_ASSERT_FALSE(losses[2]);
    TEST_ASSERT_FALSE(Ecu_ComReadNotification(2u, &latest, &lost));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, &latest));
    TEST_ASSERT_EQUAL_UINT8(4u, latest);
}

/* Verifies: SWS_Com_00301 */
static void test_deferred_rx_copies_borrowed_bytes_before_return(void)
{
    const Com_PduConfigType pdus[] = {{0u, TRUE, 1u, 0u, 0u, 1u, 2u}};
    const Com_SignalConfigType signals[] = {
        {2u, COM_UINT8, 0u, 8u, FALSE, 9u, 0u, 2u, NULL_PTR, 0u}};
    const Com_ConfigType config =
        {pdus, 1u, signals, 1u, 0u, notify, unexpected_timeout, NULL_PTR, NULL_PTR, NULL_PTR, 0u};
    uint8 value = 21u;
    uint8 received = 0u;
    const PduInfoType pdu = {&value, NULL_PTR, 1u};
    Com_Init(&config);
    TEST_ASSERT_EQUAL_INT(COM_INIT, Com_GetStatus());
    Com_IpduGroupStart(0u, TRUE);
    Com_RxIndication(0u, &pdu);
    value = 55u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, &received));
    TEST_ASSERT_EQUAL_UINT8(9u, received);
    TEST_ASSERT_EQUAL_UINT(0u, notifications);
    Ecu_ComMainFunctionRx();
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, &received));
    TEST_ASSERT_EQUAL_UINT8(21u, received);
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    Ecu_ComMainFunctionRx();
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_binary32_and_boolean_in_both_byte_orders);
    RUN_TEST(test_opaque_array_at_can_fd_limit);
    RUN_TEST(test_group_shadow_separates_pdu_and_member_access);
    RUN_TEST(test_snapshot_ring_keeps_oldest_frames_and_reports_loss);
    RUN_TEST(test_deferred_rx_copies_borrowed_bytes_before_return);
    return UNITY_END();
}
