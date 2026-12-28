/** @file Wire-level XCP state and access boundaries. */
#include "Xcp.h"
#include "Xcp_Cfg.h"
#include "Xcp_CanIf.h"
#include "PduR_Xcp.h"
#include "SchM_Xcp.h"
#include "Det.h"
#include "unity.h"
#include <string.h>

static uint8                      measurement[] = {7u, 8u};
static uint8                      calibration[4];
static const Xcp_MemoryRegionType regions[] = {
    {0x100u,      2u, measurement, NULL_PTR   },
    {0xFFFFFFFCu, 4u, calibration, calibration}
};
static const Xcp_ConfigType cfg     = {regions, 2u, 4u, 5u, 12u};
static const Xcp_ConfigType classic = {regions, 2u, 4u, 5u, 8u};
static uint8                response[12];
static unsigned             sends;
static boolean              held;
static Std_ReturnType       accepted;
static uint8                det;
static uint8                service;
static unsigned             reports;
void
SchM_Enter_Xcp_XCP_STATE(void)
{
    TEST_ASSERT_FALSE(held);
    held = TRUE;
}
void
SchM_Exit_Xcp_XCP_STATE(void)
{
    TEST_ASSERT_TRUE(held);
    held = FALSE;
}
Std_ReturnType
Det_ReportError(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_EQUAL_UINT(212u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    TEST_ASSERT_TRUE(api == 0u || api == 0x42u || api == 0x40u);
    ++reports;
    service = api;
    det     = error;
    return E_OK;
}
Std_ReturnType
PduR_XcpTransmit(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_EQUAL_UINT(5u, id);
    TEST_ASSERT_TRUE(info->SduLength == 8u || info->SduLength == 12u);
    memcpy(response, info->SduDataPtr, info->SduLength);
    ++sends;
    return accepted;
}
void
setUp(void)
{
    reports  = 0u;
    sends    = 0u;
    accepted = E_OK;
}
void
tearDown(void)
{
    TEST_ASSERT_FALSE(held);
}
static void
exchange(uint8 *data, uint8 length, uint8 pid, uint8 value)
{
    const PduInfoType info   = {data, NULL_PTR, length};
    unsigned          before = sends;
    Xcp_CanIfRxIndication(4u, &info);
    TEST_ASSERT_EQUAL_UINT(before + 1u, sends);
    TEST_ASSERT_EQUAL_HEX8(pid, response[0]);
    TEST_ASSERT_EQUAL_HEX8(value, response[1]);
    Xcp_CanIfTxConfirmation(5u, E_OK);
}
#define CTO(pid, value, ...) exchange((uint8[12]){__VA_ARGS__}, 12u, pid, value)
static void
transfers(void)
{
    Xcp_Init(&cfg);
    CTO(0xff, 1, 0xff);
    TEST_ASSERT_EQUAL_UINT(12, response[3]);
    CTO(0xff, 0, 0xfd);
    CTO(0xfe, 0, 0xfc);
    CTO(0xff, 0, 0xfb);
    CTO(0xff, 0, 0xfa);
    TEST_ASSERT_EQUAL_UINT(5u, response[4]);
    CTO(0xff, 'A', 0xf5, 5);
    TEST_ASSERT_EQUAL_MEMORY("Autra", &response[1], 5u);
    CTO(0xff, 0, 0xf6, 0, 0, 0, 0, 1);
    CTO(0xfe, 0x24, 0xf0, 1, 99);
    CTO(0xff, 7, 0xf5, 2);
    CTO(0xfe, 0x22, 0xf5, 1);
    CTO(0xfe, 0x22, 0xf4, 1, 0, 1, 0, 1);
    CTO(0xfe, 0x22, 0xf6, 0, 0, 0, 0x80);
    CTO(0xfe, 0x22, 0xf0, 1, 12);
    CTO(0xff, 0, 0xed, 2, 0, 0, 252, 255, 255, 255, 33, 44);
    CTO(0xfe, 0x22, 0xf0, 3, 77, 88, 99);
    TEST_ASSERT_EQUAL_UINT(0, calibration[2]);
    CTO(0xff, 0, 0xf0, 2, 55, 66);
    CTO(0xfe, 0x22, 0xf5, 1);
    CTO(0xff, 33, 0xf4, 4, 0, 0, 252, 255, 255, 255);
    TEST_ASSERT_EQUAL_UINT(66, response[4]);
    CTO(0xfe, 0x20, 0xda);
    CTO(0xfe, 0x20, 0xd2);
    CTO(0xff, 0, 0xfe);
}
static void
expect_report(uint8 api, uint8 error)
{
#if (XCP_DEV_ERROR_DETECT == STD_ON)
    TEST_ASSERT_EQUAL_UINT(1u, reports);
    TEST_ASSERT_EQUAL_HEX8(api, service);
    TEST_ASSERT_EQUAL_HEX8(error, det);
    reports = 0u;
#else
    (void)api;
    (void)error;
    TEST_ASSERT_EQUAL_UINT(0u, reports);
#endif
}

static void
invalid_calls_preserve_configuration(void)
{
    uint8             request[12] = {0xff};
    const PduInfoType info        = {request, NULL_PTR, 12u};
    Xcp_RxIndication(4u, &info);
    expect_report(0x42u, 0x02u);
    Xcp_TxConfirmation(5u, E_OK);
    expect_report(0x40u, 0x02u);

    Xcp_Init(&cfg);
    Xcp_Init(NULL_PTR);
    expect_report(0u, 0x04u);
    Xcp_RxIndication(3u, &info);
    expect_report(0x42u, 0x03u);
    TEST_ASSERT_EQUAL_UINT(0u, sends);
    CTO(0xff, 1, 0xff);
}

/* Verifies: SWS_Xcp_00813, 00814, 00863 */
static void
lifecycle(void)
{
    uint8       request[8] = {0xff};
    PduInfoType info       = {request, NULL_PTR, 8u};
    Xcp_Init(&classic);
    Xcp_RxIndication(4u, NULL_PTR);
    expect_report(0x42u, 0x12u);
    Xcp_RxIndication(4u, &info);
    Xcp_TxConfirmation(3u, E_OK);
    expect_report(0x40u, 0x03u);
    Xcp_RxIndication(4u, &info);
    TEST_ASSERT_EQUAL_UINT(1, sends);
    Xcp_TxConfirmation(5u, E_OK);
    exchange((uint8[8]){0xed, 1, 0, 0, 252, 255, 255, 255}, 8, 0xfe, 0x22);
    accepted = E_NOT_OK;
    Xcp_RxIndication(4u, &info);
    request[0] = 0xfd;
    Xcp_RxIndication(4u, &info);
    TEST_ASSERT_EQUAL_UINT(3, sends);
}
int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(invalid_calls_preserve_configuration);
    RUN_TEST(transfers);
    RUN_TEST(lifecycle);
    return UNITY_END();
}
