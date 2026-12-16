use crate::{
    background,
    workbench::{AppState, OperationKind, Reply},
};
use autosar_config_core::{
    LocalizedText, WorkspaceView,
    arxml::assembly::{
        AssemblyCandidate, AssemblyChange, AssemblyPreview, AssemblyProjection, ConnectionQuery,
    },
};
use std::sync::Arc;
use tauri::State;

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct AssemblyApplyResult {
    workspace: WorkspaceView,
    path: String,
    history_depth: u32,
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn assembly_projection(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<AssemblyProjection>, LocalizedText> {
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.assembly.edit"),
            OperationKind::Read,
        )?;
        let projection = op.snapshot.workspace()?.assembly_projection()?;
        op.commit(|_| Ok(projection))
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_assembly_change(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: AssemblyChange,
) -> Result<Reply<AssemblyPreview>, LocalizedText> {
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.assembly.edit"),
            OperationKind::Read,
        )?;
        let preview = op.snapshot.workspace()?.preview_assembly_change(&request)?;
        op.commit(|_| Ok(preview))
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn apply_assembly_change(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: AssemblyChange,
    revision: Option<String>,
) -> Result<Reply<AssemblyApplyResult>, LocalizedText> {
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.assembly.edit"),
            OperationKind::Edit,
        )?;
        let mut workspace = op.snapshot.workspace()?.clone();
        let path = workspace.apply_assembly_change(&request, revision.as_deref())?;
        let result = AssemblyApplyResult {
            workspace: workspace.view(),
            path,
            history_depth: workspace.history_state().undo_depth,
        };
        op.commit(move |session| {
            session.invalidate()?;
            session.workspace = Some(Arc::new(workspace));
            Ok(result)
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn assembly_candidates(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    query: ConnectionQuery,
) -> Result<Reply<Vec<AssemblyCandidate>>, LocalizedText> {
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.assembly.edit"),
            OperationKind::Read,
        )?;
        let candidates = op.snapshot.workspace()?.assembly_candidates(&query)?;
        op.commit(|_| Ok(candidates))
    })
    .await
}
