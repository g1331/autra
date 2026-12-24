/** @file DET public types and reports before and after initialization. */
#include "Det.h"
#include "Det_Platform.h"
#include "SchM_Det.h"
#include "unity.h"
#include <stdlib.h>

static boolean area_held;
static uint8   calls;

boolean Det_PlatformEnterDevelopmentReport(void)
{
    TEST_FAIL_MESSAGE("Runtime error must not enter the development report path");
    return FALSE;
}

void Det_PlatformHalt(void)
{
    TEST_FAIL_MESSAGE("Runtime error must not halt");
    abort();
}

void SchM_Enter_Det_DET_STATE(void)
{
    TEST_ASSERT_FALSE(area_held);
    area_held = TRUE;
}

void SchM_Exit_Det_DET_STATE(void)
{
    TEST_ASSERT_TRUE(area_held);
    area_held = FALSE;
}

static Std_ReturnType record_runtime_error(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    TEST_ASSERT_FALSE(area_held);
    TEST_ASSERT_EQUAL_UINT(300u, module);
    TEST_ASSERT_EQUAL_UINT(2u, instance);
    TEST_ASSERT_EQUAL_UINT(3u, api);
    TEST_ASSERT_EQUAL_UINT(4u, error);
    ++calls;
    return E_NOT_OK;
}

void setUp(void)
{
    calls = 0u;
}
void tearDown(void)
{
    TEST_ASSERT_FALSE(area_held);
}

/* Verifies: SWS_Det_00037, 91001, 00210 */
static void test_SWS_Det_00503_runtime_error_with_and_without_configuration(void)
{
    static const Det_ErrorHookType notifications[] = {record_runtime_error, record_runtime_error};
    static const Det_ConfigType    config          = {
        .runtime_callouts      = notifications,
        .runtime_callout_count = 2u,
    };
    const Std_VersionInfoType version                           = {.moduleID = 300u};
    Std_ReturnType (*const report)(uint16, uint8, uint8, uint8) = Det_ReportRuntimeError;

    TEST_ASSERT_EQUAL_UINT(E_OK, report(version.moduleID, 2u, 3u, 4u));
    TEST_ASSERT_EQUAL_UINT(0u, calls);
    Det_Init(&config);
    Det_Start();
    TEST_ASSERT_EQUAL_UINT(E_OK, report(300u, 2u, 3u, 4u));
    TEST_ASSERT_EQUAL_UINT(2u, calls);
}

int main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_SWS_Det_00503_runtime_error_with_and_without_configuration);
    return UNITY_END();
}
