/** @file Exercise GPT MCAL channel driver APIs, DET checks, state transitions and tick bridges. */
#include "Det.h"
#include "Gpt.h"
#include "Gpt_Host.h"
#include "SchM_Gpt.h"
#include "unity.h"

#include <string.h>

static struct
{
    unsigned ch0_hits;
    unsigned ch1_hits;
    unsigned ch2_hits;
    boolean  stop_ch0_on_hit;
    unsigned det_dev;
    unsigned det_runtime;
    uint8    service;
    uint8    error;
    boolean  held;
} obs;

static void
notify_ch0(void)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.ch0_hits;
    if (obs.stop_ch0_on_hit == TRUE)
    {
        Gpt_StopTimer(0u);
    }
}

static void
notify_ch1(void)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.ch1_hits;
}

static void
notify_ch2(void)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.ch2_hits;
}

static const Gpt_ChannelConfigType test_channels[] = {
    {0u, GPT_CH_MODE_CONTINUOUS, 1000u,  1000u, notify_ch0},
    {1u, GPT_CH_MODE_ONESHOT,    10000u, 500u,  notify_ch1},
    {2u, GPT_CH_MODE_CONTINUOUS, 500u,   100u,  notify_ch2},
    {5u, GPT_CH_MODE_CONTINUOUS, 1000u,  100u,  NULL_PTR  },
};

static const Gpt_ConfigType test_config = {
    .channels      = test_channels,
    .channel_count = (uint32)(sizeof(test_channels) / sizeof(test_channels[0])),
};

void
SchM_Enter_Gpt_GPT_STATE(void)
{
    TEST_ASSERT_FALSE(obs.held);
    obs.held = TRUE;
}

void
SchM_Exit_Gpt_GPT_STATE(void)
{
    TEST_ASSERT_TRUE(obs.held);
    obs.held = FALSE;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT(GPT_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT(0u, InstanceId);
    ++obs.det_dev;
    obs.service = ApiId;
    obs.error   = ErrorId;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT(GPT_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT(0u, InstanceId);
    ++obs.det_runtime;
    obs.service = ApiId;
    obs.error   = ErrorId;
    return E_OK;
}

static void
reset_obs(void)
{
    (void)memset(&obs, 0, sizeof(obs));
}

void
setUp(void)
{
    reset_obs();
}

void
tearDown(void)
{
    Gpt_StopTimer(0u);
    Gpt_StopTimer(1u);
    Gpt_StopTimer(2u);
    Gpt_StopTimer(5u);
    Gpt_DeInit();
    reset_obs();
}

/* Verifies: SWS_Gpt_00338, 00220, 00222, 00223, 00224, 00225, 00226, 00227, 00228 */
static void
test_version_info_and_uninit_errors(void)
{
    Std_VersionInfoType info = {0};
    Gpt_GetVersionInfo(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_POINTER, obs.error);

    Gpt_GetVersionInfo(&info);
    TEST_ASSERT_EQUAL_UINT(GPT_MODULE_ID, info.moduleID);
    TEST_ASSERT_EQUAL_UINT(GPT_SW_MAJOR_VERSION, info.sw_major_version);
    TEST_ASSERT_EQUAL_UINT(GPT_SW_MINOR_VERSION, info.sw_minor_version);
    TEST_ASSERT_EQUAL_UINT(GPT_SW_PATCH_VERSION, info.sw_patch_version);

    reset_obs();
    Gpt_DeInit();
    TEST_ASSERT_EQUAL_UINT(GPT_E_UNINIT, obs.error);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT(GPT_E_UNINIT, obs.error);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeRemaining(0u));
    TEST_ASSERT_EQUAL_UINT(GPT_E_UNINIT, obs.error);
    Gpt_StartTimer(0u, 10u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_UNINIT, obs.error);
    Gpt_StopTimer(0u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_UNINIT, obs.error);
    Gpt_EnableNotification(0u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_UNINIT, obs.error);
    Gpt_DisableNotification(0u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_UNINIT, obs.error);
    Gpt_SetMode(GPT_MODE_SLEEP);
    TEST_ASSERT_EQUAL_UINT(GPT_E_UNINIT, obs.error);
    TEST_ASSERT_EQUAL_UINT(8u, obs.det_dev);
}

/* Verifies: SWS_Gpt_00307, 00309 */
static void
test_init_validation_and_reinit_rejection(void)
{
    const Gpt_ChannelConfigType dup_channels[] = {
        {0u, GPT_CH_MODE_CONTINUOUS, 1000u, 100u, NULL_PTR},
        {0u, GPT_CH_MODE_CONTINUOUS, 1000u, 100u, NULL_PTR},
    };
    const Gpt_ConfigType dup_cfg   = {dup_channels, 2u};
    const Gpt_ConfigType empty_cfg = {test_channels, 0u};

    Gpt_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(GPT_E_INIT_FAILED, obs.error);
    Gpt_Init(&empty_cfg);
    TEST_ASSERT_EQUAL_UINT(GPT_E_INIT_FAILED, obs.error);
    Gpt_Init(&dup_cfg);
    TEST_ASSERT_EQUAL_UINT(GPT_E_INIT_FAILED, obs.error);
    TEST_ASSERT_EQUAL_UINT(3u, obs.det_dev);

    reset_obs();
    Gpt_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_dev);
    Gpt_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT(GPT_E_ALREADY_INITIALIZED, obs.error);
}

