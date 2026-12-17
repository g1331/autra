/** @file Host wakeup stimulus bridge delegating to CanTrcv_IndicateWakeup. */

/* === Includes =========================================================== */
#include "CanTrcv_Host.h"
#include "CanTrcv_Cbk.h"

/* === Public Functions & Callbacks ======================================= */
#define CANTRCV_START_SEC_CODE
#include "CanTrcv_MemMap.h"

CANTRCV_CODE Std_ReturnType
CanTrcv_HostTriggerWakeup(uint8 Transceiver, CanTrcv_TrcvWakeupReasonType Reason)
{
    return CanTrcv_IndicateWakeup(Transceiver, Reason);
}

#define CANTRCV_STOP_SEC_CODE
#include "CanTrcv_MemMap.h"
