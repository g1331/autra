/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      WdgM.c
 *  @module    WdgM  (BSW / System)
 *  @brief     Watchdog Manager (WdgM) Alive, Deadline, and Logical supervision
 *             implementation. WDGM_STATE serializes supervision counters and
 *             status transitions; DET, OS counter reads, and WdgIf calls
 *             always execute outside WDGM_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "WdgM.h"
#include "WdgIf.h"
#include "Det.h"
#include "SchM_WdgM.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "WdgM.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgM.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(WDGIF_AR_RELEASE_MAJOR_VERSION) || !defined(WDGIF_AR_RELEASE_MINOR_VERSION)
#error "WdgM.c -> WdgIf.h: missing AUTOSAR release"
#elif (WDGIF_AR_RELEASE_MAJOR_VERSION != 4U) || (WDGIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgM.c -> WdgIf.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "WdgM.c -> SchM_WdgM.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgM.c -> SchM_WdgM.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define WDGM_INSTANCE_ID          0u
#define WDGM_VENDOR_ID            0u
#define WDGM_ERROR_NONE           0u
#define WDGM_INIT_ID              0x00u
#define WDGM_DEINIT_ID            0x01u
#define WDGM_GET_VERSION_INFO_ID  0x02u
#define WDGM_SET_MODE_ID          0x03u
#define WDGM_GET_MODE_ID          0x0Bu
#define WDGM_GET_LOCAL_STATUS_ID  0x0Cu
#define WDGM_GET_GLOBAL_STATUS_ID 0x0Du
#define WDGM_CHECKPOINT_ID        0x0Eu
#define WDGM_PERFORM_RESET_ID     0x0Fu
#define WDGM_GET_FIRST_EXPIRED_ID 0x10u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    WdgM_LocalStatusType local_status;        /**< Current local status of this SE slot. */
    uint8                failed_alive_cycles; /**< Consecutive failed alive reference cycles. */
    uint8                failed_alive_tol;    /**< Active mode failure tolerance for this SE. */
} WdgM_EntityStateType;

typedef struct
{
    uint16 indications; /**< Checkpoint count accumulated during current ref cycle. */
    uint16 ref_cycles;  /**< MainFunction cycles elapsed in current ref cycle. */
} WdgM_AliveStateType;

typedef struct
{
    boolean       active;     /**< TRUE between start checkpoint and stop checkpoint. */
    WdgM_TickType start_tick; /**< OS counter snapshot taken at start checkpoint. */
} WdgM_DeadlineStateType;

typedef struct
{
    boolean                     active;  /**< TRUE while logical graph execution is active. */
    WdgM_SupervisedEntityIdType last_se; /**< SE ID of the last accepted checkpoint. */
    WdgM_CheckpointIdType       last_cp; /**< Checkpoint ID of the last accepted checkpoint. */
} WdgM_LogicalStateType;

typedef struct
{
    uint8              slot;       /**< Deadline rule slot in active mode. */
    boolean            was_active; /**< Active flag captured together with start_tick. */
    boolean            is_start;   /**< TRUE if checkpoint starts this deadline rule. */
    boolean            is_stop;    /**< TRUE if checkpoint stops this deadline rule. */
    WdgM_CounterIdType counter;    /**< OS counter ID for tick query. */
    WdgM_TickType      start_tick; /**< Captured start tick when stopping. */
} WdgM_DeadlineWorkType;

typedef struct
{
    uint8          device_index; /**< WdgIf device index to dispatch. */
    WdgIf_ModeType mode;         /**< Mode to apply on WdgIf_SetMode. */
    uint16         timeout_ms;   /**< Timeout to apply on WdgIf_SetTriggerCondition. */
} WdgM_TriggerWorkType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define WDGM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "WdgM_MemMap.h"
/** Active configuration pointer; protected by WDGM_STATE, set by Init, cleared by DeInit. */
static const WdgM_ConfigType *wdgm_config WDGM_SEC_VAR_CLEARED;
/** Active mode descriptor; protected by WDGM_STATE, set by Init/SetMode, cleared by DeInit. */
static const WdgM_ModeConfigType *wdgm_active_mode WDGM_SEC_VAR_CLEARED;
/** Invalidates pending counter reads on every mode reset, including switches back to the same mode. */
static uint32 wdgm_mode_epoch WDGM_SEC_VAR_CLEARED;
/** Current global supervision status; protected by WDGM_STATE, reset by Init/DeInit. */
static WdgM_GlobalStatusType wdgm_global_status WDGM_SEC_VAR_CLEARED;
/** Count of MainFunction cycles spent in EXPIRED; protected by WDGM_STATE, reset by Init. */
static uint16 wdgm_expired_cycles WDGM_SEC_VAR_CLEARED;
/** TRUE once first expired SEID is recorded; protected by WDGM_STATE, reset by Init. */
static boolean wdgm_first_expired_valid WDGM_SEC_VAR_CLEARED;
/** Identifier of first SE that reached EXPIRED; protected by WDGM_STATE, reset by Init. */
static WdgM_SupervisedEntityIdType wdgm_first_expired_seid WDGM_SEC_VAR_CLEARED;
/** Per-SE runtime supervision state; protected by WDGM_STATE, reset by Init/DeInit. */
static WdgM_EntityStateType wdgm_se_states[WDGM_MAX_SUPERVISED_ENTITIES] WDGM_SEC_VAR_CLEARED;
/** Per-rule alive counters for active mode; protected by WDGM_STATE, reset on mode change. */
static WdgM_AliveStateType wdgm_alive_states[WDGM_MAX_ALIVE_SUPERVISIONS] WDGM_SEC_VAR_CLEARED;
/** Per-rule deadline state for active mode; protected by WDGM_STATE, reset on mode change. */
static WdgM_DeadlineStateType wdgm_deadline_states[WDGM_MAX_DEADLINES] WDGM_SEC_VAR_CLEARED;
/** Per-graph logical state for active mode; protected by WDGM_STATE, reset on mode change. */
static WdgM_LogicalStateType wdgm_logical_states[WDGM_MAX_LOGICAL_GRAPHS] WDGM_SEC_VAR_CLEARED;
#define WDGM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "WdgM_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "WdgM.c -> WdgM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgM.c -> WdgM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define WDGM_START_SEC_CODE
#include "WdgM_MemMap.h"

