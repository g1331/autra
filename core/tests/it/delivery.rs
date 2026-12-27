//! Generated deliveries and handoff packages: refusals, ownership and preserved user bytes.
use super::*;
use crate::support::generated_packages::*;
use crate::support::packages::{package_tree, payload};
use autosar_config_core::Workspace;
use autosar_config_core::definitions::DefinitionCatalog;
use autosar_config_core::generator::delivery;
use autosar_config_core::prepared::prepare_ecu_project_for_workspace;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

fn signals(root: &Path) -> Workspace {
    standard_named(root, "Delivery")
}

#[cfg(windows)]
#[test]
fn standalone_delivery_builds_with_default_msvc_generator() {
    use autosar_config_core::doctor::{
        ToolchainSmokeStage, ToolchainToolStatus, run_toolchain_doctor, run_toolchain_smoke,
    };
    use autosar_config_core::execution::ProcessOwner;
    use autosar_config_core::integration::{
        build_ecu_project, relative_built_binary_path, verify_ecu_project,
    };
    use autosar_config_core::target::{
        BuildTarget, ExecutionToolKind, ToolPathOverrides, discover_msvc_compiler,
    };

    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let project = scratch.0.join("package");
    prepare(&workspace, false).generate(&project).unwrap();
    let build = tooling::build_with_default_msvc(&project);
    for exe in ["ecu_host_batch.exe", "ecu_probe.exe"] {
        assert!(build.join(exe).is_file(), "{exe}");
    }

    // Verify our own Windows Visual Studio discovery locates the real MSVC cl.exe.
    let cl_exe = discover_msvc_compiler()
        .expect("discover_msvc_compiler must locate Visual Studio cl.exe on Windows");
    assert!(
        cl_exe.is_file(),
        "MSVC cl.exe not found at {}",
        cl_exe.display()
    );

    let files = prepare(&workspace, false).into_files();
    let cmake_exe = tooling::cmake_executable();
    let mut msvc_settings = tooling::execution_settings();
    msvc_settings.compiler = cl_exe.clone();
    msvc_settings.cmake = Some(cmake_exe.clone());
    let owner = ProcessOwner::new().unwrap();

    // 1. Multi-config build_ecu_project locates Debug/ecu_host_batch.exe and preserves relative path.
    let msvc_out = scratch.0.join("msvc-handoff-build");
    fs::create_dir(&msvc_out).unwrap();
    let built = build_ecu_project(&files, &project, &msvc_out, &msvc_settings, &owner)
        .unwrap_or_else(|error| panic!("MSVC build_ecu_project failed: {error}"));
    let built_bin = Path::new(&built.binary_path);
    assert!(built_bin.is_file(), "{}", built.log);
    assert_eq!(
        relative_built_binary_path(&msvc_out, built_bin).unwrap(),
        std::path::PathBuf::from("Debug").join("ecu_host_batch.exe")
    );

    // 2. Multi-config verify_ecu_project runs `cmake --build --config Debug`, `ctest -C Debug`,
    //    and reference host-batch checks against `Debug/ecu_host_batch.exe`.
    let verified = verify_ecu_project(&files, &project, &msvc_settings, &owner)
        .unwrap_or_else(|error| panic!("MSVC verify_ecu_project failed: {error}"));
    assert!(verified.passed, "{}", verified.log);

    // 3. Toolchain Doctor & compile smoke test recognize cl.exe cleanly and compile with MSVC.
    if std::env::var_os("AUTOSAR_CC").is_none() {
        let overrides = ToolPathOverrides {
            compiler: Some(cl_exe.display().to_string()),
            cmake: Some(cmake_exe.display().to_string()),
            ..Default::default()
        };
        let doctor = run_toolchain_doctor(
            BuildTarget::WindowsX64ControlledV1,
            Some(&overrides),
            true,
            Some(&owner),
        );
        let cc = doctor
            .tools
            .iter()
            .find(|tool| tool.id == ExecutionToolKind::Compiler)
            .unwrap();
        assert_eq!(cc.status, ToolchainToolStatus::CustomOverride, "{cc:?}");
        assert!(
            cc.version
                .as_deref()
                .is_some_and(|ver| ver.starts_with("MSVC ")),
            "expected MSVC version, got {cc:?}"
        );
        assert!(cc.remedy.is_none(), "{cc:?}");

        let smoke = run_toolchain_smoke(Some(&overrides), Some(&owner));
        assert!(
            smoke.passed,
            "expected MSVC smoke pass, got stage={:?}, stdout={}, stderr={}",
            smoke.stage, smoke.stdout_tail, smoke.stderr_tail
        );
        assert_eq!(smoke.stage, ToolchainSmokeStage::Passed);
        assert!(
            smoke.stdout_tail.contains("AUTRA_TOOLCHAIN_SMOKE_OK:MSVC"),
            "{}",
            smoke.stdout_tail
        );
    }
}

#[test]
fn delivery_without_an_initialized_application_names_the_missing_initialization() {
    let scratch = Scratch::new();
    let creation =
        Workspace::preview_project_creation(&scratch.0.join("Live"), "Delivery", "standard-ecu")
            .unwrap();
    let workspace = Workspace::create_project_previewed(&creation).unwrap();
    let plan = workspace.saved_integration_plan().unwrap();
    let Err(issues) =
        prepare_ecu_project_for_workspace(&workspace, &plan, tooling::native_target(), false)
    else {
        panic!("delivery without application sources was accepted");
    };
    assert_eq!(issues.len(), 1, "{issues:?}");
    let issue = &issues[0];
    assert_eq!(issue.code, "APPLICATION_UNINITIALIZED");
    assert_eq!(
        issue.object.as_deref(),
        Some("/Application/ReferenceComposition")
    );
    assert_eq!(
        serde_json::to_value(&issue.message).unwrap()["key"],
        "backend.prepared.application_uninitialized"
    );
    assert_eq!(
        serde_json::to_value(&issue.remedy).unwrap()["key"],
        "backend.prepared.application_initialization_required"
    );
}

