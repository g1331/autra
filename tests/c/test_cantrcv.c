/** @file Exercise CanTrcv mode state machine, wakeup controls, and EcuM wakeup notification. */
#include "CanTrcv.h"
#include "CanTrcv_Host.h"
#include "Det.h"
#include "SchM_CanTrcv.h"
#include "unity.h"

#include <string.h>

#define TEST_CANTRCV_WK_MASK (UINT32_C(1) << 7u)

static struct
{
    unsigned ecum_wakeup_hits;
    uint32   last_wakeup_mask;
    unsigned probes;
    unsigned det_dev;
    uint8    last_api;
    uint8    last_error;
    boolean  held;
} obs;

static void
on_ecum_wakeup(uint32 mask)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.ecum_wakeup_hits;
    obs.last_wakeup_mask = mask;
}

static const CanTrcv_ChannelConfigType test_channels[] = {
    {0u, TRUE, CANTRCV_TRCVMODE_STANDBY, 5000u, TRUE,  TEST_CANTRCV_WK_MASK, on_ecum_wakeup, TRUE, 1u},
    {1u, TRUE, CANTRCV_TRCVMODE_SLEEP,   1000u, FALSE, 0u,                   NULL_PTR,       TRUE, 0u},
};

static const CanTrcv_ConfigType test_config = {
    .channels          = test_channels,
    .channel_count     = 2u,
    .dev_error_detect  = TRUE,
    .wakeup_by_polling = TRUE,
};

void
SchM_Enter_CanTrcv_CANTRCV_STATE(void)
{
    TEST_ASSERT_FALSE(obs.held);
    obs.held = TRUE;
}

void
SchM_Exit_CanTrcv_CANTRCV_STATE(void)
{
    TEST_ASSERT_TRUE(obs.held);
    obs.held = FALSE;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT16(CANTRCV_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT8(0u, InstanceId);
    ++obs.det_dev;
    obs.last_api   = ApiId;
    obs.last_error = ErrorId;
    return E_OK;
}

void
setUp(void)
{
    (void)memset(&obs, 0, sizeof(obs));
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(obs.held);
}

/* Verifies: SWS_CanTrcv_00102, 00106, 00148 */
static void
test_version_info_and_mode_transitions(void)
{
    Std_VersionInfoType          ver    = {0};
    CanTrcv_TrcvModeType         mode   = CANTRCV_TRCVMODE_NORMAL;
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
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_TRCVMODE_NORMAL, mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetBusWuReason(0u, &reason));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_WU_INTERNALLY, reason);

    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_SLEEP));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_E_TRCV_NOT_STANDBY, obs.last_error);

    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_STANDBY));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_SLEEP));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_TRCVMODE_SLEEP, mode);
}

/* Verifies: SWS_CanTrcv_00093, 00094, 00095, 00107, 00111, 00150 */
static void
test_wakeup_latch_disable_enable_clear_and_polling(void)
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
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetWakeupMode(0u, CANTRCV_WUMODE_DISABLE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetWakeupMode(0u, CANTRCV_WUMODE_CLEAR));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_CheckWakeup(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_GetBusWuReason(0u, &reason));
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_WU_RESET, reason);
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetWakeupMode(0u, CANTRCV_WUMODE_ENABLE));
    TEST_ASSERT_EQUAL_UINT(2u, obs.ecum_wakeup_hits);
}

