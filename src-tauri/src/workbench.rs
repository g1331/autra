use autosar_config_core::Workspace;
use autosar_config_core::execution::ProcessOwner;
use autosar_config_core::project_model::{ActionCapability, RuleCoverage, RuleSetIdentity};
use autosar_config_core::target::{BuildTarget, ExecutionSettings};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(specta::Type))]
pub(super) enum Appearance {
    Light,
    Dark,
    #[default]
    System,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[cfg_attr(test, derive(specta::Type))]
pub(super) enum Language {
    #[default]
    #[serde(rename = "system")]
    System,
    #[serde(rename = "zh-CN")]
    Chinese,
    #[serde(rename = "en")]
    English,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(specta::Type))]
pub(super) enum UpdateChannel {
    Stable,
    Nightly,
}

impl UpdateChannel {
    pub(crate) fn from_version(version: &str) -> Self {
        if version.contains("-nightly.") {
            Self::Nightly
        } else {
            Self::Stable
        }
    }

    pub(crate) fn default_for_current_build() -> Self {
        Self::from_version(env!("CARGO_PKG_VERSION"))
    }
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    // ADR 0012 retired the XSD/MOD validation mode; old values load, are
    // reported once, and are dropped by the next settings save.
    #[serde(default, skip_serializing)]
    xsd_archive: Option<serde::de::IgnoredAny>,
    #[serde(default, skip_serializing)]
    mod_archive: Option<serde::de::IgnoredAny>,
    execution_tools: Option<ExecutionSettings>,
    build_target: Option<BuildTarget>,
    #[serde(default)]
    appearance: Appearance,
    #[serde(default)]
    language: Language,
    #[serde(default)]
    update_channel: Option<UpdateChannel>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(super) struct OperationView {
    id: u64,
    stage: autosar_config_core::LocalizedText,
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
    pub settings_notice: Option<autosar_config_core::LocalizedText>,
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
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(super) struct Reply<T> {
    pub value: T,
    pub capabilities: Capabilities,
    pub input_fingerprint: String,
}

struct ActiveOperation {
    view: OperationView,
    owner: Option<Arc<ProcessOwner>>,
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
    settings_file: PathBuf,
    instance: u64,
    rule_set_identity: Option<RuleSetIdentity>,
    rule_coverage: Vec<RuleCoverage>,
    rule_error: Option<autosar_config_core::LocalizedText>,
    updater_configured: bool,
}

pub(super) struct Snapshot {
    pub workspace: Option<Arc<Workspace>>,
    pub tools: Option<Arc<ExecutionSettings>>,
    pub target: BuildTarget,
    fingerprint: String,
}

impl Snapshot {
    pub fn workspace(&self) -> Result<&Workspace, autosar_config_core::LocalizedText> {
        self.workspace.as_deref().ok_or_else(|| {
            autosar_config_core::product_message!("backend.workbench.workspace_required")
        })
    }
}

pub(super) enum OperationKind {
    Read,
    Edit,
    Open,
    Native,
}

pub(super) struct Operation {
    state: Arc<AppState>,
    id: u64,
    input_fingerprint: String,
    pub snapshot: Snapshot,
    pub owner: Option<Arc<ProcessOwner>>,
}

fn tools(settings: &Settings) -> Result<ExecutionSettings, autosar_config_core::LocalizedText> {
    let stored = settings.execution_tools.as_ref();
    // Missing tools are named as the user configures them, not by environment variable.
    let path = |name: &str,
                value: Option<&PathBuf>,
                fallbacks: &[&str],
                missing: autosar_config_core::LocalizedText| {
        std::env::var_os(name)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| value.cloned())
            .or_else(|| autosar_config_core::target::find_on_path(fallbacks))
            .ok_or(missing)
    };
    let result = ExecutionSettings::new(
        path(
            "AUTOSAR_CC",
            stored.map(|value| &value.compiler),
            &["gcc"],
            autosar_config_core::product_message!("backend.workbench.compiler_required"),
        )?,
        path(
            "AUTOSAR_OBJDUMP",
            stored.map(|value| &value.objdump),
            &["objdump"],
            autosar_config_core::product_message!("backend.workbench.objdump_required"),
        )?,
        path(
            "AUTOSAR_GIT",
            stored.map(|value| &value.git),
            &["git"],
            autosar_config_core::product_message!("backend.workbench.git_required"),
        )?,
        path(
            "AUTOSAR_PYTHON",
            stored.map(|value| &value.python),
            &["python3", "python"],
            autosar_config_core::product_message!("backend.workbench.python_required"),
        )?,
    )?;
    for (name, path) in [
        ("compiler", &result.compiler),
        ("objdump", &result.objdump),
        ("git", &result.git),
        ("python", &result.python),
    ] {
        if !path.is_file() {
            return Err(
                autosar_config_core::product_message!("backend.workbench.tool_path_invalid", "name" => name, "path" => path.display()),
            );
        }
    }
    Ok(result)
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
        let (bytes, settings_error) = match fs::read(&settings_file) {
            Ok(bytes) => (Some(bytes), None),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (None, None),
            Err(error) => (None, Some(error.to_string().into())),
        };
        let parsed = bytes
            .as_deref()
            .map(serde_json::from_slice::<Settings>)
            .transpose();
        let (settings, settings_error) = match parsed {
            Ok(settings) => (settings.unwrap_or_default(), settings_error),
            Err(error) => (
                Settings::default(),
                Some(
                    autosar_config_core::product_message!("backend.workbench.settings_invalid", "error" => error),
                ),
            ),
        };
        let resolved_tools = tools(&settings);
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
            settings_file,
            instance: autosar_config_core::execution::monotonic_ns()?,
            rule_set_identity,
            rule_coverage,
            rule_error,
            updater_configured,
        }))
    }

    fn fingerprint(&self, session: &Session) -> String {
        let definition = session
            .workspace
            .as_deref()
            .map(Workspace::definition_fingerprint)
            .transpose();
        let definition = match &definition {
            Ok(Some(value)) => value.as_str(),
            Ok(None) => "no-project",
            Err(_) => "definition-unavailable",
        };
        let rules = self
            .rule_set_identity
            .as_ref()
            .map_or("rules-unavailable", |identity| identity.sha256.as_str());
        format!(
            "{}:{}:{rules}:{definition}",
            self.instance, session.revision
        )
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
            settings_notice: (session.settings.xsd_archive.is_some()
                || session.settings.mod_archive.is_some())
            .then(|| {
                autosar_config_core::product_message!(
                    "backend.workbench.retired_validation_archives_ignored"
                )
            }),
            execution_tools: session.tools.as_deref().cloned(),
            configured_execution_tools: session.settings.execution_tools.clone(),
            tool_error: session.tool_error.clone(),
            environment_overrides: [
                "AUTOSAR_CONFIG_DIR",
                "AUTOSAR_CC",
                "AUTOSAR_OBJDUMP",
                "AUTOSAR_GIT",
                "AUTOSAR_PYTHON",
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
            let session = self.session.lock().map_err(|_| {
                autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
            })?;
            self.check(&session, fingerprint)?;
            session
                .workspace
                .clone()
                .ok_or(autosar_config_core::product_message!(
                    "backend.workbench.workspace_required"
                ))?
        };
        let value = action(&workspace)?;
        let session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        self.check(&session, fingerprint)?;
        Ok(Reply {
            value,
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn configure_appearance(
        &self,
        fingerprint: &str,
        appearance: Appearance,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.commit_lock_poisoned")
        })?;
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        let mut settings = session.settings.clone();
        settings.appearance = appearance;
        let bytes = self.persist(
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

    pub fn configure_language(
        &self,
        fingerprint: &str,
        language: Language,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.commit_lock_poisoned")
        })?;
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        let mut settings = session.settings.clone();
        settings.language = language;
        let bytes = self.persist(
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

    pub fn update_channel(&self) -> Result<UpdateChannel, autosar_config_core::LocalizedText> {
        let session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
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
        let _gate = self.operation.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.commit_lock_poisoned")
        })?;
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        self.check(&session, fingerprint)?;
        if let Some(error) = &session.settings_error {
            return Err(error.clone());
        }
        let mut settings = session.settings.clone();
        settings.update_channel = Some(channel);
        let bytes = self.persist(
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

    pub fn capabilities(&self) -> Result<Capabilities, autosar_config_core::LocalizedText> {
        let session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        Ok(self.capabilities_locked(&session))
    }
    #[cfg(feature = "native-webdriver")]
    pub fn verification_metrics(
        &self,
        fingerprint: &str,
    ) -> Result<Reply<autosar_config_core::verification::Metrics>, autosar_config_core::LocalizedText>
    {
        let session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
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
        let session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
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
        let _gate = self.operation.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.commit_lock_poisoned")
        })?;
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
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
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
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
        self.session
            .lock()
            .map_err(|_| {
                autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
            })?
            .active = Some(ActiveOperation {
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
        if let Ok(mut session) = self.session.lock()
            && session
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
        let _gate = self.operation.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.commit_lock_poisoned")
        })?;
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        self.check(&session, fingerprint)?;
        let owner = self.detach(&mut session)?;
        drop(session);
        if let Some(owner) = owner {
            owner.cancel()?;
        }
        let session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    pub fn close(
        &self,
        fingerprint: &str,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        let _gate = self.operation.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.commit_lock_poisoned")
        })?;
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        self.check(&session, fingerprint)?;
        let owner = self.detach(&mut session)?;
        drop(session);
        if let Some(owner) = owner {
            owner.cancel()?;
        }
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        session.workspace = None;
        Ok(Reply {
            value: (),
            capabilities: self.capabilities_locked(&session),
            input_fingerprint: fingerprint.into(),
        })
    }

    fn persist(
        &self,
        settings: &mut Settings,
        previous: Option<&[u8]>,
        revision: u64,
    ) -> Result<Vec<u8>, autosar_config_core::LocalizedText> {
        let actual = match fs::read(&self.settings_file) {
            Ok(bytes) => Some(bytes),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string().into()),
        };
        if actual.as_deref() != previous {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.settings_changed"
            ));
        }
        let parent = self
            .settings_file
            .parent()
            .ok_or(autosar_config_core::product_message!(
                "backend.workbench.settings_file_parent_missing"
            ))?;
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        let stage = parent.join(format!(".settings-{}-{revision}.tmp", std::process::id()));
        let bytes = serde_json::to_vec_pretty(settings).map_err(|error| error.to_string())?;
        // The saved bytes no longer carry the retired fields.
        settings.xsd_archive = None;
        settings.mod_archive = None;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&stage)
            .map_err(|error| error.to_string())?;
        let result = file.write_all(&bytes).and_then(|_| file.sync_all());
        drop(file);
        if let Err(error) = result {
            let _ = fs::remove_file(&stage);
            return Err(error.to_string().into());
        }
        if let Err(error) = fs::rename(&stage, &self.settings_file) {
            let _ = fs::remove_file(&stage);
            return Err(error.to_string().into());
        }
        Ok(bytes)
    }

    pub fn configure_tools(
        &self,
        fingerprint: &str,
        value: ExecutionSettings,
    ) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
        for path in [&value.compiler, &value.objdump, &value.git, &value.python] {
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
            let session = self.session.lock().map_err(|_| {
                autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
            })?;
            self.check(&session, fingerprint)?;
            session.settings.clone()
        };
        update(&mut settings);
        let resolved_tools = Arc::new(tools(&settings)?);
        let _gate = self.operation.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.commit_lock_poisoned")
        })?;
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        self.check(&session, fingerprint)?;
        let owner = self.detach(&mut session)?;
        drop(session);
        if let Some(owner) = owner {
            owner.cancel()?;
        }
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        // Presentation saves do not advance the engineering fingerprint during validation.
        settings.language = session.settings.language;
        settings.appearance = session.settings.appearance;
        let bytes = self.persist(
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
        let _gate = self.operation.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.commit_lock_poisoned")
        })?;
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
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
        let mut session = self.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        let mut settings = session.settings.clone();
        settings.build_target = Some(target);
        let bytes = self.persist(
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

impl Operation {
    pub fn native_owner(&self) -> Result<&ProcessOwner, autosar_config_core::LocalizedText> {
        self.owner.as_deref().ok_or_else(|| {
            autosar_config_core::product_message!("backend.workbench.native_owner_missing")
        })
    }

    pub fn commit<T>(
        &self,
        action: impl FnOnce(&mut Session) -> Result<T, autosar_config_core::LocalizedText>,
    ) -> Result<Reply<T>, autosar_config_core::LocalizedText> {
        let _gate = self.state.operation.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.commit_lock_poisoned")
        })?;
        let mut session = self.state.session.lock().map_err(|_| {
            autosar_config_core::product_message!("backend.workbench.session_lock_poisoned")
        })?;
        self.state.check(&session, &self.snapshot.fingerprint)?;
        if !session
            .active
            .as_ref()
            .is_some_and(|active| active.view.id == self.id)
        {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.operation_cancelled"
            ));
        }
        let value = action(&mut session)?;
        session.active = None;
        Ok(Reply {
            value,
            capabilities: self.state.capabilities_locked(&session),
            input_fingerprint: self.input_fingerprint.clone(),
        })
    }

    pub fn publish<T>(
        &self,
        workspace: Workspace,
        changed: bool,
        value: T,
    ) -> Result<Reply<T>, autosar_config_core::LocalizedText> {
        self.commit(move |session| {
            if changed {
                session.invalidate()?;
            }
            session.workspace = Some(Arc::new(workspace));
            Ok(value)
        })
    }

    pub fn publish_configuration(
        &self,
        workspace: Workspace,
        mut outcome: autosar_config_core::project_model::ChangeOutcome,
    ) -> Result<
        Reply<autosar_config_core::project_model::ChangeOutcome>,
        autosar_config_core::LocalizedText,
    > {
        let changed =
            workspace.input_fingerprint()? != self.snapshot.workspace()?.input_fingerprint()?;
        self.commit(move |session| {
            if changed {
                session.invalidate()?;
            }
            session.workspace = Some(Arc::new(workspace));
            outcome.projection.input_fingerprint = self.state.fingerprint(session);
            Ok(outcome)
        })
    }

    pub fn initialize_application(
        &self,
        mut workspace: Workspace,
        preview: &autosar_config_core::arxml::ApplicationInitializationPreview,
    ) -> Result<
        Reply<autosar_config_core::arxml::ApplicationInitializationOutcome>,
        autosar_config_core::LocalizedText,
    > {
        self.commit(move |session| {
            let next_revision =
                session
                    .revision
                    .checked_add(1)
                    .ok_or(autosar_config_core::product_message!(
                        "backend.workbench.revision_exhausted"
                    ))?;
            let mut outcome = workspace.initialize_application_previewed(preview)?;
            session.revision = next_revision;
            session.workspace = Some(Arc::new(workspace));
            outcome.projection.input_fingerprint = self.state.fingerprint(session);
            Ok(outcome)
        })
    }

    pub fn publish_projection(
        &self,
        workspace: Workspace,
        mut projection: autosar_config_core::project_model::ProjectProjection,
    ) -> Result<
        Reply<autosar_config_core::project_model::ProjectProjection>,
        autosar_config_core::LocalizedText,
    > {
        self.commit(move |session| {
            session.invalidate()?;
            session.workspace = Some(Arc::new(workspace));
            projection.input_fingerprint = self.state.fingerprint(session);
            Ok(projection)
        })
    }
}

