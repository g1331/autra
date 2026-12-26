/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      FiM_Dem.h
 *  @module    FiM  (BSW / Diagnostic)
 *  @brief     Dem notifications for function inhibition.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef FIM_DEM_H
#define FIM_DEM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "FiM_Version.h"
#include "Dem_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "FiM_Dem.h -> Dem_Types.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM_Dem.h -> Dem_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "FiM_Dem.h -> FiM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM_Dem.h -> FiM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"
/** Build initial permissions from Dem monitors.
 * @par Return
 * None.
 * Preconditions: FiM_Init complete and Dem readable.
 * Context: Task context.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FIM_SEC_CODE void FiM_DemInit(void);

/** Refresh the indicated monitor.
 * @param[in] EventId Dem event handle.
 * @par Return
 * None.
 * Preconditions: After FiM_DemInit.
 * Context: Task context.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
FIM_SEC_CODE void FiM_DemTriggerOnMonitorStatus(Dem_EventIdType EventId);

#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#endif
