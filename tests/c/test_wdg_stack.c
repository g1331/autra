/** @file Exercise WdgM (Alive/Deadline/Logical), WdgIf routing, and Wdg MCAL driver stack. */
#include "Det.h"
#include "SchM_Wdg.h"
#include "SchM_WdgM.h"
#include "Wdg.h"
#include "WdgIf.h"
#include "WdgM.h"
#include "Wdg_Host.h"
#include "unity.h"

#include <string.h>

static struct
{
    WdgM_TickType  counter_ticks;
    unsigned       det_dev;
    unsigned       det_runtime;
    uint16         last_module;
    uint8          last_api;
    uint8          last_error;
    boolean        wdgm_held;
    boolean        wdg_held;
    WdgIf_ModeType mock_dev1_mode;
    uint16         mock_dev1_timeout;
    unsigned       mock_dev1_triggers;
} obs;

static Std_ReturnType
mock_dev1_set_mode(WdgIf_ModeType mode)
{
    obs.mock_dev1_mode = mode;
    return E_OK;
}

static void
mock_dev1_trigger(uint16 timeout)
{
    obs.mock_dev1_timeout = timeout;
    ++obs.mock_dev1_triggers;
}

static const WdgIf_DeviceType wdgif_devices[] = {
    {0u, &Wdg_SetMode,        &Wdg_SetTriggerCondition},
    {1u, &mock_dev1_set_mode, &mock_dev1_trigger      },
};

#define WDGIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "WdgIf_MemMap.h"
const WDGIF_SEC_CONFIG_DATA WdgIf_ConfigType WdgIf_Config = {
    wdgif_devices,
    2u,
    TRUE,
};
#define WDGIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "WdgIf_MemMap.h"

static Std_ReturnType
mock_get_counter(WdgM_CounterIdType counter_id, WdgM_TickType *value)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    (void)counter_id;
    *value = obs.counter_ticks;
    return E_OK;
}

static Std_ReturnType
mock_get_elapsed(WdgM_CounterIdType counter_id, WdgM_TickType *value, WdgM_TickType *elapsed)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    (void)counter_id;
    *elapsed = obs.counter_ticks - *value;
    *value   = obs.counter_ticks;
    return E_OK;
}

void
SchM_Enter_WdgM_WDGM_STATE(void)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    TEST_ASSERT_FALSE(obs.wdg_held);
    obs.wdgm_held = TRUE;
}

void
SchM_Exit_WdgM_WDGM_STATE(void)
{
    TEST_ASSERT_TRUE(obs.wdgm_held);
    obs.wdgm_held = FALSE;
}

void
SchM_Enter_Wdg_WDG_STATE(void)
{
    TEST_ASSERT_FALSE(obs.wdg_held);
    TEST_ASSERT_FALSE(obs.wdgm_held);
    obs.wdg_held = TRUE;
}

void
SchM_Exit_Wdg_WDG_STATE(void)
{
    TEST_ASSERT_TRUE(obs.wdg_held);
    obs.wdg_held = FALSE;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    TEST_ASSERT_FALSE(obs.wdg_held);
    (void)InstanceId;
    ++obs.det_dev;
    obs.last_module = ModuleId;
    obs.last_api    = ApiId;
    obs.last_error  = ErrorId;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    TEST_ASSERT_FALSE(obs.wdg_held);
    (void)InstanceId;
    ++obs.det_runtime;
    obs.last_module = ModuleId;
    obs.last_api    = ApiId;
    obs.last_error  = ErrorId;
    return E_OK;
}

static const Wdg_ConfigType wdg_cfg = {
    .default_mode       = WDGIF_SLOW_MODE,
    .initial_timeout_ms = 500u,
    .max_timeout_ms     = 2000u,
    .disable_allowed    = TRUE,
    .dev_error_detect   = TRUE,
};

