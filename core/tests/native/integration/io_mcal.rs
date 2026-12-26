//! Native E2E execution for SWC <-> RTE (C/S + S/R) <-> IoHwAb <-> Dio / Adc / Pwm.
use super::*;
use crate::support::io_mcal::full_io_stack_variant;
use crate::support::mainline::build;
use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};

const IO_INGRESS_C: &str = r#"/** @file SWC exercising both C/S and S/R RTE ports to IoHwAb. */
#include "Rte_Ingress.h"

volatile uint8 g_io_phase = 0u;
volatile uint8 g_cs_dig_in = 0u;
volatile uint16 g_cs_ana_val = 0u;
volatile uint8 g_cs_status_ok = 0u;
volatile uint8 g_sr_dig_in = 0xFFu;
volatile uint16 g_sr_ana_val = 0u;
volatile uint8 g_sr_cmd_dig = 0u;
volatile uint16 g_sr_cmd_pwm = 0u;
volatile uint32 g_periodic_runs = 0u;

#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"

Ingress_SEC_CODE void Ingress_Periodic(void)
{
    uint32 value = 0u;
    uint8 phase = g_io_phase;
    (void)Rte_Read_RxValue_Value(&value);
    (void)Rte_Write_TxValue_Value(value);
    g_periodic_runs += 1u;

    if (phase == 1u) {
        uint8 level = 0u;
        uint16 analog = 0u;
        Std_ReturnType rc = Rte_Call_CsDigIn_ReadDigital(&level);
        if (rc == E_OK) {
            rc = Rte_Call_CsDigOut_WriteDigital(level);
        }
        if (rc == E_OK) {
            rc = Rte_Call_CsAnaVolt_ReadAnalog(&analog);
        }
        if (rc == E_OK) {
            rc = Rte_Call_CsPwmFan_SetPwmDuty(analog);
        }
        g_cs_dig_in = level;
        g_cs_ana_val = analog;
        g_cs_status_ok = (rc == E_OK) ? 1u : 0u;
    } else if (phase == 2u) {
        Std_ReturnType rc = Rte_Call_CsPwmFan_SetPwmPeriodAndDuty(40000u, 0x4000u);
        g_cs_status_ok = (rc == E_OK) ? 1u : 0u;
    } else if (phase == 3u) {
        Std_ReturnType rc = Rte_Call_CsPwmFan_SetPwmOutputToIdle();
        g_cs_status_ok = (rc == E_OK) ? 1u : 0u;
    } else if (phase == 4u) {
        uint8 level = 0u;
        uint16 analog = 0u;
        (void)Rte_Write_SrDigOut_Level(g_sr_cmd_dig);
        (void)Rte_Write_SrPwmFan_Duty(g_sr_cmd_pwm);
        if (Rte_Read_SrDigIn_Level(&level) == E_OK) {
            g_sr_dig_in = level;
        }
        if (Rte_Read_SrAnaVolt_Value(&analog) == E_OK) {
            g_sr_ana_val = analog;
        }
    }
}

Ingress_SEC_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    if (Data == NULL_PTR) {
        return E_NOT_OK;
    }
    Data[0] = 0u;
    Data[1] = 0u;
    Data[2] = 0u;
    Data[3] = 0u;
    return E_OK;
}

#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
"#;

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn io_mcal_and_iohwab_swc_rte_run_end_to_end() {
    let scratch = Scratch::new();
    let project_dir = scratch.0.join("project");
    let app_path = scratch.0.join("Ingress.c");
    std::fs::write(&app_path, IO_INGRESS_C).unwrap();

    let plan = build(&full_io_stack_variant()).unwrap_or_else(|issues| panic!("{issues:#?}"));
    prepare_ecu_project_with_applications(
        &plan,
        tooling::native_target(),
        &[ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: app_path,
        }],
    )
    .unwrap_or_else(|issues| panic!("{issues:#?}"))
    .generate(&project_dir)
    .unwrap();

    let binary = os::build_ecu(
        &project_dir,
        &scratch.0.join("build"),
        "test",
        Some(&fixture("os/io_mcal_main.c")),
    );
    let output = os::run(&binary, &[]);
    assert!(
        output.contains("io_mcal_e2e: SWC+RTE+IoHwAb+Dio+Adc+Pwm verified"),
        "{output}"
    );
}
