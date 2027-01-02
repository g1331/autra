// Keep runtime registration and test-only signature extraction on one command list.
macro_rules! ipc_commands {
    ($($collector:ident)::+) => {
        $($collector)::+![
            configuration::project_projection,
            configuration::read_project_source,
            configuration::prepare_configuration_change,
            configuration::plan_diagnostic_fixes,
            configuration::apply_configuration_change,
            configuration::import_definition_catalog,
            configuration::remove_definition_catalog,
            configuration::open_member_project,
            configuration::preview_project_creation,
            configuration::create_project_previewed,
            dbc::inspect_dbc_import,
            dbc::preview_dbc_project_creation,
            dbc::create_dbc_project_previewed,
            dbc::preview_export_dbc,
            dbc::export_dbc_to_directory,
            dbc::list_dbc_channels,
            dbc::preview_dbc_delta_update,
            dbc::apply_dbc_delta_update,
            dbc::preview_dbc_channel_addition,
            dbc::apply_dbc_channel_addition,
            dbc::preview_can_channel_removal,
            dbc::apply_can_channel_removal,
            lin::preview_ldf_import,
            lin::apply_ldf_import,
            lin::lin_communication_projection,
            lin::preview_lin_schedule_edit,
            lin::apply_lin_schedule_edit,
            diagnostics::diagnostic_defaults,
            diagnostics::preview_diagnostic_change,
            diagnostics::apply_diagnostic_change,
            diagnostics::export_odx_d,
            assembly::assembly_projection,
            assembly::assembly_candidates,
            assembly::preview_assembly_change,
            assembly::apply_assembly_change,
            assembly::preview_rx_signal_chain,
            assembly::apply_rx_signal_chain,
            gateway::gateway_projection,
            gateway::preview_gateway_change,
            gateway::apply_gateway_change,
            configuration::preview_save_as_project,
            configuration::save_as_project_previewed,
            configuration::preview_application_initialization,
            configuration::initialize_application_previewed,
            configuration::configure_appearance,
            configuration::configure_language,
            configuration::verification_metrics,
            verification::verification_owned_failure,
            settings::workbench_capabilities,
            settings::configure_execution_tools,
            settings::select_build_target,
            settings::select_delivery_mode,
            settings::select_with_app_tests,
            settings::cancel_operation,
            settings::configure_auto_reopen_last_project,
            settings::remove_recent_project,
            settings::prune_missing_recent_projects,
            settings::update_project_preferences,
            settings::reset_project_preferences,
            settings::run_toolchain_doctor,
            settings::run_toolchain_smoke,
            desktop::open_in_file_manager,
            desktop::open_custom_test_docs,
            desktop::take_pending_external_open,
            updater::configure_update_channel,
            updater::check_for_update,
            updater::install_update,
            updater::open_releases_page,
            project::close_project,
            project::workspace_view,
            editing::inspect_integration,
            editing::edit_integration,
            editing::preview_variant_selection,
            editing::preview_integration_save,
            editing::save_integration,
            editing::undo_workspace,
            editing::redo_workspace,
            project::create_project,
            project::open_demo_ecu_project,
            project::open_project,
            project::open_handoff_project,
            delivery::preview_ecu_project,
            delivery::read_generation_preview_file,
            delivery::generate_ecu_project,
            delivery::build_ecu,
            delivery::verify_ecu,
            delivery::preflight_ecu,
            delivery::probe_external_sdk,
            delivery::verify_external_sdk_build,
            testbench::testbench_status,
            testbench::inspect_external_source_changes,
            testbench::reload_external_sources,
            testbench::build_testbench_ecu,
            testbench::start_virtual_ecu,
            testbench::restart_virtual_ecu,
            testbench::stop_virtual_ecu,
            testbench::virtual_ecu_send_can,
            testbench::virtual_ecu_send_uds,
            testbench::virtual_ecu_step,
            testbench::virtual_ecu_set_mode,
            testbench::virtual_ecu_set_comm_request,
            testbench::virtual_ecu_inject_nm_frame,
            testbench::virtual_ecu_inject_bus_off,
            testbench::virtual_ecu_set_rx_mute,
            testbench::virtual_ecu_refresh_dtcs,
            testbench::virtual_ecu_replay_trace,
            testbench::virtual_ecu_start_bridge,
            testbench::virtual_ecu_stop_bridge,
            testbench::virtual_ecu_lin_set_slave_response,
            testbench::virtual_ecu_lin_clear_slave_response,
            testbench::virtual_ecu_lin_trigger_wakeup,
            testbench::virtual_ecu_lin_request_schedule,
            project::preview_save_project,
            project::save_project,
            editing::validate_project,
            editing::export_validation_report
        ]
    };
}

