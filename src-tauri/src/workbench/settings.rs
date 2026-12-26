use autosar_config_core::arxml::{DeliveryMode, ProjectDeliveryDefaults};
use autosar_config_core::target::{BuildTarget, ExecutionSettings};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) enum Appearance {
    Light,
    Dark,
    #[default]
    System,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) enum Language {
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
pub(crate) enum UpdateChannel {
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) enum RecentProjectKind {
    Manifest,
    Arxml,
}

/// Persisted representation of a recent project entry in local `settings.json`.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StoredRecentProject {
    pub name: String,
    pub path: String,
    pub kind: RecentProjectKind,
    #[serde(default)]
    pub paths: Vec<String>,
}

/// Wire representation of a recent project entry with live path-existence status.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct RecentProject {
    pub name: String,
    pub path: String,
    pub kind: RecentProjectKind,
    #[serde(default)]
    pub paths: Vec<String>,
    pub exists: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProjectPreference {
    pub project_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ecu_output_directory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub build_directory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dbc_export_directory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_sdk_directory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_build_target: Option<BuildTarget>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivery_mode: Option<DeliveryMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub with_app_tests: Option<bool>,
}

impl ProjectPreference {
    fn is_empty(&self) -> bool {
        matches!(
            self,
            Self {
                project_key: _,
                ecu_output_directory: None,
                build_directory: None,
                dbc_export_directory: None,
                external_sdk_directory: None,
                last_build_target: None,
                delivery_mode: None,
                with_app_tests: None,
            }
        )
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct ProjectPreferencePatch {
    #[serde(default)]
    pub ecu_output_directory: Option<String>,
    #[serde(default)]
    pub build_directory: Option<String>,
    #[serde(default)]
    pub dbc_export_directory: Option<String>,
    #[serde(default)]
    pub external_sdk_directory: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct DialogDirectories {
    #[serde(default)]
    pub project: Option<String>,
    #[serde(default)]
    pub dbc: Option<String>,
    #[serde(default)]
    pub arxml: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DialogDirectoryKind {
    Project,
    Dbc,
    Arxml,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct ResolvedProjectPaths {
    pub project_root: String,
    pub ecu_output_directory: String,
    pub build_directory: String,
    pub dbc_export_directory: String,
    pub external_sdk_directory: Option<String>,
    pub default_ecu_output_directory: String,
    pub default_build_directory: String,
    pub default_dbc_export_directory: String,
    pub default_external_sdk_directory: Option<String>,
    pub has_local_override: bool,
}

const MAX_RECENT_PROJECTS: usize = 8;
pub(crate) const MAX_PROJECT_PREFERENCES: usize = 32;

fn strip_windows_verbatim_string(value: String) -> String {
    if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = value.strip_prefix(r"\\?\") {
        rest.to_owned()
    } else {
        value
    }
}

pub(crate) fn display_path_string(path: &Path) -> String {
    strip_windows_verbatim_string(path.to_string_lossy().into_owned())
}

pub(crate) fn canonical_project_key(root: &Path) -> String {
    let resolved = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    display_path_string(&resolved)
}

pub(crate) fn recent_project_exists(entry: &StoredRecentProject) -> bool {
    match entry.kind {
        RecentProjectKind::Manifest => !entry.path.is_empty() && Path::new(&entry.path).exists(),
        RecentProjectKind::Arxml => {
            if !entry.paths.is_empty() {
                entry.paths.iter().all(|path| Path::new(path).is_file())
            } else {
                !entry.path.is_empty() && Path::new(&entry.path).is_file()
            }
        }
    }
}

pub(super) fn to_wire_recent(entry: &StoredRecentProject) -> RecentProject {
    RecentProject {
        name: entry.name.clone(),
        path: entry.path.clone(),
        kind: entry.kind,
        paths: entry.paths.clone(),
        exists: recent_project_exists(entry),
    }
}

pub(super) fn push_recent(list: &mut Vec<StoredRecentProject>, entry: StoredRecentProject) {
    if entry.path.is_empty() && entry.paths.is_empty() {
        return;
    }
    list.retain(|existing| {
        !(existing.kind == entry.kind
            && existing.path == entry.path
            && existing.paths == entry.paths)
    });
    list.insert(0, entry);
    list.truncate(MAX_RECENT_PROJECTS);
}

pub(super) fn remove_recent(
    list: &mut Vec<StoredRecentProject>,
    kind: RecentProjectKind,
    path: &str,
    paths: &[String],
) -> bool {
    let before = list.len();
    list.retain(|existing| {
        !(existing.kind == kind && existing.path == path && existing.paths == paths)
    });
    list.len() != before
}

pub(super) fn prune_missing_recent(list: &mut Vec<StoredRecentProject>) -> usize {
    let before = list.len();
    list.retain(recent_project_exists);
    before.saturating_sub(list.len())
}

pub(super) fn default_project_paths(
    root: &Path,
    delivery: Option<&ProjectDeliveryDefaults>,
    target: BuildTarget,
) -> (PathBuf, PathBuf, PathBuf) {
    let output = delivery
        .and_then(|d| d.output_dir.as_deref())
        .map(|rel| root.join(rel))
        .unwrap_or_else(|| root.join("generated"));
    let build = delivery
        .and_then(|d| d.build_dir.as_deref())
        .map(|rel| root.join(rel))
        .unwrap_or_else(|| root.join("build").join(target.spec().id));
    let dbc = root.join("dbc");
    (output, build, dbc)
}

pub(super) fn resolve_project_paths(
    root: &Path,
    delivery: Option<&ProjectDeliveryDefaults>,
    target: BuildTarget,
    preferences: &[ProjectPreference],
) -> ResolvedProjectPaths {
    let (default_output, default_build, default_dbc) =
        default_project_paths(root, delivery, target);
    let default_output_str = display_path_string(&default_output);
    let default_build_str = display_path_string(&default_build);
    let default_dbc_str = display_path_string(&default_dbc);
    let key = canonical_project_key(root);
    let local = preferences.iter().find(|entry| entry.project_key == key);
    let ecu_output_directory = local
        .and_then(|entry| entry.ecu_output_directory.as_deref())
        .filter(|value| !value.trim().is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| default_output_str.clone());
    let build_directory = local
        .and_then(|entry| entry.build_directory.as_deref())
        .filter(|value| !value.trim().is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| default_build_str.clone());
    let dbc_export_directory = local
        .and_then(|entry| entry.dbc_export_directory.as_deref())
        .filter(|value| !value.trim().is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| default_dbc_str.clone());
    let default_external_sdk_directory = delivery
        .and_then(|d| d.external_sdk.as_ref())
        .map(|sdk| sdk.path.trim())
        .filter(|path| !path.is_empty())
        .map(|raw| {
            let candidate = PathBuf::from(raw);
            let resolved = if candidate.is_absolute() {
                candidate
            } else {
                root.join(candidate)
            };
            display_path_string(&resolved)
        });
    let external_sdk_directory =
        match local.and_then(|entry| entry.external_sdk_directory.as_deref()) {
            Some(value) if !value.trim().is_empty() => Some(value.to_owned()),
            _ => default_external_sdk_directory.clone(),
        };
    let has_local_override = local.is_some_and(|entry| {
        entry.ecu_output_directory.is_some()
            || entry.build_directory.is_some()
            || entry.dbc_export_directory.is_some()
            || entry.external_sdk_directory.is_some()
            || entry.delivery_mode.is_some()
            || entry.with_app_tests.is_some()
    });
    ResolvedProjectPaths {
        project_root: display_path_string(root),
        ecu_output_directory,
        build_directory,
        dbc_export_directory,
        external_sdk_directory,
        default_ecu_output_directory: default_output_str,
        default_build_directory: default_build_str,
        default_dbc_export_directory: default_dbc_str,
        default_external_sdk_directory,
        has_local_override,
    }
}

pub(super) fn normalize_directory_override(candidate: &str, default_path: &Path) -> Option<String> {
    let trimmed = candidate.trim();
    if trimmed.is_empty() {
        return None;
    }
    let normalized = display_path_string(Path::new(trimmed));
    let default_str = display_path_string(default_path);
    if normalized == default_str || Path::new(trimmed) == default_path {
        None
    } else {
        Some(normalized)
    }
}

pub(super) fn upsert_project_preference(
    list: &mut Vec<ProjectPreference>,
    project_key: String,
    update: impl FnOnce(&mut ProjectPreference),
) {
    let mut entry =
        if let Some(index) = list.iter().position(|item| item.project_key == project_key) {
            list.remove(index)
        } else {
            ProjectPreference {
                project_key,
                ..Default::default()
            }
        };
    update(&mut entry);
    if entry.is_empty() {
        return;
    }
    list.insert(0, entry);
    list.truncate(MAX_PROJECT_PREFERENCES);
}

pub(super) fn set_dialog_directory(
    dirs: &mut DialogDirectories,
    kind: DialogDirectoryKind,
    path: &Path,
) {
    let dir = if path.is_dir() {
        Some(path)
    } else {
        path.parent()
            .filter(|parent| !parent.as_os_str().is_empty())
    };
    let Some(dir) = dir else {
        return;
    };
    let value = Some(display_path_string(dir));
    match kind {
        DialogDirectoryKind::Project => dirs.project = value,
        DialogDirectoryKind::Dbc => dirs.dbc = value,
        DialogDirectoryKind::Arxml => dirs.arxml = value,
    }
}

fn default_auto_reopen_last_project() -> bool {
    true
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Settings {
    pub(super) execution_tools: Option<ExecutionSettings>,
    pub(super) build_target: Option<BuildTarget>,
    #[serde(default)]
    pub(super) appearance: Appearance,
    #[serde(default)]
    pub(super) language: Language,
    #[serde(default)]
    pub(super) update_channel: Option<UpdateChannel>,
    #[serde(default = "default_auto_reopen_last_project")]
    pub(super) auto_reopen_last_project: bool,
    #[serde(default)]
    pub(super) recent_projects: Vec<StoredRecentProject>,
    #[serde(default)]
    pub(super) project_preferences: Vec<ProjectPreference>,
    #[serde(default)]
    pub(super) dialog_directories: DialogDirectories,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            execution_tools: None,
            build_target: None,
            appearance: Appearance::default(),
            language: Language::default(),
            update_channel: None,
            auto_reopen_last_project: true,
            recent_projects: Vec::new(),
            project_preferences: Vec::new(),
            dialog_directories: DialogDirectories::default(),
        }
    }
}

pub(super) fn load_settings(
    settings_file: &Path,
) -> (
    Settings,
    Option<Vec<u8>>,
    Option<autosar_config_core::LocalizedText>,
) {
    let (bytes, read_error) = match fs::read(settings_file) {
        Ok(bytes) => (Some(bytes), None),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (None, None),
        Err(error) => (None, Some(error.to_string().into())),
    };
    let parsed = bytes
        .as_deref()
        .map(serde_json::from_slice::<Settings>)
        .transpose();
    match parsed {
        Ok(settings) => (settings.unwrap_or_default(), bytes, read_error),
        Err(error) => (
            Settings::default(),
            bytes,
            Some(
                autosar_config_core::product_message!("backend.workbench.settings_invalid", "error" => error),
            ),
        ),
    }
}

pub(super) fn resolve_tools(
    settings: &Settings,
) -> Result<ExecutionSettings, autosar_config_core::LocalizedText> {
    let overrides = settings
        .execution_tools
        .as_ref()
        .map(autosar_config_core::target::ToolPathOverrides::from);
    let discovered = autosar_config_core::target::discover_toolchain(overrides.as_ref());
    let require =
        |entry: &autosar_config_core::target::ResolvedToolEntry,
         missing: autosar_config_core::LocalizedText| { entry.path.clone().ok_or(missing) };
    let base = ExecutionSettings::new(
        require(
            &discovered.compiler,
            autosar_config_core::product_message!("backend.workbench.compiler_required"),
        )?,
        require(
            &discovered.objdump,
            autosar_config_core::product_message!("backend.workbench.objdump_required"),
        )?,
        require(
            &discovered.git,
            autosar_config_core::product_message!("backend.workbench.git_required"),
        )?,
        require(
            &discovered.python,
            autosar_config_core::product_message!("backend.workbench.python_required"),
        )?,
    )?;
    for (name, path) in [
        ("compiler", &base.compiler),
        ("objdump", &base.objdump),
        ("git", &base.git),
        ("python", &base.python),
    ] {
        if !path.is_file() {
            return Err(
                autosar_config_core::product_message!("backend.workbench.tool_path_invalid", "name" => name, "path" => path.display()),
            );
        }
    }
    let optional_tool = |entry: &autosar_config_core::target::ResolvedToolEntry| -> Result<Option<PathBuf>, autosar_config_core::LocalizedText> {
        let Some(path) = entry.path.as_ref() else {
            return Ok(None);
        };
        if !entry.file_exists {
            return Err(autosar_config_core::product_message!(
                "backend.workbench.tool_path_invalid",
                "name" => entry.kind.settings_field(),
                "path" => path.display()
            ));
        }
        Ok(Some(path.clone()))
    };
    let cmake = optional_tool(&discovered.cmake)?;
    let ninja = optional_tool(&discovered.ninja)?;
    base.with_build_tools(cmake, ninja)
}

pub(super) fn persist_settings(
    settings_file: &Path,
    settings: &mut Settings,
    previous: Option<&[u8]>,
    revision: u64,
) -> Result<Vec<u8>, autosar_config_core::LocalizedText> {
    let actual = match fs::read(settings_file) {
        Ok(bytes) => Some(bytes),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.to_string().into()),
    };
    if actual.as_deref() != previous {
        return Err(autosar_config_core::product_message!(
            "backend.workbench.settings_changed"
        ));
    }
    let parent = settings_file
        .parent()
        .ok_or(autosar_config_core::product_message!(
            "backend.workbench.settings_file_parent_missing"
        ))?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let stage = parent.join(format!(".settings-{}-{revision}.tmp", std::process::id()));
    let bytes = serde_json::to_vec_pretty(settings).map_err(|error| error.to_string())?;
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
    if let Err(error) = fs::rename(&stage, settings_file) {
        let _ = fs::remove_file(&stage);
        return Err(error.to_string().into());
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn push_recent_deduplicates_moves_to_front_and_caps_entries() {
        let mut list = Vec::new();
        for i in 0..10 {
            push_recent(
                &mut list,
                StoredRecentProject {
                    name: format!("Proj{i}"),
                    path: format!("/p/{i}/workbench-project.json"),
                    kind: RecentProjectKind::Manifest,
                    paths: Vec::new(),
                },
            );
        }
        assert_eq!(list.len(), MAX_RECENT_PROJECTS);
        assert_eq!(list[0].name, "Proj9");
        push_recent(
            &mut list,
            StoredRecentProject {
                name: "Proj5".into(),
                path: "/p/5/workbench-project.json".into(),
                kind: RecentProjectKind::Manifest,
                paths: Vec::new(),
            },
        );
        assert_eq!(list.len(), MAX_RECENT_PROJECTS);
        assert_eq!(list[0].name, "Proj5");
        assert_eq!(list.iter().filter(|e| e.name == "Proj5").count(), 1);
    }

    #[test]
    fn project_preferences_lru_is_capped_and_priority_orders_local_manifest_convention() {
        let mut prefs = Vec::new();
        for i in 0..40 {
            upsert_project_preference(&mut prefs, format!("/workspace/p{i}"), |entry| {
                entry.ecu_output_directory = Some(format!("/out/{i}"));
            });
        }
        assert_eq!(prefs.len(), MAX_PROJECT_PREFERENCES);
        assert_eq!(prefs[0].project_key, "/workspace/p39");

        // Priority: local memory > manifest delivery > convention default
        let root = Path::new("/workspace/demo");
        let target = BuildTarget::LinuxX64ControlledV1;
        let convention = resolve_project_paths(root, None, target, &[]);
        assert_eq!(
            convention.ecu_output_directory,
            display_path_string(&root.join("generated"))
        );
        assert_eq!(
            convention.build_directory,
            display_path_string(&root.join("build").join(target.spec().id))
        );
        assert!(!convention.has_local_override);

        let manifest_delivery = ProjectDeliveryDefaults {
            output_dir: Some("team-out".into()),
            build_dir: Some("team-build".into()),
            mode: None,
            with_app_tests: None,
            external_sdk: None,
        };
        let from_manifest = resolve_project_paths(root, Some(&manifest_delivery), target, &[]);
        assert_eq!(
            from_manifest.ecu_output_directory,
            display_path_string(&root.join("team-out"))
        );
        assert_eq!(
            from_manifest.build_directory,
            display_path_string(&root.join("team-build"))
        );
        assert!(!from_manifest.has_local_override);

        let mut local_prefs = Vec::new();
        upsert_project_preference(&mut local_prefs, canonical_project_key(root), |entry| {
            entry.ecu_output_directory = Some("/custom/out".into());
        });
        let with_local =
            resolve_project_paths(root, Some(&manifest_delivery), target, &local_prefs);
        assert_eq!(with_local.ecu_output_directory, "/custom/out");
        assert_eq!(
            with_local.build_directory,
            display_path_string(&root.join("team-build"))
        );
        assert!(with_local.has_local_override);
    }

    #[test]
    fn settings_defaults_auto_reopen_enabled_and_backward_compatible_with_legacy_json() {
        let parsed: Settings = serde_json::from_str(r#"{"appearance":"dark"}"#).unwrap();
        assert!(parsed.auto_reopen_last_project);
        assert!(parsed.project_preferences.is_empty());
        assert_eq!(parsed.dialog_directories, DialogDirectories::default());
    }

    #[test]
    fn sdk_only_preference_survives_insert_and_clearing_other_fields() {
        for with_build in [false, true] {
            let mut list = vec![];
            upsert_project_preference(&mut list, "p".into(), |p| {
                p.external_sdk_directory = Some("sdk".into());
                p.build_directory = with_build.then(|| "build".into());
            });
            if with_build {
                upsert_project_preference(&mut list, "p".into(), |p| p.build_directory = None);
            }
            assert_eq!(
                list.first()
                    .and_then(|p| p.external_sdk_directory.as_deref()),
                Some("sdk")
            );
            upsert_project_preference(&mut list, "p".into(), |p| p.external_sdk_directory = None);
            assert!(list.is_empty());
        }
    }
}
