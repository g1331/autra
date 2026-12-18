//! Native Config-Only CMake seam verification against external vendor-neutral R24-11 MCAL stubs
//! for all M4 stacks (Gpt, Wdg/WdgIf/WdgM/EcuM/CanTrcv, Dio/Adc/Pwm/IoHwAb, Lin/LinTrcv/LinIf/LinSM,
//! and Fls persistence), including positive compilation, missing-header rejection, and `#error`
//! injection proving zero silent fallback to `runtime/mcal/`.

use super::*;
use crate::support::external_sdk::{MOCK_LIN_GENERAL_TYPES_H, populate_full_mcal_mock_sdk};
use autosar_config_core::execution::ProcessOwner;
use autosar_config_core::integration::external_sdk::{
    ExternalSdkVerifyStage, verify_external_sdk_config_only_build,
};
use autosar_config_core::target::ExecutionSettings;
use std::fs;

#[test]
fn external_sdk_m4_mcal_stacks_compile_and_reject_missing_or_corrupted_headers() {
    let target = tooling::native_target();
    let settings = ExecutionSettings::from_environment()
        .expect("native-tests requires host CMake and C compiler toolchain");
    let owner = ProcessOwner::with_python(&settings.python).unwrap();
    let scratch = Scratch::new();

    struct NativeStackCase {
        name: &'static str,
        sources: Vec<autosar_config_core::integration::InputSource>,
        mcal_headers: &'static [(&'static str, &'static str)],
    }

    let cases = [
        NativeStackCase {
            name: "gpt",
            sources: crate::support::os_variants::gpt_hardware_counter_variant(),
            mcal_headers: &[("Gpt.h", "mcal/Gpt/include/Gpt.h")],
        },
        NativeStackCase {
            name: "ecum-wdg-cantrcv",
            sources: crate::support::ecum_wdg_cantrcv::full_stack_variant(),
            mcal_headers: &[("Wdg.h", "mcal/Wdg/include/Wdg.h")],
        },
        NativeStackCase {
            name: "io-mcal",
            sources: crate::support::io_mcal::full_io_stack_variant(),
            mcal_headers: &[
                ("Dio.h", "mcal/Dio/include/Dio.h"),
                ("Adc.h", "mcal/Adc/include/Adc.h"),
                ("Pwm.h", "mcal/Pwm/include/Pwm.h"),
            ],
        },
        NativeStackCase {
            name: "lin-stack",
            sources: crate::support::lin_stack::full_lin_stack_variant(),
            mcal_headers: &[("Lin.h", "mcal/Lin/include/Lin.h")],
        },
        NativeStackCase {
            name: "persistence-fls",
            sources: crate::support::persistence::sources(),
            mcal_headers: &[("Fls.h", "mcal/Fls/include/Fls.h")],
        },
    ];

    for case in cases {
        let workspace =
            live_pipeline_workspace(&scratch.0.join(format!("ws-{}", case.name)), &case.sources);
        let plan = workspace.saved_integration_plan().unwrap();

        // 1. Positive: full R24-11 external MCAL stubs compile cleanly through CMake + C99/MSVC.
        let ok_sdk = scratch.0.join(format!("sdk-ok-{}", case.name));
        populate_full_mcal_mock_sdk(&ok_sdk);
        let ok_report = verify_external_sdk_config_only_build(
            &workspace, &plan, target, &ok_sdk, &settings, &owner,
        )
        .unwrap();
        assert!(
            ok_report.passed,
            "{}: expected Config-Only seam build to pass:\nsummary: {}\nlog:\n{}",
            case.name, ok_report.summary, ok_report.log
        );
        assert_eq!(ok_report.stage, ExternalSdkVerifyStage::Passed);
        assert!(ok_report.compiled_units > 0);
        assert!(ok_report.missing_required_headers.is_empty());

        for &(header_name, rel_path) in case.mcal_headers {
            // 2. Negative (missing header): must fail at Probe stage with exact missing header name.
            let missing_sdk = scratch
                .0
                .join(format!("sdk-missing-{}-{header_name}", case.name));
            populate_full_mcal_mock_sdk(&missing_sdk);
            fs::remove_file(missing_sdk.join(rel_path)).unwrap();
            let missing_report = verify_external_sdk_config_only_build(
                &workspace,
                &plan,
                target,
                &missing_sdk,
                &settings,
                &owner,
            )
            .unwrap();
            assert!(
                !missing_report.passed,
                "{}: removing {header_name} must fail verification",
                case.name
            );
            assert_eq!(missing_report.stage, ExternalSdkVerifyStage::Probe);
            assert_eq!(missing_report.missing_required_headers, vec![header_name]);

            // 3. Negative (#error injection): append `#error` to the external SDK header while
            //    keeping valid declarations so GCC/Clang/MSVC emit only the sentinel diagnostic
            //    without cascading type-error noise under parallel ninja builds, proving the
            //    compiler reads the external SDK header rather than falling back to runtime/mcal/.
            let sentinel = format!("intentional external SDK {header_name} isolation sentinel");
            let broken_sdk = scratch
                .0
                .join(format!("sdk-broken-{}-{header_name}", case.name));
            populate_full_mcal_mock_sdk(&broken_sdk);
            let target_header = broken_sdk.join(rel_path);
            let mut content = fs::read_to_string(&target_header).unwrap();
            content.push_str(&format!("\n#error \"{sentinel}\"\n"));
            fs::write(&target_header, content).unwrap();
            let broken_report = verify_external_sdk_config_only_build(
                &workspace,
                &plan,
                target,
                &broken_sdk,
                &settings,
                &owner,
            )
            .unwrap();
            assert!(
                !broken_report.passed,
                "{}: corrupted {header_name} must fail build",
                case.name
            );
            assert_eq!(broken_report.stage, ExternalSdkVerifyStage::Build);
            assert!(
                broken_report.log.contains(&sentinel),
                "{}: expected external {header_name} sentinel in compiler log, got:\n{}",
                case.name,
                broken_report.log
            );
        }
    }

    // 4. Optional Lin_GeneralTypes.h precedence: when external SDK supplies Lin_GeneralTypes.h,
    //    fallback staging omits Autra's copy so the external header compiles cleanly AND takes effect.
    let lin_ws = live_pipeline_workspace(
        &scratch.0.join("ws-lin-general-types"),
        &crate::support::lin_stack::full_lin_stack_variant(),
    );
    let lin_plan = lin_ws.saved_integration_plan().unwrap();

    let lin_ext_ok = scratch.0.join("sdk-lin-ext-general-types-ok");
    populate_full_mcal_mock_sdk(&lin_ext_ok);
    fs::write(
        lin_ext_ok.join("mcal/Lin/include/Lin_GeneralTypes.h"),
        MOCK_LIN_GENERAL_TYPES_H,
    )
    .unwrap();
    let lin_ext_ok_report = verify_external_sdk_config_only_build(
        &lin_ws,
        &lin_plan,
        target,
        &lin_ext_ok,
        &settings,
        &owner,
    )
    .unwrap();
    assert!(
        lin_ext_ok_report.passed,
        "expected LIN stack with external Lin_GeneralTypes.h to pass:\n{}",
        lin_ext_ok_report.log
    );

    let lin_ext_broken = scratch.0.join("sdk-lin-ext-general-types-broken");
    populate_full_mcal_mock_sdk(&lin_ext_broken);
    let lin_gt_sentinel = "external Lin_GeneralTypes.h precedence sentinel";
    fs::write(
        lin_ext_broken.join("mcal/Lin/include/Lin_GeneralTypes.h"),
        format!("{MOCK_LIN_GENERAL_TYPES_H}\n#error \"{lin_gt_sentinel}\"\n"),
    )
    .unwrap();
    let lin_ext_broken_report = verify_external_sdk_config_only_build(
        &lin_ws,
        &lin_plan,
        target,
        &lin_ext_broken,
        &settings,
        &owner,
    )
    .unwrap();
    assert!(!lin_ext_broken_report.passed);
    assert_eq!(lin_ext_broken_report.stage, ExternalSdkVerifyStage::Build);
    assert!(
        lin_ext_broken_report.log.contains(lin_gt_sentinel),
        "expected external Lin_GeneralTypes.h sentinel in compiler log, got:\n{}",
        lin_ext_broken_report.log
    );
}