#[test]
fn builtin_handoff_reconstructs_independent_authoritative_members() {
    let scratch = Scratch::new();
    let live = scratch.0.join("Live");
    let workspace = signals(&live);
    let before = workspace.generation_snapshot().unwrap();
    let output = scratch.0.join("package");
    prepare(&workspace, true).generate(&output).unwrap();
    let imported = delivery::open_handoff(
        &output,
        &scratch.0.join("Receiver"),
        &DefinitionCatalog::builtin().unwrap(),
    )
    .unwrap();
    let actual = imported.workspace.generation_snapshot().unwrap();
    let expected: BTreeMap<_, _> = before
        .inputs
        .iter()
        .map(|input| (&input.logical_path, &input.bytes))
        .collect();
    let received: BTreeMap<_, _> = actual
        .inputs
        .iter()
        .map(|input| (&input.logical_path, &input.bytes))
        .collect();
    assert_eq!(received, expected);
    let live = fs::canonicalize(&live).unwrap();
    for input in actual.inputs {
        assert!(
            !fs::canonicalize(input.disk_path)
                .unwrap()
                .starts_with(&live)
        );
    }
    let reproduced = scratch.0.join("reproduced");
    prepare(&imported.workspace, true)
        .generate(&reproduced)
        .unwrap();
    assert_eq!(payload(&output), payload(&reproduced));
}

#[test]
fn regeneration_owns_clangd_only_for_the_ecu_project() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let plan = workspace.saved_integration_plan().unwrap();
    let contract = plan.component_contract_files().unwrap();
    let contract_dir = scratch.0.join("contract");
    let preview = contract.preview(&contract_dir).unwrap();
    contract
        .generate_previewed(&contract_dir, &preview.revision)
        .unwrap();

    let custom = b"CompileFlags:\n  CompilationDatabase: custom\n";
    let contract_clangd = contract_dir.join(".clangd");
    fs::write(&contract_clangd, custom).unwrap();
    let preview = contract.preview(&contract_dir).unwrap();
    let report = contract
        .generate_previewed(&contract_dir, &preview.revision)
        .unwrap();
    assert_eq!(fs::read(&contract_clangd).unwrap(), custom);
    let backup = report.previous_output_directory.unwrap();
    assert!(!Path::new(&backup).join(".clangd").exists());

    let ecu_dir = scratch.0.join("ecu");
    prepare(&workspace, false).generate(&ecu_dir).unwrap();
    let ecu_clangd = ecu_dir.join(".clangd");
    let generated = fs::read(&ecu_clangd).unwrap();
    fs::write(&ecu_clangd, custom).unwrap();
    prepare(&workspace, false).generate(&ecu_dir).unwrap();
    assert_eq!(fs::read(&ecu_clangd).unwrap(), generated);
}

/// A configuration change rewrites only its `inputs/` snapshot, `generated/`,
/// `app/`, `meta/` and the root build/README files; a hand edit to any other
/// directory is refused.
#[test]
fn regeneration_changes_only_generated_directories() {
    use crate::support::os_variants::{counter_variant, prepared};
    use autosar_config_core::target::BuildTarget;
    let scratch = Scratch::new();
    let target = BuildTarget::LinuxX64ControlledV1;
    let files = |maximum| -> BTreeMap<String, Vec<u8>> {
        prepared(&counter_variant(false, maximum), &scratch.0, target)
            .into_files()
            .into_iter()
            .collect()
    };
    let (before, after) = (files(65535), files(4095));
    let changed: Vec<_> = before
        .keys()
        .chain(after.keys())
        .filter(|path| before.get(*path) != after.get(*path))
        .collect();
    assert!(changed.iter().any(|path| path.starts_with("generated/")));
    for path in changed {
        assert!(
            ["inputs/", "generated/", "app/", "meta/"]
                .iter()
                .any(|directory| path.starts_with(directory))
                || matches!(
                    path.as_str(),
                    "README.md" | "target.json" | "CMakeLists.txt" | ".clangd"
                ),
            "{path}"
        );
    }
    let output = scratch.0.join("package");
    let sources = counter_variant(false, 65535);
    prepared(&sources, &scratch.0, target)
        .generate(&output)
        .unwrap();
    // User-owned `app/` files (both edited and newly added) are preserved across regeneration,
    // while generator-owned directories are refreshed cleanly.
    let user_rel = payload(&output)
        .into_keys()
        .find(|path| path.starts_with("app/") && path.ends_with(".c"))
        .expect("generated package must contain an app/*.c file");
    let user_file = output.join(&user_rel);
    let custom_bytes = b"/* user custom implementation */\n";
    let custom_extra = output.join("app/user_custom_helper.c");
    fs::write(&user_file, custom_bytes).unwrap();
    fs::write(&custom_extra, b"/* user helper */\n").unwrap();
    let gen_file = output.join("generated/src/Ecu_Config.c");
    let original_gen = fs::read(&gen_file).unwrap();
    fs::write(&gen_file, b"/* stale generated edit */\n").unwrap();
    let clangd = output.join(".clangd");
    fs::write(
        &clangd,
        b"CompileFlags:\n  CompilationDatabase: old-build\n",
    )
    .unwrap();

    let defaults = output.join(".gitignore");
    assert_eq!(
        fs::read(&defaults).unwrap(),
        b"build*/\ncmake-build-*/\n.cache/\n.vscode/\n.idea/\n.DS_Store\nThumbs.db\n"
    );
    let user_state: &[(&str, &[u8])] = &[
        (".git/HEAD", b"ref: refs/heads/main\n"),
        (
            ".vscode/settings.json",
            br#"{"cmake.buildDirectory":"build"}"#,
        ),
        (".idea/workspace.xml", b"<project/>"),
        ("build/compile_commands.json", b"[]"),
        ("cmake-build-debug/build.ninja", b"# locally built"),
        (".gitignore", b"/local-notes\n"),
    ];
    for (name, bytes) in user_state {
        let path = output.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
    for name in [
        "generated/descriptions/modules/Os/README.md",
        "generated/descriptions/MODULES.md",
        "meta/os-generation-timing.json",
        "bsw/stale.c",
    ] {
        let path = output.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, b"obsolete generated file").unwrap();
    }
    let expected = payload(&output);
    let preview = prepared(&sources, &scratch.0, target)
        .preview(&output)
        .unwrap();
    let staged = prepared(&sources, &scratch.0, target)
        .stage_previewed(&output, &preview.revision)
        .unwrap();
    drop(staged);
    assert_eq!(payload(&output), expected);

    let preview = prepared(&sources, &scratch.0, target)
        .preview(&output)
        .unwrap();
    assert!(
        preview
            .files
            .iter()
            .any(|change| { change.path == user_rel && change.status == "preserved" })
    );
    assert!(
        preview
            .files
            .iter()
            .any(|change| change.path == "app/user_custom_helper.c" && change.status == "preserved")
    );
    for obsolete in [
        "generated/descriptions/modules/Os/README.md",
        "generated/descriptions/MODULES.md",
        "meta/os-generation-timing.json",
        "bsw/stale.c",
    ] {
        assert!(
            preview
                .files
                .iter()
                .any(|change| change.path == obsolete && change.status == "removed"),
            "expected obsolete file {obsolete} to appear as removed in preview"
        );
    }
    assert!(preview.files.iter().any(|change| {
        change.path == "generated/src/Ecu_Config.c" && change.status == "changed"
    }));
    assert!(
        preview
            .files
            .iter()
            .any(|change| change.path == ".clangd" && change.status == "changed")
    );
    prepared(&sources, &scratch.0, target)
        .generate_previewed(&output, &preview.revision)
        .unwrap();
    assert_eq!(fs::read(&user_file).unwrap(), custom_bytes);
    assert_eq!(fs::read(&custom_extra).unwrap(), b"/* user helper */\n");
    assert_eq!(fs::read(&gen_file).unwrap(), original_gen);
    assert_eq!(fs::read(&clangd).unwrap(), before[".clangd"]);
    for (name, bytes) in user_state {
        assert_eq!(fs::read(output.join(name)).unwrap(), *bytes, "{name}");
    }
    for name in [
        "generated/descriptions/modules",
        "generated/descriptions/MODULES.md",
        "meta/os-generation-timing.json",
        "bsw/stale.c",
    ] {
        assert!(!output.join(name).exists(), "{name}");
    }
    let actual = payload(&output);
    for (path, bytes) in before {
        if path != ".gitignore" && !path.starts_with("app/") {
            assert_eq!(actual[&path], bytes, "{path}");
        }
    }

    // Generating into an unrelated non-empty directory is refused without modifying it.
    let unrelated = scratch.0.join("unrelated");
    fs::create_dir(&unrelated).unwrap();
    fs::write(unrelated.join("notes.txt"), b"keep me").unwrap();
    assert!(
        prepared(&sources, &scratch.0, target)
            .preview(&unrelated)
            .is_err()
    );
    assert!(
        prepared(&sources, &scratch.0, target)
            .generate(&unrelated)
            .is_err()
    );
    assert_eq!(fs::read(unrelated.join("notes.txt")).unwrap(), b"keep me");
}