/* Verifies: SWS_Gpt_00329, 00107, 00295, 00301, 00297, 00303, 00013, 00343, 00014, 00015, 00093 */
static void
test_continuous_channel_and_notification_control(void)
{
    Gpt_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeRemaining(0u));

    Gpt_StartTimer(0u, 5u);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT32(5u, Gpt_GetTimeRemaining(0u));

    /* Notifications default disabled after Gpt_Init (SWS_Gpt_00107). */
    Gpt_HostAdvanceTicks(0u, 12u);
    TEST_ASSERT_EQUAL_UINT(0u, obs.ch0_hits);
    TEST_ASSERT_EQUAL_UINT32(2u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT32(3u, Gpt_GetTimeRemaining(0u));

    Gpt_EnableNotification(0u);
    Gpt_HostAdvanceTicks(0u, 13u);
    TEST_ASSERT_EQUAL_UINT(3u, obs.ch0_hits);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT32(5u, Gpt_GetTimeRemaining(0u));

    Gpt_DisableNotification(0u);
    Gpt_HostAdvanceTicks(0u, 7u);
    TEST_ASSERT_EQUAL_UINT(3u, obs.ch0_hits);
    TEST_ASSERT_EQUAL_UINT32(2u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT32(3u, Gpt_GetTimeRemaining(0u));

    /* Stop retains elapsed and remaining snapshots until restarted. */
    Gpt_StopTimer(0u);
    TEST_ASSERT_EQUAL_UINT32(2u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT32(3u, Gpt_GetTimeRemaining(0u));
    Gpt_HostAdvanceTicks(0u, 20u);
    TEST_ASSERT_EQUAL_UINT32(2u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_runtime);
}

/* Verifies: SWS_Gpt_00185, 00010, 00083, 00299, 00305, 00274, 00364, 00331, 00275, 00233 */
static void
test_oneshot_expiry_and_stop_inside_callback(void)
{
    Gpt_Init(&test_config);
    Gpt_EnableNotification(1u);
    Gpt_StartTimer(1u, 10u);

    Gpt_HostAdvanceTicks(1u, 4u);
    TEST_ASSERT_EQUAL_UINT(0u, obs.ch1_hits);
    TEST_ASSERT_EQUAL_UINT32(4u, Gpt_GetTimeElapsed(1u));
    TEST_ASSERT_EQUAL_UINT32(6u, Gpt_GetTimeRemaining(1u));

    Gpt_HostAdvanceTicks(1u, 20u);
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch1_hits);
    TEST_ASSERT_EQUAL_UINT32(10u, Gpt_GetTimeElapsed(1u));
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeRemaining(1u));

    /* Additional ticks on an expired one-shot channel do not fire again. */
    Gpt_HostAdvanceTicks(1u, 20u);
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch1_hits);

    /* Stopping a continuous channel from inside its own notification cancels further expiries. */
    obs.stop_ch0_on_hit = TRUE;
    Gpt_EnableNotification(0u);
    Gpt_StartTimer(0u, 3u);
    Gpt_HostAdvanceTicks(0u, 15u);
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch0_hits);
}

