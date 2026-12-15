use crate::{
    background,
    workbench::{AppState, OperationKind, Reply},
};
use autosar_config_core::{
    LocalizedText, WorkspaceView,
    arxml::diagnostics::{DiagnosticChange, DiagnosticDefaults, DiagnosticPreview},
    odx::OdxExportOutcome,
};
use std::path::Path;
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

pub(crate) fn run_export_odx_d(
    state: &Arc<AppState>,
    fingerprint: &str,
    output_path: &str,
) -> Result<Reply<OdxExportOutcome>, LocalizedText> {
    let op = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.export_odx_d"),
        OperationKind::Read,
    )?;
    let outcome = op
        .snapshot
        .workspace()?
        .export_odx_d_to_file(Path::new(output_path))?;
    op.commit(|_| Ok(outcome))
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn export_odx_d(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    output_path: String,
) -> Result<Reply<OdxExportOutcome>, LocalizedText> {
    background(state, move |state| {
        run_export_odx_d(&state, &fingerprint, &output_path)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use autosar_config_core::Workspace;
    use autosar_config_core::odx::validate_odx_d_xml;
    use std::fs;

    #[test]
    fn desktop_export_odx_d_writes_valid_odx_and_rejects_bare_project() {
        let root =
            std::env::temp_dir().join(format!("autra-desktop-odx-export-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();

        let project_dir = root.join("DiagProject");
        let workspace = Workspace::create(&project_dir, "DesktopOdxEcu").unwrap();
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

        let odx_path = root.join("desktop-ecu.odx-d");
        let reply = run_export_odx_d(&state, &fp1, odx_path.to_str().unwrap()).unwrap();
        assert!(reply.value.bytes_written > 0);
        assert!(reply.value.summary.did_count >= 1);
        let xml = fs::read_to_string(&odx_path).unwrap();
        let report = validate_odx_d_xml(&xml).unwrap();
        assert_eq!(report.model_version, "2.2.0");

        let bare_path = root.join("com_only.arxml");
        fs::write(
            &bare_path,
            r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0">
  <AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Ecuc</SHORT-NAME><ELEMENTS>
    <ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Com</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Com</DEFINITION-REF>
    </ECUC-MODULE-CONFIGURATION-VALUES>
  </ELEMENTS></AR-PACKAGE></AR-PACKAGES>
</AUTOSAR>"#,
        )
        .unwrap();
        let bare_ws = Workspace::open(vec![bare_path]).unwrap();
        let op2 = state
            .begin(
                &reply.capabilities.fingerprint,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        let opened2 = op2.publish(bare_ws, true, ()).unwrap();
        let bad_out = root.join("should-not-write.odx-d");
        assert!(
            run_export_odx_d(
                &state,
                &opened2.capabilities.fingerprint,
                bad_out.to_str().unwrap()
            )
            .is_err()
        );
        assert!(!bad_out.exists());

        let _ = fs::remove_dir_all(&root);
    }
}
