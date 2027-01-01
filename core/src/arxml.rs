#![cfg_attr(
    not(test),
    deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

use crate::LocalizedText;
use crate::model::{FileView, Issue, SavePreview, SavePreviewFile, Severity, WorkspaceView};
use roxmltree::{Document, Node};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

mod application;
pub mod assembly;
mod changes;
pub mod diagnostics;
pub mod gateway;
mod history;
mod index;
mod integration_editor;
mod persistence;
mod project;
mod projection;

pub(crate) fn opaque_value_mentions_path(value: &str, path: &str) -> bool {
    let name = |b: &u8| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-');
    value.match_indices(path).any(|(start, _)| {
        !value.as_bytes()[..start]
            .last()
            .is_some_and(|b| name(b) || *b == b'/')
            && !value.as_bytes().get(start + path.len()).is_some_and(name)
    })
}
mod remediations;
pub(crate) use projection::is_product_sd_reference;
mod variants;

pub use history::{DEFAULT_HISTORY_CAPACITY, DEFAULT_HISTORY_MAX_BYTES};
pub use variants::*;
mod xml;

pub use application::{ApplicationInitializationOutcome, ApplicationInitializationPreview};

pub use project::{
    AUTRA_EXTENSION, ApplicationInput, DEFAULT_GITIGNORE, DeliveryMode, ExternalSdkBinding,
    GITIGNORE_FILE, GenerationInputSnapshot, GenerationSnapshot, ProjectCreationPreview,
    ProjectDeliveryDefaults, ProjectFilePreview, ProjectInput, ProjectManifest,
    autra_manifest_file_name, is_project_manifest_file_name, resolve_project_manifest_path,
};
pub(crate) use project::{
    build_and_validate_preview, parse_project_manifest, publish as publish_preview,
    read_bounded as read_bounded_file, safe_path,
};

pub use persistence::{
    ExternalReloadMode, ExternalReloadResult, ExternalSourceChange, ExternalSourceCheck,
    ExternalSourceKind, PreparedSave, SaveFailure,
};

use persistence::{Patch, apply_patches, patch_text};
pub(crate) use xml::valid_name;
use xml::{child_text, definition, path_of};

const NS: &str = "http://autosar.org/schema/r4.0";

#[derive(Clone)]
struct SourceFile {
    path: PathBuf,
    text: String,
    saved: String,
    created_in_memory: bool,
}

impl SourceFile {
    fn is_dirty(&self) -> bool {
        self.created_in_memory || self.text != self.saved
    }
}

pub(crate) struct NewWorkspaceSource {
    pub path: PathBuf,
    pub relative_manifest_path: String,
    pub role_hint: String,
    pub text: String,
}

#[derive(Clone)]
pub struct Workspace {
    files: Vec<SourceFile>,
    saved_baselines: BTreeMap<PathBuf, String>,
    issues: Vec<Issue>,
    integration_input_root: Option<PathBuf>,
    catalog: std::sync::Arc<crate::definitions::DefinitionCatalog>,
    snapshot: std::sync::Arc<projection::SourceSnapshot>,
    epoch: String,
    next_identity: u64,
    revision: u64,
    project: Option<project::ProjectMembership>,
    history: history::WorkspaceHistory,
}

impl Workspace {
    pub fn definition_fingerprint(&self) -> Result<String, crate::message::LocalizedText> {
        crate::rules::rule_set_identity()?;
        Ok(self.snapshot.definition_fingerprint.clone())
    }

    pub fn verify_saved_sources(&self) -> Result<(), crate::message::LocalizedText> {
        if self.files.iter().any(SourceFile::is_dirty)
            || self
                .project
                .as_ref()
                .is_some_and(|project| project.current != project.saved)
        {
            return Err(crate::product_message!("backend.arxml.save_before_handoff"));
        }
        self.ensure_sources_current()
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }
}

fn integration_errors(
    diagnostics: Vec<crate::integration::PlanDiagnostic>,
) -> crate::message::LocalizedText {
    crate::message::LocalizedText::messages(diagnostics.into_iter().map(|diagnostic| {
        crate::message::LocalizedText::messages([
            crate::product_message!(
                "backend.arxml.integration_diagnostic_context",
                "code" => &diagnostic.code,
                "category" => serde_json::to_string(&diagnostic.category).unwrap_or_default(),
                "file" => diagnostic.file.as_deref().unwrap_or_default(),
                "object" => diagnostic.object.as_deref().unwrap_or_default()
            ),
            diagnostic.message,
            diagnostic.remedy,
        ])
    }))
}

fn load_sources(files: Vec<PathBuf>) -> Result<Workspace, crate::message::LocalizedText> {
    load_sources_with(files, |_| {})
}

