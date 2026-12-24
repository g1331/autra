/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_TaskQueue.c
 *  @module    Os  (OS / Runtime)
 *  @brief     Task TCB storage, activation FIFO ledger, switching hooks and
 *             ARTI task state.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "Os_BackendInternal.h"
#include "Os_PortRestart.h"
#include <string.h>

#define OS_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Os_MemMap.h"
OS_MEMMAP static StaticTask_t
    task_memory[OS_MAX_TASKS + 2u]; /**< Native Task TCBs; kernel port lock; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_TaskQueue.c -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_TaskQueue.c -> Os_MemMap.h: incompatible AUTOSAR release"
#endif

#define OS_START_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"
OS_MEMMAP static StackType_t
    task_buffers[OS_MAX_TASKS + 2u][512]; /**< Kernel-owned 512-word buffers; no Init reset. */

OS_MEMMAP static Os_ActivationQueueType
    activations[OS_MAX_TASKS]; /**< Activation FIFO ledger; OS port lock; no Init reset. */

OS_MEMMAP static uint64
    ready_sequences[OS_MAX_TASKS]; /**< Live rebased ready stamps; OS port lock; no Init reset. */

OS_MEMMAP static uint64 request_sequence; /**< Live rebased FIFO stamp; port lock; no Init reset. */

OS_MEMMAP Os_ArtiTaskStateType
    Os_ArtiTasks[OS_MAX_TASKS]; /**< Observed Task state; OS port lock; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"

#define OS_START_SEC_VAR_CLEARED_PTR
#include "Os_MemMap.h"
OS_MEMMAP static TaskHandle_t
    task_handles[OS_MAX_TASKS]; /**< Bootstrap-published Task handles; no Init reset. */

OS_MEMMAP const struct Os_NativeStackType
    *Os_ArtiTaskStacks[OS_MAX_TASKS]; /**< Observed stack pointers; port lock; no Init reset. */

OS_MEMMAP const void
    *Os_ArtiTaskContexts[OS_MAX_TASKS]; /**< Observed context pointers; port lock; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_PTR
#include "Os_MemMap.h"

#define OS_START_SEC_VAR_INIT_32
#include "Os_MemMap.h"
OS_MEMMAP static uint32 running_hook_task =
    OS_MAX_TASKS; /**< RUNNING hook identity; OS port lock; no Init reset. */
#define OS_STOP_SEC_VAR_INIT_32
#include "Os_MemMap.h"

#define OS_START_SEC_VAR_INIT_8
#include "Os_MemMap.h"
OS_MEMMAP TaskType Os_ArtiRunningTask =
    INVALID_TASK; /**< Observed RUNNING Task; port lock; no Init reset. */
#define OS_STOP_SEC_VAR_INIT_8
#include "Os_MemMap.h"

#define OS_START_SEC_VAR_CLEARED_8
#include "Os_MemMap.h"
OS_MEMMAP static uint8
    arti_completed[OS_MAX_TASKS]; /**< Completion observation flags; port lock; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_8
#include "Os_MemMap.h"

typedef struct
{
    uint64 *slot;
    uint64  previous;
} Os_OrderReferenceType;

/* Normalize only live metadata order stamps. This never chooses a runnable task;
 * the existing kernel ready-list policy remains the only selector. */
#define OS_START_SEC_VAR_CLEARED_PTR
#include "Os_MemMap.h"
/* MR12 RULE 8.9 VIOLATION: Explicit VAR mapping requires file-static scope under SWS_MemMap_00023.
 */
