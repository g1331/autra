use crate::delivery::{ecu_plan, prepare_ecu_for_operation};
use crate::workbench::{
    AppState, OperationKind, Reply, TestbenchArtifact, TestbenchUnexpectedExit,
};
use crate::{background, integration_background, integration_failure};
use autosar_config_core::arxml::{ExternalReloadMode, ExternalSourceCheck};
use autosar_config_core::generator::{StagedBuild, remove_dir_all_best_effort};
use autosar_config_core::integration::testbench::{
    TestbenchBuildReport, TestbenchCanSmState, TestbenchCatalog, TestbenchChannelMode,
    TestbenchComMMode, TestbenchComMState, TestbenchFreshness, TestbenchLinChannelState,
    TestbenchNmChannelState, TestbenchNmState, TestbenchSessionSnapshot, TestbenchSessionState,
    TestbenchStaleReason, TestbenchTraceEntry, TestbenchTraceKind, TestbenchTurnResult,
    VirtualBusBridgeHandle, VirtualEcuBridgeStartRequest, VirtualEcuBusOffRequest,
    VirtualEcuCanRequest, VirtualEcuComMRequest, VirtualEcuLinClearSlaveResponseRequest,
    VirtualEcuLinScheduleRequest, VirtualEcuLinSetSlaveResponseRequest, VirtualEcuLinWakeupRequest,
    VirtualEcuNmFrameRequest, VirtualEcuRxMuteRequest, VirtualEcuSession, VirtualEcuStartOptions,
    VirtualEcuTraceReplayRequest, VirtualEcuUdsRequest, initial_decoded_signal_value,
    plan_build_fingerprint, reserve_testbench_work_directory,
};
use autosar_config_core::integration::{
    DiagnosticCategory, PlanDiagnostic, build_ecu_project, relative_built_binary_path,
};
use autosar_config_core::target::BuildTarget;
use parking_lot::Mutex;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};
use std::time::Duration;
use tauri::State;

const EXIT_WATCHER_POLL_INTERVAL: Duration = Duration::from_millis(200);

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(super) struct TestbenchStatusSnapshot {
    #[serde(flatten)]
    pub snapshot: TestbenchSessionSnapshot,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_generation: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unexpected_exit: Option<TestbenchUnexpectedExit>,
}

fn status_snapshot(
    snapshot: TestbenchSessionSnapshot,
    session_generation: u64,
    unexpected_exit: Option<TestbenchUnexpectedExit>,
) -> TestbenchStatusSnapshot {
    TestbenchStatusSnapshot {
        snapshot,
        session_generation: Some(session_generation),
        unexpected_exit,
    }
}

fn is_process_exited_error(error: &autosar_config_core::LocalizedText) -> bool {
    matches!(
        error,
        autosar_config_core::LocalizedText::Message(msg)
            if msg.key == "backend.testbench.process_exited"
    )
}

fn capture_unexpected_exit_error(
    session: &Arc<Mutex<VirtualEcuSession>>,
) -> Option<autosar_config_core::LocalizedText> {
    let mut guard = session.lock();
    if guard.is_alive() {
        return None;
    }
    guard.step(1, TestbenchFreshness::Fresh, None).err()
}

fn spawn_session_exit_watcher(
    state: Arc<AppState>,
    generation: u64,
    weak_session: Weak<Mutex<VirtualEcuSession>>,
    poll_interval: Duration,
) {
    let _ = std::thread::Builder::new()
        .name(format!("autra-vecu-watch-{generation}"))
        .spawn(move || {
            loop {
                std::thread::sleep(poll_interval);
                let Some(session_arc) = weak_session.upgrade() else {
                    break;
                };
                let unexpected = {
                    let mut runtime = state.testbench_lock();
                    if runtime.session_generation != generation {
                        break;
                    }
                    let is_current = runtime
                        .session
                        .as_ref()
                        .is_some_and(|active| Arc::ptr_eq(active, &session_arc));
                    if !is_current {
                        break;
                    }
                    if session_arc.lock().is_alive() {
                        continue;
                    }
                    let exit_error =
                        capture_unexpected_exit_error(&session_arc).unwrap_or_else(|| {
                            autosar_config_core::product_message!(
                                "backend.testbench.process_exited",
                                "detail" => "process terminated"
                            )
                        });
                    runtime.retire_unexpected_exit(
                        generation,
                        TestbenchFreshness::Fresh,
                        None,
                        exit_error,
                    )
                };
                if let Some(payload) = unexpected {
                    state.emit_testbench_unexpected_exit(&payload);
                }
                break;
            }
        });
}

struct WorkspaceFreshness {
    dirty: bool,
    target: BuildTarget,
    current_fingerprint: Option<String>,
    catalog: Option<TestbenchCatalog>,
    external_changes: Vec<String>,
}

fn inspect_workspace_freshness(
    workspace: &autosar_config_core::Workspace,
    target: BuildTarget,
) -> WorkspaceFreshness {
    let dirty = workspace.view().dirty;
    let external_changes = workspace
        .inspect_external_changes()
        .map(|check| {
            check
                .changed_files
                .into_iter()
                .map(|file| file.path)
                .collect()
        })
        .unwrap_or_default();
    let saved_plan = workspace.saved_integration_plan().ok();
    let catalog = saved_plan
        .as_ref()
        .map(|p| TestbenchCatalog::from_plan(p.description()))
        .or_else(|| {
            workspace
                .integration_plan()
                .ok()
                .map(|p| TestbenchCatalog::from_plan(p.description()))
        });
    let current_fingerprint = saved_plan.as_ref().and_then(|p| {
        let ws_fp = workspace.input_fingerprint().ok()?;
        plan_build_fingerprint(p.description(), &ws_fp, target.spec().id).ok()
    });
    WorkspaceFreshness {
        dirty,
        target,
        current_fingerprint,
        catalog,
        external_changes,
    }
}

fn evaluate_freshness(
    ws: &WorkspaceFreshness,
    artifact: Option<&TestbenchArtifact>,
) -> (TestbenchFreshness, Option<TestbenchStaleReason>) {
    if !ws.external_changes.is_empty() {
        return (
            TestbenchFreshness::Stale,
            Some(TestbenchStaleReason::ExternalChanges),
        );
    }
    let Some(artifact) = artifact else {
        return (
            TestbenchFreshness::NotBuilt,
            Some(TestbenchStaleReason::NotBuilt),
        );
    };
    if !artifact.binary_path.is_file() {
        return (
            TestbenchFreshness::NotBuilt,
            Some(TestbenchStaleReason::NotBuilt),
        );
    }
    if ws.dirty {
        return (
            TestbenchFreshness::Stale,
            Some(TestbenchStaleReason::UnsavedChanges),
        );
    }
    if artifact.target != ws.target {
        return (
            TestbenchFreshness::Stale,
            Some(TestbenchStaleReason::TargetChanged),
        );
    }
    match &ws.current_fingerprint {
        Some(fp) if *fp == artifact.plan_fingerprint => (TestbenchFreshness::Fresh, None),
        _ => (
            TestbenchFreshness::Stale,
            Some(TestbenchStaleReason::ConfigChanged),
        ),
    }
}

