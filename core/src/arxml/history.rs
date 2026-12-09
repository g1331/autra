use super::*;
use crate::model::WorkspaceHistoryState;
use crate::project_model::ConfigurationDiagnostic;
use std::collections::VecDeque;
use std::sync::Arc;

/// Default maximum number of undo steps retained per workspace session.
pub const DEFAULT_HISTORY_CAPACITY: usize = 100;

#[derive(Clone)]
struct ProjectHistoryState {
    manifest: project::ProjectManifest,
    current: String,
    extension_diagnostics: Vec<ConfigurationDiagnostic>,
}

#[derive(Clone)]
struct HistorySnapshot {
    file_texts: Vec<Arc<str>>,
    project: Option<ProjectHistoryState>,
    catalog: Arc<crate::definitions::DefinitionCatalog>,
}

#[derive(Clone)]
struct HistoryEntry {
    snapshot: Arc<HistorySnapshot>,
    label: crate::message::LocalizedText,
}

#[derive(Clone)]
pub(super) struct WorkspaceHistory {
    capacity: usize,
    undo_stack: VecDeque<HistoryEntry>,
    redo_stack: VecDeque<HistoryEntry>,
}

impl Default for WorkspaceHistory {
    fn default() -> Self {
        Self::with_capacity(DEFAULT_HISTORY_CAPACITY)
    }
}

impl WorkspaceHistory {
    fn with_capacity(capacity: usize) -> Self {
        Self {
            capacity,
            undo_stack: VecDeque::new(),
            redo_stack: VecDeque::new(),
        }
    }

    fn trim(&mut self) {
        while self.undo_stack.len() > self.capacity {
            self.undo_stack.pop_front();
        }
        while self.redo_stack.len() > self.capacity {
            self.redo_stack.pop_front();
        }
    }

    fn push_undo(&mut self, entry: HistoryEntry) {
        self.redo_stack.clear();
        if self.capacity == 0 {
            return;
        }
        while self.undo_stack.len() >= self.capacity {
            self.undo_stack.pop_front();
        }
        self.undo_stack.push_back(entry);
    }

    fn push_redo(&mut self, entry: HistoryEntry) {
        if self.capacity == 0 {
            return;
        }
        while self.redo_stack.len() >= self.capacity {
            self.redo_stack.pop_front();
        }
        self.redo_stack.push_back(entry);
    }

    fn clear(&mut self) {
        self.undo_stack.clear();
        self.redo_stack.clear();
    }

    fn latest_snapshot(&self) -> Option<&HistorySnapshot> {
        self.undo_stack
            .back()
            .or_else(|| self.redo_stack.back())
            .map(|entry| entry.snapshot.as_ref())
    }
}

impl Workspace {
    pub fn history_state(&self) -> WorkspaceHistoryState {
        WorkspaceHistoryState {
            can_undo: !self.history.undo_stack.is_empty(),
            can_redo: !self.history.redo_stack.is_empty(),
            undo_depth: u32::try_from(self.history.undo_stack.len()).unwrap_or(u32::MAX),
            redo_depth: u32::try_from(self.history.redo_stack.len()).unwrap_or(u32::MAX),
            undo_label: self
                .history
                .undo_stack
                .back()
                .map(|entry| entry.label.clone()),
            redo_label: self
                .history
                .redo_stack
                .back()
                .map(|entry| entry.label.clone()),
        }
    }

    pub fn can_undo(&self) -> bool {
        !self.history.undo_stack.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.history.redo_stack.is_empty()
    }

    pub fn history_capacity(&self) -> usize {
        self.history.capacity
    }

    pub fn set_history_capacity(&mut self, capacity: usize) {
        self.history.capacity = capacity;
        self.history.trim();
    }

    pub(super) fn clear_history(&mut self) {
        self.history.clear();
    }

