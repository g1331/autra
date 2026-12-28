/** @file COM type layout, receive boundaries, and callback behavior. */
#include "Com.h"
#include "Com_Internal.h"
#include "SchM_Com.h"
#include "PduR.h"
#include "PduR_Com.h"
#include "PduR_CanIf.h"
#include "SchM_PduR.h"
#include "unity.h"
#include <string.h>

static unsigned int locked;
static unsigned int notifications;
static boolean      read_in_callback;
static boolean      callback_value;

void
SchM_Enter_Com_COM_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    locked = 1;
}

void
SchM_Exit_Com_COM_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT(1, locked);
    locked = 0;
}

static void
notify(CbkHandleIdType handle)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    TEST_ASSERT_GREATER_OR_EQUAL_UINT(2, handle);
    ++notifications;
    if (read_in_callback && handle == 2u)
    {
        TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, &callback_value));
    }
}

static Std_ReturnType
transmit(PduIdType id, const PduInfoType *info)
{
    (void)id;
    (void)info;
    return E_OK;
}

static void
reject_tx(PduIdType id, Std_ReturnType status)
{
    (void)id;
    (void)status;
    TEST_FAIL_MESSAGE("Unexpected transmit rejection");
}

static void
unexpected_timeout(CbkHandleIdType handle)
{
    (void)handle;
    TEST_FAIL_MESSAGE("Unexpected receive timeout");
}

void
setUp(void)
{
    notifications    = 0;
    read_in_callback = FALSE;
    callback_value   = FALSE;
}

void
tearDown(void)
{
    Com_DeInit();
}