#[test]
fn builtin_handoff_revalidates_across_producer_and_rule_versions() {
    use sha2::{Digest, Sha256};

    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let output = scratch.0.join("package");
    prepare(&workspace, true).generate(&output).unwrap();
    let path = output.join(delivery::HANDOFF_PATH);
    let mut metadata: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    metadata["producerVersion"] = "0.0.1".into();
    metadata["resourceIdentities"]["ruleSetIdentity"]["rulesVersion"] = "prior-rules".into();
    metadata["resourceIdentities"]["ruleSetIdentity"]["sha256"] = "a".repeat(64).into();
    fs::write(&path, serde_json::to_vec_pretty(&metadata).unwrap()).unwrap();

    let target_path = output.join("target.json");
    let mut target: serde_json::Value =
        serde_json::from_slice(&fs::read(&target_path).unwrap()).unwrap();
    assert!(target.get("nativeDelivery").is_none());
    let catalog = DefinitionCatalog::builtin().unwrap();
    for legacy in [false, true] {
        if legacy {
            target["nativeDelivery"] = metadata.clone();
            fs::write(&target_path, serde_json::to_vec_pretty(&target).unwrap()).unwrap();
        }
        let receiver = scratch.0.join(format!("receiver-{legacy}"));
        let imported = delivery::open_handoff(&output, &receiver, &catalog).unwrap();
        assert_eq!(imported.metadata.producer_version, "0.0.1");
        assert_eq!(
            imported
                .workspace
                .saved_integration_plan()
                .unwrap()
                .description()
                .rule_set_identity,
            autosar_config_core::rules::rule_set_identity().unwrap(),
        );
    }

    // A resealed but invalid counter configuration must still be checked against current rules.
    let (member, config_path, config) = metadata["inputSnapshots"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .filter(|member| member["kind"] == "arxml")
        .find_map(|member| {
            let config_path = output.join(member["packagePath"].as_str().unwrap());
            let config = fs::read_to_string(&config_path).unwrap();
            config
                .contains("OsSecondsPerTick")
                .then_some((member, config_path, config))
        })
        .unwrap();
    let mut config = config;
    let parameter = config.find("OsSecondsPerTick</DEFINITION-REF>").unwrap();
    let baseline = "<VALUE>0.001</VALUE>";
    let value = parameter + config[parameter..].find(baseline).unwrap();
    config.replace_range(value..value + baseline.len(), "<VALUE>0.002</VALUE>");
    member["sha256"] = hex::encode(Sha256::digest(config.as_bytes())).into();
    fs::write(config_path, config).unwrap();
    fs::write(path, serde_json::to_vec_pretty(&metadata).unwrap()).unwrap();
    let refused = scratch.0.join("invalid-receiver");
    let error = delivery::open_handoff(&output, &refused, &catalog)
        .err()
        .unwrap();
    assert!(
        serde_json::to_string(&error)
            .unwrap()
            .contains("COUNTER_PROFILE"),
        "{error:?}"
    );
    assert!(!refused.exists());
}

#[test]
fn builtin_generation_never_installs_inside_authoritative_source_tree() {
    let scratch = Scratch::new();
    let live = scratch.0.join("Live");
    let workspace = signals(&live);
    let before = workspace.generation_snapshot().unwrap();
    for forbidden in [
        live.clone(),
        scratch.0.clone(),
        live.join("application"),
        live.join("application").join("generated"),
    ] {
        assert!(
            prepare(&workspace, false).preview(&forbidden).is_err(),
            "expected forbidden output path {} to fail preview",
            forbidden.display()
        );
        assert!(
            prepare(&workspace, false).generate(&forbidden).is_err(),
            "expected forbidden output path {} to fail generate",
            forbidden.display()
        );
    }
    let output = live.join("generated");
    prepare(&workspace, false).preview(&output).unwrap();
    prepare(&workspace, false).generate(&output).unwrap();
    assert!(output.join("CMakeLists.txt").is_file());
    for input in before.inputs {
        assert_eq!(fs::read(input.disk_path).unwrap(), input.bytes);
    }
}

#[test]
fn builtin_late_source_edit_refuses_staged_commit_and_preserves_output() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let output = scratch.0.join("package");
    prepare(&workspace, true).generate(&output).unwrap();
    let original = payload(&output);
    let prepared = prepare(&workspace, true);
    let preview = prepare(&workspace, true).preview(&output).unwrap();
    let staged = prepared
        .stage_previewed(&output, &preview.revision)
        .unwrap();
    let snapshot = workspace.generation_snapshot().unwrap();
    let input = &snapshot.inputs[0];
    let mut changed = input.bytes.clone();
    changed.extend_from_slice(b"\n<!-- external source edit -->\n");
    fs::write(&input.disk_path, &changed).unwrap();
    let error = staged.commit().unwrap_err();
    assert_eq!(
        serde_json::to_value(&error).unwrap(),
        serde_json::json!({
            "key": "backend.delivery.source_changed",
            "params": {"path": input.disk_path.display().to_string()},
        })
    );
    assert_eq!(payload(&output), original);
    assert_eq!(fs::read(&input.disk_path).unwrap(), changed);
}

