//! External vendor chip SDK / MCAL directory probing, ADR 0035 manifest binding
//! compatibility, and Config-Only GenData CMake seam compilation verification.

use super::*;
use crate::support::generated_packages::standard_named;
use autosar_config_core::Workspace;
use autosar_config_core::arxml::{DeliveryMode, ExternalSdkBinding, ProjectDeliveryDefaults};
use autosar_config_core::execution::ProcessOwner;
use autosar_config_core::integration::external_sdk::{
    EXTERNAL_SDK_PROBE_FORMAT_VERSION, EXTERNAL_SDK_PROBE_SCHEMA, ExternalMcalArMinor,
    ExternalSdkSeamOptions, ExternalSdkVerifyStage, probe_external_sdk,
    probe_external_sdk_with_options, verify_external_sdk_config_only_build,
    verify_external_sdk_config_only_build_with_options,
};
use autosar_config_core::target::{BuildTarget, ExecutionSettings};
use std::fs;
use std::path::Path;

const MOCK_PLATFORM_TYPES_H: &str = r#"/** @file Minimal external vendor Platform_Types.h stub for seam verification. */
#ifndef PLATFORM_TYPES_H
#define PLATFORM_TYPES_H
#include <stdbool.h>
#include <stdint.h>

#define PLATFORM_AR_RELEASE_MAJOR_VERSION 4U
#define PLATFORM_AR_RELEASE_MINOR_VERSION 10U
#define PLATFORM_AR_RELEASE_REVISION_VERSION 0U

#define CPU_TYPE_8 8u
#define CPU_TYPE_16 16u
#define CPU_TYPE_32 32u
#define CPU_TYPE_64 64u
#define CPU_TYPE CPU_TYPE_32
#define MSB_FIRST 0u
#define LSB_FIRST 1u
#define CPU_BIT_ORDER LSB_FIRST
#define HIGH_BYTE_FIRST 0u
#define LOW_BYTE_FIRST 1u
#define CPU_BYTE_ORDER LOW_BYTE_FIRST

#ifndef TRUE
#define TRUE true
#endif
#ifndef FALSE
#define FALSE false
#endif

typedef _Bool boolean;
typedef int8_t sint8;
typedef int16_t sint16;
typedef int32_t sint32;
typedef int64_t sint64;
typedef uint8_t uint8;
typedef uint16_t uint16;
typedef uint32_t uint32;
typedef uint64_t uint64;
typedef int_least8_t sint8_least;
typedef int_least16_t sint16_least;
typedef int_least32_t sint32_least;
typedef uint_least8_t uint8_least;
typedef uint_least16_t uint16_least;
typedef uint_least32_t uint32_least;
typedef float float32;
typedef double float64;
#endif
"#;

const MOCK_COMPILER_H: &str = r#"/** @file Minimal external vendor Compiler.h stub for seam verification. */
#ifndef COMPILER_H
#define COMPILER_H
#define COMPILER_AR_RELEASE_MAJOR_VERSION 4U
#define COMPILER_AR_RELEASE_MINOR_VERSION 10U
#define AUTOMATIC
#define TYPEDEF
#define STATIC static
#define INLINE inline
#define LOCAL_INLINE static inline
#define FUNC(rettype, memclass) rettype
#define P2VAR(ptrtype, memclass, ptrclass) ptrtype *
#define P2CONST(ptrtype, memclass, ptrclass) const ptrtype *
#define CONSTP2VAR(ptrtype, memclass, ptrclass) ptrtype * const
#define CONSTP2CONST(ptrtype, memclass, ptrclass) const ptrtype * const
#define CONST(consttype, memclass) const consttype
#define VAR(vartype, memclass) vartype
/* Deliberate -Wextra warning outside a system include directory. */
static inline int vendor_value(int unused) { return 1; }
#endif
"#;

const MOCK_CAN_H: &str = r#"/** @file Minimal external vendor Can.h MCAL stub for seam verification. */
#ifndef CAN_H
#define CAN_H
#include "Can_Version.h"
#include "Can_GeneralTypes.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

#define CAN_SID_MAIN_FUNCTION_READ 0x08u

typedef struct {
    uint8 controller_count;
} Can_ConfigType;

#define CAN_START_SEC_CODE
#include "Can_MemMap.h"
CAN_SEC_CODE void Can_Init(const Can_ConfigType *Config);
CAN_SEC_CODE void Can_DeInit(void);
CAN_SEC_CODE Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition);
CAN_SEC_CODE Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr);
CAN_SEC_CODE Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);
CAN_SEC_CODE Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo);
CAN_SEC_CODE void Can_MainFunction_Write(void);
CAN_SEC_CODE void Can_MainFunction_Read(void);
CAN_SEC_CODE void Can_MainFunction_BusOff(void);
CAN_SEC_CODE void Can_MainFunction_Mode(void);
#define CAN_STOP_SEC_CODE
#include "Can_MemMap.h"
#endif
"#;

fn populate_mock_sdk(sdk_root: &Path) {
    fs::create_dir_all(sdk_root.join("include")).unwrap();
    fs::create_dir_all(sdk_root.join("mcal/Can/include")).unwrap();
    fs::create_dir_all(sdk_root.join("mcal/Dio/include")).unwrap();
    fs::create_dir_all(sdk_root.join("startup")).unwrap();
    fs::create_dir_all(sdk_root.join("linker")).unwrap();
    fs::create_dir_all(sdk_root.join("cmake")).unwrap();

    fs::write(
        sdk_root.join("include/Platform_Types.h"),
        MOCK_PLATFORM_TYPES_H,
    )
    .unwrap();
    fs::write(sdk_root.join("include/Compiler.h"), MOCK_COMPILER_H).unwrap();
    fs::write(sdk_root.join("mcal/Can/include/Can.h"), MOCK_CAN_H).unwrap();
    fs::write(
        sdk_root.join("mcal/Dio/include/Dio.h"),
        "/* Mock Dio.h */\n#ifndef DIO_H\n#define DIO_H\n#endif\n",
    )
    .unwrap();
    fs::write(
        sdk_root.join("startup/startup_mock.c"),
        "void Reset_Handler(void) {}\n",
    )
    .unwrap();
    fs::write(
        sdk_root.join("startup/irq_vectors.S"),
        "/* mock vector table */\n",
    )
    .unwrap();
    fs::write(
        sdk_root.join("linker/linker.ld"),
        "MEMORY { FLASH (rx) : ORIGIN = 0x00400000, LENGTH = 2M }\n",
    )
    .unwrap();
    fs::write(
        sdk_root.join("cmake/chip_toolchain.cmake"),
        "# Mock chip toolchain fragment\n",
    )
    .unwrap();
}

