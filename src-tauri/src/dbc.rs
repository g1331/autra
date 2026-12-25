use crate::background;
use crate::workbench::{
    AppState, DialogDirectoryKind, OperationKind, ProjectPreferencePatch, RecentProjectKind, Reply,
    StoredRecentProject, display_path_string,
};
use autosar_config_core::dbc::{
    CanChannelRemovalPreview, CanChannelRemovalRequest, CanChannelRemovalStats,
    DbcChannelAdditionPreview, DbcChannelAdditionRequest, DbcChannelAdditionStats, DbcChannelInput,
    DbcDeltaApplyOutcome, DbcDeltaPreview, DbcDeltaRequest, DbcExportBundle, DbcExportReport,
    DbcInspectionReport, DbcProjectCreationPreview, DbcProjectCreationRequest,
    WorkspaceDbcChannelInfo, inspect_dbc_files_with_encoding,
};
use autosar_config_core::project_model::ProjectProjection;
use autosar_config_core::{NetworkTextEncoding, Workspace, WorkspaceView};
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
    encoding: Option<NetworkTextEncoding>,
) -> Result<Reply<DbcInspectionReport>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.inspect_dbc"),
            OperationKind::Open,
        )?;
        let report = inspect_dbc_files_with_encoding(
            &channels,
            ecu_node.as_deref(),
            encoding.unwrap_or_default(),
        )?;
        let first_dbc = channels.first().map(|channel| channel.path.clone());
        operation.commit(|session| {
            if let Some(dbc_path) = first_dbc.as_deref() {
                state.record_dialog_directory_locked(
                    session,
                    DialogDirectoryKind::Dbc,
                    Path::new(dbc_path),
                );
            }
            Ok(report)
        })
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
            let manifest = workspace
                .project_manifest_path()
                .map(display_path_string)
                .unwrap_or_else(|| {
                    display_path_string(&Path::new(&preview.project.directory).join(
                        autosar_config_core::arxml::autra_manifest_file_name(&view.name),
                    ))
                });
            let project_dir = Path::new(&preview.project.directory);
            session.invalidate()?;
            state.restore_project_delivery_mode_locked(session, &workspace);
            session.workspace = Some(Arc::new(workspace));
            state.record_dialog_directory_locked(
                session,
                DialogDirectoryKind::Project,
                project_dir.parent().unwrap_or(project_dir),
            );
            state.record_recent_locked(
                session,
                StoredRecentProject {
                    name: view.name.clone(),
                    path: manifest,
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
        operation.commit(|session| {
            state.record_project_paths_locked(
                session,
                ProjectPreferencePatch {
                    dbc_export_directory: Some(directory.clone()),
                    ..Default::default()
                },
                None,
            );
            Ok(report)
        })
    })
    .await
}

pub(crate) fn run_list_dbc_channels(
    state: &Arc<AppState>,
    fingerprint: &str,
) -> Result<Reply<Vec<WorkspaceDbcChannelInfo>>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.list_dbc_channels"),
        OperationKind::Read,
    )?;
    let channels = operation.snapshot.workspace()?.list_dbc_channels()?;
    operation.commit(|_| Ok(channels))
}

pub(crate) fn run_preview_dbc_delta_update(
    state: &Arc<AppState>,
    fingerprint: &str,
    request: &DbcDeltaRequest,
) -> Result<Reply<DbcDeltaPreview>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.preview_dbc_delta"),
        OperationKind::Read,
    )?;
    let preview = operation
        .snapshot
        .workspace()?
        .preview_dbc_delta_update(request)?;
    let dbc_path = request.dbc_path.clone();
    operation.commit(|session| {
        if !dbc_path.trim().is_empty() {
            state.record_dialog_directory_locked(
                session,
                DialogDirectoryKind::Dbc,
                Path::new(&dbc_path),
            );
        }
        Ok(preview)
    })
}

