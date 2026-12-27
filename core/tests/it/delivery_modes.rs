//! Dual delivery mode (`standalone-virtual-ecu` vs `config-only`) contracts,
//! zero host-glue leakage, bidirectional switching ownership, and manifest defaults.
use super::*;
use crate::support::generated_packages::{prepare, standard_named};
use autosar_config_core::Workspace;
use autosar_config_core::arxml::{DeliveryMode, ProjectDeliveryDefaults};
use autosar_config_core::integration::{GENDATA_MANIFEST_PATH, INTEGRATION_PATH};
use autosar_config_core::prepared::{
    PreflightStatus, prepare_ecu_project_for_mode, prepare_ecu_project_for_workspace_mode,
};
use autosar_config_core::target::BuildTarget;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

const FORBIDDEN_HOST_HEADERS: &[&str] = &[
    "Ecu_Host",
    "Ecu_Config.h",
    "Ecu_Target",
    "Ecu_ProfileConfig.h",
    "Ecu_Execution.h",
    "Ecu_ComRejection.h",
    "Fls_Host",
    "Can_HostLock.h",
    "FreeRTOS",
    "ecu_host_batch",
    "Det_Externals.h",
];

const FORBIDDEN_CONFIG_ONLY_PATHS: &[&str] = &[
    "kernel",
    "integration",
    "bsw",
    "mcal",
    "os",
    "common",
    "app",
    "target.json",
    ".clangd",
    "LICENSE",
    "NOTICE",
    "meta/verification-inputs.json",
    "generated/src/Ecu_Config.c",
    "generated/src/Ecu_RuntimeConfig.c",
    "generated/src/Ecu_Execution.c",
    "generated/src/Det_Callouts.c",
    "generated/include/Det_Externals.h",
    "generated/src/Os_Arti.c",
    "generated/include/Ecu_Config.h",
    "generated/include/Ecu_Execution.h",
    "generated/include/Ecu_TargetConfig.h",
    "generated/include/Ecu_ProfileConfig.h",
    "generated/include/Ecu_HostBridge_MemMap.h",
    "generated/include/Ecu_HostBusSM_MemMap.h",
    "generated/include/Ecu_HostFramePolicy.h",
    "generated/include/Ecu_HostNetworkPolicy.h",
    "generated/descriptions/Host_Implementation.arxml",
];

fn assert_config_only_tree_is_pure(dir: &Path) {
    assert!(dir.join("CMakeLists.txt").is_file());
    assert!(dir.join("README.md").is_file());
    assert!(dir.join(GENDATA_MANIFEST_PATH).is_file());
    assert!(dir.join(INTEGRATION_PATH).is_file());
    assert!(dir.join("meta/contract.json").is_file());
    assert!(dir.join("generated/os/include/Os_Cfg.h").is_file());
    assert!(dir.join("generated/os/include/Os_Counter.h").is_file());
    assert!(dir.join("generated/os/include/Rte_Os.h").is_file());
    assert!(!dir.join("generated/include/Os_Cfg.h").exists());
    assert!(!dir.join("generated/include/Os_Counter.h").exists());
    assert!(!dir.join("generated/include/Rte_Os.h").exists());
    assert!(
        dir.join("generated/platform/include/ComStack_Cfg.h")
            .is_file()
    );
    assert!(!dir.join("generated/include/ComStack_Cfg.h").exists());
    assert!(dir.join("generated/include/Bsw_ProfileConfig.h").is_file());
    assert!(dir.join("generated/include/Com_PBcfg.h").is_file());
    assert!(dir.join("generated/src/Com_PBcfg.c").is_file());
    assert!(dir.join("generated/src/Rte.c").is_file());
    assert!(dir.join("generated/src/SchM_Main.c").is_file());
    assert!(dir.join("generated/descriptions/Os_Arti.arxml").is_file());
    assert!(dir.join("generated/mcal/include/Can_Cfg.h").is_file());
    assert!(!dir.join("generated/include/Can_Cfg.h").exists());
    let bsw_profile =
        fs::read_to_string(dir.join("generated/include/Bsw_ProfileConfig.h")).unwrap();
    for forbidden_macro in [
        "CAN_HOST_QUEUED_COMPLETION",
        "CAN_RX_POLLING",
        "CAN_TX_POLLING",
        "CAN_BUSOFF_POLLING",
        "CAN_CONTROLLER_ID",
        "CAN_TX_HOH",
        "Can_Cfg.h",
    ] {
        assert!(
            !bsw_profile.contains(forbidden_macro),
            "Bsw_ProfileConfig.h must not leak host/virtual-Can symbol {forbidden_macro}"
        );
    }

    for forbidden in FORBIDDEN_CONFIG_ONLY_PATHS {
        assert!(
            !dir.join(forbidden).exists(),
            "config-only output at {} must not contain {forbidden}",
            dir.display()
        );
    }

    let integration: serde_json::Value =
        serde_json::from_slice(&fs::read(dir.join(INTEGRATION_PATH)).unwrap()).unwrap();
    assert_eq!(integration["deliveryMode"], "config-only");
    assert_eq!(
        integration["originalBswSources"].as_object().unwrap().len(),
        0
    );

    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(dir.join(GENDATA_MANIFEST_PATH)).unwrap()).unwrap();
    assert_eq!(manifest["format"], "autosar-gendata-manifest-v1");
    assert_eq!(manifest["deliveryMode"], "config-only");
    let headers: Vec<&str> = manifest["headers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    let sources: Vec<&str> = manifest["sources"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    let mapping = "generated/include/Det_MemMap.h";
    assert!(!headers.contains(&mapping));
    assert_eq!(
        manifest["memmapHeaders"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|path| *path == mapping)
            .count(),
        1
    );
    let text = fs::read_to_string(dir.join(mapping)).unwrap();
    assert!(text.contains(".text.det.Ecu_DetRuntimeCallout"));
    assert!(!text.contains("@NOTIFICATIONS@"));
    assert!(!headers.is_empty());
    assert!(!sources.is_empty());
    assert_eq!(
        manifest["platformFallbackIncludeDirs"],
        serde_json::json!(["generated/platform/include"])
    );
    assert_eq!(
        manifest["platformFallbackHeaders"],
        serde_json::json!(["generated/platform/include/ComStack_Cfg.h"])
    );
    assert_eq!(
        manifest["osFallbackIncludeDirs"],
        serde_json::json!(["generated/os/include"])
    );
    let os_fallback_headers: Vec<&str> = manifest["osFallbackHeaders"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    for expected in [
        "generated/os/include/Os_Cfg.h",
        "generated/os/include/Os_Counter.h",
        "generated/os/include/Rte_Os.h",
    ] {
        assert!(
            os_fallback_headers.contains(&expected),
            "manifest osFallbackHeaders missing {expected}: {os_fallback_headers:?}"
        );
    }
    let seam_cmake = fs::read_to_string(dir.join("autra_gendata.cmake")).unwrap();
    for expected_default in [
        "option(AUTRA_EXTERNAL_CAN_MCAL ",
        "option(AUTRA_EXTERNAL_COMSTACK_CFG ",
        "option(AUTRA_EXTERNAL_OS ",
        "AUTRA_EXTERNAL_MCAL_AR_MINOR",
        "generated/platform/include",
        "generated/os/include",
    ] {
        assert!(
            seam_cmake.contains(expected_default),
            "autra_gendata.cmake missing {expected_default}"
        );
    }
    for rel in headers
        .iter()
        .chain(sources.iter())
        .chain(os_fallback_headers.iter())
    {
        assert!(dir.join(rel).is_file(), "manifest entry missing: {rel}");
    }

    // Every generated C/H file must have zero reverse includes to host simulation headers.
    let mut stack = vec![dir.join("generated")];
    while let Some(current) = stack.pop() {
        for entry in fs::read_dir(&current).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
                continue;
            };
            if ext != "c" && ext != "h" {
                continue;
            }
            let text = fs::read_to_string(&path).unwrap();
            for line in text.lines() {
                let trimmed = line.trim();
                if !trimmed.starts_with("#include") {
                    continue;
                }
                for forbidden in FORBIDDEN_HOST_HEADERS {
                    assert!(
                        !trimmed.contains(forbidden),
                        "{} contains forbidden host include: {trimmed}",
                        path.display()
                    );
                }
            }
        }
    }
}

