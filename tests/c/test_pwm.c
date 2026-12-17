/** @file Exercise Pwm duty cycle, period class, idle state, DET checks, and host bridge. */
#include "Pwm.h"
#include "Pwm_Host.h"
#include "Det.h"
#include "SchM_Pwm.h"
#include "unity.h"

#include <string.h>

static const Pwm_ChannelConfigType test_channels[] = {
    {0u, PWM_VARIABLE_PERIOD, 1000u, 0x4000u, PWM_HIGH, PWM_LOW},
    {1u, PWM_FIXED_PERIOD, 2000u, 0x2000u, PWM_LOW, PWM_HIGH},
};

static const Pwm_ConfigType test_config = {
    .channels = test_channels,
    .channel_count = 2u,
    .dev_error_detect = TRUE,
    .deinit_api = TRUE,
    .set_duty_cycle_api = TRUE,
    .set_period_and_duty_api = TRUE,
    .set_output_to_idle_api = TRUE,
    .get_output_state_api = TRUE,
    .version_info_api = TRUE,
};

static struct {
    unsigned det_count;
    uint8 last_api;
    uint8 last_error;
    boolean held;
} obs;

void SchM_Enter_Pwm_PWM_STATE(void)
{
    TEST_ASSERT_FALSE(obs.held);
    obs.held = TRUE;
}

void SchM_Exit_Pwm_PWM_STATE(void)
{
    TEST_ASSERT_TRUE(obs.held);
    obs.held = FALSE;
}

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT16(PWM_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT8(0u, InstanceId);
    ++obs.det_count;
    obs.last_api = ApiId;
    obs.last_error = ErrorId;
    return E_OK;
}

void setUp(void) { (void)memset(&obs, 0, sizeof(obs)); }

void tearDown(void) { TEST_ASSERT_FALSE(obs.held); }

static void test_duty_period_idle_and_det(void)
{
    Std_VersionInfoType ver = {0};
    Pwm_HostChannelStateType snap = {0};

    Pwm_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(PWM_MODULE_ID, ver.moduleID);

    Pwm_SetDutyCycle(0u, 0x4000u);
    TEST_ASSERT_EQUAL_UINT8(PWM_E_UNINIT, obs.last_error);

    Pwm_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT8(PWM_E_INIT_FAILED, obs.last_error);

    Pwm_Init(&test_config);
    Pwm_Init(&test_config);
    TEST_ASSERT_EQUAL_UINT8(PWM_E_ALREADY_INITIALIZED, obs.last_error);

    TEST_ASSERT_EQUAL_UINT8(E_OK, Pwm_HostGetChannelState(0u, &snap));
    TEST_ASSERT_EQUAL_UINT32(1000u, snap.period);
    TEST_ASSERT_EQUAL_UINT16(0x4000u, snap.duty_cycle);
    TEST_ASSERT_FALSE(snap.in_idle);
    TEST_ASSERT_EQUAL_UINT8(PWM_HIGH, Pwm_GetOutputState(0u));

    /* 0x0000 sets output to inverse of polarity; >0x8000 clamps to 0x8000. */
    Pwm_SetDutyCycle(0u, 0x0000u);
    TEST_ASSERT_EQUAL_UINT8(PWM_LOW, Pwm_GetOutputState(0u));
    Pwm_SetDutyCycle(0u, 0xFFFFu);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Pwm_HostGetChannelState(0u, &snap));
    TEST_ASSERT_EQUAL_UINT16(0x8000u, snap.duty_cycle);
    TEST_ASSERT_EQUAL_UINT8(PWM_HIGH, snap.output_state);

    /* Variable-period accepts SetPeriodAndDuty; fixed-period reports DET. */
    Pwm_SetPeriodAndDuty(0u, 5000u, 0x2000u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Pwm_HostGetChannelState(0u, &snap));
    TEST_ASSERT_EQUAL_UINT32(5000u, snap.period);
    TEST_ASSERT_EQUAL_UINT16(0x2000u, snap.duty_cycle);

    Pwm_SetPeriodAndDuty(1u, 3000u, 0x4000u);
    TEST_ASSERT_EQUAL_UINT8(PWM_E_PERIOD_UNCHANGEABLE, obs.last_error);

    /* SetOutputToIdle forces configured idle state. */
    Pwm_SetOutputToIdle(1u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Pwm_HostGetChannelState(1u, &snap));
    TEST_ASSERT_TRUE(snap.in_idle);
    TEST_ASSERT_EQUAL_UINT8(PWM_HIGH, Pwm_GetOutputState(1u));

    /* Period 0 forces idle state. */
    Pwm_SetPeriodAndDuty(0u, 0u, 0x4000u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Pwm_HostGetChannelState(0u, &snap));
    TEST_ASSERT_TRUE(snap.in_idle);
    TEST_ASSERT_EQUAL_UINT8(PWM_LOW, snap.output_state);

    Pwm_DeInit();
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Pwm_HostGetChannelState(0u, &snap));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_duty_period_idle_and_det);
    return UNITY_END();
}
