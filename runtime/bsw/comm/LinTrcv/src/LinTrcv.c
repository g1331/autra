/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinTrcv.c
 *  @module    LinTrcv  (BSW / Communication)
 *  @brief     LIN Transceiver Driver (LinTrcv) state machine and wakeup
 *             implementation.
 *  @details   LINTRCV_STATE serializes per-channel mode and wakeup latches;
 *             DET and EcuM wakeup callbacks always execute outside
 *             LINTRCV_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LinTrcv_Cbk.h"
#include "Det.h"
#include "SchM_LinTrcv.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "LinTrcv.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinTrcv.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "LinTrcv.c -> SchM_LinTrcv.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinTrcv.c -> SchM_LinTrcv.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define LINTRCV_INSTANCE_ID         0u
#define LINTRCV_VENDOR_ID           0u
#define LINTRCV_ERROR_NONE          0u
#define LINTRCV_INIT_ID             0x00u
#define LINTRCV_SET_OP_MODE_ID      0x01u
#define LINTRCV_GET_OP_MODE_ID      0x02u
#define LINTRCV_GET_BUS_WU_ID       0x03u
#define LINTRCV_GET_VERSION_INFO_ID 0x04u
#define LINTRCV_SET_WAKEUP_MODE_ID  0x05u
#define LINTRCV_CHECK_WAKEUP_ID     0x07u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    LinTrcv_TrcvModeType         op_mode;        /**< Current mode (NORMAL/STANDBY/SLEEP). */
    LinTrcv_TrcvWakeupModeType   wakeup_mode;    /**< ENABLE or DISABLE wakeup notification state. */
    LinTrcv_TrcvWakeupReasonType wu_reason;      /**< Most recent wakeup reason for this channel. */
    boolean                      wakeup_pending; /**< TRUE while an unconsumed wakeup is latched. */
} LinTrcv_ChannelStateType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define LINTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "LinTrcv_MemMap.h"
/** Active driver configuration pointer; protected by LINTRCV_STATE, set by LinTrcv_Init. */
static const LinTrcv_ConfigType *lintrcv_config LINTRCV_SEC_VAR_CLEARED;
/** Per-slot transceiver runtime state; protected by LINTRCV_STATE, reset by LinTrcv_Init. */
static LinTrcv_ChannelStateType lintrcv_states[LINTRCV_MAX_CHANNELS] LINTRCV_SEC_VAR_CLEARED;
#define LINTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "LinTrcv_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinTrcv.c -> LinTrcv_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinTrcv.c -> LinTrcv_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define LINTRCV_START_SEC_CODE
#include "LinTrcv_MemMap.h"

static LINTRCV_SEC_CODE boolean
lintrcv_valid_op_mode(LinTrcv_TrcvModeType mode)
{
    return (mode == LINTRCV_TRCV_MODE_NORMAL) || (mode == LINTRCV_TRCV_MODE_STANDBY) ||
        (mode == LINTRCV_TRCV_MODE_SLEEP);
}

static LINTRCV_SEC_CODE boolean
lintrcv_valid_wu_mode(LinTrcv_TrcvWakeupModeType mode)
{
    return (mode == LINTRCV_WUMODE_ENABLE) || (mode == LINTRCV_WUMODE_DISABLE) || (mode == LINTRCV_WUMODE_CLEAR);
}

static LINTRCV_SEC_CODE boolean
lintrcv_valid_config(const LinTrcv_ConfigType *config)
{
    boolean ok = (config != NULL_PTR) && (config->channels != NULL_PTR) && (config->channel_count != 0u) &&
        (config->channel_count <= LINTRCV_MAX_CHANNELS);
    for (uint8 i = 0u; ok && (i < config->channel_count); ++i)
    {
        const uint8 id = config->channels[i].channel_id;
        for (uint8 j = 0u; ok && (j < i); ++j)
        {
            if (config->channels[j].channel_id == id)
            {
                ok = FALSE;
            }
        }
    }
    return ok;
}