#[test]
fn same_project_dual_mode_generation_and_bidirectional_switching_ownership() {
    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("Live"), "DualMode");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = BuildTarget::LinuxX64ControlledV1;

    // 1. Standalone vs Config-Only side-by-side on the exact same project.
    let standalone_dir = scratch.0.join("out-standalone");
    let config_only_dir = scratch.0.join("out-config-only");
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        true,
    )
    .unwrap()
    .generate(&standalone_dir)
    .unwrap();
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        true,
    )
    .unwrap()
    .generate(&config_only_dir)
    .unwrap();

    assert!(standalone_dir.join("kernel").is_dir());
    assert!(standalone_dir.join("integration").is_dir());
    assert!(standalone_dir.join("target.json").is_file());
    assert!(standalone_dir.join(".clangd").is_file());
    assert!(standalone_dir.join("meta/handoff.json").is_file());
    assert!(standalone_dir.join("inputs").is_dir());

    assert_config_only_tree_is_pure(&config_only_dir);
    let mapping = "generated/include/Det_MemMap.h";
    assert_eq!(
        fs::read(standalone_dir.join(mapping)).unwrap(),
        fs::read(config_only_dir.join(mapping)).unwrap(),
    );
    let target_manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(standalone_dir.join("target.json")).unwrap()).unwrap();
    assert_eq!(
        target_manifest["sources"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|path| *path == "generated/src/Det_Callouts.c")
            .count(),
        1
    );
    assert!(
        !standalone_dir
            .join("bsw/diag/Det/include/Det_MemMap.h")
            .exists()
    );
    assert!(
        !standalone_dir
            .join("bsw/diag/Det/include/Det_MemMap.h.in")
            .exists()
    );
    assert!(config_only_dir.join("meta/handoff.json").is_file());
    assert!(config_only_dir.join("inputs").is_dir());

    // 2. Bidirectional switching in the same output directory preserves user files and cleans stale layers.
    let shared_dir = scratch.0.join("shared-out");
    prepare(&workspace, false).generate(&shared_dir).unwrap();
    assert!(shared_dir.join("kernel").is_dir());
    assert!(shared_dir.join("common").is_dir());
    assert!(shared_dir.join(".clangd").is_file());
    assert!(shared_dir.join("target.json").is_file());

    // Plant user-owned files that must survive both transitions.
    fs::create_dir_all(shared_dir.join("app")).unwrap();
    fs::write(shared_dir.join("app/user_custom.c"), "/* user code */\n").unwrap();
    fs::create_dir_all(shared_dir.join(".git")).unwrap();
    fs::write(shared_dir.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    fs::create_dir_all(shared_dir.join(".vscode")).unwrap();
    fs::write(shared_dir.join(".vscode/settings.json"), "{}\n").unwrap();
    fs::create_dir_all(shared_dir.join("build")).unwrap();
    fs::write(shared_dir.join("build/cache.txt"), "keep\n").unwrap();

    // Switch standalone -> config-only in place.
    let preview = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .preview(&shared_dir)
    .unwrap();
    assert!(
        preview
            .files
            .iter()
            .any(|file| file.path == GENDATA_MANIFEST_PATH && file.owner.is_some()),
        "config-only preview must populate ownership metadata"
    );
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .stage_previewed(&shared_dir, &preview.revision)
    .unwrap()
    .commit()
    .unwrap();

    // All standalone-only layers must be cleaned up with zero residuals.
    for stale in [
        "kernel",
        "integration",
        "bsw",
        "mcal",
        "os",
        "common",
        "target.json",
        ".clangd",
        "LICENSE",
        "NOTICE",
        "meta/verification-inputs.json",
    ] {
        assert!(
            !shared_dir.join(stale).exists(),
            "stale standalone layer {stale} survived switch to config-only"
        );
    }
    assert!(shared_dir.join(GENDATA_MANIFEST_PATH).is_file());
    // User files preserved intact.
    assert_eq!(
        fs::read_to_string(shared_dir.join("app/user_custom.c")).unwrap(),
        "/* user code */\n"
    );
    assert_eq!(
        fs::read_to_string(shared_dir.join(".git/HEAD")).unwrap(),
        "ref: refs/heads/main\n"
    );
    assert_eq!(
        fs::read_to_string(shared_dir.join(".vscode/settings.json")).unwrap(),
        "{}\n"
    );
    assert_eq!(
        fs::read_to_string(shared_dir.join("build/cache.txt")).unwrap(),
        "keep\n"
    );

    // Switch back config-only -> standalone in place.
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&shared_dir)
    .unwrap();
    assert!(shared_dir.join("kernel").is_dir());
    assert!(shared_dir.join("integration").is_dir());
    assert!(shared_dir.join("common").is_dir());
    assert!(shared_dir.join(".clangd").is_file());
    assert!(shared_dir.join("target.json").is_file());
    assert!(!shared_dir.join(GENDATA_MANIFEST_PATH).exists());
    // User files still preserved.
    assert_eq!(
        fs::read_to_string(shared_dir.join("app/user_custom.c")).unwrap(),
        "/* user code */\n"
    );
    assert_eq!(
        fs::read_to_string(shared_dir.join(".git/HEAD")).unwrap(),
        "ref: refs/heads/main\n"
    );

    // 3. Unrelated non-empty directory is rejected in config-only mode too.
    let unrelated = scratch.0.join("unrelated");
    fs::create_dir_all(&unrelated).unwrap();
    fs::write(unrelated.join("README.txt"), "not autra\n").unwrap();
    assert!(
        prepare_ecu_project_for_workspace_mode(
            &workspace,
            &plan,
            target,
            DeliveryMode::ConfigOnly,
            false,
        )
        .unwrap()
        .generate(&unrelated)
        .is_err()
    );
}

#[test]
fn config_only_allows_uninitialized_application_and_reports_preflight_not_applicable() {
    let scratch = Scratch::new();
    let live = scratch.0.join("Uninit");
    let creation = Workspace::preview_project_creation(&live, "Uninit", "standard-ecu").unwrap();
    let workspace = Workspace::create_project_previewed(&creation).unwrap();
    let plan = workspace.saved_integration_plan().unwrap();
    let target = BuildTarget::LinuxX64ControlledV1;

    // Standalone still requires application initialization.
    let standalone_err = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    );
    assert!(standalone_err.is_err());

    // Config-only succeeds without local application initialization.
    let prepared = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap();
    assert_eq!(prepared.delivery_mode(), DeliveryMode::ConfigOnly);
    assert_eq!(prepared.preflight().status, PreflightStatus::NotRun);
    let out = scratch.0.join("out");
    prepared.generate(&out).unwrap();
    assert_config_only_tree_is_pure(&out);
}

#[test]
fn config_only_zero_host_dependencies_across_all_module_profiles() {
    let scratch = Scratch::new();
    let target = BuildTarget::LinuxX64ControlledV1;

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
            super::mainline::build(&super::dem::sources()).unwrap(),
        ),
        (
            "host-fim",
            super::mainline::build(&super::dem::with_fim(super::dem::sources())).unwrap(),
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
    ];

    for (name, plan) in profiles {
        let out = scratch.0.join(name);
        prepare_ecu_project_for_mode(&plan, target, DeliveryMode::ConfigOnly, false)
            .unwrap()
            .generate(&out)
            .unwrap();
        assert_config_only_tree_is_pure(&out);

        // Verify generated CMakeLists.txt and autra_gendata.cmake export the expected targets and seams.
        let cmake = fs::read_to_string(out.join("CMakeLists.txt")).unwrap();
        assert!(cmake.contains("autra_gendata_headers"), "{name}");
        assert!(cmake.contains("autra_gendata"), "{name}");
        assert!(cmake.contains("AUTRA_BSW_INCLUDE_DIRS"), "{name}");
        assert!(cmake.contains("AUTRA_EXTERNAL_SDK_DIR"), "{name}");
        assert!(cmake.contains("AUTRA_EXTERNAL_SDK_INCLUDE_DIRS"), "{name}");
        assert!(!cmake.contains("FreeRTOS"), "{name}");
        assert!(!cmake.contains("ecu_host_batch"), "{name}");

        let seam_cmake = fs::read_to_string(out.join("autra_gendata.cmake")).unwrap();
        assert!(seam_cmake.contains("AUTRA_EXTERNAL_SDK_DIR"), "{name}");
        assert!(
            seam_cmake.contains("AUTRA_EXTERNAL_SDK_INCLUDE_DIRS"),
            "{name}"
        );
        assert!(seam_cmake.contains("autra_gendata"), "{name}");
        assert!(!seam_cmake.contains("FreeRTOS"), "{name}");
        for entry in [&cmake, &seam_cmake] {
            assert!(
                entry.contains(r#"elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang""#),
                "{name}"
            );
            assert!(entry.contains("if(AUTRA_GENDATA_WERROR)"), "{name}");
            assert!(
                !entry.contains("else()\n    target_compile_options(autra_gendata"),
                "{name}"
            );
        }

        let manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(out.join(GENDATA_MANIFEST_PATH)).unwrap()).unwrap();
        let listed_sources: BTreeSet<&str> = manifest["sources"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        for src in listed_sources {
            assert!(cmake.contains(src), "{name}: CMakeLists.txt missing {src}");
        }
    }
}

