//! Toolchain Doctor and minimal C99 compile smoke test.
//!
//! Reuses the exact same tool discovery chain (`crate::target::discover_toolchain`),
//! Windows `\\?\` path normalization (`strip_windows_verbatim_prefix`), CMake/Ninja
//! argument builders (`crate::integration::handoff`), and managed subprocess runner
//! (`crate::execution::ProcessOwner`) used by native ECU builds.

use crate::execution::{CompletionPolicy, ProcessOwner, ProcessSpec, ProcessStatus, monotonic_ns};
use crate::generator::remove_dir_all_best_effort;
use crate::integration::handoff::{
    MULTI_CONFIG_BUILD_CONFIG, cmake_build_argv, cmake_configure_argv_with_mingw_fallback,
    cmake_process_env, find_sibling_mingw_make, is_multi_config_build_dir,
    resolve_built_binary_path,
};
use crate::message::LocalizedText;
use crate::target::{
    BuildTarget, DiscoveredToolchain, ExecutionSettings, ExecutionToolKind, ResolvedToolEntry,
    ToolDiscoverySource, ToolPathOverrides, compiler_executable_stem, discover_toolchain,
    is_executable_file, is_msvc_cl_compiler, strip_windows_verbatim_prefix,
};
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const VERSION_PROBE_TIMEOUT: Duration = Duration::from_secs(4);
const DEFAULT_SMOKE_TIMEOUT: Duration = Duration::from_secs(15);
const DEFAULT_MSVC_SMOKE_TIMEOUT: Duration = Duration::from_secs(45);
const VERSION_OUTPUT_LIMIT: usize = 16 * 1024;
const OUTPUT_TAIL_LIMIT: usize = 4096;
const SMOKE_MARKER: &str = "AUTRA_TOOLCHAIN_SMOKE_OK";
const SMOKE_MSVC_MARKER: &str = "AUTRA_TOOLCHAIN_SMOKE_OK:MSVC";

const SMOKE_C_SOURCE: &str = r#"#include <stdint.h>
#include <stdio.h>

int main(void) {
    const uint32_t expected = 0x5A3CU;
    const uint32_t actual = (uint32_t)(0x5A00U | 0x003CU);
    if (actual != expected) {
        return 1;
    }
#if defined(_MSC_VER) && !defined(__clang__)
    (void)puts("AUTRA_TOOLCHAIN_SMOKE_OK:MSVC");
#else
    (void)puts("AUTRA_TOOLCHAIN_SMOKE_OK");
#endif
    return 0;
}
"#;

const SMOKE_CMAKELISTS: &str = r#"cmake_minimum_required(VERSION 3.20)
project(autra_toolchain_smoke LANGUAGES C)
if(AUTRA_DISALLOW_MSVC AND CMAKE_C_COMPILER_ID STREQUAL "MSVC")
    message(FATAL_ERROR "CMake selected MSVC via generator '${CMAKE_GENERATOR}' instead of the configured GCC/Clang compiler. Install or configure Ninja (or MinGW Makefiles) to use GCC/Clang on Windows.")
endif()
if(AUTRA_REQUIRE_MSVC AND NOT CMAKE_C_COMPILER_ID STREQUAL "MSVC")
    message(FATAL_ERROR "CMake selected '${CMAKE_C_COMPILER_ID}' via generator '${CMAKE_GENERATOR}' instead of the configured MSVC compiler.")
endif()
if(MSVC)
    set(CMAKE_C_STANDARD 11)
else()
    set(CMAKE_C_STANDARD 99)
endif()
set(CMAKE_C_STANDARD_REQUIRED ON)
add_executable(toolchain_smoke "${CMAKE_SOURCE_DIR}/smoke.c")
"#;

/// Four-state health indicator for each checked tool.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ToolchainToolStatus {
    Ok,
    Warning,
    Missing,
    CustomOverride,
}

/// Overall health summary across the native toolchain.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ToolchainOverallStatus {
    Ready,
    Warning,
    Blocked,
}

/// Per-tool inspection record returned by Toolchain Doctor.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ToolchainToolCheck {
    pub id: ExecutionToolKind,
    pub settings_field: String,
    pub env_var: String,
    pub required: bool,
    pub status: ToolchainToolStatus,
    pub source: ToolDiscoverySource,
    pub resolved_path: Option<String>,
    pub version: Option<String>,
    pub raw_version_line: Option<String>,
    pub remedy: Option<LocalizedText>,
    pub detail: Option<String>,
}

/// Full Toolchain Doctor diagnostic report.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ToolchainDoctorReport {
    pub overall_status: ToolchainOverallStatus,
    pub checked_at_ms: u64,
    pub duration_ms: u64,
    pub target: BuildTarget,
    pub native_target_supported: bool,
    pub tools: Vec<ToolchainToolCheck>,
    pub using_draft_overrides: bool,
}

/// Furthest stage reached during the minimal C99 compile smoke test.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ToolchainSmokeStage {
    Preflight,
    Configure,
    Build,
    Execute,
    Passed,
}

/// Result of the minimal C99 compile-and-run smoke test.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ToolchainSmokeReport {
    pub passed: bool,
    pub stage: ToolchainSmokeStage,
    pub duration_ms: u64,
    pub compiler_path: Option<String>,
    pub cmake_path: Option<String>,
    pub ninja_path: Option<String>,
    pub summary: LocalizedText,
    pub stdout_tail: String,
    pub stderr_tail: String,
}

/// Optional pre-created process supervisor passed by desktop callers so startup errors
/// are preserved without spawning a second Python supervisor.
pub enum DoctorSupervisor<'a> {
    Auto,
    Ready(&'a ProcessOwner),
    Failed(&'a str),
}

struct TempDirGuard {
    path: PathBuf,
    cleaned: bool,
}

impl TempDirGuard {
    fn create(prefix: &str) -> Result<Self, String> {
        static NONCE: AtomicU64 = AtomicU64::new(0);
        let base = std::env::temp_dir();
        for _ in 0..100 {
            let candidate = base.join(format!(
                "{prefix}-{}-{}",
                std::process::id(),
                NONCE.fetch_add(1, Ordering::Relaxed)
            ));
            match fs::create_dir(&candidate) {
                Ok(()) => {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        fs::set_permissions(&candidate, fs::Permissions::from_mode(0o700))
                            .map_err(|error| error.to_string())?;
                    }
                    let canonical = fs::canonicalize(&candidate).unwrap_or(candidate);
                    let normalized = strip_windows_verbatim_prefix(&canonical);
                    return Ok(Self {
                        path: normalized,
                        cleaned: false,
                    });
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error.to_string()),
            }
        }
        Err("could not reserve a unique temporary directory".into())
    }

    fn path(&self) -> &Path {
        &self.path
    }

    /// Attempt to remove the temporary directory and return whether it is actually gone.
    fn cleanup(mut self) -> bool {
        remove_dir_all_best_effort(&self.path);
        self.cleaned = true;
        !self.path.exists()
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        if !self.cleaned {
            remove_dir_all_best_effort(&self.path);
            self.cleaned = true;
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct ParsedVersion {
    display: String,
    semver: (u32, u32),
    flavor: Option<&'static str>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum ProbeError {
    Timeout(String),
    LaunchOrExit(String),
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

fn elapsed_ms(started: Instant) -> u64 {
    u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX)
}

fn tail_string(raw: &str, limit: usize) -> String {
    let trimmed = raw.trim();
    if trimmed.len() <= limit {
        return trimmed.to_owned();
    }
    let mut start = trimmed.len().saturating_sub(limit);
    while start < trimmed.len() && !trimmed.is_char_boundary(start) {
        start += 1;
    }
    trimmed[start..].to_owned()
}

fn read_head_bounded(path: &Path, limit: usize) -> String {
    let Ok(file) = File::open(path) else {
        return String::new();
    };
    let mut bytes = Vec::with_capacity(limit.min(4096));
    let _ = file.take(limit as u64).read_to_end(&mut bytes);
    String::from_utf8_lossy(&bytes).into_owned()
}

fn read_tail_bounded(path: &Path, limit: usize) -> String {
    let Ok(mut file) = File::open(path) else {
        return String::new();
    };
    let len = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    let truncated = len > limit as u64;
    if truncated && file.seek(SeekFrom::Start(len - limit as u64)).is_err() {
        return String::new();
    }
    let mut bytes = Vec::with_capacity((len.min(limit as u64)) as usize);
    if file.take(limit as u64).read_to_end(&mut bytes).is_err() {
        return String::new();
    }
    let mut slice = bytes.as_slice();
    if truncated {
        // Drop any leading UTF-8 continuation bytes after seeking into the middle of a char.
        while let Some(&first) = slice.first() {
            if (first & 0b1100_0000) == 0b1000_0000 {
                slice = &slice[1..];
            } else {
                break;
            }
        }
    }
    String::from_utf8_lossy(slice).trim().to_owned()
}

fn read_tail(path: &Path) -> String {
    read_tail_bounded(path, OUTPUT_TAIL_LIMIT)
}

fn first_non_empty_line(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_owned)
}

/// Extract the first `major.minor[.patch]` token from `text`.
fn extract_version_tuple(text: &str) -> Option<(String, (u32, u32))> {
    let bytes = text.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index].is_ascii_digit() {
            let start = index;
            while index < bytes.len() && bytes[index].is_ascii_digit() {
                index += 1;
            }
            if index < bytes.len() && bytes[index] == b'.' {
                let major_str = &text[start..index];
                index += 1;
                let minor_start = index;
                while index < bytes.len() && bytes[index].is_ascii_digit() {
                    index += 1;
                }
                if index > minor_start {
                    let minor_str = &text[minor_start..index];
                    let mut end = index;
                    if index < bytes.len() && bytes[index] == b'.' {
                        let patch_start = index + 1;
                        let mut patch_end = patch_start;
                        while patch_end < bytes.len() && bytes[patch_end].is_ascii_digit() {
                            patch_end += 1;
                        }
                        if patch_end > patch_start {
                            end = patch_end;
                            index = patch_end;
                        }
                    }
                    if let (Ok(major), Ok(minor)) =
                        (major_str.parse::<u32>(), minor_str.parse::<u32>())
                    {
                        return Some((text[start..end].to_owned(), (major, minor)));
                    }
                }
            }
        } else {
            index += 1;
        }
    }
    None
}