pub(crate) fn run_apply_dbc_delta_update(
    state: &Arc<AppState>,
    fingerprint: &str,
    request: &DbcDeltaRequest,
    revision: &str,
) -> Result<Reply<DbcDeltaApplyOutcome>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.apply_dbc_delta"),
        OperationKind::Edit,
    )?;
    let mut workspace = operation.snapshot.workspace()?.clone();
    let (stats, changed_files) = workspace.apply_dbc_delta_update(request, revision)?;
    let view = workspace.view();
    let ws_fingerprint = workspace.input_fingerprint()?;
    let mut projection = workspace.project_projection(&ws_fingerprint)?;
    let dbc_path = request.dbc_path.clone();
    operation.commit(move |session| {
        session.invalidate()?;
        session.workspace = Some(Arc::new(workspace));
        if !dbc_path.trim().is_empty() {
            state.record_dialog_directory_locked(
                session,
                DialogDirectoryKind::Dbc,
                Path::new(&dbc_path),
            );
        }
        projection.input_fingerprint = state.fingerprint(session);
        Ok(DbcDeltaApplyOutcome {
            workspace: view,
            projection,
            stats,
            changed_files,
        })
    })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn list_dbc_channels(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<Vec<WorkspaceDbcChannelInfo>>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_list_dbc_channels(&state, &fingerprint)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_dbc_delta_update(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: DbcDeltaRequest,
) -> Result<Reply<DbcDeltaPreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_preview_dbc_delta_update(&state, &fingerprint, &request)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn apply_dbc_delta_update(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: DbcDeltaRequest,
    revision: String,
) -> Result<Reply<DbcDeltaApplyOutcome>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_apply_dbc_delta_update(&state, &fingerprint, &request, &revision)
    })
    .await
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct DbcChannelAdditionApplyResult {
    workspace: WorkspaceView,
    stats: DbcChannelAdditionStats,
    history_depth: u32,
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_dbc_channel_addition(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: DbcChannelAdditionRequest,
) -> Result<Reply<DbcChannelAdditionPreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.preview_dbc_channel_addition"),
            OperationKind::Read,
        )?;
        let preview = operation
            .snapshot
            .workspace()?
            .preview_dbc_channel_addition(&request)?;
        operation.commit(|session| {
            state.record_dialog_directory_locked(
                session,
                DialogDirectoryKind::Dbc,
                Path::new(request.dbc_path.trim()),
            );
            Ok(preview)
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn apply_dbc_channel_addition(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: DbcChannelAdditionRequest,
    revision: String,
) -> Result<Reply<DbcChannelAdditionApplyResult>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.apply_dbc_channel_addition"),
            OperationKind::Edit,
        )?;
        let mut workspace = operation.snapshot.workspace()?.clone();
        let stats = workspace.apply_dbc_channel_addition(&request, &revision)?;
        let result = DbcChannelAdditionApplyResult {
            workspace: workspace.view(),
            stats,
            history_depth: workspace.history_state().undo_depth,
        };
        operation.commit(move |session| {
            session.invalidate()?;
            session.workspace = Some(Arc::new(workspace));
            state.record_dialog_directory_locked(
                session,
                DialogDirectoryKind::Dbc,
                Path::new(request.dbc_path.trim()),
            );
            Ok(result)
        })
    })
    .await
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct CanChannelRemovalApplyResult {
    workspace: WorkspaceView,
    projection: ProjectProjection,
    stats: CanChannelRemovalStats,
    history_depth: u32,
}

pub(crate) fn run_preview_can_channel_removal(
    state: &Arc<AppState>,
    fingerprint: &str,
    request: &CanChannelRemovalRequest,
) -> Result<Reply<CanChannelRemovalPreview>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.preview_can_channel_removal"),
        OperationKind::Read,
    )?;
    let preview = operation
        .snapshot
        .workspace()?
        .preview_can_channel_removal(request)?;
    operation.commit(|_| Ok(preview))
}

