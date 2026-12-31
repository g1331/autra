/** @file Exercise EcuM lifecycle state machine, RUN/POST_RUN requests, and wakeup validation. */
#include "Det.h"
#include "EcuM.h"
#include "SchM_EcuM.h"
#include "unity.h"

#include <string.h>

#define TEST_WK_CAN_INSTANT (UINT32_C(1) << 5u)
#define TEST_WK_CAN_TIMED   (UINT32_C(1) << 6u)
#define TEST_WK_SHORT       (UINT32_C(1) << 7u)

static struct
{
    const EcuM_ConfigType *pb_config;
    unsigned               startup_two_hits;
    unsigned               go_sleep_hits;
    unsigned               go_down_hits;
    unsigned               shutdown_hits;
    unsigned               comm_wake_hits;
    uint8                  last_comm_channel;
    unsigned               det_dev;
    unsigned               det_runtime;
    unsigned               reports_at_sleep;
    boolean                wake_on_timeout;
    boolean                request_run_on_timeout;
    uint8                  service;
    uint8                  error;
    boolean                held;
} obs;

static void
on_startup_two(void)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.startup_two_hits;
}

static void
on_go_sleep(void)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.go_sleep_hits;
    obs.reports_at_sleep = obs.det_runtime;
}

static void
on_go_down(void)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.go_down_hits;
}

static void
on_shutdown(void)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.shutdown_hits;
}

static void
on_comm_wakeup(uint8 channel)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.comm_wake_hits;
    obs.last_comm_channel = channel;
}

static const EcuM_UserConfigType test_users[] = {
    {0u, TRUE },
    {1u, FALSE},
};
static const EcuM_ShutdownModeType       test_sleep_modes[] = {0u, 1u};
static const EcuM_ShutdownModeType       test_reset_modes[] = {256u};
static const EcuM_WakeupSourceConfigType test_wakeups[]     = {
    {.mask                      = TEST_WK_CAN_INSTANT,
     .validation_timeout_cycles = 0u,
     .polling                   = FALSE,
     .has_comm_channel          = TRUE,
     .comm_channel              = 2u},
    {.mask                      = TEST_WK_CAN_TIMED,
     .validation_timeout_cycles = 3u,
     .polling                   = TRUE,
     .has_comm_channel          = TRUE,
     .comm_channel              = 4u},
    {.mask                      = TEST_WK_SHORT,
     .validation_timeout_cycles = 1u,
     .polling                   = FALSE,
     .has_comm_channel          = FALSE,
     .comm_channel              = 0u},
};

static const EcuM_ConfigType test_config = {
    .default_shutdown_target      = ECUM_SHUTDOWN_TARGET_SLEEP,
    .default_shutdown_mode        = 0u,
    .users                        = test_users,
    .user_count                   = 2u,
    .sleep_modes                  = test_sleep_modes,
    .sleep_mode_count             = 2u,
    .reset_modes                  = test_reset_modes,
    .reset_mode_count             = 1u,
    .wakeup_sources               = test_wakeups,
    .wakeup_source_count          = 3u,
    .dev_error_detect             = TRUE,
    .ignore_wakeup_val_off_pre_os = FALSE,
    .startup_two_callout          = on_startup_two,
    .go_sleep_callout             = on_go_sleep,
    .go_down_callout              = on_go_down,
    .shutdown_callout             = on_shutdown,
    .comm_wakeup_indication       = on_comm_wakeup,
};

#define ECUM_START_SEC_CODE
#include "EcuM_MemMap.h"
ECUM_SEC_CODE const EcuM_ConfigType *
EcuM_DeterminePbConfiguration(void)
{
    return obs.pb_config;
}
#define ECUM_STOP_SEC_CODE
#include "EcuM_MemMap.h"

void
SchM_Enter_EcuM_ECUM_STATE(void)
{
    TEST_ASSERT_FALSE(obs.held);
    obs.held = TRUE;
}

