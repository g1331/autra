
/* These application-owned entries are compiled from the sealed app/ source. */
#include "Os_Arti.h"
#include "Os_Target.h"

static unsigned step;

static void expect(int accepted)
{
    if (accepted == 0) {
        ShutdownOS(E_OS_STATE);
    }
}

static void finish_default(void)
{
#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
    ShutdownOS(E_OK);
#else
    expect(TerminateTask() == E_OK);
#endif
}

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
TASK(OS_TASK_ID_Task_Event)
{
    expect(step == 0u);
    step = 1u;
    expect(WaitEvent(OS_EVENT_MASK_Ev_Service) == E_OK);
    expect(step == 2u);
    expect(GetResource(OS_RESOURCE_ID_Gate) == E_OK);
    expect(Os_ArtiResourceOwners[0] == OS_TASK_ID_Task_Event + 1u);
    expect(ReleaseResource(OS_RESOURCE_ID_Gate) == E_OK);
    expect(ClearEvent(OS_EVENT_MASK_Ev_Service) == E_OK);
    step = 3u;
    expect(TerminateTask() == E_OK);
}

TASK(OS_TASK_ID_Task_Worker)
{
    Os_ActivationInfoType info;
    expect(step == 3u || step == 4u);
    expect(Os_TargetInspectActivation(OS_TASK_ID_Task_Worker, &info) == E_OK);
    expect(info.count == 5u - step);
    expect(info.internal_held == 1u && info.internal_ceiling == 4u);
    expect(GetResource(OS_RESOURCE_ID_GateService) == E_OK);
    expect(Os_ArtiResourceOwners[0] == OS_TASK_ID_Task_Worker + 1u);
    expect(Os_TargetInspectActivation(OS_TASK_ID_Task_Worker, &info) == E_OK);
    expect(info.effective_priority == 5u);
    expect(ReleaseResource(OS_RESOURCE_ID_GateService) == E_OK);
    expect(Os_TargetInspectActivation(OS_TASK_ID_Task_Worker, &info) == E_OK);
    expect(info.effective_priority == 4u);
    ++step;
    expect(TerminateTask() == E_OK);
}

TASK(OS_TASK_ID_Task_Driver)
{
    expect(GetActiveApplicationMode() == OS_APP_MODE_Service && step == 1u);
    expect(GetResource(OS_RESOURCE_ID_GateAlias) == E_OS_ACCESS);
    expect(GetResource(OS_RESOURCE_ID_GateService) == E_OK);
    expect(GetResource(OS_RESOURCE_ID_Gate) == E_OS_ACCESS);
    expect(ReleaseResource(OS_RESOURCE_ID_GateService) == E_OK);
    expect(ActivateTask(OS_TASK_ID_Task_Worker) == E_OK);
    expect(ActivateTask(OS_TASK_ID_Task_Worker) == E_OK);
    expect(ActivateTask(OS_TASK_ID_Task_Worker) == E_OS_LIMIT);
    expect(SetEvent(OS_TASK_ID_Task_Event, OS_EVENT_MASK_Ev_Service) == E_OK);
    /* Both higher-priority tasks are ready. Neither may preempt this NON task. */
    expect(step == 1u);
    step = 2u;
    expect(Schedule() == E_OK);
    expect(step == 5u);
    ShutdownOS(E_OK);
}

TASK(OS_TASK_ID_Task_Default)
{
    TaskStateType driver;
    expect(GetActiveApplicationMode() == OSDEFAULTAPPMODE && step == 1u);
    expect(GetTaskState(OS_TASK_ID_Task_Driver, &driver) == E_OK && driver == SUSPENDED);
    finish_default();
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
