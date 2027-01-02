//! Native Clang compilation, clang-tidy, and Cppcheck MISRA verification of
//! `config-only` (`GenData`) outputs against ONLY pure standard AUTOSAR BSW/OS/common headers
//! (zero host simulation headers, zero FreeRTOS headers).
use super::*;
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::integration::GENDATA_MANIFEST_PATH;
use autosar_config_core::prepared::prepare_ecu_project_for_mode;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf()
}

/// Pure standard AUTOSAR public include roots (ZERO runtime/host, ZERO runtime/ecu, ZERO FreeRTOS).
/// Copies only non-template public headers from `runtime/common/include`, `runtime/os/include`,
/// `runtime/bsw/*/include`, `runtime/mcal/*/include`, and `runtime/bsw/comm/Com/src/Com_Internal.h`
/// alongside a minimal target-neutral vendor `Os.h` shim, so raw repo templates never shadow
/// `generated/include/`.
fn pure_bsw_include_dirs(root: &Path, external_sdk_dir: &Path) -> Vec<PathBuf> {
    fs::create_dir_all(external_sdk_dir).unwrap();
    let skip_templates: &[&str] = &[
        "Os.h",
        "Os_Cfg.h",
        "Rte_Type.h",
        "Rte_Dem_Type.h",
        "Rte_Os_Type.h",
        "Rte_Dcm_Type.h",
        "Rte_ComM_Type.h",
        "SchM_Dcm.h",
        "SchM_BswM.h",
        "SchM_Can.h",
        "Arti.h",
        "Os_Hooks.h",
    ];
    let copy_dir_headers = |src_dir: &Path| {
        for entry in fs::read_dir(src_dir).unwrap() {
            let path = entry.unwrap().path();
            if !path.is_file() {
                continue;
            }
            let name = path.file_name().unwrap().to_str().unwrap();
            if !name.ends_with(".h")
                || name.ends_with("_MemMap.h")
                || skip_templates.contains(&name)
            {
                continue;
            }
            fs::copy(&path, external_sdk_dir.join(name)).unwrap();
        }
    };
    copy_dir_headers(&root.join("runtime/common/include"));
    copy_dir_headers(&root.join("runtime/os/include"));
    fs::copy(
        root.join("runtime/bsw/comm/Com/src/Com_Internal.h"),
        external_sdk_dir.join("Com_Internal.h"),
    )
    .unwrap();
    let mut stack = vec![root.join("runtime/bsw"), root.join("runtime/mcal")];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if !path.is_dir() {
                continue;
            }
            if path.file_name().and_then(|n| n.to_str()) == Some("include") {
                copy_dir_headers(&path);
            } else {
                stack.push(path);
            }
        }
    }
    fs::write(
        external_sdk_dir.join("Os.h"),
        r#"/** @file Minimal R24-11 external vendor AUTOSAR Os.h contract for config-only verification. */
#ifndef EXTERNAL_VENDOR_OS_H
#define EXTERNAL_VENDOR_OS_H
#include "Os_Version.h"
#include "Os_Types.h"
#include "Os_Cfg.h"

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP StatusType SetEvent(TaskType TaskID, EventMaskType Mask);
OS_MEMMAP void ShutdownOS(StatusType Error);
OS_MEMMAP void SuspendAllInterrupts(void);
OS_MEMMAP void ResumeAllInterrupts(void);
OS_MEMMAP StatusType GetCounterValue(CounterType CounterID, TickRefType Value);
OS_MEMMAP StatusType GetElapsedValue(
    CounterType CounterID,
    TickRefType Value,
    TickRefType ElapsedValue);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif
"#,
    )
    .unwrap();

    vec![external_sdk_dir.to_path_buf()]
}

#[test]
fn external_sdk_snippet_isolates_vendor_headers_and_keeps_gendata_strict_by_default() {
    use autosar_config_core::integration::external_sdk::probe_external_sdk;

    let scratch = Scratch::new();
    let root = &scratch.0;
    let plan = mainline::build(&mainline::inputs()).unwrap();
    prepare_ecu_project_for_mode(
        &plan,
        tooling::native_target(),
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&root.join("gendata"))
    .unwrap();
    let bsw = root.join("bsw");
    pure_bsw_include_dirs(&repo_root(), &bsw);
    let sdk = root.join("sdk");
    fs::create_dir_all(sdk.join("include")).unwrap();
    let warning = "int read_value(int unused) { return 1; }\n";
    fs::write(
        sdk.join("include/Compiler.h"),
        format!("static inline {warning}"),
    )
    .unwrap();
    fs::write(bsw.join("Compiler.h"), "#error BSW shadowed the SDK\n").unwrap();
    let snippet = probe_external_sdk(&plan, &sdk, None)
        .unwrap()
        .cmake_integration_snippet;
    fs::write(
        root.join("CMakeLists.txt"),
        format!(
            r#"cmake_minimum_required(VERSION 3.20)
project(firmware LANGUAGES C)
add_library(my_ecu_firmware STATIC firmware.c)
set(AUTRA_BSW_INCLUDE_DIRS "${{CMAKE_CURRENT_LIST_DIR}}/bsw")
{snippet}
target_sources(autra_gendata PRIVATE check.c)
"#
        ),
    )
    .unwrap();
    fs::write(root.join("firmware.c"), "#include <Compiler.h>\n").unwrap();
    let check = root.join("check.c");
    fs::write(&check, "#include <Compiler.h>\n").unwrap();
    let cmake = tooling::cmake_executable();
    let run = |args: &[&str], success: bool| {
        let output = tooling::run_public_command(
            Command::new(&cmake).args(args).current_dir(root),
            root,
            "sdk-cmake",
            Duration::from_secs(60),
        );
        let log = format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(output.status.success(), success, "{args:?}: {log}");
        log
    };
    run(&["-S", ".", "-B", "build", "-G", "Ninja"], true);
    let build = ["--build", "build", "--verbose"];
    let strict = run(&build, true);
    assert!(
        strict.contains("-std=c99") && strict.contains("-Werror"),
        "{strict}"
    );

    // The same warning in an ordinary translation unit must still be fatal.
    fs::write(check, warning).unwrap();
    let failed = run(&build, false);
    assert!(failed.contains("unused-parameter"), "{failed}");
    run(
        &["-S", ".", "-B", "build", "-DAUTRA_GENDATA_WERROR=OFF"],
        true,
    );
    let relaxed = run(&build, true);
    assert!(
        relaxed.contains("-Wextra") && relaxed.contains("unused-parameter"),
        "{relaxed}"
    );
}

#[test]
fn config_only_gendata_passes_clang_clang_tidy_and_cppcheck_misra_with_zero_diagnostics() {
    let root = repo_root();
    let scratch = Scratch::new();
    let target = tooling::native_target();
    let bsw_includes = pure_bsw_include_dirs(&root, &scratch.0.join("external-os"));
    let bsw_include_arg = bsw_includes
        .iter()
        .map(|p| p.display().to_string())
        .collect::<Vec<_>>()
        .join(";");

    let profiles: Vec<(
        &str,
        autosar_config_core::integration::ValidatedIntegrationPlan,
    )> = vec![
        (
            "component-pipeline",
            super::mainline::build(&super::mainline::inputs()).unwrap(),
        ),
        (
            "no-diagnostic",
            super::mainline::build(&super::mainline::sources_without_application_did(false))
                .unwrap(),
        ),
        (
            "host-persistence",
            super::mainline::build(&super::persistence::sources()).unwrap(),
        ),
        (
            "host-dem",
            super::mainline::build(&super::dem::with_callbacks()).unwrap(),
        ),
        (
            "host-uds",
            super::mainline::build(&super::uds::snapshot_records(
                super::uds::deadline_sources("1"),
                "2",
            ))
            .unwrap(),
        ),
        (
            "host-control",
            super::mainline::build(&super::uds::control_sources()).unwrap(),
        ),
        (
            "host-nm",
            super::mainline::build(&super::nm::sources(1, 1, false, true)).unwrap(),
        ),
        (
            "host-pn",
            super::mainline::build(&super::nm::partial_network()).unwrap(),
        ),
        (
            "host-nm-user",
            super::mainline::build(&super::nm::user_data()).unwrap(),
        ),
        (
            "host-gpt",
            super::mainline::build(&super::gpt_hardware_counter_variant()).unwrap(),
        ),
        (
            "host-can-transceiver",
            super::mainline::build(&super::nm::transceiver()).unwrap(),
        ),
        (
            "host-ecum-wdg-cantrcv",
            super::mainline::build(&super::ecum_wdg_cantrcv::full_stack_variant()).unwrap(),
        ),
        (
            "host-io-mcal",
            super::mainline::build(&super::io_mcal::full_io_stack_variant()).unwrap(),
        ),
        (
            "host-lin-stack",
            super::mainline::build(&super::lin_stack::full_lin_stack_variant()).unwrap(),
        ),
        (
            "host-osek-nm",
            super::mainline::build(&super::nm::osek_nm_sources(
                &super::nm::OsekNmFixtureSpec::default(),
            ))
            .unwrap(),
        ),
        (
            "host-dual-bus-nm",
            super::mainline::build(&super::nm::dual_bus_nm_sources(
                &super::nm::OsekNmFixtureSpec::default(),
            ))
            .unwrap(),
        ),
    ];

    let clang = which_tool("clang");
    let cmake = tooling::cmake_executable();
    let owner = autosar_config_core::execution::ProcessOwner::new().unwrap();
    let tools = which_tool("uv").map(|uv| {
        // Resolve the locked wheel's native binary once, bypassing its Python shim per TU.
        let result = tooling::run_public_command_with_owner(
            &owner,
            Command::new(uv).current_dir(&root).args([
                "run", "--locked", "python", "-X", "utf8", "-c",
                "import sys, clang_tidy; print(sys.executable); print(clang_tidy.get_executable('clang-tidy'))",
            ]),
            &scratch.0,
            "analysis-tools",
            Duration::from_secs(240),
        );
        assert!(result.status.success(), "{result:?}");
        let stdout = std::str::from_utf8(&result.stdout).unwrap();
        let mut paths = stdout.lines().map(PathBuf::from);
        (paths.next().unwrap(), paths.next().unwrap())
    });
    let has_cppcheck = which_tool("cppcheck").is_some();

    for (name, plan) in profiles {
        let pkg = scratch.0.join(format!("pkg-{name}"));
        let build = scratch.0.join(format!("build-{name}"));
        prepare_ecu_project_for_mode(&plan, target, DeliveryMode::ConfigOnly, false)
            .unwrap()
            .generate(&pkg)
            .unwrap();

        // 1. Configure lightweight CMakeLists.txt with ONLY pure standard BSW headers and compile.
        let mut configure = Command::new(&cmake);
        configure
            .arg("-S")
            .arg(&pkg)
            .arg("-B")
            .arg(&build)
            .arg("-G")
            .arg("Ninja")
            .arg("-DCMAKE_EXPORT_COMPILE_COMMANDS=ON")
            .arg(format!("-DAUTRA_BSW_INCLUDE_DIRS={bsw_include_arg}"));
        if let Some(clang_bin) = &clang {
            configure.arg(format!("-DCMAKE_C_COMPILER={}", clang_bin.display()));
        }
        let configured = tooling::run_public_command_with_owner(
            &owner,
            &mut configure,
            &scratch.0,
            &format!("cmake-cfg-{name}"),
            Duration::from_secs(60),
        );
        assert!(
            configured.status.success(),
            "{name} cmake configure failed:\n{}\n{}",
            String::from_utf8_lossy(&configured.stdout),
            String::from_utf8_lossy(&configured.stderr),
        );
        assert!(build.join("compile_commands.json").is_file(), "{name}");

        let mut build_cmd = Command::new(&cmake);
        build_cmd
            .arg("--build")
            .arg(&build)
            .arg("--parallel")
            .arg(tooling::compiler_workers().to_string());
        let built = tooling::run_public_command_with_owner(
            &owner,
            &mut build_cmd,
            &scratch.0,
            &format!("cmake-build-{name}"),
            Duration::from_secs(60),
        );
        assert!(
            built.status.success(),
            "{name} config-only build failed:\n{}\n{}",
            String::from_utf8_lossy(&built.stdout),
            String::from_utf8_lossy(&built.stderr),
        );

        // 2. Verify every generated header compiles cleanly on its own with Clang
        //    `-std=c99 -fsyntax-only -Wall -Wextra -Werror` (excluding MemMap.h fragments).
        if let Some(clang_bin) = &clang {
            let manifest: serde_json::Value =
                serde_json::from_slice(&fs::read(pkg.join(GENDATA_MANIFEST_PATH)).unwrap())
                    .unwrap();
            let header_entries: Vec<_> = manifest["headers"]
                .as_array()
                .unwrap()
                .iter()
                .chain(
                    manifest["platformFallbackHeaders"]
                        .as_array()
                        .unwrap()
                        .iter(),
                )
                .chain(
                    manifest["canTrcvFallbackHeaders"]
                        .as_array()
                        .unwrap()
                        .iter(),
                )
                .chain(manifest["osFallbackHeaders"].as_array().unwrap().iter())
                .map(|h| h.as_str().unwrap())
                .filter(|rel| !rel.ends_with("_MemMap.h"))
                .collect();
            tooling::parallel_checks(&header_entries, |owner, index, rel| {
                let file_name = rel.rsplit('/').next().unwrap();
                let header_check = scratch.0.join(format!("hdr-{name}-{index}-{file_name}.c"));
                fs::write(
                    &header_check,
                    format!(
                        "#include \"{file_name}\"\ntypedef int autra_header_check_non_empty;\n"
                    ),
                )
                .unwrap();

                let mut syntax = Command::new(clang_bin);
                syntax
                    .arg("-std=c99")
                    .arg("-fsyntax-only")
                    .arg("-Wall")
                    .arg("-Wextra")
                    .arg("-Werror")
                    .arg("-I")
                    .arg(pkg.join("generated/include"))
                    .arg("-I")
                    .arg(pkg.join("generated/mcal/include"))
                    .arg("-I")
                    .arg(pkg.join("generated/platform/include"))
                    .arg("-I")
                    .arg(pkg.join("generated/os/include"))
                    .arg("-I")
                    .arg(pkg.join("generated/cantrcv/include"));
                for inc in &bsw_includes {
                    syntax.arg("-I").arg(inc);
                }
                syntax.arg(&header_check);
                let checked = tooling::run_public_command_with_owner(
                    owner,
                    &mut syntax,
                    &scratch.0,
                    &format!("clang-hdr-{name}-{index}-{file_name}"),
                    Duration::from_secs(30),
                );
                assert!(
                    checked.status.success(),
                    "{name} header {file_name} syntax check failed:\n{}",
                    String::from_utf8_lossy(&checked.stderr),
                );
            });
        }

        // 3. Run clang-tidy (pinned via uv) on every config-only C translation unit with the
        //    project's `.clang-tidy` config and generated-code scope (`CLANG_TIDY_RUNTIME_ONLY`
        //    excludes `readability-identifier-naming` on generated AUTOSAR symbols) -> 0 diagnostics.
        if let Some((_, clang_tidy)) = &tools {
            let manifest: serde_json::Value =
                serde_json::from_slice(&fs::read(pkg.join(GENDATA_MANIFEST_PATH)).unwrap())
                    .unwrap();
            let sources: Vec<PathBuf> = manifest["sources"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| pkg.join(v.as_str().unwrap()))
                .collect();
            tooling::parallel_checks(&sources, |owner, index, src| {
                let mut tidy = Command::new(clang_tidy);
                tidy.current_dir(&root)
                    .arg(format!("-p={}", build.display()))
                    .arg(format!(
                        "--config-file={}",
                        root.join(".clang-tidy").display()
                    ))
                    .arg("--checks=-readability-identifier-naming")
                    .arg("--quiet")
                    .arg("--warnings-as-errors=*");
                tidy.arg(src);
                let tidied = tooling::run_public_command_with_owner(
                    owner,
                    &mut tidy,
                    &scratch.0,
                    &format!("clang-tidy-{name}-{index}"),
                    Duration::from_secs(240),
                );
                assert!(
                    tidied.status.success(),
                    "{name} {src:?} clang-tidy reported diagnostics:\nstdout:\n{}\nstderr:\n{}",
                    String::from_utf8_lossy(&tidied.stdout),
                    String::from_utf8_lossy(&tidied.stderr),
                );
            });
        }

        // 4. Run Cppcheck MISRA via project's autosar_tooling.c_check on config-only compile_commands.json -> 0 diagnostics.
        if let Some((python, _)) = &tools
            && has_cppcheck
        {
            let script = format!(
                "from pathlib import Path; from autosar_tooling.c_check import analyze_project; \
                 findings = analyze_project(Path({:?}), jobs=2, compile_commands=Path({:?})); \
                 assert not findings, f'MISRA findings: {{findings}}'; \
                 print(f'MISRA OK: 0 findings for {name}')",
                pkg.display().to_string(),
                build.join("compile_commands.json").display().to_string(),
            );
            let mut misra = Command::new(python);
            misra.current_dir(&root).args(["-c", &script]);
            let checked = tooling::run_public_command_with_owner(
                &owner,
                &mut misra,
                &scratch.0,
                &format!("cppcheck-misra-{name}"),
                Duration::from_secs(240),
            );
            assert!(
                checked.status.success(),
                "{name} Cppcheck MISRA reported diagnostics:\nstdout:\n{}\nstderr:\n{}",
                String::from_utf8_lossy(&checked.stdout),
                String::from_utf8_lossy(&checked.stderr),
            );
        }
    }
}