static WDGM_SEC_CODE void
wdgm_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != WDGM_ERROR_NONE))
    {
        (void)Det_ReportError(WDGM_MODULE_ID, WDGM_INSTANCE_ID, api_id, error_id);
    }
}

static WDGM_SEC_CODE void
wdgm_report_runtime(uint8 api_id, uint8 error_id)
{
    if (error_id != WDGM_ERROR_NONE)
    {
        (void)Det_ReportRuntimeError(WDGM_MODULE_ID, WDGM_INSTANCE_ID, api_id, error_id);
    }
}

static WDGM_SEC_CODE uint8
wdgm_find_se_slot(const WdgM_ConfigType *cfg, WdgM_SupervisedEntityIdType id)
{
    uint8 slot = WDGM_MAX_SUPERVISED_ENTITIES;
    if ((cfg != NULL_PTR) && (cfg->entities != NULL_PTR))
    {
        for (uint8 i = 0u; i < cfg->entity_count; ++i)
        {
            if (cfg->entities[i].se_id == id)
            {
                slot = i;
                break;
            }
        }
    }
    return slot;
}

static WDGM_SEC_CODE boolean
wdgm_has_checkpoint(const WdgM_SupervisedEntityConfigType *se, WdgM_CheckpointIdType cp_id)
{
    boolean found = FALSE;
    if ((se != NULL_PTR) && (se->checkpoints != NULL_PTR))
    {
        for (uint16 i = 0u; i < se->checkpoint_count; ++i)
        {
            if (se->checkpoints[i] == cp_id)
            {
                found = TRUE;
                break;
            }
        }
    }
    return found;
}

static WDGM_SEC_CODE const WdgM_ModeConfigType *
wdgm_find_mode(const WdgM_ConfigType *cfg, WdgM_ModeType mode_id)
{
    const WdgM_ModeConfigType *found = NULL_PTR;
    if ((cfg != NULL_PTR) && (cfg->modes != NULL_PTR))
    {
        for (uint8 i = 0u; i < cfg->mode_count; ++i)
        {
            if (cfg->modes[i].mode_id == mode_id)
            {
                found = &cfg->modes[i];
                break;
            }
        }
    }
    return found;
}

static WDGM_SEC_CODE boolean
wdgm_mode_valid(const WdgM_ModeConfigType *mode)
{
    boolean ok = (mode != NULL_PTR) && (mode->alive_count <= WDGM_MAX_ALIVE_SUPERVISIONS) &&
        (mode->deadline_count <= WDGM_MAX_DEADLINES) && (mode->logical_graph_count <= WDGM_MAX_LOGICAL_GRAPHS) &&
        (mode->trigger_count <= WDGM_MAX_TRIGGERS);
    if (ok && (mode->alive_count != 0u) && (mode->alive_supervisions == NULL_PTR))
    {
        ok = FALSE;
    }
    if (ok && (mode->deadline_count != 0u) && (mode->deadlines == NULL_PTR))
    {
        ok = FALSE;
    }
    if (ok && (mode->logical_graph_count != 0u) && (mode->logical_graphs == NULL_PTR))
    {
        ok = FALSE;
    }
    if (ok && (mode->trigger_count != 0u) && (mode->triggers == NULL_PTR))
    {
        ok = FALSE;
    }
    for (uint8 i = 0u; ok && (i < mode->alive_count); ++i)
    {
        if (mode->alive_supervisions[i].supervision_ref_cycle == 0u)
        {
            ok = FALSE;
        }
    }
    return ok;
}

static WDGM_SEC_CODE boolean
wdgm_valid_config(const WdgM_ConfigType *cfg)
{
    boolean ok = (cfg != NULL_PTR) && (cfg->entities != NULL_PTR) && (cfg->modes != NULL_PTR) &&
        (cfg->entity_count != 0u) && (cfg->entity_count <= WDGM_MAX_SUPERVISED_ENTITIES) && (cfg->mode_count != 0u);
    if (ok && (wdgm_find_mode(cfg, cfg->initial_mode) == NULL_PTR))
    {
        ok = FALSE;
    }
    for (uint8 i = 0u; ok && (i < cfg->mode_count); ++i)
    {
        if (!wdgm_mode_valid(&cfg->modes[i]))
        {
            ok = FALSE;
        }
    }
    return ok;
}

static WDGM_SEC_CODE void
wdgm_mark_se_expired(uint8 se_slot, WdgM_SupervisedEntityIdType se_id)
{
    wdgm_se_states[se_slot].local_status = WDGM_LOCAL_STATUS_EXPIRED;
    if (wdgm_first_expired_valid == FALSE)
    {
        wdgm_first_expired_valid = TRUE;
        wdgm_first_expired_seid  = se_id;
    }
}

