/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_BackendInternal.h
 *  @module    Os  (OS / Runtime)
 *  @brief     Internal cross-module interface shared by the OS backend units.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef AUTOSAR_OS_BACKEND_INTERNAL_H
#define AUTOSAR_OS_BACKEND_INTERNAL_H
#include "Os_Backend.h"
#include "Os_TestHooks.h"

#define OS_RESOURCE_ACTORS (OS_MAX_TASKS + OS_MAX_INTERRUPTS)

typedef struct {
    uint64 requests[OS_MAX_ACTIVATIONS];
    uint32 head;
    uint32 count;
} Os_ActivationQueueType;

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

/* ISR state module (Os_IsrState.c). */
OS_MEMMAP uint32 Os_BackendConfiguredInterrupt(void);

OS_MEMMAP uint32 Os_BackendCurrentIsrValue(void);

/* Resource module (Os_Resource.c). */
OS_MEMMAP void Os_BackendAcquireInternal(uint32 index);

OS_MEMMAP void Os_BackendReleaseInternal(uint32 index);

OS_MEMMAP void Os_BackendReleaseActorResources(uint32 actor);

OS_MEMMAP sint32 Os_BackendHasOwnedResources(uint32 actor);

OS_MEMMAP LONG Os_BackendInterruptCeiling(void);

OS_MEMMAP void Os_BackendFillResourceInfo(uint32 index, Os_ActivationInfoType *info);

/* Event module (Os_Event.c). */
OS_MEMMAP void Os_BackendResetTaskEvents(uint32 index);

OS_MEMMAP uint8 Os_BackendTaskWaiting(uint32 index);

OS_MEMMAP EventMaskType Os_BackendTaskEvents(uint32 index);

OS_MEMMAP EventMaskType Os_BackendWaitMask(uint32 index);

/* Task queue module (Os_TaskQueue.c). */
OS_MEMMAP uint32 Os_BackendTaskSlot(const StaticTask_t *memory);

OS_MEMMAP uint32 Os_BackendTaskIndex(TaskType id);

OS_MEMMAP uint32 Os_BackendCurrentTaskIndex(void);

OS_MEMMAP TaskHandle_t Os_BackendTaskHandle(uint32 index);

OS_MEMMAP uint32 Os_BackendActivationCount(uint32 index);

OS_MEMMAP uint64 Os_BackendNextReadySequence(uint32 index);

OS_MEMMAP void Os_BackendClearReadySequence(uint32 index);

OS_MEMMAP void Os_BackendLeaveRunning(uint32 index);

OS_MEMMAP void Os_BackendArtiObserveTasks(void);

OS_MEMMAP void Os_BackendTaskEntry(void *argument);

OS_MEMMAP void Os_BackendCreateTasks(AppModeType mode, TaskFunction_t bootstrap_entry);

OS_MEMMAP void Os_BackendResumeAutostartTasks(AppModeType mode);

/* Lifecycle module (Os_Lifecycle.c). */
OS_MEMMAP sint32 Os_BackendClaimAdmission(void);

OS_MEMMAP void Os_BackendReleaseAdmission(void);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_BackendInternal.h -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_BackendInternal.h -> Os_MemMap.h: incompatible AUTOSAR release"
#endif
#endif
