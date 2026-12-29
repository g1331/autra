/*
 * FreeRTOS Kernel V11.3.1
 * Copyright (C) 2020 Cambridge Consultants Ltd.
 *
 * SPDX-License-Identifier: MIT
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * https://www.FreeRTOS.org
 * https://github.com/FreeRTOS
 */
/* Controlled POSIX host: native task stacks, one persistent ISR dispatcher,
 * explicit ticks, and bounded signal-park acknowledgement. The kernel's
 * ready list remains the sole task selector. */
#include "Os_Backend.h"
#include "Os_Stack.h"
#include "Os_HostLinux.h"
#include "FreeRTOS.h"
#include "task.h"

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#define PORT_INTERRUPT_COUNT 32u

typedef struct {
    HANDLE thread;
    HANDLE yielded;
} PortTask;

static HANDLE interrupt_gate;
static HANDLE interrupt_event;
static HANDLE dispatcher_registered;
static volatile uint32_t pending;
static uint32_t disabled_sources;
static volatile BaseType_t port_running;
volatile BaseType_t xInsideInterrupt;
static __thread uint32_t critical_nesting;

static PortTask selected_task(void)
{
    PortTask state;
    unsigned char *destination = (unsigned char *)&state;
    const volatile unsigned char *source =
        (const volatile unsigned char *)pxTaskOsPortStack(xTaskGetCurrentTaskHandle());
    size_t index;
    for (index = 0u; index < sizeof(state); ++index) {
        destination[index] = source[index];
    }
    return state;
}

static uint32_t yield_interrupt(void)
{
    return pdTRUE;
}

static uint32_t tick_interrupt(void)
{
    uint32_t switched = 0u;
    configASSERT(port_running != pdFALSE);
    if (Os_TimeBeginTick() != 0) {
        switched = (uint32_t)xTaskIncrementTick();
    }
    return switched;
}

sint32 Os_PortInterruptSourceEnabled(uint32 interrupt)
{
    return ((interrupt < PORT_INTERRUPT_COUNT) &&
            ((disabled_sources & ((uint32_t)1u << interrupt)) == 0u)) ? 1 : 0;
}

sint32 Os_PortInterruptSourceControl(uint32 interrupt, uint32 operation, boolean clear)
{
    uint32_t bit;
    if ((interrupt <= OS_CONTROLLED_TICK_INTERRUPT) || (interrupt >= PORT_INTERRUPT_COUNT) ||
        (Os_InterruptVectorTable[interrupt] == NULL)) {
        return 0;
    }
    bit = (uint32_t)1u << interrupt;
    if (((operation == 0u) && ((disabled_sources & bit) != 0u)) ||
        ((operation == 1u) && ((disabled_sources & bit) == 0u))) {
        return 2;
    }
    if (operation == 0u) {
        disabled_sources |= bit;
    } else if (operation == 1u) {
        if (clear) {
            pending &= ~bit;
        }
        disabled_sources &= ~bit;
        if ((pending & bit) != 0u) {
            if (Os_HostSetEvent(interrupt_event) == 0) {
                Os_BackendShutdown(E_OS_STATE);
            }
        }
    } else if (operation == 2u) {
        pending &= ~bit;
    } else {
        return 0;
    }
    return 1;
}

static uint32_t next_interrupt(uint32_t seen, unsigned minimum_priority, int nested)
{
    uint32_t chosen = PORT_INTERRUPT_COUNT;
    unsigned priority = minimum_priority;
    uint32_t index;
    for (index = 0u; index < PORT_INTERRUPT_COUNT; ++index) {
        const uint32_t bit = (uint32_t)1u << index;
        const unsigned candidate = Os_BackendInterruptPriority(index);
        if ((pending & ~seen & bit) != 0u) {
            if (Os_BackendInterruptEnabled(index) != 0) {
                if ((nested == 0) && (index == portINTERRUPT_YIELD)) {
                    return index;
                }
                if (candidate > priority) {
                    chosen = index;
                    priority = candidate;
                }
            }
        }
    }
    return chosen;
}

