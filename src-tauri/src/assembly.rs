use crate::{
    background, run_workspace_apply, run_workspace_read,
    workbench::{AppState, Reply},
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

pub(crate) fn run_assembly_projection(
    state: &Arc<AppState>,
    fingerprint: &str,
) -> Result<Reply<AssemblyProjection>, LocalizedText> {
    state.read_workspace(fingerprint, |workspace| workspace.assembly_projection())
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn assembly_projection(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<AssemblyProjection>, LocalizedText> {
    background(state, move |state| {
        run_assembly_projection(&state, &fingerprint)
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
    run_workspace_read(state, fingerprint, move |workspace| {
        workspace.preview_assembly_change(&request)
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
    run_workspace_apply(
        state,
        fingerprint,
        autosar_config_core::product_message!("backend.assembly.edit"),
        move |workspace| workspace.apply_assembly_change(&request, revision.as_deref()),
        |workspace, path, history_depth| AssemblyApplyResult {
            workspace,
            path,
            history_depth,
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn assembly_candidates(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    query: ConnectionQuery,
) -> Result<Reply<Vec<AssemblyCandidate>>, LocalizedText> {
    run_workspace_read(state, fingerprint, move |workspace| {
        workspace.assembly_candidates(&query)
    })
    .await
}
