use crate::background;
use crate::workbench::{
    AppState, Appearance, DialogDirectoryKind, OperationKind, RecentProjectKind, Reply,
    StoredRecentProject, compact_projection_for_ipc, display_path_string,
};
use autosar_config_core::arxml::ProjectCreationPreview;
use autosar_config_core::project_model::{
    ChangeOutcome, ChangePreview, ChangeSet, DiagnosticFixSelection, FixBatchPreview,
    ProjectProjection,
};
use autosar_config_core::{Workspace, WorkspaceView};
use std::path::Path;
use std::sync::Arc;
use tauri::State;

fn check_batch_token(
    fingerprint: &str,
    changes: &ChangeSet,
) -> Result<(), autosar_config_core::LocalizedText> {
    if changes.input_fingerprint != fingerprint {
        return Err(autosar_config_core::product_message!(
            "backend.configuration.change_identity_mismatch"
        ));
    }
    Ok(())
}

pub(crate) fn run_project_projection(
    state: &Arc<AppState>,
    fingerprint: &str,
    known_definition_fingerprint: Option<&str>,
) -> Result<Reply<ProjectProjection>, autosar_config_core::LocalizedText> {
    let mut reply = state.read_workspace(fingerprint, |workspace| {
        workspace.project_projection(fingerprint)
    })?;
    compact_projection_for_ipc(&mut reply.value, known_definition_fingerprint);
    Ok(reply)
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn project_projection(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    known_definition_fingerprint: Option<String>,
    _evaluation: crate::verification::NativeEvaluation,
) -> Result<Reply<ProjectProjection>, autosar_config_core::LocalizedText> {
    #[cfg(feature = "native-webdriver")]
    let request = crate::verification::NativeRequest::begin("project_projection", _evaluation);
    let result = background(state, move |state| {
        run_project_projection(
            &state,
            &fingerprint,
            known_definition_fingerprint.as_deref(),
        )
    })
    .await;
    #[cfg(feature = "native-webdriver")]
    request.finish(result.is_ok());
    result
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn read_project_source(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    source_id: String,
) -> Result<Reply<String>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.read_workspace(&fingerprint, |workspace| workspace.source_text(&source_id))
    })
    .await
}

pub(crate) fn run_prepare_configuration_change(
    state: &Arc<AppState>,
    fingerprint: &str,
    change_set: ChangeSet,
) -> Result<Reply<ChangePreview>, autosar_config_core::LocalizedText> {
    check_batch_token(fingerprint, &change_set)?;
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.preview_configuration_change"),
        OperationKind::Edit,
    )?;
    let preview = operation
        .snapshot
        .workspace()?
        .prepare_change(&change_set)?;
    operation.commit(|_| Ok(preview))
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn prepare_configuration_change(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    change_set: ChangeSet,
) -> Result<Reply<ChangePreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_prepare_configuration_change(&state, &fingerprint, change_set)
    })
    .await
}

fn run_plan_diagnostic_fixes_with_hook(
    state: &Arc<AppState>,
    fingerprint: &str,
    selections: Vec<DiagnosticFixSelection>,
    before_commit: impl FnOnce(),
) -> Result<Reply<FixBatchPreview>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.plan_diagnostic_fixes"),
        OperationKind::Read,
    )?;
    let preview = operation
        .snapshot
        .workspace()?
        .plan_diagnostic_fixes_for_input(&selections, operation.snapshot.fingerprint())?;
    before_commit();
    operation.commit(|_| Ok(preview))
}

pub(crate) fn run_plan_diagnostic_fixes(
    state: &Arc<AppState>,
    fingerprint: &str,
    selections: Vec<DiagnosticFixSelection>,
) -> Result<Reply<FixBatchPreview>, autosar_config_core::LocalizedText> {
    run_plan_diagnostic_fixes_with_hook(state, fingerprint, selections, || {})
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn plan_diagnostic_fixes(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    selections: Vec<DiagnosticFixSelection>,
) -> Result<Reply<FixBatchPreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_plan_diagnostic_fixes(&state, &fingerprint, selections)
    })
    .await
}