#[test]
fn probe_detects_headers_startup_linker_cmake_and_skips_symlink_loops() {
    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("Project"), "SdkProbeEcu");
    let plan = workspace.saved_integration_plan().unwrap();

    let sdk_root = scratch.0.join("vendor-sdk");
    populate_mock_sdk(&sdk_root);

    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&sdk_root, sdk_root.join("recursive_loop")).unwrap();
    }

    let report = probe_external_sdk(&plan, &sdk_root, None).unwrap();
    assert_eq!(report.schema, EXTERNAL_SDK_PROBE_SCHEMA);
    assert_eq!(report.format_version, EXTERNAL_SDK_PROBE_FORMAT_VERSION);
    assert!(report.ready_for_config_only_build);
    assert!(report.missing_required_headers.is_empty());
    assert!(!report.truncated);
    #[cfg(unix)]
    assert_eq!(report.skipped_symlinks, 1);

    assert!(
        report.required_headers.iter().any(|h| h.header == "Can.h"
            && h.found
            && h.relative_paths == ["mcal/Can/include/Can.h"])
    );
    assert!(
        report
            .required_headers
            .iter()
            .any(|h| h.header == "Platform_Types.h" && h.found)
    );
    assert!(
        report
            .required_headers
            .iter()
            .any(|h| h.header == "Compiler.h" && h.found)
    );
    assert!(
        report
            .optional_headers
            .iter()
            .any(|h| h.header == "Dio.h" && h.found)
    );
    assert!(
        !report.enabled_modules.iter().any(|m| m == "EcuM"),
        "standard template without EcuM module should not report EcuM as enabled: {:?}",
        report.enabled_modules
    );
    assert_eq!(
        report.startup_files,
        vec!["startup/irq_vectors.S", "startup/startup_mock.c"]
    );
    assert_eq!(report.linker_scripts, vec!["linker/linker.ld"]);
    assert_eq!(report.cmake_files, vec!["cmake/chip_toolchain.cmake"]);
    assert!(
        report
            .discovered_include_dirs
            .contains(&"include".to_owned())
    );
    assert!(
        report
            .discovered_include_dirs
            .contains(&"mcal/Can/include".to_owned())
    );
    assert!(
        report
            .cmake_integration_snippet
            .contains("AUTRA_EXTERNAL_SDK_DIR")
    );
    let snippet = &report.cmake_integration_snippet;
    assert!(
        snippet
            .lines()
            .any(|line| line
                == r#"include("${CMAKE_CURRENT_LIST_DIR}/gendata/autra_gendata.cmake")"#)
    );
    assert!(!snippet.contains("generated/autra_gendata.cmake"));
    assert!(
        report
            .toolchains
            .iter()
            .any(|tool| tool.name == "arm-none-eabi-gcc")
    );
    assert!(report.boundary_notice.contains("M5"));
}

#[test]
fn probe_reports_missing_required_headers_and_refuses_nonexistent_dir() {
    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("Project"), "MissingHdrEcu");
    let plan = workspace.saved_integration_plan().unwrap();

    let missing_a = scratch.0.join("does-not-exist-a");
    let err_a = probe_external_sdk(&plan, &missing_a, None).unwrap_err();
    let msg_a = err_a.to_string();
    assert!(
        msg_a.contains(&missing_a.display().to_string()),
        "expected interpolated path in error: {msg_a}"
    );
    assert!(
        !msg_a.contains("{path}"),
        "must not leave literal {{path}} placeholder: {msg_a}"
    );

    let missing_b = scratch.0.join("does-not-exist-b");
    let err_b = probe_external_sdk(&plan, &missing_b, None).unwrap_err();
    let msg_b = err_b.to_string();
    assert!(
        msg_b.contains(&missing_b.display().to_string()),
        "expected interpolated path B in error: {msg_b}"
    );
    assert_ne!(msg_a, msg_b);

    #[cfg(unix)]
    {
        let real_target = scratch.0.join("real-target");
        fs::create_dir_all(&real_target).unwrap();
        let symlink_path = scratch.0.join("sdk-symlink");
        std::os::unix::fs::symlink(&real_target, &symlink_path).unwrap();
        let sym_err = probe_external_sdk(&plan, &symlink_path, None).unwrap_err();
        let sym_msg = sym_err.to_string();
        assert!(
            sym_msg.contains(&symlink_path.display().to_string()),
            "expected interpolated symlink path: {sym_msg}"
        );
        assert!(
            !sym_msg.contains("{path}"),
            "must not leave literal {{path}} placeholder in symlink error: {sym_msg}"
        );
    }

    let incomplete_sdk = scratch.0.join("incomplete-sdk");
    populate_mock_sdk(&incomplete_sdk);
    fs::remove_file(incomplete_sdk.join("mcal/Can/include/Can.h")).unwrap();

    let report = probe_external_sdk(&plan, &incomplete_sdk, None).unwrap();
    assert!(!report.ready_for_config_only_build);
    assert_eq!(report.missing_required_headers, vec!["Can.h"]);
}

