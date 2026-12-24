/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_Resource.c
 *  @module    Os  (OS / Runtime)
 *  @brief     Resource ownership, priority ceiling protocol and internal
 *             resource scheduling.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "Os_BackendInternal.h"

#define OS_START_SEC_VAR_CLEARED_8
#include "Os_MemMap.h"
OS_MEMMAP static uint8 os_backend_internal_held[OS_MAX_TASKS]; /**< Internal-resource ownership; OS
                                                                  port lock; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_8
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_Resource.c -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_Resource.c -> Os_MemMap.h: incompatible AUTOSAR release"
#endif

#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP static uint32 resource_depth[OS_RESOURCE_ACTORS]; /**< Per-actor acquisition depth; OS
                                                               port lock; no Init reset. */

OS_MEMMAP static uint32
    owned_resources[OS_RESOURCE_ACTORS]
                   [OS_MAX_RESOURCES]; /**< Per-actor resource LIFO; OS port lock; no Init reset. */

OS_MEMMAP static volatile Os_Atomic32Type
    interrupt_ceiling; /**< Atomic ISR ceiling publication; no Init reset. */

/* Os_BackendResource owns the mutable state. The file-scope ARTI view below
 * also references this array. */
OS_MEMMAP static uint32
    resource_owner[OS_MAX_RESOURCES]; /**< Resource owners; OS port lock; no Init reset. */

OS_MEMMAP static LONG saved_interrupt_ceilings[OS_RESOURCE_ACTORS]
                                              [OS_MAX_RESOURCES]; /**< Saved ISR ceilings per actor;
                                                                     port lock; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"

#define OS_START_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"
OS_MEMMAP static UBaseType_t
    saved_priorities[OS_RESOURCE_ACTORS][OS_MAX_RESOURCES]; /**< Saved Task priorities per actor;
                                                               port lock; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"

#define OS_START_SEC_CONST_PTR
#include "Os_MemMap.h"
/* MR12 RULE 8.7 VIOLATION: the ARTI observation symbol retains its existing state owner and
 * publication controls. */
OS_MEMMAP const uint32 *const Os_ArtiResourceOwners =
    resource_owner; /**< Fixed resource owners tool view; C init only, never reset. */
#define OS_STOP_SEC_CONST_PTR
#include "Os_MemMap.h"

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP LONG Os_BackendInterruptCeiling(void)
{
    return InterlockedCompareExchange(&interrupt_ceiling, 0, 0);
}

OS_MEMMAP sint32 Os_BackendHasOwnedResources(uint32 actor)
{
    return (resource_depth[actor] != 0u) ? 1 : 0;
}

OS_MEMMAP void Os_BackendReleaseActorResources(uint32 actor)
{
    while (resource_depth[actor] != 0u)
    {
        const uint32 resource = owned_resources[actor][resource_depth[actor] - 1u];
        configASSERT(resource < Os_Config->resource_count);
        const StatusType released = Os_BackendResource(Os_Config->resources[resource].id, 0);
        configASSERT(released == E_OK);
    }
}

OS_MEMMAP static uint8 os_backend_internal_ceiling(uint32 index)
{
    uint32                   i;
    uint8                    ceiling = 0u;
    const Os_TaskConfigType *task    = &Os_Config->tasks[index];
    if (task->schedule == OS_SCHEDULE_NON)
    {
        for (i = 0u; i < Os_Config->task_count; ++i)
        {
            if (Os_Config->tasks[i].priority > ceiling)
            {
                ceiling = Os_Config->tasks[i].priority;
            }
        }
    }
    else if (task->internal_resource != 0u)
    {
        for (i = 0u; i < Os_Config->internal_resource_count; ++i)
        {
            if (Os_Config->internal_resources[i].id == task->internal_resource)
            {
                ceiling = Os_Config->internal_resources[i].ceiling;
                break;
            }
        }
    }
    else
    {
        /* FULL tasks without an assigned internal resource retain base priority. */
    }
    return ceiling;
}

OS_MEMMAP void Os_BackendAcquireInternal(uint32 index)
{
    const uint8 ceiling = os_backend_internal_ceiling(index);
    if ((ceiling != 0u) && (os_backend_internal_held[index] == 0u))
    {
        const TaskHandle_t handle = Os_BackendTaskHandle(index);
        configASSERT(resource_depth[index] == 0u);
        os_backend_internal_held[index] = 1u;
        if (uxTaskPriorityGet(handle) < ceiling)
        {
            vTaskPrioritySet(handle, ceiling);
        }
    }
}

OS_MEMMAP void Os_BackendReleaseInternal(uint32 index)
{
    if (os_backend_internal_held[index] != 0u)
    {
        configASSERT(resource_depth[index] == 0u);
        os_backend_internal_held[index] = 0u;
        vTaskPrioritySet(Os_BackendTaskHandle(index), Os_Config->tasks[index].priority);
    }
}

