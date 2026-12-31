//! External vendor chip SDK / MCAL directory probing and Config-Only CMake seam verification.
//!
//! Commercial vendor SDK files stay strictly outside the Autra project repository.
//! This module safely scans a user-provided local directory (bounded depth and entry count,
//! never following symbolic links or Windows reparse points), checks required standard MCAL
//! and platform headers against the project's enabled modules, detects startup files, linker
//! scripts, CMake fragments, and optional local toolchains, and verifies Config-Only GenData
//! compilation against the external SDK seam.

use super::{ValidatedIntegrationPlan, handoff};
use crate::Workspace;
use crate::arxml::DeliveryMode;
use crate::execution::ProcessOwner;
use crate::generator::{output, remove_dir_all_best_effort};
use crate::message::LocalizedText;
use crate::prepared::{DeliveryOptions, prepare_ecu_project_for_workspace_with_options};
use crate::resources::AssetInventory;
use crate::target::{
    BuildTarget, ExecutionSettings, find_on_path, is_executable_file, strip_windows_verbatim_prefix,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::Instant;

pub const EXTERNAL_SDK_PROBE_SCHEMA: &str = "autra-external-sdk-probe-v1";
pub const EXTERNAL_SDK_PROBE_FORMAT_VERSION: u32 = 1;
pub const EXTERNAL_SDK_BOUNDARY_NOTICE: &str = "Software seam probe only: verifies local SDK directory layout, standard MCAL/platform header contracts, and Config-Only CMake compilation. Does not claim physical MCU board execution, hardware CAN Bus-Off/error frames, on-chip Data Flash RWW stalls, or transceiver sleep/wake current (deferred to M5 physical hardware verification).";

const MAX_SCAN_DEPTH: usize = 12;
const MAX_SCAN_ENTRIES: usize = 20_000;
const MAX_ITEMS_PER_CATEGORY: usize = 256;
const MAX_MATCHES_PER_HEADER: usize = 16;
const MAX_HEADER_INSPECT_BYTES: u64 = 256 * 1024;

const STANDARD_MCAL_AND_PLATFORM_HEADERS: [(&str, &str); 21] = [
    ("Platform_Types.h", "Platform"),
    ("Compiler.h", "Platform"),
    ("Std_Types.h", "Platform"),
    ("ComStack_Cfg.h", "Platform"),
    ("ComStack_Types.h", "Platform"),
    ("Os.h", "Os"),
    ("Os_Cfg.h", "Os"),
    ("Can_GeneralTypes.h", "Can"),
    ("Can_Cfg.h", "Can"),
    ("Can.h", "Can"),
    ("CanTrcv.h", "CanTrcv"),
    ("Fls.h", "Fls"),
    ("Gpt.h", "Gpt"),
    ("Wdg.h", "Wdg"),
    ("Dio.h", "Dio"),
    ("Adc.h", "Adc"),
    ("Pwm.h", "Pwm"),
    ("Lin_GeneralTypes.h", "Lin"),
    ("Lin.h", "Lin"),
    ("Mcu.h", "Mcu"),
    ("Port.h", "Port"),
];

const EXTERNAL_SDK_OWNED_HEADERS: [&str; 10] = [
    "Platform_Types.h",
    "Compiler.h",
    "Can.h",
    "Fls.h",
    "Gpt.h",
    "Wdg.h",
    "Dio.h",
    "Adc.h",
    "Pwm.h",
    "Lin.h",
];

const SKIP_FALLBACK_BSW_HEADERS: [&str; 29] = [
    "Os.h",
    "Os_Cfg.h",
    "Os_Hooks.h",
    "Os_Host.h",
    "Os_HostIo.h",
    "Os_IntegrationHooks.h",
    "Os_Mailbox.h",
    "Os_Target.h",
    "Os_Time.h",
    "Arti.h",
    "Rte_Type.h",
    "Rte_Dem_Type.h",
    "Rte_Os_Type.h",
    "Rte_Dcm_Type.h",
    "Rte_ComM_Type.h",
    "SchM_Dcm.h",
    "SchM_BswM.h",
    "SchM_Can.h",
    "Platform_Types.h",
    "Compiler.h",
    "Can.h",
    "Can_CfgTypes.h",
    "Fls.h",
    "Gpt.h",
    "Wdg.h",
    "Dio.h",
    "Adc.h",
    "Pwm.h",
    "Lin.h",
];

const MINIMAL_VENDOR_OS_H: &str = r#"/** @file Minimal R24-11 external target-neutral Os.h seam contract for Config-Only verification. */
#ifndef AUTRA_SEAM_EXTERNAL_OS_H
#define AUTRA_SEAM_EXTERNAL_OS_H
#include "Os_Version.h"
#include "Os_Types.h"
#include "Os_Cfg.h"

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP StatusType SetEvent(TaskType TaskID, EventMaskType Mask);
OS_MEMMAP void SuspendAllInterrupts(void);
OS_MEMMAP void ResumeAllInterrupts(void);
OS_MEMMAP StatusType GetCounterValue(CounterType CounterID, TickRefType Value);
OS_MEMMAP StatusType GetElapsedValue(
    CounterType CounterID,
    TickRefType Value,
    TickRefType ElapsedValue);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif
"#;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SdkHeaderProbeEntry {
    pub header: String,
    pub module: String,
    pub required: bool,
    pub found: bool,
    pub relative_paths: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SdkToolchainProbeEntry {
    pub name: String,
    pub role: String,
    pub found: bool,
    pub path: Option<String>,
}

/// Supported AUTOSAR Classic release boundaries for external chip SDK / MCAL headers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExternalMcalArMinor {
    /// AUTOSAR R4.4 (`4.4`), passes `AUTRA_EXTERNAL_MCAL_AR_MINOR=4`.
    R4_4,
    /// AUTOSAR R21-11 (`4.7`), passes `AUTRA_EXTERNAL_MCAL_AR_MINOR=7`.
    R21_11,
    /// AUTOSAR R24-11 (`4.10`), strict default (omits `AUTRA_EXTERNAL_MCAL_AR_MINOR`).
    R24_11,
}

impl ExternalMcalArMinor {
    pub fn parse_minor(raw: &str) -> Option<Self> {
        match raw.trim() {
            "4" => Some(Self::R4_4),
            "7" => Some(Self::R21_11),
            "10" => Some(Self::R24_11),
            _ => None,
        }
    }

    pub const fn release_label(self) -> &'static str {
        match self {
            Self::R4_4 => "4.4",
            Self::R21_11 => "4.7",
            Self::R24_11 => "4.10",
        }
    }

    pub const fn cmake_minor_arg(self) -> Option<&'static str> {
        match self {
            Self::R4_4 => Some("4"),
            Self::R21_11 => Some("7"),
            Self::R24_11 => None,
        }
    }

    fn from_major_minor(major: u32, minor: u32) -> Option<Self> {
        match (major, minor) {
            (4, 4) => Some(Self::R4_4),
            (4, 7) => Some(Self::R21_11),
            (4, 10) => Some(Self::R24_11),
            _ => None,
        }
    }
}

