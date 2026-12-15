use crate::{
    background,
    workbench::{AppState, OperationKind, Reply},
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

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn gateway_projection(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<GatewayProjection>, LocalizedText> {
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.gateway.edit"),
            OperationKind::Read,
        )?;
        let projection = op.snapshot.workspace()?.gateway_projection()?;
        op.commit(|_| Ok(projection))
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
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.gateway.edit"),
            OperationKind::Read,
        )?;
        let preview = op.snapshot.workspace()?.preview_gateway_change(&request)?;
        op.commit(|_| Ok(preview))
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
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.gateway.edit"),
            OperationKind::Edit,
        )?;
        let mut workspace = op.snapshot.workspace()?.clone();
        let path = workspace.apply_gateway_change(&request, revision.as_deref())?;
        let result = GatewayApplyResult {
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
