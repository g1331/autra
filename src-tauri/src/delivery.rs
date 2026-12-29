use crate::workbench::{
    AppState, Operation, OperationKind, ProjectPreferencePatch, Reply, Snapshot, TestbenchArtifact,
    display_path_string,
};
use crate::{integration_background, integration_failure};
use autosar_config_core::generator::{
    StagedBuild, normalize_output_path, read_preview_file_from_verified_preview,
};
use autosar_config_core::integration::testbench::{TestbenchCatalog, plan_build_fingerprint};
use autosar_config_core::integration::{
    DiagnosticCategory, ExternalMcalArMinor, ExternalSdkBuildReport, ExternalSdkProbeReport,
    ExternalSdkSeamOptions, FORMAT_VERSION, INTEGRATION_FORMAT, INTEGRATION_PATH, PlanDiagnostic,
    ValidatedIntegrationPlan, build_ecu_project, host_verification_applicability,
    probe_external_sdk_with_options as core_probe_external_sdk_with_options,
    relative_built_binary_path, verify_ecu_project,
    verify_external_sdk_config_only_build_with_options,
};
use autosar_config_core::target::BuildTarget;
use autosar_config_core::{
    BuildReport, GenerationPreview, GenerationPreviewFileContent, GenerationReport, RunReport,
    VerificationOutcome,
};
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

pub(crate) const GENERATION_PREVIEW_STALE_CODE: &str = "GENERATION_PREVIEW_STALE";

fn is_generation_preview_stale_message(message: &autosar_config_core::LocalizedText) -> bool {
    match message {
        autosar_config_core::LocalizedText::Message(msg) => matches!(
            msg.key.as_ref(),
            "backend.generation.preview_stale" | "backend.generation.confirmation_stale"
        ),
        autosar_config_core::LocalizedText::Messages(items) => {
            items.iter().any(is_generation_preview_stale_message)
        }
        autosar_config_core::LocalizedText::Raw(_) => false,
    }
}

fn generation_preview_failure(
    message: impl Into<autosar_config_core::LocalizedText>,
) -> Vec<PlanDiagnostic> {
    let message = message.into();
    if is_generation_preview_stale_message(&message) {
        return vec![PlanDiagnostic {
            category: DiagnosticCategory::Tool,
            code: GENERATION_PREVIEW_STALE_CODE.into(),
            file: None,
            object: None,
            message,
            remedy: autosar_config_core::product_message!("backend.workbench.resolve_context"),
        }];
    }
    integration_failure(message)
}

pub(crate) fn run_read_generation_preview_file(
    state: &Arc<AppState>,
    fingerprint: &str,
    output_directory: &str,
    relative_path: &str,
) -> Result<Reply<GenerationPreviewFileContent>, Vec<PlanDiagnostic>> {
    // Pure read-only path: never reserves `session.active`, avoiding races
    // with rapid file clicks and Confirm/Generate.
    state
        .read_verified_preview_file(fingerprint, |preview| {
            let requested_output = normalize_output_path(Path::new(output_directory))?;
            if preview.output_directory != requested_output {
                return Err(autosar_config_core::product_message!(
                    "backend.generation.preview_stale"
                ));
            }
            if !preview.readable_paths.contains(relative_path) {
                return Err(autosar_config_core::product_message!(
                    "backend.delivery.portable_path_unsafe",
                    "path" => relative_path
                ));
            }
            read_preview_file_from_verified_preview(&preview.output_directory, relative_path)
        })
        .map_err(generation_preview_failure)
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn read_generation_preview_file(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    output_directory: String,
    relative_path: String,
) -> Result<Reply<GenerationPreviewFileContent>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        run_read_generation_preview_file(&state, &fingerprint, &output_directory, &relative_path)
    })
    .await
}

