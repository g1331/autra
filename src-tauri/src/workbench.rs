mod operations;
mod settings;

pub(super) use operations::{Operation, OperationKind, OperationView, Snapshot};
pub(super) use settings::{Appearance, Language, RecentProject, RecentProjectKind, UpdateChannel};

use autosar_config_core::Workspace;
use autosar_config_core::execution::ProcessOwner;
use autosar_config_core::generator::remove_dir_all_best_effort;
use autosar_config_core::integration::testbench::{
    TestbenchCatalog, TestbenchFreshness, TestbenchSessionSnapshot, TestbenchSessionState,
    TestbenchStaleReason, VirtualEcuSession,
};
use autosar_config_core::project_model::{ActionCapability, RuleCoverage, RuleSetIdentity};
use autosar_config_core::target::{BuildTarget, ExecutionSettings};
use operations::ActiveOperation;
use parking_lot::{Mutex, MutexGuard};
use serde::Serialize;
use settings::{Settings, load_settings, persist_settings, push_recent, resolve_tools};
use std::path::PathBuf;
use std::sync::Arc;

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
    pub session: Option<VirtualEcuSession>,
    pub artifact: Option<TestbenchArtifact>,
    pub last_stopped: Option<TestbenchSessionSnapshot>,
}

impl TestbenchRuntime {
    pub fn stop_session(&mut self) {
        if let Some(mut session) = self.session.take() {
            let _ = session.stop();
        }
    }

    pub fn stop_session_preserving_snapshot(
        &mut self,
        freshness: TestbenchFreshness,
        stale_reason: Option<TestbenchStaleReason>,
    ) {
        if let Some(mut session) = self.session.take() {
            let mut snapshot = session.snapshot(freshness, stale_reason);
            snapshot.state = TestbenchSessionState::Stopped;
            self.last_stopped = Some(snapshot);
            let _ = session.stop();
        }
    }

    pub fn clear(&mut self) {
        // Stop the process before removing managed build directories.
        self.stop_session();
        self.artifact = None;
        self.last_stopped = None;
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(super) struct Capabilities {
    pub fingerprint: String,
    pub target: BuildTarget,
    pub targets: [BuildTarget; 2],
    pub native_execution: bool,
    pub has_workspace: bool,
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

pub(super) struct Session {
    pub workspace: Option<Arc<Workspace>>,
    pub tools: Option<Arc<ExecutionSettings>>,
    pub target: BuildTarget,
    settings: Settings,
    settings_bytes: Option<Vec<u8>>,
    settings_error: Option<autosar_config_core::LocalizedText>,
    tool_error: Option<autosar_config_core::LocalizedText>,
    revision: u64,
    next_operation: u64,
    active: Option<ActiveOperation>,
}

impl Session {
    pub fn invalidate(&mut self) -> Result<(), autosar_config_core::LocalizedText> {
        self.revision =
            self.revision
                .checked_add(1)
                .ok_or(autosar_config_core::product_message!(
                    "backend.workbench.revision_exhausted"
                ))?;
        Ok(())
    }
}

pub(super) struct AppState {
    session: Mutex<Session>,
    // All edits and final commits share this gate. Rendering and native execution do not hold it.
    operation: Mutex<()>,
    testbench: Mutex<TestbenchRuntime>,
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
                settings,
                settings_bytes: bytes,
                settings_error,
                tool_error: resolved_tools.err(),
                revision: 0,
                next_operation: 0,
                active: None,
            }),
            operation: Mutex::new(()),
            testbench: Mutex::new(TestbenchRuntime::default()),
            settings_file,
            instance: autosar_config_core::execution::monotonic_ns()?,
            rule_set_identity,
            rule_coverage,
            rule_error,
            updater_configured,
        }))
    }

    fn fingerprint(&self, session: &Session) -> String {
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
        Capabilities {
            fingerprint: self.fingerprint(session),
            target: session.target,
            targets: BuildTarget::ALL,
            native_execution: session.target.is_native(),
            has_workspace: session.workspace.is_some(),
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
            rule_coverage: self.rule_coverage.clone(),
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
            recent_projects: session.settings.recent_projects.clone(),
        }
    }

    fn action_capabilities(&self, session: &Session) -> Vec<ActionCapability> {
        let rules_available = self.rule_error.is_none();
        let has_workspace = session.workspace.is_some();
        let executing = session.active.is_some();
        let execution_available =
            session.target.is_native() && session.tools.is_some() && session.tool_error.is_none();
        let available =
            |action: &str, ready: bool, reason: fn() -> autosar_config_core::LocalizedText| {
                ActionCapability {
                    action: action.into(),
                    available: ready,
                    reason: (!ready).then(reason),
                }
            };
        vec![
            available("open", !executing, || {
                autosar_config_core::product_message!("backend.workbench.cancel_first")
            }),
            available("create", rules_available && !executing, || {
                autosar_config_core::product_message!(
                    "backend.workbench.rules_or_operation_unavailable"
                )
            }),
            available("source-view", has_workspace, || {
                autosar_config_core::product_message!("backend.workbench.source_required")
            }),
            available(
                "validate",
                has_workspace && rules_available && !executing,
                || {
                    autosar_config_core::product_message!(
                        "backend.workbench.validation_unavailable"
                    )
                },
            ),
            available(
                "edit",
                has_workspace && rules_available && !executing,
                || autosar_config_core::product_message!("backend.workbench.edit_unavailable"),
            ),
            available(
                "save",
                has_workspace && rules_available && !executing,
                || autosar_config_core::product_message!("backend.workbench.save_unavailable"),
            ),
            available(
                "generate",
                has_workspace && rules_available && !executing,
                || {
                    autosar_config_core::product_message!(
                        "backend.workbench.generation_unavailable"
                    )
                },
            ),
            available(
                "preflight",
                has_workspace && rules_available && execution_available && !executing,
                || autosar_config_core::product_message!("backend.workbench.native_unavailable"),
            ),
            available(
                "build",
                has_workspace && rules_available && execution_available && !executing,
                || autosar_config_core::product_message!("backend.workbench.native_unavailable"),
            ),
            available(
                "run",
                has_workspace && rules_available && execution_available && !executing,
                || autosar_config_core::product_message!("backend.workbench.native_unavailable"),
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

    pub fn read_workspace<T>(
        &self,
        fingerprint: &str,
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

    pub(crate) fn testbench_lock(&self) -> MutexGuard<'_, TestbenchRuntime> {
        self.testbench.lock()
    }

    pub(crate) fn stop_testbench_session(&self) {
        self.testbench.lock().stop_session();
    }

    pub(crate) fn clear_testbench(&self) {
        self.testbench.lock().clear();
    }

    pub(crate) fn set_testbench_artifact(&self, artifact: TestbenchArtifact) {
        let mut runtime = self.testbench.lock();
        runtime.stop_session();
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

    pub fn capabilities(&self) -> Result<Capabilities, autosar_config_core::LocalizedText> {
        let session = self.session.lock();
        Ok(self.capabilities_locked(&session))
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

    pub(crate) fn record_recent_locked(&self, session: &mut Session, entry: RecentProject) {
        let mut settings = session.settings.clone();
        push_recent(&mut settings.recent_projects, entry);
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
        self.configure(fingerprint, move |settings| {
            settings.execution_tools = Some(value)
        })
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
        settings.recent_projects = session.settings.recent_projects.clone();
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
}