static const WdgM_CheckpointIdType           se0_cps[]       = {0u, 1u, 2u};
static const WdgM_CheckpointIdType           se1_cps[]       = {10u, 11u};
static const WdgM_SupervisedEntityConfigType wdgm_entities[] = {
    {0u, se0_cps, 3u},
    {1u, se1_cps, 2u},
};
static const WdgM_LocalStatusParamType mode0_local[] = {
    {0u, 1u},
    {1u, 0u},
};
static const WdgM_AliveSupervisionConfigType mode0_alive[] = {
    {0u, 0u, 2u, 0u, 0u, 2u},
};
static const WdgM_DeadlineSupervisionConfigType mode0_deadlines[] = {
    {0u, 1u, 2u, 0u, 5u, 20u},
};
static const WdgM_LogicalNodeConfigType mode0_graph_nodes[] = {
    {1u, 10u, TRUE,  FALSE},
    {1u, 11u, FALSE, TRUE },
};
static const WdgM_LogicalTransitionConfigType mode0_graph_tr[] = {
    {1u, 10u, 1u, 11u},
};
static const WdgM_LogicalGraphConfigType mode0_graphs[] = {
    {mode0_graph_nodes, 2u, mode0_graph_tr, 1u},
};
static const WdgM_TriggerConfigType mode0_triggers[] = {
    {0u, WDGIF_FAST_MODE, 100u},
};
static const WdgM_LocalStatusParamType mode1_local[] = {
    {0u, 0u},
};
static const WdgM_TriggerConfigType mode1_triggers[] = {
    {0u, WDGIF_OFF_MODE, 100u},
};
static const WdgM_ModeConfigType wdgm_modes[] = {
    {0u, 2u, mode0_local, 2u, mode0_alive, 1u, mode0_deadlines, 1u, mode0_graphs, 1u, mode0_triggers, 1u},
    {1u, 0u, mode1_local, 1u, NULL_PTR,    0u, NULL_PTR,        0u, NULL_PTR,     0u, mode1_triggers, 1u},
};
static const WdgM_ConfigType wdgm_cfg = {
    .initial_mode             = 0u,
    .entities                 = wdgm_entities,
    .entity_count             = 2u,
    .modes                    = wdgm_modes,
    .mode_count               = 2u,
    .dev_error_detect         = TRUE,
    .off_mode_enabled         = TRUE,
    .enable_timeout_detection = TRUE,
    .immediate_reset          = FALSE,
    .get_counter_value        = &mock_get_counter,
    .get_elapsed_value        = &mock_get_elapsed,
};

void
setUp(void)
{
    (void)memset(&obs, 0, sizeof(obs));
    Wdg_Init(&wdg_cfg);
}

void
tearDown(void)
{
    WdgM_GlobalStatusType gstatus = WDGM_GLOBAL_STATUS_DEACTIVATED;
    (void)WdgM_GetGlobalStatus(&gstatus);
    if (gstatus != WDGM_GLOBAL_STATUS_DEACTIVATED)
    {
        WdgM_DeInit();
    }
    TEST_ASSERT_FALSE(obs.wdgm_held);
    TEST_ASSERT_FALSE(obs.wdg_held);
}

/* Verifies: SWS_Wdg_00090 */
static void
test_invalid_config_does_not_replace_active_driver(void)
{
    static const Wdg_ConfigType invalid[] = {
        {WDGIF_FAST_MODE,     501u, 500u, TRUE, TRUE},
        {WDGIF_FAST_MODE,     0u,   0u,   TRUE, TRUE},
        {(WdgIf_ModeType)99u, 10u,  500u, TRUE, TRUE},
    };
    Wdg_HostStateType state = {0};
    Wdg_HostAdvanceMs(20u);
    for (unsigned i = 0u; i < sizeof(invalid) / sizeof(invalid[0]); ++i)
    {
        Wdg_Init(&invalid[i]);
        TEST_ASSERT_EQUAL_UINT(i + 1u, obs.det_dev);
        TEST_ASSERT_EQUAL_UINT8(WDG_E_PARAM_CONFIG, obs.last_error);
        TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
        TEST_ASSERT_EQUAL_UINT8(WDGIF_SLOW_MODE, state.mode);
        TEST_ASSERT_EQUAL_UINT16(480u, state.remaining_timeout_ms);
    }
}

/* Verifies: SWS_Wdg_00091, 00146, 00174, 00140, 00100
 * Verifies: SWS_WdgIf_00057 */