#[test]
fn output_replaced_after_staging_refuses_confirmation_and_keeps_the_newer_output() {
    use crate::support::os_variants::{counter_variant, prepared};
    use autosar_config_core::target::BuildTarget;
    let scratch = Scratch::new();
    let target = BuildTarget::LinuxX64ControlledV1;
    let output = scratch.0.join("package");
    let first = || prepared(&counter_variant(false, 65535), &scratch.0, target);
    let preview = first().preview(&output).unwrap();
    let staged = first().stage_previewed(&output, &preview.revision).unwrap();
    // A valid generation of another configuration lands between staging and confirmation.
    prepared(&counter_variant(false, 4095), &scratch.0, target)
        .generate(&output)
        .unwrap();
    let newer = payload(&output);
    let error = staged.commit().unwrap_err();
    assert_eq!(message_key(&error), "backend.generation.confirmation_stale");
    assert_eq!(payload(&output), newer);
}

#[test]
fn builtin_ecu_delivers_project_license_and_preserves_kernel_notice() {
    use autosar_config_core::target::BuildTarget;

    let scratch = Scratch::new();
    let ecu = standard_with_application(&scratch.0.join("ECU"));
    let plan = ecu.saved_integration_plan().unwrap();
    for target in [
        BuildTarget::WindowsX64ControlledV1,
        BuildTarget::LinuxX64ControlledV1,
    ] {
        let output = scratch.0.join(format!("ecu-{}", target.spec().id));
        prepare_ecu_project_for_workspace(&ecu, &plan, target, true)
            .unwrap()
            .generate(&output)
            .unwrap();
        packages::assert_offline_build_readme(
            &output,
            target == BuildTarget::WindowsX64ControlledV1,
        );
        let text = fs::read_to_string(output.join("README.md")).unwrap();
        assert!(
            text.contains("CMake + Ninja + CTest")
                && text.contains("ctest --test-dir build --output-on-failure")
                && text.contains("app/` is user-owned")
                && text.contains("Apache-2.0")
                && !text.contains("ecu-tool.py")
        );
        for (name, expected) in [
            ("LICENSE", include_bytes!("../../../LICENSE").as_slice()),
            ("NOTICE", include_bytes!("../../../NOTICE").as_slice()),
        ] {
            assert_eq!(fs::read(output.join(name)).unwrap(), expected);
        }
        assert_eq!(
            fs::read(output.join("kernel/LICENSE.md")).unwrap(),
            include_bytes!("../../../third_party/freertos/LICENSE.md")
        );
    }
}

#[test]
fn builtin_ecu_handoff_preserves_user_algorithm_in_independent_reconstructed_project() {
    let scratch = Scratch::new();
    let live = scratch.0.join("Live");
    let workspace = standard_with_application(&live);
    let application = &workspace.generation_snapshot().unwrap().applications[0];
    let original = String::from_utf8(application.bytes.clone()).unwrap();
    let changed = original
        .replace(
            "Data[3] = (uint8)committed;",
            "Data[3] = (uint8)(committed + 1u);",
        )
        .into_bytes();
    assert_ne!(changed, application.bytes);
    fs::write(&application.disk_path, &changed).unwrap();
    let workspace = Workspace::open_project_manifest(&live, &scratch.0.join("cache")).unwrap();
    let plan = workspace.saved_integration_plan().unwrap();
    let output = scratch.0.join("package");
    prepare_ecu_project_for_workspace(&workspace, &plan, tooling::native_target(), true)
        .unwrap()
        .generate(&output)
        .unwrap();
    assert_eq!(
        fs::read(output.join("app/EchoApplication/EchoApplication.c")).unwrap(),
        changed
    );
    assert_eq!(fs::read(&application.disk_path).unwrap(), changed);
    let receiver = scratch.0.join("Receiver");
    let imported =
        delivery::open_handoff(&output, &receiver, &DefinitionCatalog::builtin().unwrap()).unwrap();
    let actual = imported.workspace.generation_snapshot().unwrap();
    assert_eq!(actual.applications[0].bytes, changed);
    assert!(
        fs::canonicalize(&actual.applications[0].disk_path)
            .unwrap()
            .starts_with(fs::canonicalize(&receiver).unwrap())
    );
    let receiver_plan = imported.workspace.saved_integration_plan().unwrap();
    let reproduced = scratch.0.join("reproduced");
    prepare_ecu_project_for_workspace(
        &imported.workspace,
        &receiver_plan,
        tooling::native_target(),
        true,
    )
    .unwrap()
    .generate(&reproduced)
    .unwrap();
    assert_eq!(payload(&output), payload(&reproduced));
}

#[test]
fn builtin_ecu_late_live_edit_and_resealed_snapshot_never_overwrite_user_bytes_or_prior_output() {
    let scratch = Scratch::new();
    let workspace = standard_with_application(&scratch.0.join("Live"));
    let plan = workspace.saved_integration_plan().unwrap();
    let output = scratch.0.join("package");
    prepare_ecu_project_for_workspace(&workspace, &plan, tooling::native_target(), true)
        .unwrap()
        .generate(&output)
        .unwrap();
    let original = payload(&output);
    let prepared =
        prepare_ecu_project_for_workspace(&workspace, &plan, tooling::native_target(), true)
            .unwrap();
    let preview =
        prepare_ecu_project_for_workspace(&workspace, &plan, tooling::native_target(), true)
            .unwrap()
            .preview(&output)
            .unwrap();
    let staged = prepared
        .stage_previewed(&output, &preview.revision)
        .unwrap();
    let snapshot = workspace.generation_snapshot().unwrap();
    let application = &snapshot.applications[0];
    let mut changed = application.bytes.clone();
    changed.extend_from_slice(b"\n/* external live user edit */\n");
    fs::write(&application.disk_path, &changed).unwrap();
    assert!(staged.commit().is_err());
    assert_eq!(payload(&output), original);
    assert_eq!(fs::read(&application.disk_path).unwrap(), changed);
    fs::write(
        output.join("app/EchoApplication/EchoApplication.c"),
        b"#error Altered_sealed_application_snapshot\n",
    )
    .unwrap();
    let receiver = scratch.0.join("Receiver");
    assert!(
        delivery::open_handoff(&output, &receiver, &DefinitionCatalog::builtin().unwrap()).is_err()
    );
    assert!(!receiver.exists());
    assert_eq!(fs::read(&application.disk_path).unwrap(), changed);
}

