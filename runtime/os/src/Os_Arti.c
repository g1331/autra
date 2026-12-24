/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_Arti.c
 *  @module    Os  (OS / Runtime)
 *  @brief     ARTI trace context and event emission for OS tasks, ISRs, hooks
 *             and services.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Os_Arti.h"
#include <assert.h>

/* ============================================================================
 *  [02] PRIVATE DATA
 * ============================================================================ */

#define OS_START_SEC_VAR_CLEARED_TLS_32
#include "Os_MemMap.h"
OS_MEMMAP static OS_THREAD_LOCAL uint32
    os_arti_internal_depth; /**< Actor TLS origin depth; CallerSave resets, not Init. */

OS_MEMMAP static OS_THREAD_LOCAL uint32
    os_arti_service_depth; /**< Actor TLS service depth; CallerSave resets, not Init. */
#define OS_STOP_SEC_VAR_CLEARED_TLS_32
#include "Os_MemMap.h"
#define OS_START_SEC_VAR_CLEARED_TLS_8
#include "Os_MemMap.h"
OS_MEMMAP static OS_THREAD_LOCAL StatusType
    os_arti_access_status; /**< Actor TLS access result; CallerSave resets, not Init. */
#define OS_STOP_SEC_VAR_CLEARED_TLS_8
#include "Os_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_Arti.c -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_Arti.c -> Os_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE FUNCTIONS
 * ============================================================================ */

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP static boolean os_arti_start_core_task(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_GetISRID:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetISRID_Start, p);
            break;
        case OSServiceId_ControlIdle:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_ControlIdle_Start, p);
            break;
        case OSServiceId_isOsStarted:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_isOsStarted_Start, p);
            break;
        case OSServiceId_GetCoreID:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetCoreID_Start, p);
            break;
        case OSServiceId_ShutdownOS:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_ShutdownOS_Start, p);
            break;
        case OSServiceId_StartOS:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_StartOS_Start, p);
            break;
        case OSServiceId_GetActiveApplicationMode:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_GetActiveApplicationMode_Start,
                p);
            break;
        case OSServiceId_GetTaskID:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetTaskID_Start, p);
            break;
        case OSServiceId_GetTaskState:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetTaskState_Start, p);
            break;
        case OSServiceId_ActivateTask:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_ActivateTask_Start, p);
            break;
        case OSServiceId_TerminateTask:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_TerminateTask_Start, p);
            break;
        case OSServiceId_ChainTask:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_ChainTask_Start, p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_start_resource_event(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_GetResource:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetResource_Start, p);
            break;
        case OSServiceId_ReleaseResource:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_ReleaseResource_Start,
                p);
            break;
        case OSServiceId_Schedule:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_Schedule_Start, p);
            break;
        case OSServiceId_WaitEvent:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_WaitEvent_Start, p);
            break;
        case OSServiceId_ClearEvent:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_ClearEvent_Start, p);
            break;
        case OSServiceId_SetEvent:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_SetEvent_Start, p);
            break;
        case OSServiceId_GetEvent:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetEvent_Start, p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_start_counter_alarm_query(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_IncrementCounter:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_IncrementCounter_Start,
                p);
            break;
        case OSServiceId_GetCounterValue:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_GetCounterValue_Start,
                p);
            break;
        case OSServiceId_GetElapsedValue:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_GetElapsedValue_Start,
                p);
            break;
        case OSServiceId_GetAlarmBase:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetAlarmBase_Start, p);
            break;
        case OSServiceId_GetAlarm:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetAlarm_Start, p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_start_alarm_control(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_SetRelAlarm:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_SetRelAlarm_Start, p);
            break;
        case OSServiceId_SetAbsAlarm:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_SetAbsAlarm_Start, p);
            break;
        case OSServiceId_CancelAlarm:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_CancelAlarm_Start, p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_start_schedule_table(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_StartScheduleTableRel:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_StartScheduleTableRel_Start,
                p);
            break;
        case OSServiceId_StartScheduleTableAbs:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_StartScheduleTableAbs_Start,
                p);
            break;
        case OSServiceId_StopScheduleTable:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_StopScheduleTable_Start,
                p);
            break;
        case OSServiceId_NextScheduleTable:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_NextScheduleTable_Start,
                p);
            break;
        case OSServiceId_GetScheduleTableStatus:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_GetScheduleTableStatus_Start,
                p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_start_int_source(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_DisableInterruptSource:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_DisableInterruptSource_Start,
                p);
            break;
        case OSServiceId_EnableInterruptSource:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_EnableInterruptSource_Start,
                p);
            break;
        case OSServiceId_ClearPendingInterrupt:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_ClearPendingInterrupt_Start,
                p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_start_all_interrupts(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_EnableAllInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_EnableAllInterrupts_Start,
                p);
            break;
        case OSServiceId_DisableAllInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_DisableAllInterrupts_Start,
                p);
            break;
        case OSServiceId_ResumeAllInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_ResumeAllInterrupts_Start,
                p);
            break;
        case OSServiceId_SuspendAllInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_SuspendAllInterrupts_Start,
                p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_start_os_interrupts(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_ResumeOSInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_ResumeOSInterrupts_Start,
                p);
            break;
        case OSServiceId_SuspendOSInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_SuspendOSInterrupts_Start,
                p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_return_core_task(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_GetISRID:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetISRID_Return, p);
            break;
        case OSServiceId_ControlIdle:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_ControlIdle_Return, p);
            break;
        case OSServiceId_isOsStarted:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_isOsStarted_Return, p);
            break;
        case OSServiceId_GetCoreID:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetCoreID_Return, p);
            break;
        case OSServiceId_GetActiveApplicationMode:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_GetActiveApplicationMode_Return,
                p);
            break;
        case OSServiceId_GetTaskID:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetTaskID_Return, p);
            break;
        case OSServiceId_GetTaskState:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetTaskState_Return, p);
            break;
        case OSServiceId_ActivateTask:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_ActivateTask_Return, p);
            break;
        case OSServiceId_TerminateTask:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_TerminateTask_Return,
                p);
            break;
        case OSServiceId_ChainTask:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_ChainTask_Return, p);
            break;
        default:
            /* ShutdownOS and StartOS have no standard Return event. */
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_return_resource_event(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_GetResource:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetResource_Return, p);
            break;
        case OSServiceId_ReleaseResource:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_ReleaseResource_Return,
                p);
            break;
        case OSServiceId_Schedule:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_Schedule_Return, p);
            break;
        case OSServiceId_WaitEvent:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_WaitEvent_Return, p);
            break;
        case OSServiceId_ClearEvent:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_ClearEvent_Return, p);
            break;
        case OSServiceId_SetEvent:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_SetEvent_Return, p);
            break;
        case OSServiceId_GetEvent:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetEvent_Return, p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_return_counter_alarm_query(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_IncrementCounter:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_IncrementCounter_Return,
                p);
            break;
        case OSServiceId_GetCounterValue:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_GetCounterValue_Return,
                p);
            break;
        case OSServiceId_GetElapsedValue:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_GetElapsedValue_Return,
                p);
            break;
        case OSServiceId_GetAlarmBase:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetAlarmBase_Return, p);
            break;
        case OSServiceId_GetAlarm:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetAlarm_Return, p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_return_alarm_control(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_SetRelAlarm:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_SetRelAlarm_Return, p);
            break;
        case OSServiceId_SetAbsAlarm:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_SetAbsAlarm_Return, p);
            break;
        case OSServiceId_CancelAlarm:
            ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_CancelAlarm_Return, p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_return_schedule_table(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_StartScheduleTableRel:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_StartScheduleTableRel_Return,
                p);
            break;
        case OSServiceId_StartScheduleTableAbs:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_StartScheduleTableAbs_Return,
                p);
            break;
        case OSServiceId_StopScheduleTable:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_StopScheduleTable_Return,
                p);
            break;
        case OSServiceId_NextScheduleTable:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_NextScheduleTable_Return,
                p);
            break;
        case OSServiceId_GetScheduleTableStatus:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_GetScheduleTableStatus_Return,
                p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_return_int_source(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_DisableInterruptSource:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_DisableInterruptSource_Return,
                p);
            break;
        case OSServiceId_EnableInterruptSource:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_EnableInterruptSource_Return,
                p);
            break;
        case OSServiceId_ClearPendingInterrupt:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_ClearPendingInterrupt_Return,
                p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_return_all_interrupts(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_EnableAllInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_EnableAllInterrupts_Return,
                p);
            break;
        case OSServiceId_DisableAllInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_DisableAllInterrupts_Return,
                p);
            break;
        case OSServiceId_ResumeAllInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_ResumeAllInterrupts_Return,
                p);
            break;
        case OSServiceId_SuspendAllInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_SuspendAllInterrupts_Return,
                p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}

