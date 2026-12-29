use super::*;
use crate::project_model::*;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::sync::Arc;

pub(crate) const PROJECT_FORMAT: u32 = 2;
pub(crate) const MANIFEST: &str = "workbench-project.json";
pub const AUTRA_EXTENSION: &str = "autra";
pub const GITIGNORE_FILE: &str = ".gitignore";
pub const DEFAULT_GITIGNORE: &str = "\
# Autra build outputs and transient staging files
build/
.autosar-config-*
*.autosar.bak
*.autosar-config-*.tmp
*.autosar-config-*.bak
*.autosar-config-*.rollback

# Local IDE and OS files
.vscode/
.idea/
.cache/
.DS_Store
Thumbs.db
";

/// Derives the default `<ProjectName>.autra` filename for a project name.
pub fn autra_manifest_file_name(name: &str) -> String {
    let trimmed = name.trim();
    let without_ext = trimmed
        .rsplit_once('.')
        .filter(|(_, ext)| {
            ext.eq_ignore_ascii_case("arxml") || ext.eq_ignore_ascii_case(AUTRA_EXTENSION)
        })
        .map_or(trimmed, |(stem, _)| stem);
    let mut stem = String::with_capacity(without_ext.len());
    for ch in without_ext.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.') {
            stem.push(ch);
        } else if matches!(ch, ' ' | '/' | '\\') && !stem.ends_with('_') && !stem.is_empty() {
            stem.push('_');
        }
    }
    let stem = stem.trim_matches(['.', '_', ' ']);
    let stem = if stem.is_empty() { "project" } else { stem };
    format!("{stem}.{AUTRA_EXTENSION}")
}

/// Returns true when `name` is either `<Name>.autra` or legacy `workbench-project.json`.
pub fn is_project_manifest_file_name(name: &str) -> bool {
    if name == MANIFEST {
        return true;
    }
    if name.starts_with('.') {
        return false;
    }
    name.rsplit_once('.')
        .is_some_and(|(stem, ext)| !stem.is_empty() && ext.eq_ignore_ascii_case(AUTRA_EXTENSION))
}

/// Resolves an explicit `.autra` / `workbench-project.json` file or scans a project directory
/// (preferring a unique `*.autra` manifest, falling back to `workbench-project.json`).
pub fn resolve_project_manifest_path(
    path: &Path,
) -> Result<PathBuf, crate::message::LocalizedText> {
    let selected = if path.is_absolute() {
        path.to_owned()
    } else {
        std::env::current_dir()
            .map_err(|error| error.to_string())?
            .join(path)
    };
    safe_path(&selected, false)?;
    let metadata = fs::metadata(&selected).map_err(|error| error.to_string())?;
    if metadata.is_dir() {
        let mut autra_candidates = Vec::new();
        for entry in fs::read_dir(&selected).map_err(|error| error.to_string())? {
            let entry = entry.map_err(|error| error.to_string())?;
            if !entry
                .file_type()
                .map_err(|error| error.to_string())?
                .is_file()
            {
                continue;
            }
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if name != MANIFEST && is_project_manifest_file_name(&name) {
                autra_candidates.push(entry.path());
            }
        }
        autra_candidates.sort();
        let resolved = match autra_candidates.len() {
            1 => autra_candidates.remove(0),
            0 => {
                let legacy = selected.join(MANIFEST);
                if legacy.is_file() {
                    legacy
                } else {
                    return Err(crate::product_message!(
                        "backend.arxml.project.invalid_manifest_file"
                    ));
                }
            }
            _ => {
                return Err(crate::product_message!(
                    "backend.arxml.project.multiple_autra_manifests",
                    "path" => selected.display()
                ));
            }
        };
        safe_path(&resolved, false)?;
        if fs::metadata(&resolved)
            .map_err(|error| error.to_string())?
            .len()
            > 50 * 1024 * 1024
        {
            return Err(crate::product_message!(
                "backend.arxml.project.invalid_manifest_file"
            ));
        }
        return Ok(resolved);
    }
    if !metadata.is_file()
        || !selected
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(is_project_manifest_file_name)
        || metadata.len() > 50 * 1024 * 1024
    {
        return Err(crate::product_message!(
            "backend.arxml.project.invalid_manifest_file"
        ));
    }
    Ok(selected)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum DeliveryMode {
    #[default]
    StandaloneVirtualEcu,
    ConfigOnly,
}

impl DeliveryMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::StandaloneVirtualEcu => "standalone-virtual-ecu",
            Self::ConfigOnly => "config-only",
        }
    }

    pub const fn is_config_only(self) -> bool {
        matches!(self, Self::ConfigOnly)
    }
}

/// Optional external vendor chip SDK / MCAL binding stored in the project manifest.
/// Commercial SDK files are never copied into the project repository.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExternalSdkBinding {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chip_family: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ProjectDeliveryDefaults {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<DeliveryMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub build_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub with_app_tests: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_sdk: Option<ExternalSdkBinding>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectInput {
    pub path: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub readonly: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role_hint: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplicationInput {
    pub path: String,
    pub producer_slot: String,
}