static void
verify_scalar_types(boolean motorola, uint8 *wire)
{
    const Com_PduConfigType pdus[] = {
        {0u, FALSE, 5u, 0u, 0u, 2u, 0u, 0u},
        {0u, TRUE,  5u, 0u, 2u, 2u, 0u, 0u}
    };
    const uint16               boolean_bit = motorola ? 7u : 2u;
    const Com_SignalConfigType signals[]   = {
        {0u, COM_BOOLEAN, boolean_bit, 1u,  motorola, 0u, 0u, 0u, NULL_PTR, 0u},
        {1u, COM_FLOAT32, 5u,          32u, motorola, 0u, 0u, 0u, NULL_PTR, 0u},
        {2u, COM_BOOLEAN, boolean_bit, 1u,  motorola, 0u, 0u, 2u, NULL_PTR, 0u},
        {3u, COM_FLOAT32, 5u,          32u, motorola, 0u, 0u, 3u, NULL_PTR, 0u},
    };
    const Com_ConfigType config =
        {pdus, 2u, signals, 4u, 0u, notify, unexpected_timeout, transmit, reject_tx, NULL_PTR, 0u, NULL_PTR, NULL_PTR};
    const uint8   noncanonical[sizeof(boolean)] = {0x80u};
    const float32 source                        = 1.0f;
    float32       received                      = 0.0f;
    uint8         packed[5]                     = {0u};
    PduInfoType   output                        = {packed, NULL_PTR, sizeof(packed)};
    PduInfoType   input                         = {wire, NULL_PTR, 0u};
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
static void
test_binary32_and_boolean_in_both_byte_orders(void)
{
    uint8 intel[]    = {0x04u, 0x00u, 0x00u, 0xf0u, 0x07u};
    uint8 motorola[] = {0x8fu, 0xe0u, 0x00u, 0x00u, 0x00u};
    verify_scalar_types(FALSE, intel);
    notifications = 0;
    verify_scalar_types(TRUE, motorola);
}

/* Verifies: SWS_Com_00472, SWS_Com_00105, SWS_Com_00443, SWS_Com_00553 */
static void
test_opaque_array_at_can_fd_limit(void)
{
    const Com_PduConfigType pdus[] = {
        {0u, FALSE, 64u, 0u, 0u, 1u, 0u, 0u},
        {0u, TRUE,  64u, 0u, 1u, 1u, 0u, 0u}
    };
    const uint8          initial[64] = {91u};
    Com_SignalConfigType signals[]   = {
        {1u, COM_UINT8_N, 0u, 512u, FALSE, 0u, 0u, 0u, NULL_PTR, 0u},
        {2u, COM_UINT8_N, 0u, 512u, FALSE, 0u, 0u, 2u, initial,  0u},
    };
    const Com_ConfigType config =
        {pdus, 2u, signals, 2u, 0u, notify, unexpected_timeout, transmit, reject_tx, NULL_PTR, 0u, NULL_PTR, NULL_PTR};
    uint8       source[64];
    uint8       received[64] = {0u};
    PduInfoType output       = {received, NULL_PTR, sizeof(received)};
    PduInfoType input        = {source, NULL_PTR, sizeof(source) - 1u};
    for (uint8 byte = 0u; byte < sizeof(source); ++byte)
    {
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

static unsigned int group_requests;
static unsigned int group_acks;

static Std_ReturnType
send_group(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    TEST_ASSERT_EQUAL_UINT(0, id);
    TEST_ASSERT_EQUAL_UINT8(30u, info->SduDataPtr[0]);
    TEST_ASSERT_EQUAL_UINT8(70u, info->SduDataPtr[1]);
    ++group_requests;
    return E_OK;
}

static void
acknowledge_group(CbkHandleIdType handle)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    TEST_ASSERT_EQUAL_UINT(0, handle);
    ++group_acks;
}

/* Verifies: SWS_Com_00741, SWS_Com_00484, SWS_Com_00050, SWS_Com_00051, SWS_Com_00635,
 * SWS_Com_00638, SWS_Com_00200, SWS_Com_00201, SWS_Com_00637, SWS_Com_00639, SWS_Com_00461,
 * SWS_Com_00575 */
static void
test_group_shadow_separates_pdu_and_member_access(void)
{
    const Com_PduConfigType pdus[] = {
        {0u, FALSE, 2u, 0u, 0u, 2u, 0u, 0u},
        {0u, TRUE,  2u, 0u, 2u, 2u, 0u, 0u}
    };
    const Com_SignalConfigType signals[] = {
        {0u, COM_UINT8, 0u, 8u, FALSE, 11u, 0u, 0u, NULL_PTR, 0u},
        {1u, COM_UINT8, 8u, 8u, FALSE, 22u, 0u, 0u, NULL_PTR, 0u},
        {2u, COM_UINT8, 0u, 8u, FALSE, 11u, 0u, 2u, NULL_PTR, 0u},
        {3u, COM_UINT8, 8u, 8u, FALSE, 22u, 0u, 3u, NULL_PTR, 0u},
    };
    const Com_SignalGroupConfigType groups[] = {
        {0u, 0u, 2u},
        {1u, 2u, 2u}
    };
    const Com_PolicyType policies[] = {
        {0u, 0u, 0u, TRUE,  0u, NULL_PTR, NULL_PTR, NULL_PTR, NULL_PTR},
        {0u, 0u, 0u, FALSE, 0u, NULL_PTR, NULL_PTR, NULL_PTR, NULL_PTR}
    };
    const Com_TransferType bindings[] = {
        {TRUE,  acknowledge_group},
        {FALSE, NULL_PTR         },
        {FALSE, NULL_PTR         },
        {FALSE, NULL_PTR         }
    };
    const Com_ConfigType config =
        {pdus, 2u, signals, 4u, 0u, notify, unexpected_timeout, send_group, reject_tx, groups, 2u, policies, bindings};
    const uint8 first    = 30u;
    const uint8 second   = 70u;
    uint8       bytes[2] = {0u};
    PduInfoType pdu      = {bytes, NULL_PTR, sizeof(bytes)};
    uint8       actual   = 0u;
    group_requests       = 0u;
    group_acks           = 0u;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_INT(COM_INIT, Com_GetStatus());
    Com_IpduGroupStart(0u, TRUE);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_SendSignal(0u, &first));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_TriggerTransmit(0u, &pdu));
    TEST_ASSERT_EQUAL_UINT8(11u, bytes[0]);
    TEST_ASSERT_EQUAL_UINT8(22u, bytes[1]);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_SendSignal(1u, &second));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(0u, group_requests);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_SendSignalGroup(0u));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, group_requests);
    Com_TxConfirmation(0u, E_OK);
    TEST_ASSERT_EQUAL_UINT(1u, group_acks);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_TriggerTransmit(0u, &pdu));
    TEST_ASSERT_EQUAL_UINT8(first, bytes[0]);
    TEST_ASSERT_EQUAL_UINT8(second, bytes[1]);
    Com_RxIndication(0u, &pdu);
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignalGroup(1u));
    bytes[0]      = 99u;
    pdu.SduLength = 1u;
    Com_RxIndication(0u, &pdu);
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignalGroup(1u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, &actual));
    TEST_ASSERT_EQUAL_UINT8(first, actual);
    bytes[1]      = 100u;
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

static uint8   delivered[3];
static boolean losses[3];

static void
snapshot_notify(CbkHandleIdType handle)
{
    const unsigned int index = notifications;
    TEST_ASSERT_EQUAL_UINT(0u, locked);
    TEST_ASSERT_EQUAL_UINT(2u, handle);
    TEST_ASSERT_LESS_THAN_UINT(3u, index);
    if (index == 0u)
    {
        uint8             value;
        const PduInfoType pdu = {&value, NULL_PTR, 1u};
        for (value = 2u; value <= 4u; ++value)
        {
            Com_RxIndication(0u, &pdu);
        }
    }
    TEST_ASSERT_TRUE(Ecu_ComReadNotification(2u, &delivered[index], &losses[index]));
    ++notifications;
}