OS_MEMMAP static boolean os_arti_return_os_interrupts(OSServiceIdType service, uint32 p)
{
    boolean handled = TRUE;
    switch (service)
    {
        case OSServiceId_ResumeOSInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_ResumeOSInterrupts_Return,
                p);
            break;
        case OSServiceId_SuspendOSInterrupts:
            ARTI_TRACE(
                SPRVSR,
                AR_CP_OS_SERVICECALLS,
                Os,
                0u,
                OsServiceCall_SuspendOSInterrupts_Return,
                p);
            break;
        default:
            handled = FALSE;
            break;
    }
    return handled;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Os_ArtiAccessResult(StatusType status)
{
    os_arti_access_status = status;
}

OS_MEMMAP sint32 Os_ArtiAccessValid(void)
{
    return (os_arti_access_status == E_OK) ? 1 : 0;
}

OS_MEMMAP StatusType Os_ArtiAccessStatus(void)
{
    return os_arti_access_status;
}

OS_MEMMAP Os_ArtiCallerType Os_ArtiCallerSave(void)
{
    const Arti_AddressCaptureType address = Arti_SaveAddressCapture();
    const Os_ArtiCallerType       previous =
        {os_arti_internal_depth, os_arti_service_depth, os_arti_access_status, address};
    os_arti_internal_depth = 0u;
    os_arti_service_depth  = 0u;
    os_arti_access_status  = E_OK;
    return previous;
}