#[test]
fn project_delivery_defaults_mode_is_backward_compatible() {
    let legacy: ProjectDeliveryDefaults =
        serde_json::from_str(r#"{"outputDir":"out","buildDir":"bld"}"#).unwrap();
    assert_eq!(legacy.mode, None);
    let serialized = serde_json::to_string(&legacy).unwrap();
    assert!(!serialized.contains("mode"), "{serialized}");

    let cfg: ProjectDeliveryDefaults = serde_json::from_str(r#"{"mode":"config-only"}"#).unwrap();
    assert_eq!(cfg.mode, Some(DeliveryMode::ConfigOnly));
    let standalone: ProjectDeliveryDefaults =
        serde_json::from_str(r#"{"mode":"standalone-virtual-ecu"}"#).unwrap();
    assert_eq!(standalone.mode, Some(DeliveryMode::StandaloneVirtualEcu));
}

/// Export StandardEcu and optionally OsekNm Config-Only deliveries for bare-metal
/// Cortex-M cross-compilation and static memory budget checks.
///
/// Writes to `AUTOSAR_BAREMETAL_GENDATA_DIR` when set (used by CI and local bare-metal
/// probe runs); otherwise writes to an isolated scratch directory.
#[test]
fn baremetal_config_only_export() {
    let scratch = Scratch::new();
    let output = std::env::var_os("AUTOSAR_BAREMETAL_GENDATA_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| scratch.0.join("baremetal-gendata"));
    assert!(
        !output.exists(),
        "Bare-metal GenData export directory must be new; refusing to overwrite {}",
        output.display()
    );
    let workspace = standard_named(&scratch.0.join("StandardEcu"), "BaremetalProbe");
    let plan = workspace.saved_integration_plan().unwrap();
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        BuildTarget::LinuxX64ControlledV1,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&output)
    .unwrap();
    assert_config_only_tree_is_pure(&output);
    assert!(output.join("autra_gendata.cmake").is_file());

    if let Some(path) = std::env::var_os("AUTOSAR_BAREMETAL_OSEKNM_DIR") {
        let output = std::path::PathBuf::from(path);
        assert!(
            !output.exists(),
            "refusing to overwrite {}",
            output.display()
        );
        let sources = crate::support::nm::osek_nm_sources(&Default::default());
        let plan = crate::support::mainline::build(&sources).unwrap();
        prepare_ecu_project_for_mode(
            &plan,
            BuildTarget::LinuxX64ControlledV1,
            DeliveryMode::ConfigOnly,
            false,
        )
        .unwrap()
        .generate(&output)
        .unwrap();
        assert_config_only_tree_is_pure(&output);
        assert!(output.join("generated/src/OsekNm_PBcfg.c").is_file());

        // ComM is private to the ECU lifecycle. Keep its complete mapped sections from
        // the same plan, without bringing the host lifecycle into the target image.
        let files = crate::support::mainline::prepared_pipeline_files(&plan);
        let (_, bytes) = files
            .iter()
            .find(|(path, _)| path == "generated/src/Ecu_RuntimeConfig.c")
            .unwrap();
        let ecu = std::str::from_utf8(bytes).unwrap();
        let mut sections = String::new();
        for (start, _) in ecu.match_indices("#define RTE_ComM_START_SEC_") {
            let section = &ecu[start..];
            let stop = section.find("#define RTE_ComM_STOP_SEC_").unwrap();
            let footer = "#include \"Rte_MemMap.h\"\n";
            let end = stop + section[stop..].find(footer).unwrap() + footer.len();
            sections.push_str(&section[..end]);
        }
        assert!(sections.contains("comm_config"));
        // Config-Only has no private ComM data section in its Rte_MemMap.h.
        let probe = output.join("generated/probe");
        fs::create_dir(&probe).unwrap();
        let (_, mapping) = files
            .iter()
            .find(|(path, _)| path == "generated/include/Rte_MemMap.h")
            .unwrap();
        fs::write(probe.join("Rte_MemMap.h"), mapping).unwrap();
        fs::write(probe.join("ComM_Probe.inc"), sections).unwrap();
    }
}

#[test]
fn exported_readme_and_rte_schm_memmap_hygiene_contracts() {
    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("Live"), "Hygiene");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = BuildTarget::LinuxX64ControlledV1;

    for (label, mode) in [
        ("standalone", DeliveryMode::StandaloneVirtualEcu),
        ("config-only", DeliveryMode::ConfigOnly),
    ] {
        let dir = scratch.0.join(format!("out-{label}"));
        prepare_ecu_project_for_workspace_mode(&workspace, &plan, target, mode, true)
            .unwrap()
            .generate(&dir)
            .unwrap();

        let readme = fs::read_to_string(dir.join("README.md")).unwrap();
        assert!(
            !readme.contains("COM_TX_REJECT"),
            "{label} README.md must not contain internal COM_TX_REJECT commentary"
        );
        if mode.is_config_only() {
            for forbidden in ["ecu_host_batch", "ecu_probe"] {
                assert!(
                    !readme.contains(forbidden),
                    "config-only README.md must not mention host testbench binary {forbidden}"
                );
            }
        }

        let mut header_dirs = vec![dir.join("generated/include")];
        if dir.join("common/include").is_dir() {
            header_dirs.push(dir.join("common/include"));
        }
        let mut checked_rte = 0usize;
        let mut checked_schm = 0usize;
        for include_dir in header_dirs {
            for entry in fs::read_dir(&include_dir).unwrap() {
                let path = entry.unwrap().path();
                let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if !name.ends_with(".h") {
                    continue;
                }
                if name.starts_with("Rte_") || name.starts_with("SchM_") {
                    let text = fs::read_to_string(&path).unwrap();
                    let guard_count = text
                        .matches("!defined(MEMMAP_AR_RELEASE_MAJOR_VERSION)")
                        .count();
                    assert!(
                        guard_count <= 1,
                        "{label}: {} emits duplicate MEMMAP_AR_RELEASE_MAJOR_VERSION checks ({guard_count})",
                        path.display()
                    );
                    if name.starts_with("Rte_") {
                        checked_rte += 1;
                    } else {
                        checked_schm += 1;
                    }
                }
            }
        }
        assert!(checked_rte > 0 && checked_schm > 0, "{label}");

        // Value-passed Rte_Write_* and void runnables must not claim borrowed pointer storage,
        // while pointer-taking Rte_Read_* retains accurate pointer-ownership documentation.
        let rte_header =
            fs::read_to_string(dir.join("generated/include/Rte_EchoApplication.h")).unwrap();
        let write_decl = rte_header
            .find("Rte_Write_EchoApplication_TxValue_Value(uint32 data);")
            .expect("Rte_Write scalar declaration");
        let write_doc_start = rte_header[..write_decl].rfind("/**").unwrap();
        let write_doc = &rte_header[write_doc_start..write_decl];
        assert!(
            write_doc.contains("Ownership: None.")
                && !write_doc.contains("pointer storage is borrowed"),
            "{label}: unexpected value-parameter ownership doc:\n{write_doc}"
        );

        let read_decl = rte_header
            .find("Rte_Read_EchoApplication_RxValue_Value(uint32 *data);")
            .expect("Rte_Read pointer declaration");
        let read_doc_start = rte_header[..read_decl].rfind("/**").unwrap();
        let read_doc = &rte_header[read_doc_start..read_decl];
        assert!(
            read_doc.contains("Ownership: pointer storage is borrowed"),
            "{label}: missing pointer-parameter ownership doc:\n{read_doc}"
        );
    }
}

fn sha256_tree(root: &Path) -> std::collections::BTreeMap<String, String> {
    use sha2::{Digest, Sha256};

    fn walk(dir: &Path, root: &Path, out: &mut std::collections::BTreeMap<String, String>) {
        for entry in fs::read_dir(dir).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            if path.is_dir() {
                walk(&path, root, out);
            } else {
                let rel = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                let bytes = fs::read(&path).unwrap();
                out.insert(rel, hex::encode(Sha256::digest(&bytes)));
            }
        }
    }

    let mut map = std::collections::BTreeMap::new();
    walk(root, root, &mut map);
    map
}

#[test]
fn standalone_config_only_standalone_removal_preview_round_trip_and_staleness() {
    use autosar_config_core::PreviewFileContentStatus;
    use autosar_config_core::generator::read_preview_file;

    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("Live"), "RoundTrip");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = BuildTarget::LinuxX64ControlledV1;
    let out = scratch.0.join("shared-roundtrip");

    // 1. Generate initial Standalone Virtual ECU and record baseline SHA-256 of managed files.
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&out)
    .unwrap();

    // Plant custom user callbacks in `app/` that must survive every transition untouched.
    let app_existing_rel = sha256_tree(&out)
        .into_keys()
        .find(|p| p.starts_with("app/") && p.ends_with(".c"))
        .expect("standalone delivery must seed app/*.c");
    let custom_callback_bytes = b"/* custom user callback preserved across modes */\n";
    let custom_helper_rel = "app/user_custom_callback.c";
    let custom_helper_bytes = b"/* extra user helper file */\n";
    fs::write(out.join(&app_existing_rel), custom_callback_bytes).unwrap();
    fs::write(out.join(custom_helper_rel), custom_helper_bytes).unwrap();

    let standalone_baseline_hashes = sha256_tree(&out);
    assert!(
        standalone_baseline_hashes.len() > 250,
        "expected full standalone tree (>250 files), got {}",
        standalone_baseline_hashes.len()
    );

    // 2. Preview Standalone -> Config-Only: verify Added / Modified / Removed / Preserved.
    let to_cfg_preview = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .preview(&out)
    .unwrap();

    let added: BTreeSet<&str> = to_cfg_preview
        .files
        .iter()
        .filter(|f| f.status == "new")
        .map(|f| f.path.as_str())
        .collect();
    let modified: BTreeSet<&str> = to_cfg_preview
        .files
        .iter()
        .filter(|f| f.status == "changed")
        .map(|f| f.path.as_str())
        .collect();
    let removed: BTreeSet<&str> = to_cfg_preview
        .files
        .iter()
        .filter(|f| f.status == "removed")
        .map(|f| f.path.as_str())
        .collect();
    let preserved: BTreeSet<&str> = to_cfg_preview
        .files
        .iter()
        .filter(|f| f.status == "preserved")
        .map(|f| f.path.as_str())
        .collect();
    let unchanged: BTreeSet<&str> = to_cfg_preview
        .files
        .iter()
        .filter(|f| f.status == "unchanged")
        .map(|f| f.path.as_str())
        .collect();

    assert!(
        removed.len() > 150,
        "expected >150 removed managed runtime files, got {}",
        removed.len()
    );
    for expected_removed in [
        "target.json",
        ".clangd",
        "LICENSE",
        "NOTICE",
        "meta/verification-inputs.json",
    ] {
        assert!(
            removed.contains(expected_removed),
            "expected {expected_removed} in removed preview list"
        );
    }
    assert!(removed.iter().any(|p| p.starts_with("bsw/")));
    assert!(removed.iter().any(|p| p.starts_with("os/")));
    assert!(removed.iter().any(|p| p.starts_with("kernel/")));
    assert!(removed.iter().any(|p| p.starts_with("integration/")));
    assert!(removed.iter().any(|p| p.starts_with("common/")));

    // Removed and preserved entries must NEVER eagerly read disk contents during inspect_prepared.
    for entry in to_cfg_preview
        .files
        .iter()
        .filter(|f| f.status == "removed" || f.status == "preserved")
    {
        assert!(
            entry.before.is_none() && entry.after.is_none(),
            "lazy entry {} must not eagerly populate before/after",
            entry.path
        );
        assert!(entry.owner.is_some(), "entry {} missing owner", entry.path);
    }

    // Preserved user-owned `app/` files must both be surfaced explicitly.
    assert!(preserved.contains(app_existing_rel.as_str()));
    assert!(preserved.contains(custom_helper_rel));
    assert!(added.contains("autra_gendata.cmake"));
    assert!(added.contains(GENDATA_MANIFEST_PATH));
    assert!(modified.contains("CMakeLists.txt"));
    assert!(modified.contains(INTEGRATION_PATH));

    // 3. Cancel no-op: dropping staged generation leaves output directory 100% untouched.
    let staged_cancel = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .stage_previewed(&out, &to_cfg_preview.revision)
    .unwrap();
    drop(staged_cancel);
    assert_eq!(sha256_tree(&out), standalone_baseline_hashes);

    // 4. On-demand lazy preview file reader: text, preserved, missing, binary, too-large, and traversal rejection.
    let target_read = read_preview_file(&out, "target.json").unwrap();
    assert_eq!(target_read.status, PreviewFileContentStatus::Text);
    assert!(
        target_read
            .content
            .as_deref()
            .unwrap()
            .contains("linux-x64")
    );

    let preserved_read = read_preview_file(&out, custom_helper_rel).unwrap();
    assert_eq!(preserved_read.status, PreviewFileContentStatus::Text);
    assert_eq!(
        preserved_read.content.as_deref(),
        Some("/* extra user helper file */\n")
    );

    let missing_read = read_preview_file(&out, "bsw/does_not_exist.c").unwrap();
    assert_eq!(missing_read.status, PreviewFileContentStatus::Missing);
    assert!(missing_read.content.is_none());

    // Traversal and out-of-layer paths must be refused.
    assert!(read_preview_file(&out, "../outside.c").is_err());
    assert!(read_preview_file(&out, ".git/HEAD").is_err());

    // 5. Mid-preview mutation of a removed file invalidates preview revision!
    let binary_probe = out.join("bsw/binary_probe.bin");
    fs::write(&binary_probe, [0x7fu8, b'E', b'L', b'F', 0x00, 0x01]).unwrap();
    let binary_read = read_preview_file(&out, "bsw/binary_probe.bin").unwrap();
    assert_eq!(binary_read.status, PreviewFileContentStatus::Binary);
    assert!(binary_read.content.is_none());

    let stale_err = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .stage_previewed(&out, &to_cfg_preview.revision)
    .err()
    .expect("mutating a managed layer after preview must fail staleness check");
    assert_eq!(
        serde_json::to_value(&stale_err).unwrap()["key"],
        "backend.generation.preview_stale"
    );

    // Also test oversized file (> 2 MiB) returns TooLarge without failing.
    let huge_probe = out.join("bsw/huge_probe.txt");
    fs::write(&huge_probe, vec![b'A'; 2 * 1024 * 1024 + 64]).unwrap();
    let huge_read = read_preview_file(&out, "bsw/huge_probe.txt").unwrap();
    assert_eq!(huge_read.status, PreviewFileContentStatus::TooLarge);
    assert!(huge_read.content.is_none());
    fs::remove_file(&binary_probe).unwrap();
    fs::remove_file(&huge_probe).unwrap();

    // 6. Fresh preview & commit Standalone -> Config-Only, verifying exact 4-way
    // (Added, Modified, Removed, Preserved) path sets against independent before/after
    // directory walks WITHOUT subtracting `.gitignore`.
    let fresh_to_cfg = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .preview(&out)
    .unwrap();
    let cfg_added: BTreeSet<String> = fresh_to_cfg
        .files
        .iter()
        .filter(|f| f.status == "new")
        .map(|f| f.path.clone())
        .collect();
    let cfg_modified: BTreeSet<String> = fresh_to_cfg
        .files
        .iter()
        .filter(|f| f.status == "changed")
        .map(|f| f.path.clone())
        .collect();
    let cfg_removed: BTreeSet<String> = fresh_to_cfg
        .files
        .iter()
        .filter(|f| f.status == "removed")
        .map(|f| f.path.clone())
        .collect();
    let cfg_preserved: BTreeSet<String> = fresh_to_cfg
        .files
        .iter()
        .filter(|f| f.status == "preserved")
        .map(|f| f.path.clone())
        .collect();
    let cfg_unchanged: BTreeSet<String> = fresh_to_cfg
        .files
        .iter()
        .filter(|f| f.status == "unchanged")
        .map(|f| f.path.clone())
        .collect();
    assert!(
        cfg_preserved.contains(".gitignore"),
        "existing create-only .gitignore must appear in preserved preview inventory"
    );

    let cfg_report = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate_previewed(&out, &fresh_to_cfg.revision)
    .unwrap();

    let post_cfg_hashes = sha256_tree(&out);
    let before_keys: BTreeSet<String> = standalone_baseline_hashes.keys().cloned().collect();
    let after_keys: BTreeSet<String> = post_cfg_hashes.keys().cloned().collect();
    let actual_added: BTreeSet<String> = after_keys.difference(&before_keys).cloned().collect();
    let actual_removed: BTreeSet<String> = before_keys.difference(&after_keys).cloned().collect();
    let actual_modified: BTreeSet<String> = before_keys
        .intersection(&after_keys)
        .filter(|p| standalone_baseline_hashes[*p] != post_cfg_hashes[*p])
        .cloned()
        .collect();
    let actual_untouched: BTreeSet<String> = before_keys
        .intersection(&after_keys)
        .filter(|p| standalone_baseline_hashes[*p] == post_cfg_hashes[*p])
        .cloned()
        .collect();
    let expected_cfg_preserved: BTreeSet<String> = before_keys
        .iter()
        .filter(|p| p.starts_with("app/") || p.as_str() == ".gitignore")
        .cloned()
        .collect();
    let expected_cfg_unchanged: BTreeSet<String> = actual_untouched
        .difference(&expected_cfg_preserved)
        .cloned()
        .collect();
    assert_eq!(cfg_added, actual_added, "Config-Only Added paths mismatch");
    assert_eq!(
        cfg_modified, actual_modified,
        "Config-Only Modified paths mismatch"
    );
    assert_eq!(
        cfg_removed, actual_removed,
        "Config-Only Removed paths mismatch"
    );
    assert_eq!(
        cfg_preserved, expected_cfg_preserved,
        "Config-Only Preserved paths must match independently derived app/ + .gitignore set"
    );
    assert_eq!(
        cfg_unchanged, expected_cfg_unchanged,
        "Config-Only Unchanged paths must match non-preserved untouched set separately"
    );
    let cfg_written_set: BTreeSet<String> = cfg_report.files.iter().cloned().collect();
    let cfg_report_preserved_set: BTreeSet<String> =
        cfg_report.preserved_files.iter().cloned().collect();
    assert_eq!(
        cfg_report_preserved_set, expected_cfg_preserved,
        "GenerationReport.preserved_files must match preserved preview inventory"
    );
    assert!(
        cfg_written_set.is_disjoint(&expected_cfg_preserved),
        "GenerationReport.files must not overstate skipped preserved files as written"
    );
    assert_eq!(
        after_keys.len(),
        fresh_to_cfg
            .files
            .iter()
            .filter(|f| f.status != "removed")
            .count(),
        "post-commit directory count must match preview without subtracting .gitignore"
    );
    assert_eq!(
        fs::read(out.join(&app_existing_rel)).unwrap(),
        custom_callback_bytes
    );
    assert_eq!(
        fs::read(out.join(custom_helper_rel)).unwrap(),
        custom_helper_bytes
    );
    assert!(!unchanged.is_empty());

    // 7. Round-trip back: Config-Only -> Standalone with exact 4-way path-set parity!
    let to_standalone_preview = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .preview(&out)
    .unwrap();

    let return_added: BTreeSet<String> = to_standalone_preview
        .files
        .iter()
        .filter(|f| f.status == "new")
        .map(|f| f.path.clone())
        .collect();
    let return_modified: BTreeSet<String> = to_standalone_preview
        .files
        .iter()
        .filter(|f| f.status == "changed")
        .map(|f| f.path.clone())
        .collect();
    let return_removed: BTreeSet<String> = to_standalone_preview
        .files
        .iter()
        .filter(|f| f.status == "removed")
        .map(|f| f.path.clone())
        .collect();
    let return_preserved: BTreeSet<String> = to_standalone_preview
        .files
        .iter()
        .filter(|f| f.status == "preserved")
        .map(|f| f.path.clone())
        .collect();
    let return_unchanged: BTreeSet<String> = to_standalone_preview
        .files
        .iter()
        .filter(|f| f.status == "unchanged")
        .map(|f| f.path.clone())
        .collect();

    assert!(return_removed.contains("autra_gendata.cmake"));
    assert!(return_removed.contains(GENDATA_MANIFEST_PATH));
    assert!(return_added.contains("target.json"));
    assert!(return_added.contains(".clangd"));
    assert!(return_added.iter().any(|p| p.starts_with("bsw/")));
    assert!(return_preserved.contains(&app_existing_rel));
    assert!(return_preserved.contains(custom_helper_rel));
    assert!(return_preserved.contains(".gitignore"));

    let return_report = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate_previewed(&out, &to_standalone_preview.revision)
    .unwrap();

    let post_return_hashes = sha256_tree(&out);
    let return_after_keys: BTreeSet<String> = post_return_hashes.keys().cloned().collect();
    let return_actual_added: BTreeSet<String> =
        return_after_keys.difference(&after_keys).cloned().collect();
    let return_actual_removed: BTreeSet<String> =
        after_keys.difference(&return_after_keys).cloned().collect();
    let return_actual_modified: BTreeSet<String> = after_keys
        .intersection(&return_after_keys)
        .filter(|p| post_cfg_hashes[*p] != post_return_hashes[*p])
        .cloned()
        .collect();
    let return_actual_untouched: BTreeSet<String> = after_keys
        .intersection(&return_after_keys)
        .filter(|p| post_cfg_hashes[*p] == post_return_hashes[*p])
        .cloned()
        .collect();
    let expected_return_preserved: BTreeSet<String> = after_keys
        .iter()
        .filter(|p| p.starts_with("app/") || p.as_str() == ".gitignore")
        .cloned()
        .collect();
    let expected_return_unchanged: BTreeSet<String> = return_actual_untouched
        .difference(&expected_return_preserved)
        .cloned()
        .collect();
    assert_eq!(return_added, return_actual_added);
    assert_eq!(return_modified, return_actual_modified);
    assert_eq!(return_removed, return_actual_removed);
    assert_eq!(
        return_preserved, expected_return_preserved,
        "Return-to-Standalone Preserved paths must match independently derived app/ + .gitignore set"
    );
    assert_eq!(
        return_unchanged, expected_return_unchanged,
        "Return-to-Standalone Unchanged paths must match non-preserved untouched set separately"
    );
    let return_written_set: BTreeSet<String> = return_report.files.iter().cloned().collect();
    let return_report_preserved_set: BTreeSet<String> =
        return_report.preserved_files.iter().cloned().collect();
    assert_eq!(return_report_preserved_set, expected_return_preserved);
    assert!(
        return_written_set.is_disjoint(&expected_return_preserved),
        "Return-to-Standalone GenerationReport.files must not include skipped preserved files"
    );

    // Every single file (including preserved user callbacks AND all restored managed files)
    // must match the original Standalone SHA-256 map identically!
    assert_eq!(post_return_hashes, standalone_baseline_hashes);
}

