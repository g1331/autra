/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      PduR_LinIf.h
 *  @module    PduR  (BSW / Communication)
 *  @brief     Standard PduR interface callbacks invoked by LinIf.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef PDUR_LINIF_H
#define PDUR_LINIF_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "PduR_Version.h"
#include "PduR.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "PduR_LinIf.h -> PduR_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "PduR_LinIf.h -> PduR_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"

/** Synchronously route a matching LinIf reception (SWS_PduR_00362).
 * @param[in] RxPduId A configured lower Rx handle.
 * @param[in] PduInfoPtr Non-NULL borrowed receive descriptor and payload.
 * @par Return
 * None.
 * Preconditions: Initialized and a matching route; otherwise no action.
 * Context: LinIf main function, outside PduR exclusive areas.
 * Reentrancy: Reentrant for different PDU IDs; non-reentrant for the same PDU ID.
 * Ownership: The descriptor and payload are forwarded before return; PduR retains neither.
 */
PDUR_SEC_CODE void PduR_LinIfRxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr);

/** Forward a LinIf transmit completion using the configured upper handle (SWS_PduR_00365).
 * @param[in] TxPduId A configured lower Tx handle.
 * @param[in] result E_OK for a successful frame, E_NOT_OK for failure.
 * @par Return
 * None.
 * Preconditions: Initialized and a matching route; otherwise no action.
 * Context: LinIf main function, outside PduR exclusive areas.
 * Reentrancy: Reentrant for different PDU IDs; non-reentrant for the same PDU ID.
 * Ownership: None.
 */
PDUR_SEC_CODE void PduR_LinIfTxConfirmation(PduIdType TxPduId, Std_ReturnType result);

/** Ask the upper callback to fill a LinIf transmit buffer (SWS_PduR_00369).
 * @param[in] TxPduId A configured lower Tx handle.
 * @param[in,out] PduInfoPtr Non-NULL borrowed descriptor; input capacity, output bytes/length.
 * @return The upper result, or E_NOT_OK when uninitialized, NULL info, or no route.
 * Preconditions: Initialized and a matching LinIf route with trigger callback.
 * Context: LinIf main function, outside PduR exclusive areas.
 * Reentrancy: Reentrant for different PDU IDs; non-reentrant for the same PDU ID.
 * Ownership: No pointer is retained.
 */
PDUR_SEC_CODE Std_ReturnType PduR_LinIfTriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr);

#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"

#endif