static WDGM_SEC_CODE void
wdgm_reset_mode_trackers(void)
{
    ++wdgm_mode_epoch;
    for (uint8 i = 0u; i < WDGM_MAX_ALIVE_SUPERVISIONS; ++i)
    {
        wdgm_alive_states[i].indications = 0u;
        wdgm_alive_states[i].ref_cycles  = 0u;
    }
    for (uint8 i = 0u; i < WDGM_MAX_DEADLINES; ++i)
    {
        wdgm_deadline_states[i].active     = FALSE;
        wdgm_deadline_states[i].start_tick = 0u;
    }
    for (uint8 i = 0u; i < WDGM_MAX_LOGICAL_GRAPHS; ++i)
    {
        wdgm_logical_states[i].active  = FALSE;
        wdgm_logical_states[i].last_se = 0u;
        wdgm_logical_states[i].last_cp = 0u;
    }
}

static WDGM_SEC_CODE void
wdgm_apply_mode_entities(const WdgM_ConfigType *cfg, const WdgM_ModeConfigType *mode)
{
    for (uint8 i = 0u; i < cfg->entity_count; ++i)
    {
        boolean active = FALSE;
        uint8   tol    = 0u;
        if (mode->local_status_params != NULL_PTR)
        {
            for (uint8 j = 0u; j < mode->local_status_param_count; ++j)
            {
                if (mode->local_status_params[j].se_id == cfg->entities[i].se_id)
                {
                    active = TRUE;
                    tol    = mode->local_status_params[j].failed_alive_ref_cycle_tol;
                    break;
                }
            }
        }
        wdgm_se_states[i].failed_alive_tol    = tol;
        wdgm_se_states[i].failed_alive_cycles = 0u;
        if (active == FALSE)
        {
            wdgm_se_states[i].local_status = WDGM_LOCAL_STATUS_DEACTIVATED;
        }
        else if (wdgm_se_states[i].local_status != WDGM_LOCAL_STATUS_EXPIRED)
        {
            wdgm_se_states[i].local_status = WDGM_LOCAL_STATUS_OK;
        }
        else
        {
            /* SWS_WdgM: EXPIRED local status is sticky across mode switches. */
        }
    }
}

static WDGM_SEC_CODE boolean
wdgm_mode_has_off_trigger(const WdgM_ModeConfigType *mode)
{
    boolean has_off = FALSE;
    for (uint8 i = 0u; i < mode->trigger_count; ++i)
    {
        if (mode->triggers[i].wdg_mode == WDGIF_OFF_MODE)
        {
            has_off = TRUE;
            break;
        }
    }
    return has_off;
}

static WDGM_SEC_CODE void
wdgm_eval_logical_checkpoint(
    const WdgM_ModeConfigType  *mode,
    uint8                       se_slot,
    WdgM_SupervisedEntityIdType se_id,
    WdgM_CheckpointIdType       cp_id)
{
    for (uint8 g = 0u; g < mode->logical_graph_count; ++g)
    {
        const WdgM_LogicalGraphConfigType *graph = &mode->logical_graphs[g];
        const WdgM_LogicalNodeConfigType  *node  = NULL_PTR;
        if (graph->nodes != NULL_PTR)
        {
            for (uint16 n = 0u; n < graph->node_count; ++n)
            {
                if ((graph->nodes[n].se_id == se_id) && (graph->nodes[n].checkpoint_id == cp_id))
                {
                    node = &graph->nodes[n];
                    break;
                }
            }
        }
        if (node == NULL_PTR)
        {
            continue;
        }
        if (wdgm_logical_states[g].active == FALSE)
        {
            if (node->is_initial == TRUE)
            {
                wdgm_logical_states[g].last_se = se_id;
                wdgm_logical_states[g].last_cp = cp_id;
                wdgm_logical_states[g].active  = (node->is_final == TRUE) ? FALSE : TRUE;
            }
            else
            {
                wdgm_mark_se_expired(se_slot, se_id);
            }
        }
        else
        {
            boolean legal = FALSE;
            if (graph->transitions != NULL_PTR)
            {
                for (uint16 t = 0u; t < graph->transition_count; ++t)
                {
                    const WdgM_LogicalTransitionConfigType *tr = &graph->transitions[t];
                    if ((tr->src_se_id == wdgm_logical_states[g].last_se) &&
                        (tr->src_cp_id == wdgm_logical_states[g].last_cp) && (tr->dst_se_id == se_id) &&
                        (tr->dst_cp_id == cp_id))
                    {
                        legal = TRUE;
                        break;
                    }
                }
            }
            if (legal == TRUE)
            {
                wdgm_logical_states[g].last_se = se_id;
                wdgm_logical_states[g].last_cp = cp_id;
                if (node->is_final == TRUE)
                {
                    wdgm_logical_states[g].active = FALSE;
                }
            }
            else
            {
                wdgm_mark_se_expired(se_slot, se_id);
            }
        }
    }
}

