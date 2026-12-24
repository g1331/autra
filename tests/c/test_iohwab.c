/** @file Exercise IoHwAb end-to-end mapping over Dio, Adc, and Pwm drivers with ADR 0018 checks. */
#include "IoHwAb.h"
#include "Dio.h"
#include "Dio_Host.h"
#include "Adc.h"
#include "Adc_Host.h"
#include "Pwm.h"
#include "Pwm_Host.h"
#include "Det.h"
#include "SchM_IoHwAb.h"
#include "SchM_Dio.h"
#include "SchM_Adc.h"
#include "SchM_Pwm.h"
#include "unity.h"

#include <string.h>

static const Dio_PortConfigType    test_dio_ports[]    = {{0u}};
static const Dio_ChannelConfigType test_dio_channels[] = {
    {0u, 0u, 0u},
    {1u, 0u, 1u},
};

#define DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"
const DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED Dio_ConfigType Dio_Config = {
    .ports            = test_dio_ports,
    .port_count       = 1u,
    .channels         = test_dio_channels,
    .channel_count    = 2u,
    .dev_error_detect = TRUE,
    .flip_channel_api = TRUE,
    .version_info_api = TRUE,
};
#define DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"

static const Adc_ChannelType     test_adc_ch[]     = {0u, 1u};
static const Adc_GroupConfigType test_adc_groups[] = {
    {0u,
     test_adc_ch,
     2u,
     ADC_CONV_MODE_ONESHOT,
     ADC_ACCESS_MODE_SINGLE,
     ADC_TRIGG_SRC_SW,
     ADC_STREAM_BUFFER_LINEAR,
     1u,
     NULL_PTR},
};
static const Adc_ConfigType test_adc_config =
    {test_adc_groups, 1u, TRUE, TRUE, TRUE, TRUE, FALSE, TRUE};

static const Pwm_ChannelConfigType test_pwm_channels[] = {
    {0u, PWM_VARIABLE_PERIOD, 1000u, 0x0000u, PWM_HIGH, PWM_LOW},
};
static const Pwm_ConfigType test_pwm_config =
    {test_pwm_channels, 1u, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE};

static const IoHwAb_DigitalSignalConfigType test_digital[] = {
    {0u, 0u, IOHWAB_INPUT, TRUE},
    {1u, 1u, IOHWAB_OUTPUT, FALSE},
};
static const IoHwAb_AnalogSignalConfigType test_analog[] = {
    {0u, 0u, 1u, 2u},
};
static const IoHwAb_PwmSignalConfigType test_pwm[] = {
    {0u, 0u},
};

static const IoHwAb_ConfigType test_iohwab_config = {
    .digital_signals         = test_digital,
    .digital_count           = 2u,
    .analog_signals          = test_analog,
    .analog_count            = 1u,
    .pwm_signals             = test_pwm,
    .pwm_count               = 1u,
    .dio_read_channel        = &Dio_ReadChannel,
    .dio_write_channel       = &Dio_WriteChannel,
    .adc_read_group          = &Adc_ReadGroup,
    .pwm_set_duty_cycle      = &Pwm_SetDutyCycle,
    .pwm_set_period_and_duty = &Pwm_SetPeriodAndDuty,
    .pwm_set_output_to_idle  = &Pwm_SetOutputToIdle,
    .dev_error_detect        = TRUE,
    .version_info_api        = TRUE,
};

static struct
{
    boolean iohwab_held;
    boolean dio_held;
    boolean adc_held;
    boolean pwm_held;
    uint16  last_module;
    uint8   last_error;
} obs;

static void assert_no_lock(void)
{
    TEST_ASSERT_FALSE(obs.iohwab_held);
    TEST_ASSERT_FALSE(obs.dio_held);
    TEST_ASSERT_FALSE(obs.adc_held);
    TEST_ASSERT_FALSE(obs.pwm_held);
}

void SchM_Enter_IoHwAb_IOHWAB_STATE(void)
{
    assert_no_lock();
    obs.iohwab_held = TRUE;
}
void SchM_Exit_IoHwAb_IOHWAB_STATE(void)
{
    TEST_ASSERT_TRUE(obs.iohwab_held);
    obs.iohwab_held = FALSE;
}

void SchM_Enter_Dio_DIO_STATE(void)
{
    assert_no_lock();
    obs.dio_held = TRUE;
}
void SchM_Exit_Dio_DIO_STATE(void)
{
    TEST_ASSERT_TRUE(obs.dio_held);
    obs.dio_held = FALSE;
}

