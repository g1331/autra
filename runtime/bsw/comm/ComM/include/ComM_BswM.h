/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      ComM_BswM.h
 *  @module    ComM  (BSW / Communication)
 *  @brief     BswM-to-ComM communication-allowed callback for the configured
 *             channel.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef COMM_BSWM_H
#define COMM_BSWM_H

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
#error "ComM_BswM.h -> ComM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "ComM_BswM.h -> ComM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define COMM_START_SEC_CODE
#include "ComM_MemMap.h"

/** Store CommunicationAllowed; only COMM_NO_COM_REQUEST_PENDING evaluates it
 * (SWS_ComM_00871, SWS_ComM_00896).
 * @param[in] Channel Configured channel; other channels are ignored.
 * @param[in] Allowed TRUE permits a pending request to enter FULL.
 * @par Return
 * None.
 * Preconditions: initialized; otherwise no action. Init resets the flag to FALSE.
 * Context: task or callback; not inside an exclusive area.
 * Reentrancy: reentrant; a bus request it causes is issued by one caller at a time.
 * Ownership: None.
 */
COMM_SEC_CODE void ComM_CommunicationAllowed(NetworkHandleType Channel, boolean Allowed);

#define COMM_STOP_SEC_CODE
#include "ComM_MemMap.h"

#endif
