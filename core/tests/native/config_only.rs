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
    ];

    let clang = which_tool("clang");
    let cmake = tooling::cmake_executable();
    let has_uv = which_tool("uv").is_some();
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
        let configured = tooling::run_public_command(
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
        build_cmd.arg("--build").arg(&build);
        let built = tooling::run_public_command(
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
            for h in manifest["headers"].as_array().unwrap() {
                let rel = h.as_str().unwrap();
                if rel.ends_with("_MemMap.h") {
                    continue;
                }
                let file_name = rel.rsplit('/').next().unwrap();
                let header_check = scratch.0.join(format!("hdr-{name}-{file_name}.c"));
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
                    .arg(pkg.join("generated/include"));
                for inc in &bsw_includes {
                    syntax.arg("-I").arg(inc);
                }
                syntax.arg(&header_check);
                let checked = tooling::run_public_command(
                    &mut syntax,
                    &scratch.0,
                    &format!("clang-hdr-{name}-{file_name}"),
                    Duration::from_secs(30),
                );
                assert!(
                    checked.status.success(),
                    "{name} header {file_name} syntax check failed:\n{}",
                    String::from_utf8_lossy(&checked.stderr),
                );
            }
        }

        // 3. Run clang-tidy (pinned via uv) on every config-only C translation unit with the
        //    project's `.clang-tidy` config and generated-code scope (`CLANG_TIDY_RUNTIME_ONLY`
        //    excludes `readability-identifier-naming` on generated AUTOSAR symbols) -> 0 diagnostics.
        if has_uv {
            let manifest: serde_json::Value =
                serde_json::from_slice(&fs::read(pkg.join(GENDATA_MANIFEST_PATH)).unwrap())
                    .unwrap();
            let sources: Vec<PathBuf> = manifest["sources"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| pkg.join(v.as_str().unwrap()))
                .collect();
            let mut tidy = Command::new("uv");
            tidy.current_dir(&root)
                .args(["run", "--locked", "clang-tidy"])
                .arg(format!("-p={}", build.display()))
                .arg(format!(
                    "--config-file={}",
                    root.join(".clang-tidy").display()
                ))
                .arg("--checks=-readability-identifier-naming")
                .arg("--quiet")
                .arg("--warnings-as-errors=*");
            for src in &sources {
                tidy.arg(src);
            }
            let tidied = tooling::run_public_command(
                &mut tidy,
                &scratch.0,
                &format!("clang-tidy-{name}"),
                Duration::from_secs(240),
            );
            assert!(
                tidied.status.success(),
                "{name} clang-tidy reported diagnostics:\nstdout:\n{}\nstderr:\n{}",
                String::from_utf8_lossy(&tidied.stdout),
                String::from_utf8_lossy(&tidied.stderr),
            );
        }

        // 4. Run Cppcheck MISRA via project's autosar_tooling.c_check on config-only compile_commands.json -> 0 diagnostics.
        if has_uv && has_cppcheck {
            let script = format!(
                "from pathlib import Path; from autosar_tooling.c_check import analyze_project; \
                 findings = analyze_project(Path({:?}), jobs=2, compile_commands=Path({:?})); \
                 assert not findings, f'MISRA findings: {{findings}}'; \
                 print(f'MISRA OK: 0 findings for {name}')",
                pkg.display().to_string(),
                build.join("compile_commands.json").display().to_string(),
            );
            let mut misra = Command::new("uv");
            misra
                .current_dir(&root)
                .args(["run", "--locked", "python", "-c", &script]);
            let checked = tooling::run_public_command(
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
