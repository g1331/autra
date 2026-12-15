//! App-layer SWC unit test scaffold (`Mock_Rte` + pinned MIT `Unity` + `CTest`) contracts:
//! default-off zero-diff, config-only conflict rejection, directory ownership isolation,
//! user `app/tests/` preservation, and automatic `Mock_Rte` refresh on port changes.

use super::*;
use crate::support::generated_packages::standard_named;
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::integration::{APP_TEST_EXAMPLE_PATH, TEST_MOCKS_DIR};
use autosar_config_core::prepared::{
    DeliveryOptions, prepare_ecu_project_for_workspace,
    prepare_ecu_project_for_workspace_with_options,
};
use autosar_config_core::{Workspace, resources};
use std::collections::BTreeMap;
use std::fs;

fn file_map(files: Vec<(String, Vec<u8>)>) -> BTreeMap<String, Vec<u8>> {
    files.into_iter().collect()
}

#[test]
fn default_off_export_is_byte_identical_and_emits_zero_test_scaffold() {
    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("default-off"), "DefaultOff");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = tooling::native_target();

    let baseline = prepare_ecu_project_for_workspace(&workspace, &plan, target, false).unwrap();
    let explicit_off = prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: false,
        },
    )
    .unwrap();

    assert!(!baseline.with_app_tests());
    assert!(!explicit_off.with_app_tests());
    assert_eq!(baseline.fingerprint(), explicit_off.fingerprint());

    let baseline_files = file_map(baseline.into_files());
    let off_files = file_map(explicit_off.into_files());
    assert_eq!(baseline_files, off_files);

    for path in baseline_files.keys() {
        assert!(
            !path.starts_with(TEST_MOCKS_DIR),
            "default export must not emit {path}"
        );
        assert!(
            !path.starts_with("app/tests/"),
            "default export must not emit {path}"
        );
    }
    let cmake = String::from_utf8(baseline_files["CMakeLists.txt"].clone()).unwrap();
    assert!(!cmake.contains("Mock_Rte"));
    assert!(!cmake.contains("autra_app_tests"));
}

#[test]
fn config_only_with_app_tests_is_honestly_rejected() {
    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("conflict"), "ConflictProj");
    let plan = workspace.saved_integration_plan().unwrap();

    let diagnostics = prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        tooling::native_target(),
        DeliveryOptions {
            delivery_mode: DeliveryMode::ConfigOnly,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap_err();

    assert_eq!(diagnostics[0].code, "SOURCE_CLOSURE");
    assert_eq!(
        serde_json::to_value(&diagnostics[0].message).unwrap()["key"],
        "backend.delivery.config_only_app_tests_conflict"
    );
}

