/** @file Immutable PduR and LSduR route admission and lower-layer refusal. */
#include "CanIf.h"
#include "LSduR.h"
#include "LSduR_CanIf.h"
#include "LSduR_PduR.h"
#include "PduR.h"
#include "PduR_CanIf.h"
#include "PduR_Com.h"
#include "PduR_Dcm.h"
#include "SchM_LSduR.h"
#include "SchM_PduR.h"
#include "unity.h"

enum
{
    COM_TX     = 7u,
    ROUTER_TX  = 8u,
    CAN_TX     = 9u,
    UNKNOWN_TX = 10u
};

static boolean           held;
static uint8             sent;
static uint8             confirmed;
static Std_ReturnType    lower_result;
static uint8             payload[] = {0xB2u, 0xA1u};
static const PduInfoType frame     = {.SduDataPtr = payload, .SduLength = sizeof(payload)};

static void
enter_area(void)
{
    TEST_ASSERT_FALSE(held);
    held = TRUE;
}

static void
exit_area(void)
{
    TEST_ASSERT_TRUE(held);
    held = FALSE;
}

void
SchM_Enter_LSduR_LSDUR_STATE(void)
{
    enter_area();
}
void
SchM_Exit_LSduR_LSDUR_STATE(void)
{
    exit_area();
}
void
SchM_Enter_PduR_PDUR_STATE(void)
{
    enter_area();
}
void
SchM_Exit_PduR_PDUR_STATE(void)
{
    exit_area();
}

Std_ReturnType
CanIf_Transmit(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_EQUAL_UINT(CAN_TX, id);
    TEST_ASSERT_EQUAL_PTR(&frame, info);
    ++sent;
    return lower_result;
}

static void
com_confirmation(PduIdType id, Std_ReturnType result)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_EQUAL_UINT(COM_TX, id);
    TEST_ASSERT_EQUAL_UINT(E_OK, result);
    ++confirmed;
}

static Std_ReturnType
transmit_to_lsdur(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_NOT_NULL(info);
    return LSduR_PduRTransmit(id, info);
}

static const LSduR_TxRouteType lower_route = {
    .module       = LSDUR_UP_PDUR,
    .upper        = ROUTER_TX,
    .lower        = CAN_TX,
    .confirmation = PduR_CanIfTxConfirmation,
};
static const LSduR_PBConfigType lsdu_config = {
    .id             = 1u,
    .transmit       = &lower_route,
    .transmit_count = 1u,
};
static const PduR_TxRouteType upper_route = {
    .module       = PDUR_UP_COM,
    .upper        = COM_TX,
    .lower_module = PDUR_LO_LSDUR,
    .lower        = ROUTER_TX,
    .transmit     = transmit_to_lsdur,
    .confirmation = com_confirmation,
};
static const PduR_PBConfigType pdu_config = {
    .id             = 1u,
    .transmit       = &upper_route,
    .transmit_count = 1u,
};

void
setUp(void)
{
    sent         = 0u;
    confirmed    = 0u;
    lower_result = E_OK;
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(held);
}

static void
routing_rejects_invalid_configs_without_publishing_them(void)
{
    static const LSduR_TxRouteType no_lower_callback = {
        .module = LSDUR_UP_PDUR,
        .upper  = ROUTER_TX,
        .lower  = CAN_TX,
    };
    static const LSduR_PBConfigType bad_lower = {
        .id             = 2u,
        .transmit       = &no_lower_callback,
        .transmit_count = 1u,
    };
    static const PduR_TxRouteType no_upper_callback = {
        .module       = PDUR_UP_COM,
        .upper        = COM_TX,
        .lower_module = PDUR_LO_LSDUR,
        .lower        = ROUTER_TX,
        .transmit     = transmit_to_lsdur,
    };
    static const PduR_PBConfigType bad_upper = {
        .id             = 2u,
        .transmit       = &no_upper_callback,
        .transmit_count = 1u,
    };

    LSduR_Init(NULL_PTR);
    PduR_Init(NULL_PTR);
    LSduR_Init(&bad_lower);
    PduR_Init(&bad_upper);
    TEST_ASSERT_EQUAL_UINT(0u, LSduR_GetConfigurationId());
    TEST_ASSERT_EQUAL_UINT(0u, PduR_GetConfigurationId());
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, LSduR_PduRTransmit(ROUTER_TX, &frame));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, PduR_ComTransmit(COM_TX, &frame));
    TEST_ASSERT_EQUAL_UINT(0u, sent);
}

static void
routing_forwards_only_valid_pdus_and_recovers_from_lower_refusal(void)
{
    PduInfoType requested = frame;
    LSduR_Init(&lsdu_config);
    PduR_Init(&pdu_config);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, PduR_ComTransmit(COM_TX, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, LSduR_PduRTransmit(ROUTER_TX, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, PduR_DcmTransmit(COM_TX, &frame));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, PduR_ComTransmit(UNKNOWN_TX, &frame));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, LSduR_PduRTransmit(UNKNOWN_TX, &frame));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, LSduR_CanIfTriggerTransmit(CAN_TX, &requested));
    TEST_ASSERT_EQUAL_UINT(sizeof(payload), requested.SduLength);
    TEST_ASSERT_EQUAL_UINT(0u, sent);

    lower_result = E_NOT_OK;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, PduR_ComTransmit(COM_TX, &frame));
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    TEST_ASSERT_EQUAL_UINT(0u, confirmed);
    lower_result = E_OK;
    TEST_ASSERT_EQUAL_UINT(E_OK, PduR_ComTransmit(COM_TX, &frame));
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    LSduR_CanIfTxConfirmation(UNKNOWN_TX, E_OK);
    TEST_ASSERT_EQUAL_UINT(0u, confirmed);
    LSduR_CanIfTxConfirmation(CAN_TX, E_OK);
    TEST_ASSERT_EQUAL_UINT(1u, confirmed);
}

int
main(void)
{
    (void)UNITY_BEGIN();
    /* Both routers publish their first valid configuration for the ECU lifetime. */
    RUN_TEST(routing_rejects_invalid_configs_without_publishing_them);
    RUN_TEST(routing_forwards_only_valid_pdus_and_recovers_from_lower_refusal);
    return UNITY_END();
}
