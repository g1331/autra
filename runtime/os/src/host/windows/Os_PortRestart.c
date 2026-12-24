/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_PortRestart.c
 *  @module    Os  (OS / Host Windows)
 *  @brief     Native two-phase Task restart: GCC DWARF on Linux, SEH on
 *             Windows.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "Os_PortRestart.h"
#include "Os_Backend.h"
#include <stdint.h>
#ifndef _WIN32
#include <unwind.h>
#endif

#define OS_TASK_RESTART_EXCEPTION 0xE0426001u

#if defined(_MSC_VER)
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_PortTaskLoop(void (*entry)(void *context), void *argument)
{
    /* Windows SEH unwinds the outgoing frames before starting the next
     * activation on this same thread. Foreign exceptions keep searching. */
    for (;;)
    {
        __try
        {
            entry(argument);
            AUTRA_TRAP();
        }
        __except (
            (GetExceptionCode() == OS_TASK_RESTART_EXCEPTION) ? EXCEPTION_EXECUTE_HANDLER
                                                              : EXCEPTION_CONTINUE_SEARCH)
        {
            /* The handler returns to the top of the loop after unwinding. */
        }
    }
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
/* All traversed GNU C frames use -fexceptions, including sanitizer cleanup
 * landing pads. Native unwinding also restores the hardware shadow stack. */
OS_MEMMAP __attribute__((used)) static EXCEPTION_DISPOSITION Os_PortRestartHandler(
    EXCEPTION_RECORD   *record,
    void               *frame,
    CONTEXT            *context,
    DISPATCHER_CONTEXT *dispatch)
{
    (void)context;
    if ((record->ExceptionCode == OS_TASK_RESTART_EXCEPTION) &&
        ((record->ExceptionFlags & (DWORD)EXCEPTION_UNWINDING) == 0u))
    {
        RtlUnwindEx(
            frame,
            Os_PortRestartAddress(),
            record,
            NULL,
            dispatch->ContextRecord,
            dispatch->HistoryTable);
        Os_BackendShutdown(E_OS_STATE);
    }
    return ExceptionContinueSearch;
}
__asm__(".section .os_code,\"xr\"\n.global Os_PortTaskLoop\n.def Os_PortTaskLoop; .scl 2; .type "
        "32; .endef\n.seh_proc Os_PortTaskLoop\nOs_PortTaskLoop:\n"
        "endbr64\nsub $56,%rsp\n.seh_stackalloc 56\nmov %r12,40(%rsp)\n.seh_savereg r12,40\n"
        "mov %r13,48(%rsp)\n.seh_savereg r13,48\n.seh_handler "
        "Os_PortRestartHandler,@except\n.seh_endprologue\n"
        "mov %rcx,%r12\nmov %rdx,%r13\n"
        ".def Os_PortRestartLanding; .scl 3; .type 32; .endef\n"
        "Os_PortRestartLanding:\nendbr64\nmov %r13,%rcx\ncall "
        "*%r12\nud2\n.seh_endproc\n"
        ".global Os_PortRestartAddress\n.def Os_PortRestartAddress; .scl 2; .type 32; .endef\n"
        ".seh_proc Os_PortRestartAddress\nOs_PortRestartAddress:\n.seh_endprologue\nendbr64\n"
        "leaq Os_PortRestartLanding(%rip),%rax\nret\n.seh_endproc\n.text\n");
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_PortRestart(void)
{
    RaiseException(OS_TASK_RESTART_EXCEPTION, EXCEPTION_NONCONTINUABLE, 0, NULL);
    Os_BackendShutdown(E_OS_STATE);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
