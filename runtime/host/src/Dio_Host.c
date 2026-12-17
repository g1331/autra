/** @file Host pin stimulus and observation bridge delegating to Dio_Cbk.h. */

/* === Includes =========================================================== */
#include "Dio_Host.h"
#include "Dio_Cbk.h"

/* === Public Functions & Callbacks ======================================= */
#define DIO_START_SEC_CODE
#include "Dio_MemMap.h"

DIO_CODE Std_ReturnType Dio_HostInjectChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType Level)
{
    return Dio_SetVirtualChannelLevel(ChannelId, Level);
}

DIO_CODE Std_ReturnType Dio_HostGetChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType *LevelPtr)
{
    return Dio_GetVirtualChannelLevel(ChannelId, LevelPtr);
}

DIO_CODE Std_ReturnType Dio_HostInjectPortLevel(Dio_PortType PortId, Dio_PortLevelType Level)
{
    return Dio_SetVirtualPortLevel(PortId, Level);
}

DIO_CODE Std_ReturnType Dio_HostGetPortLevel(Dio_PortType PortId, Dio_PortLevelType *LevelPtr)
{
    return Dio_GetVirtualPortLevel(PortId, LevelPtr);
}

DIO_CODE void Dio_HostReset(void) { Dio_ResetVirtualState(); }

#define DIO_STOP_SEC_CODE
#include "Dio_MemMap.h"
