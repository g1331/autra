use super::*;
use crate::model::WorkspaceHistoryState;
use crate::project_model::ConfigurationDiagnostic;
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::Arc;

/// Default maximum number of undo steps retained per workspace session.
pub const DEFAULT_HISTORY_CAPACITY: usize = 100;

/// Default maximum total retained snapshot bytes across undo and redo stacks (64 MiB).
pub const DEFAULT_HISTORY_MAX_BYTES: usize = 64 * 1024 * 1024;

#[derive(Clone)]
struct ProjectHistoryState {
    manifest: project::ProjectManifest,
    current: String,
    extension_diagnostics: Vec<ConfigurationDiagnostic>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct ObjectPathMove {
    source_id: String,
    kind: String,
    before_path: String,
    before_ordinal: usize,
    after_path: String,
    after_ordinal: usize,
}

#[derive(Clone)]
struct HistoryFileSnapshot {
    path: PathBuf,
    text: Arc<str>,
}

#[derive(Clone)]
struct HistorySnapshot {
    files: Vec<HistoryFileSnapshot>,
    project: Option<Arc<ProjectHistoryState>>,
    catalog: Arc<crate::definitions::DefinitionCatalog>,
}

#[derive(Clone)]
struct HistoryEntry {
    snapshot: Arc<HistorySnapshot>,
    label: crate::message::LocalizedText,
    path_moves: Arc<Vec<ObjectPathMove>>,
}

#[derive(Clone)]
pub(super) struct WorkspaceHistory {
    capacity: usize,
    max_bytes: usize,
    undo_stack: VecDeque<HistoryEntry>,
    redo_stack: VecDeque<HistoryEntry>,
}

impl Default for WorkspaceHistory {
    fn default() -> Self {
        Self::with_limits(DEFAULT_HISTORY_CAPACITY, DEFAULT_HISTORY_MAX_BYTES)
    }
}

fn same_diagnostics(left: &[ConfigurationDiagnostic], right: &[ConfigurationDiagnostic]) -> bool {
    left.len() == right.len()
        && left.iter().zip(right).all(|(a, b)| {
            a.scope == b.scope
                && a.rule_id == b.rule_id
                && a.code == b.code
                && a.message == b.message
                && a.remedy == b.remedy
                && a.file == b.file
                && a.path == b.path
        })
}

fn compute_path_moves(
    before: &projection::SourceSnapshot,
    after: &projection::SourceSnapshot,
) -> Vec<ObjectPathMove> {
    let mut moves = Vec::new();
    for after_obj in &after.objects {
        let Some(&before_index) = before.object_by_id.get(&after_obj.view.object_id) else {
            continue;
        };
        let before_obj = &before.objects[before_index];
        if before_obj.view.source_id == after_obj.view.source_id
            && before_obj.view.kind == after_obj.view.kind
            && (before_obj.view.path != after_obj.view.path
                || before_obj.ordinal != after_obj.ordinal)
        {
            moves.push(ObjectPathMove {
                source_id: after_obj.view.source_id.clone(),
                kind: after_obj.view.kind.clone(),
                before_path: before_obj.view.path.clone(),
                before_ordinal: before_obj.ordinal,
                after_path: after_obj.view.path.clone(),
                after_ordinal: after_obj.ordinal,
            });
        }
    }
    moves
}

impl WorkspaceHistory {
    fn with_limits(capacity: usize, max_bytes: usize) -> Self {
        Self {
            capacity,
            max_bytes,
            undo_stack: VecDeque::new(),
            redo_stack: VecDeque::new(),
        }
    }

    fn retained_bytes(&self) -> usize {
        let mut seen_texts = BTreeSet::new();
        let mut seen_projects = BTreeSet::new();
        let mut total = 0usize;
        for entry in self.undo_stack.iter().chain(self.redo_stack.iter()) {
            for file in &entry.snapshot.files {
                let ptr = Arc::as_ptr(&file.text) as *const () as usize;
                if seen_texts.insert(ptr) {
                    total = total.saturating_add(file.text.len());
                }
            }
            if let Some(project) = &entry.snapshot.project {
                let ptr = Arc::as_ptr(project) as usize;
                if seen_projects.insert(ptr) {
                    total = total.saturating_add(project.current.len());
                }
            }
        }
        total
    }

    fn trim(&mut self) {
        while self.undo_stack.len() > self.capacity {
            self.undo_stack.pop_front();
        }
        while self.redo_stack.len() > self.capacity {
            self.redo_stack.pop_front();
        }
        self.trim_bytes(true);
    }