impl Drop for Operation {
    fn drop(&mut self) {
        self.state.finish(self.id);
    }
}

#[cfg(test)]
mod language_tests {
    use super::*;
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
    fn legacy_settings_follow_system_and_language_wire_values_are_explicit() {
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
        match state.session.lock() {
            Ok(mut session) => session.workspace = Some(workspace.clone()),
            Err(error) => panic!("Test workspace setup failed: {error}"),
        }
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
        match state.session.lock() {
            Ok(session) => {
                assert!(Arc::ptr_eq(session.workspace.as_ref().unwrap(), &workspace));
                assert_eq!(session.revision, 0);
            }
            Err(error) => panic!("Test workspace inspection failed: {error}"),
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
            br#"{"xsdArchive":"configured-xsd.zip","modArchive":"configured-mod.zip","buildTarget":"windows-x64-controlled-v1","futureSetting":{"retain":true}}"#.as_slice(),
            b"{broken json".as_slice(),
        ] {
            for appearance in [false, true] {
                let fixture = Fixture::new();
                fs::write(fixture.settings(), original).unwrap();
                let state = AppState::new(fixture.settings()).unwrap();
                let workspace =
                    Arc::new(Workspace::create(&fixture.0.join("Project"), "Project").unwrap());
                state.session.lock().unwrap().workspace = Some(workspace.clone());
                let fingerprint = state.capabilities().unwrap().fingerprint;
                let operation = state
                    .begin(
                        &fingerprint,
                        autosar_config_core::product_message!("backend.operation.validate"),
                        OperationKind::Read,
                    )
                    .unwrap();
                let before = serde_json::to_value(state.capabilities().unwrap()).unwrap();
                let error = state
                    .session
                    .lock()
                    .unwrap()
                    .settings_error
                    .clone()
                    .unwrap();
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
                let session = state.session.lock().unwrap();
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
            state.session.lock().unwrap().workspace = Some(workspace.clone());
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
                state.session.lock().unwrap().workspace.as_ref().unwrap(),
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
        state.session.lock().unwrap().workspace = Some(workspace.clone());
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
        let session = state.session.lock().unwrap();
        assert_eq!(session.settings.build_target, Some(target));
        assert_eq!(session.settings_bytes.as_deref(), Some(settings.as_slice()));
        assert!(Arc::ptr_eq(session.workspace.as_ref().unwrap(), &workspace));
    }

    #[test]
    fn completed_operation_rejects_a_second_commit_without_running_the_action() {
        let fixture = Fixture::new();
        let state = AppState::new(fixture.settings()).unwrap();
        let workspace = Arc::new(Workspace::create(&fixture.0.join("Project"), "Project").unwrap());
        state.session.lock().unwrap().workspace = Some(workspace.clone());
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
            state.session.lock().unwrap().workspace.as_ref().unwrap(),
            &workspace
        ));
    }