/* Verifies: SWS_CanTrcv_00122, 00124, 00125, 00127, 00144 */
static void
test_uninitialized_driver(void)
{
    CanTrcv_TrcvModeType         mode;
    CanTrcv_TrcvWakeupReasonType reason;
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_UINT(2u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_GetBusWuReason(0u, &reason));
    TEST_ASSERT_EQUAL_UINT(3u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetWakeupMode(0u, CANTRCV_WUMODE_ENABLE));
    TEST_ASSERT_EQUAL_UINT(4u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_CheckWakeup(0u));
    TEST_ASSERT_EQUAL_UINT(5u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(CANTRCV_E_UNINIT, obs.last_error);
}

/* Verifies: SWS_CanTrcv_00087, 00120, 00121, 00123, 00129, 00130, 00131 */
/* Verifies: SWS_CanTrcv_00132, 00133, 00145 */
static void
test_invalid_requests_with_and_without_det(void)
{
    CanTrcv_TrcvModeType         mode;
    CanTrcv_TrcvWakeupReasonType reason;
    CanTrcv_ConfigType           cfg = test_config;
    for (uint8 pass = 0u; pass < 2u; ++pass)
    {
        cfg.dev_error_detect = (pass == 0u) ? TRUE : FALSE;
        CanTrcv_Init(&cfg);
        obs.det_dev    = 0u;
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetOpMode(2u, CANTRCV_TRCVMODE_NORMAL));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_INVALID_TRANSCEIVER : 0u, obs.last_error);
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_GetOpMode(2u, &mode));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_INVALID_TRANSCEIVER : 0u, obs.last_error);
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_GetBusWuReason(2u, &reason));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_INVALID_TRANSCEIVER : 0u, obs.last_error);
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetWakeupMode(2u, CANTRCV_WUMODE_ENABLE));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_INVALID_TRANSCEIVER : 0u, obs.last_error);
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_CheckWakeup(2u));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_INVALID_TRANSCEIVER : 0u, obs.last_error);
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_GetOpMode(0u, NULL_PTR));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_PARAM_POINTER : 0u, obs.last_error);
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_GetBusWuReason(0u, NULL_PTR));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_PARAM_POINTER : 0u, obs.last_error);
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetOpMode(0u, (CanTrcv_TrcvModeType)99u));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_PARAM_TRCV_OPMODE : 0u, obs.last_error);
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetOpMode(1u, CANTRCV_TRCVMODE_STANDBY));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_TRCV_NOT_NORMAL : 0u, obs.last_error);
        TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_NORMAL));
        obs.last_error = 0u;
        TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_SLEEP));
        TEST_ASSERT_EQUAL_UINT8((pass == 0u) ? CANTRCV_E_TRCV_NOT_STANDBY : 0u, obs.last_error);
        TEST_ASSERT_EQUAL_UINT((pass == 0u) ? 10u : 0u, obs.det_dev);
    }
}

static unsigned confirmed;

static void
confirm_mode(uint8 id, CanTrcv_TrcvModeType mode)
{
    CanTrcv_TrcvModeType actual;
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_GetOpMode((uint8)(1u - id), &actual));
    TEST_ASSERT_EQUAL_UINT(mode, actual);
    ++confirmed;
}

/* Verifies: SWS_CanTrcv_00158, 00161 */
static void
test_repeat_current_mode(void)
{
    CanTrcv_ConfigType driver = test_config;
    driver.mode_indication    = confirm_mode;
    confirmed                 = 0u;
    CanTrcv_Init(&driver);
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_STANDBY));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(1u, CANTRCV_TRCVMODE_SLEEP));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT8(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT(4u, confirmed);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_SLEEP));
    TEST_ASSERT_EQUAL_UINT(4u, confirmed);
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_dev);
}

/* Verifies: SWS_CanTrcv_00112, 00146 */
static void
test_poll_only_low_power_channels(void)
{
    static const CanTrcv_ChannelConfigType channels[] = {
        {5u, TRUE, CANTRCV_TRCVMODE_STANDBY, 1u, TRUE, 1u, on_ecum_wakeup, FALSE, 0u},
        {3u, TRUE, CANTRCV_TRCVMODE_SLEEP,   1u, TRUE, 2u, on_ecum_wakeup, FALSE, 0u}
    };
    static const CanTrcv_ConfigType config = {channels, 2u, TRUE, TRUE, NULL_PTR, NULL_PTR};
    CanTrcv_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_HostTriggerWakeup(5u, CANTRCV_WU_BY_BUS));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_HostTriggerWakeup(3u, CANTRCV_WU_BY_BUS));
    CanTrcv_MainFunction();
    TEST_ASSERT_EQUAL_UINT(2u, obs.ecum_wakeup_hits);
    TEST_ASSERT_EQUAL_UINT(2u, obs.last_wakeup_mask);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetOpMode(3u, CANTRCV_TRCVMODE_NORMAL));
    CanTrcv_MainFunction();
    TEST_ASSERT_EQUAL_UINT(3u, obs.ecum_wakeup_hits);
    TEST_ASSERT_EQUAL_UINT(1u, obs.last_wakeup_mask);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetWakeupMode(5u, CANTRCV_WUMODE_CLEAR));
    CanTrcv_MainFunction();
    TEST_ASSERT_EQUAL_UINT(3u, obs.ecum_wakeup_hits);
}

