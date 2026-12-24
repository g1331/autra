/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_Backend.h
 *  @module    Os  (OS / Runtime)
 *  @brief     Private backend operations shared across the OS sources.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef AUTOSAR_OS_BACKEND_H
#define AUTOSAR_OS_BACKEND_H
#include "Os_Version.h"
#include "Os_Target.h"
#include "FreeRTOS.h"
#include "task.h"
#include "Os_Host.h"
#include "Os_Stack.h"
#include "Os_Vector.h"
#include "Os_Mailbox.h"
#include "Os_Arti.h"
#define OS_KERNEL_YIELD_INTERRUPT    0u
#define OS_CONTROLLED_TICK_INTERRUPT 1u
typedef struct
{
    Os_HookPhaseType       phase;
    OSServiceIdType        service;
    Os_ErrorParametersType parameters;
    Os_ArtiCallerType      arti;
} Os_ErrorContextType;

typedef struct
{
    uint32 tasks;
    uint32 isrs;
} Os_ResourceAccessType;

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_ErrorContextSave(Os_ErrorContextType *context);

OS_MEMMAP void Os_ErrorContextRestore(const Os_ErrorContextType *context);

OS_MEMMAP sint32 Os_HookBlocksCategory2(void);

OS_MEMMAP uint32 Os_BackendInterruptPriority(uint32 interrupt);

OS_MEMMAP sint32 Os_BackendInterruptMaySchedule(uint32 interrupt);

OS_MEMMAP void Os_BackendRequestIsrReschedule(void);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_Backend.h -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_Backend.h -> Os_MemMap.h: incompatible AUTOSAR release"
#endif
void Os_PortDispatchNested(void);
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_PortPostInterrupt(uint32 interrupt);

OS_MEMMAP sint32 Os_BackendInputOwner(void);

OS_MEMMAP sint32 Os_BackendTaskOwner(TaskType id);

OS_MEMMAP sint32 Os_BackendServiceContext(void);

OS_MEMMAP StatusType Os_BridgeContext(void);

OS_MEMMAP sint32 Os_BridgeActorAllowed(void);

OS_MEMMAP sint32 Os_MailboxQuiescent(void);

OS_MEMMAP StatusType Os_TimeValidate(const Os_TargetConfigType *target);

OS_MEMMAP void Os_TimeInit(AppModeType mode);

OS_MEMMAP void Os_TimeAutostart(AppModeType mode);

OS_MEMMAP StatusType Os_ScheduleValidate(const Os_TargetConfigType *target);

OS_MEMMAP void Os_ScheduleAutostart(AppModeType mode);

OS_MEMMAP void Os_ScheduleIncrement(CounterType counter);

OS_MEMMAP TickType Os_TimeCounterValue(CounterType counter);

OS_MEMMAP void Os_TimeReportAction(StatusType status);

OS_MEMMAP void Os_TimeClose(void);

OS_MEMMAP sint32 Os_TimeSignalFailed(void);

OS_MEMMAP sint32 Os_TimeBeginTick(void);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#if defined(OS_IDLE_TESTS) && (OS_IDLE_TESTS == STD_ON)
void Os_TestIdleObserved(void);
#endif
#if defined(OS_ARTI_TESTS) && (OS_ARTI_TESTS == STD_ON)
void Os_ArtiTestShutdownObserved(void);
#endif
#if defined(OS_TIME_TESTS) && (OS_TIME_TESTS == STD_ON)
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_TimeTestSeed(uint64 epoch, uint32 kernel_tick, TickType value);

OS_MEMMAP void Os_TimeTestCloseEvent(void);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
void Os_TimeTestBeforePending(void);
void Os_TimeTestMasked(void);
void Os_TimeTestBeforeReady(void);
#endif
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_TimeOnWaiting(TaskType id, EventMaskType pending, EventMaskType predicate);

OS_MEMMAP void Os_MailboxInstall(void);

OS_MEMMAP void Os_MailboxClose(void);

OS_MEMMAP sint32 Os_MailboxHandlerAllowed(uint32 interrupt, uint32 (*handler)(void));

OS_MEMMAP sint32 Os_BackendHandlerAllowed(uint32 interrupt, uint32 (*handler)(void));
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#if defined(OS_EVENT_TESTS) && (OS_EVENT_TESTS == STD_ON)
void Os_TestObserve(void);
void Os_TestInputNotified(void);
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_TestInputLastTicket(uint64 ticket);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_BackendStart(AppModeType mode);

OS_MEMMAP AUTRA_NORETURN void Os_BackendShutdown(StatusType error);

OS_MEMMAP void Os_BackendRequestShutdown(StatusType error);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#if defined(OS_HOST_CAPTURE_TESTS) && (OS_HOST_CAPTURE_TESTS == STD_ON)
/* Timing-test observer; invoked before any shutdown state is changed. */
void Os_HostCaptureBeforeClose(StatusType error);
#else
/* No emitted function or sanitizer entry in ordinary builds. */
static AUTRA_FORCE_INLINE void Os_HostCaptureBeforeClose(StatusType error)
{
    (void)error;
}
#endif
#ifdef __linux__
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_BackendSignalStackFault(char failed_role);

OS_MEMMAP void Os_BackendSetDispatcher(void);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_BackendGuardService(void);

