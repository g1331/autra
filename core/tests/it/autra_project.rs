//! Tests for `.autra` project files, forward/backward compatibility, `.autra-build.json`,
//! incremental code-generation mtime preservation, and backup convergence (#762).
use super::*;
use crate::support::generated_packages::{prepare, standard_named};
use autosar_config_core::Workspace;
use autosar_config_core::arxml::{
    AUTRA_EXTENSION, DEFAULT_GITIGNORE, GITIGNORE_FILE, ProjectDeliveryDefaults,
    autra_manifest_file_name, resolve_project_manifest_path,
};
use autosar_config_core::generator::{BUILD_MARKER_FILE, StagedBuild};
use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

fn assert_same_path(actual: &Path, expected: &Path) {
    assert_eq!(
        fs::canonicalize(actual).unwrap(),
        fs::canonicalize(expected).unwrap()
    );
}

fn message_key(error: &autosar_config_core::LocalizedText) -> String {
    serde_json::to_value(error).unwrap()["key"]
        .as_str()
        .unwrap_or_default()
        .to_owned()
}

#[test]
fn new_project_and_save_as_create_autra_manifest_and_gitignore() {
    let scratch = Scratch::new();
    let dir = scratch.0.join("ChassisGateway");
    let preview =
        Workspace::preview_project_creation(&dir, "ChassisGateway", "standard-ecu").unwrap();
    let manifest_name = autra_manifest_file_name("ChassisGateway");
    assert_eq!(manifest_name, format!("ChassisGateway.{AUTRA_EXTENSION}"));
    assert!(preview.files.iter().any(|f| f.path == manifest_name));
    assert!(preview.files.iter().any(|f| f.path == GITIGNORE_FILE));
    assert!(
        !preview
            .files
            .iter()
            .any(|f| f.path == "workbench-project.json")
    );

    let workspace = Workspace::create_project_previewed(&preview).unwrap();
    let manifest_path = dir.join(&manifest_name);
    assert!(manifest_path.is_file());
    assert_same_path(workspace.project_manifest_path().unwrap(), &manifest_path);
    assert_same_path(workspace.project_root().unwrap(), &dir);
    let gitignore = fs::read_to_string(dir.join(GITIGNORE_FILE)).unwrap();
    assert_eq!(gitignore, DEFAULT_GITIGNORE);
    for pattern in [".vscode/", ".idea/", ".cache/", ".DS_Store", "Thumbs.db"] {
        assert!(gitignore.lines().any(|line| line == pattern), "{pattern}");
    }

    let json: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    assert_eq!(json["formatVersion"], 2);
    assert_eq!(json["name"], "ChassisGateway");

    // Save-As into a new directory also writes <Name>.autra + .gitignore
    let migrated_dir = scratch.0.join("MigratedGateway");
    let save_as_preview = workspace.preview_save_as_project(&migrated_dir).unwrap();
    assert!(
        save_as_preview
            .files
            .iter()
            .any(|f| f.path == manifest_name)
    );
    assert!(
        save_as_preview
            .files
            .iter()
            .any(|f| f.path == GITIGNORE_FILE)
    );
    let migrated = workspace
        .save_as_project_previewed(&save_as_preview)
        .unwrap();
    assert!(migrated_dir.join(&manifest_name).is_file());
    assert!(migrated_dir.join(GITIGNORE_FILE).is_file());
    assert_same_path(
        migrated.project_manifest_path().unwrap(),
        &migrated_dir.join(&manifest_name),
    );
}