fn stopped_snapshot(
    ws: &WorkspaceFreshness,
    artifact: Option<&TestbenchArtifact>,
    freshness: TestbenchFreshness,
    stale_reason: Option<TestbenchStaleReason>,
    retained: Option<&TestbenchSessionSnapshot>,
    nv_store_dir: Option<&Path>,
) -> TestbenchSessionSnapshot {
    let catalog = ws
        .catalog
        .clone()
        .or_else(|| artifact.map(|a| a.catalog.clone()));
    let persistence_enabled = catalog.as_ref().is_some_and(|cat| cat.persistence_enabled);
    let protocol_version = catalog
        .as_ref()
        .map(|cat| cat.protocol_version.clone())
        .unwrap_or_else(|| "HostBatchV2".into());
    let channel_modes = BTreeMap::new();
    let mut nm_channels = Vec::new();
    let mut lin_channels = Vec::new();
    let mut signals = Vec::new();
    if let Some(cat) = &catalog {
        for ch in &cat.lin_channels {
            lin_channels.push(TestbenchLinChannelState {
                channel_key: ch.channel_key.clone(),
                name: ch.name.clone(),
                comm_channel_id: ch.comm_channel_id,
                lin_channel_id: ch.lin_channel_id,
                lin_status: "UNKNOWN".into(),
                linif_operational: false,
                linsm_mode: "LINSM_UNINIT".into(),
                active_schedule_handle: 0,
                active_schedule_name: None,
                requested_schedule_handle: None,
                schedule_pending: false,
                has_last_slot: false,
                last_schedule_handle: None,
                last_entry_index: None,
                next_entry_index: None,
                remaining_ticks: None,
                wakeup_support: ch.wakeup_support,
                wakeup_pending: false,
                wakeup_pending_sm: false,
                sleep_pending_sm: false,
                comm_mode: TestbenchComMMode::NoCom,
                dropped_frames: 0,
                observed: false,
                sampled_epoch_ms: None,
                staged_responses: Vec::new(),
            });
        }
        if let Some(nm) = &cat.network_management {
            for ch in &nm.channels {
                nm_channels.push(TestbenchNmChannelState {
                    comm_channel_id: ch.comm_channel_id,
                    controller_id: ch.controller_id,
                    channel_name: ch.channel_name.clone(),
                    comm_state: TestbenchComMState::NoComNoPendingRequest,
                    comm_mode: TestbenchComMMode::NoCom,
                    cansm_state: TestbenchCanSmState::NoCom,
                    nm_state: if ch.can_nm_enabled {
                        TestbenchNmState::BusSleep
                    } else {
                        TestbenchNmState::Uninit
                    },
                    bor_counter: 0,
                    local_request: false,
                    bus_off_sustained: false,
                });
            }
        }
        for frame in &cat.frames {
            for sig in &frame.signals {
                signals.push(initial_decoded_signal_value(frame, sig));
            }
        }
    }
    let (
        epoch_ms,
        active_session,
        channel_modes,
        nm_channels,
        all_channels_bus_sleep,
        nv_shutdown_committed,
        signals,
        traces,
        last_uds,
        raw_log_tail,
    ) = if let Some(prev) = retained {
        (
            prev.epoch_ms,
            prev.active_session,
            if prev.channel_modes.is_empty() {
                channel_modes
            } else {
                prev.channel_modes.clone()
            },
            if prev.nm_channels.is_empty() {
                nm_channels
            } else {
                prev.nm_channels.clone()
            },
            prev.all_channels_bus_sleep,
            prev.nv_shutdown_committed,
            if prev.signals.is_empty() {
                signals
            } else {
                prev.signals.clone()
            },
            prev.traces.clone(),
            prev.last_uds.clone(),
            prev.raw_log_tail.clone(),
        )
    } else {
        (
            0,
            0x01,
            channel_modes,
            nm_channels,
            false,
            false,
            signals,
            Vec::new(),
            None,
            Vec::new(),
        )
    };
    let catalog_confirms_no_dem = catalog.as_ref().is_some_and(|cat| {
        cat.diagnostic
            .as_ref()
            .and_then(|d| d.dem.as_ref())
            .is_none()
    });
    let runtime_observation = retained.and_then(|r| {
        let mut obs = r.runtime_observation.clone()?;
        if catalog_confirms_no_dem {
            obs.dtc_summary.available = false;
            obs.dtc_summary.total_configured = 0;
            obs.dtc_summary.confirmed_count = 0;
            obs.dtc_summary.pending_count = 0;
            obs.dtc_summary.active_dtcs.clear();
            obs.dtc_summary.queried_epoch_ms = None;
        }
        Some(obs)
    });
    TestbenchSessionSnapshot {
        state: TestbenchSessionState::Stopped,
        freshness,
        stale_reason,
        external_changes: ws.external_changes.clone(),
        protocol_version,
        binary_path: artifact.map(|a| a.binary_path.display().to_string()),
        source_directory: artifact.map(|a| a.source_directory.display().to_string()),
        build_directory: artifact.map(|a| a.build_directory.display().to_string()),
        epoch_ms,
        active_session,
        s3_remaining_ms: None,
        active_security_level: 0,
        security_attempt_count: 0,
        security_delay_remaining_ms: 0,
        security_level_states: Vec::new(),
        dtc_setting_enabled: true,
        nv_store_active: persistence_enabled && nv_store_dir.is_some(),
        nv_store_label: if persistence_enabled {
            nv_store_dir.map(|p| p.display().to_string())
        } else {
            None
        },
        all_channels_bus_sleep,
        nv_shutdown_committed,
        catalog,
        channel_modes,
        nm_channels,
        lin_channels: retained
            .filter(|r| !r.lin_channels.is_empty())
            .map(|r| r.lin_channels.clone())
            .unwrap_or(lin_channels),
        lin_dropped_events: retained.map_or(0, |r| r.lin_dropped_events),
        session_id: retained.and_then(|r| r.session_id.clone()),
        signals,
        traces,
        last_uds,
        raw_log_tail,
        runtime_observation,
        bridge_status: None,
        last_replay_summary: retained.and_then(|r| r.last_replay_summary.clone()),
    }
}

fn ensure_nv_store_dir(
    runtime: &mut crate::workbench::TestbenchRuntime,
    persistence_enabled: bool,
) -> Result<Option<PathBuf>, autosar_config_core::LocalizedText> {
    if !persistence_enabled {
        return Ok(None);
    }
    if let Some(dir) = &runtime.nv_store_dir {
        std::fs::create_dir_all(dir).map_err(|err| err.to_string())?;
        return Ok(Some(dir.clone()));
    }
    let root = reserve_testbench_work_directory()?;
    let nv_dir = root.join("nv-store");
    std::fs::create_dir_all(&nv_dir).map_err(|err| err.to_string())?;
    runtime.nv_store_dir = Some(nv_dir.clone());
    Ok(Some(nv_dir))
}

fn resolve_testbench_build_dirs(
    output_directory: Option<&str>,
    build_directory: Option<&str>,
) -> Result<(Option<PathBuf>, PathBuf, PathBuf), Vec<PlanDiagnostic>> {
    let custom_output = output_directory
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let custom_build = build_directory
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);

    if let (Some(src), Some(bld)) = (custom_output, custom_build) {
        Ok((None, src, bld))
    } else {
        let root = reserve_testbench_work_directory().map_err(integration_failure)?;
        let src = root.join("source");
        let bld = root.join("build");
        std::fs::create_dir_all(&src).map_err(|error| integration_failure(error.to_string()))?;
        Ok((Some(root), src, bld))
    }
}

