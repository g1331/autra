/** @file Exercise Adc state machine, streaming buffers, notifications, DET, and host bridge. */
#include "Adc.h"
#include "Adc_Host.h"
#include "Det.h"
#include "SchM_Adc.h"
#include "unity.h"

#include <string.h>

static struct {
    unsigned det_count;
    uint8 last_api;
    uint8 last_error;
    unsigned notif_count;
    boolean held;
} obs;

static void on_group_done(void)
{
    TEST_ASSERT_FALSE(obs.held);
    ++obs.notif_count;
}

static const Adc_ChannelType grp0_channels[] = {0u, 1u};
static const Adc_ChannelType grp1_channels[] = {2u};

static const Adc_GroupConfigType test_groups[] = {
    {
        .group_id = 0u,
        .channels = grp0_channels,
        .channel_count = 2u,
        .conv_mode = ADC_CONV_MODE_ONESHOT,
        .access_mode = ADC_ACCESS_MODE_SINGLE,
        .trigg_src = ADC_TRIGG_SRC_SW,
        .stream_buffer_mode = ADC_STREAM_BUFFER_LINEAR,
        .stream_num_samples = 1u,
        .notification = on_group_done,
    },
    {
        .group_id = 1u,
        .channels = grp1_channels,
        .channel_count = 1u,
        .conv_mode = ADC_CONV_MODE_CONTINUOUS,
        .access_mode = ADC_ACCESS_MODE_STREAMING,
        .trigg_src = ADC_TRIGG_SRC_SW,
        .stream_buffer_mode = ADC_STREAM_BUFFER_CIRCULAR,
        .stream_num_samples = 2u,
        .notification = NULL_PTR,
    },
};

static const Adc_ConfigType test_config = {
    .groups = test_groups,
    .group_count = 2u,
    .dev_error_detect = TRUE,
    .deinit_api = TRUE,
    .enable_start_stop_group_api = TRUE,
    .read_group_api = TRUE,
    .grp_notif_capability = TRUE,
    .version_info_api = TRUE,
};

void SchM_Enter_Adc_ADC_STATE(void)
{
    TEST_ASSERT_FALSE(obs.held);
    obs.held = TRUE;
}

void SchM_Exit_Adc_ADC_STATE(void)
{
    TEST_ASSERT_TRUE(obs.held);
    obs.held = FALSE;
}

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT16(ADC_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT8(0u, InstanceId);
    ++obs.det_count;
    obs.last_api = ApiId;
    obs.last_error = ErrorId;
    return E_OK;
}

void setUp(void)
{
    (void)memset(&obs, 0, sizeof(obs));
    Adc_HostResetChannels();
}

void tearDown(void) { TEST_ASSERT_FALSE(obs.held); }

static void test_oneshot_conversion_notifications_and_det(void)
{
    Std_VersionInfoType ver = {0};
    Adc_ValueGroupType raw_buf[2] = {0u, 0u};
    Adc_ValueGroupType out_buf[2] = {0u, 0u};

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

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_ReadGroup(0u, out_buf));
    TEST_ASSERT_EQUAL_UINT16(1234u, out_buf[0]);
    TEST_ASSERT_EQUAL_UINT16(3456u, out_buf[1]);
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(0u));

    Adc_DisableGroupNotification(0u);
    Adc_DeInit();
}

static void test_continuous_circular_streaming_and_stop(void)
{
    Adc_ValueGroupType stream_buf[2] = {0u, 0u};
    Adc_ValueGroupType sample = 0u;

    Adc_Init(&test_config);
    /* Group 1 has no notification callback configured. */
    Adc_EnableGroupNotification(1u);
    TEST_ASSERT_EQUAL_UINT8(ADC_E_NOTIF_CAPABILITY, obs.last_error);

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_SetupResultBuffer(1u, stream_buf));
    Adc_StartGroupConversion(1u);

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(2u, 500u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(1u));
    TEST_ASSERT_EQUAL_UINT8(ADC_COMPLETED, Adc_GetGroupStatus(1u));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(2u, 750u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(1u));
    TEST_ASSERT_EQUAL_UINT8(ADC_STREAM_COMPLETED, Adc_GetGroupStatus(1u));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_ReadGroup(1u, &sample));
    TEST_ASSERT_EQUAL_UINT16(750u, sample);
    TEST_ASSERT_EQUAL_UINT8(ADC_BUSY, Adc_GetGroupStatus(1u));

    Adc_StopGroupConversion(1u);
    TEST_ASSERT_EQUAL_UINT8(ADC_IDLE, Adc_GetGroupStatus(1u));
    Adc_DeInit();
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_oneshot_conversion_notifications_and_det);
    RUN_TEST(test_continuous_circular_streaming_and_stop);
    return UNITY_END();
}
