use crate::workbench::{
    AppState, Operation, OperationKind, ProjectPreferencePatch, Reply, TestbenchArtifact,
    display_path_string,
};
use crate::{integration_background, integration_failure};
use autosar_config_core::generator::StagedBuild;
use autosar_config_core::integration::testbench::{TestbenchCatalog, plan_build_fingerprint};
use autosar_config_core::integration::{
    DiagnosticCategory, ExternalSdkBuildReport, ExternalSdkProbeReport, FORMAT_VERSION,
    INTEGRATION_FORMAT, INTEGRATION_PATH, PlanDiagnostic, ValidatedIntegrationPlan,
    build_ecu_project, probe_external_sdk as core_probe_external_sdk, relative_built_binary_path,
    verify_ecu_project, verify_external_sdk_config_only_build,
};
use autosar_config_core::target::BuildTarget;
use autosar_config_core::{BuildReport, GenerationPreview, GenerationReport, RunReport};
use std::path::Path;
use std::sync::Arc;
use tauri::State;

pub(super) fn ecu_plan(
    operation: &Operation,
) -> Result<ValidatedIntegrationPlan, Vec<PlanDiagnostic>> {
    operation
        .snapshot
        .workspace()
        .map_err(integration_failure)?
        .saved_integration_plan()
}

pub(super) fn prepare_ecu_for_operation<'a>(
    operation: &Operation,
    plan: &'a ValidatedIntegrationPlan,
    handoff: bool,
) -> Result<autosar_config_core::PreparedProject<'a>, Vec<PlanDiagnostic>> {
    autosar_config_core::prepared::prepare_ecu_project_for_workspace_with_options(
        operation
            .snapshot
            .workspace()
            .map_err(integration_failure)?,
        plan,
        operation.snapshot.target,
        autosar_config_core::DeliveryOptions {
            delivery_mode: operation.snapshot.delivery_mode,
            handoff,
            with_app_tests: !operation.snapshot.delivery_mode.is_config_only()
                && operation.snapshot.with_app_tests,
        },
    )
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn preview_ecu_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    output_directory: String,
    handoff: bool,
) -> Result<Reply<GenerationPreview>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.preview_ecu"),
                OperationKind::Read,
            )
            .map_err(integration_failure)?;
        let plan = ecu_plan(&operation)?;
        let project = prepare_ecu_for_operation(&operation, &plan, handoff)?;
        let value = project
            .preview(Path::new(&output_directory))
            .map_err(integration_failure)?;
        operation
            .commit(|_| {
                operation.snapshot.workspace()?.verify_saved_sources()?;
                Ok(value)
            })
            .map_err(integration_failure)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn generate_ecu_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    output_directory: String,
    handoff: bool,
    revision: String,
) -> Result<Reply<GenerationReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.generate_ecu"),
                OperationKind::Read,
            )
            .map_err(integration_failure)?;
        let plan = ecu_plan(&operation)?;
        let project = prepare_ecu_for_operation(&operation, &plan, handoff)?;
        let staged = project
            .stage_previewed(Path::new(&output_directory), &revision)
            .map_err(integration_failure)?;
        operation
            .commit(|session| {
                operation.snapshot.workspace()?.verify_saved_sources()?;
                let report = staged.commit()?;
                state.record_project_paths_locked(
                    session,
                    ProjectPreferencePatch {
                        ecu_output_directory: Some(report.output_directory.clone()),
                        ..Default::default()
                    },
                    None,
                );
                Ok(report)
            })
            .map_err(integration_failure)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn preflight_ecu(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    handoff: bool,
) -> Result<Reply<autosar_config_core::prepared::PreflightReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        let capabilities = state.capabilities().map_err(integration_failure)?;
        if capabilities.delivery_mode.is_config_only() {
            return Err(integration_failure(autosar_config_core::product_message!(
                "backend.delivery.config_only_no_host_build"
            )));
        }
        let native = capabilities.native_execution;
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.preflight_ecu"),
                if native {
                    OperationKind::Native
                } else {
                    OperationKind::Read
                },
            )
            .map_err(integration_failure)?;
        if operation.snapshot.delivery_mode.is_config_only() {
            return Err(integration_failure(autosar_config_core::product_message!(
                "backend.delivery.config_only_no_host_build"
            )));
        }
        let plan = ecu_plan(&operation)?;
        let project = prepare_ecu_for_operation(&operation, &plan, handoff)?;
        let value = if native {
            project.native_preflight(
                operation
                    .snapshot
                    .tools
                    .as_deref()
                    .ok_or_else(|| integration_failure(autosar_config_core::product_message!("backend.workbench.execution_tools_missing")))?,
                operation.native_owner().map_err(integration_failure)?,
            )
        } else {
            let mut report = project.preflight().clone();
            report.logs.push(autosar_config_core::product_message!("backend.delivery.native_preflight_not_applicable", "target" => operation.snapshot.target.spec().id));
            report
        };
        operation
            .commit(|_| {
                operation.snapshot.workspace()?.verify_saved_sources()?;
                Ok(value)
            })
            .map_err(integration_failure)
    })
    .await
}

pub(super) fn check_target(
    output: &Path,
    target: BuildTarget,
) -> Result<(), autosar_config_core::LocalizedText> {
    let value: serde_json::Value = serde_json::from_slice(
        &std::fs::read(output.join("target.json")).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    if value["target"] != serde_json::to_value(target).map_err(|error| error.to_string())? {
        return Err(autosar_config_core::product_message!(
            "backend.delivery.target_mismatch"
        ));
    }
    Ok(())
}
pub(super) fn current_ecu(
    operation: &Operation,
    output: &Path,
) -> Result<ValidatedIntegrationPlan, Vec<PlanDiagnostic>> {
    check_target(output, operation.snapshot.target).map_err(integration_failure)?;
    let data: serde_json::Value = serde_json::from_slice(
        &std::fs::read(output.join(INTEGRATION_PATH))
            .map_err(|error| integration_failure(error.to_string()))?,
    )
    .map_err(|error| integration_failure(error.to_string()))?;
    if data["format"] != INTEGRATION_FORMAT || data["plan"]["formatVersion"] != FORMAT_VERSION {
        return Err(integration_failure(autosar_config_core::product_message!(
            "backend.integration.handoff.integration_format_unsupported"
        )));
    }
    let plan = ecu_plan(operation)?;
    if data["plan"]
        != serde_json::to_value(plan.description())
            .map_err(|error| integration_failure(error.to_string()))?
    {
        return Err(integration_failure(autosar_config_core::product_message!(
            "backend.delivery.saved_source_mismatch"
        )));
    }
    Ok(plan)
}

/// Rebuilds the delivery and checks the generated build inputs on disk.
pub(super) fn expected_ecu_files(
    operation: &Operation,
    plan: &ValidatedIntegrationPlan,
    source: &Path,
) -> Result<Vec<(String, Vec<u8>)>, Vec<PlanDiagnostic>> {
    let files = prepare_ecu_for_operation(
        operation,
        plan,
        source
            .join(autosar_config_core::generator::delivery::HANDOFF_PATH)
            .exists(),
    )?
    .into_files();
    for (path, bytes) in &files {
        if (path == "CMakeLists.txt"
            || path.starts_with("generated/include/")
            || path.starts_with("generated/src/")
            || path.starts_with("generated/test_mocks/"))
            && std::fs::read(source.join(path)).as_deref().ok() != Some(bytes.as_slice())
        {
            return Err(integration_failure(autosar_config_core::product_message!(
                "backend.delivery.saved_source_mismatch"
            )));
        }
    }
    Ok(files)
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn build_ecu(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    output_directory: String,
    build_directory: String,
) -> Result<Reply<BuildReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        if state
            .capabilities()
            .map_err(integration_failure)?
            .delivery_mode
            .is_config_only()
        {
            return Err(integration_failure(autosar_config_core::product_message!(
                "backend.delivery.config_only_no_host_build"
            )));
        }
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.build_ecu"),
                OperationKind::Native,
            )
            .map_err(integration_failure)?;
        if operation.snapshot.delivery_mode.is_config_only() {
            return Err(integration_failure(autosar_config_core::product_message!(
                "backend.delivery.config_only_no_host_build"
            )));
        }
        let source = Path::new(&output_directory);
        let plan = current_ecu(&operation, source)?;
        let expected = expected_ecu_files(&operation, &plan, source)?;
        let staged =
            StagedBuild::new(source, Path::new(&build_directory)).map_err(integration_failure)?;
        let result = build_ecu_project(
            &expected,
            source,
            staged.directory(),
            operation.snapshot.tools.as_deref().ok_or_else(|| {
                integration_failure(autosar_config_core::product_message!(
                    "backend.workbench.execution_tools_missing"
                ))
            })?,
            operation.native_owner().map_err(integration_failure)?,
        )
        .map_err(integration_failure)?;
        current_ecu(&operation, source)?;
        operation
            .commit(|session| {
                let workspace = operation.snapshot.workspace()?;
                workspace.verify_saved_sources()?;
                let relative_binary =
                    relative_built_binary_path(staged.directory(), Path::new(&result.binary_path))?;
                let destination = staged.commit()?;
                state.record_project_paths_locked(
                    session,
                    ProjectPreferencePatch {
                        ecu_output_directory: Some(output_directory.clone()),
                        build_directory: Some(display_path_string(&destination)),
                        ..Default::default()
                    },
                    Some(operation.snapshot.target),
                );
                let built_binary = destination.join(relative_binary);
                if let Ok(ws_fp) = workspace.input_fingerprint()
                    && let Ok(plan_fp) = plan_build_fingerprint(
                        plan.description(),
                        &ws_fp,
                        operation.snapshot.target.spec().id,
                    )
                {
                    state.set_testbench_artifact(TestbenchArtifact {
                        binary_path: built_binary.clone(),
                        source_directory: source.to_path_buf(),
                        build_directory: destination.clone(),
                        plan_fingerprint: plan_fp,
                        target: operation.snapshot.target,
                        catalog: TestbenchCatalog::from_plan(plan.description()),
                        managed_root: None,
                    });
                }
                Ok(BuildReport {
                    binary_path: built_binary.display().to_string(),
                    log: result.log,
                })
            })
            .map_err(integration_failure)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn verify_ecu(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    output_directory: String,
) -> Result<Reply<RunReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        if state
            .capabilities()
            .map_err(integration_failure)?
            .delivery_mode
            .is_config_only()
        {
            return Err(integration_failure(autosar_config_core::product_message!(
                "backend.delivery.config_only_no_host_build"
            )));
        }
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.verify_ecu"),
                OperationKind::Native,
            )
            .map_err(integration_failure)?;
        if operation.snapshot.delivery_mode.is_config_only() {
            return Err(integration_failure(autosar_config_core::product_message!(
                "backend.delivery.config_only_no_host_build"
            )));
        }
        let source = Path::new(&output_directory);
        let plan = current_ecu(&operation, source)?;
        let expected = expected_ecu_files(&operation, &plan, source)?;
        let value = verify_ecu_project(
            &expected,
            source,
            operation.snapshot.tools.as_deref().ok_or_else(|| {
                integration_failure(autosar_config_core::product_message!(
                    "backend.workbench.execution_tools_missing"
                ))
            })?,
            operation.native_owner().map_err(integration_failure)?,
        )
        .map_err(integration_failure)?;
        current_ecu(&operation, source)?;
        operation
            .commit(|_| {
                operation.snapshot.workspace()?.verify_saved_sources()?;
                Ok(value)
            })
            .map_err(integration_failure)
    })
    .await
}

