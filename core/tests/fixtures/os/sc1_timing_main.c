/* Run one sealed configuration in each application mode with actual host ticks. */
#include "Ecu_Target.h"
#include "Ecu_TargetConfig.h"
#include "Os_Arti.h"
#include "Os_Backend.h"
#include "Os_Host.h"
#include "Arti_ExpressionProbe.h"
#include <stdio.h>
#include <string.h>

static AppModeType mode;
int TimingCheck(AppModeType mode);

static void require_at(int accepted, unsigned line)
{
    if (accepted == 0) {
        (void)fprintf(stderr, "SC1 timing assertion failed: line=%u\n", line);
        Os_HostExit(E_OS_STATE);
    }
}
#define require(accepted) require_at((accepted), __LINE__)

int Ecu_TargetTestFailStage(unsigned stage)
{
    (void)stage;
    return 0;
}

void Ecu_TargetTestRetire(unsigned stage) { (void)stage; }
void Ecu_TargetTestShutdown(StatusType reason)
{
    require(reason == E_OK);
    require(puts("sc1_timing: four alarm actions and both tables verified") != EOF);
    require(fflush(stdout) == 0);
}

static Os_HostThreadResultType control(void *argument)
{
    uint64_t started = Os_HostMonotonicMs();
    (void)argument;
    while (Ecu_TargetState() != ECU_TARGET_READY) {
        require(Os_HostMonotonicMs() - started < 5000u);
        Os_HostSleepMs(1u);
    }
    for (uint64_t step = 1u; step <= 9u; ++step) {
        uint64_t ticket;
        Os_TickCompletionType record;
        require(Os_TargetAdvanceOneTick(step, &ticket) == E_OK);
        require(Os_TargetWaitTick(ticket, 5000u, &record) == E_OK);
        require(record.epoch == step && record.counter == step && record.action_errors == 0u);
    }
    require(TimingCheck(mode));
    arti_expression_probe();
    ShutdownOS(E_OK);
    return 0u;
}

int main(int argc, char **argv)
{
    require(argc == 2 && Ecu_TargetPrepare() == E_OK);
    const Os_TimeConfigType *timing = Ecu_OsConfig.timing;
    require(timing->counter_count == 3u && timing->system_counter == 0u);
    require(timing->counters[OS_COUNTER_ID_Hardware].software == 0u);
    require(timing->counters[OS_COUNTER_ID_Secondary].software == 1u);
    mode = strcmp(argv[1], "default") == 0 ? OSDEFAULTAPPMODE : OS_APP_MODE_Service;
    Os_HostHandleType thread = Os_HostSpawnThread(control, NULL);
    require(thread != NULL && Os_HostClose(thread) != 0);
    StartOS(mode);
    return 2;
}
