/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      ComM_Dcm.h
 *  @module    ComM  (BSW / Communication)
 *  @brief     R24-11 Dcm active and inactive diagnostic notifications to ComM.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef COMM_DCM_H
#define COMM_DCM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "ComM_Version.h"
#include "ComM.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "ComM_Dcm.h -> ComM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "ComM_Dcm.h -> ComM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define COMM_START_SEC_CODE
#include "ComM_MemMap.h"

/** Keep the channel requested while diagnosis is active (SWS_ComM_00873).
 * @param[in] Channel Configured channel; other channels are ignored.
 * @par Return
 * None.
 * Preconditions: initialized; otherwise no action.
 * Context: Dcm callback; not inside an exclusive area.
 * Reentrancy: reentrant; a bus request it causes is issued by one caller at a time.
 * Ownership: None.
 */
COMM_SEC_CODE void ComM_DCM_ActiveDiagnostic(NetworkHandleType Channel);

/** Release the diagnostic demand (SWS_ComM_00874).
 * @param[in] Channel Configured channel; other channels are ignored.
 * @par Return
 * None.
 * Preconditions: initialized; otherwise no action.
 * Context: Dcm callback; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
COMM_SEC_CODE void ComM_DCM_InactiveDiagnostic(NetworkHandleType Channel);

#define COMM_STOP_SEC_CODE
#include "ComM_MemMap.h"

#endif
