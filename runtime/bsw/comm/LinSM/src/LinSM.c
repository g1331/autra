/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinSM.c
 *  @module    LinSM  (BSW / Communication)
 *  @brief     LIN State Manager (LinSM) state machine and confirmation timeout
 *             handler.
 *  @details   LINSM_STATE serializes channel mode, pending transition, and
 *             timer state; all LinIf, ComM, BswM, and DET calls execute
 *             strictly outside LINSM_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LinSM_Cbk.h"
#include "LinSM_Cfg.h"
#include "Det.h"
#include "SchM_LinSM.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LINSM_AR_RELEASE_MAJOR_VERSION) || !defined(LINSM_AR_RELEASE_MINOR_VERSION)
#error "LinSM.c -> LinSM_Cfg.h: missing AUTOSAR release"
#elif (LINSM_AR_RELEASE_MAJOR_VERSION != 4U) || (LINSM_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM.c -> LinSM_Cfg.h: incompatible AUTOSAR release"
#endif
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "LinSM.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "LinSM.c -> SchM_LinSM.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM.c -> SchM_LinSM.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define LINSM_INSTANCE_ID           0u
#define LINSM_VENDOR_ID             0u
#define LINSM_ERROR_NONE            0xFFu /**< LINSM_E_UNINIT uses zero. */
#define LINSM_INIT_ID               0x01u
#define LINSM_GET_VERSION_INFO_ID   0x02u
#define LINSM_SCHEDULE_REQUEST_ID   0x10u
#define LINSM_GET_CURRENT_MODE_ID   0x11u
#define LINSM_REQUEST_COM_MODE_ID   0x12u
#define LINSM_SCHEDULE_CONFIRM_ID   0x20u
#define LINSM_WAKEUP_CONFIRM_ID     0x21u
#define LINSM_GOTO_SLEEP_CONFIRM_ID 0x22u
#define LINSM_MAIN_FUNCTION_ID      0x30u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef enum
{
    LINSM_PENDING_NONE     = 0u, /**< No confirmation pending. */
    LINSM_PENDING_WAKEUP   = 1u, /**< Awaiting LinSM_WakeupConfirmation. */
    LINSM_PENDING_SLEEP    = 2u, /**< Awaiting LinSM_GotoSleepConfirmation. */
    LINSM_PENDING_SCHEDULE = 3u  /**< Awaiting LinSM_ScheduleRequestConfirmation. */
} LinSM_PendingKindType;

typedef struct
{
    LinSM_ModeType        mode;              /**< Current LINSM_NO_COM or LINSM_FULL_COM state. */
    LinIf_SchHandleType   active_schedule;   /**< Confirmed active schedule handle. */
    LinIf_SchHandleType   pending_schedule;  /**< Requested schedule awaiting confirmation. */
    LinSM_PendingKindType pending;           /**< Active pending LinIf request kind. */
    uint32                timer_ticks;       /**< Remaining ticks until confirmation timeout. */
    uint8                 retries_remaining; /**< Remaining retries before reporting timeout. */
} LinSM_ChannelStateType;

typedef struct
{
    LinSM_PendingKindType retry_kind;     /**< Request to re-issue on timeout retry. */
    LinIf_SchHandleType   retry_schedule; /**< Schedule handle when retrying schedule request. */
    boolean               timed_out;      /**< TRUE when retries exhausted and timeout hit. */
    boolean               enter_no_com;   /**< TRUE when sleep timeout forces NO_COM settle. */
    NetworkHandleType     network;        /**< Target LIN network handle. */
} LinSM_TimeoutActionType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define LINSM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "LinSM_MemMap.h"
/** Active LinSM configuration pointer; protected by LINSM_STATE, set by LinSM_Init. */
static const LinSM_ConfigType *linsm_config LINSM_SEC_VAR_CLEARED;
/** Per-channel LinSM runtime state; protected by LINSM_STATE, reset by LinSM_Init. */
static LinSM_ChannelStateType linsm_states[LINSM_MAX_CHANNELS] LINSM_SEC_VAR_CLEARED;
#define LINSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "LinSM_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinSM.c -> LinSM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM.c -> LinSM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define LINSM_START_SEC_CODE
#include "LinSM_MemMap.h"

