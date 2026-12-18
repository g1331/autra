/** @file Host virtual LIN bus bridge delegating to Lin_Cbk.h. */

/* === Includes =========================================================== */
#include "Lin_Host.h"

/* === Public Functions & Callbacks ======================================= */
#define LIN_START_SEC_CODE
#include "Lin_MemMap.h"

LIN_CODE void Lin_HostRegisterObserver(Lin_BusTxObserverType Observer)
{
    Lin_RegisterBusObserver(Observer);
}

LIN_CODE void Lin_HostRegisterEventObserver(Lin_BusEventObserverType Observer)
{
    Lin_RegisterBusEventObserver(Observer);
}

LIN_CODE Std_ReturnType Lin_HostGetChannelState(uint8 Channel, Lin_ChannelDiagStateType *StatePtr)
{
    return Lin_GetChannelDiagState(Channel, StatePtr);
}

LIN_CODE Std_ReturnType Lin_HostSetSlaveResponse(
    uint8 Channel,
    uint8 FrameId,
    const uint8 *Data,
    Lin_FrameDlType Length,
    boolean CorruptChecksum)
{
    return Lin_ProvideSlaveResponse(Channel, FrameId, Data, Length, CorruptChecksum);
}

LIN_CODE Std_ReturnType Lin_HostClearSlaveResponse(uint8 Channel, uint8 FrameId)
{
    return Lin_ClearSlaveResponse(Channel, FrameId);
}

LIN_CODE Std_ReturnType Lin_HostTriggerWakeup(uint8 Channel)
{
    return Lin_IndicateBusWakeup(Channel);
}

#define LIN_STOP_SEC_CODE
#include "Lin_MemMap.h"
