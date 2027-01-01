mod operations;
mod settings;

pub(super) use operations::{Operation, OperationKind, OperationView, Snapshot};
pub(super) use settings::{
    Appearance, DialogDirectories, DialogDirectoryKind, Language, ProjectPreferencePatch,
    RecentProject, RecentProjectKind, ResolvedProjectPaths, StoredRecentProject, UpdateChannel,
    display_path_string,
};

use crate::desktop::ExternalOpenRequest;
use autosar_config_core::Workspace;
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::doctor::{
    DoctorSupervisor, ToolchainDoctorReport, ToolchainSmokeReport, create_doctor_process_owner,
    format_supervisor_startup_error, run_toolchain_doctor_with_supervisor,
    run_toolchain_smoke_with_supervisor,
};
use autosar_config_core::execution::ProcessOwner;
use autosar_config_core::generator::remove_dir_all_best_effort;
use autosar_config_core::integration::testbench::{
    TestbenchCatalog, TestbenchFreshness, TestbenchSessionSnapshot, TestbenchSessionState,
    TestbenchStaleReason, VirtualBusBridgeHandle, VirtualEcuSession,
};
use autosar_config_core::project_model::{ActionCapability, RuleCoverage, RuleSetIdentity};
use autosar_config_core::target::{
    BuildTarget, ExecutionSettings, ToolPathOverrides, discover_toolchain,
};
use operations::ActiveOperation;
use parking_lot::{Mutex, MutexGuard};
use serde::Serialize;
use settings::{
    Settings, canonical_project_key, default_project_paths, load_settings,
    normalize_directory_override, persist_settings, prune_missing_recent, push_recent,
    remove_recent, resolve_project_paths, resolve_tools, set_dialog_directory, to_wire_recent,
    upsert_project_preference,
};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Instant;
use tauri::Emitter;

pub(crate) const TESTBENCH_SESSION_EXITED_EVENT: &str = "autra://testbench-session-exited";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct TestbenchUnexpectedExit {
    pub generation: u64,
    pub session_id: Option<String>,
    pub error: autosar_config_core::LocalizedText,
}

pub(crate) struct TestbenchArtifact {
    pub binary_path: PathBuf,
    pub source_directory: PathBuf,
    pub build_directory: PathBuf,
    pub plan_fingerprint: String,
    pub target: BuildTarget,
    pub catalog: TestbenchCatalog,
    pub managed_root: Option<PathBuf>,
}

impl Drop for TestbenchArtifact {
    fn drop(&mut self) {
        if let Some(root) = self.managed_root.take() {
            remove_dir_all_best_effort(&root);
        }
    }
}

#[derive(Default)]
pub(crate) struct TestbenchRuntime {
    pub session: Option<Arc<Mutex<VirtualEcuSession>>>,
    pub session_generation: u64,
    pub bridge: Option<VirtualBusBridgeHandle>,
    pub artifact: Option<TestbenchArtifact>,
    pub last_stopped: Option<TestbenchSessionSnapshot>,
    pub last_unexpected_exit: Option<TestbenchUnexpectedExit>,
    pub nv_store_dir: Option<PathBuf>,
}

fn sanitize_stopped_snapshot(snapshot: &mut TestbenchSessionSnapshot) {
    snapshot.state = TestbenchSessionState::Stopped;
    snapshot.s3_remaining_ms = None;
    snapshot.active_security_level = 0;
    snapshot.security_attempt_count = 0;
    snapshot.security_delay_remaining_ms = 0;
    snapshot.security_level_states.clear();
    snapshot.bridge_status = None;
}

impl TestbenchRuntime {
    pub fn install_session(
        &mut self,
        session: VirtualEcuSession,
    ) -> (u64, Arc<Mutex<VirtualEcuSession>>) {
        self.session_generation = self.session_generation.saturating_add(1);
        self.last_stopped = None;
        self.last_unexpected_exit = None;
        let arc = Arc::new(Mutex::new(session));
        self.session = Some(Arc::clone(&arc));
        (self.session_generation, arc)
    }

    pub fn stop_bridge(&mut self) {
        if let Some(mut bridge) = self.bridge.take() {
            let _ = bridge.stop();
        }
    }

    pub fn stop_session(&mut self) {
        self.stop_bridge();
        self.session_generation = self.session_generation.saturating_add(1);
        self.last_unexpected_exit = None;
        if let Some(session) = self.session.take() {
            let _ = session.lock().stop();
        }
    }

    pub fn stop_session_preserving_snapshot(
        &mut self,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) {
        self.stop_bridge();
        self.session_generation = self.session_generation.saturating_add(1);
        self.last_unexpected_exit = None;
        if let Some(session) = self.session.take() {
            let mut guard = session.lock();
            let _ = guard.stop();
            let mut snapshot = guard.snapshot(freshness, stale_reason);
            sanitize_stopped_snapshot(&mut snapshot);
            self.last_stopped = Some(snapshot);
        }
    }

    pub fn retire_unexpected_exit(
        &mut self,
        expected_generation: u64,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
        error: autosar_config_core::LocalizedText,
    ) -> Option<TestbenchUnexpectedExit> {
        if self.session_generation != expected_generation {
            return None;
        }
        self.stop_bridge();
        let session = self.session.take()?;
        // Advance generation monotonically on retirement so any in-flight
        // `running` snapshot captured for `expected_generation` is strictly older.
        self.session_generation = self.session_generation.saturating_add(1);
        let retired_generation = self.session_generation;
        let mut guard = session.lock();
        let _ = guard.stop();
        let mut snapshot = guard.snapshot(freshness, stale_reason);
        let session_id = snapshot.session_id.clone();
        sanitize_stopped_snapshot(&mut snapshot);
        self.last_stopped = Some(snapshot);
        let exit = TestbenchUnexpectedExit {
            generation: retired_generation,
            session_id,
            error,
        };
        self.last_unexpected_exit = Some(exit.clone());
        Some(exit)
    }

    pub fn clear_nv_store(&mut self) {
        if let Some(dir) = self.nv_store_dir.take() {
            remove_dir_all_best_effort(&dir);
        }
    }

    pub fn clear(&mut self) {
        // Stop the process before removing managed build directories.
        self.stop_session();
        self.clear_nv_store();
        self.artifact = None;
        self.last_stopped = None;
        self.last_unexpected_exit = None;
    }
}