    #[test]
    fn configuration_commit_retains_concurrent_presentation_saves() {
        let fixture = Fixture::new();
        // Settings from the retired XSD/MOD validation mode still load.
        fs::write(
            fixture.settings(),
            br#"{"xsdArchive":"configured-xsd.zip","modArchive":"configured-mod.zip","buildTarget":"windows-x64-controlled-v1","appearance":"dark","language":"zh-CN"}"#,
        )
        .unwrap();
        let state = AppState::new(fixture.settings()).unwrap();
        let capabilities = state.capabilities().unwrap();
        assert!(capabilities.settings_error.is_none());
        assert_eq!(
            serde_json::to_value(capabilities.settings_notice).unwrap()["key"],
            "backend.workbench.retired_validation_archives_ignored"
        );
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
        let saved = fs::read_to_string(fixture.settings()).unwrap();
        assert!(!saved.contains("xsdArchive") && !saved.contains("modArchive"));
        assert!(reply.capabilities.settings_notice.is_none());
        let restarted = AppState::new(fixture.settings())
            .unwrap()
            .capabilities()
            .unwrap();
        assert_eq!(restarted.language, Language::English);
        assert_eq!(serde_json::to_value(restarted.appearance).unwrap(), "light");
        assert_eq!(restarted.configured_execution_tools, Some(configured_tools));
        assert_eq!(restarted.target, BuildTarget::WindowsX64ControlledV1);
        assert!(restarted.settings_notice.is_none());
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
}