pub(crate) fn run_apply_configuration_change(
    state: &Arc<AppState>,
    fingerprint: &str,
    change_set: ChangeSet,
    change_revision: &str,
    known_definition_fingerprint: Option<&str>,
) -> Result<Reply<ChangeOutcome>, autosar_config_core::LocalizedText> {
    check_batch_token(fingerprint, &change_set)?;
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.apply_configuration_change"),
        OperationKind::Edit,
    )?;
    let mut workspace = operation.snapshot.workspace()?.clone();
    let outcome = workspace.apply_change(&change_set, change_revision)?;
    let mut reply = operation.publish_configuration(workspace, outcome)?;
    compact_projection_for_ipc(&mut reply.value.projection, known_definition_fingerprint);
    Ok(reply)
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn apply_configuration_change(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    change_set: ChangeSet,
    change_revision: String,
    known_definition_fingerprint: Option<String>,
) -> Result<Reply<ChangeOutcome>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_apply_configuration_change(
            &state,
            &fingerprint,
            change_set,
            &change_revision,
            known_definition_fingerprint.as_deref(),
        )
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn import_definition_catalog(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    catalog_path: String,
    known_definition_fingerprint: Option<String>,
) -> Result<Reply<ProjectProjection>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.accept_definition_catalog"),
            OperationKind::Edit,
        )?;
        let mut workspace = operation.snapshot.workspace()?.clone();
        workspace
            .accept_definition_catalog(Path::new(&catalog_path), &state.definition_cache_root()?)?;
        let projection = workspace.project_projection(&fingerprint)?;
        let mut reply = operation.publish_projection(workspace, projection)?;
        compact_projection_for_ipc(&mut reply.value, known_definition_fingerprint.as_deref());
        Ok(reply)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn remove_definition_catalog(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    catalog_id: String,
    known_definition_fingerprint: Option<String>,
) -> Result<Reply<ProjectProjection>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.remove_definition_catalog"),
            OperationKind::Edit,
        )?;
        let mut workspace = operation.snapshot.workspace()?.clone();
        workspace.remove_definition_catalog(&catalog_id)?;
        let projection = workspace.project_projection(&fingerprint)?;
        let mut reply = operation.publish_projection(workspace, projection)?;
        compact_projection_for_ipc(&mut reply.value, known_definition_fingerprint.as_deref());
        Ok(reply)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn open_member_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    path: String,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.open_member_project"),
            OperationKind::Open,
        )?;
        let workspace =
            Workspace::open_project_manifest(Path::new(&path), &state.definition_cache_root()?)?;
        let view = workspace.view();
        let manifest_path = workspace
            .project_manifest_path()
            .map(display_path_string)
            .unwrap_or_else(|| path.clone());
        let root_path = workspace.project_root().map(Path::to_path_buf);
        let recent = StoredRecentProject {
            name: view.name.clone(),
            path: manifest_path,
            kind: RecentProjectKind::Manifest,
            paths: Vec::new(),
        };
        operation.commit(move |session| {
            session.invalidate()?;
            if let Some(root) = root_path.as_deref() {
                state.restore_project_target_locked(session, root);
                state.record_dialog_directory_locked(
                    session,
                    DialogDirectoryKind::Project,
                    root.parent().unwrap_or(root),
                );
            }
            state.restore_project_delivery_mode_locked(session, &workspace);
            session.workspace = Some(Arc::new(workspace));
            state.record_recent_locked(session, recent);
            Ok(view)
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_project_creation(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    directory: String,
    name: String,
    template_id: String,
) -> Result<Reply<ProjectCreationPreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.preview_project_creation"),
            OperationKind::Open,
        )?;
        let preview =
            Workspace::preview_project_creation(Path::new(&directory), &name, &template_id)?;
        operation.commit(|_| Ok(preview))
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn create_project_previewed(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    preview: ProjectCreationPreview,
    init_app_scaffold: Option<bool>,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.create_previewed_project"),
            OperationKind::Open,
        )?;
        operation.commit(move |session| {
            let workspace = Workspace::create_project_previewed(&preview)?;
            let workspace = crate::project::initialize_new_project(workspace, init_app_scaffold)?;
            session.invalidate()?;
            Ok(state.finalize_manifest_workspace_locked(
                session,
                workspace,
                Path::new(&preview.directory),
            ))
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_save_as_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    directory: String,
) -> Result<Reply<ProjectCreationPreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.preview_save_as_project"),
            OperationKind::Edit,
        )?;
        let preview = operation
            .snapshot
            .workspace()?
            .preview_save_as_project(Path::new(&directory))?;
        operation.commit(|_| Ok(preview))
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn save_as_project_previewed(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    preview: ProjectCreationPreview,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_save_as_project_previewed(&state, &fingerprint, preview)
    })
    .await
}