#[test]
fn same_size_restored_mtime_replacement_rejects_stale_preview_before_staging_and_before_commit() {
    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("FreshnessProject"), "FreshnessEcu");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = BuildTarget::LinuxX64ControlledV1;
    let out = scratch.0.join("out");

    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&out)
    .unwrap();

    let preserved_rel = "app/user_freshness.c";
    let preserved_path = out.join(preserved_rel);
    fs::write(&preserved_path, b"/* version AAAA */\n").unwrap();
    let removed_path = out.join("target.json");
    assert!(removed_path.is_file());

    // Helper: replace a file with equal-size content AND restored original mtime.
    let replace_equal_size_same_mtime = |path: &Path, replacement: &[u8]| {
        let orig_meta = fs::symlink_metadata(path).unwrap();
        let orig_mtime = orig_meta.modified().unwrap();
        assert_eq!(orig_meta.len() as usize, replacement.len());
        let tmp = path.with_extension("swap-tmp");
        fs::write(&tmp, replacement).unwrap();
        fs::OpenOptions::new()
            .write(true)
            .open(&tmp)
            .unwrap()
            .set_modified(orig_mtime)
            .unwrap();
        fs::rename(&tmp, path).unwrap();
    };

    // 1. Equal-size + restored-mtime replacement of a REMOVED file BEFORE staging -> preview_stale.
    let preview1 = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .preview(&out)
    .unwrap();
    let orig_target_bytes = fs::read(&removed_path).unwrap();
    let mut swapped_target = orig_target_bytes.clone();
    swapped_target[0] = if swapped_target[0] == b' ' {
        b'\n'
    } else {
        b' '
    };
    replace_equal_size_same_mtime(&removed_path, &swapped_target);
    let baseline_after_swap1 = sha256_tree(&out);

    let err_before_stage = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .stage_previewed(&out, &preview1.revision)
    .err()
    .expect("equal-size + restored-mtime replacement of removed file must fail before staging");
    assert_eq!(
        serde_json::to_value(&err_before_stage).unwrap()["key"],
        "backend.generation.preview_stale"
    );
    assert_eq!(sha256_tree(&out), baseline_after_swap1);

    // 2. Equal-size + restored-mtime replacement of a PRESERVED `app/` file BETWEEN staging and commit -> confirmation_stale.
    fs::write(&removed_path, &orig_target_bytes).unwrap();
    let preview2 = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .preview(&out)
    .unwrap();
    let staged = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .stage_previewed(&out, &preview2.revision)
    .unwrap();

    replace_equal_size_same_mtime(&preserved_path, b"/* version BBBB */\n");
    let baseline_after_swap2 = sha256_tree(&out);

    let err_before_commit = staged
        .commit()
        .expect_err("equal-size + restored-mtime replacement between staging and commit must fail");
    assert_eq!(
        serde_json::to_value(&err_before_commit).unwrap()["key"],
        "backend.generation.confirmation_stale"
    );
    assert_eq!(sha256_tree(&out), baseline_after_swap2);
}

