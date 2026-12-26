/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      FiM.h
 *  @module    FiM  (BSW / Diagnostic)
 *  @brief     Function permission and availability services.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef FIM_H
#define FIM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "FiM_Version.h"
#include "FiM_Types.h"
#include "FiM_Cfg.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FIM_AR_RELEASE_MAJOR_VERSION) || !defined(FIM_AR_RELEASE_MINOR_VERSION)
#error "FiM.h -> FiM_Types.h: missing AUTOSAR release"
#elif (FIM_AR_RELEASE_MAJOR_VERSION != 4U) || (FIM_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM.h -> FiM_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FIM_AR_RELEASE_MAJOR_VERSION) || !defined(FIM_AR_RELEASE_MINOR_VERSION)
#error "FiM.h -> FiM_Cfg.h: missing AUTOSAR release"
#elif (FIM_AR_RELEASE_MAJOR_VERSION != 4U) || (FIM_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM.h -> FiM_Cfg.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "FiM.h -> FiM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM.h -> FiM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define FIM_E_UNINIT               1u /**< Initialization incomplete. */
#define FIM_E_FID_OUT_OF_RANGE     2u /**< Unknown function. */
#define FIM_E_EVENTID_OUT_OF_RANGE 3u /**< Unknown monitor. */
#define FIM_E_PARAM_POINTER        4u /**< Missing output. */
#define FIM_E_INIT_FAILED          5u /**< Invalid configuration selection. */

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"
/** Prepare function state before Dem_Init.
 * @param[in] FiMConfigPtr NULL_PTR for pre-compile configuration.
 * @par Return
 * None.
 * Preconditions: Serialized startup.
 * Context: Task context.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FIM_SEC_CODE void FiM_Init(const FiM_ConfigType *FiMConfigPtr);

/** Query the effective permission.
 * @param[in] FID Configured function identifier.
 * @param[out] Permission FALSE on inhibition or error.
 * @return E_OK on success, E_NOT_OK on invalid input or state.
 * Preconditions: After FiM_DemInit.
 * Context: Task context.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
FIM_SEC_CODE Std_ReturnType FiM_GetFunctionPermission(FiM_FunctionIdType FID, boolean *Permission);

#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#if (FIM_AVAILABILITY_SUPPORT == STD_ON)
#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"
/** Set availability independently of monitor inhibition.
 * @param[in] FID Configured function identifier.
 * @param[in] Availability FALSE forces denial.
 * @return E_OK on success, E_NOT_OK on invalid input or state.
 * Preconditions: After FiM_DemInit.
 * Context: Task context.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
FIM_SEC_CODE Std_ReturnType FiM_SetFunctionAvailable(FiM_FunctionIdType FID, boolean Availability);

#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#endif
#if (FIM_VERSION_INFO_API == STD_ON)
#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"
/** Read the published software identity.
 * @param[out] versioninfo Version destination.
 * @par Return
 * None.
 * Preconditions: None.
 * Context: Task context.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
FIM_SEC_CODE void FiM_GetVersionInfo(Std_VersionInfoType *versioninfo);

#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#endif
#endif