pub(crate) fn compact_projection_for_ipc(
    projection: &mut autosar_config_core::project_model::ProjectProjection,
    known_definition_fingerprint: Option<&str>,
) {
    let include_templates =
        known_definition_fingerprint.is_none_or(|known| known != projection.definition_fingerprint);
    projection.compact_for_ipc_in_place(include_templates);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(super) struct Capabilities {
    pub fingerprint: String,
    pub target: BuildTarget,
    pub targets: [BuildTarget; 2],
    pub delivery_mode: DeliveryMode,
    pub with_app_tests: bool,
    pub native_execution: bool,
    pub has_workspace: bool,
    pub can_undo: bool,
    pub can_redo: bool,
    pub undo_label: Option<autosar_config_core::LocalizedText>,
    pub redo_label: Option<autosar_config_core::LocalizedText>,
    pub settings_error: Option<autosar_config_core::LocalizedText>,
    pub execution_tools: Option<ExecutionSettings>,
    pub configured_execution_tools: Option<ExecutionSettings>,
    pub tool_error: Option<autosar_config_core::LocalizedText>,
    pub environment_overrides: Vec<&'static str>,
    pub operation: Option<OperationView>,
    pub rule_set_identity: Option<RuleSetIdentity>,
    pub rule_error: Option<autosar_config_core::LocalizedText>,
    pub rule_coverage: Vec<RuleCoverage>,
    pub definition_fingerprint: Option<String>,
    pub appearance: Appearance,
    pub language: Language,
    pub app_version: String,
    pub update_channel: UpdateChannel,
    pub updater_configured: bool,
    pub actions: Vec<ActionCapability>,
    pub verification_mode: bool,
    pub auto_reopen_last_project: bool,
    pub has_pending_external_open: bool,
    pub dialog_directories: DialogDirectories,
    pub project_paths: Option<ResolvedProjectPaths>,
    pub recent_projects: Vec<RecentProject>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(super) struct Reply<T> {
    pub value: T,
    pub capabilities: Capabilities,
    pub input_fingerprint: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct HistoryOutcome {
    pub workspace: autosar_config_core::WorkspaceView,
    pub projection: autosar_config_core::project_model::ProjectProjection,
    pub label: autosar_config_core::LocalizedText,
}

#[derive(Clone, Debug)]
pub(crate) struct VerifiedGenerationPreview {
    pub preview_id: u64,
    pub issuing_fingerprint: String,
    pub output_directory: PathBuf,
    pub readable_paths: std::collections::BTreeSet<String>,
}

pub(super) struct Session {
    pub workspace: Option<Arc<Workspace>>,
    pub tools: Option<Arc<ExecutionSettings>>,
    pub target: BuildTarget,
    pub delivery_mode: DeliveryMode,
    pub with_app_tests: bool,
    pub(crate) last_generation_preview: Option<VerifiedGenerationPreview>,
    settings: Settings,
    settings_bytes: Option<Vec<u8>>,
    settings_error: Option<autosar_config_core::LocalizedText>,
    tool_error: Option<autosar_config_core::LocalizedText>,
    revision: u64,
    next_preview_id: u64,
    next_operation: u64,
    active: Option<ActiveOperation>,
}

impl Session {
    fn next_revision(&self) -> Result<u64, autosar_config_core::LocalizedText> {
        self.revision
            .checked_add(1)
            .ok_or(autosar_config_core::product_message!(
                "backend.workbench.revision_exhausted"
            ))
    }

    /// Advances the session revision and unconditionally invalidates any cached
    /// generation preview inventory so a workspace switch (e.g. Save As) or
    /// application initialization can never reuse a prior preview allowlist.
    pub(super) fn advance_revision(&mut self, next: u64) {
        self.revision = next;
        self.last_generation_preview = None;
    }

    pub fn invalidate(&mut self) -> Result<(), autosar_config_core::LocalizedText> {
        let next = self.next_revision()?;
        self.advance_revision(next);
        Ok(())
    }
}

#[derive(Default)]
struct OwnedProcessSlot {
    generation: u64,
    owner: Option<Arc<ProcessOwner>>,
}

impl OwnedProcessSlot {
    fn reserve(slot: &Mutex<Self>) -> u64 {
        let (generation, previous) = {
            let mut guard = slot.lock();
            guard.generation = guard.generation.wrapping_add(1);
            (guard.generation, guard.owner.take())
        };
        if let Some(old) = previous {
            let _ = old.cancel();
        }
        generation
    }

    fn is_current(slot: &Mutex<Self>, generation: u64) -> bool {
        slot.lock().generation == generation
    }

    fn register(slot: &Mutex<Self>, generation: u64, owner: Arc<ProcessOwner>) -> bool {
        let outcome = {
            let mut guard = slot.lock();
            if guard.generation != generation {
                Err(owner)
            } else {
                Ok(guard.owner.replace(owner))
            }
        };
        match outcome {
            Ok(previous) => {
                if let Some(old) = previous {
                    let _ = old.cancel();
                }
                true
            }
            Err(stale_owner) => {
                let _ = stale_owner.cancel();
                false
            }
        }
    }

    fn clear(slot: &Mutex<Self>, generation: u64) {
        let mut guard = slot.lock();
        if guard.generation == generation {
            guard.owner = None;
        }
    }

    fn cancel_all(slot: &Mutex<Self>) {
        let previous = {
            let mut guard = slot.lock();
            guard.generation = guard.generation.wrapping_add(1);
            guard.owner.take()
        };
        if let Some(old) = previous {
            let _ = old.cancel();
        }
    }
}

pub(super) struct AppState {
    session: Mutex<Session>,
    // All edits and final commits share this gate. Rendering and native execution do not hold it.
    operation: Mutex<()>,
    testbench: Mutex<TestbenchRuntime>,
    doctor_owner: Mutex<OwnedProcessSlot>,
    smoke_owner: Mutex<OwnedProcessSlot>,
    pending_external_open: Mutex<Option<ExternalOpenRequest>>,
    app_handle: OnceLock<tauri::AppHandle>,
    #[cfg(test)]
    testbench_exit_observer: Mutex<Option<std::sync::mpsc::Sender<TestbenchUnexpectedExit>>>,
    settings_file: PathBuf,
    instance: u64,
    rule_set_identity: Option<RuleSetIdentity>,
    rule_coverage: Vec<RuleCoverage>,
    rule_error: Option<autosar_config_core::LocalizedText>,
    updater_configured: bool,
}

impl AppState {
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn new(settings_file: PathBuf) -> Result<Arc<Self>, autosar_config_core::LocalizedText> {
        Self::with_updater_configured(settings_file, false)
    }

    pub fn with_updater_configured(
        settings_file: PathBuf,
        updater_configured: bool,
    ) -> Result<Arc<Self>, autosar_config_core::LocalizedText> {
        let (settings, bytes, settings_error) = load_settings(&settings_file);
        let resolved_tools = resolve_tools(&settings);
        let target = settings
            .build_target
            .unwrap_or(if cfg!(target_os = "linux") {
                BuildTarget::LinuxX64ControlledV1
            } else {
                BuildTarget::WindowsX64ControlledV1
            });
        let rules = autosar_config_core::rules::rule_set_identity().and_then(|identity| {
            autosar_config_core::rules::coverage().map(|coverage| (identity, coverage))
        });
        let (rule_set_identity, rule_coverage, rule_error) = match rules {
            Ok((identity, coverage)) => (Some(identity), coverage, None),
            Err(error) => (None, Vec::new(), Some(error)),
        };
        Ok(Arc::new(Self {
            session: Mutex::new(Session {
                workspace: None,
                tools: resolved_tools.as_ref().ok().cloned().map(Arc::new),
                target,
                delivery_mode: DeliveryMode::StandaloneVirtualEcu,
                with_app_tests: false,
                last_generation_preview: None,
                settings,
                settings_bytes: bytes,
                settings_error,
                tool_error: resolved_tools.err(),
                revision: 0,
                next_preview_id: 0,
                next_operation: 0,
                active: None,
            }),
            operation: Mutex::new(()),
            testbench: Mutex::new(TestbenchRuntime::default()),
            doctor_owner: Mutex::new(OwnedProcessSlot::default()),
            smoke_owner: Mutex::new(OwnedProcessSlot::default()),
            pending_external_open: Mutex::new(None),
            app_handle: OnceLock::new(),
            #[cfg(test)]
            testbench_exit_observer: Mutex::new(None),
            settings_file,
            instance: autosar_config_core::execution::monotonic_ns()?,
            rule_set_identity,
            rule_coverage,
            rule_error,
            updater_configured,
        }))
    }

    pub(crate) fn fingerprint(&self, session: &Session) -> String {
        format!("{}:{}", self.instance, session.revision)
    }

    fn check(
        &self,
        session: &Session,
        fingerprint: &str,
    ) -> Result<(), autosar_config_core::LocalizedText> {
        if self.fingerprint(session) != fingerprint {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.stale_delivery"
            ));
        }
        Ok(())
    }

    fn capabilities_locked(&self, session: &Session) -> Capabilities {
        self.capabilities_locked_with_coverage(session, false)
    }

    fn capabilities_locked_with_coverage(
        &self,
        session: &Session,
        include_rule_coverage: bool,
    ) -> Capabilities {
        let history = session
            .workspace
            .as_deref()
            .map(Workspace::history_state)
            .unwrap_or_default();
        Capabilities {
            fingerprint: self.fingerprint(session),
            target: session.target,
            targets: BuildTarget::ALL,
            delivery_mode: session.delivery_mode,
            with_app_tests: session.with_app_tests,
            native_execution: session.target.is_native(),
            has_workspace: session.workspace.is_some(),
            can_undo: history.can_undo,
            can_redo: history.can_redo,
            undo_label: history.undo_label,
            redo_label: history.redo_label,
            settings_error: session.settings_error.clone(),
            execution_tools: session.tools.as_deref().cloned(),
            configured_execution_tools: session.settings.execution_tools.clone(),
            tool_error: session.tool_error.clone(),
            environment_overrides: [
                "AUTOSAR_CONFIG_DIR",
                "AUTOSAR_CC",
                "AUTOSAR_OBJDUMP",
                "AUTOSAR_GIT",
                "AUTOSAR_PYTHON",
                "CMAKE",
                "NINJA",
            ]
            .into_iter()
            .filter(|name| std::env::var_os(name).is_some())
            .collect(),
            operation: session.active.as_ref().map(|active| active.view.clone()),
            rule_set_identity: self.rule_set_identity.clone(),
            rule_error: self.rule_error.clone(),
            rule_coverage: if include_rule_coverage {
                self.rule_coverage.clone()
            } else {
                Vec::new()
            },
            definition_fingerprint: session
                .workspace
                .as_deref()
                .and_then(|workspace| workspace.definition_fingerprint().ok()),
            appearance: session.settings.appearance,
            language: session.settings.language,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            update_channel: session
                .settings
                .update_channel
                .unwrap_or_else(UpdateChannel::default_for_current_build),
            updater_configured: self.updater_configured,
            actions: self.action_capabilities(session),
            verification_mode: cfg!(feature = "native-webdriver"),
            auto_reopen_last_project: session.settings.auto_reopen_last_project,
            has_pending_external_open: self.pending_external_open.lock().is_some(),
            dialog_directories: session.settings.dialog_directories.clone(),
            project_paths: session.workspace.as_deref().and_then(|workspace| {
                workspace.project_root().map(|root| {
                    resolve_project_paths(
                        root,
                        workspace.project_delivery_defaults(),
                        session.target,
                        &session.settings.project_preferences,
                    )
                })
            }),
            recent_projects: session
                .settings
                .recent_projects
                .iter()
                .map(to_wire_recent)
                .collect(),
        }
    }

    fn action_capabilities(&self, session: &Session) -> Vec<ActionCapability> {
        let rules_available = self.rule_error.is_none();
        let has_workspace = session.workspace.is_some();
        let executing = session.active.is_some();
        let config_only = session.delivery_mode.is_config_only();
        let execution_available = !config_only
            && session.target.is_native()
            && session.tools.is_some()
            && session.tool_error.is_none();
        let native_unavailable_reason = || {
            if config_only {
                autosar_config_core::product_message!("backend.delivery.config_only_no_host_build")
            } else {
                autosar_config_core::product_message!("backend.workbench.native_unavailable")
            }
        };
        let available =
            |action: &str, ready: bool, reason: &dyn Fn() -> autosar_config_core::LocalizedText| {
                ActionCapability {
                    action: action.into(),
                    available: ready,
                    reason: (!ready).then(reason),
                }
            };
        vec![
            available("open", !executing, &|| {
                autosar_config_core::product_message!("backend.workbench.cancel_first")
            }),
            available("create", rules_available && !executing, &|| {
                autosar_config_core::product_message!(
                    "backend.workbench.rules_or_operation_unavailable"
                )
            }),
            available("source-view", has_workspace, &|| {
                autosar_config_core::product_message!("backend.workbench.source_required")
            }),
            available(
                "validate",
                has_workspace && rules_available && !executing,
                &|| {
                    autosar_config_core::product_message!(
                        "backend.workbench.validation_unavailable"
                    )
                },
            ),
            available(
                "edit",
                has_workspace && rules_available && !executing,
                &|| autosar_config_core::product_message!("backend.workbench.edit_unavailable"),
            ),
            available(
                "save",
                has_workspace && rules_available && !executing,
                &|| autosar_config_core::product_message!("backend.workbench.save_unavailable"),
            ),
            available(
                "generate",
                has_workspace && rules_available && !executing,
                &|| {
                    autosar_config_core::product_message!(
                        "backend.workbench.generation_unavailable"
                    )
                },
            ),
            available(
                "preflight",
                has_workspace && rules_available && execution_available && !executing,
                &native_unavailable_reason,
            ),
            available(
                "build",
                has_workspace && rules_available && execution_available && !executing,
                &native_unavailable_reason,
            ),
            available(
                "run",
                has_workspace && rules_available && execution_available && !executing,
                &native_unavailable_reason,
            ),
        ]
    }

    pub fn definition_cache_root(&self) -> Result<PathBuf, autosar_config_core::LocalizedText> {
        self.settings_file
            .parent()
            .map(|path| path.join("definition-catalogs"))
            .ok_or_else(|| {
                autosar_config_core::product_message!("backend.workbench.settings_parent_missing")
            })
    }

    pub fn record_generation_preview(
        &self,
        session: &mut Session,
        preview: &autosar_config_core::GenerationPreview,
    ) {
        let readable_paths = preview
            .files
            .iter()
            .filter(|file| file.status == "removed" || file.status == "preserved")
            .map(|file| file.path.clone())
            .collect();
        let normalized_dir = autosar_config_core::generator::normalize_output_path(Path::new(
            &preview.output_directory,
        ))
        .unwrap_or_else(|_| PathBuf::from(&preview.output_directory));
        let issuing_fingerprint = self.fingerprint(session);
        session.next_preview_id = session.next_preview_id.wrapping_add(1);
        let preview_id = session.next_preview_id;
        session.last_generation_preview = Some(VerifiedGenerationPreview {
            preview_id,
            issuing_fingerprint,
            output_directory: normalized_dir,
            readable_paths,
        });
    }

    pub fn clear_generation_preview(&self, session: &mut Session) {
        session.last_generation_preview = None;
    }

    /// Read-only preview file inspection checked against workspace fingerprint
    /// and preview identity (`issuing_fingerprint` + monotonic `preview_id`) at
    /// BOTH acquisition and completion, without reserving `session.active`.
    pub fn read_verified_preview_file<T>(
        &self,
        fingerprint: &str,
        action: impl FnOnce(&VerifiedGenerationPreview) -> Result<T, autosar_config_core::LocalizedText>,
    ) -> Result<Reply<T>, autosar_config_core::LocalizedText> {
        let cached = {
            let session = self.session.lock();
            self.check(&session, fingerprint)?;
            if session.workspace.is_none() {
                return Err(autosar_config_core::product_message!(
                    "backend.workbench.workspace_required"
                ));
            }
            let Some(preview) = session
                .last_generation_preview
                .as_ref()
                .filter(|entry| entry.issuing_fingerprint == fingerprint)
            else {
                return Err(autosar_config_core::product_message!(
                    "backend.generation.preview_stale"
                ));
            };
            preview.clone()
        };
        let value = action(&cached)?;
        let session = self.session.lock();
        self.check(&session, fingerprint)?;
        let still_current = session.last_generation_preview.as_ref().is_some_and(|cur| {
            cur.preview_id == cached.preview_id && cur.issuing_fingerprint == fingerprint
        });
        if !still_current {
            return Err(autosar_config_core::product_message!(
                "backend.generation.preview_stale"
            ));
        }
        Ok(Reply {
            value,
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    /// Captures a checked read-only delivery snapshot without acquiring native
    /// execution tools or reserving the exclusive `active_operation` slot.
    pub fn read_delivery_snapshot(
        &self,
        fingerprint: &str,
    ) -> Result<Snapshot, autosar_config_core::LocalizedText> {
        let session = self.session.lock();
        self.check(&session, fingerprint)?;
        if session.workspace.is_none() {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.workspace_required"
            ));
        }
        Ok(Snapshot {
            workspace: session.workspace.clone(),
            tools: session.tools.clone(),
            target: session.target,
            delivery_mode: session.delivery_mode,
            with_app_tests: session.with_app_tests,
            fingerprint: self.fingerprint(&session),
        })
    }

    pub fn reply_read_only<T>(
        &self,
        fingerprint: &str,
        value: T,
    ) -> Result<Reply<T>, autosar_config_core::LocalizedText> {
        let session = self.session.lock();
        self.check(&session, fingerprint)?;
        Ok(Reply {
            value,
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn read_workspace<T>(
        &self,
        fingerprint: &str,
        action: impl FnOnce(&Workspace) -> Result<T, autosar_config_core::LocalizedText>,
    ) -> Result<Reply<T>, autosar_config_core::LocalizedText> {
        self.read_workspace_result(fingerprint, |error| error, action)
    }

    pub fn read_workspace_result<T, E>(
        &self,
        fingerprint: &str,
        map_context: impl Fn(autosar_config_core::LocalizedText) -> E,
        action: impl FnOnce(&Workspace) -> Result<T, E>,
    ) -> Result<Reply<T>, E> {
        let workspace = {
            let session = self.session.lock();
            self.check(&session, fingerprint).map_err(&map_context)?;
            session.workspace.clone().ok_or_else(|| {
                map_context(autosar_config_core::product_message!(
                    "backend.workbench.workspace_required"
                ))
            })?
        };
        let value = action(&workspace)?;
        let session = self.session.lock();
        self.check(&session, fingerprint).map_err(&map_context)?;
        Ok(Reply {
            value,
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn read_workspace_with_dialog_dir<T>(
        &self,
        fingerprint: &str,
        kind: DialogDirectoryKind,
        path: Option<&Path>,
        action: impl FnOnce(&Workspace) -> Result<T, autosar_config_core::LocalizedText>,
    ) -> Result<Reply<T>, autosar_config_core::LocalizedText> {
        let workspace = {
            let session = self.session.lock();
            self.check(&session, fingerprint)?;
            session
                .workspace
                .clone()
                .ok_or(autosar_config_core::product_message!(
                    "backend.workbench.workspace_required"
                ))?
        };
        let value = action(&workspace)?;
        if let Some(dialog_path) = path {
            let _gate = self.operation.lock();
            let mut session = self.session.lock();
            self.check(&session, fingerprint)?;
            self.record_dialog_directory_locked(&mut session, kind, dialog_path);
            return Ok(Reply {
                value,
                capabilities: self.capabilities_locked(&session),
                input_fingerprint: fingerprint.into(),
            });
        }
        let session = self.session.lock();
        self.check(&session, fingerprint)?;
        Ok(Reply {
            value,
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn read_workspace_with_target<T>(
        &self,
        fingerprint: &str,
        action: impl FnOnce(&Workspace, BuildTarget) -> Result<T, autosar_config_core::LocalizedText>,
    ) -> Result<Reply<T>, autosar_config_core::LocalizedText> {
        let (workspace, target) = {
            let session = self.session.lock();
            self.check(&session, fingerprint)?;
            let ws = session
                .workspace
                .clone()
                .ok_or(autosar_config_core::product_message!(
                    "backend.workbench.workspace_required"
                ))?;
            (ws, session.target)
        };
        let value = action(&workspace, target)?;
        let session = self.session.lock();
        self.check(&session, fingerprint)?;
        Ok(Reply {
            value,
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub(crate) fn attach_app_handle(&self, handle: tauri::AppHandle) {
        let _ = self.app_handle.set(handle);
    }

    #[cfg(test)]
    pub(crate) fn set_testbench_exit_observer(
        &self,
        observer: Option<std::sync::mpsc::Sender<TestbenchUnexpectedExit>>,
    ) {
        *self.testbench_exit_observer.lock() = observer;
    }

    pub(crate) fn emit_testbench_unexpected_exit(&self, payload: &TestbenchUnexpectedExit) {
        if let Some(app) = self.app_handle.get() {
            let _ = app.emit(TESTBENCH_SESSION_EXITED_EVENT, payload);
        }
        #[cfg(test)]
        if let Some(tx) = self.testbench_exit_observer.lock().as_ref() {
            let _ = tx.send(payload.clone());
        }
    }

    pub(crate) fn testbench_lock(&self) -> MutexGuard<'_, TestbenchRuntime> {
        self.testbench.lock()
    }

    pub(crate) fn stop_testbench_session(&self) {
        self.testbench.lock().stop_session();
    }

    pub(crate) fn clear_testbench(&self) {
        self.testbench.lock().clear();
    }

    pub(crate) fn cancel_doctor_processes(&self) {
        OwnedProcessSlot::cancel_all(&self.doctor_owner);
        OwnedProcessSlot::cancel_all(&self.smoke_owner);
    }

    pub fn run_toolchain_doctor(
        &self,
        overrides: Option<ToolPathOverrides>,
    ) -> Result<ToolchainDoctorReport, autosar_config_core::LocalizedText> {
        let using_draft_overrides = overrides.is_some();
        let generation = OwnedProcessSlot::reserve(&self.doctor_owner);
        let (target, effective_overrides) = {
            let mut session = self.session.lock();
            if !using_draft_overrides && session.active.is_none() {
                match resolve_tools(&session.settings) {
                    Ok(resolved) => {
                        session.tools = Some(Arc::new(resolved));
                        session.tool_error = None;
                    }
                    Err(error) => {
                        session.tools = None;
                        session.tool_error = Some(error);
                    }
                }
            }
            let effective = overrides.or_else(|| {
                session
                    .settings
                    .execution_tools
                    .as_ref()
                    .map(ToolPathOverrides::from)
            });
            (session.target, effective)
        };

        let discovered = discover_toolchain(effective_overrides.as_ref());
        let report = match create_doctor_process_owner(&discovered) {
            Ok(created) => {
                let owner = Arc::new(created);
                if !OwnedProcessSlot::register(&self.doctor_owner, generation, owner.clone()) {
                    return Err(autosar_config_core::product_message!(
                        "backend.workbench.operation_cancelled"
                    ));
                }
                let report = run_toolchain_doctor_with_supervisor(
                    target,
                    &discovered,
                    using_draft_overrides,
                    DoctorSupervisor::Ready(owner.as_ref()),
                );
                OwnedProcessSlot::clear(&self.doctor_owner, generation);
                report
            }
            Err(error) => {
                if !OwnedProcessSlot::is_current(&self.doctor_owner, generation) {
                    return Err(autosar_config_core::product_message!(
                        "backend.workbench.operation_cancelled"
                    ));
                }
                let detail = format_supervisor_startup_error(&discovered, &error);
                run_toolchain_doctor_with_supervisor(
                    target,
                    &discovered,
                    using_draft_overrides,
                    DoctorSupervisor::Failed(&detail),
                )
            }
        };
        Ok(report)
    }

    pub fn run_toolchain_smoke(
        &self,
        overrides: Option<ToolPathOverrides>,
    ) -> Result<ToolchainSmokeReport, autosar_config_core::LocalizedText> {
        let started = Instant::now();
        let generation = OwnedProcessSlot::reserve(&self.smoke_owner);
        let effective_overrides = {
            let session = self.session.lock();
            overrides.or_else(|| {
                session
                    .settings
                    .execution_tools
                    .as_ref()
                    .map(ToolPathOverrides::from)
            })
        };

        let discovered = discover_toolchain(effective_overrides.as_ref());
        let report = match create_doctor_process_owner(&discovered) {
            Ok(created) => {
                let owner = Arc::new(created);
                if !OwnedProcessSlot::register(&self.smoke_owner, generation, owner.clone()) {
                    return Err(autosar_config_core::product_message!(
                        "backend.workbench.operation_cancelled"
                    ));
                }
                let report = run_toolchain_smoke_with_supervisor(
                    &discovered,
                    DoctorSupervisor::Ready(owner.as_ref()),
                    started,
                );
                OwnedProcessSlot::clear(&self.smoke_owner, generation);
                report
            }
            Err(error) => {
                if !OwnedProcessSlot::is_current(&self.smoke_owner, generation) {
                    return Err(autosar_config_core::product_message!(
                        "backend.workbench.operation_cancelled"
                    ));
                }
                let detail = format_supervisor_startup_error(&discovered, &error);
                run_toolchain_smoke_with_supervisor(
                    &discovered,
                    DoctorSupervisor::Failed(&detail),
                    started,
                )
            }
        };
        Ok(report)
    }

    pub(crate) fn set_testbench_artifact(&self, artifact: TestbenchArtifact) {
        let mut runtime = self.testbench.lock();
        runtime.stop_session();
        runtime.clear_nv_store();
        runtime.artifact = Some(artifact);
        runtime.last_stopped = None;
    }

    fn configure_presentation(
        &self,
        fingerprint: &str,
        update: impl FnOnce(&mut Settings),
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        let mut settings = session.settings.clone();
        update(&mut settings);
        let bytes = persist_settings(
            &self.settings_file,
            &mut settings,
            session.settings_bytes.as_deref(),
            session.revision,
        )?;
        // Presentation commits retain the project revision and active operation.
        session.settings = settings;
        session.settings_bytes = Some(bytes);
        session.settings_error = None;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn configure_appearance(
        &self,
        fingerprint: &str,
        appearance: Appearance,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        self.configure_presentation(fingerprint, |settings| settings.appearance = appearance)
    }

    pub fn configure_language(
        &self,
        fingerprint: &str,
        language: Language,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        self.configure_presentation(fingerprint, |settings| settings.language = language)
    }

    pub fn update_channel(&self) -> Result<UpdateChannel, autosar_config_core::LocalizedText> {
        let session = self.session.lock();
        Ok(session
            .settings
            .update_channel
            .unwrap_or_else(UpdateChannel::default_for_current_build))
    }

    pub fn configure_update_channel(
        &self,
        fingerprint: &str,
        channel: UpdateChannel,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        self.configure_presentation(fingerprint, |settings| {
            settings.update_channel = Some(channel)
        })
    }

    pub fn configure_auto_reopen_last_project(
        &self,
        fingerprint: &str,
        enabled: bool,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        self.configure_presentation(fingerprint, |settings| {
            settings.auto_reopen_last_project = enabled
        })
    }

    pub fn remove_recent_project(
        &self,
        fingerprint: &str,
        kind: RecentProjectKind,
        path: String,
        paths: Vec<String>,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        self.configure_presentation(fingerprint, move |settings| {
            let _ = remove_recent(&mut settings.recent_projects, kind, &path, &paths);
        })
    }

    pub fn prune_missing_recent_projects(
        &self,
        fingerprint: &str,
    ) -> Result<Reply<u32>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        let mut settings = session.settings.clone();
        let removed = prune_missing_recent(&mut settings.recent_projects);
        if removed > 0 {
            let bytes = persist_settings(
                &self.settings_file,
                &mut settings,
                session.settings_bytes.as_deref(),
                session.revision,
            )?;
            session.settings = settings;
            session.settings_bytes = Some(bytes);
            session.settings_error = None;
        }
        Ok(Reply {
            value: u32::try_from(removed).unwrap_or(u32::MAX),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn update_project_preferences(
        &self,
        fingerprint: &str,
        patch: ProjectPreferencePatch,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        let Some((root, delivery, target)) = session.workspace.as_deref().and_then(|ws| {
            ws.project_root().map(|root| {
                (
                    root.to_path_buf(),
                    ws.project_delivery_defaults().cloned(),
                    session.target,
                )
            })
        }) else {
            return Ok(Reply {
                value: (),
                capabilities: self.capabilities_locked(&session),
                input_fingerprint: fingerprint.into(),
            });
        };
        let (default_output, default_build, default_dbc) =
            default_project_paths(&root, delivery.as_ref(), target);
        let key = canonical_project_key(&root);
        let mut settings = session.settings.clone();
        upsert_project_preference(&mut settings.project_preferences, key, |entry| {
            if let Some(output) = patch.ecu_output_directory.as_deref() {
                entry.ecu_output_directory = normalize_directory_override(output, &default_output);
            }
            if let Some(build) = patch.build_directory.as_deref() {
                entry.build_directory = normalize_directory_override(build, &default_build);
            }
            if let Some(dbc) = patch.dbc_export_directory.as_deref() {
                entry.dbc_export_directory = normalize_directory_override(dbc, &default_dbc);
            }
            if let Some(sdk) = patch.external_sdk_directory.as_deref() {
                let trimmed = sdk.trim();
                entry.external_sdk_directory = if trimmed.is_empty() {
                    None
                } else {
                    Some(display_path_string(Path::new(trimmed)))
                };
            }
        });
        let bytes = persist_settings(
            &self.settings_file,
            &mut settings,
            session.settings_bytes.as_deref(),
            session.revision,
        )?;
        session.settings = settings;
        session.settings_bytes = Some(bytes);
        session.settings_error = None;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn reset_project_preferences(
        &self,
        fingerprint: &str,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        let Some(root) = session
            .workspace
            .as_deref()
            .and_then(Workspace::project_root)
            .map(Path::to_path_buf)
        else {
            return Ok(Reply {
                value: (),
                capabilities: self.capabilities_locked(&session),
                input_fingerprint: fingerprint.into(),
            });
        };
        let key = canonical_project_key(&root);
        let default_mode = session.workspace.as_deref().map_or(
            DeliveryMode::StandaloneVirtualEcu,
            Workspace::default_delivery_mode,
        );
        let default_with_app_tests = session
            .workspace
            .as_deref()
            .is_some_and(Workspace::default_with_app_tests);
        let mut settings = session.settings.clone();
        upsert_project_preference(&mut settings.project_preferences, key, |entry| {
            entry.ecu_output_directory = None;
            entry.build_directory = None;
            entry.dbc_export_directory = None;
            entry.external_sdk_directory = None;
            entry.delivery_mode = None;
            entry.with_app_tests = None;
        });
        let bytes = persist_settings(
            &self.settings_file,
            &mut settings,
            session.settings_bytes.as_deref(),
            session.revision,
        )?;
        if session.delivery_mode != default_mode || session.with_app_tests != default_with_app_tests
        {
            session.invalidate()?;
            session.delivery_mode = default_mode;
            session.with_app_tests = default_with_app_tests;
        }
        session.settings = settings;
        session.settings_bytes = Some(bytes);
        session.settings_error = None;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub(crate) fn set_pending_external_open(&self, request: ExternalOpenRequest) {
        *self.pending_external_open.lock() = Some(request);
    }

    pub(crate) fn take_pending_external_open(&self) -> Option<ExternalOpenRequest> {
        self.pending_external_open.lock().take()
    }

    pub fn capabilities(&self) -> Result<Capabilities, autosar_config_core::LocalizedText> {
        let session = self.session.lock();
        Ok(self.capabilities_locked_with_coverage(&session, true))
    }

    #[cfg(feature = "native-webdriver")]
    pub fn verification_metrics(
        &self,
        fingerprint: &str,
    ) -> Result<Reply<autosar_config_core::verification::Metrics>, autosar_config_core::LocalizedText>
    {
        let session = self.session.lock();
        self.check(&session, fingerprint)?;
        Ok(Reply {
            value: autosar_config_core::verification::metrics(),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn view(
        &self,
    ) -> Result<Reply<autosar_config_core::WorkspaceView>, autosar_config_core::LocalizedText> {
        let session = self.session.lock();
        let value = session
            .workspace
            .as_deref()
            .ok_or(autosar_config_core::product_message!(
                "backend.workbench.workspace_required"
            ))?
            .view();
        Ok(Reply {
            value,
            input_fingerprint: self.fingerprint(&session),
            capabilities: self.capabilities_locked(&session),
        })
    }

    fn step_history(
        self: &Arc<Self>,
        fingerprint: &str,
        stage: autosar_config_core::LocalizedText,
        step: impl FnOnce(
            &mut Workspace,
        ) -> Result<
            autosar_config_core::LocalizedText,
            autosar_config_core::LocalizedText,
        >,
    ) -> Result<Reply<HistoryOutcome>, autosar_config_core::LocalizedText> {
        let operation = self.begin(fingerprint, stage, OperationKind::Edit)?;
        let mut workspace = operation.snapshot.workspace()?.clone();
        let label = step(&mut workspace)?;
        operation.commit(move |session| {
            session.invalidate()?;
            let next_fingerprint = self.fingerprint(session);
            let projection = workspace.project_projection(&next_fingerprint)?;
            let view = workspace.view();
            session.workspace = Some(Arc::new(workspace));
            Ok(HistoryOutcome {
                workspace: view,
                projection,
                label,
            })
        })
    }

    pub fn undo_workspace(
        self: &Arc<Self>,
        fingerprint: &str,
    ) -> Result<Reply<HistoryOutcome>, autosar_config_core::LocalizedText> {
        self.step_history(
            fingerprint,
            autosar_config_core::product_message!("backend.operation.undo"),
            Workspace::undo,
        )
    }

    pub fn redo_workspace(
        self: &Arc<Self>,
        fingerprint: &str,
    ) -> Result<Reply<HistoryOutcome>, autosar_config_core::LocalizedText> {
        self.step_history(
            fingerprint,
            autosar_config_core::product_message!("backend.operation.redo"),
            Workspace::redo,
        )
    }

    pub fn begin(
        self: &Arc<Self>,
        fingerprint: &str,
        stage: autosar_config_core::LocalizedText,
        kind: OperationKind,
    ) -> Result<Operation, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        if session.active.is_some() && !matches!(kind, OperationKind::Edit | OperationKind::Open) {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.operation_active"
            ));
        }
        let previous = if session.active.is_some() {
            session.invalidate()?;
            session.active.take().and_then(|active| active.owner)
        } else {
            None
        };
        drop(session);
        if let Some(owner) = previous {
            owner.cancel()?;
        }
        if matches!(kind, OperationKind::Open) {
            self.clear_testbench();
        }
        let mut session = self.session.lock();
        if !matches!(kind, OperationKind::Open) && session.workspace.is_none() {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.workspace_required"
            ));
        }
        if matches!(kind, OperationKind::Edit | OperationKind::Native)
            && let Some(error) = &self.rule_error
        {
            return Err(autosar_config_core::LocalizedText::messages([
                autosar_config_core::product_message!(
                    "backend.workbench.builtin_rules_unavailable"
                ),
                error.clone(),
            ]));
        }
        let snapshot = Snapshot {
            workspace: session.workspace.clone(),
            tools: session.tools.clone(),
            target: session.target,
            delivery_mode: session.delivery_mode,
            with_app_tests: session.with_app_tests,
            fingerprint: self.fingerprint(&session),
        };
        if matches!(kind, OperationKind::Native) && !snapshot.target.is_native() {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.target_not_native"
            ));
        }
        session.next_operation =
            session
                .next_operation
                .checked_add(1)
                .ok_or(autosar_config_core::product_message!(
                    "backend.workbench.operation_id_exhausted"
                ))?;
        let id = session.next_operation;
        drop(session);
        let owner = if matches!(kind, OperationKind::Native) {
            let settings = snapshot
                .tools
                .as_ref()
                .ok_or(autosar_config_core::product_message!(
                    "backend.workbench.native_tools_required"
                ))?;
            Some(Arc::new(ProcessOwner::with_python(&settings.python)?))
        } else {
            None
        };
        self.session.lock().active = Some(ActiveOperation {
            view: OperationView { id, stage },
            owner: owner.clone(),
        });
        Ok(Operation {
            state: Arc::clone(self),
            id,
            input_fingerprint: fingerprint.into(),
            snapshot,
            owner,
        })
    }

    fn finish(&self, id: u64) {
        let mut session = self.session.lock();
        if session
            .active
            .as_ref()
            .is_some_and(|active| active.view.id == id)
        {
            session.active = None;
        }
    }

    fn detach(
        &self,
        session: &mut Session,
    ) -> Result<Option<Arc<ProcessOwner>>, autosar_config_core::LocalizedText> {
        session.invalidate()?;
        Ok(session.active.take().and_then(|active| active.owner))
    }

    pub fn cancel(
        &self,
        fingerprint: &str,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        let owner = self.detach(&mut session)?;
        drop(session);
        if let Some(owner) = owner {
            owner.cancel()?;
        }
        let session = self.session.lock();
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    fn save_local_settings_best_effort(&self, session: &mut Session, mut settings: Settings) {
        if session.settings_error.is_none()
            && let Ok(bytes) = persist_settings(
                &self.settings_file,
                &mut settings,
                session.settings_bytes.as_deref(),
                session.revision,
            )
        {
            session.settings_bytes = Some(bytes);
        }
        session.settings = settings;
    }

    pub(crate) fn record_recent_locked(&self, session: &mut Session, entry: StoredRecentProject) {
        if crate::project::is_demo_path(Path::new(&entry.path))
            || entry
                .paths
                .iter()
                .any(|path| crate::project::is_demo_path(Path::new(path)))
        {
            return;
        }
        let mut settings = session.settings.clone();
        push_recent(&mut settings.recent_projects, entry);
        self.save_local_settings_best_effort(session, settings);
    }

    pub(crate) fn record_dialog_directory_locked(
        &self,
        session: &mut Session,
        kind: DialogDirectoryKind,
        path: &Path,
    ) {
        let mut settings = session.settings.clone();
        set_dialog_directory(&mut settings.dialog_directories, kind, path);
        self.save_local_settings_best_effort(session, settings);
    }

    pub(crate) fn record_project_paths_locked(
        &self,
        session: &mut Session,
        patch: ProjectPreferencePatch,
        target: Option<BuildTarget>,
    ) {
        let Some((root, delivery, active_target)) = session.workspace.as_deref().and_then(|ws| {
            ws.project_root().map(|root| {
                (
                    root.to_path_buf(),
                    ws.project_delivery_defaults().cloned(),
                    session.target,
                )
            })
        }) else {
            return;
        };
        let effective_target = target.unwrap_or(active_target);
        let (default_output, default_build, default_dbc) =
            default_project_paths(&root, delivery.as_ref(), effective_target);
        let key = canonical_project_key(&root);
        let mut settings = session.settings.clone();
        upsert_project_preference(&mut settings.project_preferences, key, |entry| {
            if let Some(output) = patch.ecu_output_directory.as_deref() {
                entry.ecu_output_directory = normalize_directory_override(output, &default_output);
            }
            if let Some(build) = patch.build_directory.as_deref() {
                entry.build_directory = normalize_directory_override(build, &default_build);
            }
            if let Some(dbc) = patch.dbc_export_directory.as_deref() {
                entry.dbc_export_directory = normalize_directory_override(dbc, &default_dbc);
            }
            if let Some(sdk) = patch.external_sdk_directory.as_deref() {
                let trimmed = sdk.trim();
                entry.external_sdk_directory = if trimmed.is_empty() {
                    None
                } else {
                    Some(display_path_string(Path::new(trimmed)))
                };
            }
            if let Some(target) = target {
                entry.last_build_target = Some(target);
            }
        });
        self.save_local_settings_best_effort(session, settings);
    }

    pub(crate) fn restore_project_target_locked(&self, session: &mut Session, root: &Path) {
        let key = canonical_project_key(root);
        if let Some(saved_target) = session
            .settings
            .project_preferences
            .iter()
            .find(|entry| entry.project_key == key)
            .and_then(|entry| entry.last_build_target)
        {
            session.target = saved_target;
        }
    }

    pub(crate) fn restore_project_delivery_mode_locked(
        &self,
        session: &mut Session,
        workspace: &Workspace,
    ) {
        let saved = workspace.project_root().and_then(|root| {
            let key = canonical_project_key(root);
            session
                .settings
                .project_preferences
                .iter()
                .find(|entry| entry.project_key == key)
                .map(|entry| (entry.delivery_mode, entry.with_app_tests))
        });
        session.delivery_mode = saved
            .and_then(|(mode, _)| mode)
            .unwrap_or_else(|| workspace.default_delivery_mode());
        session.with_app_tests = saved
            .and_then(|(_, app_tests)| app_tests)
            .unwrap_or_else(|| workspace.default_with_app_tests());
    }

    pub(crate) fn finalize_manifest_workspace_locked(
        &self,
        session: &mut Session,
        workspace: Workspace,
        project_dir: &Path,
    ) -> autosar_config_core::WorkspaceView {
        let view = workspace.view();
        let manifest = workspace
            .project_manifest_path()
            .map(display_path_string)
            .unwrap_or_else(|| {
                display_path_string(&project_dir.join(
                    autosar_config_core::arxml::autra_manifest_file_name(&view.name),
                ))
            });
        self.restore_project_delivery_mode_locked(session, &workspace);
        session.workspace = Some(Arc::new(workspace));
        self.record_dialog_directory_locked(
            session,
            DialogDirectoryKind::Project,
            project_dir.parent().unwrap_or(project_dir),
        );
        self.record_recent_locked(
            session,
            StoredRecentProject {
                name: view.name.clone(),
                path: manifest,
                kind: RecentProjectKind::Manifest,
                paths: Vec::new(),
            },
        );
        view
    }

    pub fn close(
        &self,
        fingerprint: &str,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        let owner = self.detach(&mut session)?;
        drop(session);
        if let Some(owner) = owner {
            owner.cancel()?;
        }
        self.clear_testbench();
        let mut session = self.session.lock();
        session.workspace = None;
        session.delivery_mode = DeliveryMode::StandaloneVirtualEcu;
        session.with_app_tests = false;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn configure_tools(
        &self,
        fingerprint: &str,
        mut value: ExecutionSettings,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        value.cmake = value.cmake.filter(|path| !path.as_os_str().is_empty());
        value.ninja = value.ninja.filter(|path| !path.as_os_str().is_empty());
        for path in [
            Some(&value.compiler),
            Some(&value.objdump),
            Some(&value.git),
            Some(&value.python),
            value.cmake.as_ref(),
            value.ninja.as_ref(),
        ]
        .into_iter()
        .flatten()
        {
            if !path.as_os_str().is_empty() && (!path.is_absolute() || !path.is_file()) {
                return Err(
                    autosar_config_core::product_message!("backend.workbench.configured_tool_path_invalid", "path" => path.display()),
                );
            }
        }
        let reply = self.configure(fingerprint, move |settings| {
            settings.execution_tools = Some(value)
        })?;
        OwnedProcessSlot::cancel_all(&self.smoke_owner);
        Ok(reply)
    }

    fn configure(
        &self,
        fingerprint: &str,
        update: impl FnOnce(&mut Settings),
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let mut settings = {
            let session = self.session.lock();
            self.check(&session, fingerprint)?;
            if let Some(error) = &session.settings_error {
                return Err(error.clone());
            }
            session.settings.clone()
        };
        update(&mut settings);
        let resolved_tools = Arc::new(resolve_tools(&settings)?);
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        let owner = self.detach(&mut session)?;
        drop(session);
        if let Some(owner) = owner {
            owner.cancel()?;
        }
        let mut session = self.session.lock();
        // Presentation saves do not advance the engineering fingerprint during validation.
        settings.language = session.settings.language;
        settings.appearance = session.settings.appearance;
        settings.update_channel = session.settings.update_channel;
        settings.auto_reopen_last_project = session.settings.auto_reopen_last_project;
        settings.recent_projects = session.settings.recent_projects.clone();
        settings.project_preferences = session.settings.project_preferences.clone();
        settings.dialog_directories = session.settings.dialog_directories.clone();
        let bytes = persist_settings(
            &self.settings_file,
            &mut settings,
            session.settings_bytes.as_deref(),
            session.revision,
        )?;
        session.tools = Some(resolved_tools);
        session.tool_error = None;
        session.settings = settings;
        session.settings_bytes = Some(bytes);
        session.settings_error = None;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn select_target(
        &self,
        fingerprint: &str,
        target: BuildTarget,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        if session.target == target {
            return Ok(Reply {
                value: (),
                capabilities: self.capabilities_locked(&session),
                input_fingerprint: fingerprint.into(),
            });
        }
        let owner = self.detach(&mut session)?;
        drop(session);
        if let Some(owner) = owner {
            owner.cancel()?;
        }
        self.stop_testbench_session();
        let mut session = self.session.lock();
        let mut settings = session.settings.clone();
        settings.build_target = Some(target);
        if let Some(root) = session
            .workspace
            .as_deref()
            .and_then(Workspace::project_root)
        {
            let key = canonical_project_key(root);
            upsert_project_preference(&mut settings.project_preferences, key, |entry| {
                entry.last_build_target = Some(target);
            });
        }
        let bytes = persist_settings(
            &self.settings_file,
            &mut settings,
            session.settings_bytes.as_deref(),
            session.revision,
        )?;
        session.settings = settings;
        session.settings_bytes = Some(bytes);
        session.target = target;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn select_delivery_mode(
        &self,
        fingerprint: &str,
        mode: DeliveryMode,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        if session.delivery_mode == mode {
            return Ok(Reply {
                value: (),
                capabilities: self.capabilities_locked(&session),
                input_fingerprint: fingerprint.into(),
            });
        }
        let owner = self.detach(&mut session)?;
        drop(session);
        if let Some(owner) = owner {
            owner.cancel()?;
        }
        if mode.is_config_only() {
            self.stop_testbench_session();
        }
        let mut session = self.session.lock();
        if let Some((root, default_mode)) = session.workspace.as_deref().and_then(|ws| {
            ws.project_root()
                .map(|root| (root.to_path_buf(), ws.default_delivery_mode()))
        }) {
            let mut settings = session.settings.clone();
            let key = canonical_project_key(&root);
            upsert_project_preference(&mut settings.project_preferences, key, |entry| {
                entry.delivery_mode = (mode != default_mode).then_some(mode);
            });
            let bytes = persist_settings(
                &self.settings_file,
                &mut settings,
                session.settings_bytes.as_deref(),
                session.revision,
            )?;
            session.settings = settings;
            session.settings_bytes = Some(bytes);
        }
        session.delivery_mode = mode;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn select_with_app_tests(
        &self,
        fingerprint: &str,
        enabled: bool,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock();
        let mut session = self.session.lock();
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        if enabled && session.delivery_mode.is_config_only() {
            return Err(autosar_config_core::product_message!(
                "backend.delivery.config_only_app_tests_conflict"
            ));
        }
        if session.with_app_tests == enabled {
            return Ok(Reply {
                value: (),
                capabilities: self.capabilities_locked(&session),
                input_fingerprint: fingerprint.into(),
            });
        }
        let owner = self.detach(&mut session)?;
        drop(session);
        if let Some(owner) = owner {
            owner.cancel()?;
        }
        let mut session = self.session.lock();
        if let Some((root, default_enabled)) = session.workspace.as_deref().and_then(|ws| {
            ws.project_root()
                .map(|root| (root.to_path_buf(), ws.default_with_app_tests()))
        }) {
            let mut settings = session.settings.clone();
            let key = canonical_project_key(&root);
            upsert_project_preference(&mut settings.project_preferences, key, |entry| {
                entry.with_app_tests = (enabled != default_enabled).then_some(enabled);
            });
            let bytes = persist_settings(
                &self.settings_file,
                &mut settings,
                session.settings_bytes.as_deref(),
                session.revision,
            )?;
            session.settings = settings;
            session.settings_bytes = Some(bytes);
        }
        session.with_app_tests = enabled;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }
}

#[cfg(test)]
mod language_tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "autosar-language-{}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT.fetch_add(1, Ordering::Relaxed),
            ));
            fs::create_dir(&path).unwrap();
            // Resolve symlinks and Windows 8.3 short paths (e.g. RUNNER~1 -> runneradmin)
            // while stripping the verbatim `\\?\` prefix so fixture paths match display paths.
            let path = PathBuf::from(display_path_string(&fs::canonicalize(&path).unwrap()));
            Self(path)
        }
        fn settings(&self) -> PathBuf {
            self.0.join("settings.json")
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn standard_project_scaffold_is_opt_in() {
        let fixture = Fixture::new();
        for (name, flag) in [
            ("Legacy", None),
            ("Empty", Some(false)),
            ("Ready", Some(true)),
        ] {
            let dir = fixture.0.join(name);
            let workspace = Workspace::create(&dir, name).unwrap();
            let workspace = crate::project::initialize_new_project(workspace, flag).unwrap();
            assert_eq!(workspace.view().application_initialized, flag == Some(true));
            assert_eq!(dir.join("application").is_dir(), flag == Some(true));
        }
    }

    #[test]
    fn demo_opens_initialized_without_recording_a_recent_project() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let reply =
            crate::project::run_open_demo(&state, &state.capabilities().unwrap().fingerprint)
                .unwrap();
        assert!(reply.value.application_initialized);
        assert!(!reply.value.dirty);
        assert!(reply.capabilities.recent_projects.is_empty());
        let workspace = state.session.lock().workspace.clone().unwrap();
        let root = workspace.project_root().unwrap();
        assert!(crate::project::is_demo_path(root));
        let snapshot = workspace.generation_snapshot().unwrap();
        assert!(!snapshot.manifest.application_inputs.is_empty());
        for member in &snapshot.manifest.application_inputs {
            assert!(member.path.starts_with("application/"));
            assert!(root.join(&member.path).is_file());
        }
        assert!(workspace.saved_integration_plan().is_ok());
        let xml = fs::read_to_string(root.join("ecuc.arxml")).unwrap();
        assert!(xml.contains("STANDARD_FD_CAN"));
        assert!(xml.contains("DemDtcValue"));
        assert!(xml.contains("DcmDspDidIdentifier"));
        state.record_recent_locked(
            &mut state.session.lock(),
            StoredRecentProject {
                name: reply.value.name,
                kind: RecentProjectKind::Manifest,
                path: display_path_string(workspace.project_manifest_path().unwrap()),
                paths: vec![],
            },
        );
        state.close(&reply.capabilities.fingerprint).unwrap();
        assert!(
            AppState::new(fixture.settings())
                .unwrap()
                .capabilities()
                .unwrap()
                .recent_projects
                .is_empty()
        );
        fs::remove_dir_all(root).unwrap();
    }

    fn generated_ecu(fixture: &Fixture) -> (Operation, PathBuf) {
        let state = AppState::new(fixture.settings()).unwrap();
        let creation = Workspace::preview_project_creation(
            &fixture.0.join("Project"),
            "Project",
            "standard-ecu",
        )
        .unwrap();
        let mut workspace = Workspace::create_project_previewed(&creation).unwrap();
        let initialization = workspace.preview_application_initialization().unwrap();
        workspace
            .initialize_application_previewed(&initialization)
            .unwrap();
        state.session.lock().workspace = Some(Arc::new(workspace));
        let operation = state
            .begin(
                &state.capabilities().unwrap().fingerprint,
                autosar_config_core::product_message!("backend.operation.validate"),
                OperationKind::Read,
            )
            .unwrap();
        let plan = crate::delivery::ecu_plan(&operation).unwrap();
        let output = fixture.0.join("Delivery");
        crate::delivery::prepare_ecu_for_operation(&operation, &plan, false)
            .unwrap()
            .generate(&output)
            .unwrap();
        (operation, output)
    }

    #[test]
    fn current_ecu_accepts_generated_v4_and_rejects_v3_before_plan_comparison() {
        use autosar_config_core::integration::INTEGRATION_PATH;

        let fixture = Fixture::new();
        let (operation, output) = generated_ecu(&fixture);
        assert!(crate::delivery::current_ecu(&operation, &output).is_ok());

        let metadata_path = output.join(INTEGRATION_PATH);
        let mut metadata: serde_json::Value =
            serde_json::from_slice(&fs::read(&metadata_path).unwrap()).unwrap();
        assert_eq!(metadata["format"], "autosar-ecu-integration-v4");
        assert_eq!(metadata["plan"]["formatVersion"], 4);
        metadata["format"] = "autosar-ecu-integration-v3".into();
        fs::write(&metadata_path, serde_json::to_vec(&metadata).unwrap()).unwrap();
        let Err(issues) = crate::delivery::current_ecu(&operation, &output) else {
            panic!("v3 metadata with a matching plan was accepted");
        };
        assert_eq!(
            issues[0].message,
            autosar_config_core::product_message!(
                "backend.integration.handoff.integration_format_unsupported"
            )
        );
    }

    #[test]
    fn expected_ecu_files_rejects_changed_generated_header_with_matching_plan() {
        use std::io::Write;

        let fixture = Fixture::new();
        let (operation, output) = generated_ecu(&fixture);
        let plan = crate::delivery::current_ecu(&operation, &output).unwrap();
        assert!(crate::delivery::expected_ecu_files(&operation, &plan, &output).is_ok());
        fs::OpenOptions::new()
            .append(true)
            .open(output.join("generated/include/Ecu_TargetConfig.h"))
            .unwrap()
            .write_all(b"\n/* changed generated header */\n")
            .unwrap();
        let plan = crate::delivery::current_ecu(&operation, &output).unwrap();
        let issues = crate::delivery::expected_ecu_files(&operation, &plan, &output).unwrap_err();
        assert_eq!(
            issues[0].message,
            autosar_config_core::product_message!("backend.delivery.saved_source_mismatch")
        );
    }

    #[test]
    fn settings_without_language_follow_system_and_language_wire_values_are_explicit() {
        let settings: Settings = serde_json::from_str(r#"{"appearance":"dark"}"#).unwrap();
        assert_eq!(settings.language, Language::System);
        for (wire, language) in [
            ("system", Language::System),
            ("zh-CN", Language::Chinese),
            ("en", Language::English),
        ] {
            assert_eq!(serde_json::to_value(language).unwrap(), wire);
            assert_eq!(
                serde_json::from_value::<Language>(serde_json::json!(wire)).unwrap(),
                language
            );
        }
        assert!(serde_json::from_str::<Language>(r#""fr""#).is_err());
    }

    #[test]
    fn language_commit_preserves_project_fingerprint_drafts_and_active_operation() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let workspace = Arc::new(Workspace::create(&fixture.0.join("Project"), "Project").unwrap());
        state.session.lock().workspace = Some(workspace.clone());
        let before = state.capabilities().unwrap().fingerprint;
        let operation = state
            .begin(
                &before,
                autosar_config_core::product_message!("backend.operation.validate"),
                OperationKind::Read,
            )
            .unwrap();
        let operation_id = operation.id;
        let reply = state
            .configure_language(&before, Language::English)
            .unwrap();
        state
            .configure_appearance(&before, Appearance::Light)
            .unwrap();
        assert_eq!(reply.input_fingerprint, before);
        assert_eq!(reply.capabilities.fingerprint, before);
        assert_eq!(reply.capabilities.language, Language::English);
        assert_eq!(reply.capabilities.operation.unwrap().id, operation_id);
        {
            let session = state.session.lock();
            assert!(Arc::ptr_eq(session.workspace.as_ref().unwrap(), &workspace));
            assert_eq!(session.revision, 0);
        }
        assert!(operation.commit(|_| Ok(())).is_ok());
        let restarted = AppState::new(fixture.settings()).unwrap();
        assert_eq!(
            restarted.capabilities().unwrap().language,
            Language::English
        );
    }

    #[test]
    fn rejected_settings_preserve_bytes_and_session_for_both_presentation_saves() {
        for original in [
            br#"{"buildTarget":"windows-x64-controlled-v1","futureSetting":{"retain":true}}"#
                .as_slice(),
            b"{broken json".as_slice(),
        ] {
            for appearance in [false, true] {
                let fixture = Fixture::new();
                fs::write(fixture.settings(), original).unwrap();
                let state = AppState::new(fixture.settings()).unwrap();
                let workspace =
                    Arc::new(Workspace::create(&fixture.0.join("Project"), "Project").unwrap());
                state.session.lock().workspace = Some(workspace.clone());
                let fingerprint = state.capabilities().unwrap().fingerprint;
                let operation = state
                    .begin(
                        &fingerprint,
                        autosar_config_core::product_message!("backend.operation.validate"),
                        OperationKind::Read,
                    )
                    .unwrap();
                let before = serde_json::to_value(state.capabilities().unwrap()).unwrap();
                let error = state.session.lock().settings_error.clone().unwrap();
                let result = if appearance {
                    state.configure_appearance(&fingerprint, Appearance::Light)
                } else {
                    state.configure_language(&fingerprint, Language::English)
                };
                assert_eq!(result.err().unwrap(), error);
                assert_eq!(fs::read(fixture.settings()).unwrap(), original);
                assert_eq!(
                    serde_json::to_value(state.capabilities().unwrap()).unwrap(),
                    before
                );
                let session = state.session.lock();
                assert_eq!(session.settings_bytes.as_deref(), Some(original));
                assert_eq!(session.settings_error.as_ref(), Some(&error));
                assert_eq!(session.revision, 0);
                assert!(Arc::ptr_eq(session.workspace.as_ref().unwrap(), &workspace));
                drop(session);
                operation.commit(|_| Ok(())).unwrap();
            }
        }
    }

    #[test]
    fn cancelled_and_superseded_operations_never_run_commit_actions() {
        for cancel in [true, false] {
            let fixture = Fixture::new();
            let state = AppState::new(fixture.settings()).unwrap();
            let workspace =
                Arc::new(Workspace::create(&fixture.0.join("Project"), "Project").unwrap());
            state.session.lock().workspace = Some(workspace.clone());
            let fingerprint = state.capabilities().unwrap().fingerprint;
            let old = state
                .begin(
                    &fingerprint,
                    autosar_config_core::product_message!("backend.operation.validate"),
                    OperationKind::Read,
                )
                .unwrap();
            let replacement = if cancel {
                state.cancel(&fingerprint).unwrap();
                None
            } else {
                Some(
                    state
                        .begin(
                            &fingerprint,
                            autosar_config_core::product_message!("backend.operation.validate"),
                            OperationKind::Edit,
                        )
                        .unwrap(),
                )
            };
            let before = serde_json::to_value(state.capabilities().unwrap()).unwrap();
            let mut called = false;
            let error = old
                .commit(|session| {
                    called = true;
                    session.workspace = None;
                    Ok(())
                })
                .err()
                .unwrap();
            assert!(!called);
            assert_eq!(
                error,
                autosar_config_core::product_message!("backend.workbench.stale_delivery")
            );
            assert_eq!(
                serde_json::to_value(state.capabilities().unwrap()).unwrap(),
                before
            );
            assert!(Arc::ptr_eq(
                state.session.lock().workspace.as_ref().unwrap(),
                &workspace
            ));
            if let Some(operation) = replacement {
                operation.commit(|_| Ok(())).unwrap();
            }
        }
    }

    #[test]
    fn target_configuration_change_invalidates_old_operation_without_mutating_new_state() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let workspace = Arc::new(Workspace::create(&fixture.0.join("Project"), "Project").unwrap());
        state.session.lock().workspace = Some(workspace.clone());
        let capabilities = state.capabilities().unwrap();
        let old = state
            .begin(
                &capabilities.fingerprint,
                autosar_config_core::product_message!("backend.operation.validate"),
                OperationKind::Read,
            )
            .unwrap();
        let target = if capabilities.target == BuildTarget::LinuxX64ControlledV1 {
            BuildTarget::WindowsX64ControlledV1
        } else {
            BuildTarget::LinuxX64ControlledV1
        };
        state
            .select_target(&capabilities.fingerprint, target)
            .unwrap();
        let current = state.capabilities().unwrap();
        assert_ne!(current.fingerprint, capabilities.fingerprint);
        assert_eq!(current.target, target);
        let before = serde_json::to_value(current).unwrap();
        let settings = fs::read(fixture.settings()).unwrap();
        let mut called = false;
        let error = old
            .commit(|session| {
                called = true;
                session.workspace = None;
                Ok(())
            })
            .err()
            .unwrap();
        assert!(!called);
        assert_eq!(
            error,
            autosar_config_core::product_message!("backend.workbench.stale_delivery")
        );
        assert_eq!(
            serde_json::to_value(state.capabilities().unwrap()).unwrap(),
            before
        );
        assert_eq!(fs::read(fixture.settings()).unwrap(), settings);
        let session = state.session.lock();
        assert_eq!(session.settings.build_target, Some(target));
        assert_eq!(session.settings_bytes.as_deref(), Some(settings.as_slice()));
        assert!(Arc::ptr_eq(session.workspace.as_ref().unwrap(), &workspace));
    }

    #[test]
    fn completed_operation_rejects_a_second_commit_without_running_the_action() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let workspace = Arc::new(Workspace::create(&fixture.0.join("Project"), "Project").unwrap());
        state.session.lock().workspace = Some(workspace.clone());
        let fingerprint = state.capabilities().unwrap().fingerprint;
        let operation = state
            .begin(
                &fingerprint,
                autosar_config_core::product_message!("backend.operation.validate"),
                OperationKind::Read,
            )
            .unwrap();
        operation.commit(|_| Ok(())).unwrap();
        let before = serde_json::to_value(state.capabilities().unwrap()).unwrap();
        let mut called = false;
        let error = operation
            .commit(|session| {
                called = true;
                session.workspace = None;
                Ok(())
            })
            .err()
            .unwrap();
        assert!(!called);
        assert_eq!(
            error,
            autosar_config_core::product_message!("backend.workbench.operation_cancelled")
        );
        assert_eq!(
            serde_json::to_value(state.capabilities().unwrap()).unwrap(),
            before
        );
        assert!(Arc::ptr_eq(
            state.session.lock().workspace.as_ref().unwrap(),
            &workspace
        ));
    }

    #[test]
    fn configuration_commit_retains_concurrent_presentation_saves() {
        let fixture = Fixture::new();
        fs::write(
            fixture.settings(),
            br#"{"buildTarget":"windows-x64-controlled-v1","appearance":"dark","language":"zh-CN"}"#,
        )
        .unwrap();
        let state = AppState::new(fixture.settings()).unwrap();
        let capabilities = state.capabilities().unwrap();
        assert!(capabilities.settings_error.is_none());
        let fingerprint = capabilities.fingerprint;
        let executable = std::env::current_exe().unwrap();
        let configured_tools = ExecutionSettings::new(
            executable.clone(),
            executable.clone(),
            executable.clone(),
            executable,
        )
        .unwrap();
        let (snapshot_ready, snapshot_taken) = std::sync::mpsc::sync_channel(0);
        let (resume, continue_preparation) = std::sync::mpsc::sync_channel(0);
        let configuring_state = state.clone();
        let configuring_fingerprint = fingerprint.clone();
        let new_tools = configured_tools.clone();
        let configuration = std::thread::spawn(move || {
            configuring_state.configure(&configuring_fingerprint, move |settings| {
                settings.execution_tools = Some(new_tools);
                // Hold preparation after its snapshot, without holding either commit lock.
                snapshot_ready.send(()).unwrap();
                continue_preparation.recv().unwrap();
            })
        });
        snapshot_taken
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        state
            .configure_language(&fingerprint, Language::English)
            .unwrap();
        state
            .configure_appearance(&fingerprint, Appearance::Light)
            .unwrap();
        assert_eq!(state.capabilities().unwrap().fingerprint, fingerprint);
        resume.send(()).unwrap();
        let reply = configuration.join().unwrap().unwrap();
        assert_eq!(reply.capabilities.language, Language::English);
        assert_eq!(
            serde_json::to_value(reply.capabilities.appearance).unwrap(),
            "light"
        );
        assert_eq!(
            reply.capabilities.configured_execution_tools,
            Some(configured_tools.clone())
        );
        let persisted: Settings =
            serde_json::from_slice(&fs::read(fixture.settings()).unwrap()).unwrap();
        assert_eq!(persisted.language, Language::English);
        assert_eq!(serde_json::to_value(persisted.appearance).unwrap(), "light");
        assert_eq!(persisted.execution_tools, Some(configured_tools.clone()));
        assert_eq!(
            persisted.build_target,
            Some(BuildTarget::WindowsX64ControlledV1)
        );
        let restarted = AppState::new(fixture.settings())
            .unwrap()
            .capabilities()
            .unwrap();
        assert_eq!(restarted.language, Language::English);
        assert_eq!(serde_json::to_value(restarted.appearance).unwrap(), "light");
        assert_eq!(restarted.configured_execution_tools, Some(configured_tools));
        assert_eq!(restarted.target, BuildTarget::WindowsX64ControlledV1);
    }

    #[test]
    fn external_settings_change_retains_original_file_and_saved_language() {
        let fixture = Fixture::new();
        let original = br#"{"language":"zh-CN"}"#;
        fs::write(fixture.settings(), original).unwrap();
        let state = AppState::new(fixture.settings()).unwrap();
        let fingerprint = state.capabilities().unwrap().fingerprint;
        let external = br#"{"language":"zh-CN","appearance":"dark"}"#;
        fs::write(fixture.settings(), external).unwrap();
        let error = state
            .configure_language(&fingerprint, Language::English)
            .err()
            .unwrap();
        assert_eq!(
            serde_json::to_value(error).unwrap()["key"],
            "backend.workbench.settings_changed"
        );
        assert_eq!(fs::read(fixture.settings()).unwrap(), external);
        let capabilities = state.capabilities().unwrap();
        assert_eq!(capabilities.language, Language::Chinese);
        assert_eq!(capabilities.fingerprint, fingerprint);
    }

    #[test]
    fn failed_settings_stage_keeps_preference_and_original_bytes() {
        let fixture = Fixture::new();
        let original = br#"{"language":"zh-CN"}"#;
        fs::write(fixture.settings(), original).unwrap();
        let state = AppState::new(fixture.settings()).unwrap();
        let fingerprint = state.capabilities().unwrap().fingerprint;
        let stage = fixture
            .0
            .join(format!(".settings-{}-0.tmp", std::process::id()));
        fs::write(&stage, b"external staging file").unwrap();
        assert!(
            state
                .configure_language(&fingerprint, Language::English)
                .is_err()
        );
        assert_eq!(state.capabilities().unwrap().language, Language::Chinese);
        assert_eq!(state.capabilities().unwrap().fingerprint, fingerprint);
        assert_eq!(fs::read(fixture.settings()).unwrap(), original);
        assert_eq!(fs::read(stage).unwrap(), b"external staging file");
    }

    #[test]
    fn update_channel_persists_without_clobbering_other_settings() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let fingerprint = state.capabilities().unwrap().fingerprint;
        let reply = state
            .configure_update_channel(&fingerprint, UpdateChannel::Nightly)
            .unwrap();
        assert_eq!(reply.capabilities.update_channel, UpdateChannel::Nightly);
        assert_eq!(reply.capabilities.fingerprint, fingerprint);
        assert_eq!(state.update_channel().unwrap(), UpdateChannel::Nightly);

        let restarted = AppState::new(fixture.settings()).unwrap();
        assert_eq!(restarted.update_channel().unwrap(), UpdateChannel::Nightly);
        assert_eq!(
            restarted.capabilities().unwrap().update_channel,
            UpdateChannel::Nightly
        );
    }

    #[test]
    fn legacy_settings_without_cmake_or_ninja_load_and_configure_tools_roundtrip() {
        let fixture = Fixture::new();
        let executable = std::env::current_exe().unwrap();
        let legacy = serde_json::json!({
            "executionTools": {
                "compiler": executable,
                "objdump": executable,
                "git": executable,
                "python": executable
            }
        });
        fs::write(fixture.settings(), serde_json::to_vec(&legacy).unwrap()).unwrap();

        let state = AppState::new(fixture.settings()).unwrap();
        let capabilities = state.capabilities().unwrap();
        assert!(capabilities.settings_error.is_none());
        assert!(capabilities.tool_error.is_none());
        let configured = capabilities.configured_execution_tools.unwrap();
        assert_eq!(configured.cmake, None);
        assert_eq!(configured.ninja, None);

        let fake_cmake = fixture.0.join("cmake-stub");
        let fake_ninja = fixture.0.join("ninja-stub");
        fs::write(&fake_cmake, b"cmake").unwrap();
        fs::write(&fake_ninja, b"ninja").unwrap();

        let mut updated = configured.clone();
        updated.cmake = Some(fake_cmake.clone());
        updated.ninja = Some(fake_ninja.clone());
        let reply = state
            .configure_tools(&capabilities.fingerprint, updated.clone())
            .unwrap();
        assert_eq!(
            reply.capabilities.configured_execution_tools,
            Some(updated.clone())
        );
        assert_eq!(
            reply
                .capabilities
                .execution_tools
                .as_ref()
                .and_then(|tools| tools.cmake.as_ref()),
            Some(&fake_cmake)
        );
        assert_eq!(
            reply
                .capabilities
                .execution_tools
                .as_ref()
                .and_then(|tools| tools.ninja.as_ref()),
            Some(&fake_ninja)
        );

        let restarted = AppState::new(fixture.settings())
            .unwrap()
            .capabilities()
            .unwrap();
        assert_eq!(restarted.configured_execution_tools, Some(updated));
        assert_eq!(
            restarted
                .execution_tools
                .as_ref()
                .and_then(|tools| tools.cmake.as_ref()),
            Some(&fake_cmake)
        );

        let missing_cmake = fixture.0.join("missing-cmake");
        let mut rejected = configured.clone();
        rejected.cmake = Some(missing_cmake.clone());
        let error = state
            .configure_tools(&reply.capabilities.fingerprint, rejected)
            .err()
            .unwrap();
        let wire = serde_json::to_value(error).unwrap();
        assert_eq!(
            wire["key"],
            "backend.workbench.configured_tool_path_invalid"
        );
        assert_eq!(wire["params"]["path"], missing_cmake.display().to_string());

        // Clearing cmake/ninja with empty paths normalizes to None without breaking persistence.
        let mut cleared = configured;
        cleared.cmake = Some(PathBuf::new());
        cleared.ninja = Some(PathBuf::new());
        let cleared_reply = state
            .configure_tools(&reply.capabilities.fingerprint, cleared)
            .unwrap();
        assert_eq!(
            cleared_reply
                .capabilities
                .configured_execution_tools
                .as_ref()
                .and_then(|tools| tools.cmake.as_ref()),
            None
        );
        assert_eq!(
            cleared_reply
                .capabilities
                .configured_execution_tools
                .as_ref()
                .and_then(|tools| tools.ninja.as_ref()),
            None
        );
    }

    #[test]
    fn configure_tools_preserves_original_settings_file_when_unknown_fields_exist() {
        let fixture = Fixture::new();
        let original =
            br#"{"buildTarget":"windows-x64-controlled-v1","futureSetting":{"retain":true}}"#;
        fs::write(fixture.settings(), original).unwrap();
        let state = AppState::new(fixture.settings()).unwrap();
        let capabilities = state.capabilities().unwrap();
        let error = capabilities.settings_error.clone().unwrap();
        let executable = std::env::current_exe().unwrap();
        let tools = ExecutionSettings::new(
            executable.clone(),
            executable.clone(),
            executable.clone(),
            executable,
        )
        .unwrap();
        let result = state.configure_tools(&capabilities.fingerprint, tools);
        assert_eq!(result.err().unwrap(), error);
        assert_eq!(fs::read(fixture.settings()).unwrap(), original);
    }

    #[test]
    fn recent_governance_project_preferences_and_auto_reopen_persist_and_survive_tool_saves() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let project_dir = fixture.0.join("GatewayProj");
        let preview =
            Workspace::preview_project_creation(&project_dir, "GatewayProj", "standard-ecu")
                .unwrap();
        let workspace = Arc::new(Workspace::create_project_previewed(&preview).unwrap());
        let manifest_path = display_path_string(workspace.project_manifest_path().unwrap());
        let missing_path = display_path_string(&fixture.0.join("MissingProj/MissingProj.autra"));

        {
            let mut session = state.session.lock();
            session.workspace = Some(workspace);
            state.record_recent_locked(
                &mut session,
                StoredRecentProject {
                    name: "MissingProj".into(),
                    path: missing_path.clone(),
                    kind: RecentProjectKind::Manifest,
                    paths: Vec::new(),
                },
            );
            state.record_recent_locked(
                &mut session,
                StoredRecentProject {
                    name: "GatewayProj".into(),
                    path: manifest_path.clone(),
                    kind: RecentProjectKind::Manifest,
                    paths: Vec::new(),
                },
            );
        }

        let caps = state.capabilities().unwrap();
        assert!(caps.auto_reopen_last_project);
        assert_eq!(caps.recent_projects.len(), 2);
        assert!(caps.recent_projects[0].exists);
        assert!(!caps.recent_projects[1].exists);

        // Default resolved paths use <projectRoot>/generated and <projectRoot>/build/<target>
        let paths = caps.project_paths.as_ref().unwrap();
        assert_eq!(
            paths.ecu_output_directory,
            display_path_string(&project_dir.join("generated"))
        );
        assert_eq!(
            paths.build_directory,
            display_path_string(&project_dir.join("build").join(caps.target.spec().id))
        );
        assert!(!paths.has_local_override);

        // Save custom local overrides & disable auto-reopen
        let custom_out = display_path_string(&fixture.0.join("custom-out"));
        let custom_build = display_path_string(&fixture.0.join("custom-build"));
        let reply = state
            .update_project_preferences(
                &caps.fingerprint,
                ProjectPreferencePatch {
                    ecu_output_directory: Some(custom_out.clone()),
                    build_directory: Some(custom_build.clone()),
                    dbc_export_directory: None,
                    external_sdk_directory: None,
                },
            )
            .unwrap();
        let updated_paths = reply.capabilities.project_paths.as_ref().unwrap();
        assert_eq!(updated_paths.ecu_output_directory, custom_out);
        assert_eq!(updated_paths.build_directory, custom_build);
        assert!(updated_paths.has_local_override);

        let reply = state
            .configure_auto_reopen_last_project(&reply.capabilities.fingerprint, false)
            .unwrap();
        assert!(!reply.capabilities.auto_reopen_last_project);

        // Saving execution tools must preserve auto_reopen, project_preferences, recent_projects
        let executable = std::env::current_exe().unwrap();
        let tools = ExecutionSettings::new(
            executable.clone(),
            executable.clone(),
            executable.clone(),
            executable,
        )
        .unwrap();
        let tool_reply = state
            .configure_tools(&reply.capabilities.fingerprint, tools)
            .unwrap();
        assert!(!tool_reply.capabilities.auto_reopen_last_project);
        assert_eq!(
            tool_reply
                .capabilities
                .project_paths
                .as_ref()
                .unwrap()
                .ecu_output_directory,
            custom_out
        );

        // Prune missing recent projects removes only the missing entry
        let pruned = state
            .prune_missing_recent_projects(&tool_reply.capabilities.fingerprint)
            .unwrap();
        assert_eq!(pruned.value, 1);
        assert_eq!(pruned.capabilities.recent_projects.len(), 1);
        assert_eq!(pruned.capabilities.recent_projects[0].path, manifest_path);

        // Reset project preferences restores convention defaults
        let reset = state
            .reset_project_preferences(&pruned.capabilities.fingerprint)
            .unwrap();
        let reset_paths = reset.capabilities.project_paths.as_ref().unwrap();
        assert!(!reset_paths.has_local_override);
        assert_eq!(
            reset_paths.ecu_output_directory,
            display_path_string(&project_dir.join("generated"))
        );

        // Remove single recent entry
        let removed = state
            .remove_recent_project(
                &reset.capabilities.fingerprint,
                RecentProjectKind::Manifest,
                manifest_path,
                Vec::new(),
            )
            .unwrap();
        assert!(removed.capabilities.recent_projects.is_empty());

        // Reload from disk confirms persistence
        let reloaded = AppState::new(fixture.settings()).unwrap();
        let reloaded_caps = reloaded.capabilities().unwrap();
        assert!(!reloaded_caps.auto_reopen_last_project);
        assert!(reloaded_caps.recent_projects.is_empty());
    }

    #[test]
    fn undo_and_redo_commands_update_capabilities_fingerprints_and_reset_on_close() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let project_dir = fixture.0.join("UndoDeskEcu");
        let workspace = Workspace::create(&project_dir, "UndoDeskEcu").unwrap();
        {
            let mut session = state.session.lock();
            session.workspace = Some(Arc::new(workspace));
        }

        let initial_caps = state.capabilities().unwrap();
        assert!(!initial_caps.can_undo);
        assert!(!initial_caps.can_redo);
        assert!(initial_caps.undo_label.is_none());
        assert!(initial_caps.redo_label.is_none());

        // Perform an integration edit through an Operation just like the Tauri command
        let operation = state
            .begin(
                &initial_caps.fingerprint,
                autosar_config_core::product_message!("backend.operation.edit_integration"),
                OperationKind::Edit,
            )
            .unwrap();
        let mut edited_ws = operation.snapshot.workspace().unwrap().clone();
        let initial_period = edited_ws
            .inspect_integration()
            .description
            .unwrap()
            .schedule
            .entities
            .iter()
            .find(|entity| entity.application)
            .unwrap()
            .period_ms;
        let next_period = if initial_period == 20 { 40 } else { 20 };
        let inspection = edited_ws
            .edit_integration(autosar_config_core::integration::IntegrationEdit {
                application_period_ms: Some(next_period),
                ..Default::default()
            })
            .unwrap();
        let edit_reply = operation.publish(edited_ws, true, inspection).unwrap();
        assert!(edit_reply.capabilities.can_undo);
        assert!(!edit_reply.capabilities.can_redo);
        assert!(edit_reply.capabilities.undo_label.is_some());
        assert!(edit_reply.capabilities.redo_label.is_none());

        // Undo through AppState
        let undo_reply = state
            .undo_workspace(&edit_reply.capabilities.fingerprint)
            .unwrap();
        assert!(!undo_reply.value.workspace.dirty);
        assert!(!undo_reply.value.projection.dirty);
        assert_eq!(
            undo_reply.value.projection.input_fingerprint,
            undo_reply.capabilities.fingerprint
        );
        assert!(!undo_reply.capabilities.can_undo);
        assert!(undo_reply.capabilities.can_redo);
        assert!(undo_reply.capabilities.undo_label.is_none());
        assert!(undo_reply.capabilities.redo_label.is_some());

        // Redo through AppState
        let redo_reply = state
            .redo_workspace(&undo_reply.capabilities.fingerprint)
            .unwrap();
        assert!(redo_reply.value.workspace.dirty);
        assert!(redo_reply.value.projection.dirty);
        assert_eq!(
            redo_reply.value.projection.input_fingerprint,
            redo_reply.capabilities.fingerprint
        );
        assert!(redo_reply.capabilities.can_undo);
        assert!(!redo_reply.capabilities.can_redo);

        // Close resets workspace and history capabilities
        let close_reply = state.close(&redo_reply.capabilities.fingerprint).unwrap();
        assert!(!close_reply.capabilities.has_workspace);
        assert!(!close_reply.capabilities.can_undo);
        assert!(!close_reply.capabilities.can_redo);
        assert!(close_reply.capabilities.undo_label.is_none());
        assert!(close_reply.capabilities.redo_label.is_none());
    }

    #[test]
    fn toolchain_doctor_and_smoke_work_without_workspace_and_flag_broken_compiler_override() {
        use autosar_config_core::doctor::{
            ToolchainOverallStatus, ToolchainSmokeStage, ToolchainToolStatus,
        };
        use autosar_config_core::target::ExecutionToolKind;

        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        assert!(!state.capabilities().unwrap().has_workspace);

        let default_report = state.run_toolchain_doctor(None).unwrap();
        assert!(!default_report.using_draft_overrides);
        assert_eq!(default_report.tools.len(), 6);

        let missing = fixture.0.join("missing-compiler");
        let broken_overrides = ToolPathOverrides {
            compiler: Some(missing.to_string_lossy().into_owned()),
            ..Default::default()
        };
        let broken_report = state
            .run_toolchain_doctor(Some(broken_overrides.clone()))
            .unwrap();
        assert!(broken_report.using_draft_overrides);
        if std::env::var_os("AUTOSAR_CC")
            .filter(|v| !v.is_empty())
            .is_none()
        {
            assert_eq!(
                broken_report.overall_status,
                ToolchainOverallStatus::Blocked
            );
            let cc = broken_report
                .tools
                .iter()
                .find(|tool| tool.id == ExecutionToolKind::Compiler)
                .unwrap();
            assert_eq!(cc.status, ToolchainToolStatus::Missing);
            assert_eq!(cc.settings_field, "compiler");
            assert!(cc.remedy.is_some());

            let smoke = state.run_toolchain_smoke(Some(broken_overrides)).unwrap();
            assert!(!smoke.passed);
            assert_eq!(smoke.stage, ToolchainSmokeStage::Preflight);
            assert!(!smoke.stderr_tail.is_empty());
        }
    }

    #[test]
    fn owned_process_slot_rejects_stale_generation_without_cancelling_newer_request() {
        let slot = Mutex::new(OwnedProcessSlot::default());
        let gen_a = OwnedProcessSlot::reserve(&slot);
        let gen_b = OwnedProcessSlot::reserve(&slot);
        assert!(gen_b > gen_a);
        assert!(!OwnedProcessSlot::is_current(&slot, gen_a));
        assert!(OwnedProcessSlot::is_current(&slot, gen_b));

        let discovered = discover_toolchain(None);
        if let (Ok(owner_a), Ok(owner_b)) = (
            create_doctor_process_owner(&discovered),
            create_doctor_process_owner(&discovered),
        ) {
            let owner_a = Arc::new(owner_a);
            let owner_b = Arc::new(owner_b);
            assert!(OwnedProcessSlot::register(&slot, gen_b, owner_b.clone()));
            // Stale request A finishes supervisor startup late and tries to register.
            assert!(!OwnedProcessSlot::register(&slot, gen_a, owner_a));
            // Active slot must still belong to newer request B.
            {
                let guard = slot.lock();
                assert_eq!(guard.generation, gen_b);
                assert!(
                    guard
                        .owner
                        .as_ref()
                        .is_some_and(|active| Arc::ptr_eq(active, &owner_b))
                );
            }
            // Clearing stale generation A must not clear B.
            OwnedProcessSlot::clear(&slot, gen_a);
            assert!(slot.lock().owner.is_some());
            OwnedProcessSlot::clear(&slot, gen_b);
            assert!(slot.lock().owner.is_none());

            // cancel_all invalidates any in-flight reserve before registration.
            let gen_c = OwnedProcessSlot::reserve(&slot);
            OwnedProcessSlot::cancel_all(&slot);
            assert!(!OwnedProcessSlot::is_current(&slot, gen_c));
            if let Ok(owner_c) = create_doctor_process_owner(&discovered) {
                assert!(!OwnedProcessSlot::register(&slot, gen_c, Arc::new(owner_c)));
            }
            assert!(slot.lock().owner.is_none());
        }
    }

    #[test]
    fn delivery_mode_honors_manifest_default_local_override_reset_and_action_gating() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let project_dir = fixture.0.join("ModeProj");
        let preview =
            Workspace::preview_project_creation(&project_dir, "ModeProj", "standard-ecu").unwrap();
        let workspace = Workspace::create_project_previewed(&preview).unwrap();
        let manifest_path = workspace.project_manifest_path().unwrap().to_path_buf();

        // Update manifest delivery.mode = "config-only" and reopen.
        let mut manifest_json: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        manifest_json["delivery"] = serde_json::json!({ "mode": "config-only" });
        fs::write(
            &manifest_path,
            serde_json::to_vec_pretty(&manifest_json).unwrap(),
        )
        .unwrap();
        let reopened =
            Workspace::open_project_manifest(&manifest_path, &fixture.0.join("cache")).unwrap();
        assert_eq!(reopened.default_delivery_mode(), DeliveryMode::ConfigOnly);

        {
            let mut session = state.session.lock();
            state.restore_project_delivery_mode_locked(&mut session, &reopened);
            session.workspace = Some(Arc::new(reopened));
        }

        let caps = state.capabilities().unwrap();
        assert_eq!(caps.delivery_mode, DeliveryMode::ConfigOnly);
        assert!(!caps.project_paths.as_ref().unwrap().has_local_override);
        for action in ["preflight", "build", "run"] {
            let cap = caps
                .actions
                .iter()
                .find(|item| item.action == action)
                .unwrap();
            assert!(!cap.available, "{action} must be disabled in config-only");
        }

        // Local override switches back to standalone and sets has_local_override.
        let switched = state
            .select_delivery_mode(&caps.fingerprint, DeliveryMode::StandaloneVirtualEcu)
            .unwrap();
        assert_eq!(
            switched.capabilities.delivery_mode,
            DeliveryMode::StandaloneVirtualEcu
        );
        assert!(
            switched
                .capabilities
                .project_paths
                .as_ref()
                .unwrap()
                .has_local_override
        );

        // Reset restores manifest default (config-only) and clears override.
        let reset = state
            .reset_project_preferences(&switched.capabilities.fingerprint)
            .unwrap();
        assert_eq!(reset.capabilities.delivery_mode, DeliveryMode::ConfigOnly);
        assert!(
            !reset
                .capabilities
                .project_paths
                .as_ref()
                .unwrap()
                .has_local_override
        );

        // Closing resets session delivery_mode to default standalone.
        let closed = state.close(&reset.capabilities.fingerprint).unwrap();
        assert_eq!(
            closed.capabilities.delivery_mode,
            DeliveryMode::StandaloneVirtualEcu
        );
    }

    #[test]
    fn with_app_tests_toggles_persists_resets_and_rejects_config_only_conflict() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let project_dir = fixture.0.join("AppTestsProj");
        let preview =
            Workspace::preview_project_creation(&project_dir, "AppTestsProj", "standard-ecu")
                .unwrap();
        let workspace = Workspace::create_project_previewed(&preview).unwrap();

        {
            let mut session = state.session.lock();
            state.restore_project_delivery_mode_locked(&mut session, &workspace);
            session.workspace = Some(Arc::new(workspace));
        }

        let caps = state.capabilities().unwrap();
        assert_eq!(caps.delivery_mode, DeliveryMode::StandaloneVirtualEcu);
        assert!(!caps.with_app_tests);

        // Enabling in standalone mode succeeds and records local override.
        let enabled = state
            .select_with_app_tests(&caps.fingerprint, true)
            .unwrap();
        assert!(enabled.capabilities.with_app_tests);
        assert!(
            enabled
                .capabilities
                .project_paths
                .as_ref()
                .unwrap()
                .has_local_override
        );

        // Switching to config-only and trying to enable app tests directly returns conflict error.
        let config_only = state
            .select_delivery_mode(&enabled.capabilities.fingerprint, DeliveryMode::ConfigOnly)
            .unwrap();
        let err = state
            .select_with_app_tests(&config_only.capabilities.fingerprint, true)
            .err()
            .expect("config-only mode must reject enabling app tests");
        assert_eq!(
            serde_json::to_value(&err).unwrap()["key"],
            "backend.delivery.config_only_app_tests_conflict"
        );

        // Reset restores defaults (standalone + with_app_tests=false).
        let reset = state
            .reset_project_preferences(&config_only.capabilities.fingerprint)
            .unwrap();
        assert_eq!(
            reset.capabilities.delivery_mode,
            DeliveryMode::StandaloneVirtualEcu
        );
        assert!(!reset.capabilities.with_app_tests);
    }

    #[test]
    fn read_only_projections_and_inspect_bypass_active_operation_while_writes_stay_exclusive() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let project_dir = fixture.0.join("ConcurrentReadsProj");
        let preview = Workspace::preview_project_creation(
            &project_dir,
            "ConcurrentReadsProj",
            "standard-ecu",
        )
        .unwrap();
        let workspace = Workspace::create_project_previewed(&preview).unwrap();
        {
            let mut session = state.session.lock();
            session.workspace = Some(Arc::new(workspace));
        }

        let fp = state.capabilities().unwrap().fingerprint;

        // Hold an exclusive OperationKind::Edit in `session.active`.
        let active_edit = state
            .begin(
                &fp,
                autosar_config_core::product_message!("backend.operation.edit_integration"),
                OperationKind::Edit,
            )
            .unwrap();

        // While an Edit is active, concurrent exclusive Read and Native operations MUST
        // be rejected with `operation_active`.
        let read_conflict = state
            .begin(
                &fp,
                autosar_config_core::product_message!("backend.operation.validate"),
                OperationKind::Read,
            )
            .err()
            .expect("exclusive Read operation must conflict with active Edit");
        assert_eq!(
            serde_json::to_value(&read_conflict).unwrap()["key"],
            "backend.workbench.operation_active"
        );
        let native_conflict = state
            .begin(
                &fp,
                autosar_config_core::product_message!("backend.operation.build_ecu"),
                OperationKind::Native,
            )
            .err()
            .expect("exclusive Native operation must conflict with active Edit");
        assert_eq!(
            serde_json::to_value(&native_conflict).unwrap()["key"],
            "backend.workbench.operation_active"
        );

        // Pure read-only queries (`gateway_projection`, `assembly_projection`,
        // `inspect_integration`, `lin_communication_projection`, `list_dbc_channels`)
        // MUST all succeed concurrently while an exclusive Edit is held, without
        // contending on `session.active` or emitting `operation_active`.
        std::thread::scope(|scope| {
            let s1 = Arc::clone(&state);
            let fp1 = fp.clone();
            let h1 = scope.spawn(move || crate::gateway::run_gateway_projection(&s1, &fp1));

            let s2 = Arc::clone(&state);
            let fp2 = fp.clone();
            let h2 = scope.spawn(move || crate::assembly::run_assembly_projection(&s2, &fp2));

            let s3 = Arc::clone(&state);
            let fp3 = fp.clone();
            let h3 = scope.spawn(move || crate::editing::run_inspect_integration(&s3, &fp3));

            let s4 = Arc::clone(&state);
            let fp4 = fp.clone();
            let h4 =
                scope.spawn(move || crate::lin::run_lin_communication_projection(&s4, &fp4, None));

            let s5 = Arc::clone(&state);
            let fp5 = fp.clone();
            let h5 = scope.spawn(move || crate::dbc::run_list_dbc_channels(&s5, &fp5));

            let gw = h1.join().unwrap().expect("gateway_projection must succeed");
            assert_eq!(gw.input_fingerprint, fp);
            let asm = h2
                .join()
                .unwrap()
                .expect("assembly_projection must succeed");
            assert_eq!(asm.input_fingerprint, fp);
            let insp = h3
                .join()
                .unwrap()
                .expect("inspect_integration must succeed");
            assert_eq!(insp.input_fingerprint, fp);
            let lin = h4
                .join()
                .unwrap()
                .expect("lin_communication_projection must succeed");
            assert_eq!(lin.input_fingerprint, fp);
            let dbc = h5.join().unwrap().expect("list_dbc_channels must succeed");
            assert_eq!(dbc.input_fingerprint, fp);
        });

        // Two same-fingerprint Edit operations contending: the second supersedes the first,
        // the superseded first Edit MUST fail without executing its commit closure, and the
        // superseding second Edit commits cleanly.
        let superseding_edit = state
            .begin(
                &fp,
                autosar_config_core::product_message!("backend.operation.edit_integration"),
                OperationKind::Edit,
            )
            .expect("second Edit with same fingerprint supersedes active Edit");
        let mut first_commit_ran = false;
        let first_err = active_edit
            .commit(|_| {
                first_commit_ran = true;
                Ok(())
            })
            .err()
            .expect("superseded first Edit must fail commit");
        assert!(
            !first_commit_ran,
            "superseded first Edit commit closure must never execute"
        );
        assert_eq!(
            serde_json::to_value(&first_err).unwrap()["key"],
            "backend.workbench.stale_delivery"
        );
        let second_reply = superseding_edit.commit(|_| Ok(())).unwrap();
        let fp_after_supersede = second_reply.capabilities.fingerprint;
        assert_ne!(fp_after_supersede, fp);

        // Hold an exclusive OperationKind::Read and confirm another Read still conflicts.
        let active_validate = state
            .begin(
                &fp_after_supersede,
                autosar_config_core::product_message!("backend.operation.validate"),
                OperationKind::Read,
            )
            .unwrap();
        let conflict = state
            .begin(
                &fp_after_supersede,
                autosar_config_core::product_message!("backend.operation.validate"),
                OperationKind::Read,
            )
            .err()
            .expect("second exclusive Read operation must conflict with active operation");
        assert_eq!(
            serde_json::to_value(&conflict).unwrap()["key"],
            "backend.workbench.operation_active"
        );
        active_validate.commit(|_| Ok(())).unwrap();

        let fp = fp_after_supersede;

        // A read-only query that spans a concurrent write commit MUST be rejected as stale.
        let (entered_tx, entered_rx) = std::sync::mpsc::sync_channel(0);
        let (release_tx, release_rx) = std::sync::mpsc::sync_channel(0);
        let reader_state = Arc::clone(&state);
        let reader_fp = fp.clone();
        let stale_reader = std::thread::spawn(move || {
            reader_state.read_workspace(&reader_fp, |ws| {
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                ws.assembly_projection()
            })
        });
        entered_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();

        let edit = state
            .begin(
                &fp,
                autosar_config_core::product_message!("backend.operation.edit_integration"),
                OperationKind::Edit,
            )
            .unwrap();
        let next_ws = edit.snapshot.workspace().unwrap().clone();
        let edit_reply = edit.publish(next_ws, true, ()).unwrap();
        assert_ne!(edit_reply.capabilities.fingerprint, fp);

        // Concurrent Edit starting with stale fingerprint MUST also be rejected.
        let stale_edit = state
            .begin(
                &fp,
                autosar_config_core::product_message!("backend.operation.edit_integration"),
                OperationKind::Edit,
            )
            .err()
            .expect("edit with stale fingerprint must fail");
        assert_eq!(
            serde_json::to_value(&stale_edit).unwrap()["key"],
            "backend.workbench.stale_delivery"
        );

        release_tx.send(()).unwrap();
        let read_err = stale_reader
            .join()
            .unwrap()
            .err()
            .expect("read spanning write commit must reject as stale");
        assert_eq!(
            serde_json::to_value(&read_err).unwrap()["key"],
            "backend.workbench.stale_delivery"
        );
    }

    #[test]
    fn compact_projection_for_ipc_omits_templates_only_when_fingerprint_matches() {
        use autosar_config_core::project_model::{
            DefinitionDescriptor, InstanceDefinitionTemplate, ProjectProjection, RuleSetIdentity,
        };
        use std::collections::BTreeMap;

        let make_proj = || {
            let mut definition_templates = BTreeMap::new();
            definition_templates.insert(
                "/AUTOSAR/EcucDefs/Com".into(),
                InstanceDefinitionTemplate {
                    definition: DefinitionDescriptor {
                        definition_id: "/AUTOSAR/EcucDefs/Com".into(),
                        description: None,
                        element_kind: "ECUC-MODULE-DEF".into(),
                        kind: None,
                        lower_multiplicity: 0,
                        upper_multiplicity: Some(1),
                        unit: None,
                        minimum: None,
                        maximum: None,
                        enumeration: Vec::new(),
                        default_value: None,
                        default_origin: None,
                        reference_destinations: Vec::new(),
                        writable: true,
                        reason: None,
                    },
                    fields: Vec::new(),
                    children: Vec::new(),
                    reference_options: Vec::new(),
                },
            );
            ProjectProjection {
                workspace_epoch: "epoch-1".into(),
                input_fingerprint: "fp-1".into(),
                rule_set_identity: RuleSetIdentity {
                    release: "R24-11".into(),
                    rules_version: "1".into(),
                    sha256: "sha-rules".into(),
                },
                definition_fingerprint: "def-fp-match".into(),
                release: "R24-11".into(),
                profile: "default".into(),
                project_path: None,
                dirty: false,
                sources: Vec::new(),
                objects: Vec::new(),
                fields: Vec::new(),
                references: Vec::new(),
                reference_targets_by_definition: BTreeMap::new(),
                parent_instance_definitions: BTreeMap::new(),
                definition_templates,
                reference_candidates: Vec::new(),
                instance_definitions: Vec::new(),
                extension_definitions: Vec::new(),
                accepted_extension_definitions: Vec::new(),
                validation: Vec::new(),
                diagnostics: Vec::new(),
                capabilities: Vec::new(),
                compact: None,
            }
        };

        let mut omitted = make_proj();
        compact_projection_for_ipc(&mut omitted, Some("def-fp-match"));
        assert!(omitted.definition_templates.is_empty());
        assert!(
            omitted
                .compact
                .as_ref()
                .expect("compact payload")
                .definition_templates_omitted
        );

        let mut mismatch = make_proj();
        compact_projection_for_ipc(&mut mismatch, Some("def-fp-stale"));
        assert_eq!(mismatch.definition_templates.len(), 1);
        assert!(
            !mismatch
                .compact
                .as_ref()
                .expect("compact payload")
                .definition_templates_omitted
        );

        let mut initial = make_proj();
        compact_projection_for_ipc(&mut initial, None);
        assert_eq!(initial.definition_templates.len(), 1);
        assert!(
            !initial
                .compact
                .as_ref()
                .expect("compact payload")
                .definition_templates_omitted
        );
    }
}
