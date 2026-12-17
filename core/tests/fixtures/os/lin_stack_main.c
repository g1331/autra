/* Native E2E test for LDF-imported LIN stack: ComM <-> LinSM <-> LinIf <-> LinTrcv/Lin + BswM. */
#include "BswM_LinSM.h"
#include "ComM.h"
#include "ComM_Cfg.h"
#include "Ecu_Target.h"
#include "Lin.h"
#include "LinIf.h"
#include "LinIf_Cfg.h"
#include "LinSM.h"
#include "LinSM_Cfg.h"
#include "LinTrcv.h"
#include "LinTrcv_Cfg.h"
#include "LinTrcv_Host.h"
#include "Lin_Cfg.h"
#include "Lin_Host.h"
#include "Os_Backend.h"
#include "Os_Host.h"
#include <stdio.h>

static volatile uint32 g_tx_observed = 0u;
static volatile uint8 g_last_tx_pid = 0u;
static volatile uint8 g_last_tx_byte0 = 0u;
static volatile uint8 g_last_tx_checksum = 0u;

static void require_at(int accepted, unsigned line)
{
    if (accepted == 0) {
        (void)fprintf(stderr, "LIN stack E2E assertion failed: line=%u\n", line);
        Os_HostExit(E_OS_STATE);
    }
}
#define require(accepted) require_at((accepted), __LINE__)

static void on_lin_bus_frame(
    uint8 channel,
    Lin_FramePidType pid,
    Lin_FrameCsModelType cs,
    Lin_FrameResponseType drc,
    Lin_FrameDlType dl,
    const uint8 *sdu,
    uint8 checksum)
{
    (void)channel;
    (void)cs;
    if ((drc == LIN_FRAMERESPONSE_TX) && (pid == Lin_ComputePid(0x10u)) && (dl == 2u)) {
        g_tx_observed += 1u;
        g_last_tx_pid = pid;
        g_last_tx_byte0 = sdu[0];
        g_last_tx_checksum = checksum;
    }
}

int Ecu_TargetTestFailStage(unsigned stage)
{
    (void)stage;
    return 0;
}

void Ecu_TargetTestRetire(unsigned stage) { (void)stage; }

void Ecu_TargetTestShutdown(StatusType reason)
{
    require(reason == E_OK);
    require(puts("lin_stack_e2e: LDF+ComM+LinSM+LinIf+LinTrcv+Lin verified") != EOF);
    require(fflush(stdout) == 0);
}

static void step_ticks(uint64_t *step, uint64_t count)
{
    uint64_t i = 0u;
    for (i = 0u; i < count; ++i) {
        uint64_t ticket = 0u;
        Os_TickCompletionType record;
        StatusType wait_status = E_OS_NOFUNC;
        *step += 1u;
        require(Os_TargetAdvanceOneTick(*step, &ticket) == E_OK);
        while (wait_status == E_OS_NOFUNC) {
            Ecu_OutputRecordType output;
            while (Ecu_TargetTakeOutput(&output) == E_OK) {
                require(Ecu_TargetConfirmOutput(output.ticket, output.pdu) == E_OK);
            }
            wait_status = Os_TargetWaitTick(ticket, 5000u, &record);
        }
        require(wait_status == E_OK);
        require(record.epoch == *step && record.action_errors == 0u);
    }
}

