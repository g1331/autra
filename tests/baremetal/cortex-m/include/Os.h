/** @file Minimal bare-metal Cortex-M AUTOSAR OS header reusing runtime/os/include contracts. */
#ifndef AUTRA_BAREMETAL_OS_H
#define AUTRA_BAREMETAL_OS_H

#include "Os_Version.h"
#include "Os_Types.h"
#include "Os_Cfg.h"

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

OS_MEMMAP StatusType SetEvent(TaskType TaskID, EventMaskType Mask);
OS_MEMMAP void       DisableAllInterrupts(void);
OS_MEMMAP void       EnableAllInterrupts(void);
OS_MEMMAP void       SuspendAllInterrupts(void);
OS_MEMMAP void       ResumeAllInterrupts(void);
OS_MEMMAP void       SuspendOSInterrupts(void);
OS_MEMMAP void       ResumeOSInterrupts(void);
OS_MEMMAP StatusType GetCounterValue(CounterType CounterID, TickRefType Value);
OS_MEMMAP StatusType GetElapsedValue(CounterType CounterID, TickRefType Value, TickRefType ElapsedValue);
OS_MEMMAP void       ShutdownOS(StatusType Error);
OS_CODE void         ShutdownHook(StatusType Error);

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#endif