static WDGM_SEC_CODE void
wdgm_eval_alive_rules(const WdgM_ConfigType *cfg, const WdgM_ModeConfigType *mode)
{
    for (uint8 i = 0u; i < mode->alive_count; ++i)
    {
        const WdgM_AliveSupervisionConfigType *rule = &mode->alive_supervisions[i];
        const uint8                            slot = wdgm_find_se_slot(cfg, rule->se_id);
        if ((slot >= WDGM_MAX_SUPERVISED_ENTITIES) ||
            (wdgm_se_states[slot].local_status == WDGM_LOCAL_STATUS_DEACTIVATED) ||
            (wdgm_se_states[slot].local_status == WDGM_LOCAL_STATUS_EXPIRED))
        {
            continue;
        }
        ++wdgm_alive_states[i].ref_cycles;
        if (wdgm_alive_states[i].ref_cycles < rule->supervision_ref_cycle)
        {
            continue;
        }
        const uint32 count    = (uint32)wdgm_alive_states[i].indications;
        const uint32 expected = (uint32)rule->expected_indications;
        const uint32 lower    = (expected > (uint32)rule->min_margin) ? (expected - (uint32)rule->min_margin) : 0u;
        const uint32 upper    = expected + (uint32)rule->max_margin;
        wdgm_alive_states[i].indications = 0u;
        wdgm_alive_states[i].ref_cycles  = 0u;
        if ((count < lower) || (count > upper))
        {
            if (wdgm_se_states[slot].local_status == WDGM_LOCAL_STATUS_OK)
            {
                if (wdgm_se_states[slot].failed_alive_tol == 0u)
                {
                    wdgm_mark_se_expired(slot, rule->se_id);
                }
                else
                {
                    wdgm_se_states[slot].failed_alive_cycles = 1u;
                    wdgm_se_states[slot].local_status        = WDGM_LOCAL_STATUS_FAILED;
                }
            }
            else if (wdgm_se_states[slot].failed_alive_cycles >= wdgm_se_states[slot].failed_alive_tol)
            {
                wdgm_mark_se_expired(slot, rule->se_id);
            }
            else
            {
                ++wdgm_se_states[slot].failed_alive_cycles;
            }
        }
        else if (wdgm_se_states[slot].local_status == WDGM_LOCAL_STATUS_FAILED)
        {
            if (wdgm_se_states[slot].failed_alive_cycles > 0u)
            {
                --wdgm_se_states[slot].failed_alive_cycles;
            }
            if (wdgm_se_states[slot].failed_alive_cycles == 0u)
            {
                wdgm_se_states[slot].local_status = WDGM_LOCAL_STATUS_OK;
            }
        }
        else
        {
            /* Entity remains WDGM_LOCAL_STATUS_OK. */
        }
    }
}

static WDGM_SEC_CODE void
wdgm_update_global_status(const WdgM_ConfigType *cfg, const WdgM_ModeConfigType *mode)
{
    if (wdgm_global_status != WDGM_GLOBAL_STATUS_STOPPED)
    {
        boolean any_expired = FALSE;
        boolean any_failed  = FALSE;
        for (uint8 i = 0u; i < cfg->entity_count; ++i)
        {
            if (wdgm_se_states[i].local_status == WDGM_LOCAL_STATUS_EXPIRED)
            {
                any_expired = TRUE;
            }
            else if (wdgm_se_states[i].local_status == WDGM_LOCAL_STATUS_FAILED)
            {
                any_failed = TRUE;
            }
            else
            {
                /* OK or DEACTIVATED does not elevate global fault state. */
            }
        }
        if (any_expired == TRUE)
        {
            if ((cfg->immediate_reset == TRUE) || (mode->expired_supervision_cycle_tol == 0u))
            {
                wdgm_global_status = WDGM_GLOBAL_STATUS_STOPPED;
            }
            else if (wdgm_global_status != WDGM_GLOBAL_STATUS_EXPIRED)
            {
                wdgm_global_status  = WDGM_GLOBAL_STATUS_EXPIRED;
                wdgm_expired_cycles = 0u;
            }
            else
            {
                ++wdgm_expired_cycles;
                if (wdgm_expired_cycles >= mode->expired_supervision_cycle_tol)
                {
                    wdgm_global_status = WDGM_GLOBAL_STATUS_STOPPED;
                }
            }
        }
        else if (any_failed == TRUE)
        {
            wdgm_global_status = WDGM_GLOBAL_STATUS_FAILED;
        }
        else
        {
            wdgm_global_status = WDGM_GLOBAL_STATUS_OK;
        }
    }
}

static WDGM_SEC_CODE Std_ReturnType
wdgm_switch_watchdogs(const WdgM_TriggerWorkType *work, uint8 count)
{
    Std_ReturnType status = E_OK;
    for (uint8 i = 0u; i < count; ++i)
    {
        if (WdgIf_SetMode(work[i].device_index, work[i].mode) != E_OK)
        {
            status = E_NOT_OK;
        }
    }
    return status;
}

static WDGM_SEC_CODE void
wdgm_trigger_watchdogs(const WdgM_TriggerWorkType *work, uint8 count, boolean stopped)
{
    for (uint8 i = 0u; i < count; ++i)
    {
        if (stopped == TRUE)
        {
            WdgIf_SetTriggerCondition(work[i].device_index, 0u);
        }
        else if (work[i].mode != WDGIF_OFF_MODE)
        {
            WdgIf_SetTriggerCondition(work[i].device_index, work[i].timeout_ms);
        }
        else
        {
            /* Trigger entry is in OFF mode; skip periodic refresh. */
        }
    }
}

/* WDGM_STATE is held. An OS query may have overlapped a mode change or a new start. */
static WDGM_SEC_CODE boolean
wdgm_deadline_current(const WdgM_DeadlineWorkType *work, uint32 epoch)
{
    return (epoch == wdgm_mode_epoch) && (wdgm_active_mode != NULL_PTR) &&
        (work->slot < wdgm_active_mode->deadline_count) &&
        (wdgm_deadline_states[work->slot].active == work->was_active) &&
        (wdgm_deadline_states[work->slot].start_tick == work->start_tick);
}

