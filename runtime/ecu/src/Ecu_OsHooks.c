/** @file Bounded OS error, pre-task and post-task hooks that only record trace events. */

/* === Includes =========================================================== */
#include "Os_Target.h"

/* === Public Functions & Callbacks ======================================= */
/* Standard configured callbacks are bounded and do not perform host I/O.
 * Standard ARTI events and object/state binding are supplied by the OS tool binding. */
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void ErrorHook(StatusType Error)
{
    (void)Error;
    Os_TargetTrace((uint8)'e');
}

OS_MEMMAP void PreTaskHook(void) { Os_TargetTrace((uint8)'p'); }

OS_MEMMAP void PostTaskHook(void) { Os_TargetTrace((uint8)'q'); }
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
