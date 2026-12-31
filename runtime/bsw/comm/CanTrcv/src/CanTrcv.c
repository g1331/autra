/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanTrcv.c
 *  @module    CanTrcv  (BSW / Communication)
 *  @brief     CAN Transceiver Driver (CanTrcv) state machine and wakeup
 *             implementation.
 *  @details   CANTRCV_STATE serializes per-channel mode and wakeup latches;
 *             DET and EcuM wakeup callbacks always execute outside
 *             CANTRCV_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanTrcv_Cbk.h"
#include "Det.h"
#include "SchM_CanTrcv.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "CanTrcv.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTrcv.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "CanTrcv.c -> SchM_CanTrcv.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTrcv.c -> SchM_CanTrcv.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define CANTRCV_INSTANCE_ID         0u
#define CANTRCV_VENDOR_ID           0u
#define CANTRCV_ERROR_NONE          0u
#define CANTRCV_INIT_ID             0x00u
#define CANTRCV_SET_OP_MODE_ID      0x01u
#define CANTRCV_GET_OP_MODE_ID      0x02u
#define CANTRCV_GET_BUS_WU_ID       0x03u
#define CANTRCV_GET_VERSION_INFO_ID 0x04u
#define CANTRCV_SET_WAKEUP_MODE_ID  0x05u
#define CANTRCV_CHECK_WAKEUP_ID     0x07u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef boolean (*CanTrcv_ControlProbeType)(uint8 channel);

typedef struct
{
    CanTrcv_TrcvModeType         op_mode;        /**< Current channel mode (NORMAL/STANDBY/SLEEP). */
    CanTrcv_TrcvWakeupModeType   wakeup_mode;    /**< ENABLE or DISABLE wakeup notification state. */
    CanTrcv_TrcvWakeupReasonType wu_reason;      /**< Most recent wakeup reason for this channel. */
    boolean                      wakeup_pending; /**< TRUE while an unconsumed wakeup is latched. */
} CanTrcv_ChannelStateType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define CANTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanTrcv_MemMap.h"
/** Active driver configuration pointer; protected by CANTRCV_STATE, set by CanTrcv_Init. */
static const CanTrcv_ConfigType *cantrcv_config CANTRCV_SEC_VAR_CLEARED;
/** Per-slot transceiver runtime state; protected by CANTRCV_STATE, reset by CanTrcv_Init. */
static CanTrcv_ChannelStateType cantrcv_states[CANTRCV_MAX_CHANNELS] CANTRCV_SEC_VAR_CLEARED;
#define CANTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanTrcv_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanTrcv.c -> CanTrcv_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTrcv.c -> CanTrcv_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define CANTRCV_START_SEC_CODE
#include "CanTrcv_MemMap.h"

static CANTRCV_SEC_CODE boolean
cantrcv_valid_op_mode(CanTrcv_TrcvModeType mode)
{
    return (mode == CANTRCV_TRCVMODE_NORMAL) || (mode == CANTRCV_TRCVMODE_STANDBY) || (mode == CANTRCV_TRCVMODE_SLEEP);
}

static CANTRCV_SEC_CODE boolean
cantrcv_valid_init_state(CanTrcv_TrcvModeType mode)
{
    return (mode == CANTRCV_TRCVMODE_STANDBY) || (mode == CANTRCV_TRCVMODE_SLEEP);
}

static CANTRCV_SEC_CODE boolean
cantrcv_valid_wu_mode(CanTrcv_TrcvWakeupModeType mode)
{
    return (mode == CANTRCV_WUMODE_ENABLE) || (mode == CANTRCV_WUMODE_DISABLE) || (mode == CANTRCV_WUMODE_CLEAR);
}

static CANTRCV_SEC_CODE boolean
cantrcv_valid_config(const CanTrcv_ConfigType *config)
{
    boolean ok = (config != NULL_PTR) && (config->channels != NULL_PTR) && (config->channel_count != 0u) &&
        (config->channel_count <= CANTRCV_MAX_CHANNELS);
    for (uint8 i = 0u; ok && (i < config->channel_count); ++i)
    {
        const CanTrcv_ChannelConfigType *ch = &config->channels[i];
        if (!cantrcv_valid_init_state(ch->init_state))
        {
            ok = FALSE;
        }
        for (uint8 j = 0u; ok && (j < i); ++j)
        {
            if (config->channels[j].channel_id == ch->channel_id)
            {
                ok = FALSE;
            }
        }
    }
    return ok;
}