static WDGM_SEC_CODE void
wdgm_check_deadline_timeouts(void)
{
    WdgM_DeadlineWorkType      checks[WDGM_MAX_DEADLINES];
    uint8                      check_count = 0u;
    WdgM_GetElapsedValueFnType get_elapsed = NULL_PTR;
    SchM_Enter_WdgM_WDGM_STATE();
    const uint32 epoch = wdgm_mode_epoch;
    if ((wdgm_config != NULL_PTR) && (wdgm_active_mode != NULL_PTR) && (wdgm_config->enable_timeout_detection == TRUE))
    {
        get_elapsed = wdgm_config->get_elapsed_value;
        for (uint8 i = 0u; i < wdgm_active_mode->deadline_count; ++i)
        {
            if (wdgm_deadline_states[i].active == TRUE)
            {
                checks[check_count].was_active = TRUE;
                checks[check_count].slot       = i;
                checks[check_count].counter    = wdgm_active_mode->deadlines[i].os_counter_id;
                checks[check_count].start_tick = wdgm_deadline_states[i].start_tick;
                ++check_count;
            }
        }
    }
    SchM_Exit_WdgM_WDGM_STATE();
    if (get_elapsed != NULL_PTR)
    {
        for (uint8 i = 0u; i < check_count; ++i)
        {
            WdgM_TickType base    = checks[i].start_tick;
            WdgM_TickType elapsed = 0u;
            if (get_elapsed(checks[i].counter, &base, &elapsed) == E_OK)
            {
                SchM_Enter_WdgM_WDGM_STATE();
                if (wdgm_deadline_current(&checks[i], epoch) &&
                    (elapsed > wdgm_active_mode->deadlines[checks[i].slot].max_ticks))
                {
                    const WdgM_SupervisedEntityIdType se_id   = wdgm_active_mode->deadlines[checks[i].slot].se_id;
                    const uint8                       se_slot = wdgm_find_se_slot(wdgm_config, se_id);
                    if (se_slot < WDGM_MAX_SUPERVISED_ENTITIES)
                    {
                        wdgm_mark_se_expired(se_slot, se_id);
                    }
                }
                SchM_Exit_WdgM_WDGM_STATE();
            }
        }
    }
}

static WDGM_SEC_CODE void
wdgm_process_deadlines(
    const WdgM_DeadlineWorkType *dl_work,
    uint8                        dl_count,
    uint32                       epoch,
    uint8                        se_slot,
    WdgM_SupervisedEntityIdType  se_id)
{
    WdgM_GetCounterValueFnType get_counter = NULL_PTR;
    WdgM_GetElapsedValueFnType get_elapsed = NULL_PTR;
    SchM_Enter_WdgM_WDGM_STATE();
    if ((wdgm_config != NULL_PTR) && (epoch == wdgm_mode_epoch))
    {
        get_counter = wdgm_config->get_counter_value;
        get_elapsed = wdgm_config->get_elapsed_value;
    }
    SchM_Exit_WdgM_WDGM_STATE();
    for (uint8 i = 0u; i < dl_count; ++i)
    {
        WdgM_TickType now      = 0u;
        WdgM_TickType elapsed  = 0u;
        WdgM_TickType base     = dl_work[i].start_tick;
        const boolean stop_ok  = ((dl_work[i].is_stop == TRUE) && (get_elapsed != NULL_PTR))
            ? (get_elapsed(dl_work[i].counter, &base, &elapsed) == E_OK)
            : FALSE;
        const boolean start_ok = ((dl_work[i].is_start == TRUE) && (get_counter != NULL_PTR))
            ? (get_counter(dl_work[i].counter, &now) == E_OK)
            : FALSE;
        SchM_Enter_WdgM_WDGM_STATE();
        if (wdgm_deadline_current(&dl_work[i], epoch))
        {
            const WdgM_DeadlineSupervisionConfigType *rule = &wdgm_active_mode->deadlines[dl_work[i].slot];
            if ((dl_work[i].is_stop == TRUE) && (wdgm_deadline_states[dl_work[i].slot].active))
            {
                wdgm_deadline_states[dl_work[i].slot].active = FALSE;
                if ((!stop_ok) || (elapsed < rule->min_ticks) || (elapsed > rule->max_ticks))
                {
                    wdgm_mark_se_expired(se_slot, se_id);
                }
            }
            if ((dl_work[i].is_start == TRUE) && (start_ok == TRUE))
            {
                wdgm_deadline_states[dl_work[i].slot].active     = TRUE;
                wdgm_deadline_states[dl_work[i].slot].start_tick = now;
            }
        }
        SchM_Exit_WdgM_WDGM_STATE();
    }
}

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

