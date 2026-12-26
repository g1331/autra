/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      BswM_LinSM.h
 *  @module    BswM  (BSW / System)
 *  @brief     BswM interface for LinSM mode and schedule indications.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef BSWM_LINSM_H
#define BSWM_LINSM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "BswM_Version.h"
#include "BswM.h"
#include "LinSM.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LINSM_AR_RELEASE_MAJOR_VERSION) || !defined(LINSM_AR_RELEASE_MINOR_VERSION)
#error "BswM_LinSM.h -> LinSM.h: missing AUTOSAR release"
#elif (LINSM_AR_RELEASE_MAJOR_VERSION != 4U) || (LINSM_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM_LinSM.h -> LinSM.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "BswM_LinSM.h -> BswM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM_LinSM.h -> BswM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"

/** Record the latest LinSM mode indication for a LIN network (SWS_BswM_00156).
 * @param[in] Network Configured LIN network handle.
 * @param[in] CurrentState LinSM state to publish (LINSM_NO_COM or LINSM_FULL_COM).
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside BswM exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
BSWM_SEC_CODE void BswM_LinSM_CurrentState(NetworkHandleType Network, LinSM_ModeType CurrentState);

/** Record the latest active schedule table indicated by LinSM (SWS_BswM_00157).
 * @param[in] Network Configured LIN network handle.
 * @param[in] CurrentSchedule Active schedule table handle on the LIN network.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside BswM exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
BSWM_SEC_CODE void BswM_LinSM_CurrentSchedule(NetworkHandleType Network, LinIf_SchHandleType CurrentSchedule);

/** Read the latest LinSM state published on a configured network port.
 * @param[in] network Configured LIN network handle.
 * @param[out] state Latest published LinSM_ModeType on success.
 * @return E_OK if written, or E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside BswM exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
BSWM_SEC_CODE Std_ReturnType BswM_GetLinSMState(NetworkHandleType network, LinSM_ModeType *state);

/** Read the latest LinSM schedule handle published on a configured network port.
 * @param[in] network Configured LIN network handle.
 * @param[out] schedule Latest published LinIf_SchHandleType on success.
 * @return E_OK if written, or E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside BswM exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
BSWM_SEC_CODE Std_ReturnType BswM_GetLinSMSchedule(NetworkHandleType network, LinIf_SchHandleType *schedule);

#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"

#endif
