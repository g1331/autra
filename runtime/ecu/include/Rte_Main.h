/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Rte_Main.h
 *  @module    Rte  (ECU / Host Target)
 *  @brief     RTE trusted-context lifecycle; Start follows BSW/SchM Init.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef RTE_MAIN_H
#define RTE_MAIN_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Rte_Version.h"
#include "Rte.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Rte_Main.h -> Rte_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Rte_Main.h -> Rte_MemMap.h: incompatible AUTOSAR release"
#endif

#ifdef __cplusplus
extern "C"
{
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Immutable SchM partition selection for this generated ECU. */
typedef struct
{
    uint16 partition; /**< Validated partition handle; no other handle is accepted. */
} SchM_ConfigType;

/* ============================================================================
 *  [04] PUBLIC DATA
 * ============================================================================ */

#define RTE_Rte_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Rte_MemMap.h"

extern const SchM_ConfigType Ecu_SchMConfig RTE_Rte_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED;

#define RTE_Rte_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Rte_MemMap.h"

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"

/** Start the RTE once for this ECU lifetime.
 * @return E_OK after start; RTE_E_LIMIT on an invalid lifecycle context or repeated allocation.
 *
 * Preconditions: BSW and SchM initialized; StartupHook context, otherwise RTE_E_LIMIT.
 *
 * Context: StartupHook, outside exclusive areas.
 *
 * Reentrancy: not reentrant.
 *
 * Ownership: No pointer is retained.
 */
RTE_Rte_SEC_CODE Std_ReturnType Rte_Start(void);

/** Stop component execution without permitting another allocation.
 * @return E_OK after stop; RTE_E_LIMIT for an invalid lifecycle context.
 *
 * Preconditions: Trusted shutdown context; rejected calls preserve the started state.
 *
 * Context: ShutdownHook, outside exclusive areas.
 *
 * Reentrancy: not reentrant.
 *
 * Ownership: No pointer is retained.
 */
RTE_Rte_SEC_CODE Std_ReturnType Rte_Stop(void);

/** Initialize the selected SchM partition once.
 * @param[in] ConfigPtr Non-NULL configuration with the generated partition handle.
 * @par Return
 * None.
 *
 * Preconditions: Trusted startup context and no prior allocation; invalid or repeated calls
 * have no effect.
 *
 * Context: StartupHook, outside exclusive areas.
 *
 * Reentrancy: not reentrant.
 *
 * Ownership: No pointer is retained.
 */
RTE_Rte_SEC_CODE void SchM_Init(const SchM_ConfigType *ConfigPtr);

/** Enable SchM processing after initialization.
 * @par Return
 * None.
 *
 * Preconditions: Trusted startup context and SchM initialized; otherwise no effect.
 *
 * Context: StartupHook, outside exclusive areas.
 *
 * Reentrancy: not reentrant.
 *
 * Ownership: No pointer is retained.
 */
RTE_Rte_SEC_CODE void SchM_Start(void);

/** Enable configured timing after SchM start.
 * @par Return
 * None.
 *
 * Preconditions: Trusted startup context and SchM started; otherwise no effect.
 *
 * Context: StartupHook, outside exclusive areas.
 *
 * Reentrancy: not reentrant.
 *
 * Ownership: No pointer is retained.
 */
RTE_Rte_SEC_CODE void SchM_StartTiming(void);

/** Retire SchM permanently for this ECU lifetime.
 * @par Return
 * None.
 *
 * Preconditions: Trusted shutdown context; unallocated state stays unchanged.
 *
 * Context: ShutdownHook, outside exclusive areas.
 *
 * Reentrancy: not reentrant.
 *
 * Ownership: No pointer is retained.
 */
RTE_Rte_SEC_CODE void SchM_Deinit(void);

/** Read whether SchM processing has started.
 * @return TRUE in started or timing state; FALSE otherwise.
 *
 * Preconditions: Lifecycle changes are serialized by the owner; no concurrent lifecycle writer.
 *
 * Context: StartupHook, ShutdownHook or ECU owner task; no concurrent lifecycle writer.
 *
 * Reentrancy: reentrant when lifecycle state is stable.
 *
 * Ownership: No pointer is retained.
 */
RTE_Rte_SEC_CODE boolean Ecu_SchMReady(void);

/** Read whether SchM timing has started.
 * @return TRUE only in timing state; FALSE otherwise.
 *
 * Preconditions: Lifecycle changes are serialized by the owner; no concurrent lifecycle writer.
 *
 * Context: StartupHook, ShutdownHook or ECU owner task; no concurrent lifecycle writer.
 *
 * Reentrancy: reentrant when lifecycle state is stable.
 *
 * Ownership: No pointer is retained.
 */
RTE_Rte_SEC_CODE boolean Ecu_SchMTimingActive(void);

#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"

#ifdef __cplusplus
}
#endif

#endif