WDGM_SEC_CODE void
WdgM_Init(const WdgM_ConfigType *ConfigPtr)
{
    uint8                      det_error   = WDGM_ERROR_NONE;
    uint8                      rt_error    = WDGM_ERROR_NONE;
    boolean                    det_enabled = (ConfigPtr != NULL_PTR) ? ConfigPtr->dev_error_detect : TRUE;
    WdgM_TriggerWorkType       work[WDGM_MAX_TRIGGERS];
    uint8                      work_count = 0u;
    const WdgM_ModeConfigType *init_mode  = NULL_PTR;
    SchM_Enter_WdgM_WDGM_STATE();
    if (wdgm_config != NULL_PTR)
    {
        det_enabled = wdgm_config->dev_error_detect;
        det_error   = WDGM_E_NO_DEINIT;
    }
    else if (!wdgm_valid_config(ConfigPtr))
    {
        det_error = WDGM_E_INIT_FAILED;
    }
    else
    {
        init_mode = wdgm_find_mode(ConfigPtr, ConfigPtr->initial_mode);
        if ((ConfigPtr->off_mode_enabled == FALSE) && (wdgm_mode_has_off_trigger(init_mode)))
        {
            rt_error = WDGM_E_DISABLE_NOT_ALLOWED;
        }
        else
        {
            for (uint8 i = 0u; i < init_mode->trigger_count; ++i)
            {
                work[i].device_index = init_mode->triggers[i].wdg_device_index;
                work[i].mode         = init_mode->triggers[i].wdg_mode;
                work[i].timeout_ms   = init_mode->triggers[i].trigger_condition_ms;
            }
            work_count               = init_mode->trigger_count;
            wdgm_config              = ConfigPtr;
            wdgm_active_mode         = init_mode;
            wdgm_global_status       = WDGM_GLOBAL_STATUS_OK;
            wdgm_expired_cycles      = 0u;
            wdgm_first_expired_valid = FALSE;
            wdgm_first_expired_seid  = 0u;
            for (uint8 i = 0u; i < WDGM_MAX_SUPERVISED_ENTITIES; ++i)
            {
                wdgm_se_states[i].local_status        = WDGM_LOCAL_STATUS_DEACTIVATED;
                wdgm_se_states[i].failed_alive_cycles = 0u;
                wdgm_se_states[i].failed_alive_tol    = 0u;
            }
            wdgm_reset_mode_trackers();
            wdgm_apply_mode_entities(ConfigPtr, init_mode);
        }
    }
    SchM_Exit_WdgM_WDGM_STATE();
    if ((det_error == WDGM_ERROR_NONE) && (rt_error == WDGM_ERROR_NONE))
    {
        if (wdgm_switch_watchdogs(work, work_count) != E_OK)
        {
            SchM_Enter_WdgM_WDGM_STATE();
            wdgm_global_status = WDGM_GLOBAL_STATUS_STOPPED;
            SchM_Exit_WdgM_WDGM_STATE();
            rt_error = WDGM_E_SET_MODE;
        }
    }
    wdgm_report_det(det_enabled, WDGM_INIT_ID, det_error);
    wdgm_report_runtime(WDGM_INIT_ID, rt_error);
}

WDGM_SEC_CODE void
WdgM_DeInit(void)
{
    uint8                det_error   = WDGM_ERROR_NONE;
    boolean              det_enabled = TRUE;
    WdgM_TriggerWorkType work[WDGM_MAX_TRIGGERS];
    uint8                work_count   = 0u;
    boolean              disable_wdgs = FALSE;
    SchM_Enter_WdgM_WDGM_STATE();
    if ((wdgm_config == NULL_PTR) || (wdgm_active_mode == NULL_PTR))
    {
        det_error = WDGM_E_UNINIT;
    }
    else
    {
        det_enabled  = wdgm_config->dev_error_detect;
        disable_wdgs = wdgm_config->off_mode_enabled;
        work_count   = wdgm_active_mode->trigger_count;
        for (uint8 i = 0u; i < work_count; ++i)
        {
            work[i].device_index = wdgm_active_mode->triggers[i].wdg_device_index;
            work[i].mode         = WDGIF_OFF_MODE;
            work[i].timeout_ms   = 0u;
        }
        wdgm_config         = NULL_PTR;
        wdgm_active_mode    = NULL_PTR;
        wdgm_global_status  = WDGM_GLOBAL_STATUS_DEACTIVATED;
        wdgm_expired_cycles = 0u;
        for (uint8 i = 0u; i < WDGM_MAX_SUPERVISED_ENTITIES; ++i)
        {
            wdgm_se_states[i].local_status        = WDGM_LOCAL_STATUS_DEACTIVATED;
            wdgm_se_states[i].failed_alive_cycles = 0u;
        }
        wdgm_reset_mode_trackers();
    }
    SchM_Exit_WdgM_WDGM_STATE();
    if ((det_error == WDGM_ERROR_NONE) && (disable_wdgs == TRUE))
    {
        if (wdgm_switch_watchdogs(work, work_count) != E_OK)
        {
            wdgm_report_runtime(WDGM_DEINIT_ID, WDGM_E_SET_MODE);
        }
    }
    wdgm_report_det(det_enabled, WDGM_DEINIT_ID, det_error);
}

WDGM_SEC_CODE void
WdgM_GetVersionInfo(Std_VersionInfoType *VersionInfo)
{
    if (VersionInfo == NULL_PTR)
    {
        boolean det_enabled = TRUE;
        SchM_Enter_WdgM_WDGM_STATE();
        if (wdgm_config != NULL_PTR)
        {
            det_enabled = wdgm_config->dev_error_detect;
        }
        SchM_Exit_WdgM_WDGM_STATE();
        wdgm_report_det(det_enabled, WDGM_GET_VERSION_INFO_ID, WDGM_E_PARAM_POINTER);
    }
    else
    {
        VersionInfo->vendorID         = WDGM_VENDOR_ID;
        VersionInfo->moduleID         = WDGM_MODULE_ID;
        VersionInfo->sw_major_version = WDGM_SW_MAJOR_VERSION;
        VersionInfo->sw_minor_version = WDGM_SW_MINOR_VERSION;
        VersionInfo->sw_patch_version = WDGM_SW_PATCH_VERSION;
    }
}