fn load_sources_with(
    files: Vec<PathBuf>,
    initialize: impl FnOnce(&mut Workspace),
) -> Result<Workspace, crate::message::LocalizedText> {
    if files.is_empty() {
        return Err(crate::product_message!(
            "backend.arxml.input_files_required"
        ));
    }
    let mut sources = Vec::new();
    let mut unique = BTreeSet::new();
    for path in files {
        let selected = if path.is_absolute() {
            path.clone()
        } else {
            std::env::current_dir()
                .map_err(|e| e.to_string())?
                .join(&path)
        };
        if selected
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
        {
            return Err(crate::product_message!(
                "backend.arxml.source_parent_traversal",
                "path" => path.display()
            ));
        }
        for ancestor in selected.ancestors() {
            let metadata = fs::symlink_metadata(ancestor).map_err(|e| {
                crate::message::LocalizedText::messages([
                    crate::product_message!(
                        "backend.arxml.source_unreadable",
                        "path" => path.display()
                    ),
                    format!("{}: {e}", ancestor.display()).into(),
                ])
            })?;
            #[cfg(windows)]
            let linked = {
                use std::os::windows::fs::MetadataExt;
                metadata.file_attributes() & 0x400 != 0
            };
            #[cfg(not(windows))]
            let linked = metadata.file_type().is_symlink();
            if linked {
                return Err(crate::product_message!(
                    "backend.arxml.source_link_rejected",
                    "path" => ancestor.display()
                ));
            }
        }
        let path = fs::canonicalize(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        if !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("arxml"))
            || !unique.insert(path.to_string_lossy().to_uppercase())
        {
            return Err(crate::product_message!(
                "backend.arxml.unique_arxml_required",
                "path" => path.display()
            ));
        }
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 50 * 1024 * 1024 {
            return Err(crate::product_message!(
                "backend.arxml.arxml_size_limit",
                "path" => path.display()
            ));
        }
        let text = String::from_utf8(project::read_bounded(&path)?).map_err(|e| {
            crate::message::LocalizedText::messages([
                crate::product_message!(
                    "backend.arxml.utf8_arxml_required",
                    "path" => path.display()
                ),
                e.to_string().into(),
            ])
        })?;
        if text.contains("<!DOCTYPE") || text.contains("<!ENTITY") {
            return Err(crate::product_message!(
                "backend.arxml.xml_declarations_rejected",
                "path" => path.display()
            ));
        }
        let doc = Document::parse(&text).map_err(|e| format!("{}: {e}", path.display()))?;
        if doc.root_element().tag_name().namespace() != Some(NS)
            || doc.root_element().tag_name().name() != "AUTOSAR"
        {
            return Err(crate::product_message!(
                "backend.arxml.autosar_document_required",
                "path" => path.display()
            ));
        }
        sources.push(SourceFile {
            path,
            saved: text.clone(),
            text,
            created_in_memory: false,
        });
    }
    sources.sort_by(|a, b| a.path.cmp(&b.path));
    let saved_baselines = sources
        .iter()
        .map(|file| (file.path.clone(), file.saved.clone()))
        .collect();
    let mut workspace = Workspace {
        files: sources,
        saved_baselines,
        issues: Vec::new(),
        integration_input_root: None,
        catalog: std::sync::Arc::new(crate::definitions::DefinitionCatalog::builtin()?),
        snapshot: std::sync::Arc::new(projection::SourceSnapshot::default()),
        epoch: projection::new_epoch(),
        next_identity: 0,
        revision: 0,
        project: None,
        history: history::WorkspaceHistory::default(),
    };
    // Membership and its accepted catalogue belong to the first validated snapshot.
    initialize(&mut workspace);
    workspace.refresh()?;
    Ok(workspace)
}

impl Workspace {
    pub fn create(directory: &Path, name: &str) -> Result<Self, crate::message::LocalizedText> {
        let preview = Self::preview_project_creation(directory, name, "standard-ecu")?;
        Self::create_project_previewed(&preview)
    }

    pub fn with_app_scaffold(mut self) -> Result<Self, crate::LocalizedText> {
        let preview = self.preview_application_initialization()?;
        self.initialize_application_previewed(&preview)?;
        Ok(self)
    }

    /// Build on the standard ECU so the demo follows the same linked edits and
    /// application ownership rules as an ordinary user project.
    pub fn create_demo_ecu(directory: &Path) -> Result<Self, crate::LocalizedText> {
        use diagnostics::{DemEventRequest, DiagnosticChange};

        let preview = Self::preview_project_creation(directory, "DemoEcu", "demo-ecu")?;
        let mut ecu = Self::create_project_previewed(&preview)?;
        ecu.apply_diagnostic_change(
            &DiagnosticChange::Event(DemEventRequest {
                name: "DemoFault".into(),
                dtc: "0x001234".into(),
                ..Default::default()
            }),
            None,
        )?;
        ecu.save()?;
        // Start the user's undo history at the saved demo baseline.
        Self::open_project_manifest(directory, directory)?.with_app_scaffold()
    }

    pub fn open(paths: Vec<PathBuf>) -> Result<Self, crate::message::LocalizedText> {
        load_sources(paths)
    }

    pub fn view(&self) -> WorkspaceView {
        WorkspaceView {
            integration_candidate: self.snapshot.integration_candidate,
            application_initialized: self
                .project
                .as_ref()
                .is_some_and(|project| !project.manifest.application_inputs.is_empty()),
            name: self.display_name(),
            files: self
                .files
                .iter()
                .map(|file| FileView {
                    path: file.path.display().to_string(),
                    // Sources change only through validated structured edits.
                    readonly: true,
                    retained_count: Document::parse(&file.text)
                        .map(|d| {
                            d.descendants()
                                .filter(|n| {
                                    n.is_element()
                                        && n.parent_element()
                                            .is_some_and(|p| p.tag_name().name() == "ELEMENTS")
                                        && !matches!(
                                            n.tag_name().name(),
                                            "I-SIGNAL-I-PDU" | "ECUC-MODULE-CONFIGURATION-VALUES"
                                        )
                                })
                                .count()
                        })
                        .unwrap_or(0),
                })
                .collect(),
            issues: self.issues.clone(),
            dirty: self.is_dirty(),
        }
    }

    fn integration_sources(
        &self,
    ) -> Result<Vec<crate::integration::InputSource>, Vec<crate::integration::PlanDiagnostic>> {
        self.ensure_sources_current().map_err(|error| {
            vec![crate::integration::PlanDiagnostic {
                category: crate::integration::DiagnosticCategory::Input,
                code: "SOURCE_CHANGED".into(),
                file: None,
                object: None,
                message: error,
                remedy: crate::product_message!("backend.arxml.reopen_inputs_remedy"),
            }]
        })?;
        self.integration_source_snapshot()
    }