#[test]
fn manifest_external_sdk_binding_is_optional_validated_and_preserved_across_save_as() {
    let scratch = Scratch::new();
    let dir = scratch.0.join("ManifestSdk");
    let preview = Workspace::preview_project_creation(&dir, "ManifestSdk", "standard-ecu").unwrap();
    let ws = Workspace::create_project_previewed(&preview).unwrap();
    let manifest_path = ws.project_manifest_path().unwrap().to_path_buf();
    drop(ws);

    // 1. Add optional delivery.externalSdk and verify lossless load + Save-As retention.
    let mut json: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    json["delivery"] = serde_json::json!({
        "mode": "config-only",
        "externalSdk": {
            "path": "../vendor/s32k3-rtd",
            "label": "S32K3 RTD",
            "chipFamily": "Cortex-M7"
        }
    });
    fs::write(&manifest_path, serde_json::to_vec_pretty(&json).unwrap()).unwrap();

    let cache = scratch.0.join("cache");
    let opened = Workspace::open_project_manifest(&manifest_path, &cache).unwrap();
    assert_eq!(opened.default_delivery_mode(), DeliveryMode::ConfigOnly);
    assert_eq!(
        opened.default_external_sdk(),
        Some(&ExternalSdkBinding {
            path: "../vendor/s32k3-rtd".into(),
            label: Some("S32K3 RTD".into()),
            chip_family: Some("Cortex-M7".into()),
        })
    );

    let save_as_dir = scratch.0.join("ManifestSdkCopy");
    let save_as_preview = opened.preview_save_as_project(&save_as_dir).unwrap();
    let copied = opened.save_as_project_previewed(&save_as_preview).unwrap();
    assert_eq!(copied.default_external_sdk(), opened.default_external_sdk());

    // 2. Empty externalSdk.path is rejected before any write.
    json["delivery"]["externalSdk"]["path"] = serde_json::json!("   ");
    fs::write(&manifest_path, serde_json::to_vec_pretty(&json).unwrap()).unwrap();
    let err = Workspace::open_project_manifest(&manifest_path, &cache)
        .err()
        .expect("empty externalSdk.path must fail");
    let wire = serde_json::to_value(&err).unwrap();
    assert_eq!(
        wire["key"],
        serde_json::json!("backend.arxml.project.external_sdk_path_invalid")
    );

    // 3. Omitting externalSdk keeps serialized ProjectDeliveryDefaults clean.
    let minimal: ProjectDeliveryDefaults =
        serde_json::from_str(r#"{"mode":"config-only"}"#).unwrap();
    assert!(minimal.external_sdk.is_none());
    assert!(
        !serde_json::to_string(&minimal)
            .unwrap()
            .contains("externalSdk")
    );
}

#[test]
fn config_only_external_sdk_cmake_seam_compiles_with_mock_sdk_and_fails_on_missing_or_broken_header()
 {
    let target = if cfg!(windows) {
        BuildTarget::WindowsX64ControlledV1
    } else {
        BuildTarget::LinuxX64ControlledV1
    };
    let Ok(settings) = ExecutionSettings::from_environment() else {
        // Host without CMake/C compiler skips the native compile portion cleanly.
        return;
    };
    let owner = ProcessOwner::with_python(&settings.python).unwrap();

    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("Project"), "SeamBuildEcu");
    let plan = workspace.saved_integration_plan().unwrap();

    // 1. Valid mock external chip SDK compiles Config-Only GenData + seam check cleanly.
    let sdk_root = scratch.0.join("mock-chip-sdk");
    populate_mock_sdk(&sdk_root);
    let ok_report = verify_external_sdk_config_only_build(
        &workspace, &plan, target, &sdk_root, &settings, &owner,
    )
    .unwrap();
    assert!(
        ok_report.passed,
        "expected external SDK seam build to pass:\nsummary: {}\nlog:\n{}",
        ok_report.summary, ok_report.log
    );
    assert_eq!(ok_report.stage, ExternalSdkVerifyStage::Passed);
    assert!(ok_report.compiled_units > 0);
    assert!(ok_report.missing_required_headers.is_empty());

    // 2. Removing required Can.h fails precisely at Probe stage reporting Can.h.
    let missing_sdk = scratch.0.join("missing-can-sdk");
    populate_mock_sdk(&missing_sdk);
    fs::remove_file(missing_sdk.join("mcal/Can/include/Can.h")).unwrap();
    let missing_report = verify_external_sdk_config_only_build(
        &workspace,
        &plan,
        target,
        &missing_sdk,
        &settings,
        &owner,
    )
    .unwrap();
    assert!(!missing_report.passed);
    assert_eq!(missing_report.stage, ExternalSdkVerifyStage::Probe);
    assert_eq!(missing_report.missing_required_headers, vec!["Can.h"]);

    // 3. Corrupting Can.h fails at Build stage with a real compiler error (proves compiler reads external SDK Can.h!).
    let broken_sdk = scratch.0.join("broken-can-sdk");
    populate_mock_sdk(&broken_sdk);
    fs::write(
        broken_sdk.join("mcal/Can/include/Can.h"),
        "#error \"intentional external SDK Can.h contract failure\"\n",
    )
    .unwrap();
    let broken_report = verify_external_sdk_config_only_build(
        &workspace,
        &plan,
        target,
        &broken_sdk,
        &settings,
        &owner,
    )
    .unwrap();
    assert!(!broken_report.passed);
    assert_eq!(broken_report.stage, ExternalSdkVerifyStage::Build);
    assert!(
        broken_report
            .log
            .contains("intentional external SDK Can.h contract failure"),
        "expected compiler diagnostic from external SDK Can.h, got:\n{}",
        broken_report.log
    );
}

#[test]
fn probe_reports_synthesized_routing_and_selected_diagnostic_and_communication_modules() {
    let scratch = Scratch::new();
    populate_mock_sdk(&scratch.0);
    let check = |sources: Vec<autosar_config_core::integration::InputSource>, expected: &[&str]| {
        let plan = mainline::build(&sources).unwrap();
        let modules = probe_external_sdk(&plan, &scratch.0, None)
            .unwrap()
            .enabled_modules;
        for name in expected {
            assert!(
                modules.iter().any(|m| m == name),
                "missing {name} in {modules:?}"
            );
        }
        assert_eq!(
            modules.iter().any(|m| m == "FiM"),
            expected.contains(&"FiM")
        );
    };
    check(
        dem::sources(),
        &[
            "Dem", "Os", "Det", "BswM", "Crc", "Can", "CanIf", "LSduR", "PduR", "Com", "ComM",
            "CanTp", "Dcm",
        ],
    );
    check(dem::with_fim(dem::sources()), &["Dem", "FiM"]);
    check(
        nm::sources(1, 1, false, true),
        &["CanSM", "CanNm", "Nm", "LSduR"],
    );
    check(nm::xcp_sources(false), &["Xcp", "LSduR"]);
    check(
        com_protection::sources(com_protection::PROFILES[0]),
        &["E2E"],
    );
}