#[test]
fn builtin_handoff_rejects_forged_declared_extension_identity_without_publishing() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let output = scratch.0.join("package");
    prepare(&workspace, true).generate(&output).unwrap();
    let identity = serde_json::json!({
        "catalogId": "not-explicitly-accepted", "release": "R24-11",
        "version": "1.0.0", "sha256": "a".repeat(64),
    });
    let path = output.join(delivery::HANDOFF_PATH);
    let mut metadata: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    metadata["resourceIdentities"]["requiredExtensionDefinitions"] = serde_json::json!([identity]);
    fs::write(path, serde_json::to_vec_pretty(&metadata).unwrap()).unwrap();
    let receiver = scratch.0.join("Receiver");
    let before = workspace.generation_snapshot().unwrap();
    assert!(
        delivery::open_handoff(&output, &receiver, &DefinitionCatalog::builtin().unwrap()).is_err()
    );
    assert!(!receiver.exists());
    for input in before.inputs {
        assert_eq!(fs::read(input.disk_path).unwrap(), input.bytes);
    }
}

fn edit_standard_configuration(root: &Path, edit: impl FnOnce(&str) -> String) -> Workspace {
    let workspace = standard_named(root, "Qualified");
    workspace.saved_integration_plan().unwrap();
    let path = root.join("ecuc.arxml");
    let original = fs::read_to_string(&path).unwrap();
    let changed = edit(&original);
    assert_ne!(changed, original);
    fs::write(&path, &changed).unwrap();
    drop(workspace);
    Workspace::open_project_manifest(root, &root.join("cache")).unwrap()
}

fn assert_native_generation_rejected(workspace: &Workspace, output: &Path) {
    let before = workspace.generation_snapshot().unwrap();
    let prior_output = output.exists().then(|| payload(output));
    let rejected = match workspace.saved_integration_plan() {
        Err(_) => true,
        Ok(plan) => match autosar_config_core::prepared::prepare_ecu_project_for_workspace(
            workspace,
            &plan,
            tooling::native_target(),
            true,
        ) {
            Err(_) => true,
            Ok(prepared) => prepared.generate(output).is_err(),
        },
    };
    assert!(
        rejected,
        "Unqualified target consumers must not produce native sources"
    );
    if let Some(prior) = prior_output {
        assert_eq!(payload(output), prior);
    } else {
        assert!(!output.exists());
    }
    for input in before.inputs {
        assert_eq!(fs::read(input.disk_path).unwrap(), input.bytes);
    }
}

fn ecuc_module<'a, 'input>(
    document: &'a roxmltree::Document<'input>,
    name: &str,
) -> roxmltree::Node<'a, 'input> {
    document
        .descendants()
        .find(|node| {
            node.is_element()
                && node.tag_name().name() == "ECUC-MODULE-CONFIGURATION-VALUES"
                && node.children().any(|child| {
                    child.tag_name().name() == "SHORT-NAME" && child.text() == Some(name)
                })
        })
        .unwrap()
}

#[test]
fn builtin_ecu_generation_rejects_unknown_container_inside_consumed_com_module() {
    let scratch = Scratch::new();
    let workspace = edit_standard_configuration(&scratch.0.join("Live"), |original| {
        let document = roxmltree::Document::parse(original).unwrap();
        let module = ecuc_module(&document, "Com");
        let containers = module
            .children()
            .find(|node| node.is_element() && node.tag_name().name() == "CONTAINERS")
            .unwrap();
        let end = containers.range().end - "</CONTAINERS>".len();
        let mut changed = original.to_owned();
        changed.insert_str(end, "<ECUC-CONTAINER-VALUE><SHORT-NAME>UnqualifiedConsumer</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/Com/UnmodeledConsumer</DEFINITION-REF></ECUC-CONTAINER-VALUE>");
        changed
    });
    assert_native_generation_rejected(&workspace, &scratch.0.join("output"));
}

#[test]
fn builtin_ecu_generation_qualifies_referenced_clock_semantics_and_module_edition() {
    let scratch = Scratch::new();
    for unsupported_edition in [false, true] {
        let root = scratch.0.join(if unsupported_edition {
            "edition"
        } else {
            "clock"
        });
        let workspace = edit_standard_configuration(&root, |original| {
            let document = roxmltree::Document::parse(original).unwrap();
            let module = ecuc_module(&document, "Mcu");
            let mut changed = original.to_owned();
            if unsupported_edition {
                let edition = module
                    .children()
                    .find(|node| node.is_element() && node.tag_name().name() == "ECUC-DEF-EDITION")
                    .unwrap();
                changed.replace_range(
                    edition.range(),
                    "<ECUC-DEF-EDITION>4.9.0</ECUC-DEF-EDITION>",
                );
            } else {
                let cpu_clock = document
                    .descendants()
                    .find(|node| {
                        node.is_element()
                            && node.tag_name().name() == "ECUC-REFERENCE-VALUE"
                            && node.children().any(|child| {
                                child.tag_name().name() == "DEFINITION-REF"
                                    && child
                                        .text()
                                        .is_some_and(|value| value.ends_with("/CanCpuClockRef"))
                            })
                    })
                    .unwrap();
                let path = cpu_clock
                    .children()
                    .find(|node| node.is_element() && node.tag_name().name() == "VALUE-REF")
                    .unwrap()
                    .text()
                    .unwrap();
                let reference = module
                    .descendants()
                    .find(|node| {
                        node.is_element()
                            && node.tag_name().name() == "ECUC-CONTAINER-VALUE"
                            && node.children().any(|child| {
                                child.tag_name().name() == "SHORT-NAME"
                                    && child.text() == path.rsplit('/').next()
                            })
                    })
                    .unwrap();
                let parameters = reference
                    .children()
                    .find(|node| node.is_element() && node.tag_name().name() == "PARAMETER-VALUES")
                    .unwrap();
                let end = parameters.range().end - "</PARAMETER-VALUES>".len();
                changed.insert_str(end, "<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/Mcu/McuModuleConfiguration/McuClockSettingConfig/McuClockReferencePoint/UnknownClockPolicy</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>");
            }
            changed
        });
        assert_native_generation_rejected(
            &workspace,
            &scratch.0.join(if unsupported_edition {
                "edition-output"
            } else {
                "clock-output"
            }),
        );
    }
}