void
SchM_Exit_EcuM_ECUM_STATE(void)
{
    TEST_ASSERT_TRUE(obs.held);
    obs.held = FALSE;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT16(ECUM_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT8(0u, InstanceId);
    ++obs.det_dev;
    obs.service = ApiId;
    obs.error   = ErrorId;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT16(ECUM_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT8(0u, InstanceId);
    ++obs.det_runtime;
    obs.service = ApiId;
    obs.error   = ErrorId;
    if (obs.wake_on_timeout == TRUE)
    {
        EcuM_SetWakeupEvent(TEST_WK_CAN_TIMED);
    }
    if (obs.request_run_on_timeout == TRUE)
    {
        TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_RequestRUN(0u));
    }
    return E_OK;
}

void
setUp(void)
{
    (void)memset(&obs, 0, sizeof(obs));
    obs.pb_config = &test_config;
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(obs.held);
}

static void
test_version_info_and_init_validation(void)
{
    Std_VersionInfoType info = {0};
    EcuM_GetVersionInfo(&info);
    TEST_ASSERT_EQUAL_UINT16(ECUM_MODULE_ID, info.moduleID);
    TEST_ASSERT_EQUAL_UINT8(ECUM_SW_MAJOR_VERSION, info.sw_major_version);

    EcuM_GetVersionInfo(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_NULL_POINTER, obs.error);

    obs.pb_config = NULL_PTR;
    EcuM_Init();
    TEST_ASSERT_EQUAL_UINT(2u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_INIT_FAILED, obs.error);
}

/* Verifies: SWS_EcuM_04126, 03025, 03026 */
static void
test_users_hold_independent_requests(void)
{
    EcuM_StateType state = 0u;
    EcuM_Init();
    EcuM_StartupTwo();
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_RequestRUN(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_RequestRUN(1u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_ReleaseRUN(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_RUN, state);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_RequestPOST_RUN(1u));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, EcuM_RequestPOST_RUN(1u));
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_MULTIPLE_RUN_REQUESTS, obs.error);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_ReleaseRUN(1u));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, EcuM_ReleasePOST_RUN(0u));
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_MISMATCHED_RUN_RELEASE, obs.error);
    TEST_ASSERT_EQUAL_UINT(2u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_ReleasePOST_RUN(1u));
}

/* Verifies: SWS_EcuM_03024, 03023, 00624, 02585 */
static void
test_full_lifecycle_startup_run_postrun_sleep_shutdown(void)
{
    EcuM_StateType          state  = 0u;
    EcuM_ShutdownTargetType target = 0u;
    EcuM_ShutdownModeType   mode   = 0u;

    EcuM_Init();
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_STARTUP_ONE, state);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetShutdownTarget(&target, &mode));
    TEST_ASSERT_EQUAL_UINT8(ECUM_SHUTDOWN_TARGET_SLEEP, target);
    TEST_ASSERT_EQUAL_UINT16(0u, mode);

    EcuM_StartupTwo();
    TEST_ASSERT_EQUAL_UINT(1u, obs.startup_two_hits);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_RUN, state);

    /* RUN / POST_RUN requests and duplicate/mismatched DET checks. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_RequestRUN(0u));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, EcuM_RequestRUN(0u));
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_MULTIPLE_RUN_REQUESTS, obs.error);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_RequestPOST_RUN(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_ReleaseRUN(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_POST_RUN, state);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, EcuM_ReleaseRUN(0u));
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_MISMATCHED_RUN_RELEASE, obs.error);

    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_ReleasePOST_RUN(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_PREP_SHUTDOWN, state);

    /* Unauthorized user rejected; authorized user enters SLEEP. */
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, EcuM_GoDownHaltPoll(1u));
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_INVALID_PAR, obs.error);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GoDownHaltPoll(0u));
    TEST_ASSERT_EQUAL_UINT(1u, obs.go_sleep_hits);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_SLEEP, state);

    /* Shutdown target selection (invalid rejected, OFF/RESET accepted). */
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, EcuM_SelectShutdownTarget(ECUM_SHUTDOWN_TARGET_SLEEP, 99u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_SelectShutdownTarget(ECUM_SHUTDOWN_TARGET_RESET, 256u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetShutdownTarget(&target, &mode));
    TEST_ASSERT_EQUAL_UINT8(ECUM_SHUTDOWN_TARGET_RESET, target);
    TEST_ASSERT_EQUAL_UINT16(256u, mode);
    TEST_ASSERT_EQUAL_UINT(0u, obs.go_down_hits);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_SLEEP, state);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GoDownHaltPoll(0u));
    TEST_ASSERT_EQUAL_UINT(1u, obs.go_down_hits);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_SHUTDOWN, state);
    EcuM_Shutdown();
    TEST_ASSERT_EQUAL_UINT(1u, obs.shutdown_hits);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_RESET, state);
}

