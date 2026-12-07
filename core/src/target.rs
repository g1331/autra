use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::HashSet;
use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};

pub use crate::target_spec::{BuildTarget, TargetSpec};

/// Normalize Windows extended-length (`\\?\`) paths returned by `fs::canonicalize()`
/// into standard Win32 paths accepted by CMake, Ninja, and MinGW GCC.
///
/// - `\\?\UNC\server\share\...` (ASCII case-insensitive `UNC\`) becomes `\\server\share\...`.
/// - `\\?\X:\...` (ASCII drive letter followed by `:\`) becomes `X:\...`.
/// - Device paths (`\\?\Volume{...}`, `\\.\pipe\...`), regular Windows paths, and POSIX paths
///   are returned unchanged.
pub(crate) fn strip_windows_verbatim_str(raw: &str) -> Cow<'_, str> {
    let Some(rest) = raw.strip_prefix(r"\\?\") else {
        return Cow::Borrowed(raw);
    };
    if rest.len() > 4 && rest.as_bytes()[..4].eq_ignore_ascii_case(br"UNC\") {
        return Cow::Owned(format!(r"\\{}", &rest[4..]));
    }
    let bytes = rest.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\' {
        return Cow::Borrowed(rest);
    }
    Cow::Borrowed(raw)
}

/// Strip the Win32 verbatim prefix (`\\?\`) from drive and UNC paths while keeping device,
/// relative, regular Windows, POSIX, and non-UTF-8 paths intact.
pub(crate) fn strip_windows_verbatim_prefix(path: &Path) -> PathBuf {
    match path.to_str() {
        Some(raw) => PathBuf::from(strip_windows_verbatim_str(raw).as_ref()),
        None => path.to_path_buf(),
    }
}

impl BuildTarget {
    pub fn is_native(self) -> bool {
        match self {
            Self::WindowsX64ControlledV1 => cfg!(all(windows, target_arch = "x86_64")),
            Self::LinuxX64ControlledV1 => cfg!(all(target_os = "linux", target_arch = "x86_64")),
        }
    }
}

fn is_normalized_absolute(path: &Path) -> bool {
    path.is_absolute()
        && !path
            .components()
            .any(|part| matches!(part, Component::ParentDir))
}

fn validate_normalized_path(name: &str, path: &Path) -> Result<(), crate::message::LocalizedText> {
    if !is_normalized_absolute(path) {
        return Err(
            crate::product_message!("backend.target.normalized_path", "name" => name, "path" => path.display()),
        );
    }
    Ok(())
}

fn find_executable_in_dir(dir: &Path, names: &[&str], append_exe: bool) -> Option<PathBuf> {
    if !is_normalized_absolute(dir) {
        return None;
    }
    for name in names {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
        if append_exe && candidate.extension().is_none() {
            let with_exe = candidate.with_extension("exe");
            if with_exe.is_file() {
                return Some(with_exe);
            }
        }
    }
    None
}

fn find_executable_in_dirs(dirs: &[PathBuf], names: &[&str], append_exe: bool) -> Option<PathBuf> {
    for dir in dirs {
        if let Some(found) = find_executable_in_dir(dir, names, append_exe) {
            return Some(found);
        }
    }
    None
}

/// Search `PATH` for the first regular executable file matching any candidate name.
pub fn find_on_path(names: &[&str]) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    let dirs: Vec<PathBuf> = std::env::split_paths(&path_var).collect();
    find_executable_in_dirs(&dirs, names, cfg!(windows))
}

/// Expand Windows `%VAR%` environment placeholders in a single pass.
/// Unknown variables or unmatched `%` characters are kept verbatim.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn expand_windows_env_vars(raw: &str, mut lookup: impl FnMut(&str) -> Option<String>) -> String {
    let mut result = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find('%') {
        result.push_str(&rest[..start]);
        let after_start = &rest[start + 1..];
        let Some(end) = after_start.find('%') else {
            result.push('%');
            result.push_str(after_start);
            return result;
        };
        let var_name = &after_start[..end];
        if var_name.is_empty() {
            result.push_str("%%");
        } else if let Some(value) = lookup(var_name) {
            result.push_str(&value);
        } else {
            result.push('%');
            result.push_str(var_name);
            result.push('%');
        }
        rest = &after_start[end + 1..];
    }
    result.push_str(rest);
    result
}