static Os_HostThreadResultType control(void *argument)
{
    uint64_t started = Os_HostMonotonicMs();
    uint64_t step = 0u;
    ComM_ModeType cur_mode = COMM_NO_COMMUNICATION;
    LinSM_ModeType bswm_state = LINSM_NO_COM;
    LinIf_SchHandleType bswm_sched = 0u;
    LinTrcv_TrcvModeType trcv_mode = LINTRCV_TRCV_MODE_SLEEP;
    uint8 tx_bytes[2] = {0x7Au, 0x01u};
    PduInfoType tx_pdu = {tx_bytes, NULL_PTR, 2u};
    const uint8 slave_win[2] = {0x55u, 0x00u};
    (void)argument;

    while (Ecu_TargetState() != ECU_TARGET_READY) {
        require(Os_HostMonotonicMs() - started < 5000u);
        Os_HostSleepMs(1u);
    }

    Lin_HostRegisterObserver(&on_lin_bus_frame);

    /* Request FULL_COM via ComM -> ComM requests LinSM -> LinIf wakes LinTrcv & Lin. */
    require(ComM_RequestComMode(ComMConf_ComMUser_HostUser, COMM_FULL_COMMUNICATION) == E_OK);
    step_ticks(&step, 5u);
    require(LinSM_GetCurrentComMode(ComMConf_ComMChannel_LinBody, &cur_mode) == E_OK);
    require(cur_mode == COMM_FULL_COMMUNICATION);
    require(BswM_GetLinSMState(ComMConf_ComMChannel_LinBody, &bswm_state) == E_OK);
    require(bswm_state == LINSM_FULL_COM);
    require(
        LinTrcv_GetOpMode(LinTrcvConf_LinTrcvChannel_LinTrcvChannel_LinBody, &trcv_mode) == E_OK);
    require(trcv_mode == LINTRCV_TRCV_MODE_NORMAL);

    /* Stage TX payload & slave RX response, switch to LDF NormalTable, run schedule ticks. */
    require(LinIf_Transmit(0u, &tx_pdu) == E_OK);
    require(
        Lin_HostSetSlaveResponse(LinConf_LinChannel_LinBody, 0x11u, slave_win, 2u, FALSE) == E_OK);
    require(LinSM_ScheduleRequest(ComMConf_ComMChannel_LinBody, 1u) == E_OK);
    step_ticks(&step, 6u);
    require(BswM_GetLinSMSchedule(ComMConf_ComMChannel_LinBody, &bswm_sched) == E_OK);
    require(bswm_sched == 1u);
    require(g_tx_observed >= 1u);
    require(g_last_tx_pid == Lin_ComputePid(0x10u));
    require(g_last_tx_byte0 == 0x7Au);
    require(
        g_last_tx_checksum ==
        Lin_ComputeChecksum(Lin_ComputePid(0x10u), tx_bytes, 2u, LIN_ENHANCED_CS));

    /* Release ComM user (ComMNmVariant=NONE stays in READY_SLEEP) and command LinSM NO_COM ->
     * LinIf_GotoSleep -> Lin_GoToSleep + LinTrcv SLEEP. */
    require(ComM_RequestComMode(ComMConf_ComMUser_HostUser, COMM_NO_COMMUNICATION) == E_OK);
    step_ticks(&step, 6u);
    require(LinSM_RequestComMode(ComMConf_ComMChannel_LinBody, COMM_NO_COMMUNICATION) == E_OK);
    step_ticks(&step, 6u);
    require(LinSM_GetCurrentComMode(ComMConf_ComMChannel_LinBody, &cur_mode) == E_OK);
    require(cur_mode == COMM_NO_COMMUNICATION);
    require(BswM_GetLinSMState(ComMConf_ComMChannel_LinBody, &bswm_state) == E_OK);
    require(bswm_state == LINSM_NO_COM);
    require(BswM_GetLinSMSchedule(ComMConf_ComMChannel_LinBody, &bswm_sched) == E_OK);
    require(bswm_sched == LINIF_NULL_SCHEDULE);
    require(
        LinTrcv_GetOpMode(LinTrcvConf_LinTrcvChannel_LinTrcvChannel_LinBody, &trcv_mode) == E_OK);
    require(trcv_mode == LINTRCV_TRCV_MODE_SLEEP);

    /* Inject virtual LIN bus wakeup on sleeping transceiver and verify CheckWakeup. */
    require(
        LinTrcv_HostTriggerWakeup(
            LinTrcvConf_LinTrcvChannel_LinTrcvChannel_LinBody,
            LINTRCV_WU_BY_BUS) == E_OK);
    require(LinTrcv_CheckWakeup(LinTrcvConf_LinTrcvChannel_LinTrcvChannel_LinBody) == E_OK);

    ShutdownOS(E_OK);
    return 0u;
}

int main(void)
{
    require(Ecu_TargetPrepare() == E_OK);
    Os_HostHandleType thread = Os_HostSpawnThread(control, NULL);
    require(thread != NULL && Os_HostClose(thread) != 0);
    StartOS(OSDEFAULTAPPMODE);
    return 2;
}
