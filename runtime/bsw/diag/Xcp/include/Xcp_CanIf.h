/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Xcp_CanIf.h
 *  @module    Xcp  (BSW / Diagnostic)
 *  @brief     XCP on CAN Xcp_CanIf interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef XCP_CANIF_H
#define XCP_CANIF_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Xcp_Version.h"
#include "Xcp_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Xcp_CanIf.h -> MemMap_Version.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp_CanIf.h -> MemMap_Version.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define XCP_START_SEC_CODE
#include "Xcp_MemMap.h"

/** Accept one command.
 * @param[in] RxPduId Receive handle.
 * @param[in] PduInfoPtr Command payload.
 * @par Return
 * None.
 * Preconditions: Initialized channel.
 * Context: Communication callback.
 * Reentrancy: Non-reentrant for the same channel.
 * Ownership: Borrowed data are consumed before return.
 */
XCP_CODE void Xcp_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr);

/** Release the outstanding response.
 * @param[in] TxPduId Transmit handle.
 * @param[in] result Lower layer result.
 * @par Return
 * None.
 * Preconditions: Initialized channel.
 * Context: Communication callback.
 * Reentrancy: Non-reentrant for the same channel.
 * Ownership: Borrowed data are consumed before return.
 */
XCP_CODE void Xcp_TxConfirmation(PduIdType TxPduId, Std_ReturnType result);

/** Accept one command.
 * @param[in] RxPduId Receive handle.
 * @param[in] PduInfoPtr Command payload.
 * @par Return
 * None.
 * Preconditions: Initialized channel.
 * Context: Communication callback.
 * Reentrancy: Non-reentrant for the same channel.
 * Ownership: Borrowed data are consumed before return.
 */
XCP_CODE void Xcp_CanIfRxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr);

/** Release the outstanding response.
 * @param[in] TxPduId Transmit handle.
 * @param[in] result Lower layer result.
 * @par Return
 * None.
 * Preconditions: Initialized channel.
 * Context: Communication callback.
 * Reentrancy: Non-reentrant for the same channel.
 * Ownership: Borrowed data are consumed before return.
 */
XCP_CODE void Xcp_CanIfTxConfirmation(PduIdType TxPduId, Std_ReturnType result);

#define XCP_STOP_SEC_CODE
#include "Xcp_MemMap.h"

#endif
