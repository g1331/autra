/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      WdgIf.h
 *  @module    WdgIf  (BSW / System)
 *  @brief     Watchdog Interface (WdgIf) static device routing interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef WDGIF_H
#define WDGIF_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "WdgIf_Version.h"
#include "WdgIf_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "WdgIf.h -> WdgIf_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgIf.h -> WdgIf_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development errors (SWS_WdgIf_00006). */
#define WDGIF_E_PARAM_DEVICE  0x01u /**< API service called with an invalid device index. */
#define WDGIF_E_PARAM_POINTER 0x03u /**< API service called with a NULL pointer parameter. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Lower-layer watchdog driver SetMode entry point. */
typedef Std_ReturnType (*WdgIf_SetModeFnType)(WdgIf_ModeType Mode);

/** Lower-layer watchdog driver SetTriggerCondition entry point. */
typedef void (*WdgIf_SetTriggerConditionFnType)(uint16 Timeout);

/** Static routing descriptor for one configured watchdog device. */
typedef struct
{
    uint8                           device_index;          /**< Configured WdgIfDeviceIndex. */
    WdgIf_SetModeFnType             set_mode;              /**< Target Wdg_SetMode dispatch. */
    WdgIf_SetTriggerConditionFnType set_trigger_condition; /**< Target trigger dispatch. */
} WdgIf_DeviceType;

/** Static routing configuration for WdgIf. */
typedef struct
{
    const WdgIf_DeviceType *devices;          /**< Array of device_count routing entries. */
    uint8                   device_count;     /**< Number of configured watchdog devices. */
    boolean                 dev_error_detect; /**< TRUE when WdgIfDevErrorDetect is enabled. */
} WdgIf_ConfigType;

/* ============================================================================
 *  [05] PUBLIC DATA
 * ============================================================================ */

#define WDGIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "WdgIf_MemMap.h"
/** Active pre-compile routing table provided by WdgIf_PBcfg.c or test fixture. */
extern const WDGIF_CONFIG_DATA_PREBUILD_UNSPECIFIED WdgIf_ConfigType WdgIf_Config;
#define WDGIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "WdgIf_MemMap.h"

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

#define WDGIF_START_SEC_CODE
#include "WdgIf_MemMap.h"

/** Return the version information of the WdgIf module (SWS_WdgIf_00046).
 * @param[out] VersionInfoPtr Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable at any time.
 * Context: Any context outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns VersionInfoPtr; no pointer is retained.
 */
WDGIF_CODE void WdgIf_GetVersionInfo(Std_VersionInfoType *VersionInfoPtr);

/** Forward a watchdog mode switch to the configured watchdog driver (SWS_WdgIf_00042).
 * @param[in] DeviceIndex Configured numeric WdgIf device identifier.
 * @param[in] WdgMode Target watchdog mode (OFF, SLOW, or FAST).
 * @return E_OK on driver acceptance, or E_NOT_OK on invalid device or driver failure.
 * Preconditions: Target Wdg driver is initialized.
 * Context: WdgM or system task outside exclusive areas.
 * Reentrancy: Reentrant for different devices.
 * Ownership: No caller storage is retained.
 */
WDGIF_CODE Std_ReturnType WdgIf_SetMode(uint8 DeviceIndex, WdgIf_ModeType WdgMode);

/** Forward a watchdog trigger timeout window to the configured driver (SWS_WdgIf_00044).
 * @param[in] DeviceIndex Configured numeric WdgIf device identifier.
 * @param[in] Timeout Trigger window in milliseconds (0u stops feeding to force reset).
 * @par Return
 * None.
 * Preconditions: Target Wdg driver is initialized.
 * Context: WdgM or system task outside exclusive areas.
 * Reentrancy: Reentrant for different devices.
 * Ownership: No caller storage is retained.
 */
WDGIF_CODE void WdgIf_SetTriggerCondition(uint8 DeviceIndex, uint16 Timeout);

#define WDGIF_STOP_SEC_CODE
#include "WdgIf_MemMap.h"

#endif
