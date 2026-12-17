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

static struct {
    WdgM_TickType counter_ticks;
    unsigned det_dev;
    unsigned det_runtime;
    uint16 last_module;
    uint8 last_api;
    uint8 last_error;
    boolean wdgm_held;
    boolean wdg_held;
    WdgIf_ModeType mock_dev1_mode;
    uint16 mock_dev1_timeout;
    unsigned mock_dev1_triggers;
} obs;

static Std_ReturnType mock_dev1_set_mode(WdgIf_ModeType mode)
{
    obs.mock_dev1_mode = mode;
    return E_OK;
}

static void mock_dev1_trigger(uint16 timeout)
{
    obs.mock_dev1_timeout = timeout;
    ++obs.mock_dev1_triggers;
}

static const WdgIf_DeviceType wdgif_devices[] = {
    {0u, &Wdg_SetMode, &Wdg_SetTriggerCondition},
    {1u, &mock_dev1_set_mode, &mock_dev1_trigger},
};

#define WDGIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "WdgIf_MemMap.h"
const WDGIF_CONFIG_DATA_PREBUILD_UNSPECIFIED WdgIf_ConfigType WdgIf_Config = {
    wdgif_devices,
    2u,
    TRUE,
};
#define WDGIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "WdgIf_MemMap.h"

static Std_ReturnType mock_get_counter(WdgM_CounterIdType counter_id, WdgM_TickType *value)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    (void)counter_id;
    *value = obs.counter_ticks;
    return E_OK;
}

static Std_ReturnType mock_get_elapsed(
    WdgM_CounterIdType counter_id,
    WdgM_TickType *value,
    WdgM_TickType *elapsed)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    (void)counter_id;
    *elapsed = obs.counter_ticks - *value;
    *value = obs.counter_ticks;
    return E_OK;
}

void SchM_Enter_WdgM_WDGM_STATE(void)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    TEST_ASSERT_FALSE(obs.wdg_held);
    obs.wdgm_held = TRUE;
}

void SchM_Exit_WdgM_WDGM_STATE(void)
{
    TEST_ASSERT_TRUE(obs.wdgm_held);
    obs.wdgm_held = FALSE;
}

void SchM_Enter_Wdg_WDG_STATE(void)
{
    TEST_ASSERT_FALSE(obs.wdg_held);
    TEST_ASSERT_FALSE(obs.wdgm_held);
    obs.wdg_held = TRUE;
}

void SchM_Exit_Wdg_WDG_STATE(void)
{
    TEST_ASSERT_TRUE(obs.wdg_held);
    obs.wdg_held = FALSE;
}

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    TEST_ASSERT_FALSE(obs.wdg_held);
    (void)InstanceId;
    ++obs.det_dev;
    obs.last_module = ModuleId;
    obs.last_api = ApiId;
    obs.last_error = ErrorId;
    return E_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.wdgm_held);
    TEST_ASSERT_FALSE(obs.wdg_held);
    (void)InstanceId;
    ++obs.det_runtime;
    obs.last_module = ModuleId;
    obs.last_api = ApiId;
    obs.last_error = ErrorId;
    return E_OK;
}

static const Wdg_ConfigType wdg_cfg = {
    .default_mode = WDGIF_SLOW_MODE,
    .initial_timeout_ms = 500u,
    .max_timeout_ms = 2000u,
    .disable_allowed = TRUE,
    .dev_error_detect = TRUE,
};

static const WdgM_CheckpointIdType se0_cps[] = {0u, 1u, 2u};
static const WdgM_CheckpointIdType se1_cps[] = {10u, 11u};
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
    {1u, 10u, TRUE, FALSE},
    {1u, 11u, FALSE, TRUE},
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
    {0u,
     2u,
     mode0_local,
     2u,
     mode0_alive,
     1u,
     mode0_deadlines,
     1u,
     mode0_graphs,
     1u,
     mode0_triggers,
     1u},
    {1u, 0u, mode1_local, 1u, NULL_PTR, 0u, NULL_PTR, 0u, NULL_PTR, 0u, mode1_triggers, 1u},
};
static const WdgM_ConfigType wdgm_cfg = {
    .initial_mode = 0u,
    .entities = wdgm_entities,
    .entity_count = 2u,
    .modes = wdgm_modes,
    .mode_count = 2u,
    .dev_error_detect = TRUE,
    .off_mode_enabled = TRUE,
    .enable_timeout_detection = TRUE,
    .immediate_reset = FALSE,
    .get_counter_value = &mock_get_counter,
    .get_elapsed_value = &mock_get_elapsed,
};

