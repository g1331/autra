/** @file Exercise FiM against synchronous monitor snapshots. */
#include "FiM.h"
#include "FiM_Dem.h"
#include "Dem.h"
#include "Det.h"
#include "SchM_FiM.h"
#include "unity.h"

#ifdef TEST_FIM_POLLING
const boolean FiM_Triggered = FALSE;
#else
const boolean FiM_Triggered = TRUE;
#endif
const Dem_EventIdType FiM_Events[FIM_EVENT_COUNT] = {1u, 2u};
const FiM_FunctionIdType FiM_Functions[FIM_FID_COUNT] = {0u, 1u, 2u, 65535u};
const FiM_LinkType FiM_Links[FIM_LINK_COUNT] = {
    {0u, 0u, FIM_LAST_FAILED},
    {1u, 0u, FIM_LAST_FAILED},
    {0u, 1u, FIM_NOT_TESTED},
    {0u, 2u, FIM_TESTED},
    {0u, 3u, FIM_TESTED_AND_FAILED}};
static boolean held;
static uint8 last_error;
static uint8 last_api;
static uint8 monitors[2];

void SchM_Enter_FiM_FIM_STATE(void)
{
    TEST_ASSERT_FALSE(held);
    held = TRUE;
}
void SchM_Exit_FiM_FIM_STATE(void)
{
    TEST_ASSERT_TRUE(held);
    held = FALSE;
}
Std_ReturnType Dem_GetMonitorStatus(Dem_EventIdType id, Dem_MonitorStatusType *status)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_TRUE(id == 1u || id == 2u);
    *status = monitors[id - 1u];
    return *status == 255u ? E_NOT_OK : E_OK;
}
Std_ReturnType Det_ReportError(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_EQUAL_UINT(11u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    last_error = error;
    last_api = api;
    return E_OK;
}
void setUp(void)
{
    last_error = 0u;
    monitors[0] = 2u;
    monitors[1] = 0u;
    FiM_Init(NULL_PTR);
}
void tearDown(void) { TEST_ASSERT_FALSE(held); }
static void check(uint16 id, boolean expected)
{
    boolean permission = !expected;
    TEST_ASSERT_EQUAL_UINT(E_OK, FiM_GetFunctionPermission(id, &permission));
    TEST_ASSERT_EQUAL_UINT(expected, permission);
}
// Verifies: SWS_Fim_00045, 00055–00059, 00076, 00078, 00104
static void initialization_and_errors(void)
{
    boolean permission = TRUE;
    Std_VersionInfoType info;
    FiM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, last_error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, FiM_GetFunctionPermission(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT(FIM_E_UNINIT, last_error);
    FiM_GetVersionInfo(&info);
    TEST_ASSERT_EQUAL_UINT(11u, info.moduleID);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, FiM_GetFunctionPermission(0u, &permission));
    TEST_ASSERT_FALSE(permission);
    TEST_ASSERT_EQUAL_UINT(FIM_E_UNINIT, last_error);
    FiM_DemTriggerOnMonitorStatus(1u);
    TEST_ASSERT_EQUAL_UINT(2u, last_api);
    FiM_DemInit();
    check(1u, FALSE);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, FiM_GetFunctionPermission(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT(FIM_E_PARAM_POINTER, last_error);
    permission = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, FiM_GetFunctionPermission(3u, &permission));
    TEST_ASSERT_FALSE(permission);
    TEST_ASSERT_EQUAL_UINT(FIM_E_FID_OUT_OF_RANGE, last_error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, FiM_SetFunctionAvailable(3u, TRUE));
    TEST_ASSERT_EQUAL_UINT(7u, last_api);
    FiM_DemTriggerOnMonitorStatus(3u);
    TEST_ASSERT_EQUAL_UINT(FIM_E_EVENTID_OUT_OF_RANGE, last_error);
    FiM_GetVersionInfo(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(4u, last_api);
    TEST_ASSERT_EQUAL_UINT(FIM_E_PARAM_POINTER, last_error);
}
// Verifies: SWS_Fim_00060, 00067, 00070
static void update(Dem_EventIdType id)
{
    FiM_DemTriggerOnMonitorStatus(id);
    if (!FiM_Triggered) {
        FiM_MainFunction();
    }
}

// Verifies: SWS_Fim_00012, 00097
static void masks(void)
{
    const boolean expected[4][4] = {
        {TRUE, TRUE, FALSE, TRUE},
        {FALSE, TRUE, FALSE, FALSE},
        {TRUE, FALSE, TRUE, TRUE},
        {FALSE, FALSE, TRUE, TRUE}};
    FiM_DemInit();
    for (uint8 status = 0u; status < 4u; ++status) {
        monitors[0] = status;
        update(1u);
        for (uint8 i = 0u; i < 4u; ++i) {
            check(FiM_Functions[i], expected[status][i]);
        }
    }
    monitors[0] = 255u;
    update(1u);
    for (uint8 i = 0u; i < 4u; ++i) {
        check(FiM_Functions[i], TRUE);
    }
    TEST_ASSERT_EQUAL_UINT(0u, last_error);
}
// Verifies: SWS_Fim_00105, 00106
static void summary_and_availability(void)
{
    FiM_DemInit();
    check(0u, TRUE);
    monitors[0] = 1u;
    FiM_DemTriggerOnMonitorStatus(1u);
    check(0u, !FiM_Triggered);
    FiM_MainFunction();
    check(0u, FALSE);
    update(1u);
    check(0u, FALSE);
    monitors[1] = 1u;
    update(2u);
    monitors[0] = 0u;
    update(1u);
    check(0u, FALSE);
    TEST_ASSERT_EQUAL_UINT(E_OK, FiM_SetFunctionAvailable(0u, FALSE));
    monitors[1] = 0u;
    update(2u);
    check(0u, FALSE);
    TEST_ASSERT_EQUAL_UINT(E_OK, FiM_SetFunctionAvailable(0u, TRUE));
    check(0u, TRUE);
    TEST_ASSERT_EQUAL_UINT(0u, last_error);
}
int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(initialization_and_errors);
    RUN_TEST(masks);
    RUN_TEST(summary_and_availability);
    return UNITY_END();
}