/// Forward-compatible within the same major `formatVersion`: unknown optional top-level
/// fields from newer minor versions are preserved in `extra` instead of rejecting open.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectManifest {
    #[serde(rename = "$schema", default, skip_serializing_if = "Option::is_none")]
    pub schema: Option<String>,
    pub format_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub declared_release: String,
    pub profile_hint: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layers: Option<super::ProjectLayers>,
    pub inputs: Vec<ProjectInput>,
    pub application_inputs: Vec<ApplicationInput>,
    pub accepted_extension_definitions: Vec<ExtensionDefinitionIdentity>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivery: Option<ProjectDeliveryDefaults>,
    #[serde(flatten, default, skip_serializing_if = "BTreeMap::is_empty")]
    pub extra: BTreeMap<String, serde_json::Value>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GenerationInputSnapshot {
    pub logical_path: String,
    pub disk_path: PathBuf,
    pub bytes: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct GenerationSnapshot {
    pub manifest: ProjectManifest,
    pub manifest_bytes: Vec<u8>,
    pub manifest_path: Option<PathBuf>,
    pub project_root: Option<PathBuf>,
    pub inputs: Vec<GenerationInputSnapshot>,
    pub applications: Vec<GenerationInputSnapshot>,
}

#[derive(Clone)]
pub(super) struct ProjectMembership {
    pub path: PathBuf,
    pub manifest: ProjectManifest,
    pub saved: String,
    pub current: String,
    pub application_bytes: BTreeMap<String, Vec<u8>>,
    pub extension_diagnostics: Vec<ConfigurationDiagnostic>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ProjectFilePreview {
    pub path: String,
    pub contents: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ProjectCreationPreview {
    pub revision: String,
    pub template_id: String,
    pub directory: String,
    pub name: String,
    pub files: Vec<ProjectFilePreview>,
    pub accepted_extension_definitions: Vec<ExtensionDefinitionIdentity>,
}

pub(crate) fn safe_path(
    path: &Path,
    allow_missing_leaf: bool,
) -> Result<(), crate::message::LocalizedText> {
    if path
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(crate::product_message!(
            "backend.arxml.project.parent_traversal_forbidden"
        ));
    }
    for ancestor in path.ancestors() {
        let metadata = match fs::symlink_metadata(ancestor) {
            Ok(metadata) => metadata,
            Err(error)
                if error.kind() == std::io::ErrorKind::NotFound
                    && allow_missing_leaf
                    && ancestor == path =>
            {
                continue;
            }
            Err(error) => return Err(format!("{}: {error}", ancestor.display()).into()),
        };
        #[cfg(windows)]
        let linked = {
            use std::os::windows::fs::MetadataExt;
            metadata.file_attributes() & 0x400 != 0
        };
        #[cfg(not(windows))]
        let linked = metadata.file_type().is_symlink();
        if linked {
            return Err(crate::product_message!(
                "backend.arxml.project.link_not_accepted",
                "path" => ancestor.display()
            ));
        }
    }
    Ok(())
}

pub(crate) fn read_bounded(path: &Path) -> Result<Vec<u8>, crate::message::LocalizedText> {
    use std::io::Read;
    safe_path(path, false)?;
    #[cfg(feature = "verification-metrics")]
    crate::verification::before(crate::verification::Phase::SourceRead);
    let file = fs::File::open(path).map_err(|error| format!("{}: {error}", path.display()))?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > 50 * 1024 * 1024 {
        return Err(crate::product_message!(
            "backend.arxml.project.input_file_size_limit",
            "path" => path.display()
        ));
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(50 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > 50 * 1024 * 1024 {
        return Err(crate::product_message!(
            "backend.arxml.project.input_grew_beyond_limit",
            "path" => path.display()
        ));
    }
    Ok(bytes)
}

pub(super) fn relative_path(value: &str) -> Result<&Path, crate::message::LocalizedText> {
    let path = Path::new(value);
    if value.is_empty()
        || value.contains('\\')
        || value.contains(':')
        || path.is_absolute()
        || value.split('/').any(|part| {
            part.is_empty()
                || part == "."
                || part == ".."
                || part.ends_with(['.', ' '])
                || part
                    .chars()
                    .any(|ch| ch.is_control() || matches!(ch, '<' | '>' | '"' | '|' | '?' | '*'))
        })
        || !path
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)))
    {
        return Err(crate::product_message!(
            "backend.arxml.project.member_path_must_be_safe",
            "path" => value
        ));
    }
    Ok(path)
}

pub(crate) fn destination(directory: &Path) -> Result<PathBuf, crate::message::LocalizedText> {
    let selected = if directory.is_absolute() {
        directory.to_owned()
    } else {
        std::env::current_dir()
            .map_err(|error| error.to_string())?
            .join(directory)
    };
    safe_path(&selected, true)?;
    if selected.exists() {
        if !selected.is_dir()
            || fs::read_dir(&selected)
                .map_err(|error| error.to_string())?
                .next()
                .is_some()
        {
            return Err(crate::product_message!(
                "backend.arxml.project.destination_must_be_new_or_empty"
            ));
        }
        fs::canonicalize(selected).map_err(|error| error.to_string().into())
    } else {
        let parent = selected.parent().ok_or_else(|| {
            crate::product_message!("backend.arxml.project.destination_parent_missing")
        })?;
        let name = selected.file_name().ok_or_else(|| {
            crate::product_message!("backend.arxml.project.destination_name_missing")
        })?;
        Ok(fs::canonicalize(parent)
            .map_err(|error| error.to_string())?
            .join(name))
    }
}

pub(crate) fn render_manifest(
    manifest: &ProjectManifest,
) -> Result<String, crate::message::LocalizedText> {
    Ok(format!(
        "{}\n",
        serde_json::to_string_pretty(manifest).map_err(|error| error.to_string())?
    ))
}

pub(crate) fn parse_project_manifest(
    bytes: &[u8],
) -> Result<ProjectManifest, crate::message::LocalizedText> {
    let mut manifest: ProjectManifest = serde_json::from_slice(bytes).map_err(|error| {
        // Report an unsupported formatVersion (too old or newer) or unrecognized schemaVersion
        // even when its remaining fields no longer match this layout.
        if let Ok(header) = serde_json::from_slice::<serde_json::Value>(bytes) {
            if let Some(version) = header
                .get("formatVersion")
                .and_then(serde_json::Value::as_u64)
                && version != 1
                && version != u64::from(PROJECT_FORMAT)
            {
                return crate::product_message!(
                    "backend.arxml.project.format_version_unsupported",
                    "version" => version
                );
            }
            if header.get("formatVersion").is_none()
                && let Some(version) = header
                    .get("schemaVersion")
                    .and_then(serde_json::Value::as_u64)
            {
                return crate::product_message!(
                    "backend.arxml.project.format_version_unsupported",
                    "version" => version
                );
            }
        }
        crate::product_message!(
            "backend.arxml.project.manifest_schema_invalid",
            "detail" => error.to_string()
        )
    })?;
    // V1 used the same source and slot bindings, before layered projects.
    if manifest.format_version == 1 && manifest.layers.is_none() {
        manifest.format_version = PROJECT_FORMAT;
    }
    validate_manifest(&manifest)?;
    Ok(manifest)
}

pub(super) fn validate_manifest(
    manifest: &ProjectManifest,
) -> Result<(), crate::message::LocalizedText> {
    if manifest.format_version != PROJECT_FORMAT {
        return Err(crate::product_message!(
            "backend.arxml.project.format_version_unsupported",
            "version" => manifest.format_version
        ));
    }
    if manifest.profile_hint != crate::integration::PROFILE
        && manifest.profile_hint != "unrecognized"
    {
        return Err(crate::product_message!(
            "backend.arxml.project.profile_unsupported",
            "profile" => &manifest.profile_hint
        ));
    }
    if manifest.declared_release != "R24-11" || manifest.inputs.is_empty() {
        return Err(crate::product_message!(
            "backend.arxml.project.manifest_release_or_inputs_invalid"
        ));
    }
    let mut paths = BTreeSet::new();
    for input in &manifest.inputs {
        let path = relative_path(&input.path)?;
        if !path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("arxml"))
            || !paths.insert(input.path.to_ascii_lowercase())
        {
            return Err(crate::product_message!(
                "backend.arxml.project.arxml_paths_must_be_unique"
            ));
        }
    }
    if let Some(layers) = &manifest.layers {
        layers.validate_members(manifest)?;
    }
    let mut slots = BTreeSet::new();
    for input in &manifest.application_inputs {
        relative_path(&input.path)?;
        if input
            .producer_slot
            .strip_prefix(crate::integration::PROFILE)
            .is_none_or(|rest| !rest.starts_with(':') || rest.len() <= 1)
            || !slots.insert(&input.producer_slot)
            || !paths.insert(input.path.to_ascii_lowercase())
        {
            return Err(crate::product_message!(
                "backend.arxml.project.application_slot_or_path_invalid"
            ));
        }
    }
    let mut catalogs = BTreeSet::new();
    let mut previous = None;
    for identity in &manifest.accepted_extension_definitions {
        if identity.release != "R24-11"
            || identity.version.is_empty()
            || identity.catalog_id.is_empty()
            || identity.sha256.len() != 64
            || !identity.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
            || !catalogs.insert(&identity.catalog_id)
            || previous.is_some_and(|id: &String| id >= &identity.catalog_id)
        {
            return Err(crate::product_message!(
                "backend.arxml.project.accepted_catalog_identities_invalid"
            ));
        }
        previous = Some(&identity.catalog_id);
    }
    if let Some(delivery) = &manifest.delivery {
        let output = delivery
            .output_dir
            .as_deref()
            .filter(|value| !value.is_empty())
            .map(relative_path)
            .transpose()?;
        let build = delivery
            .build_dir
            .as_deref()
            .filter(|value| !value.is_empty())
            .map(relative_path)
            .transpose()?;
        if let (Some(output), Some(build)) = (output, build)
            && (output.starts_with(build) || build.starts_with(output))
        {
            return Err(crate::product_message!(
                "backend.arxml.project.delivery_paths_overlap"
            ));
        }
        if let Some(sdk) = &delivery.external_sdk {
            let trimmed = sdk.path.trim();
            if trimmed.is_empty() || trimmed.chars().any(|ch| ch.is_control()) {
                return Err(crate::product_message!(
                    "backend.arxml.project.external_sdk_path_invalid"
                ));
            }
        }
    }
    Ok(())
}