static LINSM_SEC_CODE void
linsm_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != LINSM_ERROR_NONE))
    {
        (void)Det_ReportError(LINSM_MODULE_ID, LINSM_INSTANCE_ID, api_id, error_id);
    }
}

static LINSM_SEC_CODE boolean
linsm_valid_config(const LinSM_ConfigType *cfg)
{
    boolean ok = (cfg != NULL_PTR) && (cfg->channels != NULL_PTR) && (cfg->channel_count != 0u) &&
        (cfg->channel_count <= LINSM_MAX_CHANNELS);
    for (uint8 i = 0u; ok && (i < cfg->channel_count); ++i)
    {
        const NetworkHandleType net = cfg->channels[i].network;
        for (uint8 j = 0u; ok && (j < i); ++j)
        {
            if (cfg->channels[j].network == net)
            {
                ok = FALSE;
            }
        }
    }
    return ok;
}

static LINSM_SEC_CODE uint8
linsm_find_slot(const LinSM_ConfigType *cfg, NetworkHandleType network)
{
    uint8 slot = LINSM_MAX_CHANNELS;
    if (cfg != NULL_PTR)
    {
        for (uint8 i = 0u; i < cfg->channel_count; ++i)
        {
            if (cfg->channels[i].network == network)
            {
                slot = i;
                break;
            }
        }
    }
    return slot;
}

static LINSM_SEC_CODE void
linsm_notify_mode(
    LinSM_ComMModeIndicationType  comm_cb,
    LinSM_BswMStateIndicationType bswm_cb,
    NetworkHandleType             network,
    LinSM_ModeType                linsm_mode)
{
    const ComM_ModeType comm_mode = (linsm_mode == LINSM_FULL_COM) ? COMM_FULL_COMMUNICATION : COMM_NO_COMMUNICATION;
    if (comm_cb != NULL_PTR)
    {
        comm_cb(network, comm_mode);
    }
    if (bswm_cb != NULL_PTR)
    {
        bswm_cb(network, linsm_mode);
    }
}

static LINSM_SEC_CODE void
linsm_tick_channel_locked(uint8 slot, LinSM_TimeoutActionType *action)
{
    const LinSM_ChannelConfigType *ch = &linsm_config->channels[slot];
    LinSM_ChannelStateType        *st = &linsm_states[slot];
    action->retry_kind                = LINSM_PENDING_NONE;
    action->retry_schedule            = LINIF_NULL_SCHEDULE;
    action->timed_out                 = FALSE;
    action->enter_no_com              = FALSE;
    action->network                   = ch->network;
    if ((st->pending != LINSM_PENDING_NONE) && (st->timer_ticks > 0u))
    {
        --st->timer_ticks;
        if (st->timer_ticks == 0u)
        {
            if (st->retries_remaining > 0u)
            {
                --st->retries_remaining;
                st->timer_ticks        = ch->confirmation_timeout;
                action->retry_kind     = st->pending;
                action->retry_schedule = st->pending_schedule;
            }
            else
            {
                action->timed_out = TRUE;
                if (st->pending == LINSM_PENDING_SLEEP)
                {
                    st->mode             = LINSM_NO_COM;
                    st->active_schedule  = LINIF_NULL_SCHEDULE;
                    action->enter_no_com = TRUE;
                }
                st->pending = LINSM_PENDING_NONE;
            }
        }
    }
}

#define LINSM_STOP_SEC_CODE
#include "LinSM_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define LINSM_START_SEC_CODE
#include "LinSM_MemMap.h"

LINSM_SEC_CODE void
LinSM_Init(const LinSM_ConfigType *ConfigPtr)
{
    boolean det_enabled = (LINSM_DEV_ERROR_DETECT == STD_ON);
    uint8   det_error   = LINSM_ERROR_NONE;

    if (linsm_valid_config(ConfigPtr) == FALSE)
    {
        if (ConfigPtr != NULL_PTR)
        {
            det_enabled = ConfigPtr->dev_error_detect;
        }
        det_error = LINSM_E_INIT_FAILED;
    }
    else
    {
        SchM_Enter_LinSM_LINSM_STATE();
        linsm_config = ConfigPtr;
        for (uint8 i = 0u; i < LINSM_MAX_CHANNELS; ++i)
        {
            linsm_states[i].mode              = LINSM_NO_COM;
            linsm_states[i].active_schedule   = LINIF_NULL_SCHEDULE;
            linsm_states[i].pending_schedule  = LINIF_NULL_SCHEDULE;
            linsm_states[i].pending           = LINSM_PENDING_NONE;
            linsm_states[i].timer_ticks       = 0u;
            linsm_states[i].retries_remaining = 0u;
        }
        SchM_Exit_LinSM_LINSM_STATE();
    }
    linsm_report_det(det_enabled, LINSM_INIT_ID, det_error);
}

