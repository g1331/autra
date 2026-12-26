/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Lin_Host.c
 *  @module    Lin  (Host / Simulation Adapter)
 *  @brief     Host virtual LIN bus bridge delegating to Lin_Cbk.h.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Lin_Host.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define LIN_START_SEC_CODE
#include "Lin_MemMap.h"

LIN_SEC_CODE void
Lin_HostRegisterObserver(Lin_BusTxObserverType Observer)
{
    Lin_RegisterBusObserver(Observer);
}

LIN_SEC_CODE void
Lin_HostRegisterEventObserver(Lin_BusEventObserverType Observer)
{
    Lin_RegisterBusEventObserver(Observer);
}

LIN_SEC_CODE Std_ReturnType
Lin_HostGetChannelState(uint8 Channel, Lin_ChannelDiagStateType *StatePtr)
{
    return Lin_GetChannelDiagState(Channel, StatePtr);
}

LIN_SEC_CODE Std_ReturnType
Lin_HostSetSlaveResponse(
    uint8           Channel,
    uint8           FrameId,
    const uint8    *Data,
    Lin_FrameDlType Length,
    boolean         CorruptChecksum)
{
    return Lin_ProvideSlaveResponse(Channel, FrameId, Data, Length, CorruptChecksum);
}

LIN_SEC_CODE Std_ReturnType
Lin_HostClearSlaveResponse(uint8 Channel, uint8 FrameId)
{
    return Lin_ClearSlaveResponse(Channel, FrameId);
}

LIN_SEC_CODE Std_ReturnType
Lin_HostTriggerWakeup(uint8 Channel)
{
    return Lin_IndicateBusWakeup(Channel);
}

#define LIN_STOP_SEC_CODE
#include "Lin_MemMap.h"
