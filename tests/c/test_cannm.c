/** @file CanNm tick timing, upper notifications and NM payload contracts. */
#include "CanIf.h"
#include "CanNm.h"
#include "Det.h"
#include "SchM_CanNm.h"
#include "unity.h"

enum { NETWORK = 6u, RX = 11u, TX = 12u, CONFIRMATION = 13u, LENGTH = 4u };

typedef enum { NONE, START, NETWORK_MODE, PREPARE, SLEEP, TX_FAILURE } Notice;

static Notice notice;
static uint8 sent;
static uint8 payload[LENGTH];
static uint8 runtime_errors;
static uint8 runtime_error;
static uint8 runtime_service;
static boolean locked;

static const CanNm_RxPduType rx = {RX, NETWORK};
static const CanNm_ChannelConfigType channel = {
    .network = NETWORK,
    .transmit = TX,
    .confirmation = CONFIRMATION,
    .length = LENGTH,
    .node_id = 0x5au,
    .nid = CANNM_PDU_BYTE_0,
    .cbv = CANNM_PDU_BYTE_1,
    .node_detection = TRUE,
    .cycle = 3u,
    .offset = 2u,
    .repeat = 6u,
    .timeout = 8u,
    .wait_sleep = 4u};
static const CanNm_ConfigType active = {&channel, 1u, &rx, 1u, FALSE};

void SchM_Enter_CanNm_CANNM_STATE(void)
{
    TEST_ASSERT_FALSE(locked);
    locked = TRUE;
}

void SchM_Exit_CanNm_CANNM_STATE(void)
{
    TEST_ASSERT_TRUE(locked);
    locked = FALSE;
}

static void notify(NetworkHandleType network, Notice value)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    TEST_ASSERT_EQUAL_UINT(NONE, notice);
    notice = value;
}

void Nm_NetworkStartIndication(NetworkHandleType network) { notify(network, START); }
void Nm_NetworkMode(NetworkHandleType network) { notify(network, NETWORK_MODE); }
void Nm_PrepareBusSleepMode(NetworkHandleType network) { notify(network, PREPARE); }
void Nm_BusSleepMode(NetworkHandleType network) { notify(network, SLEEP); }
void Nm_TxTimeoutException(NetworkHandleType network) { notify(network, TX_FAILURE); }

Std_ReturnType CanIf_Transmit(PduIdType id, const PduInfoType *pdu)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(TX, id);
    TEST_ASSERT_EQUAL_UINT(LENGTH, pdu->SduLength);
    TEST_ASSERT_NOT_NULL(pdu->SduDataPtr);
    for (size_t i = 0u; i < LENGTH; ++i) {
        payload[i] = pdu->SduDataPtr[i];
    }
    ++sent;
    return E_OK;
}

Std_ReturnType Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    (void)module;
    (void)instance;
    (void)service;
    (void)error;
    TEST_FAIL_MESSAGE("unexpected development error");
    return E_NOT_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(31u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    ++runtime_errors;
    runtime_service = service;
    runtime_error = error;
    return E_OK;
}

void setUp(void)
{
    notice = NONE;
    sent = 0u;
    runtime_errors = 0u;
    CanNm_Init(&active);
}

void tearDown(void) { TEST_ASSERT_FALSE(locked); }

static void expect_state(Nm_StateType expected_state, Nm_ModeType expected_mode)
{
    Nm_StateType state = NM_STATE_UNINIT;
    Nm_ModeType mode = (Nm_ModeType)0xffu;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(expected_state, state);
    TEST_ASSERT_EQUAL_UINT(expected_mode, mode);
}

static void expect_notice(Notice expected)
{
    TEST_ASSERT_EQUAL_UINT(expected, notice);
    notice = NONE;
}

static void tick(uint8 count)
{
    for (uint8 i = 0u; i < count; ++i) {
        CanNm_MainFunction();
    }
}

static void receive(uint8 cbv)
{
    uint8 bytes[LENGTH] = {0x1bu, cbv, 0xffu, 0xffu};
    const PduInfoType pdu = {bytes, NULL_PTR, LENGTH};
    CanNm_RxIndication(RX, &pdu);
}