LINSM_SEC_CODE void
LinSM_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    if (versioninfo == NULL_PTR)
    {
        boolean det_enabled = (LINSM_DEV_ERROR_DETECT == STD_ON);
        SchM_Enter_LinSM_LINSM_STATE();
        if (linsm_config != NULL_PTR)
        {
            det_enabled = linsm_config->dev_error_detect;
        }
        SchM_Exit_LinSM_LINSM_STATE();
        linsm_report_det(det_enabled, LINSM_GET_VERSION_INFO_ID, LINSM_E_PARAM_POINTER);
    }
    else
    {
        versioninfo->vendorID         = LINSM_VENDOR_ID;
        versioninfo->moduleID         = LINSM_MODULE_ID;
        versioninfo->sw_major_version = LINSM_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = LINSM_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = LINSM_SW_PATCH_VERSION;
    }
}

LINSM_SEC_CODE void
LinSM_MainFunction(void)
{
    LinSM_TimeoutActionType          actions[LINSM_MAX_CHANNELS];
    uint8                            count         = 0u;
    LinSM_ComMModeIndicationType     comm_cb       = NULL_PTR;
    LinSM_BswMStateIndicationType    bswm_state_cb = NULL_PTR;
    LinSM_BswMScheduleIndicationType bswm_sched_cb = NULL_PTR;

    SchM_Enter_LinSM_LINSM_STATE();
    if (linsm_config != NULL_PTR)
    {
        count         = linsm_config->channel_count;
        comm_cb       = linsm_config->comm_mode_indication;
        bswm_state_cb = linsm_config->bswm_state_ind;
        bswm_sched_cb = linsm_config->bswm_sched_ind;
        for (uint8 i = 0u; i < count; ++i)
        {
            linsm_tick_channel_locked(i, &actions[i]);
        }
    }
    SchM_Exit_LinSM_LINSM_STATE();

    for (uint8 i = 0u; i < count; ++i)
    {
        if (actions[i].retry_kind == LINSM_PENDING_WAKEUP)
        {
            (void)LinIf_Wakeup(actions[i].network);
        }
        else if (actions[i].retry_kind == LINSM_PENDING_SLEEP)
        {
            (void)LinIf_GotoSleep(actions[i].network);
        }
        else if (actions[i].retry_kind == LINSM_PENDING_SCHEDULE)
        {
            (void)LinIf_ScheduleRequest(actions[i].network, actions[i].retry_schedule);
        }
        else if (actions[i].timed_out == TRUE)
        {
            (void)Det_ReportRuntimeError(
                LINSM_MODULE_ID,
                LINSM_INSTANCE_ID,
                LINSM_MAIN_FUNCTION_ID,
                LINSM_E_CONFIRMATION_TIMEOUT);
            if (actions[i].enter_no_com == TRUE)
            {
                linsm_notify_mode(comm_cb, bswm_state_cb, actions[i].network, LINSM_NO_COM);
                if (bswm_sched_cb != NULL_PTR)
                {
                    bswm_sched_cb(actions[i].network, LINIF_NULL_SCHEDULE);
                }
            }
        }
        else
        {
            /* No timeout action required on this channel. */
        }
    }
}