fn template_files(
    name: &str,
    template: &str,
) -> Result<(String, Vec<ProjectFilePreview>, Vec<ProjectInput>), crate::message::LocalizedText> {
    if !valid_name(name) {
        return Err(crate::product_message!(
            "backend.arxml.project.project_name_constraints"
        ));
    }
    if !matches!(template, "standard-ecu" | "demo-ecu") {
        return Err(crate::product_message!(
            "backend.arxml.project.unknown_template_id"
        ));
    }
    let mut files = Vec::new();
    let profile: String = crate::integration::PROFILE.into();
    // Product-original single application component project on the
    // generation mainline; not official archive payloads.
    let originals = [
        (
            "extract.arxml",
            include_str!("../../resources/templates/standard-ecu/extract.arxml"),
        ),
        (
            "types.arxml",
            include_str!("../../resources/templates/standard-ecu/types.arxml"),
        ),
        (
            "application.arxml",
            include_str!("../../resources/templates/standard-ecu/application.arxml"),
        ),
        (
            "composition.arxml",
            include_str!("../../resources/templates/standard-ecu/composition.arxml"),
        ),
        (
            "bsw.arxml",
            include_str!("../../resources/templates/standard-ecu/bsw.arxml"),
        ),
        (
            "ecuc.arxml",
            include_str!("../../resources/templates/standard-ecu/ecuc.arxml"),
        ),
        (
            "services.arxml",
            include_str!("../../resources/templates/standard-ecu/services.arxml"),
        ),
    ];
    for (path, original) in originals {
        let document = Document::parse(original).map_err(|error| error.to_string())?;
        let mut patches = Vec::new();
        for node in document.descendants().filter(|node| node.is_element()) {
            if template == "demo-ecu" {
                // Keep the reference echo SWC and Classical CAN diagnostic route.
                // Only its TxValue frame uses the controller's FD data phase.
                match node.tag_name().name() {
                    "PARAMETER-VALUES"
                        if node
                            .parent()
                            .and_then(definition)
                            .is_some_and(|d| d.ends_with("/CanControllerBaudrateConfig")) =>
                    {
                        let end = node.range().end;
                        patches.push(Patch {
                            range: end..end,
                            value: format!(
                                concat!("\n", include_str!("../../resources/templates/can-fd.xml")),
                                fd_kbps = 2000
                            )
                            .trim_end()
                            .to_owned(),
                        });
                    }
                    "CAN-FD-FRAME-SUPPORT"
                        if node
                            .parent()
                            .and_then(|n| child_text(n, "SHORT-NAME"))
                            .as_deref()
                            == Some("TxValueTrigger") =>
                    {
                        patch_text(node, "true".into(), &mut patches)?;
                    }
                    "VALUE"
                        if node
                            .parent()
                            .and_then(definition)
                            .is_some_and(|d| d.ends_with("/CanIfTxPduCanIdType"))
                            && node
                                .ancestors()
                                .find(|n| n.has_tag_name("ECUC-CONTAINER-VALUE"))
                                .and_then(|n| child_text(n, "SHORT-NAME"))
                                .as_deref()
                                == Some("TxValue") =>
                    {
                        patch_text(node, "STANDARD_FD_CAN".into(), &mut patches)?;
                    }
                    _ => {}
                }
            }
            if node.tag_name().name() == "ECU-INSTANCE"
                && child_text(node, "SHORT-NAME").as_deref() == Some("ReferenceEcu")
            {
                for leaf in node
                    .children()
                    .filter(|child| child.has_tag_name((NS, "SHORT-NAME")))
                {
                    patch_text(leaf, name.into(), &mut patches)?;
                }
            } else if node.tag_name().name().ends_with("-REF")
                && let Some(path) = node
                    .text()
                    .and_then(|value| value.strip_prefix("/Extract/ReferenceEcu"))
                && (path.is_empty() || path.starts_with('/'))
            {
                patches.push(Patch {
                    range: super::projection::simple_text_range(node)?,
                    value: format!("/Extract/{name}{path}"),
                });
            }
        }
        let mut contents = original.to_owned();
        apply_patches(&mut contents, &mut patches)?;
        files.push(ProjectFilePreview {
            path: path.into(),
            contents,
        });
    }
    let inputs = files
        .iter()
        .map(|file| ProjectInput {
            path: file.path.clone(),
            readonly: false,
            role_hint: Some("source".into()),
        })
        .collect();
    Ok((profile, files, inputs))
}

