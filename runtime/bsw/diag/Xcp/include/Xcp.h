/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Xcp.h
 *  @module    Xcp  (BSW / Diagnostic)
 *  @brief     XCP on CAN Xcp interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef XCP_H
#define XCP_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Xcp_Version.h"
#include "ComStack_Types.h"
#include "Xcp_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                              \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                              \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                             \
      defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMTYPE_AR_RELEASE_MINOR_VERSION))
#error "Xcp.h -> ComStack_Types.h: missing AUTOSAR release"
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                     \
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) &&                                                   \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                          \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                          \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                         \
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Xcp.h -> ComStack_Types.h: incompatible AUTOSAR release"
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) &&     \
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) &&                                                              \
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                              \
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Xcp.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Xcp.h -> MemMap_Version.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp.h -> MemMap_Version.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define XCP_START_SEC_CODE
#include "Xcp_MemMap.h"

/** Initialize the CTO slave.
 * @param[in] ConfigPtr Generated channel configuration.
 * @par Return
 * None.
 * Preconditions: No active transfers.
 * Context: Startup task.
 * Reentrancy: Non-reentrant for the same channel.
 * Ownership: Configuration and objects have static lifetime.
 */
XCP_SEC_CODE void Xcp_Init(const Xcp_ConfigType *ConfigPtr);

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
XCP_SEC_CODE void Xcp_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr);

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
XCP_SEC_CODE void Xcp_TxConfirmation(PduIdType TxPduId, Std_ReturnType result);

#define XCP_STOP_SEC_CODE
#include "Xcp_MemMap.h"

#endif