pub(crate) fn run_apply_can_channel_removal(
    state: &Arc<AppState>,
    fingerprint: &str,
    request: &CanChannelRemovalRequest,
    revision: &str,
) -> Result<Reply<CanChannelRemovalApplyResult>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.apply_can_channel_removal"),
        OperationKind::Edit,
    )?;
    let mut workspace = operation.snapshot.workspace()?.clone();
    let stats = workspace.apply_can_channel_removal(request, revision)?;
    let view = workspace.view();
    let ws_fingerprint = workspace.input_fingerprint()?;
    let mut projection = workspace.project_projection(&ws_fingerprint)?;
    let history_depth = workspace.history_state().undo_depth;
    operation.commit(move |session| {
        session.invalidate()?;
        session.workspace = Some(Arc::new(workspace));
        projection.input_fingerprint = state.fingerprint(session);
        Ok(CanChannelRemovalApplyResult {
            workspace: view,
            projection,
            stats,
            history_depth,
        })
    })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_can_channel_removal(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: CanChannelRemovalRequest,
) -> Result<Reply<CanChannelRemovalPreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_preview_can_channel_removal(&state, &fingerprint, &request)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn apply_can_channel_removal(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: CanChannelRemovalRequest,
    revision: String,
) -> Result<Reply<CanChannelRemovalApplyResult>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_apply_can_channel_removal(&state, &fingerprint, &request, &revision)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn desktop_dbc_delta_apply_and_undo_redo_updates_capabilities_and_dirty_state() {
        let root =
            std::env::temp_dir().join(format!("autra-desktop-dbc-delta-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();

        let dbc_v1 = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Sensor
BO_ 256 SpeedMsg: 8 Sensor
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
BO_ 512 StatusMsg: 8 BodyEcu
 SG_ State : 0|8@1+ (1,0) [0|255] "" Sensor
"#;
        let dbc_v2 = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Sensor
BO_ 256 SpeedMsg: 8 Sensor
 SG_ SpeedKph : 0|12@1+ (0.05,0) [0|200] "km/h" BodyEcu
BO_ 512 StatusMsg: 8 BodyEcu
 SG_ State : 0|8@1+ (1,0) [0|255] "" Sensor
BO_ 288 BrakeMsg: 8 Sensor
 SG_ BrakePct : 0|8@1+ (1,0) [0|100] "%" BodyEcu
"#;
        let v1_path = root.join("v1.dbc");
        let v2_path = root.join("v2.dbc");
        fs::write(&v1_path, dbc_v1).unwrap();
        fs::write(&v2_path, dbc_v2).unwrap();

        let project_dir = root.join("Project");
        let create_preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
            directory: project_dir.to_string_lossy().into_owned(),
            name: "DesktopDeltaEcu".into(),
            ecu_node: "BodyEcu".into(),
            channels: vec![DbcChannelInput {
                channel_name: "MainCan".into(),
                path: v1_path.to_string_lossy().into_owned(),
            }],
            encoding: None,
        })
        .unwrap();
        let workspace = Workspace::create_dbc_project_previewed(&create_preview).unwrap();

        let state = AppState::new(root.join("settings.json")).unwrap();
        let fp0 = state.capabilities().unwrap().fingerprint;
        let op = state
            .begin(
                &fp0,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        let opened = op.publish(workspace, true, ()).unwrap();
        let fp1 = opened.capabilities.fingerprint;
        assert!(!opened.capabilities.can_undo);

        let ch_reply = run_list_dbc_channels(&state, &fp1).unwrap();
        assert_eq!(ch_reply.value.len(), 1);
        assert_eq!(ch_reply.value[0].channel_name, "MainCan");

        let req = DbcDeltaRequest {
            target_channel: ch_reply.value[0].cluster_path.clone(),
            dbc_path: v2_path.to_string_lossy().into_owned(),
            ecu_node: Some("BodyEcu".into()),
            encoding: None,
        };
        let preview_reply = run_preview_dbc_delta_update(&state, &fp1, &req).unwrap();
        assert_eq!(
            preview_reply.value.cluster_path,
            ch_reply.value[0].cluster_path
        );
        assert!(preview_reply.value.can_apply);
        assert_eq!(preview_reply.value.stats.added_messages, 1);
        assert_eq!(preview_reply.value.stats.modified_messages, 1);

        let apply_reply =
            run_apply_dbc_delta_update(&state, &fp1, &req, &preview_reply.value.revision).unwrap();
        assert!(apply_reply.value.workspace.dirty);
        assert!(apply_reply.capabilities.can_undo);
        assert!(!apply_reply.capabilities.can_redo);
        assert_ne!(apply_reply.capabilities.fingerprint, fp1);
        assert_eq!(
            apply_reply.value.projection.input_fingerprint,
            apply_reply.capabilities.fingerprint
        );

        let fp2 = apply_reply.capabilities.fingerprint;
        let undo_reply = state.undo_workspace(&fp2).unwrap();
        assert!(!undo_reply.value.workspace.dirty);
        assert!(!undo_reply.capabilities.can_undo);
        assert!(undo_reply.capabilities.can_redo);

        let fp3 = undo_reply.capabilities.fingerprint;
        let redo_reply = state.redo_workspace(&fp3).unwrap();
        assert!(redo_reply.value.workspace.dirty);
        assert!(redo_reply.capabilities.can_undo);
        assert!(!redo_reply.capabilities.can_redo);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn desktop_can_channel_removal_preview_apply_and_undo_redo() {
        let root = std::env::temp_dir().join(format!(
            "autra-desktop-can-channel-remove-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();

        let dbc_a = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Sensor
BO_ 256 SpeedMsg: 8 Sensor
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
BO_ 512 StatusMsg: 8 BodyEcu
 SG_ State : 0|8@1+ (1,0) [0|255] "" Sensor
"#;
        let dbc_b = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Sensor
BO_ 288 BrakeMsg: 8 Sensor
 SG_ BrakePct : 0|8@1+ (1,0) [0|100] "%" BodyEcu
BO_ 544 LampMsg: 8 BodyEcu
 SG_ LampOn : 0|8@1+ (1,0) [0|1] "" Sensor
"#;
        let a_path = root.join("a.dbc");
        let b_path = root.join("b.dbc");
        fs::write(&a_path, dbc_a).unwrap();
        fs::write(&b_path, dbc_b).unwrap();

        let project_dir = root.join("Project");
        let create_preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
            directory: project_dir.to_string_lossy().into_owned(),
            name: "DesktopRemoveEcu".into(),
            ecu_node: "BodyEcu".into(),
            channels: vec![DbcChannelInput {
                channel_name: "MainCan".into(),
                path: a_path.to_string_lossy().into_owned(),
            }],
            encoding: None,
        })
        .unwrap();
        let mut workspace = Workspace::create_dbc_project_previewed(&create_preview).unwrap();
        let add_req = DbcChannelAdditionRequest {
            dbc_path: b_path.to_string_lossy().into_owned(),
            channel_name: "AuxCan".into(),
            ecu_node: Some("BodyEcu".into()),
            fd_enabled: None,
            nominal_bitrate: None,
            data_bitrate: None,
            encoding: None,
        };
        let add_preview = workspace.preview_dbc_channel_addition(&add_req).unwrap();
        assert!(add_preview.can_apply, "{:?}", add_preview.findings);
        workspace
            .apply_dbc_channel_addition(&add_req, &add_preview.revision)
            .unwrap();

        let state = AppState::new(root.join("settings.json")).unwrap();
        let fp0 = state.capabilities().unwrap().fingerprint;
        let op = state
            .begin(
                &fp0,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        let opened = op.publish(workspace, true, ()).unwrap();
        let fp1 = opened.capabilities.fingerprint;

        let channels = run_list_dbc_channels(&state, &fp1).unwrap().value;
        assert_eq!(channels.len(), 2);

        // MainCan has built-in CanTp/Dcm diagnostics -> preview must block and apply must reject.
        let main_req = CanChannelRemovalRequest {
            cluster_path: channels[0].cluster_path.clone(),
        };
        let blocked = run_preview_can_channel_removal(&state, &fp1, &main_req)
            .unwrap()
            .value;
        assert!(!blocked.can_apply);
        assert!(!blocked.reference_impacts.is_empty());
        assert!(run_apply_can_channel_removal(&state, &fp1, &main_req, &blocked.revision).is_err());

        // AuxCan has no external references -> preview and apply succeed in one undoable step.
        let aux_req = CanChannelRemovalRequest {
            cluster_path: channels[1].cluster_path.clone(),
        };
        let preview_reply = run_preview_can_channel_removal(&state, &fp1, &aux_req).unwrap();
        assert!(preview_reply.value.can_apply);
        assert_eq!(preview_reply.value.remaining_channels, 1);

        // Stale revision must be rejected.
        assert!(run_apply_can_channel_removal(&state, &fp1, &aux_req, "stale").is_err());

        let apply_reply =
            run_apply_can_channel_removal(&state, &fp1, &aux_req, &preview_reply.value.revision)
                .unwrap();
        assert!(apply_reply.value.workspace.dirty);
        assert_eq!(apply_reply.value.stats.remaining_channels, 1);
        assert_eq!(apply_reply.value.history_depth, 2);
        assert!(apply_reply.capabilities.can_undo);
        assert_eq!(
            apply_reply.value.projection.input_fingerprint,
            apply_reply.capabilities.fingerprint
        );

        let fp2 = apply_reply.capabilities.fingerprint;
        assert_eq!(run_list_dbc_channels(&state, &fp2).unwrap().value.len(), 1);

        let undo_reply = state.undo_workspace(&fp2).unwrap();
        let fp3 = undo_reply.capabilities.fingerprint;
        assert_eq!(run_list_dbc_channels(&state, &fp3).unwrap().value.len(), 2);

        let redo_reply = state.redo_workspace(&fp3).unwrap();
        let fp4 = redo_reply.capabilities.fingerprint;
        assert_eq!(run_list_dbc_channels(&state, &fp4).unwrap().value.len(), 1);

        let _ = fs::remove_dir_all(&root);
    }
}
