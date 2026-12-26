/** @file Exercise Adc state machine, streaming buffers, notifications, DET, and host bridge. */
#include "Adc.h"
#include "Adc_Host.h"
#include "Det.h"
#include "SchM_Adc.h"
#include "unity.h"

#include <string.h>

static struct
{
    unsigned det_count;
    uint8    last_api;
    uint8    last_error;
    unsigned notif_count;
    boolean  held;
} obs;

static void
on_group_done(void)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.notif_count;
}

static const Adc_ChannelType grp0_channels[] = {0u, 1u};
static const Adc_ChannelType grp1_channels[] = {2u};

static const Adc_GroupConfigType test_groups[] = {
    {
        .group_id           = 0u,
        .channels           = grp0_channels,
        .channel_count      = 2u,
        .conv_mode          = ADC_CONV_MODE_ONESHOT,
        .access_mode        = ADC_ACCESS_MODE_SINGLE,
        .trigg_src          = ADC_TRIGG_SRC_SW,
        .stream_buffer_mode = ADC_STREAM_BUFFER_LINEAR,
        .stream_num_samples = 1u,
        .notification       = on_group_done,
    },
    {
        .group_id           = 1u,
        .channels           = grp1_channels,
        .channel_count      = 1u,
        .conv_mode          = ADC_CONV_MODE_CONTINUOUS,
        .access_mode        = ADC_ACCESS_MODE_STREAMING,
        .trigg_src          = ADC_TRIGG_SRC_SW,
        .stream_buffer_mode = ADC_STREAM_BUFFER_CIRCULAR,
        .stream_num_samples = 2u,
        .notification       = NULL_PTR,
    },
};

static const Adc_ConfigType test_config = {
    .groups                      = test_groups,
    .group_count                 = 2u,
    .dev_error_detect            = TRUE,
    .deinit_api                  = TRUE,
    .enable_start_stop_group_api = TRUE,
    .read_group_api              = TRUE,
    .grp_notif_capability        = TRUE,
    .version_info_api            = TRUE,
};

void
SchM_Enter_Adc_ADC_STATE(void)
{
    TEST_ASSERT_FALSE(obs.held);
    obs.held = TRUE;
}

void
SchM_Exit_Adc_ADC_STATE(void)
{
    TEST_ASSERT_TRUE(obs.held);
    obs.held = FALSE;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT16(ADC_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT8(0u, InstanceId);
    ++obs.det_count;
    obs.last_api   = ApiId;
    obs.last_error = ErrorId;
    return E_OK;
}

void
setUp(void)
{
    (void)memset(&obs, 0, sizeof(obs));
    Adc_HostResetChannels();
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(obs.held);
}

/* Verifies: SWS_Adc_00057, 00061, 00113, 00318, 00383, 00418, 00420, 00424 */
static void
test_oneshot_conversion_notifications_and_det(void)
{
    Std_VersionInfoType ver        = {0};
    Adc_ValueGroupType  raw_buf[2] = {0u, 0u};
    Adc_ValueGroupType  out_buf[2] = {0u, 0u};

    Adc_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(ADC_MODULE_ID, ver.moduleID);

    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(0u));
    TEST_ASSERT_EQUAL_UINT8(ADC_E_UNINIT, obs.last_error);

    Adc_Init(&test_config);
    Adc_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT8(ADC_E_ALREADY_INITIALIZED, obs.last_error);

    /* Start without buffer triggers ADC_E_BUFFER_UNINIT. */
    Adc_StartGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(ADC_E_BUFFER_UNINIT, obs.last_error);

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_SetupResultBuffer(0u, raw_buf));
    Adc_EnableGroupNotification(0u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(0u, 1234u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(1u, 3456u));

    Adc_StartGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(ADC_BUSY, Adc_GetGroupStatus(0u));

    /* DeInit while busy is rejected with ADC_E_BUSY. */
    Adc_DeInit();
    TEST_ASSERT_EQUAL_UINT8(ADC_E_BUSY, obs.last_error);

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT8(ADC_STREAM_COMPLETED, Adc_GetGroupStatus(0u));
    TEST_ASSERT_EQUAL_UINT(1u, obs.notif_count);
    TEST_ASSERT_EQUAL_UINT16(1234u, raw_buf[0]);
    TEST_ASSERT_EQUAL_UINT16(3456u, raw_buf[1]);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_HostCompleteGroupConversion(0u));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_ReadGroup(0u, out_buf));
    TEST_ASSERT_EQUAL_UINT16(1234u, out_buf[0]);
    TEST_ASSERT_EQUAL_UINT16(3456u, out_buf[1]);
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(0u));

    Adc_DisableGroupNotification(0u);
    Adc_DeInit();
}

