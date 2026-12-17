#include "Det.h"
#include "LinTrcv.h"
#include "LinTrcv_Host.h"
#include "SchM_LinTrcv.h"
#include "unity.h"

static uint32 area_depth = 0u;
static uint32 det_count = 0u;
static uint8 last_det_error = 0u;
static uint32 wakeup_notified_mask = 0u;

void SchM_Enter_LinTrcv_LINTRCV_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++area_depth;
}

void SchM_Exit_LinTrcv_LINTRCV_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(1u, area_depth);
    --area_depth;
}

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++det_count;
    last_det_error = ErrorId;
    return E_OK;
}

static void on_wakeup(uint32 mask)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    wakeup_notified_mask |= mask;
}

void setUp(void)
{
    area_depth = 0u;
    det_count = 0u;
    last_det_error = 0u;
    wakeup_notified_mask = 0u;
}

void tearDown(void) { TEST_ASSERT_EQUAL_UINT32(0u, area_depth); }

static void test_lintrcv_modes_and_wakeup(void)
{
    const LinTrcv_ChannelConfigType channels[1] = {{0u, TRUE, TRUE, 0x20u, &on_wakeup}};
    const LinTrcv_ConfigType cfg = {channels, 1u, TRUE, TRUE};
    LinTrcv_Init(&cfg);

    Std_VersionInfoType ver;
    LinTrcv_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(LINTRCV_MODULE_ID, ver.moduleID);

    LinTrcv_TrcvModeType mode = LINTRCV_TRCV_MODE_NORMAL;
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_INT(LINTRCV_TRCV_MODE_SLEEP, mode);

    LinTrcv_TrcvWakeupReasonType reason = LINTRCV_WU_ERROR;
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_GetBusWuReason(0u, &reason));
    TEST_ASSERT_EQUAL_INT(LINTRCV_WU_RESET, reason);

    /* Bus wakeup in SLEEP reports EcuM wakeup event via CheckWakeup. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_HostTriggerWakeup(0u, LINTRCV_WU_BY_BUS));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_GetBusWuReason(0u, &reason));
    TEST_ASSERT_EQUAL_INT(LINTRCV_WU_BY_BUS, reason);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_CheckWakeup(0u));
    TEST_ASSERT_EQUAL_HEX32(0x20u, wakeup_notified_mask);

    /* Transition SLEEP -> NORMAL -> STANDBY -> SLEEP and CheckWakeup in NORMAL rejection. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetOpMode(0u, LINTRCV_TRCV_MODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_INT(LINTRCV_TRCV_MODE_NORMAL, mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_GetBusWuReason(0u, &reason));
    TEST_ASSERT_EQUAL_INT(LINTRCV_WU_INTERNALLY, reason);

    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_CheckWakeup(0u));
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_TRCV_NOT_SLEEP, last_det_error);

    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetOpMode(0u, LINTRCV_TRCV_MODE_STANDBY));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetWakeupMode(0u, LINTRCV_WUMODE_DISABLE));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_HostTriggerWakeup(0u, LINTRCV_WU_BY_PIN));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetWakeupMode(0u, LINTRCV_WUMODE_ENABLE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetOpMode(0u, LINTRCV_TRCV_MODE_SLEEP));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_HostTriggerWakeup(0u, LINTRCV_WU_BY_PIN));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetWakeupMode(0u, LINTRCV_WUMODE_CLEAR));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_CheckWakeup(0u));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_lintrcv_modes_and_wakeup);
    return UNITY_END();
}
