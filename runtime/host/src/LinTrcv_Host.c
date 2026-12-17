/** @file Host wakeup stimulus bridge delegating to LinTrcv_IndicateWakeup. */

/* === Includes =========================================================== */
#include "LinTrcv_Host.h"
#include "LinTrcv_Cbk.h"

/* === Public Functions & Callbacks ======================================= */
#define LINTRCV_START_SEC_CODE
#include "LinTrcv_MemMap.h"

LINTRCV_CODE Std_ReturnType
LinTrcv_HostTriggerWakeup(uint8 LinNetwork, LinTrcv_TrcvWakeupReasonType Reason)
{
    return LinTrcv_IndicateWakeup(LinNetwork, Reason);
}

#define LINTRCV_STOP_SEC_CODE
#include "LinTrcv_MemMap.h"