/* Verifies: SWS_Adc_00075, 00080, 00165, 00166, 00220, 00222, 00224, 00325
 * Verifies: SWS_Adc_00356, 00360, 00381, 00386 */
static void
test_continuous_circular_streaming_and_stop(void)
{
    Adc_ValueGroupType stream_buf[2] = {0u, 0u};
    Adc_ValueGroupType sample        = 0u;

    Adc_Init(&test_config);
    /* Group 1 has no notification callback configured. */
    Adc_EnableGroupNotification(1u);
    TEST_ASSERT_EQUAL_UINT8(ADC_E_NOTIF_CAPABILITY, obs.last_error);

    Adc_DisableGroupNotification(1u);
    TEST_ASSERT_EQUAL_UINT8(0x08u, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(ADC_E_NOTIF_CAPABILITY, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_SetupResultBuffer(1u, stream_buf));
    Adc_StartGroupConversion(1u);
    TEST_ASSERT_EQUAL_UINT8(ADC_BUSY, Adc_GetGroupStatus(1u));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(2u, 500u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(1u));
    TEST_ASSERT_EQUAL_UINT8(ADC_COMPLETED, Adc_GetGroupStatus(1u));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(2u, 750u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(1u));
    TEST_ASSERT_EQUAL_UINT8(ADC_STREAM_COMPLETED, Adc_GetGroupStatus(1u));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_ReadGroup(1u, &sample));
    TEST_ASSERT_EQUAL_UINT16(750u, sample);
    TEST_ASSERT_EQUAL_UINT8(ADC_BUSY, Adc_GetGroupStatus(1u));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(2u, 875u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(1u));
    TEST_ASSERT_EQUAL_UINT16(875u, stream_buf[0]);
    TEST_ASSERT_EQUAL_UINT16(750u, stream_buf[1]);
    TEST_ASSERT_EQUAL_UINT(0u, obs.notif_count);
    Adc_StopGroupConversion(1u);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_HostCompleteGroupConversion(1u));
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(1u));
    Adc_DeInit();
}

static void
assert_det(uint8 service, uint8 error)
{
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_count);
    TEST_ASSERT_EQUAL_UINT8(service, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(error, obs.last_error);
    obs.det_count = 0u;
}

/* Verifies: SWS_Adc_00154, 00294, 00295, 00296, 00299, 00300, 00301, 00434, 00458 */
static void
test_uninitialized_services_and_null_version(void)
{
    Adc_ValueGroupType data[2] = {11u, 22u};
    Adc_DeInit();
    assert_det(0x01u, ADC_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_SetupResultBuffer(0u, data));
    assert_det(0x0Cu, ADC_E_UNINIT);
    Adc_StartGroupConversion(0u);
    assert_det(0x02u, ADC_E_UNINIT);
    Adc_StopGroupConversion(0u);
    assert_det(0x03u, ADC_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_ReadGroup(0u, data));
    assert_det(0x04u, ADC_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT16(11u, data[0]);
    TEST_ASSERT_EQUAL_UINT16(22u, data[1]);
    Adc_EnableGroupNotification(0u);
    assert_det(0x07u, ADC_E_UNINIT);
    Adc_DisableGroupNotification(0u);
    assert_det(0x08u, ADC_E_UNINIT);
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(0u));
    assert_det(0x09u, ADC_E_UNINIT);
    Adc_GetVersionInfo(NULL_PTR);
    assert_det(0x0Au, ADC_E_PARAM_POINTER);
}