static void
test_driver_rejects_without_reloading_and_reinitializes(void)
{
    Wdg_HostStateType state = {0};
    WdgIf_SetTriggerCondition(0u, 2000u);
    Wdg_HostAdvanceMs(1u);
    WdgIf_SetTriggerCondition(0u, 2001u);
    TEST_ASSERT_EQUAL_UINT8(WDG_E_PARAM_TIMEOUT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgIf_SetMode(0u, (WdgIf_ModeType)99u));
    TEST_ASSERT_EQUAL_UINT8(WDG_E_PARAM_MODE, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_EQUAL_UINT8(WDGIF_SLOW_MODE, state.mode);
    TEST_ASSERT_EQUAL_UINT16(1999u, state.remaining_timeout_ms);
    TEST_ASSERT_EQUAL_UINT32(1u, state.trigger_count);

    Wdg_GetVersionInfo(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT8(WDG_E_PARAM_POINTER, obs.last_error);
    TEST_ASSERT_EQUAL_UINT(3u, obs.det_dev);
    Wdg_SetTriggerCondition(0u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_TRUE(state.reset_triggered);
    Wdg_Init(&wdg_cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_FALSE(state.reset_triggered);
    TEST_ASSERT_EQUAL_UINT32(0u, state.trigger_count);
    TEST_ASSERT_EQUAL_UINT16(500u, state.remaining_timeout_ms);
    TEST_ASSERT_EQUAL_UINT8(WDGIF_SLOW_MODE, state.mode);
}

/* Verifies: SWS_Wdg_00031, 00160, 00103 */
static void
test_off_stops_countdown_until_reenabled(void)
{
    Wdg_HostStateType state = {0};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_SetMode(WDGIF_OFF_MODE));
    Wdg_HostAdvanceMs(501u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_EQUAL_UINT8(WDGIF_OFF_MODE, state.mode);
    TEST_ASSERT_FALSE(state.reset_triggered);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_SetMode(WDGIF_FAST_MODE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_EQUAL_UINT8(WDGIF_FAST_MODE, state.mode);
    TEST_ASSERT_EQUAL_UINT16(500u, state.remaining_timeout_ms);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_SetMode(WDGIF_SLOW_MODE));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_EQUAL_UINT8(WDGIF_SLOW_MODE, state.mode);
}

/* Verifies: SWS_WdgIf_00003, 00026, 00016, 00017, 00028
 * Verifies: SWS_Wdg_00001, 00136, 00138 */
static void
test_wdg_and_wdgif_driver_and_routing(void)
{
    Std_VersionInfoType ver   = {0};
    Wdg_HostStateType   state = {0};

    Wdg_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(WDG_MODULE_ID, ver.moduleID);
    WdgIf_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(WDGIF_MODULE_ID, ver.moduleID);

    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_TRUE(state.initialized);
    TEST_ASSERT_EQUAL_UINT8(WDGIF_SLOW_MODE, state.mode);
    TEST_ASSERT_EQUAL_UINT16(500u, state.remaining_timeout_ms);
    TEST_ASSERT_FALSE(state.reset_triggered);

    /* Route mode switch and trigger through WdgIf to device 0 and device 1. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgIf_SetMode(0u, WDGIF_FAST_MODE));
    WdgIf_SetTriggerCondition(0u, 250u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgIf_SetMode(1u, WDGIF_SLOW_MODE));
    WdgIf_SetTriggerCondition(1u, 120u);
    TEST_ASSERT_EQUAL_UINT8(WDGIF_SLOW_MODE, obs.mock_dev1_mode);
    TEST_ASSERT_EQUAL_UINT16(120u, obs.mock_dev1_timeout);

    TEST_ASSERT_EQUAL_UINT(1u, obs.mock_dev1_triggers);
    WdgIf_SetTriggerCondition(1u, 0u);
    TEST_ASSERT_EQUAL_UINT16(0u, obs.mock_dev1_timeout);
    WdgIf_SetTriggerCondition(1u, UINT16_MAX);
    TEST_ASSERT_EQUAL_UINT16(UINT16_MAX, obs.mock_dev1_timeout);
    TEST_ASSERT_EQUAL_UINT(3u, obs.mock_dev1_triggers);

    /* Invalid device index reports DET. */
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgIf_SetMode(9u, WDGIF_OFF_MODE));
    TEST_ASSERT_EQUAL_UINT16(WDGIF_MODULE_ID, obs.last_module);
    TEST_ASSERT_EQUAL_UINT8(WDGIF_E_PARAM_DEVICE, obs.last_error);

    TEST_ASSERT_EQUAL_UINT8(WDGIF_SLOW_MODE, obs.mock_dev1_mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_EQUAL_UINT8(WDGIF_FAST_MODE, state.mode);
    TEST_ASSERT_EQUAL_UINT16(250u, state.remaining_timeout_ms);

    /* Virtual watchdog countdown and timeout reset latch. */
    Wdg_HostAdvanceMs(100u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_EQUAL_UINT16(150u, state.remaining_timeout_ms);
    TEST_ASSERT_EQUAL_UINT32(1u, state.trigger_count);
    TEST_ASSERT_FALSE(state.reset_triggered);
    Wdg_HostAdvanceMs(150u);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_EQUAL_UINT16(0u, state.remaining_timeout_ms);
    TEST_ASSERT_TRUE(state.reset_triggered);
}

/* Verifies: SWS_WdgM_00348, 00288, 00021, 00253, 00279, 00173, 00270 */
static void
test_wdgm_before_first_initialization(void)
{
    WdgM_ModeType               mode  = 99u;
    WdgM_LocalStatusType        local = 99u;
    WdgM_SupervisedEntityIdType first = 99u;
    Wdg_HostStateType           state = {0};
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_GetFirstExpiredSEID(&first));
    TEST_ASSERT_EQUAL_UINT(0u, obs.det_dev);
    WdgM_DeInit();
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(0x01u, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_SetMode(1u));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(0x03u, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_GetMode(&mode));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(0x0bu, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(99u, mode);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_CheckpointReached(0u, 0u));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(0x0eu, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(0x0cu, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(99u, local);
    WdgM_PerformReset();
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_UNINIT, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(0x0fu, obs.last_api);
    TEST_ASSERT_EQUAL_UINT(6u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_FALSE(state.reset_triggered);
    TEST_ASSERT_EQUAL_UINT16(500u, state.remaining_timeout_ms);
}

/* Verifies: SWS_WdgM_00020, 00254, 00257, 00258, 00344, 00347, 00278, 00284, 00172, 00286 */
static void
test_wdgm_invalid_arguments_preserve_active_mode_and_outputs(void)
{
    WdgM_ModeType         mode   = 99u;
    WdgM_LocalStatusType  local  = 99u;
    WdgM_GlobalStatusType global = 99u;
    WdgM_Init(&wdgm_cfg);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_SetMode(99u));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_PARAM_MODE, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetMode(&mode));
    TEST_ASSERT_EQUAL_UINT8(0u, mode);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_CheckpointReached(99u, 0u));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_PARAM_SEID, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_CheckpointReached(0u, 10u));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_CPID, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_GetLocalStatus(99u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_PARAM_SEID, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(99u, local);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_GetMode(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_INV_POINTER, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_GetLocalStatus(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_INV_POINTER, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_GetGlobalStatus(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_INV_POINTER, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_GetFirstExpiredSEID(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_INV_POINTER, obs.last_error);
    TEST_ASSERT_EQUAL_UINT(8u, obs.det_dev);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(WDGM_GLOBAL_STATUS_OK, global);
    WdgM_DeInit();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(WDGM_GLOBAL_STATUS_DEACTIVATED, global);
}

/* Verifies: SWS_WdgM_00403, 00404 */
static void
test_wdgm_missing_end_expires_only_after_deadline(void)
{
    WdgM_LocalStatusType  local  = 99u;
    WdgM_GlobalStatusType global = 99u;
    WdgM_Init(&wdgm_cfg);
    obs.counter_ticks = 100u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 1u));
    obs.counter_ticks = 120u;
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_OK, local);
    obs.counter_ticks = 121u;
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_EXPIRED, local);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(WDGM_GLOBAL_STATUS_EXPIRED, global);
}

static void
assert_global_status(WdgM_GlobalStatusType expected)
{
    WdgM_GlobalStatusType global = 99u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(expected, global);
}

static void
assert_feeding(uint32 expected_triggers)
{
    Wdg_HostStateType state = {0};
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&state));
    TEST_ASSERT_EQUAL_UINT32(expected_triggers, state.trigger_count);
    TEST_ASSERT_EQUAL_UINT16(100u, state.remaining_timeout_ms);
    TEST_ASSERT_FALSE(state.reset_triggered);
}

/* Verifies: SWS_WdgM_00285, 00201, 00203, 00205, 00206, 00076, 00078, 00218
 * Verifies: SWS_WdgM_00321, 00324, 00171, 00119, 00120, 00121, 00122, 00221 */
static void
test_wdgm_alive_healing_expiry_and_stop_feeding(void)
{
    WdgM_LocalStatusType        local      = 0u;
    WdgM_SupervisedEntityIdType expired_se = 99u;
    Wdg_HostStateType           wdg_state  = {0};

    WdgM_Init(&wdgm_cfg);
    assert_global_status(WDGM_GLOBAL_STATUS_OK);

    /* Healthy reference cycle (2 checkpoints across 2 MainFunction cycles). */
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 0u));
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 0u));
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_OK, local);
    assert_feeding(2u);
    assert_global_status(WDGM_GLOBAL_STATUS_OK);

    /* Missed checkpoints -> FAILED (tolerance = 1), then healed back to OK. */
    WdgM_MainFunction();
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_FAILED, local);
    assert_feeding(4u);
    assert_global_status(WDGM_GLOBAL_STATUS_FAILED);

    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 0u));
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 0u));
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_OK, local);
    assert_global_status(WDGM_GLOBAL_STATUS_OK);

    /* Two consecutive failed reference cycles -> EXPIRED, then global STOPPED after tol=2. */
    WdgM_MainFunction();
    WdgM_MainFunction();
    WdgM_MainFunction();
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_EXPIRED, local);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetFirstExpiredSEID(&expired_se));
    TEST_ASSERT_EQUAL_UINT16(0u, expired_se);
    assert_feeding(10u);
    assert_global_status(WDGM_GLOBAL_STATUS_EXPIRED);

    WdgM_MainFunction();
    assert_global_status(WDGM_GLOBAL_STATUS_EXPIRED);
    WdgM_MainFunction();
    assert_global_status(WDGM_GLOBAL_STATUS_STOPPED);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&wdg_state));
    TEST_ASSERT_TRUE(wdg_state.reset_triggered);
    WdgM_MainFunction();
    assert_global_status(WDGM_GLOBAL_STATUS_STOPPED);
}

