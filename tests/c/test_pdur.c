#include "PduR_Cfg.h"
#include "PduR_LinIf.h"
#include "SchM_PduR.h"
#include "unity.h"

static PduIdType received;
static PduIdType confirmed;
static boolean   held;

void
SchM_Enter_PduR_PDUR_STATE(void)
{
    TEST_ASSERT_FALSE(held);
    held = TRUE;
}

void
SchM_Exit_PduR_PDUR_STATE(void)
{
    TEST_ASSERT_TRUE(held);
    held = FALSE;
}

void
setUp(void)
{
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(held);
}

static Std_ReturnType
cancel(PduIdType id)
{
    return (id == 7u) ? E_OK : E_NOT_OK;
}

static void
receive(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_NOT_NULL(info);
    received = id;
}

static void
confirm(PduIdType id, Std_ReturnType result)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, result);
    confirmed = id;
}

static Std_ReturnType
transmit(PduIdType id, const PduInfoType *info)
{
    return ((id == 3u) && (info != NULL_PTR)) ? E_OK : E_NOT_OK;
}

static Std_ReturnType
trigger(PduIdType id, PduInfoType *info)
{
    info->SduDataPtr[0] = (uint8)id;
    return E_OK;
}

const PduR_CancelRouteType    PduR_CancelTxRoutes[PDUR_CDD_CHANNEL_COUNT] = {{6u, 7u, cancel}};
static const PduR_RxRouteType rx                                          = {1u, 2u, receive, NULL_PTR, 0u};
static const PduR_TxRouteType tx          = {PDUR_UP_COM, 4u, PDUR_LO_LINIF, 3u, transmit, confirm, trigger};
const PduR_PBConfigType       PduR_Config = {1u, &rx, 1u, &tx, 1u, NULL_PTR, 0u};

static void
test_linif_with_cdd_cancel(void)
{
    uint8       data = 0u;
    PduInfoType pdu  = {&data, NULL_PTR, 1u};
    PduR_Init(&PduR_Config);
    PduR_LinIfRxIndication(1u, &pdu);
    TEST_ASSERT_EQUAL_UINT(2u, received);
    PduR_LinIfTxConfirmation(3u, E_OK);
    TEST_ASSERT_EQUAL_UINT(4u, confirmed);
    TEST_ASSERT_EQUAL_UINT(E_OK, PduR_LinIfTriggerTransmit(3u, &pdu));
    TEST_ASSERT_EQUAL_UINT(4u, data);
    TEST_ASSERT_EQUAL_UINT(E_OK, PduR_CddCancelTransmit(6u));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, PduR_CddCancelTransmit(7u));
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_linif_with_cdd_cancel);
    return UNITY_END();
}
