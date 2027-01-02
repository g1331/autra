/** @file Synchronous owner dispatch with separate caller and destination threads. */
#include "Nm_Cfg.h"
#include "BswM_Nm.h"
#include "CanNm.h"
#include "LSduR_CanNm.h"
#include "PduR_CanNm.h"
#include "CanSM_CanIf.h"
#include "CanIf.h"
#include "ComM_Nm.h"
#include "Det.h"
#include "SchM_CanNm.h"
#include "unity.h"
#include "SchM_Nm.h"

#include <pthread.h>

static unsigned runtime_errors;
static boolean  nm_locked;
Std_ReturnType
PduR_CanNmTriggerTransmit(PduIdType id, PduInfoType *info)
{
    (void)id;
    (void)info;
    TEST_FAIL_MESSAGE("No user PDU configured");
    return E_NOT_OK;
}
void
PduR_CanNmTxConfirmation(PduIdType id, Std_ReturnType result)
{
    (void)id;
    (void)result;
    TEST_FAIL_MESSAGE("No user PDU configured");
}
void
CanSM_TxTimeoutException(NetworkHandleType id)
{
    (void)id;
    TEST_FAIL_MESSAGE("No PN deadline configured");
}
void
ComM_Nm_UpdateERA(NetworkHandleType network, const uint8 *data)
{
    (void)network;
    (void)data;
    TEST_FAIL_MESSAGE("No ERA configured");
}
void
ComM_Nm_UpdateEIRA(const uint8 *data)
{
    (void)data;
    TEST_FAIL_MESSAGE("No EIRA configured");
}
void
SchM_Enter_Nm_NM_STATE(void)
{
    TEST_ASSERT_FALSE(nm_locked);
    nm_locked = TRUE;
}
void
SchM_Exit_Nm_NM_STATE(void)
{
    TEST_ASSERT_TRUE(nm_locked);
    nm_locked = FALSE;
}

enum
{
    CALLER  = 1u,
    KERNEL  = 2u,
    BUS     = 3u,
    NETWORK = 6u,
    RX      = 17u
};
static pthread_t caller;
static uint16    destination;
static uint16    bus_owner;
static uint16    comm_owner;
static unsigned  errors;
static unsigned  forwards;
static uint8     sent_cbv;
static boolean   reject;
static boolean   misroute;

static uint16
current(void)
{
    return pthread_equal(pthread_self(), caller) ? CALLER : destination;
}

typedef struct
{
    Nm_ExecuteType     execute;
    const Nm_CallType *call;
    Std_ReturnType     status;
} Invocation;

static void *
run(void *argument)
{
    Invocation *invocation = argument;
    invocation->status     = invocation->execute(invocation->call);
    return NULL;
}

static Std_ReturnType
forward(uint16 target, Nm_ExecuteType execute, const Nm_CallType *call)
{
    pthread_t  thread;
    Invocation invocation = {execute, call, E_NOT_OK};
    ++forwards;
    if (reject)
    {
        return E_NOT_OK;
    }
    destination = misroute ? CALLER : target;
    TEST_ASSERT_EQUAL_INT(0, pthread_create(&thread, NULL, run, &invocation));
    TEST_ASSERT_EQUAL_INT(0, pthread_join(thread, NULL));
    return invocation.status;
}

static const Nm_ChannelConfigType binding = {NETWORK, NM_BUSNM_CANNM, BUS, FALSE, 0u, 0u};
static unsigned                   failures;
static void
indication_failed(NetworkHandleType network, uint8 service)
{
    TEST_ASSERT_EQUAL_UINT(CALLER, current());
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    TEST_ASSERT_EQUAL_HEX8(0x12u, service);
    ++failures;
}
static const Nm_PartitionType        transport = {current, forward, indication_failed};
const Nm_ConfigType                  Nm_Config = {&binding, 1u, KERNEL, &transport};
static const CanNm_ChannelConfigType channel   = {
    .network        = NETWORK,
    .length         = 4u,
    .node_id        = 0x21u,
    .nid            = CANNM_PDU_BYTE_1,
    .cbv            = CANNM_PDU_BYTE_0,
    .node_detection = TRUE,
    .cycle          = 3u,
    .offset         = 2u,
    .repeat         = 6u,
    .timeout        = 8u,
    .wait_sleep     = 4u};
static const CanNm_RxPduType  receive = {RX, NETWORK};
static const CanNm_ConfigType config  = {&channel, 1u, &receive, 1u, FALSE};

