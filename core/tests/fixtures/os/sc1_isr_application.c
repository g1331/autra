
/* These entries are compiled from the application source in the sealed ECU. */
#include "Os.h"
#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
#include "FreeRTOS.h"
#include "Os_Arti.h"

static boolean cat1_protected;
#endif

static void expect_isr_test(boolean accepted)
{
    if (!accepted) {
        ShutdownOS(E_OS_STATE);
    }
}

#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
ISR(ProbeCat1)
{
    EventMaskType events = 0u;
    /* Exercise existing host protections for calls forbidden from Cat1. */
    const ISRType id = GetISRID();
    const StatusType source = DisableInterruptSource(OS_ISR_ID_ProbeCat2);
    const StatusType resource = GetResource(OS_RESOURCE_ID_GateAlias);
    const StatusType event = SetEvent(OS_TASK_ID_Task_Probe, OS_EVENT_MASK_Ev_Probe);
    const StatusType query = GetEvent(OS_TASK_ID_Task_Probe, &events);
    cat1_protected = (id == INVALID_ISR) && (source == E_OS_CALLEVEL) &&
        (resource == E_OS_CALLEVEL) && (event == E_OS_CALLEVEL) && (query == E_OS_CALLEVEL);
}

ISR(ProbeCat2)
{
    expect_isr_test(GetISRID() == OS_ISR_ID_ProbeCat2);
    expect_isr_test(GetResource(OS_RESOURCE_ID_Gate) == E_OS_ACCESS);
    expect_isr_test(GetResource(OS_RESOURCE_ID_GateAlias) == E_OK);
    expect_isr_test(Os_ArtiResourceOwners[0u] == OS_MAX_TASKS + OS_ISR_ID_ProbeCat2 + 1u);
    expect_isr_test(ReleaseResource(OS_RESOURCE_ID_GateAlias) == E_OK);
    expect_isr_test(SetEvent(OS_TASK_ID_Task_Probe, OS_EVENT_MASK_Ev_Probe) == E_OK);
}

TASK(OS_TASK_ID_Task_Probe)
{
    EventMaskType events = 0u;
    expect_isr_test(GetISRID() == INVALID_ISR);
    expect_isr_test(DisableInterruptSource(OS_ISR_ID_ProbeCat1) == E_OS_ID);
    expect_isr_test(GetResource(OS_RESOURCE_ID_GateAlias) == E_OS_ACCESS);
    expect_isr_test(GetResource(OS_RESOURCE_ID_Gate) == E_OK);
    vPortGenerateSimulatedInterrupt(OS_ISR_ID_ProbeCat1);
    expect_isr_test(cat1_protected);
    vPortGenerateSimulatedInterrupt(OS_ISR_ID_ProbeCat2);
    expect_isr_test(GetEvent(OS_TASK_ID_Task_Probe, &events) == E_OK);
    expect_isr_test(events == 0u);
    expect_isr_test(ReleaseResource(OS_RESOURCE_ID_Gate) == E_OK);
    expect_isr_test(WaitEvent(OS_EVENT_MASK_Ev_Probe) == E_OK);
    expect_isr_test(ClearEvent(OS_EVENT_MASK_Ev_Probe) == E_OK);

    expect_isr_test(DisableInterruptSource(OS_ISR_ID_ProbeCat2) == E_OK);
    expect_isr_test(DisableInterruptSource(OS_ISR_ID_ProbeCat2) == E_OS_NOFUNC);
    vPortGenerateSimulatedInterrupt(OS_ISR_ID_ProbeCat2);
    expect_isr_test(ClearPendingInterrupt(OS_ISR_ID_ProbeCat2) == E_OK);
    expect_isr_test(EnableInterruptSource(OS_ISR_ID_ProbeCat2, FALSE) == E_OK);
    expect_isr_test(GetEvent(OS_TASK_ID_Task_Probe, &events) == E_OK);
    expect_isr_test(events == 0u);

    expect_isr_test(DisableInterruptSource(OS_ISR_ID_ProbeCat2) == E_OK);
    vPortGenerateSimulatedInterrupt(OS_ISR_ID_ProbeCat2);
    expect_isr_test(EnableInterruptSource(OS_ISR_ID_ProbeCat2, FALSE) == E_OK);
    expect_isr_test(WaitEvent(OS_EVENT_MASK_Ev_Probe) == E_OK);
    ShutdownOS(E_OK);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
ISR(ProbeCat1) {}

ISR(ProbeCat2) {}

TASK(OS_TASK_ID_Task_Probe) { expect_isr_test(TerminateTask() == E_OK); }
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif
