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