#[test]
fn forward_compatibility_accepts_unknown_fields_and_rejects_incompatible_major_versions() {
    let scratch = Scratch::new();
    let dir = scratch.0.join("ForwardCompat");
    let preview =
        Workspace::preview_project_creation(&dir, "ForwardCompat", "standard-ecu").unwrap();
    let _workspace = Workspace::create_project_previewed(&preview).unwrap();
    let manifest_path = dir.join("ForwardCompat.autra");

    // Add unknown optional top-level fields within formatVersion 2 + optional team delivery defaults
    let mut json: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    json["$schema"] = serde_json::json!("https://autra.dev/schemas/project-v2.json");
    json["delivery"] = serde_json::json!({
        "outputDir": "out/ecu-src",
        "buildDir": "out/ecu-build"
    });
    json["futureMinorFlag"] = serde_json::json!(true);
    json["futureMetadata"] = serde_json::json!({"owner": "team-chassis", "revision": 42});
    fs::write(&manifest_path, serde_json::to_vec_pretty(&json).unwrap()).unwrap();

    let cache = scratch.0.join("cache");
    let mut reopened = Workspace::open_project_manifest(&manifest_path, &cache).unwrap();
    assert_eq!(
        reopened.project_delivery_defaults(),
        Some(&ProjectDeliveryDefaults {
            mode: None,
            output_dir: Some("out/ecu-src".into()),
            build_dir: Some("out/ecu-build".into()),
            with_app_tests: None,
            external_sdk: None,
        })
    );
    assert_eq!(
        reopened.default_delivery_mode(),
        autosar_config_core::DeliveryMode::StandaloneVirtualEcu
    );
    let manifest = reopened.project_manifest().unwrap();
    assert_eq!(
        manifest.extra.get("futureMinorFlag"),
        Some(&serde_json::json!(true))
    );
    assert_eq!(
        manifest.extra.get("futureMetadata"),
        Some(&serde_json::json!({"owner": "team-chassis", "revision": 42}))
    );

    // Initializing application rewrites the manifest and must preserve unknown top-level fields + delivery
    let init = reopened.preview_application_initialization().unwrap();
    reopened.initialize_application_previewed(&init).unwrap();
    let rewritten: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    assert_eq!(rewritten["futureMinorFlag"], serde_json::json!(true));
    assert_eq!(
        rewritten["futureMetadata"],
        serde_json::json!({"owner": "team-chassis", "revision": 42})
    );
    assert_eq!(rewritten["delivery"]["outputDir"], "out/ecu-src");
    assert_eq!(rewritten["delivery"]["buildDir"], "out/ecu-build");

    // Incompatible major format versions are still rejected with a structured localized key
    for unsupported in [0u32, 3, 99] {
        let bad = if unsupported == 99 {
            // A future schema can change even fields required by today's reader.
            serde_json::json!({"formatVersion": unsupported, "futureRoot": {}})
        } else {
            let mut bad = rewritten.clone();
            bad["formatVersion"] = serde_json::json!(unsupported);
            bad
        };
        fs::write(&manifest_path, serde_json::to_vec_pretty(&bad).unwrap()).unwrap();
        let error = Workspace::open_project_manifest(&manifest_path, &cache)
            .err()
            .unwrap();
        assert_eq!(
            message_key(&error),
            "backend.arxml.project.format_version_unsupported"
        );
    }
}

#[test]
fn backward_compatibility_opens_legacy_manifest_and_directory_resolution_rules() {
    let scratch = Scratch::new();
    let dir = scratch.0.join("LegacyProject");
    let preview =
        Workspace::preview_project_creation(&dir, "LegacyProject", "standard-ecu").unwrap();
    drop(Workspace::create_project_previewed(&preview).unwrap());

    // Rename `<Name>.autra` to legacy `workbench-project.json`
    let autra_path = dir.join("LegacyProject.autra");
    let legacy_path = dir.join("workbench-project.json");
    fs::rename(&autra_path, &legacy_path).unwrap();

    let cache = scratch.0.join("cache");
    // 1. Opening legacy file explicitly works
    let from_file = Workspace::open_project_manifest(&legacy_path, &cache).unwrap();
    assert_same_path(from_file.project_manifest_path().unwrap(), &legacy_path);
    // 2. Opening directory falls back to workbench-project.json
    assert_same_path(&resolve_project_manifest_path(&dir).unwrap(), &legacy_path);
    let from_dir = Workspace::open_project_manifest(&dir, &cache).unwrap();
    assert_same_path(from_dir.project_manifest_path().unwrap(), &legacy_path);

    // 3. When a unique `.autra` exists alongside legacy `workbench-project.json`, directory prefers `.autra`
    fs::copy(&legacy_path, &autra_path).unwrap();
    assert_same_path(&resolve_project_manifest_path(&dir).unwrap(), &autra_path);

    // 4. When multiple `.autra` files exist in one directory, directory resolution refuses unambiguously
    fs::copy(&autra_path, dir.join("Second.autra")).unwrap();
    let err = resolve_project_manifest_path(&dir).unwrap_err();
    assert_eq!(
        message_key(&err),
        "backend.arxml.project.multiple_autra_manifests"
    );
}

