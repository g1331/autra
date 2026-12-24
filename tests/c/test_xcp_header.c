/** @file Standalone C99 verification that Xcp.h exposes Xcp_RxIndication and Xcp_TxConfirmation. */
#include "Xcp.h"
#include "unity.h"

static uint8                      calibration[4];
static const Xcp_MemoryRegionType regions[] = {{0x100u, 4u, calibration, calibration}};
static const Xcp_ConfigType       cfg       = {regions, 1u, 4u, 5u, 8u};
static unsigned                   sends;
static boolean                    held;
static uint8                      last_pid;
static uint8                      last_det;

void           SchM_Enter_Xcp_XCP_STATE(void);
void           SchM_Exit_Xcp_XCP_STATE(void);
Std_ReturnType Det_ReportError(uint16 module, uint8 instance, uint8 api, uint8 error);
Std_ReturnType PduR_XcpTransmit(PduIdType id, const PduInfoType *info);

void SchM_Enter_Xcp_XCP_STATE(void)
{
    TEST_ASSERT_FALSE(held);
    held = TRUE;
}

void SchM_Exit_Xcp_XCP_STATE(void)
{
    TEST_ASSERT_TRUE(held);
    held = FALSE;
}

Std_ReturnType Det_ReportError(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_EQUAL_UINT(212u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    (void)api;
    last_det = error;
    return E_OK;
}

Std_ReturnType PduR_XcpTransmit(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_EQUAL_UINT(5u, id);
    TEST_ASSERT_EQUAL_UINT(8u, info->SduLength);
    last_pid = info->SduDataPtr[0];
    ++sends;
    return E_OK;
}

void setUp(void)
{
    sends    = 0u;
    last_pid = 0u;
    last_det = 0u;
    Xcp_Init(&cfg);
}

void tearDown(void)
{
    TEST_ASSERT_FALSE(held);
}

/* Verifies: SWS_Xcp_00813, 00814 */
static void test_xcp_header_declares_callbacks(void)
{
    uint8             connect[8] = {0xFFu};
    const PduInfoType info       = {connect, NULL_PTR, 8u};
    Xcp_RxIndication(4u, &info);
    TEST_ASSERT_EQUAL_UINT(1u, sends);
    TEST_ASSERT_EQUAL_HEX8(0xFFu, last_pid);
    TEST_ASSERT_EQUAL_UINT(0u, last_det);
    Xcp_TxConfirmation(5u, E_OK);
    TEST_ASSERT_EQUAL_UINT(0u, last_det);

    uint8             status[8] = {0xFDu};
    const PduInfoType next      = {status, NULL_PTR, 8u};
    Xcp_RxIndication(4u, &next);
    TEST_ASSERT_EQUAL_UINT(2u, sends);
    TEST_ASSERT_EQUAL_HEX8(0xFFu, last_pid);
    Xcp_TxConfirmation(5u, E_OK);
    TEST_ASSERT_EQUAL_UINT(0u, last_det);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_xcp_header_declares_callbacks);
    return UNITY_END();
}
