/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Pwm_Host.h
 *  @module    Pwm  (Host / Simulation Adapter)
 *  @brief     Controlled host observation bridge for the virtual Pwm driver.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef PWM_HOST_H
#define PWM_HOST_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Pwm_Cbk.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(PWM_AR_RELEASE_MAJOR_VERSION) || !defined(PWM_AR_RELEASE_MINOR_VERSION)
#error "Pwm_Host.h -> Pwm_Cbk.h: missing AUTOSAR release"
#elif (PWM_AR_RELEASE_MAJOR_VERSION != 4U) || (PWM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Pwm_Host.h -> Pwm_Cbk.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Pwm_Host.h -> Pwm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Pwm_Host.h -> Pwm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Host-side alias for the observable virtual PWM channel snapshot. */
typedef Pwm_ChannelStateType Pwm_HostChannelStateType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define PWM_START_SEC_CODE
#include "Pwm_MemMap.h"

/** Capture an atomic runtime snapshot of a configured virtual PWM channel.
 * @param[in] ChannelNumber Configured numeric PWM channel identifier.
 * @param[out] StatePtr Caller-owned destination populated on success.
 * @return E_OK on success, or E_NOT_OK when uninitialized, invalid channel, or NULL StatePtr.
 * Preconditions: Pwm is initialized and ChannelNumber is configured.
 * Context: Controlled host test or probe, outside PWM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Copies state into StatePtr; no pointer is retained.
 */
PWM_SEC_CODE Std_ReturnType Pwm_HostGetChannelState(Pwm_ChannelType ChannelNumber, Pwm_HostChannelStateType *StatePtr);

#define PWM_STOP_SEC_CODE
#include "Pwm_MemMap.h"

#endif
