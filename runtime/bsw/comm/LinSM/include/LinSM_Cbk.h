/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinSM_Cbk.h
 *  @module    LinSM  (BSW / Communication)
 *  @brief     LinSM confirmation callback interfaces invoked by LinIf.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LINSM_CBK_H
#define LINSM_CBK_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LinSM.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LINSM_AR_RELEASE_MAJOR_VERSION) || !defined(LINSM_AR_RELEASE_MINOR_VERSION)
#error "LinSM_Cbk.h -> LinSM.h: missing AUTOSAR release"
#elif (LINSM_AR_RELEASE_MAJOR_VERSION != 4U) || (LINSM_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM_Cbk.h -> LinSM.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinSM_Cbk.h -> LinSM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM_Cbk.h -> LinSM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define LINSM_START_SEC_CODE
#include "LinSM_MemMap.h"

/** Confirm completion of a LinIf_Wakeup request (SWS_LinSM_00132).
 * @param[in] network Configured LIN network handle.
 * @param[in] success TRUE when wakeup succeeded, FALSE otherwise.
 * @par Return
 * None.
 * Preconditions: LinSM initialized.
 * Context: LinIf main function, outside LinSM exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: None.
 */
LINSM_SEC_CODE void LinSM_WakeupConfirmation(NetworkHandleType network, boolean success);

/** Confirm completion of a LinIf_GotoSleep request (SWS_LinSM_00135).
 * @param[in] network Configured LIN network handle.
 * @param[in] success TRUE when go-to-sleep succeeded, FALSE otherwise.
 * @par Return
 * None.
 * Preconditions: LinSM initialized.
 * Context: LinIf main function, outside LinSM exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: None.
 */
LINSM_SEC_CODE void LinSM_GotoSleepConfirmation(NetworkHandleType network, boolean success);

/** Confirm activation of a requested schedule table in LinIf (SWS_LinSM_00129).
 * @param[in] network Configured LIN network handle.
 * @param[in] ScheduleTableIdx Newly active schedule table handle.
 * @par Return
 * None.
 * Preconditions: LinSM initialized.
 * Context: LinIf main function, outside LinSM exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: None.
 */
LINSM_SEC_CODE void LinSM_ScheduleRequestConfirmation(NetworkHandleType network, LinIf_SchHandleType ScheduleTableIdx);

#define LINSM_STOP_SEC_CODE
#include "LinSM_MemMap.h"

#endif