/* Verifies: SWS_EcuM_02867, 02868, 02683, 02625 */
static void
test_mixed_unknown_mask_is_rejected_atomically_and_clear_is_selective(void)
{
    const EcuM_WakeupSourceType mixed = TEST_WK_CAN_TIMED | (UINT32_C(1) << 20u);
    EcuM_Init();
    EcuM_StartupTwo();
    TEST_ASSERT_EQUAL_UINT32(ECUM_WKSOURCE_RESET, EcuM_GetValidatedWakeupEvents());
    EcuM_SetWakeupEvent(mixed);
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_UNKNOWN_WAKEUP_SOURCE, obs.error);
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetPendingWakeupEvents());
    EcuM_SetWakeupEvent(TEST_WK_CAN_TIMED | ECUM_WKSOURCE_STANDARD_MASK);
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_EQUAL_UINT32(ECUM_WKSOURCE_STANDARD_MASK, EcuM_GetValidatedWakeupEvents());
    EcuM_ValidateWakeupEvent(mixed);
    TEST_ASSERT_EQUAL_UINT(2u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_UNKNOWN_WAKEUP_SOURCE, obs.error);
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_EQUAL_UINT32(ECUM_WKSOURCE_STANDARD_MASK, EcuM_GetValidatedWakeupEvents());
    TEST_ASSERT_EQUAL_UINT(0u, obs.comm_wake_hits);
    EcuM_ClearWakeupEvent(TEST_WK_CAN_TIMED | ECUM_WKSOURCE_POWER);
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_EQUAL_UINT32(0x1eu, EcuM_GetValidatedWakeupEvents());
}

/* Verifies: SWS_EcuM_04148, 02566, 02565, 04081, 02496, 02709, 02710, 02707
 * Verifies: SWS_EcuM_01156, 03003, 02533, 04076, 02645 */
static void
test_wakeup_validation_timeout_and_clear(void)
{
    EcuM_StateType state = 0u;
    EcuM_Init();
    EcuM_StartupTwo();
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_SelectShutdownTarget(ECUM_SHUTDOWN_TARGET_SLEEP, 1u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GoDownHaltPoll(0u));

    /* Unknown source rejected. */
    EcuM_SetWakeupEvent(UINT32_C(1) << 20u);
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_UNKNOWN_WAKEUP_SOURCE, obs.error);

    /* Timed wakeup enters WAKEUP and becomes pending; validate transitions to RUN + ComM. */
    EcuM_SetWakeupEvent(TEST_WK_CAN_TIMED);
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_WAKEUP, state);

    EcuM_ValidateWakeupEvent(TEST_WK_CAN_TIMED);
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_TRUE((EcuM_GetValidatedWakeupEvents() & TEST_WK_CAN_TIMED) != 0u);
    TEST_ASSERT_EQUAL_UINT(1u, obs.comm_wake_hits);
    TEST_ASSERT_EQUAL_UINT8(4u, obs.last_comm_channel);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_RUN, state);

    EcuM_MainFunction();
    EcuM_MainFunction();
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetExpiredWakeupEvents());
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_runtime);

    /* Unvalidated timed wakeup expires after 3 MainFunction cycles with runtime error. */
    EcuM_ClearWakeupEvent(TEST_WK_CAN_TIMED);
    EcuM_SetWakeupEvent(TEST_WK_CAN_TIMED);
    EcuM_MainFunction();
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetPendingWakeupEvents());
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetExpiredWakeupEvents());
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_WAKEUP_TIMEOUT, obs.error);

    /* Instant wakeup validates immediately and clears cleanly. */
    EcuM_SetWakeupEvent(TEST_WK_CAN_INSTANT);
    TEST_ASSERT_TRUE((EcuM_GetValidatedWakeupEvents() & TEST_WK_CAN_INSTANT) != 0u);
    TEST_ASSERT_EQUAL_UINT(2u, obs.comm_wake_hits);
    TEST_ASSERT_EQUAL_UINT8(2u, obs.last_comm_channel);
    EcuM_ClearWakeupEvent(TEST_WK_CAN_INSTANT | TEST_WK_CAN_TIMED);
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetExpiredWakeupEvents());
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetValidatedWakeupEvents() & TEST_WK_CAN_INSTANT);
}