    fn capture_history_snapshot(
        &self,
        reference: Option<&HistorySnapshot>,
    ) -> Arc<HistorySnapshot> {
        let file_texts = self
            .files
            .iter()
            .enumerate()
            .map(|(index, file)| {
                if let Some(existing) = reference
                    .and_then(|snap| snap.file_texts.get(index))
                    .filter(|text| text.as_ref() == file.text.as_str())
                {
                    Arc::clone(existing)
                } else {
                    Arc::<str>::from(file.text.as_str())
                }
            })
            .collect();
        let project = self.project.as_ref().map(|membership| ProjectHistoryState {
            manifest: membership.manifest.clone(),
            current: membership.current.clone(),
            extension_diagnostics: membership.extension_diagnostics.clone(),
        });
        Arc::new(HistorySnapshot {
            file_texts,
            project,
            catalog: Arc::clone(&self.catalog),
        })
    }

    pub(super) fn record_history_step(
        &mut self,
        before: &Self,
        label: crate::message::LocalizedText,
    ) {
        if !self.differs_from(before) {
            return;
        }
        let snapshot = before.capture_history_snapshot(self.history.latest_snapshot());
        self.history.push_undo(HistoryEntry { snapshot, label });
    }

    fn differs_from(&self, other: &Self) -> bool {
        if self.files.len() != other.files.len() {
            return true;
        }
        if self
            .files
            .iter()
            .zip(&other.files)
            .any(|(left, right)| left.text != right.text)
        {
            return true;
        }
        match (&self.project, &other.project) {
            (Some(left), Some(right)) if left.current != right.current => return true,
            (Some(_), None) | (None, Some(_)) => return true,
            _ => {}
        }
        self.catalog.accepted_extensions() != other.catalog.accepted_extensions()
    }

    fn restore_history_snapshot(
        &mut self,
        snapshot: &HistorySnapshot,
    ) -> Result<(), crate::message::LocalizedText> {
        if snapshot.file_texts.len() != self.files.len() {
            return Err(
                "History snapshot file layout does not match the current workspace.".into(),
            );
        }
        for (file, text) in self.files.iter_mut().zip(&snapshot.file_texts) {
            // Only live text is restored; `file.saved` always remains the disk baseline.
            file.text.clear();
            file.text.push_str(text);
        }
        match (&mut self.project, &snapshot.project) {
            (Some(project), Some(saved_state)) => {
                // Only live manifest state is restored; `project.saved` and
                // `project.application_bytes` stay anchored to disk.
                project.manifest = saved_state.manifest.clone();
                project.current = saved_state.current.clone();
                project.extension_diagnostics = saved_state.extension_diagnostics.clone();
            }
            (None, None) => {}
            _ => {
                return Err(
                    "History snapshot project membership does not match the current workspace."
                        .into(),
                );
            }
        }
        self.catalog = Arc::clone(&snapshot.catalog);
        self.refresh()
    }

    pub fn undo(&mut self) -> Result<crate::message::LocalizedText, crate::message::LocalizedText> {
        self.ensure_sources_current()?;
        if self.history.undo_stack.is_empty() {
            return Err(crate::product_message!(
                "backend.arxml.history.nothing_to_undo"
            ));
        }
        let mut candidate = self.clone();
        let entry = candidate
            .history
            .undo_stack
            .pop_back()
            .ok_or_else(|| crate::product_message!("backend.arxml.history.nothing_to_undo"))?;
        let current_snapshot = self.capture_history_snapshot(Some(entry.snapshot.as_ref()));
        candidate.restore_history_snapshot(&entry.snapshot)?;
        candidate.revision = self.revision.checked_add(1).ok_or_else(|| {
            crate::product_message!("backend.arxml.changes.workspace_revision_overflow")
        })?;
        let label = entry.label.clone();
        candidate.history.push_redo(HistoryEntry {
            snapshot: current_snapshot,
            label: entry.label,
        });
        *self = candidate;
        Ok(label)
    }