pub(crate) fn run_preview_ecu_project(
    state: &Arc<AppState>,
    fingerprint: &str,
    output_directory: &str,
    handoff: bool,
) -> Result<Reply<GenerationPreview>, Vec<PlanDiagnostic>> {
    let operation = state
        .begin(
            fingerprint,
            autosar_config_core::product_message!("backend.operation.preview_ecu"),
            OperationKind::Read,
        )
        .map_err(integration_failure)?;
    let plan = ecu_plan(&operation)?;
    let project = prepare_ecu_for_operation(&operation, &plan, handoff)?;
    let value = project
        .preview(Path::new(output_directory))
        .map_err(integration_failure)?;
    operation
        .commit(|session| {
            operation.snapshot.workspace()?.verify_saved_sources()?;
            state.record_generation_preview(session, &value);
            Ok(value)
        })
        .map_err(integration_failure)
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
        run_preview_ecu_project(&state, &fingerprint, &output_directory, handoff)
    })
    .await
}
pub(crate) fn run_generate_ecu_project(
    state: &Arc<AppState>,
    fingerprint: &str,
    output_directory: &str,
    handoff: bool,
    revision: &str,
) -> Result<Reply<GenerationReport>, Vec<PlanDiagnostic>> {
    let operation = state
        .begin(
            fingerprint,
            autosar_config_core::product_message!("backend.operation.generate_ecu"),
            OperationKind::Read,
        )
        .map_err(integration_failure)?;
    let plan = ecu_plan(&operation)?;
    let project = prepare_ecu_for_operation(&operation, &plan, handoff)?;
    let staged = project
        .stage_previewed(Path::new(output_directory), revision)
        .map_err(generation_preview_failure)?;
    operation
        .commit(|session| {
            operation.snapshot.workspace()?.verify_saved_sources()?;
            let report = staged.commit()?;
            state.clear_generation_preview(session);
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
        .map_err(generation_preview_failure)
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
        run_generate_ecu_project(&state, &fingerprint, &output_directory, handoff, &revision)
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
fn current_ecu_for_snapshot(
    snapshot: &Snapshot,
    output: &Path,
) -> Result<ValidatedIntegrationPlan, Vec<PlanDiagnostic>> {
    check_target(output, snapshot.target).map_err(integration_failure)?;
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
    let plan = snapshot
        .workspace()
        .map_err(integration_failure)?
        .saved_integration_plan()?;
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

pub(super) fn current_ecu(
    operation: &Operation,
    output: &Path,
) -> Result<ValidatedIntegrationPlan, Vec<PlanDiagnostic>> {
    current_ecu_for_snapshot(&operation.snapshot, output)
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
pub(crate) fn run_verify_ecu(
    state: &Arc<AppState>,
    fingerprint: &str,
    output_directory: &str,
) -> Result<Reply<RunReport>, Vec<PlanDiagnostic>> {
    let source = Path::new(output_directory);
    // 1. Evaluate applicability on a checked read-only snapshot BEFORE requiring
    //    native target/toolchain availability, while preserving Config-Only and
    //    source/target identity safeguards.
    let preflight_snapshot = state
        .read_delivery_snapshot(fingerprint)
        .map_err(integration_failure)?;
    if preflight_snapshot.delivery_mode.is_config_only() {
        return Err(integration_failure(autosar_config_core::product_message!(
            "backend.delivery.config_only_no_host_build"
        )));
    }
    let preflight_plan = current_ecu_for_snapshot(&preflight_snapshot, source)?;
    let preflight_applicability = host_verification_applicability(&preflight_plan);
    if !preflight_applicability.applicable {
        preflight_snapshot
            .workspace()
            .map_err(integration_failure)?
            .verify_saved_sources()
            .map_err(integration_failure)?;
        let summary = preflight_applicability.summary.clone();
        let report = RunReport {
            passed: false,
            outcome: VerificationOutcome::NotApplicable,
            applicability: Some(preflight_applicability),
            log: summary.clone(),
            events: vec![summary],
        };
        return state
            .reply_read_only(fingerprint, report)
            .map_err(integration_failure);
    }

    // 2. Only applicable reference topologies acquire native execution tools.
    let operation = state
        .begin(
            fingerprint,
            autosar_config_core::product_message!("backend.operation.verify_ecu"),
            OperationKind::Native,
        )
        .map_err(integration_failure)?;
    if operation.snapshot.delivery_mode.is_config_only() {
        return Err(integration_failure(autosar_config_core::product_message!(
            "backend.delivery.config_only_no_host_build"
        )));
    }
    let plan = current_ecu(&operation, source)?;
    let applicability = host_verification_applicability(&plan);
    if !applicability.applicable {
        let summary = applicability.summary.clone();
        let report = RunReport {
            passed: false,
            outcome: VerificationOutcome::NotApplicable,
            applicability: Some(applicability),
            log: summary.clone(),
            events: vec![summary],
        };
        return operation
            .commit(|_| {
                operation.snapshot.workspace()?.verify_saved_sources()?;
                Ok(report)
            })
            .map_err(integration_failure);
    }
    let expected = expected_ecu_files(&operation, &plan, source)?;
    let tools = operation.snapshot.tools.as_deref().ok_or_else(|| {
        integration_failure(autosar_config_core::product_message!(
            "backend.workbench.execution_tools_missing"
        ))
    })?;
    let owner = operation.native_owner().map_err(integration_failure)?;
    let value = match verify_ecu_project(&expected, source, tools, owner) {
        Ok(mut report) => {
            report.applicability = Some(applicability);
            report
        }
        Err(error) => RunReport {
            passed: false,
            outcome: VerificationOutcome::Failed,
            applicability: Some(applicability),
            log: error,
            events: Vec::new(),
        },
    };
    current_ecu(&operation, source)?;
    operation
        .commit(|_| {
            operation.snapshot.workspace()?.verify_saved_sources()?;
            Ok(value)
        })
        .map_err(integration_failure)
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn verify_ecu(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    output_directory: String,
) -> Result<Reply<RunReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        run_verify_ecu(&state, &fingerprint, &output_directory)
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

fn parse_external_mcal_ar_minor(
    minor: Option<u8>,
) -> Result<ExternalSdkSeamOptions, Vec<PlanDiagnostic>> {
    let external_mcal_ar_minor = match minor {
        None => None,
        Some(4) => Some(ExternalMcalArMinor::R4_4),
        Some(7) => Some(ExternalMcalArMinor::R21_11),
        Some(10) => Some(ExternalMcalArMinor::R24_11),
        Some(invalid) => {
            return Err(vec![PlanDiagnostic {
                category: DiagnosticCategory::Tool,
                code: "EXTERNAL_SDK_AUTOSAR_RELEASE".into(),
                file: None,
                object: None,
                message: autosar_config_core::product_message!(
                    "backend.external_sdk.autosar_release_invalid",
                    "minor" => invalid
                ),
                remedy: autosar_config_core::product_message!(
                    "backend.external_sdk.autosar_release_remedy"
                ),
            }]);
        }
    };
    Ok(ExternalSdkSeamOptions {
        external_mcal_ar_minor,
    })
}

fn run_probe_external_sdk_with_hooks(
    state: &Arc<AppState>,
    fingerprint: &str,
    sdk_directory: &str,
    external_mcal_ar_minor: Option<u8>,
    before_begin: impl FnOnce(),
    before_commit: impl FnOnce(),
) -> Result<Reply<ExternalSdkProbeReport>, Vec<PlanDiagnostic>> {
    let seam_options = parse_external_mcal_ar_minor(external_mcal_ar_minor)?;
    before_begin();
    let operation = state
        .begin(
            fingerprint,
            autosar_config_core::product_message!("backend.operation.probe_external_sdk"),
            OperationKind::Read,
        )
        .map_err(integration_failure)?;
    let plan = ecu_plan(&operation)?;
    let report = core_probe_external_sdk_with_options(
        &plan,
        Path::new(sdk_directory.trim()),
        operation.snapshot.tools.as_deref(),
        seam_options,
    )
    .map_err(external_sdk_failure)?;
    before_commit();
    operation
        .commit(|_| {
            operation.snapshot.workspace()?.verify_saved_sources()?;
            Ok(report)
        })
        .map_err(integration_failure)
}

pub(crate) fn run_probe_external_sdk(
    state: &Arc<AppState>,
    fingerprint: &str,
    sdk_directory: &str,
    external_mcal_ar_minor: Option<u8>,
) -> Result<Reply<ExternalSdkProbeReport>, Vec<PlanDiagnostic>> {
    run_probe_external_sdk_with_hooks(
        state,
        fingerprint,
        sdk_directory,
        external_mcal_ar_minor,
        || {},
        || {},
    )
}

pub(crate) fn run_verify_external_sdk_build(
    state: &Arc<AppState>,
    fingerprint: &str,
    sdk_directory: &str,
    external_mcal_ar_minor: Option<u8>,
) -> Result<Reply<ExternalSdkBuildReport>, Vec<PlanDiagnostic>> {
    let seam_options = parse_external_mcal_ar_minor(external_mcal_ar_minor)?;
    let operation = state
        .begin(
            fingerprint,
            autosar_config_core::product_message!("backend.operation.verify_external_sdk_build"),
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
    let report = verify_external_sdk_config_only_build_with_options(
        workspace,
        &plan,
        operation.snapshot.target,
        Path::new(sdk_directory.trim()),
        tools,
        owner,
        seam_options,
    )
    .map_err(external_sdk_failure)?;
    operation
        .commit(|_| {
            operation.snapshot.workspace()?.verify_saved_sources()?;
            Ok(report)
        })
        .map_err(integration_failure)
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn probe_external_sdk(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    sdk_directory: String,
    external_mcal_ar_minor: Option<u8>,
) -> Result<Reply<ExternalSdkProbeReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        run_probe_external_sdk(&state, &fingerprint, &sdk_directory, external_mcal_ar_minor)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn verify_external_sdk_build(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    sdk_directory: String,
    external_mcal_ar_minor: Option<u8>,
) -> Result<Reply<ExternalSdkBuildReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        run_verify_external_sdk_build(&state, &fingerprint, &sdk_directory, external_mcal_ar_minor)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use autosar_config_core::Workspace;
    use autosar_config_core::integration::ExternalSdkVerifyStage;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(prefix: &str) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "autra-desktop-delivery-{prefix}-{}-{id}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn write_conditional_r47_external_sdk(sdk_dir: &Path) {
        fs::create_dir_all(sdk_dir.join("include")).unwrap();
        fs::create_dir_all(sdk_dir.join("mcal/Can/include")).unwrap();
        // Macro-guarded multi-release Platform_Types.h triggers static release conflict
        // (4.4 + 4.7) under Auto-detect while compiling cleanly as R21-11 (4.7) when
        // explicitly overridden via external_mcal_ar_minor = Some(7).
        fs::write(
            sdk_dir.join("include/Platform_Types.h"),
            r#"#ifndef PLATFORM_TYPES_H
#define PLATFORM_TYPES_H
#include <stdbool.h>
#include <stdint.h>
#define PLATFORM_AR_RELEASE_MAJOR_VERSION 4U
#if 0
#define PLATFORM_AR_RELEASE_MINOR_VERSION 4U
#else
#define PLATFORM_AR_RELEASE_MINOR_VERSION 7U
#endif
#define PLATFORM_AR_RELEASE_REVISION_VERSION 0U
#define CPU_TYPE_32 32u
#define CPU_TYPE CPU_TYPE_32
#define LSB_FIRST 1u
#define CPU_BIT_ORDER LSB_FIRST
#define LOW_BYTE_FIRST 1u
#define CPU_BYTE_ORDER LOW_BYTE_FIRST
#ifndef TRUE
#define TRUE true
#endif
#ifndef FALSE
#define FALSE false
#endif
typedef _Bool boolean;
typedef int8_t sint8;
typedef int16_t sint16;
typedef int32_t sint32;
typedef int64_t sint64;
typedef uint8_t uint8;
typedef uint16_t uint16;
typedef uint32_t uint32;
typedef uint64_t uint64;
typedef int_least8_t sint8_least;
typedef int_least16_t sint16_least;
typedef int_least32_t sint32_least;
typedef uint_least8_t uint8_least;
typedef uint_least16_t uint16_least;
typedef uint_least32_t uint32_least;
typedef float float32;
typedef double float64;
#endif
"#,
        )
        .unwrap();
        fs::write(
            sdk_dir.join("include/Compiler.h"),
            r#"#ifndef COMPILER_H
#define COMPILER_H
#define COMPILER_AR_RELEASE_MAJOR_VERSION 4U
#define COMPILER_AR_RELEASE_MINOR_VERSION 7U
#define AUTOMATIC
#define TYPEDEF
#define STATIC static
#define INLINE inline
#define LOCAL_INLINE static inline
#define FUNC(rettype, memclass) rettype
#define P2VAR(ptrtype, memclass, ptrclass) ptrtype *
#define P2CONST(ptrtype, memclass, ptrclass) const ptrtype *
#define CONSTP2VAR(ptrtype, memclass, ptrclass) ptrtype * const
#define CONSTP2CONST(ptrtype, memclass, ptrclass) const ptrtype * const
#define CONST(consttype, memclass) const consttype
#define VAR(vartype, memclass) vartype
#endif
"#,
        )
        .unwrap();
        fs::write(
            sdk_dir.join("include/Std_Types.h"),
            r#"#ifndef STD_TYPES_H
#define STD_TYPES_H
#include "Platform_Types.h"
#include "Compiler.h"
#define STD_AR_RELEASE_MAJOR_VERSION 4U
#define STD_AR_RELEASE_MINOR_VERSION 7U
#define STD_AR_RELEASE_REVISION_VERSION 0U
#define NULL_PTR ((void *)0)
#define E_OK 0x00u
#define E_NOT_OK 0x01u
#define STD_HIGH 0x01u
#define STD_LOW 0x00u
#define STD_ACTIVE 0x01u
#define STD_IDLE 0x00u
#define STD_ON 0x01u
#define STD_OFF 0x00u
typedef uint8 Std_ReturnType;
#ifndef STATUSTYPEDEFINED
#define STATUSTYPEDEFINED
typedef uint8 StatusType;
#endif
typedef struct {
    uint16 vendorID;
    uint16 moduleID;
    uint8 sw_major_version;
    uint8 sw_minor_version;
    uint8 sw_patch_version;
} Std_VersionInfoType;
#endif
"#,
        )
        .unwrap();
        fs::write(
            sdk_dir.join("mcal/Can/include/Can.h"),
            r#"#ifndef CAN_H
#define CAN_H
#include "Std_Types.h"
#include "Can_GeneralTypes.h"
#define CAN_AR_RELEASE_MAJOR_VERSION 4U
#define CAN_AR_RELEASE_MINOR_VERSION 7U
#define CAN_AR_RELEASE_REVISION_VERSION 0U
typedef struct { uint8 controller_count; } Can_ConfigType;
void Can_Init(const Can_ConfigType *Config);
Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition);
Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr);
Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);
Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo);
#endif
"#,
        )
        .unwrap();
    }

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

    #[test]
    fn parse_external_mcal_ar_minor_accepts_supported_values_and_rejects_invalid_minor() {
        assert_eq!(
            parse_external_mcal_ar_minor(None).unwrap(),
            ExternalSdkSeamOptions {
                external_mcal_ar_minor: None
            }
        );
        assert_eq!(
            parse_external_mcal_ar_minor(Some(4)).unwrap(),
            ExternalSdkSeamOptions {
                external_mcal_ar_minor: Some(ExternalMcalArMinor::R4_4)
            }
        );
        assert_eq!(
            parse_external_mcal_ar_minor(Some(7)).unwrap(),
            ExternalSdkSeamOptions {
                external_mcal_ar_minor: Some(ExternalMcalArMinor::R21_11)
            }
        );
        assert_eq!(
            parse_external_mcal_ar_minor(Some(10)).unwrap(),
            ExternalSdkSeamOptions {
                external_mcal_ar_minor: Some(ExternalMcalArMinor::R24_11)
            }
        );

        let err = parse_external_mcal_ar_minor(Some(9)).unwrap_err();
        assert_eq!(err.len(), 1);
        assert_eq!(err[0].category, DiagnosticCategory::Tool);
        assert_eq!(err[0].code, "EXTERNAL_SDK_AUTOSAR_RELEASE");
        assert!(err[0].message.to_string().contains('9'));
        assert!(!err[0].message.to_string().contains("{minor}"));
        assert!(err[0].remedy.to_string().contains("4.7"));
    }

    #[test]
    fn probe_and_verify_external_sdk_wire_autosar_release_override_and_reject_invalid_minor() {
        let dir = TempDir::new("sdk-release-override");
        let state = AppState::new(dir.0.join("settings.json")).unwrap();
        let creation = Workspace::preview_project_creation(
            &dir.0.join("StandardEcu"),
            "StandardEcu",
            "standard-ecu",
        )
        .unwrap();
        let workspace = Workspace::create_project_previewed(&creation).unwrap();
        let initial_fp = state.capabilities().unwrap().fingerprint;
        let open_op = state
            .begin(
                &initial_fp,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        open_op
            .commit(move |session| {
                session.workspace = Some(Arc::new(workspace));
                Ok(())
            })
            .unwrap();

        let sdk_dir = dir.0.join("external-sdk-mixed");
        write_conditional_r47_external_sdk(&sdk_dir);
        let sdk_str = sdk_dir.to_string_lossy().into_owned();
        let fp = state.capabilities().unwrap().fingerprint;

        // 1. Auto-detect (None): required headers present, blocked by release diagnostic.
        let probe_auto = run_probe_external_sdk(&state, &fp, &sdk_str, None)
            .unwrap()
            .value;
        assert!(probe_auto.missing_required_headers.is_empty());
        assert!(!probe_auto.ready_for_config_only_build);
        assert_eq!(probe_auto.detected_autosar_release, None);
        assert!(
            probe_auto
                .autosar_release_diagnostic
                .as_deref()
                .is_some_and(|diag| diag.contains("4.4") && diag.contains("4.7"))
        );
        assert!(
            !probe_auto
                .cmake_integration_snippet
                .contains("AUTRA_EXTERNAL_MCAL_AR_MINOR")
        );

        // 2. Explicit override Some(7): unblocks readiness and injects CMake release minor 7.
        let fp = state.capabilities().unwrap().fingerprint;
        let probe_r21 = run_probe_external_sdk(&state, &fp, &sdk_str, Some(7))
            .unwrap()
            .value;
        assert!(probe_r21.missing_required_headers.is_empty());
        assert!(probe_r21.ready_for_config_only_build);
        assert!(probe_r21.autosar_release_diagnostic.is_some());
        assert!(
            probe_r21
                .cmake_integration_snippet
                .contains(r#"set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)"#)
        );

        // 3. Explicit override Some(4) & Some(10) also honor CMake snippet contract.
        let fp = state.capabilities().unwrap().fingerprint;
        let probe_r44 = run_probe_external_sdk(&state, &fp, &sdk_str, Some(4))
            .unwrap()
            .value;
        assert!(probe_r44.ready_for_config_only_build);
        assert!(
            probe_r44
                .cmake_integration_snippet
                .contains(r#"set(AUTRA_EXTERNAL_MCAL_AR_MINOR "4" CACHE STRING "" FORCE)"#)
        );

        let fp = state.capabilities().unwrap().fingerprint;
        let probe_r24 = run_probe_external_sdk(&state, &fp, &sdk_str, Some(10))
            .unwrap()
            .value;
        assert!(probe_r24.ready_for_config_only_build);
        assert!(
            !probe_r24
                .cmake_integration_snippet
                .contains("AUTRA_EXTERNAL_MCAL_AR_MINOR")
        );

        // 4. Invalid minor is rejected cleanly before invoking core probe or verify.
        let fp = state.capabilities().unwrap().fingerprint;
        let Err(probe_invalid) = run_probe_external_sdk(&state, &fp, &sdk_str, Some(9)) else {
            panic!("expected invalid minor 9 to be rejected by probe_external_sdk");
        };
        assert_eq!(probe_invalid[0].code, "EXTERNAL_SDK_AUTOSAR_RELEASE");
        assert_eq!(probe_invalid[0].category, DiagnosticCategory::Tool);

        let Err(verify_invalid) = run_verify_external_sdk_build(&state, &fp, &sdk_str, Some(9))
        else {
            panic!("expected invalid minor 9 to be rejected by verify_external_sdk_build");
        };
        assert_eq!(verify_invalid[0].code, "EXTERNAL_SDK_AUTOSAR_RELEASE");
        assert_eq!(verify_invalid[0].category, DiagnosticCategory::Tool);

        // 5. Verify build with None is blocked at Probe stage by release diagnostic;
        //    with Some(7) it unblocks Probe stage and compiles cleanly when host tools exist.
        if state.capabilities().unwrap().execution_tools.is_some() {
            let fp = state.capabilities().unwrap().fingerprint;
            let verify_auto = run_verify_external_sdk_build(&state, &fp, &sdk_str, None)
                .unwrap()
                .value;
            assert!(!verify_auto.passed);
            assert_eq!(verify_auto.stage, ExternalSdkVerifyStage::Probe);
            assert!(verify_auto.missing_required_headers.is_empty());
            assert!(verify_auto.summary.contains("4.4") && verify_auto.summary.contains("4.7"));

            let fp = state.capabilities().unwrap().fingerprint;
            let verify_r21 = run_verify_external_sdk_build(&state, &fp, &sdk_str, Some(7))
                .unwrap()
                .value;
            assert!(
                verify_r21.passed,
                "expected Some(7) override verify build to pass, got stage={:?}, summary={}, log={}",
                verify_r21.stage, verify_r21.summary, verify_r21.log
            );
            assert_eq!(verify_r21.stage, ExternalSdkVerifyStage::Passed);
            assert!(verify_r21.compiled_units > 0);
        }
    }

    #[test]
    fn late_probe_never_overwrites_cleared_replaced_or_reset_sdk_binding_on_disk() {
        use std::sync::Barrier;

        let dir = TempDir::new("sdk-binding-race");
        let settings_path = dir.0.join("settings.json");
        let project_dir = dir.0.join("RaceProject");
        let creation =
            Workspace::preview_project_creation(&project_dir, "RaceProject", "standard-ecu")
                .unwrap();
        let workspace = Workspace::create_project_previewed(&creation).unwrap();
        let manifest_path = workspace.project_manifest_path().unwrap().to_path_buf();

        let open_into_state = |state: &Arc<AppState>, ws: Workspace| {
            let fp = state.capabilities().unwrap().fingerprint;
            let op = state
                .begin(
                    &fp,
                    autosar_config_core::product_message!("backend.operation.open"),
                    OperationKind::Open,
                )
                .unwrap();
            op.commit(move |session| {
                session.invalidate()?;
                session.workspace = Some(Arc::new(ws));
                Ok(())
            })
            .unwrap();
        };

        let reopen_sdk_binding = |settings_file: &Path, manifest: &Path| -> Option<String> {
            let fresh = AppState::new(settings_file.to_path_buf()).unwrap();
            let reopened =
                Workspace::open_project_manifest(manifest, &fresh.definition_cache_root().unwrap())
                    .unwrap();
            open_into_state(&fresh, reopened);
            fresh
                .capabilities()
                .unwrap()
                .project_paths
                .unwrap()
                .external_sdk_directory
        };

        let persist_sdk_binding = |state: &Arc<AppState>, value: &str| {
            let fp = state.capabilities().unwrap().fingerprint;
            state
                .update_project_preferences(
                    &fp,
                    ProjectPreferencePatch {
                        external_sdk_directory: Some(value.to_string()),
                        ..Default::default()
                    },
                )
                .unwrap();
        };

        let state = AppState::new(settings_path.clone()).unwrap();
        open_into_state(&state, workspace);

        let sdk_a = dir.0.join("sdk-a");
        let sdk_b = dir.0.join("sdk-b");
        write_conditional_r47_external_sdk(&sdk_a);
        write_conditional_r47_external_sdk(&sdk_b);
        let sdk_a_str = display_path_string(&fs::canonicalize(&sdk_a).unwrap_or(sdk_a.clone()));
        let sdk_b_str = display_path_string(&fs::canonicalize(&sdk_b).unwrap_or(sdk_b.clone()));

        // Seed SDK A on disk via explicit project preference update.
        persist_sdk_binding(&state, &sdk_a_str);
        assert_eq!(
            state
                .capabilities()
                .unwrap()
                .project_paths
                .unwrap()
                .external_sdk_directory
                .as_deref(),
            Some(sdk_a_str.as_str())
        );

        // Run the full clear / switch-to-B / reset matrix under BOTH scheduling windows:
        //   - pause_before_begin = false: delayed after scan, before Operation::commit
        //   - pause_before_begin = true:  delayed before AppState::begin (pre-begin race)
        for pause_before_begin in [false, true] {
            let phase = if pause_before_begin {
                "pre-begin"
            } else {
                "post-scan"
            };

            // 1. Concurrent CLEAR while probe A is delayed -> cleared binding survives on disk & reopen.
            persist_sdk_binding(&state, &sdk_a_str);
            let started = Arc::new(Barrier::new(2));
            let release = Arc::new(Barrier::new(2));
            let fp = state.capabilities().unwrap().fingerprint;
            let handle = {
                let state = Arc::clone(&state);
                let fp = fp.clone();
                let sdk_a_str = sdk_a_str.clone();
                let started = Arc::clone(&started);
                let release = Arc::clone(&release);
                std::thread::spawn(move || {
                    run_probe_external_sdk_with_hooks(
                        &state,
                        &fp,
                        &sdk_a_str,
                        Some(7),
                        || {
                            if pause_before_begin {
                                started.wait();
                                release.wait();
                            }
                        },
                        || {
                            if !pause_before_begin {
                                started.wait();
                                release.wait();
                            }
                        },
                    )
                })
            };
            started.wait();
            state
                .update_project_preferences(
                    &fp,
                    ProjectPreferencePatch {
                        external_sdk_directory: Some(String::new()),
                        ..Default::default()
                    },
                )
                .unwrap();
            release.wait();
            let probe_res = handle.join().unwrap();
            assert!(
                probe_res.is_ok(),
                "{phase} probe A should still complete cleanly"
            );
            assert_eq!(
                state
                    .capabilities()
                    .unwrap()
                    .project_paths
                    .unwrap()
                    .external_sdk_directory,
                None,
                "{phase} late probe A must not restore a cleared external SDK binding"
            );
            assert_eq!(
                reopen_sdk_binding(&settings_path, &manifest_path),
                None,
                "{phase} reopening project after late probe A must keep cleared external SDK binding"
            );

            // 2. Concurrent SWITCH to SDK B while probe A is delayed -> SDK B survives on disk & reopen.
            persist_sdk_binding(&state, &sdk_a_str);
            let started = Arc::new(Barrier::new(2));
            let release = Arc::new(Barrier::new(2));
            let fp = state.capabilities().unwrap().fingerprint;
            let handle = {
                let state = Arc::clone(&state);
                let fp = fp.clone();
                let sdk_a_str = sdk_a_str.clone();
                let started = Arc::clone(&started);
                let release = Arc::clone(&release);
                std::thread::spawn(move || {
                    run_probe_external_sdk_with_hooks(
                        &state,
                        &fp,
                        &sdk_a_str,
                        Some(7),
                        || {
                            if pause_before_begin {
                                started.wait();
                                release.wait();
                            }
                        },
                        || {
                            if !pause_before_begin {
                                started.wait();
                                release.wait();
                            }
                        },
                    )
                })
            };
            started.wait();
            state
                .update_project_preferences(
                    &fp,
                    ProjectPreferencePatch {
                        external_sdk_directory: Some(sdk_b_str.clone()),
                        ..Default::default()
                    },
                )
                .unwrap();
            release.wait();
            let probe_res = handle.join().unwrap();
            assert!(
                probe_res.is_ok(),
                "{phase} probe A should still complete cleanly"
            );
            assert_eq!(
                state
                    .capabilities()
                    .unwrap()
                    .project_paths
                    .unwrap()
                    .external_sdk_directory
                    .as_deref(),
                Some(sdk_b_str.as_str()),
                "{phase} late probe A must not overwrite switched SDK B binding"
            );
            assert_eq!(
                reopen_sdk_binding(&settings_path, &manifest_path).as_deref(),
                Some(sdk_b_str.as_str()),
                "{phase} reopening project after late probe A must preserve SDK B binding"
            );

            // 3. Concurrent RESTORE DEFAULTS while probe A is delayed -> reset survives on disk & reopen.
            persist_sdk_binding(&state, &sdk_a_str);
            let started = Arc::new(Barrier::new(2));
            let release = Arc::new(Barrier::new(2));
            let fp = state.capabilities().unwrap().fingerprint;
            let handle = {
                let state = Arc::clone(&state);
                let fp = fp.clone();
                let sdk_a_str = sdk_a_str.clone();
                let started = Arc::clone(&started);
                let release = Arc::clone(&release);
                std::thread::spawn(move || {
                    run_probe_external_sdk_with_hooks(
                        &state,
                        &fp,
                        &sdk_a_str,
                        Some(7),
                        || {
                            if pause_before_begin {
                                started.wait();
                                release.wait();
                            }
                        },
                        || {
                            if !pause_before_begin {
                                started.wait();
                                release.wait();
                            }
                        },
                    )
                })
            };
            started.wait();
            state.reset_project_preferences(&fp).unwrap();
            release.wait();
            let probe_res = handle.join().unwrap();
            assert!(
                probe_res.is_ok(),
                "{phase} probe A should still complete cleanly"
            );
            assert_eq!(
                state
                    .capabilities()
                    .unwrap()
                    .project_paths
                    .unwrap()
                    .external_sdk_directory,
                None,
                "{phase} late probe A must not overwrite reset_project_preferences"
            );
            assert_eq!(
                reopen_sdk_binding(&settings_path, &manifest_path),
                None,
                "{phase} reopening project after reset_project_preferences must remain cleared"
            );
        }

        // Verify read-only verify_external_sdk_build also never overwrites persisted SDK B with SDK A.
        if state.capabilities().unwrap().execution_tools.is_some() {
            persist_sdk_binding(&state, &sdk_b_str);
            let fp = state.capabilities().unwrap().fingerprint;
            let verify_res = run_verify_external_sdk_build(&state, &fp, &sdk_a_str, Some(7));
            assert!(verify_res.is_ok());
            assert_eq!(
                state
                    .capabilities()
                    .unwrap()
                    .project_paths
                    .unwrap()
                    .external_sdk_directory
                    .as_deref(),
                Some(sdk_b_str.as_str()),
                "verify_external_sdk_build must not overwrite persisted SDK B binding"
            );
            assert_eq!(
                reopen_sdk_binding(&settings_path, &manifest_path).as_deref(),
                Some(sdk_b_str.as_str()),
                "reopening project after verify_external_sdk_build must preserve SDK B binding"
            );
        }
    }

    #[test]
    fn read_generation_preview_file_handles_text_preserved_binary_missing_and_refuses_traversal() {
        use autosar_config_core::PreviewFileContentStatus;

        let dir = TempDir::new("preview-file-reader");
        let state = AppState::new(dir.0.join("settings.json")).unwrap();
        let creation = Workspace::preview_project_creation(
            &dir.0.join("StandardEcu"),
            "StandardEcu",
            "standard-ecu",
        )
        .unwrap();
        let mut workspace = Workspace::create_project_previewed(&creation).unwrap();
        let init_preview = workspace.preview_application_initialization().unwrap();
        workspace
            .initialize_application_previewed(&init_preview)
            .unwrap();
        let plan = workspace.saved_integration_plan().unwrap();
        let out_dir = dir.0.join("out-ecu");
        autosar_config_core::prepared::prepare_ecu_project_for_workspace_mode(
            &workspace,
            &plan,
            state.capabilities().unwrap().target,
            autosar_config_core::DeliveryMode::StandaloneVirtualEcu,
            false,
        )
        .unwrap()
        .generate(&out_dir)
        .unwrap();

        fs::write(out_dir.join("app/user_custom.c"), "/* user code */\n").unwrap();
        fs::write(out_dir.join("bsw/probe.bin"), [0x00u8, 0x01, 0x02, 0xff]).unwrap();

        let initial_fp = state.capabilities().unwrap().fingerprint;
        let open_op = state
            .begin(
                &initial_fp,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        open_op
            .commit(move |session| {
                session.workspace = Some(Arc::new(workspace));
                session.delivery_mode = autosar_config_core::DeliveryMode::ConfigOnly;
                Ok(())
            })
            .unwrap();

        let fp = state.capabilities().unwrap().fingerprint;
        let out_str = out_dir.to_string_lossy().into_owned();

        // Before previewing, lazy read must refuse unpreviewed output directory cleanly.
        assert!(run_read_generation_preview_file(&state, &fp, &out_str, "target.json").is_err());

        // Preview Standalone -> Config-Only to establish verified preview ownership inventory.
        let preview = run_preview_ecu_project(&state, &fp, &out_str, false)
            .unwrap()
            .value;
        assert!(
            preview
                .files
                .iter()
                .any(|f| f.path == ".gitignore" && f.status == "preserved")
        );

        // Concurrency guarantee: lazy reads must succeed even while an exclusive active operation is held.
        let active_op = state
            .begin(
                &fp,
                autosar_config_core::product_message!("backend.operation.preview_ecu"),
                OperationKind::Read,
            )
            .unwrap();
        let text_reply = run_read_generation_preview_file(&state, &fp, &out_str, "target.json")
            .expect("read_generation_preview_file must never contend with active_operation")
            .value;
        drop(active_op);
        assert_eq!(text_reply.status, PreviewFileContentStatus::Text);
        assert!(text_reply.content.as_deref().unwrap().contains("target"));

        let preserved_reply =
            run_read_generation_preview_file(&state, &fp, &out_str, "app/user_custom.c")
                .unwrap()
                .value;
        assert_eq!(preserved_reply.status, PreviewFileContentStatus::Text);
        assert_eq!(
            preserved_reply.content.as_deref(),
            Some("/* user code */\n")
        );

        let gitignore_reply = run_read_generation_preview_file(&state, &fp, &out_str, ".gitignore")
            .unwrap()
            .value;
        assert_eq!(gitignore_reply.status, PreviewFileContentStatus::Text);

        let bin_reply = run_read_generation_preview_file(&state, &fp, &out_str, "bsw/probe.bin")
            .unwrap()
            .value;
        assert_eq!(bin_reply.status, PreviewFileContentStatus::Binary);
        assert!(bin_reply.content.is_none());

        // Removing a previously previewed file on disk must surface Missing cleanly.
        fs::remove_file(out_dir.join("bsw/probe.bin")).unwrap();
        let missing_reply =
            run_read_generation_preview_file(&state, &fp, &out_str, "bsw/probe.bin")
                .unwrap()
                .value;
        assert_eq!(missing_reply.status, PreviewFileContentStatus::Missing);
        assert!(missing_reply.content.is_none());

        // Paths outside the verified preview inventory or traversals must be refused.
        assert!(
            run_read_generation_preview_file(&state, &fp, &out_str, "bsw/not_in_preview.c")
                .is_err()
        );
        assert!(run_read_generation_preview_file(&state, &fp, &out_str, "../escape.c").is_err());
    }

    #[test]
    fn preview_inventory_invalidates_on_save_as_mid_flight_replacement_and_rejects_gitignore_dir() {
        use autosar_config_core::PreviewFileContentStatus;
        use std::sync::Barrier;

        let dir = TempDir::new("preview-inventory-binding");
        let state = AppState::new(dir.0.join("settings.json")).unwrap();
        let creation =
            Workspace::preview_project_creation(&dir.0.join("proj-a"), "ProjA", "standard-ecu")
                .unwrap();
        let mut ws_a = Workspace::create_project_previewed(&creation).unwrap();
        let init_preview = ws_a.preview_application_initialization().unwrap();
        ws_a.initialize_application_previewed(&init_preview)
            .unwrap();
        let target = state.capabilities().unwrap().target;
        let out_a = dir.0.join("out-a");
        let plan_a = ws_a.saved_integration_plan().unwrap();
        autosar_config_core::prepared::prepare_ecu_project_for_workspace_mode(
            &ws_a,
            &plan_a,
            target,
            autosar_config_core::DeliveryMode::StandaloneVirtualEcu,
            false,
        )
        .unwrap()
        .generate(&out_a)
        .unwrap();

        let fp0 = state.capabilities().unwrap().fingerprint;
        let open_op = state
            .begin(
                &fp0,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        open_op
            .commit(move |session| {
                session.workspace = Some(Arc::new(ws_a));
                session.delivery_mode = autosar_config_core::DeliveryMode::ConfigOnly;
                Ok(())
            })
            .unwrap();

        // 1. Preview project A -> valid read works.
        let fp_a = state.capabilities().unwrap().fingerprint;
        let out_a_str = out_a.to_string_lossy().into_owned();
        let preview_a = run_preview_ecu_project(&state, &fp_a, &out_a_str, false)
            .unwrap()
            .value;
        let sample_removed = preview_a
            .files
            .iter()
            .find(|f| f.status == "removed")
            .unwrap()
            .path
            .clone();
        assert_eq!(
            run_read_generation_preview_file(&state, &fp_a, &out_a_str, &sample_removed)
                .unwrap()
                .value
                .status,
            PreviewFileContentStatus::Text
        );

        // 2. Mid-flight preview replacement with the SAME workspace fingerprint must fail the
        // delayed read with `backend.generation.preview_stale`!
        let entered = Arc::new(Barrier::new(2));
        let proceed = Arc::new(Barrier::new(2));
        let state_bg = Arc::clone(&state);
        let fp_bg = fp_a.clone();
        let entered_bg = Arc::clone(&entered);
        let proceed_bg = Arc::clone(&proceed);
        let handle = std::thread::spawn(move || {
            state_bg.read_verified_preview_file(&fp_bg, |cached| {
                entered_bg.wait();
                proceed_bg.wait();
                Ok(cached.preview_id)
            })
        });
        entered.wait();
        // Replace cached preview inventory under the SAME workspace fingerprint.
        run_preview_ecu_project(&state, &fp_a, &out_a_str, false).unwrap();
        proceed.wait();
        let mid_flight_err = match handle.join().unwrap() {
            Err(err) => err,
            Ok(_) => panic!("delayed read must reject when preview_id changes mid-flight"),
        };
        assert_eq!(
            serde_json::to_value(&mid_flight_err).unwrap()["key"],
            "backend.generation.preview_stale"
        );

        // 3. Save As (project A -> project B) advances session.revision and MUST invalidate
        // project A's cached preview inventory so B's fingerprint cannot read A's paths.
        let ws_a_ref = state
            .read_delivery_snapshot(&fp_a)
            .unwrap()
            .workspace
            .unwrap();
        let save_as_preview = ws_a_ref
            .preview_save_as_project(&dir.0.join("proj-b"))
            .unwrap();
        let save_as_reply =
            crate::configuration::run_save_as_project_previewed(&state, &fp_a, save_as_preview)
                .unwrap();
        let fp_b = save_as_reply.capabilities.fingerprint;
        assert_ne!(fp_a, fp_b);
        let err_after_save_as =
            match run_read_generation_preview_file(&state, &fp_b, &out_a_str, &sample_removed) {
                Err(err) => err,
                Ok(_) => {
                    panic!("Save As to project B must invalidate project A preview inventory")
                }
            };
        let err_json = serde_json::to_string(&err_after_save_as).unwrap();
        assert!(
            err_json.contains("backend.generation.preview_stale"),
            "expected preview_stale after Save As, got {err_json}"
        );

        // 4. Conflicting `.gitignore/` directory rejected across BOTH Standalone & Config-Only
        // IPC preview calls, never authorizing `.gitignore/secret.txt`.
        fs::remove_file(out_a.join(".gitignore")).unwrap();
        fs::create_dir_all(out_a.join(".gitignore")).unwrap();
        fs::write(out_a.join(".gitignore/secret.txt"), "secret\n").unwrap();
        for mode in [
            autosar_config_core::DeliveryMode::StandaloneVirtualEcu,
            autosar_config_core::DeliveryMode::ConfigOnly,
        ] {
            let cur_fp = state.capabilities().unwrap().fingerprint;
            let op = state
                .begin(
                    &cur_fp,
                    autosar_config_core::product_message!("backend.operation.open"),
                    OperationKind::Read,
                )
                .unwrap();
            op.commit(move |session| {
                session.delivery_mode = mode;
                Ok(())
            })
            .unwrap();
            let mode_fp = state.capabilities().unwrap().fingerprint;
            let err_preview = match run_preview_ecu_project(&state, &mode_fp, &out_a_str, false) {
                Err(err) => err,
                Ok(_) => panic!("IPC preview must reject conflicting .gitignore/ directory"),
            };
            let pjson = serde_json::to_string(&err_preview).unwrap();
            assert!(
                pjson.contains("backend.generation.output_changed_type"),
                "expected output_changed_type for {mode:?}, got {pjson}"
            );
            assert!(
                run_read_generation_preview_file(
                    &state,
                    &mode_fp,
                    &out_a_str,
                    ".gitignore/secret.txt"
                )
                .is_err()
            );
        }
    }

    #[test]
    fn verify_ecu_returns_not_applicable_for_custom_body_and_distinguishes_passed_vs_failed() {
        use autosar_config_core::dbc::{DbcChannelInput, DbcProjectCreationRequest};
        use autosar_config_core::integration::HostVerificationPrerequisiteCode;

        let dir = TempDir::new("verify-ecu-applicability");
        let state = AppState::new(dir.0.join("settings.json")).unwrap();
        let target = state.capabilities().unwrap().target;

        // 1. Custom non-reference `Body` project -> `VerificationOutcome::NotApplicable`
        // EVEN WHEN native execution tools are missing!
        let dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway
BO_ 256 BodyDoorStatus: 8 Gateway
 SG_ DoorLockState : 0|8@1+ (1,0) [0|255] "" BodyEcu
BO_ 272 BodyLampCmd: 8 BodyEcu
 SG_ HeadLampOn : 0|1@1+ (1,0) [0|1] "" Gateway
"#;
        let dbc_path = dir.0.join("body.dbc");
        fs::write(&dbc_path, dbc).unwrap();
        let body_preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
            directory: dir.0.join("Body").to_string_lossy().into_owned(),
            name: "Body".into(),
            ecu_node: "BodyEcu".into(),
            channels: vec![DbcChannelInput {
                channel_name: "BodyCan".into(),
                path: dbc_path.to_string_lossy().into_owned(),
            }],
            encoding: None,
        })
        .unwrap();
        let mut body_ws = Workspace::create_dbc_project_previewed(&body_preview).unwrap();
        let init_preview = body_ws.preview_application_initialization().unwrap();
        body_ws
            .initialize_application_previewed(&init_preview)
            .unwrap();
        let body_plan = body_ws.saved_integration_plan().unwrap();
        let body_out = dir.0.join("body-out");
        autosar_config_core::prepared::prepare_ecu_project_for_workspace_mode(
            &body_ws,
            &body_plan,
            target,
            autosar_config_core::DeliveryMode::StandaloneVirtualEcu,
            false,
        )
        .unwrap()
        .generate(&body_out)
        .unwrap();

        let fp0 = state.capabilities().unwrap().fingerprint;
        let open_op = state
            .begin(
                &fp0,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        let saved_tools = open_op
            .commit(move |session| {
                session.workspace = Some(Arc::new(body_ws));
                Ok(session.tools.take())
            })
            .unwrap()
            .value;

        // Unconditional check: Body with tools = None MUST return NotApplicable (never tools_missing).
        let fp_body = state.capabilities().unwrap().fingerprint;
        let body_report = run_verify_ecu(&state, &fp_body, &body_out.to_string_lossy())
            .expect("non-reference Body without native tools must still return NotApplicable")
            .value;
        assert!(!body_report.passed);
        assert_eq!(body_report.outcome, VerificationOutcome::NotApplicable);
        let app = body_report
            .applicability
            .as_ref()
            .expect("NotApplicable report must include structured applicability");
        assert!(!app.applicable);
        assert!(app.prerequisites.iter().any(|p| {
            p.code == HostVerificationPrerequisiteCode::SingleFourByteRxSignal && !p.satisfied
        }));
        assert!(app.prerequisites.iter().any(|p| {
            p.code == HostVerificationPrerequisiteCode::SingleFourByteTxSignal && !p.satisfied
        }));

        // 2. Reference `DemoEcu` WITHOUT native tools -> must fail with execution_tools_missing
        // (NOT NotApplicable!).
        let ref_creation =
            Workspace::preview_project_creation(&dir.0.join("DemoEcu"), "DemoEcu", "standard-ecu")
                .unwrap();
        let mut ref_ws = Workspace::create_project_previewed(&ref_creation).unwrap();
        let ref_init = ref_ws.preview_application_initialization().unwrap();
        ref_ws.initialize_application_previewed(&ref_init).unwrap();
        let ref_plan = ref_ws.saved_integration_plan().unwrap();
        let ref_out = dir.0.join("demo-out");
        autosar_config_core::prepared::prepare_ecu_project_for_workspace_mode(
            &ref_ws,
            &ref_plan,
            target,
            autosar_config_core::DeliveryMode::StandaloneVirtualEcu,
            false,
        )
        .unwrap()
        .generate(&ref_out)
        .unwrap();

        let fp1 = state.capabilities().unwrap().fingerprint;
        let open_ref = state
            .begin(
                &fp1,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        open_ref
            .commit(move |session| {
                session.workspace = Some(Arc::new(ref_ws));
                session.tools = None;
                Ok(())
            })
            .unwrap();

        if target.is_native() {
            let fp_no_tools = state.capabilities().unwrap().fingerprint;
            let missing_tools_err =
                run_verify_ecu(&state, &fp_no_tools, &ref_out.to_string_lossy())
                    .err()
                    .expect("applicable DemoEcu without native tools must report missing tools");
            let err_json = serde_json::to_string(&missing_tools_err).unwrap();
            assert!(
                err_json.contains("backend.workbench.native_tools_required"),
                "expected native_tools_required, got {err_json}"
            );
        }

        // 3. Restore native tools -> Reference `DemoEcu` -> `Passed`, then broken assertion -> `Failed`
        // asserting the specific behavioral failure marker.
        if let Some(tools) = saved_tools
            && target.is_native()
        {
            let fp_restore = state.capabilities().unwrap().fingerprint;
            let restore_op = state
                .begin(
                    &fp_restore,
                    autosar_config_core::product_message!("backend.operation.open"),
                    OperationKind::Read,
                )
                .unwrap();
            restore_op
                .commit(move |session| {
                    session.tools = Some(tools);
                    Ok(())
                })
                .unwrap();

            let fp_ref = state.capabilities().unwrap().fingerprint;
            let passed_report = run_verify_ecu(&state, &fp_ref, &ref_out.to_string_lossy())
                .expect("reference DemoEcu verify_ecu must succeed")
                .value;
            assert!(passed_report.passed);
            assert_eq!(passed_report.outcome, VerificationOutcome::Passed);
            assert!(
                passed_report
                    .applicability
                    .as_ref()
                    .is_some_and(|a| a.applicable)
            );

            // Corrupt the user-owned app/ echo implementation so behavioral assertion fails.
            let app_c = ref_out.join("app/EchoApplication/EchoApplication.c");
            assert!(app_c.is_file());
            let original_c = fs::read_to_string(&app_c).unwrap();
            let broken_c = original_c.replace(
                "Rte_Write_TxValue_Value(value)",
                "Rte_Write_TxValue_Value(0xDEADBEEFu)",
            );
            assert_ne!(broken_c, original_c);
            fs::write(&app_c, broken_c).unwrap();

            let failed_report = run_verify_ecu(&state, &fp_ref, &ref_out.to_string_lossy())
                .expect("failing assertion run must return structured Failed RunReport")
                .value;
            assert!(!failed_report.passed);
            assert_eq!(failed_report.outcome, VerificationOutcome::Failed);
            assert!(
                failed_report
                    .applicability
                    .as_ref()
                    .is_some_and(|a| a.applicable)
            );
            let serialized_log = serde_json::to_string(&failed_report.log).unwrap();
            assert!(
                serialized_log.contains("Reference echo verification failed"),
                "expected specific behavioral assertion failure marker, got {serialized_log}"
            );
        }
    }

    fn collect_directory_snapshot(root: &Path) -> std::collections::BTreeMap<String, Vec<u8>> {
        fn walk(base: &Path, dir: &Path, out: &mut std::collections::BTreeMap<String, Vec<u8>>) {
            for entry in fs::read_dir(dir).unwrap() {
                let entry = entry.unwrap();
                let path = entry.path();
                if path.is_dir() {
                    walk(base, &path, out);
                } else {
                    let rel = path
                        .strip_prefix(base)
                        .unwrap()
                        .to_string_lossy()
                        .replace('\\', "/");
                    out.insert(rel, fs::read(&path).unwrap());
                }
            }
        }
        let mut out = std::collections::BTreeMap::new();
        walk(root, root, &mut out);
        out
    }

    #[test]
    fn direct_confirm_after_external_removal_returns_structured_stale_code_with_zero_writes() {
        let dir = TempDir::new("direct-confirm-stale");
        let state = AppState::new(dir.0.join("settings.json")).unwrap();
        let creation = Workspace::preview_project_creation(
            &dir.0.join("VirtualEcuDidDtc"),
            "VirtualEcuDidDtc",
            "standard-ecu",
        )
        .unwrap();
        let mut workspace = Workspace::create_project_previewed(&creation).unwrap();
        let init_preview = workspace.preview_application_initialization().unwrap();
        workspace
            .initialize_application_previewed(&init_preview)
            .unwrap();
        let target = state.capabilities().unwrap().target;
        let out_dir = dir.0.join("out-ecu");
        let plan = workspace.saved_integration_plan().unwrap();
        autosar_config_core::prepared::prepare_ecu_project_for_workspace_mode(
            &workspace,
            &plan,
            target,
            autosar_config_core::DeliveryMode::StandaloneVirtualEcu,
            false,
        )
        .unwrap()
        .generate(&out_dir)
        .unwrap();

        let user_custom_path = out_dir.join("app/EchoApplication/user_preserved.c");
        fs::write(&user_custom_path, "/* user custom file */\n").unwrap();

        let fp0 = state.capabilities().unwrap().fingerprint;
        let open_op = state
            .begin(
                &fp0,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        open_op
            .commit(move |session| {
                session.workspace = Some(Arc::new(workspace));
                session.delivery_mode = autosar_config_core::DeliveryMode::ConfigOnly;
                Ok(())
            })
            .unwrap();

        let fp = state.capabilities().unwrap().fingerprint;
        let out_str = out_dir.to_string_lossy().into_owned();

        // 1. Switch to Config-Only and preview source (contains pending removed CanIf.h & preserved app/).
        let preview = run_preview_ecu_project(&state, &fp, &out_str, false)
            .unwrap()
            .value;
        assert!(
            preview
                .files
                .iter()
                .any(|f| f.path == "bsw/comm/CanIf/include/CanIf.h" && f.status == "removed"),
            "expected CanIf.h to be scheduled for removal when switching to Config-Only"
        );
        assert!(
            preview
                .files
                .iter()
                .any(|f| f.path == "app/EchoApplication/EchoApplication.c"
                    && f.status == "preserved"),
            "expected EchoApplication.c to be preserved"
        );

        // 2. Externally remove CanIf.h while preview dialog stays open.
        fs::remove_file(out_dir.join("bsw/comm/CanIf/include/CanIf.h")).unwrap();
        let snapshot_before_confirm = collect_directory_snapshot(&out_dir);
        let echo_before = fs::read(out_dir.join("app/EchoApplication/EchoApplication.c")).unwrap();

        // 3. Do NOT call run_read_generation_preview_file; directly confirm export with old revision.
        let err = match run_generate_ecu_project(&state, &fp, &out_str, false, &preview.revision) {
            Err(err) => err,
            Ok(_) => panic!("direct confirm with stale revision after external removal must fail"),
        };
        assert_eq!(err.len(), 1);
        assert_eq!(err[0].category, DiagnosticCategory::Tool);
        assert_eq!(err[0].code, GENERATION_PREVIEW_STALE_CODE);
        assert_ne!(err[0].code, "WORKBENCH_CONTEXT");
        assert_eq!(
            serde_json::to_value(&err[0].message).unwrap()["key"],
            "backend.generation.preview_stale"
        );

        // 4. Strict zero-write invariant: directory file set & user file contents are 100% unchanged.
        let snapshot_after_confirm = collect_directory_snapshot(&out_dir);
        assert_eq!(
            snapshot_after_confirm, snapshot_before_confirm,
            "rejected stale confirm must make zero writes to output directory"
        );
        assert_eq!(
            fs::read(out_dir.join("app/EchoApplication/EchoApplication.c")).unwrap(),
            echo_before
        );
        assert_eq!(
            fs::read(&user_custom_path).unwrap(),
            b"/* user custom file */\n"
        );

        // 5. Re-previewing produces a fresh revision whose confirmation succeeds cleanly.
        let fresh_preview = run_preview_ecu_project(&state, &fp, &out_str, false)
            .unwrap()
            .value;
        assert_ne!(fresh_preview.revision, preview.revision);
        assert!(
            !fresh_preview
                .files
                .iter()
                .any(|f| f.path == "bsw/comm/CanIf/include/CanIf.h")
        );
        let report =
            run_generate_ecu_project(&state, &fp, &out_str, false, &fresh_preview.revision)
                .expect("confirming fresh re-preview must succeed")
                .value;
        assert!(
            report
                .files
                .iter()
                .any(|path| path == "autra_gendata.cmake"),
            "expected Config-Only generation report to include autra_gendata.cmake"
        );
        assert!(
            report
                .preserved_files
                .iter()
                .any(|path| path == "app/EchoApplication/EchoApplication.c"),
            "expected Config-Only generation report to preserve EchoApplication.c"
        );
        assert_eq!(
            fs::read(out_dir.join("app/EchoApplication/EchoApplication.c")).unwrap(),
            echo_before
        );
        assert_eq!(
            fs::read(&user_custom_path).unwrap(),
            b"/* user custom file */\n"
        );
    }

    #[test]
    fn non_stale_delivery_errors_never_emit_generation_preview_stale_code() {
        // 1. Direct classifier matrix: stale keys map to GENERATION_PREVIEW_STALE,
        //    while non-stale keys and raw IO/permission errors remain WORKBENCH_CONTEXT.
        let preview_stale_diag = generation_preview_failure(autosar_config_core::product_message!(
            "backend.generation.preview_stale"
        ));
        assert_eq!(preview_stale_diag[0].code, GENERATION_PREVIEW_STALE_CODE);
        assert_eq!(
            serde_json::to_value(&preview_stale_diag[0].message).unwrap()["key"],
            "backend.generation.preview_stale"
        );

        let confirm_stale_diag = generation_preview_failure(autosar_config_core::product_message!(
            "backend.generation.confirmation_stale"
        ));
        assert_eq!(confirm_stale_diag[0].code, GENERATION_PREVIEW_STALE_CODE);
        assert_eq!(
            serde_json::to_value(&confirm_stale_diag[0].message).unwrap()["key"],
            "backend.generation.confirmation_stale"
        );

        for non_stale in [
            autosar_config_core::LocalizedText::evidence(
                "Permission denied: /tmp/GENERATION_PREVIEW_STALE/out",
            ),
            autosar_config_core::product_message!(
                "backend.generation.output_changed_type",
                "path" => "/tmp/out"
            ),
            autosar_config_core::product_message!(
                "backend.generation.output_install_failed",
                "error" => "EACCES"
            ),
            autosar_config_core::product_message!("backend.workbench.operation_cancelled"),
            autosar_config_core::product_message!("backend.workbench.stale_delivery"),
        ] {
            let diags = generation_preview_failure(non_stale);
            assert_eq!(diags[0].code, "WORKBENCH_CONTEXT");
            assert_ne!(diags[0].code, GENERATION_PREVIEW_STALE_CODE);
        }

        // 2. End-to-end run_generate_ecu_project non-stale rejections (output path is a file,
        //    invalid empty path, mismatched workbench fingerprint) must emit WORKBENCH_CONTEXT.
        let dir = TempDir::new("non-stale-generate-errors");
        let state = AppState::new(dir.0.join("settings.json")).unwrap();
        let creation = Workspace::preview_project_creation(
            &dir.0.join("StandardEcu"),
            "StandardEcu",
            "standard-ecu",
        )
        .unwrap();
        let mut workspace = Workspace::create_project_previewed(&creation).unwrap();
        let init_preview = workspace.preview_application_initialization().unwrap();
        workspace
            .initialize_application_previewed(&init_preview)
            .unwrap();
        let fp0 = state.capabilities().unwrap().fingerprint;
        let open_op = state
            .begin(
                &fp0,
                autosar_config_core::product_message!("backend.operation.open"),
                OperationKind::Open,
            )
            .unwrap();
        open_op
            .commit(move |session| {
                session.workspace = Some(Arc::new(workspace));
                Ok(())
            })
            .unwrap();

        let fp = state.capabilities().unwrap().fingerprint;
        let blocker_file = dir.0.join("not-a-directory");
        fs::write(&blocker_file, "plain file\n").unwrap();
        let file_err = match run_generate_ecu_project(
            &state,
            &fp,
            &blocker_file.to_string_lossy(),
            false,
            "any-rev",
        ) {
            Err(err) => err,
            Ok(_) => panic!("expected regular-file output path to be rejected"),
        };
        assert_eq!(file_err[0].code, "WORKBENCH_CONTEXT");
        assert_ne!(file_err[0].code, GENERATION_PREVIEW_STALE_CODE);
        let file_err_json = serde_json::to_string(&file_err).unwrap();
        assert!(!file_err_json.contains("backend.generation.preview_stale"));
        assert!(!file_err_json.contains("backend.generation.confirmation_stale"));

        let empty_err = match run_generate_ecu_project(&state, &fp, "", false, "any-rev") {
            Err(err) => err,
            Ok(_) => panic!("expected empty output path to be rejected"),
        };
        assert_eq!(empty_err[0].code, "WORKBENCH_CONTEXT");
        assert_ne!(empty_err[0].code, GENERATION_PREVIEW_STALE_CODE);

        let fp_err = match run_generate_ecu_project(
            &state,
            "999:999",
            &dir.0.join("out").to_string_lossy(),
            false,
            "any-rev",
        ) {
            Err(err) => err,
            Ok(_) => panic!("expected mismatched fingerprint to be rejected"),
        };
        assert_eq!(fp_err[0].code, "WORKBENCH_CONTEXT");
        assert_ne!(fp_err[0].code, GENERATION_PREVIEW_STALE_CODE);

        // 3. Unpreviewed read_generation_preview_file emits GENERATION_PREVIEW_STALE,
        //    whereas unsafe path traversal on a valid preview emits WORKBENCH_CONTEXT.
        let unpreviewed_err = match run_read_generation_preview_file(
            &state,
            &fp,
            &dir.0.join("out").to_string_lossy(),
            "target.json",
        ) {
            Err(err) => err,
            Ok(_) => panic!("expected unpreviewed read to fail"),
        };
        assert_eq!(unpreviewed_err[0].code, GENERATION_PREVIEW_STALE_CODE);
        assert_eq!(
            serde_json::to_value(&unpreviewed_err[0].message).unwrap()["key"],
            "backend.generation.preview_stale"
        );
    }
}