/* Verifies: SWS_Adc_00107, 00125, 00126, 00130, 00131, 00152, 00225, 00423, 00457 */
static void
test_invalid_group_and_reinit_preserve_active_conversion(void)
{
    Adc_ValueGroupType data[2] = {11u, 22u};
    Adc_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_SetupResultBuffer(0u, NULL_PTR));
    assert_det(0x0Cu, ADC_E_PARAM_POINTER);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_SetupResultBuffer(0u, data));
    Adc_StartGroupConversion(0u);
    Adc_Init(&test_config);
    assert_det(0x00u, ADC_E_ALREADY_INITIALIZED);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_SetupResultBuffer(2u, data));
    assert_det(0x0Cu, ADC_E_PARAM_GROUP);
    Adc_StartGroupConversion(2u);
    assert_det(0x02u, ADC_E_PARAM_GROUP);
    Adc_StopGroupConversion(2u);
    assert_det(0x03u, ADC_E_PARAM_GROUP);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_ReadGroup(2u, data));
    assert_det(0x04u, ADC_E_PARAM_GROUP);
    Adc_EnableGroupNotification(2u);
    assert_det(0x07u, ADC_E_PARAM_GROUP);
    Adc_DisableGroupNotification(2u);
    assert_det(0x08u, ADC_E_PARAM_GROUP);
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(2u));
    assert_det(0x09u, ADC_E_PARAM_GROUP);
    TEST_ASSERT_EQUAL_UINT16(11u, data[0]);
    TEST_ASSERT_EQUAL_UINT16(22u, data[1]);
    TEST_ASSERT_EQUAL_UINT8(ADC_BUSY, Adc_GetGroupStatus(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT16(0u, data[0]);
    TEST_ASSERT_EQUAL_UINT16(0u, data[1]);
    Adc_StopGroupConversion(0u);
    Adc_DeInit();
}

/* Verifies: SWS_Adc_00058, 00077, 00083, 00155, 00156, 00307, 00385, 00416 */
static void
test_notifications_do_not_replay_or_survive_stop(void)
{
    Adc_ValueGroupType data[2] = {0u};
    Adc_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(0u));
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(1u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_SetupResultBuffer(0u, data));
    Adc_StartGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT(0u, obs.notif_count);
    Adc_EnableGroupNotification(0u);
    TEST_ASSERT_EQUAL_UINT(0u, obs.notif_count);
    Adc_StartGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT(1u, obs.notif_count);
    Adc_DisableGroupNotification(0u);
    Adc_StartGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    Adc_EnableGroupNotification(0u);
    TEST_ASSERT_EQUAL_UINT(1u, obs.notif_count);
    Adc_StartGroupConversion(0u);
    Adc_StopGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(0u));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_HostCompleteGroupConversion(0u));
    Adc_StartGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT(1u, obs.notif_count);
    Adc_StopGroupConversion(0u);
    Adc_DeInit();
}

