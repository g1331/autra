/* Native E2E test for SWC <-> RTE (C/S + S/R) <-> IoHwAb <-> Dio / Adc / Pwm. */
#include "Adc.h"
#include "Adc_Cfg.h"
#include "Adc_Host.h"
#include "Dio.h"
#include "Dio_Cfg.h"
#include "Dio_Host.h"
#include "Ecu_Target.h"
#include "IoHwAb.h"
#include "IoHwAb_Cfg.h"
#include "Os_Backend.h"
#include "Os_Host.h"
#include "Pwm.h"
#include "Pwm_Cfg.h"
#include "Pwm_Host.h"
#include <stdio.h>

extern volatile uint8 g_io_phase;
extern volatile uint8 g_cs_dig_in;
extern volatile uint16 g_cs_ana_val;
extern volatile uint8 g_cs_status_ok;
extern volatile uint8 g_sr_dig_in;
extern volatile uint16 g_sr_ana_val;
extern volatile uint8 g_sr_cmd_dig;
extern volatile uint16 g_sr_cmd_pwm;
extern volatile uint32 g_periodic_runs;

static void require_at(int accepted, unsigned line)
{
    if (accepted == 0) {
        (void)fprintf(stderr, "IoHwAb/Dio/Adc/Pwm E2E assertion failed: line=%u\n", line);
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
    require(puts("io_mcal_e2e: SWC+RTE+IoHwAb+Dio+Adc+Pwm verified") != EOF);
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
    Adc_ValueGroupType adc_buf[2] = {0u, 0u};
    Dio_LevelType out_level = STD_LOW;
    Pwm_HostChannelStateType pwm_state;
    Std_VersionInfoType ver;
    (void)argument;

    while (Ecu_TargetState() != ECU_TARGET_READY) {
        require(Os_HostMonotonicMs() - started < 5000u);
        Os_HostSleepMs(1u);
    }

    /* Setup ADC result buffer and inject host stimulus for Phase 1 (RTE C/S). */
    require(Adc_SetupResultBuffer(AdcConf_AdcGroup_AdcGrp0, adc_buf) == E_OK);
    require(Dio_HostInjectChannelLevel(DioConf_DioChannel_ChIn0, STD_HIGH) == E_OK);
    require(Adc_HostSetChannelValue(0u, 1111u) == E_OK);
    require(Adc_HostSetChannelValue(1u, 2750u) == E_OK);
    Adc_StartGroupConversion(AdcConf_AdcGroup_AdcGrp0);
    require(Adc_GetGroupStatus(AdcConf_AdcGroup_AdcGrp0) == ADC_BUSY);
    require(Adc_HostCompleteGroupConversion(AdcConf_AdcGroup_AdcGrp0) == E_OK);
    require(Adc_GetGroupStatus(AdcConf_AdcGroup_AdcGrp0) == ADC_STREAM_COMPLETED);

    /* Phase 1: SWC calls RTE C/S ports -> IoHwAb -> Dio/Adc/Pwm. */
    g_io_phase = 1u;
    step_ticks(&step, 10u);
    require(g_periodic_runs >= 1u);
    require(g_cs_status_ok == 1u);
    require(g_cs_dig_in == STD_HIGH);
    require(g_cs_ana_val == 2750u);
    /* DigOut is active-low: logical STD_HIGH drives physical STD_LOW on ChOut1. */
    require(Dio_HostGetChannelLevel(DioConf_DioChannel_ChOut1, &out_level) == E_OK);
    require(out_level == STD_LOW);
    require(Pwm_HostGetChannelState(PwmConf_PwmChannel_PwmCh0, &pwm_state) == E_OK);
    require(pwm_state.duty_cycle == 2750u);
    require(pwm_state.in_idle == FALSE);

    /* Phase 2: SWC exercises SetPwmPeriodAndDuty + SetPwmOutputToIdle over C/S. */
    g_io_phase = 2u;
    step_ticks(&step, 10u);
    require(g_cs_status_ok == 1u);
    require(Pwm_HostGetChannelState(PwmConf_PwmChannel_PwmCh0, &pwm_state) == E_OK);
    require(pwm_state.period == 40000u);
    require(pwm_state.duty_cycle == 0x4000u);

    g_io_phase = 3u;
    step_ticks(&step, 10u);
    require(g_cs_status_ok == 1u);
    require(Pwm_HostGetChannelState(PwmConf_PwmChannel_PwmCh0, &pwm_state) == E_OK);
    require(pwm_state.in_idle == TRUE);

    /* Phase 4: SWC uses RTE S/R ports bridged by generated IoHwAb_MainFunction. */
    require(Dio_HostInjectChannelLevel(DioConf_DioChannel_ChIn0, STD_LOW) == E_OK);
    require(Adc_HostSetChannelValue(1u, 3333u) == E_OK);
    Adc_StartGroupConversion(AdcConf_AdcGroup_AdcGrp0);
    require(Adc_HostCompleteGroupConversion(AdcConf_AdcGroup_AdcGrp0) == E_OK);
    g_sr_cmd_dig = STD_LOW;
    g_sr_cmd_pwm = 0x6000u;
    g_io_phase = 4u;
    /* Cycle 1: Ingress writes S/R outputs, IoHwAb_MainFunction bridges inputs & outputs.
     * Cycle 2: Ingress reads refreshed S/R inputs. */
    step_ticks(&step, 20u);
    require(g_sr_dig_in == STD_LOW);
    require(g_sr_ana_val == 3333u);
    /* Active-low DigOutSr with logical STD_LOW -> physical STD_HIGH on ChOut2. */
    require(Dio_HostGetChannelLevel(DioConf_DioChannel_ChOut2, &out_level) == E_OK);
    require(out_level == STD_HIGH);
    require(Pwm_HostGetChannelState(PwmConf_PwmChannel_PwmCh1, &pwm_state) == E_OK);
    require(pwm_state.duty_cycle == 0x6000u);
    require(pwm_state.in_idle == FALSE);

    /* Direct MCAL spot-checks: Dio Flip/Group, Pwm GetOutputState, GetVersionInfo. */
    require(Dio_FlipChannel(DioConf_DioChannel_ChOut1) == STD_HIGH);
    Dio_WriteChannelGroup(DioConf_DioChannelGroup_GrpLow4, 0x0Au);
    require(Dio_ReadChannelGroup(DioConf_DioChannelGroup_GrpLow4) == 0x0Au);
    /* PwmCh1 has PWM_LOW polarity and duty 0x6000 (active), so output state is PWM_LOW. */
    require(Pwm_GetOutputState(PwmConf_PwmChannel_PwmCh1) == PWM_LOW);
    Dio_GetVersionInfo(&ver);
    require(ver.moduleID == 120u);
    Adc_GetVersionInfo(&ver);
    require(ver.moduleID == 123u);
    Pwm_GetVersionInfo(&ver);
    require(ver.moduleID == 121u);
    IoHwAb_GetVersionInfo(&ver);
    require(ver.moduleID == 254u);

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