static void
test_snapshot_ring_keeps_oldest_frames_and_reports_loss(void)
{
    const Com_PduConfigType pdus[] = {
        {0u, TRUE, 1u, 0u, 0u, 1u, 0u, 0u}
    };
    const Com_SignalConfigType signals[] = {
        {2u, COM_UINT8, 0u, 8u, FALSE, 0u, 0u, 2u, NULL_PTR, 2u}
    };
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
        0u,
        NULL_PTR,
        NULL_PTR};
    uint8             input      = 1u;
    const PduInfoType pdu        = {&input, NULL_PTR, 1u};
    const uint8       expected[] = {1u, 2u, 3u};
    uint8             latest     = 0u;
    boolean           lost       = FALSE;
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
static void
test_deferred_rx_copies_borrowed_bytes_before_return(void)
{
    const Com_PduConfigType pdus[] = {
        {0u, TRUE, 1u, 0u, 0u, 1u, 2u, 0u}
    };
    const Com_SignalConfigType signals[] = {
        {2u, COM_UINT8, 0u, 8u, FALSE, 9u, 0u, 2u, NULL_PTR, 0u}
    };
    const Com_ConfigType config =
        {pdus, 1u, signals, 1u, 0u, notify, unexpected_timeout, NULL_PTR, NULL_PTR, NULL_PTR, 0u, NULL_PTR, NULL_PTR};
    uint8             value    = 21u;
    uint8             received = 0u;
    const PduInfoType pdu      = {&value, NULL_PTR, 1u};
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

static uint8                   wire_frame[8];
static unsigned int            sent;
static unsigned int            acknowledgements;
static boolean                 allow;
static const Com_PduConfigType pair[] = {
    {0u, FALSE, 8u, 255u, 0u, 1u, 0u, 0u},
    {0u, TRUE,  8u, 0u,   1u, 1u, 0u, 0u}
};
static const Com_SignalConfigType payload[] = {
    {0u, COM_UINT8, 32u, 4u, FALSE, 0u, 0u, 17u, NULL_PTR, 0u},
    {2u, COM_UINT8, 32u, 4u, FALSE, 0u, 0u, 2u,  NULL_PTR, 0u}
};

static Std_ReturnType
capture(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    TEST_ASSERT_EQUAL_UINT(0, id);
    TEST_ASSERT_EQUAL_UINT(8, info->SduLength);
    (void)memcpy(wire_frame, info->SduDataPtr, sizeof(wire_frame));
    ++sent;
    return E_OK;
}

static boolean
rx_filter(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    TEST_ASSERT_EQUAL_UINT(0, id);
    TEST_ASSERT_EQUAL_UINT(8, info->SduLength);
    return allow;
}

static boolean
tx_filter(PduIdType id, PduInfoType *info)
{
    info->SduDataPtr[7] = 42u;
    return rx_filter(id, info);
}

static void
acknowledged(CbkHandleIdType handle)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    TEST_ASSERT_EQUAL_UINT(17, handle);
    TEST_ASSERT_EQUAL_INT(COM_INIT, Com_GetStatus());
    ++acknowledgements;
}

/* Verifies: SWS_Com_00582, SWS_Com_00625, SWS_Com_00388, SWS_Com_00492, SWS_Com_00346,
 * SWS_Com_00221, SWS_Com_00330, SWS_Com_00467, SWS_Com_00279, SWS_Com_00305, SWS_Com_00494,
 * SWS_Com_00478, SWS_Com_00471, SWS_Com_00698, SWS_Com_00469, SWS_Com_00475,
 * SWS_Com_00700, SWS_Com_00816, SWS_Com_00719, SWS_Com_91016, SWS_Com_00883 */
