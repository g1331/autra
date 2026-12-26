/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Gpt_Host.h
 *  @module    Gpt  (Host / Simulation Adapter)
 *  @brief     Controlled deterministic clock advancement bridge for the
 *             virtual GPT driver.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef GPT_HOST_H
#define GPT_HOST_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Gpt.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(GPT_AR_RELEASE_MAJOR_VERSION) || !defined(GPT_AR_RELEASE_MINOR_VERSION)
#error "Gpt_Host.h -> Gpt.h: missing AUTOSAR release"
#elif (GPT_AR_RELEASE_MAJOR_VERSION != 4U) || (GPT_AR_RELEASE_MINOR_VERSION != 10U)
#error "Gpt_Host.h -> Gpt.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Gpt_Host.h -> Gpt_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Gpt_Host.h -> Gpt_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define GPT_START_SEC_CODE
#include "Gpt_MemMap.h"

/** Advance one running GPT channel by an exact number of timer ticks.
 * @param[in] Channel Configured numeric GPT channel identifier.
 * @param[in] Ticks Positive number of channel timer ticks to advance.
 * @par Return
 * None.
 * Preconditions: Driver is initialized in GPT_MODE_NORMAL; ignored otherwise.
 * Context: Controlled host tick or unit test, outside GPT exclusive areas.
 * Reentrancy: Non-reentrant for the same channel; callbacks run outside GPT_STATE.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE void Gpt_HostAdvanceTicks(Gpt_ChannelType Channel, Gpt_ValueType Ticks);

/** Advance every running GPT channel by an exact nanosecond interval.
 * @param[in] ElapsedNs Elapsed physical time in nanoseconds.
 * @par Return
 * None.
 * Preconditions: Driver is initialized in GPT_MODE_NORMAL; ignored otherwise.
 * Context: Controlled host tick or unit test, outside GPT exclusive areas.
 * Reentrancy: Non-reentrant; callbacks run outside GPT_STATE.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE void Gpt_HostAdvanceNanoseconds(uint64 ElapsedNs);

#define GPT_STOP_SEC_CODE
#include "Gpt_MemMap.h"

#endif
