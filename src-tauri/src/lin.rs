use crate::background;
use crate::workbench::{AppState, DialogDirectoryKind, OperationKind, Reply};
use autosar_config_core::WorkspaceView;
use autosar_config_core::ldf::{
    LdfWorkspaceImportApplyStats, LdfWorkspaceImportPreview, LdfWorkspaceImportRequest,
    LinCommunicationProjection, LinScheduleEditPreview, LinScheduleEditRequest,
    apply_ldf_workspace_import, apply_lin_schedule_edit as core_apply_lin_schedule_edit,
    preview_ldf_workspace_import, preview_lin_schedule_edit as core_preview_lin_schedule_edit,
    project_lin_communication,
};
use autosar_config_core::project_model::ProjectProjection;
use std::path::Path;
use std::sync::Arc;
use tauri::State;

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct LdfImportApplyOutcome {
    pub workspace: WorkspaceView,
    pub projection: ProjectProjection,
    pub lin_projection: LinCommunicationProjection,
    pub stats: LdfWorkspaceImportApplyStats,
    pub history_depth: u32,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct LinScheduleEditApplyOutcome {
    pub workspace: WorkspaceView,
    pub projection: ProjectProjection,
    pub lin_projection: LinCommunicationProjection,
    pub channel_path: String,
    pub schedule_table_path: String,
    pub focus_entry_path: Option<String>,
    pub history_depth: u32,
}

pub(crate) fn run_preview_ldf_import(
    state: &Arc<AppState>,
    fingerprint: &str,
    request: &LdfWorkspaceImportRequest,
) -> Result<Reply<LdfWorkspaceImportPreview>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.preview_ldf_import"),
        OperationKind::Read,
    )?;
    let preview = preview_ldf_workspace_import(operation.snapshot.workspace()?, request)?;
    let ldf_path = request.ldf_path.clone();
    operation.commit(|session| {
        if !ldf_path.trim().is_empty() {
            state.record_dialog_directory_locked(
                session,
                DialogDirectoryKind::Dbc,
                Path::new(ldf_path.trim()),
            );
        }
        Ok(preview)
    })
}

pub(crate) fn run_apply_ldf_import(
    state: &Arc<AppState>,
    fingerprint: &str,
    request: &LdfWorkspaceImportRequest,
    revision: &str,
) -> Result<Reply<LdfImportApplyOutcome>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.apply_ldf_import"),
        OperationKind::Edit,
    )?;
    let mut workspace = operation.snapshot.workspace()?.clone();
    let (view, stats) = apply_ldf_workspace_import(&mut workspace, request, revision)?;
    let ws_fingerprint = workspace.input_fingerprint()?;
    let mut projection = workspace.project_projection(&ws_fingerprint)?;
    let lin_projection = project_lin_communication(&workspace, None)?;
    let history_depth = workspace.history_state().undo_depth;
    let ldf_path = request.ldf_path.clone();
    operation.commit(move |session| {
        session.invalidate()?;
        session.workspace = Some(Arc::new(workspace));
        if !ldf_path.trim().is_empty() {
            state.record_dialog_directory_locked(
                session,
                DialogDirectoryKind::Dbc,
                Path::new(ldf_path.trim()),
            );
        }
        projection.input_fingerprint = state.fingerprint(session);
        Ok(LdfImportApplyOutcome {
            workspace: view,
            projection,
            lin_projection,
            stats,
            history_depth,
        })
    })
}

pub(crate) fn run_lin_communication_projection(
    state: &Arc<AppState>,
    fingerprint: &str,
    channel_path: Option<&str>,
) -> Result<Reply<LinCommunicationProjection>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.lin_projection"),
        OperationKind::Read,
    )?;
    let lin_proj = project_lin_communication(operation.snapshot.workspace()?, channel_path)?;
    operation.commit(|_| Ok(lin_proj))
}

pub(crate) fn run_preview_lin_schedule_edit(
    state: &Arc<AppState>,
    fingerprint: &str,
    request: &LinScheduleEditRequest,
) -> Result<Reply<LinScheduleEditPreview>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.lin_schedule_preview"),
        OperationKind::Read,
    )?;
    let preview = core_preview_lin_schedule_edit(operation.snapshot.workspace()?, request)?;
    operation.commit(|_| Ok(preview))
}

