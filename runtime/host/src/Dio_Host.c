/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dio_Host.c
 *  @module    Dio  (Host / Simulation Adapter)
 *  @brief     Host pin stimulus and observation bridge delegating to
 *             Dio_Cbk.h.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dio_Host.h"
#include "Dio_Cbk.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define DIO_START_SEC_CODE
#include "Dio_MemMap.h"

DIO_SEC_CODE Std_ReturnType
Dio_HostInjectChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType Level)
{
    return Dio_SetVirtualChannelLevel(ChannelId, Level);
}

DIO_SEC_CODE Std_ReturnType
Dio_HostGetChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType *LevelPtr)
{
    return Dio_GetVirtualChannelLevel(ChannelId, LevelPtr);
}

DIO_SEC_CODE Std_ReturnType
Dio_HostInjectPortLevel(Dio_PortType PortId, Dio_PortLevelType Level)
{
    return Dio_SetVirtualPortLevel(PortId, Level);
}

DIO_SEC_CODE Std_ReturnType
Dio_HostGetPortLevel(Dio_PortType PortId, Dio_PortLevelType *LevelPtr)
{
    return Dio_GetVirtualPortLevel(PortId, LevelPtr);
}

DIO_SEC_CODE void
Dio_HostReset(void)
{
    Dio_ResetVirtualState();
}

#define DIO_STOP_SEC_CODE
#include "Dio_MemMap.h"