fn which_tool(name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Stage ONLY pure Autra BSW/common/OS headers for an external R4.4 MCAL build, deliberately
/// omitting Autra's `Platform_Types.h`, `Std_Types.h`, `Compiler.h`, and ALL `runtime/mcal/`
/// headers so they MUST resolve strictly from the external R4.4 MCAL SDK.
fn stage_autra_bsw_headers_without_mcal_or_platform(root: &Path, dest: &Path) {
    fs::create_dir_all(dest).unwrap();
    let common_keep: &[&str] = &[
        "Autra_Version.h",
        "Autra_CanHelpers.h",
        "ComStack_Types.h",
        "ComStack_Version.h",
        "MemMap_Compiler.h",
        "MemMap_Version.h",
        "Rte_Version.h",
    ];
    for name in common_keep {
        fs::copy(
            root.join("runtime/common/include").join(name),
            dest.join(name),
        )
        .unwrap();
    }
    for name in ["Os_Version.h", "Os_Types.h"] {
        fs::copy(root.join("runtime/os/include").join(name), dest.join(name)).unwrap();
    }
    fs::copy(
        root.join("runtime/bsw/comm/Com/src/Com_Internal.h"),
        dest.join("Com_Internal.h"),
    )
    .unwrap();
    fs::copy(
        root.join("runtime/bsw/comm/ComM/src/ComM_Internal.h"),
        dest.join("ComM_Internal.h"),
    )
    .unwrap();
    fs::copy(
        root.join("runtime/bsw/comm/CanTp/src/CanTp_Internal.h"),
        dest.join("CanTp_Internal.h"),
    )
    .unwrap();
    fs::copy(
        root.join("runtime/bsw/diag/Det/src/Det_Platform.h"),
        dest.join("Det_Platform.h"),
    )
    .unwrap();
    let bsw_include_dirs = [
        "runtime/bsw/comm/CanIf/include",
        "runtime/bsw/comm/CanSM/include",
        "runtime/bsw/comm/CanTp/include",
        "runtime/bsw/comm/CanTrcv/include",
        "runtime/bsw/comm/LSduR/include",
        "runtime/bsw/comm/Nm/include",
        "runtime/bsw/comm/OsekNm/include",
        "runtime/bsw/comm/PduR/include",
        "runtime/bsw/comm/Com/include",
        "runtime/bsw/comm/ComM/include",
        "runtime/bsw/sys/BswM/include",
        "runtime/bsw/diag/Det/include",
        "runtime/bsw/diag/Dem/include",
        "runtime/bsw/diag/Dcm/include",
        "runtime/bsw/mem/Crc/include",
        "runtime/bsw/lib/E2E/include",
    ];
    for rel_dir in bsw_include_dirs {
        for entry in fs::read_dir(root.join(rel_dir)).unwrap() {
            let path = entry.unwrap().path();
            if !path.is_file() {
                continue;
            }
            let name = path.file_name().unwrap().to_str().unwrap();
            if !name.ends_with(".h") || name.ends_with("_MemMap.h") {
                continue;
            }
            fs::copy(&path, dest.join(name)).unwrap();
        }
    }
}

#[derive(Clone, Copy)]
struct MockR44HeaderSpec {
    std_major: u32,
    std_minor: u32,
    std_primary_major_only: bool,
    can_major: u32,
    can_minor: Option<u32>,
    can_use_generaltypes_alias: bool,
    can_primary_major_only: bool,
}

impl Default for MockR44HeaderSpec {
    fn default() -> Self {
        Self {
            std_major: 4,
            std_minor: 4,
            std_primary_major_only: false,
            can_major: 4,
            can_minor: Some(4),
            can_use_generaltypes_alias: false,
            can_primary_major_only: false,
        }
    }
}

fn write_mock_r44_external_mcal_headers(sdk_inc: &Path, spec: MockR44HeaderSpec) {
    fs::create_dir_all(sdk_inc).unwrap();

    // Strict AUTOSAR R4.4 Platform_Types.h with unsigned char boolean (no <stdint.h> dependency).
    fs::write(
        sdk_inc.join("Platform_Types.h"),
        r#"#ifndef PLATFORM_TYPES_H
#define PLATFORM_TYPES_H
#define PLATFORM_AR_RELEASE_MAJOR_VERSION    4U
#define PLATFORM_AR_RELEASE_MINOR_VERSION    4U
#define PLATFORM_AR_RELEASE_REVISION_VERSION 0U

#define CPU_TYPE_8      8U
#define CPU_TYPE_16     16U
#define CPU_TYPE_32     32U
#define CPU_TYPE_64     64U
#define CPU_TYPE        CPU_TYPE_32
#define MSB_FIRST       0U
#define LSB_FIRST       1U
#define CPU_BIT_ORDER   LSB_FIRST
#define HIGH_BYTE_FIRST 0U
#define LOW_BYTE_FIRST  1U
#define CPU_BYTE_ORDER  LOW_BYTE_FIRST

#ifndef TRUE
#define TRUE  ((boolean)1U)
#endif
#ifndef FALSE
#define FALSE ((boolean)0U)
#endif

typedef unsigned char      boolean;
typedef signed char        sint8;
typedef unsigned char      uint8;
typedef signed short       sint16;
typedef unsigned short     uint16;
typedef signed int         sint32;
typedef unsigned int       uint32;
typedef signed long long   sint64;
typedef unsigned long long uint64;
typedef signed int         sint8_least;
typedef unsigned int       uint8_least;
typedef signed int         sint16_least;
typedef unsigned int       uint16_least;
typedef signed int         sint32_least;
typedef unsigned int       uint32_least;
typedef float              float32;
typedef double             float64;
#endif
"#,
    )
    .unwrap();

    fs::write(
        sdk_inc.join("Compiler.h"),
        r#"#ifndef COMPILER_H
#define COMPILER_H
#define COMPILER_AR_RELEASE_MAJOR_VERSION    4U
#define COMPILER_AR_RELEASE_MINOR_VERSION    4U
#define COMPILER_AR_RELEASE_REVISION_VERSION 0U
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
"#,
    )
    .unwrap();

    let std_partial_primary = if spec.std_primary_major_only {
        "#define STD_TYPES_AR_RELEASE_MAJOR_VERSION 4U\n"
    } else {
        ""
    };
    let std_major = spec.std_major;
    let std_minor = spec.std_minor;
    // Pure AUTOSAR R4.4 Std_Types.h using R4.4 STD_AR_RELEASE_* macro names (zero Autra extensions).
    fs::write(
        sdk_inc.join("Std_Types.h"),
        format!(
            r#"#ifndef STD_TYPES_H
#define STD_TYPES_H
#include "Platform_Types.h"
#include "Compiler.h"

{std_partial_primary}#define STD_AR_RELEASE_MAJOR_VERSION    {std_major}U
#define STD_AR_RELEASE_MINOR_VERSION    {std_minor}U
#define STD_AR_RELEASE_REVISION_VERSION 0U

#define NULL_PTR   ((void *)0)
#define E_OK       0x00u
#define E_NOT_OK   0x01u
#define STD_HIGH   0x01U
#define STD_LOW    0x00U
#define STD_ACTIVE 0x01U
#define STD_IDLE   0x00U
#define STD_ON     0x01U
#define STD_OFF    0x00U

typedef uint8 Std_ReturnType;

typedef struct
{{
    uint16 vendorID;
    uint16 moduleID;
    uint8  sw_major_version;
    uint8  sw_minor_version;
    uint8  sw_patch_version;
}} Std_VersionInfoType;
#endif
"#
        ),
    )
    .unwrap();

    let can_major = spec.can_major;
    let can_minor_line = spec
        .can_minor
        .map(|minor| format!("#define CAN_AR_RELEASE_MINOR_VERSION    {minor}U\n"))
        .unwrap_or_default();
    let can_generaltypes_version = if spec.can_use_generaltypes_alias {
        let partial = if spec.can_primary_major_only {
            "#define CAN_AR_RELEASE_MAJOR_VERSION    4U\n"
        } else {
            ""
        };
        let alias_minor = spec
            .can_minor
            .map(|minor| format!("#define CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION    {minor}U\n"))
            .unwrap_or_default();
        format!(
            "{partial}#define CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION    {can_major}U\n{alias_minor}#define CAN_GENERALTYPES_AR_RELEASE_REVISION_VERSION 0U"
        )
    } else {
        format!(
            "#define CAN_AR_RELEASE_MAJOR_VERSION    {can_major}U\n{can_minor_line}#define CAN_AR_RELEASE_REVISION_VERSION 0U"
        )
    };

    // Pure standard AUTOSAR R4.4 Can_GeneralTypes.h with ZERO Autra-only macros or inline helpers.
    fs::write(
        sdk_inc.join("Can_GeneralTypes.h"),
        format!(
            r#"#ifndef CAN_GENERALTYPES_H
#define CAN_GENERALTYPES_H
#include "ComStack_Types.h"

{can_generaltypes_version}

#define CAN_BUSY       0x02U
#define CAN_E_DATALOST 0x01U

typedef uint32 Can_IdType;
typedef uint16 Can_HwHandleType;

typedef struct
{{
    Can_IdType       CanId;
    Can_HwHandleType Hoh;
    uint8            ControllerId;
}} Can_HwType;

typedef struct
{{
    PduIdType  swPduHandle;
    uint8      length;
    Can_IdType id;
    uint8     *sdu;
}} Can_PduType;

typedef enum
{{
    CAN_CS_UNINIT  = 0x00,
    CAN_CS_STARTED = 0x01,
    CAN_CS_STOPPED = 0x02,
    CAN_CS_SLEEP   = 0x03
}} Can_ControllerStateType;

typedef enum
{{
    CAN_ERRORSTATE_ACTIVE  = 0,
    CAN_ERRORSTATE_PASSIVE = 1,
    CAN_ERRORSTATE_BUSOFF  = 2
}} Can_ErrorStateType;

typedef enum
{{
    CANTRCV_TRCVMODE_NORMAL  = 0x00,
    CANTRCV_TRCVMODE_SLEEP   = 0x01,
    CANTRCV_TRCVMODE_STANDBY = 0x02
}} CanTrcv_TrcvModeType;

typedef enum
{{
    CANTRCV_WUMODE_ENABLE  = 0x00,
    CANTRCV_WUMODE_DISABLE = 0x01,
    CANTRCV_WUMODE_CLEAR   = 0x02
}} CanTrcv_TrcvWakeupModeType;

typedef enum
{{
    CANTRCV_WU_ERROR         = 0x00,
    CANTRCV_WU_NOT_SUPPORTED = 0x01,
    CANTRCV_WU_BY_BUS        = 0x02,
    CANTRCV_WU_INTERNALLY    = 0x03,
    CANTRCV_WU_RESET         = 0x04,
    CANTRCV_WU_POWER_ON      = 0x05,
    CANTRCV_WU_BY_PIN        = 0x06,
    CANTRCV_WU_BY_SYSERR     = 0x07
}} CanTrcv_TrcvWakeupReasonType;
#endif
"#
        ),
    )
    .unwrap();

    // External vendor R4.4 Can_Cfg.h with standard TPS_ECUC_02108 symbolic handles and sentinel.
    fs::write(
        sdk_inc.join("Can_Cfg.h"),
        format!(
            r#"#ifndef CAN_CFG_H
#define CAN_CFG_H
#include "Std_Types.h"

#define CAN_AR_RELEASE_MAJOR_VERSION    {can_major}U
{can_minor_line}#define CAN_AR_RELEASE_REVISION_VERSION 0U
#define MOCK_R44_CAN_CFG_ACTIVE         1U

#define CanConf_CanController_Controller    0U
#define CanConf_CanHardwareObject_Transmit  0U
#define CanConf_CanHardwareObject_Receive   1U
#endif
"#
        ),
    )
    .unwrap();

    fs::write(
        sdk_inc.join("Can.h"),
        format!(
            r#"#ifndef CAN_H
#define CAN_H
#include "Can_GeneralTypes.h"
#include "Can_Cfg.h"

#define CAN_AR_RELEASE_MAJOR_VERSION    {can_major}U
{can_minor_line}#define CAN_AR_RELEASE_REVISION_VERSION 0U

typedef struct
{{
    uint8 controller_count;
}} Can_ConfigType;

void Can_Init(const Can_ConfigType *Config);
Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition);
Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr);
Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);
Std_ReturnType Can_GetControllerRxErrorCounter(uint8 ControllerId, uint8 *RxErrorCounterPtr);
Std_ReturnType Can_GetControllerTxErrorCounter(uint8 ControllerId, uint8 *TxErrorCounterPtr);
Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo);
Std_ReturnType Can_SetBaudrate(uint8 Controller, uint16 BaudRateConfigID);

/* Test harness observation helpers implemented in mock_can.c. */
uint32 MockCan_TxCount(void);
Can_HwHandleType MockCan_LastTxHth(void);
Can_IdType MockCan_LastTxId(void);
uint8 MockCan_LastTxLength(void);
uint8 MockCan_LastTxByte(uint8 index);
void MockCan_InjectRx(Can_HwHandleType hrh, Can_IdType can_id, const uint8 *data, uint8 length);
#endif
"#
        ),
    )
    .unwrap();

    fs::write(
        sdk_inc.join("Os.h"),
        r#"#ifndef EXTERNAL_R44_OS_H
#define EXTERNAL_R44_OS_H
#include "Os_Types.h"
#include "Os_Cfg.h"

#undef OS_AR_RELEASE_MAJOR_VERSION
#undef OS_AR_RELEASE_MINOR_VERSION
#define OS_AR_RELEASE_MAJOR_VERSION 4U
#define OS_AR_RELEASE_MINOR_VERSION 4U

StatusType SetEvent(TaskType TaskID, EventMaskType Mask);
void SuspendAllInterrupts(void);
void ResumeAllInterrupts(void);
StatusType GetCounterValue(CounterType CounterID, TickRefType Value);
StatusType GetElapsedValue(CounterType CounterID, TickRefType Value, TickRefType ElapsedValue);
#endif
"#,
    )
    .unwrap();
}

