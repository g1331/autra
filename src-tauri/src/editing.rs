use crate::workbench::{AppState, HistoryOutcome, OperationKind, Reply};
use crate::{SaveOutcome, background, commit_save, integration_background, integration_failure};
use autosar_config_core::integration::{IntegrationEdit, IntegrationInspection, PlanDiagnostic};
use autosar_config_core::report::{ReportExportOutcome, ReportFormat};
use autosar_config_core::{SavePreview, WorkspaceView};
use std::path::Path;
use std::sync::Arc;
use tauri::State;

pub(crate) fn run_export_validation_report(
    state: &Arc<AppState>,
    fingerprint: &str,
    format: ReportFormat,
    output_path: &str,
) -> Result<Reply<ReportExportOutcome>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.export_validation_report"),
        OperationKind::Read,
    )?;
    let outcome = operation
        .snapshot
        .workspace()?
        .export_validation_report(format, Path::new(output_path))?;
    operation.commit(|_| Ok(outcome))
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn export_validation_report(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    format: ReportFormat,
    output_path: String,
) -> Result<Reply<ReportExportOutcome>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_export_validation_report(&state, &fingerprint, format, &output_path)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn validate_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<WorkspaceView>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.validate"),
            OperationKind::Read,
        )?;
        let mut workspace = operation.snapshot.workspace()?.clone();
        let value = workspace.validate()?;
        operation.publish(workspace, false, value)
    })
    .await
}
pub(crate) fn run_inspect_integration(
    state: &Arc<AppState>,
    fingerprint: &str,
) -> Result<Reply<IntegrationInspection>, Vec<PlanDiagnostic>> {
    state.read_workspace_result(fingerprint, integration_failure, |workspace| {
        Ok(workspace.inspect_integration())
    })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn inspect_integration(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<IntegrationInspection>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        run_inspect_integration(&state, &fingerprint)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn preview_variant_selection(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    selection: std::collections::BTreeMap<String, std::collections::BTreeSet<String>>,
) -> Result<Reply<Vec<autosar_config_core::integration::VariantDifference>>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        state.read_workspace_result(&fingerprint, integration_failure, move |workspace| {
            workspace.preview_variant_selection(selection)
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn edit_integration(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    changes: IntegrationEdit,
) -> Result<Reply<IntegrationInspection>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.edit_integration"),
                OperationKind::Edit,
            )
            .map_err(integration_failure)?;
        let mut workspace = operation
            .snapshot
            .workspace()
            .map_err(integration_failure)?
            .clone();
        let value = workspace.edit_integration(changes)?;
        operation
            .publish(workspace, true, value)
            .map_err(integration_failure)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn preview_integration_save(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<SavePreview>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.preview_integration_save"),
                OperationKind::Read,
            )
            .map_err(integration_failure)?;
        let workspace = operation
            .snapshot
            .workspace()
            .map_err(integration_failure)?
            .clone();
        let value = workspace.preview_integration_save()?;
        operation
            .publish(workspace, false, value)
            .map_err(integration_failure)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn save_integration(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    revision: String,
) -> Result<Reply<SaveOutcome>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.save_integration"),
                OperationKind::Read,
            )
            .map_err(integration_failure)?;
        let workspace = operation
            .snapshot
            .workspace()
            .map_err(integration_failure)?
            .clone();
        let prepared = workspace.prepare_integration_save_previewed(&revision)?;
        operation
            .commit(|session| commit_save(session, prepared))
            .map_err(integration_failure)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn undo_workspace(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    known_definition_fingerprint: Option<String>,
) -> Result<Reply<HistoryOutcome>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let mut reply = state.undo_workspace(&fingerprint)?;
        crate::workbench::compact_projection_for_ipc(
            &mut reply.value.projection,
            known_definition_fingerprint.as_deref(),
        );
        Ok(reply)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn redo_workspace(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    known_definition_fingerprint: Option<String>,
) -> Result<Reply<HistoryOutcome>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let mut reply = state.redo_workspace(&fingerprint)?;
        crate::workbench::compact_projection_for_ipc(
            &mut reply.value.projection,
            known_definition_fingerprint.as_deref(),
        );
        Ok(reply)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use autosar_config_core::Workspace;
    use autosar_config_core::dbc::{DbcChannelInput, DbcProjectCreationRequest};
    use std::fs;

    #[test]
    fn desktop_export_validation_report_writes_html_json_and_sarif() {
        let root = std::env::temp_dir().join(format!(
            "autra-desktop-validation-report-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();

        let dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Sensor
BO_ 256 SpeedMsg: 8 Sensor
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
"#;
        let dbc_path = root.join("body.dbc");
        fs::write(&dbc_path, dbc).unwrap();

        let project_dir = root.join("Project");
        let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
            directory: project_dir.to_string_lossy().into_owned(),
            name: "DesktopReportEcu".into(),
            ecu_node: "BodyEcu".into(),
            channels: vec![DbcChannelInput {
                channel_name: "MainCan".into(),
                path: dbc_path.to_string_lossy().into_owned(),
            }],
            encoding: None,
        })
        .unwrap();
        let workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();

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

        let html_path = root.join("report.html");
        let html_reply = run_export_validation_report(
            &state,
            &fp1,
            ReportFormat::Html,
            html_path.to_str().unwrap(),
        )
        .unwrap();
        assert!(html_reply.value.passed);
        assert_eq!(html_reply.value.format, ReportFormat::Html);
        assert!(
            fs::read_to_string(&html_path)
                .unwrap()
                .contains("DesktopReportEcu")
        );

        let sarif_path = root.join("report.sarif");
        let sarif_reply = run_export_validation_report(
            &state,
            &fp1,
            ReportFormat::Sarif,
            sarif_path.to_str().unwrap(),
        )
        .unwrap();
        assert_eq!(sarif_reply.value.format, ReportFormat::Sarif);
        let sarif_val: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&sarif_path).unwrap()).unwrap();
        assert_eq!(sarif_val["version"], "2.1.0");

        let json_path = root.join("report.json");
        let json_reply = run_export_validation_report(
            &state,
            &fp1,
            ReportFormat::Json,
            json_path.to_str().unwrap(),
        )
        .unwrap();
        assert_eq!(json_reply.value.format, ReportFormat::Json);
        let json_val: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&json_path).unwrap()).unwrap();
        assert_eq!(json_val["projectName"], "DesktopReportEcu");

        let _ = fs::remove_dir_all(&root);
    }
}
