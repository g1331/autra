/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Wdg.c
 *  @module    Wdg  (MCAL)
 *  @brief     Deterministic Watchdog Driver (Wdg) MCAL implementation.
 *  @details   WDG_STATE serializes mode, timeout, and reset latch updates; DET
 *             calls always run outside WDG_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Wdg.h"
#include "Wdg_Host.h"
#include "Det.h"
#include "SchM_Wdg.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Wdg.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Wdg.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Wdg.c -> SchM_Wdg.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Wdg.c -> SchM_Wdg.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define WDG_INSTANCE_ID         0u
#define WDG_VENDOR_ID           0u
#define WDG_ERROR_NONE          0u
#define WDG_INIT_ID             0x00u
#define WDG_SET_MODE_ID         0x01u
#define WDG_SET_TRIGGER_ID      0x03u
#define WDG_GET_VERSION_INFO_ID 0x04u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    boolean        initialized;          /**< TRUE after successful Wdg_Init. */
    WdgIf_ModeType mode;                 /**< Active driver operating mode. */
    uint16         remaining_timeout_ms; /**< Remaining countdown window in ms. */
    uint32         trigger_count;        /**< Count of nonzero trigger refreshes since Wdg_Init. */
    boolean        reset_triggered;      /**< TRUE once timeout expired or zero trigger forced reset. */
} Wdg_RuntimeStateType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define WDG_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Wdg_MemMap.h"
/** Active driver configuration pointer; protected by WDG_STATE, set by Wdg_Init. */
static const Wdg_ConfigType *wdg_configuration WDG_SEC_VAR_CLEARED;
/** Mutable virtual watchdog state; protected by WDG_STATE, reset by Wdg_Init. */
static Wdg_RuntimeStateType wdg_state WDG_SEC_VAR_CLEARED;
#define WDG_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Wdg_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Wdg.c -> Wdg_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Wdg.c -> Wdg_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define WDG_START_SEC_CODE
#include "Wdg_MemMap.h"

static WDG_SEC_CODE boolean
wdg_valid_mode(WdgIf_ModeType mode)
{
    return (mode == WDGIF_OFF_MODE) || (mode == WDGIF_SLOW_MODE) || (mode == WDGIF_FAST_MODE);
}

static WDG_SEC_CODE void
wdg_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != WDG_ERROR_NONE))
    {
        (void)Det_ReportError(WDG_MODULE_ID, WDG_INSTANCE_ID, api_id, error_id);
    }
}

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

WDG_SEC_CODE void
Wdg_Init(const Wdg_ConfigType *ConfigPtr)
{
    uint8   det_error   = WDG_ERROR_NONE;
    boolean det_enabled = TRUE;
    if (ConfigPtr == NULL_PTR)
    {
        det_error = WDG_E_INIT_FAILED;
    }
    else
    {
        det_enabled = ConfigPtr->dev_error_detect;
        if ((!wdg_valid_mode(ConfigPtr->default_mode)) || (ConfigPtr->max_timeout_ms == 0u) ||
            (ConfigPtr->initial_timeout_ms > ConfigPtr->max_timeout_ms) ||
            ((ConfigPtr->default_mode == WDGIF_OFF_MODE) && (ConfigPtr->disable_allowed == FALSE)))
        {
            det_error = WDG_E_PARAM_CONFIG;
        }
    }
    if (det_error == WDG_ERROR_NONE)
    {
        SchM_Enter_Wdg_WDG_STATE();
        wdg_configuration     = ConfigPtr;
        wdg_state.initialized = TRUE;
        wdg_state.mode        = ConfigPtr->default_mode;
        wdg_state.remaining_timeout_ms =
            (ConfigPtr->default_mode == WDGIF_OFF_MODE) ? 0u : ConfigPtr->initial_timeout_ms;
        wdg_state.trigger_count   = 0u;
        wdg_state.reset_triggered = FALSE;
        SchM_Exit_Wdg_WDG_STATE();
    }
    else
    {
        wdg_report_det(det_enabled, WDG_INIT_ID, det_error);
    }
}