void
SchM_Enter_CanNm_CANNM_STATE(void)
{
    bus_owner = current();
}
void
SchM_Exit_CanNm_CANNM_STATE(void)
{
}
void
SchM_Enter_OsekNm_OSEKNM_STATE(void)
{
}
void
SchM_Exit_OsekNm_OSEKNM_STATE(void)
{
}
Std_ReturnType
LSduR_OsekNmTransmit(PduIdType id, const PduInfoType *pdu)
{
    (void)id;
    (void)pdu;
    return E_NOT_OK;
}
void
ComM_Nm_NetworkMode(NetworkHandleType network)
{
    if (network == NETWORK)
    {
        comm_owner = current();
    }
}
void
BswM_Nm_CarWakeUpIndication(NetworkHandleType network)
{
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    TEST_ASSERT_EQUAL_UINT(KERNEL, current());
}

void
ComM_Nm_NetworkStartIndication(NetworkHandleType network)
{
    (void)network;
}
void
ComM_Nm_PrepareBusSleepMode(NetworkHandleType network)
{
    (void)network;
}
void
ComM_Nm_BusSleepMode(NetworkHandleType network)
{
    (void)network;
}
Std_ReturnType
LSduR_CanNmTransmit(PduIdType id, const PduInfoType *pdu)
{
    (void)id;
    sent_cbv = pdu->SduDataPtr[0];
    return E_OK;
}
Std_ReturnType
Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    (void)module;
    (void)instance;
    (void)service;
    (void)error;
    ++errors;
    return E_OK;
}
Std_ReturnType
Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_EQUAL_UINT(31u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    TEST_ASSERT_EQUAL_UINT(0x42u, service);
    TEST_ASSERT_EQUAL_UINT(4u, error);
    ++runtime_errors;
    return E_OK;
}

void
setUp(void)
{
    caller = pthread_self();
}
void
tearDown(void)
{
}

/* Verifies: SWS_Nm_00243, 00485, 00486 */
static void
test_synchronous_owner_dispatch_with_det_off(void)
{
    uint8             frame[]             = {0u, 0x72u, 0xaau, 0xbbu};
    const PduInfoType pdu                 = {frame, NULL_PTR, sizeof(frame)};
    uint8             data[sizeof(frame)] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_NetworkRequest(NETWORK));
    CanNm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_GetPduData(NETWORK, NULL_PTR));
    Nm_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetNodeIdentifier(NETWORK, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRequest(0u));
    TEST_ASSERT_EQUAL_UINT(0u, errors);
    Nm_PncBitVectorTxIndication(NETWORK, data);
    Nm_UpdateIRA(0u, NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(0u, errors);
    TEST_ASSERT_EQUAL_UINT(0u, forwards);
    Nm_CarWakeUpIndication(NETWORK);
    TEST_ASSERT_EQUAL_UINT(1u, forwards);
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_NetworkRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(BUS, bus_owner);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetPduData(NETWORK, data));
    CanNm_RxIndication(RX, &pdu);
    TEST_ASSERT_EQUAL_UINT(1u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_GetPduData(NETWORK, data));
    TEST_ASSERT_EQUAL_UINT(BUS, bus_owner);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(frame, data, sizeof(frame));
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_GetNodeIdentifier(NETWORK, data));
    TEST_ASSERT_EQUAL_HEX8(0x72u, data[0]);
    for (unsigned tick = 0u; tick < 7u; ++tick)
    {
        CanNm_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(KERNEL, comm_owner);
    TEST_ASSERT_EQUAL_UINT(7u, forwards);
    TEST_ASSERT_EQUAL_HEX8(0u, sent_cbv);
    CanNm_TxConfirmation(channel.confirmation, E_OK);
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_RepeatMessageRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(BUS, bus_owner);
    for (unsigned tick = 0u; tick < 3u; ++tick)
    {
        CanNm_MainFunction();
    }
    TEST_ASSERT_EQUAL_HEX8(1u, sent_cbv);

    bus_owner  = 0u;
    comm_owner = 0u;
    reject     = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetLocalNodeIdentifier(NETWORK, data));
    TEST_ASSERT_EQUAL_HEX8(0x72u, data[0]);
    Nm_NetworkMode(NETWORK);
    reject   = FALSE;
    misroute = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRelease(NETWORK));
    Nm_NetworkMode(NETWORK);
    TEST_ASSERT_EQUAL_UINT(0u, bus_owner);
    TEST_ASSERT_EQUAL_UINT(0u, comm_owner);
    TEST_ASSERT_EQUAL_UINT(2u, failures);
    TEST_ASSERT_EQUAL_UINT(0u, errors);
}

int
main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_synchronous_owner_dispatch_with_det_off);
    return UNITY_END();
}