#[test]
fn builtin_ecu_generation_preserves_unrelated_retained_module_without_blocking_target() {
    let scratch = Scratch::new();
    let workspace = edit_standard_configuration(&scratch.0.join("Live"), |original| {
        let document = roxmltree::Document::parse(original).unwrap();
        let module = ecuc_module(&document, "Mcu");
        let name = module
            .children()
            .find(|node| node.is_element() && node.tag_name().name() == "SHORT-NAME")
            .unwrap();
        let edition = module
            .children()
            .find(|node| node.is_element() && node.tag_name().name() == "ECUC-DEF-EDITION")
            .unwrap();
        let range = module.range();
        let mut retained = original[range.clone()].to_owned();
        for (span, value) in [
            (
                edition.range(),
                "<ECUC-DEF-EDITION>4.9.0</ECUC-DEF-EDITION>",
            ),
            (name.range(), "<SHORT-NAME>RetainedMcu</SHORT-NAME>"),
        ] {
            retained.replace_range(span.start - range.start..span.end - range.start, value);
        }
        let mut changed = original.to_owned();
        changed.insert_str(range.end, &retained);
        changed
    });
    let before = workspace.generation_snapshot().unwrap();
    let plan = workspace.saved_integration_plan().unwrap();
    let output = scratch.0.join("output");
    autosar_config_core::prepared::prepare_ecu_project_for_workspace(
        &workspace,
        &plan,
        tooling::native_target(),
        true,
    )
    .unwrap()
    .generate(&output)
    .unwrap();
    let imported = delivery::open_handoff(
        &output,
        &scratch.0.join("Receiver"),
        &DefinitionCatalog::builtin().unwrap(),
    )
    .unwrap();
    let actual = imported.workspace.generation_snapshot().unwrap();
    let expected: BTreeMap<_, _> = before
        .inputs
        .iter()
        .map(|input| (&input.logical_path, &input.bytes))
        .collect();
    let received: BTreeMap<_, _> = actual
        .inputs
        .iter()
        .map(|input| (&input.logical_path, &input.bytes))
        .collect();
    assert_eq!(received, expected);
    for input in before.inputs {
        assert_eq!(fs::read(input.disk_path).unwrap(), input.bytes);
    }
}

fn reject_core_change_with_prior_output(edit: impl FnOnce(&str) -> String) {
    let scratch = Scratch::new();
    let root = scratch.0.join("Live");
    let workspace = standard_named(&root, "CorePolicy");
    let plan = workspace.saved_integration_plan().unwrap();
    let output = scratch.0.join("output");
    autosar_config_core::prepared::prepare_ecu_project_for_workspace(
        &workspace,
        &plan,
        tooling::native_target(),
        true,
    )
    .unwrap()
    .generate(&output)
    .unwrap();
    let path = root.join("ecuc.arxml");
    let original = fs::read_to_string(&path).unwrap();
    let changed = edit(&original);
    assert_ne!(changed, original);
    fs::write(&path, &changed).unwrap();
    drop(workspace);
    let workspace = Workspace::open_project_manifest(&root, &scratch.0.join("cache")).unwrap();
    assert_native_generation_rejected(&workspace, &output);
    assert_eq!(fs::read_to_string(path).unwrap(), changed);
}

fn core_id_parameter<'a, 'input>(
    document: &'a roxmltree::Document<'input>,
) -> roxmltree::Node<'a, 'input> {
    document
        .descendants()
        .find(|node| {
            node.is_element()
                && node.tag_name().name() == "ECUC-NUMERICAL-PARAM-VALUE"
                && node.children().any(|child| {
                    child.tag_name().name() == "DEFINITION-REF"
                        && child
                            .text()
                            .is_some_and(|value| value.ends_with("/EcucCoreId"))
                })
        })
        .unwrap()
}

#[test]
fn builtin_ecu_generation_rejects_definition_valid_nonzero_core_without_replacing_output() {
    reject_core_change_with_prior_output(|original| {
        let document = roxmltree::Document::parse(original).unwrap();
        let parameter = core_id_parameter(&document);
        let definition = parameter
            .children()
            .find(|node| node.is_element() && node.tag_name().name() == "DEFINITION-REF")
            .unwrap()
            .text()
            .unwrap();
        let catalog = DefinitionCatalog::builtin().unwrap();
        let kind = catalog.get(definition).unwrap().kind.unwrap();
        catalog
            .validate_value(
                definition,
                &autosar_config_core::project_model::TypedValue {
                    kind,
                    lexeme: "1".into(),
                },
            )
            .unwrap();
        let value = parameter
            .children()
            .find(|node| node.is_element() && node.tag_name().name() == "VALUE")
            .unwrap();
        let mut changed = original.to_owned();
        changed.replace_range(value.range(), "<VALUE>1</VALUE>");
        changed
    });
}

#[test]
fn builtin_ecu_generation_rejects_second_core_zero_without_replacing_output() {
    reject_core_change_with_prior_output(|original| {
        let document = roxmltree::Document::parse(original).unwrap();
        let parameter = core_id_parameter(&document);
        let core = parameter
            .ancestors()
            .find(|node| node.is_element() && node.tag_name().name() == "ECUC-CONTAINER-VALUE")
            .unwrap();
        let name = core
            .children()
            .find(|node| node.is_element() && node.tag_name().name() == "SHORT-NAME")
            .unwrap();
        let range = core.range();
        let mut second = original[range.clone()].to_owned();
        second.replace_range(
            name.range().start - range.start..name.range().end - range.start,
            "<SHORT-NAME>SecondCoreZero</SHORT-NAME>",
        );
        let mut changed = original.to_owned();
        changed.insert_str(range.end, &second);
        changed
    });
}

#[test]
fn generation_refusal_serializes_stable_key_and_verbatim_owner_path() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let owner_dir = scratch.0.join("用户 {{name}}");
    fs::create_dir(&owner_dir).unwrap();
    fs::write(owner_dir.join("notes.txt"), b"owner bytes").unwrap();
    let error = prepare(&workspace, true).preview(&owner_dir).unwrap_err();
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        serde_json::json!({
            "key": "backend.generation.output_inventory_missing",
            "params": {"path": owner_dir.display().to_string()},
        })
    );
    assert_eq!(
        fs::read(owner_dir.join("notes.txt")).unwrap(),
        b"owner bytes"
    );
}