pub(crate) fn run_save_as_project_previewed(
    state: &Arc<AppState>,
    fingerprint: &str,
    preview: ProjectCreationPreview,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.save_as_previewed_project"),
        OperationKind::Edit,
    )?;
    operation.commit_workspace_switch(
        |workspace| workspace.save_as_project_previewed(&preview),
        |session, workspace| {
            state.finalize_manifest_workspace_locked(
                session,
                workspace,
                Path::new(&preview.directory),
            )
        },
    )
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn configure_appearance(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    appearance: Appearance,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.configure_appearance(&fingerprint, appearance)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn configure_language(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    language: crate::workbench::Language,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.configure_language(&fingerprint, language)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn verification_metrics(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<autosar_config_core::verification::Metrics>, autosar_config_core::LocalizedText> {
    #[cfg(feature = "native-webdriver")]
    {
        background(state, move |state| state.verification_metrics(&fingerprint)).await
    }
    #[cfg(not(feature = "native-webdriver"))]
    {
        let _ = (state, fingerprint);
        Err(autosar_config_core::product_message!(
            "backend.verification.metrics_build_required"
        ))
    }
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_application_initialization(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<
    Reply<autosar_config_core::arxml::ApplicationInitializationPreview>,
    autosar_config_core::LocalizedText,
> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!(
                "backend.operation.preview_application_initialization"
            ),
            OperationKind::Edit,
        )?;
        let preview = operation
            .snapshot
            .workspace()?
            .preview_application_initialization()?;
        operation.commit(|_| Ok(preview))
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn initialize_application_previewed(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    preview: autosar_config_core::arxml::ApplicationInitializationPreview,
    known_definition_fingerprint: Option<String>,
) -> Result<
    Reply<autosar_config_core::arxml::ApplicationInitializationOutcome>,
    autosar_config_core::LocalizedText,
> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!(
                "backend.operation.initialize_application_sources"
            ),
            OperationKind::Edit,
        )?;
        let workspace = operation.snapshot.workspace()?.clone();
        let mut reply = operation.initialize_application(workspace, &preview)?;
        compact_projection_for_ipc(
            &mut reply.value.projection,
            known_definition_fingerprint.as_deref(),
        );
        Ok(reply)
    })
    .await
}

#[cfg(all(test, unix))]
fn save_as_testbench() -> (std::path::PathBuf, Arc<AppState>, ProjectCreationPreview) {
    use crate::workbench::TestbenchArtifact;
    use autosar_config_core::integration::testbench::{
        TestbenchCatalog, TestbenchFreshness, TestbenchSessionState, VirtualEcuSession,
        reserve_testbench_work_directory,
    };
    use std::{fs, os::unix::fs::PermissionsExt};

    let root = reserve_testbench_work_directory().unwrap();
    let state = AppState::new(root.join("settings.json")).unwrap();
    let project = root.join("original");
    fs::create_dir(&project).unwrap();
    let workspace = Workspace::create_demo_ecu(&project).unwrap();
    let preview = workspace
        .preview_save_as_project(&root.join("copy"))
        .unwrap();
    let mut catalog =
        TestbenchCatalog::from_plan(workspace.saved_integration_plan().unwrap().description());
    catalog.protocol_version = "HostBatchV2".into();
    let open = state
        .begin(
            &state.capabilities().unwrap().fingerprint,
            "open".into(),
            OperationKind::Open,
        )
        .unwrap();
    open.commit(|session| {
        session.workspace = Some(Arc::new(workspace));
        Ok(())
    })
    .unwrap();

    let build = root.join("build");
    let nv = root.join("nv");
    fs::create_dir(&build).unwrap();
    fs::create_dir(&nv).unwrap();
    let binary = build.join("mock-ecu");
    let script = br#"#!/bin/sh
echo "READY HostBatchV2"
while read -r cmd rest; do
    case "$cmd" in PROTOCOL) echo "PROTOCOL_OK HostBatchV2";; esac
