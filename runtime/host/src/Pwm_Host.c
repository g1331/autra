/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Pwm_Host.c
 *  @module    Pwm  (Host / Simulation Adapter)
 *  @brief     Host PWM observation bridge delegating to Pwm_Cbk.h.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Pwm_Host.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define PWM_START_SEC_CODE
#include "Pwm_MemMap.h"

PWM_SEC_CODE Std_ReturnType
Pwm_HostGetChannelState(Pwm_ChannelType ChannelNumber, Pwm_HostChannelStateType *StatePtr)
{
    return Pwm_GetVirtualChannelState(ChannelNumber, StatePtr);
}

#define PWM_STOP_SEC_CODE
#include "Pwm_MemMap.h"