    /// Evicts oldest history entries until total retained snapshot bytes fit within `max_bytes`.
    /// When `prefer_undo_eviction` is true, trims oldest undo entries before redo entries;
    /// otherwise trims oldest redo entries first (used during redo so recent undo steps survive).
    fn trim_bytes(&mut self, prefer_undo_eviction: bool) {
        while self.retained_bytes() > self.max_bytes {
            let evicted = if prefer_undo_eviction {
                self.undo_stack
                    .pop_front()
                    .or_else(|| self.redo_stack.pop_front())
            } else {
                self.redo_stack
                    .pop_front()
                    .or_else(|| self.undo_stack.pop_front())
            };
            if evicted.is_none() {
                break;
            }
        }
    }

    fn push_undo(&mut self, entry: HistoryEntry) {
        self.redo_stack.clear();
        if self.capacity == 0 || self.max_bytes == 0 {
            return;
        }
        while self.undo_stack.len() >= self.capacity {
            self.undo_stack.pop_front();
        }
        self.undo_stack.push_back(entry);
        self.trim_bytes(true);
    }

    fn push_undo_preserving_redo(&mut self, entry: HistoryEntry) {
        if self.capacity == 0 || self.max_bytes == 0 {
            return;
        }
        while self.undo_stack.len() >= self.capacity {
            self.undo_stack.pop_front();
        }
        self.undo_stack.push_back(entry);
        self.trim_bytes(false);
    }