done
"#;
    fs::write(&binary, script).unwrap();
    fs::set_permissions(&binary, fs::Permissions::from_mode(0o755)).unwrap();
    let ecu = VirtualEcuSession::start(
        binary.clone(),
        build.clone(),
        build.clone(),
        "original".into(),
        catalog.clone(),
        None,
    )
    .unwrap();
    let mut stopped = ecu.snapshot(TestbenchFreshness::Fresh, None);
    stopped.state = TestbenchSessionState::Stopped;
    let ecu = Arc::new(parking_lot::Mutex::new(ecu));
    let caps = state.capabilities().unwrap();
    {
        let mut runtime = state.testbench_lock();
        runtime.session = Some(ecu.clone());
        runtime.nv_store_dir = Some(nv.clone());
        runtime.last_stopped = Some(stopped);
        runtime.artifact = Some(TestbenchArtifact {
            binary_path: binary,
            source_directory: build.clone(),
            build_directory: build.clone(),
            plan_fingerprint: "original".into(),
            target: caps.target,
            catalog,
            managed_root: Some(build.clone()),
        });
    }
    (root, state, preview)
}

#[cfg(all(test, unix))]
#[test]
fn save_as_clears_testbench_only_on_commit() {
    use autosar_config_core::integration::testbench::{TestbenchFreshness, TestbenchSessionState};
    use std::fs;

    let (root, state, preview) = save_as_testbench();
    let build = root.join("build");
    let nv = root.join("nv");
    let ecu = state.testbench_lock().session.clone().unwrap();
    let caps = state.capabilities().unwrap();
    let mut stale = preview.clone();
    stale.name.push_str("Changed");
    assert!(run_save_as_project_previewed(&state, &caps.fingerprint, stale).is_err());
    {
        let runtime = state.testbench_lock();
        assert!(Arc::ptr_eq(runtime.session.as_ref().unwrap(), &ecu));
        assert!(ecu.lock().is_alive());
        assert!(runtime.artifact.is_some() && runtime.last_stopped.is_some());
        assert_eq!(runtime.nv_store_dir.as_ref(), Some(&nv));
        assert!(build.exists() && nv.exists());
    }
    run_save_as_project_previewed(&state, &state.capabilities().unwrap().fingerprint, preview)
        .unwrap();
    {
        let runtime = state.testbench_lock();
        assert!(runtime.session.is_none() && runtime.artifact.is_none());
        assert!(runtime.last_stopped.is_none() && runtime.nv_store_dir.is_none());
        assert!(!build.exists() && !nv.exists());
    }
    assert_eq!(
        ecu.lock().snapshot(TestbenchFreshness::Fresh, None).state,
        TestbenchSessionState::Stopped
    );
    fs::remove_dir_all(root).unwrap();
}

#[cfg(all(test, unix))]
#[test]
fn save_as_keeps_old_workspace_visible_until_testbench_teardown_finishes() {
    use std::time::{Duration, Instant};

    let (root, state, preview) = save_as_testbench();
    let old = state.capabilities().unwrap().fingerprint;
    let runtime = parking_lot::MutexGuard::mutex(&state.testbench_lock());
    let ecu = runtime.lock().session.clone().unwrap();
    let observed = std::thread::scope(|scope| {
        // Hold the ECU lock so clear() stops inside stop_session with the
        // runtime locked. No other thread accesses this isolated runtime.
        let running = ecu.lock();
        let switch = scope.spawn(|| run_save_as_project_previewed(&state, &old, preview));
        let deadline = Instant::now() + Duration::from_secs(15);
        while !runtime.is_locked() {
            assert!(
                !switch.is_finished() && Instant::now() < deadline,
                "teardown never started"
            );
            std::thread::yield_now();
        }

        let (tx, rx) = std::sync::mpsc::channel();
        let reader = &state;
        scope.spawn(move || {
            let fingerprint = reader.capabilities().unwrap().fingerprint;
            let read = reader
                .read_workspace_with_target(&fingerprint, |ws, _| {
                    Ok(ws.project_root().unwrap().to_owned())
                })
                .unwrap();
            tx.send((fingerprint, read.value)).unwrap();
        });
        let read = rx.recv_timeout(Duration::from_secs(5));
        drop(running);
        switch.join().unwrap().unwrap();
        read.unwrap()
    });
    assert_eq!(observed, (old.clone(), root.join("original")));
    assert_ne!(state.capabilities().unwrap().fingerprint, old);
    assert!(runtime.lock().session.is_none());
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(test)]
mod fix_planning_tests;