    fn integration_source_snapshot(
        &self,
    ) -> Result<Vec<crate::integration::InputSource>, Vec<crate::integration::PlanDiagnostic>> {
        use crate::integration::{DiagnosticCategory, InputSource, PlanDiagnostic};
        let issue = |code: &str, message: crate::message::LocalizedText| {
            vec![PlanDiagnostic {
                category: DiagnosticCategory::Input,
                code: code.into(),
                file: None,
                object: None,
                message,
                remedy: crate::product_message!("backend.arxml.reopen_inputs_remedy"),
            }]
        };
        let mut root = self
            .integration_input_root
            .as_deref()
            .or_else(|| self.files.first().and_then(|file| file.path.parent()))
            .ok_or_else(|| {
                issue(
                    "INPUT_MISSING",
                    crate::product_message!("backend.arxml.input_directory_missing"),
                )
            })?;
        while !self
            .files
            .iter()
            .all(|file| file.path.strip_prefix(root).is_ok())
        {
            if self.integration_input_root.is_some() {
                return Err(issue(
                    "SOURCE_IDENTITY",
                    crate::product_message!("backend.arxml.source_outside_input_root"),
                ));
            }
            root = root.parent().ok_or_else(|| {
                issue(
                    "SOURCE_IDENTITY",
                    crate::product_message!("backend.arxml.portable_input_root_required"),
                )
            })?;
        }
        let sources: Vec<_> = self
            .files
            .iter()
            .map(|file| {
                let relative = file
                    .path
                    .strip_prefix(root)
                    .map_err(|error| issue("SOURCE_IDENTITY", error.to_string().into()))?;
                let logical = relative
                    .to_str()
                    .ok_or_else(|| {
                        issue(
                            "SOURCE_IDENTITY",
                            crate::product_message!("backend.arxml.source_identity_utf8_required"),
                        )
                    })?
                    .replace('\\', "/");
                InputSource::new(logical, file.text.as_bytes().to_vec())
                    .map_err(|issue| vec![*issue])
            })
            .collect::<Result<_, _>>()?;
        self.resolve_project_sources(sources)
    }

    // Definition validation is independent of the absolute file names except
    // for diagnostic locations. Only reuse a clean result for the exact same
    // ordered bytes and catalog. Resolved variants and other catalogs revalidate.
    pub(crate) fn definitions_clean_for(
        &self,
        sources: &[crate::integration::InputSource],
        catalog: &crate::definitions::DefinitionCatalog,
    ) -> bool {
        !self.is_layered_project()
            && std::ptr::eq(catalog, self.catalog.as_ref())
            && self.snapshot.rule_fault.is_none()
            && self
                .snapshot
                .validation
                .iter()
                .any(|scope| scope.scope == crate::project_model::ValidationScope::Definition)
            && self
                .snapshot
                .validation
                .iter()
                .all(|scope| scope.diagnostics.is_empty())
            && self
                .files
                .iter()
                .map(|file| file.text.as_bytes())
                .eq(sources.iter().map(crate::integration::InputSource::bytes))
    }

    pub(crate) fn checked_composition(
        &self,
    ) -> Option<std::sync::Arc<crate::integration::CompositionInputs>> {
        self.snapshot.composition.clone()
    }

    pub fn integration_plan(
        &self,
    ) -> Result<crate::integration::ValidatedIntegrationPlan, Vec<crate::integration::PlanDiagnostic>>
    {
        self.integration_plan_for_catalog(&self.catalog)
    }

    pub fn validate(&mut self) -> Result<WorkspaceView, crate::message::LocalizedText> {
        self.refresh()?;
        self.issues = self.validation_issues()?;
        Ok(self.view())
    }

    pub(crate) fn validation_issues(&self) -> Result<Vec<Issue>, crate::message::LocalizedText> {
        self.ensure_sources_current()?;
        Ok(self.snapshot.explicit_issues.clone())
    }

    fn reference_checks(
        &self,
        documents: &[Document<'_>],
        names: &[crate::xml_paths::NamedPaths],
    ) -> (UnresolvedRefCounts, Vec<Issue>) {
        let paths: std::collections::HashSet<_> =
            names.iter().flat_map(|index| index.named_paths()).collect();
        let mut issues = Vec::new();
        let mut unresolved = UnresolvedRefCounts::new();
        for (file_idx, (file, doc)) in self.files.iter().zip(documents).enumerate() {
            // The replacement key historically uses nonempty trimmed text
            // from the first SHORT-NAME regardless of namespace. Explicit diagnostics
            // use the workspace's namespace-aware literal paths instead.
            let owners = std::cell::LazyCell::new(|| {
                crate::xml_paths::NamedPaths::new(doc, |node| {
                    node.children()
                        .find(|c| c.is_element() && c.tag_name().name() == "SHORT-NAME")
                        .and_then(|c| c.text())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                })
            });
            for node in doc.descendants().filter(Node::is_element) {
                let tag = node.tag_name().name();
                let explicit = tag.ends_with("-REF") && tag != "DEFINITION-REF";
                let product = projection::is_product_sd_reference(node);
                if !explicit && !tag.ends_with("-TREF") && !product {
                    continue;
                }
                let Some(reference) = node.text().map(str::trim).filter(|r| {
                    r.starts_with('/')
                        && !r.starts_with("/AUTOSAR/EcucDefs/")
                        && !paths.contains(*r)
                }) else {
                    continue;
                };
                let key = unresolved_key(node, file_idx, owners.path(node), reference, product);
                *unresolved.entry(key).or_insert(0) += 1;
                if explicit {
                    issues.push(Issue {
                        file: Some(file.path.display().to_string()),
                        ..Issue::error(
                            "UNRESOLVED_REF",
                            crate::product_message!(
                                "backend.arxml.unresolved_reference",
                                "reference" => reference
                            ),
                            Some(
                                names[file_idx]
                                    .path(node.parent_element().unwrap_or(node))
                                    .to_owned(),
                            ),
                        )
                    });
                }
            }
            for node in doc
                .descendants()
                .filter(|n| n.is_element() && n.tag_name().name() == "VARIATION-POINT")
            {
                if node.ancestors().any(|ancestor| {
                    matches!(
                        ancestor.tag_name().name(),
                        "I-SIGNAL-I-PDU" | "ECUC-MODULE-CONFIGURATION-VALUES"
                    )
                }) {
                    issues.push(Issue {
                        severity: Severity::Warning,
                        code: "VARIANT_DEPENDENCY".into(),
                        message: crate::product_message!("backend.arxml.unresolved_variant"),
                        path: Some(names[file_idx].path(node).to_owned()),
                        file: Some(file.path.display().to_string()),
                    });
                }
            }
        }
        (unresolved, issues)
    }

    pub(super) fn refresh(&mut self) -> Result<(), crate::message::LocalizedText> {
        self.rebuild_snapshot(false)?;
        // Automatic diagnostics live in the projection; `issues` only carries
        // findings of the explicit validation pass.
        self.issues.clear();
        Ok(())
    }

    /// The ECU-INSTANCE short name carries the name chosen at project creation;
    /// without exactly one instance the first source file identifies the input.
    pub(super) fn display_name(&self) -> String {
        let mut instances = self
            .snapshot
            .objects
            .iter()
            .filter(|object| object.view.kind == "ECU-INSTANCE");
        match (instances.next(), instances.next()) {
            (Some(instance), None) => instance.view.short_name.clone(),
            _ => self
                .files
                .first()
                .and_then(|file| file.path.file_name())
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
        }
    }

    pub(crate) fn source_documents(&self) -> Vec<(String, String)> {
        self.files
            .iter()
            .map(|file| {
                let name = file
                    .path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| file.path.display().to_string());
                (name, file.text.clone())
            })
            .collect()
    }