void SchM_Enter_Adc_ADC_STATE(void)
{
    assert_no_lock();
    obs.adc_held = TRUE;
}
void SchM_Exit_Adc_ADC_STATE(void)
{
    TEST_ASSERT_TRUE(obs.adc_held);
    obs.adc_held = FALSE;
}

void SchM_Enter_Pwm_PWM_STATE(void)
{
    assert_no_lock();
    obs.pwm_held = TRUE;
}
void SchM_Exit_Pwm_PWM_STATE(void)
{
    TEST_ASSERT_TRUE(obs.pwm_held);
    obs.pwm_held = FALSE;
}

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ApiId;
    assert_no_lock();
    TEST_ASSERT_EQUAL_UINT8(0u, InstanceId);
    obs.last_module = ModuleId;
    obs.last_error  = ErrorId;
    return E_OK;
}

void setUp(void)
{
    (void)memset(&obs, 0, sizeof(obs));
    Dio_HostReset();
    Adc_HostResetChannels();
}

void tearDown(void)
{
    assert_no_lock();
}

/* Verifies: SWS_IoHwAb_00059 */
static void test_iohwab_digital_analog_pwm_end_to_end(void)
{
    Std_VersionInfoType      ver        = {0};
    IoHwAb_LevelType         level      = STD_LOW;
    IoHwAb_AnalogValueType   analog     = 0u;
    Adc_ValueGroupType       adc_buf[2] = {0u, 0u};
    Pwm_HostChannelStateType pwm_snap   = {0};

    IoHwAb_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(IOHWAB_MODULE_ID, ver.moduleID);

    Adc_Init(&test_adc_config);
    Pwm_Init(&test_pwm_config);
    IoHwAb_Init(&test_iohwab_config);

    /* Active-low digital input: physical STD_LOW reads as logical STD_HIGH. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, Dio_HostInjectChannelLevel(0u, STD_LOW));
    TEST_ASSERT_EQUAL_UINT8(E_OK, IoHwAb_ReadDigital(0u, &level));
    TEST_ASSERT_EQUAL_UINT8(STD_HIGH, level);

    /* Writing an input-only signal fails with IOHWAB_E_DIRECTION. */
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, IoHwAb_WriteDigital(0u, STD_HIGH));
    TEST_ASSERT_EQUAL_UINT16(IOHWAB_MODULE_ID, obs.last_module);
    TEST_ASSERT_EQUAL_UINT8(IOHWAB_E_DIRECTION, obs.last_error);

    /* Digital output signal updates physical Dio channel. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, IoHwAb_WriteDigital(1u, STD_HIGH));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Dio_HostGetChannelLevel(1u, &level));
    TEST_ASSERT_EQUAL_UINT8(STD_HIGH, level);

    /* Analog signal extracts channel index 1 from ADC group 0. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_SetupResultBuffer(0u, adc_buf));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(0u, 111u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostSetChannelValue(1u, 2748u));
    Adc_StartGroupConversion(0u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Adc_HostCompleteGroupConversion(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, IoHwAb_ReadAnalog(0u, &analog));
    TEST_ASSERT_EQUAL_UINT16(2748u, analog);

    /* PWM signal drives period, duty, and idle state cleanly. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, IoHwAb_SetPwmPeriodAndDuty(0u, 4000u, 0x6000u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Pwm_HostGetChannelState(0u, &pwm_snap));
    TEST_ASSERT_EQUAL_UINT32(4000u, pwm_snap.period);
    TEST_ASSERT_EQUAL_UINT16(0x6000u, pwm_snap.duty_cycle);
    TEST_ASSERT_EQUAL_UINT8(E_OK, IoHwAb_SetPwmDuty(0u, 0x2000u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Pwm_HostGetChannelState(0u, &pwm_snap));
    TEST_ASSERT_EQUAL_UINT16(0x2000u, pwm_snap.duty_cycle);
    TEST_ASSERT_EQUAL_UINT8(E_OK, IoHwAb_SetPwmOutputToIdle(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Pwm_HostGetChannelState(0u, &pwm_snap));
    TEST_ASSERT_TRUE(pwm_snap.in_idle);

    IoHwAb_DeInit();
    Pwm_DeInit();
    Adc_DeInit();
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_iohwab_digital_analog_pwm_end_to_end);
    return UNITY_END();
}
