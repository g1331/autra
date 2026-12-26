/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LSduR_OsekNm.h
 *  @module    LSduR  (BSW / Communication)
 *  @brief     Configured LSduR upper interface for OSEK/VDX Direct NM 2.5.3.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LSDUR_OSEKNM_H
#define LSDUR_OSEKNM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LSduR_Version.h"
#include "LSduR.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LSduR_OsekNm.h -> LSduR_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LSduR_OsekNm.h -> LSduR_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define LSDUR_START_SEC_CODE
#include "LSduR_MemMap.h"

/** Forward a configured OsekNm request to its lower handle (CP_SWS_LSduR_91009).
 * @param[in] TxPduId A configured OsekNm source handle; distinct from the lower namespace.
 * @param[in] PduInfoPtr Non-NULL borrowed descriptor and payload satisfying the selected
 * destination contract; no metadata.
 * @return The lower result; E_NOT_OK when uninitialized, the descriptor is NULL or no route
 * matches.
 * Preconditions: Initialized; otherwise E_NOT_OK.
 * Context: Task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: Reentrant for different PDU IDs; not reentrant for the same PDU ID.
 * Ownership: This router retains neither descriptor nor payload; destination ownership and
 * completion rules apply.
 */
LSDUR_SEC_CODE Std_ReturnType LSduR_OsekNmTransmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr);

#define LSDUR_STOP_SEC_CODE
#include "LSduR_MemMap.h"

#endif
