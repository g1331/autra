use crate::background;
use crate::workbench::{AppState, OperationKind, RecentProject, RecentProjectKind, Reply};
use autosar_config_core::dbc::{
    DbcChannelInput, DbcExportBundle, DbcExportReport, DbcInspectionReport,
    DbcProjectCreationPreview, DbcProjectCreationRequest, inspect_dbc_files,
};
use autosar_config_core::{Workspace, WorkspaceView};
use std::path::Path;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn inspect_dbc_import(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    channels: Vec<DbcChannelInput>,
    ecu_node: Option<String>,
) -> Result<Reply<DbcInspectionReport>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.inspect_dbc"),
            OperationKind::Open,
        )?;
        let report = inspect_dbc_files(&channels, ecu_node.as_deref())?;
        operation.commit(|_| Ok(report))
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_dbc_project_creation(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: DbcProjectCreationRequest,
) -> Result<Reply<DbcProjectCreationPreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.preview_dbc_import"),
            OperationKind::Open,
        )?;
        let preview = Workspace::preview_dbc_project_creation(&request)?;
        operation.commit(|_| Ok(preview))
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn create_dbc_project_previewed(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    preview: DbcProjectCreationPreview,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.create_dbc_project"),
            OperationKind::Open,
        )?;
        operation.commit(move |session| {
            let workspace = Workspace::create_dbc_project_previewed(&preview)?;
            let view = workspace.view();
            let manifest = Path::new(&preview.project.directory).join("workbench-project.json");
            session.invalidate()?;
            session.workspace = Some(Arc::new(workspace));
            state.record_recent_locked(
                session,
                RecentProject {
                    name: view.name.clone(),
                    path: manifest.to_string_lossy().into_owned(),
                    kind: RecentProjectKind::Manifest,
                    paths: Vec::new(),
                },
            );
            Ok(view)
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_export_dbc(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<DbcExportBundle>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.preview_dbc_export"),
            OperationKind::Read,
        )?;
        let bundle = operation.snapshot.workspace()?.export_dbc()?;
        operation.commit(|_| Ok(bundle))
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn export_dbc_to_directory(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    directory: String,
) -> Result<Reply<DbcExportReport>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.export_dbc"),
            OperationKind::Read,
        )?;
        let report = operation
            .snapshot
            .workspace()?
            .export_dbc_to_directory(Path::new(&directory))?;
        operation.commit(|_| Ok(report))
    })
    .await
}
