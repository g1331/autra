/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      BswM.h
 *  @module    BswM  (BSW / System)
 *  @brief     One IMMEDIATE ComM input with mode-dependent lower admission
 *             rule.
 *  @details   Each selected action runs in caller context; no deferred rules
 *             are selected.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef BSWM_H
#define BSWM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "BswM_Version.h"
#include "ComM.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(COMM_AR_RELEASE_MAJOR_VERSION) || !defined(COMM_AR_RELEASE_MINOR_VERSION)
#error "BswM.h -> ComM.h: missing AUTOSAR release"
#elif (COMM_AR_RELEASE_MAJOR_VERSION != 4U) || (COMM_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM.h -> ComM.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "BswM.h -> BswM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM.h -> BswM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** SWS_BswM_00214: mode requested by a BswM user. */
/* MR12 RULE 2.3 VIOLATION: standard type (SWS_BswM_00214) without the generic request that
 * uses it; see the BswM deviation record. */
typedef uint16 BswM_ModeType;

/** SWS_BswM_00216: identity of a BswM user. */
/* MR12 RULE 2.3 VIOLATION: standard type (SWS_BswM_00216) without the generic request that
 * uses it; see the BswM deviation record. */
typedef uint16 BswM_UserType;

/** Generated action list of the three ComM rules: one user callout per indicated mode.
 * Returns E_NOT_OK for another channel or mode, otherwise the callout's result.
 */
typedef Std_ReturnType (*BswM_ModeActionType)(NetworkHandleType Network, ComM_ModeType Mode);

/** Implementation-defined configuration (SWS_BswM_00213), emitted as immutable bswm_config.
 * The ComM input starts as BswMModeInitValue COMM_NO_COMMUNICATION and every rule
 * as BSWM_FALSE; no rule is evaluated before the first indication.
 */
typedef struct
{
    const NetworkHandleType *channels;                /**< Indicated channels (BswMComMChannelRef). */
    uint16                   channel_count;           /**< Number of entries in channels. */
    BswM_ModeActionType      action;                  /**< Rule action lists (BswMRuleTrueActionList). */
    void (*action_failed)(NetworkHandleType Network); /**< Optional channel failure callout. */
} BswM_ConfigType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"

/** Start arbitrating ComM indications (SWS_BswM_00002).
 * @param[in] ConfigPtr Configuration with an action; otherwise BswM is unchanged.
 * @par Return
 * None.
 * Preconditions: None.
 * Context: startup task; not inside an exclusive area.
 * Reentrancy: not reentrant. A restart drops a postponed input; an action already
 * running completes.
 * Ownership: ConfigPtr is retained until the next Init or Deinit.
 */
BSWM_SEC_CODE void BswM_Init(const BswM_ConfigType *ConfigPtr);

/** Stop arbitration; later indications have no effect (SWS_BswM_00119, SWS_BswM_00120).
 * @par Return
 * None.
 * Preconditions: None.
 * Context: shutdown task; not inside an exclusive area.
 * Reentrancy: not reentrant. An action already running completes; postponed input is
 * dropped.
 * Ownership: None.
 */
BSWM_SEC_CODE void BswM_Deinit(void);

#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"

#endif