void setUp(void)
{
    (void)memset(&obs, 0, sizeof(obs));
    Wdg_Init(&wdg_cfg);
}

void tearDown(void)
{
    WdgM_GlobalStatusType gstatus = WDGM_GLOBAL_STATUS_DEACTIVATED;
    (void)WdgM_GetGlobalStatus(&gstatus);
    if (gstatus != WDGM_GLOBAL_STATUS_DEACTIVATED) {
        WdgM_DeInit();
    }
    TEST_ASSERT_FALSE(obs.wdgm_held);
    TEST_ASSERT_FALSE(obs.wdg_held);
}

static void test_wdg_and_wdgif_driver_and_routing(void)
{
    Std_VersionInfoType ver = {0};
    Wdg_HostStateType state = {0};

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

    /* Invalid device index reports DET. */
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgIf_SetMode(9u, WDGIF_FAST_MODE));
    TEST_ASSERT_EQUAL_UINT16(WDGIF_MODULE_ID, obs.last_module);
    TEST_ASSERT_EQUAL_UINT8(WDGIF_E_PARAM_DEVICE, obs.last_error);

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

static void test_wdgm_alive_healing_expiry_and_stop_feeding(void)
{
    WdgM_LocalStatusType local = 0u;
    WdgM_GlobalStatusType global = 0u;
    WdgM_SupervisedEntityIdType expired_se = 99u;
    Wdg_HostStateType wdg_state = {0};

    WdgM_Init(&wdgm_cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(WDGM_GLOBAL_STATUS_OK, global);

    /* Healthy reference cycle (2 checkpoints across 2 MainFunction cycles). */
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 0u));
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 0u));
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_OK, local);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&wdg_state));
    TEST_ASSERT_EQUAL_UINT32(2u, wdg_state.trigger_count);
    TEST_ASSERT_FALSE(wdg_state.reset_triggered);

    /* Missed checkpoints -> FAILED (tolerance = 1), then healed back to OK. */
    WdgM_MainFunction();
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_FAILED, local);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(WDGM_GLOBAL_STATUS_FAILED, global);

    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 0u));
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_CheckpointReached(0u, 0u));
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_OK, local);

    /* Two consecutive failed reference cycles -> EXPIRED, then global STOPPED after tol=2. */
    WdgM_MainFunction();
    WdgM_MainFunction();
    WdgM_MainFunction();
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(0u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_EXPIRED, local);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetFirstExpiredSEID(&expired_se));
    TEST_ASSERT_EQUAL_UINT16(0u, expired_se);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(WDGM_GLOBAL_STATUS_EXPIRED, global);

    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(WDGM_GLOBAL_STATUS_EXPIRED, global);
    WdgM_MainFunction();
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetGlobalStatus(&global));
    TEST_ASSERT_EQUAL_UINT8(WDGM_GLOBAL_STATUS_STOPPED, global);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Wdg_HostGetState(&wdg_state));
    TEST_ASSERT_TRUE(wdg_state.reset_triggered);
}

static void test_wdgm_deadline_logical_and_perform_reset(void)
{
    WdgM_LocalStatusType local = 0u;
    WdgM_GlobalStatusType global = 0u;
    Wdg_HostStateType wdg_state = {0};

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

static void test_wdgm_mode_switch_and_deactivated_se(void)
{
    WdgM_ModeType mode = 99u;
    WdgM_LocalStatusType local = 0u;
    WdgM_Init(&wdgm_cfg);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetMode(&mode));
    TEST_ASSERT_EQUAL_UINT8(0u, mode);

    /* Switch to mode 1 where SE1 is deactivated. */
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_SetMode(1u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetMode(&mode));
    TEST_ASSERT_EQUAL_UINT8(1u, mode);
    TEST_ASSERT_EQUAL_UINT8(E_OK, WdgM_GetLocalStatus(1u, &local));
    TEST_ASSERT_EQUAL_UINT8(WDGM_LOCAL_STATUS_DEACTIVATED, local);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, WdgM_CheckpointReached(1u, 10u));
    TEST_ASSERT_EQUAL_UINT8(WDGM_E_SEDEACTIVATED, obs.last_error);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_wdg_and_wdgif_driver_and_routing);
    RUN_TEST(test_wdgm_alive_healing_expiry_and_stop_feeding);
    RUN_TEST(test_wdgm_deadline_logical_and_perform_reset);
    RUN_TEST(test_wdgm_mode_switch_and_deactivated_se);
    return UNITY_END();
}