static CANTRCV_SEC_CODE uint8
cantrcv_find_slot(uint8 transceiver)
{
    uint8 slot = CANTRCV_MAX_CHANNELS;
    if (cantrcv_config != NULL_PTR)
    {
        for (uint8 i = 0u; i < cantrcv_config->channel_count; ++i)
        {
            if ((cantrcv_config->channels[i].channel_id == transceiver) &&
                (cantrcv_config->channels[i].channel_used == TRUE))
            {
                slot = i;
                break;
            }
        }
    }
    return slot;
}

static CANTRCV_SEC_CODE void
cantrcv_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != CANTRCV_ERROR_NONE))
    {
        (void)Det_ReportError(CANTRCV_MODULE_ID, CANTRCV_INSTANCE_ID, api_id, error_id);
    }
}

/* CANTRCV_STATE held. Validate before probing and again before committing. */
static CANTRCV_SEC_CODE uint8
CanTrcv_Prv_ModeError(uint8 slot, CanTrcv_TrcvModeType mode)
{
    uint8 error = CANTRCV_ERROR_NONE;
    if (cantrcv_config == NULL_PTR)
    {
        error = CANTRCV_E_UNINIT;
    }
    else if (slot >= CANTRCV_MAX_CHANNELS)
    {
        error = CANTRCV_E_INVALID_TRANSCEIVER;
    }
    else if (!cantrcv_valid_op_mode(mode))
    {
        error = CANTRCV_E_PARAM_TRCV_OPMODE;
    }
    else
    {
        const CanTrcv_TrcvModeType current = cantrcv_states[slot].op_mode;
        if ((current == CANTRCV_TRCVMODE_NORMAL) && (mode == CANTRCV_TRCVMODE_SLEEP))
        {
            error = CANTRCV_E_TRCV_NOT_STANDBY;
        }
        else if ((current == CANTRCV_TRCVMODE_SLEEP) && (mode == CANTRCV_TRCVMODE_STANDBY))
        {
            error = CANTRCV_E_TRCV_NOT_NORMAL;
        }
        else
        {
            /* Same mode or permitted transition. */
        }
    }
    return error;
}

static CANTRCV_SEC_CODE boolean
CanTrcv_Prv_Control(CanTrcv_ControlProbeType probe, uint8 channel, uint8 service)
{
    const boolean available = (probe == NULL_PTR) || probe(channel);
    if (!available)
    {
        (void)Det_ReportRuntimeError(CANTRCV_MODULE_ID, CANTRCV_INSTANCE_ID, service, CANTRCV_E_NO_TRCV_CONTROL);
    }
    return available;
}

/* Init is non-reentrant. Snapshot the immutable binding before invoking the link probe. */
static CANTRCV_SEC_CODE boolean
CanTrcv_Prv_Access(uint8 channel, uint8 service)
{
    SchM_Enter_CanTrcv_CANTRCV_STATE();
    const CanTrcv_ConfigType *config = cantrcv_config;
    const boolean             valid  = cantrcv_find_slot(channel) < CANTRCV_MAX_CHANNELS;
    SchM_Exit_CanTrcv_CANTRCV_STATE();
    return !valid || CanTrcv_Prv_Control(config->control_available, channel, service);
}

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

CANTRCV_SEC_CODE void
CanTrcv_Init(const CanTrcv_ConfigType *ConfigPtr)
{
    const boolean det_enabled = (ConfigPtr != NULL_PTR) ? ConfigPtr->dev_error_detect : TRUE;
    if (!cantrcv_valid_config(ConfigPtr))
    {
        cantrcv_report_det(det_enabled, CANTRCV_INIT_ID, CANTRCV_E_INIT_FAILED);
    }
    else
    {
        boolean available = TRUE;
        for (uint8 i = 0u; i < ConfigPtr->channel_count; ++i)
        {
            const CanTrcv_ChannelConfigType *channel = &ConfigPtr->channels[i];
            if (channel->channel_used &&
                !CanTrcv_Prv_Control(ConfigPtr->control_available, channel->channel_id, CANTRCV_INIT_ID))
            {
                available = FALSE;
            }
        }
        SchM_Enter_CanTrcv_CANTRCV_STATE();
        cantrcv_config = available ? ConfigPtr : NULL_PTR;
        for (uint8 i = 0u; available && (i < ConfigPtr->channel_count); ++i)
        {
            cantrcv_states[i].op_mode     = ConfigPtr->channels[i].init_state;
            cantrcv_states[i].wakeup_mode = CANTRCV_WUMODE_ENABLE;
            cantrcv_states[i].wu_reason =
                (ConfigPtr->channels[i].wakeup_by_bus_used == TRUE) ? CANTRCV_WU_RESET : CANTRCV_WU_NOT_SUPPORTED;
            cantrcv_states[i].wakeup_pending = FALSE;
        }
        SchM_Exit_CanTrcv_CANTRCV_STATE();
    }
}