#[test]
fn standalone_with_app_tests_isolates_ownership_preserves_user_tests_and_cleans_mocks_on_disable() {
    let scratch = Scratch::new();
    let workspace = standard_named(&scratch.0.join("proj"), "AppTestProj");
    let plan = workspace.saved_integration_plan().unwrap();
    let target = tooling::native_target();
    let out_dir = scratch.0.join("out");

    // 1. Initial generation with app unit test scaffold enabled.
    let prepared = prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap();
    assert!(prepared.with_app_tests());

    let preview = prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap()
    .preview(&out_dir)
    .unwrap();

    let mock_entry = preview
        .files
        .iter()
        .find(|f| f.path == "generated/test_mocks/Mock_Rte.h")
        .unwrap();
    assert_eq!(mock_entry.owner.as_deref(), Some("generated"));
    let seed_entry = preview
        .files
        .iter()
        .find(|f| f.path == APP_TEST_EXAMPLE_PATH)
        .unwrap();
    assert_eq!(seed_entry.owner.as_deref(), Some("user-application"));

    prepared.generate(&out_dir).unwrap();

    for required in [
        "generated/test_mocks/Mock_Rte.h",
        "generated/test_mocks/Mock_Rte.c",
        "generated/test_mocks/unity.h",
        "generated/test_mocks/unity_internals.h",
        "generated/test_mocks/unity.c",
        "generated/test_mocks/UNITY_LICENSE.txt",
        APP_TEST_EXAMPLE_PATH,
        "NOTICE",
    ] {
        assert!(out_dir.join(required).is_file(), "missing {required}");
    }

    // Pinned Unity sources and license match embedded upstream bytes byte-for-byte.
    for asset in resources::unity_assets() {
        let dest = match asset.relative_path {
            "third_party/unity/LICENSE.txt" => "generated/test_mocks/UNITY_LICENSE.txt",
            "third_party/unity/src/unity.c" => "generated/test_mocks/unity.c",
            "third_party/unity/src/unity.h" => "generated/test_mocks/unity.h",
            "third_party/unity/src/unity_internals.h" => "generated/test_mocks/unity_internals.h",
            _ => continue,
        };
        assert_eq!(fs::read(out_dir.join(dest)).unwrap(), asset.bytes);
    }

    // Main ECU target.json must not include app/tests/ or generated/test_mocks/.
    let target_json: serde_json::Value =
        serde_json::from_slice(&fs::read(out_dir.join("target.json")).unwrap()).unwrap();
    let ecu_sources: Vec<&str> = target_json["sources"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert!(
        ecu_sources
            .iter()
            .all(|src| !src.starts_with("app/tests/") && !src.starts_with("generated/test_mocks/")),
        "virtual ECU sources must never include test files: {ecu_sources:?}"
    );

    let mock_h = fs::read_to_string(out_dir.join("generated/test_mocks/Mock_Rte.h")).unwrap();
    assert!(mock_h.contains("void Mock_Rte_Reset(void);"));
    assert!(!mock_h.contains("ExpectAndReturn"));

    // 2. Customize app/tests/test_app_example.c and add a second user test file.
    let custom_example = b"/* user customized example */\nint main(void) { return 0; }\n";
    let custom_extra = b"/* user extra suite */\nint main(void) { return 0; }\n";
    fs::write(out_dir.join(APP_TEST_EXAMPLE_PATH), custom_example).unwrap();
    fs::write(out_dir.join("app/tests/test_user_logic.c"), custom_extra).unwrap();

    // Regenerating with app tests enabled preserves both user test files.
    prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap()
    .generate(&out_dir)
    .unwrap();
    assert_eq!(
        fs::read(out_dir.join(APP_TEST_EXAMPLE_PATH)).unwrap(),
        custom_example
    );
    assert_eq!(
        fs::read(out_dir.join("app/tests/test_user_logic.c")).unwrap(),
        custom_extra
    );

    // 3. Removing test_app_example.c while keeping user's own test file must NOT re-seed example.
    fs::remove_file(out_dir.join(APP_TEST_EXAMPLE_PATH)).unwrap();
    prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap()
    .generate(&out_dir)
    .unwrap();
    assert!(
        !out_dir.join(APP_TEST_EXAMPLE_PATH).exists(),
        "must not re-seed example when app/tests/ already contains user tests"
    );
    assert_eq!(
        fs::read(out_dir.join("app/tests/test_user_logic.c")).unwrap(),
        custom_extra
    );

    // 4. Disabling app tests cleans generated/test_mocks/ via owned_layers while keeping app/tests/.
    prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: false,
        },
    )
    .unwrap()
    .generate(&out_dir)
    .unwrap();
    assert!(!out_dir.join(TEST_MOCKS_DIR).exists());
    assert_eq!(
        fs::read(out_dir.join("app/tests/test_user_logic.c")).unwrap(),
        custom_extra
    );

    // 5. Re-enable, then switch to config-only: generated/test_mocks/ cleaned, app/tests/ preserved.
    prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap()
    .generate(&out_dir)
    .unwrap();
    assert!(out_dir.join("generated/test_mocks/Mock_Rte.h").is_file());

    prepare_ecu_project_for_workspace_with_options(
        &workspace,
        &plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::ConfigOnly,
            handoff: false,
            with_app_tests: false,
        },
    )
    .unwrap()
    .generate(&out_dir)
    .unwrap();
    assert!(!out_dir.join(TEST_MOCKS_DIR).exists());
    assert_eq!(
        fs::read(out_dir.join("app/tests/test_user_logic.c")).unwrap(),
        custom_extra
    );
}