LINSM_SEC_CODE Std_ReturnType
LinSM_RequestComMode(NetworkHandleType network, ComM_ModeType mode)
{
    Std_ReturnType        status      = E_NOT_OK;
    boolean               det_enabled = (LINSM_DEV_ERROR_DETECT == STD_ON);
    uint8                 det_error   = LINSM_ERROR_NONE;
    LinSM_PendingKindType issue       = LINSM_PENDING_NONE;
    uint8                 slot        = LINSM_MAX_CHANNELS;

    SchM_Enter_LinSM_LINSM_STATE();
    if (linsm_config == NULL_PTR)
    {
        det_error = LINSM_E_UNINIT;
    }
    else
    {
        det_enabled = linsm_config->dev_error_detect;
        slot        = linsm_find_slot(linsm_config, network);
        if (slot >= LINSM_MAX_CHANNELS)
        {
            det_error = LINSM_E_NONEXISTENT_NETWORK;
        }
        else if (mode == COMM_SILENT_COMMUNICATION)
        {
            status = E_OK;
        }
        else if (mode == COMM_FULL_COMMUNICATION)
        {
            if ((linsm_states[slot].mode == LINSM_FULL_COM) && (linsm_states[slot].pending != LINSM_PENDING_SLEEP))
            {
                status = E_OK;
            }
            else
            {
                linsm_states[slot].pending           = LINSM_PENDING_WAKEUP;
                linsm_states[slot].timer_ticks       = linsm_config->channels[slot].confirmation_timeout;
                linsm_states[slot].retries_remaining = linsm_config->repetition_max;
                issue                                = LINSM_PENDING_WAKEUP;
                status                               = E_OK;
            }
        }
        else if (mode == COMM_NO_COMMUNICATION)
        {
            if ((linsm_states[slot].mode == LINSM_NO_COM) && (linsm_states[slot].pending != LINSM_PENDING_WAKEUP))
            {
                status = E_OK;
            }
            else
            {
                linsm_states[slot].pending           = LINSM_PENDING_SLEEP;
                linsm_states[slot].timer_ticks       = linsm_config->channels[slot].confirmation_timeout;
                linsm_states[slot].retries_remaining = linsm_config->repetition_max;
                issue                                = LINSM_PENDING_SLEEP;
                status                               = E_OK;
            }
        }
        else
        {
            det_error = LINSM_E_PARAMETER;
        }
    }
    SchM_Exit_LinSM_LINSM_STATE();

    if (issue == LINSM_PENDING_WAKEUP)
    {
        status = LinIf_Wakeup(network);
    }
    else if (issue == LINSM_PENDING_SLEEP)
    {
        status = LinIf_GotoSleep(network);
    }
    else
    {
        /* No lower LinIf request needed. */
    }
    if ((issue != LINSM_PENDING_NONE) && (status != E_OK) && (slot < LINSM_MAX_CHANNELS))
    {
        SchM_Enter_LinSM_LINSM_STATE();
        linsm_states[slot].pending     = LINSM_PENDING_NONE;
        linsm_states[slot].timer_ticks = 0u;
        SchM_Exit_LinSM_LINSM_STATE();
    }
    linsm_report_det(det_enabled, LINSM_REQUEST_COM_MODE_ID, det_error);
    return status;
}

LINSM_SEC_CODE Std_ReturnType
LinSM_GetCurrentComMode(NetworkHandleType network, ComM_ModeType *mode)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = (LINSM_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error   = LINSM_ERROR_NONE;

    SchM_Enter_LinSM_LINSM_STATE();
    if (linsm_config == NULL_PTR)
    {
        if (mode != NULL_PTR)
        {
            *mode = COMM_NO_COMMUNICATION;
        }
        det_error = LINSM_E_UNINIT;
    }
    else
    {
        det_enabled      = linsm_config->dev_error_detect;
        const uint8 slot = linsm_find_slot(linsm_config, network);
        if (slot >= LINSM_MAX_CHANNELS)
        {
            det_error = LINSM_E_NONEXISTENT_NETWORK;
        }
        else if (mode == NULL_PTR)
        {
            det_error = LINSM_E_PARAM_POINTER;
        }
        else
        {
            *mode  = (linsm_states[slot].mode == LINSM_FULL_COM) ? COMM_FULL_COMMUNICATION : COMM_NO_COMMUNICATION;
            status = E_OK;
        }
    }
    SchM_Exit_LinSM_LINSM_STATE();

    linsm_report_det(det_enabled, LINSM_GET_CURRENT_MODE_ID, det_error);
    return status;
}

