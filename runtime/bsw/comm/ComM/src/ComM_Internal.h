/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      ComM_Internal.h
 *  @module    ComM  (BSW / Communication)
 *  @brief     Private body for the generated per-channel SchM main wrapper.
 *  @details   One call consumes one configured period. Returned state is the
 *             resulting state, not a second scheduler or host clock. Wrapper
 *             identity is generated.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef COMM_INTERNAL_H
#define COMM_INTERNAL_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "ComM_Version.h"
#include "ComM.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "ComM_Internal.h -> ComM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "ComM_Internal.h -> ComM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE FUNCTIONS
 * ============================================================================ */

#define COMM_START_SEC_CODE
#include "ComM_MemMap.h"

COMM_SEC_CODE ComM_StateType ComM_RunChannel(NetworkHandleType Channel);

/** Read the live ComM state and most recent actual bus mode.
 * @param[in] channel Configured network handle.
 * @param[out] state Current ComM state on success.
 * @param[out] indicated Last actual bus mode on success.
 * @return E_OK if both outputs were written, E_NOT_OK otherwise.
 * Preconditions: ComM initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: reentrant.
 * Ownership: No pointer retained.
 */
COMM_SEC_CODE Std_ReturnType
ComM_ReadNetwork(NetworkHandleType channel, ComM_StateType *state, ComM_ModeType *indicated);

#define COMM_STOP_SEC_CODE
#include "ComM_MemMap.h"

#endif
