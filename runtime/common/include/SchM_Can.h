/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      SchM_Can.h
 *  @module    SchM / Can  (Common / Interface)
 *  @brief     Scheduled CAN Driver polling functions for the host target.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef SCHM_CAN_H
#define SCHM_CAN_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Rte_Version.h"
#include "SchM_Can_Type.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "SchM_Can.h -> Can_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "SchM_Can.h -> Can_MemMap.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "SchM_Can.h -> Rte_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "SchM_Can.h -> Rte_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/** Preserve the C ABI for C++ consumers without conditional directives in mapped sections. */
#ifdef __cplusplus
#define SCHM_CAN_LINKAGE extern "C" /**< C ABI for C++ consumers. */
#else
#define SCHM_CAN_LINKAGE /**< C declarations already have C linkage. */
#endif

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define CAN_START_SEC_CODE
#include "Can_MemMap.h"

/** Poll received frames and route accepted data to CanIf.
 * @par Return
 * None.
 * Preconditions: Driver initialized; otherwise no indication.
 * Context: Scheduled ECU task, outside exclusive areas.
 * Reentrancy: not reentrant.
 * Ownership: Callbacks run outside CAN_STATE; no pointer is retained.
 */
SCHM_CAN_LINKAGE CAN_CODE void Can_MainFunction_Read(void);

/** Publish a pending transmit confirmation to CanIf.
 * @par Return
 * None.
 * Preconditions: Driver initialized; otherwise no indication.
 * Context: Scheduled ECU task, outside exclusive areas.
 * Reentrancy: not reentrant.
 * Ownership: Callbacks run outside CAN_STATE; no pointer is retained.
 */
SCHM_CAN_LINKAGE CAN_CODE void Can_MainFunction_Write(void);

/** Publish a pending controller mode transition to CanIf.
 * @par Return
 * None.
 * Preconditions: Driver initialized; otherwise no indication.
 * Context: Scheduled ECU task, outside exclusive areas.
 * Reentrancy: not reentrant.
 * Ownership: Callbacks run outside CAN_STATE; no pointer is retained.
 */
SCHM_CAN_LINKAGE CAN_CODE void Can_MainFunction_Wakeup(void);

/** Publish a pending bus-off event once to CanIf.
 * @par Return
 * None.
 * Preconditions: Driver initialized; otherwise no indication.
 * Context: Scheduled ECU task, outside exclusive areas.
 * Reentrancy: not reentrant.
 * Ownership: Callbacks run outside CAN_STATE; no pointer is retained.
 */
SCHM_CAN_LINKAGE CAN_CODE void Can_MainFunction_BusOff(void);

/** Publish a pending controller mode transition to CanIf.
 * @par Return
 * None.
 * Preconditions: Driver initialized; otherwise no indication.
 * Context: Scheduled ECU task, outside exclusive areas.
 * Reentrancy: not reentrant.
 * Ownership: Callbacks run outside CAN_STATE; no pointer is retained.
 */
SCHM_CAN_LINKAGE CAN_CODE void Can_MainFunction_Mode(void);

#define CAN_STOP_SEC_CODE
#include "Can_MemMap.h"

#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"

/** Enter the driver state area (SWS_Rte_07250).
 * @par Return
 * None.
 * Preconditions: No exclusive area is held by this context.
 * Context: Task or callback, including interrupt context.
 * Reentrancy: not reentrant within one context; concurrent contexts serialize.
 * Ownership: Held by this context until its matching Exit.
 */
SCHM_CAN_LINKAGE RTE_Rte_CODE void SchM_Enter_Can_CAN_STATE(void);

/** Exit the driver state area (SWS_Rte_07253).
 * @par Return
 * None.
 * Preconditions: This context holds CAN_STATE.
 * Context: Task or callback, including interrupt context.
 * Reentrancy: not reentrant within one context; concurrent contexts serialize.
 * Ownership: Releases this context's area.
 */
SCHM_CAN_LINKAGE RTE_Rte_CODE void SchM_Exit_Can_CAN_STATE(void);

#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"

#endif
