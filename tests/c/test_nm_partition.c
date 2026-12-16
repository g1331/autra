/** @file Synchronous owner dispatch with separate caller and destination threads. */
#include "Nm_Cfg.h"
#include "CanNm.h"
#include "CanIf.h"
#include "ComM_Nm.h"
#include "Det.h"
#include "SchM_CanNm.h"
#include "unity.h"
#include <pthread.h>

enum { CALLER = 1u, KERNEL = 2u, BUS = 3u, NETWORK = 6u, RX = 17u };
static pthread_t caller;
static uint16 destination;
static uint16 bus_owner;
static uint16 comm_owner;
static unsigned errors;
static unsigned forwards;
static uint8 sent_cbv;
static boolean reject;
static boolean misroute;

static uint16 current(void) { return pthread_equal(pthread_self(), caller) ? CALLER : destination; }

typedef struct {
    Nm_ExecuteType execute;
    const Nm_CallType *call;
    Std_ReturnType status;
} Invocation;

static void *run(void *argument)
{
    Invocation *invocation = argument;
    invocation->status = invocation->execute(invocation->call);
    return NULL;
}

static Std_ReturnType forward(uint16 target, Nm_ExecuteType execute, const Nm_CallType *call)
{
    pthread_t thread;
    Invocation invocation = {execute, call, E_NOT_OK};
    ++forwards;
    if (reject) {
        return E_NOT_OK;
    }
    destination = misroute ? CALLER : target;
    TEST_ASSERT_EQUAL_INT(0, pthread_create(&thread, NULL, run, &invocation));
    TEST_ASSERT_EQUAL_INT(0, pthread_join(thread, NULL));
    return invocation.status;
}

static const Nm_ChannelConfigType binding = {NETWORK, NM_BUSNM_CANNM, BUS, FALSE};
static unsigned failures;
static void indication_failed(NetworkHandleType network, uint8 service)
{
    TEST_ASSERT_EQUAL_UINT(CALLER, current());
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    TEST_ASSERT_EQUAL_HEX8(0x12u, service);
    ++failures;
}
static const Nm_PartitionType transport = {current, forward, indication_failed};
const Nm_ConfigType Nm_Config = {&binding, 1u, KERNEL, &transport};
static const CanNm_ChannelConfigType channel = {
    .network = NETWORK,
    .length = 4u,
    .node_id = 0x21u,
    .nid = CANNM_PDU_BYTE_1,
    .cbv = CANNM_PDU_BYTE_0,
    .node_detection = TRUE,
    .cycle = 3u,
    .offset = 2u,
    .repeat = 6u,
    .timeout = 8u,
    .wait_sleep = 4u};
static const CanNm_RxPduType receive = {RX, NETWORK};
static const CanNm_ConfigType config = {&channel, 1u, &receive, 1u, FALSE};

void SchM_Enter_CanNm_CANNM_STATE(void) { bus_owner = current(); }
void SchM_Exit_CanNm_CANNM_STATE(void) {}
void ComM_Nm_NetworkMode(NetworkHandleType network)
{
    if (network == NETWORK) {
        comm_owner = current();
    }
}
void ComM_Nm_NetworkStartIndication(NetworkHandleType network) { (void)network; }
void ComM_Nm_PrepareBusSleepMode(NetworkHandleType network) { (void)network; }
void ComM_Nm_BusSleepMode(NetworkHandleType network) { (void)network; }
Std_ReturnType CanIf_Transmit(PduIdType id, const PduInfoType *pdu)
{
    (void)id;
    sent_cbv = pdu->SduDataPtr[0];
    return E_OK;
}
Std_ReturnType Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    (void)module;
    (void)instance;
    (void)service;
    (void)error;
    ++errors;
    return E_OK;
}
Std_ReturnType Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    return Det_ReportError(module, instance, service, error);
}

void setUp(void) { caller = pthread_self(); }
void tearDown(void) {}

/* Verifies: SWS_Nm_00243, 00485, 00486 */
static void test_synchronous_owner_dispatch_with_det_off(void)
{
    uint8 frame[] = {0u, 0x72u, 0xaau, 0xbbu};
    const PduInfoType pdu = {frame, NULL_PTR, sizeof(frame)};
    uint8 data[sizeof(frame)] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRequest(NETWORK));
    CanNm_Init(&config);
    Nm_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetNodeIdentifier(NETWORK, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRequest(0u));
    TEST_ASSERT_EQUAL_UINT(0u, errors);
    TEST_ASSERT_EQUAL_UINT(0u, forwards);
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_NetworkRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(BUS, bus_owner);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetPduData(NETWORK, data));
    CanNm_RxIndication(RX, &pdu);
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_GetPduData(NETWORK, data));
    TEST_ASSERT_EQUAL_UINT(BUS, bus_owner);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(frame, data, sizeof(frame));
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_GetNodeIdentifier(NETWORK, data));
    TEST_ASSERT_EQUAL_HEX8(0x72u, data[0]);
    for (unsigned tick = 0u; tick < 7u; ++tick) {
        CanNm_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(KERNEL, comm_owner);
    TEST_ASSERT_EQUAL_UINT(5u, forwards);
    TEST_ASSERT_EQUAL_HEX8(0u, sent_cbv);
    CanNm_TxConfirmation(channel.confirmation, E_OK);
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_RepeatMessageRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(BUS, bus_owner);
    for (unsigned tick = 0u; tick < 3u; ++tick) {
        CanNm_MainFunction();
    }
    TEST_ASSERT_EQUAL_HEX8(1u, sent_cbv);

    bus_owner = 0u;
    comm_owner = 0u;
    reject = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetLocalNodeIdentifier(NETWORK, data));
    TEST_ASSERT_EQUAL_HEX8(0x72u, data[0]);
    Nm_NetworkMode(NETWORK);
    reject = FALSE;
    misroute = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRelease(NETWORK));
    Nm_NetworkMode(NETWORK);
    TEST_ASSERT_EQUAL_UINT(0u, bus_owner);
    TEST_ASSERT_EQUAL_UINT(0u, comm_owner);
    TEST_ASSERT_EQUAL_UINT(2u, failures);
    TEST_ASSERT_EQUAL_UINT(0u, errors);
}

int main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_synchronous_owner_dispatch_with_det_off);
    return UNITY_END();
}