LINSM_SEC_CODE Std_ReturnType
LinSM_ScheduleRequest(NetworkHandleType network, LinIf_SchHandleType schedule)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = (LINSM_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error   = LINSM_ERROR_NONE;
    boolean        issue       = FALSE;
    uint8          slot        = LINSM_MAX_CHANNELS;

    SchM_Enter_LinSM_LINSM_STATE();
    if (linsm_config == NULL_PTR)
    {
        det_error = LINSM_E_UNINIT;
    }
    else
    {
        det_enabled = linsm_config->dev_error_detect;
        slot        = linsm_find_slot(linsm_config, network);
        if (slot >= LINSM_MAX_CHANNELS)
        {
            det_error = LINSM_E_NONEXISTENT_NETWORK;
        }
        else if (
            (linsm_states[slot].mode != LINSM_FULL_COM) || (schedule > linsm_config->channels[slot].max_schedule_index))
        {
            det_error = LINSM_E_PARAMETER;
        }
        else if (
            (linsm_states[slot].pending != LINSM_PENDING_NONE) &&
            ((linsm_states[slot].pending != LINSM_PENDING_SCHEDULE) ||
             (linsm_config->overwrite_pending_schedule == FALSE)))
        {
            status = E_NOT_OK;
        }
        else
        {
            linsm_states[slot].pending           = LINSM_PENDING_SCHEDULE;
            linsm_states[slot].pending_schedule  = schedule;
            linsm_states[slot].timer_ticks       = linsm_config->channels[slot].confirmation_timeout;
            linsm_states[slot].retries_remaining = linsm_config->repetition_max;
            issue                                = TRUE;
        }
    }
    SchM_Exit_LinSM_LINSM_STATE();

    if (issue == TRUE)
    {
        status = LinIf_ScheduleRequest(network, schedule);
        if ((status != E_OK) && (slot < LINSM_MAX_CHANNELS))
        {
            SchM_Enter_LinSM_LINSM_STATE();
            linsm_states[slot].pending     = LINSM_PENDING_NONE;
            linsm_states[slot].timer_ticks = 0u;
            SchM_Exit_LinSM_LINSM_STATE();
        }
    }
    linsm_report_det(det_enabled, LINSM_SCHEDULE_REQUEST_ID, det_error);
    return status;
}

LINSM_SEC_CODE void
LinSM_WakeupConfirmation(NetworkHandleType network, boolean success)
{
    boolean                       det_enabled = (LINSM_DEV_ERROR_DETECT == STD_ON);
    uint8                         det_error   = LINSM_ERROR_NONE;
    boolean                       notify      = FALSE;
    LinSM_ComMModeIndicationType  comm_cb     = NULL_PTR;
    LinSM_BswMStateIndicationType bswm_cb     = NULL_PTR;

    SchM_Enter_LinSM_LINSM_STATE();
    if (linsm_config == NULL_PTR)
    {
        det_error = LINSM_E_UNINIT;
    }
    else
    {
        det_enabled      = linsm_config->dev_error_detect;
        const uint8 slot = linsm_find_slot(linsm_config, network);
        if (slot >= LINSM_MAX_CHANNELS)
        {
            det_error = LINSM_E_NONEXISTENT_NETWORK;
        }
        else if (linsm_states[slot].pending == LINSM_PENDING_SLEEP)
        {
            /* A newer request superseded this confirmation. */
        }
        else
        {
            linsm_states[slot].pending     = LINSM_PENDING_NONE;
            linsm_states[slot].timer_ticks = 0u;
            if (success == TRUE)
            {
                linsm_states[slot].mode = LINSM_FULL_COM;
                comm_cb                 = linsm_config->comm_mode_indication;
                bswm_cb                 = linsm_config->bswm_state_ind;
                notify                  = TRUE;
            }
        }
    }
    SchM_Exit_LinSM_LINSM_STATE();

    if (notify == TRUE)
    {
        linsm_notify_mode(comm_cb, bswm_cb, network, LINSM_FULL_COM);
    }
    linsm_report_det(det_enabled, LINSM_WAKEUP_CONFIRM_ID, det_error);
}

