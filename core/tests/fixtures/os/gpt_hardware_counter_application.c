/* Application-side oracle for GPT-driven hardware OS counter, alarm and schedule table. */
#include "Rte_Os.h"
#include "Os_Target.h"

static TickType alarm_gpt_tick;
static TickType alarm_internal_tick;
static TickType table_gpt_ticks[5];
static TickType table_internal_ticks[5];
static unsigned alarm_hits;
static unsigned table_hits;
static unsigned verify_passed;

static void gpt_require(int condition)
{
    if (condition == 0) {
        ShutdownOS(E_OS_STATE);
    }
}

int GptTimingCheck(void)
{
    return (verify_passed == 1u) && (alarm_hits == 1u) && (alarm_gpt_tick == 2u) &&
        (alarm_internal_tick == 4u) && (table_hits == 3u) && (table_gpt_ticks[0] == 1u) &&
        (table_internal_ticks[0] == 2u) && (table_gpt_ticks[1] == 3u) &&
        (table_internal_ticks[1] == 6u) && (table_gpt_ticks[2] == 5u) &&
        (table_internal_ticks[2] == 10u);
}

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

TASK(OS_TASK_ID_Task_GptVerify)
{
    gpt_require(IncrementCounter(OS_COUNTER_ID_GptHwCounter) == E_OS_ID);
    gpt_require(IncrementCounter(OS_COUNTER_ID_InternalHwCounter) == E_OS_ID);
    verify_passed = 1u;
    gpt_require(TerminateTask() == E_OK);
}

TASK(OS_TASK_ID_Task_GptAlarm)
{
    gpt_require(GetCounterValue(OS_COUNTER_ID_GptHwCounter, &alarm_gpt_tick) == E_OK);
    gpt_require(GetCounterValue(OS_COUNTER_ID_InternalHwCounter, &alarm_internal_tick) == E_OK);
    ++alarm_hits;
    gpt_require(TerminateTask() == E_OK);
}

TASK(OS_TASK_ID_Task_GptTable)
{
    if (table_hits < 5u) {
        gpt_require(
            GetCounterValue(OS_COUNTER_ID_GptHwCounter, &table_gpt_ticks[table_hits]) == E_OK);
        gpt_require(
            GetCounterValue(OS_COUNTER_ID_InternalHwCounter, &table_internal_ticks[table_hits]) ==
            E_OK);
    }
    ++table_hits;
    gpt_require(TerminateTask() == E_OK);
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
