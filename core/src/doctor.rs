//! Toolchain Doctor and minimal C99 compile smoke test.
//!
//! Reuses the exact same tool discovery chain (`crate::target::discover_toolchain`),
//! Windows `\\?\` path normalization (`strip_windows_verbatim_prefix`), CMake/Ninja
//! argument builders (`crate::integration::handoff`), and managed subprocess runner
//! (`crate::execution::ProcessOwner`) used by native ECU builds.

use crate::execution::{CompletionPolicy, ProcessOwner, ProcessSpec, ProcessStatus, monotonic_ns};
use crate::generator::remove_dir_all_best_effort;
use crate::integration::handoff::{cmake_build_argv, cmake_configure_argv};
use crate::message::LocalizedText;
use crate::target::{
    BuildTarget, DiscoveredToolchain, ExecutionToolKind, ResolvedToolEntry, ToolDiscoverySource,
    ToolPathOverrides, discover_toolchain, strip_windows_verbatim_prefix,
};
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const VERSION_PROBE_TIMEOUT: Duration = Duration::from_secs(4);
const DEFAULT_SMOKE_TIMEOUT: Duration = Duration::from_secs(15);
const OUTPUT_TAIL_LIMIT: usize = 4096;
const SMOKE_MARKER: &str = "AUTRA_TOOLCHAIN_SMOKE_OK";

const SMOKE_C_SOURCE: &str = r#"#include <stdint.h>
#include <stdio.h>

int main(void) {
    const uint32_t expected = 0x5A3CU;
    const uint32_t actual = (uint32_t)(0x5A00U | 0x003CU);
    if (actual != expected) {
        return 1;
    }
    (void)puts("AUTRA_TOOLCHAIN_SMOKE_OK");
    return 0;
}
"#;

const SMOKE_CMAKELISTS: &str = r#"cmake_minimum_required(VERSION 3.20)
project(autra_toolchain_smoke LANGUAGES C)
set(CMAKE_C_STANDARD 99)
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

struct TempDirGuard(PathBuf);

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
                    return Ok(Self(normalized));
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error.to_string()),
            }
        }
        Err("could not reserve a unique temporary directory".into())
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        remove_dir_all_best_effort(&self.0);
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct ParsedVersion {
    display: String,
    semver: (u32, u32),
    flavor: Option<&'static str>,
}