pub(crate) fn build_and_validate_preview(
    directory: &Path,
    name: &str,
    template_id: &str,
    mut files: Vec<ProjectFilePreview>,
    inputs: Vec<ProjectInput>,
    profile: String,
    fingerprint_salt: &str,
) -> Result<(ProjectCreationPreview, Workspace), crate::message::LocalizedText> {
    let directory = destination(directory)?;
    let manifest = ProjectManifest {
        schema: None,
        format_version: PROJECT_FORMAT,
        name: Some(name.into()),
        layers: None,
        declared_release: "R24-11".into(),
        profile_hint: profile,
        inputs,
        application_inputs: Vec::new(),
        accepted_extension_definitions: Vec::new(),
        delivery: None,
        extra: BTreeMap::new(),
    };
    files.push(ProjectFilePreview {
        path: autra_manifest_file_name(name),
        contents: render_manifest(&manifest)?,
    });
    files.push(ProjectFilePreview {
        path: GITIGNORE_FILE.into(),
        contents: DEFAULT_GITIGNORE.into(),
    });
    let catalog = Arc::new(crate::definitions::DefinitionCatalog::builtin()?);
    let mut preview = ProjectCreationPreview {
        revision: String::new(),
        template_id: template_id.into(),
        directory: directory.display().to_string(),
        name: name.into(),
        files,
        accepted_extension_definitions: Vec::new(),
    };
    let workspace = from_preview(&preview, catalog.clone(), true)?;
    preview.revision = preview_revision(&preview, fingerprint_salt, &catalog)?;
    Ok((preview, workspace))
}

fn preview_revision(
    preview: &ProjectCreationPreview,
    input: &str,
    catalog: &crate::definitions::DefinitionCatalog,
) -> Result<String, crate::message::LocalizedText> {
    let mut content = preview.clone();
    content.revision.clear();
    let mut digest = Sha256::new();
    digest.update(serde_json::to_vec(&content).map_err(|error| error.to_string())?);
    digest.update(input.as_bytes());
    let identity = crate::rules::rule_set_identity()?;
    digest.update(serde_json::to_vec(&identity).map_err(|error| error.to_string())?);
    digest.update(catalog.fingerprint(&identity).as_bytes());
    Ok(hex::encode(digest.finalize()))
}