pub(crate) fn run_apply_lin_schedule_edit(
    state: &Arc<AppState>,
    fingerprint: &str,
    request: &LinScheduleEditRequest,
    revision: &str,
) -> Result<Reply<LinScheduleEditApplyOutcome>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.lin_schedule_edit_slot"),
        OperationKind::Edit,
    )?;
    let mut workspace = operation.snapshot.workspace()?.clone();
    let result = core_apply_lin_schedule_edit(&mut workspace, request, revision)?;
    let ws_fingerprint = workspace.input_fingerprint()?;
    let mut projection = workspace.project_projection(&ws_fingerprint)?;
    operation.commit(move |session| {
        session.invalidate()?;
        session.workspace = Some(Arc::new(workspace));
        projection.input_fingerprint = state.fingerprint(session);
        Ok(LinScheduleEditApplyOutcome {
            workspace: result.workspace,
            projection,
            lin_projection: result.lin_projection,
            channel_path: result.channel_path,
            schedule_table_path: result.schedule_table_path,
            focus_entry_path: result.focus_entry_path,
            history_depth: result.history_depth,
        })
    })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_ldf_import(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: LdfWorkspaceImportRequest,
) -> Result<Reply<LdfWorkspaceImportPreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_preview_ldf_import(&state, &fingerprint, &request)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn apply_ldf_import(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: LdfWorkspaceImportRequest,
    revision: String,
) -> Result<Reply<LdfImportApplyOutcome>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_apply_ldf_import(&state, &fingerprint, &request, &revision)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn lin_communication_projection(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    channel_path: Option<String>,
) -> Result<Reply<LinCommunicationProjection>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_lin_communication_projection(&state, &fingerprint, channel_path.as_deref())
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_lin_schedule_edit(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: LinScheduleEditRequest,
) -> Result<Reply<LinScheduleEditPreview>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_preview_lin_schedule_edit(&state, &fingerprint, &request)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn apply_lin_schedule_edit(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: LinScheduleEditRequest,
    revision: String,
) -> Result<Reply<LinScheduleEditApplyOutcome>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_apply_lin_schedule_edit(&state, &fingerprint, &request, &revision)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use autosar_config_core::Workspace;
    use autosar_config_core::ldf::LinScheduleEditAction;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let path =
                std::env::temp_dir().join(format!("autra-{tag}-{}-{nanos}", std::process::id()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const DESKTOP_SAMPLE_LDF: &str = r#"
LIN_description_file;
LIN_protocol_version = "2.2";
LIN_language_version = "2.2";
LIN_speed = 19.2 kbps;
Channel_name = "LinBody";

Nodes {
  Master: BodyMaster, 10 ms, 0.5 ms;
  Slaves: WindowSlave;
}

Signals {
  WindowCmd: 8, 0, BodyMaster, WindowSlave;
  WindowPos: 8, 0, WindowSlave, BodyMaster;
}

Frames {
  BodyCmdFrame: 0x10, BodyMaster, 1 { WindowCmd, 0; }
  WindowStatusFrame: 0x11, WindowSlave, 1 { WindowPos, 0; }
}

Schedule_tables {
  NormalTable {
    BodyCmdFrame delay 10 ms;
    WindowStatusFrame delay 15 ms;
  }
}
"#;

    #[test]
    fn desktop_ldf_import_schedule_edit_and_global_undo_redo_update_capabilities() {
        let dir = TempDir::new("lin-desktop");
        let root = dir.0.as_path();
        let project_dir = root.join("LinDesktopEcu");
        let workspace = Workspace::create(&project_dir, "LinDesktopEcu").unwrap();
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

        let empty = run_lin_communication_projection(&state, &fp1, None).unwrap();
        assert!(empty.value.channels.is_empty());

        let ldf_path = root.join("body.ldf");
        fs::write(&ldf_path, DESKTOP_SAMPLE_LDF).unwrap();
        let req = LdfWorkspaceImportRequest {
            ldf_path: ldf_path.to_string_lossy().into_owned(),
            channel_name: None,
            package_name: None,
            lin_channel_id: None,
            include_trcv: false,
            trcv_channel_id: None,
            mcu_clock_ref: None,
            comm_channel_ref: None,
            ecuc_pdu_collection_path: None,
            allow_partial_import: false,
        };

        let preview = run_preview_ldf_import(&state, &fp1, &req).unwrap();
        assert!(
            preview.value.can_apply,
            "blockers={:?}",
            preview.value.blockers
        );
        let applied = run_apply_ldf_import(
            &state,
            &preview.capabilities.fingerprint,
            &req,
            &preview.value.revision,
        )
        .unwrap();
        assert!(applied.value.workspace.dirty);
        assert!(applied.capabilities.can_undo);
        assert!(!applied.capabilities.can_redo);
        assert_eq!(applied.value.lin_projection.channels.len(), 1);

        let proj_reply =
            run_lin_communication_projection(&state, &applied.capabilities.fingerprint, None)
                .unwrap();
        let ch = &proj_reply.value.channels[0];
        let normal = ch
            .schedules
            .iter()
            .find(|s| !s.is_null_schedule && s.editable)
            .expect("editable NormalTable");
        let entry0 = &normal.entries[0];

        let edit_req = LinScheduleEditRequest {
            channel_path: ch.lin_if_channel_path.clone(),
            schedule_table_path: normal.path.clone(),
            action: LinScheduleEditAction::SetSlotDelay {
                entry_path: entry0.path.clone(),
                delay_ms: 25,
            },
        };
        let edit_preview =
            run_preview_lin_schedule_edit(&state, &proj_reply.capabilities.fingerprint, &edit_req)
                .unwrap();
        assert!(edit_preview.value.has_changes);
        let edit_applied = run_apply_lin_schedule_edit(
            &state,
            &edit_preview.capabilities.fingerprint,
            &edit_req,
            &edit_preview.value.revision,
        )
        .unwrap();
        assert_eq!(edit_applied.value.history_depth, 2);

        // Undo 1: reverts schedule edit
        let undo1 = state
            .undo_workspace(&edit_applied.capabilities.fingerprint)
            .unwrap();
        assert!(undo1.capabilities.can_undo);
        assert!(undo1.capabilities.can_redo);

        // Undo 2: reverts entire LDF import in one step
        let undo2 = state
            .undo_workspace(&undo1.capabilities.fingerprint)
            .unwrap();
        assert!(!undo2.capabilities.can_undo);
        assert!(undo2.capabilities.can_redo);
        let after_undo_proj =
            run_lin_communication_projection(&state, &undo2.capabilities.fingerprint, None)
                .unwrap();
        assert!(after_undo_proj.value.channels.is_empty());

        // Redo restores LDF import cleanly
        let redo1 = state
            .redo_workspace(&after_undo_proj.capabilities.fingerprint)
            .unwrap();
        let after_redo_proj =
            run_lin_communication_projection(&state, &redo1.capabilities.fingerprint, None)
                .unwrap();
        assert_eq!(after_redo_proj.value.channels.len(), 1);
    }
}