static LINTRCV_SEC_CODE uint8
lintrcv_find_slot(uint8 network)
{
    uint8 slot = LINTRCV_MAX_CHANNELS;
    if (lintrcv_config != NULL_PTR)
    {
        for (uint8 i = 0u; i < lintrcv_config->channel_count; ++i)
        {
            if ((lintrcv_config->channels[i].channel_id == network) &&
                (lintrcv_config->channels[i].channel_used == TRUE))
            {
                slot = i;
                break;
            }
        }
    }
    return slot;
}

static LINTRCV_SEC_CODE void
lintrcv_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != LINTRCV_ERROR_NONE))
    {
        (void)Det_ReportError(LINTRCV_MODULE_ID, LINTRCV_INSTANCE_ID, api_id, error_id);
    }
}

#define LINTRCV_STOP_SEC_CODE
#include "LinTrcv_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define LINTRCV_START_SEC_CODE
#include "LinTrcv_MemMap.h"

LINTRCV_SEC_CODE void
LinTrcv_Init(const LinTrcv_ConfigType *ConfigPtr)
{
    boolean det_enabled = FALSE;
    uint8   det_error   = LINTRCV_ERROR_NONE;

    if (lintrcv_valid_config(ConfigPtr) == FALSE)
    {
        if (ConfigPtr != NULL_PTR)
        {
            det_enabled = ConfigPtr->dev_error_detect;
        }
        det_error = LINTRCV_E_PARAM_POINTER;
    }
    else
    {
        SchM_Enter_LinTrcv_LINTRCV_STATE();
        lintrcv_config = ConfigPtr;
        for (uint8 i = 0u; i < ConfigPtr->channel_count; ++i)
        {
            lintrcv_states[i].op_mode        = LINTRCV_TRCV_MODE_SLEEP;
            lintrcv_states[i].wakeup_mode    = LINTRCV_WUMODE_ENABLE;
            lintrcv_states[i].wu_reason      = LINTRCV_WU_RESET;
            lintrcv_states[i].wakeup_pending = FALSE;
        }
        SchM_Exit_LinTrcv_LINTRCV_STATE();
    }
    lintrcv_report_det(det_enabled, LINTRCV_INIT_ID, det_error);
}

LINTRCV_SEC_CODE void
LinTrcv_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    if (versioninfo == NULL_PTR)
    {
        boolean det_enabled = FALSE;
        SchM_Enter_LinTrcv_LINTRCV_STATE();
        if (lintrcv_config != NULL_PTR)
        {
            det_enabled = lintrcv_config->dev_error_detect;
        }
        SchM_Exit_LinTrcv_LINTRCV_STATE();
        lintrcv_report_det(det_enabled, LINTRCV_GET_VERSION_INFO_ID, LINTRCV_E_PARAM_POINTER);
    }
    else
    {
        versioninfo->vendorID         = LINTRCV_VENDOR_ID;
        versioninfo->moduleID         = LINTRCV_MODULE_ID;
        versioninfo->sw_major_version = LINTRCV_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = LINTRCV_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = LINTRCV_SW_PATCH_VERSION;
    }
}

LINTRCV_SEC_CODE Std_ReturnType
LinTrcv_SetOpMode(uint8 LinNetwork, LinTrcv_TrcvModeType OpMode)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = FALSE;
    uint8          det_error   = LINTRCV_ERROR_NONE;

    SchM_Enter_LinTrcv_LINTRCV_STATE();
    if (lintrcv_config == NULL_PTR)
    {
        det_error = LINTRCV_E_UNINIT;
    }
    else
    {
        det_enabled      = lintrcv_config->dev_error_detect;
        const uint8 slot = lintrcv_find_slot(LinNetwork);
        if (slot >= LINTRCV_MAX_CHANNELS)
        {
            det_error = LINTRCV_E_INVALID_LIN_NETWORK;
        }
        else if (lintrcv_valid_op_mode(OpMode) == FALSE)
        {
            det_error = LINTRCV_E_INVALID_TRCV_OPMODE;
        }
        else
        {
            LinTrcv_ChannelStateType *st = &lintrcv_states[slot];
            if ((OpMode == LINTRCV_TRCV_MODE_NORMAL) && (st->op_mode != LINTRCV_TRCV_MODE_NORMAL))
            {
                if (st->wakeup_pending == FALSE)
                {
                    st->wu_reason = LINTRCV_WU_INTERNALLY;
                }
                st->wakeup_pending = FALSE;
            }
            st->op_mode = OpMode;
            status      = E_OK;
        }
    }
    SchM_Exit_LinTrcv_LINTRCV_STATE();

    lintrcv_report_det(det_enabled, LINTRCV_SET_OP_MODE_ID, det_error);
    return status;
}