WDGM_SEC_CODE Std_ReturnType
WdgM_SetMode(WdgM_ModeType Mode)
{
    Std_ReturnType       status      = E_NOT_OK;
    uint8                det_error   = WDGM_ERROR_NONE;
    uint8                rt_error    = WDGM_ERROR_NONE;
    boolean              det_enabled = TRUE;
    WdgM_TriggerWorkType work[WDGM_MAX_TRIGGERS];
    uint8                work_count = 0u;
    SchM_Enter_WdgM_WDGM_STATE();
    if (wdgm_config == NULL_PTR)
    {
        det_error = WDGM_E_UNINIT;
    }
    else
    {
        const WdgM_ModeConfigType *target = wdgm_find_mode(wdgm_config, Mode);
        det_enabled                       = wdgm_config->dev_error_detect;
        if (target == NULL_PTR)
        {
            det_error = WDGM_E_PARAM_MODE;
        }
        else if ((wdgm_config->off_mode_enabled == FALSE) && (wdgm_mode_has_off_trigger(target)))
        {
            rt_error = WDGM_E_DISABLE_NOT_ALLOWED;
        }
        else if (wdgm_global_status != WDGM_GLOBAL_STATUS_STOPPED)
        {
            work_count = target->trigger_count;
            for (uint8 i = 0u; i < work_count; ++i)
            {
                work[i].device_index = target->triggers[i].wdg_device_index;
                work[i].mode         = target->triggers[i].wdg_mode;
                work[i].timeout_ms   = target->triggers[i].trigger_condition_ms;
            }
            wdgm_active_mode = target;
            wdgm_reset_mode_trackers();
            wdgm_apply_mode_entities(wdgm_config, target);
            status = E_OK;
        }
        else
        {
            /* Global status is STOPPED; mode transitions are rejected. */
        }
    }
    SchM_Exit_WdgM_WDGM_STATE();
    if (status == E_OK)
    {
        if (wdgm_switch_watchdogs(work, work_count) != E_OK)
        {
            SchM_Enter_WdgM_WDGM_STATE();
            wdgm_global_status = WDGM_GLOBAL_STATUS_STOPPED;
            SchM_Exit_WdgM_WDGM_STATE();
            rt_error = WDGM_E_SET_MODE;
            status   = E_NOT_OK;
        }
    }
    wdgm_report_det(det_enabled, WDGM_SET_MODE_ID, det_error);
    wdgm_report_runtime(WDGM_SET_MODE_ID, rt_error);
    return status;
}

WDGM_SEC_CODE Std_ReturnType
WdgM_GetMode(WdgM_ModeType *Mode)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = WDGM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_WdgM_WDGM_STATE();
    if ((wdgm_config == NULL_PTR) || (wdgm_active_mode == NULL_PTR))
    {
        det_error = WDGM_E_UNINIT;
    }
    else
    {
        det_enabled = wdgm_config->dev_error_detect;
        if (Mode == NULL_PTR)
        {
            det_error = WDGM_E_INV_POINTER;
        }
        else
        {
            *Mode  = wdgm_active_mode->mode_id;
            status = E_OK;
        }
    }
    SchM_Exit_WdgM_WDGM_STATE();
    wdgm_report_det(det_enabled, WDGM_GET_MODE_ID, det_error);
    return status;
}

WDGM_SEC_CODE Std_ReturnType
WdgM_CheckpointReached(WdgM_SupervisedEntityIdType SEID, WdgM_CheckpointIdType CheckpointID)
{
    Std_ReturnType        status      = E_NOT_OK;
    uint8                 det_error   = WDGM_ERROR_NONE;
    uint8                 rt_error    = WDGM_ERROR_NONE;
    boolean               det_enabled = TRUE;
    WdgM_DeadlineWorkType dl_work[WDGM_MAX_DEADLINES];
    uint8                 dl_count = 0u;
    uint8                 se_slot  = WDGM_MAX_SUPERVISED_ENTITIES;
    SchM_Enter_WdgM_WDGM_STATE();
    const uint32 epoch = wdgm_mode_epoch;
    if ((wdgm_config == NULL_PTR) || (wdgm_active_mode == NULL_PTR))
    {
        det_error = WDGM_E_UNINIT;
    }
    else
    {
        det_enabled = wdgm_config->dev_error_detect;
        se_slot     = wdgm_find_se_slot(wdgm_config, SEID);
        if (se_slot >= WDGM_MAX_SUPERVISED_ENTITIES)
        {
            det_error = WDGM_E_PARAM_SEID;
        }
        else if (!wdgm_has_checkpoint(&wdgm_config->entities[se_slot], CheckpointID))
        {
            det_error = WDGM_E_CPID;
        }
        else if (wdgm_se_states[se_slot].local_status == WDGM_LOCAL_STATUS_DEACTIVATED)
        {
            rt_error = WDGM_E_SEDEACTIVATED;
        }
        else
        {
            for (uint8 i = 0u; i < wdgm_active_mode->alive_count; ++i)
            {
                const WdgM_AliveSupervisionConfigType *rule = &wdgm_active_mode->alive_supervisions[i];
                if ((rule->se_id == SEID) && (rule->checkpoint_id == CheckpointID) &&
                    (wdgm_alive_states[i].indications < UINT16_MAX))
                {
                    ++wdgm_alive_states[i].indications;
                }
            }
            for (uint8 i = 0u; i < wdgm_active_mode->deadline_count; ++i)
            {
                const WdgM_DeadlineSupervisionConfigType *rule = &wdgm_active_mode->deadlines[i];
                if ((rule->se_id == SEID) &&
                    ((rule->start_cp_id == CheckpointID) || (rule->stop_cp_id == CheckpointID)))
                {
                    dl_work[dl_count].was_active = wdgm_deadline_states[i].active;
                    dl_work[dl_count].slot       = i;
                    dl_work[dl_count].is_start   = (rule->start_cp_id == CheckpointID);
                    dl_work[dl_count].is_stop    = (rule->stop_cp_id == CheckpointID);
                    dl_work[dl_count].counter    = rule->os_counter_id;
                    dl_work[dl_count].start_tick = wdgm_deadline_states[i].start_tick;
                    ++dl_count;
                }
            }
            wdgm_eval_logical_checkpoint(wdgm_active_mode, se_slot, SEID, CheckpointID);
            status = E_OK;
        }
    }
    SchM_Exit_WdgM_WDGM_STATE();
    if (status == E_OK)
    {
        wdgm_process_deadlines(dl_work, dl_count, epoch, se_slot, SEID);
    }
    wdgm_report_det(det_enabled, WDGM_CHECKPOINT_ID, det_error);
    wdgm_report_runtime(WDGM_CHECKPOINT_ID, rt_error);
    return status;
}