#[test]
fn delivery_defaults_validation_rejects_overlapping_or_unsafe_paths() {
    let scratch = Scratch::new();
    let dir = scratch.0.join("DeliveryValidation");
    let preview =
        Workspace::preview_project_creation(&dir, "DeliveryValidation", "standard-ecu").unwrap();
    drop(Workspace::create_project_previewed(&preview).unwrap());
    let manifest_path = dir.join("DeliveryValidation.autra");
    let base: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    let cache = scratch.0.join("cache");

    // Overlapping outputDir and buildDir
    let mut overlap = base.clone();
    overlap["delivery"] = serde_json::json!({
        "outputDir": "generated",
        "buildDir": "generated/build"
    });
    fs::write(&manifest_path, serde_json::to_vec_pretty(&overlap).unwrap()).unwrap();
    let err = Workspace::open_project_manifest(&manifest_path, &cache)
        .err()
        .unwrap();
    assert_eq!(
        message_key(&err),
        "backend.arxml.project.delivery_paths_overlap"
    );

    // Parent traversal in outputDir
    let mut escape = base.clone();
    escape["delivery"] = serde_json::json!({
        "outputDir": "../outside"
    });
    fs::write(&manifest_path, serde_json::to_vec_pretty(&escape).unwrap()).unwrap();
    let err = Workspace::open_project_manifest(&manifest_path, &cache)
        .err()
        .unwrap();
    assert_eq!(
        message_key(&err),
        "backend.arxml.project.member_path_must_be_safe"
    );
}

