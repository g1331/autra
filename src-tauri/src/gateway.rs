use crate::{
    background, run_workspace_apply, run_workspace_read,
    workbench::{AppState, Reply},
};
use autosar_config_core::{
    LocalizedText, WorkspaceView,
    arxml::gateway::{GatewayChange, GatewayPreview, GatewayProjection},
};
use std::sync::Arc;
use tauri::State;

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct GatewayApplyResult {
    workspace: WorkspaceView,
    path: String,
    history_depth: u32,
}

pub(crate) fn run_gateway_projection(
    state: &Arc<AppState>,
    fingerprint: &str,
) -> Result<Reply<GatewayProjection>, LocalizedText> {
    state.read_workspace(fingerprint, |workspace| workspace.gateway_projection())
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn gateway_projection(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<GatewayProjection>, LocalizedText> {
    background(state, move |state| {
        run_gateway_projection(&state, &fingerprint)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_gateway_change(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: GatewayChange,
) -> Result<Reply<GatewayPreview>, LocalizedText> {
    run_workspace_read(state, fingerprint, move |workspace| {
        workspace.preview_gateway_change(&request)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn apply_gateway_change(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: GatewayChange,
    revision: Option<String>,
) -> Result<Reply<GatewayApplyResult>, LocalizedText> {
    run_workspace_apply(
        state,
        fingerprint,
        autosar_config_core::product_message!("backend.gateway.edit"),
        move |workspace| workspace.apply_gateway_change(&request, revision.as_deref()),
        |workspace, path, history_depth| GatewayApplyResult {
            workspace,
            path,
            history_depth,
        },
    )
    .await
}
