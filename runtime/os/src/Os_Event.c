/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_Event.c
 *  @module    Os  (OS / Runtime)
 *  @brief     Extended-task event masks, wait predicates and wakeup
 *             transitions.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "Os_BackendInternal.h"

#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP static EventMaskType task_events[OS_MAX_TASKS]; /**< Stored Task event bits; OS port lock; no Init reset. */

OS_MEMMAP static EventMaskType wait_masks[OS_MAX_TASKS]; /**< Task wait predicates; OS port lock; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_Event.c -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_Event.c -> Os_MemMap.h: incompatible AUTOSAR release"
#endif

#define OS_START_SEC_VAR_CLEARED_8
#include "Os_MemMap.h"
OS_MEMMAP static uint8 task_waiting[OS_MAX_TASKS]; /**< Task waiting flags; OS port lock; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_8
#include "Os_MemMap.h"

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void
Os_BackendResetTaskEvents(uint32 index)
{
    task_events[index]  = 0u;
    task_waiting[index] = 0u;
    wait_masks[index]   = 0u;
}

OS_MEMMAP uint8
Os_BackendTaskWaiting(uint32 index)
{
    return task_waiting[index];
}

OS_MEMMAP EventMaskType
Os_BackendTaskEvents(uint32 index)
{
    return task_events[index];
}

OS_MEMMAP EventMaskType
Os_BackendWaitMask(uint32 index)
{
    return wait_masks[index];
}

OS_MEMMAP StatusType
Os_BackendWait(EventMaskType mask)
{
    const uint32 index = Os_BackendCurrentTaskIndex();
    if (index == OS_MAX_TASKS)
    {
        return E_OS_CALLEVEL;
    }
    if (Os_Config->tasks[index].kind != OS_EXTENDED_TASK)
    {
        return E_OS_ACCESS;
    }
    taskENTER_CRITICAL();
    Os_BackendGuardService();
    if (Os_BackendHasOwnedResources(index) != 0)
    {
        taskEXIT_CRITICAL();
        return E_OS_RESOURCE;
    }
    if ((task_events[index] & mask) == 0u)
    {
        Os_BackendLeaveRunning(index);
        wait_masks[index]   = mask;
        task_waiting[index] = 1u;
        Os_BackendReleaseInternal(index);
        Os_BackendClearReadySequence(index);
        vTaskOsSetReadySequence(Os_BackendTaskHandle(index), 0u);
        /* Native suspended-list membership plus the live activation/wait
         * predicate represents automotive WAITING. The ISR cannot interleave
         * before this complete transaction releases the port critical section. */
        vTaskSuspend(NULL);
        /* Publish this edge before the completion receipt admits the next
         * epoch; wake-up and selection may otherwise collapse the wait. */
        Os_BackendArtiObserveTasks();
        Os_TimeOnWaiting(Os_Config->tasks[index].id, task_events[index], mask);
    }
    taskEXIT_CRITICAL();
    Os_BackendGuardService();
    Os_BackendAcquireInternal(index);
    configASSERT(task_waiting[index] == 0u);
    return E_OK;
}

OS_MEMMAP StatusType
Os_BackendClear(EventMaskType mask)
{
    const uint32 index = Os_BackendCurrentTaskIndex();
    if (index == OS_MAX_TASKS)
    {
        return E_OS_CALLEVEL;
    }
    if (Os_Config->tasks[index].kind != OS_EXTENDED_TASK)
    {
        return E_OS_ACCESS;
    }
    taskENTER_CRITICAL();
    Os_BackendGuardService();
    task_events[index] &= ~mask;
    Os_BackendArtiObserveTasks();
    taskEXIT_CRITICAL();
    Os_BackendGuardService();
    return E_OK;
}

OS_MEMMAP StatusType
Os_BackendEvent(TaskType id, EventMaskType mask, EventMaskRefType output)
{
    uint32     index;
    StatusType status = E_OK;
    if (Os_BackendServiceContext() == 0)
    {
        return E_OS_CALLEVEL;
    }
    index = Os_BackendTaskIndex(id);
    if (index == OS_MAX_TASKS)
    {
        return E_OS_ID;
    }
    const Os_NativeStackType *stack = Os_StackCurrent();
    if (stack == NULL_PTR)
    {
        return E_OS_CALLEVEL;
    }
    taskENTER_CRITICAL();
    Os_BackendGuardService();
    if (Os_Config->tasks[index].kind != OS_EXTENDED_TASK)
    {
        status = E_OS_ACCESS;
    }
    else if (Os_BackendActivationCount(index) == 0u)
    {
        status = E_OS_STATE;
    }
    else if (output != NULL)
    {
        *output = task_events[index];
    }
    else
    {
        task_events[index] |= mask;
        if ((task_waiting[index] != 0u) && ((task_events[index] & wait_masks[index]) != 0u))
        {
            const TaskHandle_t handle   = Os_BackendTaskHandle(index);
            const uint64       sequence = Os_BackendNextReadySequence(index);
            task_waiting[index]         = 0u;
            wait_masks[index]           = 0u;
            vTaskOsSetReadySequence(handle, sequence);
            if (stack->role == 'S')
            {
                if (xTaskResumeFromISR(handle) != pdFALSE)
                {
                    Os_BackendRequestIsrReschedule();
                }
            }
            else
            {
                vTaskResume(handle);
            }
        }
    }
    Os_BackendArtiObserveTasks();
    taskEXIT_CRITICAL();
    Os_BackendGuardService();
    return status;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