OS_MEMMAP static Os_OrderReferenceType
    rebase_entries[OS_MAX_TASKS * (OS_MAX_ACTIVATIONS + 1u)]; /**< Persistent function-owned state;
                                                                 existing caller/port
                                                                 synchronization; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_PTR
#include "Os_MemMap.h"

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static void Os_BackendMissingEnd(void);

OS_MEMMAP uint32 Os_BackendTaskSlot(const StaticTask_t *memory)
{
    uint32 i = 0u;
    while ((i < Os_Config->task_count) && (&task_memory[i] != memory))
    {
        ++i;
    }
    return i;
}

OS_MEMMAP uint32 Os_BackendTaskIndex(TaskType id)
{
    uint32 i;
    for (i = 0u; i < Os_Config->task_count; ++i)
    {
        if (Os_Config->tasks[i].id == id)
        {
            return i;
        }
    }
    return OS_MAX_TASKS;
}

OS_MEMMAP TaskHandle_t Os_BackendTaskHandle(uint32 index)
{
    return task_handles[index];
}

OS_MEMMAP uint32 Os_BackendActivationCount(uint32 index)
{
    return activations[index].count;
}

OS_MEMMAP void Os_BackendClearReadySequence(uint32 index)
{
    ready_sequences[index] = 0u;
}

OS_MEMMAP uint32 Os_BackendCurrentTaskIndex(void)
{
    const Os_NativeStackType *stack  = Os_StackCurrent();
    uint32                    result = OS_MAX_TASKS;
    if ((stack != NULL) && (stack->role == 'T'))
    {
        if (Os_BackendReady() != 0)
        {
            for (uint32 index = 0u; index < Os_Config->task_count; ++index)
            {
                if (task_handles[index] == xTaskGetCurrentTaskHandle())
                {
                    result = index;
                    break;
                }
            }
        }
    }
    return result;
}

OS_MEMMAP sint32 Os_BackendServiceContext(void)
{
    const Os_NativeStackType *stack = Os_StackCurrent();
    Os_BackendGuardService();
    if (stack == NULL)
    {
        return 0;
    }
    if (Os_HookQueryContext() != 0)
    {
        return 1;
    }
    if (Os_BackendReady() == 0)
    {
        return 0;
    }
    if (stack->role == 'T')
    {
        return 1;
    }
    if (stack->role == 'S')
    {
        const uint32 isr = Os_BackendCurrentIsrValue();
        return ((isr >= 32u) || ((Os_Config->category1_isrs & ((uint32)1u << isr)) == 0u)) ? 1 : 0;
    }
    return 0;
}

OS_MEMMAP sint32 Os_BackendTaskOwner(TaskType id)
{
    const uint32 index = Os_BackendCurrentTaskIndex();
    if (index == OS_MAX_TASKS)
    {
        return 0;
    }
    return (Os_Config->tasks[index].id == id) ? 1 : -1;
}

OS_MEMMAP sint32 Os_BackendInputOwner(void)
{
    return Os_BackendTaskOwner(Os_Config->input_task);
}

OS_MEMMAP StatusType Os_BackendTaskId(TaskRefType id)
{
    if (Os_BackendServiceContext() == 0)
    {
        return E_OS_CALLEVEL;
    }
    taskENTER_CRITICAL();
    Os_BackendGuardService();
    *id = INVALID_TASK;
    for (uint32 i = 0u; i < Os_Config->task_count; ++i)
    {
        if (task_handles[i] == xTaskGetCurrentTaskHandle())
        {
            if (eTaskGetState(task_handles[i]) == eRunning)
            {
                *id = Os_Config->tasks[i].id;
                break;
            }
        }
    }
    taskEXIT_CRITICAL();
    Os_BackendGuardService();
    return E_OK;
}

OS_MEMMAP static void rebase_orders(void)
{
    uint32 i;
    uint32 j;
    uint32 count    = 0u;
    uint64 previous = 0u;
    uint64 rank     = 0u;
    for (i = 0u; i < Os_Config->task_count; ++i)
    {
        Os_ActivationQueueType *queue = &activations[i];
        for (j = 0u; j < queue->count; ++j)
        {
            uint64 *slot     = &queue->requests[(queue->head + j) % OS_MAX_ACTIVATIONS];
            uint32  position = count;
            while ((position > 0u) && (rebase_entries[position - 1u].previous > *slot))
            {
                rebase_entries[position] = rebase_entries[position - 1u];
                --position;
            }
            rebase_entries[position].slot     = slot;
            rebase_entries[position].previous = *slot;
            ++count;
        }
        if (ready_sequences[i] != 0u)
        {
            uint32 position = count;
            while ((position > 0u) && (rebase_entries[position - 1u].previous > ready_sequences[i]))
            {
                rebase_entries[position] = rebase_entries[position - 1u];
                --position;
            }
            rebase_entries[position].slot     = &ready_sequences[i];
            rebase_entries[position].previous = ready_sequences[i];
            ++count;
        }
    }
    for (j = 0u; j < count; ++j)
    {
        if (rebase_entries[j].previous != previous)
        {
            ++rank;
            previous = rebase_entries[j].previous;
        }
        *rebase_entries[j].slot = rank;
    }
    for (i = 0u; i < Os_Config->task_count; ++i)
    {
        if (activations[i].count != 0u)
        {
            vTaskOsSetReadySequence(task_handles[i], ready_sequences[i]);
        }
    }
    request_sequence = rank;
}

OS_MEMMAP uint64 Os_BackendNextReadySequence(uint32 index)
{
    if (request_sequence == UINT64_MAX)
    {
        rebase_orders();
    }
    ++request_sequence;
    ready_sequences[index] = request_sequence;
    return ready_sequences[index];
}

OS_MEMMAP static void append_activation(uint32 index)
{
    Os_ActivationQueueType *queue = &activations[index];
    const uint32            tail  = (queue->head + queue->count) % OS_MAX_ACTIVATIONS;
    if (queue->count == 0u)
    {
        Os_BackendResetTaskEvents(index);
        ready_sequences[index] = request_sequence + 1u;
    }
    ++request_sequence;
    queue->requests[tail] = request_sequence;
    ++queue->count;
}

OS_MEMMAP void Os_BackendLeaveRunning(uint32 index)
{
    if ((running_hook_task == index) && (index < OS_MAX_TASKS))
    {
        if ((InterlockedCompareExchange(&Os_Closing, 0, 0) == 0) && (Os_Config->hooks != NULL))
        {
            Os_HookInvoke(Os_Config->hooks->post_task, OS_HOOK_POST);
        }
        running_hook_task = OS_MAX_TASKS;
    }
}

OS_MEMMAP void Os_BackendBeforeSelect(const void *current, const void *next)
{
    if (current != next)
    {
        if (Os_TargetReady() != 0)
        {
            if (InterlockedCompareExchange(&Os_Closing, 0, 0) == 0)
            {
                for (uint32 i = 0u; i < Os_Config->task_count; ++i)
                {
                    if (task_handles[i] == current)
                    {
                        Os_BackendLeaveRunning(i);
                        break;
                    }
                }
            }
        }
    }
}

OS_MEMMAP void Os_BackendOnSwitch(void)
{
    if (Os_TargetReady() != 0)
    {
        Os_BackendArtiObserveTasks();
        uint32 i;
        for (i = 0u; i < Os_Config->task_count; ++i)
        {
            if (task_handles[i] == xTaskGetCurrentTaskHandle())
            {
                Os_BackendAcquireInternal(i);
                Os_BackendArtiObserveTasks();
                if (running_hook_task != i)
                {
                    if (InterlockedCompareExchange(&Os_Closing, 0, 0) == 0)
                    {
                        running_hook_task = i;
                        if (Os_Config->hooks != NULL)
                        {
                            Os_HookInvoke(Os_Config->hooks->pre_task, OS_HOOK_PRE);
                        }
                    }
                }
                break;
            }
        }
    }
    Os_HookObserveTransition();
}

OS_MEMMAP static TaskStateType native_task_state(uint32 index)
{
    /* A self-suspend inside the critical section defers the native switch.
     * Its waiting predicate is already committed even while it is current. */
    if (Os_BackendTaskWaiting(index) != 0u)
    {
        return WAITING;
    }
    TaskStateType state = SUSPENDED;
    boolean       valid = TRUE;
    switch (eTaskGetState(task_handles[index]))
    {
        case eRunning:
            state = RUNNING;
            break;
        case eReady:
            state = READY;
            break;
        case eBlocked:
            state = WAITING;
            break;
        case eSuspended:
            state = (Os_BackendTaskWaiting(index) != 0u) ? WAITING : SUSPENDED;
            break;
        default:
            /* Automotive Task objects are never deleted. */
            valid = FALSE;
            break;
    }
    if (valid == FALSE)
    {
        Os_BackendAssert(__FILE__, __LINE__);
    }
    return state;
}

