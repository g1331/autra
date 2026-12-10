
/* Application-side oracle for the generated callback and expiry targets. */
#include "Rte_Os.h"
#include "Os_Target.h"

static TickType activations[1], single_shot[2], repeating[5];
static unsigned activation_count, single_count, repeat_count, events, callbacks;

static void timing_require(int condition)
{
    if (condition == 0) {
        ShutdownOS(E_OS_STATE);
    }
}

static void timing_record(CounterType counter, TickType values[], unsigned *used, unsigned capacity)
{
    if (*used < capacity) {
        timing_require(GetCounterValue(counter, &values[*used]) == E_OK);
    }
    if (*used <= capacity) {
        ++*used;
    }
    timing_require(TerminateTask() == E_OK);
}

int TimingCheck(AppModeType mode)
{
    return activation_count == 1u && activations[0] == 2u && callbacks == 1u &&
        events == (mode == OS_APP_MODE_Service ? 2u : 1u) && single_count == 2u &&
        single_shot[0] == 1u && single_shot[1] == 3u && repeat_count == 5u && repeating[0] == 1u &&
        repeating[1] == 3u && repeating[2] == 5u && repeating[3] == 7u && repeating[4] == 9u;
}

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
ALARMCALLBACK(TimingCallback) { ++callbacks; }

TASK(OS_TASK_ID_Task_Activation)
{
    timing_record(OS_COUNTER_ID_Hardware, activations, &activation_count, 1u);
}

TASK(OS_TASK_ID_Task_Once)
{
    timing_record(OS_COUNTER_ID_Secondary, single_shot, &single_count, 2u);
}

TASK(OS_TASK_ID_Task_Repeat)
{
    timing_record(OS_COUNTER_ID_Hardware, repeating, &repeat_count, 5u);
}

TASK(OS_TASK_ID_Task_Observer)
{
    TimeInMicrosecondsType tick;
    AlarmBaseType base;
    ScheduleTableStatusType state;
    timing_require(SecondaryThreshold == 3u && OS_TICKS2MS_Secondary(3u) == 7u);
    timing_require(GetAlarmBase(OS_ALARM_ID_Alarm_Manual, &base) == E_OK);
    timing_require(base.maxallowedvalue == 31u && base.ticksperbase == 7u && base.mincycle == 2u);
    timing_require(SetRelAlarm(OS_ALARM_ID_Alarm_Manual, 2u, 0u) == E_OK);
    timing_require(WaitEvent(OS_EVENT_MASK_Ev_First) == E_OK);
    timing_require(Rte_Call_OsService_Secondary_GetCounterValue(&tick) == E_OK && tick == 1u);
    ++events;
    if (GetActiveApplicationMode() == OS_APP_MODE_Service) {
        timing_require(WaitEvent(OS_EVENT_MASK_Ev_Timing) == E_OK);
        timing_require(Rte_Call_OsService_Secondary_GetCounterValue(&tick) == E_OK && tick == 3u);
        timing_require(
            GetScheduleTableStatus(OS_SCHEDULE_TABLE_ID_Table_Once, &state) == E_OK &&
            state == SCHEDULETABLE_STOPPED);
        ++events;
    }
    timing_require(TerminateTask() == E_OK);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
