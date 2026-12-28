#include "Det.h"
#include "LinTrcv.h"
#include "LinTrcv_Host.h"
#include "SchM_LinTrcv.h"
#include "unity.h"

static uint32 area_depth           = 0u;
static uint32 det_count            = 0u;
static uint8  last_det_error       = 0u;
static uint32 wakeup_notified_mask = 0u;

void
SchM_Enter_LinTrcv_LINTRCV_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++area_depth;
}

void
SchM_Exit_LinTrcv_LINTRCV_STATE(void)
{
    TEST_ASSERT_EQUAL_UINT32(1u, area_depth);
    --area_depth;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    ++det_count;
    last_det_error = ErrorId;
    return E_OK;
}

static void
on_wakeup(uint32 mask)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
    wakeup_notified_mask |= mask;
}

void
setUp(void)
{
    area_depth           = 0u;
    det_count            = 0u;
    last_det_error       = 0u;
    wakeup_notified_mask = 0u;
}

void
tearDown(void)
{
    TEST_ASSERT_EQUAL_UINT32(0u, area_depth);
}

/* Verifies: SWS_LinTrcv_00066, 00119, 00121, 00126, 00131, 00167 */
static void
test_lintrcv_modes_and_wakeup(void)
{
    const LinTrcv_ChannelConfigType channels[1] = {
        {0u, TRUE, TRUE, 0x20u, &on_wakeup}
    };
    const LinTrcv_ConfigType cfg = {channels, 1u, TRUE, TRUE};
    LinTrcv_Init(&cfg);

    Std_VersionInfoType ver;
    LinTrcv_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(LINTRCV_MODULE_ID, ver.moduleID);
    TEST_ASSERT_EQUAL_UINT16(0u, ver.vendorID);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_SW_MAJOR_VERSION, ver.sw_major_version);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_SW_MINOR_VERSION, ver.sw_minor_version);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_SW_PATCH_VERSION, ver.sw_patch_version);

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

/* Verifies: SWS_LinTrcv_00117, 00124, 00125, 00129, 00130, 00134, 00140 */
/* Verifies: SWS_LinTrcv_00145 */
static void
test_invalid_network_and_null_outputs(void)
{
    LinTrcv_TrcvModeType                   mode;
    LinTrcv_TrcvWakeupReasonType           reason;
    static const LinTrcv_ChannelConfigType channels[] = {
        {0u, TRUE, TRUE, 0x20u, &on_wakeup}
    };
    static const LinTrcv_ConfigType cfg = {channels, 1u, TRUE, TRUE};
    LinTrcv_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_SetOpMode(2u, LINTRCV_TRCV_MODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT32(1u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_INVALID_LIN_NETWORK, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_GetOpMode(2u, &mode));
    TEST_ASSERT_EQUAL_UINT32(2u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_INVALID_LIN_NETWORK, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_GetBusWuReason(2u, &reason));
    TEST_ASSERT_EQUAL_UINT32(3u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_INVALID_LIN_NETWORK, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_SetWakeupMode(2u, LINTRCV_WUMODE_ENABLE));
    TEST_ASSERT_EQUAL_UINT32(4u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_INVALID_LIN_NETWORK, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_CheckWakeup(2u));
    TEST_ASSERT_EQUAL_UINT32(5u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_INVALID_LIN_NETWORK, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_GetOpMode(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT32(6u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_PARAM_POINTER, last_det_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_GetBusWuReason(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT32(7u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_PARAM_POINTER, last_det_error);
    LinTrcv_GetVersionInfo(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT32(8u, det_count);
    TEST_ASSERT_EQUAL_UINT8(LINTRCV_E_PARAM_POINTER, last_det_error);
}

/* Verifies: SWS_LinTrcv_00108, 00109, 00110, 00147, 00157 */
static void
test_all_mode_transitions(void)
{
    static const LinTrcv_ChannelConfigType channels[] = {
        {0u, TRUE, TRUE, 0x20u, &on_wakeup}
    };
    static const LinTrcv_ConfigType cfg = {channels, 1u, TRUE, TRUE};
    LinTrcv_Init(&cfg);
    static const LinTrcv_TrcvModeType modes[] = {
        LINTRCV_TRCV_MODE_NORMAL,
        LINTRCV_TRCV_MODE_STANDBY,
        LINTRCV_TRCV_MODE_SLEEP};
    for (uint8 from = 0u; from < 3u; ++from)
    {
        for (uint8 to = 0u; to < 3u; ++to)
        {
            LinTrcv_TrcvModeType actual;
            TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetOpMode(0u, modes[from]));
            TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetOpMode(0u, modes[to]));
            TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_GetOpMode(0u, &actual));
            TEST_ASSERT_EQUAL_INT(modes[to], actual);
        }
    }
    TEST_ASSERT_EQUAL_UINT32(0u, det_count);
}

/* Verifies: SWS_LinTrcv_00074, 00075, 00137 */
static void
test_clear_latched_event_while_disabled(void)
{
    static const LinTrcv_ChannelConfigType channels[] = {
        {0u, TRUE, TRUE,  0x20u, &on_wakeup},
        {1u, TRUE, FALSE, 0x40u, &on_wakeup}
    };
    static const LinTrcv_ConfigType disabled = {channels, 2u, TRUE, FALSE};
    static const LinTrcv_ConfigType enabled  = {channels, 2u, TRUE, TRUE};
    LinTrcv_Init(&disabled);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_HostTriggerWakeup(0u, LINTRCV_WU_BY_BUS));
    LinTrcv_Init(&enabled);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_HostTriggerWakeup(1u, LINTRCV_WU_BY_BUS));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_HostTriggerWakeup(0u, LINTRCV_WU_BY_BUS));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetWakeupMode(0u, LINTRCV_WUMODE_DISABLE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetWakeupMode(0u, LINTRCV_WUMODE_CLEAR));
    TEST_ASSERT_EQUAL_UINT8(E_OK, LinTrcv_SetWakeupMode(0u, LINTRCV_WUMODE_ENABLE));
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, LinTrcv_CheckWakeup(0u));
    TEST_ASSERT_EQUAL_UINT32(0u, wakeup_notified_mask);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_lintrcv_modes_and_wakeup);
    RUN_TEST(test_invalid_network_and_null_outputs);
    RUN_TEST(test_all_mode_transitions);
    RUN_TEST(test_clear_latched_event_while_disabled);
    return UNITY_END();
}