#[test]
fn probe_derives_enabled_modules_and_required_mcal_headers_for_all_m4_stacks() {
    use crate::support::external_sdk::{MOCK_LIN_GENERAL_TYPES_H, populate_full_mcal_mock_sdk};

    struct StackCase {
        name: &'static str,
        sources: Vec<autosar_config_core::integration::InputSource>,
        expected_modules: &'static [&'static str],
        expected_required_headers: &'static [&'static str],
        removed_header: (&'static str, &'static str),
    }

    let cases = [
        StackCase {
            name: "gpt",
            sources: crate::support::os_variants::gpt_hardware_counter_variant(),
            expected_modules: &["Gpt", "Can"],
            expected_required_headers: &["Platform_Types.h", "Compiler.h", "Can.h", "Gpt.h"],
            removed_header: ("Gpt.h", "mcal/Gpt/include/Gpt.h"),
        },
        StackCase {
            name: "ecum-wdg-cantrcv",
            sources: crate::support::ecum_wdg_cantrcv::full_stack_variant(),
            expected_modules: &["EcuM", "Wdg", "WdgIf", "WdgM", "CanTrcv", "Can"],
            expected_required_headers: &["Platform_Types.h", "Compiler.h", "Can.h", "Wdg.h"],
            removed_header: ("Wdg.h", "mcal/Wdg/include/Wdg.h"),
        },
        StackCase {
            name: "io-mcal",
            sources: crate::support::io_mcal::full_io_stack_variant(),
            expected_modules: &["Dio", "Adc", "Pwm", "IoHwAb", "Can"],
            expected_required_headers: &[
                "Platform_Types.h",
                "Compiler.h",
                "Can.h",
                "Dio.h",
                "Adc.h",
                "Pwm.h",
            ],
            removed_header: ("Adc.h", "mcal/Adc/include/Adc.h"),
        },
        StackCase {
            name: "lin-stack",
            sources: crate::support::lin_stack::full_lin_stack_variant(),
            expected_modules: &["Lin", "LinTrcv", "LinIf", "LinSM", "Can"],
            expected_required_headers: &["Platform_Types.h", "Compiler.h", "Can.h", "Lin.h"],
            removed_header: ("Lin.h", "mcal/Lin/include/Lin.h"),
        },
        StackCase {
            name: "persistence-fls",
            sources: crate::support::persistence::sources(),
            expected_modules: &["NvM", "MemIf", "Fee", "MemAcc", "Fls", "Can"],
            expected_required_headers: &["Platform_Types.h", "Compiler.h", "Can.h", "Fls.h"],
            removed_header: ("Fls.h", "mcal/Fls/include/Fls.h"),
        },
    ];

    let scratch = Scratch::new();
    for case in cases {
        let plan = crate::support::mainline::build(&case.sources).unwrap();
        let sdk_root = scratch.0.join(format!("sdk-{}", case.name));
        populate_full_mcal_mock_sdk(&sdk_root);

        let report = probe_external_sdk(&plan, &sdk_root, None).unwrap();
        assert!(
            report.ready_for_config_only_build,
            "{}: expected ready SDK, missing: {:?}",
            case.name, report.missing_required_headers
        );
        for module in case.expected_modules {
            assert!(
                report.enabled_modules.iter().any(|m| m == module),
                "{}: missing module {module} in {:?}",
                case.name,
                report.enabled_modules
            );
        }
        for header in case.expected_required_headers {
            assert!(
                report
                    .required_headers
                    .iter()
                    .any(|h| h.header == *header && h.required && h.found),
                "{}: expected required & found header {header} in {:?}",
                case.name,
                report.required_headers
            );
        }

        // Removing the active MCAL header must mark the SDK incomplete and report exact header name.
        let (missing_name, missing_rel) = case.removed_header;
        fs::remove_file(sdk_root.join(missing_rel)).unwrap();
        let missing_report = probe_external_sdk(&plan, &sdk_root, None).unwrap();
        assert!(
            !missing_report.ready_for_config_only_build,
            "{}: removing {missing_name} must mark ready_for_config_only_build=false",
            case.name
        );
        assert_eq!(
            missing_report.missing_required_headers,
            vec![missing_name],
            "{}: unexpected missing_required_headers",
            case.name
        );
    }

    // Optional Lin_GeneralTypes.h is discovered and reported when provided by external SDK.
    let lin_plan =
        crate::support::mainline::build(&crate::support::lin_stack::full_lin_stack_variant())
            .unwrap();
    let lin_sdk = scratch.0.join("sdk-lin-with-general-types");
    populate_full_mcal_mock_sdk(&lin_sdk);
    fs::write(
        lin_sdk.join("mcal/Lin/include/Lin_GeneralTypes.h"),
        MOCK_LIN_GENERAL_TYPES_H,
    )
    .unwrap();
    let lin_report = probe_external_sdk(&lin_plan, &lin_sdk, None).unwrap();
    assert!(lin_report.ready_for_config_only_build);
    assert!(lin_report.optional_headers.iter().any(|h| {
        h.header == "Lin_GeneralTypes.h"
            && !h.required
            && h.found
            && h.relative_paths == ["mcal/Lin/include/Lin_GeneralTypes.h"]
    }));
}