static uint32_t run_interrupt(uint32_t interrupt)
{
    uint32_t requested = 0u;
    pending &= ~((uint32_t)1u << interrupt);
    if (Os_InterruptVectorTable[interrupt] != NULL) {
        Os_StackCheck();
        Os_BackendInterruptEnter(interrupt);
        requested = Os_InterruptVectorTable[interrupt]();
        Os_StackCheck();
        Os_BackendInterruptLeave();
    }
    return requested;
}

void Os_PortDispatchNested(void)
{
    const Os_NativeStackType *stack = Os_StackCurrent();
    const unsigned outer = Os_BackendCurrentInterrupt();
    if ((stack != NULL) && (stack->role == 'S') && (outer < PORT_INTERRUPT_COUNT) &&
        (outer != portINTERRUPT_YIELD) && (critical_nesting == 0u)) {
        uint32_t seen = 0u;
        uint32_t interrupt = next_interrupt(seen, Os_BackendInterruptPriority(outer), 1);
        while (interrupt < PORT_INTERRUPT_COUNT) {
            const uint32_t requested = run_interrupt(interrupt);
            seen |= (uint32_t)1u << interrupt;
            if ((requested != 0u) && (Os_BackendInterruptMaySchedule(interrupt) != 0)) {
                Os_BackendRequestIsrReschedule();
            }
            interrupt = next_interrupt(seen, Os_BackendInterruptPriority(outer), 1);
        }
    }
}

static void dispatch(void)
{
    uint32_t seen = 0u;
    uint32_t switched = 0u;
    uint32_t interrupt;
    PortTask task = selected_task();
    CONTEXT context;
    if (Os_PortSuspendThread(task.thread) == (DWORD)-1) {
        Os_BackendShutdown(E_OS_STATE);
    }
    context.ContextFlags = CONTEXT_CONTROL;
    if (Os_PortGetThreadContext(task.thread, &context) == FALSE) {
        Os_BackendShutdown(E_OS_STATE);
    }
    Os_StackObserve(task.thread, &context);
    __atomic_store_n(&xInsideInterrupt, pdTRUE, __ATOMIC_SEQ_CST);
    interrupt = next_interrupt(seen, 0u, 0);
    while (interrupt < PORT_INTERRUPT_COUNT) {
        const uint32_t requested = run_interrupt(interrupt);
        seen |= (uint32_t)1u << interrupt;
        if (Os_BackendInterruptMaySchedule(interrupt) != 0) {
            uint32_t schedule = requested;
            if (schedule == 0u) {
                schedule = (uint32_t)Os_BackendTakeIsrReschedule();
            }
            if (schedule != 0u) {
                switched |= (uint32_t)1u << interrupt;
            }
        }
        interrupt = next_interrupt(seen, 0u, 0);
    }
    if (switched != 0u) {
        vTaskSwitchContext();
    }
    task = selected_task();
    if (InterlockedCompareExchange(&Os_Closing, 0, 0) == 0) {
        if (Os_HostSetEvent(task.yielded) == 0) {
            Os_BackendShutdown(E_OS_STATE);
        }
        Os_PortResumeThread(task.thread);
    }
#ifdef OS_TIME_TESTS
    Os_TimeTestDispatchFinishing();
#endif
    __atomic_store_n(&xInsideInterrupt, pdFALSE, __ATOMIC_SEQ_CST);
}

static DWORD WINAPI dispatcher_start(void *argument)
{
    (void)argument;
    Os_BackendSetDispatcher();
    vPortSetInterruptHandler(portINTERRUPT_YIELD, &yield_interrupt);
    vPortSetInterruptHandler(portINTERRUPT_TICK, &tick_interrupt);
    port_running = pdTRUE;
    Os_PortResumeThread(selected_task().thread);
    if (Os_HostSetEvent(dispatcher_registered) == 0) {
        Os_BackendShutdown(E_OS_STATE);
    }
    for (;;) {
        DWORD ready = WaitForSingleObject(interrupt_event, 100u);
        if ((ready != WAIT_OBJECT_0) && (ready != WAIT_TIMEOUT)) {
            Os_BackendShutdown(E_OS_STATE);
        }
        if (port_running == pdFALSE) {
            continue; /* Healthy control performs the independent fault-stop. */
        }
        if (ready == WAIT_OBJECT_0) {
            if (WaitForSingleObject(interrupt_gate, 2000u) != WAIT_OBJECT_0) {
                Os_BackendShutdown(E_OS_STATE);
            }
            dispatch();
            if (ReleaseMutex(interrupt_gate) == 0) {
                Os_BackendShutdown(E_OS_STATE);
            }
#ifdef OS_TIME_TESTS
            Os_TimeTestDispatchUnlocked();
#endif
        }
    }
    return 0u;
}