static void
test_direct_mixed_mdt_and_confirmations(void)
{
    Com_PolicyType policies[] = {
        {0u, 2u, 1u, TRUE,  1u, tx_filter, NULL_PTR,  NULL_PTR, NULL_PTR},
        {0u, 0u, 0u, FALSE, 0u, NULL_PTR,  rx_filter, NULL_PTR, NULL_PTR}
    };
    Com_TransferType bindings[] = {
        {TRUE,  acknowledged},
        {FALSE, NULL_PTR    }
    };
    const Com_ConfigType config =
        {pair, 2u, payload, 2u, 0u, notify, unexpected_timeout, capture, reject_tx, NULL_PTR, 0u, policies, bindings};
    uint8             value = 3u;
    uint8             copy[8];
    PduInfoType       output = {copy, NULL_PTR, 8u};
    const PduInfoType frame  = {wire_frame, NULL_PTR, 8u};
    sent                     = 0u;
    acknowledgements         = 0u;
    allow                    = TRUE;
    Com_Init(&config);
    Com_IpduGroupStart(0u, TRUE);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(0, sent);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1, sent);
    TEST_ASSERT_EQUAL_UINT8(0xf3u, wire_frame[4]);
    TEST_ASSERT_EQUAL_UINT8(42u, wire_frame[7]);
    TEST_ASSERT_EQUAL_UINT8(255u, wire_frame[6]);
    Ecu_ComMainFunctionTx();
    Com_TxConfirmation(0u, E_OK);
    TEST_ASSERT_EQUAL_UINT(0, acknowledgements);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_TriggerTransmit(0u, &output));
    TEST_ASSERT_EQUAL_UINT8(0xf3u, copy[4]);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1, sent);
    Ecu_ComMainFunctionTx();
    Com_TxConfirmation(0u, E_NOT_OK);
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(3, sent);
    Com_TxConfirmation(0u, E_OK);
    TEST_ASSERT_EQUAL_UINT(1, acknowledgements);
    allow = FALSE;
    Com_RxIndication(0u, &frame);
    TEST_ASSERT_EQUAL_UINT(0, notifications);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_TriggerIPDUSend(0u));
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(3, sent);
    allow = TRUE;
    Com_RxIndication(0u, &frame);
    TEST_ASSERT_EQUAL_UINT(1, notifications);
    Com_DeInit();
    policies[0].period = 2u;
    policies[0].delay  = 0u;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(4, sent);
    Com_TxConfirmation(0u, E_OK);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    Com_TxConfirmation(0u, E_OK);
    TEST_ASSERT_EQUAL_UINT(1, acknowledgements);
    Ecu_ComMainFunctionTx();
    Com_TxConfirmation(0u, E_OK);
    TEST_ASSERT_EQUAL_UINT(6, sent);
    TEST_ASSERT_EQUAL_UINT(2, acknowledgements);
    Com_DeInit();
    bindings[0].triggered = FALSE;
    policies[0].direct    = FALSE;
    policies[0].period    = 0u;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(6, sent);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_TriggerIPDUSend(0u));
    TEST_ASSERT_EQUAL_UINT(7, sent);
    Com_DeInit();
    policies[0].period = 1u;
    Com_Init(&config);
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(9, sent);
    Com_DeInit();
    bindings[0].triggered = TRUE;
    policies[0].direct    = TRUE;
    policies[0].period    = 0u;
    policies[0].count     = 0u;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(10, sent);
    Com_SwitchIpduTxMode(0u, FALSE);
    Com_SwitchIpduTxMode(0u, TRUE);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(11, sent);
    Com_DeInit();
    policies[0].delay = 2u;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_TriggerIPDUSend(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(12, sent);
    value = 9u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(13, sent);
    TEST_ASSERT_EQUAL_UINT8(0xf9u, wire_frame[4]);
}

static void
test_protection_and_injected_frames(void)
{
    const uint8        ids[16]   = {0u, 1u, 2u, 3u, 4u, 5u, 6u, 7u, 8u, 9u, 10u, 11u, 12u, 13u, 14u, 15u};
    const unsigned int moduli[]  = {15u, 16u, 256u};
    Com_ProtectionType formats[] = {
        {COM_P01, 0u, 8u,  1u, 0x123u, NULL_PTR},
        {COM_P02, 0u, 8u,  1u, 0u,     ids     },
        {COM_P05, 0u, 16u, 1u, 0x123u, NULL_PTR}
    };
    const PduInfoType frame = {wire_frame, NULL_PTR, 8u};
    unsigned int      index;
    for (index = 0; index < 3; ++index)
    {
        const Com_PolicyType policies[] = {
            {1u, 0u, 0u, FALSE, 0u, NULL_PTR, NULL_PTR, &formats[index], NULL_PTR},
            {0u, 0u, 0u, FALSE, 0u, NULL_PTR, NULL_PTR, &formats[index], NULL_PTR}
        };
        Com_PduConfigType    pdus[] = {pair[0], pair[1]};
        const Com_ConfigType config = {
            pdus,
            2u,
            payload,
            2u,
            0u,
            notify,
            unexpected_timeout,
            capture,
            reject_tx,
            NULL_PTR,
            0u,
            policies,
            NULL_PTR};
        pdus[0].unused_byte = 0u;
        notifications       = 0u;
        Com_Init(&config);
        Com_IpduGroupStart(0u, TRUE);
        Ecu_ComMainFunctionTx();
        if (index == 0u)
        {
            /* PRS E2E Table 6.6. */
            TEST_ASSERT_EQUAL_UINT8(0xccu, wire_frame[0]);
        }
        Com_RxIndication(0u, &frame);
        TEST_ASSERT_EQUAL_INT(COM_E2E_OK, Ecu_ComCheckStatus(0u));
        Com_RxIndication(0u, &frame);
        TEST_ASSERT_EQUAL_INT(COM_E2E_REPEATED, Ecu_ComCheckStatus(0u));
        Ecu_ComMainFunctionTx();
        if (index == 0u)
        {
            TEST_ASSERT_EQUAL_UINT8(0x91u, wire_frame[0]);
        }
        wire_frame[0] ^= 1u;
        Com_RxIndication(0u, &frame);
        TEST_ASSERT_EQUAL_INT(COM_E2E_ERROR, Ecu_ComCheckStatus(0u));
        wire_frame[0] ^= 1u;
        Com_RxIndication(0u, &frame);
        TEST_ASSERT_EQUAL_INT(COM_E2E_OK, Ecu_ComCheckStatus(0u));
        Ecu_ComMainFunctionTx();
        Ecu_ComMainFunctionTx();
        Com_RxIndication(0u, &frame);
        TEST_ASSERT_EQUAL_INT(COM_E2E_WRONG_SEQUENCE, Ecu_ComCheckStatus(0u));
        TEST_ASSERT_EQUAL_UINT(2, notifications);
        Com_DeInit();
        /* Check an allowed lost frame, then roll over at the profile's modulus. */
        formats[index].delta = 2u;
        Com_Init(&config);
        Com_IpduGroupStart(0u, TRUE);
        unsigned int step;
        for (step = 0u; step <= moduli[index]; ++step)
        {
            Ecu_ComMainFunctionTx();
            const uint8 sequence = wire_frame[formats[index].counter_bit / 8u];
            TEST_ASSERT_EQUAL_UINT((step + (index == 1u ? 1u : 0u)) % moduli[index], sequence);
            if (step != 1u)
            {
                Com_RxIndication(0u, &frame);
                TEST_ASSERT_EQUAL_INT(COM_E2E_OK, Ecu_ComCheckStatus(0u));
            }
        }
        Com_DeInit();
    }
}