CANTRCV_SEC_CODE void
CanTrcv_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    if (versioninfo == NULL_PTR)
    {
        boolean det_enabled = TRUE;
        SchM_Enter_CanTrcv_CANTRCV_STATE();
        if (cantrcv_config != NULL_PTR)
        {
            det_enabled = cantrcv_config->dev_error_detect;
        }
        SchM_Exit_CanTrcv_CANTRCV_STATE();
        cantrcv_report_det(det_enabled, CANTRCV_GET_VERSION_INFO_ID, CANTRCV_E_PARAM_POINTER);
    }
    else
    {
        versioninfo->vendorID         = CANTRCV_VENDOR_ID;
        versioninfo->moduleID         = CANTRCV_MODULE_ID;
        versioninfo->sw_major_version = CANTRCV_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = CANTRCV_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = CANTRCV_SW_PATCH_VERSION;
    }
}

CANTRCV_SEC_CODE Std_ReturnType
CanTrcv_SetOpMode(uint8 Transceiver, CanTrcv_TrcvModeType OpMode)
{
    Std_ReturnType           status = E_NOT_OK;
    CanTrcv_ControlProbeType probe  = NULL_PTR;
    SchM_Enter_CanTrcv_CANTRCV_STATE();
    uint8         error       = CanTrcv_Prv_ModeError(cantrcv_find_slot(Transceiver), OpMode);
    const boolean det_enabled = (cantrcv_config == NULL_PTR) || cantrcv_config->dev_error_detect;
    if (error == CANTRCV_ERROR_NONE)
    {
        probe = cantrcv_config->control_available;
    }
    SchM_Exit_CanTrcv_CANTRCV_STATE();

    boolean available = FALSE;
    if (error == CANTRCV_ERROR_NONE)
    {
        available = CanTrcv_Prv_Control(probe, Transceiver, CANTRCV_SET_OP_MODE_ID);
    }
    if (available)
    {
        uint8                      abstract_id = 0u;
        CanTrcv_ModeIndicationType indicate    = NULL_PTR;
        SchM_Enter_CanTrcv_CANTRCV_STATE();
        const uint8 slot = cantrcv_find_slot(Transceiver);
        error            = CanTrcv_Prv_ModeError(slot, OpMode);
        if (error == CANTRCV_ERROR_NONE)
        {
            const CanTrcv_ChannelConfigType *channel = &cantrcv_config->channels[slot];
            if ((cantrcv_states[slot].op_mode != OpMode) && (OpMode == CANTRCV_TRCVMODE_NORMAL) &&
                !cantrcv_states[slot].wakeup_pending && channel->wakeup_by_bus_used)
            {
                cantrcv_states[slot].wu_reason = CANTRCV_WU_INTERNALLY;
            }
            cantrcv_states[slot].op_mode = OpMode;
            status                       = E_OK;
            /* SWS_CanTrcv_00158, SWS_CanTrcv_00161: also confirm same-mode requests. */
            if (channel->can_if_bound)
            {
                abstract_id = channel->can_if_id;
                indicate    = cantrcv_config->mode_indication;
            }
        }
        SchM_Exit_CanTrcv_CANTRCV_STATE();
        if (indicate != NULL_PTR)
        {
            indicate(abstract_id, OpMode);
        }
    }
    cantrcv_report_det(det_enabled, CANTRCV_SET_OP_MODE_ID, error);
    return status;
}

CANTRCV_SEC_CODE Std_ReturnType
CanTrcv_GetOpMode(uint8 Transceiver, CanTrcv_TrcvModeType *OpMode)
{
    Std_ReturnType status = E_NOT_OK;
    if ((OpMode == NULL_PTR) || CanTrcv_Prv_Access(Transceiver, CANTRCV_GET_OP_MODE_ID))
    {
        uint8   det_error   = CANTRCV_ERROR_NONE;
        boolean det_enabled = TRUE;
        SchM_Enter_CanTrcv_CANTRCV_STATE();
        if (cantrcv_config == NULL_PTR)
        {
            det_error = CANTRCV_E_UNINIT;
        }
        else
        {
            const uint8 slot = cantrcv_find_slot(Transceiver);
            det_enabled      = cantrcv_config->dev_error_detect;
            if (OpMode == NULL_PTR)
            {
                det_error = CANTRCV_E_PARAM_POINTER;
            }
            else if (slot >= CANTRCV_MAX_CHANNELS)
            {
                det_error = CANTRCV_E_INVALID_TRANSCEIVER;
            }
            else
            {
                *OpMode = cantrcv_states[slot].op_mode;
                status  = E_OK;
            }
        }
        SchM_Exit_CanTrcv_CANTRCV_STATE();
        cantrcv_report_det(det_enabled, CANTRCV_GET_OP_MODE_ID, det_error);
    }
    return status;
}

CANTRCV_SEC_CODE Std_ReturnType
CanTrcv_GetBusWuReason(uint8 Transceiver, CanTrcv_TrcvWakeupReasonType *reason)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = CANTRCV_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_CanTrcv_CANTRCV_STATE();
    if (cantrcv_config == NULL_PTR)
    {
        det_error = CANTRCV_E_UNINIT;
    }
    else
    {
        const uint8 slot = cantrcv_find_slot(Transceiver);
        det_enabled      = cantrcv_config->dev_error_detect;
        if (reason == NULL_PTR)
        {
            det_error = CANTRCV_E_PARAM_POINTER;
        }
        else if (slot >= CANTRCV_MAX_CHANNELS)
        {
            det_error = CANTRCV_E_INVALID_TRANSCEIVER;
        }
        else
        {
            *reason = cantrcv_states[slot].wu_reason;
            status  = E_OK;
        }
    }
    SchM_Exit_CanTrcv_CANTRCV_STATE();
    cantrcv_report_det(det_enabled, CANTRCV_GET_BUS_WU_ID, det_error);
    return status;
}

CANTRCV_SEC_CODE Std_ReturnType
CanTrcv_SetWakeupMode(uint8 Transceiver, CanTrcv_TrcvWakeupModeType TrcvWakeupMode)
{
    Std_ReturnType                 status      = E_NOT_OK;
    uint8                          det_error   = CANTRCV_ERROR_NONE;
    boolean                        det_enabled = TRUE;
    CanTrcv_WakeupNotificationType notify      = NULL_PTR;
    uint32                         notify_mask = 0u;
    SchM_Enter_CanTrcv_CANTRCV_STATE();
    if (cantrcv_config == NULL_PTR)
    {
        det_error = CANTRCV_E_UNINIT;
    }
    else
    {
        const uint8 slot = cantrcv_find_slot(Transceiver);
        det_enabled      = cantrcv_config->dev_error_detect;
        if (slot >= CANTRCV_MAX_CHANNELS)
        {
            det_error = CANTRCV_E_INVALID_TRANSCEIVER;
        }
        else if (!cantrcv_valid_wu_mode(TrcvWakeupMode))
        {
            det_error = CANTRCV_E_PARAM_TRCV_WAKEUP_MODE;
        }
        else if (TrcvWakeupMode == CANTRCV_WUMODE_CLEAR)
        {
            cantrcv_states[slot].wakeup_pending = FALSE;
            cantrcv_states[slot].wu_reason      = (cantrcv_config->channels[slot].wakeup_by_bus_used == TRUE)
                ? CANTRCV_WU_RESET
                : CANTRCV_WU_NOT_SUPPORTED;
            status                              = E_OK;
        }
        else
        {
            cantrcv_states[slot].wakeup_mode = TrcvWakeupMode;
            if ((TrcvWakeupMode == CANTRCV_WUMODE_ENABLE) && (cantrcv_states[slot].wakeup_pending == TRUE) &&
                (cantrcv_config->channels[slot].wakeup_by_bus_used == TRUE))
            {
                notify      = cantrcv_config->channels[slot].wakeup_notification;
                notify_mask = cantrcv_config->channels[slot].wakeup_source_mask;
            }
            status = E_OK;
        }
    }
    SchM_Exit_CanTrcv_CANTRCV_STATE();
    if ((notify != NULL_PTR) && (notify_mask != 0u))
    {
        notify(notify_mask);
    }
    cantrcv_report_det(det_enabled, CANTRCV_SET_WAKEUP_MODE_ID, det_error);
    return status;
}