fn is_bare_ninja_version_line(output: &str, first_line: &str) -> bool {
    // Ninja `--version` emits a single bare version token like `1.12.1` or
    // `1.12.1.git.kitware.jobserver-1` with no whitespace or tool-name prefix.
    if output
        .lines()
        .filter(|line| !line.trim().is_empty())
        .count()
        != 1
    {
        return false;
    }
    if first_line.bytes().any(|b| b.is_ascii_whitespace()) {
        return false;
    }
    let bytes = first_line.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == 0 || i + 1 >= bytes.len() || bytes[i] != b'.' || !bytes[i + 1].is_ascii_digit() {
        return false;
    }
    true
}

fn parse_tool_version(kind: ExecutionToolKind, output: &str) -> Option<ParsedVersion> {
    let first_line = first_non_empty_line(output)?;
    let lower_full = output.to_ascii_lowercase();
    let lower_first = first_line.to_ascii_lowercase();

    match kind {
        ExecutionToolKind::Compiler => {
            if lower_first.contains("objdump")
                || lower_first.contains("binutils")
                || lower_first.contains("cmake")
                || lower_first.contains("linker")
                || lower_first.contains("library manager")
                || lower_first.contains("dumper")
            {
                return None;
            }
            let flavor = if lower_first.contains("clang") || lower_full.contains("clang version") {
                Some("Clang")
            } else if (lower_first.contains("microsoft")
                && (lower_first.contains("c/c++") || lower_first.contains("optimizing compiler")))
                || (lower_full.contains("microsoft") && lower_full.contains("c/c++"))
            {
                Some("MSVC")
            } else if lower_first.contains("gcc")
                || lower_first.starts_with("cc ")
                || lower_first.starts_with("cc.exe")
                || lower_full.contains("free software foundation")
            {
                Some("GCC")
            } else {
                None
            };
            let flavor_name = flavor?;
            // GCC often prints distro info in parentheses like `gcc (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0`,
            // and MSVC prints `Microsoft (R) C/C++ ... 19.42.34435`.
            // Prefer the trailing version after the last `)` when present.
            let candidate_text = first_line
                .rsplit_once(')')
                .map(|(_, trailing)| trailing)
                .filter(|trailing| extract_version_tuple(trailing).is_some())
                .unwrap_or(&first_line);
            let (raw, semver) =
                extract_version_tuple(candidate_text).or_else(|| extract_version_tuple(output))?;
            Some(ParsedVersion {
                display: format!("{flavor_name} {raw}"),
                semver,
                flavor,
            })
        }
        ExecutionToolKind::Objdump => {
            if lower_first.contains("clang") {
                return None;
            }
            let flavor = if lower_first.contains("llvm") || lower_full.contains("llvm version") {
                Some("LLVM")
            } else if lower_first.contains("objdump")
                || (lower_first.contains("gnu") && lower_full.contains("objdump"))
            {
                Some("GNU")
            } else {
                None
            };
            let flavor_name = flavor?;
            let candidate_text = first_line
                .rsplit_once(')')
                .map(|(_, trailing)| trailing)
                .filter(|trailing| extract_version_tuple(trailing).is_some())
                .unwrap_or(output);
            let (raw, semver) =
                extract_version_tuple(candidate_text).or_else(|| extract_version_tuple(output))?;
            Some(ParsedVersion {
                display: format!("{flavor_name} {raw}"),
                semver,
                flavor,
            })
        }
        ExecutionToolKind::Cmake => {
            if !lower_first.contains("cmake") {
                return None;
            }
            let (raw, semver) = extract_version_tuple(&first_line)?;
            Some(ParsedVersion {
                display: raw,
                semver,
                flavor: None,
            })
        }
        ExecutionToolKind::Ninja => {
            if !is_bare_ninja_version_line(output, &first_line) {
                return None;
            }
            let (raw, semver) = extract_version_tuple(&first_line)?;
            Some(ParsedVersion {
                display: raw,
                semver,
                flavor: None,
            })
        }
        ExecutionToolKind::Git => {
            if !lower_first.starts_with("git version ") {
                return None;
            }
            let (raw, semver) = extract_version_tuple(&first_line)?;
            Some(ParsedVersion {
                display: raw,
                semver,
                flavor: None,
            })
        }
        ExecutionToolKind::Python => {
            if !lower_first.starts_with("python ") {
                return None;
            }
            let (raw, semver) = extract_version_tuple(&first_line)?;
            Some(ParsedVersion {
                display: raw,
                semver,
                flavor: None,
            })
        }
    }
}

fn minimum_version_for(
    kind: ExecutionToolKind,
    flavor: Option<&str>,
) -> ((u32, u32), &'static str) {
    match kind {
        ExecutionToolKind::Compiler => match flavor {
            Some("Clang") => ((10, 0), "10.0"),
            Some("MSVC") => ((19, 30), "19.30"),
            _ => ((9, 0), "9.0"),
        },
        ExecutionToolKind::Cmake => ((3, 20), "3.20"),
        ExecutionToolKind::Ninja => ((1, 10), "1.10"),
        ExecutionToolKind::Objdump => match flavor {
            Some("LLVM") => ((10, 0), "10.0"),
            _ => ((2, 30), "2.30"),
        },
        ExecutionToolKind::Git => ((2, 20), "2.20"),
        ExecutionToolKind::Python => ((3, 10), "3.10"),
    }
}

fn supervisor_python_display(discovered: &DiscoveredToolchain) -> String {
    if discovered.python.file_exists
        && let Some(python) = discovered.python.path.as_deref()
        && is_executable_file(python)
    {
        return strip_windows_verbatim_prefix(python)
            .to_string_lossy()
            .into_owned();
    }
    if let Some(python) = ExecutionSettings::python_from_environment() {
        return strip_windows_verbatim_prefix(&python)
            .to_string_lossy()
            .into_owned();
    }
    "python".into()
}

/// Format a diagnostic detail naming the exact Python executable used when starting
/// the managed process supervisor fails.
pub fn format_supervisor_startup_error(
    discovered: &DiscoveredToolchain,
    error: &LocalizedText,
) -> String {
    format!(
        "Python supervisor ({}) failed to start: {error}",
        supervisor_python_display(discovered)
    )
}

/// Build a managed `ProcessOwner` using the discovered Python path when available.
pub fn create_doctor_process_owner(
    discovered: &DiscoveredToolchain,
) -> Result<ProcessOwner, LocalizedText> {
    if discovered.python.file_exists
        && let Some(python) = discovered.python.path.as_deref()
        && is_executable_file(python)
    {
        return ProcessOwner::with_python(python);
    }
    ProcessOwner::new()
}

fn version_probe_argv(path: &Path) -> Vec<OsString> {
    // MSVC `cl.exe` does not support `--version` (it exits non-zero with D8003);
    // invoking `cl.exe` with no arguments prints its compiler banner to stderr and exits 0.
    if is_msvc_cl_compiler(path) {
        vec![path.as_os_str().to_os_string()]
    } else {
        vec![path.as_os_str().to_os_string(), OsString::from("--version")]
    }
}

fn select_probe_output(path: &Path, stdout: String, stderr: String) -> String {
    if is_msvc_cl_compiler(path) {
        if !stderr.trim().is_empty() {
            stderr
        } else {
            stdout
        }
    } else if stdout.trim().is_empty() {
        stderr
    } else {
        stdout
    }
}

fn probe_version(
    path: &Path,
    logs: &Path,
    owner: &ProcessOwner,
) -> Result<(String, Option<String>), ProbeError> {
    let mut spec = ProcessSpec::for_duration(
        version_probe_argv(path),
        logs.to_path_buf(),
        Vec::new(),
        VERSION_PROBE_TIMEOUT,
        logs.to_path_buf(),
    )
    .map_err(|error| ProbeError::LaunchOrExit(error.to_string()))?;
    spec.completion = CompletionPolicy::CloseTreeOnExit;

    let mut process = owner.spawn(spec, None).map_err(|error| {
        if matches!(
            &error,
            LocalizedText::Message(msg) if msg.key == "backend.execution.expired_before_launch"
        ) {
            ProbeError::Timeout(error.to_string())
        } else {
            ProbeError::LaunchOrExit(error.to_string())
        }
    })?;
    let result = process
        .wait()
        .map_err(|error| ProbeError::LaunchOrExit(error.to_string()))?;
    let stdout = read_head_bounded(&result.stdout, VERSION_OUTPUT_LIMIT);
    let stderr = read_head_bounded(&result.stderr, VERSION_OUTPUT_LIMIT);

    if !result.success() {
        let combined = if !stderr.trim().is_empty() {
            tail_string(&stderr, OUTPUT_TAIL_LIMIT)
        } else if !stdout.trim().is_empty() {
            tail_string(&stdout, OUTPUT_TAIL_LIMIT)
        } else {
            format!(
                "status={:?}, exitCode={:?}",
                result.status, result.exit_code
            )
        };
        if result.status == ProcessStatus::Timeout {
            return Err(ProbeError::Timeout(combined));
        }
        return Err(ProbeError::LaunchOrExit(combined));
    }

    let combined = select_probe_output(path, stdout, stderr);
    let first = first_non_empty_line(&combined);
    Ok((combined, first))
}