OS_MEMMAP void Os_BackendArtiObserveTasks(void)
{
    TaskStateType previous[OS_MAX_TASKS]  = {SUSPENDED};
    uint8         completed[OS_MAX_TASKS] = {0u};
    Os_ArtiRunningTask                    = INVALID_TASK;
    for (uint32 i = 0u; i < Os_Config->task_count; ++i)
    {
        previous[i]                 = Os_ArtiTasks[i].state;
        completed[i]                = arti_completed[i];
        arti_completed[i]           = 0u;
        Os_ArtiTasks[i].state       = native_task_state(i);
        Os_ArtiTasks[i].priority    = (uint8)uxTaskPriorityGet(task_handles[i]);
        Os_ArtiTasks[i].activations = activations[i].count;
        Os_ArtiTasks[i].events      = Os_BackendTaskEvents(i);
        Os_ArtiTasks[i].wait_mask   = Os_BackendWaitMask(i);
        if (Os_ArtiTasks[i].state == RUNNING)
        {
            Os_ArtiRunningTask = Os_Config->tasks[i].id;
        }
    }
    /* Outgoing edges precede incoming edges, independent of declaration order.
     * Queued Basic activations have an atomic logical terminate/activate edge
     * even when the kernel reselects the same native thread. */
    for (uint32 i = 0u; i < Os_Config->task_count; ++i)
    {
        const TaskStateType state = Os_ArtiTasks[i].state;
        if (completed[i] != 0u)
        {
            Os_ArtiTask(OS_ARTI_TASK_TERMINATE, Os_Config->tasks[i].id);
            previous[i] = SUSPENDED;
        }
        else if ((previous[i] == RUNNING) && (state != RUNNING))
        {
            Os_ArtiTask(
                (state == WAITING) ? OS_ARTI_TASK_WAIT : OS_ARTI_TASK_PREEMPT,
                Os_Config->tasks[i].id);
        }
        else
        {
            /* No outgoing task-state edge occurred. */
        }
    }
    for (uint32 i = 0u; i < Os_Config->task_count; ++i)
    {
        const TaskStateType state = Os_ArtiTasks[i].state;
        const TaskType      id    = Os_Config->tasks[i].id;
        if ((previous[i] == SUSPENDED) && (state != SUSPENDED))
        {
            Os_ArtiTask(OS_ARTI_TASK_ACTIVATE, id);
        }
        else if ((previous[i] == WAITING) && ((state == READY) || (state == RUNNING)))
        {
            Os_ArtiTask(OS_ARTI_TASK_RELEASE, id);
        }
        else
        {
            /* Neither activation nor release occurred. */
        }
        if ((state == RUNNING) && (previous[i] != RUNNING))
        {
            Os_ArtiTask(OS_ARTI_TASK_START, id);
        }
    }
}