/* Verifies: SWS_Gpt_00209 */
static void
test_nanosecond_advancement_and_fractional_accumulation(void)
{
    Gpt_Init(&test_config);
    Gpt_EnableNotification(0u); /* 1000 Hz => 1 tick/ms */
    Gpt_EnableNotification(1u); /* 10000 Hz => 10 ticks/ms */
    Gpt_EnableNotification(2u); /* 500 Hz => 1 tick per 2 ms */

    Gpt_StartTimer(0u, 2u);  /* Fires every 2 ms */
    Gpt_StartTimer(1u, 25u); /* One-shot fires at 2.5 ms -> fires on 3rd ms */
    Gpt_StartTimer(2u, 1u);  /* Fires every 2 ms via sub-tick remainder accumulation */

    Gpt_HostAdvanceNanoseconds(UINT64_C(1000000));
    TEST_ASSERT_EQUAL_UINT(0u, obs.ch0_hits);
    TEST_ASSERT_EQUAL_UINT(0u, obs.ch1_hits);
    TEST_ASSERT_EQUAL_UINT(0u, obs.ch2_hits);
    TEST_ASSERT_EQUAL_UINT32(1u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT32(10u, Gpt_GetTimeElapsed(1u));
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeElapsed(2u));

    Gpt_HostAdvanceNanoseconds(UINT64_C(1000000));
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch0_hits);
    TEST_ASSERT_EQUAL_UINT(0u, obs.ch1_hits);
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch2_hits);

    Gpt_HostAdvanceNanoseconds(UINT64_C(1000000));
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch0_hits);
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch1_hits);
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch2_hits);

    Gpt_HostAdvanceNanoseconds(UINT64_C(1000000));
    TEST_ASSERT_EQUAL_UINT(2u, obs.ch0_hits);
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch1_hits);
    TEST_ASSERT_EQUAL_UINT(2u, obs.ch2_hits);
}

/* Verifies: SWS_Gpt_00339, 00151, 00152 */
static void
test_normal_mode_retains_only_enabled_notifications(void)
{
    Gpt_Init(&test_config);
    Gpt_StartTimer(1u, 4u);
    Gpt_HostAdvanceTicks(1u, 2u);
    TEST_ASSERT_EQUAL_UINT32(2u, Gpt_GetTimeElapsed(1u));
    Gpt_EnableNotification(1u);
    Gpt_SetMode(GPT_MODE_SLEEP);
    Gpt_HostAdvanceTicks(1u, 3u);
    TEST_ASSERT_EQUAL_UINT32(2u, Gpt_GetTimeElapsed(1u));
    TEST_ASSERT_EQUAL_UINT(0u, obs.ch1_hits);
    Gpt_SetMode(GPT_MODE_NORMAL);
    Gpt_StartTimer(0u, 4u);
    Gpt_StartTimer(1u, 4u);
    Gpt_HostAdvanceTicks(0u, 4u);
    Gpt_HostAdvanceTicks(1u, 4u);
    TEST_ASSERT_EQUAL_UINT(0u, obs.ch0_hits);
    TEST_ASSERT_EQUAL_UINT(1u, obs.ch1_hits);
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_runtime);
}

/* Verifies: SWS_Gpt_00210, 00211, 00213, 00214, 00217 */
static void
test_invalid_channel_reports_each_service(void)
{
    Gpt_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeElapsed(99u));
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_CHANNEL, obs.error);
    TEST_ASSERT_EQUAL_UINT(0x03u, obs.service);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeRemaining(99u));
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_CHANNEL, obs.error);
    TEST_ASSERT_EQUAL_UINT(0x04u, obs.service);
    Gpt_StopTimer(99u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_CHANNEL, obs.error);
    TEST_ASSERT_EQUAL_UINT(0x06u, obs.service);
    Gpt_EnableNotification(99u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_CHANNEL, obs.error);
    TEST_ASSERT_EQUAL_UINT(0x07u, obs.service);
    Gpt_DisableNotification(99u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_CHANNEL, obs.error);
    TEST_ASSERT_EQUAL_UINT(0x08u, obs.service);
    TEST_ASSERT_EQUAL_UINT(5u, obs.det_dev);
}

