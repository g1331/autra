//! Historical/future project manifest compatibility, explicit rejection,
//! and delivery contract regressions (ADR 0035).
use super::*;
use crate::support::generated_packages::{prepare, standard_named};
use autosar_config_core::Workspace;
use autosar_config_core::arxml::{
    DeliveryMode, ProjectDeliveryDefaults, resolve_project_manifest_path,
};
use autosar_config_core::definitions::DefinitionCatalog;
use autosar_config_core::generator::delivery;
use autosar_config_core::integration::{GENDATA_MANIFEST_PATH, INTEGRATION_PATH};
use autosar_config_core::prepared::prepare_ecu_project_for_workspace_mode;
use autosar_config_core::report::{VALIDATION_REPORT_FORMAT_VERSION, VALIDATION_REPORT_SCHEMA};
use autosar_config_core::target::BuildTarget;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

fn fixture_bytes(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/format-compat")
        .join(name);
    fs::read(&path).unwrap_or_else(|error| panic!("read fixture {}: {error}", path.display()))
}

fn snapshot_tree(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut files = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            let meta = fs::symlink_metadata(&path).unwrap();
            if meta.is_dir() {
                stack.push(path);
            } else {
                let rel = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                files.insert(rel, fs::read(&path).unwrap());
            }
        }
    }
    files
}

fn seed_standard_ecu_sources(dir: &Path, name: &str, initialize_application: bool) {
    let preview = Workspace::preview_project_creation(dir, name, "standard-ecu").unwrap();
    let mut workspace = Workspace::create_project_previewed(&preview).unwrap();
    if initialize_application {
        let init = workspace.preview_application_initialization().unwrap();
        workspace.initialize_application_previewed(&init).unwrap();
    }
    let generated_manifest = workspace.project_manifest_path().unwrap().to_path_buf();
    drop(workspace);
    fs::remove_file(generated_manifest).unwrap();
}

fn message_wire(error: &autosar_config_core::LocalizedText) -> serde_json::Value {
    serde_json::to_value(error).unwrap()
}

fn message_key(error: &autosar_config_core::LocalizedText) -> String {
    message_wire(error)["key"]
        .as_str()
        .unwrap_or_default()
        .to_owned()
}

#[test]
fn v0_1_legacy_manifest_fixture_loads_losslessly_without_mutating_disk_and_supports_explicit_save_as()
 {
    let scratch = Scratch::new();
    let dir = scratch.0.join("LegacyV01");
    seed_standard_ecu_sources(&dir, "LegacyV01", true);

    let fixture = fixture_bytes("v0_1_workbench_project_v1.json");
    let manifest_path = dir.join("workbench-project.json");
    fs::write(&manifest_path, &fixture).unwrap();
    let before = snapshot_tree(&dir);

    let cache = scratch.0.join("cache");
    // Directory resolution falls back cleanly to legacy workbench-project.json.
    assert_eq!(
        fs::canonicalize(resolve_project_manifest_path(&dir).unwrap()).unwrap(),
        fs::canonicalize(&manifest_path).unwrap()
    );

    // Load via explicit file path and via project directory.
    let from_file = Workspace::open_project_manifest(&manifest_path, &cache).unwrap();
    let from_dir = Workspace::open_project_manifest(&dir, &cache).unwrap();
    for opened in [&from_file, &from_dir] {
        let manifest = opened.project_manifest().unwrap();
        assert_eq!(manifest.format_version, 2);
        assert!(manifest.name.is_none());
        assert!(manifest.layers.is_none());
        assert!(manifest.delivery.is_none());
        assert_eq!(
            opened.default_delivery_mode(),
            DeliveryMode::StandaloneVirtualEcu
        );
        assert_eq!(manifest.inputs.len(), 7);
        assert_eq!(manifest.application_inputs.len(), 1);
        opened.saved_integration_plan().unwrap();

        let report = opened.validation_report().unwrap();
        assert_eq!(report.format_version, VALIDATION_REPORT_FORMAT_VERSION);
        assert_eq!(report.schema, VALIDATION_REPORT_SCHEMA);
        assert!(report.passed);
    }

    // Opening, inspecting, validating, and planning never modify the on-disk v0.1 files.
    assert_eq!(fs::read(&manifest_path).unwrap(), fixture);
    assert_eq!(snapshot_tree(&dir), before);

    // Explicit Save-As upgrades into a new empty directory while leaving the original untouched.
    let migrated_dir = scratch.0.join("MigratedV01");
    let save_as_preview = from_file.preview_save_as_project(&migrated_dir).unwrap();
    let migrated = from_file
        .save_as_project_previewed(&save_as_preview)
        .unwrap();
    let migrated_manifest_path = migrated.project_manifest_path().unwrap();
    assert!(
        migrated_manifest_path
            .extension()
            .is_some_and(|ext| ext == "autra")
    );
    let migrated_json: serde_json::Value =
        serde_json::from_slice(&fs::read(migrated_manifest_path).unwrap()).unwrap();
    assert_eq!(migrated_json["formatVersion"], 2);
    assert_eq!(snapshot_tree(&dir), before);
}

