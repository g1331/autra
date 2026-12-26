/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinTrcv_Host.c
 *  @module    LinTrcv  (Host / Simulation Adapter)
 *  @brief     Host wakeup stimulus bridge delegating to
 *             LinTrcv_IndicateWakeup.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LinTrcv_Host.h"
#include "LinTrcv_Cbk.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define LINTRCV_START_SEC_CODE
#include "LinTrcv_MemMap.h"

LINTRCV_SEC_CODE Std_ReturnType
LinTrcv_HostTriggerWakeup(uint8 LinNetwork, LinTrcv_TrcvWakeupReasonType Reason)
{
    return LinTrcv_IndicateWakeup(LinNetwork, Reason);
}

#define LINTRCV_STOP_SEC_CODE
#include "LinTrcv_MemMap.h"