fn populate_conflict_header_external_sdk(
    sdk_root: &Path,
    ar_major: u32,
    ar_minor: u32,
    use_lowercase_os_cfg: bool,
) {
    fs::create_dir_all(sdk_root.join("include")).unwrap();
    fs::create_dir_all(sdk_root.join("mcal/Can/include")).unwrap();
    fs::create_dir_all(sdk_root.join("os/include")).unwrap();

    fs::write(
        sdk_root.join("include/Platform_Types.h"),
        format!(
            r#"#ifndef PLATFORM_TYPES_H
#define PLATFORM_TYPES_H
#include <stdbool.h>
#include <stdint.h>

#define PLATFORM_AR_RELEASE_MAJOR_VERSION {ar_major}U
#define PLATFORM_AR_RELEASE_MINOR_VERSION {ar_minor}U
#define PLATFORM_AR_RELEASE_REVISION_VERSION 0U

#define CPU_TYPE_8 8u
#define CPU_TYPE_16 16u
#define CPU_TYPE_32 32u
#define CPU_TYPE_64 64u
#define CPU_TYPE CPU_TYPE_32
#define MSB_FIRST 0u
#define LSB_FIRST 1u
#define CPU_BIT_ORDER LSB_FIRST
#define HIGH_BYTE_FIRST 0u
#define LOW_BYTE_FIRST 1u
#define CPU_BYTE_ORDER LOW_BYTE_FIRST

#ifndef TRUE
#define TRUE true
#endif
#ifndef FALSE
#define FALSE false
#endif

typedef _Bool boolean;
typedef int8_t sint8;
typedef int16_t sint16;
typedef int32_t sint32;
typedef int64_t sint64;
typedef uint8_t uint8;
typedef uint16_t uint16;
typedef uint32_t uint32;
typedef uint64_t uint64;
typedef int_least8_t sint8_least;
typedef int_least16_t sint16_least;
typedef int_least32_t sint32_least;
typedef uint_least8_t uint8_least;
typedef uint_least16_t uint16_least;
typedef uint_least32_t uint32_least;
typedef float float32;
typedef double float64;
#endif
"#
        ),
    )
    .unwrap();

    fs::write(
        sdk_root.join("include/Compiler_Cfg.h"),
        r#"#ifndef COMPILER_CFG_H
#define COMPILER_CFG_H
#define DET_CODE 101U
#define CANIF_CODE 102U
#define CANIF_VAR_CLEARED 103U
#define COM_CODE 104U
#define ECUM_CODE 105U
#define RTE_CODE 106U
#define RTE_Rte_CODE 107U
#define OS_CODE 108U
#define ECUM_CONFIG_DATA_PREBUILD_UNSPECIFIED 109U
#define EchoApplication_CODE 110U
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_root.join("include/Compiler.h"),
        format!(
            r#"#ifndef COMPILER_H
#define COMPILER_H
#include "Compiler_Cfg.h"
#define COMPILER_AR_RELEASE_MAJOR_VERSION {ar_major}U
#define COMPILER_AR_RELEASE_MINOR_VERSION {ar_minor}U
#define AUTOMATIC
#define TYPEDEF
#define STATIC static
#define INLINE inline
#define LOCAL_INLINE static inline
#define FUNC(rettype, memclass) rettype
#define P2VAR(ptrtype, memclass, ptrclass) ptrtype *
#define P2CONST(ptrtype, memclass, ptrclass) const ptrtype *
#define CONSTP2VAR(ptrtype, memclass, ptrclass) ptrtype * const
#define CONSTP2CONST(ptrtype, memclass, ptrclass) const ptrtype * const
#define CONST(consttype, memclass) const consttype
#define VAR(vartype, memclass) vartype
#endif
"#
        ),
    )
    .unwrap();

    // Use standard STD_AR_RELEASE_* alias for 4.4 / 4.7 and STD_TYPES_AR_RELEASE_* for 4.10.
    let std_ver_macros = if ar_major == 4 && ar_minor == 10 {
        format!(
            "#define STD_TYPES_AR_RELEASE_MAJOR_VERSION {ar_major}U\n#define STD_TYPES_AR_RELEASE_MINOR_VERSION {ar_minor}U\n#define STD_TYPES_AR_RELEASE_REVISION_VERSION 0U"
        )
    } else {
        format!(
            "#define STD_AR_RELEASE_MAJOR_VERSION {ar_major}U\n#define STD_AR_RELEASE_MINOR_VERSION {ar_minor}U\n#define STD_AR_RELEASE_REVISION_VERSION 0U"
        )
    };
    fs::write(
        sdk_root.join("include/Std_Types.h"),
        format!(
            r#"#ifndef STD_TYPES_H
#define STD_TYPES_H
#include "Platform_Types.h"
#include "Compiler.h"

{std_ver_macros}

#define NULL_PTR ((void *)0)
#define E_OK     0x00u
#define E_NOT_OK 0x01u
#define STD_HIGH 0x01u
#define STD_LOW  0x00u
#define STD_ACTIVE 0x01u
#define STD_IDLE 0x00u
#define STD_ON   0x01u
#define STD_OFF  0x00u

typedef uint8 Std_ReturnType;
#ifndef STATUSTYPEDEFINED
#define STATUSTYPEDEFINED
typedef uint8 StatusType;
#endif

typedef struct {{
    uint16 vendorID;
    uint16 moduleID;
    uint8 sw_major_version;
    uint8 sw_minor_version;
    uint8 sw_patch_version;
}} Std_VersionInfoType;
#endif
"#
        ),
    )
    .unwrap();

    fs::write(
        sdk_root.join("include/ComStack_Cfg.h"),
        r#"#ifndef COMSTACK_CFG_H
#define COMSTACK_CFG_H
#include "Platform_Types.h"

#define MOCK_EXT_COMSTACK_CFG_LOADED 1U

typedef uint16 PduIdType;
typedef uint32 PduLengthType;
#endif
"#,
    )
    .unwrap();

    let comstack_ver_macros = if ar_major == 4 && ar_minor == 10 {
        format!(
            "#define COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION {ar_major}U\n#define COMSTACKTYPE_AR_RELEASE_MINOR_VERSION {ar_minor}U\n#define COMSTACKTYPE_AR_RELEASE_REVISION_VERSION 0U"
        )
    } else {
        format!(
            "#define COMTYPE_AR_RELEASE_MAJOR_VERSION {ar_major}U\n#define COMTYPE_AR_RELEASE_MINOR_VERSION {ar_minor}U\n#define COMTYPE_AR_RELEASE_REVISION_VERSION 0U"
        )
    };
    fs::write(
        sdk_root.join("include/ComStack_Types.h"),
        format!(
            r#"#ifndef COMSTACK_TYPES_H
#define COMSTACK_TYPES_H
#include "Std_Types.h"
#include "ComStack_Cfg.h"

{comstack_ver_macros}

typedef struct {{
    uint8 *SduDataPtr;
    uint8 *MetaDataPtr;
    PduLengthType SduLength;
}} PduInfoType;

typedef enum {{
    BUFREQ_OK = 0,
    BUFREQ_E_NOT_OK = 1,
    BUFREQ_E_BUSY = 2,
    BUFREQ_E_OVFL = 3
}} BufReq_ReturnType;

typedef enum {{
    TP_DATACONF = 0,
    TP_DATARETRY = 1,
    TP_CONFPENDING = 2
}} TpDataStateType;

typedef struct {{
    TpDataStateType TpDataState;
    PduLengthType TxTpDataCnt;
}} RetryInfoType;

typedef uint16 PNCHandleType;
typedef uint8 NetworkHandleType;
typedef uint16 CbkHandleIdType;
#endif
"#
        ),
    )
    .unwrap();

    let can_gt_ver_macros = if ar_major == 4 && ar_minor == 10 {
        format!(
            "#define CAN_AR_RELEASE_MAJOR_VERSION {ar_major}U\n#define CAN_AR_RELEASE_MINOR_VERSION {ar_minor}U\n#define CAN_AR_RELEASE_REVISION_VERSION 0U"
        )
    } else {
        format!(
            "#define CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION {ar_major}U\n#define CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION {ar_minor}U\n#define CAN_GENERALTYPES_AR_RELEASE_REVISION_VERSION 0U"
        )
    };
    fs::write(
        sdk_root.join("mcal/Can/include/Can_GeneralTypes.h"),
        format!(
            r#"#ifndef CAN_GENERALTYPES_H
#define CAN_GENERALTYPES_H
#include "ComStack_Types.h"

{can_gt_ver_macros}

#define CAN_BUSY 0x02U
#define CAN_E_DATALOST 0x01U

typedef uint32 Can_IdType;
typedef uint16 Can_HwHandleType;

typedef struct {{
    Can_IdType CanId;
    Can_HwHandleType Hoh;
    uint8 ControllerId;
}} Can_HwType;

typedef struct {{
    PduIdType swPduHandle;
    uint8 length;
    Can_IdType id;
    uint8 *sdu;
}} Can_PduType;

typedef enum {{
    CAN_CS_UNINIT = 0x00,
    CAN_CS_STARTED = 0x01,
    CAN_CS_STOPPED = 0x02,
    CAN_CS_SLEEP = 0x03
}} Can_ControllerStateType;

typedef enum {{
    CAN_ERRORSTATE_ACTIVE = 0,
    CAN_ERRORSTATE_PASSIVE = 1,
    CAN_ERRORSTATE_BUSOFF = 2
}} Can_ErrorStateType;

typedef enum {{
    CANTRCV_TRCVMODE_NORMAL = 0x00,
    CANTRCV_TRCVMODE_SLEEP = 0x01,
    CANTRCV_TRCVMODE_STANDBY = 0x02
}} CanTrcv_TrcvModeType;

typedef enum {{
    CANTRCV_WUMODE_ENABLE = 0x00,
    CANTRCV_WUMODE_DISABLE = 0x01,
    CANTRCV_WUMODE_CLEAR = 0x02
}} CanTrcv_TrcvWakeupModeType;

typedef enum {{
    CANTRCV_WU_ERROR = 0x00,
    CANTRCV_WU_NOT_SUPPORTED = 0x01,
    CANTRCV_WU_BY_BUS = 0x02,
    CANTRCV_WU_INTERNALLY = 0x03,
    CANTRCV_WU_RESET = 0x04,
    CANTRCV_WU_POWER_ON = 0x05,
    CANTRCV_WU_BY_PIN = 0x06,
    CANTRCV_WU_BY_SYSERR = 0x07
}} CanTrcv_TrcvWakeupReasonType;
#endif
"#
        ),
    )
    .unwrap();

    fs::write(
        sdk_root.join("mcal/Can/include/Can_Cfg.h"),
        format!(
            r#"#ifndef CAN_CFG_H
#define CAN_CFG_H
#include "Std_Types.h"

#define CAN_AR_RELEASE_MAJOR_VERSION {ar_major}U
#define CAN_AR_RELEASE_MINOR_VERSION {ar_minor}U
#define CAN_AR_RELEASE_REVISION_VERSION 0U
#define MOCK_EXT_CAN_CFG_LOADED 1U

#define CanConf_CanController_Controller 0U
#define CanConf_CanHardwareObject_Transmit 0U
#define CanConf_CanHardwareObject_Receive 1U
#endif
"#
        ),
    )
    .unwrap();

    let os_cfg_file = if use_lowercase_os_cfg {
        "Os_cfg.h"
    } else {
        "Os_Cfg.h"
    };
    fs::write(
        sdk_root.join("os/include").join(os_cfg_file),
        r#"#ifndef MOCK_EXT_OS_CFG_H
#define MOCK_EXT_OS_CFG_H
#define MOCK_EXT_OS_CFG_LOADED 1U
#endif
"#,
    )
    .unwrap();

    fs::write(
        sdk_root.join("os/include/Os.h"),
        format!(
            r#"#ifndef MOCK_EXT_OS_H
#define MOCK_EXT_OS_H
#include "Std_Types.h"
#include "{os_cfg_file}"

#define OS_AR_RELEASE_MAJOR_VERSION {ar_major}U
#define OS_AR_RELEASE_MINOR_VERSION {ar_minor}U
#define OS_AR_RELEASE_REVISION_VERSION 0U

typedef uint16 TaskType;
typedef uint32 EventMaskType;
typedef uint32 CounterType;
typedef uint32 TickType;
typedef TickType *TickRefType;

StatusType SetEvent(TaskType TaskID, EventMaskType Mask);
void SuspendAllInterrupts(void);
void ResumeAllInterrupts(void);
StatusType GetCounterValue(CounterType CounterID, TickRefType Value);
StatusType GetElapsedValue(CounterType CounterID, TickRefType Value, TickRefType ElapsedValue);
#endif
"#
        ),
    )
    .unwrap();

    // Can.h explicitly includes Can_Cfg.h, ComStack_Cfg.h, and Os.h and fails compilation if any
    // Autra fallback header hijacks the external SDK headers.
    fs::write(
        sdk_root.join("mcal/Can/include/Can.h"),
        format!(
            r#"#ifndef CAN_H
#define CAN_H
#include "Can_GeneralTypes.h"
#include "Can_Cfg.h"
#include "ComStack_Cfg.h"
#include "Os.h"

#define CAN_AR_RELEASE_MAJOR_VERSION {ar_major}U
#define CAN_AR_RELEASE_MINOR_VERSION {ar_minor}U
#define CAN_AR_RELEASE_REVISION_VERSION 0U

#if !defined(MOCK_EXT_CAN_CFG_LOADED) || (MOCK_EXT_CAN_CFG_LOADED != 1U)
#error "Autra fallback Can_Cfg.h hijacked external SDK Can_Cfg.h"
#endif
#if !defined(MOCK_EXT_COMSTACK_CFG_LOADED) || (MOCK_EXT_COMSTACK_CFG_LOADED != 1U)
#error "Autra fallback ComStack_Cfg.h hijacked external SDK ComStack_Cfg.h"
#endif
#if !defined(MOCK_EXT_OS_CFG_LOADED) || (MOCK_EXT_OS_CFG_LOADED != 1U)
#error "Autra fallback Os_Cfg.h hijacked external SDK Os_Cfg.h"
#endif

typedef char autra_assert_ext_pdu_length_32[(sizeof(PduLengthType) == 4U) ? 1 : -1];
typedef char autra_assert_ext_task_16[(sizeof(TaskType) == 2U) ? 1 : -1];
typedef char autra_assert_ext_tick_32[(sizeof(TickType) == 4U) ? 1 : -1];

typedef struct {{
    uint8 controller_count;
}} Can_ConfigType;

void Can_Init(const Can_ConfigType *Config);
Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition);
Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr);
Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);
Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo);
#endif
"#
        ),
    )
    .unwrap();
}