static void
assert_state(EcuM_StateType expected)
{
    EcuM_StateType state = 0u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(expected, state);
}

static void
enter_sleep(void)
{
    EcuM_Init();
    EcuM_StartupTwo();
    EcuM_ClearWakeupEvent(ECUM_WKSOURCE_RESET);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GoDownHaltPoll(0u));
    TEST_ASSERT_EQUAL_UINT(1u, obs.go_sleep_hits);
}

/* Verifies: SWS_EcuM_02565, 04081, 04004 */
static void
test_sleep_resumes_only_after_last_unvalidated_timeout(void)
{
    enter_sleep();
    EcuM_SetWakeupEvent(TEST_WK_CAN_TIMED);
    assert_state(ECUM_STATE_WAKEUP);
    EcuM_MainFunction();
    EcuM_MainFunction();
    assert_state(ECUM_STATE_WAKEUP);
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetExpiredWakeupEvents());
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT8(ECUM_E_WAKEUP_TIMEOUT, obs.error);
    assert_state(ECUM_STATE_SLEEP);

    TEST_ASSERT_EQUAL_UINT(2u, obs.go_sleep_hits);
    TEST_ASSERT_EQUAL_UINT(1u, obs.reports_at_sleep);
    EcuM_SetWakeupEvent(TEST_WK_SHORT | TEST_WK_CAN_TIMED);
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_SHORT, EcuM_GetExpiredWakeupEvents());
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetPendingWakeupEvents());
    assert_state(ECUM_STATE_WAKEUP);
    EcuM_MainFunction();
    EcuM_MainFunction();
    assert_state(ECUM_STATE_SLEEP);
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_SHORT | TEST_WK_CAN_TIMED, EcuM_GetExpiredWakeupEvents());
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(3u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT(3u, obs.go_sleep_hits);
    TEST_ASSERT_EQUAL_UINT(3u, obs.reports_at_sleep);
    TEST_ASSERT_EQUAL_UINT(0u, obs.comm_wake_hits);
}

static void
test_timeout_callback_wakeup_cancels_sleep(void)
{
    enter_sleep();
    EcuM_SetWakeupEvent(TEST_WK_SHORT);
    obs.wake_on_timeout = TRUE;
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetPendingWakeupEvents());
    assert_state(ECUM_STATE_WAKEUP);
    TEST_ASSERT_EQUAL_UINT(1u, obs.go_sleep_hits);
}

static void
test_timeout_callback_run_request_cancels_sleep(void)
{
    enter_sleep();
    EcuM_SetWakeupEvent(TEST_WK_SHORT);
    obs.request_run_on_timeout = TRUE;
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_runtime);
    assert_state(ECUM_STATE_RUN);
    TEST_ASSERT_EQUAL_UINT(1u, obs.go_sleep_hits);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_ReleaseRUN(0u));
}

static void
test_clear_last_pending_wakeup_returns_to_sleep_without_timeout(void)
{
    enter_sleep();
    EcuM_SetWakeupEvent(TEST_WK_CAN_TIMED);
    assert_state(ECUM_STATE_WAKEUP);
    EcuM_ClearWakeupEvent(TEST_WK_CAN_TIMED);
    EcuM_MainFunction();
    assert_state(ECUM_STATE_SLEEP);
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetExpiredWakeupEvents());
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT(2u, obs.go_sleep_hits);
}

static void
test_clear_remaining_wakeup_after_one_timeout_returns_to_sleep(void)
{
    enter_sleep();
    EcuM_SetWakeupEvent(TEST_WK_SHORT | TEST_WK_CAN_TIMED);
    EcuM_MainFunction();
    assert_state(ECUM_STATE_WAKEUP);
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT(1u, obs.go_sleep_hits);
    EcuM_ClearWakeupEvent(TEST_WK_CAN_TIMED);
    EcuM_MainFunction();
    assert_state(ECUM_STATE_SLEEP);
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_SHORT, EcuM_GetExpiredWakeupEvents());
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT(2u, obs.go_sleep_hits);
}