fn remedy_for_path_invalid(
    source: ToolDiscoverySource,
    env_var: &str,
    tool_label: &str,
    display_path: &str,
) -> LocalizedText {
    if source == ToolDiscoverySource::EnvironmentOverride {
        crate::product_message!(
            "backend.doctor.remedy_env_override_invalid",
            "env" => env_var,
            "tool" => tool_label,
            "path" => display_path
        )
    } else {
        crate::product_message!(
            "backend.doctor.remedy_path_invalid",
            "tool" => tool_label,
            "path" => display_path
        )
    }
}

fn remedy_for_path_not_found(
    source: ToolDiscoverySource,
    env_var: &str,
    tool_label: &str,
    display_path: &str,
) -> LocalizedText {
    if source == ToolDiscoverySource::EnvironmentOverride {
        crate::product_message!(
            "backend.doctor.remedy_env_override_not_found",
            "env" => env_var,
            "tool" => tool_label,
            "path" => display_path
        )
    } else {
        crate::product_message!(
            "backend.doctor.remedy_path_not_found",
            "tool" => tool_label,
            "path" => display_path
        )
    }
}

fn remedy_for_not_executable(
    source: ToolDiscoverySource,
    env_var: &str,
    tool_label: &str,
    display_path: &str,
) -> LocalizedText {
    if source == ToolDiscoverySource::EnvironmentOverride {
        crate::product_message!(
            "backend.doctor.remedy_env_override_not_executable",
            "env" => env_var,
            "tool" => tool_label,
            "path" => display_path
        )
    } else {
        crate::product_message!(
            "backend.doctor.remedy_path_not_executable",
            "tool" => tool_label,
            "path" => display_path
        )
    }
}

fn remedy_for_version_unparsed(
    source: ToolDiscoverySource,
    env_var: &str,
    tool_label: &str,
) -> LocalizedText {
    if source == ToolDiscoverySource::EnvironmentOverride {
        crate::product_message!(
            "backend.doctor.remedy_env_override_version_unparsed",
            "env" => env_var,
            "tool" => tool_label
        )
    } else {
        crate::product_message!(
            "backend.doctor.remedy_version_unparsed",
            "tool" => tool_label
        )
    }
}

fn remedy_for_version_old(
    source: ToolDiscoverySource,
    env_var: &str,
    tool_label: &str,
    version: &str,
    minimum: &str,
) -> LocalizedText {
    if source == ToolDiscoverySource::EnvironmentOverride {
        crate::product_message!(
            "backend.doctor.remedy_env_override_version_old",
            "env" => env_var,
            "tool" => tool_label,
            "version" => version,
            "minimum" => minimum
        )
    } else {
        crate::product_message!(
            "backend.doctor.remedy_version_old",
            "tool" => tool_label,
            "version" => version,
            "minimum" => minimum
        )
    }
}

fn evaluate_probe_outcome(
    entry: &ResolvedToolEntry,
    resolved_path: Option<String>,
    display_path: &str,
    probe: Result<(String, Option<String>), ProbeError>,
) -> ToolchainToolCheck {
    let kind = entry.kind;
    let tool_label = kind.display_name();
    let settings_field = kind.settings_field().to_owned();
    let env_var = kind.env_var().to_owned();
    let required = kind.required();

    match probe {
        Err(ProbeError::Timeout(error_detail)) => ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var,
            required,
            status: ToolchainToolStatus::Warning,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(crate::product_message!(
                "backend.doctor.remedy_probe_timeout",
                "tool" => tool_label
            )),
            detail: Some(error_detail),
        },
        Err(ProbeError::LaunchOrExit(error_detail)) => ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var: env_var.clone(),
            required,
            status: ToolchainToolStatus::Missing,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(remedy_for_not_executable(
                entry.source,
                &env_var,
                tool_label,
                display_path,
            )),
            detail: Some(error_detail),
        },
        Ok((output, raw_line)) => match parse_tool_version(kind, &output) {
            None => ToolchainToolCheck {
                id: kind,
                settings_field,
                env_var: env_var.clone(),
                required,
                status: ToolchainToolStatus::Warning,
                source: entry.source,
                resolved_path,
                version: None,
                raw_version_line: raw_line,
                remedy: Some(remedy_for_version_unparsed(
                    entry.source,
                    &env_var,
                    tool_label,
                )),
                detail: None,
            },
            Some(parsed) => {
                let (min_tuple, min_label) = minimum_version_for(kind, parsed.flavor);
                if parsed.semver < min_tuple {
                    ToolchainToolCheck {
                        id: kind,
                        settings_field,
                        env_var: env_var.clone(),
                        required,
                        status: ToolchainToolStatus::Warning,
                        source: entry.source,
                        resolved_path,
                        version: Some(parsed.display.clone()),
                        raw_version_line: raw_line,
                        remedy: Some(remedy_for_version_old(
                            entry.source,
                            &env_var,
                            tool_label,
                            &parsed.display,
                            min_label,
                        )),
                        detail: None,
                    }
                } else {
                    let status = match entry.source {
                        ToolDiscoverySource::CustomOverride
                        | ToolDiscoverySource::EnvironmentOverride => {
                            ToolchainToolStatus::CustomOverride
                        }
                        ToolDiscoverySource::AutoDiscovered | ToolDiscoverySource::NotFound => {
                            ToolchainToolStatus::Ok
                        }
                    };
                    ToolchainToolCheck {
                        id: kind,
                        settings_field,
                        env_var,
                        required,
                        status,
                        source: entry.source,
                        resolved_path,
                        version: Some(parsed.display),
                        raw_version_line: raw_line,
                        remedy: None,
                        detail: None,
                    }
                }
            }
        },
    }
}

fn evaluate_tool(
    entry: &ResolvedToolEntry,
    logs: Option<&Path>,
    owner: Option<&ProcessOwner>,
    supervisor_error: Option<&str>,
) -> ToolchainToolCheck {
    let kind = entry.kind;
    let tool_label = kind.display_name();
    let settings_field = kind.settings_field().to_owned();
    let env_var = kind.env_var().to_owned();
    let required = kind.required();
    let resolved_path = entry.path.as_deref().map(|p| {
        strip_windows_verbatim_prefix(p)
            .to_string_lossy()
            .into_owned()
    });

    // 1. Not found during discovery
    let Some(path) = entry.path.as_deref() else {
        let (status, remedy) = if required {
            (
                ToolchainToolStatus::Missing,
                crate::product_message!("backend.doctor.remedy_missing", "tool" => tool_label),
            )
        } else {
            (
                ToolchainToolStatus::Warning,
                crate::product_message!("backend.doctor.remedy_optional_ninja"),
            )
        };
        return ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var,
            required,
            status,
            source: entry.source,
            resolved_path: None,
            version: None,
            raw_version_line: None,
            remedy: Some(remedy),
            detail: None,
        };
    };

    let display_path = resolved_path.clone().unwrap_or_default();

    // 2. Explicit path format invalid (relative or contains `..`)
    if !entry.path_normalized {
        return ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var: env_var.clone(),
            required,
            status: ToolchainToolStatus::Missing,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(remedy_for_path_invalid(
                entry.source,
                &env_var,
                tool_label,
                &display_path,
            )),
            detail: Some(format!("Non-normalized or relative path: {display_path}")),
        };
    }

    // 3. Configured/env path does not exist on disk
    if !entry.file_exists {
        return ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var: env_var.clone(),
            required,
            status: ToolchainToolStatus::Missing,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(remedy_for_path_not_found(
                entry.source,
                &env_var,
                tool_label,
                &display_path,
            )),
            detail: Some(format!("File not found: {display_path}")),
        };
    }

    // 4. File exists but lacks execute permission (Unix)
    if !is_executable_file(path) {
        return ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var: env_var.clone(),
            required,
            status: ToolchainToolStatus::Missing,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(remedy_for_not_executable(
                entry.source,
                &env_var,
                tool_label,
                &display_path,
            )),
            detail: Some(format!("File is not executable: {display_path}")),
        };
    }

    // 5. Managed `--version` probe via ProcessOwner
    let (Some(logs_dir), Some(proc_owner)) = (logs, owner) else {
        return ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var,
            required,
            status: ToolchainToolStatus::Warning,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(crate::product_message!(
                "backend.doctor.remedy_probe_not_run",
                "tool" => tool_label
            )),
            detail: Some(
                supervisor_error
                    .unwrap_or("Managed process supervisor unavailable to probe version")
                    .to_owned(),
            ),
        };
    };

    let probe = probe_version(path, logs_dir, proc_owner);
    evaluate_probe_outcome(entry, resolved_path, &display_path, probe)
}

fn run_toolchain_doctor_with_discovered(
    target: BuildTarget,
    discovered: &DiscoveredToolchain,
    using_draft_overrides: bool,
    supervisor: DoctorSupervisor<'_>,
) -> ToolchainDoctorReport {
    let started = Instant::now();
    let mut owned_fallback = None;
    let mut supervisor_error: Option<String> = None;
    let active_owner = match supervisor {
        DoctorSupervisor::Ready(owner) => Some(owner),
        DoctorSupervisor::Failed(error) => {
            supervisor_error = Some(error.to_owned());
            None
        }
        DoctorSupervisor::Auto => match create_doctor_process_owner(discovered) {
            Ok(owner) => {
                owned_fallback = Some(owner);
                owned_fallback.as_ref()
            }
            Err(error) => {
                supervisor_error = Some(format_supervisor_startup_error(discovered, &error));
                None
            }
        },
    };
    let temp_logs = match TempDirGuard::create("autra-doctor-probe") {
        Ok(guard) => Some(guard),
        Err(error) => {
            if supervisor_error.is_none() {
                supervisor_error = Some(format!("Failed to create probe log directory: {error}"));
            }
            None
        }
    };

    let tools: Vec<ToolchainToolCheck> = discovered
        .entries()
        .into_iter()
        .map(|entry| {
            evaluate_tool(
                entry,
                temp_logs.as_ref().map(TempDirGuard::path),
                active_owner,
                supervisor_error.as_deref(),
            )
        })
        .collect();

    // Ensure any local ProcessOwner shuts down before cleaning up temp logs.
    drop(owned_fallback);
    drop(temp_logs);

    let overall_status = if tools
        .iter()
        .any(|tool| tool.status == ToolchainToolStatus::Missing)
    {
        ToolchainOverallStatus::Blocked
    } else if tools
        .iter()
        .any(|tool| tool.status == ToolchainToolStatus::Warning)
    {
        ToolchainOverallStatus::Warning
    } else {
        ToolchainOverallStatus::Ready
    };

    ToolchainDoctorReport {
        overall_status,
        checked_at_ms: now_unix_ms(),
        duration_ms: elapsed_ms(started),
        target,
        native_target_supported: target.is_native(),
        tools,
        using_draft_overrides,
    }
}