#[test]
fn v0_2_manifest_fixtures_default_delivery_mode_preserve_minor_fields_and_verify_delivery_contracts()
 {
    let scratch = Scratch::new();
    let cache = scratch.0.join("cache");

    // 1. v0.2 `.autra` with delivery paths but without `delivery.mode` defaults to standalone-virtual-ecu.
    let dir_a = scratch.0.join("CompatV02Ecu");
    seed_standard_ecu_sources(&dir_a, "CompatV02Ecu", true);
    let fixture_a = fixture_bytes("v0_2_no_delivery_mode.autra");
    let manifest_a = dir_a.join("CompatV02Ecu.autra");
    fs::write(&manifest_a, &fixture_a).unwrap();
    let before_a = snapshot_tree(&dir_a);

    let ws_a = Workspace::open_project_manifest(&manifest_a, &cache).unwrap();
    assert_eq!(
        ws_a.project_delivery_defaults(),
        Some(&ProjectDeliveryDefaults {
            mode: None,
            output_dir: Some("out/ecu-src".into()),
            build_dir: Some("out/ecu-build".into()),
            with_app_tests: None,
            external_sdk: None,
        })
    );
    assert_eq!(
        ws_a.default_delivery_mode(),
        DeliveryMode::StandaloneVirtualEcu
    );
    assert_eq!(snapshot_tree(&dir_a), before_a);

    // Verify all delivery metadata contract identifiers for both standalone and config-only modes.
    let plan_a = ws_a.saved_integration_plan().unwrap();
    let standalone_out = scratch.0.join("out-standalone");
    prepare_ecu_project_for_workspace_mode(
        &ws_a,
        &plan_a,
        BuildTarget::LinuxX64ControlledV1,
        DeliveryMode::StandaloneVirtualEcu,
        true,
    )
    .unwrap()
    .generate(&standalone_out)
    .unwrap();

    let contract: serde_json::Value =
        serde_json::from_slice(&fs::read(standalone_out.join("meta/contract.json")).unwrap())
            .unwrap();
    assert_eq!(contract["format"], "autosar-component-contract-v2");
    let integration: serde_json::Value =
        serde_json::from_slice(&fs::read(standalone_out.join(INTEGRATION_PATH)).unwrap()).unwrap();
    assert_eq!(integration["format"], "autosar-ecu-integration-v4");
    assert_eq!(integration["plan"]["formatVersion"], 4);
    assert_eq!(integration["deliveryMode"], "standalone-virtual-ecu");
    let handoff: serde_json::Value =
        serde_json::from_slice(&fs::read(standalone_out.join(delivery::HANDOFF_PATH)).unwrap())
            .unwrap();
    assert_eq!(handoff["format"], delivery::FORMAT);
    assert_eq!(handoff["format"], "autosar-workbench-handoff-v5");
    let target: serde_json::Value =
        serde_json::from_slice(&fs::read(standalone_out.join("target.json")).unwrap()).unwrap();
    assert_eq!(target["format"], "autosar-build-target-v4");
    assert_eq!(target["hostBatchProtocol"], "HostBatchV2");

    // 2. v0.2 `.autra` with `delivery.mode: "config-only"` and unknown minor top-level fields.
    let dir_b = scratch.0.join("CompatV02MinorExt");
    seed_standard_ecu_sources(&dir_b, "CompatV02MinorExt", false);
    let fixture_b = fixture_bytes("v0_2_future_minor_fields.autra");
    let manifest_b = dir_b.join("CompatV02MinorExt.autra");
    fs::write(&manifest_b, &fixture_b).unwrap();
    let before_b = snapshot_tree(&dir_b);

    let ws_b = Workspace::open_project_manifest(&manifest_b, &cache).unwrap();
    assert_eq!(ws_b.default_delivery_mode(), DeliveryMode::ConfigOnly);
    let parsed_b = ws_b.project_manifest().unwrap();
    assert_eq!(
        parsed_b.schema.as_deref(),
        Some("https://autra.dev/schemas/project-v2.json")
    );
    assert_eq!(
        parsed_b.extra.get("futureOptionalFlag"),
        Some(&serde_json::json!(true))
    );
    assert_eq!(
        parsed_b.extra.get("futureMinorRetention"),
        Some(&serde_json::json!({"owner": "team-delivery", "revision": 7}))
    );
    assert_eq!(snapshot_tree(&dir_b), before_b);

    // Config-only generation succeeds without application initialization and emits gendata-manifest-v1.
    let plan_b = ws_b.saved_integration_plan().unwrap();
    let config_only_out = scratch.0.join("out-config-only");
    prepare_ecu_project_for_workspace_mode(
        &ws_b,
        &plan_b,
        BuildTarget::LinuxX64ControlledV1,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .generate(&config_only_out)
    .unwrap();
    let gendata: serde_json::Value =
        serde_json::from_slice(&fs::read(config_only_out.join(GENDATA_MANIFEST_PATH)).unwrap())
            .unwrap();
    assert_eq!(gendata["format"], "autosar-gendata-manifest-v1");
    assert_eq!(gendata["deliveryMode"], "config-only");
    assert!(!config_only_out.join("target.json").exists());

    // Save-As retains unknown top-level fields and delivery defaults without mutating original directory.
    let copied_dir = scratch.0.join("CopiedMinorExt");
    let preview = ws_b.preview_save_as_project(&copied_dir).unwrap();
    let copied = ws_b.save_as_project_previewed(&preview).unwrap();
    let copied_json: serde_json::Value =
        serde_json::from_slice(&fs::read(copied.project_manifest_path().unwrap()).unwrap())
            .unwrap();
    assert_eq!(copied_json["futureOptionalFlag"], serde_json::json!(true));
    assert_eq!(
        copied_json["futureMinorRetention"],
        serde_json::json!({"owner": "team-delivery", "revision": 7})
    );
    assert_eq!(copied_json["delivery"]["mode"], "config-only");
    assert_eq!(snapshot_tree(&dir_b), before_b);
}

#[test]
fn unsupported_old_future_and_malformed_manifest_fixtures_are_explicitly_rejected_without_disk_writes()
 {
    let scratch = Scratch::new();
    let cache = scratch.0.join("cache");

    let version_cases = [
        ("unsupported_v0_too_old.json", "workbench-project.json", "0"),
        (
            "unsupported_v1_with_layers.json",
            "workbench-project.json",
            "1",
        ),
        (
            "unsupported_v99_future_format.autra",
            "FutureProject.autra",
            "99",
        ),
        (
            "unsupported_schema_version_99.autra",
            "FutureSchema.autra",
            "99",
        ),
    ];

    for (fixture_name, target_file, expected_version) in version_cases {
        let dir = scratch.0.join(fixture_name.replace('.', "_"));
        fs::create_dir_all(&dir).unwrap();
        let bytes = fixture_bytes(fixture_name);
        let path = dir.join(target_file);
        fs::write(&path, &bytes).unwrap();
        let before = snapshot_tree(&dir);

        let error = Workspace::open_project_manifest(&path, &cache)
            .err()
            .unwrap_or_else(|| panic!("{fixture_name} should be rejected"));
        assert_eq!(
            message_wire(&error),
            serde_json::json!({
                "key": "backend.arxml.project.format_version_unsupported",
                "params": {"version": expected_version},
            }),
            "{fixture_name}"
        );
        let rendered = error.to_string();
        assert!(
            rendered.contains("unchanged")
                && rendered.contains("Upgrade Autra")
                && rendered.contains("ARXML"),
            "{fixture_name}: missing clear user guidance: {rendered}"
        );
        assert_eq!(
            fs::read(&path).unwrap(),
            bytes,
            "{fixture_name}: disk bytes modified"
        );
        assert_eq!(snapshot_tree(&dir), before, "{fixture_name}: tree modified");
    }

    let schema_cases = [
        ("invalid_unknown_input_field.autra", "unexpectedField"),
        ("invalid_delivery_mode.autra", "bare-metal-unknown"),
    ];
    for (fixture_name, expected_detail) in schema_cases {
        let dir = scratch.0.join(fixture_name.replace('.', "_"));
        fs::create_dir_all(&dir).unwrap();
        let bytes = fixture_bytes(fixture_name);
        let path = dir.join("Project.autra");
        fs::write(&path, &bytes).unwrap();
        let before = snapshot_tree(&dir);

        let error = Workspace::open_project_manifest(&path, &cache)
            .err()
            .unwrap_or_else(|| panic!("{fixture_name} should be rejected"));
        assert_eq!(
            message_key(&error),
            "backend.arxml.project.manifest_schema_invalid",
            "{fixture_name}"
        );
        let detail = message_wire(&error)["params"]["detail"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        assert!(
            detail.contains(expected_detail),
            "{fixture_name}: detail should mention {expected_detail}, got: {detail}"
        );
        let rendered = error.to_string();
        assert!(
            rendered.contains("unchanged") && rendered.contains("ARXML"),
            "{fixture_name}: missing clear user guidance: {rendered}"
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert_eq!(snapshot_tree(&dir), before);
    }

    // Unsupported profileHint and declaredRelease
    let profile_dir = scratch.0.join("unsupported_profile");
    fs::create_dir_all(&profile_dir).unwrap();
    let profile_bytes = fixture_bytes("unsupported_profile.autra");
    let profile_path = profile_dir.join("UnsupportedProfile.autra");
    fs::write(&profile_path, &profile_bytes).unwrap();
    let profile_err = Workspace::open_project_manifest(&profile_path, &cache)
        .err()
        .unwrap();
    assert_eq!(
        message_wire(&profile_err),
        serde_json::json!({
            "key": "backend.arxml.project.profile_unsupported",
            "params": {"profile": "multicore-ecu-v9"},
        })
    );
    assert_eq!(fs::read(&profile_path).unwrap(), profile_bytes);

    let release_dir = scratch.0.join("unsupported_release");
    fs::create_dir_all(&release_dir).unwrap();
    let release_bytes = fixture_bytes("unsupported_release.autra");
    let release_path = release_dir.join("UnsupportedRelease.autra");
    fs::write(&release_path, &release_bytes).unwrap();
    let release_err = Workspace::open_project_manifest(&release_path, &cache)
        .err()
        .unwrap();
    assert_eq!(
        message_key(&release_err),
        "backend.arxml.project.manifest_release_or_inputs_invalid"
    );
    assert_eq!(fs::read(&release_path).unwrap(), release_bytes);
}

#[test]
fn unsupported_handoff_target_and_catalog_versions_are_rejected_without_modifying_disk() {
    let scratch = Scratch::new();
    let live = scratch.0.join("LiveEcu");
    let workspace = standard_named(&live, "LiveEcu");
    let catalog = DefinitionCatalog::builtin().unwrap();

    // 1. Old or future handoff format in meta/handoff.json.
    for bad_format in [
        "autosar-workbench-handoff-v4",
        "autosar-workbench-handoff-v99",
    ] {
        let pkg = scratch.0.join(bad_format);
        prepare(&workspace, true).generate(&pkg).unwrap();
        let handoff_path = pkg.join(delivery::HANDOFF_PATH);
        let mut meta: serde_json::Value =
            serde_json::from_slice(&fs::read(&handoff_path).unwrap()).unwrap();
        meta["format"] = bad_format.into();
        fs::write(&handoff_path, serde_json::to_vec_pretty(&meta).unwrap()).unwrap();
        let before = snapshot_tree(&pkg);
        let receiver = scratch.0.join(format!("recv-{bad_format}"));

        let err = delivery::open_handoff(&pkg, &receiver, &catalog)
            .err()
            .unwrap();
        assert_eq!(
            message_key(&err),
            "backend.project.handoff_format_unsupported"
        );
        let rendered = err.to_string();
        assert!(
            rendered.contains("autosar-workbench-handoff-v5") && rendered.contains("unchanged"),
            "missing guidance for {bad_format}: {rendered}"
        );
        assert!(!receiver.exists());
        assert_eq!(snapshot_tree(&pkg), before);
    }

    // 2. Future target.json format inside a handoff package.
    let bad_target_pkg = scratch.0.join("bad-target");
    prepare(&workspace, true).generate(&bad_target_pkg).unwrap();
    let target_path = bad_target_pkg.join("target.json");
    let mut target: serde_json::Value =
        serde_json::from_slice(&fs::read(&target_path).unwrap()).unwrap();
    target["format"] = "autosar-build-target-v99".into();
    fs::write(&target_path, serde_json::to_vec_pretty(&target).unwrap()).unwrap();
    let before = snapshot_tree(&bad_target_pkg);
    let receiver = scratch.0.join("recv-bad-target");
    let err = delivery::open_handoff(&bad_target_pkg, &receiver, &catalog)
        .err()
        .unwrap();
    assert_eq!(
        message_key(&err),
        "backend.delivery.native_identity_unsupported"
    );
    assert!(!receiver.exists());
    assert_eq!(snapshot_tree(&bad_target_pkg), before);

    // 3. Future catalog.json formatVersion is rejected without altering files.
    let ext_dir = scratch.0.join("future-catalog");
    fs::create_dir_all(&ext_dir).unwrap();
    let catalog_path = ext_dir.join("catalog.json");
    let catalog_bytes = serde_json::to_vec_pretty(&serde_json::json!({
        "formatVersion": 99,
        "catalogId": "vendor.future",
        "release": "R24-11",
        "version": "1.0.0",
        "files": []
    }))
    .unwrap();
    fs::write(&catalog_path, &catalog_bytes).unwrap();
    let before = snapshot_tree(&ext_dir);
    let mut mutable_catalog = DefinitionCatalog::builtin().unwrap();
    let err = mutable_catalog
        .accept_extension(&catalog_path, &scratch.0.join("ext-cache"))
        .err()
        .unwrap();
    assert_eq!(
        message_key(&err),
        "backend.definitions.extension.catalog_header_requirements"
    );
    assert_eq!(snapshot_tree(&ext_dir), before);
}

#[test]
fn bilingual_version_rejection_messages_provide_clear_guidance() {
    let messages: serde_json::Value =
        serde_json::from_str(include_str!("../../src/messages.json")).unwrap();
    for (key, zh_needles, en_needles) in [
        (
            "backend.arxml.project.format_version_unsupported",
            vec!["{{version}}", "未作任何修改", "升级", "ARXML"],
            vec!["{{version}}", "unchanged", "Upgrade Autra", "ARXML"],
        ),
        (
            "backend.arxml.project.manifest_schema_invalid",
            vec!["{{detail}}", "未作任何修改", "ARXML"],
            vec!["{{detail}}", "unchanged", "ARXML"],
        ),
        (
            "backend.project.handoff_format_unsupported",
            vec!["autosar-workbench-handoff-v5", "未修改", "ARXML"],
            vec!["autosar-workbench-handoff-v5", "unchanged", "ARXML"],
        ),
    ] {
        let zh = messages["zh-CN"][key].as_str().unwrap();
        let en = messages["en"][key].as_str().unwrap();
        for needle in zh_needles {
            assert!(zh.contains(needle), "zh-CN:{key} missing '{needle}': {zh}");
        }
        for needle in en_needles {
            assert!(en.contains(needle), "en:{key} missing '{needle}': {en}");
        }
    }
}