#[test]
fn preview_file_reader_enforces_ownership_bounded_metadata_symlinks_and_platform_paths() {
    use autosar_config_core::PreviewFileContentStatus;
    use autosar_config_core::generator::read_preview_file;

    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("ReaderSecurity"), "ReaderSecEcu");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = BuildTarget::LinuxX64ControlledV1;

    // 1. Config-Only output with legacy user `common/` + user `.clangd`: `.clangd` must NOT
    // authorize reading user-owned `common/` when `meta/integration.json` does not claim it.
    let cfg_out = scratch.0.join("cfg-out");
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&cfg_out)
    .unwrap();
    fs::create_dir_all(cfg_out.join("common")).unwrap();
    fs::write(cfg_out.join("common/user_secret.h"), "/* user common */\n").unwrap();
    fs::write(cfg_out.join(".clangd"), "CompileFlags:\n").unwrap();

    let err_legacy_common = read_preview_file(&cfg_out, "common/user_secret.h")
        .expect_err("user .clangd must not grant read access to legacy user common/");
    assert_eq!(
        serde_json::to_value(&err_legacy_common).unwrap()["key"],
        "backend.delivery.portable_path_unsafe"
    );
    // Fresh Config-Only does not emit `.gitignore`, so reading it reports Missing cleanly.
    let cfg_gitignore = read_preview_file(&cfg_out, ".gitignore").unwrap();
    assert_eq!(cfg_gitignore.status, PreviewFileContentStatus::Missing);

    // 2. Oversized `meta/integration.json` (> 2 MiB) must be rejected cleanly before JSON parsing.
    let oversized_out = scratch.0.join("oversized-meta");
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&oversized_out)
    .unwrap();
    fs::write(
        oversized_out.join(INTEGRATION_PATH),
        vec![b' '; 2 * 1024 * 1024 + 128],
    )
    .unwrap();
    let err_oversized = read_preview_file(&oversized_out, "target.json")
        .expect_err("oversized meta/integration.json must be rejected cleanly");
    assert_eq!(
        serde_json::to_value(&err_oversized).unwrap()["key"],
        "backend.generation.metadata_file_too_large"
    );

    // 3. `.gitignore` emitted by Standalone is readable cleanly, and traversal attempts are rejected.
    let std_out = scratch.0.join("std-out");
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&std_out)
    .unwrap();
    let gitignore_read = read_preview_file(&std_out, ".gitignore").unwrap();
    assert_eq!(gitignore_read.status, PreviewFileContentStatus::Text);
    for unsafe_path in [
        "",
        "/etc/passwd",
        "../outside.c",
        "app/../target.json",
        "bsw/./Det.c",
        "app/bad\0name.c",
    ] {
        assert!(
            read_preview_file(&std_out, unsafe_path).is_err(),
            "expected unsafe path {unsafe_path:?} to be rejected"
        );
    }

    // 4. Unix-specific checks: static & dangling symlinks rejected, and literal `:` / `\` filenames
    // accepted consistently across preview enumeration and lazy file reading.
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;

        let literal_colon = "app/note:v1.c";
        let literal_backslash = "app/note\\v2.c";
        fs::write(std_out.join(literal_colon), "/* colon ok */\n").unwrap();
        fs::write(std_out.join(literal_backslash), "/* backslash ok */\n").unwrap();
        let unix_preview = prepare_ecu_project_for_workspace_mode(
            &workspace,
            &plan,
            target,
            DeliveryMode::ConfigOnly,
            false,
        )
        .unwrap()
        .preview(&std_out)
        .unwrap();
        assert!(
            unix_preview
                .files
                .iter()
                .any(|f| f.path == literal_colon && f.status == "preserved")
        );
        assert!(
            unix_preview
                .files
                .iter()
                .any(|f| f.path == literal_backslash && f.status == "preserved")
        );
        assert_eq!(
            read_preview_file(&std_out, literal_colon)
                .unwrap()
                .content
                .as_deref(),
            Some("/* colon ok */\n")
        );
        assert_eq!(
            read_preview_file(&std_out, literal_backslash)
                .unwrap()
                .content
                .as_deref(),
            Some("/* backslash ok */\n")
        );

        // Static symlink inside managed layer rejected.
        let outside = scratch.0.join("outside_secret.txt");
        fs::write(&outside, "secret").unwrap();
        let static_link = std_out.join("bsw/static_link.c");
        symlink(&outside, &static_link).unwrap();
        let err_static = read_preview_file(&std_out, "bsw/static_link.c")
            .expect_err("static symlink must be rejected");
        assert_eq!(
            serde_json::to_value(&err_static).unwrap()["key"],
            "backend.generation.output_link_refused"
        );
        fs::remove_file(&static_link).unwrap();

        // Dangling symlink inside managed layer rejected.
        let dangling_link = std_out.join("bsw/dangling_link.c");
        symlink(scratch.0.join("does_not_exist.txt"), &dangling_link).unwrap();
        let err_dangling = read_preview_file(&std_out, "bsw/dangling_link.c")
            .expect_err("dangling symlink must be rejected");
        assert_eq!(
            serde_json::to_value(&err_dangling).unwrap()["key"],
            "backend.generation.output_link_refused"
        );
        fs::remove_file(&dangling_link).unwrap();

        // Writerless FIFO under `app/` must NEVER block open() and must be rejected immediately
        // in both preview inspection and lazy reading.
        let fifo_path = std_out.join("app/writerless.fifo");
        let fifo_cstr =
            std::ffi::CString::new(fifo_path.to_string_lossy().as_bytes().to_vec()).unwrap();
        let rc = unsafe { libc::mkfifo(fifo_cstr.as_ptr(), 0o600) };
        assert_eq!(rc, 0, "mkfifo failed: {}", std::io::Error::last_os_error());
        let err_fifo_read = read_preview_file(&std_out, "app/writerless.fifo")
            .expect_err("writerless FIFO must fail non-blockingly as unsupported special file");
        assert_eq!(
            serde_json::to_value(&err_fifo_read).unwrap()["key"],
            "backend.generation.output_special_file_refused"
        );
        let err_fifo_preview = prepare_ecu_project_for_workspace_mode(
            &workspace,
            &plan,
            target,
            DeliveryMode::ConfigOnly,
            false,
        )
        .unwrap()
        .preview(&std_out)
        .expect_err("preview must reject writerless FIFO under app/");
        assert_eq!(
            serde_json::to_value(&err_fifo_preview).unwrap()["key"],
            "backend.generation.output_special_file_refused"
        );
        fs::remove_file(&fifo_path).unwrap();
    }

    // 5. Conflicting `.gitignore/` directory containing a child file must NEVER be recursed or
    // authorized in either Standalone or Config-Only mode.
    let gitignore_dir_out = scratch.0.join("gitignore-dir-conflict");
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&gitignore_dir_out)
    .unwrap();
    fs::remove_file(gitignore_dir_out.join(".gitignore")).unwrap();
    fs::create_dir_all(gitignore_dir_out.join(".gitignore")).unwrap();
    fs::write(gitignore_dir_out.join(".gitignore/secret.txt"), "secret\n").unwrap();

    for mode in [DeliveryMode::StandaloneVirtualEcu, DeliveryMode::ConfigOnly] {
        let err_dir =
            prepare_ecu_project_for_workspace_mode(&workspace, &plan, target, mode, false)
                .unwrap()
                .preview(&gitignore_dir_out)
                .expect_err("conflicting .gitignore/ directory must be rejected in every mode");
        let err_json = serde_json::to_value(&err_dir).unwrap();
        assert_eq!(err_json["key"], "backend.generation.output_changed_type");
        assert_eq!(err_json["params"]["path"], ".gitignore");
    }
    // Exact-name reader allowlist rejects `.gitignore/*` even on a valid directory where
    // `.gitignore` is an ordinary regular file.
    let err_std_child = read_preview_file(&std_out, ".gitignore/secret.txt")
        .expect_err("descendants under .gitignore/ must never be authorized by reader allowlist");
    assert_eq!(
        serde_json::to_value(&err_std_child).unwrap()["key"],
        "backend.delivery.portable_path_unsafe"
    );

    // On a corrupted directory where `.gitignore` became a directory, `read_preview_file`
    // rejects immediately via root `output_changed_type` for both `.gitignore` and children.
    for rel in [".gitignore/secret.txt", ".gitignore"] {
        let err_read = read_preview_file(&gitignore_dir_out, rel)
            .expect_err("conflicting .gitignore/ directory must be rejected by reader");
        let err_json = serde_json::to_value(&err_read).unwrap();
        assert_eq!(err_json["key"], "backend.generation.output_changed_type");
        assert_eq!(err_json["params"]["path"], ".gitignore");
    }

    // 6. A dangling symlink placed inside a conflicting `.gitignore/` directory must fail
    // immediately with root `output_changed_type` for `.gitignore` (NEVER descending to emit
    // `output_link_refused` on `.gitignore/child`).
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(
            scratch.0.join("dangling_gitignore_target"),
            gitignore_dir_out.join(".gitignore/child"),
        )
        .unwrap();
        for mode in [DeliveryMode::StandaloneVirtualEcu, DeliveryMode::ConfigOnly] {
            let err_dir =
                prepare_ecu_project_for_workspace_mode(&workspace, &plan, target, mode, false)
                    .unwrap()
                    .preview(&gitignore_dir_out)
                    .expect_err(
                        "conflicting .gitignore/ directory with dangling child link must fail on root .gitignore",
                    );
            let err_json = serde_json::to_value(&err_dir).unwrap();
            assert_eq!(err_json["key"], "backend.generation.output_changed_type");
            assert_eq!(err_json["params"]["path"], ".gitignore");
        }
    }
}