OS_MEMMAP void vApplicationGetIdleTaskMemory(
    StaticTask_t          **ppxIdleTaskTCBBuffer,
    StackType_t           **ppxIdleTaskStackBuffer,
    configSTACK_DEPTH_TYPE *puxIdleTaskStackSize)
{
    *ppxIdleTaskTCBBuffer   = &task_memory[OS_MAX_TASKS + 1u];
    *ppxIdleTaskStackBuffer = task_buffers[OS_MAX_TASKS + 1u];
    *puxIdleTaskStackSize   = 512;
}

OS_MEMMAP void Os_BackendTaskEntry(void *argument)
{
    const uint32 index = Os_BackendTaskSlot(argument);
    configASSERT(index < Os_Config->task_count);
    const Os_TaskConfigType *task = &Os_Config->tasks[index];
    (void)Os_ArtiCallerSave();
    configASSERT(activations[index].count != 0u);
    task->entry();
    /* A returned entry is an erroneous activation, not a whole-OS shutdown. */
    Os_BackendMissingEnd();
}

OS_MEMMAP void Os_BackendCreateTasks(AppModeType mode, TaskFunction_t bootstrap_entry)
{
    uint32 i;
    for (i = 0u; i < Os_Config->task_count; ++i)
    {
        Os_ArtiTasks[i].state = SUSPENDED;
        if ((Os_Config->tasks[i].autostart_modes & mode) != 0u)
        {
            append_activation(i);
        }
        task_handles[i] = xTaskCreateStatic(
            &Os_BackendTaskEntry,
            (const char *)Os_Config->tasks[i].name,
            512,
            &task_memory[i],
            Os_Config->tasks[i].priority,
            task_buffers[i],
            &task_memory[i]);
        configASSERT(task_handles[i] != NULL);
        vTaskOsSetReadySequence(
            task_handles[i],
            (activations[i].count == 0u) ? 0u : activations[i].requests[activations[i].head]);
        vTaskSuspend(task_handles[i]);
    }
    configASSERT(
        xTaskCreateStatic(
            bootstrap_entry,
            "Os_Bootstrap",
            512,
            NULL,
            31,
            task_buffers[OS_MAX_TASKS],
            &task_memory[OS_MAX_TASKS]) != NULL);
}