static unsigned int expirations;
static boolean      failed;

static void
received(CbkHandleIdType handle)
{
    TEST_ASSERT_EQUAL_UINT(0, locked);
    TEST_ASSERT_EQUAL_UINT(2, handle);
    failed = FALSE;
}

static void
expired(CbkHandleIdType handle)
{
    uint8 value = 0u;
    TEST_ASSERT_EQUAL_UINT(0, locked);
    TEST_ASSERT_EQUAL_UINT(2, handle);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Com_ReceiveSignal(2u, &value));
    TEST_ASSERT_EQUAL_UINT8(42u, value);
    ++expirations;
    failed = TRUE;
}

static void
periods(uint32 ticks)
{
    for (uint32 i = 0u; i < ticks; ++i)
    {
        Ecu_ComMainFunctionRx();
    }
}

/* Verifies: SWS_Com_00787, 00733, 00738 */
static void
verify_deadline(uint32 first)
{
    const Com_PduConfigType    pdu    = {0u, TRUE, 1u, 0u, 0u, 1u, 0u, first};
    const Com_SignalConfigType signal = {2u, COM_UINT8, 0u, 8u, FALSE, 42u, 250u, 2u, NULL_PTR, 0u};
    const Com_ConfigType       config =
        {&pdu, 1u, &signal, 1u, 0u, received, expired, NULL_PTR, NULL_PTR, NULL_PTR, 0u, NULL_PTR, NULL_PTR};
    uint8             data = 42u;
    const PduInfoType info = {&data, NULL_PTR, 1u};
    expirations            = 0u;
    failed                 = FALSE;
    Com_Init(&config);
    Com_IpduGroupStart(0u, TRUE);
    Com_EnableReceptionDM(0u);
    periods(999u);
    TEST_ASSERT_EQUAL_UINT(0, expirations);
    periods(201u);
    TEST_ASSERT_EQUAL_UINT(first ? 1u : 0u, expirations);
    TEST_ASSERT_EQUAL(first != 0u, failed);
    Com_RxIndication(0u, &info);
    TEST_ASSERT_FALSE(failed);
    periods(249u);
    TEST_ASSERT_FALSE(failed);
    periods(1u);
    TEST_ASSERT_TRUE(failed);
    periods(250u);
    TEST_ASSERT_EQUAL_UINT(first ? 3u : 2u, expirations);
    Com_RxIndication(0u, &info);
    TEST_ASSERT_FALSE(failed);
    periods(249u);
    Com_DisableReceptionDM(0u);
    periods(1200u);
    TEST_ASSERT_FALSE(failed);
    Com_EnableReceptionDM(0u);
    periods(999u);
    TEST_ASSERT_FALSE(failed);
    Com_IpduGroupStop(0u);
    periods(1200u);
    TEST_ASSERT_FALSE(failed);
    Com_IpduGroupStart(0u, FALSE);
    periods(999u);
    TEST_ASSERT_FALSE(failed);
    periods(1u);
    TEST_ASSERT_EQUAL(first != 0u, failed);
    Com_RxIndication(0u, &info);
    periods(250u);
    TEST_ASSERT_TRUE(failed);
    Com_DeInit();
}

static void
test_wait_for_first_reception(void)
{
    verify_deadline(0u);
}

static void
test_monitor_first_reception(void)
{
    verify_deadline(1000u);
}