WDGM_SEC_CODE Std_ReturnType
WdgM_GetLocalStatus(WdgM_SupervisedEntityIdType SEID, WdgM_LocalStatusType *Status)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = WDGM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_WdgM_WDGM_STATE();
    if (wdgm_config == NULL_PTR)
    {
        det_error = WDGM_E_UNINIT;
    }
    else
    {
        const uint8 slot = wdgm_find_se_slot(wdgm_config, SEID);
        det_enabled      = wdgm_config->dev_error_detect;
        if (Status == NULL_PTR)
        {
            det_error = WDGM_E_INV_POINTER;
        }
        else if (slot >= WDGM_MAX_SUPERVISED_ENTITIES)
        {
            det_error = WDGM_E_PARAM_SEID;
        }
        else
        {
            *Status = wdgm_se_states[slot].local_status;
            status  = E_OK;
        }
    }
    SchM_Exit_WdgM_WDGM_STATE();
    wdgm_report_det(det_enabled, WDGM_GET_LOCAL_STATUS_ID, det_error);
    return status;
}

WDGM_SEC_CODE Std_ReturnType
WdgM_GetGlobalStatus(WdgM_GlobalStatusType *Status)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = WDGM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_WdgM_WDGM_STATE();
    if (wdgm_config != NULL_PTR)
    {
        det_enabled = wdgm_config->dev_error_detect;
    }
    if (Status == NULL_PTR)
    {
        det_error = WDGM_E_INV_POINTER;
    }
    else
    {
        *Status = (wdgm_config == NULL_PTR) ? WDGM_GLOBAL_STATUS_DEACTIVATED : wdgm_global_status;
        status  = E_OK;
    }
    SchM_Exit_WdgM_WDGM_STATE();
    wdgm_report_det(det_enabled, WDGM_GET_GLOBAL_STATUS_ID, det_error);
    return status;
}

WDGM_SEC_CODE void
WdgM_PerformReset(void)
{
    uint8                det_error   = WDGM_ERROR_NONE;
    boolean              det_enabled = TRUE;
    WdgM_TriggerWorkType work[WDGM_MAX_TRIGGERS];
    uint8                work_count = 0u;
    SchM_Enter_WdgM_WDGM_STATE();
    if ((wdgm_config == NULL_PTR) || (wdgm_active_mode == NULL_PTR))
    {
        det_error = WDGM_E_UNINIT;
    }
    else
    {
        det_enabled        = wdgm_config->dev_error_detect;
        wdgm_global_status = WDGM_GLOBAL_STATUS_STOPPED;
        work_count         = wdgm_active_mode->trigger_count;
        for (uint8 i = 0u; i < work_count; ++i)
        {
            work[i].device_index = wdgm_active_mode->triggers[i].wdg_device_index;
            work[i].mode         = wdgm_active_mode->triggers[i].wdg_mode;
            work[i].timeout_ms   = 0u;
        }
    }
    SchM_Exit_WdgM_WDGM_STATE();
    if (det_error == WDGM_ERROR_NONE)
    {
        wdgm_trigger_watchdogs(work, work_count, TRUE);
    }
    wdgm_report_det(det_enabled, WDGM_PERFORM_RESET_ID, det_error);
}

WDGM_SEC_CODE Std_ReturnType
WdgM_GetFirstExpiredSEID(WdgM_SupervisedEntityIdType *SEID)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = WDGM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_WdgM_WDGM_STATE();
    if (wdgm_config != NULL_PTR)
    {
        det_enabled = wdgm_config->dev_error_detect;
    }
    if (SEID == NULL_PTR)
    {
        det_error = WDGM_E_INV_POINTER;
    }
    else if (wdgm_first_expired_valid == TRUE)
    {
        *SEID  = wdgm_first_expired_seid;
        status = E_OK;
    }
    else
    {
        /* No supervised entity has expired yet. */
    }
    SchM_Exit_WdgM_WDGM_STATE();
    wdgm_report_det(det_enabled, WDGM_GET_FIRST_EXPIRED_ID, det_error);
    return status;
}

WDGM_SEC_CODE void
WdgM_MainFunction(void)
{
    WdgM_TriggerWorkType work[WDGM_MAX_TRIGGERS];
    uint8                work_count  = 0u;
    boolean              stopped     = FALSE;
    boolean              initialized = FALSE;
    wdgm_check_deadline_timeouts();
    SchM_Enter_WdgM_WDGM_STATE();
    if ((wdgm_config != NULL_PTR) && (wdgm_active_mode != NULL_PTR))
    {
        initialized = TRUE;
        wdgm_eval_alive_rules(wdgm_config, wdgm_active_mode);
        wdgm_update_global_status(wdgm_config, wdgm_active_mode);
        stopped    = (wdgm_global_status == WDGM_GLOBAL_STATUS_STOPPED);
        work_count = wdgm_active_mode->trigger_count;
        for (uint8 i = 0u; i < work_count; ++i)
        {
            work[i].device_index = wdgm_active_mode->triggers[i].wdg_device_index;
            work[i].mode         = wdgm_active_mode->triggers[i].wdg_mode;
            work[i].timeout_ms   = wdgm_active_mode->triggers[i].trigger_condition_ms;
        }
    }
    SchM_Exit_WdgM_WDGM_STATE();
    if (initialized == TRUE)
    {
        wdgm_trigger_watchdogs(work, work_count, stopped);
    }
}

#define WDGM_STOP_SEC_CODE
#include "WdgM_MemMap.h"