static boolean  connected;
static unsigned failures;

static boolean
probe(uint8 channel)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_TRUE(channel < 2u);
    ++obs.probes;
    return connected || (channel != 0u);
}

Std_ReturnType
Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT(70u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    TEST_ASSERT_EQUAL_UINT(failures, api);
    TEST_ASSERT_EQUAL_UINT(0x26u, error);
    ++failures;
    return E_OK;
}

/* Verifies: SWS_CanTrcv_00113, 00114, 00115 */
static void
control_loss_preserves_mode_and_output(void)
{
    CanTrcv_ConfigType   driver = test_config;
    CanTrcv_TrcvModeType mode   = CANTRCV_TRCVMODE_SLEEP;
    driver.control_available    = probe;
    driver.mode_indication      = confirm_mode;
    driver.dev_error_detect     = FALSE;
    confirmed                   = 0u;
    failures                    = 0u;
    connected                   = FALSE;
    CanTrcv_Init(&driver);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTrcv_GetOpMode(1u, &mode));
    TEST_ASSERT_EQUAL_UINT(CANTRCV_E_UNINIT, obs.last_error);
    connected = TRUE;
    CanTrcv_Init(&driver);
    connected = FALSE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_UINT(CANTRCV_TRCVMODE_SLEEP, mode);
    TEST_ASSERT_EQUAL_UINT(3u, failures);
    TEST_ASSERT_EQUAL_UINT(0u, confirmed);
    connected = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_GetOpMode(0u, &mode));
    TEST_ASSERT_EQUAL_UINT(CANTRCV_TRCVMODE_STANDBY, mode);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(1u, confirmed);
}

/* Verifies: SWS_CanTrcv_00120, 00121 */
static void
invalid_transitions_precede_link_probe(void)
{
    CanTrcv_ConfigType driver = test_config;
    driver.control_available  = probe;
    failures                  = 0u;
    connected                 = TRUE;
    CanTrcv_Init(&driver);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_STANDBY));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_SLEEP));
    connected  = FALSE;
    obs.probes = 0u;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_STANDBY));
    TEST_ASSERT_EQUAL_UINT(CANTRCV_E_TRCV_NOT_NORMAL, obs.last_error);
    TEST_ASSERT_EQUAL_UINT(0u, obs.probes);
    connected = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_NORMAL));
    connected  = FALSE;
    obs.probes = 0u;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTrcv_SetOpMode(0u, CANTRCV_TRCVMODE_SLEEP));
    TEST_ASSERT_EQUAL_UINT(CANTRCV_E_TRCV_NOT_STANDBY, obs.last_error);
    TEST_ASSERT_EQUAL_UINT(2u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT(0u, obs.probes);
    TEST_ASSERT_EQUAL_UINT(0u, failures);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_uninitialized_driver);
    RUN_TEST(test_version_info_and_mode_transitions);
    RUN_TEST(test_wakeup_latch_disable_enable_clear_and_polling);
    RUN_TEST(test_invalid_requests_with_and_without_det);
    RUN_TEST(test_repeat_current_mode);
    RUN_TEST(control_loss_preserves_mode_and_output);
    RUN_TEST(invalid_transitions_precede_link_probe);
    RUN_TEST(test_poll_only_low_power_channels);
    return UNITY_END();
}