OS_MEMMAP void Os_ArtiCallerRestore(Os_ArtiCallerType caller)
{
    os_arti_internal_depth = caller.internal_depth;
    os_arti_service_depth  = caller.service_depth;
    os_arti_access_status  = caller.access_status;
    Arti_RestoreAddressCapture(caller.address);
}

OS_MEMMAP void Os_ArtiInternalEnter(void)
{
    ++os_arti_internal_depth;
}

OS_MEMMAP void Os_ArtiInternalLeave(void)
{
    assert(os_arti_internal_depth != 0u);
    --os_arti_internal_depth;
}

OS_MEMMAP sint32 Os_ArtiServiceEnter(void)
{
    const sint32 application =
        ((os_arti_internal_depth == 0u) && (os_arti_service_depth == 0u)) ? 1 : 0;
    ++os_arti_service_depth;
    os_arti_access_status = E_OK;
    return application;
}

OS_MEMMAP void Os_ArtiServiceLeave(void)
{
    assert(os_arti_service_depth != 0u);
    --os_arti_service_depth;
}

OS_MEMMAP void Os_ArtiTask(Os_ArtiTaskEventType event, TaskType task)
{
    boolean valid = TRUE;
    switch (event)
    {
        case OS_ARTI_TASK_ACTIVATE:
            ARTI_TRACE(NOSUSP, AR_CP_OS_TASK, Os, 0u, OsTask_Activate, (uint32)task);
            break;
        case OS_ARTI_TASK_START:
            ARTI_TRACE(NOSUSP, AR_CP_OS_TASK, Os, 0u, OsTask_Start, (uint32)task);
            break;
        case OS_ARTI_TASK_PREEMPT:
            ARTI_TRACE(NOSUSP, AR_CP_OS_TASK, Os, 0u, OsTask_Preempt, (uint32)task);
            break;
        case OS_ARTI_TASK_WAIT:
            ARTI_TRACE(NOSUSP, AR_CP_OS_TASK, Os, 0u, OsTask_Wait, (uint32)task);
            break;
        case OS_ARTI_TASK_RELEASE:
            ARTI_TRACE(NOSUSP, AR_CP_OS_TASK, Os, 0u, OsTask_Release, (uint32)task);
            break;
        case OS_ARTI_TASK_TERMINATE:
            ARTI_TRACE(NOSUSP, AR_CP_OS_TASK, Os, 0u, OsTask_Terminate, (uint32)task);
            break;
        default:
            valid = FALSE;
            break;
    }
    if (valid == FALSE)
    {
        assert(0);
    }
}