/// Split a Windows `;`-delimited `Path` registry value into deduplicated directories,
/// expanding `%VAR%` placeholders and stripping optional quotes.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn parse_windows_path_entries(
    raw: &str,
    mut lookup: impl FnMut(&str) -> Option<String>,
) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut dirs = Vec::new();
    for segment in raw.split(';') {
        let trimmed = segment.trim().trim_matches('"').trim();
        if trimmed.is_empty() {
            continue;
        }
        let expanded = expand_windows_env_vars(trimmed, &mut lookup);
        let cleaned = expanded.trim().trim_matches('"').trim();
        if cleaned.is_empty() {
            continue;
        }
        let key = cleaned.to_ascii_lowercase();
        if seen.insert(key) {
            dirs.push(PathBuf::from(cleaned));
        }
    }
    dirs
}

/// Build the ordered list of conventional Windows CMake `bin` directories.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn windows_standard_cmake_dirs(
    mut lookup: impl FnMut(&str) -> Option<String>,
    existing_drives: &[char],
) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut dirs = Vec::new();
    let mut push_dir = |candidate: String| {
        let trimmed = candidate.trim();
        if trimmed.is_empty() {
            return;
        }
        if seen.insert(trimmed.to_ascii_lowercase()) {
            dirs.push(PathBuf::from(trimmed));
        }
    };

    for (var, suffix) in [
        ("ProgramFiles", r"CMake\bin"),
        ("ProgramFiles(x86)", r"CMake\bin"),
        ("LOCALAPPDATA", r"Programs\CMake\bin"),
    ] {
        if let Some(base) = lookup(var).filter(|value| !value.trim().is_empty()) {
            let trimmed = base.trim_end_matches(['\\', '/']);
            push_dir(format!(r"{trimmed}\{suffix}"));
        }
    }

    for &drive in existing_drives {
        if drive.is_ascii_alphabetic() {
            let letter = drive.to_ascii_uppercase();
            push_dir(format!(r"{letter}:\Program Files\CMake\bin"));
            push_dir(format!(r"{letter}:\Program Files (x86)\CMake\bin"));
        }
    }

    dirs
}

#[cfg(windows)]
mod windows_discovery {
    use super::{parse_windows_path_entries, windows_standard_cmake_dirs};
    use std::ffi::{OsString, c_void};
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::path::{Path, PathBuf};

    type Hkey = *mut c_void;