OS_MEMMAP static StatusType resource_acquire(
    uint32                       task,
    uint32                       resource,
    const Os_ResourceConfigType *config,
    uint32                       isr)
{
    const uint32                depth      = resource_depth[task];
    const Os_ResourceAccessType group      = Os_ResourceGroupAccess(Os_Config, resource);
    const boolean               isr_shared = group.isrs != 0u;
    if ((depth >= OS_MAX_RESOURCES) || (resource_owner[resource] != 0u) ||
        ((task < OS_MAX_TASKS) &&
         (((config->task_access & ((uint32)1u << Os_Config->tasks[task].id)) == 0u) ||
          ((!isr_shared) && (Os_Config->tasks[task].priority > config->ceiling)))) ||
        ((task >= OS_MAX_TASKS) && ((config->isr_access & ((uint32)1u << isr)) == 0u)))
    {
        return E_OS_ACCESS;
    }
    saved_priorities[task][depth] =
        (task >= OS_MAX_TASKS) ? 0u : uxTaskPriorityGet(Os_BackendTaskHandle(task));
    saved_interrupt_ceilings[task][depth] = InterlockedCompareExchange(&interrupt_ceiling, 0, 0);
    owned_resources[task][depth]          = resource;
    resource_depth[task]                  = depth + 1u;
    resource_owner[resource]              = task + 1u;
    if (task < OS_MAX_TASKS)
    {
        const UBaseType_t ceiling = isr_shared ? (OS_MAX_PRIORITY + 1u) : config->ceiling;
        if (ceiling > saved_priorities[task][depth])
        {
            vTaskPrioritySet(Os_BackendTaskHandle(task), ceiling);
        }
    }
    if (isr_shared)
    {
        const LONG previous = saved_interrupt_ceilings[task][depth];
        const LONG ceiling  = (LONG)config->ceiling;
        (void)InterlockedExchange(&interrupt_ceiling, (ceiling > previous) ? ceiling : previous);
    }
    return E_OK;
}

OS_MEMMAP static StatusType resource_release(uint32 task, uint32 resource)
{
    const uint32 depth = resource_depth[task];
    if ((depth == 0u) || (depth > OS_MAX_RESOURCES) ||
        (owned_resources[task][depth - 1u] != resource) ||
        (resource_owner[resource] != (task + 1u)))
    {
        return E_OS_NOFUNC;
    }
    resource_depth[task]     = depth - 1u;
    resource_owner[resource] = 0u;
    (void)InterlockedExchange(&interrupt_ceiling, saved_interrupt_ceilings[task][depth - 1u]);
    if (task < OS_MAX_TASKS)
    {
        vTaskPrioritySet(Os_BackendTaskHandle(task), saved_priorities[task][depth - 1u]);
    }
    return E_OK;
}

OS_MEMMAP StatusType Os_BackendResource(ResourceType id, sint32 acquire)
{
    const Os_NativeStackType    *stack = Os_StackCurrent();
    uint32                       isr   = 32u;
    uint32                       task;
    uint32                       resource;
    StatusType                   status;
    const Os_ResourceConfigType *config;
    Os_BackendGuardService();
    task = Os_BackendCurrentTaskIndex();
    if (task == OS_MAX_TASKS)
    {
        if ((Os_BackendReady() == 0) || (stack == NULL) || (stack->role != 'S'))
        {
            return E_OS_CALLEVEL;
        }
        isr = Os_BackendCurrentIsrValue();
        if ((isr == OS_KERNEL_YIELD_INTERRUPT) || (isr >= 32u) ||
            ((Os_Config->category1_isrs & ((uint32)1u << isr)) != 0u))
        {
            return E_OS_CALLEVEL;
        }
        task = OS_MAX_TASKS + isr;
    }
    resource = Os_ResourceIndex(Os_Config, id);
    if (resource == Os_Config->resource_count)
    {
        return E_OS_ID;
    }
    /* Access is granted per configured name. Ownership and the priority
     * ceiling cover every name sharing the same LINKED root. */
    config   = &Os_Config->resources[resource];
    resource = Os_ResourceRoot(Os_Config, resource);
    taskENTER_CRITICAL();
    Os_BackendGuardService();
    status = (acquire != 0) ? resource_acquire(task, resource, config, isr)
                            : resource_release(task, resource);
    Os_BackendArtiObserveTasks();
    taskEXIT_CRITICAL();
    Os_BackendGuardService();
    return status;
}

OS_MEMMAP StatusType Os_BackendSchedule(void)
{
    const uint32 index = Os_BackendCurrentTaskIndex();
    if (index == OS_MAX_TASKS)
    {
        return E_OS_CALLEVEL;
    }
    taskENTER_CRITICAL();
    Os_BackendGuardService();
    if (resource_depth[index] != 0u)
    {
        taskEXIT_CRITICAL();
        return E_OS_RESOURCE;
    }
    if (os_backend_internal_held[index] != 0u)
    {
        Os_BackendReleaseInternal(index);
        taskYIELD();
    }
    taskEXIT_CRITICAL();
    Os_BackendGuardService();
    Os_BackendAcquireInternal(index);
    return E_OK;
}

OS_MEMMAP void Os_BackendFillResourceInfo(uint32 index, Os_ActivationInfoType *info)
{
    uint32 j;
    info->resource_count   = resource_depth[index];
    info->internal_held    = os_backend_internal_held[index];
    info->internal_ceiling = os_backend_internal_ceiling(index);
    for (j = 0u; j < info->resource_count; ++j)
    {
        const uint32 resource = owned_resources[index][j];
        info->resources[j]    = (resource < Os_Config->resource_count)
            ? Os_Config->resources[resource].id
            : RES_SCHEDULER;
    }
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