#[cfg(unix)]
#[test]
fn prepared_managed_fifo_is_refused_without_blocking_during_preview_and_commit() {
    use std::sync::mpsc;
    use std::time::Duration;

    fn make_fifo(path: &Path) {
        let cstr = std::ffi::CString::new(path.to_string_lossy().as_bytes().to_vec()).unwrap();
        let rc = unsafe { libc::mkfifo(cstr.as_ptr(), 0o600) };
        assert_eq!(rc, 0, "mkfifo failed: {}", std::io::Error::last_os_error());
    }

    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("FifoManaged"), "FifoEcu");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = BuildTarget::LinuxX64ControlledV1;
    let managed_rel = "generated/src/Ecu_Config.c";

    // (a) Already-present writerless FIFO at a prepared managed file during preview.
    let preview_out = scratch.0.join("preview-out");
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&preview_out)
    .unwrap();
    let cmake_before = fs::read(preview_out.join("CMakeLists.txt")).unwrap();
    let fifo_preview = preview_out.join(managed_rel);
    assert!(
        fifo_preview.is_file(),
        "{managed_rel} must exist before swap"
    );
    fs::remove_file(&fifo_preview).unwrap();
    make_fifo(&fifo_preview);

    let prepared_preview = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap();
    let preview_out_thread = preview_out.clone();
    let (tx, rx) = mpsc::channel();
    let handle = std::thread::spawn(move || {
        let _ = tx.send(prepared_preview.preview(&preview_out_thread));
    });
    let err_preview = rx
        .recv_timeout(Duration::from_secs(10))
        .expect("preview must not block on writerless managed FIFO")
        .expect_err("writerless FIFO at prepared managed file must be refused during preview");
    handle.join().unwrap();
    let err_preview_json = serde_json::to_value(&err_preview).unwrap();
    assert_eq!(
        err_preview_json["key"],
        "backend.generation.output_special_file_refused"
    );
    assert_eq!(err_preview_json["params"]["path"], managed_rel);
    assert_eq!(
        fs::read(preview_out.join("CMakeLists.txt")).unwrap(),
        cmake_before
    );
    assert!(
        !fs::symlink_metadata(&fifo_preview)
            .unwrap()
            .file_type()
            .is_file()
    );
    fs::remove_file(&fifo_preview).unwrap();

    // (b) Writerless FIFO introduced at a prepared managed file between stage and commit.
    let commit_out = scratch.0.join("commit-out");
    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&commit_out)
    .unwrap();
    let commit_cmake_before = fs::read(commit_out.join("CMakeLists.txt")).unwrap();
    let commit_meta_before = fs::read(commit_out.join("meta/integration.json")).unwrap();
    let preview = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .preview(&commit_out)
    .unwrap();
    let staged = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .stage_previewed(&commit_out, &preview.revision)
    .unwrap();

    let fifo_commit = commit_out.join(managed_rel);
    fs::remove_file(&fifo_commit).unwrap();
    make_fifo(&fifo_commit);

    let (tx_commit, rx_commit) = mpsc::channel();
    let commit_handle = std::thread::spawn(move || {
        let _ = tx_commit.send(staged.commit());
    });
    let err_commit = rx_commit
        .recv_timeout(Duration::from_secs(10))
        .expect("commit must not block on writerless managed FIFO")
        .expect_err("writerless FIFO introduced between stage and commit must be refused");
    commit_handle.join().unwrap();
    let err_commit_json = serde_json::to_value(&err_commit).unwrap();
    assert_eq!(
        err_commit_json["key"],
        "backend.generation.output_special_file_refused"
    );
    assert_eq!(err_commit_json["params"]["path"], managed_rel);
    assert_eq!(
        fs::read(commit_out.join("CMakeLists.txt")).unwrap(),
        commit_cmake_before
    );
    assert_eq!(
        fs::read(commit_out.join("meta/integration.json")).unwrap(),
        commit_meta_before
    );
    assert!(
        !fs::symlink_metadata(&fifo_commit)
            .unwrap()
            .file_type()
            .is_file()
    );
    fs::remove_file(&fifo_commit).unwrap();
}