/// Inspect the local native toolchain with an explicit pre-created supervisor state.
pub fn run_toolchain_doctor_with_supervisor(
    target: BuildTarget,
    discovered: &DiscoveredToolchain,
    using_draft_overrides: bool,
    supervisor: DoctorSupervisor<'_>,
) -> ToolchainDoctorReport {
    run_toolchain_doctor_with_discovered(target, discovered, using_draft_overrides, supervisor)
}

/// Inspect the local native toolchain using the single shared discovery chain.
pub fn run_toolchain_doctor(
    target: BuildTarget,
    configured: Option<&ToolPathOverrides>,
    using_draft_overrides: bool,
    external_owner: Option<&ProcessOwner>,
) -> ToolchainDoctorReport {
    let discovered = discover_toolchain(configured);
    let supervisor = match external_owner {
        Some(owner) => DoctorSupervisor::Ready(owner),
        None => DoctorSupervisor::Auto,
    };
    run_toolchain_doctor_with_discovered(target, &discovered, using_draft_overrides, supervisor)
}

fn run_smoke_step(
    argv: Vec<OsString>,
    cwd: &Path,
    env: Vec<(OsString, OsString)>,
    logs: &Path,
    deadline_ns: u64,
    owner: &ProcessOwner,
) -> Result<(String, String), (ProcessStatus, String, String)> {
    let spec = ProcessSpec {
        argv,
        cwd: cwd.to_path_buf(),
        env,
        deadline_ns,
        log_directory: logs.to_path_buf(),
        stdin_stream: false,
        completion: CompletionPolicy::CloseTreeOnExit,
    };
    if let Ok(now) = monotonic_ns()
        && deadline_ns <= now
    {
        return Err((
            ProcessStatus::Timeout,
            String::new(),
            "deadline expired".into(),
        ));
    }
    let mut process = match owner.spawn(spec, None) {
        Ok(proc) => proc,
        Err(error) => {
            let expired = matches!(
                &error,
                LocalizedText::Message(msg) if msg.key == "backend.execution.expired_before_launch"
            ) || monotonic_ns().is_ok_and(|now| deadline_ns <= now);
            let status = if expired {
                ProcessStatus::Timeout
            } else {
                ProcessStatus::Exited
            };
            return Err((status, String::new(), error.to_string()));
        }
    };
    let result = match process.wait() {
        Ok(res) => res,
        Err(error) => return Err((ProcessStatus::Exited, String::new(), error.to_string())),
    };
    let stdout = read_tail(&result.stdout);
    let stderr = read_tail(&result.stderr);
    if result.success() {
        Ok((stdout, stderr))
    } else {
        let stderr_detail = if stderr.is_empty() {
            format!(
                "status={:?}, exitCode={:?}",
                result.status, result.exit_code
            )
        } else {
            stderr
        };
        Err((result.status, stdout, stderr_detail))
    }
}

fn smoke_binary_name() -> &'static str {
    if cfg!(windows) {
        "toolchain_smoke.exe"
    } else {
        "toolchain_smoke"
    }
}

fn compiler_disallows_msvc(compiler_path: &Path) -> bool {
    let stem = compiler_executable_stem(compiler_path);
    if stem.contains("clang-cl") {
        return false;
    }
    stem.contains("gcc") || stem.contains("clang") || stem == "cc"
}

fn smoke_cmake_configure_argv(
    cmake_path: &Path,
    src_dir: &Path,
    build_dir: &Path,
    ninja_path: Option<&Path>,
    compiler_path: &Path,
    is_windows: bool,
    mingw_make: Option<&Path>,
) -> Vec<OsString> {
    let disallow_msvc = compiler_disallows_msvc(compiler_path);
    let require_msvc = is_msvc_cl_compiler(compiler_path);
    let mut argv = cmake_configure_argv_with_mingw_fallback(
        cmake_path,
        src_dir,
        build_dir,
        ninja_path,
        compiler_path,
        is_windows,
        if disallow_msvc { mingw_make } else { None },
    );
    if disallow_msvc {
        argv.push("-DAUTRA_DISALLOW_MSVC=ON".into());
    } else if require_msvc {
        argv.push("-DAUTRA_REQUIRE_MSVC=ON".into());
    }
    argv
}

fn smoke_success_summary(duration_ms: u64, cleaned: bool, temp_dir: &Path) -> LocalizedText {
    if cleaned {
        crate::product_message!(
            "backend.doctor.smoke_passed",
            "durationMs" => duration_ms
        )
    } else {
        crate::product_message!(
            "backend.doctor.smoke_passed_cleanup_pending",
            "durationMs" => duration_ms,
            "path" => temp_dir.display().to_string()
        )
    }
}