/* Verifies: SWS_Adc_00319, 00330, 00331, 00431 */
static void
test_linear_stream_layout_read_and_restart(void)
{
    Adc_GroupConfigType group      = test_groups[0];
    Adc_ConfigType      config     = test_config;
    Adc_ValueGroupType  samples[4] = {0u};
    Adc_ValueGroupType  latest[2]  = {0u};
    group.conv_mode                = ADC_CONV_MODE_CONTINUOUS;
    group.access_mode              = ADC_ACCESS_MODE_STREAMING;
    group.stream_num_samples       = 2u;
    config.groups                  = &group;
    config.group_count             = 1u;
    Adc_Init(&config);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_SetupResultBuffer(0u, samples));
    Adc_StartGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(0u, 11u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(1u, 21u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT8(ADC_COMPLETED, Adc_GetGroupStatus(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_ReadGroup(0u, latest));
    TEST_ASSERT_EQUAL_UINT8(ADC_BUSY, Adc_GetGroupStatus(0u));
    TEST_ASSERT_EQUAL_UINT16(11u, latest[0]);
    TEST_ASSERT_EQUAL_UINT16(21u, latest[1]);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(0u, 12u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(1u, 22u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT8(ADC_STREAM_COMPLETED, Adc_GetGroupStatus(0u));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT16(11u, samples[0]);
    TEST_ASSERT_EQUAL_UINT16(12u, samples[1]);
    TEST_ASSERT_EQUAL_UINT16(21u, samples[2]);
    TEST_ASSERT_EQUAL_UINT16(22u, samples[3]);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_ReadGroup(0u, latest));
    TEST_ASSERT_EQUAL_UINT16(12u, latest[0]);
    TEST_ASSERT_EQUAL_UINT16(22u, latest[1]);
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(0u));
    Adc_StartGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(0u, 13u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT16(13u, samples[0]);
    TEST_ASSERT_EQUAL_UINT16(12u, samples[1]);
    Adc_StopGroupConversion(0u);
    Adc_DeInit();
}

/* Verifies: SWS_Adc_00091, ECUC_Adc_00405 */
static void
test_empty_group_rejected_and_disabled_det_stays_silent(void)
{
    Adc_GroupConfigType group      = test_groups[0];
    Adc_ConfigType      config     = test_config;
    Adc_ValueGroupType  samples[2] = {0u};
    group.channel_count            = 0u;
    config.groups                  = &group;
    config.group_count             = 1u;
    Adc_Init(&config);
    assert_det(0x00u, ADC_E_PARAM_CONFIG);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_SetupResultBuffer(0u, samples));
    assert_det(0x0Cu, ADC_E_UNINIT);
    config.dev_error_detect = FALSE;
    group.channel_count     = 2u;
    Adc_Init(&config);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_SetupResultBuffer(0u, samples));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Adc_SetupResultBuffer(1u, samples));
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_count);
    Adc_DeInit();
}

static void
check_circular(uint16 size, uint16 rounds)
{
    Adc_GroupConfigType group  = test_groups[1];
    Adc_ConfigType      cfg    = test_config;
    Adc_ValueGroupType  buf[3] = {0u, 0u, 0u};
    Adc_ValueGroupType  sample = 0u;
    group.stream_num_samples   = size;
    group.notification         = on_group_done;
    cfg.groups                 = &group;
    cfg.group_count            = 1u;
    Adc_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_SetupResultBuffer(1u, buf));
    Adc_EnableGroupNotification(1u);
    Adc_StartGroupConversion(1u);
    for (uint16 i = 1u; i <= rounds; ++i)
    {
        TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(2u, i));
        TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(1u));
        TEST_ASSERT_EQUAL_UINT8(((i % size) == 0u) ? ADC_STREAM_COMPLETED : ADC_COMPLETED, Adc_GetGroupStatus(1u));
        const unsigned notifications = (unsigned)i / size;
        TEST_ASSERT_EQUAL_UINT(notifications, obs.notif_count);
        TEST_ASSERT_EQUAL_UINT16(i, buf[(i - 1u) % size]);
        TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_ReadGroup(1u, &sample));
        TEST_ASSERT_EQUAL_UINT16(i, sample);
    }
    Adc_StopGroupConversion(1u);
    Adc_DeInit();
}

static void
test_circular_single_sample(void)
{
    check_circular(1u, 4u);
}

static void
test_circular_three_samples(void)
{
    check_circular(3u, 7u);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_oneshot_conversion_notifications_and_det);
    RUN_TEST(test_continuous_circular_streaming_and_stop);
    RUN_TEST(test_uninitialized_services_and_null_version);
    RUN_TEST(test_invalid_group_and_reinit_preserve_active_conversion);
    RUN_TEST(test_notifications_do_not_replay_or_survive_stop);
    RUN_TEST(test_linear_stream_layout_read_and_restart);
    RUN_TEST(test_empty_group_rejected_and_disabled_det_stays_silent);
    RUN_TEST(test_circular_three_samples);
    RUN_TEST(test_circular_single_sample);
    return UNITY_END();
}