mod assembly;
mod configuration;
mod dbc;
mod delivery;
mod desktop;
mod diagnostics;
mod editing;
mod gateway;
mod lin;
mod project;
mod settings;
mod testbench;
mod updater;
mod verification;
#[cfg(not(feature = "native-webdriver"))]
mod window_bounds;
mod workbench;

use autosar_config_core::integration::{DiagnosticCategory, PlanDiagnostic};
use autosar_config_core::{LocalizedText, Workspace, WorkspaceView};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Manager, State};
use workbench::{AppState, OperationKind, Reply, Session};

fn integration_failure(message: impl Into<LocalizedText>) -> Vec<PlanDiagnostic> {
    vec![PlanDiagnostic {
        category: DiagnosticCategory::Tool,
        code: "WORKBENCH_CONTEXT".into(),
        file: None,
        object: None,
        message: message.into(),
        remedy: autosar_config_core::product_message!("backend.workbench.resolve_context"),
    }]
}

async fn background<T: Send + 'static>(
    state: State<'_, Arc<AppState>>,
    action: impl FnOnce(Arc<AppState>) -> Result<T, LocalizedText> + Send + 'static,
) -> Result<T, LocalizedText> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || action(state))
        .await
        .map_err(|error| error.to_string())?
}

pub(crate) async fn run_workspace_read<T: Send + 'static>(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    action: impl FnOnce(&Workspace) -> Result<T, LocalizedText> + Send + 'static,
) -> Result<Reply<T>, LocalizedText> {
    background(state, move |state| {
        state.read_workspace(&fingerprint, action)
    })
    .await
}

pub(crate) async fn run_workspace_apply<R: Send + 'static>(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    stage: LocalizedText,
    apply: impl FnOnce(&mut Workspace) -> Result<String, LocalizedText> + Send + 'static,
    build: impl FnOnce(WorkspaceView, String, u32) -> R + Send + 'static,
) -> Result<Reply<R>, LocalizedText> {
    background(state, move |state| {
        let op = state.begin(&fingerprint, stage, OperationKind::Edit)?;
        let mut workspace = op.snapshot.workspace()?.clone();
        let path = apply(&mut workspace)?;
        let result = build(workspace.view(), path, workspace.history_state().undo_depth);
        op.commit(move |session| {
            session.invalidate()?;
            session.workspace = Some(Arc::new(workspace));
            Ok(result)
        })
    })
    .await
}

async fn integration_background<T: Send + 'static>(
    state: State<'_, Arc<AppState>>,
    action: impl FnOnce(Arc<AppState>) -> Result<T, Vec<PlanDiagnostic>> + Send + 'static,
) -> Result<T, Vec<PlanDiagnostic>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || action(state))
        .await
        .map_err(|error| integration_failure(error.to_string()))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
struct SaveOutcome {
    workspace: WorkspaceView,
    error: Option<autosar_config_core::LocalizedText>,
}