/* Verifies: SWS_Com_00291 */
static void
test_group_and_signal_share_pdu_deadline(void)
{
    const Com_PduConfigType    pdu       = {0u, TRUE, 3u, 0u, 0u, 3u, 0u, 10u};
    const Com_SignalConfigType signals[] = {
        {0u, COM_UINT8, 0u,  8u, FALSE, 0u, 5u, 2u, NULL_PTR, 0u},
        {1u, COM_UINT8, 8u,  8u, FALSE, 0u, 0u, 0u, NULL_PTR, 0u},
        {2u, COM_UINT8, 16u, 8u, FALSE, 0u, 3u, 3u, NULL_PTR, 0u}
    };
    const Com_SignalGroupConfigType group = {0u, 0u, 2u};
    const Com_ConfigType            config =
        {&pdu, 1u, signals, 3u, 0u, notify, notify, NULL_PTR, NULL_PTR, &group, 1u, NULL_PTR, NULL_PTR};
    Com_Init(&config);
    Com_IpduGroupStart(0u, TRUE);
    Com_EnableReceptionDM(0u);
    periods(9u);
    TEST_ASSERT_EQUAL_UINT(0, notifications);
    periods(1u);
    TEST_ASSERT_EQUAL_UINT(2, notifications);
    periods(2u);
    TEST_ASSERT_EQUAL_UINT(2, notifications);
    periods(1u);
    TEST_ASSERT_EQUAL_UINT(4, notifications);
    Com_DeInit();
}

/* The router and COM must never hold nested state areas. */
void
SchM_Enter_PduR_PDUR_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT(0u, locked);
    locked = 2u;
}

void
SchM_Exit_PduR_PDUR_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT(2u, locked);
    locked = 0u;
}

static unsigned refusals;
static unsigned cancelled;
static unsigned rejected;

static Std_ReturnType
mailbox(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_EQUAL_UINT(42u, id);
    TEST_ASSERT_EQUAL_UINT(E_OK, capture(0u, info));
    return (sent <= refusals) ? E_NOT_OK : E_OK;
}

static void
observe_refusal(PduIdType id, Std_ReturnType result)
{
    TEST_ASSERT_EQUAL_UINT(0u, locked);
    TEST_ASSERT_EQUAL_UINT(0u, id);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, result);
    ++rejected;
}

static Std_ReturnType
cancel_tx(PduIdType id)
{
    TEST_ASSERT_EQUAL_UINT(0u, locked);
    TEST_ASSERT_EQUAL_UINT(0u, id);
    ++cancelled;
    return E_NOT_OK;
}

static void
start_mailbox(const Com_PolicyType *policy, unsigned busy)
{
    static const Com_TransferType binding = {TRUE, acknowledged};
    static const PduR_TxRouteType route =
        {PDUR_UP_COM, 0u, PDUR_LO_LSDUR, 42u, mailbox, Com_TxConfirmation, Com_TriggerTransmit};
    static const PduR_PBConfigType router = {1u, NULL_PTR, 0u, &route, 1u, NULL_PTR, 0u};
    static Com_ConfigType          config;
    PduR_Init(&router);
    config = (Com_ConfigType){
        pair,
        1u,
        payload,
        1u,
        0u,
        NULL_PTR,
        NULL_PTR,
        PduR_ComTransmit,
        observe_refusal,
        NULL_PTR,
        0u,
        policy,
        &binding};
    sent             = 0u;
    refusals         = busy;
    rejected         = 0u;
    cancelled        = 0u;
    acknowledgements = 0u;
    Com_Init(&config);
    TEST_ASSERT_EQUAL_UINT(COM_INIT, Com_GetStatus());
}

/* Verifies: SWS_Com_00773, 00776, 00828
 * SWS_Com_00475, 00469, 00124: DIRECT, MIXED and PERIODIC. Only the first two
 * have an event source, so the cyclic case cannot pass by scheduling a second event. */
