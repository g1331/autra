/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanTrcv_Host.c
 *  @module    CanTrcv  (Host / Simulation Adapter)
 *  @brief     Host wakeup stimulus bridge delegating to
 *             CanTrcv_IndicateWakeup.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanTrcv_Host.h"
#include "CanTrcv_Cbk.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define CANTRCV_START_SEC_CODE
#include "CanTrcv_MemMap.h"

CANTRCV_SEC_CODE Std_ReturnType
CanTrcv_HostTriggerWakeup(uint8 Transceiver, CanTrcv_TrcvWakeupReasonType Reason)
{
    return CanTrcv_IndicateWakeup(Transceiver, Reason);
}

#define CANTRCV_STOP_SEC_CODE
#include "CanTrcv_MemMap.h"
