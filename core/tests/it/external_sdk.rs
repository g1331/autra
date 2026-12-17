//! External vendor chip SDK / MCAL directory probing, ADR 0035 manifest binding
//! compatibility, and Config-Only GenData CMake seam compilation verification.

use super::*;
use crate::support::generated_packages::standard_named;
use autosar_config_core::Workspace;
use autosar_config_core::arxml::{DeliveryMode, ExternalSdkBinding, ProjectDeliveryDefaults};
use autosar_config_core::execution::ProcessOwner;
use autosar_config_core::integration::external_sdk::{
    EXTERNAL_SDK_PROBE_FORMAT_VERSION, EXTERNAL_SDK_PROBE_SCHEMA, ExternalSdkVerifyStage,
    probe_external_sdk, verify_external_sdk_config_only_build,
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
CAN_CODE void Can_Init(const Can_ConfigType *Config);
CAN_CODE void Can_DeInit(void);
CAN_CODE Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition);
CAN_CODE Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr);
CAN_CODE Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);
CAN_CODE Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo);
CAN_CODE void Can_MainFunction_Write(void);
CAN_CODE void Can_MainFunction_Read(void);
CAN_CODE void Can_MainFunction_BusOff(void);
CAN_CODE void Can_MainFunction_Mode(void);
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
    assert!(
        report
            .cmake_integration_snippet
            .contains("autra_gendata.cmake")
    );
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

    let missing_dir = scratch.0.join("does-not-exist");
    assert!(probe_external_sdk(&plan, &missing_dir, None).is_err());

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
