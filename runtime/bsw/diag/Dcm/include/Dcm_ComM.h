/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dcm_ComM.h
 *  @module    Dcm  (BSW / Diagnostic)
 *  @brief     R24-11 ComM notifications for the one configured Dcm channel.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef DCM_COMM_H
#define DCM_COMM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dcm_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "Dcm_ComM.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Dcm_ComM.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Dcm_ComM.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dcm_ComM.h -> Dcm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dcm_ComM.h -> Dcm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"

/** Disable reception and new response transmissions (SWS_Dcm_00356).
 * @param[in] NetworkId Configured ComM channel; other channels are ignored.
 * @par Return
 * None.
 * Preconditions: initialized; otherwise no action.
 * Context: ComM callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
DCM_SEC_CODE void Dcm_ComM_NoComModeEntered(uint8 NetworkId);

/** Allow reception and disable new response transmissions (SWS_Dcm_00358).
 * @param[in] NetworkId Configured ComM channel; other channels are ignored.
 * @par Return
 * None.
 * Preconditions: initialized; otherwise no action.
 * Context: ComM callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
DCM_SEC_CODE void Dcm_ComM_SilentComModeEntered(uint8 NetworkId);

/** Allow reception and new response transmissions (SWS_Dcm_00360).
 * @param[in] NetworkId Configured ComM channel; other channels are ignored.
 * @par Return
 * None.
 * Preconditions: initialized; otherwise no action.
 * Context: ComM callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
DCM_SEC_CODE void Dcm_ComM_FullComModeEntered(uint8 NetworkId);

#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"

#endif