#[test]
fn conflict_header_and_cross_version_external_sdks_probe_emit_snippet_and_compile_cleanly() {
    let target = if cfg!(windows) {
        BuildTarget::WindowsX64ControlledV1
    } else {
        BuildTarget::LinuxX64ControlledV1
    };
    let settings_opt = ExecutionSettings::from_environment().ok();
    let owner_opt = settings_opt
        .as_ref()
        .map(|settings| ProcessOwner::with_python(&settings.python).unwrap());

    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("Project"), "ConflictSeamEcu");
    let plan = workspace.saved_integration_plan().unwrap();

    for (label, minor, expected_release, expected_cmake_minor, lowercase_os_cfg) in [
        ("r24-11-4-10", 10u32, "4.10", None, false),
        ("r21-11-4-7", 7u32, "4.7", Some("7"), true),
        ("r4-4", 4u32, "4.4", Some("4"), false),
    ] {
        let sdk_root = scratch.0.join(format!("conflict-sdk-{label}"));
        populate_conflict_header_external_sdk(&sdk_root, 4, minor, lowercase_os_cfg);

        let probe = probe_external_sdk(&plan, &sdk_root, settings_opt.as_ref()).unwrap();
        assert!(
            probe.ready_for_config_only_build,
            "{label}: expected ready probe, missing={:?}, diag={:?}",
            probe.missing_required_headers, probe.autosar_release_diagnostic
        );
        assert_eq!(
            probe.detected_autosar_release.as_deref(),
            Some(expected_release),
            "{label}: unexpected detected_autosar_release"
        );
        assert!(probe.autosar_release_diagnostic.is_none());

        for expected_opt in [
            "ComStack_Cfg.h",
            "ComStack_Types.h",
            "Can_Cfg.h",
            "Os.h",
            "Os_Cfg.h",
        ] {
            assert!(
                probe
                    .optional_headers
                    .iter()
                    .any(|entry| entry.header == expected_opt && entry.found),
                "{label}: expected optional header {expected_opt} to be discovered"
            );
        }

        let snippet = &probe.cmake_integration_snippet;
        let include_pos = snippet
            .find(r#"include("${CMAKE_CURRENT_LIST_DIR}/gendata/autra_gendata.cmake")"#)
            .expect("snippet must include autra_gendata.cmake");
        for switch in [
            r#"set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL "" FORCE)"#,
            r#"set(AUTRA_EXTERNAL_COMSTACK_CFG ON CACHE BOOL "" FORCE)"#,
            r#"set(AUTRA_EXTERNAL_OS ON CACHE BOOL "" FORCE)"#,
        ] {
            let pos = snippet
                .find(switch)
                .unwrap_or_else(|| panic!("{label}: missing '{switch}' in snippet:\n{snippet}"));
            assert!(
                pos < include_pos,
                "{label}: '{switch}' must appear before include(autra_gendata.cmake)"
            );
        }
        match expected_cmake_minor {
            Some(expected_minor) => {
                let minor_line = format!(
                    r#"set(AUTRA_EXTERNAL_MCAL_AR_MINOR "{expected_minor}" CACHE STRING "" FORCE)"#
                );
                let pos = snippet.find(&minor_line).unwrap_or_else(|| {
                    panic!("{label}: missing '{minor_line}' in snippet:\n{snippet}")
                });
                assert!(pos < include_pos);
            }
            None => {
                assert!(
                    !snippet.contains("AUTRA_EXTERNAL_MCAL_AR_MINOR"),
                    "{label}: strict 4.10 must omit AUTRA_EXTERNAL_MCAL_AR_MINOR:\n{snippet}"
                );
            }
        }

        if let (Some(settings), Some(owner)) = (settings_opt.as_ref(), owner_opt.as_ref()) {
            let report = verify_external_sdk_config_only_build(
                &workspace, &plan, target, &sdk_root, settings, owner,
            )
            .unwrap();
            assert!(
                report.passed,
                "{label}: expected Config-Only seam build to pass:\nsummary: {}\nlog:\n{}",
                report.summary, report.log
            );
            assert_eq!(report.stage, ExternalSdkVerifyStage::Passed);
            assert!(report.compiled_units > 0);
        }
    }

    // Explicit override strictness proof: forcing 4.10 or 4.4 against a 4.7 SDK must fail C compilation.
    if let (Some(settings), Some(owner)) = (settings_opt.as_ref(), owner_opt.as_ref()) {
        let r47_sdk = scratch.0.join("conflict-sdk-r21-11-4-7");
        for (override_label, forced_minor) in [
            ("force-4-10-rejects-4-7", ExternalMcalArMinor::R24_11),
            ("force-4-4-rejects-4-7", ExternalMcalArMinor::R4_4),
        ] {
            let report = verify_external_sdk_config_only_build_with_options(
                &workspace,
                &plan,
                target,
                &r47_sdk,
                settings,
                owner,
                ExternalSdkSeamOptions {
                    external_mcal_ar_minor: Some(forced_minor),
                },
            )
            .unwrap();
            assert!(
                !report.passed,
                "{override_label}: mismatched explicit minor must fail build"
            );
            assert_eq!(report.stage, ExternalSdkVerifyStage::Build);
            assert!(
                report.log.contains("AUTOSAR release"),
                "{override_label}: expected SWS_BSW_00036 release error, got:\n{}",
                report.log
            );
        }
    }
}