StackType_t *pxPortInitialiseStack(
    StackType_t *pxTopOfStack, TaskFunction_t pxCode, void *pvParameters)
{
    const ptrdiff_t state_words = ((ptrdiff_t)sizeof(PortTask) + (ptrdiff_t)sizeof(StackType_t) - 1) /
                                 (ptrdiff_t)sizeof(StackType_t);
    StackType_t *storage = &pxTopOfStack[-state_words];
    PortTask state;
    state.yielded = Os_PortEvent(NULL, FALSE, FALSE, NULL);
    state.thread = Os_PortTaskThread(pxCode, pvParameters, pxTopOfStack);
    configASSERT((state.yielded != NULL) && (state.thread != NULL));
    (void)memcpy((unsigned char *)storage, (const unsigned char *)&state, sizeof(state));
    return storage;
}

BaseType_t xPortStartScheduler(void)
{
    interrupt_gate = Os_PortMutex(NULL, FALSE, NULL);
    interrupt_event = Os_PortEvent(NULL, FALSE, FALSE, NULL);
    dispatcher_registered = Os_PortEvent(NULL, FALSE, FALSE, NULL);
    if ((interrupt_gate == NULL) || (interrupt_event == NULL) || (dispatcher_registered == NULL)) {
        Os_BackendShutdown(E_OS_STATE);
    }
    const HANDLE dispatcher_thread = Os_HostCreateActor(
        262144u, &dispatcher_start, NULL, STACK_SIZE_PARAM_IS_A_RESERVATION, NULL, 0);
    if (dispatcher_thread == NULL) {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (WaitForSingleObject(dispatcher_registered, 5000u) != WAIT_OBJECT_0) {
        Os_BackendShutdown(E_OS_STATE);
    }
    if (WaitForSingleObject(dispatcher_thread, INFINITE) != WAIT_OBJECT_0) {
        Os_BackendShutdown(E_OS_STATE);
    }
    return pdFALSE;
}

void vPortEndScheduler(void)
{
    port_running = pdFALSE;
    if (interrupt_event != NULL) {
        if (Os_HostSetEvent(interrupt_event) == 0) {
            Os_BackendShutdown(E_OS_STATE);
        }
    }
}

void vPortEnterCritical(void)
{
    if (port_running != pdFALSE) {
        if (WaitForSingleObject(interrupt_gate, INFINITE) != WAIT_OBJECT_0) {
            Os_BackendShutdown(E_OS_STATE);
        }
    }
    ++critical_nesting;
}

void vPortExitCritical(void)
{
    const Os_NativeStackType *actor = Os_StackCurrent();
    if (critical_nesting == 0u) {
        Os_BackendShutdown(E_OS_STATE);
    }
    --critical_nesting;
    if (port_running != pdFALSE) {
        HANDLE handoff = NULL;
        if (critical_nesting == 0u) {
            if (__atomic_load_n(&xInsideInterrupt, __ATOMIC_SEQ_CST) != pdFALSE) {
                Os_PortDispatchNested();
            }
        }
        bool publish = false;
        if (critical_nesting == 0u) {
            if (pending != 0u) {
                publish = __atomic_load_n(&xInsideInterrupt, __ATOMIC_SEQ_CST) == pdFALSE;
            }
        }
        if (publish) {
            if ((actor != NULL) &&
                ((actor->role == 'T') || (actor->role == 'I') || (actor->role == 'B'))) {
                handoff = selected_task().yielded;
                if (ResetEvent(handoff) == 0) {
                    Os_BackendShutdown(E_OS_STATE);
                }
            }
            if (Os_HostSetEvent(interrupt_event) == 0) {
                Os_BackendShutdown(E_OS_STATE);
            }
        }
        if (ReleaseMutex(interrupt_gate) == 0) {
            Os_BackendShutdown(E_OS_STATE);
        }
        if (handoff != NULL) {
            if (WaitForSingleObject(handoff, INFINITE) != WAIT_OBJECT_0) {
                Os_BackendShutdown(E_OS_STATE);
            }
        }
    }
}

UBaseType_t xPortSetInterruptMask(void)
{
    UBaseType_t previous = critical_nesting;
    vPortEnterCritical();
    return previous;
}

void vPortClearInterruptMask(UBaseType_t mask)
{
    configASSERT(critical_nesting == (mask + 1u));
    vPortExitCritical();
}

static void post_interrupt(uint32_t interrupt, int wait_for_dispatch)
{
    const Os_NativeStackType *actor = Os_StackCurrent();
    bool refused = interrupt >= PORT_INTERRUPT_COUNT;
    if (!refused) {
        refused = port_running == pdFALSE;
    }
    if (refused) {
        return;
    }
    if (WaitForSingleObject(interrupt_gate, INFINITE) != WAIT_OBJECT_0) {
        Os_BackendShutdown(E_OS_STATE);
    }
    pending |= (uint32_t)1u << interrupt;
    if ((actor != NULL) && (actor->role == 'S')) {
        Os_PortDispatchNested();
    }
    if (Os_HostSetEvent(interrupt_event) == 0) {
        Os_BackendShutdown(E_OS_STATE);
    }
    if ((wait_for_dispatch != 0) && (actor != NULL) &&
        ((actor->role == 'T') || (actor->role == 'I') || (actor->role == 'B')) &&
        (critical_nesting == 0u)) {
        const PortTask task = selected_task();
        if (ResetEvent(task.yielded) == 0) {
            Os_BackendShutdown(E_OS_STATE);
        }
        if (ReleaseMutex(interrupt_gate) == 0) {
            Os_BackendShutdown(E_OS_STATE);
        }
        if (WaitForSingleObject(task.yielded, INFINITE) != WAIT_OBJECT_0) {
            Os_BackendShutdown(E_OS_STATE);
        }
        return;
    }
    if (ReleaseMutex(interrupt_gate) == 0) {
        Os_BackendShutdown(E_OS_STATE);
    }
}

void vPortGenerateSimulatedInterrupt(uint32_t interrupt)
{
    post_interrupt(interrupt, 1);
}

void Os_PosixPostInterrupt(uint32_t interrupt)
{
    post_interrupt(interrupt, 0);
}

void vPortSetInterruptHandler(uint32_t interrupt, uint32_t (*handler)(void))
{
    if (interrupt >= PORT_INTERRUPT_COUNT) {
        Os_BackendShutdown(E_OS_ID);
    }
    if (((interrupt == portINTERRUPT_YIELD) && (handler != &yield_interrupt)) ||
        ((interrupt == portINTERRUPT_TICK) && (handler != &tick_interrupt)) ||
        ((interrupt > portINTERRUPT_TICK) && (Os_BackendInterruptPriority(interrupt) == 0u)) ||
        (Os_MailboxHandlerAllowed(interrupt, handler) == 0) ||
        (Os_BackendHandlerAllowed(interrupt, handler) == 0)) {
        Os_BackendShutdown(E_OS_ACCESS);
    }
    if (interrupt_gate != NULL) {
        if (WaitForSingleObject(interrupt_gate, INFINITE) != WAIT_OBJECT_0) {
            Os_BackendShutdown(E_OS_STATE);
        }
    }
    Os_InterruptVectorTable[interrupt] = handler;
    if (interrupt_gate != NULL) {
        if (ReleaseMutex(interrupt_gate) == 0) {
            Os_BackendShutdown(E_OS_STATE);
        }
    }
}

/* MR12 RULE 8.7 VIOLATION: Retain the fixed kernel lifecycle hook; unsupported task deletion stops the OS. */
void vPortCloseRunningThread(void *task, volatile BaseType_t *pending_yield)
{
    (void)task;
    (void)pending_yield;
    Os_BackendShutdown(E_OS_STATE); /* Dynamic task deletion is not configured. */
}

/* MR12 RULE 8.7 VIOLATION: Retain the fixed kernel lifecycle hook; unsupported task deletion stops the OS. */
void vPortDeleteThread(void *task)
{
    (void)task;
    Os_BackendShutdown(E_OS_STATE);
}
