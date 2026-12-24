/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_Lifecycle.c
 *  @module    Os  (OS / Runtime)
 *  @brief     Native startup, actor threads, shutdown controllers and host
 *             diagnostics.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "Os_BackendInternal.h"
#include "Os_IntegrationHooks.h"
#include <errno.h>
#include <limits.h>
#include "Os_HostIo.h"
#include <stdlib.h>
#include "Os_PortRestart.h"
#include <string.h>

#ifdef __linux__
#define OS_NATIVE_HEAP "hidden=2 controllers=2 heap=posix static=freertos "
#else
#define OS_NATIVE_HEAP "hidden=2 controllers=2 heap=windows static=freertos "
#endif

#define OS_START_SEC_VAR_CLEARED_PTR
#include "Os_MemMap.h"
OS_MEMMAP static HANDLE close_event; /**< Startup-published primary close event; no Init reset. */

OS_MEMMAP static HANDLE control_thread; /**< Startup-published primary controller; no Init reset. */

OS_MEMMAP static HANDLE backup_thread; /**< Startup-published backup controller; no Init reset. */

OS_MEMMAP static HANDLE backup_event; /**< Startup-published backup close event; no Init reset. */

OS_MEMMAP static HANDLE main_thread; /**< Startup-published dispatcher handle; no Init reset. */

OS_MEMMAP static HANDLE
    controller_registered[2]; /**< Startup-published registration events; no Init reset. */

OS_MEMMAP static HANDLE
    task_threads[OS_MAX_TASKS + 2u]; /**< Startup-published actor handles; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_PTR
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_Lifecycle.c -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_Lifecycle.c -> Os_MemMap.h: incompatible AUTOSAR release"
#endif

#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP static volatile Os_Atomic32Type
    controller_healthy[2]; /**< Atomic controller readiness flags; no Init reset. */

OS_MEMMAP static uint32
    task_thread_count; /**< Bootstrap-owned actor handle count; no Init reset. */

OS_MEMMAP static volatile Os_Atomic32Type
    os_backend_ready; /**< Atomic admission readiness; no Init reset. */

OS_MEMMAP volatile Os_Atomic32Type
    Os_Closing; /**< Atomic permanent-close publication; no Init reset. */

/* Bit 0: an accepted activation transaction; bit 1: admission permanently closed.
 * Both admission and close linearize on this atomic word. Close never waits for
 * a transaction or a damaged actor holding the ordinary interrupt mutex. */
OS_MEMMAP static volatile Os_Atomic32Type
    activation_admission; /**< Atomic transaction/close bits; no Init reset. */

/* MR12 RULE 8.9 VIOLATION: Explicit VAR mapping requires file-static scope under SWS_MemMap_00023.
 */
OS_MEMMAP static uint32 trace_length; /**< Caller-serialized used trace bytes; no Init reset. */

OS_MEMMAP static uint32 resource_calls;    /**< Bootstrap-owned acquisition count; no Init reset. */
OS_MEMMAP static uint32 threads;           /**< Bootstrap-owned thread count; no Init reset. */
OS_MEMMAP static uint32 os_backend_events; /**< Bootstrap-owned event count; no Init reset. */
OS_MEMMAP static uint32 mutexes;           /**< Bootstrap-owned mutex count; no Init reset. */

OS_MEMMAP static volatile Os_Atomic32Type
    os_backend_started; /**< Atomic one-shot backend-start latch; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"

#define OS_START_SEC_CONST_PTR
#include "Os_MemMap.h"
OS_MEMMAP const volatile Os_Atomic32Type *const Os_ArtiOsReady =
    &os_backend_ready; /**< Fixed readiness tool view; C init only, never reset. */
#define OS_STOP_SEC_CONST_PTR
#include "Os_MemMap.h"

#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP static volatile Os_Atomic32Type
    shutdown_reason; /**< Atomic close reason; a native stack fault overrides; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"

#define OS_START_SEC_VAR_CLEARED_8
#include "Os_MemMap.h"
OS_MEMMAP static AppModeType startup_mode; /**< Startup-only selected AppMode; no Init reset. */

