/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      BswM_Nm.h
 *  @module    BswM  (BSW / System)
 *  @brief     BswM interface for Nm CarWakeUp indications.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef BSWM_NM_H
#define BSWM_NM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "BswM_Version.h"
#include "BswM.h"
#include "Nm_Api_Cfg.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "BswM_Nm.h -> BswM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM_Nm.h -> BswM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if (NM_CAR_WAKE_UP_RX_ENABLED == STD_ON) && !(NM_CAR_WAKE_UP_CALLOUT_ENABLED == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"

/** Latch an Nm CarWakeUp event (SWS_BswM_00235).
 * @param[in] Network Configured network handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
BSWM_SEC_CODE void BswM_Nm_CarWakeUpIndication(NetworkHandleType Network);

/** Read and clear the pending CarWakeUp event.
 * @param[in] network Configured network handle.
 * @return TRUE if at least one event was pending, FALSE otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
BSWM_SEC_CODE boolean BswM_TakeCarWakeUp(NetworkHandleType network);

#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"

#endif
#endif