/* Verifies: SWS_Gpt_00099, 00344 */
static void
test_stop_is_inert_before_start_after_stop_and_after_expiry(void)
{
    Gpt_Init(&test_config);
    Gpt_StopTimer(0u);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeRemaining(0u));
    Gpt_StartTimer(0u, 8u);
    Gpt_HostAdvanceTicks(0u, 3u);
    Gpt_StopTimer(0u);
    Gpt_StopTimer(0u);
    TEST_ASSERT_EQUAL_UINT32(5u, Gpt_GetTimeRemaining(0u));
    Gpt_StartTimer(1u, 4u);
    Gpt_HostAdvanceTicks(1u, 4u);
    Gpt_StopTimer(1u);
    TEST_ASSERT_EQUAL_UINT32(4u, Gpt_GetTimeElapsed(1u));
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeRemaining(1u));
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_dev);
}

/* Verifies: SWS_Gpt_00212, 00377, 00379, 00218, 00084, 00234, 00231, 00164, 00165, 00363 */
static void
test_parameter_busy_mode_and_deinit_guards(void)
{
    Gpt_Init(&test_config);

    /* Invalid channel and missing notification callback checks. */
    Gpt_StartTimer(99u, 1u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_CHANNEL, obs.error);
    Gpt_EnableNotification(5u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_CHANNEL, obs.error);
    Gpt_DisableNotification(5u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_CHANNEL, obs.error);

    /* Out-of-range target value checks. */
    Gpt_StartTimer(0u, 0u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_VALUE, obs.error);
    Gpt_StartTimer(0u, 1001u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_VALUE, obs.error);

    /* Busy channel checks for StartTimer and DeInit. */
    reset_obs();
    Gpt_StartTimer(0u, 10u);
    Gpt_StartTimer(0u, 10u);
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT(GPT_E_BUSY, obs.error);
    Gpt_DeInit();
    TEST_ASSERT_EQUAL_UINT(2u, obs.det_runtime);
    TEST_ASSERT_EQUAL_UINT(GPT_E_BUSY, obs.error);

    /* Sleep mode stops non-wakeup running channels and blocks advancement. */
    reset_obs();
    Gpt_SetMode((Gpt_ModeType)99u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_PARAM_MODE, obs.error);
    Gpt_SetMode(GPT_MODE_SLEEP);
    Gpt_HostAdvanceTicks(0u, 10u);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeElapsed(0u));

    Gpt_SetMode(GPT_MODE_NORMAL);
    Gpt_HostAdvanceTicks(0u, 3u);
    TEST_ASSERT_EQUAL_UINT32(0u, Gpt_GetTimeElapsed(0u));
    TEST_ASSERT_EQUAL_UINT32(10u, Gpt_GetTimeRemaining(0u));

    /* Now all channels are stopped, so DeInit succeeds and allows clean re-init. */
    reset_obs();
    Gpt_DeInit();
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_runtime);
    Gpt_StartTimer(0u, 1u);
    TEST_ASSERT_EQUAL_UINT(GPT_E_UNINIT, obs.error);
    reset_obs();
    Gpt_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_dev);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_normal_mode_retains_only_enabled_notifications);
    RUN_TEST(test_stop_is_inert_before_start_after_stop_and_after_expiry);
    RUN_TEST(test_invalid_channel_reports_each_service);
    RUN_TEST(test_version_info_and_uninit_errors);
    RUN_TEST(test_init_validation_and_reinit_rejection);
    RUN_TEST(test_continuous_channel_and_notification_control);
    RUN_TEST(test_oneshot_expiry_and_stop_inside_callback);
    RUN_TEST(test_nanosecond_advancement_and_fractional_accumulation);
    RUN_TEST(test_parameter_busy_mode_and_deinit_guards);
    return UNITY_END();
}
