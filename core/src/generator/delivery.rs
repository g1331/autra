//! Source-only native delivery and strict v2 import. No official resource is read.
//! Configuration/member state remains owned by Workspace; this module only seals
//! immutable delivery snapshots and verifies producer-owned outputs.

pub(crate) mod ownership;
pub(crate) mod reopen;

pub use ownership::FileOwner;
pub use reopen::{NativeHandoff, open_handoff, require_current_format};

use crate::Workspace;
use crate::arxml::{ProjectInput, ProjectManifest};
use crate::definitions::DefinitionCatalog;
use crate::integration::ValidatedIntegrationPlan;
use crate::prepared::PreparedFile;
use crate::project_model::{ExtensionDefinitionIdentity, RuleSetIdentity};
use crate::target::BuildTarget;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

pub const FORMAT: &str = "autosar-workbench-handoff-v5";
pub(crate) const PROJECT_PATH: &str = "inputs/workbench-project.json";
pub const HANDOFF_PATH: &str = "meta/handoff.json";

/// The sealed snapshot of a live `application/<SWC>.c`: `app/<SWC>/<SWC>.c`.
pub(crate) fn application_package_path(logical: &str) -> Option<String> {
    let relative = logical.strip_prefix("application/")?;
    let component = relative.strip_suffix(".c")?;
    (!component.is_empty() && !component.contains('/'))
        .then(|| format!("app/{component}/{relative}"))
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ApplicationSlotDescriptor {
    pub producer_slot: String,
    pub component_path: String,
    pub source_paths: Vec<String>,
    pub generated_headers: Vec<String>,
    pub entry_symbols: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResourceIdentities {
    pub rule_set_identity: RuleSetIdentity,
    pub required_extension_definitions: Vec<ExtensionDefinitionIdentity>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InputKind {
    Arxml,
    Application,
    #[serde(rename = "inactive-application")]
    InactiveApplication,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputSnapshot {
    pub logical_path: String,
    pub package_path: String,
    pub kind: InputKind,
    pub sha256: String,
    pub role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub producer_slot: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HandoffMetadata {
    pub format: String,
    pub producer_version: String,
    pub profile_id: String,
    pub target_id: BuildTarget,
    pub project_path: String,
    pub resource_identities: ResourceIdentities,
    pub input_snapshots: Vec<InputSnapshot>,
}

#[derive(Clone, Debug)]
pub(crate) struct SourceGuard {
    pub path: PathBuf,
    pub sha256: String,
}

#[derive(Clone, Debug)]
pub(crate) struct NativeGuard {
    pub resources: ResourceIdentities,
    pub sources: Vec<SourceGuard>,
    pub roots: Vec<PathBuf>,
    /// Authoritative subdirectories strictly inside a project root (e.g. `application/` or
    /// layered source subdirs) where generated output must never nest.
    pub protected_trees: Vec<PathBuf>,
    pub catalog: DefinitionCatalog,
    pub revision_identity: String,
}

impl NativeGuard {
    pub(crate) fn verify(&self, output: Option<&Path>) -> Result<(), crate::LocalizedText> {
        if crate::rules::rule_set_identity()? != self.resources.rule_set_identity {
            return Err(crate::product_message!(
                "backend.delivery.rule_identity_changed"
            ));
        }
        consumer_catalog(
            &self.catalog,
            &self.resources.required_extension_definitions,
        )?;
        for source in &self.sources {
            let bytes = read_source(&source.path)?;
            if digest(&bytes) != source.sha256 {
                return Err(
                    crate::product_message!("backend.delivery.source_changed", "path" => source.path.display()),
                );
            }
        }
        if let Some(output) = output {
            let output = comparison_path(&super::output::output_path(output)?)?;
            for source in &self.sources {
                let source_path = comparison_path(&source.path)?;
                if source_path == output
                    || source_path.starts_with(&output)
                    || output.starts_with(&source_path)
                {
                    return Err(crate::product_message!(
                        "backend.delivery.output_source_overlap"
                    ));
                }
            }
            for tree in &self.protected_trees {
                let tree = comparison_path(tree)?;
                if output.starts_with(&tree) || tree.starts_with(&output) {
                    return Err(crate::product_message!(
                        "backend.delivery.output_source_overlap"
                    ));
                }
            }
            for root in &self.roots {
                let root = comparison_path(root)?;
                if root.starts_with(&output) {
                    return Err(crate::product_message!(
                        "backend.delivery.output_source_overlap"
                    ));
                }
            }
        }
        Ok(())
    }
}

pub(crate) struct NativeInputs {
    pub manifest: ProjectManifest,
    original_manifest: Option<Vec<u8>>,
    pub configuration: Vec<(String, Vec<u8>)>,
    pub application: Vec<(String, Vec<u8>)>,
    pub resources: ResourceIdentities,
    pub definition_fingerprint: String,
    pub preparation_identity: String,
    pub guard: NativeGuard,
    // Workspace identity includes the original on-disk manifest bytes. Keep
    // that immutable seed separate from canonical consumer preparation bytes.
    revision_source_identity: Option<String>,
}

pub(crate) fn digest(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

pub(crate) fn json_bytes(value: &impl Serialize) -> Result<Vec<u8>, crate::LocalizedText> {
    let mut bytes = serde_json::to_vec_pretty(value)
        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    bytes.push(b'\n');
    Ok(bytes)
}

pub(crate) fn safe_relative(value: &str) -> Result<&Path, crate::LocalizedText> {
    let path = Path::new(value);
    if value.is_empty()
        || value.contains(['\\', ':'])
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
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(
            crate::product_message!("backend.delivery.portable_path_unsafe", "path" => value),
        );
    }
    Ok(path)
}

pub(crate) fn refuse_links(path: &Path, allow_missing: bool) -> Result<(), crate::LocalizedText> {
    if path
        .components()
        .any(|part| matches!(part, Component::ParentDir))
    {
        return Err(crate::product_message!(
            "backend.delivery.parent_traversal_forbidden"
        ));
    }
    let absolute = if path.is_absolute() {
        path.to_owned()
    } else {
        std::env::current_dir()
            .map_err(|error| crate::LocalizedText::from(error.to_string()))?
            .join(path)
    };
    for ancestor in absolute.ancestors() {
        let metadata = match fs::symlink_metadata(ancestor) {
            Ok(metadata) => metadata,
            Err(error) if allow_missing && error.kind() == std::io::ErrorKind::NotFound => continue,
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
            return Err(
                crate::product_message!("backend.delivery.linked_path_refused", "path" => ancestor.display()),
            );
        }
    }
    Ok(())
}

/// Canonicalize the existing prefix, preserving only validated future children.
/// This gives source roots and new destinations the same normalized/case
/// representation without creating anything, following links, or leaking a
/// Windows verbatim (`\\?\`) prefix.
pub(crate) fn comparison_path(path: &Path) -> Result<PathBuf, crate::LocalizedText> {
    refuse_links(path, true)?;
    let mut existing = if path.is_absolute() {
        path.to_owned()
    } else {
        std::env::current_dir()
            .map_err(|error| crate::LocalizedText::from(error.to_string()))?
            .join(path)
    };
    let mut children = Vec::new();
    loop {
        match fs::symlink_metadata(&existing) {
            Ok(_) => break,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let child = existing.file_name().ok_or_else(|| {
                    crate::product_message!("backend.delivery.existing_ancestor_required")
                })?;
                children.push(child.to_owned());
                if !existing.pop() {
                    return Err(crate::product_message!(
                        "backend.delivery.existing_ancestor_required"
                    ));
                }
            }
            Err(error) => return Err(format!("{}: {error}", existing.display()).into()),
        }
    }
    let mut canonical = crate::target::strip_windows_verbatim_prefix(
        &fs::canonicalize(&existing)
            .map_err(|error| crate::LocalizedText::from(error.to_string()))?,
    );
    for child in children.into_iter().rev() {
        canonical.push(child);
    }
    Ok(canonical)
}

pub(crate) fn read_source(path: &Path) -> Result<Vec<u8>, crate::LocalizedText> {
    refuse_links(path, false)?;
    let file = fs::File::open(path)
        .map_err(|error| crate::LocalizedText::from(format!("{}: {error}", path.display())))?;
    let metadata = file
        .metadata()
        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    if !metadata.is_file() || metadata.len() > 50 * 1024 * 1024 {
        return Err(
            crate::product_message!("backend.delivery.source_boundary_invalid", "path" => path.display()),
        );
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(50 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    if bytes.len() > 50 * 1024 * 1024 {
        return Err(crate::product_message!(
            "backend.delivery.source_size_exceeded"
        ));
    }
    Ok(bytes)
}

pub(crate) fn consumer_catalog(
    catalog: &DefinitionCatalog,
    required: &[ExtensionDefinitionIdentity],
) -> Result<DefinitionCatalog, crate::LocalizedText> {
    let mut selected = catalog.clone();
    let accepted = selected.accepted_extensions();
    let mut previous = None;
    for identity in required {
        if previous.is_some_and(|id: &str| id >= identity.catalog_id.as_str())
            || identity.release != "R24-11"
            || !accepted.iter().any(|present| present == identity)
        {
            return Err(
                crate::product_message!("backend.delivery.required_extension_unaccepted", "catalog" => identity.catalog_id),
            );
        }
        previous = Some(identity.catalog_id.as_str());
    }
    for identity in accepted {
        if !required.iter().any(|needed| needed == &identity) {
            selected.remove_extension(&identity.catalog_id)?;
        }
    }
    Ok(selected)
}

fn snapshot_identity<'a>(
    manifest_bytes: &[u8],
    configuration: &'a [(String, Vec<u8>)],
    application: impl Iterator<Item = &'a (String, Vec<u8>)>,
    rule: &RuleSetIdentity,
    definitions: &str,
) -> Result<String, crate::LocalizedText> {
    let mut hash = Sha256::new();
    hash.update(b"autosar-native-consumer-snapshot-v1\0");
    hash.update(json_bytes(rule)?);
    hash.update(definitions.as_bytes());
    hash.update((manifest_bytes.len() as u64).to_le_bytes());
    hash.update(manifest_bytes);
    hash.update(env!("CARGO_PKG_VERSION").as_bytes());
    let mut sources: Vec<_> = configuration.iter().chain(application).collect();
    sources.sort_by(|left, right| left.0.cmp(&right.0));
    for (path, bytes) in sources {
        hash.update((path.len() as u64).to_le_bytes());
        hash.update(path.as_bytes());
        hash.update((bytes.len() as u64).to_le_bytes());
        hash.update(bytes);
    }
    Ok(hex::encode(hash.finalize()))
}

impl NativeInputs {
    fn manifest_bytes(&self) -> Result<Cow<'_, [u8]>, crate::LocalizedText> {
        match &self.original_manifest {
            Some(bytes) => Ok(Cow::Borrowed(bytes)),
            None => json_bytes(&self.manifest).map(Cow::Owned),
        }
    }

    pub(crate) fn refresh_snapshot_identity(&mut self) -> Result<(), crate::LocalizedText> {
        self.refresh_active_snapshot_identity(None)
    }

    pub(crate) fn refresh_active_snapshot_identity(
        &mut self,
        slots: Option<&[ApplicationSlotDescriptor]>,
    ) -> Result<(), crate::LocalizedText> {
        self.preparation_identity = snapshot_identity(
            &self.manifest_bytes()?,
            &self.configuration,
            self.application.iter().filter(|(path, _)| {
                slots.is_none_or(|slots| slots.iter().any(|slot| slot.source_paths.contains(path)))
            }),
            &self.resources.rule_set_identity,
            &self.definition_fingerprint,
        )?;
        self.guard.revision_identity = match &self.revision_source_identity {
            Some(source) => {
                let mut hash = Sha256::new();
                hash.update(b"autosar-native-guarded-consumer-snapshot-v1\0");
                hash.update(source.as_bytes());
                hash.update(self.preparation_identity.as_bytes());
                hex::encode(hash.finalize())
            }
            None => self.preparation_identity.clone(),
        };
        Ok(())
    }

    pub(crate) fn from_workspace(
        workspace: &Workspace,
        required: Vec<ExtensionDefinitionIdentity>,
    ) -> Result<Self, crate::LocalizedText> {
        let snapshot = workspace.generation_snapshot()?;
        let rule_set_identity = crate::rules::rule_set_identity()?;
        let catalog = consumer_catalog(workspace.definition_catalog(), &required)?;
        let definition_fingerprint = catalog.fingerprint(&rule_set_identity);
        let mut guards = Vec::new();
        let mut identity = Sha256::new();
        identity.update(b"autosar-native-generation-inputs-v1\0");
        identity.update(json_bytes(&rule_set_identity)?);
        identity.update(workspace.definition_fingerprint()?.as_bytes());
        identity.update(&snapshot.manifest_bytes);
        if let Some(path) = snapshot.manifest_path {
            guards.push(SourceGuard {
                path,
                sha256: digest(&snapshot.manifest_bytes),
            });
        }
        let mut configuration = Vec::new();
        let mut application = Vec::new();
        let mut roots = BTreeSet::new();
        let mut protected_trees = BTreeSet::new();
        let project_root = snapshot.project_root.clone();
        if let Some(root) = &project_root {
            roots.insert(root.clone());
        }
        for (sources, target) in [
            (snapshot.inputs, &mut configuration),
            (snapshot.applications, &mut application),
        ] {
            for source in sources {
                safe_relative(&source.logical_path)?;
                identity.update((source.logical_path.len() as u64).to_le_bytes());
                identity.update(source.logical_path.as_bytes());
                identity.update((source.bytes.len() as u64).to_le_bytes());
                identity.update(&source.bytes);
                if let Some(parent) = source.disk_path.parent() {
                    if let Some(root) = &project_root {
                        if parent != root.as_path() && parent.starts_with(root) {
                            protected_trees.insert(parent.to_owned());
                        }
                    } else {
                        protected_trees.insert(parent.to_owned());
                    }
                }
                guards.push(SourceGuard {
                    path: source.disk_path,
                    sha256: digest(&source.bytes),
                });
                target.push((source.logical_path, source.bytes));
            }
        }
        let mut manifest = snapshot.manifest;
        if manifest.layers.is_none() {
            manifest.accepted_extension_definitions = required.clone();
        }
        let original_manifest = manifest.layers.is_some().then_some(snapshot.manifest_bytes);
        let preparation_identity = snapshot_identity(
            original_manifest
                .as_deref()
                .unwrap_or(&json_bytes(&manifest)?),
            &configuration,
            application.iter(),
            &rule_set_identity,
            &definition_fingerprint,
        )?;
        let revision_source_identity = hex::encode(identity.finalize());
        Ok(Self {
            revision_source_identity: Some(revision_source_identity.clone()),
            manifest,
            original_manifest,
            configuration,
            application,
            resources: ResourceIdentities {
                rule_set_identity,
                required_extension_definitions: required,
            },
            definition_fingerprint,
            preparation_identity,
            guard: NativeGuard {
                resources: ResourceIdentities {
                    rule_set_identity: crate::rules::rule_set_identity()?,
                    required_extension_definitions: catalog.accepted_extensions(),
                },
                sources: guards,
                roots: roots.into_iter().collect(),
                protected_trees: protected_trees.into_iter().collect(),
                catalog,
                revision_identity: revision_source_identity,
            },
        })
    }

    pub(crate) fn from_plan(plan: &ValidatedIntegrationPlan) -> Result<Self, crate::LocalizedText> {
        if plan
            .sources()
            .iter()
            .any(|source| source.project_identity().is_some())
        {
            return Err("Prepare a layered plan with its original workspace.".into());
        }
        let description = plan.description();
        let identity = description.rule_set_identity.clone();
        if identity != crate::rules::rule_set_identity()? {
            return Err(crate::product_message!(
                "backend.delivery.plan_rule_identity_mismatch"
            ));
        }
        let catalog = DefinitionCatalog::builtin()?;
        let catalog = consumer_catalog(&catalog, &description.required_extension_definitions)?;
        let definition_fingerprint = catalog.fingerprint(&identity);
        let configuration: Vec<_> = plan
            .sources()
            .iter()
            .map(|source| (source.logical_path().to_owned(), source.bytes().to_vec()))
            .collect();
        let manifest = ProjectManifest {
            schema: None,
            format_version: 2,
            name: None,
            layers: None,
            declared_release: "R24-11".into(),
            profile_hint: description.profile.clone(),
            inputs: plan
                .sources()
                .iter()
                .map(|source| ProjectInput {
                    path: source.logical_path().into(),
                    readonly: false,
                    role_hint: Some("source".into()),
                })
                .collect(),
            application_inputs: Vec::new(),
            accepted_extension_definitions: description.required_extension_definitions.clone(),
            delivery: None,
            extra: BTreeMap::new(),
        };
        let resources = ResourceIdentities {
            rule_set_identity: identity,
            required_extension_definitions: description.required_extension_definitions.clone(),
        };
        let preparation_identity = snapshot_identity(
            &json_bytes(&manifest)?,
            &configuration,
            std::iter::empty(),
            &resources.rule_set_identity,
            &definition_fingerprint,
        )?;
        Ok(Self {
            revision_source_identity: None,
            manifest,
            original_manifest: None,
            configuration,
            application: Vec::new(),
            resources: resources.clone(),
            definition_fingerprint,
            preparation_identity: preparation_identity.clone(),
            guard: NativeGuard {
                resources,
                sources: Vec::new(),
                roots: Vec::new(),
                protected_trees: Vec::new(),
                catalog,
                revision_identity: preparation_identity,
            },
        })
    }
}

pub(crate) fn insert_file<'a>(
    files: &mut BTreeMap<String, PreparedFile<'a>>,
    path: String,
    bytes: Cow<'a, [u8]>,
) -> Result<(), crate::LocalizedText> {
    safe_relative(&path)?;
    if files
        .insert(
            path.clone(),
            PreparedFile {
                path: path.clone(),
                bytes,
                source: None,
            },
        )
        .is_some()
    {
        return Err(
            crate::product_message!("backend.delivery.producer_path_collision", "path" => path),
        );
    }
    Ok(())
}

pub(crate) fn populate_inputs<'a>(
    files: &mut BTreeMap<String, PreparedFile<'a>>,
    inputs: &mut NativeInputs,
    slots: &[ApplicationSlotDescriptor],
) -> Result<Vec<InputSnapshot>, crate::LocalizedText> {
    let mut snapshots = Vec::new();
    let mut logical = BTreeSet::new();
    if inputs.configuration.len() != inputs.manifest.inputs.len()
        || inputs.application.len() != inputs.manifest.application_inputs.len()
    {
        return Err(crate::product_message!(
            "backend.delivery.workspace_snapshot_mismatch"
        ));
    }
    for member in &inputs.manifest.inputs {
        safe_relative(&member.path)?;
        if !logical.insert(member.path.to_ascii_lowercase()) {
            return Err(crate::product_message!(
                "backend.delivery.input_identity_duplicate"
            ));
        }
        let bytes = inputs
            .configuration
            .iter_mut()
            .find(|(path, _)| path == &member.path)
            .map(|(_, bytes)| bytes)
            .ok_or_else(|| crate::product_message!("backend.delivery.arxml_snapshot_missing"))?;
        let package_path = format!("inputs/{}", member.path);
        let sha256 = digest(bytes);
        // Standard rendering already delivers its real ARXML inputs. Equality is
        // mandatory; a second source cannot silently replace the plan's bytes.
        if let Some(existing) = files.get(&package_path) {
            if existing.bytes.as_ref() != bytes.as_slice() {
                return Err(
                    crate::product_message!("backend.delivery.plan_snapshot_mismatch", "path" => member.path),
                );
            }
        } else {
            insert_file(
                files,
                package_path.clone(),
                Cow::Owned(std::mem::take(bytes)),
            )?;
        }
        snapshots.push(InputSnapshot {
            logical_path: member.path.clone(),
            package_path,
            kind: InputKind::Arxml,
            sha256,
            role: member.role_hint.clone().unwrap_or_else(|| "source".into()),
            producer_slot: None,
        });
    }
    for member in &inputs.manifest.application_inputs {
        let slot = slots
            .iter()
            .find(|slot| slot.producer_slot == member.producer_slot);
        if (slot.is_none() && inputs.manifest.layers.is_none())
            || slot.is_some_and(|slot| slot.source_paths != [member.path.clone()])
            || !logical.insert(member.path.to_ascii_lowercase())
        {
            return Err(crate::product_message!(
                "backend.delivery.application_membership_mismatch"
            ));
        }
        safe_relative(&member.path)?;
        let bytes = inputs
            .application
            .iter_mut()
            .find(|(path, _)| path == &member.path)
            .map(|(_, bytes)| bytes)
            .ok_or_else(|| {
                crate::product_message!("backend.delivery.application_source_missing")
            })?;
        std::str::from_utf8(bytes)
            .map_err(|_| crate::product_message!("backend.delivery.application_source_not_utf8"))?;
        let sha256 = digest(bytes);
        let contents = Cow::Owned(std::mem::take(bytes));
        let (output, kind, role) = if slot.is_some() {
            let output = application_package_path(&member.path).ok_or_else(|| {
                crate::product_message!("backend.delivery.application_membership_mismatch")
            })?;
            (output, InputKind::Application, "user-application")
        } else {
            (
                format!("inputs/inactive/{}", member.path),
                InputKind::InactiveApplication,
                "inactive-application",
            )
        };
        insert_file(files, output.clone(), contents)?;
        snapshots.push(InputSnapshot {
            logical_path: member.path.clone(),
            package_path: output,
            kind,
            sha256,
            role: role.into(),
            producer_slot: Some(member.producer_slot.clone()),
        });
    }
    insert_file(
        files,
        PROJECT_PATH.into(),
        Cow::Owned(inputs.manifest_bytes()?.into_owned()),
    )?;
    Ok(snapshots)
}

pub(crate) fn metadata(
    profile: &str,
    target: BuildTarget,
    inputs: &NativeInputs,
    snapshots: Vec<InputSnapshot>,
) -> HandoffMetadata {
    HandoffMetadata {
        format: FORMAT.into(),
        producer_version: env!("CARGO_PKG_VERSION").into(),
        profile_id: profile.into(),
        target_id: target,
        project_path: PROJECT_PATH.into(),
        resource_identities: inputs.resources.clone(),
        input_snapshots: snapshots,
    }
}

/// Standard CMake + Ninja + ctest instructions (zero Python required).
pub(crate) fn native_build_prerequisites(target: BuildTarget) -> String {
    let (platform, shell, visual_studio) = if target == BuildTarget::WindowsX64ControlledV1 {
        (
            "Windows x64 (MinGW GCC + CMake + Ninja)",
            "powershell",
            r#"
With Visual Studio 2022 or later and the C++ desktop workload, use CMake's default Visual Studio generator. Use a separate build directory if Ninja is already configured.

```powershell
cmake -B build-vs
cmake --build build-vs
ctest --test-dir build-vs -C Debug --output-on-failure
```
"#,
        )
    } else {
        ("Linux x64 (GCC + CMake + Ninja)", "sh", "")
    };
    format!(
        r#"Build and test offline on {platform} using standard CMake + Ninja + CTest. No Python, Git, Rust, Node or repository checkout is required.

```{shell}
cmake -S . -B build -G Ninja -DCMAKE_EXPORT_COMPILE_COMMANDS=ON -DCMAKE_C_COMPILER=gcc
cmake --build build
ctest --test-dir build --output-on-failure
```

The generated `.clangd` directs clangd to `build/compile_commands.json` when you open this project. To build out of tree, replace `build` with a directory such as `../ecu-build` in the three commands and point clangd to that directory.
{visual_studio}
"#
    )
}

pub(crate) fn populate_config_only_inputs<'a>(
    files: &mut BTreeMap<String, PreparedFile<'a>>,
    inputs: &mut NativeInputs,
) -> Result<Vec<InputSnapshot>, crate::LocalizedText> {
    let mut snapshots = Vec::new();
    let mut logical = BTreeSet::new();
    if inputs.configuration.len() != inputs.manifest.inputs.len() {
        return Err(crate::product_message!(
            "backend.delivery.workspace_snapshot_mismatch"
        ));
    }
    for member in &inputs.manifest.inputs {
        safe_relative(&member.path)?;
        if !logical.insert(member.path.to_ascii_lowercase()) {
            return Err(crate::product_message!(
                "backend.delivery.input_identity_duplicate"
            ));
        }
        let bytes = inputs
            .configuration
            .iter_mut()
            .find(|(path, _)| path == &member.path)
            .map(|(_, bytes)| bytes)
            .ok_or_else(|| crate::product_message!("backend.delivery.arxml_snapshot_missing"))?;
        let package_path = format!("inputs/{}", member.path);
        let sha256 = digest(bytes);
        if let Some(existing) = files.get(&package_path) {
            if existing.bytes.as_ref() != bytes.as_slice() {
                return Err(
                    crate::product_message!("backend.delivery.plan_snapshot_mismatch", "path" => member.path),
                );
            }
        } else {
            insert_file(
                files,
                package_path.clone(),
                Cow::Owned(std::mem::take(bytes)),
            )?;
        }
        snapshots.push(InputSnapshot {
            logical_path: member.path.clone(),
            package_path,
            kind: InputKind::Arxml,
            sha256,
            role: member.role_hint.clone().unwrap_or_else(|| "source".into()),
            producer_slot: None,
        });
    }
    insert_file(
        files,
        PROJECT_PATH.into(),
        Cow::Owned(inputs.manifest_bytes()?.into_owned()),
    )?;
    Ok(snapshots)
}

pub(crate) fn add_config_only_readme(
    files: &mut BTreeMap<String, PreparedFile<'_>>,
    mut text: String,
    handoff: bool,
) -> Result<(), crate::LocalizedText> {
    let inputs_note = if handoff {
        "`generated/`, `inputs/`, `meta/`"
    } else {
        "`generated/`, `meta/`"
    };
    text.push_str(&format!(
        "\n## Directory ownership\n\nRegeneration refreshes {inputs_note} and generator-owned root files (`CMakeLists.txt`, `autra_gendata.cmake`, `README.md`) while clearing obsolete standalone runtime layers (`common/`, `bsw/`, `mcal/`, `os/`, `kernel/`, `integration/`) when switching modes. Existing user files (`app/`, `.git/`, IDE settings, and external build directories) stay in place during regeneration.\n"
    ));
    insert_file(files, "README.md".into(), Cow::Owned(text.into_bytes()))
}

/// The package README: project description followed by directory ownership.
pub(crate) fn add_native_readme(
    files: &mut BTreeMap<String, PreparedFile<'_>>,
    mut text: String,
    metadata: &HandoffMetadata,
    slots: &[ApplicationSlotDescriptor],
) -> Result<(), crate::LocalizedText> {
    let mut description = String::from(
        "Regeneration refreshes `generated/`, `common/`, `bsw/`, `mcal/`, `os/`, `kernel/`, `integration/`, `inputs/`, `meta/` and generator-owned root files such as `CMakeLists.txt` and `.clangd`. `app/` is user-owned. Existing application files, Git and IDE settings, and build directories stay in place during regeneration.\n\n| Component type | Instance producer | Live source | Package C | Generated headers | Runnable entries |\n| --- | --- | --- | --- | --- | --- |\n",
    );
    for slot in slots {
        for logical in &slot.source_paths {
            let input = metadata
                .input_snapshots
                .iter()
                .find(|input| {
                    input.kind == InputKind::Application
                        && input.logical_path == *logical
                        && input.producer_slot.as_deref() == Some(slot.producer_slot.as_str())
                })
                .ok_or_else(|| {
                    crate::product_message!("backend.delivery.application_boundary_unsupported")
                })?;
            description.push_str(&format!(
                "| `{}` | `{}` | `{}` | `{}` | {} | {} |\n",
                slot.component_path,
                slot.producer_slot,
                logical,
                input.package_path,
                slot.generated_headers
                    .iter()
                    .map(|path| format!("`generated/{path}`"))
                    .collect::<Vec<_>>()
                    .join(", "),
                slot.entry_symbols
                    .iter()
                    .map(|symbol| format!("`{symbol}`"))
                    .collect::<Vec<_>>()
                    .join(", "),
            ));
        }
    }
    text.push_str(&format!("\n## Directory ownership\n\n{description}\n"));
    insert_file(files, "README.md".into(), Cow::Owned(text.into_bytes()))
}

#[cfg(test)]
mod snapshot_identity_tests {
    use super::*;

    fn snapshot(raw_manifest: &[u8]) -> NativeInputs {
        let resources = ResourceIdentities {
            rule_set_identity: crate::rules::rule_set_identity().unwrap(),
            required_extension_definitions: Vec::new(),
        };
        NativeInputs {
            original_manifest: None,
            manifest: ProjectManifest {
                schema: None,
                format_version: 2,
                name: None,
                layers: None,
                declared_release: "R24-11".into(),
                profile_hint: crate::integration::PROFILE.into(),
                inputs: Vec::new(),
                application_inputs: Vec::new(),
                accepted_extension_definitions: Vec::new(),
                delivery: None,
                extra: BTreeMap::new(),
            },
            configuration: vec![("extract.arxml".into(), b"configuration snapshot".to_vec())],
            application: vec![
                (
                    "application/Ingress.c".into(),
                    b"first application".to_vec(),
                ),
                (
                    "application/Observe.c".into(),
                    b"second application".to_vec(),
                ),
            ],
            resources: resources.clone(),
            definition_fingerprint: "definition identity".into(),
            preparation_identity: String::new(),
            revision_source_identity: Some(digest(raw_manifest)),
            guard: NativeGuard {
                resources,
                sources: vec![SourceGuard {
                    path: PathBuf::from("extract.arxml"),
                    sha256: digest(b"configuration snapshot"),
                }],
                roots: Vec::new(),
                protected_trees: Vec::new(),
                catalog: DefinitionCatalog::builtin().unwrap(),
                revision_identity: "original disk identity".into(),
            },
        }
    }

    #[test]
    fn guarded_revision_covers_every_application_and_preserves_raw_manifest_identity() {
        let mut inputs = snapshot(b"{}\n");
        inputs.refresh_snapshot_identity().unwrap();
        let original = inputs.guard.revision_identity.clone();
        let canonical = inputs.preparation_identity.clone();
        inputs.application[1].1 = b"modified second application".to_vec();
        inputs.refresh_snapshot_identity().unwrap();
        assert_ne!(original, inputs.guard.revision_identity);
        let changed = inputs.guard.revision_identity.clone();
        inputs.refresh_snapshot_identity().unwrap();
        assert_eq!(changed, inputs.guard.revision_identity);
        inputs.application[1].1 = b"second application".to_vec();
        inputs.refresh_snapshot_identity().unwrap();
        assert_eq!(original, inputs.guard.revision_identity);
        let mut formatted = snapshot(b"{ }\n");
        formatted.refresh_snapshot_identity().unwrap();
        assert_eq!(canonical, formatted.preparation_identity);
        assert_ne!(original, formatted.guard.revision_identity);
    }

    #[test]
    fn comparison_path_omits_windows_verbatim_prefix() {
        let dir =
            std::env::temp_dir().join(format!("autsaro-comparison-path-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let resolved = comparison_path(&dir.join("future-child")).unwrap();
        let rendered = resolved.to_string_lossy();
        assert!(
            !rendered.starts_with(r"\\?\"),
            "comparison_path must not leak verbatim prefix: {rendered}"
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