/* Verifies: SWS_WdgM_00232, 00323 */
static void
test_wdgm_deadline_logical_and_perform_reset(void)
{
    WdgM_LocalStatusType  local     = 0u;
    WdgM_GlobalStatusType global    = 0u;
    Wdg_HostStateType     wdg_state = {0};

    WdgM_Init(&wdgm_cfg);

    /* Deadline within [5, 20] ticks succeeds; too fast (2 ticks) expires SE0. */
    obs.counter_ticks = 100u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 1u));
    obs.counter_ticks = 110u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 2u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_OK, local);

    /* Legal logical transition 10 -> 11 succeeds; illegal jump starting at 11 expires SE1. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(1u, 10u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(1u, 11u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(1u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_OK, local);

    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(1u, 11u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(1u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_EXPIRED, local);

    /* Deadline too fast expires SE0. */
    obs.counter_ticks = 200u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 1u));
    obs.counter_ticks = 202u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 2u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_EXPIRED, local);

    /* WdgM_PerformReset immediately stops feeding and latches Wdg reset. */
    WdgM_PerformReset();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(WDGM_GLOBAL_STATUS_STOPPED, global);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&wdg_state));
    TEST_ASSERT_TRUE(wdg_state.reset_triggered);
}

/* Verifies: SWS_WdgM_00135, 00179, 00207, 00319, 00208 */
static void
test_wdgm_mode_switch_and_deactivated_se(void)
{
    WdgM_ModeType        mode  = 99u;
    WdgM_LocalStatusType local = 0u;
    WdgM_Init(&wdgm_cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetMode(&mode));
    TEST_ASSERT_EQUAL_UINT8(0u, mode);

    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(1u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_OK, local);
    /* Switch to mode 1 where SE1 is deactivated. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_SetMode(1u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetMode(&mode));
    TEST_ASSERT_EQUAL_UINT8(1u, mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(1u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_DEACTIVATED, local);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_CheckpointReached(1u, 10u));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_SEDEACTIVATED, obs.last_error);
    TEST_ASSERT_EQUAL_UINT(1u, obs.det_runtime);
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(1u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_DEACTIVATED, local);
}

/* SWS_WdgM_00204, 00206. */
static void
test_max_alive_tolerance(void)
{
    static const WdgM_LocalStatusParamType local[] = {
        {0u, 255u},
        {1u, 0u  }
    };
    static WdgM_ModeConfigType mode;
    static WdgM_ConfigType     cfg;
    mode                     = wdgm_modes[0];
    mode.local_status_params = local;
    cfg                      = wdgm_cfg;
    cfg.modes                = &mode;
    cfg.mode_count           = 1u;
    WdgM_Init(&cfg);
    for (uint16 i = 0u; i < 510u; ++i)
    {
        WdgM_MainFunction();
    }
    assert_global_status(WDGM_GLOBAL_STATUS_FAILED);
    WdgM_MainFunction();
    WdgM_MainFunction();
    assert_global_status(WDGM_GLOBAL_STATUS_EXPIRED);
}

static Std_ReturnType
switch_during_start(WdgM_CounterIdType counter, WdgM_TickType *value)
{
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_SetMode(1u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_SetMode(0u));
    return mock_get_counter(counter, value);
}

static void
test_mode_change_during_start(void)
{
    static WdgM_ConfigType cfg;
    cfg                   = wdgm_cfg;
    cfg.get_counter_value = &switch_during_start;
    WdgM_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 1u));
    obs.counter_ticks = 21u;
    WdgM_MainFunction();
    assert_global_status(WDGM_GLOBAL_STATUS_OK);
}

