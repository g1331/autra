/** @file Exercise CanTrcv mode state machine, wakeup controls, and EcuM wakeup notification. */
#include "CanTrcv.h"
#include "CanTrcv_Host.h"
#include "Det.h"
#include "SchM_CanTrcv.h"
#include "unity.h"

#include <string.h>

#define TEST_CANTRCV_WK_MASK (UINT32_C(1) << 7u)

static struct {
    unsigned ecum_wakeup_hits;
    uint32 last_wakeup_mask;
    unsigned det_dev;
    uint8 last_api;
    uint8 last_error;
    boolean held;
} obs;

static void on_ecum_wakeup(uint32 mask)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.ecum_wakeup_hits;
    obs.last_wakeup_mask = mask;
}

static const CanTrcv_ChannelConfigType test_channels[] = {
    {0u, TRUE, CANTRCV_TRCVMODE_STANDBY, 5000u, TRUE, TEST_CANTRCV_WK_MASK, on_ecum_wakeup},
    {1u, TRUE, CANTRCV_TRCVMODE_SLEEP, 1000u, FALSE, 0u, NULL_PTR},
};

static const CanTrcv_ConfigType test_config = {
    .channels = test_channels,
    .channel_count = 2u,
    .dev_error_detect = TRUE,
    .wakeup_by_polling = TRUE,
};

void SchM_Enter_CanTrcv_CANTRCV_STATE(void)
{
    TEST_ASSERT_FALSE(obs.held);
    obs.held = TRUE;
}

void SchM_Exit_CanTrcv_CANTRCV_STATE(void)
{
    TEST_ASSERT_TRUE(obs.held);
    obs.held = FALSE;
}

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT16(CANTRCV_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT8(0u, InstanceId);
    ++obs.det_dev;
    obs.last_api = ApiId;
    obs.last_error = ErrorId;
    return E_OK;
}

void setUp(void) { (void)memset(&obs, 0, sizeof(obs)); }

void tearDown(void) { TEST_ASSERT_FALSE(obs.held); }

static void test_version_info_and_mode_transitions(void)
{
    Std_VersionInfoType ver = {0};
    CanTrcv_TrcvModeType mode = CANTRCV_TRCVMODE_NORMAL;
    CanTrcv_TrcvWakeupReasonType reason = CANTRCV_WU_ERROR;

    CanTrcv_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(CANTRCV_MODULE_ID, ver.moduleID);

    CanTrcv_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_E_INIT_FAILED, obs.last_error);

    CanTrcv_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_TRCVMODE_STANDBY, mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetOpMode(1u, &mode));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_TRCVMODE_SLEEP, mode);

    /* SLEEP -> STANDBY directly is forbidden (must enter NORMAL first). */
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetOpMode(1u, CANTRCV_TRCVMODE_STANDBY));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_E_TRCV_NOT_NORMAL, obs.last_error);

    /* STANDBY -> NORMAL -> STANDBY -> SLEEP succeeds; NORMAL -> SLEEP rejected. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetBusWuReason(0u, &reason));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_WU_INTERNALLY, reason);

    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_SLEEP));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_E_TRCV_NOT_STANDBY, obs.last_error);

    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_STANDBY));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_SLEEP));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_TRCVMODE_SLEEP, mode);
}

static void test_wakeup_latch_disable_enable_clear_and_polling(void)
{
    CanTrcv_TrcvWakeupReasonType reason = CANTRCV_WU_ERROR;
    CanTrcv_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_SLEEP));

    /* Disable wakeup notification, inject bus wakeup: latched, not yet reported. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetWakeupMode(0u, CANTRCV_WUMODE_DISABLE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_HostTriggerWakeup(0u, CANTRCV_WU_BY_BUS));
    TEST_ASSERT_EQUAL_UINT(0u, obs.ecum_wakeup_hits);
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetBusWuReason(0u, &reason));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_WU_BY_BUS, reason);

    /* Re-enabling immediately reports stored wakeup to EcuM callback. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetWakeupMode(0u, CANTRCV_WUMODE_ENABLE));
    TEST_ASSERT_EQUAL_UINT(1u, obs.ecum_wakeup_hits);
    TEST_ASSERT_EQUAL_UINT32(TEST_CANTRCV_WK_MASK, obs.last_wakeup_mask);

    /* Polling MainFunction also detects pending wakeup via CheckWakeup. */
    CanTrcv_MainFunction();
    TEST_ASSERT_EQUAL_UINT(2u, obs.ecum_wakeup_hits);

    /* Clearing resets stored event and reason. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetWakeupMode(0u, CANTRCV_WUMODE_CLEAR));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_CheckWakeup(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetBusWuReason(0u, &reason));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_WU_RESET, reason);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_version_info_and_mode_transitions);
    RUN_TEST(test_wakeup_latch_disable_enable_clear_and_polling);
    return UNITY_END();
}
