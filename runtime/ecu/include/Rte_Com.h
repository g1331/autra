/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Rte_Com.h
 *  @module    Rte  (ECU / Host Target)
 *  @brief     Handle-bearing COM reception and timeout notifications.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef RTE_COM_H
#define RTE_COM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Rte_Version.h"
#include "Rte_Type.h"
#include "ComStack_Types.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                              \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                              \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                             \
      defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMTYPE_AR_RELEASE_MINOR_VERSION))
#error "Rte_Com.h -> ComStack_Types.h: missing AUTOSAR release"
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                     \
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) &&                                                   \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                          \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                          \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                         \
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Rte_Com.h -> ComStack_Types.h: incompatible AUTOSAR release"
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) &&     \
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) &&                                                              \
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                              \
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Rte_Com.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

#ifdef __cplusplus
extern "C"
{
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

/** Refresh receiver values after a successful COM reception.
 * @param[in] handle Configured ComUserCbkHandleId; unknown handles are ignored.
 * @par Return
 * None.
 *
 * Preconditions: RTE started and ECU owner context; otherwise no action.
 *
 * Context: COM callback on the ECU owner task, outside exclusive areas.
 *
 * Reentrancy: not reentrant for the same ECU receiver state.
 *
 * Ownership: No pointer is retained; receiver storage remains owned by the RTE.
 */
void Rte_COMCbk(CbkHandleIdType handle);

/** Mark previously received values as expired after a COM Rx deadline.
 * @param[in] handle Configured ComUserCbkHandleId; unknown handles are ignored.
 * @par Return
 * None.
 *
 * Preconditions: RTE started and ECU owner context; otherwise no action.
 *
 * Context: COM callback on the ECU owner task, outside exclusive areas.
 *
 * Reentrancy: not reentrant for the same ECU receiver state.
 *
 * Ownership: No pointer is retained; receiver storage remains owned by the RTE.
 */
void Rte_COMCbkRxTOut(CbkHandleIdType handle);

#ifdef __cplusplus
}
#endif

#endif