LINTRCV_SEC_CODE Std_ReturnType
LinTrcv_GetOpMode(uint8 LinNetwork, LinTrcv_TrcvModeType *OpMode)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = FALSE;
    uint8          det_error   = LINTRCV_ERROR_NONE;

    SchM_Enter_LinTrcv_LINTRCV_STATE();
    if (lintrcv_config == NULL_PTR)
    {
        det_error = LINTRCV_E_UNINIT;
    }
    else
    {
        det_enabled      = lintrcv_config->dev_error_detect;
        const uint8 slot = lintrcv_find_slot(LinNetwork);
        if (slot >= LINTRCV_MAX_CHANNELS)
        {
            det_error = LINTRCV_E_INVALID_LIN_NETWORK;
        }
        else if (OpMode == NULL_PTR)
        {
            det_error = LINTRCV_E_PARAM_POINTER;
        }
        else
        {
            *OpMode = lintrcv_states[slot].op_mode;
            status  = E_OK;
        }
    }
    SchM_Exit_LinTrcv_LINTRCV_STATE();

    lintrcv_report_det(det_enabled, LINTRCV_GET_OP_MODE_ID, det_error);
    return status;
}

LINTRCV_SEC_CODE Std_ReturnType
LinTrcv_GetBusWuReason(uint8 LinNetwork, LinTrcv_TrcvWakeupReasonType *Reason)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = FALSE;
    uint8          det_error   = LINTRCV_ERROR_NONE;

    SchM_Enter_LinTrcv_LINTRCV_STATE();
    if (lintrcv_config == NULL_PTR)
    {
        det_error = LINTRCV_E_UNINIT;
    }
    else
    {
        det_enabled      = lintrcv_config->dev_error_detect;
        const uint8 slot = lintrcv_find_slot(LinNetwork);
        if (slot >= LINTRCV_MAX_CHANNELS)
        {
            det_error = LINTRCV_E_INVALID_LIN_NETWORK;
        }
        else if (Reason == NULL_PTR)
        {
            det_error = LINTRCV_E_PARAM_POINTER;
        }
        else
        {
            *Reason = lintrcv_states[slot].wu_reason;
            status  = E_OK;
        }
    }
    SchM_Exit_LinTrcv_LINTRCV_STATE();

    lintrcv_report_det(det_enabled, LINTRCV_GET_BUS_WU_ID, det_error);
    return status;
}

LINTRCV_SEC_CODE Std_ReturnType
LinTrcv_SetWakeupMode(uint8 LinNetwork, LinTrcv_TrcvWakeupModeType TrcvWakeupMode)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = FALSE;
    uint8          det_error   = LINTRCV_ERROR_NONE;

    SchM_Enter_LinTrcv_LINTRCV_STATE();
    if (lintrcv_config == NULL_PTR)
    {
        det_error = LINTRCV_E_UNINIT;
    }
    else
    {
        det_enabled      = lintrcv_config->dev_error_detect;
        const uint8 slot = lintrcv_find_slot(LinNetwork);
        if (slot >= LINTRCV_MAX_CHANNELS)
        {
            det_error = LINTRCV_E_INVALID_LIN_NETWORK;
        }
        else if (lintrcv_valid_wu_mode(TrcvWakeupMode) == FALSE)
        {
            det_error = LINTRCV_E_INVALID_TRCV_OPMODE;
        }
        else
        {
            LinTrcv_ChannelStateType *st = &lintrcv_states[slot];
            if (TrcvWakeupMode == LINTRCV_WUMODE_CLEAR)
            {
                st->wakeup_pending = FALSE;
                st->wu_reason      = LINTRCV_WU_RESET;
            }
            else
            {
                st->wakeup_mode = TrcvWakeupMode;
            }
            status = E_OK;
        }
    }
    SchM_Exit_LinTrcv_LINTRCV_STATE();

    lintrcv_report_det(det_enabled, LINTRCV_SET_WAKEUP_MODE_ID, det_error);
    return status;
}

