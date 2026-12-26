/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Pwm_Cbk.h
 *  @module    Pwm  (MCAL)
 *  @brief     Target-neutral observation hooks for the virtual Pwm MCAL
 *             driver.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef PWM_CBK_H
#define PWM_CBK_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Pwm.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(PWM_AR_RELEASE_MAJOR_VERSION) || !defined(PWM_AR_RELEASE_MINOR_VERSION)
#error "Pwm_Cbk.h -> Pwm.h: missing AUTOSAR release"
#elif (PWM_AR_RELEASE_MAJOR_VERSION != 4U) || (PWM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Pwm_Cbk.h -> Pwm.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Observable runtime snapshot of one virtual PWM channel. */
typedef struct
{
    boolean              initialized;   /**< TRUE while the PWM driver is initialized. */
    boolean              in_idle;       /**< TRUE when channel is forced to idle state. */
    Pwm_PeriodType       period;        /**< Active channel period in ticks. */
    uint16               duty_cycle;    /**< Active clamped duty cycle in [0x0000..0x8000]. */
    Pwm_OutputStateType  output_state;  /**< Current effective output level. */
    Pwm_ChannelClassType channel_class; /**< Configured channel period mutability class. */
} Pwm_ChannelStateType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define PWM_START_SEC_CODE
#include "Pwm_MemMap.h"

/** Capture an atomic runtime snapshot of a configured virtual PWM channel.
 * @param[in] ChannelNumber Configured numeric PWM channel identifier.
 * @param[out] StatePtr Caller-owned destination populated on success.
 * @return E_OK on success, or E_NOT_OK when uninitialized, invalid channel, or NULL StatePtr.
 * Preconditions: Driver initialized and ChannelNumber is configured.
 * Context: Virtual probe or unit test outside PWM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Copies state into StatePtr; no pointer is retained.
 */
PWM_SEC_CODE Std_ReturnType Pwm_GetVirtualChannelState(Pwm_ChannelType ChannelNumber, Pwm_ChannelStateType *StatePtr);

#define PWM_STOP_SEC_CODE
#include "Pwm_MemMap.h"

#endif