OS_MEMMAP void Os_BackendResumeAutostartTasks(AppModeType mode)
{
    uint32 i;
    for (i = 0u; i < Os_Config->task_count; ++i)
    {
        if ((Os_Config->tasks[i].autostart_modes & mode) != 0u)
        {
            vTaskResume(task_handles[i]);
        }
    }
}

OS_MEMMAP StatusType Os_BackendState(TaskType id, TaskStateRefType state)
{
    uint32 i;
    Os_StackCheck();
    if (Os_BackendServiceContext() == 0)
    {
        return E_OS_CALLEVEL;
    }
    for (i = 0u; i < Os_Config->task_count; ++i)
    {
        if (Os_Config->tasks[i].id == id)
        {
            StatusType status = E_OK;
            taskENTER_CRITICAL();
            Os_BackendGuardService();
            eTaskState actual = eTaskGetState(task_handles[i]);
            switch (actual)
            {
                case eRunning:
                    *state = RUNNING;
                    break;
                case eReady:
                    *state = READY;
                    break;
                case eBlocked:
                    *state = WAITING;
                    break;
                case eSuspended:
                    *state = (Os_BackendTaskWaiting(i) != 0u) ? WAITING : SUSPENDED;
                    break;
                default:
                    status = E_OS_STATE;
                    break;
            }
            taskEXIT_CRITICAL();
            if (status == E_OK)
            {
                Os_BackendGuardService();
            }
            return status;
        }
    }
    return E_OS_ID;
}

OS_MEMMAP StatusType Os_BackendActivate(TaskType id)
{
    uint32                        index;
    const Os_ActivationQueueType *queue;
    const Os_NativeStackType     *stack;
    if (Os_BackendServiceContext() == 0)
    {
        return E_OS_CALLEVEL;
    }
    index = Os_BackendTaskIndex(id);
    if (index == OS_MAX_TASKS)
    {
        return E_OS_ID;
    }
    queue = &activations[index];
    stack = Os_StackCurrent();
    Os_HookObserveActivationLock();
    taskENTER_CRITICAL();
    Os_BackendGuardService();
    if (Os_BackendReady() == 0)
    {
        taskEXIT_CRITICAL();
        return E_OS_STATE;
    }
    if (queue->count >= Os_Config->tasks[index].activation_limit)
    {
        taskEXIT_CRITICAL();
        return E_OS_LIMIT;
    }
    Os_HookObserveActivationAdmission(0u);
    if (Os_BackendClaimAdmission() != 0)
    {
        /* Closing already owns admission; no record or ready key is changed. */
        Os_BackendShutdown(E_OS_STATE);
    }
    Os_HookObserveActivationAdmission(1u);
    if (request_sequence == UINT64_MAX)
    {
        rebase_orders();
    }
    if (queue->count == 0u)
    {
        configASSERT(eTaskGetState(task_handles[index]) == eSuspended);
    }
    append_activation(index);
    if (queue->count == 1u)
    {
        vTaskOsSetReadySequence(task_handles[index], ready_sequences[index]);
        if (stack->role == 'S')
        {
            if (xTaskResumeFromISR(task_handles[index]) != pdFALSE)
            {
                Os_BackendRequestIsrReschedule();
            }
        }
        else
        {
            vTaskResume(task_handles[index]);
        }
    }
    Os_BackendArtiObserveTasks();
    Os_HookObserveTransition();
    Os_BackendReleaseAdmission();
    taskEXIT_CRITICAL();
    Os_BackendGuardService();
    return E_OK;
}