fn write_external_transceiver(sdk: &Path, minor: u8) {
    fs::write(sdk.join("Compiler_Cfg.h"), "#ifndef COMPILER_CFG_H\n#define COMPILER_CFG_H\n#define CANTRCV_CODE vendor_code\n#define CANTRCV_CONST vendor_const\n#endif\n").unwrap();
    fs::write(
        sdk.join("CanTrcv.h"),
        r#"#ifndef MOCK_CANTRCV_H
#define MOCK_CANTRCV_H
#include "Compiler_Cfg.h"
#include "Can_GeneralTypes.h"
#define CANTRCV_AR_RELEASE_MAJOR_VERSION 4U
#define CANTRCV_AR_RELEASE_MINOR_VERSION MINOR_VALUE
Std_ReturnType CanTrcv_SetOpMode(uint8 channel, CanTrcv_TrcvModeType mode);
Std_ReturnType CanTrcv_GetOpMode(uint8 channel, CanTrcv_TrcvModeType *mode);
#endif
"#
        .replace("MINOR_VALUE", &format!("{minor}U")),
    )
    .unwrap();
    fs::write(sdk.join("CanTrcv.c"),r#"#include "Compiler_Cfg.h"
#include "CanTrcv.h"
#include "CanIf_Cbk.h"
#include "CanSM.h"
#include "SchM_CanSM.h"
#if CANIF_CANTRCV_AR_RELEASE_MAJOR_VERSION != 4U || CANIF_CANTRCV_AR_RELEASE_MINOR_VERSION != CANTRCV_AR_RELEASE_MINOR_VERSION || CANIF_CANTRCV_AR_RELEASE_REVISION_VERSION != 0U
#error "Unexpected CanIf_CanTrcv release"
#endif
#if defined(__has_include)
#if __has_include("CanTrcv_Cfg.h") || __has_include("SchM_CanTrcv.h") || __has_include("SchM_CanTrcv_Type.h") || __has_include("CanTrcv_MemMap.h")
#error "Virtual transceiver fallback leaked"
#endif
#endif
static unsigned requests;
static CanTrcv_TrcvModeType target;
static CanTrcv_TrcvModeType reached = CANTRCV_TRCVMODE_STANDBY;
Std_ReturnType CanTrcv_SetOpMode(uint8 channel, CanTrcv_TrcvModeType mode)
{
    if (channel != 7U) { return E_NOT_OK; }
    target = mode;
    ++requests;
    return requests == 1U ? E_NOT_OK : E_OK;
}
Std_ReturnType CanTrcv_GetOpMode(uint8 channel, CanTrcv_TrcvModeType *mode)
{
    if (channel != 7U) { return E_NOT_OK; }
    *mode = reached;
    return E_OK;
}
int check_transceiver(void)
{
    CanTrcv_TrcvModeType actual;
    for (unsigned i = 0; i < 20U && requests < 2U; ++i) { CanSM_MainFunction(); }
    if (requests != 2U || target != CANTRCV_TRCVMODE_NORMAL) { return 1; }
    CanIf_TrcvModeIndication(0U, CANTRCV_TRCVMODE_SLEEP);
    CanIf_TrcvModeIndication(0U, CANTRCV_TRCVMODE_STANDBY);
    for (unsigned i = 0; i < 20U && requests < 3U; ++i) { CanSM_MainFunction(); }
    if (requests != 3U || target != CANTRCV_TRCVMODE_NORMAL) { return 2; }
    if (CanIf_GetTrcvMode(0U, &actual) != E_OK || actual != CANTRCV_TRCVMODE_STANDBY) { return 3; }
    reached = target;
    CanIf_TrcvModeIndication(0U, reached);
    for (unsigned i = 0; i < 10U && requests < 4U; ++i) { CanSM_MainFunction(); }
    if (requests != 4U || target != CANTRCV_TRCVMODE_STANDBY) { return 4; }
    CanIf_TrcvModeIndication(0U, CANTRCV_TRCVMODE_NORMAL);
    CanSM_MainFunction();
    if (CanSM_RequestComMode(0U, COMM_FULL_COMMUNICATION) != E_NOT_OK) { return 5; }
    reached = target;
    CanIf_TrcvModeIndication(0U, reached);
    CanSM_MainFunction();
    if (CanSM_RequestComMode(0U, COMM_FULL_COMMUNICATION) != E_OK) { return 6; }
    return CanIf_GetTrcvMode(0U, &actual) != E_OK || actual != CANTRCV_TRCVMODE_STANDBY;
}
"#).unwrap();
}

#[test]
fn config_only_external_r44_can_mcal_compiles_links_runs_and_enforces_strict_versions() {
    let root = repo_root();
    let scratch = Scratch::new();
    let work = &scratch.0;
    let cmake = tooling::cmake_executable();

    // 1. Export a minimal CAN Config-Only package (CanSM + CanIf + LSduR + PduR + Com + ComM + BswM + Det + Rte).
    let plan = super::mainline::build(&super::nm::transceiver()).unwrap();
    let gendata_dir = work.join("gendata");
    prepare_ecu_project_for_mode(
        &plan,
        tooling::native_target(),
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&gendata_dir)
    .unwrap();

    assert!(
        gendata_dir
            .join("generated/include/Bsw_ProfileConfig.h")
            .is_file()
    );
    assert!(gendata_dir.join("generated/include/Com_PBcfg.h").is_file());
    assert!(gendata_dir.join("generated/src/Com_PBcfg.c").is_file());
    assert!(
        gendata_dir
            .join("generated/mcal/include/Can_Cfg.h")
            .is_file()
    );
    assert!(!gendata_dir.join("generated/include/Can_Cfg.h").exists());
    assert!(
        !gendata_dir
            .join("generated/include/Ecu_ProfileConfig.h")
            .exists()
    );

    // 2. Stage Autra Apache-2.0 BSW headers ONLY (zero virtual Can, zero Platform/Std_Types/Compiler).
    let bsw_inc = work.join("autra-bsw-inc");
    stage_autra_bsw_headers_without_mcal_or_platform(&root, &bsw_inc);
    for excluded in [
        "Platform_Types.h",
        "Std_Types.h",
        "Compiler.h",
        "Can.h",
        "Can_GeneralTypes.h",
        "Can_CfgTypes.h",
        "Can_Version.h",
    ] {
        assert!(
            !bsw_inc.join(excluded).exists(),
            "BSW include staging must not provide {excluded}"
        );
    }

    // 3. Supply strict minimal AUTOSAR R4.4 (4.4) mock external MCAL SDK + mock Can.c + app main.
    let sdk_dir = work.join("mock-r44-sdk");
    let sdk_inc = sdk_dir.join("include");
    write_mock_r44_external_mcal_headers(&sdk_inc, MockR44HeaderSpec::default());

    write_external_transceiver(&sdk_inc, 4);
    let app_dir = work.join("app");
    fs::create_dir_all(&app_dir).unwrap();
    fs::write(
        app_dir.join("mock_can.c"),
        r#"#include "Can.h"
#include "CanIf_Cbk.h"
#include "CanIf_Can.h"

#if !defined(MOCK_R44_CAN_CFG_ACTIVE) || (MOCK_R44_CAN_CFG_ACTIVE != 1U)
#error "External R4.4 Can_Cfg.h was shadowed by Autra fallback headers"
#endif

static Can_ControllerStateType mock_mode = CAN_CS_UNINIT;
static uint32 mock_tx_count = 0U;
static Can_HwHandleType mock_last_hth = 0U;
static Can_IdType mock_last_id = 0U;
static uint8 mock_last_length = 0U;
static uint8 mock_last_bytes[64];

void Can_Init(const Can_ConfigType *Config)
{
    (void)Config;
    mock_mode = CAN_CS_STOPPED;
}

Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition)
{
    if (Controller != CanConf_CanController_Controller)
    {
        return E_NOT_OK;
    }
    mock_mode = Transition;
    CanIf_ControllerModeIndication(Controller, Transition);
    return E_OK;
}

Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr)
{
    if ((Controller != CanConf_CanController_Controller) || (ControllerModePtr == NULL_PTR))
    {
        return E_NOT_OK;
    }
    *ControllerModePtr = mock_mode;
    return E_OK;
}

Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr)
{
    if ((ControllerId != CanConf_CanController_Controller) || (ErrorStatePtr == NULL_PTR))
    {
        return E_NOT_OK;
    }
    *ErrorStatePtr = CAN_ERRORSTATE_ACTIVE;
    return E_OK;
}

Std_ReturnType Can_GetControllerRxErrorCounter(uint8 ControllerId, uint8 *RxErrorCounterPtr)
{
    if ((ControllerId != CanConf_CanController_Controller) || (RxErrorCounterPtr == NULL_PTR))
    {
        return E_NOT_OK;
    }
    *RxErrorCounterPtr = 0U;
    return E_OK;
}

Std_ReturnType Can_GetControllerTxErrorCounter(uint8 ControllerId, uint8 *TxErrorCounterPtr)
{
    if ((ControllerId != CanConf_CanController_Controller) || (TxErrorCounterPtr == NULL_PTR))
    {
        return E_NOT_OK;
    }
    *TxErrorCounterPtr = 0U;
    return E_OK;
}

Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo)
{
    if ((PduInfo == NULL_PTR) || (PduInfo->sdu == NULL_PTR) || (PduInfo->length > 64U) || (mock_mode != CAN_CS_STARTED))
    {
        return E_NOT_OK;
    }
    mock_last_hth = Hth;
    mock_last_id = PduInfo->id;
    mock_last_length = PduInfo->length;
    for (uint8 i = 0U; i < PduInfo->length; ++i)
    {
        mock_last_bytes[i] = PduInfo->sdu[i];
    }
    ++mock_tx_count;
    CanIf_TxConfirmation(PduInfo->swPduHandle);
    return E_OK;
}

Std_ReturnType Can_SetBaudrate(uint8 Controller, uint16 BaudRateConfigID)
{
    (void)BaudRateConfigID;
    return (Controller == CanConf_CanController_Controller) ? E_OK : E_NOT_OK;
}

uint32 MockCan_TxCount(void) { return mock_tx_count; }
Can_HwHandleType MockCan_LastTxHth(void) { return mock_last_hth; }
Can_IdType MockCan_LastTxId(void) { return mock_last_id; }
uint8 MockCan_LastTxLength(void) { return mock_last_length; }
uint8 MockCan_LastTxByte(uint8 index) { return mock_last_bytes[index]; }

