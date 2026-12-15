//! End-to-end native CMake + C compiler + CTest verification of the generated
//! `app/` SWC unit test scaffold (`Mock_Rte` + pinned MIT `Unity` + `CTest`).

use super::*;
use crate::support::generated_packages::standard_named;
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::prepared::{
    DeliveryOptions, prepare_ecu_project_for_workspace_with_options,
};
use std::fs;
use std::path::Path;
use std::process::Command;

fn configure_build_and_ctest(project_dir: &Path, build_dir: &Path) -> String {
    let settings = tooling::execution_settings();
    let cmake = settings
        .cmake
        .as_deref()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| Path::new("cmake").to_path_buf());
    let ctest = cmake
        .parent()
        .map(|dir| dir.join(if cfg!(windows) { "ctest.exe" } else { "ctest" }))
        .filter(|path| path.is_file())
        .unwrap_or_else(|| Path::new("ctest").to_path_buf());

    let mut configure = Command::new(&cmake);
    configure.args(["-S", &project_dir.display().to_string()]);
    configure.args(["-B", &build_dir.display().to_string()]);
    if let Some(ninja) = settings.ninja.as_deref() {
        configure.args(["-G", "Ninja"]);
        configure.arg(format!("-DCMAKE_MAKE_PROGRAM={}", ninja.display()));
    }
    configure.arg(format!(
        "-DCMAKE_C_COMPILER={}",
        settings.compiler.display()
    ));
    configure.arg("-DCMAKE_EXPORT_COMPILE_COMMANDS=ON");
    let cfg_out = configure.output().unwrap();
    assert!(
        cfg_out.status.success(),
        "cmake configure failed:\n{}\n{}",
        String::from_utf8_lossy(&cfg_out.stdout),
        String::from_utf8_lossy(&cfg_out.stderr)
    );

    let build_out = Command::new(&cmake)
        .args(["--build", &build_dir.display().to_string(), "--parallel"])
        .output()
        .unwrap();
    assert!(
        build_out.status.success(),
        "cmake build failed:\n{}\n{}",
        String::from_utf8_lossy(&build_out.stdout),
        String::from_utf8_lossy(&build_out.stderr)
    );

    let test_out = Command::new(&ctest)
        .args([
            "--test-dir",
            &build_dir.display().to_string(),
            "--output-on-failure",
            "-V",
        ])
        .output()
        .unwrap();
    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&test_out.stdout),
        String::from_utf8_lossy(&test_out.stderr)
    );
    assert!(test_out.status.success(), "ctest failed:\n{combined}");
    combined
}

#[test]
fn standalone_standard_ecu_builds_and_passes_app_unit_tests_with_ctest() {
    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("proj"), "StandardUnitTest");
    let plan = workspace.saved_integration_plan().unwrap();
    let out_dir = scratch.0.join("delivered");
    let build_dir = scratch.0.join("build");

    prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        tooling::native_target(),
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap()
    .generate(&out_dir)
    .unwrap();

    let log = configure_build_and_ctest(&out_dir, &build_dir);
    assert!(
        log.contains("ecu_probe"),
        "virtual ECU probe test must still run: {log}"
    );
    assert!(
        log.contains("app_test_app_example"),
        "app unit test must be registered and run under CTest: {log}"
    );
    assert!(
        log.contains("test_periodic_step_echoes_received_value:PASS"),
        "Unity echo test must pass: {log}"
    );
    assert!(
        log.contains("test_periodic_step_skips_write_when_never_received:PASS"),
        "Unity status injection test must pass: {log}"
    );
}