OS_MEMMAP static uint8
    os_backend_trace[128]; /**< Caller-serialized trace prefix bytes; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_8
#include "Os_MemMap.h"

#define OS_START_SEC_CONST_PTR
#include "Os_MemMap.h"
/* MR12 RULE 8.7 VIOLATION: the ARTI observation symbol retains its existing state owner and
 * publication controls. */
OS_MEMMAP const AppModeType *const Os_ArtiAppMode =
    &startup_mode; /**< Fixed AppMode tool view; C init only, never reset. */
#define OS_STOP_SEC_CONST_PTR
#include "Os_MemMap.h"

#define OS_START_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"
OS_MEMMAP static uint64
    trace_dropped; /**< Caller-serialized omitted-marker count; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"

typedef struct
{
    TaskFunction_t     entry;
    void              *argument;
    HANDLE             registered;
    HANDLE             gate;
    char               role;
    const StackType_t *buffer_top;
} Os_NativeTaskStartType;

#define OS_START_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"
OS_MEMMAP static Os_NativeTaskStartType
    native_starts[OS_MAX_TASKS + 2u]; /**< Startup-owned actor entry records; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"

#if defined(OS_STACK_TESTS) && (OS_STACK_TESTS == STD_ON)
#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP static uint32
    failed_operation; /**< Test recovery selector, fixture/close handoff; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP HANDLE Os_StackTestBackupThread(void)
{
    return backup_thread;
}

OS_MEMMAP HANDLE Os_StackTestTaskThread(uint32 index)
{
    return task_threads[index];
}

OS_MEMMAP void Os_StackTestFailOperation(uint32 operation)
{
    failed_operation = operation;
}

OS_MEMMAP static boolean operation_fails(uint32 operation)
{
    if (failed_operation == operation)
    {
        failed_operation = 0u;
        Os_TargetTrace((uint8)'F');
        return TRUE;
    }
    return FALSE;
}

OS_MEMMAP DWORD Os_PortSuspendThread(HANDLE thread)
{
    return operation_fails(1u) ? (DWORD)-1 : SuspendThread(thread);
}

OS_MEMMAP BOOL Os_PortGetThreadContext(HANDLE thread, CONTEXT *context)
{
    return operation_fails(2u) ? 0 : GetThreadContext(thread, context);
}

OS_MEMMAP static DWORD resume_native_thread(HANDLE thread)
{
    return operation_fails(3u) ? (DWORD)-1 : ResumeThread(thread);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP DWORD Os_PortSuspendThread(HANDLE thread)
{
    return SuspendThread(thread);
}

OS_MEMMAP BOOL Os_PortGetThreadContext(HANDLE thread, CONTEXT *context)
{
    return GetThreadContext(thread, context);
}

OS_MEMMAP static DWORD resume_native_thread(HANDLE thread)
{
    return ResumeThread(thread);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

#if defined(__linux__) && (defined(OS_STACK_TESTS) && (OS_STACK_TESTS == STD_ON))
#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP static volatile Os_Atomic32Type
    backup_fault_requested; /**< Atomic backup-fault test request; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_StackTestTriggerBackupFault(void)
{
    if (backup_thread == NULL)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (InterlockedExchange(&backup_fault_requested, 1) != 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (Os_HostSetEvent(backup_event) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
}

OS_MEMMAP static void observe_backup_close(uint32 index)
{
    if (index == 1u)
    {
        if (InterlockedExchange(&backup_fault_requested, 0) != 0)
        {
            void Os_StackTestBackupFault(void);
            Os_StackTestBackupFault();
            Os_BackendShutdown(E_OS_STATE);
        }
    }
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static void observe_backup_close(uint32 index)
{
    (void)index;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

#if defined(OS_HOST_FAILURE_TESTS) && (OS_HOST_FAILURE_TESTS == STD_ON)
#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP static uint32
    fail_resource; /**< Startup-only resource-failure selection; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static boolean fail_next(void)
{
    return (fail_resource != 0u) && (resource_calls == fail_resource);
}

OS_MEMMAP static void read_resource_failure(void)
{
    const char *failure = getenv("AUTOSAR_OS_FAIL_RESOURCE");
    if (failure != NULL)
    {
        char         *end;
        unsigned long value;
        errno = 0;
        value = strtoul(failure, &end, 10);
        if ((errno != 0) || (*failure < '0') || (*failure > '9') || (*end != '\0') ||
            (value > UINT_MAX) || (value == 0u))
        {
            Os_BackendShutdown(E_OS_VALUE);
        }
        fail_resource = (uint32)value;
    }
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
/* Defer the native call until after injection; a function argument would run it first. */
#define OS_RESOURCE_CREATE(expression) (fail_next() ? NULL : (expression))
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static void read_resource_failure(void)
{
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#define OS_RESOURCE_CREATE(expression) (expression)
#endif

#ifdef _WIN32
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_PortPostInterrupt(uint32 interrupt)
{
    vPortGenerateSimulatedInterruptFromWindowsThread(interrupt);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_PortPostInterrupt(uint32 interrupt)
{
    Os_PosixPostInterrupt(interrupt);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static void bootstrap(void *argument);

OS_MEMMAP sint32 Os_BackendStarted(void)
{
    return (InterlockedCompareExchange(&os_backend_started, 0, 0) != 0) ? 1 : 0;
}

OS_MEMMAP AppModeType Os_BackendApplicationMode(void)
{
    return startup_mode;
}

OS_MEMMAP sint32 Os_BackendClaimAdmission(void)
{
    return (InterlockedCompareExchange(&activation_admission, 1, 0) != 0) ? 1 : 0;
}

OS_MEMMAP void Os_BackendReleaseAdmission(void)
{
    (void)InterlockedAnd(&activation_admission, (LONG) ~(uint32)1u);
}

OS_MEMMAP void Os_BackendGuardService(void)
{
    const Os_NativeStackType *stack = Os_StackCurrent();
    /* Every shutdown path sets the admission close bit before readiness ends. */
    if ((((uint32)InterlockedCompareExchange(&activation_admission, 0, 0) & 2u) != 0u) &&
        (stack != NULL) && ((stack->role == 'T') || (stack->role == 'S')))
    {
        Os_BackendShutdown(E_OS_STATE);
    }
}

OS_MEMMAP sint32 Os_BackendReady(void)
{
    sint32 serving;
    Os_HookObserveReadyQuery();
    serving = Os_TargetReady();
    if (serving == 0)
    {
        /* A service that passed its entry guard before shutdown stops here instead of
         * reporting the closing OS as a calling-context or state error. */
        Os_BackendGuardService();
    }
    return serving;
}

OS_MEMMAP void Os_TargetTrace(uint8 marker)
{
    if (marker == 0u)
    {
        if (InterlockedCompareExchange(&Os_Closing, 0, 0) != 0)
        {
            return;
        }
        Os_BackendShutdown(E_OS_STATE);
    }
    /* This bounded diagnostic prefix is not an automotive output queue.
     * Continued operation must not depend on room for optional trace text;
     * report omitted markers explicitly without replacing the saved prefix. */
    if ((trace_length + 1u) >= sizeof(os_backend_trace))
    {
        if (trace_dropped != UINT64_MAX)
        {
            ++trace_dropped;
        }
        return;
    }
    os_backend_trace[trace_length] = marker;
    ++trace_length;
}

OS_MEMMAP sint32 Os_TargetReady(void)
{
    sint32 serving = 0;
    if (InterlockedCompareExchange(&os_backend_ready, 0, 0) != 0)
    {
        serving = (InterlockedCompareExchange(&Os_Closing, 0, 0) == 0) ? 1 : 0;
    }
    return serving;
}

OS_MEMMAP static AUTRA_NORETURN void report_and_exit(void)
{
    sint32 output_failed = 0;
    Os_StackCheck();
    if (Os_StackHasFault() != 0)
    {
        (void)Os_HostAtomicExchange(&shutdown_reason, E_OS_STACKFAULT);
    }
    const StatusType reason = (StatusType)Os_HostAtomicLoad(&shutdown_reason);
    Os_ShutdownHookInvoke(reason);
    Os_HookObserveShutdown();
    if (Os_StackReport() != 0)
    {
        output_failed = 1;
    }
    char            storage[512];
    Os_HostTextType text = {storage, sizeof(storage), 0u, 0};
    Os_HostTextAppend(&text, "lifecycle=Closed state=");
    Os_HostTextAppend(&text, (reason == E_OK) ? "Ready" : "Failed");
    Os_HostTextField(&text, " reason=", reason);
    Os_HostTextAppend(&text, " trace=");
    Os_HostTextAppend(&text, (const char *)os_backend_trace);
    Os_HostTextField(&text, " threads=", threads);
    Os_HostTextField(&text, " events=", os_backend_events);
    Os_HostTextField(&text, " mutexes=", mutexes);
    Os_HostTextField(&text, " resource_calls=", resource_calls);
    Os_HostTextAppend(&text, " " OS_NATIVE_HEAP "input_closed=1 tick_closed=1");
    Os_HostTextField(&text, " time_signal_failed=", (Os_TimeSignalFailed() != 0) ? 1u : 0u);
    Os_HostTextField(&text, " trace_dropped=", trace_dropped);
    Os_HostTextByte(&text, '\n');
    if (Os_HostTextWrite(&text) == 0)
    {
        output_failed = 1;
    }
    ExitProcess(((output_failed != 0) && (reason == E_OK)) ? E_OS_STATE : reason);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#ifdef __linux__
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static void stop_thread(HANDLE thread)
{
    CONTEXT context;
    if (Os_StackHasFault() != 0)
    {
        if (Os_StackThreadHasFault(GetThreadId(thread)) != 0)
        {
            return; /* The guard handler parked the damaged actor on its altstack. */
        }
    }
    if (Os_HostStopActor(thread, 2000u) == 0)
    {
        ExitProcess(E_OS_STATE);
    }
    context.ContextFlags = CONTEXT_CONTROL;
    if (Os_PortGetThreadContext(thread, &context) == 0)
    {
        ExitProcess(E_OS_STATE);
    }
}

OS_MEMMAP static void close_native_fault_resources(void)
{
    if (Os_StackHasFault() != 0)
    {
        Os_TimeClose();
        Os_MailboxClose();
    }
}

OS_MEMMAP static void stop_scheduler_before_actors(void)
{
}

OS_MEMMAP static void stop_scheduler_after_actors(void)
{
    /* No actor may still read the port state when the controller retires it. */
    vPortEndScheduler();
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static void stop_thread(HANDLE thread)
{
    CONTEXT context;
    if (SuspendThread(thread) == (DWORD)-1)
    {
        ExitProcess(E_OS_STATE);
    }
    context.ContextFlags = CONTEXT_CONTROL;
    if (Os_PortGetThreadContext(thread, &context) == 0)
    {
        ExitProcess(E_OS_STATE);
    }
}

OS_MEMMAP static void close_native_fault_resources(void)
{
}

OS_MEMMAP static void stop_scheduler_before_actors(void)
{
    vPortEndScheduler();
}

OS_MEMMAP static void stop_scheduler_after_actors(void)
{
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static DWORD WINAPI control_actor(void *argument)
{
    HANDLE event = (argument == NULL) ? close_event : backup_event;
    uint32 i;
    DWORD  current = GetCurrentThreadId();
    DWORD  waited;
    uint32 index = (argument == NULL) ? 0u : 1u;
    if (Os_StackRegister((argument == NULL) ? 'C' : 'D') != 0)
    {
        (void)InterlockedExchange(&controller_healthy[index], 1);
    }
    if (Os_HostSetEvent(controller_registered[index]) == 0)
    {
        ExitProcess(E_OS_STATE);
    }
    if (InterlockedCompareExchange(&controller_healthy[index], 0, 0) == 0)
    {
        Sleep(INFINITE);
    }
    do
    {
        waited = WaitForSingleObjectEx(event, INFINITE, 1);
    } while (waited == (DWORD)WAIT_IO_COMPLETION);
    if (waited != (DWORD)WAIT_OBJECT_0)
    {
        ExitProcess(E_OS_STATE);
    }
    /* The requester may be stopped between its wake-up and its own publication. */
    (void)InterlockedExchange(&Os_Closing, 1);
    observe_backup_close(index);
    Os_HookObserveStackClose();
    Os_HookObserveActivationClose();
    close_native_fault_resources();
    stop_scheduler_before_actors();
    /* Stop the ISR owner first, then all execution threads. Never take its mutex. */
    if (main_thread != NULL)
    {
        if (GetThreadId(main_thread) != current)
        {
            stop_thread(main_thread);
        }
    }
    for (i = 0u; i < task_thread_count; ++i)
    {
        stop_thread(task_threads[i]);
    }
    if ((argument != NULL) && (control_thread != NULL))
    {
        if (GetThreadId(control_thread) != current)
        {
            stop_thread(control_thread);
        }
    }
    if ((InterlockedCompareExchange(&controller_healthy[1], 0, 0) == 0) &&
        (backup_thread != NULL) && (argument == NULL))
    {
        stop_thread(backup_thread);
    }
    stop_scheduler_after_actors();
    if (Os_StackHasFault() != 0)
    {
        ShutdownOS(E_OS_STACKFAULT);
    }
    report_and_exit();
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#ifdef __linux__
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_BackendSignalStackFault(char failed_role)
{
    (void)InterlockedOr(&activation_admission, 2);
    (void)InterlockedExchange(&os_backend_ready, 0);
    (void)Os_HostAtomicExchange(&shutdown_reason, E_OS_STACKFAULT);
    if (failed_role == 'C')
    {
        (void)InterlockedExchange(&controller_healthy[0], 0);
    }
    else if (failed_role == 'D')
    {
        (void)InterlockedExchange(&controller_healthy[1], 0);
    }
    else
    {
        /* A Task, ISR or startup fault leaves both controller health states intact. */
    }
    if (InterlockedCompareExchange(&controller_healthy[0], 0, 0) == 0)
    {
        if (InterlockedCompareExchange(&controller_healthy[1], 0, 0) == 0)
        {
            Os_StackFatalExit();
        }
    }
    if (Os_HostSetEvent(
            (InterlockedCompareExchange(&controller_healthy[0], 0, 0) != 0) ? close_event
                                                                            : backup_event) == 0)
    {
        ExitProcess(E_OS_STACKFAULT);
    }
    (void)InterlockedExchange(&Os_Closing, 1);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_BackendShutdown(StatusType error)
{
    const Os_NativeStackType *current = Os_StackCurrent();
    if (error == E_OS_STACKFAULT)
    {
        if (Os_StackHasFault() != 0)
        {
            if ((current != NULL) && ((current->role == 'C') || (current->role == 'D')))
            {
                const uint32 controller = (current->role == 'C') ? 0u : 1u;
                const LONG   healthy =
                    InterlockedCompareExchange(&controller_healthy[controller], 0, 0);
                if (healthy != 0)
                {
                    report_and_exit();
                }
            }
        }
    }
    Os_BackendRequestShutdown(error);
    Sleep(INFINITE);
    ExitProcess(E_OS_STATE);
}

OS_MEMMAP void Os_BackendRequestShutdown(StatusType error)
{
    Os_HostCaptureBeforeClose(error);
    Os_TimeClose();
    Os_MailboxClose();
    if (((uint32)InterlockedOr(&activation_admission, 2) & 2u) == 0u)
    {
        (void)Os_HostAtomicExchange(&shutdown_reason, error);
        (void)InterlockedExchange(&os_backend_ready, 0);
        if (InterlockedCompareExchange(&controller_healthy[0], 0, 0) == 0)
        {
            if (InterlockedCompareExchange(&controller_healthy[1], 0, 0) == 0)
            {
                report_and_exit();
            }
        }
        /* Wake control before publishing Os_Closing: a dispatch that stops this Task
         * after the publication never resumes it, so the wake-up would be lost. */
        if (Os_HostSetEvent(
                (InterlockedCompareExchange(&controller_healthy[0], 0, 0) != 0)
                    ? close_event
                    : backup_event) == 0)
        {
            ExitProcess(E_OS_STATE);
        }
        (void)InterlockedExchange(&Os_Closing, 1);
    }
}

OS_MEMMAP void Os_BackendAssert(const char *file, sint32 line)
{
    (void)file;
    (void)line;
    Os_BackendShutdown(E_OS_STATE);
}

OS_MEMMAP HANDLE
Os_PortEvent(LPSECURITY_ATTRIBUTES attributes, BOOL manual, BOOL initial, LPCSTR name)
{
    HANDLE result;
    ++resource_calls;
    result = OS_RESOURCE_CREATE(CreateEventA(attributes, manual, initial, name));
    if (result == NULL)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    ++os_backend_events;
    return result;
}

OS_MEMMAP HANDLE Os_PortMutex(LPSECURITY_ATTRIBUTES attributes, BOOL owner, LPCSTR name)
{
    HANDLE result;
    ++resource_calls;
    result = OS_RESOURCE_CREATE(CreateMutexA(attributes, owner, name));
    if (result == NULL)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    ++mutexes;
    return result;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#ifdef __linux__
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static HANDLE Os_PortThread(
    LPSECURITY_ATTRIBUTES  attributes,
    SIZE_T                 stack,
    LPTHREAD_START_ROUTINE start,
    LPVOID                 argument,
    DWORD                  flags,
    LPDWORD                id)
{
    HANDLE result = NULL;
    if (attributes == NULL)
    {
        ++resource_calls;
        result = OS_RESOURCE_CREATE(Os_HostCreateActor(stack, start, argument, flags, id, 0));
    }
    if (result == NULL)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    ++threads;
    return result;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_BackendStackFault(char failed_role)
{
    Os_TimeClose();
    Os_MailboxClose();
    (void)InterlockedOr(&activation_admission, 2);
    (void)InterlockedExchange(&os_backend_ready, 0);
    (void)Os_HostAtomicExchange(&shutdown_reason, E_OS_STACKFAULT);
    if (failed_role == 'C')
    {
        (void)InterlockedExchange(&controller_healthy[0], 0);
    }
    else if (failed_role == 'D')
    {
        (void)InterlockedExchange(&controller_healthy[1], 0);
    }
    else
    {
        /* A Task, ISR or startup fault leaves both controller health states intact. */
    }
    if (InterlockedCompareExchange(&controller_healthy[0], 0, 0) == 0)
    {
        if (InterlockedCompareExchange(&controller_healthy[1], 0, 0) == 0)
        {
            Os_StackFatalExit();
        }
    }
    if (Os_HostSetEvent(
            (InterlockedCompareExchange(&controller_healthy[0], 0, 0) != 0) ? close_event
                                                                            : backup_event) == 0)
    {
        ExitProcess(E_OS_STACKFAULT);
    }
    (void)InterlockedExchange(&Os_Closing, 1);
    Sleep(INFINITE);
    ExitProcess(E_OS_STACKFAULT);
}

/* MR12 DIR 4.12 VIOLATION: Win32 reserves the physical actor stack used by preemption and ARTI;
 * failed creation enters shutdown before the handle can be used. */
OS_MEMMAP static HANDLE Os_PortThread(
    LPSECURITY_ATTRIBUTES  attributes,
    SIZE_T                 stack,
    LPTHREAD_START_ROUTINE start,
    LPVOID                 argument,
    DWORD                  flags,
    LPDWORD                id)
{
    HANDLE result;
    ++resource_calls;
    result = OS_RESOURCE_CREATE(Os_HostCreateThread(attributes, stack, start, argument, flags, id));
    if (result == NULL)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    ++threads;
    return result;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static DWORD WINAPI native_task_start(void *argument)
{
    Os_NativeTaskStartType *start = NULL;
    for (uint32 index = 0u; index < (OS_MAX_TASKS + 2u); ++index)
    {
        if (argument == &native_starts[index])
        {
            start = &native_starts[index];
            break;
        }
    }
    if (start == NULL)
    {
        ExitProcess(E_OS_STATE);
    }
    /* Creation publishes the handle and accounting before registration may fail. */
    if (WaitForSingleObject(start->gate, INFINITE) != (DWORD)WAIT_OBJECT_0)
    {
        ExitProcess(E_OS_STATE);
    }
    if (Os_StackRegister(start->role) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    Os_StackRecordBuffer(start->buffer_top);
    if (start->entry == &Os_BackendTaskEntry)
    {
        const uint32 index = Os_BackendTaskSlot(start->argument);
        configASSERT(index < Os_Config->task_count);
        Os_ArtiTaskStacks[index]   = Os_StackCurrent();
        Os_ArtiTaskContexts[index] = Os_StackSavedContext(Os_ArtiTaskStacks[index]);
    }
    if (Os_HostSetEvent(start->registered) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (WaitForSingleObject(start->gate, INFINITE) != (DWORD)WAIT_OBJECT_0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (start->entry == &Os_BackendTaskEntry)
    {
        Os_PortTaskLoop(start->entry, start->argument);
    }
    start->entry(start->argument);
    Os_BackendShutdown(E_OS_STATE);
}

OS_MEMMAP HANDLE
Os_PortTaskThread(TaskFunction_t code, void *argument, const StackType_t *buffer_top)
{
    Os_NativeTaskStartType *start;
    HANDLE                  thread;
    CONTEXT                 context;
    if (task_thread_count >= (OS_MAX_TASKS + 2u))
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    start             = &native_starts[task_thread_count];
    start->entry      = code;
    start->argument   = argument;
    start->buffer_top = buffer_top;
    start->role = (char)((code == &Os_BackendTaskEntry) ? 'T' : ((code == &bootstrap) ? 'B' : 'I'));
    start->registered = Os_PortEvent(NULL, 0, 0, NULL);
    start->gate       = Os_PortEvent(NULL, 0, 0, NULL);
    thread            = Os_PortThread(
        NULL,
        Os_Config->host_stack_reserve,
        &native_task_start,
        start,
        STACK_SIZE_PARAM_IS_A_RESERVATION,
        NULL);
    task_threads[task_thread_count] = thread;
    ++task_thread_count;
    if (Os_HostSetEvent(start->gate) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (WaitForSingleObject(start->registered, 5000u) != (DWORD)WAIT_OBJECT_0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (SuspendThread(thread) == (DWORD)-1)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    context.ContextFlags = CONTEXT_CONTROL;
    if (GetThreadContext(thread, &context) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    Os_StackObserve(thread, &context);
    if (Os_HostSetEvent(start->gate) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    return thread;
}

OS_MEMMAP void Os_PortResumeThread(HANDLE thread)
{
    CONTEXT context;
    context.ContextFlags = CONTEXT_CONTROL;
    if (GetThreadContext(thread, &context) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    Os_StackObserve(thread, &context);
    if (resume_native_thread(thread) == (DWORD)-1)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
}

OS_MEMMAP void vApplicationIdleHook(void)
{
    Os_StackCheck();
    Os_HookObserveIdle();
    Os_HookObserveIdleStack();
    /* Give the host CPU back: the interrupt thread suspends this thread to switch
     * Tasks, so nothing waits on the idle loop. Spinning would occupy a host CPU
     * per ECU process and delay the tick handoff threads under parallel load. */
    Sleep(1u);
}

OS_MEMMAP static void bootstrap(void *argument)
{
    uint32 i;
    (void)argument;
    if ((Os_Config->interrupts != NULL) && (Os_Config->interrupts->entries != NULL))
    {
        for (i = 2u; i < OS_MAX_INTERRUPTS; ++i)
        {
            if (Os_Config->interrupts->entries[i] != NULL)
            {
                vPortSetInterruptHandler((uint32)i, &Os_BackendConfiguredInterrupt);
            }
        }
    }
    Os_HookInvoke(&StartupHook, OS_HOOK_STARTUP);
    if (Os_IntegrationTimingAuthorized() == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    taskENTER_CRITICAL();
    Os_BackendResumeAutostartTasks(startup_mode);
    Os_TimeAutostart(startup_mode);
    Os_ScheduleAutostart(startup_mode);
    (void)InterlockedExchange(&os_backend_ready, 1);
    Os_BackendArtiObserveTasks();
    Os_TargetTrace((uint8)'R');
    Os_HookObserveTransition();
    taskEXIT_CRITICAL();
    vTaskSuspend(NULL);
    Os_BackendShutdown(E_OS_STATE);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#ifdef __linux__
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static void prepare_native_runtime(void)
{
    Os_StackPrepare();
    if (Os_PortRestartPrepare() == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
}

OS_MEMMAP static void bind_main_thread(void)
{
}

OS_MEMMAP void Os_BackendSetDispatcher(void)
{
    if (DuplicateHandle(
            GetCurrentProcess(),
            GetCurrentThread(),
            GetCurrentProcess(),
            &main_thread,
            0u,
            0,
            DUPLICATE_SAME_ACCESS) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    Os_StackInit();
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static void prepare_native_runtime(void)
{
    Os_StackInit();
}

OS_MEMMAP static void bind_main_thread(void)
{
    if (DuplicateHandle(
            GetCurrentProcess(),
            GetCurrentThread(),
            GetCurrentProcess(),
            &main_thread,
            0u,
            0,
            DUPLICATE_SAME_ACCESS) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static void start_controllers(void)
{
    close_event              = Os_PortEvent(NULL, 0, 0, NULL);
    backup_event             = Os_PortEvent(NULL, 0, 0, NULL);
    controller_registered[0] = Os_PortEvent(NULL, 0, 0, NULL);
    controller_registered[1] = Os_PortEvent(NULL, 0, 0, NULL);
    control_thread =
        Os_PortThread(NULL, 262144u, &control_actor, NULL, STACK_SIZE_PARAM_IS_A_RESERVATION, NULL);
    backup_thread = Os_PortThread(
        NULL,
        262144u,
        &control_actor,
        (void *)&backup_thread,
        STACK_SIZE_PARAM_IS_A_RESERVATION,
        NULL);
    if (WaitForMultipleObjects(2u, controller_registered, 1, 5000u) != (DWORD)WAIT_OBJECT_0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (InterlockedCompareExchange(&controller_healthy[0], 0, 0) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (InterlockedCompareExchange(&controller_healthy[1], 0, 0) == 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
}

OS_MEMMAP void Os_BackendStart(AppModeType mode)
{
    Os_TargetTrace((uint8)'I');
    read_resource_failure();
    if (InterlockedCompareExchange(&os_backend_started, 1, 0) != 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    if ((Os_Config == NULL) || ((mode != 1u) && (mode != 2u)))
    {
        Os_BackendShutdown(E_OS_VALUE);
    }
    if ((Os_Config->input_event != 0u) &&
        ((Os_Config->tasks[Os_BackendTaskIndex(Os_Config->input_task)].autostart_modes & mode) ==
         0u))
    {
        Os_BackendShutdown(E_OS_VALUE);
    }
    startup_mode = mode;
    Os_TimeInit(mode);
    prepare_native_runtime();
    Os_MailboxInstall();
    bind_main_thread();
    start_controllers();
    Os_BackendCreateTasks(mode, &bootstrap);
    vTaskStartScheduler();
    Os_BackendShutdown(E_OS_STATE);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