/// Optional explicit overrides for external SDK probing and Config-Only seam verification.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ExternalSdkSeamOptions {
    /// Explicit AUTOSAR minor release (`4`, `7`, or `10`). When `None`, auto-detected from
    /// discovered external SDK headers while keeping strict R24-11 (`4.10`) as the default.
    pub external_mcal_ar_minor: Option<ExternalMcalArMinor>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct SeamIsolationConfig {
    external_can_mcal: bool,
    external_comstack_cfg: bool,
    external_cantrcv: bool,
    external_os: bool,
    external_mcal_ar_minor: Option<ExternalMcalArMinor>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExternalSdkProbeReport {
    pub schema: String,
    pub format_version: u32,
    pub sdk_root: String,
    pub ready_for_config_only_build: bool,
    pub scanned_entries: u32,
    pub skipped_symlinks: u32,
    pub truncated: bool,
    pub enabled_modules: Vec<String>,
    pub required_headers: Vec<SdkHeaderProbeEntry>,
    pub optional_headers: Vec<SdkHeaderProbeEntry>,
    pub missing_required_headers: Vec<String>,
    pub detected_autosar_release: Option<String>,
    pub autosar_release_diagnostic: Option<String>,
    pub startup_files: Vec<String>,
    pub linker_scripts: Vec<String>,
    pub cmake_files: Vec<String>,
    pub discovered_include_dirs: Vec<String>,
    pub toolchains: Vec<SdkToolchainProbeEntry>,
    pub cmake_integration_snippet: String,
    pub boundary_notice: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ExternalSdkVerifyStage {
    Probe,
    Stage,
    Configure,
    Build,
    Passed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExternalSdkBuildReport {
    pub passed: bool,
    pub sdk_root: String,
    pub stage: ExternalSdkVerifyStage,
    pub duration_ms: u64,
    pub compiled_units: u32,
    pub missing_required_headers: Vec<String>,
    pub summary: String,
    pub log: String,
    pub boundary_notice: String,
}

fn is_symlink_or_reparse_point(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_type().is_symlink() || (metadata.file_attributes() & 0x400 != 0)
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn portable_rel_path(path: &Path) -> String {
    path.components()
        .filter_map(|part| match part {
            Component::Normal(segment) => Some(segment.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn normalize_display_path(path: &Path) -> String {
    strip_windows_verbatim_prefix(path)
        .to_string_lossy()
        .into_owned()
}

fn cmake_escaped_path(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for ch in path.chars() {
        match ch {
            '\\' => out.push('/'),
            '"' => out.push_str("\\\""),
            other => out.push(other),
        }
    }
    out
}

fn is_startup_file(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    let has_startup_ext = lower.ends_with(".s") || lower.ends_with(".c");
    if !has_startup_ext {
        return false;
    }
    lower.starts_with("startup_") || lower.contains("vectors")
}

fn is_linker_script(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    lower.ends_with(".ld") || lower.ends_with(".icf") || lower.ends_with(".sct")
}

fn is_cmake_entrypoint(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    lower == "cmakelists.txt" || lower.ends_with(".cmake")
}

fn enabled_modules_for_plan(plan: &ValidatedIntegrationPlan) -> Vec<String> {
    let d = plan.description();
    let mut modules = vec![
        "Platform".to_owned(),
        "Os".to_owned(),
        "Det".to_owned(),
        "BswM".to_owned(),
        "Crc".to_owned(),
    ];
    if d.ecu_com().is_ok_and(|com| {
        com.policies
            .values()
            .any(|policy| policy.protection.is_some())
    }) {
        modules.push("E2E".to_owned());
    }
    if d.xcp.is_some() {
        modules.push("Xcp".to_owned());
    }
    if d.ecum.is_some() {
        modules.push("EcuM".to_owned());
    }
    if d.communication_runtime.is_some() || !d.signals.is_empty() || !d.routes.is_empty() {
        modules.extend([
            "Can".to_owned(),
            "CanIf".to_owned(),
            "LSduR".to_owned(),
            "PduR".to_owned(),
            "Com".to_owned(),
        ]);
    }
    if d.cantrcv.is_some() {
        modules.push("CanTrcv".to_owned());
    }
    if let Some(mode) = &d.mode_runtime {
        modules.push("ComM".to_owned());
        if !mode.network.can_sm.is_empty() {
            modules.push("CanSM".to_owned());
        }
        if !mode.network.can_nm.is_empty() {
            modules.push("CanNm".to_owned());
        }
        if !mode.network.osek_nm.is_empty() {
            modules.push("OsekNm".to_owned());
        }
        if !mode.network.can_nm.is_empty() || !mode.network.osek_nm.is_empty() {
            modules.push("Nm".to_owned());
        }
    }
    if d.diagnostic.is_some() || d.diagnostic_transport.is_some() {
        modules.push("CanTp".to_owned());
        modules.push("Dcm".to_owned());
    }
    if d.dem.is_some() {
        modules.push("Dem".to_owned());
    }
    if d.dem.as_ref().is_some_and(|dem| dem.fim.is_some()) {
        modules.push("FiM".to_owned());
    }
    if d.persistence.is_some() {
        modules.extend([
            "NvM".to_owned(),
            "MemIf".to_owned(),
            "Fee".to_owned(),
            "MemAcc".to_owned(),
            "Fls".to_owned(),
        ]);
    }
    if d.gpt.is_some() {
        modules.push("Gpt".to_owned());
    }
    if d.watchdog.wdg.is_some() {
        modules.push("Wdg".to_owned());
    }
    if d.watchdog.wdg_if.is_some() {
        modules.push("WdgIf".to_owned());
    }
    if d.watchdog.wdg_m.is_some() {
        modules.push("WdgM".to_owned());
    }
    if d.dio.is_some() {
        modules.push("Dio".to_owned());
    }
    if d.adc.is_some() {
        modules.push("Adc".to_owned());
    }
    if d.pwm.is_some() {
        modules.push("Pwm".to_owned());
    }
    if d.iohwab.is_some() {
        modules.push("IoHwAb".to_owned());
    }
    if d.lin.lin.is_some() {
        modules.push("Lin".to_owned());
    }
    if d.lin.lin_trcv.is_some() {
        modules.push("LinTrcv".to_owned());
    }
    if d.lin.lin_if.is_some() {
        modules.push("LinIf".to_owned());
    }
    if d.lin.lin_sm.is_some() {
        modules.push("LinSM".to_owned());
    }
    modules
}

fn required_header_names_for_plan(plan: &ValidatedIntegrationPlan) -> BTreeSet<&'static str> {
    let d = plan.description();
    let mut required = BTreeSet::from(["Platform_Types.h", "Compiler.h"]);
    if d.communication_runtime.is_some() || !d.signals.is_empty() || !d.routes.is_empty() {
        required.insert("Can.h");
    }
    if d.persistence.is_some() {
        required.insert("Fls.h");
    }
    if d.gpt.is_some() {
        required.insert("Gpt.h");
    }
    if d.watchdog.wdg.is_some() || d.watchdog.wdg_if.is_some() {
        required.insert("Wdg.h");
    }
    if d.dio.is_some() {
        required.insert("Dio.h");
    }
    if d.adc.is_some() {
        required.insert("Adc.h");
    }
    if d.pwm.is_some() {
        required.insert("Pwm.h");
    }
    if d.lin.lin.is_some() || d.lin.lin_if.is_some() || d.lin.lin_sm.is_some() {
        required.insert("Lin.h");
    }
    required
}

fn probe_local_toolchains(settings: Option<&ExecutionSettings>) -> Vec<SdkToolchainProbeEntry> {
    let cmake_path = settings
        .and_then(|s| s.cmake.as_ref())
        .filter(|path| is_executable_file(path))
        .cloned()
        .or_else(|| find_on_path(&["cmake"]));

    let host_cc_path = settings
        .map(|s| s.compiler.clone())
        .filter(|path| is_executable_file(path))
        .or_else(|| find_on_path(&["clang", "gcc", "cc", "cl"]));

    let arm_gcc_path = find_on_path(&["arm-none-eabi-gcc"]);

    vec![
        SdkToolchainProbeEntry {
            name: "cmake".to_owned(),
            role: "build-system".to_owned(),
            found: cmake_path.is_some(),
            path: cmake_path.as_deref().map(normalize_display_path),
        },
        SdkToolchainProbeEntry {
            name: "cc".to_owned(),
            role: "host-c-compiler".to_owned(),
            found: host_cc_path.is_some(),
            path: host_cc_path.as_deref().map(normalize_display_path),
        },
        SdkToolchainProbeEntry {
            name: "arm-none-eabi-gcc".to_owned(),
            role: "arm-cross-compiler".to_owned(),
            found: arm_gcc_path.is_some(),
            path: arm_gcc_path.as_deref().map(normalize_display_path),
        },
    ]
}

fn release_macro_prefixes_for_header(canonical_header: &str) -> &'static [&'static str] {
    match canonical_header {
        "Platform_Types.h" => &["PLATFORM", "PLATFORM_TYPES"],
        "Compiler.h" => &["COMPILER"],
        "Std_Types.h" => &["STD_TYPES", "STD"],
        "ComStack_Cfg.h" => &["COMSTACKTYPE", "COMTYPE", "COMSTACK", "COMSTACK_CFG"],
        "ComStack_Types.h" => &["COMSTACKTYPE", "COMTYPE", "COMSTACK"],
        "Os.h" => &["OS"],
        "Os_Cfg.h" => &["OS", "OS_CFG"],
        "Can_GeneralTypes.h" => &["CAN", "CAN_GENERALTYPES"],
        "CanTrcv.h" => &["CANTRCV"],
        "Can_Cfg.h" => &["CAN", "CAN_CFG"],
        "Can.h" => &["CAN"],
        _ => &[],
    }
}

fn strip_c_comments(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut out = String::with_capacity(source.len());
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            out.push(' ');
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                if bytes[i] == b'\n' {
                    out.push('\n');
                }
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            continue;
        }
        if b == b'"' || b == b'\'' {
            let quote = b;
            out.push(quote as char);
            i += 1;
            while i < bytes.len() {
                let ch = bytes[i];
                out.push(ch as char);
                i += 1;
                if ch == b'\\' && i < bytes.len() {
                    out.push(bytes[i] as char);
                    i += 1;
                    continue;
                }
                if ch == quote {
                    break;
                }
            }
            continue;
        }
        if let Some(ch) = source[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out
}

fn join_c_line_continuations(source: &str) -> String {
    let mut out = String::with_capacity(source.len());
    let mut lines = source.lines().peekable();
    while let Some(line) = lines.next() {
        let trimmed_end = line.trim_end_matches('\r');
        if let Some(prefix) = trimmed_end.strip_suffix('\\') {
            out.push_str(prefix);
        } else {
            out.push_str(trimmed_end);
            if lines.peek().is_some() {
                out.push('\n');
            }
        }
    }
    out
}

fn parse_c_u32_literal(raw: &str) -> Option<u32> {
    let mut token = raw.trim();
    while let Some(inner) = token.strip_prefix('(').and_then(|s| s.strip_suffix(')')) {
        token = inner.trim();
    }
    if token.is_empty() {
        return None;
    }
    let body = token.trim_end_matches(['u', 'U', 'l', 'L']);
    if body.is_empty() {
        return None;
    }
    let suffix = &token[body.len()..];
    let suffix_valid = matches!(
        suffix.to_ascii_lowercase().as_str(),
        "" | "u" | "l" | "ul" | "lu" | "ll" | "ull" | "llu"
    );
    if !suffix_valid {
        return None;
    }
    if let Some(hex) = body.strip_prefix("0x").or_else(|| body.strip_prefix("0X")) {
        u32::from_str_radix(hex, 16).ok()
    } else if body.bytes().all(|b| b.is_ascii_digit()) {
        body.parse::<u32>().ok()
    } else {
        None
    }
}

fn extract_autosar_releases_from_header_source(
    source: &str,
    accepted_prefixes: &[&str],
) -> BTreeSet<(u32, u32)> {
    if accepted_prefixes.is_empty() {
        return BTreeSet::new();
    }
    let preprocessed = join_c_line_continuations(&strip_c_comments(source));
    let mut majors: BTreeMap<&str, BTreeSet<u32>> = BTreeMap::new();
    let mut minors: BTreeMap<&str, BTreeSet<u32>> = BTreeMap::new();

    for line in preprocessed.lines() {
        let trimmed = line.trim_start();
        let Some(after_hash) = trimmed.strip_prefix('#') else {
            continue;
        };
        let after_hash = after_hash.trim_start();
        let Some(after_define) = after_hash.strip_prefix("define") else {
            continue;
        };
        if !after_define
            .chars()
            .next()
            .is_some_and(|ch| ch.is_ascii_whitespace())
        {
            continue;
        }
        let rest = after_define.trim_start();
        let ident_len = rest
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || *b == b'_')
            .count();
        if ident_len == 0 {
            continue;
        }
        let ident = &rest[..ident_len];
        let after_ident = &rest[ident_len..];
        if after_ident.starts_with('(') {
            continue;
        }
        let value_raw = after_ident.trim();
        let Some(value) = parse_c_u32_literal(value_raw) else {
            continue;
        };

        if let Some(prefix) = ident.strip_suffix("_AR_RELEASE_MAJOR_VERSION") {
            if let Some(&matched) = accepted_prefixes.iter().find(|&&item| item == prefix) {
                majors.entry(matched).or_default().insert(value);
            }
        } else if let Some(prefix) = ident.strip_suffix("_AR_RELEASE_MINOR_VERSION")
            && let Some(&matched) = accepted_prefixes.iter().find(|&&item| item == prefix)
        {
            minors.entry(matched).or_default().insert(value);
        }
    }

    let mut releases = BTreeSet::new();
    for (prefix, major_values) in majors {
        if let Some(minor_values) = minors.get(prefix) {
            for &major in &major_values {
                for &minor in minor_values {
                    releases.insert((major, minor));
                }
            }
        }
    }
    releases
}

fn read_header_prefix_lossy(path: &Path) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(MAX_HEADER_INSPECT_BYTES)
        .read_to_end(&mut bytes)
        .ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

#[derive(Debug, Default)]
struct DetectedAutosarReleaseOutcome {
    detected: Option<ExternalMcalArMinor>,
    diagnostic: Option<String>,
}

fn detect_external_sdk_autosar_release(
    canonical_root: &Path,
    header_matches: &BTreeMap<&'static str, Vec<String>>,
) -> DetectedAutosarReleaseOutcome {
    let mut observed: BTreeMap<(u32, u32), BTreeSet<String>> = BTreeMap::new();

    for (&canonical_header, rel_paths) in header_matches {
        let prefixes = release_macro_prefixes_for_header(canonical_header);
        if prefixes.is_empty() {
            continue;
        }
        for rel in rel_paths {
            let full_path = canonical_root.join(rel);
            let Some(source) = read_header_prefix_lossy(&full_path) else {
                continue;
            };
            for release in extract_autosar_releases_from_header_source(&source, prefixes) {
                observed.entry(release).or_default().insert(rel.clone());
            }
        }
    }

    match observed.len() {
        0 => DetectedAutosarReleaseOutcome::default(),
        1 => {
            let Some((&(major, minor), files)) = observed.iter().next() else {
                return DetectedAutosarReleaseOutcome::default();
            };
            if let Some(supported) = ExternalMcalArMinor::from_major_minor(major, minor) {
                DetectedAutosarReleaseOutcome {
                    detected: Some(supported),
                    diagnostic: None,
                }
            } else {
                let file_list = files.iter().cloned().collect::<Vec<_>>().join(", ");
                DetectedAutosarReleaseOutcome {
                    detected: None,
                    diagnostic: Some(format!(
                        "Unsupported external SDK AUTOSAR release {major}.{minor} declared in {file_list}. Supported external MCAL boundaries are 4.4 (R4.4), 4.7 (R21-11), and 4.10 (R24-11)."
                    )),
                }
            }
        }
        _ => {
            let summary = observed
                .iter()
                .map(|((major, minor), files)| {
                    let list = files.iter().cloned().collect::<Vec<_>>().join(", ");
                    format!("{major}.{minor} ({list})")
                })
                .collect::<Vec<_>>()
                .join("; ");
            DetectedAutosarReleaseOutcome {
                detected: None,
                diagnostic: Some(format!(
                    "Conflicting external SDK AUTOSAR releases detected: {summary}. Align external SDK headers to a single supported release: 4.4 (R4.4), 4.7 (R21-11), or 4.10 (R24-11)."
                )),
            }
        }
    }
}

fn render_cmake_integration_snippet(
    sdk_root: &str,
    include_dirs: &[String],
    isolation: SeamIsolationConfig,
) -> String {
    let escaped_root = cmake_escaped_path(sdk_root);
    let mut snippet = format!(
        "# Autra Config-Only GenData + External Vendor SDK CMake seam\nset(AUTRA_EXTERNAL_SDK_DIR \"{escaped_root}\")\n"
    );
    if !include_dirs.is_empty() {
        snippet.push_str("set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS\n");
        for dir in include_dirs {
            if dir == "." {
                snippet.push_str("  \"${AUTRA_EXTERNAL_SDK_DIR}\"\n");
            } else {
                snippet.push_str(&format!(
                    "  \"${{AUTRA_EXTERNAL_SDK_DIR}}/{}\"\n",
                    cmake_escaped_path(dir)
                ));
            }
        }
        snippet.push_str(")\n");
    }
    if isolation.external_can_mcal {
        snippet.push_str("set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL \"\" FORCE)\n");
    }
    if isolation.external_comstack_cfg {
        snippet.push_str("set(AUTRA_EXTERNAL_COMSTACK_CFG ON CACHE BOOL \"\" FORCE)\n");
    }
    if isolation.external_cantrcv {
        snippet.push_str("set(AUTRA_EXTERNAL_CANTRCV ON CACHE BOOL \"\" FORCE)\n");
    }
    if isolation.external_os {
        snippet.push_str("set(AUTRA_EXTERNAL_OS ON CACHE BOOL \"\" FORCE)\n");
    }
    if let Some(minor) = isolation
        .external_mcal_ar_minor
        .and_then(ExternalMcalArMinor::cmake_minor_arg)
    {
        snippet.push_str(&format!(
            "set(AUTRA_EXTERNAL_MCAL_AR_MINOR \"{minor}\" CACHE STRING \"\" FORCE)\n"
        ));
    }
    snippet.push_str(
        "# Replace gendata with the path to the exported GenData root.\ninclude(\"${CMAKE_CURRENT_LIST_DIR}/gendata/autra_gendata.cmake\")\ntarget_link_libraries(my_ecu_firmware PRIVATE autra_gendata)\n",
    );
    snippet
}

/// Safely probe a user-provided local external chip SDK / MCAL directory against the
/// enabled modules of `plan`. Never modifies or copies files from `sdk_dir`.
pub fn probe_external_sdk(
    plan: &ValidatedIntegrationPlan,
    sdk_dir: &Path,
    settings: Option<&ExecutionSettings>,
) -> Result<ExternalSdkProbeReport, LocalizedText> {
    probe_external_sdk_with_options(plan, sdk_dir, settings, ExternalSdkSeamOptions::default())
}

/// Safely probe a user-provided local external chip SDK / MCAL directory with optional
/// explicit seam overrides (such as `external_mcal_ar_minor`).
pub fn probe_external_sdk_with_options(
    plan: &ValidatedIntegrationPlan,
    sdk_dir: &Path,
    settings: Option<&ExecutionSettings>,
    options: ExternalSdkSeamOptions,
) -> Result<ExternalSdkProbeReport, LocalizedText> {
    if sdk_dir.as_os_str().is_empty() || sdk_dir.to_str().is_some_and(|raw| raw.trim().is_empty()) {
        return Err(crate::product_message!("backend.external_sdk.path_empty"));
    }

    let root_meta = fs::symlink_metadata(sdk_dir).map_err(|_| {
        crate::product_message!(
            "backend.external_sdk.directory_missing",
            "path" => sdk_dir.display()
        )
    })?;
    if is_symlink_or_reparse_point(&root_meta) {
        return Err(crate::product_message!(
            "backend.external_sdk.symlink_refused",
            "path" => sdk_dir.display()
        ));
    }
    if !root_meta.file_type().is_dir() {
        return Err(crate::product_message!(
            "backend.external_sdk.directory_missing",
            "path" => sdk_dir.display()
        ));
    }

    let canonical_root = fs::canonicalize(sdk_dir).unwrap_or_else(|_| sdk_dir.to_path_buf());
    let sdk_root = normalize_display_path(&canonical_root);

    let known_headers: BTreeMap<String, &'static str> = STANDARD_MCAL_AND_PLATFORM_HEADERS
        .iter()
        .map(|(header, _)| (header.to_ascii_lowercase(), *header))
        .collect();

    let mut header_matches: BTreeMap<&'static str, Vec<String>> = BTreeMap::new();
    let mut include_dirs: BTreeSet<String> = BTreeSet::new();
    let mut startup_files: Vec<String> = Vec::new();
    let mut linker_scripts: Vec<String> = Vec::new();
    let mut cmake_files: Vec<String> = Vec::new();
    let mut scanned_entries: u32 = 0;
    let mut skipped_symlinks: u32 = 0;
    let mut truncated = false;

    let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
    queue.push_back((canonical_root.clone(), 0));

    while let Some((dir, depth)) = queue.pop_front() {
        if usize::try_from(scanned_entries).unwrap_or(usize::MAX) >= MAX_SCAN_ENTRIES {
            truncated = true;
            break;
        }
        let Ok(read_dir) = fs::read_dir(&dir) else {
            continue;
        };
        let mut children: Vec<PathBuf> = read_dir
            .filter_map(|entry| entry.ok().map(|item| item.path()))
            .collect();
        children.sort();

        for path in children {
            if usize::try_from(scanned_entries).unwrap_or(usize::MAX) >= MAX_SCAN_ENTRIES {
                truncated = true;
                break;
            }
            scanned_entries = scanned_entries.saturating_add(1);

            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if is_symlink_or_reparse_point(&meta) {
                skipped_symlinks = skipped_symlinks.saturating_add(1);
                continue;
            }
            let Some(file_name) = path.file_name().and_then(|name| name.to_str()) else {
                continue;
            };

            if meta.file_type().is_dir() {
                if file_name == ".git" {
                    continue;
                }
                if depth < MAX_SCAN_DEPTH {
                    queue.push_back((path, depth + 1));
                } else {
                    truncated = true;
                }
                continue;
            }

            if !meta.file_type().is_file() {
                continue;
            }

            let rel = match path.strip_prefix(&canonical_root) {
                Ok(rel_path) => portable_rel_path(rel_path),
                Err(_) => continue,
            };
            if rel.is_empty() {
                continue;
            }

            let lower = file_name.to_ascii_lowercase();
            if let Some(&canonical_header) = known_headers.get(&lower) {
                let list = header_matches.entry(canonical_header).or_default();
                if list.len() < MAX_MATCHES_PER_HEADER {
                    list.push(rel.clone());
                }
                let parent_rel = path
                    .parent()
                    .and_then(|parent| parent.strip_prefix(&canonical_root).ok())
                    .map(portable_rel_path)
                    .unwrap_or_default();
                include_dirs.insert(if parent_rel.is_empty() {
                    ".".to_owned()
                } else {
                    parent_rel
                });
            }

            if is_startup_file(file_name) && startup_files.len() < MAX_ITEMS_PER_CATEGORY {
                startup_files.push(rel.clone());
            }
            if is_linker_script(file_name) && linker_scripts.len() < MAX_ITEMS_PER_CATEGORY {
                linker_scripts.push(rel.clone());
            }
            if is_cmake_entrypoint(file_name) && cmake_files.len() < MAX_ITEMS_PER_CATEGORY {
                cmake_files.push(rel);
            }
        }
    }

    startup_files.sort();
    linker_scripts.sort();
    cmake_files.sort();

    for paths in header_matches.values_mut() {
        paths.sort();
    }

    let release_outcome = detect_external_sdk_autosar_release(&canonical_root, &header_matches);

    let required_set = required_header_names_for_plan(plan);
    let mut required_headers = Vec::new();
    let mut optional_headers = Vec::new();
    let mut missing_required_headers = Vec::new();

    for &(header, module) in &STANDARD_MCAL_AND_PLATFORM_HEADERS {
        let paths = header_matches.remove(header).unwrap_or_default();
        let found = !paths.is_empty();
        let required = required_set.contains(header);
        if required && !found {
            missing_required_headers.push(header.to_owned());
        }
        let entry = SdkHeaderProbeEntry {
            header: header.to_owned(),
            module: module.to_owned(),
            required,
            found,
            relative_paths: paths,
        };
        if required {
            required_headers.push(entry);
        } else {
            optional_headers.push(entry);
        }
    }

    let discovered_include_dirs: Vec<String> = include_dirs.into_iter().collect();
    let found_header = |name: &str| {
        optional_headers
            .iter()
            .chain(&required_headers)
            .any(|entry| entry.header == name && entry.found)
    };
    let effective_ar_minor = options.external_mcal_ar_minor.or(release_outcome.detected);
    let isolation = SeamIsolationConfig {
        external_can_mcal: found_header("Can_Cfg.h"),
        external_comstack_cfg: found_header("ComStack_Cfg.h"),
        external_cantrcv: found_header("CanTrcv.h"),
        external_os: found_header("Os.h") || found_header("Os_Cfg.h"),
        external_mcal_ar_minor: effective_ar_minor,
    };
    let cmake_integration_snippet =
        render_cmake_integration_snippet(&sdk_root, &discovered_include_dirs, isolation);
    let release_blocks_readiness =
        release_outcome.diagnostic.is_some() && options.external_mcal_ar_minor.is_none();

    Ok(ExternalSdkProbeReport {
        schema: EXTERNAL_SDK_PROBE_SCHEMA.to_owned(),
        format_version: EXTERNAL_SDK_PROBE_FORMAT_VERSION,
        sdk_root,
        ready_for_config_only_build: missing_required_headers.is_empty()
            && !release_blocks_readiness,
        scanned_entries,
        skipped_symlinks,
        truncated,
        enabled_modules: enabled_modules_for_plan(plan),
        required_headers,
        optional_headers,
        missing_required_headers,
        detected_autosar_release: release_outcome
            .detected
            .map(|rel| rel.release_label().to_owned()),
        autosar_release_diagnostic: release_outcome.diagnostic,
        startup_files,
        linker_scripts,
        cmake_files,
        discovered_include_dirs,
        toolchains: probe_local_toolchains(settings),
        cmake_integration_snippet,
        boundary_notice: EXTERNAL_SDK_BOUNDARY_NOTICE.to_owned(),
    })
}

struct TempDirCleanup(PathBuf);

impl Drop for TempDirCleanup {
    fn drop(&mut self) {
        remove_dir_all_best_effort(&self.0);
    }
}

#[derive(Clone, Copy, Debug, Default)]
struct FallbackHeaderOptions {
    sdk_provides_std_types_h: bool,
    sdk_provides_comstack_types_h: bool,
    sdk_provides_cantrcv: bool,
    sdk_provides_os_h: bool,
    sdk_provides_can_general_types_h: bool,
    sdk_provides_lin_general_types_h: bool,
}

fn probe_found_header(probe: &ExternalSdkProbeReport, header_name: &str) -> bool {
    probe
        .optional_headers
        .iter()
        .chain(&probe.required_headers)
        .any(|entry| entry.header == header_name && entry.found)
}

fn isolation_config_for_probe(
    probe: &ExternalSdkProbeReport,
    options: ExternalSdkSeamOptions,
) -> SeamIsolationConfig {
    let detected = probe
        .detected_autosar_release
        .as_deref()
        .and_then(|label| match label {
            "4.4" => Some(ExternalMcalArMinor::R4_4),
            "4.7" => Some(ExternalMcalArMinor::R21_11),
            "4.10" => Some(ExternalMcalArMinor::R24_11),
            _ => None,
        });
    SeamIsolationConfig {
        external_can_mcal: probe_found_header(probe, "Can_Cfg.h"),
        external_comstack_cfg: probe_found_header(probe, "ComStack_Cfg.h"),
        external_cantrcv: probe_found_header(probe, "CanTrcv.h"),
        external_os: probe_found_header(probe, "Os.h") || probe_found_header(probe, "Os_Cfg.h"),
        external_mcal_ar_minor: options.external_mcal_ar_minor.or(detected),
    }
}

/// Stage pure target-neutral Apache-2.0 BSW/OS/common headers from embedded assets,
/// deliberately excluding host/FreeRTOS headers, wildcard `runtime/mcal/` headers, and all
/// external-SDK-owned MCAL/platform headers (`Platform_Types.h`, `Compiler.h`, `Can.h`,
/// `Fls.h`, `Gpt.h`, `Wdg.h`, `Dio.h`, `Adc.h`, `Pwm.h`, `Lin.h`) so the compiler must
/// resolve those strictly from the user's external chip SDK directory.
///
/// Only minimal audited BSW/GenData bridge headers (`Can_Version.h`, and optional
/// `Std_Types.h` / `ComStack_Types.h` / `Os.h` / `Can_GeneralTypes.h` / `Lin_GeneralTypes.h` +
/// `Lin_Version.h` when not provided by the external SDK) are staged as fallbacks for Apache-2.0
/// BSW headers.
fn stage_apache_bsw_fallback_headers(
    dest_dir: &Path,
    options: FallbackHeaderOptions,
) -> Result<(), LocalizedText> {
    fs::create_dir_all(dest_dir).map_err(|error| LocalizedText::from(error.to_string()))?;
    for asset in AssetInventory::embedded().entries() {
        let rel = asset.relative_path;
        let allowed_mcal_bridge = rel == "runtime/mcal/Can/include/Can_Version.h"
            || (!options.sdk_provides_can_general_types_h
                && rel == "runtime/mcal/Can/include/Can_GeneralTypes.h")
            || (!options.sdk_provides_lin_general_types_h
                && matches!(
                    rel,
                    "runtime/mcal/Lin/include/Lin_GeneralTypes.h"
                        | "runtime/mcal/Lin/include/Lin_Version.h"
                ));
        let eligible = rel.starts_with("runtime/common/include/")
            || rel.starts_with("runtime/os/include/")
            || (rel.starts_with("runtime/bsw/") && rel.contains("/include/"))
            || rel == "runtime/bsw/comm/Com/src/Com_Internal.h"
            || allowed_mcal_bridge;
        if options.sdk_provides_cantrcv && rel.starts_with("runtime/bsw/comm/CanTrcv/") {
            continue;
        }
        if !eligible || !rel.ends_with(".h") {
            continue;
        }
        let Some(file_name) = rel.rsplit('/').next() else {
            continue;
        };
        if file_name.ends_with("_MemMap.h")
            || SKIP_FALLBACK_BSW_HEADERS.contains(&file_name)
            || EXTERNAL_SDK_OWNED_HEADERS.contains(&file_name)
        {
            continue;
        }
        if options.sdk_provides_std_types_h && file_name == "Std_Types.h" {
            continue;
        }
        if options.sdk_provides_comstack_types_h
            && matches!(file_name, "ComStack_Types.h" | "ComStack_Version.h")
        {
            continue;
        }
        if options.sdk_provides_os_h && matches!(file_name, "Os_Types.h" | "Os_Version.h") {
            continue;
        }
        fs::write(dest_dir.join(file_name), asset.bytes)
            .map_err(|error| LocalizedText::from(error.to_string()))?;
    }
    if !options.sdk_provides_os_h {
        fs::write(dest_dir.join("Os.h"), MINIMAL_VENDOR_OS_H.as_bytes())
            .map_err(|error| LocalizedText::from(error.to_string()))?;
    }
    Ok(())
}

fn render_seam_wrapper_cmake(required_headers: &[String]) -> (String, String) {
    let mut probe_c = String::from(
        "/* Generated in temporary verification sandbox to check required external SDK headers. */\n",
    );
    for header in required_headers {
        probe_c.push_str(&format!("#include \"{header}\"\n"));
    }
    probe_c.push_str("typedef int autra_external_sdk_seam_non_empty;\n");

    let wrapper_cmake = r#"cmake_minimum_required(VERSION 3.20)
project(autra_external_sdk_seam_verify LANGUAGES C)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

include("${CMAKE_CURRENT_SOURCE_DIR}/gendata/autra_gendata.cmake")

add_library(autra_external_sdk_seam_probe OBJECT
  "${CMAKE_CURRENT_SOURCE_DIR}/autra_sdk_seam_check.c"
)
target_link_libraries(autra_external_sdk_seam_probe PRIVATE autra_gendata_headers)
if(MSVC)
  set_target_properties(autra_external_sdk_seam_probe PROPERTIES C_STANDARD 11 C_STANDARD_REQUIRED ON)
elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" AND
       CMAKE_C_COMPILER_ID STREQUAL CMAKE_MATCH_0)
  # Require a full ID match to exclude other frontends such as ARMClang.
  target_compile_options(autra_external_sdk_seam_probe PRIVATE -std=c99 -Wall -Wextra)
  if(AUTRA_GENDATA_WERROR)
    target_compile_options(autra_external_sdk_seam_probe PRIVATE -Werror)
  endif()
endif()

add_custom_target(autra_external_sdk_verify
  DEPENDS autra_gendata autra_external_sdk_seam_probe
)
"#
    .to_owned();

    (wrapper_cmake, probe_c)
}

/// Run a real CMake + C99 compilation check of the project's `Config-Only` (`GenData`) layer
/// against the user's external chip SDK directory in an isolated temporary directory.
pub fn verify_external_sdk_config_only_build(
    workspace: &Workspace,
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
    sdk_dir: &Path,
    settings: &ExecutionSettings,
    owner: &ProcessOwner,
) -> Result<ExternalSdkBuildReport, LocalizedText> {
    verify_external_sdk_config_only_build_with_options(
        workspace,
        plan,
        target,
        sdk_dir,
        settings,
        owner,
        ExternalSdkSeamOptions::default(),
    )
}

/// Run a real CMake + C99 compilation check of the project's `Config-Only` (`GenData`) layer
/// against the user's external chip SDK directory with optional explicit seam overrides.
pub fn verify_external_sdk_config_only_build_with_options(
    workspace: &Workspace,
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
    sdk_dir: &Path,
    settings: &ExecutionSettings,
    owner: &ProcessOwner,
    options: ExternalSdkSeamOptions,
) -> Result<ExternalSdkBuildReport, LocalizedText> {
    let temp_root = std::env::temp_dir();
    verify_external_sdk_config_only_build_internal(
        &ExternalSdkVerifyContext {
            workspace,
            plan,
            target,
            settings,
            owner,
        },
        sdk_dir,
        ExternalSdkVerifyRunOptions {
            seam: options,
            temp_root: &temp_root,
            cmake: handoff::CmakeRunOptions::default(),
        },
    )
}

struct ExternalSdkVerifyContext<'a> {
    workspace: &'a Workspace,
    plan: &'a ValidatedIntegrationPlan,
    target: BuildTarget,
    settings: &'a ExecutionSettings,
    owner: &'a ProcessOwner,
}

struct ExternalSdkVerifyRunOptions<'a> {
    seam: ExternalSdkSeamOptions,
    temp_root: &'a Path,
    cmake: handoff::CmakeRunOptions,
}

fn stage_external_sdk_verify_workspace(
    ctx: &ExternalSdkVerifyContext<'_>,
    probe: &ExternalSdkProbeReport,
    isolation: &SeamIsolationConfig,
    temp_root: &Path,
) -> Result<(TempDirCleanup, PathBuf, PathBuf, PathBuf, PathBuf, u32), LocalizedText> {
    let prepared = prepare_ecu_project_for_workspace_with_options(
        ctx.workspace,
        ctx.plan,
        ctx.target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::ConfigOnly,
            handoff: false,
            with_app_tests: false,
        },
    )
    .map_err(|diagnostics| {
        let joined = diagnostics
            .into_iter()
            .map(|diag| diag.code)
            .collect::<Vec<_>>()
            .join(", ");
        LocalizedText::from(format!(
            "Failed to prepare Config-Only GenData package: {joined}"
        ))
    })?;

    let stage_root =
        output::reserve_directory(temp_root, "autra-sdk-verify", OsStr::new("private"))?;
    let cleanup = TempDirCleanup(stage_root.clone());

    let wrapper_dir = stage_root.join("verify");
    let gendata_dir = wrapper_dir.join("gendata");
    let build_dir = stage_root.join("build");
    let bsw_fallback_dir = stage_root.join("autra-bsw-headers");

    let files = prepared.into_files();
    let compiled_units = u32::try_from(
        files
            .iter()
            .filter(|(path, _)| {
                path.starts_with("generated/src/")
                    && path.ends_with(".c")
                    && !(isolation.external_cantrcv && path == "generated/src/CanTrcv_PBcfg.c")
                    && !(isolation.external_os && path == "generated/src/Rte_OsService.c")
            })
            .count(),
    )
    .unwrap_or(u32::MAX);

    for (rel_path, bytes) in files {
        let dest = gendata_dir.join(&rel_path);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|error| LocalizedText::from(error.to_string()))?;
        }
        fs::write(&dest, &bytes).map_err(|error| LocalizedText::from(error.to_string()))?;
    }

    let fallback_options = FallbackHeaderOptions {
        sdk_provides_std_types_h: probe_found_header(probe, "Std_Types.h"),
        sdk_provides_comstack_types_h: probe_found_header(probe, "ComStack_Types.h"),
        sdk_provides_cantrcv: isolation.external_cantrcv,
        sdk_provides_os_h: probe_found_header(probe, "Os.h"),
        sdk_provides_can_general_types_h: probe_found_header(probe, "Can_GeneralTypes.h"),
        sdk_provides_lin_general_types_h: probe_found_header(probe, "Lin_GeneralTypes.h"),
    };
    stage_apache_bsw_fallback_headers(&bsw_fallback_dir, fallback_options)?;

    let required_header_names: Vec<String> = probe
        .required_headers
        .iter()
        .map(|entry| entry.header.clone())
        .collect();
    let (wrapper_cmake, seam_probe_c) = render_seam_wrapper_cmake(&required_header_names);
    fs::write(wrapper_dir.join("CMakeLists.txt"), wrapper_cmake.as_bytes())
        .map_err(|error| LocalizedText::from(error.to_string()))?;
    fs::write(
        wrapper_dir.join("autra_sdk_seam_check.c"),
        seam_probe_c.as_bytes(),
    )
    .map_err(|error| LocalizedText::from(error.to_string()))?;

    Ok((
        cleanup,
        stage_root,
        wrapper_dir,
        build_dir,
        bsw_fallback_dir,
        compiled_units,
    ))
}