fn from_preview(
    preview: &ProjectCreationPreview,
    catalog: Arc<crate::definitions::DefinitionCatalog>,
    require_definition: bool,
) -> Result<Workspace, crate::message::LocalizedText> {
    let root = PathBuf::from(&preview.directory);
    let mut manifest_files = preview
        .files
        .iter()
        .filter(|file| is_project_manifest_file_name(&file.path));
    let manifest_file = manifest_files
        .next()
        .ok_or_else(|| crate::product_message!("backend.arxml.project.preview_manifest_missing"))?;
    if manifest_files.next().is_some() {
        return Err(crate::product_message!(
            "backend.arxml.project.invalid_manifest_file"
        ));
    }
    let manifest: ProjectManifest =
        serde_json::from_str(&manifest_file.contents).map_err(|error| error.to_string())?;
    validate_manifest(&manifest)?;
    let mut files = Vec::new();
    for input in &manifest.inputs {
        let file = preview
            .files
            .iter()
            .find(|file| file.path == input.path)
            .ok_or_else(|| {
                crate::product_message!("backend.arxml.project.preview_arxml_member_missing")
            })?;
        if file.contents.len() > 50 * 1024 * 1024
            || file.contents.contains("<!DOCTYPE")
            || file.contents.contains("<!ENTITY")
        {
            return Err(crate::product_message!(
                "backend.arxml.project.unsafe_source"
            ));
        }
        let document = Document::parse(&file.contents).map_err(|error| error.to_string())?;
        if document.root_element().tag_name().namespace() != Some(NS)
            || document.root_element().tag_name().name() != "AUTOSAR"
        {
            return Err(crate::product_message!(
                "backend.arxml.project.source_not_autosar_xml"
            ));
        }
        files.push(SourceFile {
            path: root.join(&input.path),
            text: file.contents.clone(),
            saved: file.contents.clone(),
            created_in_memory: false,
        });
    }
    files.sort_by(|left, right| left.path.cmp(&right.path));
    let saved_baselines = files
        .iter()
        .map(|file| (file.path.clone(), file.saved.clone()))
        .collect();
    let application_bytes = manifest
        .application_inputs
        .iter()
        .map(|input| {
            preview
                .files
                .iter()
                .find(|file| file.path == input.path)
                .map(|file| (input.path.clone(), file.contents.as_bytes().to_vec()))
                .ok_or_else(|| {
                    crate::product_message!(
                        "backend.arxml.project.preview_application_member_missing"
                    )
                })
        })
        .collect::<Result<_, _>>()?;
    let mut workspace = Workspace {
        files,
        saved_baselines,
        issues: Vec::new(),
        integration_input_root: Some(root.clone()),
        catalog,
        snapshot: Arc::default(),
        epoch: super::projection::new_epoch(),
        next_identity: 0,
        revision: 0,
        project: Some(ProjectMembership {
            path: root.join(&manifest_file.path),
            manifest,
            saved: manifest_file.contents.clone(),
            current: manifest_file.contents.clone(),
            application_bytes,
            extension_diagnostics: Vec::new(),
        }),
        history: super::history::WorkspaceHistory::default(),
    };
    workspace.verify_project_base()?;
    workspace.refresh()?;
    for scope in &workspace.snapshot.validation {
        if (scope.scope == ValidationScope::Schema
            || (require_definition && scope.scope == ValidationScope::Definition))
            && let Some(issue) = scope
                .diagnostics
                .iter()
                .find(|issue| matches!(issue.severity, Severity::Error))
        {
            return Err(crate::message::LocalizedText::messages([
                crate::product_message!(
                    "backend.arxml.project.preview_validation_failed",
                    "code" => &issue.code
                ),
                issue.message.clone(),
            ]));
        }
    }
    Ok(workspace)
}

pub(crate) fn publish(
    preview: &ProjectCreationPreview,
    workspace: Workspace,
) -> Result<Workspace, crate::message::LocalizedText> {
    let target = destination(Path::new(&preview.directory))?;
    let parent = target
        .parent()
        .ok_or_else(|| crate::product_message!("backend.arxml.project.directory_parent_missing"))?;
    let stage = parent.join(format!(
        ".autosar-project-{}",
        super::projection::new_epoch()
    ));
    fs::create_dir(&stage).map_err(|error| error.to_string())?;
    let result = (|| -> Result<(), crate::message::LocalizedText> {
        for file in &preview.files {
            let relative = relative_path(&file.path)?;
            let path = stage.join(relative);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).map_err(|error| error.to_string())?;
            }
            let mut handle = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
                .map_err(|error| error.to_string())?;
            handle
                .write_all(file.contents.as_bytes())
                .and_then(|_| handle.sync_all())
                .map_err(|error| error.to_string())?;
        }
        // Recheck immediately before atomic publication. An existing empty selected directory is removed only if still empty.
        destination(&target)?;
        if target.exists() {
            fs::remove_dir(&target).map_err(|error| error.to_string())?;
        }
        fs::rename(&stage, &target).map_err(|error| error.to_string())?;
        Ok(())
    })();
    if let Err(error) = result {
        // Stage is privately owned and never accepted as a finished project.
        let cleanup = fs::remove_dir_all(&stage);
        return Err(match cleanup {
            Ok(()) => error,
            Err(cleanup) => crate::message::LocalizedText::messages([
                error,
                crate::product_message!("backend.arxml.project.private_staging_cleanup_failed"),
                cleanup.to_string().into(),
            ]),
        });
    }
    Ok(workspace)
}

