/** @file Host PWM observation bridge delegating to Pwm_Cbk.h. */

/* === Includes =========================================================== */
#include "Pwm_Host.h"

/* === Public Functions & Callbacks ======================================= */
#define PWM_START_SEC_CODE
#include "Pwm_MemMap.h"

PWM_CODE Std_ReturnType
Pwm_HostGetChannelState(Pwm_ChannelType ChannelNumber, Pwm_HostChannelStateType *StatePtr)
{
    return Pwm_GetVirtualChannelState(ChannelNumber, StatePtr);
}

#define PWM_STOP_SEC_CODE
#include "Pwm_MemMap.h"
