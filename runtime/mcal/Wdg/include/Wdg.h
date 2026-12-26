/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Wdg.h
 *  @module    Wdg  (MCAL)
 *  @brief     Watchdog Driver (Wdg) MCAL interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef WDG_H
#define WDG_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Wdg_Version.h"
#include "WdgIf_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(WDG_AR_RELEASE_MAJOR_VERSION) || !defined(WDG_AR_RELEASE_MINOR_VERSION)
#error "Wdg.h -> Wdg_Version.h: missing AUTOSAR release"
#elif (WDG_AR_RELEASE_MAJOR_VERSION != 4U) || (WDG_AR_RELEASE_MINOR_VERSION != 10U)
#error "Wdg.h -> Wdg_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(WDGIF_AR_RELEASE_MAJOR_VERSION) || !defined(WDGIF_AR_RELEASE_MINOR_VERSION)
#error "Wdg.h -> WdgIf_Types.h: missing AUTOSAR release"
#elif (WDGIF_AR_RELEASE_MAJOR_VERSION != 4U) || (WDGIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "Wdg.h -> WdgIf_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Wdg.h -> Wdg_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Wdg.h -> Wdg_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development errors (SWS_Wdg_00010). */
#define WDG_E_DRIVER_STATE  0x10u /**< API service called in an invalid driver state. */
#define WDG_E_PARAM_MODE    0x11u /**< API service called with an invalid or disallowed mode. */
#define WDG_E_PARAM_CONFIG  0x12u /**< Init called with invalid configuration parameters. */
#define WDG_E_PARAM_TIMEOUT 0x13u /**< Trigger timeout exceeds configured WdgMaxTimeout. */
#define WDG_E_PARAM_POINTER 0x14u /**< Null pointer passed to API service. */
#define WDG_E_INIT_FAILED   0x15u /**< Initialization failed with invalid configuration set. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Driver configuration set passed to Wdg_Init (SWS_Wdg_00171). */
typedef struct
{
    WdgIf_ModeType default_mode;       /**< Initial watchdog mode applied by Wdg_Init. */
    uint16         initial_timeout_ms; /**< Initial trigger window in ms (<= max_timeout_ms). */
    uint16         max_timeout_ms;     /**< Maximum allowed trigger timeout in ms (1..65535). */
    boolean        disable_allowed;    /**< TRUE when WDGIF_OFF_MODE transitions are permitted. */
    boolean        dev_error_detect;   /**< TRUE when DET reporting is enabled for this driver. */
} Wdg_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define WDG_START_SEC_CODE
#include "Wdg_MemMap.h"

/** Initialize the Watchdog driver and apply its default mode (SWS_Wdg_00106).
 * @param[in] ConfigPtr Immutable configuration set borrowed until re-initialization.
 * @par Return
 * None.
 * Preconditions: ConfigPtr is non-NULL and carries consistent timeout/mode bounds.
 * Context: Startup, outside WDG exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The driver borrows ConfigPtr for its active lifetime.
 */
WDG_SEC_CODE void Wdg_Init(const Wdg_ConfigType *ConfigPtr);

/** Switch the Watchdog driver to OFF, SLOW, or FAST mode (SWS_Wdg_00107).
 * @param[in] Mode Target operating mode.
 * @return E_OK on mode switch acceptance, or E_NOT_OK on invalid/disallowed mode or uninit.
 * Preconditions: Driver is initialized; OFF mode requires disable_allowed == TRUE.
 * Context: WdgIf or mode manager, outside WDG exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
WDG_SEC_CODE Std_ReturnType Wdg_SetMode(WdgIf_ModeType Mode);

/** Set the watchdog countdown trigger window in milliseconds (SWS_Wdg_00155).
 * @param[in] timeout Timeout window in ms (0u forces immediate timeout/reset).
 * @par Return
 * None.
 * Preconditions: Driver is initialized and timeout <= max_timeout_ms.
 * Context: WdgIf or periodic supervision task, outside WDG exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
WDG_SEC_CODE void Wdg_SetTriggerCondition(uint16 timeout);

/** Return the version information of the Wdg module (SWS_Wdg_00109).
 * @param[out] versioninfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after initialization.
 * Context: Any context outside WDG exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns versioninfo; no pointer is retained.
 */
WDG_SEC_CODE void Wdg_GetVersionInfo(Std_VersionInfoType *versioninfo);

#define WDG_STOP_SEC_CODE
#include "Wdg_MemMap.h"

#endif
