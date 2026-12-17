/* Run sealed ECU with a GPT-driven 2 ms hardware OS counter alongside an internal 1 ms counter. */
#include "Ecu_Target.h"
#include "Ecu_TargetConfig.h"
#include "Gpt_Cfg.h"
#include "Os_Backend.h"
#include "Os_Host.h"
#include <stdio.h>

int GptTimingCheck(void);

static void require_at(int accepted, unsigned line)
{
    if (accepted == 0) {
        (void)fprintf(stderr, "GPT hardware counter assertion failed: line=%u\n", line);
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
    require(puts("gpt_hw_counter: alarm and schedule table verified") != EOF);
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
    for (uint64_t step = 1u; step <= 10u; ++step) {
        uint64_t ticket;
        Os_TickCompletionType record;
        StatusType wait_status = E_OS_NOFUNC;
        require(Os_TargetAdvanceOneTick(step, &ticket) == E_OK);
        while (wait_status == E_OS_NOFUNC) {
            Ecu_OutputRecordType output;
            while (Ecu_TargetTakeOutput(&output) == E_OK) {
                require(Ecu_TargetConfirmOutput(output.ticket, output.pdu) == E_OK);
            }
            wait_status = Os_TargetWaitTick(ticket, 5000u, &record);
        }
        require(wait_status == E_OK);
        require(record.epoch == step && record.counter == step && record.action_errors == 0u);
    }
    require(GptTimingCheck());
    ShutdownOS(E_OK);
    return 0u;
}

int main(void)
{
    require(Ecu_TargetPrepare() == E_OK);
    const Os_TimeConfigType *timing = Ecu_OsConfig.timing;
    require(timing->counter_count == 3u && timing->system_counter == 0u);
    require(timing->hardware_tick != NULL);
    require(timing->counters[OS_COUNTER_ID_GptHwCounter].software == 0u);
    require(timing->counters[OS_COUNTER_ID_GptHwCounter].external_driver == 1u);
    require(timing->counters[OS_COUNTER_ID_InternalHwCounter].software == 0u);
    require(timing->counters[OS_COUNTER_ID_InternalHwCounter].external_driver == 0u);
    require(Gpt_Config.channel_count == GPT_CHANNEL_COUNT);
    Os_HostHandleType thread = Os_HostSpawnThread(control, NULL);
    require(thread != NULL && Os_HostClose(thread) != 0);
    StartOS(OSDEFAULTAPPMODE);
    return 2;
}