fn require_fresh_for_execution(
    freshness: TestbenchFreshness,
    stale_reason: Option<TestbenchStaleReason>,
) -> Result<(), autosar_config_core::LocalizedText> {
    match freshness {
        TestbenchFreshness::Fresh => Ok(()),
        TestbenchFreshness::NotBuilt => Err(autosar_config_core::product_message!(
            "backend.testbench.not_built"
        )),
        TestbenchFreshness::Stale => match stale_reason {
            Some(TestbenchStaleReason::UnsavedChanges) => Err(
                autosar_config_core::product_message!("backend.testbench.unsaved_changes"),
            ),
            Some(TestbenchStaleReason::ExternalChanges) => Err(
                autosar_config_core::product_message!("backend.testbench.external_changes"),
            ),
            _ => Err(autosar_config_core::product_message!(
                "backend.testbench.build_stale"
            )),
        },
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(super) struct ExternalReloadOutcome {
    pub workspace: autosar_config_core::WorkspaceView,
    pub projection: autosar_config_core::project_model::ProjectProjection,
    pub snapshot: TestbenchSessionSnapshot,
    pub reloaded_files: Vec<String>,
    pub kept_unsaved_edits: bool,
}

fn inspect_external_source_changes_impl(
    state: &Arc<AppState>,
    fingerprint: &str,
) -> Result<Reply<ExternalSourceCheck>, autosar_config_core::LocalizedText> {
    state.read_workspace_with_target(fingerprint, |workspace, _target| {
        workspace.inspect_external_changes()
    })
}

fn reload_external_sources_impl(
    state: &Arc<AppState>,
    fingerprint: &str,
    mode: ExternalReloadMode,
) -> Result<Reply<ExternalReloadOutcome>, autosar_config_core::LocalizedText> {
    let operation = state.begin(
        fingerprint,
        autosar_config_core::product_message!("backend.operation.reload_external_sources"),
        OperationKind::Edit,
    )?;
    let mut workspace = operation.snapshot.workspace()?.clone();
    let target = operation.snapshot.target;
    let reload = workspace.reload_external_sources(mode)?;
    if mode == ExternalReloadMode::ReloadAll && !reload.reloaded_files.is_empty() {
        state.stop_testbench_session();
    }
    let ws = inspect_workspace_freshness(&workspace, target);
    let view = workspace.view();
    let reloaded_files = reload.reloaded_files;
    let kept_unsaved_edits = reload.kept_unsaved_edits;
    let state_for_commit = Arc::clone(state);
    operation.commit(move |session| {
        if !reloaded_files.is_empty() {
            session.invalidate()?;
        }
        let next_fingerprint = state_for_commit.fingerprint(session);
        let projection = workspace.project_projection(&next_fingerprint)?;
        session.workspace = Some(Arc::new(workspace));
        let runtime = state_for_commit.testbench_lock();
        let (freshness, stale_reason) = evaluate_freshness(&ws, runtime.artifact.as_ref());
        let snapshot = if let Some(active) = runtime.session.as_ref() {
            let mut snap = active.lock().snapshot(freshness, stale_reason);
            snap.external_changes = ws.external_changes.clone();
            snap.bridge_status = runtime.bridge.as_ref().map(|b| b.status());
            snap
        } else {
            stopped_snapshot(
                &ws,
                runtime.artifact.as_ref(),
                freshness,
                stale_reason,
                runtime.last_stopped.as_ref(),
                runtime.nv_store_dir.as_deref(),
            )
        };
        Ok(ExternalReloadOutcome {
            workspace: view,
            projection,
            snapshot,
            reloaded_files,
            kept_unsaved_edits,
        })
    })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn inspect_external_source_changes(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<ExternalSourceCheck>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        inspect_external_source_changes_impl(&state, &fingerprint)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn reload_external_sources(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    mode: ExternalReloadMode,
    known_definition_fingerprint: Option<String>,
) -> Result<Reply<ExternalReloadOutcome>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let mut reply = reload_external_sources_impl(&state, &fingerprint, mode)?;
        crate::workbench::compact_projection_for_ipc(
            &mut reply.value.projection,
            known_definition_fingerprint.as_deref(),
        );
        Ok(reply)
    })
    .await
}

fn testbench_status_impl(
    state: &Arc<AppState>,
    fingerprint: &str,
) -> Result<Reply<TestbenchStatusSnapshot>, autosar_config_core::LocalizedText> {
    state.read_workspace_with_target(fingerprint, |workspace, target| {
        let ws = inspect_workspace_freshness(workspace, target);
        let mut emitted_exit = None;
        let result = {
            let mut runtime = state.testbench_lock();
            let (freshness, stale_reason) = evaluate_freshness(&ws, runtime.artifact.as_ref());
            let dead_session = runtime
                .session
                .as_ref()
                .filter(|s| !s.lock().is_alive())
                .cloned();
            if let Some(session_arc) = dead_session {
                let generation = runtime.session_generation;
                let exit_error = capture_unexpected_exit_error(&session_arc).unwrap_or_else(|| {
                    autosar_config_core::product_message!(
                        "backend.testbench.process_exited",
                        "detail" => "process terminated"
                    )
                });
                emitted_exit =
                    runtime.retire_unexpected_exit(generation, freshness, stale_reason, exit_error);
            }
            let generation = runtime.session_generation;
            if let Some(session) = runtime.session.as_ref() {
                let mut snap = session.lock().snapshot(freshness, stale_reason);
                snap.external_changes = ws.external_changes.clone();
                snap.bridge_status = runtime.bridge.as_ref().map(|b| b.status());
                status_snapshot(snap, generation, None)
            } else {
                let snap = stopped_snapshot(
                    &ws,
                    runtime.artifact.as_ref(),
                    freshness,
                    stale_reason,
                    runtime.last_stopped.as_ref(),
                    runtime.nv_store_dir.as_deref(),
                );
                status_snapshot(snap, generation, runtime.last_unexpected_exit.clone())
            }
        };
        if let Some(payload) = emitted_exit {
            state.emit_testbench_unexpected_exit(&payload);
        }
        Ok(result)
    })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn testbench_status(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<TestbenchStatusSnapshot>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        testbench_status_impl(&state, &fingerprint)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn build_testbench_ecu(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    output_directory: Option<String>,
    build_directory: Option<String>,
) -> Result<Reply<TestbenchBuildReport>, Vec<PlanDiagnostic>> {
    integration_background(state, move |state| {
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.build_testbench_ecu"),
                OperationKind::Native,
            )
            .map_err(integration_failure)?;

        // Always stop any running session before rebuilding so old handles are released.
        state.stop_testbench_session();

        let workspace = operation
            .snapshot
            .workspace()
            .map_err(integration_failure)?;
        if workspace.view().dirty {
            return Err(vec![PlanDiagnostic {
                category: DiagnosticCategory::Input,
                code: "UNSAVED_CHANGES".into(),
                file: None,
                object: None,
                message: autosar_config_core::product_message!("backend.testbench.unsaved_changes"),
                remedy: autosar_config_core::product_message!("backend.workbench.resolve_context"),
            }]);
        }

        let plan = ecu_plan(&operation)?;
        let tools = operation.snapshot.tools.as_deref().ok_or_else(|| {
            integration_failure(autosar_config_core::product_message!(
                "backend.workbench.execution_tools_missing"
            ))
        })?;
        let owner = operation.native_owner().map_err(integration_failure)?;

        let (managed_root, source_dir, target_build_dir) =
            resolve_testbench_build_dirs(output_directory.as_deref(), build_directory.as_deref())?;

        let cleanup_managed = |root: &Option<PathBuf>| {
            if let Some(dir) = root {
                remove_dir_all_best_effort(dir);
            }
        };

        let prepared = match prepare_ecu_for_operation(&operation, &plan, false) {
            Ok(p) => p,
            Err(err) => {
                cleanup_managed(&managed_root);
                return Err(err);
            }
        };
        if let Err(err) = prepared.generate(&source_dir).map_err(integration_failure) {
            cleanup_managed(&managed_root);
            return Err(err);
        }
        let expected = match prepare_ecu_for_operation(&operation, &plan, false) {
            Ok(p) => p.into_files(),
            Err(err) => {
                cleanup_managed(&managed_root);
                return Err(err);
            }
        };

        let (binary_path, build_log, final_build_dir) = if managed_root.is_some() {
            match build_ecu_project(&expected, &source_dir, &target_build_dir, tools, owner)
                .map_err(integration_failure)
            {
                Ok(report) => (
                    PathBuf::from(&report.binary_path),
                    report.log,
                    target_build_dir.clone(),
                ),
                Err(err) => {
                    cleanup_managed(&managed_root);
                    return Err(err);
                }
            }
        } else {
            let staged =
                StagedBuild::new(&source_dir, &target_build_dir).map_err(integration_failure)?;
            let report =
                build_ecu_project(&expected, &source_dir, staged.directory(), tools, owner)
                    .map_err(integration_failure)?;
            let relative_binary =
                relative_built_binary_path(staged.directory(), Path::new(&report.binary_path))
                    .map_err(integration_failure)?;
            let committed_dir = staged.commit().map_err(integration_failure)?;
            (
                committed_dir.join(relative_binary),
                report.log,
                committed_dir,
            )
        };

        let ws_fp = workspace.input_fingerprint().map_err(integration_failure)?;
        let plan_fp = plan_build_fingerprint(
            plan.description(),
            &ws_fp,
            operation.snapshot.target.spec().id,
        )
        .map_err(integration_failure)?;
        let catalog = TestbenchCatalog::from_plan(plan.description());
        let artifact = TestbenchArtifact {
            binary_path: binary_path.clone(),
            source_directory: source_dir.clone(),
            build_directory: final_build_dir.clone(),
            plan_fingerprint: plan_fp.clone(),
            target: operation.snapshot.target,
            catalog: catalog.clone(),
            managed_root,
        };

        let ws_fresh = WorkspaceFreshness {
            dirty: false,
            target: operation.snapshot.target,
            current_fingerprint: Some(plan_fp.clone()),
            catalog: Some(catalog),
            external_changes: Vec::new(),
        };
        let snapshot = stopped_snapshot(
            &ws_fresh,
            Some(&artifact),
            TestbenchFreshness::Fresh,
            None,
            None,
            None,
        );

        operation
            .commit(|_| {
                operation.snapshot.workspace()?.verify_saved_sources()?;
                state.set_testbench_artifact(artifact);
                Ok(TestbenchBuildReport {
                    binary_path: binary_path.display().to_string(),
                    source_directory: source_dir.display().to_string(),
                    build_directory: final_build_dir.display().to_string(),
                    plan_fingerprint: plan_fp,
                    log: build_log,
                    snapshot,
                })
            })
            .map_err(integration_failure)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn start_virtual_ecu(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<TestbenchStatusSnapshot>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.start_virtual_ecu"),
            OperationKind::Read,
        )?;
        let workspace = operation.snapshot.workspace()?;
        let target = operation.snapshot.target;
        if !target.is_native() {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.target_not_native"
            ));
        }
        let ws = inspect_workspace_freshness(workspace, target);
        let python = operation
            .snapshot
            .tools
            .as_deref()
            .map(|t| t.python.clone())
            .filter(|p| p.is_file());

        let (
            old_session,
            binary_path,
            source_directory,
            build_directory,
            plan_fingerprint,
            catalog,
            nv_store_dir,
        ) = {
            let mut runtime = state.testbench_lock();
            let (freshness, stale_reason) = evaluate_freshness(&ws, runtime.artifact.as_ref());
            require_fresh_for_execution(freshness, stale_reason)?;
            let artifact = runtime.artifact.as_ref().ok_or_else(|| {
                autosar_config_core::product_message!("backend.testbench.not_built")
            })?;
            let binary_path = artifact.binary_path.clone();
            let source_directory = artifact.source_directory.clone();
            let build_directory = artifact.build_directory.clone();
            let plan_fingerprint = artifact.plan_fingerprint.clone();
            let catalog = artifact.catalog.clone();
            runtime.stop_bridge();
            runtime.session_generation = runtime.session_generation.saturating_add(1);
            runtime.last_unexpected_exit = None;
            let old_session = runtime.session.take();
            let nv_store_dir = ensure_nv_store_dir(&mut runtime, catalog.persistence_enabled)?;
            (
                old_session,
                binary_path,
                source_directory,
                build_directory,
                plan_fingerprint,
                catalog,
                nv_store_dir,
            )
        };
        if let Some(old) = old_session {
            let mut guard = old.lock();
            let _ = guard.stop();
            let mut snap = guard.snapshot(TestbenchFreshness::Fresh, None);
            snap.state = TestbenchSessionState::Stopped;
            snap.s3_remaining_ms = None;
            snap.active_security_level = 0;
            snap.security_attempt_count = 0;
            snap.security_delay_remaining_ms = 0;
            snap.security_level_states.clear();
            state.testbench_lock().last_stopped = Some(snap);
        }

        let session = VirtualEcuSession::start_with_options(
            binary_path,
            source_directory,
            build_directory,
            plan_fingerprint,
            catalog,
            python.as_deref(),
            VirtualEcuStartOptions {
                nv_store_dir,
                ..VirtualEcuStartOptions::default()
            },
        )?;
        let snap = session.snapshot(TestbenchFreshness::Fresh, None);

        operation.commit(|_| {
            let (generation, session_arc) = {
                let mut runtime = state.testbench_lock();
                runtime.install_session(session)
            };
            spawn_session_exit_watcher(
                Arc::clone(&state),
                generation,
                Arc::downgrade(&session_arc),
                EXIT_WATCHER_POLL_INTERVAL,
            );
            Ok(status_snapshot(snap, generation, None))
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn restart_virtual_ecu(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    preserve_nv_store: bool,
) -> Result<Reply<TestbenchStatusSnapshot>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        let operation = state.begin(
            &fingerprint,
            autosar_config_core::product_message!("backend.operation.restart_virtual_ecu"),
            OperationKind::Read,
        )?;
        let workspace = operation.snapshot.workspace()?;
        let target = operation.snapshot.target;
        if !target.is_native() {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.target_not_native"
            ));
        }
        let ws = inspect_workspace_freshness(workspace, target);
        let python = operation
            .snapshot
            .tools
            .as_deref()
            .map(|t| t.python.clone())
            .filter(|p| p.is_file());

        // Stopped ECU + Reset NV erase-only path: allowed even when the build is stale,
        // and strictly follows the canonical lock order (operation gate -> testbench_lock).
        let is_stopped_erase_only = !preserve_nv_store && state.testbench_lock().session.is_none();
        if is_stopped_erase_only {
            return operation.commit(|_| {
                let mut runtime = state.testbench_lock();
                if runtime.session.is_some() {
                    return Err(autosar_config_core::product_message!(
                        "backend.testbench.process_exited",
                        "detail" => "virtual ECU session started concurrently during NV reset"
                    ));
                }
                let (freshness, stale_reason) = evaluate_freshness(&ws, runtime.artifact.as_ref());
                let next_trace_id = runtime
                    .last_stopped
                    .as_ref()
                    .and_then(|prev| prev.traces.iter().map(|tr| tr.id).max())
                    .unwrap_or(0)
                    .saturating_add(1);
                runtime.clear_nv_store();
                runtime.last_unexpected_exit = None;
                let mut prev_snap = stopped_snapshot(
                    &ws,
                    runtime.artifact.as_ref(),
                    freshness,
                    stale_reason,
                    runtime.last_stopped.as_ref(),
                    None,
                );
                prev_snap.traces.push(TestbenchTraceEntry {
                    id: next_trace_id,
                    epoch_ms: prev_snap.epoch_ms,
                    channel_id: None,
                    channel_name: "HOST".into(),
                    direction: "SYS".into(),
                    can_id: None,
                    extended: false,
                    fd: false,
                    dlc: 0,
                    payload_hex: "RESET --nv-store".into(),
                    frame_id: None,
                    frame_name: None,
                    kind: TestbenchTraceKind::System,
                    is_nm: false,
                    lin: None,
                    summary: "─── NV 存储已清空，下次启动将恢复 ROM 默认值 ───".into(),
                    signals: Vec::new(),
                });
                runtime.last_stopped = Some(prev_snap.clone());
                let generation = runtime.session_generation;
                Ok(status_snapshot(prev_snap, generation, None))
            });
        }

        // Pre-validate build freshness & artifact BEFORE stopping the running ECU or wiping NV,
        // so a stale build never tears down the session or deletes --nv-store halfway.
        let (old_session, retained_traces, next_trace_id, artifact_tuple) = {
            let mut runtime = state.testbench_lock();
            let (freshness, stale_reason) = evaluate_freshness(&ws, runtime.artifact.as_ref());
            require_fresh_for_execution(freshness, stale_reason)?;
            let artifact = runtime.artifact.as_ref().ok_or_else(|| {
                autosar_config_core::product_message!("backend.testbench.not_built")
            })?;
            let tuple = (
                artifact.binary_path.clone(),
                artifact.source_directory.clone(),
                artifact.build_directory.clone(),
                artifact.plan_fingerprint.clone(),
                artifact.catalog.clone(),
            );
            let mut retained_traces = Vec::new();
            let mut next_trace_id = 1u64;
            runtime.stop_bridge();
            runtime.session_generation = runtime.session_generation.saturating_add(1);
            runtime.last_unexpected_exit = None;
            let old_session = runtime.session.take();
            if let Some(old) = old_session.as_ref() {
                let guard = old.lock();
                retained_traces = guard.traces_vec();
                next_trace_id = guard.next_trace_id();
            } else if let Some(prev) = &runtime.last_stopped {
                retained_traces = prev.traces.clone();
                next_trace_id = prev
                    .traces
                    .iter()
                    .map(|tr| tr.id)
                    .max()
                    .unwrap_or(0)
                    .saturating_add(1);
            }
            (old_session, retained_traces, next_trace_id, tuple)
        };

        let (binary_path, source_directory, build_directory, plan_fingerprint, catalog) =
            artifact_tuple;

        if let Some(old) = old_session {
            let mut guard = old.lock();
            // Perform graceful stdin shutdown outside the mutex; when preserving NV on a
            // persistence-enabled ECU, require clean exit (exit_code == 0) confirming
            // ShutdownOS(E_OK) + NvM_WriteAll / Fls_HostStoreCommit succeeded.
            let stop_result = if preserve_nv_store && catalog.persistence_enabled {
                guard.stop_gracefully_for_nv()
            } else {
                guard.stop()
            };
            // Always persist the stopped snapshot immediately after stopping so get_testbench_status
            // never reports a stale running state if graceful shutdown or new handshake fails.
            let mut stopped_snap = guard.snapshot(TestbenchFreshness::Fresh, None);
            stopped_snap.state = TestbenchSessionState::Stopped;
            stopped_snap.s3_remaining_ms = None;
            stopped_snap.active_security_level = 0;
            stopped_snap.security_attempt_count = 0;
            stopped_snap.security_delay_remaining_ms = 0;
            stopped_snap.security_level_states.clear();
            {
                let mut runtime = state.testbench_lock();
                runtime.last_stopped = Some(stopped_snap);
            }
            stop_result?;
        }

        let nv_store_dir = {
            let mut runtime = state.testbench_lock();
            if !preserve_nv_store {
                runtime.clear_nv_store();
                if let Some(prev) = runtime.last_stopped.as_mut() {
                    prev.nv_store_active = false;
                    prev.nv_store_label = None;
                }
            }
            ensure_nv_store_dir(&mut runtime, catalog.persistence_enabled)?
        };

        let divider_summary = if preserve_nv_store {
            if catalog.persistence_enabled {
                "─── ECU 正常关机重启（--nv-store 已保留）───".to_owned()
            } else {
                "─── ECU 正常关机重启 ───".to_owned()
            }
        } else {
            "─── NV 存储已清空，ECU 冷重启恢复 ROM 默认值 ───".to_owned()
        };

        let session = VirtualEcuSession::start_with_options(
            binary_path,
            source_directory,
            build_directory,
            plan_fingerprint,
            catalog,
            python.as_deref(),
            VirtualEcuStartOptions {
                nv_store_dir,
                retained_traces,
                next_trace_id,
                startup_divider_summary: Some(divider_summary),
            },
        )?;
        let snap = session.snapshot(TestbenchFreshness::Fresh, None);

        operation.commit(|_| {
            let (generation, session_arc) = {
                let mut runtime = state.testbench_lock();
                runtime.install_session(session)
            };
            spawn_session_exit_watcher(
                Arc::clone(&state),
                generation,
                Arc::downgrade(&session_arc),
                EXIT_WATCHER_POLL_INTERVAL,
            );
            Ok(status_snapshot(snap, generation, None))
        })
    })
    .await
}

