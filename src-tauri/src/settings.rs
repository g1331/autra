use crate::background;
use crate::workbench::{AppState, Capabilities, ProjectPreferencePatch, RecentProjectKind, Reply};
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::doctor::{ToolchainDoctorReport, ToolchainSmokeReport};
use autosar_config_core::target::{BuildTarget, ExecutionSettings, ToolPathOverrides};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) fn workbench_capabilities(
    state: State<'_, Arc<AppState>>,
    _evaluation: crate::verification::NativeEvaluation,
) -> Result<Capabilities, autosar_config_core::LocalizedText> {
    #[cfg(feature = "native-webdriver")]
    let request = crate::verification::NativeRequest::begin("workbench_capabilities", _evaluation);
    let result = state.capabilities();
    #[cfg(feature = "native-webdriver")]
    request.finish(result.is_ok());
    result
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn configure_execution_tools(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    tools: ExecutionSettings,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.configure_tools(&fingerprint, tools)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn select_build_target(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    target: BuildTarget,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.select_target(&fingerprint, target)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn select_delivery_mode(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    mode: DeliveryMode,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.select_delivery_mode(&fingerprint, mode)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn select_with_app_tests(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    enabled: bool,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.select_with_app_tests(&fingerprint, enabled)
    })
    .await
}
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn cancel_operation(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| state.cancel(&fingerprint)).await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn configure_auto_reopen_last_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    enabled: bool,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.configure_auto_reopen_last_project(&fingerprint, enabled)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn remove_recent_project(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    kind: RecentProjectKind,
    path: String,
    paths: Vec<String>,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.remove_recent_project(&fingerprint, kind, path, paths)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn prune_missing_recent_projects(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<u32>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.prune_missing_recent_projects(&fingerprint)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn update_project_preferences(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    patch: ProjectPreferencePatch,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.update_project_preferences(&fingerprint, patch)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn reset_project_preferences(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.reset_project_preferences(&fingerprint)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn run_toolchain_doctor(
    state: State<'_, Arc<AppState>>,
    overrides: Option<ToolPathOverrides>,
) -> Result<ToolchainDoctorReport, autosar_config_core::LocalizedText> {
    background(state, move |state| state.run_toolchain_doctor(overrides)).await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn run_toolchain_smoke(
    state: State<'_, Arc<AppState>>,
    overrides: Option<ToolPathOverrides>,
) -> Result<ToolchainSmokeReport, autosar_config_core::LocalizedText> {
    background(state, move |state| state.run_toolchain_smoke(overrides)).await
}