OS_MEMMAP static StatusType complete_activation_check(
    uint32 index,
    uint32 target,
    sint32 chain,
    sint32 returned)
{
    if ((Os_BackendHasOwnedResources(index) != 0) && (returned == 0))
    {
        return E_OS_RESOURCE;
    }
    if (activations[index].count == 0u)
    {
        return E_OS_STATE;
    }
    if ((chain != 0) && (target != index) &&
        (activations[target].count >= Os_Config->tasks[target].activation_limit))
    {
        return E_OS_LIMIT;
    }
    return E_OK;
}

OS_MEMMAP static void complete_activation_commit(
    uint32       index,
    TaskHandle_t current,
    uint32       target,
    sint32       chain)
{
    Os_ActivationQueueType *queue = &activations[index];
    if ((chain != 0) && (request_sequence == UINT64_MAX))
    {
        rebase_orders();
    }
    if ((chain != 0) && (target != index))
    {
        /* Keep the kernel query inside the assertion's evaluation boundary. */
        configASSERT(
            (activations[target].count != 0u)
                ? TRUE
                : (eTaskGetState(task_handles[target]) == eSuspended));
    }
    /* PostTaskHook observes the outgoing activation while still RUNNING,
     * before changing its queue/state or releasing its internal resource. */
    Os_BackendLeaveRunning(index);
    Os_BackendReleaseInternal(index);
    queue->requests[queue->head] = 0u;
    queue->head                  = (queue->head + 1u) % OS_MAX_ACTIVATIONS;
    --queue->count;
    arti_completed[index] = 1u;
    if (chain != 0)
    {
        append_activation(target);
        if (target != index)
        {
            vTaskOsSetReadySequence(
                task_handles[target],
                activations[target].requests[activations[target].head]);
            if (activations[target].count == 1u)
            {
                vTaskResume(task_handles[target]);
            }
        }
    }
    ready_sequences[index] = (queue->count == 0u) ? 0u : queue->requests[queue->head];
    vTaskOsSetReadySequence(current, ready_sequences[index]);
}