LINTRCV_SEC_CODE Std_ReturnType
LinTrcv_CheckWakeup(uint8 LinNetwork)
{
    Std_ReturnType                 status      = E_NOT_OK;
    boolean                        det_enabled = FALSE;
    uint8                          det_error   = LINTRCV_ERROR_NONE;
    LinTrcv_WakeupNotificationType notify      = NULL_PTR;
    uint32                         source_mask = 0u;

    SchM_Enter_LinTrcv_LINTRCV_STATE();
    if (lintrcv_config == NULL_PTR)
    {
        det_error = LINTRCV_E_UNINIT;
    }
    else
    {
        det_enabled      = lintrcv_config->dev_error_detect;
        const uint8 slot = lintrcv_find_slot(LinNetwork);
        if (slot >= LINTRCV_MAX_CHANNELS)
        {
            det_error = LINTRCV_E_INVALID_LIN_NETWORK;
        }
        else if (lintrcv_states[slot].op_mode != LINTRCV_TRCV_MODE_SLEEP)
        {
            det_error = LINTRCV_E_TRCV_NOT_SLEEP;
        }
        else
        {
            const LinTrcv_ChannelConfigType *cfg = &lintrcv_config->channels[slot];
            LinTrcv_ChannelStateType        *st  = &lintrcv_states[slot];
            if ((lintrcv_config->wakeup_support == TRUE) && (cfg->wakeup_by_bus_used == TRUE) &&
                (st->wakeup_mode == LINTRCV_WUMODE_ENABLE) && (st->wakeup_pending == TRUE))
            {
                st->wakeup_pending = FALSE;
                notify             = cfg->wakeup_notification;
                source_mask        = cfg->wakeup_source_mask;
                status             = E_OK;
            }
        }
    }
    SchM_Exit_LinTrcv_LINTRCV_STATE();

    if ((status == E_OK) && (notify != NULL_PTR) && (source_mask != 0u))
    {
        notify(source_mask);
    }
    lintrcv_report_det(det_enabled, LINTRCV_CHECK_WAKEUP_ID, det_error);
    return status;
}

LINTRCV_SEC_CODE Std_ReturnType
LinTrcv_IndicateWakeup(uint8 LinNetwork, LinTrcv_TrcvWakeupReasonType Reason)
{
    Std_ReturnType status = E_NOT_OK;

    SchM_Enter_LinTrcv_LINTRCV_STATE();
    if (lintrcv_config != NULL_PTR)
    {
        const uint8 slot = lintrcv_find_slot(LinNetwork);
        if (slot < LINTRCV_MAX_CHANNELS)
        {
            const LinTrcv_ChannelConfigType *cfg = &lintrcv_config->channels[slot];
            LinTrcv_ChannelStateType        *st  = &lintrcv_states[slot];
            if ((lintrcv_config->wakeup_support == TRUE) && (cfg->wakeup_by_bus_used == TRUE) &&
                (st->op_mode != LINTRCV_TRCV_MODE_NORMAL) && (st->wakeup_mode == LINTRCV_WUMODE_ENABLE))
            {
                st->wu_reason      = Reason;
                st->wakeup_pending = TRUE;
                status             = E_OK;
            }
        }
    }
    SchM_Exit_LinTrcv_LINTRCV_STATE();
    return status;
}

#define LINTRCV_STOP_SEC_CODE
#include "LinTrcv_MemMap.h"
