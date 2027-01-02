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
#include <string.h>

static volatile uint32              g_tx_observed = 0u;
static volatile uint32              g_diag_observed;
static volatile uint32              g_tx_confirmed;
static volatile uint32              g_diag_confirmed;
static uint8                        tx_bytes[]   = {0x7Au, 0x01u};
static uint8                        diag_bytes[] = {0x01u, 0x02u, 0xB2u, 0x00u, 0xFFu, 0xFFu, 0xFFu, 0xFFu};
static const LinIf_FrameConfigType *normal;
static const LinIf_FrameConfigType *mrf;

static void
require_at(int accepted, unsigned line)
{
    if (accepted == 0)
    {
        (void)fprintf(stderr, "LIN stack E2E assertion failed: line=%u\n", line);
        Os_HostExit(E_OS_STATE);
    }
}
#define require(accepted) require_at((accepted), __LINE__)

void __real_BswM_Init(const BswM_ConfigType *config);
void __wrap_BswM_Init(const BswM_ConfigType *config);

void
__wrap_BswM_Init(const BswM_ConfigType *config)
{
    /* The mixed CDD + LIN binding has rules only for the CDD channel. */
    require(config->action != NULL_PTR);
    require(config->action(ComMConf_ComMChannel_LinBody, COMM_NO_COMMUNICATION) == E_OK);
    require(config->action(ComMConf_ComMChannel_LinBody, COMM_FULL_COMMUNICATION) == E_OK);
    __real_BswM_Init(config);
}

static void
on_lin_bus_frame(
    uint8                 channel,
    Lin_FramePidType      pid,
    Lin_FrameCsModelType  cs,
    Lin_FrameResponseType drc,
    Lin_FrameDlType       dl,
    const uint8          *sdu,
    uint8                 checksum)
{
    require(channel == LinConf_LinChannel_LinBody);
    if (drc == LIN_FRAMERESPONSE_TX)
    {
        require(sdu != NULL_PTR);
        if (pid == 0x50u)
        {
            require(dl == sizeof(tx_bytes) && cs == LIN_ENHANCED_CS);
            require(memcmp(sdu, tx_bytes, dl) == 0);
            ++g_tx_observed;
        }
        else
        {
            require(pid == 0x3Cu && dl == sizeof(diag_bytes) && cs == LIN_CLASSIC_CS);
            require(memcmp(sdu, diag_bytes, dl) == 0);
            ++g_diag_observed;
        }
        require(checksum == Lin_ComputeChecksum(pid, sdu, dl, cs));
    }
}

static void
confirm_tx(PduIdType id, Std_ReturnType result)
{
    require(id == normal->tx_pdu_id && result == E_OK);
    ++g_tx_confirmed;
    LinIf_Config.tx_confirmation(id, result);
}

static void
confirm_diag(NetworkHandleType channel, Std_ReturnType result)
{
    require(channel == ComMConf_ComMChannel_LinBody && result == E_OK);
    ++g_diag_confirmed;
}

static void
observe_generated_config(void)
{
    static LinIf_ConfigType cfg;
    cfg = LinIf_Config;
    for (uint16 i = 0u; i < cfg.frame_count; ++i)
    {
        if (cfg.frames[i].pid == 0x50u)
        {
            normal = &cfg.frames[i];
        }
        else if (cfg.frames[i].pid == 0x3Cu)
        {
            mrf = &cfg.frames[i];
        }
    }
    require(normal != NULL_PTR && mrf != NULL_PTR);
    require(normal->tx_pdu_id != mrf->tx_pdu_id);
    require(normal->tx_buffer_slot != mrf->tx_buffer_slot);
    require(normal->tx_buffer_slot < 2u && mrf->tx_buffer_slot < 2u);
    cfg.tx_confirmation      = &confirm_tx;
    cfg.diag_tx_confirmation = &confirm_diag;
    LinIf_Init(&cfg);
    Lin_HostRegisterObserver(&on_lin_bus_frame);
}

int
Ecu_TargetTestFailStage(unsigned stage)
{
    /* Install observers after LinIf/LinSM initialization, before ComM can request wakeup. */
    if (stage == 5u)
    {
        observe_generated_config();
    }
    return 0;
}

void
Ecu_TargetTestRetire(unsigned stage)
{
    (void)stage;
}

void
Ecu_TargetTestShutdown(StatusType reason)
{
    require(reason == E_OK);
    require(puts("lin_stack_e2e: LDF+ComM+LinSM+LinIf+LinTrcv+Lin verified") != EOF);
    require(fflush(stdout) == 0);
}

static void
step_ticks(uint64_t *step, uint64_t count)
{
    uint64_t i = 0u;
    for (i = 0u; i < count; ++i)
    {
        uint64_t              ticket = 0u;
        Os_TickCompletionType record;
        StatusType            wait_status = E_OS_NOFUNC;
        *step += 1u;
        require(Os_TargetAdvanceOneTick(*step, &ticket) == E_OK);
        while (wait_status == E_OS_NOFUNC)
        {
            Ecu_OutputRecordType output;
            while (Ecu_TargetTakeOutput(&output) == E_OK)
            {
                require(Ecu_TargetConfirmOutput(output.ticket, output.pdu) == E_OK);
            }
            wait_status = Os_TargetWaitTick(ticket, 5000u, &record);
        }
        require(wait_status == E_OK);
        require(record.epoch == *step && record.action_errors == 0u);
    }
}

