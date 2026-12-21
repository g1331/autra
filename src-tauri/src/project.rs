use crate::workbench::{
    AppState, DialogDirectoryKind, OperationKind, RecentProjectKind, Reply, StoredRecentProject,
    display_path_string,
};
use crate::{SaveOutcome, background, commit_save};
use autosar_config_core::{SavePreview, Workspace, WorkspaceView};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::State;

pub(super) fn initialize_new_project(
    workspace: Workspace,
    init_app_scaffold: Option<bool>,
) -> Result<Workspace, autosar_config_core::LocalizedText> {
    if init_app_scaffold.unwrap_or_default() {
        workspace.with_app_scaffold()
    } else {
        Ok(workspace)
    }
}

fn demo_root() -> PathBuf {
    std::env::temp_dir().join("autra-demo")
}

pub(crate) fn is_demo_path(path: &Path) -> bool {
    path.starts_with(demo_root())
        || demo_root().canonicalize().is_ok_and(|root| {
            path.starts_with(&root) || path.starts_with(display_path_string(&root))
        })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn open_demo_ecu_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    background(state, move |state| run_open_demo(&state, &fingerprint)).await
}

pub(crate) fn run_open_demo(
    state: &Arc<AppState>,
    fingerprint: &str,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    // Open cancels the previous owner and stops the testbench before switching.
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.open"),
        OperationKind::Open,
    )?;
    let id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let directory = demo_root().join(format!("{id:x}"));
    std::fs::create_dir_all(demo_root()).map_err(|e| e.to_string())?;
    std::fs::create_dir(&directory).map_err(|e| e.to_string())?;
    let workspace = Workspace::create_demo_ecu(&directory)?;
    let view = workspace.view();
    operation.commit(move |session| {
        session.invalidate()?;
        state.restore_project_delivery_mode_locked(session, &workspace);
        session.workspace = Some(Arc::new(workspace));
        Ok(view)
    })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn close_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| state.close(&fingerprint)).await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) fn workspace_view(
    state: State<'_, Arc<AppState>>,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    state.view()
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn create_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    directory: String,
    name: String,
    init_app_scaffold: Option<bool>,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.create"),
            OperationKind::Open,
        )?;
        let workspace = Workspace::create(Path::new(&directory), &name)?;
        let workspace = crate::project::initialize_new_project(workspace, init_app_scaffold)?;
        let view = workspace.view();
        operation.commit(move |session| {
            session.invalidate()?;
            state.restore_project_delivery_mode_locked(session, &workspace);
            session.workspace = Some(Arc::new(workspace));
            Ok(view)
        })
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn open_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    paths: Vec<String>,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.open"),
            OperationKind::Open,
        )?;
        let recent_paths = paths.clone();
        let workspace = Workspace::open(paths.into_iter().map(PathBuf::from).collect())?;
        let view = workspace.view();
        let first_arxml = recent_paths.first().cloned();
        let recent = StoredRecentProject {
            name: view.name.clone(),
            path: recent_paths.first().cloned().unwrap_or_default(),
            kind: RecentProjectKind::Arxml,
            paths: recent_paths,
        };
        operation.commit(move |session| {
            session.invalidate()?;
            state.restore_project_delivery_mode_locked(session, &workspace);
            session.workspace = Some(Arc::new(workspace));
            if let Some(first) = first_arxml.as_deref() {
                state.record_dialog_directory_locked(
                    session,
                    DialogDirectoryKind::Arxml,
                    Path::new(first),
                );
            }
            state.record_recent_locked(session, recent);
            Ok(view)
        })
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn open_handoff_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    directory: String,
    new_workspace_directory: Option<String>,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.open_handoff"),
            OperationKind::Open,
        )?;
        let root = Path::new(&directory);
        autosar_config_core::generator::delivery::require_current_format(root)?;
        let destination =
            new_workspace_directory
                .as_deref()
                .ok_or(autosar_config_core::product_message!(
                    "backend.project.handoff_destination_required"
                ))?;
        let builtin = autosar_config_core::definitions::DefinitionCatalog::builtin()?;
        let catalog = operation
            .snapshot
            .workspace
            .as_deref()
            .map_or(&builtin, Workspace::definition_catalog);
        operation.commit(|session| {
            let imported = autosar_config_core::generator::delivery::open_handoff(
                root,
                Path::new(destination),
                catalog,
            )?;
            let view = imported.workspace.view();
            let manifest = imported
                .workspace
                .project_manifest_path()
                .map(display_path_string);
            let destination_path = Path::new(destination);
            session.invalidate()?;
            state.restore_project_delivery_mode_locked(session, &imported.workspace);
            session.workspace = Some(Arc::new(imported.workspace));
            state.record_dialog_directory_locked(
                session,
                DialogDirectoryKind::Project,
                destination_path.parent().unwrap_or(destination_path),
            );
            if let Some(manifest_path) = manifest {
                state.record_recent_locked(
                    session,
                    StoredRecentProject {
                        name: view.name.clone(),
                        path: manifest_path,
                        kind: RecentProjectKind::Manifest,
                        paths: Vec::new(),
                    },
                );
            }
            Ok(view)
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn preview_save_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<SavePreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.preview_save"),
            OperationKind::Read,
        )?;
        let mut workspace = operation.snapshot.workspace()?.clone();
        let value = workspace.preview_save()?;
        operation.publish(workspace, false, value)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn save_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    revision: String,
) -> Result<Reply<SaveOutcome>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.save"),
            OperationKind::Read,
        )?;
        let prepared = operation
            .snapshot
            .workspace()?
            .clone()
            .prepare_save_previewed(&revision)?;
        operation.commit(|session| commit_save(session, prepared))
    })
    .await
}