    pub(crate) fn source_files_with_paths(&self) -> Vec<(String, String)> {
        self.files
            .iter()
            .map(|file| (file.path.display().to_string(), file.text.clone()))
            .collect()
    }

    pub(crate) fn source_files_for_report(&self) -> Vec<(&Path, &str)> {
        self.files
            .iter()
            .map(|file| (file.path.as_path(), file.text.as_str()))
            .collect()
    }

    pub(crate) fn manifest_contents(&self) -> Option<(&Path, &str)> {
        self.project
            .as_ref()
            .map(|project| (project.path.as_path(), project.current.as_str()))
    }

    pub(crate) fn application_input_bytes(&self) -> Option<&BTreeMap<String, Vec<u8>>> {
        self.project
            .as_ref()
            .map(|project| &project.application_bytes)
    }

    pub(crate) fn save_revision_digest(&self) -> String {
        self.save_revision()
    }

    pub(crate) fn is_layered_project(&self) -> bool {
        self.project_manifest()
            .is_some_and(|manifest| manifest.layers.is_some())
    }

    pub(crate) fn ensure_import_target_writable(
        &self,
        path: &Path,
    ) -> Result<(), crate::LocalizedText> {
        if let Some(index) = self.files.iter().position(|file| file.path == path) {
            self.ensure_source_writable(index)?;
        }
        Ok(())
    }

    pub(crate) fn ensure_current_for_edit(&self) -> Result<(), crate::message::LocalizedText> {
        self.ensure_sources_current()
    }

    pub(crate) fn opaque_values(&self) -> &[String] {
        &self.snapshot.opaque_values
    }

    pub(crate) fn validation_scopes(&self) -> &[crate::project_model::ScopeValidation] {
        &self.snapshot.validation
    }

    pub(crate) fn validate_source_replacements(
        &self,
        replacements: &BTreeMap<usize, String>,
    ) -> Result<Option<(Workspace, u32)>, crate::message::LocalizedText> {
        self.ensure_sources_current()?;
        let mut changed_count = 0u32;
        for (&index, next_text) in replacements {
            let file = self.files.get(index).ok_or_else(|| {
                crate::message::LocalizedText::from(format!(
                    "internal error: source index {index} out of bounds"
                ))
            })?;
            if file.text != *next_text {
                changed_count = changed_count.saturating_add(1);
            }
        }
        if changed_count == 0 {
            return Ok(None);
        }

        let mut candidate = self.clone();
        for (&index, next_text) in replacements {
            if let Some(file) = candidate.files.get_mut(index) {
                file.text = next_text.clone();
            }
        }

        // Validate candidate references (location-scoped, including product <SD> refs) and XML/schema integrity.
        candidate.refresh_replacements()?;
        Ok(Some((candidate, changed_count)))
    }

    pub(crate) fn validate_model_replacements(
        &self,
        replacements: &BTreeMap<usize, String>,
    ) -> Result<Workspace, LocalizedText> {
        let Some((mut candidate, _)) = self.validate_source_replacements(replacements)? else {
            return Err(crate::product_message!("backend.dbc.delta.no_changes"));
        };
        // Source validation already refreshed this exact candidate. Only the
        // explicit issue pass remains; rebuilding the snapshot and UI view
        // here would repeat schema and definition validation.
        candidate.issues = candidate.validation_issues()?;
        let mut errors = candidate
            .issues
            .iter()
            .filter(|issue| issue.severity == crate::model::Severity::Error)
            .peekable();
        if errors.peek().is_some() {
            return Err(LocalizedText::messages(
                errors.map(|issue| issue.message.clone()),
            ));
        }
        let def_errors: Vec<LocalizedText> = candidate
            .validation_scopes()
            .iter()
            .filter(|scope| scope.scope == crate::project_model::ValidationScope::Definition)
            .flat_map(|scope| &scope.diagnostics)
            .filter(|issue| issue.severity == crate::model::Severity::Error)
            .map(|issue| issue.message.clone())
            .collect();
        if !def_errors.is_empty() {
            return Err(LocalizedText::messages(def_errors));
        }
        Ok(candidate)
    }