fn run_toolchain_smoke_with_discovered(
    discovered: &DiscoveredToolchain,
    supervisor: DoctorSupervisor<'_>,
    started: Instant,
    timeout: Duration,
) -> (ToolchainSmokeReport, Option<PathBuf>) {
    let timeout_sec = timeout.as_secs().max(1);

    let compiler_display = discovered.compiler.path.as_deref().map(|p| {
        strip_windows_verbatim_prefix(p)
            .to_string_lossy()
            .into_owned()
    });
    let cmake_display = discovered.cmake.path.as_deref().map(|p| {
        strip_windows_verbatim_prefix(p)
            .to_string_lossy()
            .into_owned()
    });
    let ninja_display = discovered.ninja.path.as_deref().map(|p| {
        strip_windows_verbatim_prefix(p)
            .to_string_lossy()
            .into_owned()
    });

    let fail_report = |stage: ToolchainSmokeStage,
                       summary: LocalizedText,
                       stdout_tail: String,
                       stderr_tail: String| ToolchainSmokeReport {
        passed: false,
        stage,
        duration_ms: elapsed_ms(started),
        compiler_path: compiler_display.clone(),
        cmake_path: cmake_display.clone(),
        ninja_path: ninja_display.clone(),
        summary,
        stdout_tail,
        stderr_tail,
    };

    // 1. Preflight compiler, cmake, and explicit ninja availability
    let Some(compiler_path) = discovered.compiler.path.as_deref() else {
        return (
            fail_report(
                ToolchainSmokeStage::Preflight,
                crate::product_message!("backend.doctor.smoke_compiler_unavailable"),
                String::new(),
                "C compiler not found on PATH or settings".into(),
            ),
            None,
        );
    };
    if !discovered.compiler.file_exists || !is_executable_file(compiler_path) {
        return (
            fail_report(
                ToolchainSmokeStage::Preflight,
                crate::product_message!("backend.doctor.smoke_compiler_unavailable"),
                String::new(),
                format!(
                    "Compiler path does not exist or is not executable: {}",
                    compiler_path.display()
                ),
            ),
            None,
        );
    }

    let Some(cmake_path) = discovered.cmake.path.as_deref() else {
        return (
            fail_report(
                ToolchainSmokeStage::Preflight,
                crate::product_message!("backend.doctor.smoke_cmake_unavailable"),
                String::new(),
                "CMake not found on PATH or settings".into(),
            ),
            None,
        );
    };
    if !discovered.cmake.file_exists || !is_executable_file(cmake_path) {
        return (
            fail_report(
                ToolchainSmokeStage::Preflight,
                crate::product_message!("backend.doctor.smoke_cmake_unavailable"),
                String::new(),
                format!(
                    "CMake path does not exist or is not executable: {}",
                    cmake_path.display()
                ),
            ),
            None,
        );
    }

    let explicit_ninja = matches!(
        discovered.ninja.source,
        ToolDiscoverySource::CustomOverride | ToolDiscoverySource::EnvironmentOverride
    );
    let ninja_path = if discovered.ninja.file_exists
        && discovered
            .ninja
            .path
            .as_deref()
            .is_some_and(is_executable_file)
    {
        discovered.ninja.path.as_deref()
    } else if explicit_ninja {
        let broken_ninja = discovered
            .ninja
            .path
            .as_deref()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| "ninja".into());
        return (
            fail_report(
                ToolchainSmokeStage::Preflight,
                crate::product_message!("backend.doctor.smoke_ninja_unavailable"),
                String::new(),
                format!(
                    "Configured Ninja path does not exist or is not executable: {broken_ninja}"
                ),
            ),
            None,
        );
    } else {
        None
    };

    // Establish the single end-to-end deadline budget covering supervisor startup and all stages.
    let remaining_initial = timeout.saturating_sub(started.elapsed());
    if remaining_initial.is_zero() {
        return (
            fail_report(
                ToolchainSmokeStage::Preflight,
                crate::product_message!("backend.doctor.smoke_timeout", "timeoutSec" => timeout_sec),
                String::new(),
                "Smoke test deadline expired before supervisor startup".into(),
            ),
            None,
        );
    }
    let remaining_ns = u64::try_from(remaining_initial.as_nanos()).unwrap_or(u64::MAX);
    let deadline_ns = match monotonic_ns() {
        Ok(now) => now.saturating_add(remaining_ns),
        Err(error) => {
            return (
                fail_report(
                    ToolchainSmokeStage::Preflight,
                    crate::product_message!("backend.doctor.smoke_configure_failed"),
                    String::new(),
                    error.to_string(),
                ),
                None,
            );
        }
    };

    let mut owned_fallback = None;
    let owner = match supervisor {
        DoctorSupervisor::Ready(owner) => owner,
        DoctorSupervisor::Failed(detail) => {
            return (
                fail_report(
                    ToolchainSmokeStage::Preflight,
                    crate::product_message!("backend.doctor.smoke_configure_failed"),
                    String::new(),
                    detail.to_owned(),
                ),
                None,
            );
        }
        DoctorSupervisor::Auto => match create_doctor_process_owner(discovered) {
            Ok(created) => {
                owned_fallback = Some(created);
                owned_fallback.as_ref().expect("just set")
            }
            Err(error) => {
                return (
                    fail_report(
                        ToolchainSmokeStage::Preflight,
                        crate::product_message!("backend.doctor.smoke_configure_failed"),
                        String::new(),
                        format_supervisor_startup_error(discovered, &error),
                    ),
                    None,
                );
            }
        },
    };

    if monotonic_ns().is_ok_and(|now| deadline_ns <= now) {
        drop(owned_fallback);
        return (
            fail_report(
                ToolchainSmokeStage::Preflight,
                crate::product_message!("backend.doctor.smoke_timeout", "timeoutSec" => timeout_sec),
                String::new(),
                "Smoke test deadline expired during supervisor startup".into(),
            ),
            None,
        );
    }

    let temp_root = match TempDirGuard::create("autra-toolchain-smoke") {
        Ok(guard) => guard,
        Err(error) => {
            drop(owned_fallback);
            return (
                fail_report(
                    ToolchainSmokeStage::Preflight,
                    crate::product_message!("backend.doctor.smoke_configure_failed"),
                    String::new(),
                    error,
                ),
                None,
            );
        }
    };
    let temp_path_record = temp_root.path().to_path_buf();

    let src_dir = temp_root.path().join("src");
    let build_dir = temp_root.path().join("build");
    let logs_dir = temp_root.path().join("logs");

    for dir in [&src_dir, &build_dir, &logs_dir] {
        if let Err(error) = fs::create_dir_all(dir) {
            drop(owned_fallback);
            drop(temp_root);
            return (
                fail_report(
                    ToolchainSmokeStage::Preflight,
                    crate::product_message!("backend.doctor.smoke_configure_failed"),
                    String::new(),
                    error.to_string(),
                ),
                Some(temp_path_record),
            );
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(error) = fs::set_permissions(&logs_dir, fs::Permissions::from_mode(0o700)) {
            drop(owned_fallback);
            drop(temp_root);
            return (
                fail_report(
                    ToolchainSmokeStage::Preflight,
                    crate::product_message!("backend.doctor.smoke_configure_failed"),
                    String::new(),
                    error.to_string(),
                ),
                Some(temp_path_record),
            );
        }
    }
    if let Err(error) = fs::write(src_dir.join("smoke.c"), SMOKE_C_SOURCE)
        .and_then(|_| fs::write(src_dir.join("CMakeLists.txt"), SMOKE_CMAKELISTS))
    {
        drop(owned_fallback);
        drop(temp_root);
        return (
            fail_report(
                ToolchainSmokeStage::Preflight,
                crate::product_message!("backend.doctor.smoke_configure_failed"),
                String::new(),
                error.to_string(),
            ),
            Some(temp_path_record),
        );
    }

    // 2. CMake configure (reusing the exact same argv builder & `\\?\` stripping as ECU builds)
    let mingw_make =
        if cfg!(windows) && ninja_path.is_none() && compiler_disallows_msvc(compiler_path) {
            find_sibling_mingw_make(compiler_path)
        } else {
            None
        };
    let cmake_env = cmake_process_env(compiler_path);
    let configure_argv = smoke_cmake_configure_argv(
        cmake_path,
        &src_dir,
        &build_dir,
        ninja_path,
        compiler_path,
        cfg!(windows),
        mingw_make.as_deref(),
    );
    if let Err((status, stdout, stderr)) = run_smoke_step(
        configure_argv,
        &src_dir,
        cmake_env.clone(),
        &logs_dir,
        deadline_ns,
        owner,
    ) {
        drop(owned_fallback);
        drop(temp_root);
        let summary = if status == ProcessStatus::Timeout {
            crate::product_message!("backend.doctor.smoke_timeout", "timeoutSec" => timeout_sec)
        } else {
            crate::product_message!("backend.doctor.smoke_configure_failed")
        };
        return (
            fail_report(ToolchainSmokeStage::Configure, summary, stdout, stderr),
            Some(temp_path_record),
        );
    }

    // 3. CMake build
    let build_config = is_multi_config_build_dir(&build_dir).then_some(MULTI_CONFIG_BUILD_CONFIG);
    let build_argv = cmake_build_argv(cmake_path, &build_dir, &["toolchain_smoke"], build_config);
    if let Err((status, stdout, stderr)) = run_smoke_step(
        build_argv,
        &src_dir,
        cmake_env,
        &logs_dir,
        deadline_ns,
        owner,
    ) {
        drop(owned_fallback);
        drop(temp_root);
        let summary = if status == ProcessStatus::Timeout {
            crate::product_message!("backend.doctor.smoke_timeout", "timeoutSec" => timeout_sec)
        } else {
            crate::product_message!("backend.doctor.smoke_build_failed")
        };
        return (
            fail_report(ToolchainSmokeStage::Build, summary, stdout, stderr),
            Some(temp_path_record),
        );
    }

    // 4. Execute compiled binary and verify output marker
    let binary = match resolve_built_binary_path(&build_dir, smoke_binary_name(), build_config) {
        Some(path) => strip_windows_verbatim_prefix(&path),
        None => {
            let expected = build_dir.join(smoke_binary_name());
            drop(owned_fallback);
            drop(temp_root);
            return (
                fail_report(
                    ToolchainSmokeStage::Execute,
                    crate::product_message!("backend.doctor.smoke_execute_failed"),
                    String::new(),
                    format!("Compiled smoke binary missing at {}", expected.display()),
                ),
                Some(temp_path_record),
            );
        }
    };

    let exec_result = run_smoke_step(
        vec![binary.into_os_string()],
        &build_dir,
        Vec::new(),
        &logs_dir,
        deadline_ns,
        owner,
    );

    // Always tear down local ProcessOwner before cleaning the temp directory so Windows file handles close cleanly.
    drop(owned_fallback);
    let cleaned = temp_root.cleanup();

    match exec_result {
        Err((status, stdout, stderr)) => {
            let summary = if status == ProcessStatus::Timeout {
                crate::product_message!("backend.doctor.smoke_timeout", "timeoutSec" => timeout_sec)
            } else {
                crate::product_message!("backend.doctor.smoke_execute_failed")
            };
            (
                fail_report(ToolchainSmokeStage::Execute, summary, stdout, stderr),
                Some(temp_path_record),
            )
        }
        Ok((stdout, stderr)) => {
            if compiler_disallows_msvc(compiler_path) && stdout.contains(SMOKE_MSVC_MARKER) {
                return (
                    fail_report(
                        ToolchainSmokeStage::Execute,
                        crate::product_message!("backend.doctor.smoke_configure_failed"),
                        stdout,
                        format!(
                            "Compiled binary was built with MSVC instead of configured compiler {}",
                            compiler_path.display()
                        ),
                    ),
                    Some(temp_path_record),
                );
            }
            if is_msvc_cl_compiler(compiler_path) && !stdout.contains(SMOKE_MSVC_MARKER) {
                return (
                    fail_report(
                        ToolchainSmokeStage::Execute,
                        crate::product_message!("backend.doctor.smoke_configure_failed"),
                        stdout,
                        format!(
                            "Compiled binary was not built with MSVC for configured compiler {}",
                            compiler_path.display()
                        ),
                    ),
                    Some(temp_path_record),
                );
            }
            if !stdout.contains(SMOKE_MARKER) {
                return (
                    fail_report(
                        ToolchainSmokeStage::Execute,
                        crate::product_message!("backend.doctor.smoke_execute_failed"),
                        stdout,
                        if stderr.is_empty() {
                            format!("Expected marker '{SMOKE_MARKER}' in stdout")
                        } else {
                            stderr
                        },
                    ),
                    Some(temp_path_record),
                );
            }
            let duration_ms = elapsed_ms(started);
            let summary = smoke_success_summary(duration_ms, cleaned, &temp_path_record);
            (
                ToolchainSmokeReport {
                    passed: true,
                    stage: ToolchainSmokeStage::Passed,
                    duration_ms,
                    compiler_path: compiler_display,
                    cmake_path: cmake_display,
                    ninja_path: ninja_display,
                    summary,
                    stdout_tail: stdout,
                    stderr_tail: stderr,
                },
                Some(temp_path_record),
            )
        }
    }
}

fn default_smoke_timeout(discovered: &DiscoveredToolchain) -> Duration {
    if discovered
        .compiler
        .path
        .as_deref()
        .is_some_and(is_msvc_cl_compiler)
    {
        DEFAULT_MSVC_SMOKE_TIMEOUT
    } else {
        DEFAULT_SMOKE_TIMEOUT
    }
}

/// Run the minimal C99 compile-and-execute smoke test with an explicit pre-created supervisor
/// and request start timestamp so the end-to-end timeout covers supervisor startup as well.
pub fn run_toolchain_smoke_with_supervisor(
    discovered: &DiscoveredToolchain,
    supervisor: DoctorSupervisor<'_>,
    started: Instant,
) -> ToolchainSmokeReport {
    run_toolchain_smoke_with_discovered(
        discovered,
        supervisor,
        started,
        default_smoke_timeout(discovered),
    )
    .0
}