static Std_ReturnType
switch_during_timeout(WdgM_CounterIdType counter, WdgM_TickType *value, WdgM_TickType *elapsed)
{
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_SetMode(1u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_SetMode(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 1u));
    return mock_get_elapsed(counter, value, elapsed);
}

static void
test_mode_change_during_timeout(void)
{
    static WdgM_ConfigType cfg;
    cfg                   = wdgm_cfg;
    cfg.get_elapsed_value = &switch_during_timeout;
    WdgM_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 1u));
    obs.counter_ticks = 21u;
    WdgM_MainFunction();
    assert_global_status(WDGM_GLOBAL_STATUS_OK);
}

static Std_ReturnType
restart_during_stop(WdgM_CounterIdType counter, WdgM_TickType *value, WdgM_TickType *elapsed)
{
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 1u));
    return mock_get_elapsed(counter, value, elapsed);
}

static void
test_stop_does_not_expire_restarted_deadline(void)
{
    static WdgM_ConfigType cfg;
    WdgM_LocalStatusType   local;
    cfg                   = wdgm_cfg;
    cfg.get_elapsed_value = &restart_during_stop;
    WdgM_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 1u));
    obs.counter_ticks = 21u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 2u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_OK, local);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_wdgm_before_first_initialization);
    RUN_TEST(test_invalid_config_does_not_replace_active_driver);
    RUN_TEST(test_wdgm_missing_end_expires_only_after_deadline);
    RUN_TEST(test_wdgm_invalid_arguments_preserve_active_mode_and_outputs);
    RUN_TEST(test_driver_rejects_without_reloading_and_reinitializes);
    RUN_TEST(test_off_stops_countdown_until_reenabled);
    RUN_TEST(test_wdg_and_wdgif_driver_and_routing);
    RUN_TEST(test_wdgm_alive_healing_expiry_and_stop_feeding);
    RUN_TEST(test_wdgm_deadline_logical_and_perform_reset);
    RUN_TEST(test_wdgm_mode_switch_and_deactivated_se);
    RUN_TEST(test_max_alive_tolerance);
    RUN_TEST(test_mode_change_during_start);
    RUN_TEST(test_mode_change_during_timeout);
    RUN_TEST(test_stop_does_not_expire_restarted_deadline);
    return UNITY_END();
}