#[test]
fn legacy_ecu_regeneration_preserves_unowned_common_directory() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let output = scratch.0.join("legacy-ecu");
    fs::create_dir(&output).unwrap();
    fs::write(output.join("CMakeLists.txt"), "# Previous output\n").unwrap();
    fs::write(output.join("target.json"), "{}").unwrap();
    let project = || prepare(&workspace, false);
    let preview = project().preview(&output).unwrap();
    let staged = project()
        .stage_previewed(&output, &preview.revision)
        .unwrap();
    let common = output.join("common");
    fs::create_dir_all(common.join("build")).unwrap();
    let user_file = common.join("build/compile_commands.json");
    fs::write(&user_file, "[]\n").unwrap();
    let before = payload(&output);
    let expected = serde_json::json!({
        "key": "backend.generation.output_inventory_missing",
        "params": {"path": common.display().to_string()},
    });
    let error = project().preview(&output).unwrap_err();
    assert_eq!(serde_json::to_value(error).unwrap(), expected);
    let error = staged.commit().unwrap_err();
    assert_eq!(serde_json::to_value(error).unwrap(), expected);
    assert_eq!(payload(&output), before);
}

#[test]
fn prepared_source_change_keeps_localized_identity_and_existing_payload() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let output = scratch.0.join("package");
    prepare(&workspace, true).generate(&output).unwrap();
    let original = payload(&output);
    let source = workspace.generation_snapshot().unwrap().inputs[0]
        .disk_path
        .clone();
    let prepared = prepare(&workspace, true);
    let mut changed = fs::read(&source).unwrap();
    changed.extend_from_slice(b"\n<!-- external source evidence -->\n");
    fs::write(&source, &changed).unwrap();
    let error = prepared.generate(&output).unwrap_err();
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        serde_json::json!({
            "key": "backend.delivery.source_changed",
            "params": {"path": source.display().to_string()},
        })
    );
    assert_eq!(payload(&output), original);
    assert_eq!(fs::read(source).unwrap(), changed);
}

#[test]
fn source_only_import_refusal_keeps_localized_contract_and_package_bytes() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let output = scratch.0.join("package");
    prepare(&workspace, false).generate(&output).unwrap();
    let original = payload(&output);
    let receiver = scratch.0.join("Receiver");
    let error =
        match delivery::open_handoff(&output, &receiver, &DefinitionCatalog::builtin().unwrap()) {
            Err(error) => error,
            Ok(_) => panic!("Source-only output must not be accepted as an explicit handoff"),
        };
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        serde_json::json!({
            "key": "backend.delivery.explicit_handoff_required",
            "params": {},
        })
    );
    assert!(!receiver.exists());
    assert_eq!(payload(&output), original);
}

#[test]
fn product_message_consumption_does_not_change_preparation_or_fixed_readme_bytes() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let before = prepare(&workspace, true);
    let fingerprint = before.fingerprint().to_owned();
    let bytes = before.into_files();
    let readme = &bytes
        .iter()
        .find(|(path, _)| path == "README.md")
        .unwrap()
        .1;
    assert!(
        std::str::from_utf8(readme)
            .unwrap()
            .contains("CMake + Ninja + CTest")
    );
    let refused_output = scratch.0.join("owned-output");
    fs::create_dir(&refused_output).unwrap();
    fs::write(refused_output.join("用户.txt"), b"owner bytes").unwrap();
    let error = prepare(&workspace, true)
        .preview(&refused_output)
        .unwrap_err();
    let descriptor = serde_json::to_value(error).unwrap();
    assert_eq!(
        descriptor["key"],
        "backend.generation.output_inventory_missing"
    );
    let after = prepare(&workspace, true);
    assert_eq!(after.fingerprint(), fingerprint);
    assert_eq!(after.into_files(), bytes);
}

#[test]
fn preflight_logs_keep_structured_envelopes_and_verbatim_external_evidence() {
    use autosar_config_core::LocalizedText;
    use autosar_config_core::prepared::{PreflightReport, PreflightStatus};
    let evidence = "工具 {{key}}: ERROR C123\r\n原始 stderr\n";
    let report = PreflightReport {
        status: PreflightStatus::Failed,
        fingerprint: "unchanged-machine-identity".into(),
        logs: vec![
            autosar_config_core::product_message!(
                "backend.prepared.preflight_capture_directory",
                "path" => "D:/用户/{{tool}}",
            ),
            LocalizedText::from(evidence),
        ],
    };
    let serialized = serde_json::to_value(report).unwrap();
    assert_eq!(serialized["fingerprint"], "unchanged-machine-identity");
    assert_eq!(
        serialized["logs"][0],
        serde_json::json!({
            "key": "backend.prepared.preflight_capture_directory",
            "params": {"path": "D:/用户/{{tool}}"},
        })
    );
    assert_eq!(serialized["logs"][1], evidence);
}

fn message_key(error: &autosar_config_core::LocalizedText) -> &str {
    match error {
        autosar_config_core::LocalizedText::Message(message) => &message.key,
        other => panic!("{other:?}"),
    }
}