static void
test_retry_latest_and_mdt(void)
{
    static const Com_ProtectionType protection = {COM_P01, 0u, 8u, 1u, 0x123u, NULL_PTR};
    static const Com_PolicyType     policies[] = {
        {.direct = TRUE, .delay = 3u},
        {.direct = TRUE, .period = 5u, .delay = 3u},
        {.period = 5u, .delay = 3u, .protection = &protection}
    };
    for (unsigned i = 0u; i < 3u; ++i)
    {
        uint8       value = 1u;
        uint8       bytes[8];
        PduInfoType copy = {bytes, NULL_PTR, 8u};
        start_mailbox(&policies[i], 1u);
        TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
        Ecu_ComMainFunctionTx();
        TEST_ASSERT_EQUAL_UINT(1u, rejected);
        TEST_ASSERT_EQUAL_UINT(0xf1u, wire_frame[4]);
        const uint8 crc     = wire_frame[0];
        const uint8 counter = wire_frame[1];
        value               = 7u;
        TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
        TEST_ASSERT_EQUAL_UINT(E_OK, PduR_CanIfTriggerTransmit(42u, &copy));
        TEST_ASSERT_EQUAL_UINT(0xf7u, bytes[4]);
        Ecu_ComMainFunctionTx();
        TEST_ASSERT_EQUAL_UINT(2u, sent);
        TEST_ASSERT_EQUAL_UINT(0xf7u, wire_frame[4]);
        if (policies[i].protection != NULL_PTR)
        {
            TEST_ASSERT_EQUAL_UINT(counter, wire_frame[1]);
            TEST_ASSERT_NOT_EQUAL(crc, wire_frame[0]);
        }
        PduR_CanIfTxConfirmation(42u, E_NOT_OK);
        Ecu_ComMainFunctionTx();
        Ecu_ComMainFunctionTx();
        TEST_ASSERT_EQUAL_UINT(2u, sent);
        TEST_ASSERT_EQUAL_UINT(0u, acknowledgements);
        TEST_ASSERT_EQUAL_UINT(E_OK, Com_TriggerIPDUSend(0u));
        TEST_ASSERT_EQUAL_UINT(2u, sent);
        Ecu_ComMainFunctionTx();
        TEST_ASSERT_EQUAL_UINT(3u, sent);
        Com_DeInit();
    }
}

/* Verifies: SWS_Com_00774, 00775, 00304, 00708, 00878, 00879, 00880, 00392, 00308
 * SWS_Com_00124: negative confirmation is silent and leaves the original timer running. */
static void
test_retry_expires_and_async_failure_does_not_retry(void)
{
    static const Com_TxDeadlineType dm     = {3u, 2u, 17u, notify, cancel_tx};
    static const Com_PolicyType     policy = {.direct = TRUE, .delay = 5u, .deadline = &dm};
    uint8                           value  = 3u;
    start_mailbox(&policy, 3u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(3u, rejected);
    TEST_ASSERT_EQUAL_UINT(0u, notifications);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(3u, sent);
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    TEST_ASSERT_EQUAL_UINT(1u, cancelled);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_TriggerIPDUSend(0u));
    PduR_CanIfTxConfirmation(42u, E_NOT_OK);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(4u, sent);
    TEST_ASSERT_EQUAL_UINT(2u, notifications);
    TEST_ASSERT_EQUAL_UINT(2u, cancelled);
    TEST_ASSERT_EQUAL_UINT(0u, acknowledgements);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_TriggerIPDUSend(0u));
    PduR_CanIfTxConfirmation(42u, E_OK);
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, acknowledgements);
    TEST_ASSERT_EQUAL_UINT(2u, notifications);
}

/* SWS_Com_00773, 00835, 00475: pending retry survives NONE and uses the latest
 * PENDING data. No new DIRECT event or running deadline can cause another request. */
static void
test_retry_survives_none(void)
{
    static const Com_TxDeadlineType dm     = {1u, 1u, 17u, notify, cancel_tx};
    static const Com_PolicyType     policy = {.direct = TRUE, .deadline = &dm};
    uint8                           value  = 5u;
    start_mailbox(&policy, 1u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_TriggerIPDUSend(0u));
    Com_SwitchIpduTxMode(0u, FALSE);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(0xf5u, wire_frame[4]);
    PduR_CanIfTxConfirmation(42u, E_NOT_OK);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    TEST_ASSERT_EQUAL_UINT(0u, notifications);
    TEST_ASSERT_EQUAL_UINT(0u, cancelled);
}

/* SWS_Com_00878, SWS_Com_00392, SWS_Com_00708, SWS_Com_00304.
 * Even a one-tick window must include the first lower-layer request. */
static void
test_direct_deadline_starts_on_dispatch(void)
{
    static const Com_TxDeadlineType dm     = {1u, 1u, 17u, notify, cancel_tx};
    static const Com_PolicyType     policy = {.direct = TRUE, .repetition = 2u, .count = 1u, .deadline = &dm};
    uint8                           value  = 1u;
    start_mailbox(&policy, 0u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    TEST_ASSERT_EQUAL_UINT(0u, cancelled);
    TEST_ASSERT_EQUAL_UINT(0u, notifications);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, cancelled);
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, sent);
}

/* SWS_Com_00739, SWS_Com_00828, SWS_Com_00878, SWS_Com_00392.
 * The replacement sequence waits for MDT and then gets its entire timeout. */