impl Workspace {
    /// Captures only saved, owned members after checking the live source boundary.
    pub fn generation_snapshot(&self) -> Result<GenerationSnapshot, crate::message::LocalizedText> {
        crate::rules::rule_set_identity()?;
        if self.is_dirty() {
            return Err(crate::product_message!(
                "backend.arxml.project.save_before_native_delivery"
            ));
        }
        self.verify_saved_sources()?;
        let accepted = self.catalog.accepted_extensions();
        let (manifest, manifest_bytes, manifest_path, root) = if let Some(project) = &self.project {
            validate_manifest(&project.manifest)?;
            if project.manifest.accepted_extension_definitions != accepted {
                return Err(crate::product_message!(
                    "backend.arxml.project.saved_catalog_acceptance_mismatch"
                ));
            }
            (
                project.manifest.clone(),
                project.saved.as_bytes().to_vec(),
                Some(project.path.clone()),
                Some(
                    project
                        .path
                        .parent()
                        .ok_or_else(|| {
                            crate::product_message!("backend.arxml.project.project_root_missing")
                        })?
                        .to_owned(),
                ),
            )
        } else {
            let mut names = BTreeSet::new();
            let mut inputs = Vec::with_capacity(self.files.len());
            for file in &self.files {
                let name = file
                    .path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .ok_or_else(|| {
                        crate::product_message!("backend.arxml.project.source_name_not_utf_eight")
                    })?;
                relative_path(name)?;
                if !names.insert(name.to_ascii_lowercase()) {
                    return Err(crate::product_message!(
                        "backend.arxml.project.direct_source_names_collide"
                    ));
                }
                inputs.push(ProjectInput {
                    path: name.into(),
                    readonly: false,
                    role_hint: Some("source".into()),
                });
            }
            let manifest = ProjectManifest {
                schema: None,
                format_version: PROJECT_FORMAT,
                name: Some(self.display_name()),
                layers: None,
                declared_release: "R24-11".into(),
                profile_hint: self.snapshot.profile.clone(),
                inputs,
                application_inputs: Vec::new(),
                accepted_extension_definitions: accepted,
                delivery: None,
                extra: BTreeMap::new(),
            };
            let bytes = render_manifest(&manifest)?.into_bytes();
            (manifest, bytes, None, None)
        };
        if manifest.inputs.len() != self.files.len() {
            return Err(crate::product_message!(
                "backend.arxml.project.source_membership_not_exact"
            ));
        }
        let mut inputs = Vec::with_capacity(manifest.inputs.len());
        let mut owned = BTreeSet::new();
        for member in &manifest.inputs {
            let file = self
                .files
                .iter()
                .find(|file| match &root {
                    Some(root) => file.path == root.join(&member.path),
                    None => {
                        file.path.file_name().and_then(|name| name.to_str())
                            == Some(member.path.as_str())
                    }
                })
                .ok_or_else(|| {
                    crate::product_message!("backend.arxml.project.declared_source_not_owned")
                })?;
            if !owned.insert(&file.path) {
                return Err(crate::product_message!(
                    "backend.arxml.project.duplicate_source_identity"
                ));
            }
            inputs.push(GenerationInputSnapshot {
                logical_path: member.path.clone(),
                disk_path: file.path.clone(),
                bytes: file.saved.as_bytes().to_vec(),
            });
        }
        let mut applications = Vec::with_capacity(manifest.application_inputs.len());
        if let Some(project) = &self.project {
            if project.application_bytes.len() != manifest.application_inputs.len() {
                return Err(crate::product_message!(
                    "backend.arxml.project.application_byte_ownership_mismatch"
                ));
            }
            for member in &manifest.application_inputs {
                applications.push(GenerationInputSnapshot {
                    logical_path: member.path.clone(),
                    disk_path: root
                        .as_ref()
                        .ok_or_else(|| {
                            crate::product_message!(
                                "backend.arxml.project.application_root_missing"
                            )
                        })?
                        .join(&member.path),
                    bytes: project
                        .application_bytes
                        .get(&member.path)
                        .ok_or_else(|| {
                            crate::product_message!(
                                "backend.arxml.project.declared_application_bytes_missing"
                            )
                        })?
                        .clone(),
                });
            }
        }
        inputs.sort_by(|left, right| left.logical_path.cmp(&right.logical_path));
        applications.sort_by(|left, right| left.logical_path.cmp(&right.logical_path));
        Ok(GenerationSnapshot {
            manifest,
            manifest_bytes,
            manifest_path,
            project_root: root,
            inputs,
            applications,
        })
    }

    pub fn preview_project_creation(
        directory: &Path,
        name: &str,
        template_id: &str,
    ) -> Result<ProjectCreationPreview, crate::message::LocalizedText> {
        let directory = destination(directory)?;
        let (profile, mut files, inputs) = template_files(name, template_id)?;
        let manifest = ProjectManifest {
            schema: None,
            format_version: PROJECT_FORMAT,
            name: Some(name.into()),
            layers: None,
            declared_release: "R24-11".into(),
            profile_hint: profile,
            inputs,
            application_inputs: Vec::new(),
            accepted_extension_definitions: Vec::new(),
            delivery: None,
            extra: BTreeMap::new(),
        };
        files.push(ProjectFilePreview {
            path: autra_manifest_file_name(name),
            contents: render_manifest(&manifest)?,
        });
        files.push(ProjectFilePreview {
            path: GITIGNORE_FILE.into(),
            contents: DEFAULT_GITIGNORE.into(),
        });
        let catalog = Arc::new(crate::definitions::DefinitionCatalog::builtin()?);
        let mut preview = ProjectCreationPreview {
            revision: String::new(),
            template_id: template_id.into(),
            directory: directory.display().to_string(),
            name: name.into(),
            files,
            accepted_extension_definitions: Vec::new(),
        };
        from_preview(&preview, catalog.clone(), true)?;
        preview.revision = preview_revision(&preview, "", &catalog)?;
        Ok(preview)
    }

    pub fn create_project_previewed(
        preview: &ProjectCreationPreview,
    ) -> Result<Self, crate::message::LocalizedText> {
        let expected = Self::preview_project_creation(
            Path::new(&preview.directory),
            &preview.name,
            &preview.template_id,
        )?;
        if *preview != expected {
            return Err(crate::product_message!(
                "backend.arxml.project.creation_preview_changed"
            ));
        }
        let workspace = from_preview(
            &expected,
            Arc::new(crate::definitions::DefinitionCatalog::builtin()?),
            true,
        )?;
        publish(&expected, workspace)
    }