OS_MEMMAP void Os_ArtiIsr(ISRType isr, sint32 returning)
{
    if (returning != 0)
    {
        ARTI_TRACE(NOSUSP, AR_CP_OS_CAT2ISR, Os, 0u, OsCat2Isr_Stop, (uint32)isr);
    }
    else
    {
        ARTI_TRACE(NOSUSP, AR_CP_OS_CAT2ISR, Os, 0u, OsCat2Isr_Start, (uint32)isr);
    }
}

OS_MEMMAP void Os_ArtiHook(Os_HookPhaseType hook, StatusType error, sint32 returning)
{
    switch (hook)
    {
        case OS_HOOK_ERROR:
            if (returning != 0)
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_ErrorHook_Return, 0u);
            }
            else
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_ErrorHook_Start, (uint32)error);
            }
            break;
        case OS_HOOK_PRE:
            if (returning != 0)
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_PreTaskHook_Return, 0u);
            }
            else
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_PreTaskHook_Start, 0u);
            }
            break;
        case OS_HOOK_POST:
            if (returning != 0)
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_PostTaskHook_Return, 0u);
            }
            else
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_PostTaskHook_Start, 0u);
            }
            break;
        case OS_HOOK_STARTUP:
            if (returning != 0)
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_StartupHook_Return, 0u);
            }
            else
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_StartupHook_Start, 0u);
            }
            break;
        case OS_HOOK_SHUTDOWN:
            if (returning != 0)
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_ShutdownHook_Return, 0u);
            }
            else
            {
                ARTI_TRACE(SPRVSR, AR_CP_OS_HOOK, Os, 0u, OsHook_ShutdownHook_Start, (uint32)error);
            }
            break;
        default:
            /* AlarmCallback and NONE have no OS Hook events in this class. */
            break;
    }
}

OS_MEMMAP void Os_ArtiService(OSServiceIdType service, uint32 parameter, sint32 returning)
{
    boolean valid;
    if (returning != 0)
    {
        valid = (os_arti_return_core_task(service, parameter) == TRUE) ||
            (os_arti_return_resource_event(service, parameter) == TRUE) ||
            (os_arti_return_counter_alarm_query(service, parameter) == TRUE) ||
            (os_arti_return_alarm_control(service, parameter) == TRUE) ||
            (os_arti_return_schedule_table(service, parameter) == TRUE) ||
            (os_arti_return_int_source(service, parameter) == TRUE) ||
            (os_arti_return_all_interrupts(service, parameter) == TRUE) ||
            (os_arti_return_os_interrupts(service, parameter) == TRUE);
    }
    else
    {
        valid = (os_arti_start_core_task(service, parameter) == TRUE) ||
            (os_arti_start_resource_event(service, parameter) == TRUE) ||
            (os_arti_start_counter_alarm_query(service, parameter) == TRUE) ||
            (os_arti_start_alarm_control(service, parameter) == TRUE) ||
            (os_arti_start_schedule_table(service, parameter) == TRUE) ||
            (os_arti_start_int_source(service, parameter) == TRUE) ||
            (os_arti_start_all_interrupts(service, parameter) == TRUE) ||
            (os_arti_start_os_interrupts(service, parameter) == TRUE);
    }
    if (valid == FALSE)
    {
        assert(0);
    }
}

OS_MEMMAP void Os_ArtiAlarmBaseReturn(AlarmBaseRefType address)
{
    /* MR12 RULE 11.4 VIOLATION: observe the full address bits on the controlled x64 targets.
     * The integer is never restored to a pointer or used to access the object. */
    const uint64 native_address = (uint64)address;
    const uint32 token          = (uint32)native_address;
    Arti_CaptureAddress(native_address);
    ARTI_TRACE(SPRVSR, AR_CP_OS_SERVICECALLS, Os, 0u, OsServiceCall_GetAlarmBase_Return, token);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