#[test]
fn multi_swc_sr_cs_and_mode_ports_all_pass_with_real_cmake_and_ctest() {
    let scratch = Scratch::new();
    let mut workspace =
        live_pipeline_workspace(&scratch.0.join("mode-cs-proj"), &swc_managed_mode_inputs());
    let init = workspace.preview_application_initialization().unwrap();
    workspace.initialize_application_previewed(&init).unwrap();
    let plan = workspace.saved_integration_plan().unwrap();
    let out_dir = scratch.0.join("delivered");
    let build_dir = scratch.0.join("build");

    prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        tooling::native_target(),
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap()
    .generate(&out_dir)
    .unwrap();

    // Write a dedicated Unity white-box suite verifying Mock_Rte_Reset, S/R, C/S
    // (return code, OUT handler callback, call count, last-IN snapshot), and Mode ports
    // across multiple SWCs in the same composition.
    let suite = r#"#include "unity.h"
#include "Mock_Rte.h"
#include "Rte_Observe.h"

static Std_ReturnType fake_transform(uint32 Input, uint32 *Output, uint32 *State)
{
    if (Output != NULL_PTR) {
        *Output = Input * 3u + 1u;
    }
    if (State != NULL_PTR) {
        *State = *State + Input;
    }
    return RTE_E_OK;
}

void setUp(void)
{
    Mock_Rte_Reset();
}

void tearDown(void)
{
}

static void test_sr_cs_and_mode_fakes_with_reset(void)
{
    uint32 value = 0u;
    uint32 transformed = 0u;
    uint32 state = 5u;

    /* Initial ComSpec value on Observe.Value is 9u and counters start at 0u. */
    TEST_ASSERT_EQUAL_UINT32(9u, Mock_Rte_Get_Observe_Value_Value());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_Observe_Value_Value_ReadCount());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_ResultService_Transform_CallCount());

    /* S/R set value + status injection + read count */
    Mock_Rte_Set_Observe_Value_Value(42u);
    Mock_Rte_Set_Observe_Value_Value_Status(RTE_E_MAX_AGE_EXCEEDED);
    TEST_ASSERT_EQUAL_UINT8(RTE_E_MAX_AGE_EXCEEDED, Rte_Read_Value_Value(&value));
    TEST_ASSERT_EQUAL_UINT32(42u, value);
    TEST_ASSERT_EQUAL_UINT32(1u, Mock_Rte_Get_Observe_Value_Value_ReadCount());

    /* C/S preset return code + last-IN / last-INOUT snapshots + call count */
    Mock_Rte_Set_ResultService_Transform_Return(E_NOT_OK);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, Rte_Call_ResultService_Transform(17u, &transformed, &state));
    TEST_ASSERT_EQUAL_UINT32(1u, Mock_Rte_Get_ResultService_Transform_CallCount());
    TEST_ASSERT_EQUAL_UINT32(17u, Mock_Rte_Get_ResultService_Transform_Last_Input());
    TEST_ASSERT_EQUAL_UINT32(5u, Mock_Rte_Get_ResultService_Transform_Last_State());

    /* C/S callback handler populating OUT and INOUT parameters */
    Mock_Rte_Set_ResultService_Transform_Handler(fake_transform);
    TEST_ASSERT_EQUAL_UINT8(RTE_E_OK, Rte_Call_ResultService_Transform(10u, &transformed, &state));
    TEST_ASSERT_EQUAL_UINT32(31u, transformed);
    TEST_ASSERT_EQUAL_UINT32(15u, state);
    TEST_ASSERT_EQUAL_UINT32(2u, Mock_Rte_Get_ResultService_Transform_CallCount());
    TEST_ASSERT_EQUAL_UINT32(10u, Mock_Rte_Get_ResultService_Transform_Last_Input());
    TEST_ASSERT_EQUAL_UINT32(5u, Mock_Rte_Get_ResultService_Transform_Last_State());

    /* Mode-switch read fake and counter */
    Mock_Rte_Set_Observe_First_Mode_Mode(RTE_MODE_PowerState_Active);
    TEST_ASSERT_EQUAL_UINT8(RTE_MODE_PowerState_Active, Rte_Mode_First_Mode());
    TEST_ASSERT_EQUAL_UINT32(1u, Mock_Rte_Get_Observe_First_Mode_ModeCallCount());

    /* Mock_Rte_Reset restores ComSpec initial values and zeroes all counters */
    Mock_Rte_Reset();
    TEST_ASSERT_EQUAL_UINT32(9u, Mock_Rte_Get_Observe_Value_Value());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_Observe_Value_Value_ReadCount());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_ResultService_Transform_CallCount());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_ResultService_Transform_Last_Input());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_ResultService_Transform_Last_State());
    TEST_ASSERT_EQUAL_UINT8(RTE_MODE_PowerState_Idle, Mock_Rte_Get_Observe_First_Mode_Mode());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_Observe_First_Mode_ModeCallCount());
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_sr_cs_and_mode_fakes_with_reset);
    return UNITY_END();
}
"#;
    fs::write(out_dir.join("app/tests/test_full_mock_rte.c"), suite).unwrap();

    // Also exercise Mode Switch + S/R Write on Process SWC in a separate test TU.
    let process_suite = r#"#include "unity.h"
#include "Mock_Rte.h"
#include "Rte_Process.h"

void setUp(void)
{
    Mock_Rte_Reset();
}

void tearDown(void)
{
}

static void test_process_write_and_mode_switch_fakes(void)
{
    TEST_ASSERT_EQUAL_UINT8(RTE_E_OK, Rte_Write_Result_Value(99u));
    TEST_ASSERT_EQUAL_UINT32(99u, Mock_Rte_Get_Process_Result_Value());
    TEST_ASSERT_EQUAL_UINT32(1u, Mock_Rte_Get_Process_Result_Value_WriteCount());

    Mock_Rte_Set_Primary_Mode_SwitchReturn(SCHM_E_LIMIT);
    TEST_ASSERT_EQUAL_UINT8(SCHM_E_LIMIT, Rte_Switch_Primary_Mode(RTE_MODE_PowerState_Active));
    TEST_ASSERT_EQUAL_UINT8(RTE_MODE_PowerState_Active, Mock_Rte_Get_Primary_Mode_LastMode());
    TEST_ASSERT_EQUAL_UINT32(1u, Mock_Rte_Get_Primary_Mode_SwitchCallCount());

    Mock_Rte_Reset();
    TEST_ASSERT_EQUAL_UINT32(2u, Mock_Rte_Get_Process_Result_Value());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_Process_Result_Value_WriteCount());
    TEST_ASSERT_EQUAL_UINT8(RTE_MODE_PowerState_Idle, Mock_Rte_Get_Primary_Mode_Mode());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_Primary_Mode_SwitchCallCount());
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_process_write_and_mode_switch_fakes);
    return UNITY_END();
}
"#;
    fs::write(out_dir.join("app/tests/test_process_mode.c"), process_suite).unwrap();

    let log = configure_build_and_ctest(&out_dir, &build_dir);
    assert!(log.contains("app_test_app_example"));
    assert!(log.contains("app_test_full_mock_rte"));
    assert!(log.contains("app_test_process_mode"));
    assert!(log.contains("test_sr_cs_and_mode_fakes_with_reset:PASS"));
    assert!(log.contains("test_process_write_and_mode_switch_fakes:PASS"));
}