LINSM_SEC_CODE void
LinSM_GotoSleepConfirmation(NetworkHandleType network, boolean success)
{
    boolean                          det_enabled = (LINSM_DEV_ERROR_DETECT == STD_ON);
    uint8                            det_error   = LINSM_ERROR_NONE;
    boolean                          notify      = FALSE;
    LinSM_ComMModeIndicationType     comm_cb     = NULL_PTR;
    LinSM_BswMStateIndicationType    bswm_cb     = NULL_PTR;
    LinSM_BswMScheduleIndicationType sched_cb    = NULL_PTR;

    (void)success;
    SchM_Enter_LinSM_LINSM_STATE();
    if (linsm_config == NULL_PTR)
    {
        det_error = LINSM_E_UNINIT;
    }
    else
    {
        det_enabled      = linsm_config->dev_error_detect;
        const uint8 slot = linsm_find_slot(linsm_config, network);
        if (slot >= LINSM_MAX_CHANNELS)
        {
            det_error = LINSM_E_NONEXISTENT_NETWORK;
        }
        else if (linsm_states[slot].pending == LINSM_PENDING_WAKEUP)
        {
            /* A newer request superseded this confirmation. */
        }
        else
        {
            linsm_states[slot].pending         = LINSM_PENDING_NONE;
            linsm_states[slot].timer_ticks     = 0u;
            linsm_states[slot].mode            = LINSM_NO_COM;
            linsm_states[slot].active_schedule = LINIF_NULL_SCHEDULE;
            comm_cb                            = linsm_config->comm_mode_indication;
            bswm_cb                            = linsm_config->bswm_state_ind;
            sched_cb                           = linsm_config->bswm_sched_ind;
            notify                             = TRUE;
        }
    }
    SchM_Exit_LinSM_LINSM_STATE();

    if (notify == TRUE)
    {
        linsm_notify_mode(comm_cb, bswm_cb, network, LINSM_NO_COM);
        if (sched_cb != NULL_PTR)
        {
            sched_cb(network, LINIF_NULL_SCHEDULE);
        }
    }
    linsm_report_det(det_enabled, LINSM_GOTO_SLEEP_CONFIRM_ID, det_error);
}

LINSM_SEC_CODE void
LinSM_ScheduleRequestConfirmation(NetworkHandleType network, LinIf_SchHandleType ScheduleTableIdx)
{
    boolean                          det_enabled = (LINSM_DEV_ERROR_DETECT == STD_ON);
    uint8                            det_error   = LINSM_ERROR_NONE;
    boolean                          notify      = FALSE;
    LinSM_BswMScheduleIndicationType sched_cb    = NULL_PTR;

    SchM_Enter_LinSM_LINSM_STATE();
    if (linsm_config == NULL_PTR)
    {
        det_error = LINSM_E_UNINIT;
    }
    else
    {
        det_enabled      = linsm_config->dev_error_detect;
        const uint8 slot = linsm_find_slot(linsm_config, network);
        if (slot >= LINSM_MAX_CHANNELS)
        {
            det_error = LINSM_E_NONEXISTENT_NETWORK;
        }
        else
        {
            if (linsm_states[slot].pending == LINSM_PENDING_SCHEDULE)
            {
                linsm_states[slot].pending     = LINSM_PENDING_NONE;
                linsm_states[slot].timer_ticks = 0u;
            }
            linsm_states[slot].active_schedule = ScheduleTableIdx;
            sched_cb                           = linsm_config->bswm_sched_ind;
            notify                             = TRUE;
        }
    }
    SchM_Exit_LinSM_LINSM_STATE();

    if ((notify == TRUE) && (sched_cb != NULL_PTR))
    {
        sched_cb(network, ScheduleTableIdx);
    }
    linsm_report_det(det_enabled, LINSM_SCHEDULE_CONFIRM_ID, det_error);
}

LINSM_SEC_CODE Std_ReturnType
LinSM_GetChannelState(NetworkHandleType network, LinSM_ChannelDiagStateType *state)
{
    Std_ReturnType status = E_NOT_OK;
    if (state != NULL_PTR)
    {
        SchM_Enter_LinSM_LINSM_STATE();
        if (linsm_config != NULL_PTR)
        {
            const uint8 slot = linsm_find_slot(linsm_config, network);
            if (slot < LINSM_MAX_CHANNELS)
            {
                const LinSM_ChannelStateType *st = &linsm_states[slot];
                state->mode                      = st->mode;
                state->active_schedule           = st->active_schedule;
                state->pending_schedule          = st->pending_schedule;
                state->schedule_pending          = (st->pending == LINSM_PENDING_SCHEDULE) ? TRUE : FALSE;
                state->wakeup_pending            = (st->pending == LINSM_PENDING_WAKEUP) ? TRUE : FALSE;
                state->sleep_pending             = (st->pending == LINSM_PENDING_SLEEP) ? TRUE : FALSE;
                status                           = E_OK;
            }
        }
        SchM_Exit_LinSM_LINSM_STATE();
    }
    return status;
}

#define LINSM_STOP_SEC_CODE
#include "LinSM_MemMap.h"
