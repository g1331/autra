/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Wdg_Host.h
 *  @module    Wdg  (Host / Simulation Adapter)
 *  @brief     Controlled deterministic time advancement and observation bridge
 *             for virtual Wdg.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef WDG_HOST_H
#define WDG_HOST_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Wdg.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(WDG_AR_RELEASE_MAJOR_VERSION) || !defined(WDG_AR_RELEASE_MINOR_VERSION)
#error "Wdg_Host.h -> Wdg.h: missing AUTOSAR release"
#elif (WDG_AR_RELEASE_MAJOR_VERSION != 4U) || (WDG_AR_RELEASE_MINOR_VERSION != 10U)
#error "Wdg_Host.h -> Wdg.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Wdg_Host.h -> Wdg_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Wdg_Host.h -> Wdg_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Observable runtime snapshot of the virtual Watchdog driver. */
typedef struct
{
    boolean        initialized;          /**< TRUE after a valid Wdg_Init call. */
    WdgIf_ModeType mode;                 /**< Active operating mode (OFF, SLOW, or FAST). */
    uint16         remaining_timeout_ms; /**< Remaining countdown time in ms before reset. */
    uint32         trigger_count;        /**< Number of nonzero trigger refreshes since Wdg_Init. */
    boolean        reset_triggered;      /**< TRUE when countdown expired or timeout == 0u was requested. */
} Wdg_HostStateType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define WDG_START_SEC_CODE
#include "Wdg_MemMap.h"

/** Advance the virtual watchdog countdown timer by an exact millisecond interval.
 * @param[in] ElapsedMs Elapsed logical time in milliseconds.
 * @par Return
 * None.
 * Preconditions: Driver is initialized in SLOW or FAST mode; ignored otherwise.
 * Context: Controlled host tick or unit test, outside WDG exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
WDG_SEC_CODE void Wdg_HostAdvanceMs(uint32 ElapsedMs);

/** Read an atomic snapshot of the virtual watchdog state.
 * @param[out] StatePtr Caller-owned storage populated on success.
 * @return E_OK on success, or E_NOT_OK when StatePtr is NULL_PTR.
 * Preconditions: Callable before or after Wdg_Init.
 * Context: Controlled host test or probe, outside WDG exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Copies state into StatePtr; no pointer is retained.
 */
WDG_SEC_CODE Std_ReturnType Wdg_HostGetState(Wdg_HostStateType *StatePtr);

#define WDG_STOP_SEC_CODE
#include "Wdg_MemMap.h"

#endif