fn external_sdk_failure(
    message: impl Into<autosar_config_core::LocalizedText>,
) -> Vec<PlanDiagnostic> {
    vec![PlanDiagnostic {
        category: DiagnosticCategory::Tool,
        code: "EXTERNAL_SDK_DIRECTORY".into(),
        file: None,
        object: None,
        message: message.into(),
        remedy: autosar_config_core::product_message!("backend.external_sdk.directory_remedy"),
    }]
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn probe_external_sdk(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    sdk_directory: String,
) -> Result<Reply<ExternalSdkProbeReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.probe_external_sdk"),
                OperationKind::Read,
            )
            .map_err(integration_failure)?;
        let plan = ecu_plan(&operation)?;
        let report = core_probe_external_sdk(
            &plan,
            Path::new(sdk_directory.trim()),
            operation.snapshot.tools.as_deref(),
        )
        .map_err(external_sdk_failure)?;
        operation
            .commit(|session| {
                operation.snapshot.workspace()?.verify_saved_sources()?;
                state.record_project_paths_locked(
                    session,
                    ProjectPreferencePatch {
                        external_sdk_directory: Some(report.sdk_root.clone()),
                        ..Default::default()
                    },
                    None,
                );
                Ok(report)
            })
            .map_err(integration_failure)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn verify_external_sdk_build(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    sdk_directory: String,
) -> Result<Reply<ExternalSdkBuildReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!(
                    "backend.operation.verify_external_sdk_build"
                ),
                OperationKind::Native,
            )
            .map_err(integration_failure)?;
        let plan = ecu_plan(&operation)?;
        let workspace = operation
            .snapshot
            .workspace()
            .map_err(integration_failure)?;
        let tools = operation.snapshot.tools.as_deref().ok_or_else(|| {
            integration_failure(autosar_config_core::product_message!(
                "backend.workbench.execution_tools_missing"
            ))
        })?;
        let owner = operation.native_owner().map_err(integration_failure)?;
        let report = verify_external_sdk_config_only_build(
            workspace,
            &plan,
            operation.snapshot.target,
            Path::new(sdk_directory.trim()),
            tools,
            owner,
        )
        .map_err(external_sdk_failure)?;
        operation
            .commit(|session| {
                operation.snapshot.workspace()?.verify_saved_sources()?;
                state.record_project_paths_locked(
                    session,
                    ProjectPreferencePatch {
                        external_sdk_directory: Some(report.sdk_root.clone()),
                        ..Default::default()
                    },
                    None,
                );
                Ok(report)
            })
            .map_err(integration_failure)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_sdk_failure_uses_sdk_code_remedy_and_interpolated_paths() {
        let missing_a = autosar_config_core::product_message!(
            "backend.external_sdk.directory_missing",
            "path" => "/opt/vendor/missing-a"
        );
        let missing_b = autosar_config_core::product_message!(
            "backend.external_sdk.directory_missing",
            "path" => "/opt/vendor/missing-b"
        );
        let diag_a = external_sdk_failure(missing_a);
        let diag_b = external_sdk_failure(missing_b);

        assert_eq!(diag_a.len(), 1);
        assert_eq!(diag_a[0].category, DiagnosticCategory::Tool);
        assert_eq!(diag_a[0].code, "EXTERNAL_SDK_DIRECTORY");
        assert!(
            diag_a[0]
                .message
                .to_string()
                .contains("/opt/vendor/missing-a")
        );
        assert!(!diag_a[0].message.to_string().contains("{path}"));
        assert!(
            diag_b[0]
                .message
                .to_string()
                .contains("/opt/vendor/missing-b")
        );
        assert_ne!(diag_a[0].message.to_string(), diag_b[0].message.to_string());
        assert!(
            diag_a[0]
                .remedy
                .to_string()
                .contains("external chip SDK / MCAL directory")
        );
        assert!(
            !diag_a[0]
                .remedy
                .to_string()
                .contains("stale-operation conflict")
        );
    }
}