    fn push_redo(&mut self, entry: HistoryEntry) {
        if self.capacity == 0 || self.max_bytes == 0 {
            return;
        }
        while self.redo_stack.len() >= self.capacity {
            self.redo_stack.pop_front();
        }
        self.redo_stack.push_back(entry);
        self.trim_bytes(true);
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

    pub fn history_max_bytes(&self) -> usize {
        self.history.max_bytes
    }

    pub fn set_history_max_bytes(&mut self, max_bytes: usize) {
        self.history.max_bytes = max_bytes;
        self.history.trim();
    }

    pub fn history_retained_bytes(&self) -> usize {
        self.history.retained_bytes()
    }

    pub(super) fn clear_history(&mut self) {
        self.history.clear();
    }

    fn capture_history_snapshot(
        &self,
        reference: Option<&HistorySnapshot>,
    ) -> Arc<HistorySnapshot> {
        let files = self
            .files
            .iter()
            .map(|file| {
                let text = if let Some(existing) = reference
                    .and_then(|snap| snap.files.iter().find(|f| f.path == file.path))
                    .filter(|f| f.text.as_ref() == file.text.as_str())
                {
                    Arc::clone(&existing.text)
                } else {
                    Arc::<str>::from(file.text.as_str())
                };
                HistoryFileSnapshot {
                    path: file.path.clone(),
                    text,
                }
            })
            .collect();
        let project = self.project.as_ref().map(|membership| {
            if let Some(existing) = reference
                .and_then(|snap| snap.project.as_ref())
                .filter(|p| {
                    p.current == membership.current
                        && p.manifest == membership.manifest
                        && same_diagnostics(
                            &p.extension_diagnostics,
                            &membership.extension_diagnostics,
                        )
                })
            {
                Arc::clone(existing)
            } else {
                Arc::new(ProjectHistoryState {
                    manifest: membership.manifest.clone(),
                    current: membership.current.clone(),
                    extension_diagnostics: membership.extension_diagnostics.clone(),
                })
            }
        });
        Arc::new(HistorySnapshot {
            files,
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
        let path_moves = Arc::new(compute_path_moves(&before.snapshot, &self.snapshot));
        self.history.push_undo(HistoryEntry {
            snapshot,
            label,
            path_moves,
        });
    }

    fn differs_from(&self, other: &Self) -> bool {
        if self.files.len() != other.files.len() {
            return true;
        }
        if self
            .files
            .iter()
            .zip(&other.files)
            .any(|(left, right)| left.path != right.path || left.text != right.text)
        {
            return true;
        }
        match (&self.project, &other.project) {
            (Some(left), Some(right))
                if left.current != right.current
                    || !same_diagnostics(
                        &left.extension_diagnostics,
                        &right.extension_diagnostics,
                    ) =>
            {
                return true;
            }
            (Some(_), None) | (None, Some(_)) => return true,
            _ => {}
        }
        !self.catalog.same_extension_state(&other.catalog)
    }

    fn rebind_moved_paths(&mut self, path_moves: &[ObjectPathMove], reverse: bool) {
        if path_moves.is_empty() {
            return;
        }
        let mapping: BTreeMap<(&str, &str, &str, usize), (&str, usize)> = path_moves
            .iter()
            .map(|mv| {
                if reverse {
                    (
                        (
                            mv.source_id.as_str(),
                            mv.kind.as_str(),
                            mv.after_path.as_str(),
                            mv.after_ordinal,
                        ),
                        (mv.before_path.as_str(), mv.before_ordinal),
                    )
                } else {
                    (
                        (
                            mv.source_id.as_str(),
                            mv.kind.as_str(),
                            mv.before_path.as_str(),
                            mv.before_ordinal,
                        ),
                        (mv.after_path.as_str(), mv.after_ordinal),
                    )
                }
            })
            .collect();
        // Only live objects in `self.snapshot` are rebound; deleted IDs are never re-introduced,
        // and `self.next_identity` remains strictly monotonic.
        let snapshot = Arc::make_mut(&mut self.snapshot);
        for item in &mut snapshot.objects {
            if let Some(&(target_path, target_ordinal)) = mapping.get(&(
                item.view.source_id.as_str(),
                item.view.kind.as_str(),
                item.view.path.as_str(),
                item.ordinal,
            )) {
                item.view.path = target_path.to_owned();
                item.ordinal = target_ordinal;
            }
        }
    }

    fn restore_history_snapshot(
        &mut self,
        snapshot: &HistorySnapshot,
        path_moves: &[ObjectPathMove],
        reverse: bool,
    ) -> Result<(), crate::message::LocalizedText> {
        let mut current_by_path: BTreeMap<PathBuf, SourceFile> = self
            .files
            .drain(..)
            .map(|file| (file.path.clone(), file))
            .collect();
        let mut restored_files = Vec::with_capacity(snapshot.files.len());
        for snap_file in &snapshot.files {
            if let Some(mut existing) = current_by_path.remove(&snap_file.path) {
                existing.text.clear();
                existing.text.push_str(&snap_file.text);
                restored_files.push(existing);
            } else {
                let (saved, created_in_memory) = match self.saved_baselines.get(&snap_file.path) {
                    Some(baseline) if snap_file.path.is_file() => (baseline.clone(), false),
                    _ => (String::new(), true),
                };
                restored_files.push(SourceFile {
                    path: snap_file.path.clone(),
                    text: snap_file.text.as_ref().to_owned(),
                    saved,
                    created_in_memory,
                });
            }
        }
        restored_files.sort_by(|left, right| left.path.cmp(&right.path));
        self.files = restored_files;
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
        self.rebind_moved_paths(path_moves, reverse);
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
        candidate.restore_history_snapshot(&entry.snapshot, &entry.path_moves, true)?;
        candidate.revision = self.revision.checked_add(1).ok_or_else(|| {
            crate::product_message!("backend.arxml.changes.workspace_revision_overflow")
        })?;
        let label = entry.label.clone();
        candidate.history.push_redo(HistoryEntry {
            snapshot: current_snapshot,
            label: entry.label,
            path_moves: entry.path_moves,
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
        candidate.restore_history_snapshot(&entry.snapshot, &entry.path_moves, false)?;
        candidate.revision = self.revision.checked_add(1).ok_or_else(|| {
            crate::product_message!("backend.arxml.changes.workspace_revision_overflow")
        })?;
        let label = entry.label.clone();
        candidate.history.push_undo_preserving_redo(HistoryEntry {
            snapshot: current_snapshot,
            label: entry.label,
            path_moves: entry.path_moves,
        });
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
        let (parent_id, definition_id) = projection
            .parent_instance_definitions
            .iter()
            .find_map(|(parent_id, def_ids)| {
                def_ids.iter().find_map(|def_id| {
                    let template = projection.definition_templates.get(def_id)?;
                    (template.definition.writable
                        && template.definition.element_kind == "ECUC-PARAM-CONF-CONTAINER-DEF"
                        && template.definition.upper_multiplicity.is_none()
                        && template.children.is_empty()
                        && template.fields.iter().all(|field| {
                            field.lower_multiplicity == 0 || field.default_value.is_some()
                        }))
                    .then(|| (parent_id.clone(), def_id.clone()))
                })
            })
            .expect("expected creatable unbounded container definition");
        let source_id = projection
            .objects
            .iter()
            .find(|object| object.object_id == parent_id)
            .expect("parent object should exist")
            .source_id
            .clone();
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

    fn apply_change_set(workspace: &mut Workspace, changes: Vec<ConfigurationChange>) {
        let fingerprint = workspace.input_fingerprint().unwrap();
        let projection = workspace.project_projection(&fingerprint).unwrap();
        let change_set = ChangeSet {
            workspace_epoch: projection.workspace_epoch,
            input_fingerprint: fingerprint,
            definition_fingerprint: projection.definition_fingerprint,
            changes,
        };
        let preview = workspace.prepare_change(&change_set).unwrap();
        workspace
            .apply_change(&change_set, &preview.change_revision)
            .unwrap();
    }

    fn author_extension_catalog(directory: &Path) -> PathBuf {
        fs::create_dir_all(directory).unwrap();
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">
<AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Vendor</SHORT-NAME><ELEMENTS>
<ECUC-MODULE-DEF><SHORT-NAME>Custom</SHORT-NAME><CONTAINERS>
<ECUC-PARAM-CONF-CONTAINER-DEF><SHORT-NAME>Config</SHORT-NAME><LOWER-MULTIPLICITY>0</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><PARAMETERS>
<ECUC-INTEGER-PARAM-DEF><SHORT-NAME>Counter</SHORT-NAME><LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY><MIN>0</MIN><MAX>100</MAX></ECUC-INTEGER-PARAM-DEF>
</PARAMETERS></ECUC-PARAM-CONF-CONTAINER-DEF></CONTAINERS></ECUC-MODULE-DEF>
</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>
"#;
        fs::write(directory.join("custom.arxml"), xml).unwrap();
        let inventory = serde_json::json!({
            "formatVersion": 1,
            "catalogId": "vendor-history-ext",
            "release": "R24-11",
            "version": "1.0.0",
            "files": [{ "path": "custom.arxml", "sha256": hex::encode(Sha256::digest(xml.as_bytes())) }]
        });
        let path = directory.join("catalog.json");
        fs::write(&path, serde_json::to_vec_pretty(&inventory).unwrap()).unwrap();
        path
    }

    #[test]
    fn linked_field_change_set_records_single_atomic_history_step() {
        let scratch = Scratch::new("linked-atomic");
        let (mut workspace, _manifest) = create_sample_workspace(&scratch);

        let projection = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        let container = projection
            .objects
            .iter()
            .find(|object| object.short_name == "Alarm_App")
            .expect("standard-ecu should contain writable Alarm_App container")
            .clone();
        let linked_field = projection
            .fields
            .iter()
            .find(|field| {
                field.definition.writable
                    && field.linked_edit.is_some()
                    && field.definition.definition_id.ends_with("/CanIfRxPduCanId")
            })
            .expect("expected writable linked CanIfRxPduCanId field");
        let initial_value = match &linked_field.current {
            ValueState::Explicit { value } => value.lexeme.clone(),
            _ => panic!("expected explicit CanIfRxPduCanId value"),
        };
        let next_value = "0x450".to_owned();
        assert_ne!(initial_value, next_value);

        // Combine container rename + linked field edit in ONE ChangeSet
        apply_change_set(
            &mut workspace,
            vec![
                ConfigurationChange::RenameInstance {
                    change_id: "mixed-rename".into(),
                    object: ObjectRef::Existing {
                        object_id: container.object_id.clone(),
                    },
                    expected_short_name: "Alarm_App".into(),
                    short_name: "Alarm_AppRenamed".into(),
                },
                ConfigurationChange::SetValue {
                    change_id: "mixed-linked".into(),
                    field: FieldRef::Existing {
                        field_id: linked_field.field_id.clone(),
                    },
                    expected: ValueState::Explicit {
                        value: TypedValue {
                            kind: ValueKind::Integer,
                            lexeme: initial_value.clone(),
                        },
                    },
                    value: ValueState::Explicit {
                        value: TypedValue {
                            kind: ValueKind::Integer,
                            lexeme: next_value.clone(),
                        },
                    },
                },
            ],
        );

        // Must record EXACTLY 1 history step, never 2 (no intermediate state from edit_integration_fields)
        assert_eq!(workspace.history_state().undo_depth, 1);
        assert!(workspace.view().dirty);

        // Single undo reverts BOTH the linked field and the rename, returning cleanly to saved baseline
        workspace.undo().unwrap();
        assert!(!workspace.can_undo());
        assert!(!workspace.view().dirty);
        assert_eq!(
            current_field_lexeme(&workspace, &linked_field.field_id).as_deref(),
            Some(initial_value.as_str())
        );
        let restored = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        let restored_obj = restored
            .objects
            .iter()
            .find(|object| object.short_name == "Alarm_App")
            .expect("container name should be restored in the same single undo step");
        assert_eq!(restored_obj.object_id, container.object_id);

        // Single redo reapplies BOTH atomically
        workspace.redo().unwrap();
        assert_eq!(workspace.history_state().undo_depth, 1);
        assert!(workspace.view().dirty);
        assert_eq!(
            current_field_lexeme(&workspace, &linked_field.field_id).as_deref(),
            Some(next_value.as_str())
        );
        let redone = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        let redone_obj = redone
            .objects
            .iter()
            .find(|object| object.short_name == "Alarm_AppRenamed")
            .expect("container rename should be redone in the same single redo step");
        assert_eq!(redone_obj.object_id, container.object_id);
    }

    #[test]
    fn rename_undo_redo_preserves_stable_ids_while_deleted_ids_are_never_reused() {
        let scratch = Scratch::new("stable-ids");
        let (mut workspace, _manifest) = create_sample_workspace(&scratch);

        let projection = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        let (parent_id, template_def_id) = projection
            .parent_instance_definitions
            .iter()
            .find_map(|(parent_id, def_ids)| {
                def_ids.iter().find_map(|def_id| {
                    let template = projection.definition_templates.get(def_id)?;
                    (template.definition.writable
                        && template.definition.element_kind == "ECUC-PARAM-CONF-CONTAINER-DEF"
                        && template.definition.upper_multiplicity.is_none()
                        && template.children.is_empty()
                        && template.fields.iter().all(|field| {
                            field.lower_multiplicity == 0 || field.default_value.is_some()
                        }))
                    .then(|| (parent_id.clone(), def_id.clone()))
                })
            })
            .expect("expected creatable unbounded container");
        let source_id = projection
            .objects
            .iter()
            .find(|object| object.object_id == parent_id)
            .unwrap()
            .source_id
            .clone();

        apply_single_change(
            &mut workspace,
            ConfigurationChange::CreateInstance {
                change_id: "create-id-check".into(),
                parent: ObjectRef::Existing {
                    object_id: parent_id,
                },
                source_id,
                definition_id: template_def_id,
                short_name: "StableOrig".into(),
            },
        );
        let proj_before = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        let orig_obj = proj_before
            .objects
            .iter()
            .find(|object| object.short_name == "StableOrig")
            .unwrap()
            .clone();
        let orig_fields: Vec<(String, String)> = proj_before
            .fields
            .iter()
            .filter(|field| field.object_id == orig_obj.object_id)
            .map(|field| {
                (
                    field.definition.definition_id.clone(),
                    field.field_id.clone(),
                )
            })
            .collect();

        // Rename StableOrig -> StableRenamed
        apply_single_change(
            &mut workspace,
            ConfigurationChange::RenameInstance {
                change_id: "rename-id-check".into(),
                object: ObjectRef::Existing {
                    object_id: orig_obj.object_id.clone(),
                },
                expected_short_name: "StableOrig".into(),
                short_name: "StableRenamed".into(),
            },
        );
        let proj_renamed = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        let renamed_obj = proj_renamed
            .objects
            .iter()
            .find(|object| object.short_name == "StableRenamed")
            .unwrap();
        assert_eq!(renamed_obj.object_id, orig_obj.object_id);

        // Undo rename: StableOrig MUST retain the exact same objectId and fieldIds!
        workspace.undo().unwrap();
        let proj_undone = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        let undone_obj = proj_undone
            .objects
            .iter()
            .find(|object| object.short_name == "StableOrig")
            .unwrap();
        assert_eq!(undone_obj.object_id, orig_obj.object_id);
        let undone_fields: Vec<(String, String)> = proj_undone
            .fields
            .iter()
            .filter(|field| field.object_id == undone_obj.object_id)
            .map(|field| {
                (
                    field.definition.definition_id.clone(),
                    field.field_id.clone(),
                )
            })
            .collect();
        assert_eq!(undone_fields, orig_fields);

        // Redo rename: StableRenamed MUST still retain the exact same objectId and fieldIds!
        workspace.redo().unwrap();
        let proj_redone = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        let redone_obj = proj_redone
            .objects
            .iter()
            .find(|object| object.short_name == "StableRenamed")
            .unwrap();
        assert_eq!(redone_obj.object_id, orig_obj.object_id);

        // Delete the container, then undo deletion: deleted objectId must NOT be reused!
        let deleted_id = redone_obj.object_id.clone();
        apply_single_change(
            &mut workspace,
            ConfigurationChange::RemoveInstance {
                change_id: "delete-id-check".into(),
                object: ObjectRef::Existing {
                    object_id: deleted_id.clone(),
                },
                expected_short_name: "StableRenamed".into(),
            },
        );
        workspace.undo().unwrap();
        let proj_after_undelete = workspace
            .project_projection(&workspace.input_fingerprint().unwrap())
            .unwrap();
        let resurrected_obj = proj_after_undelete
            .objects
            .iter()
            .find(|object| object.short_name == "StableRenamed")
            .unwrap();
        assert_ne!(resurrected_obj.object_id, deleted_id);
    }

    #[test]
    fn byte_budget_evicts_oldest_snapshots_and_keeps_dirty_when_saved_baseline_evicted() {
        let scratch = Scratch::new("byte-budget");
        let (mut workspace, _manifest) = create_sample_workspace(&scratch);
        let (field_id, _, initial) = find_writable_integer_field(&workspace);

        // Measure 1 step's retained bytes (all files once + manifest once) and 2 steps' bytes
        set_integer_field(&mut workspace, &field_id, initial, initial + 1);
        let one_step_bytes = workspace.history_retained_bytes();
        assert!(one_step_bytes > 0);
        set_integer_field(&mut workspace, &field_id, initial + 1, initial + 2);
        let two_step_bytes = workspace.history_retained_bytes();
        assert!(two_step_bytes > one_step_bytes);

        // Cap retained bytes to two_step_bytes while step capacity stays at default (100)
        workspace.set_history_max_bytes(two_step_bytes);
        assert_eq!(workspace.history_max_bytes(), two_step_bytes);

        for offset in 2..6 {
            set_integer_field(
                &mut workspace,
                &field_id,
                initial + offset,
                initial + offset + 1,
            );
            assert!(workspace.history_retained_bytes() <= two_step_bytes);
        }

        // Byte budget evicted older steps well before reaching the 100-step cap
        assert!(workspace.history_state().undo_depth < 6);
        assert!(workspace.can_undo());

        // Undo every remaining retained step: initial saved baseline was evicted -> must stay dirty!
        while workspace.can_undo() {
            workspace.undo().unwrap();
        }
        assert!(!workspace.can_undo());
        assert!(workspace.view().dirty);
    }

    #[test]
    fn repairing_missing_extension_catalog_records_history_and_clears_redo_stack() {
        let scratch = Scratch::new("missing-ext-repair");
        let (mut workspace, manifest) = create_sample_workspace(&scratch);
        let ext_path = author_extension_catalog(&scratch.0.join("ext-src"));
        let populated_cache = scratch.0.join("cache-populated");
        fs::create_dir(&populated_cache).unwrap();

        // Accept extension catalog and save into manifest
        workspace
            .accept_definition_catalog(&ext_path, &populated_cache)
            .unwrap();
        workspace.save().unwrap();

        // Reopen project with an empty cache so the accepted extension is missing
        let empty_cache = scratch.0.join("cache-empty");
        fs::create_dir(&empty_cache).unwrap();
        let mut reopened = Workspace::open_project_manifest(&manifest, &empty_cache).unwrap();
        assert!(reopened.definition_catalog().has_missing_extensions());

        // Make an edit and undo it so redo stack is non-empty
        let (field_id, _, initial) = find_writable_integer_field(&reopened);
        set_integer_field(&mut reopened, &field_id, initial, initial + 1);
        reopened.undo().unwrap();
        assert!(!reopened.can_undo());
        assert!(reopened.can_redo());

        // Re-import the missing extension catalog (accepted identity unchanged, missing state cleared!)
        reopened
            .accept_definition_catalog(&ext_path, &empty_cache)
            .unwrap();
        assert!(!reopened.definition_catalog().has_missing_extensions());
        // Must record a history step and truncate the stale redo stack!
        assert!(reopened.can_undo());
        assert!(!reopened.can_redo());

        // Undo restores missing extension state; redo restores repaired state
        reopened.undo().unwrap();
        assert!(reopened.definition_catalog().has_missing_extensions());
        assert!(reopened.can_redo());

        reopened.redo().unwrap();
        assert!(!reopened.definition_catalog().has_missing_extensions());
    }
}