#[test]
fn probe_and_build_reject_unsupported_and_conflicting_autosar_release_versions() {
    let target = if cfg!(windows) {
        BuildTarget::WindowsX64ControlledV1
    } else {
        BuildTarget::LinuxX64ControlledV1
    };
    let settings_opt = ExecutionSettings::from_environment().ok();
    let owner_opt = settings_opt
        .as_ref()
        .map(|settings| ProcessOwner::with_python(&settings.python).unwrap());

    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("Project"), "BadReleaseEcu");
    let plan = workspace.saved_integration_plan().unwrap();

    // 1. Unsupported releases (4.3, 4.5, 5.0) must be rejected explicitly without guessing.
    for (label, major, minor, expected_token) in [
        ("unsupported-4-3", 4u32, 3u32, "4.3"),
        ("unsupported-4-5", 4u32, 5u32, "4.5"),
        ("unsupported-5-0", 5u32, 0u32, "5.0"),
    ] {
        let sdk_root = scratch.0.join(label);
        populate_conflict_header_external_sdk(&sdk_root, major, minor, false);
        let probe = probe_external_sdk(&plan, &sdk_root, None).unwrap();
        assert!(
            !probe.ready_for_config_only_build,
            "{label}: unsupported release must mark ready_for_config_only_build=false"
        );
        assert!(probe.detected_autosar_release.is_none());
        let diag = probe
            .autosar_release_diagnostic
            .as_deref()
            .expect("unsupported release must set autosar_release_diagnostic");
        assert!(
            diag.contains(expected_token) && diag.contains("Unsupported"),
            "{label}: unexpected diagnostic: {diag}"
        );
        assert!(
            !probe
                .cmake_integration_snippet
                .contains("AUTRA_EXTERNAL_MCAL_AR_MINOR"),
            "{label}: must not emit AUTRA_EXTERNAL_MCAL_AR_MINOR for unsupported release"
        );

        if let (Some(settings), Some(owner)) = (settings_opt.as_ref(), owner_opt.as_ref()) {
            let build = verify_external_sdk_config_only_build(
                &workspace, &plan, target, &sdk_root, settings, owner,
            )
            .unwrap();
            assert!(!build.passed);
            assert_eq!(build.stage, ExternalSdkVerifyStage::Probe);
            assert!(build.summary.contains(expected_token));
        }
    }

    // 2. Mixed/conflicting releases (4.4 in Std_Types.h + 4.7 in Can.h) must be diagnosed explicitly.
    let mixed_sdk = scratch.0.join("conflicting-4-4-and-4-7");
    populate_conflict_header_external_sdk(&mixed_sdk, 4, 7, false);
    let std_types_path = mixed_sdk.join("include/Std_Types.h");
    let std_types_44 = fs::read_to_string(&std_types_path).unwrap().replace(
        "#define STD_AR_RELEASE_MINOR_VERSION 7U",
        "#define STD_AR_RELEASE_MINOR_VERSION 4U",
    );
    fs::write(&std_types_path, std_types_44).unwrap();

    let mixed_probe = probe_external_sdk(&plan, &mixed_sdk, None).unwrap();
    assert!(!mixed_probe.ready_for_config_only_build);
    assert!(mixed_probe.detected_autosar_release.is_none());
    let mixed_diag = mixed_probe
        .autosar_release_diagnostic
        .as_deref()
        .expect("conflicting releases must set autosar_release_diagnostic");
    assert!(
        mixed_diag.contains("Conflicting")
            && mixed_diag.contains("4.4")
            && mixed_diag.contains("4.7"),
        "unexpected conflicting diagnostic: {mixed_diag}"
    );
    assert!(
        !mixed_probe
            .cmake_integration_snippet
            .contains("AUTRA_EXTERNAL_MCAL_AR_MINOR"),
        "conflicting releases must not guess AUTRA_EXTERNAL_MCAL_AR_MINOR"
    );

    if let (Some(settings), Some(owner)) = (settings_opt.as_ref(), owner_opt.as_ref()) {
        let mixed_build = verify_external_sdk_config_only_build(
            &workspace, &plan, target, &mixed_sdk, settings, owner,
        )
        .unwrap();
        assert!(!mixed_build.passed);
        assert_eq!(mixed_build.stage, ExternalSdkVerifyStage::Probe);
        assert!(mixed_build.summary.contains("Conflicting"));

        // Explicit probe with override reflects the override in the CMake snippet.
        let override_probe = probe_external_sdk_with_options(
            &plan,
            &mixed_sdk,
            Some(settings),
            ExternalSdkSeamOptions {
                external_mcal_ar_minor: Some(ExternalMcalArMinor::R21_11),
            },
        )
        .unwrap();
        assert!(
            override_probe
                .cmake_integration_snippet
                .contains(r#"set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)"#)
        );
    }
}