fn is_executable_file(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(path)
            .map(|meta| meta.is_file() && (meta.permissions().mode() & 0o111 != 0))
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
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

fn read_tail(path: &Path) -> String {
    let bytes = fs::read(path).unwrap_or_default();
    let slice = &bytes[bytes.len().saturating_sub(OUTPUT_TAIL_LIMIT)..];
    String::from_utf8_lossy(slice).trim().to_owned()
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

fn parse_tool_version(kind: ExecutionToolKind, output: &str) -> Option<ParsedVersion> {
    let first_line = first_non_empty_line(output)?;
    let lower_full = output.to_ascii_lowercase();
    let lower_first = first_line.to_ascii_lowercase();

    match kind {
        ExecutionToolKind::Compiler => {
            let flavor = if lower_first.contains("clang") || lower_full.contains("clang version") {
                Some("Clang")
            } else if lower_first.contains("gcc")
                || lower_first.contains("cc ")
                || lower_full.contains("free software foundation")
            {
                Some("GCC")
            } else {
                None
            };
            // GCC often prints distro info in parentheses like `gcc (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0`.
            // Prefer the trailing version after the last `)` when present.
            let candidate_text = first_line
                .rsplit_once(')')
                .map(|(_, trailing)| trailing)
                .filter(|trailing| extract_version_tuple(trailing).is_some())
                .unwrap_or(&first_line);
            let (raw, semver) =
                extract_version_tuple(candidate_text).or_else(|| extract_version_tuple(output))?;
            let display = match flavor {
                Some(name) => format!("{name} {raw}"),
                None => raw,
            };
            Some(ParsedVersion {
                display,
                semver,
                flavor,
            })
        }
        ExecutionToolKind::Objdump => {
            let flavor = if lower_full.contains("llvm") {
                Some("LLVM")
            } else if lower_first.contains("gnu") {
                Some("GNU")
            } else {
                None
            };
            let candidate_text = first_line
                .rsplit_once(')')
                .map(|(_, trailing)| trailing)
                .filter(|trailing| extract_version_tuple(trailing).is_some())
                .unwrap_or(output);
            let (raw, semver) =
                extract_version_tuple(candidate_text).or_else(|| extract_version_tuple(output))?;
            let display = match flavor {
                Some(name) => format!("{name} {raw}"),
                None => raw,
            };
            Some(ParsedVersion {
                display,
                semver,
                flavor,
            })
        }
        ExecutionToolKind::Cmake
        | ExecutionToolKind::Ninja
        | ExecutionToolKind::Git
        | ExecutionToolKind::Python => {
            let (raw, semver) =
                extract_version_tuple(&first_line).or_else(|| extract_version_tuple(output))?;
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

fn probe_version(
    path: &Path,
    logs: &Path,
    owner: &ProcessOwner,
) -> Result<(String, Option<String>), String> {
    let mut spec = ProcessSpec::for_duration(
        vec![path.as_os_str().to_os_string(), OsString::from("--version")],
        logs.to_path_buf(),
        Vec::new(),
        VERSION_PROBE_TIMEOUT,
        logs.to_path_buf(),
    )
    .map_err(|error| error.to_string())?;
    spec.completion = CompletionPolicy::CloseTreeOnExit;

    let mut process = owner.spawn(spec, None).map_err(|error| error.to_string())?;
    let result = process.wait().map_err(|error| error.to_string())?;
    let stdout = fs::read_to_string(&result.stdout).unwrap_or_default();
    let stderr = fs::read_to_string(&result.stderr).unwrap_or_default();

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
        return Err(combined);
    }

    let combined = if stdout.trim().is_empty() {
        stderr
    } else {
        stdout
    };
    let first = first_non_empty_line(&combined);
    Ok((combined, first))
}

fn evaluate_tool(
    entry: &ResolvedToolEntry,
    logs: Option<&Path>,
    owner: Option<&ProcessOwner>,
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
            env_var,
            required,
            status: ToolchainToolStatus::Missing,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(crate::product_message!(
                "backend.doctor.remedy_path_invalid",
                "tool" => tool_label,
                "path" => &display_path
            )),
            detail: Some(format!("Non-normalized or relative path: {display_path}")),
        };
    }

    // 3. Configured/env path does not exist on disk
    if !entry.file_exists {
        return ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var,
            required,
            status: ToolchainToolStatus::Missing,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(crate::product_message!(
                "backend.doctor.remedy_path_not_found",
                "tool" => tool_label,
                "path" => &display_path
            )),
            detail: Some(format!("File not found: {display_path}")),
        };
    }

    // 4. File exists but lacks execute permission (Unix)
    if !is_executable_file(path) {
        return ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var,
            required,
            status: ToolchainToolStatus::Missing,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(crate::product_message!(
                "backend.doctor.remedy_path_not_executable",
                "tool" => tool_label,
                "path" => &display_path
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
                "backend.doctor.remedy_version_unparsed",
                "tool" => tool_label
            )),
            detail: Some("Managed process supervisor unavailable to probe version".into()),
        };
    };

    match probe_version(path, logs_dir, proc_owner) {
        Err(error_detail) => ToolchainToolCheck {
            id: kind,
            settings_field,
            env_var,
            required,
            status: ToolchainToolStatus::Missing,
            source: entry.source,
            resolved_path,
            version: None,
            raw_version_line: None,
            remedy: Some(crate::product_message!(
                "backend.doctor.remedy_path_not_executable",
                "tool" => tool_label,
                "path" => &display_path
            )),
            detail: Some(error_detail),
        },
        Ok((output, raw_line)) => match parse_tool_version(kind, &output) {
            None => ToolchainToolCheck {
                id: kind,
                settings_field,
                env_var,
                required,
                status: ToolchainToolStatus::Warning,
                source: entry.source,
                resolved_path,
                version: None,
                raw_version_line: raw_line,
                remedy: Some(crate::product_message!(
                    "backend.doctor.remedy_version_unparsed",
                    "tool" => tool_label
                )),
                detail: None,
            },
            Some(parsed) => {
                let (min_tuple, min_label) = minimum_version_for(kind, parsed.flavor);
                if parsed.semver < min_tuple {
                    ToolchainToolCheck {
                        id: kind,
                        settings_field,
                        env_var,
                        required,
                        status: ToolchainToolStatus::Warning,
                        source: entry.source,
                        resolved_path,
                        version: Some(parsed.display.clone()),
                        raw_version_line: raw_line,
                        remedy: Some(crate::product_message!(
                            "backend.doctor.remedy_version_old",
                            "tool" => tool_label,
                            "version" => &parsed.display,
                            "minimum" => min_label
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

fn run_toolchain_doctor_with_discovered(
    target: BuildTarget,
    discovered: &DiscoveredToolchain,
    using_draft_overrides: bool,
    external_owner: Option<&ProcessOwner>,
) -> ToolchainDoctorReport {
    let started = Instant::now();
    let owned_fallback = if external_owner.is_none() {
        create_doctor_process_owner(discovered).ok()
    } else {
        None
    };
    let active_owner = external_owner.or(owned_fallback.as_ref());
    let temp_logs = TempDirGuard::create("autra-doctor-probe").ok();

    let tools: Vec<ToolchainToolCheck> = discovered
        .entries()
        .into_iter()
        .map(|entry| {
            evaluate_tool(
                entry,
                temp_logs.as_ref().map(TempDirGuard::path),
                active_owner,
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

/// Inspect the local native toolchain using the single shared discovery chain.
pub fn run_toolchain_doctor(
    target: BuildTarget,
    configured: Option<&ToolPathOverrides>,
    using_draft_overrides: bool,
    external_owner: Option<&ProcessOwner>,
) -> ToolchainDoctorReport {
    let discovered = discover_toolchain(configured);
    run_toolchain_doctor_with_discovered(target, &discovered, using_draft_overrides, external_owner)
}

fn run_smoke_step(
    argv: Vec<OsString>,
    cwd: &Path,
    logs: &Path,
    deadline_ns: u64,
    owner: &ProcessOwner,
) -> Result<(String, String), (ProcessStatus, String, String)> {
    let spec = ProcessSpec {
        argv,
        cwd: cwd.to_path_buf(),
        env: Vec::new(),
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

fn smoke_binary_path(build_dir: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let direct = build_dir.join("toolchain_smoke.exe");
        if direct.is_file() {
            return direct;
        }
        for subdir in ["Debug", "Release", "RelWithDebInfo", "MinSizeRel"] {
            let nested = build_dir.join(subdir).join("toolchain_smoke.exe");
            if nested.is_file() {
                return nested;
            }
        }
        direct
    }
    #[cfg(not(windows))]
    {
        build_dir.join("toolchain_smoke")
    }
}

fn run_toolchain_smoke_with_discovered(
    discovered: &DiscoveredToolchain,
    external_owner: Option<&ProcessOwner>,
    timeout: Duration,
) -> (ToolchainSmokeReport, Option<PathBuf>) {
    let started = Instant::now();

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
    let ninja_display = discovered
        .ninja
        .file_exists
        .then_some(discovered.ninja.path.as_deref())
        .flatten()
        .map(|p| {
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

    // 1. Preflight compiler & cmake availability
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

    let ninja_path = if discovered.ninja.file_exists
        && discovered
            .ninja
            .path
            .as_deref()
            .is_some_and(is_executable_file)
    {
        discovered.ninja.path.as_deref()
    } else {
        None
    };

    let owned_fallback = if external_owner.is_none() {
        match create_doctor_process_owner(discovered) {
            Ok(owner) => Some(owner),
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
        }
    } else {
        None
    };
    let Some(owner) = external_owner.or(owned_fallback.as_ref()) else {
        return (
            fail_report(
                ToolchainSmokeStage::Preflight,
                crate::product_message!("backend.doctor.smoke_configure_failed"),
                String::new(),
                "ProcessOwner unavailable".into(),
            ),
            None,
        );
    };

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

    let timeout_ns = u64::try_from(timeout.as_nanos()).unwrap_or(u64::MAX);
    let deadline_ns = match monotonic_ns() {
        Ok(now) => now.saturating_add(timeout_ns),
        Err(error) => {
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
    };
    let timeout_sec = timeout.as_secs().max(1);

    // 2. CMake configure (reusing the exact same argv builder & `\\?\` stripping as ECU builds)
    let configure_argv =
        cmake_configure_argv(cmake_path, &src_dir, &build_dir, ninja_path, compiler_path);
    if let Err((status, stdout, stderr)) =
        run_smoke_step(configure_argv, &src_dir, &logs_dir, deadline_ns, owner)
    {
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
    let build_argv = cmake_build_argv(cmake_path, &build_dir, &["toolchain_smoke"]);
    if let Err((status, stdout, stderr)) =
        run_smoke_step(build_argv, &src_dir, &logs_dir, deadline_ns, owner)
    {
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
    let binary = strip_windows_verbatim_prefix(&smoke_binary_path(&build_dir));
    if !binary.is_file() {
        drop(owned_fallback);
        drop(temp_root);
        return (
            fail_report(
                ToolchainSmokeStage::Execute,
                crate::product_message!("backend.doctor.smoke_execute_failed"),
                String::new(),
                format!("Compiled smoke binary missing at {}", binary.display()),
            ),
            Some(temp_path_record),
        );
    }

    let exec_result = run_smoke_step(
        vec![binary.into_os_string()],
        &build_dir,
        &logs_dir,
        deadline_ns,
        owner,
    );

    // Always tear down local ProcessOwner before cleaning the temp directory so Windows file handles close cleanly.
    drop(owned_fallback);
    drop(temp_root);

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
            (
                ToolchainSmokeReport {
                    passed: true,
                    stage: ToolchainSmokeStage::Passed,
                    duration_ms,
                    compiler_path: compiler_display,
                    cmake_path: cmake_display,
                    ninja_path: ninja_display,
                    summary: crate::product_message!(
                        "backend.doctor.smoke_passed",
                        "durationMs" => duration_ms
                    ),
                    stdout_tail: stdout,
                    stderr_tail: stderr,
                },
                Some(temp_path_record),
            )
        }
    }
}

fn run_toolchain_smoke_with_timeout(
    configured: Option<&ToolPathOverrides>,
    external_owner: Option<&ProcessOwner>,
    timeout: Duration,
) -> (ToolchainSmokeReport, Option<PathBuf>) {
    let discovered = discover_toolchain(configured);
    run_toolchain_smoke_with_discovered(&discovered, external_owner, timeout)
}

/// Run the minimal C99 compile-and-execute smoke test in an isolated temporary directory
/// and clean up the directory before returning.
pub fn run_toolchain_smoke(
    configured: Option<&ToolPathOverrides>,
    external_owner: Option<&ProcessOwner>,
) -> ToolchainSmokeReport {
    run_toolchain_smoke_with_timeout(configured, external_owner, DEFAULT_SMOKE_TIMEOUT).0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::target::discover_toolchain_with;

    /// Hermetic discovery for unit tests: ignores ambient `AUTOSAR_*` / `CMAKE` / `NINJA`
    /// variables set by CI runners while keeping host `PATH` (plus any parent directory of
    /// `AUTOSAR_CC` / `AUTOSAR_PYTHON` so compilers installed outside default PATH remain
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
    fn version_parser_handles_gcc_clang_cmake_ninja_objdump_git_python() {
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

        assert!(parse_tool_version(ExecutionToolKind::Cmake, "no version here").is_none());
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
            None,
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

        let smoke =
            run_toolchain_smoke_with_discovered(&missing_discovered, None, DEFAULT_SMOKE_TIMEOUT).0;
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
            None,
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

        let non_exec_smoke =
            run_toolchain_smoke_with_discovered(&non_exec_discovered, None, DEFAULT_SMOKE_TIMEOUT)
                .0;
        assert!(!non_exec_smoke.passed);
        assert!(!non_exec_smoke.stderr_tail.is_empty());
    }

    #[test]
    fn real_c99_compile_smoke_succeeds_fast_and_cleans_up_temp_directory() {
        // Locate cmake/ninja in workspace .venv if not on system PATH so this test
        // exercises the real CMake + Ninja + C99 compiler path on the dev host.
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
            // Host without native compiler/cmake skips real compilation test.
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
            None,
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
            None,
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
