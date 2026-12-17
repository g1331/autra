/* Native E2E test for generated EcuM, WdgM/WdgIf/Wdg, and CanTrcv stack. */
#include "CanTrcv.h"
#include "CanTrcv_Cfg.h"
#include "CanTrcv_Host.h"
#include "EcuM.h"
#include "EcuM_Cfg.h"
#include "Ecu_Target.h"
#include "Os_Backend.h"
#include "Os_Host.h"
#include "Wdg.h"
#include "WdgIf.h"
#include "WdgM.h"
#include "WdgM_Cfg.h"
#include "Wdg_Host.h"
#include <stdio.h>

static void require_at(int accepted, unsigned line)
{
    if (accepted == 0) {
        (void)fprintf(stderr, "EcuM/Wdg/CanTrcv E2E assertion failed: line=%u\n", line);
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
    require(puts("ecum_wdg_cantrcv_e2e: all 5 modules verified") != EOF);
    require(fflush(stdout) == 0);
}

static void step_one_tick(uint64_t step)
{
    uint64_t ticket = 0u;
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
    require(record.epoch == step && record.action_errors == 0u);
}

static Os_HostThreadResultType control(void *argument)
{
    uint64_t started = Os_HostMonotonicMs();
    uint64_t step = 0u;
    CanTrcv_TrcvModeType trcv_mode = CANTRCV_TRCVMODE_SLEEP;
    CanTrcv_TrcvWakeupReasonType wu_reason = CANTRCV_WU_ERROR;
    EcuM_ShutdownTargetType target = ECUM_SHUTDOWN_TARGET_OFF;
    EcuM_ShutdownModeType mode = 0u;
    WdgM_GlobalStatusType global_status = WDGM_GLOBAL_STATUS_DEACTIVATED;
    WdgM_LocalStatusType local_status = WDGM_LOCAL_STATUS_DEACTIVATED;
    Wdg_HostStateType wdg_state;
    uint32 trig_before = 0u;
    (void)argument;

    while (Ecu_TargetState() != ECU_TARGET_READY) {
        require(Os_HostMonotonicMs() - started < 5000u);
        Os_HostSleepMs(1u);
    }

    /* 1. EcuM lifecycle: RUN -> POST_RUN -> SLEEP + CanTrcv wakeup linkage -> RUN */
    require(EcuM_RequestRUN(EcuMConf_EcuMFlexUserConfig_UserApp) == E_OK);
    require(EcuM_GetShutdownTarget(&target, &mode) == E_OK);
    require(target == ECUM_SHUTDOWN_TARGET_OFF);
    require(
        EcuM_SelectShutdownTarget(ECUM_SHUTDOWN_TARGET_SLEEP, EcuMConf_EcuMSleepMode_Sleep0) ==
        E_OK);
    require(EcuM_ReleaseRUN(EcuMConf_EcuMFlexUserConfig_UserApp) == E_OK);
    require(EcuM_RequestPOST_RUN(EcuMConf_EcuMFlexUserConfig_UserApp) == E_OK);
    require(EcuM_ReleasePOST_RUN(EcuMConf_EcuMFlexUserConfig_UserApp) == E_OK);
    /* Authorized UserApp transitions to SLEEP. */
    require(EcuM_GoDownHaltPoll(EcuMConf_EcuMFlexUserConfig_UserApp) == E_OK);

    /* 2. CanTrcv mode switches & wakeup event routed to EcuM_SetWakeupEvent */
    require(CanTrcv_GetOpMode(CanTrcvConf_CanTrcvChannel_Channel0, &trcv_mode) == E_OK);
    require(trcv_mode == CANTRCV_TRCVMODE_STANDBY);
    require(
        CanTrcv_SetOpMode(CanTrcvConf_CanTrcvChannel_Channel0, CANTRCV_TRCVMODE_NORMAL) == E_OK);
    require(
        CanTrcv_SetOpMode(CanTrcvConf_CanTrcvChannel_Channel0, CANTRCV_TRCVMODE_STANDBY) == E_OK);
    require(CanTrcv_SetOpMode(CanTrcvConf_CanTrcvChannel_Channel0, CANTRCV_TRCVMODE_SLEEP) == E_OK);
    require(
        CanTrcv_SetWakeupMode(CanTrcvConf_CanTrcvChannel_Channel0, CANTRCV_WUMODE_ENABLE) == E_OK);
    require(
        CanTrcv_HostTriggerWakeup(CanTrcvConf_CanTrcvChannel_Channel0, CANTRCV_WU_BY_BUS) == E_OK);
    require(CanTrcv_CheckWakeup(CanTrcvConf_CanTrcvChannel_Channel0) == E_OK);
    require(CanTrcv_GetBusWuReason(CanTrcvConf_CanTrcvChannel_Channel0, &wu_reason) == E_OK);
    require(wu_reason == CANTRCV_WU_BY_BUS);
    require(
        (EcuM_GetPendingWakeupEvents() & EcuMConf_EcuMWakeupSource_WakeupCan) ==
        EcuMConf_EcuMWakeupSource_WakeupCan);
    EcuM_ValidateWakeupEvent(EcuMConf_EcuMWakeupSource_WakeupCan);
    require(
        (EcuM_GetValidatedWakeupEvents() & EcuMConf_EcuMWakeupSource_WakeupCan) ==
        EcuMConf_EcuMWakeupSource_WakeupCan);
    EcuM_ClearWakeupEvent(EcuMConf_EcuMWakeupSource_WakeupCan);
    require(
        CanTrcv_SetOpMode(CanTrcvConf_CanTrcvChannel_Channel0, CANTRCV_TRCVMODE_NORMAL) == E_OK);

    /* 3. WdgM Alive + Deadline + Internal/External Logical supervision feeding WdgIf/Wdg */
    require(Wdg_HostGetState(&wdg_state) == E_OK);
    trig_before = wdg_state.trigger_count;
    require(
        WdgM_CheckpointReached(
            WdgMConf_WdgMSupervisedEntity_SeControl,
            WdgMConf_WdgMCheckpoint_CpStart) == E_OK);
    require(
        WdgM_CheckpointReached(
            WdgMConf_WdgMSupervisedEntity_SeControl,
            WdgMConf_WdgMCheckpoint_CpWork) == E_OK);
    require(
        WdgM_CheckpointReached(
            WdgMConf_WdgMSupervisedEntity_SeControl,
            WdgMConf_WdgMCheckpoint_CpEnd) == E_OK);
    require(
        WdgM_CheckpointReached(
            WdgMConf_WdgMSupervisedEntity_SeCom,
            WdgMConf_WdgMCheckpoint_CpCom) == E_OK);
    step += 1u;
    step_one_tick(step);
    require(WdgM_GetGlobalStatus(&global_status) == E_OK);
    require(global_status == WDGM_GLOBAL_STATUS_OK);
    require(WdgM_GetLocalStatus(WdgMConf_WdgMSupervisedEntity_SeControl, &local_status) == E_OK);
    require(local_status == WDGM_LOCAL_STATUS_OK);
    require(Wdg_HostGetState(&wdg_state) == E_OK);
    require(wdg_state.trigger_count > trig_before);
    require(wdg_state.reset_triggered == FALSE);

    /* 4. Induce logical violation -> EXPIRED -> STOPPED -> trigger condition 0 -> Wdg reset */
    require(
        WdgM_CheckpointReached(
            WdgMConf_WdgMSupervisedEntity_SeControl,
            WdgMConf_WdgMCheckpoint_CpEnd) == E_OK);
    step += 1u;
    step_one_tick(step);
    require(WdgM_GetGlobalStatus(&global_status) == E_OK);
    require(global_status == WDGM_GLOBAL_STATUS_EXPIRED);
    step += 1u;
    step_one_tick(step);
    require(WdgM_GetGlobalStatus(&global_status) == E_OK);
    require(global_status == WDGM_GLOBAL_STATUS_STOPPED);
    Wdg_HostAdvanceMs(1u);
    require(Wdg_HostGetState(&wdg_state) == E_OK);
    require(wdg_state.reset_triggered == TRUE);

    /* Restore default OFF shutdown target before clean OS shutdown. */
    require(EcuM_SelectShutdownTarget(ECUM_SHUTDOWN_TARGET_OFF, 0u) == E_OK);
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