void MockCan_InjectRx(Can_HwHandleType hrh, Can_IdType can_id, const uint8 *data, uint8 length)
{
    uint8 buf[64];
    for (uint8 i = 0U; i < length; ++i)
    {
        buf[i] = data[i];
    }
    Can_HwType mailbox = {can_id, hrh, CanConf_CanController_Controller};
    PduInfoType pdu = {buf, NULL_PTR, length};
    CanIf_RxIndication(&mailbox, &pdu);
}
"#,
    )
    .unwrap();

    fs::write(
        app_dir.join("main.c"),
        r#"#include <stdio.h>
#include <stdlib.h>

#include "Can.h"
#include "CanIf.h"
#include "CanIf_Cfg.h"
#include "CanSM.h"
#include "CanSM_Cfg.h"
#include "LSduR.h"
#include "LSduR_Cfg.h"
#include "PduR.h"
#include "PduR_Cfg.h"
#include "Com.h"
#include "Com_PBcfg.h"
#include "ComM.h"
#include "BswM.h"
#include "Det.h"
#include "Det_Platform.h"
#include "Os.h"
#include "Rte.h"
#include "Rte_Main.h"

/* Minimal single-threaded target OS/SchM/DET/SW-C stubs for link closure. */
void SchM_Enter_CanIf_CANIF_STATE(void) {}
void SchM_Exit_CanIf_CANIF_STATE(void) {}
void SchM_Enter_CanSM_CANSM_STATE(void) {}
void SchM_Exit_CanSM_CANSM_STATE(void) {}
void SchM_Enter_LSduR_LSDUR_STATE(void) {}
void SchM_Exit_LSduR_LSDUR_STATE(void) {}
void SchM_Enter_PduR_PDUR_STATE(void) {}
void SchM_Exit_PduR_PDUR_STATE(void) {}
void SchM_Enter_Com_COM_STATE(void) {}
void SchM_Exit_Com_COM_STATE(void) {}
void SchM_Enter_ComM_COMM_STATE(void) {}
void SchM_Exit_ComM_COMM_STATE(void) {}
void SchM_Enter_BswM_BSWM_STATE(void) {}
void SchM_Exit_BswM_BSWM_STATE(void) {}
void SchM_Enter_Det_DET_STATE(void) {}
void SchM_Exit_Det_DET_STATE(void) {}
void SchM_Enter_Dcm_DCM_STATE(void) {}
void SchM_Exit_Dcm_DCM_STATE(void) {}
void SchM_Enter_CanTp_CANTP_STATE(void) {}
void SchM_Exit_CanTp_CANTP_STATE(void) {}

StatusType SetEvent(TaskType TaskID, EventMaskType Mask)
{
    (void)TaskID;
    (void)Mask;
    return E_OK;
}
void SuspendAllInterrupts(void) {}
void ResumeAllInterrupts(void) {}
StatusType GetCounterValue(CounterType CounterID, TickRefType Value)
{
    (void)CounterID;
    if (Value != NULL_PTR)
    {
        *Value = 0U;
    }
    return E_OK;
}
StatusType GetElapsedValue(CounterType CounterID, TickRefType Value, TickRefType ElapsedValue)
{
    (void)CounterID;
    (void)Value;
    if (ElapsedValue != NULL_PTR)
    {
        *ElapsedValue = 0U;
    }
    return E_OK;
}

boolean Det_PlatformEnterDevelopmentReport(void) { return TRUE; }
void Det_PlatformHalt(void) { abort(); }

/* Generated Rte.c may reference SW-C runnables and Dcm/CanTp entry points if configured. */
void Ingress_Periodic(void) {}
Std_ReturnType Ingress_ReadData(uint8 *data)
{
    (void)data;
    return E_OK;
}
void Process_Periodic(void) {}
void Process_Ping(uint32 input, uint32 *output)
{
    if (output != NULL_PTR)
    {
        *output = input;
    }
}
void Dcm_Init(const void *cfg) { (void)cfg; }
void CanTp_Init(const void *cfg) { (void)cfg; }
void CanTp_RxIndication(PduIdType id, const PduInfoType *info) { (void)id; (void)info; }
void CanTp_TxConfirmation(PduIdType id, Std_ReturnType result) { (void)id; (void)result; }
Std_ReturnType CanTp_Transmit(PduIdType id, const PduInfoType *info) { (void)id; (void)info; return E_OK; }
Std_ReturnType CanTp_CancelTransmit(PduIdType id) { (void)id; return E_OK; }
Std_ReturnType CanTp_CancelReceive(PduIdType id) { (void)id; return E_OK; }
BufReq_ReturnType Dcm_StartOfReception(PduIdType id, const PduInfoType *info, PduLengthType len, PduLengthType *buf)
{
    (void)id; (void)info; (void)len; (void)buf; return BUFREQ_E_NOT_OK;
}
BufReq_ReturnType Dcm_CopyRxData(PduIdType id, const PduInfoType *info, PduLengthType *buf)
{
    (void)id; (void)info; (void)buf; return BUFREQ_E_NOT_OK;
}
void Dcm_TpRxIndication(PduIdType id, Std_ReturnType result) { (void)id; (void)result; }
BufReq_ReturnType Dcm_CopyTxData(PduIdType id, const PduInfoType *info, const RetryInfoType *retry, PduLengthType *avail)
{
    (void)id; (void)info; (void)retry; (void)avail; return BUFREQ_E_NOT_OK;
}
void Dcm_TpTxConfirmation(PduIdType id, Std_ReturnType result) { (void)id; (void)result; }

int check_transceiver(void);
int main(void)
{
    const Can_ConfigType can_cfg = {1U};
    Det_Init(NULL_PTR);
    Det_Start();
    Can_Init(&can_cfg);
    CanIf_Init(&CanIf_Config);
    CanSM_Init(&CanSM_Config);
    LSduR_Init(&LSduR_Config);
    PduR_Init(&PduR_Config);
    Com_Init(&Com_Config);
    if (check_transceiver() != 0) { return 42; }

    if (CanIf_SetControllerMode(CanIfConf_CanIfCtrlCfg_Controller, CAN_CS_STARTED) != E_OK)
    {
        fprintf(stderr, "CanIf_SetControllerMode failed\n");
        return 1;
    }
    if (CanIf_SetPduMode(CanIfConf_CanIfCtrlCfg_Controller, CANIF_ONLINE) != E_OK)
    {
        fprintf(stderr, "CanIf_SetPduMode failed\n");
        return 2;
    }
    Com_IpduGroupStart(ComConf_ComIPduGroup_RxGroup, TRUE);

    /* 1. Verify full CAN Tx path: Com -> PduR -> LSduR -> CanIf -> mock R4.4 Can_Write. */
    const uint32 tx_val = 0x11223344U;
    if (Com_SendSignal(ComConf_ComSignal_TxValue, &tx_val) != E_OK)
    {
        fprintf(stderr, "Com_SendSignal failed\n");
        return 3;
    }
    if (Com_TriggerIPDUSend(PduRConf_PduRSrcPdu_TxValueSource) != E_OK)
    {
        fprintf(stderr, "Com_TriggerIPDUSend failed\n");
        return 3;
    }
    if ((MockCan_TxCount() != 1U) ||
        (MockCan_LastTxHth() != CanConf_CanHardwareObject_Transmit) ||
        (MockCan_LastTxId() != 801U) ||
        (MockCan_LastTxLength() != 4U) ||
        (MockCan_LastTxByte(0U) != 0x44U) ||
        (MockCan_LastTxByte(1U) != 0x33U) ||
        (MockCan_LastTxByte(2U) != 0x22U) ||
        (MockCan_LastTxByte(3U) != 0x11U))
    {
        fprintf(stderr, "Unexpected CAN Tx frame: count=%u hth=%u id=%u len=%u\n",
                (unsigned)MockCan_TxCount(),
                (unsigned)MockCan_LastTxHth(),
                (unsigned)MockCan_LastTxId(),
                (unsigned)MockCan_LastTxLength());
        return 4;
    }

    /* 2. Verify full CAN Rx path: mock R4.4 CanIf_RxIndication -> LSduR -> PduR -> Com. */
    const uint8 rx_bytes[4] = {0x88U, 0x77U, 0x66U, 0x55U};
    MockCan_InjectRx(CanConf_CanHardwareObject_Receive, 800U, rx_bytes, 4U);
    uint32 rx_val = 0U;
    if ((Com_ReceiveSignal(ComConf_ComSignal_RxValue, &rx_val) != E_OK) || (rx_val != 0x55667788U))
    {
        fprintf(stderr, "Unexpected CAN Rx value: 0x%08X\n", (unsigned)rx_val);
        return 5;
    }

    printf("MOCK_R44_CAN_E2E_PASS tx_id=%u rx_val=0x%08X\n",
           (unsigned)MockCan_LastTxId(),
           (unsigned)rx_val);
    return 0;
}
"#,
    )
    .unwrap();

    // 4. Build, link, and execute complete binary via autra_gendata.cmake!
    let cmake_escape = |p: &Path| p.display().to_string().replace('\\', "/");
    let bsw_sources = [
        "runtime/bsw/comm/CanIf/src/CanIf.c",
        "runtime/bsw/comm/CanSM/src/CanSM.c",
        "runtime/bsw/comm/LSduR/src/LSduR.c",
        "runtime/bsw/comm/PduR/src/PduR.c",
        "runtime/bsw/comm/Com/src/Com.c",
        "runtime/bsw/comm/ComM/src/ComM.c",
        "runtime/bsw/sys/BswM/src/BswM.c",
        "runtime/bsw/diag/Det/src/Det.c",
    ]
    .iter()
    .map(|rel| format!("  \"{}\"", cmake_escape(&root.join(rel))))
    .collect::<Vec<_>>()
    .join("\n");

    let extra_can_compile_sources = ["runtime/bsw/comm/CanTp/src/CanTp.c"]
        .iter()
        .map(|rel| format!("  \"{}\"", cmake_escape(&root.join(rel))))
        .collect::<Vec<_>>()
        .join("\n");

    fs::write(
        work.join("CMakeLists.txt"),
        format!(
            r#"cmake_minimum_required(VERSION 3.20)
project(autra_r44_external_can_mcal_e2e LANGUAGES C)

set(AUTRA_EXTERNAL_SDK_DIR "{sdk_dir}")
set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS "{sdk_inc}")
set(AUTRA_BSW_INCLUDE_DIRS "{bsw_inc}")
set(AUTRA_EXTERNAL_CANTRCV ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_MCAL_AR_MINOR "4" CACHE STRING "" FORCE)
set(AUTRA_GENDATA_WERROR ON CACHE BOOL "" FORCE)

include("{gendata_cmake}")

add_library(autra_can_bsw STATIC
{bsw_sources}
)
target_link_libraries(autra_can_bsw PUBLIC autra_gendata_headers)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(autra_gendata PRIVATE -Wundef)
  target_compile_options(autra_can_bsw PRIVATE -std=c99 -Wall -Wextra -Werror -Wundef)
endif()

add_library(autra_can_extras OBJECT
{extra_can_compile_sources}
)
target_link_libraries(autra_can_extras PRIVATE autra_gendata_headers)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(autra_can_extras PRIVATE -std=c99 -Wall -Wextra -Werror)
endif()

add_executable(r44_can_e2e
  "{sdk_inc}/CanTrcv.c"
  "{app_dir}/mock_can.c"
  "{app_dir}/main.c"
)
target_link_libraries(r44_can_e2e PRIVATE autra_gendata autra_can_bsw)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(r44_can_e2e PRIVATE -std=c99 -Wall -Wextra -Werror -Wundef)
endif()
"#,
            sdk_dir = cmake_escape(&sdk_dir),
            sdk_inc = cmake_escape(&sdk_inc),
            bsw_inc = cmake_escape(&bsw_inc),
            gendata_cmake = cmake_escape(&gendata_dir.join("autra_gendata.cmake")),
            app_dir = cmake_escape(&app_dir),
        ),
    )
    .unwrap();

    let build_dir = work.join("build-r44");
    let run_cmake = |args: &[&str], expect_ok: bool, label: &str| {
        let out = tooling::run_public_command(
            Command::new(&cmake).args(args).current_dir(work),
            work,
            label,
            Duration::from_secs(60),
        );
        let log = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(out.status.success(), expect_ok, "{label}: {log}");
        log
    };

    run_cmake(
        &["-S", ".", "-B", "build-r44", "-G", "Ninja"],
        true,
        "r44-e2e-configure",
    );
    run_cmake(
        &[
            "--build",
            "build-r44",
            "--target",
            "r44_can_e2e",
            "autra_can_extras",
        ],
        true,
        "r44-e2e-build",
    );

    let exe = build_dir.join(if cfg!(windows) {
        "r44_can_e2e.exe"
    } else {
        "r44_can_e2e"
    });
    let ran = tooling::run_public_command(
        &mut Command::new(&exe),
        work,
        "r44-e2e-run",
        Duration::from_secs(30),
    );
    let stdout = String::from_utf8_lossy(&ran.stdout);
    let stderr = String::from_utf8_lossy(&ran.stderr);
    assert!(
        ran.status.success(),
        "r44_can_e2e failed:\nstdout:\n{stdout}\nstderr:\n{stderr}"
    );
    assert!(
        stdout.contains("MOCK_R44_CAN_E2E_PASS tx_id=801 rx_val=0x55667788"),
        "unexpected r44_can_e2e stdout: {stdout}"
    );

    // 5. Negative & hardening compile assertions: strict version checks MUST reject wrong & missing versions!
    let check_compile_with = |label: &str,
                              spec: MockR44HeaderSpec,
                              opt_in_minor: Option<&str>,
                              wundef: bool,
                              extra_includes: &[&Path],
                              unit: &Path,
                              expect_ok: bool,
                              expected_diag: &str| {
        let neg_sdk = work.join(format!("neg-sdk-{label}"));
        write_mock_r44_external_mcal_headers(&neg_sdk, spec);
        let mut cmd = tooling::c_compiler();
        cmd.arg("-std=c99")
            .arg("-fsyntax-only")
            .arg("-Wall")
            .arg("-Wextra")
            .arg("-Werror");
        if wundef {
            cmd.arg("-Wundef");
        }
        cmd.arg("-I")
            .arg(gendata_dir.join("generated/include"))
            .arg("-I")
            .arg(gendata_dir.join("generated/platform/include"))
            .arg("-I")
            .arg(gendata_dir.join("generated/os/include"))
            .arg("-I")
            .arg(gendata_dir.join("generated/cantrcv/include"))
            .arg("-I")
            .arg(&neg_sdk)
            .arg("-I")
            .arg(&bsw_inc);
        for dir in extra_includes {
            cmd.arg("-I").arg(dir);
        }
        if let Some(minor) = opt_in_minor {
            cmd.arg(format!(
                "-DAUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION={minor}"
            ));
        }
        cmd.arg(unit);
        let out = tooling::run_public_command(&mut cmd, work, label, Duration::from_secs(30));
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.success(), expect_ok, "{label}: {stderr}");
        if !expect_ok {
            assert!(
                stderr.contains(expected_diag),
                "{label}: expected diagnostic '{expected_diag}', got:\n{stderr}"
            );
        }
    };
    let check_compile = |label: &str,
                         can_minor: Option<u32>,
                         std_minor: u32,
                         opt_in_r44: bool,
                         unit: &Path,
                         expect_ok: bool,
                         expected_diag: &str| {
        check_compile_with(
            label,
            MockR44HeaderSpec {
                can_minor,
                std_minor,
                ..MockR44HeaderSpec::default()
            },
            opt_in_r44.then_some("4U"),
            false,
            &[],
            unit,
            expect_ok,
            expected_diag,
        );
    };

    let canif_c = root.join("runtime/bsw/comm/CanIf/src/CanIf.c");
    let canif_pbcfg_c = gendata_dir.join("generated/src/CanIf_PBcfg.c");
    let cantp_c = root.join("runtime/bsw/comm/CanTp/src/CanTp.c");
    let rte_c = gendata_dir.join("generated/src/Rte.c");
    let cantrcv_inc = root.join("runtime/bsw/comm/CanTrcv/include");
    let cantrcv_check = work.join("cantrcv_r44_check.c");
    fs::write(
        &cantrcv_check,
        "#include \"CanTrcv.h\"\ntypedef int cantrcv_r44_ok;\n",
    )
    .unwrap();

    // Compile the same generated unit against an external driver with only the release changed.
    for (label, version, diagnostic) in [
        (
            "r44-trcv-exact",
            "#define CANTRCV_AR_RELEASE_MINOR_VERSION 4U",
            "",
        ),
        (
            "r44-trcv-wrong",
            "#define CANTRCV_AR_RELEASE_MINOR_VERSION 7U",
            "CanIf_PBcfg.c -> CanTrcv.h: incompatible AUTOSAR release",
        ),
        (
            "r44-trcv-missing",
            "",
            "CanIf_PBcfg.c -> CanTrcv.h: missing AUTOSAR release",
        ),
    ] {
        let sdk = work.join(format!("neg-sdk-{label}"));
        fs::create_dir_all(&sdk).unwrap();
        fs::copy(sdk_inc.join("Compiler_Cfg.h"), sdk.join("Compiler_Cfg.h")).unwrap();
        let header = fs::read_to_string(sdk_inc.join("CanTrcv.h")).unwrap();
        fs::write(
            sdk.join("CanTrcv.h"),
            header.replace("#define CANTRCV_AR_RELEASE_MINOR_VERSION 4U", version),
        )
        .unwrap();
        check_compile_with(
            label,
            MockR44HeaderSpec::default(),
            Some("4U"),
            true,
            &[],
            &canif_pbcfg_c,
            diagnostic.is_empty(),
            diagnostic,
        );
    }

    // 5a. Positive control: exact 4.4 with R4.4 opt-in AND -Wundef succeeds across CAN stack & Rte.c.
    check_compile_with(
        "r44-pos-canif-wundef",
        MockR44HeaderSpec::default(),
        Some("4U"),
        true,
        &[],
        &canif_c,
        true,
        "",
    );
    check_compile_with(
        "r44-pos-pbcfg-wundef",
        MockR44HeaderSpec::default(),
        Some("4U"),
        true,
        &[],
        &canif_pbcfg_c,
        true,
        "",
    );
    check_compile_with(
        "r44-pos-cantp-wundef",
        MockR44HeaderSpec::default(),
        Some("4U"),
        true,
        &[],
        &cantp_c,
        true,
        "",
    );
    check_compile_with(
        "r44-pos-cantrcv-wundef",
        MockR44HeaderSpec::default(),
        Some("4U"),
        true,
        &[cantrcv_inc.as_path()],
        &cantrcv_check,
        true,
        "",
    );
    check_compile_with(
        "r44-pos-rte-wundef",
        MockR44HeaderSpec::default(),
        Some("4U"),
        true,
        &[],
        &rte_c,
        true,
        "",
    );

    // 5a-2. Generated CanNm_Api_Cfg.h and Nm_Api_Cfg.h use external_mcal_release_check:
    // accept exact 4.4 with opt-in (-Wundef), reject 4.4 without opt-in, and reject partial primary + incompatible 4.3 alias.
    let cannm_plan = super::mainline::build(&super::nm::sources(1, 1, false, false)).unwrap();
    let cannm_gendata = work.join("gendata-cannm");
    prepare_ecu_project_for_mode(
        &cannm_plan,
        tooling::native_target(),
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&cannm_gendata)
    .unwrap();
    let cannm_inc = cannm_gendata.join("generated/include");
    assert!(cannm_inc.join("CanNm_Api_Cfg.h").is_file());
    assert!(cannm_inc.join("Nm_Api_Cfg.h").is_file());
    let cannm_check = work.join("cannm_api_cfg_r44_check.c");
    fs::write(
        &cannm_check,
        "#include \"CanNm_Api_Cfg.h\"\ntypedef int cannm_api_cfg_r44_ok;\n",
    )
    .unwrap();
    let nm_check = work.join("nm_api_cfg_r44_check.c");
    fs::write(
        &nm_check,
        "#include \"Nm_Api_Cfg.h\"\ntypedef int nm_api_cfg_r44_ok;\n",
    )
    .unwrap();
    for (suffix, probe) in [
        ("cannm-api-cfg", cannm_check.as_path()),
        ("nm-api-cfg", nm_check.as_path()),
    ] {
        check_compile_with(
            &format!("r44-pos-{suffix}-wundef"),
            MockR44HeaderSpec::default(),
            Some("4U"),
            true,
            &[cannm_inc.as_path()],
            probe,
            true,
            "",
        );
        check_compile_with(
            &format!("default-4-10-rejects-4-4-{suffix}"),
            MockR44HeaderSpec::default(),
            None,
            false,
            &[cannm_inc.as_path()],
            probe,
            false,
            "AUTOSAR release",
        );
        check_compile_with(
            &format!("r44-neg-partial-std-primary-4-3-{suffix}"),
            MockR44HeaderSpec {
                std_minor: 3,
                std_primary_major_only: true,
                ..MockR44HeaderSpec::default()
            },
            Some("4U"),
            false,
            &[cannm_inc.as_path()],
            probe,
            false,
            "incompatible AUTOSAR release",
        );
    }

    // 5b. With R4.4 opt-in enabled, wrong CAN minor (4.3 or 4.5) MUST STILL FAIL!
    check_compile(
        "r44-neg-can-4-3",
        Some(3),
        4,
        true,
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile(
        "r44-neg-can-4-5",
        Some(5),
        4,
        true,
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile(
        "r44-neg-pbcfg-4-5",
        Some(5),
        4,
        true,
        &canif_pbcfg_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile(
        "r44-neg-cantp-4-3",
        Some(3),
        4,
        true,
        &cantp_c,
        false,
        "incompatible AUTOSAR release",
    );

    // 5c. With R4.4 opt-in enabled, missing CAN_AR_RELEASE_MINOR_VERSION MUST STILL FAIL!
    check_compile(
        "r44-neg-can-missing-minor",
        None,
        4,
        true,
        &canif_c,
        false,
        "missing AUTOSAR release",
    );
    check_compile(
        "r44-neg-pbcfg-missing-minor",
        None,
        4,
        true,
        &canif_pbcfg_c,
        false,
        "missing AUTOSAR release",
    );

    // 5d. With R4.4 opt-in enabled, wrong Std_Types.h minor (4.3 or 4.5) MUST STILL FAIL!
    check_compile(
        "r44-neg-std-4-3",
        Some(4),
        3,
        true,
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile(
        "r44-neg-std-4-5",
        Some(4),
        5,
        true,
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );

    // 5e. Without opt-in, strict default 4.10 MUST REJECT 4.4!
    check_compile(
        "default-4-10-rejects-4-4-canif",
        Some(4),
        4,
        false,
        &canif_c,
        false,
        "AUTOSAR release",
    );
    check_compile(
        "default-4-10-rejects-4-4-pbcfg",
        Some(4),
        4,
        false,
        &canif_pbcfg_c,
        false,
        "AUTOSAR release",
    );

    // 5f. Partial-primary macro + incompatible R4.4 alias MUST FAIL (no bypass of alias checks).
    check_compile_with(
        "r44-neg-partial-std-primary-4-3-canif",
        MockR44HeaderSpec {
            std_minor: 3,
            std_primary_major_only: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[],
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-partial-std-primary-4-3-rte",
        MockR44HeaderSpec {
            std_minor: 3,
            std_primary_major_only: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[],
        &rte_c,
        false,
        "Incompatible Std_Types AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-partial-can-primary-4-5-canif",
        MockR44HeaderSpec {
            can_minor: Some(5),
            can_use_generaltypes_alias: true,
            can_primary_major_only: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[],
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-partial-can-primary-4-5-cantp",
        MockR44HeaderSpec {
            can_minor: Some(5),
            can_use_generaltypes_alias: true,
            can_primary_major_only: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[],
        &cantp_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-partial-can-primary-4-5-cantrcv",
        MockR44HeaderSpec {
            can_minor: Some(5),
            can_use_generaltypes_alias: true,
            can_primary_major_only: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[cantrcv_inc.as_path()],
        &cantrcv_check,
        false,
        "incompatible AUTOSAR release",
    );

    // 5g. CAN_GENERALTYPES_AR_RELEASE_* alias: exact 4.4 succeeds (-Wundef), 4.3 and 4.5 MUST FAIL.
    check_compile_with(
        "r44-pos-can-generaltypes-alias-4-4-canif",
        MockR44HeaderSpec {
            can_use_generaltypes_alias: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        true,
        &[],
        &canif_c,
        true,
        "",
    );
    check_compile_with(
        "r44-pos-can-generaltypes-alias-4-4-cantp",
        MockR44HeaderSpec {
            can_use_generaltypes_alias: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        true,
        &[],
        &cantp_c,
        true,
        "",
    );
    check_compile_with(
        "r44-pos-can-generaltypes-alias-4-4-cantrcv",
        MockR44HeaderSpec {
            can_use_generaltypes_alias: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        true,
        &[cantrcv_inc.as_path()],
        &cantrcv_check,
        true,
        "",
    );
    check_compile_with(
        "r44-neg-can-generaltypes-alias-4-3-canif",
        MockR44HeaderSpec {
            can_minor: Some(3),
            can_use_generaltypes_alias: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[],
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-can-generaltypes-alias-4-5-cantp",
        MockR44HeaderSpec {
            can_minor: Some(5),
            can_use_generaltypes_alias: true,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[],
        &cantp_c,
        false,
        "incompatible AUTOSAR release",
    );

    // 5h. Wrong major version (5.4) MUST FAIL even with R4.4 opt-in enabled!
    check_compile_with(
        "r44-neg-std-major-5-4-canif",
        MockR44HeaderSpec {
            std_major: 5,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[],
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-can-major-5-4-canif",
        MockR44HeaderSpec {
            can_major: 5,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[],
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-can-major-5-4-pbcfg",
        MockR44HeaderSpec {
            can_major: 5,
            ..MockR44HeaderSpec::default()
        },
        Some("4U"),
        false,
        &[],
        &canif_pbcfg_c,
        false,
        "incompatible AUTOSAR release",
    );

    // 5i. Non-4 C preprocessor opt-in values (5U, 0U) MUST REJECT 4.4!
    check_compile_with(
        "r44-neg-opt-in-5u-canif",
        MockR44HeaderSpec::default(),
        Some("5U"),
        false,
        &[],
        &canif_c,
        false,
        "AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-opt-in-0u-canif",
        MockR44HeaderSpec::default(),
        Some("0U"),
        false,
        &[],
        &canif_c,
        false,
        "AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-opt-in-5u-pbcfg",
        MockR44HeaderSpec::default(),
        Some("5U"),
        false,
        &[],
        &canif_pbcfg_c,
        false,
        "AUTOSAR release",
    );
    check_compile_with(
        "r44-neg-opt-in-0u-pbcfg",
        MockR44HeaderSpec::default(),
        Some("0U"),
        false,
        &[],
        &canif_pbcfg_c,
        false,
        "AUTOSAR release",
    );

    // 5j. Invalid AUTRA_EXTERNAL_MCAL_AR_MINOR value in CMake MUST FAIL configure!
    for invalid_minor in ["5", "6", "8"] {
        let bad_cmake = run_cmake(
            &[
                "-S",
                &gendata_dir.display().to_string(),
                "-B",
                &format!("build-bad-minor-{invalid_minor}"),
                "-G",
                "Ninja",
                &format!("-DAUTRA_EXTERNAL_MCAL_AR_MINOR={invalid_minor}"),
            ],
            false,
            &format!("r44-neg-cmake-minor-{invalid_minor}"),
        );
        assert!(
            bad_cmake.contains("AUTRA_EXTERNAL_MCAL_AR_MINOR must be empty"),
            "{bad_cmake}"
        );
    }
}

#[derive(Clone, Copy)]
struct MockR47HeaderSpec {
    platform_minor: u32,
    std_major: u32,
    std_minor: u32,
    std_primary_major_only: bool,
    comstack_major: u32,
    comstack_minor: u32,
    comstack_use_comtype_alias: bool,
    comstack_primary_major_only: bool,
    can_major: u32,
    can_minor: Option<u32>,
    can_use_generaltypes_alias: bool,
    can_primary_major_only: bool,
    os_minor: u32,
}

impl Default for MockR47HeaderSpec {
    fn default() -> Self {
        Self {
            platform_minor: 7,
            std_major: 4,
            std_minor: 7,
            std_primary_major_only: false,
            comstack_major: 4,
            comstack_minor: 7,
            comstack_use_comtype_alias: true,
            comstack_primary_major_only: false,
            can_major: 4,
            can_minor: Some(7),
            can_use_generaltypes_alias: true,
            can_primary_major_only: false,
            os_minor: 7,
        }
    }
}

fn write_mock_r47_external_mcal_headers(sdk_inc: &Path, spec: MockR47HeaderSpec) {
    fs::create_dir_all(sdk_inc).unwrap();

    fs::write(
        sdk_inc.join("Platform_Types.h"),
        format!(
            r#"#ifndef PLATFORM_TYPES_H
#define PLATFORM_TYPES_H
#define PLATFORM_AR_RELEASE_MAJOR_VERSION    4U
#define PLATFORM_AR_RELEASE_MINOR_VERSION    {platform_minor}U
#define PLATFORM_AR_RELEASE_REVISION_VERSION 0U

#define CPU_TYPE_8      8U
#define CPU_TYPE_16     16U
#define CPU_TYPE_32     32U
#define CPU_TYPE_64     64U
#define CPU_TYPE        CPU_TYPE_32
#define MSB_FIRST       0U
#define LSB_FIRST       1U
#define CPU_BIT_ORDER   LSB_FIRST
#define HIGH_BYTE_FIRST 0U
#define LOW_BYTE_FIRST  1U
#define CPU_BYTE_ORDER  LOW_BYTE_FIRST

#ifndef TRUE
#define TRUE  ((boolean)1U)
#endif
#ifndef FALSE
#define FALSE ((boolean)0U)
#endif

typedef unsigned char      boolean;
typedef signed char        sint8;
typedef unsigned char      uint8;
typedef signed short       sint16;
typedef unsigned short     uint16;
typedef signed int         sint32;
typedef unsigned int       uint32;
typedef signed long long   sint64;
typedef unsigned long long uint64;
typedef signed int         sint8_least;
typedef unsigned int       uint8_least;
typedef signed int         sint16_least;
typedef unsigned int       uint16_least;
typedef signed int         sint32_least;
typedef unsigned int       uint32_least;
typedef float              float32;
typedef double             float64;
#endif
"#,
            platform_minor = spec.platform_minor,
        ),
    )
    .unwrap();

    fs::write(
        sdk_inc.join("Compiler.h"),
        r#"#ifndef COMPILER_H
#define COMPILER_H
#define COMPILER_AR_RELEASE_MAJOR_VERSION    4U
#define COMPILER_AR_RELEASE_MINOR_VERSION    7U
#define COMPILER_AR_RELEASE_REVISION_VERSION 0U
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
"#,
    )
    .unwrap();

    let std_partial_primary = if spec.std_primary_major_only {
        "#define STD_TYPES_AR_RELEASE_MAJOR_VERSION 4U\n"
    } else {
        ""
    };
    fs::write(
        sdk_inc.join("Std_Types.h"),
        format!(
            r#"#ifndef STD_TYPES_H
#define STD_TYPES_H
#include "Platform_Types.h"
#include "Compiler.h"

{std_partial_primary}#define STD_AR_RELEASE_MAJOR_VERSION    {std_major}U
#define STD_AR_RELEASE_MINOR_VERSION    {std_minor}U
#define STD_AR_RELEASE_REVISION_VERSION 0U

#define NULL_PTR   ((void *)0)
#ifndef STATUSTYPEDEFINED
#define STATUSTYPEDEFINED
#define E_OK       0x00u
typedef unsigned char StatusType;
#endif
#define E_NOT_OK   0x01u
#define STD_HIGH   0x01U
#define STD_LOW    0x00U
#define STD_ACTIVE 0x01U
#define STD_IDLE   0x00U
#define STD_ON     0x01U
#define STD_OFF    0x00U

typedef uint8 Std_ReturnType;

typedef struct
{{
    uint16 vendorID;
    uint16 moduleID;
    uint8  sw_major_version;
    uint8  sw_minor_version;
    uint8  sw_patch_version;
}} Std_VersionInfoType;
#endif
"#,
            std_major = spec.std_major,
            std_minor = spec.std_minor,
        ),
    )
    .unwrap();

    // External SDK single-owner ComStack_Cfg.h with 32-bit PduLengthType and NO COMSTACK_PDU_LENGTH_MAX!
    fs::write(
        sdk_inc.join("ComStack_Cfg.h"),
        r#"#ifndef COMSTACK_CFG_H
#define COMSTACK_CFG_H
#include "Platform_Types.h"

#define MOCK_R47_COMSTACK_CFG_ACTIVE 1U

typedef uint16 PduIdType;
typedef uint32 PduLengthType;
#endif
"#,
    )
    .unwrap();

    let comstack_version = if spec.comstack_use_comtype_alias {
        let partial = if spec.comstack_primary_major_only {
            "#define COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION 4U\n"
        } else {
            ""
        };
        format!(
            "{partial}#define COMTYPE_AR_RELEASE_MAJOR_VERSION    {major}U\n#define COMTYPE_AR_RELEASE_MINOR_VERSION    {minor}U\n#define COMTYPE_AR_RELEASE_REVISION_VERSION 0U",
            major = spec.comstack_major,
            minor = spec.comstack_minor,
        )
    } else {
        format!(
            "#define COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION    {major}U\n#define COMSTACKTYPE_AR_RELEASE_MINOR_VERSION    {minor}U\n#define COMSTACKTYPE_AR_RELEASE_REVISION_VERSION 0U",
            major = spec.comstack_major,
            minor = spec.comstack_minor,
        )
    };
    fs::write(
        sdk_inc.join("ComStack_Types.h"),
        format!(
            r#"#ifndef COMSTACK_TYPES_H
#define COMSTACK_TYPES_H
#include "Std_Types.h"
#include "ComStack_Cfg.h"

{comstack_version}

typedef struct
{{
    uint8        *SduDataPtr;
    uint8        *MetaDataPtr;
    PduLengthType SduLength;
}} PduInfoType;

typedef enum
{{
    BUFREQ_OK       = 0,
    BUFREQ_E_NOT_OK = 1,
    BUFREQ_E_BUSY   = 2,
    BUFREQ_E_OVFL   = 3
}} BufReq_ReturnType;

typedef enum
{{
    TP_DATACONF    = 0,
    TP_DATARETRY   = 1,
    TP_CONFPENDING = 2
}} TpDataStateType;

typedef struct
{{
    TpDataStateType TpDataState;
    PduLengthType   TxTpDataCnt;
}} RetryInfoType;

typedef uint16 PNCHandleType;
typedef uint8  NetworkHandleType;
typedef uint16 CbkHandleIdType;
#endif
"#
        ),
    )
    .unwrap();

    let can_major = spec.can_major;
    let can_minor_line = spec
        .can_minor
        .map(|minor| format!("#define CAN_AR_RELEASE_MINOR_VERSION    {minor}U\n"))
        .unwrap_or_default();
    let can_generaltypes_version = if spec.can_use_generaltypes_alias {
        let partial = if spec.can_primary_major_only {
            "#define CAN_AR_RELEASE_MAJOR_VERSION    4U\n"
        } else {
            ""
        };
        let alias_minor = spec
            .can_minor
            .map(|minor| format!("#define CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION    {minor}U\n"))
            .unwrap_or_default();
        format!(
            "{partial}#define CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION    {can_major}U\n{alias_minor}#define CAN_GENERALTYPES_AR_RELEASE_REVISION_VERSION 0U"
        )
    } else {
        format!(
            "#define CAN_AR_RELEASE_MAJOR_VERSION    {can_major}U\n{can_minor_line}#define CAN_AR_RELEASE_REVISION_VERSION 0U"
        )
    };

    fs::write(
        sdk_inc.join("Can_GeneralTypes.h"),
        format!(
            r#"#ifndef CAN_GENERALTYPES_H
#define CAN_GENERALTYPES_H
#include "ComStack_Types.h"

{can_generaltypes_version}

#define CAN_BUSY       0x02U
#define CAN_E_DATALOST 0x01U

typedef uint32 Can_IdType;
typedef uint16 Can_HwHandleType;

typedef struct
{{
    Can_IdType       CanId;
    Can_HwHandleType Hoh;
    uint8            ControllerId;
}} Can_HwType;

typedef struct
{{
    PduIdType  swPduHandle;
    uint8      length;
    Can_IdType id;
    uint8     *sdu;
}} Can_PduType;

typedef enum
{{
    CAN_CS_UNINIT  = 0x00,
    CAN_CS_STARTED = 0x01,
    CAN_CS_STOPPED = 0x02,
    CAN_CS_SLEEP   = 0x03
}} Can_ControllerStateType;

typedef enum
{{
    CAN_ERRORSTATE_ACTIVE  = 0,
    CAN_ERRORSTATE_PASSIVE = 1,
    CAN_ERRORSTATE_BUSOFF  = 2
}} Can_ErrorStateType;

typedef enum
{{
    CANTRCV_TRCVMODE_NORMAL  = 0x00,
    CANTRCV_TRCVMODE_SLEEP   = 0x01,
    CANTRCV_TRCVMODE_STANDBY = 0x02
}} CanTrcv_TrcvModeType;

typedef enum
{{
    CANTRCV_WUMODE_ENABLE  = 0x00,
    CANTRCV_WUMODE_DISABLE = 0x01,
    CANTRCV_WUMODE_CLEAR   = 0x02
}} CanTrcv_TrcvWakeupModeType;

typedef enum
{{
    CANTRCV_WU_ERROR         = 0x00,
    CANTRCV_WU_NOT_SUPPORTED = 0x01,
    CANTRCV_WU_BY_BUS        = 0x02,
    CANTRCV_WU_INTERNALLY    = 0x03,
    CANTRCV_WU_RESET         = 0x04,
    CANTRCV_WU_POWER_ON      = 0x05,
    CANTRCV_WU_BY_PIN        = 0x06,
    CANTRCV_WU_BY_SYSERR     = 0x07
}} CanTrcv_TrcvWakeupReasonType;
#endif
"#
        ),
    )
    .unwrap();

    fs::write(
        sdk_inc.join("Can_Cfg.h"),
        format!(
            r#"#ifndef CAN_CFG_H
#define CAN_CFG_H
#include "Std_Types.h"

#define CAN_AR_RELEASE_MAJOR_VERSION    {can_major}U
{can_minor_line}#define CAN_AR_RELEASE_REVISION_VERSION 0U
#define MOCK_R47_CAN_CFG_ACTIVE         1U

#define CanConf_CanController_Controller    0U
#define CanConf_CanHardwareObject_Transmit  0U
#define CanConf_CanHardwareObject_Receive   1U
#endif
"#
        ),
    )
    .unwrap();

    fs::write(
        sdk_inc.join("Can.h"),
        format!(
            r#"#ifndef CAN_H
#define CAN_H
#include "Can_GeneralTypes.h"
#include "Can_Cfg.h"

#define CAN_AR_RELEASE_MAJOR_VERSION    {can_major}U
{can_minor_line}#define CAN_AR_RELEASE_REVISION_VERSION 0U

typedef struct
{{
    uint8 controller_count;
}} Can_ConfigType;

void Can_Init(const Can_ConfigType *Config);
Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition);
Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr);
Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);
Std_ReturnType Can_GetControllerRxErrorCounter(uint8 ControllerId, uint8 *RxErrorCounterPtr);
Std_ReturnType Can_GetControllerTxErrorCounter(uint8 ControllerId, uint8 *TxErrorCounterPtr);
Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo);
Std_ReturnType Can_SetBaudrate(uint8 Controller, uint16 BaudRateConfigID);

uint32 MockCan_TxCount(void);
Can_HwHandleType MockCan_LastTxHth(void);
Can_IdType MockCan_LastTxId(void);
uint8 MockCan_LastTxLength(void);
uint8 MockCan_LastTxByte(uint8 index);
void MockCan_InjectRx(Can_HwHandleType hrh, Can_IdType can_id, const uint8 *data, uint8 length);
#endif
"#
        ),
    )
    .unwrap();

    // External target OS with lowercase Os_cfg.h sentinel and 16-bit TaskType / 32-bit TickType
    // (intentionally incompatible with Autra's host 8-bit TaskType / 64-bit TickType).
    fs::write(
        sdk_inc.join("Os_cfg.h"),
        r#"#ifndef EXTERNAL_R47_OS_CFG_H
#define EXTERNAL_R47_OS_CFG_H
#define MOCK_R47_EXTERNAL_OS_CFG_ACTIVE 1U
#endif
"#,
    )
    .unwrap();

    fs::write(
        sdk_inc.join("Os.h"),
        format!(
            r#"#ifndef EXTERNAL_R47_OS_H
#define EXTERNAL_R47_OS_H
#include "Std_Types.h"
#include "Os_cfg.h"

#define OS_AR_RELEASE_MAJOR_VERSION    4U
#define OS_AR_RELEASE_MINOR_VERSION    {os_minor}U
#define OS_AR_RELEASE_REVISION_VERSION 0U

typedef uint16    TaskType;
typedef uint32    EventMaskType;
typedef uint32    CounterType;
typedef uint32    TickType;
typedef TickType *TickRefType;

StatusType SetEvent(TaskType TaskID, EventMaskType Mask);
void SuspendAllInterrupts(void);
void ResumeAllInterrupts(void);
StatusType GetCounterValue(CounterType CounterID, TickRefType Value);
StatusType GetElapsedValue(CounterType CounterID, TickRefType Value, TickRefType ElapsedValue);
#endif
"#,
            os_minor = spec.os_minor,
        ),
    )
    .unwrap();
}

#[test]
fn config_only_external_r47_comstack_os_and_cortex_m_seam_compiles_links_runs_and_enforces_mutual_exclusion()
 {
    let root = repo_root();
    let scratch = Scratch::new();
    let work = &scratch.0;
    let cmake = tooling::cmake_executable();

    // 1. Export a minimal CAN Config-Only package.
    let plan = super::mainline::build(&super::nm::transceiver()).unwrap();
    let gendata_dir = work.join("gendata");
    prepare_ecu_project_for_mode(
        &plan,
        tooling::native_target(),
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&gendata_dir)
    .unwrap();

    assert!(
        gendata_dir
            .join("generated/platform/include/ComStack_Cfg.h")
            .is_file()
    );
    assert!(
        !gendata_dir
            .join("generated/include/ComStack_Cfg.h")
            .exists()
    );
    assert!(gendata_dir.join("generated/os/include/Os_Cfg.h").is_file());
    assert!(
        gendata_dir
            .join("generated/os/include/Os_Counter.h")
            .is_file()
    );
    assert!(gendata_dir.join("generated/os/include/Rte_Os.h").is_file());
    assert!(!gendata_dir.join("generated/include/Os_Cfg.h").exists());
    assert!(!gendata_dir.join("generated/include/Os_Counter.h").exists());
    assert!(!gendata_dir.join("generated/include/Rte_Os.h").exists());

    // Minimal CAN Config-Only project without OS-task RTE bodies must not emit stray Os.h in Rte.c.
    let rte_c_text = fs::read_to_string(gendata_dir.join("generated/src/Rte.c")).unwrap();
    assert!(
        !rte_c_text.contains("#include \"Os.h\""),
        "Config-Only Rte.c without OS calls should not include Os.h"
    );

    // 2. Stage Autra Apache-2.0 BSW headers ONLY — explicitly EXCLUDING Platform/Std_Types/Compiler,
    //    ComStack_Types/ComStack_Version, Os_Types/Os_Version, and virtual Can headers!
    let bsw_inc = work.join("autra-bsw-inc");
    stage_autra_bsw_headers_without_mcal_or_platform(&root, &bsw_inc);
    for removed in [
        "ComStack_Types.h",
        "ComStack_Version.h",
        "Os_Types.h",
        "Os_Version.h",
    ] {
        let p = bsw_inc.join(removed);
        if p.exists() {
            fs::remove_file(p).unwrap();
        }
    }
    for excluded in [
        "Platform_Types.h",
        "Std_Types.h",
        "Compiler.h",
        "ComStack_Types.h",
        "ComStack_Version.h",
        "Os_Types.h",
        "Os_Version.h",
        "Can.h",
        "Can_GeneralTypes.h",
        "Can_CfgTypes.h",
        "Can_Version.h",
    ] {
        assert!(
            !bsw_inc.join(excluded).exists(),
            "R21-11 BSW include staging must not provide {excluded}"
        );
    }

    // 3. Supply mock R21-11 (4.7) external MCAL + 32-bit PduLengthType + external OS + Cortex-M seam check.
    let sdk_dir = work.join("mock-r47-sdk");
    let sdk_inc = sdk_dir.join("include");
    write_mock_r47_external_mcal_headers(&sdk_inc, MockR47HeaderSpec::default());

    write_external_transceiver(&sdk_inc, 7);
    let app_dir = work.join("app");
    fs::create_dir_all(&app_dir).unwrap();
    fs::write(
        app_dir.join("mock_can.c"),
        r#"#include "Can.h"
#include "CanIf_Can.h"
#include "CanIf_Cbk.h"

#if !defined(MOCK_R47_CAN_CFG_ACTIVE) || (MOCK_R47_CAN_CFG_ACTIVE != 1U)
#error "External R21-11 Can_Cfg.h was shadowed by Autra fallback headers"
#endif
#if !defined(MOCK_R47_COMSTACK_CFG_ACTIVE) || (MOCK_R47_COMSTACK_CFG_ACTIVE != 1U)
#error "External R21-11 ComStack_Cfg.h was shadowed by Autra fallback headers"
#endif
#if !defined(CANIF_CAN_AR_RELEASE_MAJOR_VERSION) || (CANIF_CAN_AR_RELEASE_MAJOR_VERSION != 4U) || \
    !defined(CANIF_CAN_AR_RELEASE_MINOR_VERSION) || (CANIF_CAN_AR_RELEASE_MINOR_VERSION != 7U) || \
    !defined(CANIF_CAN_AR_RELEASE_REVISION_VERSION) || (CANIF_CAN_AR_RELEASE_REVISION_VERSION != 0U)
#error "CanIf_Can.h failed to publish exact R21-11 4.7.0 boundary release macros"
#endif
#if !defined(CANIF_CBK_AR_RELEASE_MAJOR_VERSION) || (CANIF_CBK_AR_RELEASE_MAJOR_VERSION != 4U) || \
    !defined(CANIF_CBK_AR_RELEASE_MINOR_VERSION) || (CANIF_CBK_AR_RELEASE_MINOR_VERSION != 7U) || \
    !defined(CANIF_CBK_AR_RELEASE_REVISION_VERSION) || (CANIF_CBK_AR_RELEASE_REVISION_VERSION != 0U)
#error "CanIf_Cbk.h failed to publish exact R21-11 4.7.0 boundary release macros"
#endif
#if !defined(CANIF_AR_RELEASE_MINOR_VERSION) || (CANIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "Internal CanIf.h release minor must remain strictly 10U"
#endif

typedef char autra_assert_pdu_length_32[(sizeof(PduLengthType) == 4U) ? 1 : -1];

static Can_ControllerStateType mock_mode = CAN_CS_UNINIT;
static uint32 mock_tx_count = 0U;
static Can_HwHandleType mock_last_hth = 0U;
static Can_IdType mock_last_id = 0U;
static uint8 mock_last_length = 0U;
static uint8 mock_last_bytes[64];

void Can_Init(const Can_ConfigType *Config)
{
    (void)Config;
    mock_mode = CAN_CS_STOPPED;
}

Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition)
{
    if (Controller != CanConf_CanController_Controller)
    {
        return E_NOT_OK;
    }
    mock_mode = Transition;
    CanIf_ControllerModeIndication(Controller, Transition);
    return E_OK;
}

Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr)
{
    if ((Controller != CanConf_CanController_Controller) || (ControllerModePtr == NULL_PTR))
    {
        return E_NOT_OK;
    }
    *ControllerModePtr = mock_mode;
    return E_OK;
}

Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr)
{
    if ((ControllerId != CanConf_CanController_Controller) || (ErrorStatePtr == NULL_PTR))
    {
        return E_NOT_OK;
    }
    *ErrorStatePtr = CAN_ERRORSTATE_ACTIVE;
    return E_OK;
}

Std_ReturnType Can_GetControllerRxErrorCounter(uint8 ControllerId, uint8 *RxErrorCounterPtr)
{
    if ((ControllerId != CanConf_CanController_Controller) || (RxErrorCounterPtr == NULL_PTR))
    {
        return E_NOT_OK;
    }
    *RxErrorCounterPtr = 0U;
    return E_OK;
}

Std_ReturnType Can_GetControllerTxErrorCounter(uint8 ControllerId, uint8 *TxErrorCounterPtr)
{
    if ((ControllerId != CanConf_CanController_Controller) || (TxErrorCounterPtr == NULL_PTR))
    {
        return E_NOT_OK;
    }
    *TxErrorCounterPtr = 0U;
    return E_OK;
}

Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo)
{
    if ((PduInfo == NULL_PTR) || (PduInfo->sdu == NULL_PTR) || (PduInfo->length > 64U) || (mock_mode != CAN_CS_STARTED))
    {
        return E_NOT_OK;
    }
    mock_last_hth = Hth;
    mock_last_id = PduInfo->id;
    mock_last_length = PduInfo->length;
    for (uint8 i = 0U; i < PduInfo->length; ++i)
    {
        mock_last_bytes[i] = PduInfo->sdu[i];
    }
    ++mock_tx_count;
    CanIf_TxConfirmation(PduInfo->swPduHandle);
    return E_OK;
}

Std_ReturnType Can_SetBaudrate(uint8 Controller, uint16 BaudRateConfigID)
{
    (void)BaudRateConfigID;
    return (Controller == CanConf_CanController_Controller) ? E_OK : E_NOT_OK;
}

uint32 MockCan_TxCount(void) { return mock_tx_count; }
Can_HwHandleType MockCan_LastTxHth(void) { return mock_last_hth; }
Can_IdType MockCan_LastTxId(void) { return mock_last_id; }
uint8 MockCan_LastTxLength(void) { return mock_last_length; }
uint8 MockCan_LastTxByte(uint8 index) { return mock_last_bytes[index]; }

void MockCan_InjectRx(Can_HwHandleType hrh, Can_IdType can_id, const uint8 *data, uint8 length)
{
    uint8 buf[64];
    for (uint8 i = 0U; i < length; ++i)
    {
        buf[i] = data[i];
    }
    Can_HwType mailbox = {can_id, hrh, CanConf_CanController_Controller};
    PduInfoType pdu = {buf, NULL_PTR, (PduLengthType)length};
    CanIf_RxIndication(&mailbox, &pdu);
}
"#,
    )
    .unwrap();

    // Verify Target_CortexM_Os.h & Target_CortexM_SchM.h compile cleanly alongside external
    // uint16 TaskType / uint32 TickType / lowercase Os_cfg.h with ZERO Os_Types.h or Os_Version.h!
    fs::write(
        app_dir.join("cortex_m_seam_check.c"),
        r#"#include "Os.h"
#include "ComStack_Types.h"
#include "Target_CortexM_Os.h"
#include "Target_CortexM_SchM.h"

#if !defined(MOCK_R47_EXTERNAL_OS_CFG_ACTIVE) || (MOCK_R47_EXTERNAL_OS_CFG_ACTIVE != 1U)
#error "External lowercase Os_cfg.h was not resolved cleanly"
#endif
#if !defined(MOCK_R47_COMSTACK_CFG_ACTIVE) || (MOCK_R47_COMSTACK_CFG_ACTIVE != 1U)
#error "External ComStack_Cfg.h was not resolved cleanly"
#endif

typedef char autra_assert_ext_task_16[(sizeof(TaskType) == 2U) ? 1 : -1];
typedef char autra_assert_ext_tick_32[(sizeof(TickType) == 4U) ? 1 : -1];
typedef char autra_assert_ext_pdu_32[(sizeof(PduLengthType) == 4U) ? 1 : -1];
typedef char autra_assert_status_8[(sizeof(StatusType) == 1U) ? 1 : -1];

uint32 CortexMSeam_CheckWidths(void)
{
    return (uint32)sizeof(TaskType) + (uint32)sizeof(TickType) + (uint32)sizeof(PduLengthType);
}
"#,
    )
    .unwrap();

    fs::write(
        app_dir.join("main.c"),
        r#"#include <stdio.h>
#include <stdlib.h>

#include "Can.h"
#include "CanIf.h"
#include "CanIf_Cfg.h"
#include "CanSM.h"
#include "CanSM_Cfg.h"
#include "LSduR.h"
#include "LSduR_Cfg.h"
#include "PduR.h"
#include "PduR_Cfg.h"
#include "Com.h"
#include "Com_PBcfg.h"
#include "ComM.h"
#include "BswM.h"
#include "Det.h"
#include "Det_Platform.h"
#include "Os.h"
#include "Rte.h"
#include "Rte_Main.h"

extern uint32 CortexMSeam_CheckWidths(void);

void SchM_Enter_CanIf_CANIF_STATE(void) {}
void SchM_Exit_CanIf_CANIF_STATE(void) {}
void SchM_Enter_CanSM_CANSM_STATE(void) {}
void SchM_Exit_CanSM_CANSM_STATE(void) {}
void SchM_Enter_LSduR_LSDUR_STATE(void) {}
void SchM_Exit_LSduR_LSDUR_STATE(void) {}
void SchM_Enter_PduR_PDUR_STATE(void) {}
void SchM_Exit_PduR_PDUR_STATE(void) {}
void SchM_Enter_Com_COM_STATE(void) {}
void SchM_Exit_Com_COM_STATE(void) {}
void SchM_Enter_ComM_COMM_STATE(void) {}
void SchM_Exit_ComM_COMM_STATE(void) {}
void SchM_Enter_BswM_BSWM_STATE(void) {}
void SchM_Exit_BswM_BSWM_STATE(void) {}
void SchM_Enter_Det_DET_STATE(void) {}
void SchM_Exit_Det_DET_STATE(void) {}
void SchM_Enter_Dcm_DCM_STATE(void) {}
void SchM_Exit_Dcm_DCM_STATE(void) {}
void SchM_Enter_CanTp_CANTP_STATE(void) {}
void SchM_Exit_CanTp_CANTP_STATE(void) {}

void SuspendAllInterrupts(void) {}
void ResumeAllInterrupts(void) {}

boolean Det_PlatformEnterDevelopmentReport(void) { return TRUE; }
void Det_PlatformHalt(void) { abort(); }

void Ingress_Periodic(void) {}
Std_ReturnType Ingress_ReadData(uint8 *data)
{
    (void)data;
    return E_OK;
}
void Process_Periodic(void) {}
void Process_Ping(uint32 input, uint32 *output)
{
    if (output != NULL_PTR)
    {
        *output = input;
    }
}
void Dcm_Init(const void *cfg) { (void)cfg; }
void CanTp_Init(const void *cfg) { (void)cfg; }
void CanTp_RxIndication(PduIdType id, const PduInfoType *info) { (void)id; (void)info; }
void CanTp_TxConfirmation(PduIdType id, Std_ReturnType result) { (void)id; (void)result; }
Std_ReturnType CanTp_Transmit(PduIdType id, const PduInfoType *info) { (void)id; (void)info; return E_OK; }
Std_ReturnType CanTp_CancelTransmit(PduIdType id) { (void)id; return E_OK; }
Std_ReturnType CanTp_CancelReceive(PduIdType id) { (void)id; return E_OK; }
BufReq_ReturnType Dcm_StartOfReception(PduIdType id, const PduInfoType *info, PduLengthType len, PduLengthType *buf)
{
    (void)id; (void)info; (void)len; (void)buf; return BUFREQ_E_NOT_OK;
}
BufReq_ReturnType Dcm_CopyRxData(PduIdType id, const PduInfoType *info, PduLengthType *buf)
{
    (void)id; (void)info; (void)buf; return BUFREQ_E_NOT_OK;
}
void Dcm_TpRxIndication(PduIdType id, Std_ReturnType result) { (void)id; (void)result; }
BufReq_ReturnType Dcm_CopyTxData(PduIdType id, const PduInfoType *info, const RetryInfoType *retry, PduLengthType *avail)
{
    (void)id; (void)info; (void)retry; (void)avail; return BUFREQ_E_NOT_OK;
}
void Dcm_TpTxConfirmation(PduIdType id, Std_ReturnType result) { (void)id; (void)result; }

int check_transceiver(void);
int main(void)
{
    if (CortexMSeam_CheckWidths() != 10U)
    {
        fprintf(stderr, "Unexpected external OS/ComStack widths\n");
        return 1;
    }
    const Can_ConfigType can_cfg = {1U};
    Det_Init(NULL_PTR);
    Det_Start();
    Can_Init(&can_cfg);
    CanIf_Init(&CanIf_Config);
    CanSM_Init(&CanSM_Config);
    LSduR_Init(&LSduR_Config);
    PduR_Init(&PduR_Config);
    Com_Init(&Com_Config);
    if (check_transceiver() != 0) { return 42; }

    if (CanIf_SetControllerMode(CanIfConf_CanIfCtrlCfg_Controller, CAN_CS_STARTED) != E_OK)
    {
        fprintf(stderr, "CanIf_SetControllerMode failed\n");
        return 2;
    }
    if (CanIf_SetPduMode(CanIfConf_CanIfCtrlCfg_Controller, CANIF_ONLINE) != E_OK)
    {
        fprintf(stderr, "CanIf_SetPduMode failed\n");
        return 3;
    }
    Com_IpduGroupStart(ComConf_ComIPduGroup_RxGroup, TRUE);

    const uint32 tx_val = 0xAABBCCDDu;
    if (Com_SendSignal(ComConf_ComSignal_TxValue, &tx_val) != E_OK)
    {
        fprintf(stderr, "Com_SendSignal failed\n");
        return 4;
    }
    if (Com_TriggerIPDUSend(PduRConf_PduRSrcPdu_TxValueSource) != E_OK)
    {
        fprintf(stderr, "Com_TriggerIPDUSend failed\n");
        return 4;
    }
    if ((MockCan_TxCount() != 1U) ||
        (MockCan_LastTxHth() != CanConf_CanHardwareObject_Transmit) ||
        (MockCan_LastTxId() != 801U) ||
        (MockCan_LastTxLength() != 4U) ||
        (MockCan_LastTxByte(0U) != 0xDDU) ||
        (MockCan_LastTxByte(1U) != 0xCCU) ||
        (MockCan_LastTxByte(2U) != 0xBBU) ||
        (MockCan_LastTxByte(3U) != 0xAAU))
    {
        fprintf(stderr, "Unexpected R21-11 CAN Tx frame\n");
        return 5;
    }

    const uint8 rx_bytes[4] = {0x44U, 0x33U, 0x22U, 0x11U};
    MockCan_InjectRx(CanConf_CanHardwareObject_Receive, 800U, rx_bytes, 4U);
    uint32 rx_val = 0U;
    if ((Com_ReceiveSignal(ComConf_ComSignal_RxValue, &rx_val) != E_OK) || (rx_val != 0x11223344U))
    {
        fprintf(stderr, "Unexpected R21-11 CAN Rx value: 0x%08X\n", (unsigned)rx_val);
        return 6;
    }

    printf("MOCK_R47_CAN_E2E_PASS tx_id=%u rx_val=0x%08X pdu_len=%u\n",
           (unsigned)MockCan_LastTxId(),
           (unsigned)rx_val,
           (unsigned)sizeof(PduLengthType));
    return 0;
}
"#,
    )
    .unwrap();

    // 4. Build, link, and run via autra_gendata.cmake with ALL 3 external isolation switches + minor 7 + -Wundef!
    let cmake_escape = |p: &Path| p.display().to_string().replace('\\', "/");
    let bsw_sources = [
        "runtime/bsw/comm/CanIf/src/CanIf.c",
        "runtime/bsw/comm/CanSM/src/CanSM.c",
        "runtime/bsw/comm/LSduR/src/LSduR.c",
        "runtime/bsw/comm/PduR/src/PduR.c",
        "runtime/bsw/comm/Com/src/Com.c",
        "runtime/bsw/comm/ComM/src/ComM.c",
        "runtime/bsw/sys/BswM/src/BswM.c",
        "runtime/bsw/diag/Det/src/Det.c",
    ]
    .iter()
    .map(|rel| format!("  \"{}\"", cmake_escape(&root.join(rel))))
    .collect::<Vec<_>>()
    .join("\n");

    let extra_can_compile_sources = ["runtime/bsw/comm/CanTp/src/CanTp.c"]
        .iter()
        .map(|rel| format!("  \"{}\"", cmake_escape(&root.join(rel))))
        .collect::<Vec<_>>()
        .join("\n");

    let cortex_m_inc = root.join("runtime/ports/cortex-m/include");
    fs::write(
        work.join("CMakeLists.txt"),
        format!(
            r#"cmake_minimum_required(VERSION 3.20)
project(autra_r47_external_can_mcal_e2e LANGUAGES C)

set(AUTRA_EXTERNAL_SDK_DIR "{sdk_dir}")
set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS "{sdk_inc}")
set(AUTRA_BSW_INCLUDE_DIRS "{bsw_inc}")
set(AUTRA_EXTERNAL_CANTRCV ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_COMSTACK_CFG ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_OS ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)
set(AUTRA_GENDATA_WERROR ON CACHE BOOL "" FORCE)

include("{gendata_cmake}")
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(autra_gendata PRIVATE -Wundef)
endif()

add_library(autra_can_bsw STATIC
{bsw_sources}
)
target_link_libraries(autra_can_bsw PUBLIC autra_gendata_headers)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(autra_can_bsw PRIVATE -std=c99 -Wall -Wextra -Werror -Wundef)
endif()

add_library(autra_can_extras OBJECT
{extra_can_compile_sources}
)
target_link_libraries(autra_can_extras PRIVATE autra_gendata_headers)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(autra_can_extras PRIVATE -std=c99 -Wall -Wextra -Werror -Wundef)
endif()

add_executable(r47_can_e2e
  "{sdk_inc}/CanTrcv.c"
  "{app_dir}/mock_can.c"
  "{app_dir}/cortex_m_seam_check.c"
  "{app_dir}/main.c"
)
target_include_directories(r47_can_e2e PRIVATE "{cortex_m_inc}")
target_link_libraries(r47_can_e2e PRIVATE autra_gendata autra_can_bsw)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(r47_can_e2e PRIVATE -std=c99 -Wall -Wextra -Werror -Wundef)
endif()
"#,
            sdk_dir = cmake_escape(&sdk_dir),
            sdk_inc = cmake_escape(&sdk_inc),
            bsw_inc = cmake_escape(&bsw_inc),
            gendata_cmake = cmake_escape(&gendata_dir.join("autra_gendata.cmake")),
            app_dir = cmake_escape(&app_dir),
            cortex_m_inc = cmake_escape(&cortex_m_inc),
        ),
    )
    .unwrap();

    let build_dir = work.join("build-r47");
    let run_cmake = |args: &[&str], expect_ok: bool, label: &str| {
        let out = tooling::run_public_command(
            Command::new(&cmake).args(args).current_dir(work),
            work,
            label,
            Duration::from_secs(60),
        );
        let log = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(out.status.success(), expect_ok, "{label}: {log}");
        log
    };

    run_cmake(
        &["-S", ".", "-B", "build-r47", "-G", "Ninja"],
        true,
        "r47-e2e-configure",
    );
    run_cmake(
        &[
            "--build",
            "build-r47",
            "--target",
            "r47_can_e2e",
            "autra_can_extras",
        ],
        true,
        "r47-e2e-build",
    );

    let exe = build_dir.join(if cfg!(windows) {
        "r47_can_e2e.exe"
    } else {
        "r47_can_e2e"
    });
    let ran = tooling::run_public_command(
        &mut Command::new(&exe),
        work,
        "r47-e2e-run",
        Duration::from_secs(30),
    );
    let stdout = String::from_utf8_lossy(&ran.stdout);
    let stderr = String::from_utf8_lossy(&ran.stderr);
    assert!(
        ran.status.success(),
        "r47_can_e2e failed:\nstdout:\n{stdout}\nstderr:\n{stderr}"
    );
    assert!(
        stdout.contains("MOCK_R47_CAN_E2E_PASS tx_id=801 rx_val=0x11223344 pdu_len=4"),
        "unexpected r47_can_e2e stdout: {stdout}"
    );

    // 5. Mutual exclusion & negative matrix for R21-11 (4.7) vs R4.4 (4.4) vs default (4.10)!
    let check_r47 = |label: &str,
                     spec: MockR47HeaderSpec,
                     opt_in_minor: Option<&str>,
                     unit: &Path,
                     expect_ok: bool,
                     expected_diag: &str| {
        let neg_sdk = work.join(format!("neg-r47-{label}"));
        write_mock_r47_external_mcal_headers(&neg_sdk, spec);
        let mut cmd = tooling::c_compiler();
        cmd.arg("-std=c99")
            .arg("-fsyntax-only")
            .arg("-Wall")
            .arg("-Wextra")
            .arg("-Werror")
            .arg("-Wundef")
            .arg("-I")
            .arg(gendata_dir.join("generated/include"))
            .arg("-I")
            .arg(gendata_dir.join("generated/cantrcv/include"))
            .arg("-I")
            .arg(&neg_sdk)
            .arg("-I")
            .arg(&bsw_inc)
            .arg("-I")
            .arg(&cortex_m_inc);
        if let Some(minor) = opt_in_minor {
            cmd.arg(format!(
                "-DAUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION={minor}"
            ));
        }
        cmd.arg(unit);
        let out = tooling::run_public_command(&mut cmd, work, label, Duration::from_secs(30));
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.success(), expect_ok, "{label}: {stderr}");
        if !expect_ok {
            assert!(
                stderr.contains(expected_diag),
                "{label}: expected diagnostic '{expected_diag}', got:\n{stderr}"
            );
        }
    };

    let canif_c = root.join("runtime/bsw/comm/CanIf/src/CanIf.c");
    let canif_pbcfg_c = gendata_dir.join("generated/src/CanIf_PBcfg.c");
    let cantp_c = root.join("runtime/bsw/comm/CanTp/src/CanTp.c");
    let cortex_m_check = app_dir.join("cortex_m_seam_check.c");

    // 5a. Positive control under 7U + -Wundef.
    check_r47(
        "r47-pos-canif",
        MockR47HeaderSpec::default(),
        Some("7U"),
        &canif_c,
        true,
        "",
    );
    check_r47(
        "r47-pos-pbcfg",
        MockR47HeaderSpec::default(),
        Some("7U"),
        &canif_pbcfg_c,
        true,
        "",
    );
    check_r47(
        "r47-pos-cantp",
        MockR47HeaderSpec::default(),
        Some("7U"),
        &cantp_c,
        true,
        "",
    );
    check_r47(
        "r47-pos-cortexm",
        MockR47HeaderSpec::default(),
        Some("7U"),
        &cortex_m_check,
        true,
        "",
    );

    // 5b. Default (no opt-in) MUST REJECT 4.7!
    check_r47(
        "default-rejects-4-7-canif",
        MockR47HeaderSpec::default(),
        None,
        &canif_c,
        false,
        "AUTOSAR release",
    );
    check_r47(
        "default-rejects-4-7-pbcfg",
        MockR47HeaderSpec::default(),
        None,
        &canif_pbcfg_c,
        false,
        "AUTOSAR release",
    );
    check_r47(
        "default-rejects-4-7-cortexm",
        MockR47HeaderSpec::default(),
        None,
        &cortex_m_check,
        false,
        "AUTOSAR release",
    );

    // 5c. Strict mutual exclusion: opt-in 4U MUST REJECT 4.7!
    check_r47(
        "opt-in-4u-rejects-4-7-canif",
        MockR47HeaderSpec::default(),
        Some("4U"),
        &canif_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_r47(
        "opt-in-4u-rejects-4-7-pbcfg",
        MockR47HeaderSpec::default(),
        Some("4U"),
        &canif_pbcfg_c,
        false,
        "incompatible AUTOSAR release",
    );
    check_r47(
        "opt-in-4u-rejects-4-7-cortexm",
        MockR47HeaderSpec::default(),
        Some("4U"),
        &cortex_m_check,
        false,
        "incompatible AUTOSAR release",
    );

    // 5d. Strict mutual exclusion: opt-in 7U MUST REJECT 4.4, 4.6, 4.8, 5.7, and partial primary + 4.6 alias!
    for (tag, bad_spec) in [
        (
            "4-4",
            MockR47HeaderSpec {
                platform_minor: 4,
                std_minor: 4,
                comstack_minor: 4,
                can_minor: Some(4),
                os_minor: 4,
                ..MockR47HeaderSpec::default()
            },
        ),
        (
            "4-6",
            MockR47HeaderSpec {
                can_minor: Some(6),
                ..MockR47HeaderSpec::default()
            },
        ),
        (
            "4-8",
            MockR47HeaderSpec {
                std_minor: 8,
                ..MockR47HeaderSpec::default()
            },
        ),
        (
            "5-7-std",
            MockR47HeaderSpec {
                std_major: 5,
                ..MockR47HeaderSpec::default()
            },
        ),
        (
            "5-7-can",
            MockR47HeaderSpec {
                can_major: 5,
                ..MockR47HeaderSpec::default()
            },
        ),
        (
            "partial-std-4-6",
            MockR47HeaderSpec {
                std_minor: 6,
                std_primary_major_only: true,
                ..MockR47HeaderSpec::default()
            },
        ),
        (
            "partial-can-4-6",
            MockR47HeaderSpec {
                can_minor: Some(6),
                can_primary_major_only: true,
                ..MockR47HeaderSpec::default()
            },
        ),
        (
            "partial-comstack-4-6",
            MockR47HeaderSpec {
                comstack_minor: 6,
                comstack_primary_major_only: true,
                ..MockR47HeaderSpec::default()
            },
        ),
    ] {
        check_r47(
            &format!("opt-in-7u-rejects-{tag}-canif"),
            bad_spec,
            Some("7U"),
            &canif_c,
            false,
            "incompatible AUTOSAR release",
        );
    }
    check_r47(
        "opt-in-7u-rejects-4-4-cortexm",
        MockR47HeaderSpec {
            std_minor: 4,
            ..MockR47HeaderSpec::default()
        },
        Some("7U"),
        &cortex_m_check,
        false,
        "incompatible AUTOSAR release",
    );
    check_r47(
        "opt-in-7u-rejects-partial-std-4-6-cortexm",
        MockR47HeaderSpec {
            std_minor: 6,
            std_primary_major_only: true,
            ..MockR47HeaderSpec::default()
        },
        Some("7U"),
        &cortex_m_check,
        false,
        "incompatible AUTOSAR release",
    );
    check_r47(
        "opt-in-6u-rejects-4-7-canif",
        MockR47HeaderSpec::default(),
        Some("6U"),
        &canif_c,
        false,
        "AUTOSAR release",
    );
    check_r47(
        "opt-in-8u-rejects-4-7-pbcfg",
        MockR47HeaderSpec::default(),
        Some("8U"),
        &canif_pbcfg_c,
        false,
        "AUTOSAR release",
    );
}

#[test]
fn config_only_cortex_m_opt_in_os_header_compiles_links_schm_mode_switch_and_guards_invalid_combo()
{
    let root = repo_root();
    let scratch = Scratch::new();
    let work = &scratch.0;
    let cmake = tooling::cmake_executable();

    // 1. Export a Config-Only project with Dcm mode switching so SchM_Main.c includes Os.h and
    //    calls SuspendAllInterrupts() / ResumeAllInterrupts() inside SchM_Switch_Dcm_*.
    let plan = super::mainline::build(&super::nm::sources(1, 0, false, false)).unwrap();
    let gendata_dir = work.join("gendata");
    prepare_ecu_project_for_mode(
        &plan,
        tooling::native_target(),
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&gendata_dir)
    .unwrap();

    let schm_main_text = fs::read_to_string(gendata_dir.join("generated/src/SchM_Main.c")).unwrap();
    assert!(
        schm_main_text.contains("#include \"Os.h\""),
        "Config-Only SchM_Main.c with Dcm mode switching must include Os.h"
    );
    assert!(
        schm_main_text.contains("SchM_Switch_Dcm_DcmDiagnosticSessionControl"),
        "Config-Only SchM_Main.c must emit SchM_Switch_Dcm_DcmDiagnosticSessionControl"
    );
    assert!(
        schm_main_text.contains("SuspendAllInterrupts();")
            && schm_main_text.contains("ResumeAllInterrupts();"),
        "Config-Only SchM_Main.c must bracket mode switch state with SuspendAllInterrupts/ResumeAllInterrupts"
    );

    // 2. Stage pure Autra BSW headers with ZERO runtime/os/include/ files and ZERO MCAL/platform headers.
    let bsw_inc = work.join("autra-bsw-inc");
    stage_autra_bsw_headers_without_mcal_or_platform(&root, &bsw_inc);
    for removed in [
        "ComStack_Types.h",
        "ComStack_Version.h",
        "Os_Types.h",
        "Os_Version.h",
        "Os.h",
    ] {
        let p = bsw_inc.join(removed);
        if p.exists() {
            fs::remove_file(p).unwrap();
        }
    }
    for forbidden in ["Os.h", "Os_Types.h", "Os_Version.h", "Os_Cfg.h"] {
        assert!(
            !bsw_inc.join(forbidden).exists(),
            "BSW staging must not provide host OS header {forbidden}"
        );
    }

    // 3. Stage R21-11 (4.7) external MCAL headers with NO external Os.h or Os_cfg.h, so Os.h MUST
    //    come exclusively from runtime/ports/cortex-m/include/os-wrappers/Os.h via opt-in.
    let sdk_dir = work.join("mock-r47-baremetal-sdk");
    let sdk_inc = sdk_dir.join("include");
    write_mock_r47_external_mcal_headers(&sdk_inc, MockR47HeaderSpec::default());
    for removed in ["Os.h", "Os_cfg.h"] {
        let p = sdk_inc.join(removed);
        if p.exists() {
            fs::remove_file(p).unwrap();
        }
    }
    assert!(!sdk_inc.join("Os.h").exists());

    let app_dir = work.join("app");
    fs::create_dir_all(&app_dir).unwrap();
    fs::write(
        app_dir.join("main.c"),
        r#"#include <stdio.h>

#include "Os.h"
#include "Rte_Main.h"
#include "SchM_Dcm.h"
#include "Target_CortexM_Irq.h"
#include "Target_CortexM_Os.h"
#include "Target_CortexM_SchM.h"

#if !defined(OS_AR_RELEASE_MAJOR_VERSION) || (OS_AR_RELEASE_MAJOR_VERSION != 4U) || \
    !defined(OS_AR_RELEASE_MINOR_VERSION) || (OS_AR_RELEASE_MINOR_VERSION != 7U) || \
    !defined(OS_AR_RELEASE_REVISION_VERSION) || (OS_AR_RELEASE_REVISION_VERSION != 0U)
#error "Opt-in Cortex-M Os.h failed to publish exact R21-11 4.7.0 release macros"
#endif

static uint32 mock_primask = 0U;
static uint32 mock_basepri = 0U;
static uint32 mock_disable_irq_calls = 0U;
static uint32 mock_write_primask_calls = 0U;

uint32 TargetCortexM_ReadPrimask(void)
{
    return mock_primask;
}

void TargetCortexM_DisableIrq(void)
{
    mock_primask = 1U;
    mock_disable_irq_calls += 1U;
}

void TargetCortexM_WritePrimask(uint32 primask)
{
    mock_primask = primask;
    mock_write_primask_calls += 1U;
}

uint32 TargetCortexM_ReadBasepri(void)
{
    return mock_basepri;
}

void TargetCortexM_WriteBasepri(uint32 basepri)
{
    mock_basepri = basepri;
}

void TargetCortexM_QuiesceSysTickAndPendSv(void) {}
void TargetCortexM_WaitForInterrupt(void) {}

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_SEC_CODE void ShutdownHook(StatusType Error)
{
    (void)Error;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

int main(void)
{
    TargetCortexM_SchMInit();
    TargetCortexM_OsInit();
    SchM_Init(&Ecu_SchMConfig);
    SchM_Start();

    mock_disable_irq_calls = 0U;
    mock_write_primask_calls = 0U;

    const Std_ReturnType switch_rc = SchM_Switch_Dcm_DcmDiagnosticSessionControl(1U);
    if (switch_rc != E_OK)
    {
        fprintf(stderr, "SchM_Switch_Dcm_DcmDiagnosticSessionControl failed: %u\n", (unsigned)switch_rc);
        return 1;
    }
    if ((mock_disable_irq_calls == 0U) || (mock_write_primask_calls == 0U) ||
        (TargetCortexM_SchMGetDepth() != 0U) || (mock_primask != 0U))
    {
        fprintf(stderr,
                "Expected SuspendAllInterrupts/ResumeAllInterrupts lock cycle, got disable=%u write=%u depth=%u primask=%u\n",
                (unsigned)mock_disable_irq_calls,
                (unsigned)mock_write_primask_calls,
                (unsigned)TargetCortexM_SchMGetDepth(),
                (unsigned)mock_primask);
        return 2;
    }

    DisableAllInterrupts();
    if (mock_primask != 1U)
    {
        fprintf(stderr, "DisableAllInterrupts did not mask PRIMASK\n");
        return 3;
    }
    EnableAllInterrupts();
    if (mock_primask != 0U)
    {
        fprintf(stderr, "EnableAllInterrupts did not restore PRIMASK\n");
        return 4;
    }

    SuspendOSInterrupts();
    if ((TargetCortexM_OsGetCat2SuspendDepth() != 1U) || (mock_basepri == 0U))
    {
        fprintf(stderr, "SuspendOSInterrupts did not raise BASEPRI\n");
        return 5;
    }
    ResumeOSInterrupts();
    if ((TargetCortexM_OsGetCat2SuspendDepth() != 0U) || (mock_basepri != 0U))
    {
        fprintf(stderr, "ResumeOSInterrupts did not restore BASEPRI\n");
        return 6;
    }

    printf("CORTEXM_OS_HEADER_E2E_PASS major=%u minor=%u disable_irq=%u\n",
           (unsigned)OS_AR_RELEASE_MAJOR_VERSION,
           (unsigned)OS_AR_RELEASE_MINOR_VERSION,
           (unsigned)mock_disable_irq_calls);
    return 0;
}
"#,
    )
    .unwrap();

    let cmake_escape = |p: &Path| p.display().to_string().replace('\\', "/");
    let cortex_m_cmake = root.join("runtime/ports/cortex-m/autra_target_cortex_m.cmake");
    fs::write(
        work.join("CMakeLists.txt"),
        format!(
            r#"cmake_minimum_required(VERSION 3.20)
project(autra_cortexm_os_header_e2e LANGUAGES C)

set(AUTRA_EXTERNAL_SDK_DIR "{sdk_dir}")
set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS "{sdk_inc}")
set(AUTRA_BSW_INCLUDE_DIRS "{bsw_inc}")
set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_COMSTACK_CFG ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_OS ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)
set(AUTRA_GENDATA_WERROR ON CACHE BOOL "" FORCE)

set(AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS ON CACHE BOOL "" FORCE)
set(AUTRA_CORTEXM_PROVIDE_OS_HEADER ON CACHE BOOL "" FORCE)
set(AUTRA_CORTEXM_EXTERNAL_INCLUDE_DIRS
  "{sdk_inc}"
  "{bsw_inc}"
  "{gendata_inc}"
)

include("{gendata_cmake}")
include("{cortex_m_cmake}")

target_compile_definitions(autra_target_cortex_m PRIVATE TARGET_CORTEXM_HOST_MOCK=STD_ON)
target_link_libraries(autra_gendata PUBLIC autra_target_cortex_m_os_header)
target_link_libraries(autra_gendata_headers INTERFACE autra_target_cortex_m_os_header)

if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(autra_gendata PRIVATE -Wundef)
  target_compile_options(autra_target_cortex_m PRIVATE -Wundef)
endif()

add_executable(cortex_m_os_header_e2e
  "{gendata_schm_main}"
  "{app_dir}/main.c"
)
target_link_libraries(cortex_m_os_header_e2e PRIVATE
  autra_gendata_headers
  autra_target_cortex_m
)
target_compile_definitions(cortex_m_os_header_e2e PRIVATE TARGET_CORTEXM_HOST_MOCK=STD_ON)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(cortex_m_os_header_e2e PRIVATE -std=c99 -Wall -Wextra -Werror -Wundef)
endif()
"#,
            sdk_dir = cmake_escape(&sdk_dir),
            sdk_inc = cmake_escape(&sdk_inc),
            bsw_inc = cmake_escape(&bsw_inc),
            gendata_inc = cmake_escape(&gendata_dir.join("generated/include")),
            gendata_cmake = cmake_escape(&gendata_dir.join("autra_gendata.cmake")),
            cortex_m_cmake = cmake_escape(&cortex_m_cmake),
            gendata_schm_main = cmake_escape(&gendata_dir.join("generated/src/SchM_Main.c")),
            app_dir = cmake_escape(&app_dir),
        ),
    )
    .unwrap();

    let run_cmake = |dir: &Path, args: &[&str], expect_ok: bool, label: &str| {
        let out = tooling::run_public_command(
            Command::new(&cmake).args(args).current_dir(dir),
            dir,
            label,
            Duration::from_secs(60),
        );
        let log = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(out.status.success(), expect_ok, "{label}: {log}");
        log
    };

    run_cmake(
        work,
        &["-S", ".", "-B", "build-pos", "-G", "Ninja"],
        true,
        "cortexm-os-header-configure",
    );
    run_cmake(
        work,
        &[
            "--build",
            "build-pos",
            "--target",
            "autra_gendata",
            "cortex_m_os_header_e2e",
        ],
        true,
        "cortexm-os-header-build",
    );

    let exe = work.join("build-pos").join(if cfg!(windows) {
        "cortex_m_os_header_e2e.exe"
    } else {
        "cortex_m_os_header_e2e"
    });
    let ran = tooling::run_public_command(
        &mut Command::new(&exe),
        work,
        "cortexm-os-header-run",
        Duration::from_secs(30),
    );
    let stdout = String::from_utf8_lossy(&ran.stdout);
    let stderr = String::from_utf8_lossy(&ran.stderr);
    assert!(
        ran.status.success(),
        "cortex_m_os_header_e2e failed:\nstdout:\n{stdout}\nstderr:\n{stderr}"
    );
    assert!(
        stdout.contains("CORTEXM_OS_HEADER_E2E_PASS major=4 minor=7"),
        "unexpected cortex_m_os_header_e2e stdout: {stdout}"
    );

    // 4. Verify OS_AR_RELEASE_MINOR_VERSION under default (10U) and opt-in 4U with -Wundef.
    let cortex_m_inc = root.join("runtime/ports/cortex-m/include");
    let cortex_m_os_inc = root.join("runtime/ports/cortex-m/include/os-wrappers");
    for (label, use_r24_std, std_minor, opt_in, expected_os_minor) in [
        ("default-4-10", true, 10u32, None, 10u32),
        ("opt-in-4-4", false, 4u32, Some("4U"), 4u32),
    ] {
        let ver_sdk = work.join(format!("ver-sdk-{label}"));
        if use_r24_std {
            fs::create_dir_all(&ver_sdk).unwrap();
            for name in ["Platform_Types.h", "Autra_Compiler.h", "Std_Types.h"] {
                fs::copy(
                    root.join("runtime/common/include").join(name),
                    ver_sdk.join(name),
                )
                .unwrap();
            }
        } else {
            write_mock_r47_external_mcal_headers(
                &ver_sdk,
                MockR47HeaderSpec {
                    std_minor,
                    ..MockR47HeaderSpec::default()
                },
            );
            let _ = fs::remove_file(ver_sdk.join("Os.h"));
            let _ = fs::remove_file(ver_sdk.join("Os_cfg.h"));
        }
        let probe_c = work.join(format!("probe-{label}.c"));
        fs::write(
            &probe_c,
            format!(
                r#"#include "Os.h"
#if !defined(OS_AR_RELEASE_MAJOR_VERSION) || (OS_AR_RELEASE_MAJOR_VERSION != 4U) || \
    !defined(OS_AR_RELEASE_MINOR_VERSION) || (OS_AR_RELEASE_MINOR_VERSION != {expected_os_minor}U) || \
    !defined(OS_AR_RELEASE_REVISION_VERSION) || (OS_AR_RELEASE_REVISION_VERSION != 0U)
#error "Unexpected OS_AR_RELEASE_*_VERSION macro"
#endif
typedef int autra_os_ver_probe_ok;
"#
            ),
        )
        .unwrap();
        let mut cmd = tooling::c_compiler();
        cmd.arg("-std=c99")
            .arg("-fsyntax-only")
            .arg("-Wall")
            .arg("-Wextra")
            .arg("-Werror")
            .arg("-Wundef")
            .arg("-I")
            .arg(&cortex_m_os_inc)
            .arg("-I")
            .arg(&cortex_m_inc)
            .arg("-I")
            .arg(&ver_sdk)
            .arg("-I")
            .arg(&bsw_inc)
            .arg("-I")
            .arg(gendata_dir.join("generated/include"));
        if let Some(minor) = opt_in {
            cmd.arg(format!(
                "-DAUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION={minor}"
            ));
        }
        cmd.arg(&probe_c);
        let out = tooling::run_public_command(&mut cmd, work, label, Duration::from_secs(30));
        assert!(
            out.status.success(),
            "{label} failed:\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    // 5. Verify negative CMake guard: AUTRA_CORTEXM_PROVIDE_OS_HEADER=ON +
    //    AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS=OFF must fail configure with FATAL_ERROR.
    let neg_dir = work.join("neg-guard");
    fs::create_dir_all(&neg_dir).unwrap();
    fs::write(
        neg_dir.join("CMakeLists.txt"),
        format!(
            r#"cmake_minimum_required(VERSION 3.20)
project(autra_cortexm_os_header_neg LANGUAGES C)
set(AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS OFF CACHE BOOL "" FORCE)
set(AUTRA_CORTEXM_PROVIDE_OS_HEADER ON CACHE BOOL "" FORCE)
include("{cortex_m_cmake}")
"#,
            cortex_m_cmake = cmake_escape(&cortex_m_cmake),
        ),
    )
    .unwrap();
    let neg_log = run_cmake(
        &neg_dir,
        &["-S", ".", "-B", "build", "-G", "Ninja"],
        false,
        "cortexm-os-header-neg-guard",
    );
    let normalized_neg_log = neg_log.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        normalized_neg_log.contains(
            "AUTRA_CORTEXM_PROVIDE_OS_HEADER=ON requires AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS=ON"
        ),
        "expected FATAL_ERROR guard message, got:\n{neg_log}"
    );

    // 6. Verify default OFF isolation: autra_target_cortex_m_os_header is not created and
    //    include/os-wrappers is not added to autra_target_cortex_m's include path.
    let off_dir = work.join("default-off");
    fs::create_dir_all(&off_dir).unwrap();
    fs::write(
        off_dir.join("CMakeLists.txt"),
        format!(
            r#"cmake_minimum_required(VERSION 3.20)
project(autra_cortexm_os_header_default_off LANGUAGES C)
set(AUTRA_CORTEXM_EXTERNAL_INCLUDE_DIRS
  "{sdk_inc}"
  "{bsw_inc}"
  "{gendata_inc}"
)
set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)
include("{cortex_m_cmake}")
if(TARGET autra_target_cortex_m_os_header)
  message(FATAL_ERROR "autra_target_cortex_m_os_header must not exist when AUTRA_CORTEXM_PROVIDE_OS_HEADER=OFF")
endif()
get_target_property(_inc autra_target_cortex_m INTERFACE_INCLUDE_DIRECTORIES)
if(_inc MATCHES "os-wrappers")
  message(FATAL_ERROR "os-wrappers must not leak into INTERFACE_INCLUDE_DIRECTORIES by default: ${{_inc}}")
endif()
"#,
            sdk_inc = cmake_escape(&sdk_inc),
            bsw_inc = cmake_escape(&bsw_inc),
            gendata_inc = cmake_escape(&gendata_dir.join("generated/include")),
            cortex_m_cmake = cmake_escape(&cortex_m_cmake),
        ),
    )
    .unwrap();
    run_cmake(
        &off_dir,
        &["-S", ".", "-B", "build", "-G", "Ninja"],
        true,
        "cortexm-os-header-default-off",
    );
}

#[test]
fn oseknm_config_only_compiles_with_external_r44_and_r21_11_can_mcal() {
    let root = repo_root();
    let scratch = Scratch::new();
    let cmake = tooling::cmake_executable();
    let cmake_escape = |path: &Path| path.to_string_lossy().replace('\\', "/");
    let run_cmake = |dir: &Path, args: &[&str], label: &str| {
        let mut cmd = std::process::Command::new(&cmake);
        cmd.args(args);
        let out = tooling::run_public_command(&mut cmd, dir, label, Duration::from_secs(120));
        assert!(
            out.status.success(),
            "{label} failed:\nstdout:\n{}\nstderr:\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
    };

    let sources =
        crate::support::nm::osek_nm_sources(&crate::support::nm::OsekNmFixtureSpec::default());
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let gendata_dir = scratch.0.join("oseknm-gendata");
    prepare_ecu_project_for_mode(
        &plan,
        tooling::native_target(),
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&gendata_dir)
    .unwrap();

    // Verify Config-Only generated OsekNm_PBcfg.c and CanIf_PBcfg.c Bus-Off fan-out exist.
    let canif_pbcfg = fs::read_to_string(gendata_dir.join("generated/src/CanIf_PBcfg.c")).unwrap();
    assert!(
        canif_pbcfg.contains("CanIf_ConfigControllerBusOff")
            && canif_pbcfg.contains("CanSM_ControllerBusOff(controller)")
            && canif_pbcfg.contains("OsekNm_BusOff("),
        "{canif_pbcfg}"
    );
    assert!(gendata_dir.join("generated/src/OsekNm_PBcfg.c").is_file());
    assert!(
        gendata_dir
            .join("generated/include/OsekNm_Api_Cfg.h")
            .is_file()
    );

    let bsw_sources = [
        "runtime/bsw/comm/CanIf/src/CanIf.c",
        "runtime/bsw/comm/CanSM/src/CanSM.c",
        "runtime/bsw/comm/LSduR/src/LSduR.c",
        "runtime/bsw/comm/Nm/src/Nm.c",
        "runtime/bsw/comm/OsekNm/src/OsekNm.c",
    ]
    .iter()
    .map(|rel| format!("  \"{}\"", cmake_escape(&root.join(rel))))
    .collect::<Vec<_>>()
    .join("\n");

    for minor in ["4", "7"] {
        let work = scratch.0.join(format!("ext-mcal-4_{minor}"));
        let bsw_inc = work.join("bsw-inc");
        stage_autra_bsw_headers_without_mcal_or_platform(&root, &bsw_inc);
        let sdk_dir = work.join("ext-sdk");
        let sdk_inc = sdk_dir.join("include");
        fs::create_dir_all(&sdk_inc).unwrap();
        let extra_flags = if minor == "4" {
            write_mock_r44_external_mcal_headers(&sdk_inc, MockR44HeaderSpec::default());
            ""
        } else {
            for removed in [
                "ComStack_Types.h",
                "ComStack_Version.h",
                "Os_Types.h",
                "Os_Version.h",
            ] {
                let p = bsw_inc.join(removed);
                if p.exists() {
                    fs::remove_file(p).unwrap();
                }
            }
            write_mock_r47_external_mcal_headers(&sdk_inc, MockR47HeaderSpec::default());
            "set(AUTRA_EXTERNAL_COMSTACK_CFG ON CACHE BOOL \"\" FORCE)\nset(AUTRA_EXTERNAL_OS ON CACHE BOOL \"\" FORCE)\n"
        };
        fs::write(
            work.join("CMakeLists.txt"),
            format!(
                r#"cmake_minimum_required(VERSION 3.20)
project(autra_oseknm_ext_mcal_4_{minor} LANGUAGES C)

set(AUTRA_EXTERNAL_SDK_DIR "{sdk_dir}")
set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS "{sdk_inc}")
set(AUTRA_BSW_INCLUDE_DIRS "{bsw_inc}")
set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL "" FORCE)
{extra_flags}set(AUTRA_EXTERNAL_MCAL_AR_MINOR "{minor}" CACHE STRING "" FORCE)
set(AUTRA_GENDATA_WERROR ON CACHE BOOL "" FORCE)

include("{gendata_cmake}")
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(autra_gendata PRIVATE -std=c99 -Wall -Wextra -Werror -Wundef)
endif()

add_library(autra_oseknm_bsw OBJECT
{bsw_sources}
)
target_link_libraries(autra_oseknm_bsw PRIVATE autra_gendata_headers)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
  target_compile_options(autra_oseknm_bsw PRIVATE -std=c99 -Wall -Wextra -Werror -Wundef)
endif()
"#,
                sdk_dir = cmake_escape(&sdk_dir),
                sdk_inc = cmake_escape(&sdk_inc),
                bsw_inc = cmake_escape(&bsw_inc),
                gendata_cmake = cmake_escape(&gendata_dir.join("autra_gendata.cmake")),
            ),
        )
        .unwrap();
        run_cmake(
            &work,
            &["-S", ".", "-B", "build", "-G", "Ninja"],
            &format!("oseknm-config-only-r4{minor}-configure"),
        );
        run_cmake(
            &work,
            &[
                "--build",
                "build",
                "--target",
                "autra_gendata",
                "autra_oseknm_bsw",
            ],
            &format!("oseknm-config-only-r4{minor}-build"),
        );
    }
}

fn strict_config_sources(
    plan: &autosar_config_core::integration::ValidatedIntegrationPlan,
    files: &[&str],
) -> Vec<String> {
    let scratch = Scratch::new();
    let pkg = scratch.0.join("cfg");
    prepare_ecu_project_for_mode(
        plan,
        tooling::native_target(),
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&pkg)
    .unwrap();
    let mut cc = tooling::c_compiler();
    cc.args([
        "-std=c99",
        "-pedantic",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-fsyntax-only",
    ]);
    for sub in ["include", "mcal/include", "platform/include", "os/include"] {
        cc.arg("-I").arg(pkg.join("generated").join(sub));
    }
    for dir in pure_bsw_include_dirs(&repo_root(), &scratch.0.join("external-os")) {
        cc.arg("-I").arg(dir);
    }
    let sources = files
        .iter()
        .map(|file| {
            let path = pkg.join("generated/src").join(file);
            cc.arg(&path);
            fs::read_to_string(path).unwrap()
        })
        .collect();
    let output =
        tooling::run_public_command(&mut cc, &scratch.0, "strict", Duration::from_secs(60));
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    sources
}

#[test]
fn config_only_queued_and_group_fanout_compile() {
    use super::mainline::{build, named, queued_component_sources, xml_edit};
    for mut sources in [
        queued_component_sources(false),
        crate::support::com_phase_two::grouped_receiver_sources(false),
    ] {
        for (file, tag, name) in [
            ("ingress.arxml", "R-PORT-PROTOTYPE", "RxValue"),
            ("ingress.arxml", "VARIABLE-ACCESS", "RRxValue"),
        ] {
            xml_edit(
                &mut sources,
                file,
                |n| named(n, tag, name),
                |xml| format!("{xml}{}", xml.replace("RxValue", "RxCopy")),
            );
        }
        xml_edit(
            &mut sources,
            "extract.arxml",
            |n| {
                matches!(
                    n.tag_name().name(),
                    "SENDER-RECEIVER-TO-SIGNAL-MAPPING" | "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"
                ) && n
                    .descendants()
                    .any(|c| c.text() == Some("/Application/Ingress/RxValue"))
            },
            |xml| {
                format!(
                    "{xml}{}",
                    xml.replace("/Ingress/RxValue", "/Ingress/RxCopy")
                )
            },
        );
        let plan = build(&sources).unwrap();
        let rte = strict_config_sources(&plan, &["Rte.c"]);
        assert!(rte[0].contains("RxCopy"));
    }
}

#[test]
fn config_only_receive_only_routing_compiles() {
    use super::mainline::{build, sources_without_application_did};
    use autosar_config_core::integration::InputSource;
    let mut sources = sources_without_application_did(false);
    for source in &mut sources {
        let mut text = std::str::from_utf8(source.bytes()).unwrap().to_owned();
        let doc = roxmltree::Document::parse(&text).unwrap();
        let mut ranges = Vec::new();
        for n in doc.descendants().filter(|n| n.is_element()) {
            if ranges
                .last()
                .is_some_and(|r: &std::ops::Range<usize>| r.contains(&n.range().start))
            {
                continue;
            }
            if n.children().any(|c| {
                c.has_tag_name("SHORT-NAME")
                    && c.text()
                        .is_some_and(|t| t.starts_with("TxValue") || t == "PTxValue")
            }) || (n.has_tag_name("SENDER-RECEIVER-TO-SIGNAL-MAPPING")
                && n.descendants()
                    .any(|c| c.text() == Some("/Application/Ingress/TxValue")))
            {
                ranges.push(n.range());
            }
        }
        for range in ranges.into_iter().rev() {
            text.replace_range(range, "");
        }
        *source = InputSource::new(source.logical_path(), text.into_bytes()).unwrap();
    }
    let plan = build(&sources).unwrap();
    let files = strict_config_sources(&plan, &["CanIf_PBcfg.c", "LSduR_PBcfg.c", "PduR_PBcfg.c"]);
    for (source, name) in files.iter().zip(["can_tx", "ls_tx", "pd_tx"]) {
        assert!(!source.contains(&format!("{name}[]")));
    }
}