#[cfg(windows)]
#[test]
fn windows_replace_file_preserving_creation_time_and_restored_mtime_rejects_stale_preview() {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null_mut;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn ReplaceFileW(
            replaced_file_name: *const u16,
            replacement_file_name: *const u16,
            backup_file_name: *const u16,
            replace_flags: u32,
            exclude: *mut c_void,
            reserved: *mut c_void,
        ) -> i32;
    }

    fn wide_null(path: &Path) -> Vec<u16> {
        path.as_os_str().encode_wide().chain(Some(0)).collect()
    }

    fn replace_preserving_creation_and_mtime(target: &Path, new_bytes: &[u8]) {
        let orig_meta = fs::metadata(target).unwrap();
        let orig_mtime = orig_meta.modified().unwrap();
        assert_eq!(orig_meta.len() as usize, new_bytes.len());
        let tmp = target.with_extension("replacement.tmp");
        fs::write(&tmp, new_bytes).unwrap();
        let target_w = wide_null(target);
        let tmp_w = wide_null(&tmp);
        let ok = unsafe {
            ReplaceFileW(
                target_w.as_ptr(),
                tmp_w.as_ptr(),
                null_mut(),
                0,
                null_mut(),
                null_mut(),
            )
        };
        assert_ne!(
            ok,
            0,
            "ReplaceFileW failed: {}",
            std::io::Error::last_os_error()
        );
        let f = fs::OpenOptions::new().write(true).open(target).unwrap();
        f.set_modified(orig_mtime).unwrap();
    }

    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("WinFreshness"), "WinFreshEcu");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = BuildTarget::WindowsX64ControlledV1;
    let out = scratch.0.join("out");

    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&out)
    .unwrap();

    let preserved_path = out.join("app/win_keep.c");
    fs::write(&preserved_path, b"/* version AAAA */\n").unwrap();

    // 1. Pre-staging ReplaceFileW (preserves CreationTime) + restored LastWriteTime -> stale!
    let preview1 = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .preview(&out)
    .unwrap();
    replace_preserving_creation_and_mtime(&preserved_path, b"/* version BBBB */\n");
    let err1 = match prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .stage_previewed(&out, &preview1.revision)
    {
        Err(err) => err,
        Ok(_) => {
            panic!("ReplaceFileW with preserved CreationTime and restored mtime must be stale")
        }
    };
    assert_eq!(
        serde_json::to_value(&err1).unwrap()["key"],
        "backend.generation.preview_stale"
    );

    // 2. Between staging and commit -> confirmation_stale!
    let preview2 = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .preview(&out)
    .unwrap();
    let staged = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .stage_previewed(&out, &preview2.revision)
    .unwrap();
    replace_preserving_creation_and_mtime(&preserved_path, b"/* version CCCC */\n");
    let err2 = staged
        .commit()
        .expect_err("ReplaceFileW between staging and commit must be rejected");
    assert_eq!(
        serde_json::to_value(&err2).unwrap()["key"],
        "backend.generation.confirmation_stale"
    );
}

#[cfg(windows)]
#[test]
fn windows_intermediate_directory_junction_is_rejected_by_no_follow_reader() {
    use autosar_config_core::generator::read_preview_file_from_verified_preview;

    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("WinJunction"), "WinJunctionEcu");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = BuildTarget::WindowsX64ControlledV1;
    let out = scratch.0.join("out");

    prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::StandaloneVirtualEcu,
        false,
    )
    .unwrap()
    .generate(&out)
    .unwrap();

    // Record a real verified preview inventory containing files under nested managed directories FIRST.
    let junc_dir = out.join("bsw").join("junc_escape");
    let sym_dir = out.join("bsw").join("sym_escape");
    fs::create_dir_all(&junc_dir).unwrap();
    fs::create_dir_all(&sym_dir).unwrap();
    fs::write(junc_dir.join("secret.c"), "/* owned original */\n").unwrap();
    fs::write(sym_dir.join("secret.c"), "/* owned sym original */\n").unwrap();

    let preview = prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        target,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .preview(&out)
    .unwrap();
    assert!(
        preview
            .files
            .iter()
            .any(|file| file.path == "bsw/junc_escape/secret.c" && file.status == "removed")
    );
    assert!(
        preview
            .files
            .iter()
            .any(|file| file.path == "bsw/sym_escape/secret.c" && file.status == "removed")
    );

    // Swap the verified intermediate directory to a real NTFS junction pointing outside the output tree,
    // then invoke the cached relative walker directly (bypassing `verify_output_directory`).
    let outside_dir = scratch.0.join("outside_secret_dir");
    fs::create_dir_all(&outside_dir).unwrap();
    fs::write(outside_dir.join("secret.c"), "/* outside secret */\n").unwrap();

    fs::remove_dir_all(&junc_dir).unwrap();
    let status = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&junc_dir)
        .arg(&outside_dir)
        .status()
        .unwrap();
    assert!(status.success(), "mklink /J must succeed on Windows");

    let err = read_preview_file_from_verified_preview(&out, "bsw/junc_escape/secret.c")
        .expect_err("intermediate directory junction must be refused by verified relative walker");
    assert_eq!(
        serde_json::to_value(&err).unwrap()["key"],
        "backend.generation.output_link_refused"
    );

    // Also verify directory symlink swap when the host permits `mklink /D`.
    fs::remove_dir_all(&sym_dir).unwrap();
    let sym_status = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/D"])
        .arg(&sym_dir)
        .arg(&outside_dir)
        .status();
    if sym_status.is_ok_and(|s| s.success()) {
        let sym_err = read_preview_file_from_verified_preview(&out, "bsw/sym_escape/secret.c")
            .expect_err(
                "intermediate directory symlink must be refused by verified relative walker",
            );
        assert_eq!(
            serde_json::to_value(&sym_err).unwrap()["key"],
            "backend.generation.output_link_refused"
        );
    }
}

#[test]
fn host_verification_applicability_distinguishes_reference_and_custom_topologies() {
    use autosar_config_core::dbc::{DbcChannelInput, DbcProjectCreationRequest};
    use autosar_config_core::integration::{
        HostVerificationPrerequisiteCode, host_verification_applicability,
    };

    let scratch = Scratch::new();

    // 1. Reference single-SWC + 4-byte Rx/Tx + DID project -> applicable = true.
    let ref_ws = standard_named(&scratch.0.join("RefDemo"), "DemoEcu");
    let ref_plan = ref_ws.saved_integration_plan().unwrap();
    let ref_app = host_verification_applicability(&ref_plan);
    assert!(ref_app.applicable, "reference project must be applicable");
    assert_eq!(ref_app.prerequisites.len(), 6);
    assert!(ref_app.prerequisites.iter().all(|item| item.satisfied));
    let ref_inspection = ref_ws.inspect_integration();
    assert_eq!(ref_inspection.host_verification.as_ref(), Some(&ref_app));

    // 2. Non-reference custom DBC project (`Body`) -> applicable = false with explicit unmet prerequisites.
    let dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway
BO_ 256 BodyDoorStatus: 8 Gateway
 SG_ DoorLockState : 0|8@1+ (1,0) [0|255] "" BodyEcu
 SG_ WindowPosPct : 8|8@1+ (1,0) [0|100] "%" BodyEcu
BO_ 272 BodyLampCmd: 8 BodyEcu
 SG_ HeadLampOn : 0|1@1+ (1,0) [0|1] "" Gateway
"#;
    let dbc_path = scratch.0.join("body.dbc");
    fs::write(&dbc_path, dbc).unwrap();
    let body_dir = scratch.0.join("Body");
    let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: body_dir.to_string_lossy().into_owned(),
        name: "Body".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "BodyCan".into(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
        encoding: None,
    })
    .unwrap();
    let body_ws = Workspace::create_dbc_project_previewed(&preview).unwrap();
    let body_plan = body_ws.saved_integration_plan().unwrap();
    let body_app = host_verification_applicability(&body_plan);
    assert!(
        !body_app.applicable,
        "custom Body project must not be applicable"
    );
    assert!(body_app.prerequisites.iter().any(|p| {
        p.code == HostVerificationPrerequisiteCode::SingleFourByteRxSignal && !p.satisfied
    }));
    // Body has 1 Tx signal (`HeadLampOn`, 1-bit uint8) -> must report concrete type/width mismatch,
    // NOT a confusing "found 1"!
    let tx_prereq = body_app
        .prerequisites
        .iter()
        .find(|p| p.code == HostVerificationPrerequisiteCode::SingleFourByteTxSignal)
        .unwrap();
    assert!(!tx_prereq.satisfied);
    let tx_json = serde_json::to_value(&tx_prereq.message).unwrap();
    assert_eq!(
        tx_json["key"],
        "backend.integration.handoff.prereq_tx_signal_type_mismatch"
    );
    assert_eq!(tx_json["params"]["bits"], "1");
    let body_inspection = body_ws.inspect_integration();
    assert_eq!(body_inspection.host_verification.as_ref(), Some(&body_app));

    // 2b. Project without Dcm/CanTp diagnostic transport -> must report missing diagnostic
    // transport (`prereq_diag_transport_missing`), NEVER a self-contradictory "0 extra UDS services"!
    let no_diag_plan =
        super::mainline::build(&super::mainline::sources_without_application_did(false)).unwrap();
    assert!(no_diag_plan.description().diagnostic_transport.is_none());
    let no_diag_app = host_verification_applicability(&no_diag_plan);
    assert!(!no_diag_app.applicable);
    let no_diag_uds = no_diag_app
        .prerequisites
        .iter()
        .find(|p| p.code == HostVerificationPrerequisiteCode::NoAdditionalUdsServices)
        .unwrap();
    assert!(!no_diag_uds.satisfied);
    assert_eq!(
        serde_json::to_value(&no_diag_uds.message).unwrap()["key"],
        "backend.integration.handoff.prereq_diag_transport_missing"
    );

    // 3. Single Rx (big-endian 32-bit) + Single Tx (4-byte little-endian at start bit 8) ->
    // reports exact endianness and layout mismatch keys (verified in both zh-CN and en).
    let mismatch_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: SpecEcu Gateway
BO_ 300 SpecRxFrame: 4 Gateway
 SG_ BigEndianVal : 7|32@0+ (1,0) [0|4294967295] "" SpecEcu
BO_ 301 SpecTxFrame: 8 SpecEcu
 SG_ OffsetTxVal : 8|32@1+ (1,0) [0|4294967295] "" Gateway
"#;
    let mismatch_dbc_path = scratch.0.join("spec_mismatch.dbc");
    fs::write(&mismatch_dbc_path, mismatch_dbc).unwrap();
    let spec_preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: scratch
            .0
            .join("SpecMismatch")
            .to_string_lossy()
            .into_owned(),
        name: "SpecMismatch".into(),
        ecu_node: "SpecEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "MainCan".into(),
            path: mismatch_dbc_path.to_string_lossy().into_owned(),
        }],
        encoding: None,
    })
    .unwrap();
    let spec_ws = Workspace::create_dbc_project_previewed(&spec_preview).unwrap();
    let spec_plan = spec_ws.saved_integration_plan().unwrap();
    let spec_app = host_verification_applicability(&spec_plan);
    assert!(!spec_app.applicable);
    let spec_rx = spec_app
        .prerequisites
        .iter()
        .find(|p| p.code == HostVerificationPrerequisiteCode::SingleFourByteRxSignal)
        .unwrap();
    assert!(!spec_rx.satisfied);
    assert_eq!(
        serde_json::to_value(&spec_rx.message).unwrap()["key"],
        "backend.integration.handoff.prereq_rx_signal_endian_mismatch"
    );
    let spec_tx = spec_app
        .prerequisites
        .iter()
        .find(|p| p.code == HostVerificationPrerequisiteCode::SingleFourByteTxSignal)
        .unwrap();
    assert!(!spec_tx.satisfied);
    let spec_tx_json = serde_json::to_value(&spec_tx.message).unwrap();
    assert_eq!(
        spec_tx_json["key"],
        "backend.integration.handoff.prereq_tx_signal_layout_mismatch"
    );
    assert_eq!(spec_tx_json["params"]["dlc"], "8");
    assert_eq!(spec_tx_json["params"]["startBit"], "8");

    // Verify localized wording exists in both zh-CN and en without contradicting counts.
    let catalog: serde_json::Value =
        serde_json::from_str(include_str!("../../src/messages.json")).unwrap();
    assert_eq!(
        catalog["zh-CN"]["backend.integration.handoff.prereq_rx_signal_endian_mismatch"],
        "Rx 需小端，当前为大端"
    );
    assert_eq!(
        catalog["en"]["backend.integration.handoff.prereq_rx_signal_endian_mismatch"],
        "Rx signal must be little-endian (found big-endian)"
    );
    assert_eq!(
        catalog["zh-CN"]["backend.integration.handoff.prereq_diag_transport_missing"],
        "需配置诊断传输（Dcm / CanTp）"
    );
    assert_eq!(
        catalog["en"]["backend.integration.handoff.prereq_diag_transport_missing"],
        "Requires diagnostic transport (Dcm / CanTp)"
    );
}