    const HKEY_CURRENT_USER: Hkey = -2147483647i32 as isize as Hkey;
    const HKEY_LOCAL_MACHINE: Hkey = -2147483646i32 as isize as Hkey;
    const RRF_RT_REG_SZ: u32 = 0x0000_0002;
    const RRF_RT_REG_EXPAND_SZ: u32 = 0x0000_0004;
    const ERROR_SUCCESS: u32 = 0;
    const ERROR_MORE_DATA: u32 = 234;

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegGetValueW(
            hkey: Hkey,
            lp_sub_key: *const u16,
            lp_value: *const u16,
            dw_flags: u32,
            pdw_type: *mut u32,
            pv_data: *mut c_void,
            pcb_data: *mut u32,
        ) -> u32;
    }

    fn encode_wide_nul(text: &str) -> Vec<u16> {
        std::ffi::OsStr::new(text)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn read_registry_string(root: Hkey, subkey: &str, value_name: &str) -> Option<String> {
        let subkey_wide = encode_wide_nul(subkey);
        let value_wide = encode_wide_nul(value_name);
        let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ;
        let mut bytes: u32 = 0;

        // SAFETY: Passing null pv_data queries the required byte length for the NUL-terminated
        // UTF-16 registry string without writing to an output buffer.
        let status = unsafe {
            RegGetValueW(
                root,
                subkey_wide.as_ptr(),
                value_wide.as_ptr(),
                flags,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut bytes,
            )
        };
        if status != ERROR_SUCCESS || bytes == 0 {
            return None;
        }

        for _ in 0..4 {
            let word_len = (bytes as usize).div_ceil(size_of::<u16>()).max(1);
            let mut buffer = vec![0u16; word_len];
            let mut size = u32::try_from(buffer.len() * size_of::<u16>()).ok()?;
            // SAFETY: `buffer` is valid writable storage of `size` bytes for UTF-16 output.
            let status = unsafe {
                RegGetValueW(
                    root,
                    subkey_wide.as_ptr(),
                    value_wide.as_ptr(),
                    flags,
                    std::ptr::null_mut(),
                    buffer.as_mut_ptr().cast::<c_void>(),
                    &mut size,
                )
            };
            if status == ERROR_SUCCESS {
                let used_words = ((size as usize) / size_of::<u16>()).min(buffer.len());
                let slice = &buffer[..used_words];
                let end = slice
                    .iter()
                    .position(|&unit| unit == 0)
                    .unwrap_or(slice.len());
                return Some(
                    OsString::from_wide(&slice[..end])
                        .to_string_lossy()
                        .into_owned(),
                );
            }
            if status == ERROR_MORE_DATA && size > bytes {
                bytes = size;
                continue;
            }
            return None;
        }
        None
    }

    fn lookup_env_string(name: &str) -> Option<String> {
        std::env::var(name).ok()
    }

    pub(super) fn extra_build_tool_dirs(tool_name: &str) -> Vec<PathBuf> {
        let mut dirs = Vec::new();
        for (root, subkey) in [
            (HKEY_CURRENT_USER, "Environment"),
            (
                HKEY_LOCAL_MACHINE,
                r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
            ),
        ] {
            if let Some(raw_path) = read_registry_string(root, subkey, "Path") {
                dirs.extend(parse_windows_path_entries(&raw_path, lookup_env_string));
            }
        }

        if matches!(tool_name, "cmake" | "ctest") {
            let drives: Vec<char> = ['C', 'D', 'E', 'F']
                .into_iter()
                .filter(|drive| Path::new(&format!(r"{drive}:\")).exists())
                .collect();
            dirs.extend(windows_standard_cmake_dirs(lookup_env_string, &drives));
        }

        dirs
    }
}

/// External executable paths are resolved from explicit configuration, environment overrides, or `PATH`.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExecutionSettings {
    pub compiler: PathBuf,
    pub objdump: PathBuf,
    pub git: PathBuf,
    pub python: PathBuf,
    #[serde(default)]
    pub cmake: Option<PathBuf>,
    #[serde(default)]
    pub ninja: Option<PathBuf>,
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
            validate_normalized_path(name, path)?;
        }
        Ok(Self {
            compiler,
            objdump,
            git,
            python,
            cmake: None,
            ninja: None,
        })
    }

    pub fn with_build_tools(
        mut self,
        cmake: Option<PathBuf>,
        ninja: Option<PathBuf>,
    ) -> Result<Self, crate::message::LocalizedText> {
        let cmake = cmake.filter(|path| !path.as_os_str().is_empty());
        let ninja = ninja.filter(|path| !path.as_os_str().is_empty());
        if let Some(path) = &cmake {
            validate_normalized_path("cmake", path)?;
        }
        if let Some(path) = &ninja {
            validate_normalized_path("ninja", path)?;
        }
        self.cmake = cmake;
        self.ninja = ninja;
        Ok(self)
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
        let base = Self::new(
            resolve("AUTOSAR_CC", &["gcc"])?,
            resolve("AUTOSAR_OBJDUMP", &["objdump"])?,
            resolve("AUTOSAR_GIT", &["git"])?,
            resolve("AUTOSAR_PYTHON", &["python3", "python"])?,
        )?;
        let cmake = find_build_tool("CMAKE", "cmake", &base);
        let ninja = find_build_tool("NINJA", "ninja", &base);
        base.with_build_tools(cmake, ninja)
    }

    pub fn python_from_environment() -> Option<PathBuf> {
        std::env::var_os("AUTOSAR_PYTHON")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .filter(|path| Path::new(path).is_absolute())
            .or_else(|| find_on_path(&["python3", "python"]))
    }
}

