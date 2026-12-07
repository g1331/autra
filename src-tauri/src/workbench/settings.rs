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

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct RecentProject {
    pub name: String,
    pub path: String,
    pub kind: RecentProjectKind,
    #[serde(default)]
    pub paths: Vec<String>,
}

const MAX_RECENT_PROJECTS: usize = 8;

pub(super) fn push_recent(list: &mut Vec<RecentProject>, entry: RecentProject) {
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

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Settings {
    // ADR 0012 retired the XSD/MOD validation mode; old values load, are
    // reported once, and are dropped by the next settings save.
    #[serde(default, skip_serializing)]
    pub(super) xsd_archive: Option<serde::de::IgnoredAny>,
    #[serde(default, skip_serializing)]
    pub(super) mod_archive: Option<serde::de::IgnoredAny>,
    pub(super) execution_tools: Option<ExecutionSettings>,
    pub(super) build_target: Option<BuildTarget>,
    #[serde(default)]
    pub(super) appearance: Appearance,
    #[serde(default)]
    pub(super) language: Language,
    #[serde(default)]
    pub(super) update_channel: Option<UpdateChannel>,
    #[serde(default)]
    pub(super) recent_projects: Vec<RecentProject>,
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
                RecentProject {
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
            RecentProject {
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
}