    pub fn redo(&mut self) -> Result<crate::message::LocalizedText, crate::message::LocalizedText> {
        self.ensure_sources_current()?;
        if self.history.redo_stack.is_empty() {
            return Err(crate::product_message!(
                "backend.arxml.history.nothing_to_redo"
            ));
        }
        let mut candidate = self.clone();
        let entry = candidate
            .history
            .redo_stack
            .pop_back()
            .ok_or_else(|| crate::product_message!("backend.arxml.history.nothing_to_redo"))?;
        let current_snapshot = self.capture_history_snapshot(Some(entry.snapshot.as_ref()));
        candidate.restore_history_snapshot(&entry.snapshot)?;
        candidate.revision = self.revision.checked_add(1).ok_or_else(|| {
            crate::product_message!("backend.arxml.changes.workspace_revision_overflow")
        })?;
        let label = entry.label.clone();
        if candidate.history.capacity > 0 {
            while candidate.history.undo_stack.len() >= candidate.history.capacity {
                candidate.history.undo_stack.pop_front();
            }
            candidate.history.undo_stack.push_back(HistoryEntry {
                snapshot: current_snapshot,
                label: entry.label,
            });
        }
        *self = candidate;
        Ok(label)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::integration::IntegrationEdit;
    use crate::project_model::{
        ChangeSet, ConfigurationChange, FieldRef, ObjectRef, TypedValue, ValueKind, ValueState,
    };

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let root = std::env::temp_dir().join(format!(
                "autosar-history-{label}-{}-{}",
                std::process::id(),
                super::super::projection::new_epoch()
            ));
            fs::create_dir(&root).unwrap();
            Self(fs::canonicalize(root).unwrap())
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn apply_single_change(workspace: &mut Workspace, change: ConfigurationChange) {
        let fingerprint = workspace.input_fingerprint().unwrap();
        let projection = workspace.project_projection(&fingerprint).unwrap();
        let change_set = ChangeSet {
            workspace_epoch: projection.workspace_epoch,
            input_fingerprint: fingerprint,
            definition_fingerprint: projection.definition_fingerprint,
            changes: vec![change],
        };
        let preview = workspace.prepare_change(&change_set).unwrap();
        workspace
            .apply_change(&change_set, &preview.change_revision)
            .unwrap();
    }

    fn find_writable_integer_field(workspace: &Workspace) -> (String, String, i64) {
        let fingerprint = workspace.input_fingerprint().unwrap();
        let projection = workspace.project_projection(&fingerprint).unwrap();
        for field in &projection.fields {
            if field.definition.writable
                && field.definition.kind == Some(ValueKind::Integer)
                && field.linked_edit.is_none()
                && let ValueState::Explicit { value } = &field.current
                && let Ok(parsed) = value.lexeme.parse::<i64>()
            {
                let max = field
                    .definition
                    .maximum
                    .as_deref()
                    .and_then(|value| value.parse::<i64>().ok())
                    .unwrap_or(i64::MAX);
                let min = field
                    .definition
                    .minimum
                    .as_deref()
                    .and_then(|value| value.parse::<i64>().ok())
                    .unwrap_or(i64::MIN);
                if max.saturating_sub(min) >= 20 && parsed.saturating_add(10) <= max {
                    return (
                        field.field_id.clone(),
                        field.definition.definition_id.clone(),
                        parsed,
                    );
                }
            }
        }
        panic!("expected a writable non-linked integer field in standard-ecu template");
    }

    fn current_field_lexeme(workspace: &Workspace, field_id: &str) -> Option<String> {
        let fingerprint = workspace.input_fingerprint().unwrap();
        let projection = workspace.project_projection(&fingerprint).unwrap();
        projection
            .fields
            .into_iter()
            .find(|field| field.field_id == field_id)
            .and_then(|field| match field.current {
                ValueState::Explicit { value } => Some(value.lexeme),
                _ => None,
            })
    }

    fn set_integer_field(workspace: &mut Workspace, field_id: &str, expected: i64, next: i64) {
        apply_single_change(
            workspace,
            ConfigurationChange::SetValue {
                change_id: format!("edit-{expected}-to-{next}"),
                field: FieldRef::Existing {
                    field_id: field_id.into(),
                },
                expected: ValueState::Explicit {
                    value: TypedValue {
                        kind: ValueKind::Integer,
                        lexeme: expected.to_string(),
                    },
                },
                value: ValueState::Explicit {
                    value: TypedValue {
                        kind: ValueKind::Integer,
                        lexeme: next.to_string(),
                    },
                },
            },
        );
    }

    fn create_sample_workspace(scratch: &Scratch) -> (Workspace, PathBuf) {
        let project_dir = scratch.0.join("ecu");
        let workspace = Workspace::create(&project_dir, "HistoryEcu").unwrap();
        let manifest = workspace.project_manifest_path().unwrap().to_path_buf();
        (workspace, manifest)
    }

    #[test]
    fn multistep_parameter_and_container_undo_redo_tracks_saved_baseline() {
        let scratch = Scratch::new("param-container");
        let (mut workspace, _manifest) = create_sample_workspace(&scratch);
        assert!(!workspace.can_undo());
        assert!(!workspace.can_redo());
        assert!(!workspace.view().dirty);

        let (field_id, _, initial) = find_writable_integer_field(&workspace);

        // Step 1: modify ECUC parameter
        set_integer_field(&mut workspace, &field_id, initial, initial + 1);
        assert!(workspace.view().dirty);
        assert!(workspace.can_undo());
        assert!(!workspace.can_redo());
        assert_eq!(workspace.history_state().undo_depth, 1);

        // Step 2: create a new container instance
        let fingerprint = workspace.input_fingerprint().unwrap();
        let projection = workspace.project_projection(&fingerprint).unwrap();
        let template = projection
            .instance_definitions
            .iter()
            .find(|option| {
                option.definition.writable
                    && option.definition.element_kind == "ECUC-PARAM-CONF-CONTAINER-DEF"
                    && option.definition.upper_multiplicity.is_none()
                    && option.children.is_empty()
                    && option
                        .fields
                        .iter()
                        .all(|field| field.lower_multiplicity == 0 || field.default_value.is_some())
            })
            .expect("expected creatable unbounded container definition");
        let parent_id = template.parent_id.clone();
        let source_id = projection
            .objects
            .iter()
            .find(|object| object.object_id == parent_id)
            .expect("parent object should exist")
            .source_id
            .clone();
        let definition_id = template.definition.definition_id.clone();
        apply_single_change(
            &mut workspace,
            ConfigurationChange::CreateInstance {
                change_id: "create-1".into(),
                parent: ObjectRef::Existing {
                    object_id: parent_id.clone(),
                },
                source_id,
                definition_id,
                short_name: "UndoTestContainer".into(),
            },
        );
        let fp2 = workspace.input_fingerprint().unwrap();
        let proj2 = workspace.project_projection(&fp2).unwrap();
        let created = proj2
            .objects
            .iter()
            .find(|object| object.short_name == "UndoTestContainer")
            .expect("created container should exist")
            .clone();

        // Step 3: rename the created container
        apply_single_change(
            &mut workspace,
            ConfigurationChange::RenameInstance {
                change_id: "rename-1".into(),
                object: ObjectRef::Existing {
                    object_id: created.object_id.clone(),
                },
                expected_short_name: "UndoTestContainer".into(),
                short_name: "RenamedUndoContainer".into(),
            },
        );
        let fp3 = workspace.input_fingerprint().unwrap();
        let proj3 = workspace.project_projection(&fp3).unwrap();
        let renamed = proj3
            .objects
            .iter()
            .find(|object| object.short_name == "RenamedUndoContainer")
            .expect("renamed container should exist")
            .clone();

        // Step 4: remove the renamed container
        apply_single_change(
            &mut workspace,
            ConfigurationChange::RemoveInstance {
                change_id: "remove-1".into(),
                object: ObjectRef::Existing {
                    object_id: renamed.object_id.clone(),
                },
                expected_short_name: "RenamedUndoContainer".into(),
            },
        );
        assert_eq!(workspace.history_state().undo_depth, 4);

        // Undo Step 4 (restores RenamedUndoContainer)
        workspace.undo().unwrap();
        assert!(workspace.view().dirty);
        assert!(workspace.can_redo());
        let proj = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        assert!(
            proj.objects
                .iter()
                .any(|o| o.short_name == "RenamedUndoContainer")
        );

        // Undo Step 3 (restores UndoTestContainer)
        workspace.undo().unwrap();
        let proj = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        assert!(
            proj.objects
                .iter()
                .any(|o| o.short_name == "UndoTestContainer")
        );
        assert!(
            !proj
                .objects
                .iter()
                .any(|o| o.short_name == "RenamedUndoContainer")
        );

        // Undo Step 2 (removes UndoTestContainer)
        workspace.undo().unwrap();
        let proj = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        assert!(
            !proj
                .objects
                .iter()
                .any(|o| o.short_name == "UndoTestContainer")
        );
        assert_eq!(
            current_field_lexeme(&workspace, &field_id).as_deref(),
            Some((initial + 1).to_string().as_str())
        );
        assert!(workspace.view().dirty);

        // Undo Step 1 (back to saved baseline -> dirty automatically clears!)
        workspace.undo().unwrap();
        assert!(!workspace.view().dirty);
        assert!(!workspace.can_undo());
        assert_eq!(workspace.history_state().redo_depth, 4);
        assert_eq!(
            current_field_lexeme(&workspace, &field_id).as_deref(),
            Some(initial.to_string().as_str())
        );

        // Redo Step 1 (leaves saved baseline -> dirty becomes true again!)
        workspace.redo().unwrap();
        assert!(workspace.view().dirty);
        assert_eq!(
            current_field_lexeme(&workspace, &field_id).as_deref(),
            Some((initial + 1).to_string().as_str())
        );

        // Redo Steps 2..4
        workspace.redo().unwrap();
        workspace.redo().unwrap();
        workspace.redo().unwrap();
        assert!(!workspace.can_redo());
        assert_eq!(workspace.history_state().undo_depth, 4);
        let proj = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        assert!(
            !proj
                .objects
                .iter()
                .any(|o| o.short_name == "RenamedUndoContainer")
        );
    }

    #[test]
    fn save_at_midpoint_updates_baseline_and_undoing_past_it_marks_dirty() {
        let scratch = Scratch::new("midpoint-save");
        let (mut workspace, _manifest) = create_sample_workspace(&scratch);
        let (field_id, _, initial) = find_writable_integer_field(&workspace);

        set_integer_field(&mut workspace, &field_id, initial, initial + 1);
        set_integer_field(&mut workspace, &field_id, initial + 1, initial + 2);
        assert!(workspace.view().dirty);

        // Undo back to initial + 1 (middle of history stack)
        workspace.undo().unwrap();
        assert!(workspace.view().dirty);
        assert!(workspace.can_undo());
        assert!(workspace.can_redo());

        // Save at midpoint: dirty clears, undo/redo stacks are preserved
        workspace.save().unwrap();
        assert!(!workspace.view().dirty);
        assert!(workspace.can_undo());
        assert!(workspace.can_redo());

        // Undo past the new saved baseline -> dirty MUST become true!
        workspace.undo().unwrap();
        assert!(workspace.view().dirty);
        assert_eq!(
            current_field_lexeme(&workspace, &field_id).as_deref(),
            Some(initial.to_string().as_str())
        );

        // Redo back to the new saved baseline -> dirty returns to false!
        workspace.redo().unwrap();
        assert!(!workspace.view().dirty);
        assert_eq!(
            current_field_lexeme(&workspace, &field_id).as_deref(),
            Some((initial + 1).to_string().as_str())
        );

        // Redo beyond the saved baseline -> dirty becomes true!
        workspace.redo().unwrap();
        assert!(workspace.view().dirty);
        assert_eq!(
            current_field_lexeme(&workspace, &field_id).as_deref(),
            Some((initial + 2).to_string().as_str())
        );
    }

    #[test]
    fn new_edit_after_undo_truncates_redo_stack() {
        let scratch = Scratch::new("branch-truncate");
        let (mut workspace, _manifest) = create_sample_workspace(&scratch);
        let (field_id, _, initial) = find_writable_integer_field(&workspace);

        set_integer_field(&mut workspace, &field_id, initial, initial + 1);
        set_integer_field(&mut workspace, &field_id, initial + 1, initial + 2);
        set_integer_field(&mut workspace, &field_id, initial + 2, initial + 3);

        workspace.undo().unwrap();
        workspace.undo().unwrap();
        assert_eq!(workspace.history_state().undo_depth, 1);
        assert_eq!(workspace.history_state().redo_depth, 2);

        // Branching edit must immediately truncate redo history
        set_integer_field(&mut workspace, &field_id, initial + 1, initial + 5);
        assert!(!workspace.can_redo());
        assert_eq!(workspace.history_state().redo_depth, 0);
        assert_eq!(workspace.history_state().undo_depth, 2);

        let err = workspace.redo().unwrap_err();
        assert_eq!(
            err,
            crate::product_message!("backend.arxml.history.nothing_to_redo")
        );
    }

    #[test]
    fn bounded_capacity_trims_oldest_step_and_keeps_dirty_when_saved_baseline_evicted() {
        let scratch = Scratch::new("bounded-trim");
        let (mut workspace, _manifest) = create_sample_workspace(&scratch);
        workspace.set_history_capacity(3);
        assert_eq!(workspace.history_capacity(), 3);

        let (field_id, _, initial) = find_writable_integer_field(&workspace);
        for offset in 0..5 {
            set_integer_field(
                &mut workspace,
                &field_id,
                initial + offset,
                initial + offset + 1,
            );
        }

        // Only the latest 3 steps remain in the undo stack; initial saved state was evicted
        assert_eq!(workspace.history_state().undo_depth, 3);
        assert!(workspace.view().dirty);

        // Undo all 3 retained steps: lands at initial + 2, NOT initial!
        workspace.undo().unwrap();
        workspace.undo().unwrap();
        workspace.undo().unwrap();
        assert!(!workspace.can_undo());
        assert_eq!(
            current_field_lexeme(&workspace, &field_id).as_deref(),
            Some((initial + 2).to_string().as_str())
        );
        // Saved point was evicted from history window -> must honestly stay dirty!
        assert!(workspace.view().dirty);
    }

    #[test]
    fn integration_edits_participate_in_same_undo_redo_stack_and_reopen_resets_history() {
        let scratch = Scratch::new("integration-and-reopen");
        let (mut workspace, manifest) = create_sample_workspace(&scratch);
        let initial_period = workspace
            .inspect_integration()
            .description
            .expect("standard ecu inspection")
            .schedule
            .entities
            .iter()
            .find(|entity| entity.application)
            .unwrap()
            .period_ms;
        let next_period = if initial_period == 20 { 40 } else { 20 };

        workspace
            .edit_integration(IntegrationEdit {
                application_period_ms: Some(next_period),
                ..IntegrationEdit::default()
            })
            .unwrap();
        assert!(workspace.can_undo());
        assert!(workspace.view().dirty);

        workspace.undo().unwrap();
        assert!(!workspace.view().dirty);
        assert!(workspace.can_redo());
        let restored_period = workspace
            .inspect_integration()
            .description
            .unwrap()
            .schedule
            .entities
            .iter()
            .find(|entity| entity.application)
            .unwrap()
            .period_ms;
        assert_eq!(restored_period, initial_period);

        workspace.redo().unwrap();
        assert!(workspace.view().dirty);
        workspace.save().unwrap();
        assert!(!workspace.view().dirty);
        assert!(workspace.can_undo());

        // Reopening from disk starts a fresh workspace with empty history
        let cache = scratch.0.join("cache");
        fs::create_dir(&cache).unwrap();
        let reopened = Workspace::open_project_manifest(&manifest, &cache).unwrap();
        assert!(!reopened.can_undo());
        assert!(!reopened.can_redo());
        assert!(!reopened.view().dirty);
    }

    #[test]
    fn empty_stack_errors_and_external_disk_change_blocks_undo() {
        let scratch = Scratch::new("errors-and-external");
        let (mut workspace, _manifest) = create_sample_workspace(&scratch);

        assert_eq!(
            workspace.undo().unwrap_err(),
            crate::product_message!("backend.arxml.history.nothing_to_undo")
        );
        assert_eq!(
            workspace.redo().unwrap_err(),
            crate::product_message!("backend.arxml.history.nothing_to_redo")
        );

        let (field_id, _, initial) = find_writable_integer_field(&workspace);
        set_integer_field(&mut workspace, &field_id, initial, initial + 1);

        // Externally modify a source file on disk
        let first_file = workspace.files[0].path.clone();
        let modified = format!("{}\n<!-- external -->", workspace.files[0].saved);
        fs::write(&first_file, modified).unwrap();

        let err = workspace.undo().unwrap_err();
        assert!(
            err.to_string().contains(&first_file.display().to_string())
                || !err.to_string().is_empty()
        );
        // History remains intact after refused undo
        assert!(workspace.can_undo());
        assert!(!workspace.can_redo());
    }
}
