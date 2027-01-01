use super::{AppState, Reply, Session};
use autosar_config_core::Workspace;
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::execution::ProcessOwner;
use autosar_config_core::target::{BuildTarget, ExecutionSettings};
use serde::Serialize;
use std::sync::Arc;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct OperationView {
    pub(super) id: u64,
    pub(super) stage: autosar_config_core::LocalizedText,
}

pub(super) struct ActiveOperation {
    pub(super) view: OperationView,
    pub(super) owner: Option<Arc<ProcessOwner>>,
}

pub(crate) struct Snapshot {
    pub workspace: Option<Arc<Workspace>>,
    pub tools: Option<Arc<ExecutionSettings>>,
    pub target: BuildTarget,
    pub delivery_mode: DeliveryMode,
    pub with_app_tests: bool,
    pub(super) fingerprint: String,
}

impl Snapshot {
    pub fn workspace(&self) -> Result<&Workspace, autosar_config_core::LocalizedText> {
        self.workspace.as_deref().ok_or_else(|| {
            autosar_config_core::product_message!("backend.workbench.workspace_required")
        })
    }

    pub fn fingerprint(&self) -> &str {
        &self.fingerprint
    }
}

pub(crate) enum OperationKind {
    Read,
    Edit,
    Open,
    Native,
}

pub(crate) struct Operation {
    pub(super) state: Arc<AppState>,
    pub(super) id: u64,
    pub(super) input_fingerprint: String,
    pub snapshot: Snapshot,
    pub owner: Option<Arc<ProcessOwner>>,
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
        let _gate = self.state.operation.lock();
        self.commit_locked(action)
    }

    pub fn commit_workspace_switch<T>(
        &self,
        prepare: impl FnOnce(&Workspace) -> Result<Workspace, autosar_config_core::LocalizedText>,
        publish: impl FnOnce(&mut Session, Workspace) -> T,
    ) -> Result<Reply<T>, autosar_config_core::LocalizedText> {
        let _gate = self.state.operation.lock();
        let revision = {
            let session = self.state.session.lock();
            self.check_active(&session)?;
            session.next_revision()?
        };
        let workspace = prepare(self.snapshot.workspace()?)?;
        // Readers bypass the operation gate. Keep the old workspace visible
        // until teardown finishes, without holding the session lock during stop.
        self.state.clear_testbench();
        self.commit_locked(|session| {
            session.advance_revision(revision);
            Ok(publish(session, workspace))
        })
    }

    fn check_active(&self, session: &Session) -> Result<(), autosar_config_core::LocalizedText> {
        self.state.check(session, &self.snapshot.fingerprint)?;
        if !session
            .active
            .as_ref()
            .is_some_and(|active| active.view.id == self.id)
        {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.operation_cancelled"
            ));
        }
        Ok(())
    }

    fn commit_locked<T>(
        &self,
        action: impl FnOnce(&mut Session) -> Result<T, autosar_config_core::LocalizedText>,
    ) -> Result<Reply<T>, autosar_config_core::LocalizedText> {
        let mut session = self.state.session.lock();
        self.check_active(&session)?;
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
            session.advance_revision(next_revision);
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