fn stop_virtual_ecu_impl(
    state: &Arc<AppState>,
    fingerprint: &str,
) -> Result<Reply<TestbenchStatusSnapshot>, autosar_config_core::LocalizedText> {
    state.read_workspace_with_target(fingerprint, |workspace, target| {
        let ws = inspect_workspace_freshness(workspace, target);
        let mut runtime = state.testbench_lock();
        let (freshness, stale_reason) = evaluate_freshness(&ws, runtime.artifact.as_ref());
        runtime.stop_session_preserving_snapshot(freshness, stale_reason);
        let generation = runtime.session_generation;
        let snap = stopped_snapshot(
            &ws,
            runtime.artifact.as_ref(),
            freshness,
            stale_reason,
            runtime.last_stopped.as_ref(),
            runtime.nv_store_dir.as_deref(),
        );
        Ok(status_snapshot(snap, generation, None))
    })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn stop_virtual_ecu(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<TestbenchStatusSnapshot>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        stop_virtual_ecu_impl(&state, &fingerprint)
    })
    .await
}

fn run_virtual_ecu_turn_impl(
    state: &Arc<AppState>,
    fingerprint: &str,
    turn: impl FnOnce(
        &mut VirtualEcuSession,
        TestbenchFreshness,
        Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, autosar_config_core::LocalizedText>,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    state.read_workspace_with_target(fingerprint, |workspace, target| {
        let ws = inspect_workspace_freshness(workspace, target);
        let mut runtime = state.testbench_lock();
        let (freshness, stale_reason) = evaluate_freshness(&ws, runtime.artifact.as_ref());
        require_fresh_for_execution(freshness, stale_reason)?;
        let generation = runtime.session_generation;
        let session = runtime.session.as_ref().cloned().ok_or_else(|| {
            autosar_config_core::product_message!("backend.testbench.not_running")
        })?;
        let turn_result = {
            let mut guard = session.lock();
            turn(&mut guard, freshness, stale_reason)
        };
        match turn_result {
            Ok(mut result) => {
                result.snapshot.bridge_status = runtime.bridge.as_ref().map(|b| b.status());
                Ok(result)
            }
            Err(err) => {
                let is_dead = runtime
                    .session
                    .as_ref()
                    .is_some_and(|s| !s.lock().is_alive());
                if is_dead {
                    let exit_error = if is_process_exited_error(&err) {
                        err.clone()
                    } else {
                        capture_unexpected_exit_error(&session).unwrap_or_else(|| err.clone())
                    };
                    let unexpected = runtime.retire_unexpected_exit(
                        generation,
                        freshness,
                        stale_reason,
                        exit_error.clone(),
                    );
                    drop(runtime);
                    if let Some(payload) = unexpected {
                        state.emit_testbench_unexpected_exit(&payload);
                    }
                    return Err(exit_error);
                }
                Err(err)
            }
        }
    })
}

async fn run_virtual_ecu_turn(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    turn: impl FnOnce(
        &mut VirtualEcuSession,
        TestbenchFreshness,
        Option<TestbenchStaleReason>,
    ) -> Result<TestbenchTurnResult, autosar_config_core::LocalizedText>
    + Send
    + 'static,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        run_virtual_ecu_turn_impl(&state, &fingerprint, turn)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_send_can(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuCanRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| session.send_can(&request, freshness, stale_reason),
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_send_uds(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuUdsRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| session.send_uds(&request, freshness, stale_reason),
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_step(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    advance_ms: u32,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| session.step(advance_ms, freshness, stale_reason),
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_set_mode(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    channel_id: u8,
    mode: TestbenchChannelMode,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            session.set_channel_mode(channel_id, mode, freshness, stale_reason)
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_set_comm_request(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuComMRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            session.set_comm_request(&request, freshness, stale_reason)
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_inject_nm_frame(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuNmFrameRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            session.inject_nm_frame(&request, freshness, stale_reason)
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_inject_bus_off(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuBusOffRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            session.inject_bus_off(&request, freshness, stale_reason)
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_set_rx_mute(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuRxMuteRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            session.set_rx_frame_muted(&request, freshness, stale_reason)
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_refresh_dtcs(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(state, fingerprint, |session, freshness, stale_reason| {
        session.refresh_dtc_summary(freshness, stale_reason)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_replay_trace(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuTraceReplayRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            let (result, _output) = session.replay_trace(&request, freshness, stale_reason)?;
            Ok(result)
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_start_bridge(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuBridgeStartRequest,
) -> Result<Reply<TestbenchSessionSnapshot>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.read_workspace_with_target(&fingerprint, |workspace, target| {
            let ws = inspect_workspace_freshness(workspace, target);
            let mut runtime = state.testbench_lock();
            let (freshness, stale_reason) = evaluate_freshness(&ws, runtime.artifact.as_ref());
            require_fresh_for_execution(freshness, stale_reason)?;
            if runtime.bridge.as_ref().is_some_and(|b| b.is_running()) {
                return Err(autosar_config_core::product_message!(
                    "backend.testbench.bridge_already_running"
                ));
            }
            runtime.stop_bridge();
            let session = runtime.session.as_ref().cloned().ok_or_else(|| {
                autosar_config_core::product_message!("backend.testbench.not_running")
            })?;
            let handle = VirtualBusBridgeHandle::start(Arc::clone(&session), &request)?;
            let status = handle.status();
            runtime.bridge = Some(handle);
            let mut snap = session.lock().snapshot(freshness, stale_reason);
            snap.external_changes = ws.external_changes.clone();
            snap.bridge_status = Some(status);
            Ok(snap)
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_stop_bridge(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
) -> Result<Reply<TestbenchSessionSnapshot>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.read_workspace_with_target(&fingerprint, |workspace, target| {
            let ws = inspect_workspace_freshness(workspace, target);
            let mut runtime = state.testbench_lock();
            let (freshness, stale_reason) = evaluate_freshness(&ws, runtime.artifact.as_ref());
            let stopped_status = runtime.bridge.take().map(|mut b| b.stop());
            if let Some(session) = runtime.session.as_ref() {
                let mut snap = session.lock().snapshot(freshness, stale_reason);
                snap.external_changes = ws.external_changes.clone();
                snap.bridge_status = stopped_status;
                Ok(snap)
            } else {
                Ok(stopped_snapshot(
                    &ws,
                    runtime.artifact.as_ref(),
                    freshness,
                    stale_reason,
                    runtime.last_stopped.as_ref(),
                    runtime.nv_store_dir.as_deref(),
                ))
            }
        })
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_lin_set_slave_response(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuLinSetSlaveResponseRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            session.lin_set_slave_response(&request, freshness, stale_reason)
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_lin_clear_slave_response(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuLinClearSlaveResponseRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            session.lin_clear_slave_response(&request, freshness, stale_reason)
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_lin_trigger_wakeup(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuLinWakeupRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            session.lin_trigger_wakeup(&request, freshness, stale_reason)
        },
    )
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(super) async fn virtual_ecu_lin_request_schedule(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    request: VirtualEcuLinScheduleRequest,
) -> Result<Reply<TestbenchTurnResult>, autosar_config_core::LocalizedText> {
    run_virtual_ecu_turn(
        state,
        fingerprint,
        move |session, freshness, stale_reason| {
            session.lin_request_schedule(&request, freshness, stale_reason)
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workbench::TestbenchRuntime;

    fn dummy_catalog() -> TestbenchCatalog {
        TestbenchCatalog {
            profile: "singlecore-ecu-v1".into(),
            protocol_version: "HostBatchV2".into(),
            default_step_ms: 10,
            persistence_enabled: false,
            channels: Vec::new(),
            frames: Vec::new(),
            diagnostic: None,
            network_management: None,
            lin_channels: Vec::new(),
            os_tasks: Vec::new(),
            counter_tick_ms: 1,
        }
    }

    #[test]
    fn freshness_gates_block_unsaved_stale_and_unbuilt_artifacts() {
        let dir = reserve_testbench_work_directory().unwrap();
        let fake_bin = dir.join("ecu_host_batch");
        std::fs::write(&fake_bin, b"binary").unwrap();
        let artifact = TestbenchArtifact {
            binary_path: fake_bin.clone(),
            source_directory: dir.join("source"),
            build_directory: dir.join("build"),
            plan_fingerprint: "fp-1".into(),
            target: BuildTarget::LinuxX64ControlledV1,
            catalog: dummy_catalog(),
            managed_root: Some(dir.clone()),
        };

        // Not built
        let ws = WorkspaceFreshness {
            dirty: false,
            target: BuildTarget::LinuxX64ControlledV1,
            current_fingerprint: Some("fp-1".into()),
            catalog: None,
            external_changes: Vec::new(),
        };
        assert_eq!(
            evaluate_freshness(&ws, None),
            (
                TestbenchFreshness::NotBuilt,
                Some(TestbenchStaleReason::NotBuilt)
            )
        );
        assert!(
            require_fresh_for_execution(
                TestbenchFreshness::NotBuilt,
                Some(TestbenchStaleReason::NotBuilt)
            )
            .is_err()
        );

        // Fresh match
        assert_eq!(
            evaluate_freshness(&ws, Some(&artifact)),
            (TestbenchFreshness::Fresh, None)
        );
        assert!(require_fresh_for_execution(TestbenchFreshness::Fresh, None).is_ok());

        // External disk changes -> Stale(ExternalChanges), even with a built artifact
        let ws_external = WorkspaceFreshness {
            dirty: false,
            target: BuildTarget::LinuxX64ControlledV1,
            current_fingerprint: Some("fp-1".into()),
            catalog: None,
            external_changes: vec!["application/EchoApplication.c".into()],
        };
        assert_eq!(
            evaluate_freshness(&ws_external, Some(&artifact)),
            (
                TestbenchFreshness::Stale,
                Some(TestbenchStaleReason::ExternalChanges)
            )
        );
        assert!(
            require_fresh_for_execution(
                TestbenchFreshness::Stale,
                Some(TestbenchStaleReason::ExternalChanges)
            )
            .is_err()
        );

        // Unsaved changes -> Stale(UnsavedChanges)
        let ws_dirty = WorkspaceFreshness {
            dirty: true,
            target: BuildTarget::LinuxX64ControlledV1,
            current_fingerprint: Some("fp-1".into()),
            catalog: None,
            external_changes: Vec::new(),
        };
        assert_eq!(
            evaluate_freshness(&ws_dirty, Some(&artifact)),
            (
                TestbenchFreshness::Stale,
                Some(TestbenchStaleReason::UnsavedChanges)
            )
        );
        assert!(
            require_fresh_for_execution(
                TestbenchFreshness::Stale,
                Some(TestbenchStaleReason::UnsavedChanges)
            )
            .is_err()
        );

        // Config changed after save -> Stale(ConfigChanged)
        let ws_changed = WorkspaceFreshness {
            dirty: false,
            target: BuildTarget::LinuxX64ControlledV1,
            current_fingerprint: Some("fp-2".into()),
            catalog: None,
            external_changes: Vec::new(),
        };
        assert_eq!(
            evaluate_freshness(&ws_changed, Some(&artifact)),
            (
                TestbenchFreshness::Stale,
                Some(TestbenchStaleReason::ConfigChanged)
            )
        );

        // Target changed -> Stale(TargetChanged)
        let ws_target = WorkspaceFreshness {
            dirty: false,
            target: BuildTarget::WindowsX64ControlledV1,
            current_fingerprint: Some("fp-1".into()),
            catalog: None,
            external_changes: Vec::new(),
        };
        assert_eq!(
            evaluate_freshness(&ws_target, Some(&artifact)),
            (
                TestbenchFreshness::Stale,
                Some(TestbenchStaleReason::TargetChanged)
            )
        );

        // Clearing runtime removes managed root cleanly
        let mut runtime = TestbenchRuntime {
            session: None,
            session_generation: 0,
            bridge: None,
            artifact: Some(artifact),
            last_stopped: None,
            last_unexpected_exit: None,
            nv_store_dir: None,
        };
        assert!(dir.exists());
        runtime.clear();
        assert!(!dir.exists());
    }

    #[test]
    fn default_testbench_build_uses_isolated_managed_directory() {
        let (root_a, src_a, bld_a) = resolve_testbench_build_dirs(None, None).unwrap();
        let (root_b, src_b, bld_b) = resolve_testbench_build_dirs(Some(""), Some("  ")).unwrap();

        let root_a = root_a.expect("first default rebuild must allocate managed root");
        let root_b = root_b.expect("second default rebuild must allocate managed root");
        assert_ne!(root_a, root_b);
        assert_eq!(src_a, root_a.join("source"));
        assert_eq!(bld_a, root_a.join("build"));
        assert!(src_a.is_dir());
        assert!(!bld_a.exists());
        assert!(src_b.is_dir());
        assert!(!bld_b.exists());

        // Explicit custom directories are honored only when both are provided.
        let (managed, custom_src, custom_bld) =
            resolve_testbench_build_dirs(Some("/tmp/custom-src"), Some("/tmp/custom-bld")).unwrap();
        assert!(managed.is_none());
        assert_eq!(custom_src, PathBuf::from("/tmp/custom-src"));
        assert_eq!(custom_bld, PathBuf::from("/tmp/custom-bld"));

        remove_dir_all_best_effort(&root_a);
        remove_dir_all_best_effort(&root_b);

        let (root_c, _, _) = resolve_testbench_build_dirs(None, None).unwrap();
        let root_c = root_c.expect("rebuild after cleanup must allocate a managed root");
        remove_dir_all_best_effort(&root_c);
        assert_ne!(root_a, root_c);
        assert_ne!(root_b, root_c);
    }

    #[test]
    fn stopped_snapshot_retains_last_session_traces_and_reflects_updated_freshness() {
        use autosar_config_core::integration::testbench::{
            TestbenchTraceEntry, TestbenchTraceKind,
        };

        let ws = WorkspaceFreshness {
            dirty: false,
            target: BuildTarget::LinuxX64ControlledV1,
            current_fingerprint: Some("fp-2".into()),
            catalog: Some(dummy_catalog()),
            external_changes: Vec::new(),
        };
        let retained = TestbenchSessionSnapshot {
            state: TestbenchSessionState::Stopped,
            freshness: TestbenchFreshness::Fresh,
            stale_reason: None,
            external_changes: Vec::new(),
            protocol_version: "HostBatchV2".into(),
            binary_path: Some("/tmp/ecu".into()),
            source_directory: Some("/tmp/src".into()),
            build_directory: Some("/tmp/bld".into()),
            epoch_ms: 40,
            active_session: 0x03,
            s3_remaining_ms: Some(4960),
            active_security_level: 0,
            security_attempt_count: 0,
            security_delay_remaining_ms: 0,
            security_level_states: Vec::new(),
            dtc_setting_enabled: true,
            nv_store_active: false,
            nv_store_label: None,
            all_channels_bus_sleep: false,
            nv_shutdown_committed: false,
            catalog: Some(dummy_catalog()),
            channel_modes: BTreeMap::from([(0u8, TestbenchChannelMode::Started)]),
            nm_channels: Vec::new(),
            lin_channels: Vec::new(),
            lin_dropped_events: 0,
            session_id: None,
            signals: Vec::new(),
            traces: vec![TestbenchTraceEntry {
                id: 7,
                epoch_ms: 30,
                channel_id: Some(0),
                channel_name: "CAN0".into(),
                direction: "Tx".into(),
                can_id: Some(0x321),
                extended: false,
                fd: false,
                dlc: 4,
                payload_hex: "78 56 34 12".into(),
                frame_id: Some("/CanIf/TxPdu".into()),
                frame_name: Some("EgressTxFrame".into()),
                kind: TestbenchTraceKind::Can,
                is_nm: false,
                lin: None,
                summary: "EgressTxFrame: TxVal=305419896".into(),
                signals: Vec::new(),
            }],
            last_uds: None,
            raw_log_tail: vec!["<< COMMIT_OK".into()],
            runtime_observation: None,
            bridge_status: None,
            last_replay_summary: None,
        };

        let snap = stopped_snapshot(
            &ws,
            None,
            TestbenchFreshness::Stale,
            Some(TestbenchStaleReason::ConfigChanged),
            Some(&retained),
            None,
        );
        assert_eq!(snap.state, TestbenchSessionState::Stopped);
        assert_eq!(snap.freshness, TestbenchFreshness::Stale);
        assert_eq!(snap.stale_reason, Some(TestbenchStaleReason::ConfigChanged));
        assert_eq!(snap.epoch_ms, 40);
        assert_eq!(snap.active_session, 0x03);
        assert_eq!(snap.traces.len(), 1);
        assert_eq!(snap.traces[0].payload_hex, "78 56 34 12");
        assert_eq!(snap.raw_log_tail, vec!["<< COMMIT_OK".to_owned()]);
    }

    #[test]
    fn require_fresh_for_execution_blocks_stale_and_not_built_before_restart() {
        assert!(require_fresh_for_execution(TestbenchFreshness::Fresh, None).is_ok());
        let not_built = require_fresh_for_execution(TestbenchFreshness::NotBuilt, None)
            .expect_err("not_built must fail pre-validation");
        assert!(
            matches!(not_built, autosar_config_core::LocalizedText::Message(message) if message.key == "backend.testbench.not_built")
        );

        let stale = require_fresh_for_execution(
            TestbenchFreshness::Stale,
            Some(TestbenchStaleReason::ConfigChanged),
        )
        .expect_err("stale build must fail pre-validation before tearing down session/NV");
        assert!(
            matches!(stale, autosar_config_core::LocalizedText::Message(message) if message.key == "backend.testbench.build_stale")
        );
    }

    #[test]
    fn staged_build_commit_preserves_multi_config_relative_binary_path() {
        let root = reserve_testbench_work_directory().unwrap();
        let source_dir = root.join("source");
        let build_dir = root.join("build");
        std::fs::create_dir_all(&source_dir).unwrap();

        let staged = StagedBuild::new(&source_dir, &build_dir).unwrap();
        let multi_config_bin = staged.directory().join("Debug").join("ecu_host_batch.exe");
        std::fs::create_dir_all(multi_config_bin.parent().unwrap()).unwrap();
        std::fs::write(&multi_config_bin, b"pe-binary").unwrap();

        let relative_binary =
            relative_built_binary_path(staged.directory(), &multi_config_bin).unwrap();
        assert_eq!(
            relative_binary,
            PathBuf::from("Debug").join("ecu_host_batch.exe")
        );
        let committed_dir = staged.commit().unwrap();
        let final_binary = committed_dir.join(relative_binary);
        assert!(final_binary.is_file());
        assert_eq!(
            final_binary,
            committed_dir.join("Debug").join("ecu_host_batch.exe")
        );

        remove_dir_all_best_effort(&root);
    }

    #[test]
    fn external_c_source_edit_detection_guard_and_reload_without_reopen() {
        use autosar_config_core::arxml::ExternalSourceKind;
        use autosar_config_core::integration::IntegrationEdit;

        let root = reserve_testbench_work_directory().unwrap();
        let settings_path = root.join("settings.json");
        let project_dir = root.join("ExternalReloadEcu");
        std::fs::create_dir_all(&project_dir).unwrap();

        let state = AppState::new(settings_path).unwrap();
        let workspace = autosar_config_core::Workspace::create_demo_ecu(&project_dir).unwrap();
        let manifest = workspace.project_manifest().unwrap().clone();
        let app_rel = manifest.application_inputs[0].path.clone();
        let app_abs = project_dir.join(&app_rel);
        let original_c = std::fs::read_to_string(&app_abs).unwrap();

        // Populate state with the open workspace and a simulated built testbench artifact.
        let plan = workspace.saved_integration_plan().unwrap();
        let ws_fp = workspace.input_fingerprint().unwrap();
        let target = state.capabilities().unwrap().target;
        let plan_fp = plan_build_fingerprint(plan.description(), &ws_fp, target.spec().id).unwrap();
        let fake_bin = root.join("ecu_host_batch");
        std::fs::write(&fake_bin, b"fake-binary").unwrap();
        state.set_testbench_artifact(TestbenchArtifact {
            binary_path: fake_bin,
            source_directory: root.join("source"),
            build_directory: root.join("build"),
            plan_fingerprint: plan_fp,
            target,
            catalog: TestbenchCatalog::from_plan(plan.description()),
            managed_root: None,
        });

        let open_reply =
            crate::project::run_open_demo(&state, &state.capabilities().unwrap().fingerprint);
        // Replace demo workspace with our deterministic project_dir workspace via open_project_manifest.
        let _ = open_reply;
        {
            let operation = state
                .begin(
                    &state.capabilities().unwrap().fingerprint,
                    autosar_config_core::product_message!("backend.operation.open"),
                    OperationKind::Open,
                )
                .unwrap();
            let ws_clone = workspace.clone();
            operation
                .commit(move |session| {
                    session.invalidate()?;
                    session.workspace = Some(Arc::new(ws_clone));
                    Ok(())
                })
                .unwrap();
        }
        // Re-attach artifact matching our deterministic workspace after Open invalidated runtime.
        let fp_after_open = state.capabilities().unwrap().fingerprint;
        let ws_fp_open = state
            .read_workspace_with_target(&fp_after_open, |ws, t| {
                let p = ws.saved_integration_plan().unwrap();
                let wf = ws.input_fingerprint().unwrap();
                Ok((
                    plan_build_fingerprint(p.description(), &wf, t.spec().id).unwrap(),
                    TestbenchCatalog::from_plan(p.description()),
                ))
            })
            .unwrap()
            .value;
        let fake_bin2 = root.join("ecu_host_batch_2");
        std::fs::write(&fake_bin2, b"fake-binary-2").unwrap();
        state.set_testbench_artifact(TestbenchArtifact {
            binary_path: fake_bin2,
            source_directory: root.join("source2"),
            build_directory: root.join("build2"),
            plan_fingerprint: ws_fp_open.0,
            target,
            catalog: ws_fp_open.1,
            managed_root: None,
        });

        // 1. Before external edit: binary is Fresh.
        let before_fresh = state
            .read_workspace_with_target(&fp_after_open, |ws, t| {
                let fresh = inspect_workspace_freshness(ws, t);
                let rt = state.testbench_lock();
                Ok((
                    evaluate_freshness(&fresh, rt.artifact.as_ref()),
                    fresh.external_changes,
                ))
            })
            .unwrap()
            .value;
        assert_eq!(before_fresh.0, (TestbenchFreshness::Fresh, None));
        assert!(before_fresh.1.is_empty());

        // 2. Edit application/*.c externally on disk.
        let edited_c = format!("{original_c}\n/* external edit #1134 */\n");
        std::fs::write(&app_abs, &edited_c).unwrap();

        // Stale state & structured SOURCE_CHANGED file list are immediately reported.
        let after_edit = state
            .read_workspace_with_target(&fp_after_open, |ws, t| {
                let fresh = inspect_workspace_freshness(ws, t);
                let rt = state.testbench_lock();
                let eval = evaluate_freshness(&fresh, rt.artifact.as_ref());
                let rejected = ws.saved_integration_plan().err().unwrap();
                Ok((eval, fresh.external_changes, rejected))
            })
            .unwrap()
            .value;
        assert_eq!(
            after_edit.0,
            (
                TestbenchFreshness::Stale,
                Some(TestbenchStaleReason::ExternalChanges)
            )
        );
        assert_eq!(after_edit.1, vec![app_rel.clone()]);
        assert_eq!(after_edit.2[0].code, "SOURCE_CHANGED");
        assert_eq!(after_edit.2[0].file.as_deref(), Some(app_rel.as_str()));
        assert!(require_fresh_for_execution(after_edit.0.0, after_edit.0.1).is_err());

        // Inspect external diff returns structured before/after text.
        let diff_reply = inspect_external_source_changes_impl(&state, &fp_after_open).unwrap();
        assert!(diff_reply.value.has_changes);
        assert!(!diff_reply.value.has_unsaved_edits);
        assert_eq!(diff_reply.value.changed_files.len(), 1);
        assert_eq!(diff_reply.value.changed_files[0].path, app_rel);
        assert_eq!(
            diff_reply.value.changed_files[0].kind,
            ExternalSourceKind::Application
        );
        assert_eq!(
            diff_reply.value.changed_files[0].before.as_deref(),
            Some(original_c.as_str())
        );
        assert_eq!(
            diff_reply.value.changed_files[0].after.as_deref(),
            Some(edited_c.as_str())
        );

        // 3. ReloadAll when clean succeeds WITHOUT closing/reopening the project!
        let reload_reply =
            reload_external_sources_impl(&state, &fp_after_open, ExternalReloadMode::ReloadAll)
                .unwrap();
        assert_eq!(reload_reply.value.reloaded_files, vec![app_rel.clone()]);
        assert!(!reload_reply.value.kept_unsaved_edits);
        assert!(!reload_reply.value.workspace.dirty);
        assert!(reload_reply.value.snapshot.external_changes.is_empty());
        assert_ne!(reload_reply.capabilities.fingerprint, fp_after_open);

        // Verify workspace passes verify_saved_sources() and saved_integration_plan() immediately without reopening!
        let fp_reloaded = reload_reply.capabilities.fingerprint;
        state
            .read_workspace_with_target(&fp_reloaded, |ws, _t| {
                ws.verify_saved_sources()?;
                let _ = ws
                    .saved_integration_plan()
                    .map_err(|d| d[0].message.clone())?;
                Ok(())
            })
            .unwrap();

        // 4. Make an unsaved in-app edit FIRST, then edit application/*.c externally on disk.
        {
            let operation = state
                .begin(
                    &fp_reloaded,
                    autosar_config_core::product_message!("backend.operation.edit_integration"),
                    OperationKind::Edit,
                )
                .unwrap();
            let mut dirty_ws = operation.snapshot.workspace().unwrap().clone();
            dirty_ws
                .edit_integration(IntegrationEdit {
                    application_period_ms: Some(20),
                    ..IntegrationEdit::default()
                })
                .unwrap();
            operation
                .commit(move |session| {
                    session.invalidate()?;
                    session.workspace = Some(Arc::new(dirty_ws));
                    Ok(())
                })
                .unwrap();
        }
        let edited_c_v2 = format!("{edited_c}\n/* external edit #1134 v2 */\n");
        std::fs::write(&app_abs, &edited_c_v2).unwrap();

        let fp_dirty = state.capabilities().unwrap().fingerprint;
        let dirty_check = inspect_external_source_changes_impl(&state, &fp_dirty).unwrap();
        assert!(dirty_check.value.has_changes);
        assert!(dirty_check.value.has_unsaved_edits);

        // ReloadAll refuses while dirty; BOTH disk changes and unsaved in-memory edits remain intact.
        assert!(
            reload_external_sources_impl(&state, &fp_dirty, ExternalReloadMode::ReloadAll).is_err()
        );
        assert_eq!(std::fs::read_to_string(&app_abs).unwrap(), edited_c_v2);
        assert!(state.view().unwrap().value.dirty);

        // KeepInMemoryEdits syncs application/*.c without touching unsaved ARXML edits.
        let keep_reply =
            reload_external_sources_impl(&state, &fp_dirty, ExternalReloadMode::KeepInMemoryEdits)
                .unwrap();
        assert_eq!(keep_reply.value.reloaded_files, vec![app_rel.clone()]);
        assert!(keep_reply.value.kept_unsaved_edits);
        assert!(keep_reply.value.workspace.dirty);
        assert!(keep_reply.value.snapshot.external_changes.is_empty());
        assert_eq!(
            keep_reply.value.snapshot.stale_reason,
            Some(TestbenchStaleReason::UnsavedChanges)
        );
        assert_eq!(std::fs::read_to_string(&app_abs).unwrap(), edited_c_v2);

        // Undo the unsaved edit -> workspace is clean AND already has edited_c_v2 synced!
        let undo_reply = state
            .undo_workspace(&keep_reply.capabilities.fingerprint)
            .unwrap();
        assert!(!undo_reply.value.workspace.dirty);
        state
            .read_workspace_with_target(&undo_reply.capabilities.fingerprint, |ws, _t| {
                ws.verify_saved_sources()?;
                let _ = ws
                    .saved_integration_plan()
                    .map_err(|d| d[0].message.clone())?;
                Ok(())
            })
            .unwrap();

        remove_dir_all_best_effort(&root);
    }

    fn write_mock_ecu_launcher(dir: &Path, stem: &str, python: &Path, py_body: &str) -> PathBuf {
        let py_path = dir.join(format!("{stem}.py"));
        std::fs::write(&py_path, py_body).expect("write mock ECU python script");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let launcher = dir.join(format!("{stem}.sh"));
            std::fs::write(
                &launcher,
                format!(
                    "#!/bin/sh\nexec \"{}\" -u \"{}\" \"$@\"\n",
                    python.display(),
                    py_path.display()
                ),
            )
            .expect("write unix launcher");
            let mut perms = std::fs::metadata(&launcher).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&launcher, perms).unwrap();
            launcher
        }
        #[cfg(windows)]
        {
            let launcher = dir.join(format!("{stem}.cmd"));
            std::fs::write(
                &launcher,
                format!(
                    "@echo off\r\n\"{}\" -u \"{}\" %*\r\nexit /b %ERRORLEVEL%\r\n",
                    python.display(),
                    py_path.display()
                ),
            )
            .expect("write windows launcher");
            launcher
        }
    }

    fn setup_demo_state_with_stub_artifact(
        root: &Path,
        stub_binary: &Path,
    ) -> (Arc<AppState>, String, TestbenchCatalog, String) {
        let settings_path = root.join("settings.json");
        let project_dir = root.join("StubExitEcu");
        std::fs::create_dir_all(&project_dir).unwrap();
        let state = AppState::new(settings_path).unwrap();
        let workspace = autosar_config_core::Workspace::create_demo_ecu(&project_dir).unwrap();
        {
            let operation = state
                .begin(
                    &state.capabilities().unwrap().fingerprint,
                    autosar_config_core::product_message!("backend.operation.open"),
                    OperationKind::Open,
                )
                .unwrap();
            let ws_clone = workspace.clone();
            operation
                .commit(move |session| {
                    session.invalidate()?;
                    session.workspace = Some(Arc::new(ws_clone));
                    Ok(())
                })
                .unwrap();
        }
        let fp = state.capabilities().unwrap().fingerprint;
        let target = state.capabilities().unwrap().target;
        let (plan_fp, catalog) = state
            .read_workspace_with_target(&fp, |ws, t| {
                let p = ws.saved_integration_plan().unwrap();
                let wf = ws.input_fingerprint().unwrap();
                Ok((
                    plan_build_fingerprint(p.description(), &wf, t.spec().id).unwrap(),
                    TestbenchCatalog::from_plan(p.description()),
                ))
            })
            .unwrap()
            .value;
        state.set_testbench_artifact(TestbenchArtifact {
            binary_path: stub_binary.to_path_buf(),
            source_directory: root.join("source"),
            build_directory: root.join("build"),
            plan_fingerprint: plan_fp.clone(),
            target,
            catalog: catalog.clone(),
            managed_root: None,
        });
        (state, fp, catalog, plan_fp)
    }

    #[test]
    fn abnormal_exit_retires_dead_session_reports_exit_code_and_isolates_generations() {
        let python = autosar_config_core::target::ExecutionSettings::python_from_environment()
            .expect("Python interpreter on PATH or AUTOSAR_PYTHON");
        let root = reserve_testbench_work_directory().unwrap();

        let crash_on_batch_bin = write_mock_ecu_launcher(
            &root,
            "crash_on_batch",
            &python,
            r#"import sys
print("READY HostBatchV2", flush=True)
for raw in sys.stdin:
    line = raw.strip()
    if line == "PROTOCOL HostBatchV2":
        print("PROTOCOL_OK HostBatchV2", flush=True)
    elif line == "COMMIT":
        print("lifecycle=Closed state=Failed reason=13", flush=True)
        sys.exit(7)
"#,
        );
        let healthy_bin = write_mock_ecu_launcher(
            &root,
            "healthy_ecu",
            &python,
            r#"import sys
print("READY HostBatchV2", flush=True)
epoch = 0
for raw in sys.stdin:
    line = raw.strip()
    if line == "PROTOCOL HostBatchV2":
        print("PROTOCOL_OK HostBatchV2", flush=True)
    elif line.startswith("BEGIN "):
        try:
            epoch = int(line.split()[1])
        except Exception:
            pass
    elif line == "COMMIT":
        print(f"COMMIT_OK {epoch}", flush=True)
"#,
        );
        let idle_crash_bin = write_mock_ecu_launcher(
            &root,
            "idle_crash",
            &python,
            r#"import sys, time
print("READY HostBatchV2", flush=True)
for raw in sys.stdin:
    line = raw.strip()
    if line == "PROTOCOL HostBatchV2":
        print("PROTOCOL_OK HostBatchV2", flush=True)
        time.sleep(0.12)
        print("lifecycle=Closed state=Failed reason=13", flush=True)
        sys.exit(7)
"#,
        );

        let (state, fp, catalog, plan_fp) =
            setup_demo_state_with_stub_artifact(&root, &crash_on_batch_bin);

        // 1. Install stub session that exits with code 7 and empty stderr on first batch.
        let crashing_session = VirtualEcuSession::start_with_options(
            crash_on_batch_bin.clone(),
            root.join("source"),
            root.join("build"),
            plan_fp.clone(),
            catalog.clone(),
            Some(python.as_path()),
            VirtualEcuStartOptions::default(),
        )
        .expect("start crashing stub session");
        let gen1 = state.testbench_lock().install_session(crashing_session).0;

        // 2. First turn fails with real exit code 7 AND immediately retires runtime.session to None.
        let err = run_virtual_ecu_turn_impl(&state, &fp, |session, freshness, stale_reason| {
            session.step(10, freshness, stale_reason)
        })
        .err()
        .expect("turn must fail when stub exits with code 7");
        let autosar_config_core::LocalizedText::Message(msg) = &err else {
            panic!("expected backend.testbench.process_exited message, got {err:?}");
        };
        assert_eq!(msg.key, "backend.testbench.process_exited");
        let detail = msg
            .params
            .get("detail")
            .and_then(|v| v.as_str())
            .expect("detail parameter");
        assert!(
            detail.contains("exit_code=7"),
            "missing exit_code=7 in {detail}"
        );
        assert!(
            state.testbench_lock().session.is_none(),
            "dead session must be retired immediately"
        );

        // 3. Immediate testbench_status reports Stopped + unexpected_exit (never Running)
        //    with a strictly greater monotonic generation so any in-flight Running(gen1) is older.
        let status_after_crash = testbench_status_impl(&state, &fp).unwrap().value;
        assert_eq!(
            status_after_crash.snapshot.state,
            TestbenchSessionState::Stopped
        );
        let retired_gen1 = status_after_crash
            .session_generation
            .expect("retired generation");
        assert!(
            retired_gen1 > gen1,
            "retirement must advance generation monotonically: gen1={gen1}, retired={retired_gen1}"
        );
        let unexpected = status_after_crash
            .unexpected_exit
            .as_ref()
            .expect("unexpected_exit must be populated after crash");
        assert_eq!(unexpected.generation, retired_gen1);
        assert_eq!(unexpected.error, err);

        // Subsequent turn reports not_running, NEVER secondary already_completed.
        let follow_up =
            run_virtual_ecu_turn_impl(&state, &fp, |session, freshness, stale_reason| {
                session.step(10, freshness, stale_reason)
            })
            .err()
            .expect("turn on retired session must fail with not_running");
        assert!(
            matches!(
                &follow_up,
                autosar_config_core::LocalizedText::Message(m)
                    if m.key == "backend.testbench.not_running"
            ),
            "expected backend.testbench.not_running, got {follow_up:?}"
        );

        // 4. Restarting a healthy session bumps generation, clears unexpected_exit,
        //    and ignores stale retirement attempts from gen1.
        let healthy_session = VirtualEcuSession::start_with_options(
            healthy_bin.clone(),
            root.join("source"),
            root.join("build"),
            plan_fp.clone(),
            catalog.clone(),
            Some(python.as_path()),
            VirtualEcuStartOptions::default(),
        )
        .expect("start healthy stub session");
        let gen2 = state.testbench_lock().install_session(healthy_session).0;
        assert!(gen2 > gen1);

        let stale_retire = state.testbench_lock().retire_unexpected_exit(
            gen1,
            TestbenchFreshness::Fresh,
            None,
            err.clone(),
        );
        assert!(
            stale_retire.is_none(),
            "stale generation exit must not pollute new session"
        );
        let healthy_status = testbench_status_impl(&state, &fp).unwrap().value;
        assert_eq!(
            healthy_status.snapshot.state,
            TestbenchSessionState::Running
        );
        assert_eq!(healthy_status.session_generation, Some(gen2));
        assert!(healthy_status.unexpected_exit.is_none());

        // 5. Intentional Stop transitions cleanly to Stopped with unexpected_exit == None.
        let stopped = stop_virtual_ecu_impl(&state, &fp).unwrap().value;
        assert_eq!(stopped.snapshot.state, TestbenchSessionState::Stopped);
        assert!(stopped.unexpected_exit.is_none());
        let status_after_stop = testbench_status_impl(&state, &fp).unwrap().value;
        assert_eq!(
            status_after_stop.snapshot.state,
            TestbenchSessionState::Stopped
        );
        assert!(status_after_stop.unexpected_exit.is_none());

        // 6. Idle crash without any user turn or status polling is detected & retired
        //    purely by the production-interval (200 ms) exit watcher within <= 1 s.
        let (exit_tx, exit_rx) = std::sync::mpsc::channel();
        state.set_testbench_exit_observer(Some(exit_tx));

        let idle_session = VirtualEcuSession::start_with_options(
            idle_crash_bin,
            root.join("source"),
            root.join("build"),
            plan_fp,
            catalog,
            Some(python.as_path()),
            VirtualEcuStartOptions::default(),
        )
        .expect("start idle-crash stub session");
        let (gen3, idle_arc) = state.testbench_lock().install_session(idle_session);
        let watch_started = std::time::Instant::now();
        spawn_session_exit_watcher(
            Arc::clone(&state),
            gen3,
            Arc::downgrade(&idle_arc),
            EXIT_WATCHER_POLL_INTERVAL,
        );
        drop(idle_arc);

        // Observe-only wait: NEVER call testbench_status_impl here so the watcher alone must retire.
        let idle_exit = exit_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("production 200ms exit watcher must emit exit event within 1 s");
        let elapsed = watch_started.elapsed();
        assert!(
            elapsed <= Duration::from_secs(1),
            "idle abnormal exit event took {:?} (> 1 s)",
            elapsed
        );
        assert!(
            idle_exit.generation > gen3,
            "idle exit generation ({}) must advance past gen3 ({gen3})",
            idle_exit.generation
        );
        let autosar_config_core::LocalizedText::Message(m) = &idle_exit.error else {
            panic!("expected process_exited message, got {:?}", idle_exit.error);
        };
        assert_eq!(m.key, "backend.testbench.process_exited");
        let idle_detail = m
            .params
            .get("detail")
            .and_then(|v| v.as_str())
            .expect("detail string");
        assert!(
            idle_detail.contains("exit_code=7"),
            "missing exit_code=7 in {idle_detail}"
        );
        assert!(
            state.testbench_lock().session.is_none(),
            "watcher must have retired runtime.session before any status query"
        );

        let snap_after_idle = testbench_status_impl(&state, &fp).unwrap().value;
        assert_eq!(
            snap_after_idle.snapshot.state,
            TestbenchSessionState::Stopped
        );
        assert_eq!(
            snap_after_idle.session_generation,
            Some(idle_exit.generation)
        );
        assert_eq!(snap_after_idle.unexpected_exit, Some(idle_exit));

        state.set_testbench_exit_observer(None);
        state.clear_testbench();
        remove_dir_all_best_effort(&root);
    }

    #[test]
    fn stopped_snapshot_clears_default_started_modes_and_stale_dem_observation() {
        let root = reserve_testbench_work_directory().unwrap();
        let mut catalog = {
            let (_state, _fp, cat, _plan_fp) =
                setup_demo_state_with_stub_artifact(&root, &root.join("stub"));
            cat
        };
        if let Some(diag) = catalog.diagnostic.as_mut() {
            diag.dem = None;
        }
        let ws = WorkspaceFreshness {
            dirty: false,
            target: BuildTarget::LinuxX64ControlledV1,
            current_fingerprint: None,
            catalog: Some(catalog.clone()),
            external_changes: Vec::new(),
        };

        // 1. Never-started stopped snapshot must not pre-populate live STARTED channel modes.
        let never_started = stopped_snapshot(
            &ws,
            None,
            TestbenchFreshness::NotBuilt,
            Some(TestbenchStaleReason::NotBuilt),
            None,
            None,
        );
        assert!(
            never_started.channel_modes.is_empty(),
            "never-started stopped snapshot must not default channels to STARTED: {:?}",
            never_started.channel_modes
        );

        // 2. When explicit catalog confirms no Dem, a stale stopped observation must not leak Dem DTCs.
        let mut retained = never_started.clone();
        retained.runtime_observation = Some(
            autosar_config_core::integration::testbench::TestbenchRuntimeObservation {
                epoch_ms: 100,
                tick_count: 100,
                os_tasks: Vec::new(),
                rx_timeouts: Vec::new(),
                dtc_summary: autosar_config_core::integration::testbench::TestbenchDtcSummary {
                    available: true,
                    total_configured: 2,
                    confirmed_count: 1,
                    pending_count: 0,
                    active_dtcs: vec![
                        autosar_config_core::integration::testbench::TestbenchDtcRecord {
                            dtc: 0x001234,
                            dtc_hex: "0x001234".into(),
                            status_byte: 0x09,
                            event_name: Some("DemoFault".into()),
                        },
                    ],
                    queried_epoch_ms: Some(100),
                },
                muted_rx_frames: Vec::new(),
            },
        );
        let after_dem_removed = stopped_snapshot(
            &ws,
            None,
            TestbenchFreshness::Stale,
            Some(TestbenchStaleReason::ConfigChanged),
            Some(&retained),
            None,
        );
        let dtc = &after_dem_removed
            .runtime_observation
            .expect("retained observation preserved")
            .dtc_summary;
        assert!(!dtc.available);
        assert_eq!(dtc.total_configured, 0);
        assert_eq!(dtc.confirmed_count, 0);
        assert_eq!(dtc.pending_count, 0);
        assert!(dtc.active_dtcs.is_empty());
        assert!(dtc.queried_epoch_ms.is_none());

        remove_dir_all_best_effort(&root);
    }
}
