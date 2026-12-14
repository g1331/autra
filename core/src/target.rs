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
pub fn strip_windows_verbatim_prefix(path: &Path) -> PathBuf {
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

pub(crate) fn is_normalized_absolute(path: &Path) -> bool {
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

pub(crate) fn is_executable_file(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path)
            .map(|meta| meta.is_file() && (meta.permissions().mode() & 0o111 != 0))
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

fn find_executable_in_dir(dir: &Path, names: &[&str], append_exe: bool) -> Option<PathBuf> {
    if !is_normalized_absolute(dir) {
        return None;
    }
    for name in names {
        let candidate = dir.join(name);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
        if append_exe && candidate.extension().is_none() {
            let with_exe = candidate.with_extension("exe");
            if is_executable_file(&with_exe) {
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

/// Return the ASCII-lowercased filename stem of a compiler path across both
/// POSIX (`/`) and Windows (`\`) separators (stripping a trailing `.exe`).
pub(crate) fn compiler_executable_stem(compiler_path: &Path) -> String {
    let raw = compiler_path.to_string_lossy();
    let leaf = raw.rsplit(['/', '\\']).next().unwrap_or(&raw);
    let lower = leaf.to_ascii_lowercase();
    lower.strip_suffix(".exe").unwrap_or(&lower).to_owned()
}

/// Return true when `compiler_path` names Microsoft Visual C++'s `cl` / `cl.exe`
/// driver (and not `clang` or `clang-cl`).
pub(crate) fn is_msvc_cl_compiler(compiler_path: &Path) -> bool {
    compiler_executable_stem(compiler_path) == "cl"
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

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn parse_numeric_version_key(name: &str) -> Option<Vec<u64>> {
    let mut parts = Vec::new();
    for segment in name.split('.') {
        if segment.is_empty() || !segment.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        parts.push(segment.parse::<u64>().ok()?);
    }
    (!parts.is_empty()).then_some(parts)
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn windows_standard_vs_bases(
    mut lookup: impl FnMut(&str) -> Option<String>,
    existing_drives: &[char],
) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut bases = Vec::new();
    let mut push_base = |candidate: String| {
        let trimmed = candidate.trim().trim_end_matches(['\\', '/']);
        if trimmed.is_empty() {
            return;
        }
        if seen.insert(trimmed.to_ascii_lowercase()) {
            bases.push(PathBuf::from(trimmed));
        }
    };

    for var in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(base) = lookup(var).filter(|value| !value.trim().is_empty()) {
            let trimmed = base.trim_end_matches(['\\', '/']);
            push_base(format!(r"{trimmed}\Microsoft Visual Studio"));
        }
    }

    for &drive in existing_drives {
        if drive.is_ascii_alphabetic() {
            let letter = drive.to_ascii_uppercase();
            push_base(format!(r"{letter}:\Program Files\Microsoft Visual Studio"));
            push_base(format!(
                r"{letter}:\Program Files (x86)\Microsoft Visual Studio"
            ));
        }
    }

    bases
}

/// Enumerate `<base>/<release>/<edition>` Visual Studio installation roots on disk.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn collect_vs_install_roots(
    vs_bases: &[PathBuf],
    env_vs_install_dir: Option<&Path>,
) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut roots = Vec::new();
    let mut push_root = |candidate: PathBuf| {
        if !candidate.is_dir() {
            return;
        }
        let key = candidate.to_string_lossy().to_ascii_lowercase();
        if seen.insert(key) {
            roots.push(candidate);
        }
    };

    if let Some(dir) = env_vs_install_dir {
        push_root(dir.to_path_buf());
    }

    for base in vs_bases {
        let Ok(releases) = std::fs::read_dir(base) else {
            continue;
        };
        for release_entry in releases.flatten() {
            let release_path = release_entry.path();
            if !release_path.is_dir() {
                continue;
            }
            if release_entry
                .file_name()
                .to_string_lossy()
                .eq_ignore_ascii_case("Installer")
            {
                continue;
            }
            let Ok(editions) = std::fs::read_dir(&release_path) else {
                continue;
            };
            for edition_entry in editions.flatten() {
                let edition_path = edition_entry.path();
                if edition_path.is_dir() {
                    push_root(edition_path);
                }
            }
        }
    }

    roots
}

/// Collect MSVC `cl.exe` bin directories (`Hostx64/x64` preferred over `Hostx86/x64`),
/// ordered newest MSVC toolset version first regardless of VS folder naming (`18`, `2022`, etc.).
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn windows_msvc_compiler_dirs_from_roots(
    vs_roots: &[PathBuf],
    vc_tools_install_dir: Option<&Path>,
    vc_install_dir: Option<&Path>,
) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut dirs = Vec::new();
    let mut push_unique = |candidate: PathBuf| {
        if !candidate.is_dir() {
            return;
        }
        let key = candidate.to_string_lossy().to_ascii_lowercase();
        if seen.insert(key) {
            dirs.push(candidate);
        }
    };

    if let Some(vc_tools) = vc_tools_install_dir {
        push_unique(vc_tools.join("bin").join("Hostx64").join("x64"));
        push_unique(vc_tools.join("bin").join("Hostx86").join("x64"));
    }

    let mut vc_roots = Vec::new();
    if let Some(vc_install) = vc_install_dir {
        vc_roots.push(vc_install.to_path_buf());
    }
    for vs_root in vs_roots {
        vc_roots.push(vs_root.join("VC"));
    }

    let mut ranked: Vec<(Vec<u64>, u8, PathBuf)> = Vec::new();
    for vc_root in vc_roots {
        let msvc_root = vc_root.join("Tools").join("MSVC");
        let Ok(toolsets) = std::fs::read_dir(&msvc_root) else {
            continue;
        };
        for toolset in toolsets.flatten() {
            let toolset_path = toolset.path();
            if !toolset_path.is_dir() {
                continue;
            }
            let version_key = parse_numeric_version_key(&toolset.file_name().to_string_lossy())
                .unwrap_or_default();
            for (host_rank, host_dir) in [(1u8, "Hostx64"), (0u8, "Hostx86")] {
                let candidate = toolset_path.join("bin").join(host_dir).join("x64");
                if candidate.is_dir() {
                    ranked.push((version_key.clone(), host_rank, candidate));
                }
            }
        }
    }

    ranked.sort_by(|left, right| {
        right
            .0
            .cmp(&left.0)
            .then_with(|| right.1.cmp(&left.1))
            .then_with(|| left.2.cmp(&right.2))
    });
    for (_, _, dir) in ranked {
        push_unique(dir);
    }

    dirs
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn windows_vs_cmake_dirs_from_roots(vs_roots: &[PathBuf]) -> Vec<PathBuf> {
    vs_roots
        .iter()
        .map(|root| {
            root.join("Common7")
                .join("IDE")
                .join("CommonExtensions")
                .join("Microsoft")
                .join("CMake")
                .join("CMake")
                .join("bin")
        })
        .filter(|dir| dir.is_dir())
        .collect()
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn windows_vs_ninja_dirs_from_roots(vs_roots: &[PathBuf]) -> Vec<PathBuf> {
    vs_roots
        .iter()
        .map(|root| {
            root.join("Common7")
                .join("IDE")
                .join("CommonExtensions")
                .join("Microsoft")
                .join("CMake")
                .join("Ninja")
        })
        .filter(|dir| dir.is_dir())
        .collect()
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn windows_vs_llvm_dirs_from_roots(vs_roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for root in vs_roots {
        for candidate in [
            root.join("VC")
                .join("Tools")
                .join("Llvm")
                .join("x64")
                .join("bin"),
            root.join("VC").join("Tools").join("Llvm").join("bin"),
        ] {
            if candidate.is_dir() {
                dirs.push(candidate);
            }
        }
    }
    dirs
}

#[cfg(windows)]
mod windows_discovery {
    use super::{
        collect_vs_install_roots, parse_windows_path_entries,
        windows_msvc_compiler_dirs_from_roots, windows_standard_cmake_dirs,
        windows_standard_vs_bases, windows_vs_cmake_dirs_from_roots,
        windows_vs_llvm_dirs_from_roots, windows_vs_ninja_dirs_from_roots,
    };
    use std::ffi::{OsString, c_void};
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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

    fn existing_windows_drives() -> Vec<char> {
        ['C', 'D', 'E', 'F']
            .into_iter()
            .filter(|drive| Path::new(&format!(r"{drive}:\")).exists())
            .collect()
    }

    fn vswhere_install_roots() -> Vec<PathBuf> {
        let mut candidates = Vec::new();
        if let Some(base) =
            lookup_env_string("ProgramFiles(x86)").filter(|value| !value.trim().is_empty())
        {
            candidates.push(
                PathBuf::from(base.trim_end_matches(['\\', '/']))
                    .join("Microsoft Visual Studio")
                    .join("Installer")
                    .join("vswhere.exe"),
            );
        }
        candidates.push(PathBuf::from(
            r"C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe",
        ));
        let Some(vswhere) = candidates.into_iter().find(|path| path.is_file()) else {
            return Vec::new();
        };
        let Ok(output) = Command::new(vswhere)
            .args([
                "-products",
                "*",
                "-requires",
                "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
                "-property",
                "installationPath",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            return Vec::new();
        };
        if !output.status.success() {
            return Vec::new();
        }
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(PathBuf::from)
            .filter(|dir| dir.is_dir())
            .collect()
    }

    fn discover_vs_install_roots(drives: &[char]) -> Vec<PathBuf> {
        let bases = windows_standard_vs_bases(lookup_env_string, drives);
        let env_vs = lookup_env_string("VSINSTALLDIR")
            .filter(|value| !value.trim().is_empty())
            .map(PathBuf::from);
        let mut roots = collect_vs_install_roots(&bases, env_vs.as_deref());
        if roots.is_empty() {
            roots = vswhere_install_roots();
        }
        roots
    }

    pub(super) fn discover_msvc_compiler_dirs() -> Vec<PathBuf> {
        let drives = existing_windows_drives();
        let vs_roots = discover_vs_install_roots(&drives);
        let vc_tools = lookup_env_string("VCToolsInstallDir")
            .filter(|value| !value.trim().is_empty())
            .map(PathBuf::from);
        let vc_install = lookup_env_string("VCINSTALLDIR")
            .filter(|value| !value.trim().is_empty())
            .map(PathBuf::from);
        windows_msvc_compiler_dirs_from_roots(&vs_roots, vc_tools.as_deref(), vc_install.as_deref())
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

        let drives = existing_windows_drives();
        match tool_name {
            "gcc" => {
                dirs.extend(discover_msvc_compiler_dirs());
            }
            "cmake" | "ctest" => {
                dirs.extend(windows_standard_cmake_dirs(lookup_env_string, &drives));
                let vs_roots = discover_vs_install_roots(&drives);
                dirs.extend(windows_vs_cmake_dirs_from_roots(&vs_roots));
            }
            "ninja" => {
                let vs_roots = discover_vs_install_roots(&drives);
                dirs.extend(windows_vs_ninja_dirs_from_roots(&vs_roots));
            }
            "objdump" => {
                let vs_roots = discover_vs_install_roots(&drives);
                dirs.extend(windows_vs_llvm_dirs_from_roots(&vs_roots));
            }
            _ => {}
        }

        dirs
    }
}

/// Candidate executable basenames searched during automatic toolchain discovery.
pub const COMPILER_CANDIDATES: &[&str] = &["gcc", "clang"];
pub const WINDOWS_COMPILER_CANDIDATES: &[&str] = &["gcc", "clang", "cl"];
pub const OBJDUMP_CANDIDATES: &[&str] = &["objdump", "llvm-objdump"];
pub const GIT_CANDIDATES: &[&str] = &["git"];
pub const PYTHON_CANDIDATES: &[&str] = &["python3", "python"];

/// Logical native tool identifier shared across settings, discovery, and Toolchain Doctor.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ExecutionToolKind {
    Compiler,
    Cmake,
    Ninja,
    Objdump,
    Git,
    Python,
}

impl ExecutionToolKind {
    pub const ALL: [Self; 6] = [
        Self::Compiler,
        Self::Cmake,
        Self::Ninja,
        Self::Objdump,
        Self::Git,
        Self::Python,
    ];

    pub const fn settings_field(self) -> &'static str {
        match self {
            Self::Compiler => "compiler",
            Self::Cmake => "cmake",
            Self::Ninja => "ninja",
            Self::Objdump => "objdump",
            Self::Git => "git",
            Self::Python => "python",
        }
    }

    pub const fn env_var(self) -> &'static str {
        match self {
            Self::Compiler => "AUTOSAR_CC",
            Self::Cmake => "CMAKE",
            Self::Ninja => "NINJA",
            Self::Objdump => "AUTOSAR_OBJDUMP",
            Self::Git => "AUTOSAR_GIT",
            Self::Python => "AUTOSAR_PYTHON",
        }
    }

    pub const fn display_name(self) -> &'static str {
        match self {
            Self::Compiler => "C Compiler (GCC / Clang / MSVC)",
            Self::Cmake => "CMake",
            Self::Ninja => "Ninja",
            Self::Objdump => "Objdump",
            Self::Git => "Git",
            Self::Python => "Python",
        }
    }

    pub const fn required(self) -> bool {
        !matches!(self, Self::Ninja)
    }
}

/// How a tool path was resolved by the shared discovery chain.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ToolDiscoverySource {
    AutoDiscovered,
    CustomOverride,
    EnvironmentOverride,
    NotFound,
}

/// Optional per-tool path overrides (empty strings/paths are treated as unset / auto-detect).
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ToolPathOverrides {
    #[serde(default)]
    pub compiler: Option<String>,
    #[serde(default)]
    pub objdump: Option<String>,
    #[serde(default)]
    pub git: Option<String>,
    #[serde(default)]
    pub python: Option<String>,
    #[serde(default)]
    pub cmake: Option<String>,
    #[serde(default)]
    pub ninja: Option<String>,
}

impl From<&ExecutionSettings> for ToolPathOverrides {
    fn from(settings: &ExecutionSettings) -> Self {
        let non_empty = |path: &Path| {
            let text = strip_windows_verbatim_prefix(path)
                .to_string_lossy()
                .into_owned();
            (!text.trim().is_empty()).then_some(text)
        };
        Self {
            compiler: non_empty(&settings.compiler),
            objdump: non_empty(&settings.objdump),
            git: non_empty(&settings.git),
            python: non_empty(&settings.python),
            cmake: settings.cmake.as_deref().and_then(non_empty),
            ninja: settings.ninja.as_deref().and_then(non_empty),
        }
    }
}

/// Per-tool discovery outcome produced by the single shared resolver.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResolvedToolEntry {
    pub kind: ExecutionToolKind,
    pub path: Option<PathBuf>,
    pub source: ToolDiscoverySource,
    /// True when `path` is present, normalized absolute, and points to an existing regular file.
    pub file_exists: bool,
    /// True when `path` is present and satisfies normalized-absolute path rules.
    pub path_normalized: bool,
}

/// Complete native toolchain discovery snapshot shared by desktop settings and Toolchain Doctor.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiscoveredToolchain {
    pub compiler: ResolvedToolEntry,
    pub cmake: ResolvedToolEntry,
    pub ninja: ResolvedToolEntry,
    pub objdump: ResolvedToolEntry,
    pub git: ResolvedToolEntry,
    pub python: ResolvedToolEntry,
}

impl DiscoveredToolchain {
    pub fn entries(&self) -> [&ResolvedToolEntry; 6] {
        [
            &self.compiler,
            &self.cmake,
            &self.ninja,
            &self.objdump,
            &self.git,
            &self.python,
        ]
    }
}

fn non_empty_override(raw: Option<&str>) -> Option<PathBuf> {
    raw.filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
}

fn non_empty_env_value(value: &OsString) -> bool {
    match value.to_str() {
        Some(text) => !text.trim().is_empty(),
        None => !value.is_empty(),
    }
}

fn resolve_single_tool<F, E>(
    kind: ExecutionToolKind,
    candidates: &[&str],
    configured: Option<&str>,
    sibling_dirs: &[PathBuf],
    env_lookup: &F,
    extra_dirs_for: &E,
    append_exe: bool,
) -> ResolvedToolEntry
where
    F: Fn(&str) -> Option<OsString>,
    E: Fn(&str) -> Vec<PathBuf>,
{
    let explicit = env_lookup(kind.env_var())
        .filter(non_empty_env_value)
        .map(|value| {
            (
                ToolDiscoverySource::EnvironmentOverride,
                PathBuf::from(value),
            )
        })
        .or_else(|| {
            non_empty_override(configured).map(|path| (ToolDiscoverySource::CustomOverride, path))
        });

    if let Some((source, raw_path)) = explicit {
        let path = strip_windows_verbatim_prefix(&raw_path);
        let path_normalized = is_normalized_absolute(&path);
        let file_exists = path_normalized && path.is_file();
        return ResolvedToolEntry {
            kind,
            path: Some(path),
            source,
            file_exists,
            path_normalized,
        };
    }

    if let Some(path_var) = env_lookup("PATH") {
        let path_dirs: Vec<PathBuf> = std::env::split_paths(&path_var).collect();
        if let Some(found) = find_executable_in_dirs(&path_dirs, candidates, append_exe) {
            return ResolvedToolEntry {
                kind,
                path: Some(strip_windows_verbatim_prefix(&found)),
                source: ToolDiscoverySource::AutoDiscovered,
                file_exists: true,
                path_normalized: true,
            };
        }
    }

    if !sibling_dirs.is_empty()
        && let Some(found) = find_executable_in_dirs(sibling_dirs, candidates, append_exe)
    {
        return ResolvedToolEntry {
            kind,
            path: Some(strip_windows_verbatim_prefix(&found)),
            source: ToolDiscoverySource::AutoDiscovered,
            file_exists: true,
            path_normalized: true,
        };
    }

    let extra_dirs = extra_dirs_for(candidates[0]);
    if let Some(found) = find_executable_in_dirs(&extra_dirs, candidates, append_exe) {
        return ResolvedToolEntry {
            kind,
            path: Some(strip_windows_verbatim_prefix(&found)),
            source: ToolDiscoverySource::AutoDiscovered,
            file_exists: true,
            path_normalized: true,
        };
    }

    ResolvedToolEntry {
        kind,
        path: None,
        source: ToolDiscoverySource::NotFound,
        file_exists: false,
        path_normalized: false,
    }
}

pub(crate) fn discover_toolchain_with<F, E>(
    configured: Option<&ToolPathOverrides>,
    env_lookup: F,
    extra_dirs_for: E,
    append_exe: bool,
) -> DiscoveredToolchain
where
    F: Fn(&str) -> Option<OsString>,
    E: Fn(&str) -> Vec<PathBuf>,
{
    let compiler_candidates = if append_exe {
        WINDOWS_COMPILER_CANDIDATES
    } else {
        COMPILER_CANDIDATES
    };
    let compiler = resolve_single_tool(
        ExecutionToolKind::Compiler,
        compiler_candidates,
        configured.and_then(|c| c.compiler.as_deref()),
        &[],
        &env_lookup,
        &extra_dirs_for,
        append_exe,
    );
    let objdump = resolve_single_tool(
        ExecutionToolKind::Objdump,
        OBJDUMP_CANDIDATES,
        configured.and_then(|c| c.objdump.as_deref()),
        &[],
        &env_lookup,
        &extra_dirs_for,
        append_exe,
    );
    let git = resolve_single_tool(
        ExecutionToolKind::Git,
        GIT_CANDIDATES,
        configured.and_then(|c| c.git.as_deref()),
        &[],
        &env_lookup,
        &extra_dirs_for,
        append_exe,
    );
    let python = resolve_single_tool(
        ExecutionToolKind::Python,
        PYTHON_CANDIDATES,
        configured.and_then(|c| c.python.as_deref()),
        &[],
        &env_lookup,
        &extra_dirs_for,
        append_exe,
    );

    let mut sibling_dirs = Vec::new();
    if compiler.file_exists
        && let Some(parent) = compiler.path.as_deref().and_then(Path::parent)
    {
        sibling_dirs.push(parent.to_path_buf());
    }
    if python.file_exists
        && let Some(parent) = python.path.as_deref().and_then(Path::parent)
    {
        sibling_dirs.push(parent.to_path_buf());
    }

    let cmake = resolve_single_tool(
        ExecutionToolKind::Cmake,
        &["cmake"],
        configured.and_then(|c| c.cmake.as_deref()),
        &sibling_dirs,
        &env_lookup,
        &extra_dirs_for,
        append_exe,
    );
    let ninja = resolve_single_tool(
        ExecutionToolKind::Ninja,
        &["ninja"],
        configured.and_then(|c| c.ninja.as_deref()),
        &sibling_dirs,
        &env_lookup,
        &extra_dirs_for,
        append_exe,
    );

    DiscoveredToolchain {
        compiler,
        cmake,
        ninja,
        objdump,
        git,
        python,
    }
}

/// Locate the newest installed Windows MSVC `cl.exe` compiler from `PATH` or
/// Visual Studio installations without requiring a Developer Command Prompt.
#[cfg(windows)]
pub fn discover_msvc_compiler() -> Option<PathBuf> {
    if let Some(found) = find_on_path(&["cl"]) {
        return Some(strip_windows_verbatim_prefix(&found));
    }
    let dirs = windows_discovery::discover_msvc_compiler_dirs();
    find_executable_in_dirs(&dirs, &["cl"], true).map(|path| strip_windows_verbatim_prefix(&path))
}

/// Discover all native execution tools using the single shared priority chain:
/// environment override -> configured override -> `PATH` -> compiler/python sibling dirs ->
/// platform discovery paths (Windows registry `Path` and standard CMake directories).
pub fn discover_toolchain(configured: Option<&ToolPathOverrides>) -> DiscoveredToolchain {
    #[cfg(windows)]
    let extra_dirs = |tool: &str| windows_discovery::extra_build_tool_dirs(tool);
    #[cfg(not(windows))]
    let extra_dirs = |_tool: &str| Vec::new();

    discover_toolchain_with(
        configured,
        |key| std::env::var_os(key),
        extra_dirs,
        cfg!(windows),
    )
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

    fn from_environment_with<F, E>(
        env_lookup: F,
        extra_dirs_for: E,
        append_exe: bool,
    ) -> Result<Self, crate::message::LocalizedText>
    where
        F: Fn(&str) -> Option<OsString>,
        E: Fn(&str) -> Vec<PathBuf>,
    {
        let discovered = discover_toolchain_with(None, &env_lookup, &extra_dirs_for, append_exe);
        let require = |entry: &ResolvedToolEntry| {
            entry.path.clone().ok_or_else(|| {
                crate::product_message!(
                    "backend.target.executable_environment",
                    "name" => entry.kind.env_var()
                )
            })
        };
        let base = Self::new(
            require(&discovered.compiler)?,
            require(&discovered.objdump)?,
            require(&discovered.git)?,
            require(&discovered.python)?,
        )?;
        // Preserve fallback auto-discovery compatibility for optional CMAKE / NINJA
        // environment overrides pointing to invalid or missing paths, while
        // `discover_toolchain` still surfaces those overrides for Doctor diagnostics.
        let cmake = find_build_tool_with(
            "CMAKE",
            "cmake",
            &base,
            &env_lookup,
            &extra_dirs_for("cmake"),
            append_exe,
        );
        let ninja = find_build_tool_with(
            "NINJA",
            "ninja",
            &base,
            &env_lookup,
            &extra_dirs_for("ninja"),
            append_exe,
        );
        base.with_build_tools(cmake, ninja)
    }

    pub fn from_environment() -> Result<Self, crate::message::LocalizedText> {
        #[cfg(windows)]
        let extra_dirs = |tool: &str| windows_discovery::extra_build_tool_dirs(tool);
        #[cfg(not(windows))]
        let extra_dirs = |_tool: &str| Vec::new();

        Self::from_environment_with(|key| std::env::var_os(key), extra_dirs, cfg!(windows))
    }

    pub fn python_from_environment() -> Option<PathBuf> {
        std::env::var_os("AUTOSAR_PYTHON")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .filter(|path| Path::new(path).is_absolute())
            .or_else(|| find_on_path(PYTHON_CANDIDATES))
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
        && is_executable_file(path)
    {
        return Some(path.clone());
    }

    if let Some(value) = env_lookup(env_var).filter(non_empty_env_value) {
        let path = strip_windows_verbatim_prefix(&PathBuf::from(value));
        if is_normalized_absolute(&path) && is_executable_file(&path) {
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
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            }
            path
        }

        #[cfg(unix)]
        fn create_non_executable_file(&self, rel: &str) -> PathBuf {
            use std::os::unix::fs::PermissionsExt;
            let path = self.0.join(rel);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).unwrap();
            }
            fs::write(&path, b"not executable").unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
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

    #[test]
    fn discover_toolchain_with_prefers_env_then_custom_then_path_clang_and_siblings() {
        let temp = TempDir::new("discover-toolchain");
        let clang = temp.create_file("path-bin/clang");
        let llvm_objdump = temp.create_file("path-bin/llvm-objdump");
        let git = temp.create_file("path-bin/git");
        let python = temp.create_file("venv/python3");
        let venv_cmake = temp.create_file("venv/cmake");
        let venv_ninja = temp.create_file("venv/ninja");
        let custom_cc = temp.create_file("custom/gcc");
        let env_cc = temp.create_file("env/gcc");

        let path_val = std::env::join_paths([
            clang.parent().unwrap().to_path_buf(),
            python.parent().unwrap().to_path_buf(),
        ])
        .unwrap();
        let base_env = HashMap::from([("PATH", path_val.clone())]);

        // Auto-discovery falls back to clang + llvm-objdump and finds sibling cmake/ninja.
        let auto = discover_toolchain_with(
            None,
            |key| base_env.get(key).cloned(),
            |_| Vec::new(),
            false,
        );
        assert_eq!(auto.compiler.path.as_ref(), Some(&clang));
        assert_eq!(auto.compiler.source, ToolDiscoverySource::AutoDiscovered);
        assert_eq!(auto.objdump.path.as_ref(), Some(&llvm_objdump));
        assert_eq!(auto.git.path.as_ref(), Some(&git));
        assert_eq!(auto.python.path.as_ref(), Some(&python));
        assert_eq!(auto.cmake.path.as_ref(), Some(&venv_cmake));
        assert_eq!(auto.ninja.path.as_ref(), Some(&venv_ninja));

        // Custom override beats PATH; env override beats custom override.
        let custom_overrides = ToolPathOverrides {
            compiler: Some(custom_cc.to_string_lossy().into_owned()),
            ..Default::default()
        };
        let with_custom = discover_toolchain_with(
            Some(&custom_overrides),
            |key| base_env.get(key).cloned(),
            |_| Vec::new(),
            false,
        );
        assert_eq!(with_custom.compiler.path.as_ref(), Some(&custom_cc));
        assert_eq!(
            with_custom.compiler.source,
            ToolDiscoverySource::CustomOverride
        );

        let env_override = HashMap::from([
            ("PATH", path_val),
            ("AUTOSAR_CC", env_cc.as_os_str().to_os_string()),
        ]);
        let with_env = discover_toolchain_with(
            Some(&custom_overrides),
            |key| env_override.get(key).cloned(),
            |_| Vec::new(),
            false,
        );
        assert_eq!(with_env.compiler.path.as_ref(), Some(&env_cc));
        assert_eq!(
            with_env.compiler.source,
            ToolDiscoverySource::EnvironmentOverride
        );
    }

    #[test]
    fn overrides_preserve_trailing_spaces_while_whitespace_only_is_unset() {
        let temp = TempDir::new("trailing-space");
        let spaced_cc = temp.create_file("dir/gcc ");
        let spaced_str = spaced_cc.to_string_lossy().into_owned();
        let overrides = ToolPathOverrides {
            compiler: Some(spaced_str.clone()),
            cmake: Some("   \t ".into()),
            ..Default::default()
        };
        let discovered = discover_toolchain_with(Some(&overrides), |_| None, |_| Vec::new(), false);
        assert_eq!(discovered.compiler.path.as_ref(), Some(&spaced_cc));
        assert_eq!(
            discovered.compiler.source,
            ToolDiscoverySource::CustomOverride
        );
        assert!(discovered.compiler.file_exists);
        assert_eq!(discovered.cmake.path, None);
        assert_eq!(discovered.cmake.source, ToolDiscoverySource::NotFound);
    }

    #[cfg(unix)]
    #[test]
    fn auto_discovery_skips_non_executable_candidates_while_explicit_override_preserves_them() {
        let temp = TempDir::new("skip-nonexec");
        let bad_clang = temp.create_non_executable_file("first/clang");
        let good_clang = temp.create_file("second/clang");
        let path_val = std::env::join_paths([
            bad_clang.parent().unwrap().to_path_buf(),
            good_clang.parent().unwrap().to_path_buf(),
        ])
        .unwrap();
        let env = HashMap::from([("PATH", path_val)]);

        let auto =
            discover_toolchain_with(None, |key| env.get(key).cloned(), |_| Vec::new(), false);
        assert_eq!(auto.compiler.path.as_ref(), Some(&good_clang));
        assert_eq!(auto.compiler.source, ToolDiscoverySource::AutoDiscovered);

        let explicit = ToolPathOverrides {
            compiler: Some(bad_clang.to_string_lossy().into_owned()),
            ..Default::default()
        };
        let with_override = discover_toolchain_with(
            Some(&explicit),
            |key| env.get(key).cloned(),
            |_| Vec::new(),
            false,
        );
        assert_eq!(with_override.compiler.path.as_ref(), Some(&bad_clang));
        assert_eq!(
            with_override.compiler.source,
            ToolDiscoverySource::CustomOverride
        );
    }

    #[test]
    fn from_environment_falls_back_when_cmake_or_ninja_env_override_is_invalid() {
        let temp = TempDir::new("env-fallback");
        let gcc = temp.create_file("bin/gcc");
        let objdump = temp.create_file("bin/objdump");
        let git = temp.create_file("bin/git");
        let python = temp.create_file("bin/python3");
        let path_cmake = temp.create_file("bin/cmake");
        let path_ninja = temp.create_file("bin/ninja");
        let missing_cmake = temp.0.join("missing/cmake");
        let missing_ninja = temp.0.join("missing/ninja");

        let env = HashMap::from([
            ("PATH", gcc.parent().unwrap().as_os_str().to_os_string()),
            ("CMAKE", missing_cmake.as_os_str().to_os_string()),
            ("NINJA", missing_ninja.as_os_str().to_os_string()),
        ]);

        // ExecutionSettings::from_environment falls back to PATH cmake/ninja.
        let settings = ExecutionSettings::from_environment_with(
            |key| env.get(key).cloned(),
            |_| Vec::new(),
            false,
        )
        .unwrap();
        assert_eq!(settings.compiler, gcc);
        assert_eq!(settings.objdump, objdump);
        assert_eq!(settings.git, git);
        assert_eq!(settings.python, python);
        assert_eq!(settings.cmake.as_ref(), Some(&path_cmake));
        assert_eq!(settings.ninja.as_ref(), Some(&path_ninja));

        // Meanwhile discover_toolchain still surfaces the invalid env overrides for Doctor.
        let discovered =
            discover_toolchain_with(None, |key| env.get(key).cloned(), |_| Vec::new(), false);
        assert_eq!(discovered.cmake.path.as_ref(), Some(&missing_cmake));
        assert_eq!(
            discovered.cmake.source,
            ToolDiscoverySource::EnvironmentOverride
        );
        assert!(!discovered.cmake.file_exists);
        assert_eq!(discovered.ninja.path.as_ref(), Some(&missing_ninja));
        assert_eq!(
            discovered.ninja.source,
            ToolDiscoverySource::EnvironmentOverride
        );
        assert!(!discovered.ninja.file_exists);
    }

    #[test]
    fn msvc_cl_detection_and_windows_visual_studio_discovery_order_newest_toolset_first() {
        assert!(is_msvc_cl_compiler(Path::new(
            r"C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.42.34433\bin\Hostx64\x64\cl.exe"
        )));
        assert!(is_msvc_cl_compiler(Path::new(r"C:\Tools\CL.EXE")));
        assert!(is_msvc_cl_compiler(Path::new("/opt/msvc/cl")));
        assert!(!is_msvc_cl_compiler(Path::new(
            r"C:\Program Files\LLVM\bin\clang-cl.exe"
        )));
        assert!(!is_msvc_cl_compiler(Path::new(
            r"C:\Program Files\LLVM\bin\clang.exe"
        )));
        assert!(!is_msvc_cl_compiler(Path::new(
            r"C:\msys64\mingw64\bin\gcc.exe"
        )));
        assert!(!is_msvc_cl_compiler(Path::new("/usr/bin/cc")));

        let temp = TempDir::new("msvc-vs-discovery");
        let env = HashMap::from([
            ("ProgramFiles", r"C:\Program Files"),
            ("ProgramFiles(x86)", r"C:\Program Files (x86)"),
        ]);
        let standard_vs = windows_standard_vs_bases(
            |key| env.get(key).map(|value| (*value).to_owned()),
            &['C', 'D'],
        );
        assert_eq!(
            standard_vs,
            vec![
                PathBuf::from(r"C:\Program Files\Microsoft Visual Studio"),
                PathBuf::from(r"C:\Program Files (x86)\Microsoft Visual Studio"),
                PathBuf::from(r"D:\Program Files\Microsoft Visual Studio"),
                PathBuf::from(r"D:\Program Files (x86)\Microsoft Visual Studio"),
            ]
        );
        let vs_base = temp.0.join("Microsoft Visual Studio");
        let cl_old = temp.create_file(
            "Microsoft Visual Studio/2022/Community/VC/Tools/MSVC/14.9.10000/bin/Hostx64/x64/cl.exe",
        );
        let cl_mid = temp.create_file(
            "Microsoft Visual Studio/2022/Community/VC/Tools/MSVC/14.42.34433/bin/Hostx64/x64/cl.exe",
        );
        let cl_new_x86 = temp.create_file(
            "Microsoft Visual Studio/18/Enterprise/VC/Tools/MSVC/14.50.35000/bin/Hostx86/x64/cl.exe",
        );
        let cl_new_x64 = temp.create_file(
            "Microsoft Visual Studio/18/Enterprise/VC/Tools/MSVC/14.50.35000/bin/Hostx64/x64/cl.exe",
        );
        // Installer directory must be ignored when scanning VS installations.
        temp.create_file("Microsoft Visual Studio/Installer/vswhere.exe");
        let vs_cmake = temp.create_file(
            "Microsoft Visual Studio/18/Enterprise/Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe",
        );
        let vs_ninja = temp.create_file(
            "Microsoft Visual Studio/18/Enterprise/Common7/IDE/CommonExtensions/Microsoft/CMake/Ninja/ninja.exe",
        );
        let vs_objdump = temp.create_file(
            "Microsoft Visual Studio/18/Enterprise/VC/Tools/Llvm/x64/bin/llvm-objdump.exe",
        );

        let roots = collect_vs_install_roots(&[vs_base], None);
        assert_eq!(roots.len(), 2);

        let msvc_dirs = windows_msvc_compiler_dirs_from_roots(&roots, None, None);
        assert_eq!(
            msvc_dirs,
            vec![
                cl_new_x64.parent().unwrap().to_path_buf(),
                cl_new_x86.parent().unwrap().to_path_buf(),
                cl_mid.parent().unwrap().to_path_buf(),
                cl_old.parent().unwrap().to_path_buf(),
            ]
        );
        assert_eq!(
            windows_vs_cmake_dirs_from_roots(&roots),
            vec![vs_cmake.parent().unwrap().to_path_buf()]
        );
        assert_eq!(
            windows_vs_ninja_dirs_from_roots(&roots),
            vec![vs_ninja.parent().unwrap().to_path_buf()]
        );
        assert_eq!(
            windows_vs_llvm_dirs_from_roots(&roots),
            vec![vs_objdump.parent().unwrap().to_path_buf()]
        );

        // Windows discovery falls back to cl.exe when gcc/clang are absent, while Unix ignores cl.
        let win_discovered = discover_toolchain_with(
            None,
            |_| None,
            |tool| match tool {
                "gcc" => msvc_dirs.clone(),
                "cmake" => windows_vs_cmake_dirs_from_roots(&roots),
                "ninja" => windows_vs_ninja_dirs_from_roots(&roots),
                "objdump" => windows_vs_llvm_dirs_from_roots(&roots),
                _ => Vec::new(),
            },
            true,
        );
        assert_eq!(win_discovered.compiler.path.as_ref(), Some(&cl_new_x64));
        assert_eq!(
            win_discovered.compiler.source,
            ToolDiscoverySource::AutoDiscovered
        );
        assert_eq!(win_discovered.cmake.path.as_ref(), Some(&vs_cmake));
        assert_eq!(win_discovered.ninja.path.as_ref(), Some(&vs_ninja));
        assert_eq!(win_discovered.objdump.path.as_ref(), Some(&vs_objdump));

        let unix_cl = temp.create_file("unix-bin/cl");
        let unix_env =
            HashMap::from([("PATH", unix_cl.parent().unwrap().as_os_str().to_os_string())]);
        let unix_discovered = discover_toolchain_with(
            None,
            |key| unix_env.get(key).cloned(),
            |_| Vec::new(),
            false,
        );
        assert_eq!(unix_discovered.compiler.path, None);
    }
}