OS_MEMMAP sint32 Os_BackendReady(void);

OS_MEMMAP Os_HookPhaseType Os_HookContext(void);

OS_MEMMAP StatusType Os_ServiceAccessStatus(OSServiceIdType service);

OS_MEMMAP uint32 Os_BackendCurrentInterrupt(void);

OS_MEMMAP sint32 Os_BackendStarted(void);

OS_MEMMAP sint32 Os_InterruptAllows(uint32 interrupt);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
sint32 Os_PortInterruptSourceEnabled(uint32 interrupt);
/* Native mutex held: 0 invalid, 1 applied, 2 duplicate pair with no side effect. */
sint32 Os_PortInterruptSourceControl(uint32 interrupt, uint32 operation, boolean clear);
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP sint32 Os_InterruptDisabled(void);

OS_MEMMAP void Os_InterruptRestoreOwner(void);

OS_MEMMAP sint32 Os_HookQueryContext(void);

OS_MEMMAP sint32 Os_ErrorHookConfigured(void);

OS_MEMMAP StatusType
Os_ErrorResult(OSServiceIdType service, StatusType status, const Os_ErrorParametersType *arguments);

OS_MEMMAP void Os_HookInvoke(void (*hook)(void), Os_HookPhaseType selected);

OS_MEMMAP void Os_ShutdownHookInvoke(StatusType error);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#if defined(OS_TIME_TESTS) && (OS_TIME_TESTS == STD_ON)
void Os_TimeTestDispatchFinishing(void);
void Os_TimeTestDispatchUnlocked(void);
void Os_TimeTestOnWaiting(void);
#endif
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP StatusType Os_BackendState(TaskType id, TaskStateRefType state);

OS_MEMMAP StatusType Os_BackendTaskId(TaskRefType id);

OS_MEMMAP AppModeType Os_BackendApplicationMode(void);

OS_MEMMAP StatusType Os_BackendActivate(TaskType id);

OS_MEMMAP StatusType Os_BackendFinish(void);

OS_MEMMAP StatusType Os_BackendChain(TaskType id);

OS_MEMMAP StatusType Os_BackendResource(ResourceType id, sint32 acquire);

OS_MEMMAP StatusType Os_BackendEvent(TaskType id, EventMaskType mask, EventMaskRefType output);

OS_MEMMAP StatusType Os_BackendSchedule(void);

OS_MEMMAP StatusType Os_BackendWait(EventMaskType mask);

OS_MEMMAP StatusType Os_BackendClear(EventMaskType mask);

OS_MEMMAP sint32 Os_BackendInterruptEnabled(uint32 interrupt);

OS_MEMMAP void Os_BackendInterruptEnter(uint32 interrupt);

OS_MEMMAP void Os_BackendInterruptLeave(void);

OS_MEMMAP StatusType Os_BackendInspect(TaskType id, Os_ActivationInfoType *info);

OS_MEMMAP sint32 Os_BackendTakeIsrReschedule(void);

OS_MEMMAP HANDLE
Os_PortEvent(LPSECURITY_ATTRIBUTES attributes, BOOL manual, BOOL initial, LPCSTR name);

OS_MEMMAP HANDLE Os_PortMutex(LPSECURITY_ATTRIBUTES attributes, BOOL owner, LPCSTR name);

OS_MEMMAP HANDLE
Os_PortTaskThread(TaskFunction_t code, void *argument, const StackType_t *buffer_top);

OS_MEMMAP void Os_PortResumeThread(HANDLE thread);

OS_MEMMAP DWORD Os_PortSuspendThread(HANDLE thread);

OS_MEMMAP BOOL Os_PortGetThreadContext(HANDLE thread, CONTEXT *context);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#if defined(__linux__) && (defined(OS_STACK_TESTS) && (OS_STACK_TESTS == STD_ON))
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_StackTestTriggerBackupFault(void);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
/* Private implementations for the service entries that remain out of line. */
OS_MEMMAP boolean Os_Implementation_isOsStarted(void);

OS_MEMMAP StatusType Os_Implementation_TerminateTask(void);

OS_MEMMAP StatusType Os_Implementation_NextScheduleTable(
    ScheduleTableType source_table_id,
    ScheduleTableType successor_table_id);

/* Resource lookup shared across the OS implementation units. */

/* Index of the configured resource `id`, or resource_count when absent. */
OS_MEMMAP uint32 Os_ResourceIndex(const Os_TargetConfigType *config, ResourceType id);
/* Index of the STANDARD resource that the LINKED chain from `index` names, or
 * resource_count for a missing or cyclic link. */
OS_MEMMAP uint32 Os_ResourceRoot(const Os_TargetConfigType *config, uint32 index);

OS_MEMMAP Os_ResourceAccessType
Os_ResourceGroupAccess(const Os_TargetConfigType *config, uint32 root);

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#define OS_START_SEC_VAR_CLEARED_PTR
#include "Os_MemMap.h"
OS_MEMMAP extern const Os_TargetConfigType *Os_Config;
#define OS_STOP_SEC_VAR_CLEARED_PTR
#include "Os_MemMap.h"
#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP extern volatile Os_Atomic32Type Os_Closing;
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
#endif