fn verify_external_sdk_config_only_build_internal(
    ctx: &ExternalSdkVerifyContext<'_>,
    sdk_dir: &Path,
    run: ExternalSdkVerifyRunOptions<'_>,
) -> Result<ExternalSdkBuildReport, LocalizedText> {
    let started = Instant::now();
    let probe = probe_external_sdk_with_options(ctx.plan, sdk_dir, Some(ctx.settings), run.seam)?;
    if !probe.missing_required_headers.is_empty() {
        let missing = probe.missing_required_headers.join(", ");
        return Ok(ExternalSdkBuildReport {
            passed: false,
            sdk_root: probe.sdk_root,
            stage: ExternalSdkVerifyStage::Probe,
            duration_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
            compiled_units: 0,
            missing_required_headers: probe.missing_required_headers,
            summary: format!("Missing required external SDK header(s): {missing}"),
            log: format!(
                "External SDK probe blocked Config-Only build verification.\nMissing required header(s): {missing}"
            ),
            boundary_notice: EXTERNAL_SDK_BOUNDARY_NOTICE.to_owned(),
        });
    }
    if run.seam.external_mcal_ar_minor.is_none()
        && let Some(release_diag) = &probe.autosar_release_diagnostic
    {
        return Ok(ExternalSdkBuildReport {
            passed: false,
            sdk_root: probe.sdk_root,
            stage: ExternalSdkVerifyStage::Probe,
            duration_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
            compiled_units: 0,
            missing_required_headers: Vec::new(),
            summary: release_diag.clone(),
            log: format!(
                "External SDK probe blocked Config-Only build verification.\n{release_diag}"
            ),
            boundary_notice: EXTERNAL_SDK_BOUNDARY_NOTICE.to_owned(),
        });
    }

    let isolation = isolation_config_for_probe(&probe, run.seam);
    let (_cleanup, stage_root, wrapper_dir, build_dir, bsw_fallback_dir, compiled_units) =
        match stage_external_sdk_verify_workspace(ctx, &probe, &isolation, run.temp_root) {
            Ok(staged) => staged,
            Err(error) => {
                return Ok(ExternalSdkBuildReport {
                    passed: false,
                    sdk_root: probe.sdk_root,
                    stage: ExternalSdkVerifyStage::Stage,
                    duration_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
                    compiled_units: 0,
                    missing_required_headers: Vec::new(),
                    summary:
                        "Failed to prepare temporary build files before configuration; see log."
                            .to_owned(),
                    log: error.to_string(),
                    boundary_notice: EXTERNAL_SDK_BOUNDARY_NOTICE.to_owned(),
                });
            }
        };

    let sdk_root_path = PathBuf::from(&probe.sdk_root);
    let sdk_include_arg = probe
        .discovered_include_dirs
        .iter()
        .map(|rel| {
            let full = if rel == "." {
                sdk_root_path.clone()
            } else {
                sdk_root_path.join(rel)
            };
            cmake_escaped_path(&normalize_display_path(&full))
        })
        .collect::<Vec<_>>()
        .join(";");

    let mut extra_args: Vec<OsString> = Vec::new();
    extra_args.push(OsString::from(format!(
        "-DAUTRA_EXTERNAL_SDK_DIR={}",
        cmake_escaped_path(&probe.sdk_root)
    )));
    if !sdk_include_arg.is_empty() {
        extra_args.push(OsString::from(format!(
            "-DAUTRA_EXTERNAL_SDK_INCLUDE_DIRS={sdk_include_arg}"
        )));
    }
    extra_args.push(OsString::from(format!(
        "-DAUTRA_BSW_INCLUDE_DIRS={}",
        cmake_escaped_path(&normalize_display_path(&bsw_fallback_dir))
    )));
    if isolation.external_can_mcal {
        extra_args.push(OsString::from("-DAUTRA_EXTERNAL_CAN_MCAL=ON"));
    }
    if isolation.external_comstack_cfg {
        extra_args.push(OsString::from("-DAUTRA_EXTERNAL_COMSTACK_CFG=ON"));
    }
    if isolation.external_cantrcv {
        extra_args.push(OsString::from("-DAUTRA_EXTERNAL_CANTRCV=ON"));
    }
    if isolation.external_os {
        extra_args.push(OsString::from("-DAUTRA_EXTERNAL_OS=ON"));
    }
    if let Some(minor) = isolation
        .external_mcal_ar_minor
        .and_then(ExternalMcalArMinor::cmake_minor_arg)
    {
        extra_args.push(OsString::from(format!(
            "-DAUTRA_EXTERNAL_MCAL_AR_MINOR={minor}"
        )));
    }

    let cmake_result = handoff::run_cmake_build_staged(
        &handoff::CmakeBuildRequest {
            project: &wrapper_dir,
            build_dir: &build_dir,
            targets: &["autra_external_sdk_verify"],
            extra_configure_args: &extra_args,
            settings: ctx.settings,
            private: &stage_root,
            owner: ctx.owner,
        },
        run.cmake,
    );
    report_from_cmake_result(
        probe.sdk_root,
        u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        compiled_units,
        cmake_result,
    )
}