fn initialized_workspace_from_inputs(
    root: &std::path::Path,
    sources: &[autosar_config_core::integration::InputSource],
) -> Workspace {
    let mut workspace = live_pipeline_workspace(root, sources);
    let init = workspace.preview_application_initialization().unwrap();
    workspace.initialize_application_previewed(&init).unwrap();
    workspace
}

#[test]
fn mock_rte_refreshes_automatically_when_new_swc_port_is_added_and_preserves_user_tests() {
    let scratch = Scratch::new();
    let target = tooling::native_target();
    let out_dir = scratch.0.join("out");

    // First generate from standard pipeline (one RxValue port on Ingress).
    let ws_v1 = initialized_workspace_from_inputs(&scratch.0.join("v1"), &inputs());
    let plan_v1 = ws_v1.saved_integration_plan().unwrap();
    prepare_ecu_project_for_workspace_with_options(
        &ws_v1,
        &plan_v1,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap()
    .generate(&out_dir)
    .unwrap();

    let mock_v1 = fs::read_to_string(out_dir.join("generated/test_mocks/Mock_Rte.h")).unwrap();
    assert!(mock_v1.contains("Mock_Rte_Set_RxValue_Value("));
    assert!(!mock_v1.contains("Mock_Rte_Set_RxSecond_Value("));
    assert!(mock_v1.contains("Mock_Rte_Set_ResultService_Transform_Handler("));

    // User modifies test_app_example.c.
    let marker = b"/* keep user test across port addition */\nint main(void) { return 0; }\n";
    fs::write(out_dir.join(APP_TEST_EXAMPLE_PATH), marker).unwrap();

    // Regenerate into the same directory after adding RxSecond port on Ingress.
    let ws_v2 = initialized_workspace_from_inputs(&scratch.0.join("v2"), &two_receiver_inputs());
    let plan_v2 = ws_v2.saved_integration_plan().unwrap();
    prepare_ecu_project_for_workspace_with_options(
        &ws_v2,
        &plan_v2,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: true,
        },
    )
    .unwrap()
    .generate(&out_dir)
    .unwrap();

    let mock_v2 = fs::read_to_string(out_dir.join("generated/test_mocks/Mock_Rte.h")).unwrap();
    assert!(mock_v2.contains("Mock_Rte_Set_RxValue_Value("));
    assert!(mock_v2.contains("Mock_Rte_Set_RxSecond_Value("));
    assert_eq!(
        fs::read(out_dir.join(APP_TEST_EXAMPLE_PATH)).unwrap(),
        marker
    );
}

#[test]
fn manifest_delivery_with_app_tests_default_roundtrips() {
    let scratch = Scratch::new();
    let project_dir = scratch.0.join("manifest-pref");
    let workspace = standard_named(&project_dir, "ManifestPref");
    assert!(!workspace.default_with_app_tests());

    let manifest_path = workspace.project_manifest_path().unwrap().to_path_buf();
    let mut manifest_json: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    manifest_json["delivery"] = serde_json::json!({
        "mode": "standalone-virtual-ecu",
        "withAppTests": true
    });
    fs::write(
        &manifest_path,
        serde_json::to_vec_pretty(&manifest_json).unwrap(),
    )
    .unwrap();

    let reopened =
        Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache")).unwrap();
    assert!(reopened.default_with_app_tests());
    assert_eq!(
        reopened.default_delivery_mode(),
        DeliveryMode::StandaloneVirtualEcu
    );
}
