/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      BswM_CanSM.h
 *  @module    BswM  (BSW / System)
 *  @brief     BswM interface for CanSM mode indications.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef BSWM_CANSM_H
#define BSWM_CANSM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "BswM_Version.h"
#include "BswM.h"
#include "CanSM.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANSM_AR_RELEASE_MAJOR_VERSION) || !defined(CANSM_AR_RELEASE_MINOR_VERSION)
#error "BswM_CanSM.h -> CanSM.h: missing AUTOSAR release"
#elif (CANSM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANSM_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM_CanSM.h -> CanSM.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "BswM_CanSM.h -> BswM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM_CanSM.h -> BswM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"

/** Record the latest CanSM mode request port value (SWS_BswM_00049).
 * @param[in] Network Configured network handle.
 * @param[in] CurrentState CanSM state to publish.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
BSWM_SEC_CODE void BswM_CanSM_CurrentState(NetworkHandleType Network, CanSM_BswMCurrentStateType CurrentState);

/** Read the current CanSM input port value.
 * @param[in] network Configured network handle.
 * @param[out] state Latest published state on success.
 * @return E_OK if written, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
BSWM_SEC_CODE Std_ReturnType BswM_GetCanSMState(NetworkHandleType network, uint8 *state);

#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"

#endif