fn report_from_cmake_result(
    sdk_root: String,
    duration_ms: u64,
    compiled_units: u32,
    cmake_result: Result<String, handoff::CmakeStepFailure>,
) -> Result<ExternalSdkBuildReport, LocalizedText> {
    match cmake_result {
        Ok(log) => Ok(ExternalSdkBuildReport {
            passed: true,
            sdk_root,
            stage: ExternalSdkVerifyStage::Passed,
            duration_ms,
            compiled_units,
            missing_required_headers: Vec::new(),
            summary: format!(
                "Config-Only GenData CMake seam compiled {compiled_units} unit(s) cleanly against external SDK headers."
            ),
            log,
            boundary_notice: EXTERNAL_SDK_BOUNDARY_NOTICE.to_owned(),
        }),
        Err(failure) if failure.cancelled => Err(failure.summary),
        Err(failure) => {
            let (stage, summary) = match failure.step {
                handoff::CmakeStep::Stage => (
                    ExternalSdkVerifyStage::Stage,
                    "External SDK build verification could not be completed cleanly; see log.",
                ),
                handoff::CmakeStep::Configure => (
                    ExternalSdkVerifyStage::Configure,
                    "CMake configuration failed before compilation started; see log.",
                ),
                handoff::CmakeStep::Build => (
                    ExternalSdkVerifyStage::Build,
                    "Config-Only GenData compilation against external SDK failed; see compiler log.",
                ),
            };
            Ok(ExternalSdkBuildReport {
                passed: false,
                sdk_root,
                stage,
                duration_ms,
                compiled_units: 0,
                missing_required_headers: Vec::new(),
                summary: summary.to_owned(),
                log: failure.full_log,
                boundary_notice: EXTERNAL_SDK_BOUNDARY_NOTICE.to_owned(),
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fallback_staging_excludes_all_mcal_driver_and_callback_headers() {
        let dir = output::reserve_directory(
            &std::env::temp_dir(),
            "autra-sdk-fallback-isolation",
            OsStr::new("private"),
        )
        .unwrap();
        let _cleanup = TempDirCleanup(dir.clone());

        let default_dir = dir.join("default");
        stage_apache_bsw_fallback_headers(&default_dir, FallbackHeaderOptions::default()).unwrap();

        for forbidden in [
            "Platform_Types.h",
            "Compiler.h",
            "Can.h",
            "Can_CfgTypes.h",
            "Fls.h",
            "Fls_Version.h",
            "Gpt.h",
            "Gpt_Version.h",
            "Wdg.h",
            "Wdg_Version.h",
            "Dio.h",
            "Dio_Cbk.h",
            "Dio_Version.h",
            "Adc.h",
            "Adc_Cbk.h",
            "Adc_Version.h",
            "Pwm.h",
            "Pwm_Cbk.h",
            "Pwm_Version.h",
            "Lin.h",
            "Lin_Cbk.h",
        ] {
            assert!(
                !default_dir.join(forbidden).exists(),
                "fallback directory must never stage MCAL/platform header {forbidden}"
            );
        }
        assert!(default_dir.join("Can_Version.h").is_file());
        assert!(default_dir.join("Can_GeneralTypes.h").is_file());
        assert!(default_dir.join("Lin_GeneralTypes.h").is_file());
        assert!(default_dir.join("Lin_Version.h").is_file());
        assert!(default_dir.join("Os.h").is_file());
        assert!(default_dir.join("Std_Types.h").is_file());

        // When the external SDK provides Std_Types.h / ComStack_Types.h / Os.h /
        // Can_GeneralTypes.h / Lin_GeneralTypes.h, fallback staging omits those bridge headers
        // so external versions take precedence.
        let external_dir = dir.join("external-provided");
        stage_apache_bsw_fallback_headers(
            &external_dir,
            FallbackHeaderOptions {
                sdk_provides_std_types_h: true,
                sdk_provides_comstack_types_h: true,
                sdk_provides_cantrcv: false,
                sdk_provides_os_h: true,
                sdk_provides_can_general_types_h: true,
                sdk_provides_lin_general_types_h: true,
            },
        )
        .unwrap();
        assert!(!external_dir.join("Std_Types.h").exists());
        assert!(!external_dir.join("ComStack_Types.h").exists());
        assert!(!external_dir.join("ComStack_Version.h").exists());
        assert!(!external_dir.join("Os.h").exists());
        assert!(!external_dir.join("Os_Types.h").exists());
        assert!(!external_dir.join("Os_Version.h").exists());
        assert!(!external_dir.join("Can_GeneralTypes.h").exists());
        assert!(!external_dir.join("Lin_GeneralTypes.h").exists());
        assert!(!external_dir.join("Lin_Version.h").exists());
        assert!(external_dir.join("Can_Version.h").is_file());
    }

    #[test]
    fn parses_standard_and_alias_autosar_release_macros_ignoring_comments() {
        let src = r#"
/* #define STD_AR_RELEASE_MAJOR_VERSION 3U
   #define STD_AR_RELEASE_MINOR_VERSION 2U */
// #define STD_TYPES_AR_RELEASE_MINOR_VERSION 5U
#define STD_AR_RELEASE_MAJOR_VERSION (4U)
# define STD_AR_RELEASE_MINOR_VERSION \
    0x07u // R21-11
#define STD_AR_RELEASE_MINOR_VERSION AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION
"#;
        let found = extract_autosar_releases_from_header_source(src, &["STD_TYPES", "STD"]);
        assert_eq!(found, BTreeSet::from([(4, 7)]));
    }

    #[test]
    fn seam_wrapper_cmake_guards_compiler_id_and_werror_like_autra_gendata() {
        let (cmake, _) = render_seam_wrapper_cmake(&["Platform_Types.h".to_owned()]);
        assert!(cmake.contains(r#"CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang""#));
        assert!(cmake.contains("CMAKE_C_COMPILER_ID STREQUAL CMAKE_MATCH_0"));
        assert!(cmake.contains("if(AUTRA_GENDATA_WERROR)"));
        assert!(!cmake.contains("else()\n  target_compile_options"));
    }

    fn setup_minimal_external_sdk_verify_fixture() -> (
        TempDirCleanup,
        PathBuf,
        Workspace,
        ValidatedIntegrationPlan,
        PathBuf,
    ) {
        let root = output::reserve_directory(
            &std::env::temp_dir(),
            "autra-sdk-stage-unit",
            OsStr::new("private"),
        )
        .unwrap();
        let cleanup = TempDirCleanup(root.clone());
        let project_dir = root.join("project");
        fs::create_dir_all(&project_dir).unwrap();
        let mut workspace = Workspace::create(&project_dir, "SdkStageUnitEcu").unwrap();
        workspace.save().unwrap();
        let plan = workspace.saved_integration_plan().unwrap();

        let sdk_dir = root.join("sdk");
        let inc_dir = sdk_dir.join("include");
        fs::create_dir_all(&inc_dir).unwrap();
        let initial_probe = probe_external_sdk(&plan, &sdk_dir, None).unwrap();
        for req in &initial_probe.required_headers {
            let content = match req.header.as_str() {
                "Platform_Types.h" => {
                    "#ifndef PLATFORM_TYPES_H\n#define PLATFORM_TYPES_H\n#define PLATFORM_AR_RELEASE_MAJOR_VERSION 4U\n#define PLATFORM_AR_RELEASE_MINOR_VERSION 10U\n#endif\n"
                }
                "Compiler.h" => {
                    "#ifndef COMPILER_H\n#define COMPILER_H\n#define COMPILER_AR_RELEASE_MAJOR_VERSION 4U\n#define COMPILER_AR_RELEASE_MINOR_VERSION 10U\n#endif\n"
                }
                _ => "/* stub header */\n",
            };
            fs::write(inc_dir.join(&req.header), content).unwrap();
        }
        let ready = probe_external_sdk(&plan, &sdk_dir, None).unwrap();
        assert!(
            ready.ready_for_config_only_build,
            "fixture SDK must be probe-ready, missing: {:?}, release diag: {:?}",
            ready.missing_required_headers, ready.autosar_release_diagnostic
        );
        (cleanup, root, workspace, plan, sdk_dir)
    }

    fn test_execution_settings() -> ExecutionSettings {
        ExecutionSettings {
            compiler: PathBuf::from("cc"),
            objdump: PathBuf::from("objdump"),
            git: PathBuf::from("git"),
            python: PathBuf::from("python3"),
            cmake: None,
            ninja: None,
        }
    }

    #[cfg(unix)]
    fn write_executable_fake_cmake(dir: &Path, name: &str, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let script_path = dir.join(name);
        fs::write(&script_path, body).unwrap();
        fs::set_permissions(&script_path, fs::Permissions::from_mode(0o755)).unwrap();
        script_path
    }

    #[test]
    fn verify_stage_failure_returns_stage_report_with_zero_units() {
        let (_cleanup, root, workspace, plan, sdk_dir) =
            setup_minimal_external_sdk_verify_fixture();
        // Passing a regular file as temp_root causes output::reserve_directory to fail in Stage.
        let blocking_file = root.join("not-a-directory");
        fs::write(&blocking_file, b"file").unwrap();
        let settings = test_execution_settings();
        let owner = ProcessOwner::new().unwrap();

        let report = verify_external_sdk_config_only_build_internal(
            &ExternalSdkVerifyContext {
                workspace: &workspace,
                plan: &plan,
                target: BuildTarget::LinuxX64ControlledV1,
                settings: &settings,
                owner: &owner,
            },
            &sdk_dir,
            ExternalSdkVerifyRunOptions {
                seam: ExternalSdkSeamOptions::default(),
                temp_root: &blocking_file,
                cmake: handoff::CmakeRunOptions {
                    cmake_override: None,
                    configure_timeout: std::time::Duration::from_secs(30),
                    build_timeout: std::time::Duration::from_secs(30),
                },
            },
        )
        .unwrap();

        assert!(!report.passed);
        assert_eq!(report.stage, ExternalSdkVerifyStage::Stage);
        assert_eq!(report.compiled_units, 0);
        assert!(!report.log.trim().is_empty());
        assert!(!report.summary.contains("compilation"));
    }

    #[test]
    fn verify_missing_cmake_returns_configure_stage_without_build_failure() {
        let (_cleanup, root, workspace, plan, sdk_dir) =
            setup_minimal_external_sdk_verify_fixture();
        let temp_root = root.join("tmp");
        fs::create_dir_all(&temp_root).unwrap();
        let settings = test_execution_settings();
        let owner = ProcessOwner::new().unwrap();

        let report = verify_external_sdk_config_only_build_internal(
            &ExternalSdkVerifyContext {
                workspace: &workspace,
                plan: &plan,
                target: BuildTarget::LinuxX64ControlledV1,
                settings: &settings,
                owner: &owner,
            },
            &sdk_dir,
            ExternalSdkVerifyRunOptions {
                seam: ExternalSdkSeamOptions::default(),
                temp_root: &temp_root,
                cmake: handoff::CmakeRunOptions {
                    cmake_override: Some(Err(crate::product_message!(
                        "backend.target.cmake_missing"
                    ))),
                    configure_timeout: std::time::Duration::from_secs(30),
                    build_timeout: std::time::Duration::from_secs(30),
                },
            },
        )
        .unwrap();

        assert!(!report.passed);
        assert_eq!(report.stage, ExternalSdkVerifyStage::Configure);
        assert_eq!(report.compiled_units, 0);
        assert!(
            report.log.contains("CMake") || report.log.contains("cmake"),
            "missing CMake report log must preserve tool error: {}",
            report.log
        );
    }

    #[cfg(unix)]
    #[test]
    fn verify_nontypical_configure_failure_preserves_full_over_8kib_stderr() {
        let (_cleanup, root, workspace, plan, sdk_dir) =
            setup_minimal_external_sdk_verify_fixture();
        let temp_root = root.join("tmp");
        fs::create_dir_all(&temp_root).unwrap();
        // Emits > 12 KiB on stderr WITHOUT "CMake Error" or "Configuring incomplete" keywords.
        let fake_cmake = write_executable_fake_cmake(
            &root,
            "fake-cmake-configure-fail.sh",
            r#"#!/bin/sh
echo "FIRST_CONFIGURE_ERR_MARKER_1171" >&2
i=0
while [ "$i" -lt 260 ]; do
  echo "configure_padding_line_${i}_0123456789abcdef0123456789abcdef0123456789" >&2
  i=$((i + 1))
done
echo "LAST_CONFIGURE_ERR_MARKER_1171" >&2
exit 1
"#,
        );
        let settings = test_execution_settings();
        let owner = ProcessOwner::new().unwrap();

        let report = verify_external_sdk_config_only_build_internal(
            &ExternalSdkVerifyContext {
                workspace: &workspace,
                plan: &plan,
                target: BuildTarget::LinuxX64ControlledV1,
                settings: &settings,
                owner: &owner,
            },
            &sdk_dir,
            ExternalSdkVerifyRunOptions {
                seam: ExternalSdkSeamOptions::default(),
                temp_root: &temp_root,
                cmake: handoff::CmakeRunOptions {
                    cmake_override: Some(Ok(fake_cmake)),
                    configure_timeout: std::time::Duration::from_secs(30),
                    build_timeout: std::time::Duration::from_secs(30),
                },
            },
        )
        .unwrap();

        assert!(!report.passed);
        assert_eq!(report.stage, ExternalSdkVerifyStage::Configure);
        assert_eq!(report.compiled_units, 0);
        assert!(
            report.log.contains("FIRST_CONFIGURE_ERR_MARKER_1171"),
            "configure report.log lost first line (> 8 KiB stderr truncated): len={}",
            report.log.len()
        );
        assert!(
            report.log.contains("LAST_CONFIGURE_ERR_MARKER_1171"),
            "configure report.log missing last line: len={}",
            report.log.len()
        );
    }

    #[cfg(unix)]
    #[test]
    fn verify_configure_timeout_returns_configure_stage() {
        let (_cleanup, root, workspace, plan, sdk_dir) =
            setup_minimal_external_sdk_verify_fixture();
        let temp_root = root.join("tmp");
        fs::create_dir_all(&temp_root).unwrap();
        let fake_cmake = write_executable_fake_cmake(
            &root,
            "fake-cmake-configure-timeout.sh",
            r#"#!/bin/sh
echo "CONFIGURE_TIMEOUT_MARKER_1171" >&2
sleep 5
exit 0
"#,
        );
        let settings = test_execution_settings();
        let owner = ProcessOwner::new().unwrap();

        let report = verify_external_sdk_config_only_build_internal(
            &ExternalSdkVerifyContext {
                workspace: &workspace,
                plan: &plan,
                target: BuildTarget::LinuxX64ControlledV1,
                settings: &settings,
                owner: &owner,
            },
            &sdk_dir,
            ExternalSdkVerifyRunOptions {
                seam: ExternalSdkSeamOptions::default(),
                temp_root: &temp_root,
                cmake: handoff::CmakeRunOptions {
                    cmake_override: Some(Ok(fake_cmake)),
                    configure_timeout: std::time::Duration::from_millis(250),
                    build_timeout: std::time::Duration::from_secs(30),
                },
            },
        )
        .unwrap();

        assert!(!report.passed);
        assert_eq!(report.stage, ExternalSdkVerifyStage::Configure);
        assert_eq!(report.compiled_units, 0);
        assert!(
            report.log.contains("Timeout") || report.log.contains("TimedOut"),
            "timeout report.log must record timeout status: {}",
            report.log
        );
        assert!(
            report.log.contains("CONFIGURE_TIMEOUT_MARKER_1171"),
            "timeout report.log must preserve captured stderr: {}",
            report.log
        );
    }

    #[cfg(unix)]
    #[test]
    fn verify_build_failure_preserves_full_over_8kib_stderr() {
        let (_cleanup, root, workspace, plan, sdk_dir) =
            setup_minimal_external_sdk_verify_fixture();
        let temp_root = root.join("tmp");
        fs::create_dir_all(&temp_root).unwrap();
        let fake_cmake = write_executable_fake_cmake(
            &root,
            "fake-cmake-build-fail.sh",
            r#"#!/bin/sh
if [ "$1" = "--build" ]; then
  echo "FIRST_BUILD_ERR_MARKER_1171: Can_PBcfg.c:42: error: undeclared Can_ConfigType" >&2
  i=0
  while [ "$i" -lt 260 ]; do
    echo "build_padding_line_${i}_0123456789abcdef0123456789abcdef0123456789" >&2
    i=$((i + 1))
  done
  echo "LAST_BUILD_ERR_MARKER_1171" >&2
  exit 1
fi
echo "CONFIGURE_OK_MARKER_1171"
exit 0
"#,
        );
        let settings = test_execution_settings();
        let owner = ProcessOwner::new().unwrap();

        let report = verify_external_sdk_config_only_build_internal(
            &ExternalSdkVerifyContext {
                workspace: &workspace,
                plan: &plan,
                target: BuildTarget::LinuxX64ControlledV1,
                settings: &settings,
                owner: &owner,
            },
            &sdk_dir,
            ExternalSdkVerifyRunOptions {
                seam: ExternalSdkSeamOptions::default(),
                temp_root: &temp_root,
                cmake: handoff::CmakeRunOptions {
                    cmake_override: Some(Ok(fake_cmake)),
                    configure_timeout: std::time::Duration::from_secs(30),
                    build_timeout: std::time::Duration::from_secs(30),
                },
            },
        )
        .unwrap();

        assert!(!report.passed);
        assert_eq!(report.stage, ExternalSdkVerifyStage::Build);
        assert_eq!(report.compiled_units, 0);
        assert!(
            report.log.contains("CONFIGURE_OK_MARKER_1171"),
            "build report.log should retain configure stdout"
        );
        assert!(
            report.log.contains("FIRST_BUILD_ERR_MARKER_1171"),
            "build report.log lost first error line (> 8 KiB stderr truncated): len={}",
            report.log.len()
        );
        assert!(
            report.log.contains("LAST_BUILD_ERR_MARKER_1171"),
            "build report.log missing last error line: len={}",
            report.log.len()
        );
    }

    #[cfg(unix)]
    #[test]
    fn verify_pre_launch_build_expiry_returns_stage_not_build_failure() {
        let (_cleanup, root, workspace, plan, sdk_dir) =
            setup_minimal_external_sdk_verify_fixture();
        let temp_root = root.join("tmp");
        fs::create_dir_all(&temp_root).unwrap();
        let fake_cmake = write_executable_fake_cmake(
            &root,
            "fake-cmake-ok-configure.sh",
            r#"#!/bin/sh
if [ "$1" = "--build" ]; then
  echo "SHOULD_NEVER_LAUNCH_BUILD_1184" >&2
  exit 1
fi
echo "CONFIGURE_OK_PRE_LAUNCH_1184"
exit 0
"#,
        );
        let settings = test_execution_settings();
        let owner = ProcessOwner::new().unwrap();

        // Configure succeeds, then build_timeout = ZERO triggers expired_before_launch before
        // `cmake --build` ever spawns -> must report Stage (never Build / compilation failed).
        let report = verify_external_sdk_config_only_build_internal(
            &ExternalSdkVerifyContext {
                workspace: &workspace,
                plan: &plan,
                target: BuildTarget::LinuxX64ControlledV1,
                settings: &settings,
                owner: &owner,
            },
            &sdk_dir,
            ExternalSdkVerifyRunOptions {
                seam: ExternalSdkSeamOptions::default(),
                temp_root: &temp_root,
                cmake: handoff::CmakeRunOptions {
                    cmake_override: Some(Ok(fake_cmake)),
                    configure_timeout: std::time::Duration::from_secs(30),
                    build_timeout: std::time::Duration::ZERO,
                },
            },
        )
        .unwrap();

        assert!(!report.passed);
        assert_eq!(report.stage, ExternalSdkVerifyStage::Stage);
        assert_eq!(report.compiled_units, 0);
        assert!(report.log.contains("CONFIGURE_OK_PRE_LAUNCH_1184"));
        assert!(!report.log.contains("SHOULD_NEVER_LAUNCH_BUILD_1184"));
        assert!(
            !report
                .summary
                .contains("compilation against external SDK failed"),
            "pre-launch failure must not claim compilation failed: {}",
            report.summary
        );
    }

    #[test]
    fn zero_exit_unreadable_log_and_wait_failure_report_stage_not_build_failure() {
        use crate::execution::{ProcessResult, ProcessStatus};

        let root = output::reserve_directory(
            &std::env::temp_dir(),
            "autra-sdk-report-stage-mapping",
            OsStr::new("private"),
        )
        .unwrap();
        let _cleanup = TempDirCleanup(root.clone());

        // 1. Zero-exit build with unreadable stdout stream -> Stage (never Build / compilation failed)
        let unreadable_stdout = root.join("stdout-dir");
        fs::create_dir_all(&unreadable_stdout).unwrap();
        let readable_stderr = root.join("stderr.log");
        fs::write(&readable_stderr, b"BUILD_STDERR_READABLE_1184\n").unwrap();

        let log_read_failure = handoff::finalize_captured_process_result(
            "[\"cmake\", \"--build\"]",
            "/tmp",
            &unreadable_stdout,
            &readable_stderr,
            Ok(ProcessResult {
                scope: "test".to_owned(),
                pid: 1,
                pgid: None,
                exit_code: Some(0),
                status: ProcessStatus::Exited,
                stdout: unreadable_stdout.clone(),
                stderr: readable_stderr.clone(),
                descendants_reclaimed: true,
            }),
        )
        .unwrap_err();
        let log_read_report = report_from_cmake_result(
            "/opt/vendor/sdk".to_owned(),
            15,
            6,
            Err(handoff::map_build_capture_failure(
                "CFG_OK_1184",
                log_read_failure,
            )),
        )
        .unwrap();
        assert!(!log_read_report.passed);
        assert_eq!(log_read_report.stage, ExternalSdkVerifyStage::Stage);
        assert_eq!(log_read_report.compiled_units, 0);
        assert!(!log_read_report.summary.contains("compilation"));
        assert!(log_read_report.log.contains("failed to read stdout log"));
        assert!(log_read_report.log.contains("BUILD_STDERR_READABLE_1184"));

        // 2. process.wait() error -> Stage (never Build / compilation failed), keeping captured logs
        let wait_stdout = root.join("wait-stdout.log");
        let wait_stderr = root.join("wait-stderr.log");
        fs::write(&wait_stdout, b"PARTIAL_WAIT_OUT_1184\n").unwrap();
        fs::write(&wait_stderr, b"PARTIAL_WAIT_ERR_1184\n").unwrap();
        let wait_failure = handoff::finalize_captured_process_result(
            "[\"cmake\", \"--build\"]",
            "/tmp",
            &wait_stdout,
            &wait_stderr,
            Err(crate::product_message!(
                "backend.execution.already_completed"
            )),
        )
        .unwrap_err();
        let wait_report = report_from_cmake_result(
            "/opt/vendor/sdk".to_owned(),
            20,
            6,
            Err(handoff::map_build_capture_failure(
                "CFG_OK_1184",
                wait_failure,
            )),
        )
        .unwrap();
        assert!(!wait_report.passed);
        assert_eq!(wait_report.stage, ExternalSdkVerifyStage::Stage);
        assert_eq!(wait_report.compiled_units, 0);
        assert!(!wait_report.summary.contains("compilation"));
        assert!(wait_report.log.contains("PARTIAL_WAIT_OUT_1184"));
        assert!(wait_report.log.contains("PARTIAL_WAIT_ERR_1184"));
    }
}