    pub fn preview_save_as_project(
        &self,
        directory: &Path,
    ) -> Result<ProjectCreationPreview, crate::message::LocalizedText> {
        self.ensure_sources_current()?;
        self.check_configuration_transition(self)?;
        let directory = destination(directory)?;
        let mut paths = BTreeSet::new();
        let mut files = Vec::new();
        let mut inputs = Vec::new();
        for file in &self.files {
            let path = if let Some(project) = &self.project {
                let root = project.path.parent().ok_or_else(|| {
                    crate::product_message!("backend.arxml.project.manifest_root_missing")
                })?;
                file.path
                    .strip_prefix(root)
                    .map_err(|error| error.to_string())?
                    .to_str()
                    .ok_or_else(|| {
                        crate::product_message!("backend.arxml.project.member_path_not_utf_eight")
                    })?
                    .replace('\\', "/")
            } else {
                file.path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .ok_or_else(|| {
                        crate::product_message!("backend.arxml.project.source_name_not_utf_eight")
                    })?
                    .to_owned()
            };
            relative_path(&path)?;
            if !paths.insert(path.to_ascii_lowercase()) {
                return Err(crate::product_message!(
                    "backend.arxml.project.save_as_source_names_conflict"
                ));
            }
            inputs.push(
                self.project_manifest()
                    .and_then(|manifest| manifest.inputs.iter().find(|input| input.path == path))
                    .cloned()
                    .unwrap_or_else(|| ProjectInput {
                        path: path.clone(),
                        readonly: false,
                        role_hint: Some("source".into()),
                    }),
            );
            files.push(ProjectFilePreview {
                path,
                contents: file.text.clone(),
            });
        }
        let application_inputs = self
            .project
            .as_ref()
            .map(|project| project.manifest.application_inputs.clone())
            .unwrap_or_default();
        if let Some(project) = &self.project {
            for input in &application_inputs {
                let bytes = project.application_bytes.get(&input.path).ok_or_else(|| {
                    crate::product_message!("backend.arxml.project.application_snapshot_missing")
                })?;
                files.push(ProjectFilePreview {
                    path: input.path.clone(),
                    contents: String::from_utf8(bytes.clone()).map_err(|_| {
                        crate::product_message!(
                            "backend.arxml.project.application_source_must_be_utf_eight"
                        )
                    })?,
                });
            }
        }
        let accepted = self.catalog.accepted_extensions();
        let copy_name = self.display_name();
        let manifest = if let Some(existing) = self.project_manifest() {
            if existing.layers.is_some() {
                let mut cloned = existing.clone();
                if cloned.name.is_none() {
                    cloned.name = Some(copy_name.clone());
                }
                cloned
            } else {
                ProjectManifest {
                    schema: existing.schema.clone(),
                    format_version: PROJECT_FORMAT,
                    name: existing.name.clone().or_else(|| Some(copy_name.clone())),
                    layers: None,
                    declared_release: "R24-11".into(),
                    profile_hint: self.snapshot.profile.clone(),
                    inputs,
                    application_inputs,
                    accepted_extension_definitions: accepted.clone(),
                    delivery: existing.delivery.clone(),
                    extra: existing.extra.clone(),
                }
            }
        } else {
            ProjectManifest {
                schema: None,
                format_version: PROJECT_FORMAT,
                name: Some(copy_name.clone()),
                layers: None,
                declared_release: "R24-11".into(),
                profile_hint: self.snapshot.profile.clone(),
                inputs,
                application_inputs,
                accepted_extension_definitions: accepted.clone(),
                delivery: None,
                extra: BTreeMap::new(),
            }
        };
        validate_manifest(&manifest)?;
        let manifest_name =
            autra_manifest_file_name(manifest.name.as_deref().unwrap_or(&copy_name));
        files.push(ProjectFilePreview {
            path: manifest_name,
            contents: render_manifest(&manifest)?,
        });
        let gitignore_contents = self
            .project_root()
            .map(|root| root.join(GITIGNORE_FILE))
            .filter(|path| path.is_file())
            .and_then(|path| read_bounded(&path).ok())
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .unwrap_or_else(|| DEFAULT_GITIGNORE.to_owned());
        files.push(ProjectFilePreview {
            path: GITIGNORE_FILE.into(),
            contents: gitignore_contents,
        });
        let mut preview = ProjectCreationPreview {
            revision: String::new(),
            template_id: "save-as-project".into(),
            directory: directory.display().to_string(),
            // The copy keeps the configuration and therefore its name.
            name: copy_name,
            files,
            accepted_extension_definitions: accepted,
        };
        preview.revision = preview_revision(&preview, &self.input_fingerprint()?, &self.catalog)?;
        Ok(preview)
    }

    pub fn save_as_project_previewed(
        &self,
        preview: &ProjectCreationPreview,
    ) -> Result<Self, crate::message::LocalizedText> {
        let expected = self.preview_save_as_project(Path::new(&preview.directory))?;
        if *preview != expected {
            return Err(crate::product_message!(
                "backend.arxml.project.save_as_preview_stale"
            ));
        }
        let workspace = from_preview(&expected, self.catalog.clone(), false)?;
        publish(&expected, workspace)
    }

    pub fn open_project_manifest(
        path: &Path,
        cache_root: &Path,
    ) -> Result<Self, crate::message::LocalizedText> {
        Self::open_project_using(path, |manifest| {
            let mut catalog = crate::definitions::DefinitionCatalog::builtin()?;
            let diagnostics =
                catalog.restore_extensions(&manifest.accepted_extension_definitions, cache_root)?;
            Ok((catalog, diagnostics))
        })
    }

    /// Opens a sealed project using only the caller's explicitly accepted catalogs.
    pub fn open_project_with_catalog(
        path: &Path,
        accepted: &crate::definitions::DefinitionCatalog,
    ) -> Result<Self, crate::message::LocalizedText> {
        Self::open_project_using(path, |manifest| {
            let identities = accepted.accepted_extensions();
            for required in &manifest.accepted_extension_definitions {
                if !identities.contains(required) {
                    return Err(crate::product_message!(
                        "backend.arxml.project.exact_catalog_not_accepted",
                        "catalog_id" => &required.catalog_id
                    ));
                }
            }
            let mut catalog = accepted.clone();
            for identity in identities {
                if !manifest.accepted_extension_definitions.contains(&identity) {
                    catalog.remove_extension(&identity.catalog_id)?;
                }
            }
            Ok((catalog, Vec::new()))
        })
    }

    fn open_project_using(
        path: &Path,
        restore: impl FnOnce(
            &ProjectManifest,
        ) -> Result<
            (
                crate::definitions::DefinitionCatalog,
                Vec<ConfigurationDiagnostic>,
            ),
            crate::message::LocalizedText,
        >,
    ) -> Result<Self, crate::message::LocalizedText> {
        let selected = resolve_project_manifest_path(path)?;
        let path = fs::canonicalize(selected).map_err(|error| error.to_string())?;
        let root = path.parent().ok_or_else(|| {
            crate::product_message!("backend.arxml.project.manifest_root_missing")
        })?;
        let saved = String::from_utf8(read_bounded(&path)?).map_err(|error| error.to_string())?;
        let manifest = parse_project_manifest(saved.as_bytes())?;
        let (catalog, diagnostics) = restore(&manifest)?;
        let mut sources = Vec::new();
        for input in &manifest.inputs {
            let path = root.join(relative_path(&input.path)?);
            safe_path(&path, false)?;
            sources.push(path);
        }
        let mut application_bytes = BTreeMap::new();
        for input in &manifest.application_inputs {
            let path = root.join(relative_path(&input.path)?);
            safe_path(&path, false)?;
            application_bytes.insert(input.path.clone(), read_bounded(&path)?);
        }
        let input_root = root.to_owned();
        let membership = ProjectMembership {
            path,
            manifest,
            saved: saved.clone(),
            current: saved,
            application_bytes,
            extension_diagnostics: diagnostics,
        };
        let workspace = super::load_sources_with(sources, |workspace| {
            workspace.catalog = Arc::new(catalog);
            workspace.integration_input_root = Some(input_root);
            workspace.project = Some(membership);
        })?;
        workspace.verify_project_base()?;
        // The hint never authorizes application slots: actual source semantics determine the profile.
        if let Some(members) = workspace
            .project
            .as_ref()
            .filter(|project| {
                !project.manifest.application_inputs.is_empty() && project.manifest.layers.is_none()
            })
            .map(|project| &project.manifest.application_inputs)
        {
            let sources = workspace
                .integration_sources()
                .map_err(super::integration_errors)?;
            let slots = crate::integration::ecu::application_slots_from_sources(&sources)
                .map_err(super::integration_errors)?;
            let matches = slots.len() == members.len()
                && slots.iter().all(|slot| {
                    members.iter().any(|input| {
                        input.producer_slot == slot.producer_slot
                            && slot.source_paths == [input.path.clone()]
                    })
                });
            if !matches {
                return Err(crate::product_message!(
                    "backend.arxml.project.application_live_slot_mismatch"
                ));
            }
        }
        workspace.ensure_sources_current()?;
        Ok(workspace)
    }

    pub fn accept_definition_catalog(
        &mut self,
        path: &Path,
        cache_root: &Path,
    ) -> Result<ExtensionDefinitionIdentity, crate::message::LocalizedText> {
        self.ensure_sources_current()?;
        let mut candidate = self.clone();
        let mut catalog = (*candidate.catalog).clone();
        let identity = catalog.accept_extension(path, cache_root)?;
        candidate.catalog = Arc::new(catalog);
        candidate.sync_project_acceptance()?;
        candidate.refresh()?;
        candidate.revision += 1;
        candidate.record_history_step(
            self,
            crate::product_message!("backend.operation.accept_definition_catalog"),
        );
        *self = candidate;
        Ok(identity)
    }

    pub fn remove_definition_catalog(
        &mut self,
        id: &str,
    ) -> Result<(), crate::message::LocalizedText> {
        self.ensure_sources_current()?;
        let mut candidate = self.clone();
        let mut catalog = (*candidate.catalog).clone();
        catalog.remove_extension(id)?;
        candidate.catalog = Arc::new(catalog);
        candidate.sync_project_acceptance()?;
        candidate.refresh()?;
        candidate.revision += 1;
        candidate.record_history_step(
            self,
            crate::product_message!("backend.operation.remove_definition_catalog"),
        );
        *self = candidate;
        Ok(())
    }

    fn sync_project_acceptance(&mut self) -> Result<(), crate::message::LocalizedText> {
        if let Some(project) = &mut self.project {
            project.manifest.accepted_extension_definitions = self.catalog.accepted_extensions();
            project.current = render_manifest(&project.manifest)?;
            project.extension_diagnostics.clear();
        }
        Ok(())
    }

    pub fn project_manifest(&self) -> Option<&ProjectManifest> {
        self.project.as_ref().map(|project| &project.manifest)
    }

    pub fn project_manifest_path(&self) -> Option<&Path> {
        self.project.as_ref().map(|project| project.path.as_path())
    }

    pub fn project_root(&self) -> Option<&Path> {
        self.project
            .as_ref()
            .and_then(|project| project.path.parent())
    }

    pub fn project_delivery_defaults(&self) -> Option<&ProjectDeliveryDefaults> {
        self.project
            .as_ref()
            .and_then(|project| project.manifest.delivery.as_ref())
    }

    pub fn default_delivery_mode(&self) -> DeliveryMode {
        self.project_delivery_defaults()
            .and_then(|delivery| delivery.mode)
            .unwrap_or_default()
    }

    pub fn default_with_app_tests(&self) -> bool {
        self.project_delivery_defaults()
            .and_then(|delivery| delivery.with_app_tests)
            .unwrap_or(false)
    }

    pub fn default_external_sdk(&self) -> Option<&ExternalSdkBinding> {
        self.project_delivery_defaults()
            .and_then(|delivery| delivery.external_sdk.as_ref())
    }

    pub fn definition_catalog(&self) -> &crate::definitions::DefinitionCatalog {
        &self.catalog
    }
}