fn commit_save(
    session: &mut Session,
    prepared: autosar_config_core::arxml::PreparedSave,
) -> Result<SaveOutcome, autosar_config_core::LocalizedText> {
    session.invalidate()?;
    let (workspace, error) = match prepared.commit() {
        Ok(workspace) => (workspace, None),
        Err(failure) => {
            let (workspace, error) = failure.into_parts();
            (workspace, Some(error))
        }
    };
    let value = SaveOutcome {
        workspace: workspace.view(),
        error,
    };
    session.workspace = Some(Arc::new(workspace));
    Ok(value)
}

#[cfg(windows)]
fn ensure_webview2_accelerators_disabled(
    window: &tauri::WebviewWindow,
) -> Result<(), tauri::Error> {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows_core::{BOOL, Interface};

    window.with_webview(|webview| {
        let ensure_disabled = || -> windows_core::Result<()> {
            // SAFETY: Tauri invokes this callback on the WebView2 controller's UI thread.
            unsafe {
                let settings: ICoreWebView2Settings3 =
                    webview.controller().CoreWebView2()?.Settings()?.cast()?;
                let mut enabled = BOOL::default();
                settings.AreBrowserAcceleratorKeysEnabled(&mut enabled)?;
                if enabled.as_bool() {
                    settings.SetAreBrowserAcceleratorKeysEnabled(false)?;
                }
                Ok(())
            }
        };
        if let Err(error) = ensure_disabled() {
            eprintln!("Could not disable WebView2 browser accelerator keys: {error}");
        }
    })
}

pub fn run() {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // Tauri applies WebView2 Settings3 before its first navigation.
    #[cfg(windows)]
    for window in &mut context.config_mut().app.windows {
        window.browser_accelerator_keys = false;
    }
    #[cfg(all(windows, feature = "native-webdriver"))]
    verification::hand_webview2_to_driver(context.config_mut());
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(not(feature = "native-webdriver"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
        use tauri::Emitter;
        if let Some(request) =
            desktop::parse_launch_request(&argv, Some(std::path::Path::new(&cwd)))
        {
            if let Some(state) = app.try_state::<Arc<AppState>>() {
                state.set_pending_external_open(request.clone());
            }
            let _ = app.emit(desktop::EXTERNAL_OPEN_EVENT, &request);
        }
        for window in app.webview_windows().values() {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));
    builder
        .setup(|app| {
            let config_dir = match std::env::var_os("AUTOSAR_CONFIG_DIR") {
                Some(value) => {
                    let path = PathBuf::from(value);
                    if !path.is_absolute() {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::InvalidInput,
                            autosar_config_core::product_message!(
                                "backend.workbench.config_dir_absolute"
                            ),
                        )
                        .into());
                    }
                    path
                }
                None => app.path().app_config_dir()?,
            };
            let state = AppState::with_updater_configured(
                config_dir.join("settings.json"),
                updater::is_configured(app.config()),
            )
            .map_err(std::io::Error::other)?;
            state.attach_app_handle(app.handle().clone());
            let argv: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().ok();
            if let Some(request) = desktop::parse_launch_request(&argv, cwd.as_deref()) {
                state.set_pending_external_open(request);
            }
            app.manage(state);
            // Restore while hidden so WebView2 never flashes at the default origin.
            #[cfg(not(feature = "native-webdriver"))]
            if let Some(main) = app.get_webview_window("main") {
                app.manage(window_bounds::restore(
                    &main,
                    config_dir.join("window.json"),
                )?);
            }
            for window in app.webview_windows().values() {
                #[cfg(windows)]
                ensure_webview2_accelerators_disabled(window)?;
                let _ = window.show();
            }
            Ok(())
        })
        .invoke_handler(ipc_commands!(tauri::generate_handler))
        .build(context)
        .unwrap_or_else(|error| panic!("{error}"))
        .run(|app, event| {
            #[cfg(not(feature = "native-webdriver"))]
            window_bounds::track(app, &event);
            if matches!(event, tauri::RunEvent::Exit)
                && let Some(state) = app.try_state::<Arc<AppState>>()
            {
                state.cancel_doctor_processes();
                state.clear_testbench();
            }
        });
}

#[cfg(test)]
mod ipc;