/* Verifies: SWS_CanNm_00091–00094, 00096, 00097, 00102, 00106, 00108, 00109 */
/* Verifies: SWS_CanNm_00114, 00126, 00141, 00143, 00144, 00147, 00314 */
/* Verifies[CanNm]: SWS_BSW_00071 */
static void test_SWS_CanNm_00248_passive_start_and_timed_sleep_deliver_notices(void)
{
    tick(2u);
    expect_state(NM_STATE_BUS_SLEEP, NM_MODE_BUS_SLEEP);
    expect_notice(NONE);
    TEST_ASSERT_EQUAL_UINT(0u, sent);

    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_PassiveStartUp(NETWORK));
    tick(1u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    expect_notice(NETWORK_MODE);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_PassiveStartUp(NETWORK));
    tick(5u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    tick(1u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    tick(1u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    tick(1u);
    expect_state(NM_STATE_PREPARE_BUS_SLEEP, NM_MODE_PREPARE_BUS_SLEEP);
    expect_notice(PREPARE);
    tick(3u);
    expect_state(NM_STATE_PREPARE_BUS_SLEEP, NM_MODE_PREPARE_BUS_SLEEP);
    expect_notice(NONE);
    tick(1u);
    expect_state(NM_STATE_BUS_SLEEP, NM_MODE_BUS_SLEEP);
    expect_notice(SLEEP);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    TEST_ASSERT_EQUAL_UINT(0u, runtime_errors);
}

/* Verifies: SWS_CanNm_00040, 00100, 00103, 00104, 00120, 00121, 00129 */
static void test_SWS_CanNm_00005_repeat_message_uses_offset_and_cycle(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    expect_notice(NETWORK_MODE);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(0u, sent);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    const uint8 first[] = {0x5au, 0u, 0xffu, 0xffu};
    /* Verifies: SWS_CanNm_00013 */
    TEST_ASSERT_EQUAL_HEX8_ARRAY(first, payload, LENGTH);
    tick(2u);
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    tick(1u);
    expect_state(NM_STATE_NORMAL_OPERATION, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_RepeatMessageRequest(NETWORK));
    tick(1u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    tick(2u);
    TEST_ASSERT_EQUAL_UINT(3u, sent);
    TEST_ASSERT_EQUAL_HEX8(1u, payload[1]);
    tick(6u);
    expect_state(NM_STATE_NORMAL_OPERATION, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(5u, sent);
    TEST_ASSERT_EQUAL_HEX8(0u, payload[1]); /* Verifies: SWS_CanNm_00107 */
}

/* Verifies: SWS_CanNm_00105, 00118, 00315 */
static void test_SWS_CanNm_00124_only_prepare_sleep_restarts_on_rx(void)
{
    receive(0u);
    tick(1u);
    expect_notice(START);
    expect_state(NM_STATE_BUS_SLEEP, NM_MODE_BUS_SLEEP);
    TEST_ASSERT_EQUAL_UINT(1u, runtime_errors);
    TEST_ASSERT_EQUAL_HEX8(0x42u, runtime_service);
    TEST_ASSERT_EQUAL_HEX8(0x04u, runtime_error);
    TEST_ASSERT_EQUAL_UINT(0u, sent);

    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(7u);
    expect_notice(NETWORK_MODE);
    expect_state(NM_STATE_NORMAL_OPERATION, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRelease(NETWORK));
    tick(1u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    tick(1u);
    expect_notice(PREPARE);
    receive(0u);
    tick(1u);
    expect_notice(NETWORK_MODE);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
}

/* Verifies: SWS_CanNm_00098, 00099, 00206, 00246 */
static void test_SWS_CanNm_00109_sleep_deadline_restarts_on_rx_and_successful_tx(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_PassiveStartUp(NETWORK));
    tick(7u);
    expect_notice(NETWORK_MODE);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    receive(0u);
    tick(8u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    expect_notice(NONE);
    CanNm_TxConfirmation(CONFIRMATION, E_OK);
    tick(8u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    expect_notice(NONE);

    TEST_ASSERT_EQUAL_UINT(2u, sent);

    /* An unsuccessful confirmation reports failure without extending the deadline. */
    CanNm_TxConfirmation(CONFIRMATION, E_NOT_OK);
    expect_notice(TX_FAILURE);
    tick(1u);
    expect_state(NM_STATE_PREPARE_BUS_SLEEP, NM_MODE_PREPARE_BUS_SLEEP);
    expect_notice(PREPARE);
}

static void test_last_accepted_frame(void)
{
    uint8 data[LENGTH] = {0x34u, 0u, 0xaau, 0xbbu};
    uint8 output[LENGTH + 1u] = {0x55u, 0u, 0u, 0u, 0xccu};
    PduInfoType pdu = {data, NULL_PTR, LENGTH};
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_GetPduData(NETWORK, output));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_GetNodeIdentifier(NETWORK, output));
    TEST_ASSERT_EQUAL_HEX8(0x55u, output[0]);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetLocalNodeIdentifier(NETWORK, output));
    TEST_ASSERT_EQUAL_HEX8(0x5au, output[0]);
    CanNm_RxIndication(RX, &pdu);
    data[0] = 0x78u;
    pdu.SduLength = LENGTH - 1u;
    CanNm_RxIndication(RX, &pdu);
    pdu.SduLength = LENGTH;
    CanNm_SetRxDisabled(NETWORK, TRUE);
    CanNm_RxIndication(RX, &pdu);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetPduData(NETWORK, output));
    const uint8 expected[] = {0x34u, 0u, 0xaau, 0xbbu, 0xccu};
    TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, output, LENGTH + 1u);
    CanNm_SetRxDisabled(NETWORK, FALSE);
    CanNm_RxIndication(RX, &pdu);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetNodeIdentifier(NETWORK, output));
    TEST_ASSERT_EQUAL_HEX8(0x78u, output[0]);
    CanNm_Init(&active);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_GetPduData(NETWORK, output));
    TEST_ASSERT_EQUAL_HEX8(0x78u, output[0]);
}

int main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_last_accepted_frame);
    RUN_TEST(test_SWS_CanNm_00248_passive_start_and_timed_sleep_deliver_notices);
    RUN_TEST(test_SWS_CanNm_00005_repeat_message_uses_offset_and_cycle);
    RUN_TEST(test_SWS_CanNm_00124_only_prepare_sleep_restarts_on_rx);
    RUN_TEST(test_SWS_CanNm_00109_sleep_deadline_restarts_on_rx_and_successful_tx);
    return UNITY_END();
}