#[test]
fn unsupported_project_identities_are_refused_without_loading_or_rewriting() {
    let scratch = Scratch::new();
    let live = scratch.0.join("Live");
    drop(standard_named(&live, "Unsupported"));
    let manifest_path = live.join("Unsupported.autra");
    let current = fs::read(&manifest_path).unwrap();
    let current_value: serde_json::Value = serde_json::from_slice(&current).unwrap();
    assert_eq!(
        current_value["profileHint"],
        autosar_config_core::integration::PROFILE
    );
    let slot = current_value["applicationInputs"][0]["producerSlot"]
        .as_str()
        .unwrap()
        .to_owned();
    let instance = slot.split_once(':').unwrap().1.to_owned();
    for profile in ["", "unknown-profile-v1"] {
        let mut value = current_value.clone();
        value["profileHint"] = profile.into();
        let bytes = serde_json::to_vec_pretty(&value).unwrap();
        fs::write(&manifest_path, &bytes).unwrap();
        let error = Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache"))
            .err()
            .unwrap();
        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({
                "key": "backend.arxml.project.profile_unsupported",
                "params": {"profile": profile},
            })
        );
        assert_eq!(fs::read(&manifest_path).unwrap(), bytes);
    }
    for invalid_slot in [
        "foreign-slot".to_owned(),
        format!("unknown-profile-v1:{instance}"),
    ] {
        let mut value = current_value.clone();
        value["applicationInputs"][0]["producerSlot"] = invalid_slot.into();
        let bytes = serde_json::to_vec_pretty(&value).unwrap();
        fs::write(&manifest_path, &bytes).unwrap();
        let error = Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache"))
            .err()
            .unwrap();
        assert_eq!(
            message_key(&error),
            "backend.arxml.project.application_slot_or_path_invalid"
        );
        assert_eq!(fs::read(&manifest_path).unwrap(), bytes);
    }
    for version in [0, 3, 99] {
        let mut value = current_value.clone();
        value["formatVersion"] = version.into();
        let bytes = serde_json::to_vec_pretty(&value).unwrap();
        fs::write(&manifest_path, &bytes).unwrap();
        let error = Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache"))
            .err()
            .unwrap();
        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({
                "key": "backend.arxml.project.format_version_unsupported",
                "params": {"version": version.to_string()},
            })
        );
        assert_eq!(fs::read(&manifest_path).unwrap(), bytes);
    }
    fs::write(&manifest_path, &current).unwrap();
    Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache")).unwrap();
}

#[test]
fn legacy_manifest_defaults_optional_fields_and_retains_application_bindings() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let source = workspace.project_manifest_path().unwrap();
    let path = source.with_file_name("workbench-project.json");
    let mut legacy: serde_json::Value = serde_json::from_slice(&fs::read(source).unwrap()).unwrap();
    let current = workspace.project_manifest().unwrap();
    legacy["formatVersion"] = 1.into();
    for key in ["name", "$schema", "delivery", "layers"] {
        legacy.as_object_mut().unwrap().remove(key);
    }
    let legacy = serde_json::to_vec_pretty(&legacy).unwrap();
    fs::write(&path, &legacy).unwrap();
    let opened = Workspace::open_project_manifest(&path, &scratch.0.join("cache")).unwrap();
    let upgraded = opened.project_manifest().unwrap();
    assert_eq!(upgraded.format_version, current.format_version);
    assert!(upgraded.delivery.is_none());
    assert!(upgraded.layers.is_none());
    assert_eq!(upgraded.inputs, current.inputs);
    assert_eq!(upgraded.application_inputs, current.application_inputs);
    assert_eq!(fs::read(path).unwrap(), legacy);
    opened.saved_integration_plan().unwrap();
}

#[test]
fn unsupported_delivery_profiles_are_refused_before_import() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let output = scratch.0.join("package");
    prepare(&workspace, true).generate(&output).unwrap();
    let path = output.join(delivery::HANDOFF_PATH);
    let mut metadata: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    metadata["profileId"] = "unknown-profile-v1".into();
    fs::write(path, serde_json::to_vec_pretty(&metadata).unwrap()).unwrap();
    assert_unsupported_package(&output, &scratch.0.join("Receiver"));

    let output = scratch.0.join("non-ecu-package");
    prepare(&workspace, true).generate(&output).unwrap();
    let mut target: serde_json::Value =
        serde_json::from_slice(&fs::read(output.join("target.json")).unwrap()).unwrap();
    target["profile"] = "unknown".into();
    fs::write(
        output.join("target.json"),
        serde_json::to_vec_pretty(&target).unwrap(),
    )
    .unwrap();
    assert_unsupported_package(&output, &scratch.0.join("NonEcuReceiver"));
}

#[test]
fn unsupported_handoff_formats_are_refused_by_identity_without_rewriting() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("Live"));
    let refuse = |package: &Path, receiver: &Path| {
        let before = package_tree(package);
        let error =
            delivery::open_handoff(package, receiver, &DefinitionCatalog::builtin().unwrap())
                .err()
                .unwrap();
        assert_eq!(
            delivery::require_current_format(package).unwrap_err(),
            error
        );
        assert!(!receiver.exists());
        assert_eq!(package_tree(package), before);
        error
    };
    let root_only = scratch.0.join("root-only");
    fs::create_dir(&root_only).unwrap();
    fs::write(
        root_only.join("handoff.json"),
        serde_json::to_vec(&serde_json::json!({"format": "unknown"})).unwrap(),
    )
    .unwrap();
    let error = refuse(&root_only, &scratch.0.join("root-only-receiver"));
    assert_eq!(
        message_key(&error),
        "backend.delivery.explicit_handoff_required"
    );

    let package = scratch.0.join("unknown");
    prepare(&workspace, true).generate(&package).unwrap();
    let path = package.join("meta/handoff.json");
    let mut metadata: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    metadata["format"] = "autosar-workbench-handoff-v99".into();
    fs::write(&path, serde_json::to_vec_pretty(&metadata).unwrap()).unwrap();
    let error = refuse(&package, &scratch.0.join("unknown-receiver"));
    assert_eq!(
        message_key(&error),
        "backend.project.handoff_format_unsupported"
    );
}

fn assert_unsupported_package(output: &Path, receiver: &Path) {
    let before = payload(output);
    let error = delivery::open_handoff(output, receiver, &DefinitionCatalog::builtin().unwrap())
        .err()
        .unwrap();
    assert_eq!(
        message_key(&error),
        "backend.delivery.native_identity_unsupported"
    );
    assert!(!receiver.exists());
    assert_eq!(payload(output), before);
}

#[test]
fn embedded_assets_are_sorted_and_bind_source_bytes() {
    use autosar_config_core::resources::AssetInventory;
    use sha2::{Digest, Sha256};

    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let inventory = AssetInventory::embedded();
    assert!(
        inventory
            .entries()
            .windows(2)
            .all(|pair| pair[0].relative_path < pair[1].relative_path)
    );
    assert!(
        inventory
            .get("runtime/bsw/diag/Det/include/Det_MemMap.h.in")
            .is_some()
    );
    for retired in [
        "runtime/bsw/diag/Det/include/Det_MemMap.h",
        "runtime/ecu/include/Det_Externals.h",
        "runtime/ecu/src/Ecu_DetCallout.c",
    ] {
        assert!(inventory.get(retired).is_none(), "{retired}");
    }
    for asset in inventory.entries() {
        let bytes = fs::read(root.join(asset.relative_path)).unwrap();
        assert_eq!(
            asset.sha256,
            hex::encode(Sha256::digest(&bytes)),
            "{}",
            asset.relative_path
        );
        assert_eq!(asset.bytes, bytes, "{}", asset.relative_path);
    }
}