#[cfg(all(test, feature = "native-tests"))]
fn run_toolchain_smoke_with_timeout(
    configured: Option<&ToolPathOverrides>,
    external_owner: Option<&ProcessOwner>,
    timeout: Duration,
) -> (ToolchainSmokeReport, Option<PathBuf>) {
    let started = Instant::now();
    let discovered = discover_toolchain(configured);
    let supervisor = match external_owner {
        Some(owner) => DoctorSupervisor::Ready(owner),
        None => DoctorSupervisor::Auto,
    };
    run_toolchain_smoke_with_discovered(&discovered, supervisor, started, timeout)
}

/// Run the minimal C99 compile-and-execute smoke test in an isolated temporary directory
/// and clean up the directory before returning.
pub fn run_toolchain_smoke(
    configured: Option<&ToolPathOverrides>,
    external_owner: Option<&ProcessOwner>,
) -> ToolchainSmokeReport {
    let started = Instant::now();
    let discovered = discover_toolchain(configured);
    let supervisor = match external_owner {
        Some(owner) => DoctorSupervisor::Ready(owner),
        None => DoctorSupervisor::Auto,
    };
    run_toolchain_smoke_with_discovered(
        &discovered,
        supervisor,
        started,
        default_smoke_timeout(&discovered),
    )
    .0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic_entry(
        kind: ExecutionToolKind,
        path: Option<PathBuf>,
        source: ToolDiscoverySource,
        file_exists: bool,
        path_normalized: bool,
    ) -> ResolvedToolEntry {
        ResolvedToolEntry {
            kind,
            path,
            source,
            file_exists,
            path_normalized,
        }
    }

    #[test]
    fn version_parser_handles_valid_tools_and_rejects_mismatched_identities() {
        let gcc = parse_tool_version(
            ExecutionToolKind::Compiler,
            "gcc (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0\nCopyright (C) 2023 Free Software Foundation",
        )
        .unwrap();
        assert_eq!(gcc.display, "GCC 13.3.0");
        assert_eq!(gcc.semver, (13, 3));

        let msys_gcc = parse_tool_version(
            ExecutionToolKind::Compiler,
            "gcc.exe (Rev2, Built by MSYS2 project) 14.2.0",
        )
        .unwrap();
        assert_eq!(msys_gcc.display, "GCC 14.2.0");
        assert_eq!(msys_gcc.semver, (14, 2));

        let clang = parse_tool_version(
            ExecutionToolKind::Compiler,
            "Ubuntu clang version 18.1.3 (1ubuntu1)\nTarget: x86_64-pc-linux-gnu",
        )
        .unwrap();
        assert_eq!(clang.display, "Clang 18.1.3");
        assert_eq!(clang.semver, (18, 1));

        let cmake = parse_tool_version(
            ExecutionToolKind::Cmake,
            "cmake version 3.31.6\nCMake suite maintained and supported by Kitware",
        )
        .unwrap();
        assert_eq!(cmake.display, "3.31.6");
        assert_eq!(cmake.semver, (3, 31));

        let ninja =
            parse_tool_version(ExecutionToolKind::Ninja, "1.12.1.git.kitware.jobserver-1").unwrap();
        assert_eq!(ninja.display, "1.12.1");
        assert_eq!(ninja.semver, (1, 12));

        let gnu_objdump = parse_tool_version(
            ExecutionToolKind::Objdump,
            "GNU objdump (GNU Binutils for Ubuntu) 2.42",
        )
        .unwrap();
        assert_eq!(gnu_objdump.display, "GNU 2.42");
        assert_eq!(gnu_objdump.semver, (2, 42));

        let llvm_objdump = parse_tool_version(
            ExecutionToolKind::Objdump,
            "LLVM (http://llvm.org/):\n  LLVM version 18.1.3",
        )
        .unwrap();
        assert_eq!(llvm_objdump.display, "LLVM 18.1.3");
        assert_eq!(llvm_objdump.semver, (18, 1));

        let git =
            parse_tool_version(ExecutionToolKind::Git, "git version 2.47.1.windows.1").unwrap();
        assert_eq!(git.display, "2.47.1");
        assert_eq!(git.semver, (2, 47));

        let python = parse_tool_version(ExecutionToolKind::Python, "Python 3.12.3").unwrap();
        assert_eq!(python.display, "3.12.3");
        assert_eq!(python.semver, (3, 12));

        // Cross-tool spoofing must be rejected instead of silently parsed as a valid version.
        assert!(parse_tool_version(ExecutionToolKind::Ninja, "git version 2.47.1").is_none());
        assert!(parse_tool_version(ExecutionToolKind::Ninja, "1.12.1\nextra line").is_none());
        assert!(parse_tool_version(ExecutionToolKind::Cmake, "git version 2.47.1").is_none());
        assert!(parse_tool_version(ExecutionToolKind::Compiler, "cmake version 3.31.6").is_none());
        assert!(
            parse_tool_version(
                ExecutionToolKind::Compiler,
                "GNU objdump (GNU Binutils) 2.42"
            )
            .is_none()
        );
        assert!(
            parse_tool_version(ExecutionToolKind::Objdump, "gcc (Ubuntu 13.3.0) 13.3.0").is_none()
        );
        assert!(parse_tool_version(ExecutionToolKind::Git, "Python 3.12.3").is_none());
        assert!(parse_tool_version(ExecutionToolKind::Python, "git version 2.47.1").is_none());
        assert!(parse_tool_version(ExecutionToolKind::Cmake, "no version here").is_none());
    }

    #[test]
    fn bounded_log_readers_truncate_large_files_safely_at_utf8_boundaries() {
        let temp = TempDirGuard::create("autra-doctor-bounded").unwrap();
        let log = temp.path().join("big.log");
        let mut payload = "prefix-".repeat(2000);
        payload.push_str("中文尾部标记-END");
        fs::write(&log, &payload).unwrap();

        let tail = read_tail_bounded(&log, 64);
        assert!(tail.len() <= 64);
        assert!(tail.ends_with("中文尾部标记-END"));
        assert!(!tail.contains('\u{FFFD}'));

        let head = read_head_bounded(&log, 32);
        assert_eq!(head.len(), 32);
        assert!(head.starts_with("prefix-"));
    }

    #[test]
    fn supervisor_startup_failure_preserves_python_path_and_marks_probe_not_run() {
        let temp = TempDirGuard::create("autra-doctor-supfail").unwrap();
        let fake_tool = temp.path().join("fake-gcc");
        fs::write(&fake_tool, b"stub").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&fake_tool, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let discovered = DiscoveredToolchain {
            compiler: synthetic_entry(
                ExecutionToolKind::Compiler,
                Some(fake_tool.clone()),
                ToolDiscoverySource::AutoDiscovered,
                true,
                true,
            ),
            cmake: synthetic_entry(
                ExecutionToolKind::Cmake,
                Some(fake_tool.clone()),
                ToolDiscoverySource::AutoDiscovered,
                true,
                true,
            ),
            ninja: synthetic_entry(
                ExecutionToolKind::Ninja,
                None,
                ToolDiscoverySource::NotFound,
                false,
                false,
            ),
            objdump: synthetic_entry(
                ExecutionToolKind::Objdump,
                Some(fake_tool.clone()),
                ToolDiscoverySource::AutoDiscovered,
                true,
                true,
            ),
            git: synthetic_entry(
                ExecutionToolKind::Git,
                Some(fake_tool.clone()),
                ToolDiscoverySource::AutoDiscovered,
                true,
                true,
            ),
            python: synthetic_entry(
                ExecutionToolKind::Python,
                Some(fake_tool.clone()),
                ToolDiscoverySource::CustomOverride,
                true,
                true,
            ),
        };

        let startup_detail = format_supervisor_startup_error(
            &discovered,
            &LocalizedText::from("spawn denied by sandbox"),
        );
        assert!(startup_detail.contains(&fake_tool.to_string_lossy().to_string()));
        assert!(startup_detail.contains("spawn denied by sandbox"));

        let report = run_toolchain_doctor_with_supervisor(
            BuildTarget::LinuxX64ControlledV1,
            &discovered,
            false,
            DoctorSupervisor::Failed(&startup_detail),
        );
        assert_eq!(report.overall_status, ToolchainOverallStatus::Warning);
        let cc = report
            .tools
            .iter()
            .find(|tool| tool.id == ExecutionToolKind::Compiler)
            .unwrap();
        assert_eq!(cc.status, ToolchainToolStatus::Warning);
        let remedy_wire = serde_json::to_value(cc.remedy.as_ref().unwrap()).unwrap();
        assert_eq!(remedy_wire["key"], "backend.doctor.remedy_probe_not_run");
        assert!(
            cc.detail
                .as_deref()
                .unwrap()
                .contains("spawn denied by sandbox")
        );
    }

    #[test]
    fn probe_timeout_and_env_override_remedies_are_distinguished_from_settings_errors() {
        let env_entry = synthetic_entry(
            ExecutionToolKind::Compiler,
            Some(PathBuf::from("/missing/env-gcc")),
            ToolDiscoverySource::EnvironmentOverride,
            false,
            true,
        );
        let missing_check = evaluate_tool(&env_entry, None, None, None);
        assert_eq!(missing_check.status, ToolchainToolStatus::Missing);
        let missing_wire = serde_json::to_value(missing_check.remedy.as_ref().unwrap()).unwrap();
        assert_eq!(
            missing_wire["key"],
            "backend.doctor.remedy_env_override_not_found"
        );
        assert_eq!(missing_wire["params"]["env"], "AUTOSAR_CC");

        let timeout_check = evaluate_probe_outcome(
            &env_entry,
            Some("/usr/bin/gcc".into()),
            "/usr/bin/gcc",
            Err(ProbeError::Timeout("status=Timeout".into())),
        );
        assert_eq!(timeout_check.status, ToolchainToolStatus::Warning);
        let timeout_wire = serde_json::to_value(timeout_check.remedy.as_ref().unwrap()).unwrap();
        assert_eq!(timeout_wire["key"], "backend.doctor.remedy_probe_timeout");

        let launch_check = evaluate_probe_outcome(
            &env_entry,
            Some("/usr/bin/gcc".into()),
            "/usr/bin/gcc",
            Err(ProbeError::LaunchOrExit("permission denied".into())),
        );
        assert_eq!(launch_check.status, ToolchainToolStatus::Missing);
        let launch_wire = serde_json::to_value(launch_check.remedy.as_ref().unwrap()).unwrap();
        assert_eq!(
            launch_wire["key"],
            "backend.doctor.remedy_env_override_not_executable"
        );
    }

    #[test]
    fn explicit_broken_ninja_fails_smoke_preflight_instead_of_falling_back_to_make() {
        let temp = TempDirGuard::create("autra-doctor-broken-ninja").unwrap();
        let fake_exec = temp.path().join("tool");
        fs::write(&fake_exec, b"stub").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&fake_exec, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let missing_ninja = temp.path().join("missing-ninja");

        let discovered = DiscoveredToolchain {
            compiler: synthetic_entry(
                ExecutionToolKind::Compiler,
                Some(fake_exec.clone()),
                ToolDiscoverySource::AutoDiscovered,
                true,
                true,
            ),
            cmake: synthetic_entry(
                ExecutionToolKind::Cmake,
                Some(fake_exec.clone()),
                ToolDiscoverySource::AutoDiscovered,
                true,
                true,
            ),
            ninja: synthetic_entry(
                ExecutionToolKind::Ninja,
                Some(missing_ninja.clone()),
                ToolDiscoverySource::CustomOverride,
                false,
                true,
            ),
            objdump: synthetic_entry(
                ExecutionToolKind::Objdump,
                Some(fake_exec.clone()),
                ToolDiscoverySource::AutoDiscovered,
                true,
                true,
            ),
            git: synthetic_entry(
                ExecutionToolKind::Git,
                Some(fake_exec.clone()),
                ToolDiscoverySource::AutoDiscovered,
                true,
                true,
            ),
            python: synthetic_entry(
                ExecutionToolKind::Python,
                Some(fake_exec),
                ToolDiscoverySource::AutoDiscovered,
                true,
                true,
            ),
        };

        let report = run_toolchain_smoke_with_supervisor(
            &discovered,
            DoctorSupervisor::Failed("should not reach supervisor"),
            Instant::now(),
        );
        assert!(!report.passed);
        assert_eq!(report.stage, ToolchainSmokeStage::Preflight);
        let summary_wire = serde_json::to_value(&report.summary).unwrap();
        assert_eq!(
            summary_wire["key"],
            "backend.doctor.smoke_ninja_unavailable"
        );
        assert!(
            report
                .stderr_tail
                .contains(&missing_ninja.to_string_lossy().to_string())
        );
    }

    #[test]
    fn windows_gcc_smoke_configure_guards_against_silent_msvc_fallback_and_uses_mingw_make() {
        let cmake = Path::new(r"C:\Program Files\CMake\bin\cmake.exe");
        let src = Path::new(r"C:\temp\src");
        let build = Path::new(r"C:\temp\build");
        let gcc = Path::new(r"C:\msys64\mingw64\bin\gcc.exe");
        let mingw_make = Path::new(r"C:\msys64\mingw64\bin\mingw32-make.exe");

        let with_make: Vec<String> =
            smoke_cmake_configure_argv(cmake, src, build, None, gcc, true, Some(mingw_make))
                .into_iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect();
        assert!(with_make.contains(&"MinGW Makefiles".to_string()));
        assert!(with_make.contains(&format!("-DCMAKE_MAKE_PROGRAM={}", mingw_make.display())));
        assert!(with_make.contains(&"-DAUTRA_DISALLOW_MSVC=ON".to_string()));

        let without_make: Vec<String> =
            smoke_cmake_configure_argv(cmake, src, build, None, gcc, true, None)
                .into_iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect();
        assert!(!without_make.contains(&"MinGW Makefiles".to_string()));
        assert!(without_make.contains(&"-DAUTRA_DISALLOW_MSVC=ON".to_string()));

        // Honest cleanup summary distinguishes cleaned vs retained temp dir.
        let cleaned = serde_json::to_value(smoke_success_summary(120, true, src)).unwrap();
        assert_eq!(cleaned["key"], "backend.doctor.smoke_passed");
        let retained = serde_json::to_value(smoke_success_summary(120, false, src)).unwrap();
        assert_eq!(
            retained["key"],
            "backend.doctor.smoke_passed_cleanup_pending"
        );
        assert_eq!(retained["params"]["path"], src.display().to_string());
    }

    #[test]
    fn msvc_compiler_version_probe_parse_and_smoke_configure() {
        let msvc_en = parse_tool_version(
            ExecutionToolKind::Compiler,
            "Microsoft (R) C/C++ Optimizing Compiler Version 19.42.34435 for x64\nCopyright (C) Microsoft Corporation.  All rights reserved.",
        )
        .unwrap();
        assert_eq!(msvc_en.display, "MSVC 19.42.34435");
        assert_eq!(msvc_en.semver, (19, 42));
        assert_eq!(msvc_en.flavor, Some("MSVC"));

        let msvc_four_part = parse_tool_version(
            ExecutionToolKind::Compiler,
            "Microsoft (R) C/C++ Optimizing Compiler Version 19.44.35207.1 for x64",
        )
        .unwrap();
        assert_eq!(msvc_four_part.display, "MSVC 19.44.35207");
        assert_eq!(msvc_four_part.semver, (19, 44));

        let msvc_zh = parse_tool_version(
            ExecutionToolKind::Compiler,
            "用于 x64 的 Microsoft (R) C/C++ 优化编译器 19.42.34435 版\n版权所有(C) Microsoft Corporation。保留所有权利。",
        )
        .unwrap();
        assert_eq!(msvc_zh.display, "MSVC 19.42.34435");
        assert_eq!(msvc_zh.semver, (19, 42));

        let msvc_de = parse_tool_version(
            ExecutionToolKind::Compiler,
            "Microsoft (R) C/C++-Optimierungscompiler Version 19.38.33135 für x64",
        )
        .unwrap();
        assert_eq!(msvc_de.display, "MSVC 19.38.33135");
        assert_eq!(msvc_de.semver, (19, 38));

        // Non-compiler Microsoft tools must be rejected instead of spoofing MSVC.
        for spoof in [
            "Microsoft (R) Incremental Linker Version 14.42.34435.0",
            "Microsoft (R) Library Manager Version 14.42.34435.0",
            "Microsoft (R) COFF/PE Dumper Version 14.42.34435.0",
        ] {
            assert!(
                parse_tool_version(ExecutionToolKind::Compiler, spoof).is_none(),
                "expected spoof rejection for {spoof:?}"
            );
        }

        // Version floor check: >= 19.30 (VS 2022+) is Ok, older triggers Warning.
        let cl = Path::new(
            r"C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.42.34433\bin\Hostx64\x64\cl.exe",
        );
        let entry = synthetic_entry(
            ExecutionToolKind::Compiler,
            Some(cl.to_path_buf()),
            ToolDiscoverySource::AutoDiscovered,
            true,
            true,
        );
        let modern_check = evaluate_probe_outcome(
            &entry,
            Some(cl.display().to_string()),
            &cl.display().to_string(),
            Ok((
                "Microsoft (R) C/C++ Optimizing Compiler Version 19.42.34435 for x64".into(),
                Some("Microsoft (R) C/C++ Optimizing Compiler Version 19.42.34435 for x64".into()),
            )),
        );
        assert_eq!(modern_check.status, ToolchainToolStatus::Ok);
        assert_eq!(modern_check.version.as_deref(), Some("MSVC 19.42.34435"));
        assert!(modern_check.remedy.is_none());

        let legacy_check = evaluate_probe_outcome(
            &entry,
            Some(cl.display().to_string()),
            &cl.display().to_string(),
            Ok((
                "Microsoft (R) C/C++ Optimizing Compiler Version 19.27.29111 for x64".into(),
                Some("Microsoft (R) C/C++ Optimizing Compiler Version 19.27.29111 for x64".into()),
            )),
        );
        assert_eq!(legacy_check.status, ToolchainToolStatus::Warning);
        let legacy_wire = serde_json::to_value(legacy_check.remedy.as_ref().unwrap()).unwrap();
        assert_eq!(legacy_wire["key"], "backend.doctor.remedy_version_old");
        assert_eq!(legacy_wire["params"]["minimum"], "19.30");

        // Probe invocation and output stream selection for cl.exe vs gcc.
        assert_eq!(version_probe_argv(cl), vec![cl.as_os_str().to_os_string()]);
        let gcc = Path::new(r"C:\msys64\mingw64\bin\gcc.exe");
        assert_eq!(
            version_probe_argv(gcc),
            vec![gcc.as_os_str().to_os_string(), OsString::from("--version")]
        );
        let selected = select_probe_output(
            cl,
            "usage: cl [ option... ] filename...\n".into(),
            "Microsoft (R) C/C++ Optimizing Compiler Version 19.42.34435 for x64\n".into(),
        );
        assert!(selected.starts_with("Microsoft (R) C/C++"));

        // Smoke configure for cl.exe uses default VS generator and requires MSVC.
        let cmake = Path::new(r"C:\Program Files\CMake\bin\cmake.exe");
        let ninja = Path::new(r"C:\Tools\ninja.exe");
        let src = Path::new(r"C:\temp\src");
        let build = Path::new(r"C:\temp\build");
        let smoke_args: Vec<String> =
            smoke_cmake_configure_argv(cmake, src, build, Some(ninja), cl, true, None)
                .into_iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect();
        assert!(!smoke_args.contains(&"Ninja".to_string()));
        assert!(
            !smoke_args
                .iter()
                .any(|arg| arg.starts_with("-DCMAKE_C_COMPILER="))
        );
        assert!(!smoke_args.contains(&"-DAUTRA_DISALLOW_MSVC=ON".to_string()));
        assert!(smoke_args.contains(&"-DAUTRA_REQUIRE_MSVC=ON".to_string()));
    }
}