OS_MEMMAP static StatusType complete_activation(TaskType id, sint32 chain, sint32 returned)
{
    const Os_NativeStackType *stack = Os_StackCurrent();
    uint32                    index;
    TaskHandle_t              current;
    uint32                    target = OS_MAX_TASKS;
    StatusType                status;
    Os_BackendGuardService();
    if ((Os_BackendReady() == 0) || (stack == NULL) || (stack->role != 'T'))
    {
        return E_OS_CALLEVEL;
    }
    current = xTaskGetCurrentTaskHandle();
    for (index = 0u; index < Os_Config->task_count; ++index)
    {
        if (task_handles[index] == current)
        {
            break;
        }
    }
    if (index == Os_Config->task_count)
    {
        return E_OS_CALLEVEL;
    }
    if (chain != 0)
    {
        target = Os_BackendTaskIndex(id);
        if (target == OS_MAX_TASKS)
        {
            return E_OS_ID;
        }
    }
    taskENTER_CRITICAL();
    Os_BackendGuardService();
    status = complete_activation_check(index, target, chain, returned);
    if (status != E_OK)
    {
        taskEXIT_CRITICAL();
        return status;
    }
    if (returned != 0)
    {
        Os_InterruptRestoreOwner();
        /* Restore real external ownership and ceilings in LIFO order within
         * this activation transaction. A pending preemption cannot expose a
         * partly cleaned activation before it has completed normally. */
        Os_BackendReleaseActorResources(index);
    }
    Os_HookObserveFinishBoundary(0u);
    if (Os_BackendClaimAdmission() != 0)
    {
        Os_BackendShutdown(E_OS_STATE);
    }
    complete_activation_commit(index, current, target, chain);
    Os_HookObserveFinishBoundary(1u);
    Os_BackendReleaseAdmission();
    if (activations[index].count == 0u)
    {
        vTaskSuspend(NULL);
    }
    else
    {
        taskYIELD();
    }
    taskEXIT_CRITICAL();
    Os_BackendGuardService();
    Os_PortRestart();
}

OS_MEMMAP StatusType Os_BackendFinish(void)
{
    return complete_activation(0u, 0, 0);
}

OS_MEMMAP StatusType Os_BackendChain(TaskType id)
{
    return complete_activation(id, 1, 0);
}

OS_MEMMAP static void Os_BackendMissingEnd(void)
{
    const Os_ErrorParametersType arguments = {.service_terminate_task = {0u}};
    Os_StackCheck();
    /* Report before leaving RUNNING, while the application's leaked resource
     * state remains observable. Normal completion then cleans this activation. */
    (void)Os_ErrorResult(OSServiceId_TaskMissingEnd, E_OS_MISSINGEND, &arguments);
    (void)complete_activation(0u, 0, 1);
    Os_BackendShutdown(E_OS_STATE);
}

OS_MEMMAP StatusType Os_BackendInspect(TaskType id, Os_ActivationInfoType *info)
{
    uint32                index;
    uint32                j;
    Os_ActivationInfoType snapshot;
    if (Os_BackendServiceContext() == 0)
    {
        return E_OS_CALLEVEL;
    }
    index = Os_BackendTaskIndex(id);
    if (index == OS_MAX_TASKS)
    {
        return E_OS_ID;
    }
    taskENTER_CRITICAL();
    Os_BackendGuardService();
    (void)memset(&snapshot, 0, sizeof(snapshot));
    if (Os_BackendState(id, &snapshot.state) != E_OK)
    {
        taskEXIT_CRITICAL();
        return E_OS_STATE;
    }
    snapshot.count = activations[index].count;
    for (j = 0u; j < snapshot.count; ++j)
    {
        snapshot.requests[j] =
            activations[index].requests[(activations[index].head + j) % OS_MAX_ACTIVATIONS];
    }
    snapshot.kernel_sequence    = ullTaskOsReadySequence(task_handles[index]);
    snapshot.events             = Os_BackendTaskEvents(index);
    snapshot.effective_priority = (uint8)uxTaskPriorityGet(task_handles[index]);
    Os_BackendFillResourceInfo(index, &snapshot);
    snapshot.waiting   = Os_BackendTaskWaiting(index);
    snapshot.wait_mask = Os_BackendWaitMask(index);
    *info              = snapshot;
    taskEXIT_CRITICAL();
    Os_BackendGuardService();
    return E_OK;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#if defined(OS_ACTIVATION_TESTS) && (OS_ACTIVATION_TESTS == STD_ON)
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_TargetTestSequence(uint64 sequence)
{
    taskENTER_CRITICAL();
    configASSERT(sequence >= request_sequence);
    request_sequence = sequence;
    taskEXIT_CRITICAL();
}

OS_MEMMAP uint32 Os_TargetTestPending(TaskType id)
{
    const uint32 index = Os_BackendTaskIndex(id);
    configASSERT(InterlockedCompareExchange(&Os_Closing, 0, 0) != 0);
    configASSERT(index < Os_Config->task_count);
    return activations[index].count;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif
