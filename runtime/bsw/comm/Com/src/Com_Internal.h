/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Com_Internal.h
 *  @module    Com  (BSW / Communication)
 *  @brief     Private scheduler implementation shared by generated SchM
 *             instances.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef COM_INTERNAL_H
#define COM_INTERNAL_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Com_Version.h"
#include "Com.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Com_Internal.h -> Com_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Com_Internal.h -> Com_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE FUNCTIONS
 * ============================================================================ */

#define COM_START_SEC_CODE
#include "Com_MemMap.h"

/** Owner supplies ordering only; this adapter has no clock or timer. */
COM_SEC_CODE void Ecu_ComReceptionBeforeMain(boolean pending);

COM_SEC_CODE void Ecu_ComMainFunctionRx(void);

COM_SEC_CODE void Ecu_ComMainFunctionTx(void);

/** Read the value associated with the current COM acknowledgment, and the
 * overflow indication attributed to this delivery. Called only within the
 * generated RTE acknowledgment, including when the receive I-PDU is stopped.
 */
COM_SEC_CODE boolean Ecu_ComReadNotification(Com_SignalIdType id, void *value, boolean *lost);

/** Copy all configured members to one RTE record. A non-NULL lost pointer
 * selects the current callback's snapshot and receives its loss status.
 * The generated caller supplies a non-NULL member table with count entries. */
COM_SEC_CODE uint8 Ecu_ComReadGroup(Com_SignalGroupIdType id, void *const *members, uint16 count, boolean *lost);

/** Validate and commit all members of one RTE Tx record within COM_STATE.
 * The generated caller supplies a non-NULL member table with count entries. */
COM_SEC_CODE uint8 Ecu_ComWriteGroup(Com_SignalGroupIdType id, const void *const *members, uint16 count);

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_EXTENDED == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/** Read the last check result for a protected receive I-PDU.
 * @param[in] id Receive PDU handle.
 * @return Last status or COM_E2E_ERROR before reception or for unknown IDs.
 * Preconditions: None.
 * Context: Task or ISR outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Returns a copy.
 */
COM_SEC_CODE Com_CheckType Ecu_ComCheckStatus(PduIdType id);
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif

#endif