fn find_build_tool_with(
    env_var: &str,
    name: &str,
    settings: &ExecutionSettings,
    env_lookup: impl Fn(&str) -> Option<OsString>,
    extra_dirs: &[PathBuf],
    append_exe: bool,
) -> Option<PathBuf> {
    let explicit = match name {
        "cmake" => settings.cmake.as_ref(),
        "ninja" => settings.ninja.as_ref(),
        _ => None,
    };
    if let Some(path) = explicit
        && is_normalized_absolute(path)
        && path.is_file()
    {
        return Some(path.clone());
    }

    if let Some(value) = env_lookup(env_var).filter(|value| !value.is_empty()) {
        let path = PathBuf::from(value);
        if is_normalized_absolute(&path) && path.is_file() {
            return Some(path);
        }
    }

    if let Some(path_var) = env_lookup("PATH") {
        let path_dirs: Vec<PathBuf> = std::env::split_paths(&path_var).collect();
        if let Some(found) = find_executable_in_dirs(&path_dirs, &[name], append_exe) {
            return Some(found);
        }
    }

    let mut sibling_dirs = Vec::new();
    if name == "ctest"
        && let Some(parent) = settings.cmake.as_deref().and_then(Path::parent)
    {
        sibling_dirs.push(parent.to_path_buf());
    }
    if let Some(parent) = settings.compiler.parent() {
        sibling_dirs.push(parent.to_path_buf());
    }
    if let Some(parent) = settings.python.parent() {
        sibling_dirs.push(parent.to_path_buf());
    }
    if let Some(found) = find_executable_in_dirs(&sibling_dirs, &[name], append_exe) {
        return Some(found);
    }

    find_executable_in_dirs(extra_dirs, &[name], append_exe)
}

/// Locate an auxiliary build tool (`cmake`, `ninja`, `ctest`, etc.) using explicit settings,
/// environment overrides, `PATH`, configured tool directories, and platform discovery paths.
pub fn find_build_tool(env_var: &str, name: &str, settings: &ExecutionSettings) -> Option<PathBuf> {
    #[cfg(windows)]
    let extra_dirs = windows_discovery::extra_build_tool_dirs(name);
    #[cfg(not(windows))]
    let extra_dirs: Vec<PathBuf> = Vec::new();

    find_build_tool_with(
        env_var,
        name,
        settings,
        |key| std::env::var_os(key),
        &extra_dirs,
        cfg!(windows),
    )
}

fn missing_build_tool_message(env_var: &str) -> crate::message::LocalizedText {
    match env_var {
        "CMAKE" => crate::product_message!("backend.target.cmake_missing"),
        "CTEST" => crate::product_message!("backend.target.ctest_missing"),
        _ => crate::product_message!("backend.target.executable_environment", "name" => env_var),
    }
}

