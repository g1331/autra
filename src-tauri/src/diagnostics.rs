use crate::{
    background,
    workbench::{AppState, OperationKind, Reply},
};
use autosar_config_core::{
    LocalizedText, WorkspaceView,
    arxml::diagnostics::{DiagnosticChange, DiagnosticDefaults, DiagnosticPreview},
};
use std::sync::Arc;
use tauri::State;

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct DiagnosticApplyResult {
    workspace: WorkspaceView,
    path: String,
    history_depth: u32,
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn diagnostic_defaults(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<DiagnosticDefaults>, LocalizedText> {
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.diagnostics.edit"),
            OperationKind::Read,
        )?;
        let defaults = op.snapshot.workspace()?.diagnostic_defaults()?;
        op.commit(|_| Ok(defaults))
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn preview_diagnostic_change(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: DiagnosticChange,
) -> Result<Reply<DiagnosticPreview>, LocalizedText> {
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.diagnostics.edit"),
            OperationKind::Read,
        )?;
        let preview = op
            .snapshot
            .workspace()?
            .preview_diagnostic_change(&request)?;
        op.commit(|_| Ok(preview))
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn apply_diagnostic_change(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: DiagnosticChange,
    revision: Option<String>,
) -> Result<Reply<DiagnosticApplyResult>, LocalizedText> {
    background(state, move |state| {
        let op = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.diagnostics.edit"),
            OperationKind::Edit,
        )?;
        let mut workspace = op.snapshot.workspace()?.clone();
        let path = workspace.apply_diagnostic_change(&request, revision.as_deref())?;
        let result = DiagnosticApplyResult {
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