static void
test_direct_replacement_waits_for_mdt(void)
{
    static const Com_TxDeadlineType dm = {2u, 2u, 17u, notify, cancel_tx};
    static const Com_PolicyType policy = {.direct = TRUE, .delay = 3u, .repetition = 2u, .count = 1u, .deadline = &dm};
    uint8                       value  = 1u;
    start_mailbox(&policy, 0u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    value = 7u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    TEST_ASSERT_EQUAL_UINT(0u, cancelled);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    TEST_ASSERT_EQUAL_UINT(0xf7u, wire_frame[4]);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(0u, notifications);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    TEST_ASSERT_EQUAL_UINT(1u, cancelled);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
}

/* SWS_Com_00878, SWS_Com_00879, SWS_Com_00739. Coalesced writes preserve the
 * first window. A zero first interval selects the regular timeout in this policy. */
static void
test_direct_first_window(void)
{
    static const Com_TxDeadlineType windows[] = {
        {2u, 1u, 17u, notify, cancel_tx},
        {0u, 2u, 17u, notify, cancel_tx}
    };
    for (unsigned i = 0u; i < 2u; ++i)
    {
        const Com_PolicyType policy = {.direct = TRUE, .repetition = 3u, .count = 1u, .deadline = &windows[i]};
        uint8                value  = 1u;
        start_mailbox(&policy, 0u);
        TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
        value = 3u;
        TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
        Ecu_ComMainFunctionTx();
        TEST_ASSERT_EQUAL_UINT(0xf3u, wire_frame[4]);
        Ecu_ComMainFunctionTx();
        TEST_ASSERT_EQUAL_UINT(i, notifications);
        Ecu_ComMainFunctionTx();
        TEST_ASSERT_EQUAL_UINT(i + 1u, notifications);
        TEST_ASSERT_EQUAL_UINT(1u, cancelled);
        TEST_ASSERT_EQUAL_UINT(1u, sent);
        Com_DeInit();
    }
}

/* Verifies: SWS_Com_00308, 00392, 00739 */
static void
test_direct_sequence_deadline(void)
{
    static const Com_TxDeadlineType dm     = {4u, 4u, 17u, notify, cancel_tx};
    static const Com_PolicyType     policy = {.direct = TRUE, .repetition = 2u, .count = 1u, .deadline = &dm};
    uint8                           value  = 2u;
    start_mailbox(&policy, 0u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    PduR_CanIfTxConfirmation(42u, E_OK);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    PduR_CanIfTxConfirmation(42u, E_OK);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(0u, notifications);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(3u, sent);
    PduR_CanIfTxConfirmation(42u, E_NOT_OK);
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, notifications);
    TEST_ASSERT_EQUAL_UINT(1u, cancelled);
    TEST_ASSERT_EQUAL_UINT(0u, acknowledgements);
    TEST_ASSERT_EQUAL_UINT(3u, sent);
}

/* SWS_Com_00305, 00494, 00773, 00776: retry on tick 2 does not shift tick 4.
 * The retry reuses the unconsumed E2E P01 counter. */
static void
test_retry_keeps_repetition_phase_and_protection(void)
{
    static const Com_ProtectionType protection = {COM_P01, 0u, 8u, 1u, 0x123u, NULL_PTR};
    static const Com_PolicyType     policy =
        {.direct = TRUE, .period = 6u, .repetition = 3u, .count = 1u, .protection = &protection};
    uint8 value = 1u;
    start_mailbox(&policy, 1u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Com_SendSignal(0u, &value));
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(1u, rejected);
    const uint8 counter = wire_frame[1];
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    TEST_ASSERT_EQUAL_UINT(counter, wire_frame[1]);
    PduR_CanIfTxConfirmation(42u, E_OK);
    TEST_ASSERT_EQUAL_UINT(0u, acknowledgements);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(3u, sent);
    TEST_ASSERT_NOT_EQUAL(counter, wire_frame[1]);
    PduR_CanIfTxConfirmation(42u, E_OK);
    TEST_ASSERT_EQUAL_UINT(1u, acknowledgements);
    Ecu_ComMainFunctionTx();
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(3u, sent);
    Ecu_ComMainFunctionTx();
    TEST_ASSERT_EQUAL_UINT(4u, sent);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_retry_latest_and_mdt);
    RUN_TEST(test_retry_survives_none);
    RUN_TEST(test_direct_deadline_starts_on_dispatch);
    RUN_TEST(test_direct_replacement_waits_for_mdt);
    RUN_TEST(test_direct_first_window);
    RUN_TEST(test_direct_sequence_deadline);
    RUN_TEST(test_retry_expires_and_async_failure_does_not_retry);
    RUN_TEST(test_retry_keeps_repetition_phase_and_protection);
    RUN_TEST(test_wait_for_first_reception);
    RUN_TEST(test_monitor_first_reception);
    RUN_TEST(test_group_and_signal_share_pdu_deadline);
    RUN_TEST(test_direct_mixed_mdt_and_confirmations);
    RUN_TEST(test_protection_and_injected_frames);
    RUN_TEST(test_binary32_and_boolean_in_both_byte_orders);
    RUN_TEST(test_opaque_array_at_can_fd_limit);
    RUN_TEST(test_group_shadow_separates_pdu_and_member_access);
    RUN_TEST(test_snapshot_ring_keeps_oldest_frames_and_reports_loss);
    RUN_TEST(test_deferred_rx_copies_borrowed_bytes_before_return);
    return UNITY_END();
}
