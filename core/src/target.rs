use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub use crate::target_spec::{BuildTarget, TargetSpec};

impl BuildTarget {
    pub fn is_native(self) -> bool {
        match self {
            Self::WindowsX64ControlledV1 => cfg!(all(windows, target_arch = "x86_64")),
            Self::LinuxX64ControlledV1 => cfg!(all(target_os = "linux", target_arch = "x86_64")),
        }
    }
}

/// Search `PATH` for the first regular executable file matching any candidate name.
pub fn find_on_path(names: &[&str]) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        if !dir.is_absolute() {
            continue;
        }
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
            #[cfg(windows)]
            if candidate.extension().is_none() {
                let with_exe = candidate.with_extension("exe");
                if with_exe.is_file() {
                    return Some(with_exe);
                }
            }
        }
    }
    None
}

/// External executable paths are resolved from explicit environment overrides or `PATH`.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExecutionSettings {
    pub compiler: PathBuf,
    pub objdump: PathBuf,
    pub git: PathBuf,
    pub python: PathBuf,
}

impl ExecutionSettings {
    pub fn new(
        compiler: PathBuf,
        objdump: PathBuf,
        git: PathBuf,
        python: PathBuf,
    ) -> Result<Self, crate::message::LocalizedText> {
        for (name, path) in [
            ("compiler", &compiler),
            ("objdump", &objdump),
            ("git", &git),
            ("python", &python),
        ] {
            if !path.is_absolute()
                || path
                    .components()
                    .any(|part| matches!(part, std::path::Component::ParentDir))
            {
                return Err(
                    crate::product_message!("backend.target.normalized_path", "name" => name, "path" => path.display()),
                );
            }
        }
        Ok(Self {
            compiler,
            objdump,
            git,
            python,
        })
    }

    pub fn from_environment() -> Result<Self, crate::message::LocalizedText> {
        let resolve = |var: &str, fallbacks: &[&str]| {
            std::env::var_os(var)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .or_else(|| find_on_path(fallbacks))
                .ok_or_else(
                    || crate::product_message!("backend.target.executable_environment", "name" => var),
                )
        };
        Self::new(
            resolve("AUTOSAR_CC", &["gcc"])?,
            resolve("AUTOSAR_OBJDUMP", &["objdump"])?,
            resolve("AUTOSAR_GIT", &["git"])?,
            resolve("AUTOSAR_PYTHON", &["python3", "python"])?,
        )
    }

    pub fn python_from_environment() -> Option<PathBuf> {
        std::env::var_os("AUTOSAR_PYTHON")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .filter(|path| Path::new(path).is_absolute())
            .or_else(|| find_on_path(&["python3", "python"]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_executable_path_is_structured_without_changing_the_path() {
        let relative = PathBuf::from("用户/compiler");
        let error = ExecutionSettings::new(
            relative.clone(),
            relative.clone(),
            relative.clone(),
            relative.clone(),
        )
        .unwrap_err();
        let wire = serde_json::to_value(&error).unwrap();
        assert_eq!(wire["key"], "backend.target.normalized_path");
        assert_eq!(wire["params"]["name"], "compiler");
        assert_eq!(wire["params"]["path"], relative.display().to_string());
    }
}