    pub(crate) fn validate_integration_replacements(
        &self,
        replacements: &BTreeMap<usize, String>,
    ) -> Result<Workspace, LocalizedText> {
        let candidate = self.validate_model_replacements(replacements)?;
        candidate.integration_plan().map_err(|issues| {
            LocalizedText::messages(
                issues.into_iter().flat_map(|issue| {
                    [LocalizedText::from(issue.code), issue.message, issue.remedy]
                }),
            )
        })?;
        Ok(candidate)
    }

    /// Publish only the candidate computed during this apply call. The
    /// original source-only commit did not persist explicit model issues.
    pub(crate) fn publish_validated_replacements(
        &mut self,
        mut candidate: Workspace,
        label: LocalizedText,
    ) -> Result<(), LocalizedText> {
        self.ensure_sources_current()?;
        candidate.issues.clear();
        self.publish_replacements(candidate, label)
    }

    /// Atomically replace modified ARXML source texts as a single workspace history step.
    pub(crate) fn apply_source_replacements(
        &mut self,
        replacements: &BTreeMap<usize, String>,
        history_label: crate::message::LocalizedText,
    ) -> Result<u32, crate::message::LocalizedText> {
        let Some((candidate, changed_count)) = self.validate_source_replacements(replacements)?
        else {
            return Ok(0);
        };

        self.publish_replacements(candidate, history_label)?;
        Ok(changed_count)
    }

    /// Atomically apply existing-file replacements and/or new ARXML source additions
    /// (updating project manifest source registration in the same step) as a single
    /// global Undo/Redo transaction.
    pub(crate) fn apply_source_transaction(
        &mut self,
        replacements: &BTreeMap<usize, String>,
        additions: &[NewWorkspaceSource],
        history_label: crate::message::LocalizedText,
    ) -> Result<u32, crate::message::LocalizedText> {
        self.ensure_sources_current()?;
        let mut changed_count = 0u32;
        for (&index, next_text) in replacements {
            let file = self.files.get(index).ok_or_else(|| {
                crate::message::LocalizedText::from(format!(
                    "internal error: source index {index} out of bounds"
                ))
            })?;
            if file.text != *next_text {
                changed_count = changed_count.saturating_add(1);
            }
        }
        changed_count = changed_count.saturating_add(u32::try_from(additions.len()).unwrap_or(0));
        if changed_count == 0 {
            return Ok(0);
        }

        let mut existing_paths: BTreeSet<String> = self
            .files
            .iter()
            .map(|f| f.path.to_string_lossy().to_uppercase())
            .collect();
        for add in additions {
            if add.text.len() > 50 * 1024 * 1024
                || add.text.contains("<!DOCTYPE")
                || add.text.contains("<!ENTITY")
            {
                return Err(crate::product_message!(
                    "backend.arxml.project.unsafe_source"
                ));
            }
            if !add
                .path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("arxml"))
                || !existing_paths.insert(add.path.to_string_lossy().to_uppercase())
            {
                return Err(crate::product_message!(
                    "backend.arxml.unique_arxml_required",
                    "path" => add.path.display()
                ));
            }
            project::safe_path(&add.path, true)?;
            if add.path.exists() {
                return Err(crate::product_message!(
                    "backend.arxml.persistence.external_modification_overwrite_refused",
                    "path" => add.path.display()
                ));
            }
            let doc =
                Document::parse(&add.text).map_err(|e| format!("{}: {e}", add.path.display()))?;
            if doc.root_element().tag_name().namespace() != Some(NS)
                || doc.root_element().tag_name().name() != "AUTOSAR"
            {
                return Err(crate::product_message!(
                    "backend.arxml.autosar_document_required",
                    "path" => add.path.display()
                ));
            }
        }

        let mut candidate = self.clone();
        for (&index, next_text) in replacements {
            if let Some(file) = candidate.files.get_mut(index) {
                file.text = next_text.clone();
            }
        }
        for add in additions {
            let (saved, created_in_memory) = match candidate.saved_baselines.get(&add.path) {
                Some(baseline) if add.path.is_file() => (baseline.clone(), false),
                _ => (String::new(), true),
            };
            candidate.files.push(SourceFile {
                path: add.path.clone(),
                text: add.text.clone(),
                saved,
                created_in_memory,
            });
            if let Some(project) = &mut candidate.project {
                let already = project
                    .manifest
                    .inputs
                    .iter()
                    .any(|input| input.path == add.relative_manifest_path);
                if !already {
                    project.manifest.inputs.push(ProjectInput {
                        path: add.relative_manifest_path.clone(),
                        readonly: false,
                        role_hint: Some(add.role_hint.clone()),
                    });
                }
                project.current = project::render_manifest(&project.manifest)?;
            }
        }
        candidate
            .files
            .sort_by(|left, right| left.path.cmp(&right.path));