WDG_SEC_CODE Std_ReturnType
Wdg_SetMode(WdgIf_ModeType Mode)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = WDG_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_Wdg_WDG_STATE();
    if ((wdg_state.initialized == FALSE) || (wdg_configuration == NULL_PTR))
    {
        det_error = WDG_E_DRIVER_STATE;
    }
    else
    {
        det_enabled = wdg_configuration->dev_error_detect;
        if ((!wdg_valid_mode(Mode)) || ((Mode == WDGIF_OFF_MODE) && (wdg_configuration->disable_allowed == FALSE)))
        {
            det_error = WDG_E_PARAM_MODE;
        }
        else
        {
            const WdgIf_ModeType previous = wdg_state.mode;
            wdg_state.mode                = Mode;
            if (Mode == WDGIF_OFF_MODE)
            {
                wdg_state.remaining_timeout_ms = 0u;
            }
            else if (previous == WDGIF_OFF_MODE)
            {
                wdg_state.remaining_timeout_ms = wdg_configuration->initial_timeout_ms;
            }
            else
            {
                /* Active countdown remains unchanged across SLOW/FAST switches until refreshed. */
            }
            status = E_OK;
        }
    }
    SchM_Exit_Wdg_WDG_STATE();
    wdg_report_det(det_enabled, WDG_SET_MODE_ID, det_error);
    return status;
}

WDG_SEC_CODE void
Wdg_SetTriggerCondition(uint16 timeout)
{
    uint8   det_error   = WDG_ERROR_NONE;
    boolean det_enabled = TRUE;
    SchM_Enter_Wdg_WDG_STATE();
    if ((wdg_state.initialized == FALSE) || (wdg_configuration == NULL_PTR))
    {
        det_error = WDG_E_DRIVER_STATE;
    }
    else
    {
        det_enabled = wdg_configuration->dev_error_detect;
        if (timeout > wdg_configuration->max_timeout_ms)
        {
            det_error = WDG_E_PARAM_TIMEOUT;
        }
        else if (wdg_state.mode != WDGIF_OFF_MODE)
        {
            if (timeout == 0u)
            {
                wdg_state.remaining_timeout_ms = 0u;
                wdg_state.reset_triggered      = TRUE;
            }
            else if (wdg_state.reset_triggered == FALSE)
            {
                wdg_state.remaining_timeout_ms = timeout;
                ++wdg_state.trigger_count;
            }
            else
            {
                /* Once reset is latched, further refreshes do not clear the fault until Init. */
            }
        }
        else
        {
            /* Watchdog is in OFF mode; trigger requests have no countdown effect. */
        }
    }
    SchM_Exit_Wdg_WDG_STATE();
    wdg_report_det(det_enabled, WDG_SET_TRIGGER_ID, det_error);
}

WDG_SEC_CODE void
Wdg_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    if (versioninfo == NULL_PTR)
    {
        boolean det_enabled = TRUE;
        SchM_Enter_Wdg_WDG_STATE();
        if (wdg_configuration != NULL_PTR)
        {
            det_enabled = wdg_configuration->dev_error_detect;
        }
        SchM_Exit_Wdg_WDG_STATE();
        wdg_report_det(det_enabled, WDG_GET_VERSION_INFO_ID, WDG_E_PARAM_POINTER);
    }
    else
    {
        versioninfo->vendorID         = WDG_VENDOR_ID;
        versioninfo->moduleID         = WDG_MODULE_ID;
        versioninfo->sw_major_version = WDG_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = WDG_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = WDG_SW_PATCH_VERSION;
    }
}

WDG_SEC_CODE void
Wdg_HostAdvanceMs(uint32 ElapsedMs)
{
    SchM_Enter_Wdg_WDG_STATE();
    if ((wdg_state.initialized == TRUE) && (wdg_state.mode != WDGIF_OFF_MODE) && (wdg_state.reset_triggered == FALSE) &&
        (ElapsedMs > 0u))
    {
        if (ElapsedMs >= (uint32)wdg_state.remaining_timeout_ms)
        {
            wdg_state.remaining_timeout_ms = 0u;
            wdg_state.reset_triggered      = TRUE;
        }
        else
        {
            wdg_state.remaining_timeout_ms = (uint16)((uint32)wdg_state.remaining_timeout_ms - ElapsedMs);
        }
    }
    SchM_Exit_Wdg_WDG_STATE();
}

WDG_SEC_CODE Std_ReturnType
Wdg_HostGetState(Wdg_HostStateType *StatePtr)
{
    Std_ReturnType status = E_NOT_OK;
    if (StatePtr != NULL_PTR)
    {
        SchM_Enter_Wdg_WDG_STATE();
        StatePtr->initialized          = wdg_state.initialized;
        StatePtr->mode                 = wdg_state.mode;
        StatePtr->remaining_timeout_ms = wdg_state.remaining_timeout_ms;
        StatePtr->trigger_count        = wdg_state.trigger_count;
        StatePtr->reset_triggered      = wdg_state.reset_triggered;
        SchM_Exit_Wdg_WDG_STATE();
        status = E_OK;
    }
    return status;
}

#define WDG_STOP_SEC_CODE
#include "Wdg_MemMap.h"