/// Resolve a required auxiliary build tool or return a user-facing localized diagnostic.
pub fn resolve_build_tool(
    env_var: &str,
    name: &str,
    settings: &ExecutionSettings,
) -> Result<PathBuf, crate::message::LocalizedText> {
    find_build_tool(env_var, name, settings).ok_or_else(|| missing_build_tool_message(env_var))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let dir = std::env::temp_dir().join(format!(
                "autsaro-target-{label}-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn create_file(&self, rel: &str) -> PathBuf {
            let path = self.0.join(rel);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).unwrap();
            }
            fs::write(&path, b"stub").unwrap();
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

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

    #[test]
    fn with_build_tools_validates_paths_and_treats_empty_as_none() {
        let temp = TempDir::new("with-build-tools");
        let tool = temp.create_file("bin/gcc");
        let cmake = temp.create_file("cmake/bin/cmake");
        let base = ExecutionSettings::new(tool.clone(), tool.clone(), tool.clone(), tool).unwrap();

        let empty = base
            .clone()
            .with_build_tools(Some(PathBuf::new()), Some(PathBuf::new()))
            .unwrap();
        assert_eq!(empty.cmake, None);
        assert_eq!(empty.ninja, None);

        let configured = base
            .clone()
            .with_build_tools(Some(cmake.clone()), None)
            .unwrap();
        assert_eq!(configured.cmake.as_ref(), Some(&cmake));
        assert_eq!(configured.ninja, None);

        let relative_err = base
            .clone()
            .with_build_tools(Some(PathBuf::from("relative/cmake")), None)
            .unwrap_err();
        let wire = serde_json::to_value(&relative_err).unwrap();
        assert_eq!(wire["key"], "backend.target.normalized_path");
        assert_eq!(wire["params"]["name"], "cmake");

        let parent_dir_err = base
            .with_build_tools(None, Some(temp.0.join("a/../ninja")))
            .unwrap_err();
        let wire = serde_json::to_value(&parent_dir_err).unwrap();
        assert_eq!(wire["key"], "backend.target.normalized_path");
        assert_eq!(wire["params"]["name"], "ninja");
    }

    #[test]
    fn legacy_execution_settings_json_deserializes_with_none_build_tools() {
        let legacy = r#"{
            "compiler": "/usr/bin/gcc",
            "objdump": "/usr/bin/objdump",
            "git": "/usr/bin/git",
            "python": "/usr/bin/python3"
        }"#;
        let parsed: ExecutionSettings = serde_json::from_str(legacy).unwrap();
        assert_eq!(parsed.cmake, None);
        assert_eq!(parsed.ninja, None);
        let serialized = serde_json::to_value(&parsed).unwrap();
        assert_eq!(serialized["cmake"], serde_json::Value::Null);
        assert_eq!(serialized["ninja"], serde_json::Value::Null);
    }

    #[test]
    fn find_build_tool_respects_priority_and_falls_back_through_all_sources() {
        let temp = TempDir::new("priority");
        let compiler = temp.create_file("toolchain/gcc");
        let objdump = temp.create_file("toolchain/objdump");
        let git = temp.create_file("toolchain/git");
        let python = temp.create_file("venv/python3");

        let explicit_cmake = temp.create_file("explicit/cmake");
        let env_cmake = temp.create_file("env/cmake");
        let path_cmake = temp.create_file("path/cmake");
        let compiler_dir_cmake = temp.create_file("toolchain/cmake");
        let python_dir_cmake = temp.create_file("venv/cmake");
        let extra_cmake = temp.create_file("extra/cmake.exe");
        let ctest_next_to_cmake = temp.create_file("explicit/ctest");

        let base = ExecutionSettings::new(compiler, objdump, git, python).unwrap();

        // 1. Explicit settings take precedence over env, PATH, sibling dirs, and extra dirs.
        let with_explicit = base
            .clone()
            .with_build_tools(Some(explicit_cmake.clone()), None)
            .unwrap();
        let full_env = HashMap::from([
            ("CMAKE", env_cmake.as_os_str().to_os_string()),
            (
                "PATH",
                path_cmake.parent().unwrap().as_os_str().to_os_string(),
            ),
        ]);
        let found = find_build_tool_with(
            "CMAKE",
            "cmake",
            &with_explicit,
            |key| full_env.get(key).cloned(),
            &[extra_cmake.parent().unwrap().to_path_buf()],
            false,
        );
        assert_eq!(found, Some(explicit_cmake));

        // CTest discovers sibling executable next to configured CMake.
        let ctest_found =
            find_build_tool_with("CTEST", "ctest", &with_explicit, |_| None, &[], false);
        assert_eq!(ctest_found, Some(ctest_next_to_cmake));

        // 2. Env var takes precedence over PATH when explicit setting is absent.
        let found = find_build_tool_with(
            "CMAKE",
            "cmake",
            &base,
            |key| full_env.get(key).cloned(),
            &[extra_cmake.parent().unwrap().to_path_buf()],
            false,
        );
        assert_eq!(found, Some(env_cmake));

        // 3. PATH takes precedence over compiler/python sibling dirs.
        let path_only_env = HashMap::from([(
            "PATH",
            path_cmake.parent().unwrap().as_os_str().to_os_string(),
        )]);
        let found = find_build_tool_with(
            "CMAKE",
            "cmake",
            &base,
            |key| path_only_env.get(key).cloned(),
            &[extra_cmake.parent().unwrap().to_path_buf()],
            false,
        );
        assert_eq!(found, Some(path_cmake));

        // 4a. Compiler sibling dir before python sibling dir.
        let found = find_build_tool_with(
            "CMAKE",
            "cmake",
            &base,
            |_| None,
            &[extra_cmake.parent().unwrap().to_path_buf()],
            false,
        );
        assert_eq!(found, Some(compiler_dir_cmake.clone()));

        // 4b. Python sibling dir when compiler dir does not have it.
        fs::remove_file(&compiler_dir_cmake).unwrap();
        let found = find_build_tool_with(
            "CMAKE",
            "cmake",
            &base,
            |_| None,
            &[extra_cmake.parent().unwrap().to_path_buf()],
            false,
        );
        assert_eq!(found, Some(python_dir_cmake.clone()));

        // 5. Extra discovery dirs (e.g. Windows registry / standard install dirs) with `.exe` suffix.
        fs::remove_file(&python_dir_cmake).unwrap();
        let found = find_build_tool_with(
            "CMAKE",
            "cmake",
            &base,
            |_| None,
            &[extra_cmake.parent().unwrap().to_path_buf()],
            true,
        );
        assert_eq!(found, Some(extra_cmake));
    }

    #[test]
    fn windows_path_expansion_and_standard_cmake_dirs_are_deterministic() {
        let env = HashMap::from([
            ("ProgramFiles", r"C:\Program Files"),
            ("ProgramFiles(x86)", r"C:\Program Files (x86)"),
            ("LOCALAPPDATA", r"C:\Users\alice\AppData\Local"),
            ("CUSTOM_ROOT", r"D:\Tools"),
        ]);
        let lookup = |key: &str| env.get(key).map(|value| (*value).to_owned());

        let expanded =
            expand_windows_env_vars(r"%CUSTOM_ROOT%\CMake\bin;%UNKNOWN%\bin;100%", lookup);
        assert_eq!(expanded, r"D:\Tools\CMake\bin;%UNKNOWN%\bin;100%");

        let parsed = parse_windows_path_entries(
            r#" "%CUSTOM_ROOT%\CMake\bin" ; D:\Program Files\CMake\bin ; ; "d:\program files\cmake\bin" "#,
            lookup,
        );
        assert_eq!(
            parsed,
            vec![
                PathBuf::from(r"D:\Tools\CMake\bin"),
                PathBuf::from(r"D:\Program Files\CMake\bin"),
            ]
        );

        let standard = windows_standard_cmake_dirs(lookup, &['C', 'D']);
        assert_eq!(
            standard,
            vec![
                PathBuf::from(r"C:\Program Files\CMake\bin"),
                PathBuf::from(r"C:\Program Files (x86)\CMake\bin"),
                PathBuf::from(r"C:\Users\alice\AppData\Local\Programs\CMake\bin"),
                PathBuf::from(r"D:\Program Files\CMake\bin"),
                PathBuf::from(r"D:\Program Files (x86)\CMake\bin"),
            ]
        );
    }

    #[test]
    fn missing_build_tool_messages_use_desktop_friendly_keys_for_cmake_and_ctest() {
        let cmake_wire = serde_json::to_value(missing_build_tool_message("CMAKE")).unwrap();
        assert_eq!(cmake_wire["key"], "backend.target.cmake_missing");

        let ctest_wire = serde_json::to_value(missing_build_tool_message("CTEST")).unwrap();
        assert_eq!(ctest_wire["key"], "backend.target.ctest_missing");

        let other_wire = serde_json::to_value(missing_build_tool_message("AUTOSAR_CC")).unwrap();
        assert_eq!(other_wire["key"], "backend.target.executable_environment");
        assert_eq!(other_wire["params"]["name"], "AUTOSAR_CC");
    }

    #[test]
    fn strip_windows_verbatim_handles_drive_unc_device_and_regular_paths() {
        assert_eq!(
            strip_windows_verbatim_str(r"\\?\D:\project\.autosar-config-build-stage-33028-0\build"),
            r"D:\project\.autosar-config-build-stage-33028-0\build"
        );
        assert_eq!(strip_windows_verbatim_str(r"\\?\d:\"), r"d:\");
        assert_eq!(
            strip_windows_verbatim_str(r"\\?\UNC\server\share\build"),
            r"\\server\share\build"
        );
        assert_eq!(
            strip_windows_verbatim_str(r"\\?\unc\server\share\build"),
            r"\\server\share\build"
        );
        assert_eq!(
            strip_windows_verbatim_str(r"\\?\Unc\srv\share"),
            r"\\srv\share"
        );
        // Device paths, malformed verbatim prefixes, regular Windows paths, and POSIX paths stay unchanged.
        for unchanged in [
            r"\\?\Volume{1234}\foo",
            r"\\?\UNC\",
            r"\\?\D:",
            r"\\?\1:\foo",
            r"\\.\pipe\my-pipe",
            r"D:\project\build",
            r"\\server\share\build",
            "/tmp/project/build",
            "relative/build",
            "",
        ] {
            assert_eq!(
                strip_windows_verbatim_str(unchanged),
                unchanged,
                "unexpected change for {unchanged:?}"
            );
            assert_eq!(
                strip_windows_verbatim_prefix(Path::new(unchanged)),
                PathBuf::from(unchanged),
                "unexpected PathBuf change for {unchanged:?}"
            );
        }

        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(
                r"\\?\D:\project\.autosar-config-build-stage-33028-0\build"
            )),
            PathBuf::from(r"D:\project\.autosar-config-build-stage-33028-0\build")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\UNC\server\share\build")),
            PathBuf::from(r"\\server\share\build")
        );
    }
}