CANTRCV_SEC_CODE Std_ReturnType
CanTrcv_CheckWakeup(uint8 Transceiver)
{
    Std_ReturnType                 status      = E_NOT_OK;
    uint8                          det_error   = CANTRCV_ERROR_NONE;
    boolean                        det_enabled = TRUE;
    CanTrcv_WakeupNotificationType notify      = NULL_PTR;
    uint32                         notify_mask = 0u;
    SchM_Enter_CanTrcv_CANTRCV_STATE();
    if (cantrcv_config == NULL_PTR)
    {
        det_error = CANTRCV_E_UNINIT;
    }
    else
    {
        const uint8 slot = cantrcv_find_slot(Transceiver);
        det_enabled      = cantrcv_config->dev_error_detect;
        if (slot >= CANTRCV_MAX_CHANNELS)
        {
            det_error = CANTRCV_E_INVALID_TRANSCEIVER;
        }
        else if (
            (cantrcv_config->channels[slot].wakeup_by_bus_used == TRUE) &&
            (cantrcv_states[slot].wakeup_pending == TRUE))
        {
            status = E_OK;
            if (cantrcv_states[slot].wakeup_mode == CANTRCV_WUMODE_ENABLE)
            {
                notify      = cantrcv_config->channels[slot].wakeup_notification;
                notify_mask = cantrcv_config->channels[slot].wakeup_source_mask;
            }
        }
        else
        {
            /* No pending wakeup event on this transceiver channel. */
        }
    }
    SchM_Exit_CanTrcv_CANTRCV_STATE();
    if ((notify != NULL_PTR) && (notify_mask != 0u))
    {
        notify(notify_mask);
    }
    cantrcv_report_det(det_enabled, CANTRCV_CHECK_WAKEUP_ID, det_error);
    return status;
}

CANTRCV_SEC_CODE void
CanTrcv_MainFunction(void)
{
    uint8 channel_ids[CANTRCV_MAX_CHANNELS];
    uint8 count = 0u;
    SchM_Enter_CanTrcv_CANTRCV_STATE();
    if ((cantrcv_config != NULL_PTR) && (cantrcv_config->wakeup_by_polling == TRUE))
    {
        for (uint8 i = 0u; i < cantrcv_config->channel_count; ++i)
        {
            /* SWS_CanTrcv_00112: a retained reason in NORMAL is not a polling source. */
            if ((cantrcv_states[i].op_mode != CANTRCV_TRCVMODE_NORMAL) &&
                (cantrcv_config->channels[i].channel_used == TRUE) &&
                (cantrcv_config->channels[i].wakeup_by_bus_used == TRUE) && (cantrcv_states[i].wakeup_pending == TRUE))
            {
                channel_ids[count] = cantrcv_config->channels[i].channel_id;
                ++count;
            }
        }
    }
    SchM_Exit_CanTrcv_CANTRCV_STATE();
    for (uint8 i = 0u; i < count; ++i)
    {
        (void)CanTrcv_CheckWakeup(channel_ids[i]);
    }
}

CANTRCV_SEC_CODE Std_ReturnType
CanTrcv_IndicateWakeup(uint8 Transceiver, CanTrcv_TrcvWakeupReasonType Reason)
{
    Std_ReturnType                 status      = E_NOT_OK;
    CanTrcv_WakeupNotificationType notify      = NULL_PTR;
    uint32                         notify_mask = 0u;
    SchM_Enter_CanTrcv_CANTRCV_STATE();
    if (cantrcv_config != NULL_PTR)
    {
        const uint8 slot = cantrcv_find_slot(Transceiver);
        if ((slot < CANTRCV_MAX_CHANNELS) && (cantrcv_config->channels[slot].wakeup_by_bus_used == TRUE) &&
            (cantrcv_states[slot].op_mode != CANTRCV_TRCVMODE_NORMAL))
        {
            cantrcv_states[slot].wu_reason      = Reason;
            cantrcv_states[slot].wakeup_pending = TRUE;
            if ((cantrcv_config->wakeup_by_polling == FALSE) &&
                (cantrcv_states[slot].wakeup_mode == CANTRCV_WUMODE_ENABLE))
            {
                notify      = cantrcv_config->channels[slot].wakeup_notification;
                notify_mask = cantrcv_config->channels[slot].wakeup_source_mask;
            }
            status = E_OK;
        }
    }
    SchM_Exit_CanTrcv_CANTRCV_STATE();
    if ((notify != NULL_PTR) && (notify_mask != 0u))
    {
        notify(notify_mask);
    }
    return status;
}

#define CANTRCV_STOP_SEC_CODE
#include "CanTrcv_MemMap.h"