static Os_HostThreadResultType
control(void *argument)
{
    uint64_t             started      = Os_HostMonotonicMs();
    uint64_t             step         = 0u;
    ComM_ModeType        cur_mode     = COMM_NO_COMMUNICATION;
    LinSM_ModeType       bswm_state   = LINSM_NO_COM;
    LinIf_SchHandleType  bswm_sched   = 0u;
    LinTrcv_TrcvModeType trcv_mode    = LINTRCV_TRCV_MODE_SLEEP;
    PduInfoType          diag_pdu     = {diag_bytes, NULL_PTR, 8u};
    PduInfoType          tx_pdu       = {tx_bytes, NULL_PTR, 2u};
    const uint8          slave_win[2] = {0x55u, 0x00u};
    (void)argument;

    while (Ecu_TargetState() != ECU_TARGET_READY)
    {
        require(Os_HostMonotonicMs() - started < 5000u);
        Os_HostSleepMs(1u);
    }

    /* Request FULL_COM via ComM -> ComM requests LinSM -> LinIf wakes LinTrcv & Lin. */
    require(ComM_RequestComMode(ComMConf_ComMUser_HostUser, COMM_FULL_COMMUNICATION) == E_OK);
    step_ticks(&step, 5u);
    require(LinSM_GetCurrentComMode(ComMConf_ComMChannel_LinBody, &cur_mode) == E_OK);
    require(cur_mode == COMM_FULL_COMMUNICATION);
    require(BswM_GetLinSMState(ComMConf_ComMChannel_LinBody, &bswm_state) == E_OK);
    require(bswm_state == LINSM_FULL_COM);
    require(LinTrcv_GetOpMode(LinTrcvConf_LinTrcvChannel_LinTrcvChannel_LinBody, &trcv_mode) == E_OK);
    require(trcv_mode == LINTRCV_TRCV_MODE_NORMAL);

    /* Empty normal and diagnostic slots must advance without sending. */
    require(LinSM_ScheduleRequest(ComMConf_ComMChannel_LinBody, 1u) == E_OK);
    step_ticks(&step, 6u);
    require(BswM_GetLinSMSchedule(ComMConf_ComMChannel_LinBody, &bswm_sched) == E_OK);
    require(bswm_sched == 1u && g_tx_observed == 0u && g_tx_confirmed == 0u);
    require(LinSM_ScheduleRequest(ComMConf_ComMChannel_LinBody, 2u) == E_OK);
    step_ticks(&step, 6u);
    require(BswM_GetLinSMSchedule(ComMConf_ComMChannel_LinBody, &bswm_sched) == E_OK);
    require(bswm_sched == 2u && g_diag_observed == 0u && g_diag_confirmed == 0u);

    /* Keep both staged simultaneously. Only the diagnostic request is consumed once. */
    require(LinIf_Transmit(normal->tx_pdu_id, &tx_pdu) == E_OK);
    require(LinIf_Transmit(mrf->tx_pdu_id, &diag_pdu) == E_OK);
    step_ticks(&step, 6u);
    require(g_diag_observed == 1u && g_diag_confirmed == 1u && g_tx_observed == 0u);
    require(Lin_HostSetSlaveResponse(LinConf_LinChannel_LinBody, 0x11u, slave_win, 2u, FALSE) == E_OK);
    require(LinSM_ScheduleRequest(ComMConf_ComMChannel_LinBody, 1u) == E_OK);
    step_ticks(&step, 6u);
    require(g_tx_observed == 2u && g_tx_confirmed == g_tx_observed);
    require(g_diag_observed == 1u && g_diag_confirmed == 1u);
    Lin_HostRegisterObserver(NULL_PTR);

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
    require(LinTrcv_GetOpMode(LinTrcvConf_LinTrcvChannel_LinTrcvChannel_LinBody, &trcv_mode) == E_OK);
    require(trcv_mode == LINTRCV_TRCV_MODE_SLEEP);

    /* Inject virtual LIN bus wakeup on sleeping transceiver and verify CheckWakeup. */
    require(LinTrcv_HostTriggerWakeup(LinTrcvConf_LinTrcvChannel_LinTrcvChannel_LinBody, LINTRCV_WU_BY_BUS) == E_OK);
    require(LinTrcv_CheckWakeup(LinTrcvConf_LinTrcvChannel_LinTrcvChannel_LinBody) == E_OK);

    ShutdownOS(E_OK);
    return 0u;
}

int
main(void)
{
    require(Ecu_TargetPrepare() == E_OK);
    Os_HostHandleType thread = Os_HostSpawnThread(control, NULL);
    require(thread != NULL && Os_HostClose(thread) != 0);
    StartOS(OSDEFAULTAPPMODE);
    return 2;
}