        candidate.refresh_replacements()?;
        self.publish_replacements(candidate, history_label)?;
        Ok(changed_count)
    }

    fn publish_replacements(
        &mut self,
        mut candidate: Workspace,
        history_label: LocalizedText,
    ) -> Result<(), LocalizedText> {
        candidate.revision = self.revision.checked_add(1).ok_or_else(|| {
            crate::product_message!("backend.arxml.changes.workspace_revision_overflow")
        })?;
        candidate.record_history_step(self, history_label);
        *self = candidate;
        Ok(())
    }

    fn refresh_replacements(&mut self) -> Result<(), LocalizedText> {
        self.rebuild_snapshot(true)?;
        self.issues.clear();
        for scope in &self.snapshot.validation {
            if matches!(
                scope.scope,
                crate::project_model::ValidationScope::SourceSafety
                    | crate::project_model::ValidationScope::Schema
            ) && let Some(issue) = scope
                .diagnostics
                .iter()
                .find(|issue| matches!(issue.severity, Severity::Error))
            {
                return Err(crate::message::LocalizedText::messages([
                    crate::product_message!(
                        "backend.arxml.persistence.blocking_diagnostic",
                        "code" => issue.code
                    ),
                    issue.message.clone(),
                ]));
            }
        }

        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct UnresolvedRefKey {
    file_idx: usize,
    owner_path: String,
    ref_kind: String,
    dest: String,
    target: String,
}

type UnresolvedRefCounts = BTreeMap<UnresolvedRefKey, usize>;

fn check_new_unresolved(
    before: &UnresolvedRefCounts,
    after: &UnresolvedRefCounts,
) -> Result<(), LocalizedText> {
    let mut count = 0;
    let mut first = None;
    for (key, &after_count) in after {
        let added = after_count.saturating_sub(before.get(key).copied().unwrap_or(0));
        if added > 0 {
            count += added;
            first.get_or_insert(key);
        }
    }
    if let Some(key) = first {
        return Err(crate::product_message!(
            "backend.dbc.delta.unresolved_references_introduced",
            "count" => count,
            "sample" => format!("{} -> {}", key.owner_path, key.target)
        ));
    }
    Ok(())
}

fn unresolved_key(
    node: Node<'_, '_>,
    file_idx: usize,
    owner: &str,
    reference: &str,
    is_sd_ref: bool,
) -> UnresolvedRefKey {
    let tag = node.tag_name().name();
    let ref_kind = if is_sd_ref {
        let sdg_gid = node
            .parent_element()
            .and_then(|p| p.attribute("GID"))
            .unwrap_or("");
        let sd_gid = node.attribute("GID").unwrap_or("");
        format!("SD:{sdg_gid}:{sd_gid}")
    } else if tag == "VALUE-REF" {
        let def = node
            .parent_element()
            .and_then(|p| {
                p.children()
                    .find(|c| c.is_element() && c.tag_name().name() == "DEFINITION-REF")
            })
            .and_then(|d| d.text())
            .map(str::trim)
            .unwrap_or("");
        format!("VALUE-REF:{def}")
    } else {
        tag.to_owned()
    };
    let dest = node.attribute("DEST").unwrap_or("").to_owned();
    UnresolvedRefKey {
        file_idx,
        owner_path: if owner == "/" {
            String::new()
        } else {
            owner.to_owned()
        },
        ref_kind,
        dest,
        target: reference.to_owned(),
    }
}

#[cfg(test)]
mod regression_tests {
    use super::*;
    use crate::project_model::{ValidationScope, ValidationStatus, ValueState};

    fn pipeline() -> Workspace {
        let root =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/component-pipeline/arxml");
        Workspace::open(
            std::fs::read_dir(root)
                .unwrap()
                .map(|e| e.unwrap().path())
                .collect(),
        )
        .unwrap()
    }

    #[test]
    fn linked_provenance_uses_the_checked_group_identity() {
        use crate::project_model::{DerivedSourceKind, ValueProvenance};
        let ws = pipeline();
        let view = ws
            .project_projection(&ws.input_fingerprint().unwrap())
            .unwrap();
        assert!(view.fields.iter().any(|field| matches!((&field.linked_edit,&field.provenance),
            (Some(edit),ValueProvenance::Derived{source_kind:DerivedSourceKind::LinkedGroup,source_ref}) if source_ref==&edit.group_id)));
    }

    fn invalid_enum() -> Workspace {
        let mut ws = pipeline();
        let file = ws
            .files
            .iter_mut()
            .find(|file| file.text.contains("/ComTransferProperty</"))
            .unwrap();
        let start = file.text.find("/ComTransferProperty</").unwrap();
        let offset = start + file.text[start..].find("PENDING").unwrap();
        file.text
            .replace_range(offset..offset + "PENDING".len(), "INVALID");
        ws.refresh().unwrap();

        ws
    }

    #[test]
    fn two_diagnostics_for_one_field_share_a_write_but_not_a_confirmation() {
        use crate::project_model::DiagnosticFixSelection;
        let mut ws = invalid_enum();
        // Simulate a second rule reporting the very same invalid occurrence.
        let scope = std::sync::Arc::make_mut(&mut ws.snapshot)
            .validation
            .iter_mut()
            .find(|scope| scope.scope == ValidationScope::Definition)
            .unwrap();
        let mut second = scope
            .diagnostics
            .iter()
            .find(|issue| issue.code == "VALUE_RANGE")
            .unwrap()
            .clone();
        second.rule_id.push_str(".additional");
        scope.diagnostics.push(second);

        let view = ws
            .project_projection(&ws.input_fingerprint().unwrap())
            .unwrap();
        let selections: Vec<_> = view
            .diagnostics
            .iter()
            .filter(|d| d.code == "VALUE_RANGE")
            .map(|d| DiagnosticFixSelection {
                diagnostic_id: d.diagnostic_id.clone().unwrap(),
                action_id: Some(d.remediations[0].action_id.clone()),
            })
            .collect();
        assert_eq!(selections.len(), 2);
        assert_ne!(selections[0].diagnostic_id, selections[1].diagnostic_id);
        let both = ws.plan_diagnostic_fixes(&selections).unwrap();
        assert_eq!(both.change_set.changes.len(), 1);
        assert!(both.skipped.is_empty());
        let first = ws.plan_diagnostic_fixes(&selections[..1]).unwrap();
        let second = ws.plan_diagnostic_fixes(&selections[1..]).unwrap();
        ws.apply_change(&first.change_set, &first.change_preview.change_revision)
            .unwrap();
        let err = ws
            .apply_change(&second.change_set, &second.change_preview.change_revision)
            .unwrap_err();
        assert_eq!(
            serde_json::to_value(err).unwrap()["key"],
            "backend.arxml.changes.stale_change_preview"
        );
        assert_eq!(ws.history_state().undo_depth, 1);
    }

    #[test]
    fn enum_projection_and_single_selection_have_bounded_work() {
        use crate::project_model::DiagnosticFixSelection;
        use remediations::{CANDIDATES, PREVIEWS};
        let mut ws = invalid_enum();
        let scope = std::sync::Arc::make_mut(&mut ws.snapshot)
            .validation
            .iter_mut()
            .find(|s| s.scope == ValidationScope::Definition)
            .unwrap();
        let issue = scope
            .diagnostics
            .iter()
            .find(|d| d.code == "VALUE_RANGE")
            .unwrap()
            .clone();
        scope.diagnostics = vec![issue; 128];
        CANDIDATES.set(0);
        PREVIEWS.set(0);
        let view = ws
            .project_projection(&ws.input_fingerprint().unwrap())
            .unwrap();
        let issues: Vec<_> = view
            .diagnostics
            .iter()
            .filter(|d| d.code == "VALUE_RANGE")
            .collect();
        assert_eq!(issues.len(), 128);
        let issue = issues[0];
        let field =
            &ws.snapshot.fields[ws.snapshot.field_by_id[issue.field_id.as_ref().unwrap()]].view;
        let count = field.definition.enumeration.len()
            + usize::from(field.definition.default_value.is_some());
        assert!(count > 1);
        assert_eq!((CANDIDATES.get(), PREVIEWS.get()), (128 * count, 0));
        CANDIDATES.set(0);
        let plan = ws
            .plan_diagnostic_fixes(&[DiagnosticFixSelection {
                diagnostic_id: issue.diagnostic_id.clone().unwrap(),
                action_id: Some(issue.remediations[0].action_id.clone()),
            }])
            .unwrap();
        assert_eq!((CANDIDATES.get(), PREVIEWS.get()), (count, 1));
        assert_eq!(plan.change_set.changes.len(), 1);
        assert!(!plan.change_preview.change_revision.is_empty());
    }

    #[test]
    fn plan_diagnostic_fixes_for_input_binds_session_fingerprint_in_single_prepare_pass() {
        use crate::project_model::DiagnosticFixSelection;
        use remediations::PREVIEWS;

        let ws = invalid_enum();
        let core_fp = ws.input_fingerprint().unwrap();
        let view = ws.project_projection(&core_fp).unwrap();
        let issue = view
            .diagnostics
            .iter()
            .find(|d| d.code == "VALUE_RANGE" && !d.remediations.is_empty())
            .unwrap();
        let selection = DiagnosticFixSelection {
            diagnostic_id: issue.diagnostic_id.clone().unwrap(),
            action_id: Some(issue.remediations[0].action_id.clone()),
        };

        PREVIEWS.set(0);
        let session_fp = "987654321:7";
        let plan = ws
            .plan_diagnostic_fixes_for_input(std::slice::from_ref(&selection), session_fp)
            .unwrap();
        assert_eq!(PREVIEWS.get(), 1);
        assert_eq!(plan.change_set.input_fingerprint, session_fp);
        assert_eq!(plan.change_preview.input_fingerprint, session_fp);
        assert_eq!(
            plan.change_preview.definition_fingerprint,
            ws.definition_fingerprint().unwrap()
        );
        assert!(!plan.change_preview.change_revision.is_empty());

        let other_plan = ws
            .plan_diagnostic_fixes_for_input(std::slice::from_ref(&selection), "987654321:8")
            .unwrap();
        assert_ne!(
            plan.change_preview.change_revision,
            other_plan.change_preview.change_revision
        );
        let core_plan = ws
            .plan_diagnostic_fixes(std::slice::from_ref(&selection))
            .unwrap();
        assert_ne!(
            plan.change_preview.change_revision,
            core_plan.change_preview.change_revision
        );

        let empty_err = ws.plan_diagnostic_fixes_for_input(&[], "").unwrap_err();
        assert_eq!(
            serde_json::to_value(empty_err).unwrap()["key"],
            "backend.arxml.changes.stale_change_set_identity"
        );

        let stale_core_fp = format!("{}:{}", ws.epoch, ws.revision + 99);
        let stale_err = ws
            .plan_diagnostic_fixes_for_input(&[], &stale_core_fp)
            .unwrap_err();
        assert_eq!(
            serde_json::to_value(stale_err).unwrap()["key"],
            "backend.arxml.changes.stale_change_set_identity"
        );
    }

    #[test]
    fn ambiguous_and_schema_blocked_diagnostics_only_return_skips() {
        use crate::project_model::{DiagnosticFixSelection, SkipReason};
        let mut ws = invalid_enum();
        let snapshot = std::sync::Arc::make_mut(&mut ws.snapshot);
        let scope = snapshot
            .validation
            .iter_mut()
            .find(|s| s.scope == ValidationScope::Definition)
            .unwrap();
        let mut issue = scope
            .diagnostics
            .iter()
            .find(|d| d.code == "VALUE_RANGE")
            .unwrap()
            .clone();
        issue.field_id = None;
        scope.diagnostics = vec![issue.clone(), issue.clone()];
        let view = ws.validation_with_fixes().unwrap();
        let pair = &view
            .iter()
            .find(|s| s.scope == ValidationScope::Definition)
            .unwrap()
            .diagnostics;
        assert_ne!(pair[0].diagnostic_id, pair[1].diagnostic_id);
        assert!(pair.iter().all(|d| d.remediations.is_empty()));
        let selection = DiagnosticFixSelection {
            diagnostic_id: pair[0].diagnostic_id.clone().unwrap(),
            action_id: None,
        };
        assert_eq!(
            ws.plan_diagnostic_fixes(std::slice::from_ref(&selection))
                .unwrap()
                .skipped[0]
                .reason,
            SkipReason::UnavailableAction
        );
        issue.scope = ValidationScope::Schema;
        issue.severity = Severity::Error;
        std::sync::Arc::make_mut(&mut ws.snapshot)
            .validation
            .iter_mut()
            .find(|s| s.scope == ValidationScope::Schema)
            .unwrap()
            .diagnostics
            .push(issue);
        let plan = ws.plan_diagnostic_fixes(&[selection]).unwrap();
        assert_eq!(plan.skipped[0].reason, SkipReason::UnavailableAction);
        assert!(plan.change_preview.change_revision.is_empty());
        assert!(
            ws.plan_diagnostic_fixes(&[])
                .unwrap()
                .change_preview
                .change_revision
                .is_empty()
        );
    }

    #[test]
    fn linked_enum_does_not_offer_a_standalone_write() {
        let mut ws = pipeline();
        let id = ws
            .projected_groups()
            .keys()
            .find(|id| {
                ws.snapshot.fields[ws.snapshot.field_by_id[*id]]
                    .view
                    .definition
                    .writable
            })
            .unwrap()
            .clone();
        let invalid = invalid_enum();
        let mut issue = invalid
            .snapshot
            .validation
            .iter()
            .flat_map(|s| &s.diagnostics)
            .find(|d| d.code == "VALUE_RANGE")
            .unwrap()
            .clone();
        let source = &invalid.snapshot.fields
            [invalid.snapshot.field_by_id[issue.field_id.as_ref().unwrap()]]
        .view;
        let snapshot = std::sync::Arc::make_mut(&mut ws.snapshot);
        let field = &mut snapshot.fields[snapshot.field_by_id[&id]].view;
        field.definition = source.definition.clone();
        field.current = source.current.clone();
        issue.field_id = Some(id);
        issue.object_id = Some(field.object_id.clone());
        snapshot
            .validation
            .iter_mut()
            .find(|s| s.scope == ValidationScope::Definition)
            .unwrap()
            .diagnostics
            .push(issue);
        let view = ws.validation_with_fixes().unwrap();
        let linked = view
            .iter()
            .flat_map(|s| &s.diagnostics)
            .find(|d| d.code == "VALUE_RANGE")
            .unwrap();
        assert!(linked.remediations.is_empty());
    }

    #[test]
    fn reference_checks_preserve_owner_rules_and_multiplicity() {
        let ws = pipeline();
        let xml = format!(
            "<AUTOSAR xmlns='{NS}' xmlns:x='urn:extension'>
            <ITEM><x:SHORT-NAME>Foreign</x:SHORT-NAME><SHORT-NAME>Local</SHORT-NAME>
            <A-REF>/Missing</A-REF><A-REF>/Missing</A-REF><B-TREF>/Type</B-TREF>
            <SDG GID='AutosarWorkbenchGlobalPduV1'><SD GID='SystemPduRef'>/Pdu</SD></SDG>
            </ITEM></AUTOSAR>"
        );
        let doc = Document::parse(&xml).unwrap();
        let paths = crate::xml_paths::NamedPaths::new(&doc, |node| child_text(node, "SHORT-NAME"));
        let (counts, issues) = ws.reference_checks(&[doc], &[paths]);
        assert_eq!(issues.len(), 2);
        assert!(
            issues
                .iter()
                .all(|issue| issue.path.as_deref() == Some("/Local"))
        );
        assert_eq!(counts.len(), 3);
        assert!(counts.keys().all(|key| key.owner_path == "/Foreign"));
        let mut before = counts.clone();
        let (_, repeated) = before
            .iter_mut()
            .find(|(key, _)| key.target == "/Missing")
            .unwrap();
        assert_eq!(*repeated, 2);
        *repeated -= 1;
        assert!(check_new_unresolved(&before, &counts).is_err());
        assert!(check_new_unresolved(&counts, &before).is_ok());
    }

    #[test]
    fn multiline_reference_is_checked() {
        let mut ws = pipeline();
        let file = ws
            .files
            .iter_mut()
            .find(|f| f.text.contains("RxValuePdu</VALUE-REF>"))
            .unwrap();
        file.text = file
            .text
            .replacen("RxValuePdu</VALUE-REF>", "Missing</VALUE-REF>", 1);
        file.text = file.text.replace(
            ">/Configuration/EcuC/Config/Pdus/Missing</VALUE-REF>",
            ">\n /Configuration/EcuC/Config/Pdus/Missing \n</VALUE-REF>",
        );
        assert!(
            ws.validate()
                .unwrap()
                .issues
                .iter()
                .any(|i| i.code == "UNRESOLVED_REF")
        );
    }

    #[test]
    fn definition_does_not_pass_after_rule_fault() {
        let mut ws = pipeline();
        ws.files.clear();
        ws.refresh().unwrap();
        assert!(ws.snapshot.rule_fault.is_some());
        assert_eq!(
            ws.snapshot
                .validation
                .iter()
                .find(|s| s.scope == ValidationScope::Definition)
                .unwrap()
                .status,
            ValidationStatus::NotRun
        );
    }

    #[test]
    fn equivalent_spelling_keeps_field_identity_in_sparse_group() {
        let ws = pipeline();
        let mut group = ws
            .linked_groups()
            .into_iter()
            .find(|g| g.kind.starts_with("application-") && g.fields.len() > 1)
            .unwrap();
        group.fields.remove(0);
        let (id, _) = &group.fields[0];
        let f = &ws.snapshot.fields[ws.snapshot.field_by_id[id]];
        let mut value = f.view.current.clone();
        let ValueState::Explicit { value: v } = &mut value else {
            panic!()
        };
        v.lexeme.insert(0, '0');
        let edits = ws.linked_fields(&group, id, &value).unwrap();
        assert_eq!(edits.len(), 1);
        assert_eq!(
            edits[0].object,
            ws.snapshot.objects[ws.snapshot.object_by_id[&f.view.object_id]]
                .view
                .path
        );
        assert!(f.view.definition.definition_id.ends_with(&edits[0].field));
    }
}