#[cfg(all(test, feature = "native-tests"))]
mod native_tests {
    use super::*;
    use crate::target::discover_toolchain_with;

    /// Hermetic discovery for native tests: ignores ambient `AUTOSAR_*` / `CMAKE` / `NINJA`
    /// variables set by CI runners while keeping host `PATH` (plus any parent directory of
    /// `AUTOSAR_*` / `CMAKE` / `NINJA` so tools installed outside default PATH remain
    /// auto-discoverable).
    fn discover_hermetic(configured: Option<&ToolPathOverrides>) -> DiscoveredToolchain {
        let mut path_dirs: Vec<PathBuf> = std::env::var_os("PATH")
            .map(|raw| std::env::split_paths(&raw).collect())
            .unwrap_or_default();
        for env_var in [
            "AUTOSAR_CC",
            "AUTOSAR_OBJDUMP",
            "AUTOSAR_GIT",
            "AUTOSAR_PYTHON",
            "CMAKE",
            "NINJA",
        ] {
            if let Some(val) = std::env::var_os(env_var).filter(|v| !v.is_empty())
                && let Some(parent) = PathBuf::from(val).parent()
            {
                let parent = parent.to_path_buf();
                if !path_dirs.contains(&parent) {
                    path_dirs.push(parent);
                }
            }
        }
        let joined_path = std::env::join_paths(&path_dirs).ok();
        discover_toolchain_with(
            configured,
            |key| {
                if key == "PATH" {
                    joined_path.clone()
                } else {
                    None
                }
            },
            |_| Vec::new(),
            cfg!(windows),
        )
    }