static void
test_timeout_preserves_validated_wakeup_and_up_states(void)
{
    EcuM_Init();
    EcuM_StartupTwo();
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GoDownHaltPoll(0u));
    EcuM_SetWakeupEvent(TEST_WK_SHORT);
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(ECUM_WKSOURCE_RESET, EcuM_GetValidatedWakeupEvents());
    assert_state(ECUM_STATE_RUN);

    EcuM_ClearWakeupEvent(ECUM_WKSOURCE_RESET);
    EcuM_SetWakeupEvent(TEST_WK_SHORT);
    EcuM_MainFunction();
    assert_state(ECUM_STATE_RUN);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_RequestRUN(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_RequestPOST_RUN(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_ReleaseRUN(0u));
    EcuM_SetWakeupEvent(TEST_WK_SHORT);
    EcuM_MainFunction();
    assert_state(ECUM_STATE_POST_RUN);
    TEST_ASSERT_EQUAL_UINT(3u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT(1u, obs.go_sleep_hits);
}

static void
test_standard_source_validation(void)
{
    static const EcuM_WakeupSourceConfigType timed[] = {
        {ECUM_WKSOURCE_POWER, 3u, TRUE, TRUE, 4u}
    };
    EcuM_ConfigType cfg     = test_config;
    cfg.wakeup_sources      = timed;
    cfg.wakeup_source_count = 1u;
    obs.pb_config           = &cfg;
    EcuM_Init();
    EcuM_StartupTwo();
    EcuM_SetWakeupEvent(ECUM_WKSOURCE_POWER);
    TEST_ASSERT_EQUAL_UINT32(ECUM_WKSOURCE_POWER, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_EQUAL_UINT32(0u, EcuM_GetValidatedWakeupEvents() & ECUM_WKSOURCE_POWER);
    TEST_ASSERT_EQUAL_UINT(0u, obs.comm_wake_hits);
    EcuM_ValidateWakeupEvent(ECUM_WKSOURCE_POWER);
    TEST_ASSERT_EQUAL_UINT(1u, obs.comm_wake_hits);
}

static void
test_immediate_during_validation(void)
{
    EcuM_StateType state;
    EcuM_Init();
    EcuM_StartupTwo();
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GoDownHaltPoll(0u));
    EcuM_SetWakeupEvent(TEST_WK_CAN_TIMED);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_WAKEUP, state);
    EcuM_SetWakeupEvent(TEST_WK_CAN_INSTANT);
    TEST_ASSERT_EQUAL_UINT8(E_OK, EcuM_GetState(&state));
    TEST_ASSERT_EQUAL_UINT8(ECUM_STATE_RUN, state);
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetPendingWakeupEvents());
    TEST_ASSERT_EQUAL_UINT(1u, obs.comm_wake_hits);
    EcuM_MainFunction();
    EcuM_MainFunction();
    EcuM_MainFunction();
    TEST_ASSERT_EQUAL_UINT32(TEST_WK_CAN_TIMED, EcuM_GetExpiredWakeupEvents());
    TEST_ASSERT_TRUE((EcuM_GetValidatedWakeupEvents() & TEST_WK_CAN_INSTANT) != 0u);
    assert_state(ECUM_STATE_RUN);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_users_hold_independent_requests);
    RUN_TEST(test_mixed_unknown_mask_is_rejected_atomically_and_clear_is_selective);
    RUN_TEST(test_version_info_and_init_validation);
    RUN_TEST(test_full_lifecycle_startup_run_postrun_sleep_shutdown);
    RUN_TEST(test_wakeup_validation_timeout_and_clear);
    RUN_TEST(test_sleep_resumes_only_after_last_unvalidated_timeout);
    RUN_TEST(test_timeout_callback_wakeup_cancels_sleep);
    RUN_TEST(test_timeout_callback_run_request_cancels_sleep);
    RUN_TEST(test_clear_last_pending_wakeup_returns_to_sleep_without_timeout);
    RUN_TEST(test_clear_remaining_wakeup_after_one_timeout_returns_to_sleep);
    RUN_TEST(test_timeout_preserves_validated_wakeup_and_up_states);
    RUN_TEST(test_standard_source_validation);
    RUN_TEST(test_immediate_during_validation);
    return UNITY_END();
}