#[cfg(target_os = "linux")]
#[test]
fn config_only_memmap_preserves_external_compiler_cfg_after_stop() {
    use autosar_config_core::prepared::prepare_ecu_project_for_workspace_mode;

    let scratch = Scratch::new();
    let sdk = scratch.0.join("sdk");
    populate_conflict_header_external_sdk(&sdk, 4, 10, false);
    let workspace = standard_named(&scratch.0.join("Project"), "MemoryClassEcu");
    let output = scratch.0.join("gendata");
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &workspace.saved_integration_plan().unwrap(),
        BuildTarget::LinuxX64ControlledV1,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&output)
    .unwrap();

    let probe = scratch.0.join("probe.c");
    fs::write(&probe, r#"#include "Std_Types.h"
#define DET_START_SEC_CODE
#include "Det_MemMap.h"
#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"
#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"
#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"
#define CANIF_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanIf_MemMap.h"
#define CANIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanIf_MemMap.h"
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#define ECUM_START_SEC_CODE
#include "EcuM_MemMap.h"
#define ECUM_STOP_SEC_CODE
#include "EcuM_MemMap.h"
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#define ECUM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "EcuM_MemMap.h"
#define ECUM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "EcuM_MemMap.h"
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
#define RTE_DcmService_START_SEC_CODE
#include "Rte_MemMap.h"
#define RTE_DcmService_STOP_SEC_CODE
#include "Rte_MemMap.h"
#define EchoApplication_START_SEC_CODE
#include "EchoApplication_MemMap.h"
#define EchoApplication_STOP_SEC_CODE
#include "EchoApplication_MemMap.h"
#if EchoApplication_CODE != 110U
#error "SWC memory class changed after STOP"
#endif
#if DET_CODE != 101U || CANIF_CODE != 102U || CANIF_VAR_CLEARED != 103U || COM_CODE != 104U || ECUM_CODE != 105U
#error "BSW memory class changed after STOP"
#endif
#if RTE_CODE != 106U || RTE_Rte_CODE != 107U || OS_CODE != 108U || ECUM_CONFIG_DATA_PREBUILD_UNSPECIFIED != 109U
#error "RTE, OS or configuration memory class changed after STOP"
#endif
FUNC(void, CANIF_CODE) External_Function(void);
extern VAR(unsigned, CANIF_VAR_CLEARED) External_State;
"#).unwrap();
    let runtime = Path::new(env!("CARGO_MANIFEST_DIR")).join("../runtime");
    let result =
        std::process::Command::new(ExecutionSettings::from_environment().unwrap().compiler)
            .args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-fsyntax-only"])
            .arg("-I")
            .arg(sdk.join("include"))
            .arg("-I")
            .arg(output.join("generated/include"))
            .arg("-I")
            .arg(runtime.join("common/include"))
            .arg("-I")
            .arg(runtime.join("bsw/sys/EcuM/include"))
            .arg("-I")
            .arg(runtime.join("bsw/diag/Det/include"))
            .arg(probe)
            .arg(runtime.join("bsw/diag/Det/src/Det.c"))
            .output()
            .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
}