    #[test]
    fn counterexample_missing_or_non_executable_compiler_marks_blocked_and_fails_smoke_cleanly() {
        let missing_compiler = std::env::temp_dir().join("autra-definitely-missing-gcc-99999");
        let missing_overrides = ToolPathOverrides {
            compiler: Some(missing_compiler.to_string_lossy().into_owned()),
            ..Default::default()
        };

        let missing_discovered = discover_hermetic(Some(&missing_overrides));
        let report = run_toolchain_doctor_with_discovered(
            BuildTarget::LinuxX64ControlledV1,
            &missing_discovered,
            true,
            DoctorSupervisor::Auto,
        );
        assert_eq!(report.overall_status, ToolchainOverallStatus::Blocked);
        assert!(report.using_draft_overrides);
        let cc = report
            .tools
            .iter()
            .find(|tool| tool.id == ExecutionToolKind::Compiler)
            .unwrap();
        assert_eq!(cc.status, ToolchainToolStatus::Missing);
        assert_eq!(cc.source, ToolDiscoverySource::CustomOverride);
        assert_eq!(cc.settings_field, "compiler");
        let remedy_wire = serde_json::to_value(cc.remedy.as_ref().unwrap()).unwrap();
        assert_eq!(remedy_wire["key"], "backend.doctor.remedy_path_not_found");

        let smoke = run_toolchain_smoke_with_discovered(
            &missing_discovered,
            DoctorSupervisor::Auto,
            Instant::now(),
            DEFAULT_SMOKE_TIMEOUT,
        )
        .0;
        assert!(!smoke.passed);
        assert_eq!(smoke.stage, ToolchainSmokeStage::Preflight);
        let summary_wire = serde_json::to_value(&smoke.summary).unwrap();
        assert_eq!(
            summary_wire["key"],
            "backend.doctor.smoke_compiler_unavailable"
        );
        assert!(!smoke.stderr_tail.is_empty());

        // Also verify an existing file that is NOT executable is caught cleanly.
        let temp = TempDirGuard::create("autra-doctor-nonexec").unwrap();
        let non_exec = temp.path().join("fake-gcc");
        fs::write(&non_exec, b"#!/bin/sh\necho not executable\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&non_exec, fs::Permissions::from_mode(0o644)).unwrap();
        }
        let non_exec_overrides = ToolPathOverrides {
            compiler: Some(non_exec.to_string_lossy().into_owned()),
            ..Default::default()
        };
        let non_exec_discovered = discover_hermetic(Some(&non_exec_overrides));
        let non_exec_report = run_toolchain_doctor_with_discovered(
            BuildTarget::LinuxX64ControlledV1,
            &non_exec_discovered,
            true,
            DoctorSupervisor::Auto,
        );
        let cc_non_exec = non_exec_report
            .tools
            .iter()
            .find(|tool| tool.id == ExecutionToolKind::Compiler)
            .unwrap();
        assert_eq!(cc_non_exec.status, ToolchainToolStatus::Missing);
        let remedy_wire = serde_json::to_value(cc_non_exec.remedy.as_ref().unwrap()).unwrap();
        assert_eq!(
            remedy_wire["key"],
            "backend.doctor.remedy_path_not_executable"
        );

        let non_exec_smoke = run_toolchain_smoke_with_discovered(
            &non_exec_discovered,
            DoctorSupervisor::Auto,
            Instant::now(),
            DEFAULT_SMOKE_TIMEOUT,
        )
        .0;
        assert!(!non_exec_smoke.passed);
        assert!(!non_exec_smoke.stderr_tail.is_empty());
    }

    #[test]
    fn real_c99_compile_smoke_succeeds_fast_and_cleans_up_temp_directory() {
        let repo_root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let venv_bin = repo_root.join(".venv").join("bin");
        let venv_cmake = venv_bin.join("cmake");
        let venv_ninja = venv_bin.join("ninja");
        let overrides = ToolPathOverrides {
            cmake: venv_cmake
                .is_file()
                .then(|| venv_cmake.to_string_lossy().into_owned()),
            ninja: venv_ninja
                .is_file()
                .then(|| venv_ninja.to_string_lossy().into_owned()),
            ..Default::default()
        };

        let discovered = discover_toolchain(Some(&overrides));
        if !discovered.compiler.file_exists || !discovered.cmake.file_exists {
            return;
        }

        let (report, temp_dir) =
            run_toolchain_smoke_with_timeout(Some(&overrides), None, DEFAULT_SMOKE_TIMEOUT);
        assert!(
            report.passed,
            "expected smoke pass, got stage={:?}, stdout={}, stderr={}",
            report.stage, report.stdout_tail, report.stderr_tail
        );
        assert_eq!(report.stage, ToolchainSmokeStage::Passed);
        assert!(report.stdout_tail.contains(SMOKE_MARKER));
        let summary_wire = serde_json::to_value(&report.summary).unwrap();
        assert_eq!(summary_wire["key"], "backend.doctor.smoke_passed");
        assert!(
            report.duration_ms
                < u64::try_from(DEFAULT_SMOKE_TIMEOUT.as_millis()).unwrap_or(u64::MAX),
            "smoke test took {} ms",
            report.duration_ms
        );
        let temp_dir = temp_dir.expect("smoke test should report its temporary directory");
        assert!(
            !temp_dir.exists(),
            "temporary smoke directory was not cleaned up: {}",
            temp_dir.display()
        );
    }

    #[test]
    fn doctor_distinguishes_auto_discovered_from_custom_override_and_parses_host_versions() {
        let auto_discovered = discover_hermetic(None);
        let auto_report = run_toolchain_doctor_with_discovered(
            BuildTarget::LinuxX64ControlledV1,
            &auto_discovered,
            false,
            DoctorSupervisor::Auto,
        );
        assert!(!auto_report.using_draft_overrides);
        let cc = auto_report
            .tools
            .iter()
            .find(|tool| tool.id == ExecutionToolKind::Compiler)
            .unwrap();
        let Some(cc_path) = cc.resolved_path.clone() else {
            return;
        };
        assert_eq!(cc.status, ToolchainToolStatus::Ok);
        assert_eq!(cc.source, ToolDiscoverySource::AutoDiscovered);
        assert!(cc.version.is_some());

        let overrides = ToolPathOverrides {
            compiler: Some(cc_path.clone()),
            ..Default::default()
        };
        let override_discovered = discover_hermetic(Some(&overrides));
        let override_report = run_toolchain_doctor_with_discovered(
            BuildTarget::LinuxX64ControlledV1,
            &override_discovered,
            true,
            DoctorSupervisor::Auto,
        );
        let cc_override = override_report
            .tools
            .iter()
            .find(|tool| tool.id == ExecutionToolKind::Compiler)
            .unwrap();
        assert_eq!(cc_override.status, ToolchainToolStatus::CustomOverride);
        assert_eq!(cc_override.source, ToolDiscoverySource::CustomOverride);
        assert_eq!(cc_override.resolved_path.as_deref(), Some(cc_path.as_str()));
        assert!(cc_override.version.is_some());
        assert!(cc_override.remedy.is_none());
    }

    #[test]
    fn smoke_timeout_reports_structured_timeout_and_cleans_up_temp_directory() {
        let repo_root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let venv_cmake = repo_root.join(".venv").join("bin").join("cmake");
        let overrides = ToolPathOverrides {
            cmake: venv_cmake
                .is_file()
                .then(|| venv_cmake.to_string_lossy().into_owned()),
            ..Default::default()
        };
        let discovered = discover_toolchain(Some(&overrides));
        if !discovered.compiler.file_exists || !discovered.cmake.file_exists {
            return;
        }
        let (report, temp_dir) =
            run_toolchain_smoke_with_timeout(Some(&overrides), None, Duration::from_millis(1));
        assert!(!report.passed);
        let summary_wire = serde_json::to_value(&report.summary).unwrap();
        assert_eq!(summary_wire["key"], "backend.doctor.smoke_timeout");
        if let Some(dir) = temp_dir {
            assert!(
                !dir.exists(),
                "timed-out smoke temp directory was not cleaned up: {}",
                dir.display()
            );
        }
    }
}