#[test]
fn staged_build_marks_autra_directory_reuses_cache_in_place_and_rejects_foreign_dirs() {
    let scratch = Scratch::new();
    let source_a = scratch.0.join("src-a");
    let source_b = scratch.0.join("src-b");
    fs::create_dir_all(&source_a).unwrap();
    fs::create_dir_all(&source_b).unwrap();
    let build_dir = scratch.0.join("build-out");

    // 1. First build creates build_dir and writes .autra-build.json on commit
    let staged1 = StagedBuild::new(&source_a, &build_dir).unwrap();
    fs::write(staged1.directory().join("CMakeCache.txt"), b"cache=v1\n").unwrap();
    fs::write(staged1.directory().join("ecu.o"), b"obj-v1").unwrap();
    let committed = staged1.commit().unwrap();
    assert_same_path(&committed, &build_dir);
    assert!(build_dir.join(BUILD_MARKER_FILE).is_file());

    // 2. Second build with the SAME source directory reuses existing build cache in-place
    let staged2 = StagedBuild::new(&source_a, &build_dir).unwrap();
    assert_eq!(
        fs::read(staged2.directory().join("CMakeCache.txt")).unwrap(),
        b"cache=v1\n"
    );
    assert_eq!(
        fs::read(staged2.directory().join("ecu.o")).unwrap(),
        b"obj-v1"
    );
    staged2.commit().unwrap();

    // 3. Build with a DIFFERENT source directory cleans stale cache before building
    let staged3 = StagedBuild::new(&source_b, &build_dir).unwrap();
    assert!(!staged3.directory().join("CMakeCache.txt").exists());
    assert!(!staged3.directory().join("ecu.o").exists());
    staged3.commit().unwrap();

    // 4. Foreign non-empty directory without .autra-build.json is strictly refused
    let foreign = scratch.0.join("user-files");
    fs::create_dir_all(&foreign).unwrap();
    fs::write(foreign.join("notes.txt"), b"keep me").unwrap();
    let err = StagedBuild::new(&source_a, &foreign).err().unwrap();
    assert_eq!(
        message_key(&err),
        "backend.generation.build_empty_output_required"
    );
    assert_eq!(fs::read(foreign.join("notes.txt")).unwrap(), b"keep me");

    // 5. Foreign directory with invalid .autra-build.json is also strictly refused
    let tampered = scratch.0.join("tampered-build");
    fs::create_dir_all(&tampered).unwrap();
    fs::write(tampered.join(BUILD_MARKER_FILE), b"{\"marker\":\"wrong\"}").unwrap();
    fs::write(tampered.join("important.dat"), b"keep").unwrap();
    let err = StagedBuild::new(&source_a, &tampered).err().unwrap();
    assert_eq!(
        message_key(&err),
        "backend.generation.build_empty_output_required"
    );
    assert_eq!(fs::read(tampered.join("important.dat")).unwrap(), b"keep");

    // 6. Dropping uncommitted StagedBuild cleans up a newly created directory
    let dropped_dir = scratch.0.join("aborted-build");
    {
        let _aborted = StagedBuild::new(&source_a, &dropped_dir).unwrap();
        assert!(dropped_dir.is_dir());
    }
    assert!(!dropped_dir.exists());
}

#[test]
fn regeneration_preserves_unchanged_file_mtimes_and_converges_backups() {
    let scratch = Scratch::new();
    let live = scratch.0.join("IncrementalLive");
    let workspace = standard_named(&live, "IncrementalLive");
    let output = live.join("generated");

    // Initial generation
    let first = prepare(&workspace, false).generate(&output).unwrap();
    assert!(first.previous_output_directory.is_none());

    // Backdate every generated file's mtime by 60 seconds so we can verify preservation vs update
    let old_time = SystemTime::now() - Duration::from_secs(60);
    let cmake_path = output.join("CMakeLists.txt");
    let app_path = output.join("app/EchoApplication/EchoApplication.c");
    for path in [&cmake_path, &app_path] {
        let file = fs::OpenOptions::new().write(true).open(path).unwrap();
        file.set_modified(old_time).unwrap();
    }
    let cmake_mtime_before = fs::metadata(&cmake_path).unwrap().modified().unwrap();
    let app_mtime_before = fs::metadata(&app_path).unwrap().modified().unwrap();

    // Regenerate 3 more times without changing inputs
    let mut last_backup = None;
    for _ in 0..3 {
        let report = prepare(&workspace, false).generate(&output).unwrap();
        assert!(report.previous_output_directory.is_some());
        last_backup = report.previous_output_directory;
    }

    // Unchanged files kept their original backdated timestamps
    let cmake_mtime_after = fs::metadata(&cmake_path).unwrap().modified().unwrap();
    let app_mtime_after = fs::metadata(&app_path).unwrap().modified().unwrap();
    assert_eq!(cmake_mtime_before, cmake_mtime_after);
    assert_eq!(app_mtime_before, app_mtime_after);

    // At most 1 backup container directory remains in `live` and it matches the latest backup
    let backups: Vec<_> = fs::read_dir(&live)
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_str()
                .is_some_and(|name| name.starts_with(".autosar-config-backup-"))
        })
        .map(|entry| entry.path())
        .collect();
    assert_eq!(
        backups.len(),
        1,
        "expected backups to converge to 1, found: {backups:?}"
    );
    let expected_backup = std::path::PathBuf::from(last_backup.unwrap());
    assert!(expected_backup.exists());
    assert_same_path(expected_backup.parent().unwrap(), &backups[0]);
}
