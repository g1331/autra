// Generation and integration report PlanDiagnostic instead of panicking and
// render each output once; core/clippy.toml lists the disallowed text patching.
#![deny(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::disallowed_methods,
    clippy::disallowed_macros
)]

use crate::Workspace;
use crate::arxml::DeliveryMode;
use crate::generator;
use crate::generator::delivery::{
    ApplicationSlotDescriptor, HandoffMetadata, NativeGuard, NativeInputs,
};
use crate::integration::{DiagnosticCategory, PlanDiagnostic, ValidatedIntegrationPlan};
use crate::resources::{AssetEntry, AssetInventory};
use crate::target::BuildTarget;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::collections::BTreeMap;
impl PlanDiagnostic {
    fn source_closure(message: impl Into<crate::LocalizedText>) -> Vec<Self> {
        vec![Self {
            category: DiagnosticCategory::Tool,
            code: "SOURCE_CLOSURE".into(),
            file: None,
            object: None,
            message: message.into(),
            remedy: crate::product_message!("backend.prepared.source_closure_remedy"),
        }]
    }
}

impl PlanDiagnostic {
    /// Delivery is built from compiled user application sources; the project has none yet.
    fn application_uninitialized(plan: &ValidatedIntegrationPlan) -> Vec<Self> {
        vec![Self {
            category: DiagnosticCategory::Dependency,
            code: "APPLICATION_UNINITIALIZED".into(),
            file: None,
            object: plan
                .description()
                .composition
                .as_ref()
                .map(|composition| composition.composition.clone()),
            message: crate::product_message!("backend.prepared.application_uninitialized"),
            remedy: crate::product_message!("backend.prepared.application_initialization_required"),
        }]
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum PreflightStatus {
    NotRun,
    Passed,
    Failed,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PreflightReport {
    pub status: PreflightStatus,
    pub fingerprint: String,
    pub logs: Vec<crate::LocalizedText>,
}

#[derive(Debug)]
pub struct PreparedFile<'a> {
    pub path: String,
    pub bytes: Cow<'a, [u8]>,
    pub source: Option<&'static AssetEntry>,
}

/// Explicit delivery parameters for ECU source preparation.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DeliveryOptions {
    pub delivery_mode: DeliveryMode,
    pub handoff: bool,
    pub with_app_tests: bool,
}

/// Immutable source preparation. Native preflight is an explicit operation
/// whose report is bound to this project's generation fingerprint.
#[derive(Debug)]
pub struct PreparedProject<'a> {
    target: BuildTarget,
    delivery_mode: DeliveryMode,
    handoff: bool,
    with_app_tests: bool,
    files: Vec<PreparedFile<'a>>,
    fingerprint: String,
    preflight: PreflightReport,
    native_guard: Option<NativeGuard>,
    native_metadata: Option<HandoffMetadata>,
    definition_fingerprint: Option<String>,
    application_slots: Vec<ApplicationSlotDescriptor>,
}

impl<'a> PreparedProject<'a> {
    pub fn target(&self) -> BuildTarget {
        self.target
    }
    pub fn delivery_mode(&self) -> DeliveryMode {
        self.delivery_mode
    }
    pub fn handoff(&self) -> bool {
        self.handoff
    }
    pub fn with_app_tests(&self) -> bool {
        self.with_app_tests
    }
    pub fn files(&self) -> &[PreparedFile<'a>] {
        &self.files
    }
    pub fn fingerprint(&self) -> &str {
        &self.fingerprint
    }
    pub fn preflight(&self) -> &PreflightReport {
        &self.preflight
    }

    pub fn rule_set_identity(&self) -> Option<&crate::project_model::RuleSetIdentity> {
        self.native_metadata
            .as_ref()
            .map(|metadata| &metadata.resource_identities.rule_set_identity)
    }

    pub fn definition_fingerprint(&self) -> Option<&str> {
        self.definition_fingerprint.as_deref()
    }

    /// Caller-owned source producers from the actual validated component graph.
    pub fn application_slots(&self) -> &[ApplicationSlotDescriptor] {
        &self.application_slots
    }

    pub fn preview(
        mut self,
        output: &std::path::Path,
    ) -> Result<crate::GenerationPreview, crate::LocalizedText> {
        let guard = self.native_guard.take();
        if let Some(guard) = &guard {
            guard.verify(Some(output))?;
        }
        let slots = self.application_slots.clone();
        generator::output::preview_prepared_checked(
            &self.into_files(),
            output,
            guard.as_ref(),
            &slots,
        )
    }

    pub fn generate_previewed(
        self,
        output: &std::path::Path,
        revision: &str,
    ) -> Result<crate::GenerationReport, crate::LocalizedText> {
        self.stage(output, Some(revision))?.commit()
    }

    pub fn stage_previewed(
        self,
        output: &std::path::Path,
        revision: &str,
    ) -> Result<generator::StagedGeneration, crate::LocalizedText> {
        self.stage(output, Some(revision))
    }

    pub fn generate(
        self,
        output: &std::path::Path,
    ) -> Result<crate::GenerationReport, crate::LocalizedText> {
        self.stage(output, None)?.commit()
    }

    fn stage(
        mut self,
        output: &std::path::Path,
        revision: Option<&str>,
    ) -> Result<generator::StagedGeneration, crate::LocalizedText> {
        let guard = self.native_guard.take();
        if let Some(guard) = &guard {
            guard.verify(Some(output))?;
        }
        let slots = self.application_slots.clone();
        generator::output::StagedGeneration::new_guarded(
            self.into_files(),
            output,
            revision,
            guard,
            slots,
        )
    }

    pub fn native_preflight(
        &self,
        settings: &crate::target::ExecutionSettings,
        owner: &crate::execution::ProcessOwner,
    ) -> PreflightReport {
        let mut report = PreflightReport {
            status: PreflightStatus::NotRun,
            fingerprint: self.fingerprint.clone(),
            logs: Vec::new(),
        };
        if self.delivery_mode.is_config_only() {
            report.logs.push(crate::product_message!(
                "backend.prepared.preflight_config_only_not_applicable"
            ));
            return report;
        }
        if !self.target.is_native() {
            report.logs.push(crate::product_message!("backend.prepared.preflight_not_applicable", "target" => self.target.spec().id));
            return report;
        }
        if let Some(guard) = &self.native_guard
            && let Err(error) = guard.verify(None)
        {
            report.status = PreflightStatus::Failed;
            report.logs.push(error);
            return report;
        }
        let result = (|| -> Result<(), crate::LocalizedText> {
            let stage = generator::output::reserve_directory(
                &std::env::temp_dir(),
                "ecu-preflight",
                std::ffi::OsStr::new("private"),
            )?;
            report.logs.push(crate::product_message!("backend.prepared.preflight_capture_directory", "path" => stage.display()));
            let source = stage.join("source");
            let build = stage.join("build");
            std::fs::create_dir(&source)
                .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
            for file in &self.files {
                let path = source.join(&file.path);
                if let Some(parent) = path.parent() {
                    std::fs::create_dir_all(parent)
                        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
                }
                std::fs::write(path, &file.bytes)
                    .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
            }
            let build_targets: &[&str] = if self.with_app_tests {
                &["ecu_probe", "ecu_host_batch", "autra_app_tests"]
            } else {
                &["ecu_probe", "ecu_host_batch"]
            };
            let build_log = crate::integration::handoff::run_cmake_build(
                &source,
                &build,
                build_targets,
                settings,
                &stage,
                owner,
            )?;
            report.logs.push(build_log.into());
            let test_log = crate::integration::handoff::run_ctest(&build, settings, &stage, owner)?;
            report.logs.push(test_log.into());
            std::fs::remove_dir_all(stage)
                .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
            Ok(())
        })();
        match result {
            Ok(()) => report.status = PreflightStatus::Passed,
            Err(error) => {
                report.status = PreflightStatus::Failed;
                report.logs.push(error);
            }
        }
        report
    }

    pub fn into_files(self) -> Vec<(String, Vec<u8>)> {
        let mut files: Vec<_> = self
            .files
            .into_iter()
            .map(|file| (file.path, file.bytes.into_owned()))
            .collect();
        files.sort_by(|left, right| left.0.cmp(&right.0));
        files
    }
}

fn insert<'a>(
    files: &mut BTreeMap<String, PreparedFile<'a>>,
    path: String,
    bytes: Cow<'a, [u8]>,
    source: Option<&'static AssetEntry>,
) -> Result<(), crate::LocalizedText> {
    if files
        .insert(
            path.clone(),
            PreparedFile {
                path: path.clone(),
                bytes,
                source,
            },
        )
        .is_some()
    {
        return Err(
            crate::product_message!("backend.prepared.source_asset_collision", "path" => path),
        );
    }
    Ok(())
}

/// Delivered path of a verbatim asset, decided by its source directory. Template
/// assets are rendered by their emitter into `generated/` instead.
pub(crate) fn deliver_path(asset: &AssetEntry) -> Result<String, crate::LocalizedText> {
    let path = asset.relative_path;
    if matches!(path, "LICENSE" | "NOTICE") {
        return Ok(path.into());
    }
    if let Some(path) = path.strip_prefix("runtime/") {
        if path.starts_with("common/") || path.starts_with("bsw/") || path.starts_with("mcal/") {
            return Ok(path.into());
        }
        for (family, delivered) in [("host/", "integration"), ("ecu/", "integration")] {
            if let Some(relative) = path.strip_prefix(family)
                && (relative.starts_with("src/") || relative.starts_with("include/"))
            {
                return Ok(format!("{delivered}/{relative}"));
            }
        }
        if path.starts_with("os/") {
            return Ok(path.into());
        }
        return Ok(format!("tools/{path}"));
    }
    if let Some(path) = crate::target_spec::kernel_path(path) {
        return Ok(format!("kernel/{path}"));
    }
    Err(crate::product_message!("backend.prepared.asset_source_root_invalid", "path" => path))
}

struct NativePreparation {
    metadata: HandoffMetadata,
    definition_fingerprint: String,
    preparation_identity: String,
    guard: NativeGuard,
    application_slots: Vec<ApplicationSlotDescriptor>,
}

impl NativePreparation {
    fn new(
        files: &mut BTreeMap<String, PreparedFile<'_>>,
        mut inputs: NativeInputs,
        slots: Vec<ApplicationSlotDescriptor>,
        target: BuildTarget,
        handoff: bool,
        readme: String,
    ) -> Result<Self, crate::LocalizedText> {
        let profile = crate::integration::PROFILE;
        if !slots.iter().all(|slot| {
            inputs.manifest.application_inputs.iter().any(|member| {
                slot.producer_slot == member.producer_slot
                    && slot.source_paths == [member.path.clone()]
            })
        }) || inputs.manifest.layers.is_none() && inputs.application.len() != slots.len()
        {
            return Err(crate::product_message!(
                "backend.arxml.project.application_live_slot_mismatch"
            ));
        }
        if inputs.manifest.layers.is_none() {
            inputs.manifest.profile_hint = profile.into();
        }
        inputs.refresh_active_snapshot_identity(Some(&slots))?;
        let snapshots = generator::delivery::populate_inputs(files, &mut inputs, &slots)?;
        let metadata = generator::delivery::metadata(profile, target, &inputs, snapshots);
        generator::delivery::ownership::validate_metadata(&metadata)?;
        if handoff {
            generator::delivery::insert_file(
                files,
                generator::delivery::HANDOFF_PATH.into(),
                Cow::Owned(generator::delivery::json_bytes(&metadata)?),
            )?;
        }
        generator::delivery::add_native_readme(files, readme, &metadata, &slots)?;
        Ok(Self {
            metadata,
            definition_fingerprint: inputs.definition_fingerprint,
            preparation_identity: inputs.preparation_identity,
            guard: inputs.guard,
            application_slots: slots,
        })
    }
    fn new_config_only(
        files: &mut BTreeMap<String, PreparedFile<'_>>,
        mut inputs: NativeInputs,
        slots: Vec<ApplicationSlotDescriptor>,
        target: BuildTarget,
        handoff: bool,
        readme: String,
    ) -> Result<Self, crate::LocalizedText> {
        let profile = crate::integration::PROFILE;
        if inputs.manifest.layers.is_none() {
            inputs.manifest.profile_hint = profile.into();
        }
        inputs.refresh_active_snapshot_identity(Some(&slots))?;
        let snapshots = if handoff {
            generator::delivery::populate_config_only_inputs(files, &mut inputs)?
        } else {
            Vec::new()
        };
        let metadata = generator::delivery::metadata(profile, target, &inputs, snapshots);
        if handoff {
            generator::delivery::ownership::validate_metadata(&metadata)?;
            generator::delivery::insert_file(
                files,
                generator::delivery::HANDOFF_PATH.into(),
                Cow::Owned(generator::delivery::json_bytes(&metadata)?),
            )?;
        }
        generator::delivery::add_config_only_readme(files, readme, handoff)?;
        Ok(Self {
            metadata,
            definition_fingerprint: inputs.definition_fingerprint,
            preparation_identity: inputs.preparation_identity,
            guard: inputs.guard,
            application_slots: slots,
        })
    }
}

pub(crate) const TARGET_FORMAT: &str = "autosar-build-target-v4";
pub const GENDATA_MANIFEST_FORMAT: &str = "autosar-gendata-manifest-v1";
pub(crate) const CAN_FRAME_PROFILE: &str = "classical-and-fd";
/// Directories whose C files are the package's translation units.
const SOURCE_ROOTS: [&str; 6] = [
    "bsw/",
    "mcal/",
    "integration/src/",
    "generated/src/",
    "os/src/",
    "app/",
];
/// The native main of each build mode; neither is part of `sources`.
const ENTRIES: [(&str, &str); 2] = [
    ("host-batch", "integration/src/ecu_host_batch.c"),
    ("probe", "integration/src/ecu_probe.c"),
];

/// A quoted include resolves by the first include path holding the name, so a
/// name (compared case-folded, SWS_BSW_00171) may occur under only one of them.
fn unique_include_names<'p>(
    files: impl Iterator<Item = &'p String>,
    include_paths: &[&str],
) -> Result<(), crate::LocalizedText> {
    let mut names = BTreeMap::new();
    for path in files.filter(|path| {
        std::path::Path::new(path.as_str())
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("h"))
    }) {
        for directory in include_paths {
            let Some(name) = path.strip_prefix(&format!("{directory}/")) else {
                continue;
            };
            if let Some(first) = names.insert(name.to_ascii_lowercase(), path.as_str())
                && first != path
            {
                return Err(crate::product_message!(
                    "backend.prepared.include_name_conflict", "path" => path, "other" => first
                ));
            }
        }
    }
    Ok(())
}

/// The standalone CMake build uses the same sources, includes and platform
/// libraries as the controlled `target.json` recipe.
fn cmake_lists(
    sources: &[&String],
    include_paths: &[&str],
    compiler_flags: &[&str],
    kernel_sources: &[&str],
    spec: &crate::target::TargetSpec,
    with_app_tests: bool,
) -> String {
    let quoted = |items: &mut dyn Iterator<Item = String>| {
        items
            .map(|item| format!("\n  \"{item}\""))
            .collect::<String>()
    };
    let includes = quoted(
        &mut include_paths
            .iter()
            .map(|path| format!("${{CMAKE_SOURCE_DIR}}/{path}")),
    );
    // SWS_Crc_00013: archive each algorithm separately, even without linker GC.
    let crc_dir = "bsw/mem/Crc/src/";
    let e2e_dir = "bsw/lib/E2E/src/";
    let e2e_units = quoted(
        &mut sources
            .iter()
            .filter(|path| path.starts_with(e2e_dir))
            .map(|path| format!("${{CMAKE_SOURCE_DIR}}/{path}")),
    );
    let crc_units = quoted(
        &mut sources
            .iter()
            .filter(|path| path.starts_with(crc_dir))
            .map(|path| format!("${{CMAKE_SOURCE_DIR}}/{path}")),
    );
    let units = quoted(
        &mut sources
            .iter()
            .filter(|path| !path.starts_with(crc_dir) && !path.starts_with(e2e_dir))
            .map(|path| format!("${{CMAKE_SOURCE_DIR}}/{path}"))
            .chain(
                kernel_sources
                    .iter()
                    .map(|path| format!("${{CMAKE_SOURCE_DIR}}/kernel/{path}")),
            ),
    );
    let (definitions, options): (Vec<_>, Vec<_>) = compiler_flags
        .iter()
        .copied()
        .partition(|flag| flag.starts_with("-D"));
    let flags = options.join(" ");
    let definitions = definitions
        .into_iter()
        .map(|flag| format!("add_compile_definitions({})\n", &flag[2..]))
        .collect::<String>();
    let libraries = spec.link_libraries.join(" ");
    let reserved_dirs = crate::generator::output::OWNED_DIRECTORIES.join(" ");
    let app_tests_block = if with_app_tests {
        let app_sources = quoted(
            &mut sources
                .iter()
                .filter(|path| path.starts_with("app/"))
                .map(|path| format!("${{CMAKE_SOURCE_DIR}}/{path}")),
        );
        let test_includes = quoted(
            &mut [
                "generated/test_mocks",
                "common/include",
                "generated/include",
            ]
            .into_iter()
            .chain(
                include_paths
                    .iter()
                    .copied()
                    .filter(|path| path.starts_with("bsw/") && path.ends_with("/include")),
            )
            .map(|path| format!("${{CMAKE_SOURCE_DIR}}/{path}")),
        );
        format!(
            r#"
set(AUTRA_APP_SOURCES{app_sources}
)
set(AUTRA_APP_TEST_INCLUDES{test_includes}
)
file(GLOB AUTRA_APP_TEST_SOURCES CONFIGURE_DEPENDS "${{CMAKE_SOURCE_DIR}}/app/tests/*.c")
if(AUTRA_APP_TEST_SOURCES)
  add_library(autra_app_test_mocks STATIC
    "${{CMAKE_SOURCE_DIR}}/generated/test_mocks/unity.c"
    "${{CMAKE_SOURCE_DIR}}/generated/test_mocks/Mock_Rte.c"
  )
  target_include_directories(autra_app_test_mocks PUBLIC ${{AUTRA_APP_TEST_INCLUDES}})
  set(AUTRA_APP_TEST_TARGETS "")
  foreach(app_test_src IN LISTS AUTRA_APP_TEST_SOURCES)
    get_filename_component(app_test_name "${{app_test_src}}" NAME_WE)
    set(app_test_target "autra_app_${{app_test_name}}")
    add_executable("${{app_test_target}}" "${{app_test_src}}" ${{AUTRA_APP_SOURCES}})
    target_include_directories("${{app_test_target}}" PRIVATE ${{AUTRA_APP_TEST_INCLUDES}})
    target_link_libraries("${{app_test_target}}" PRIVATE autra_app_test_mocks)
    list(APPEND AUTRA_APP_TEST_TARGETS "${{app_test_target}}")
    if(BUILD_TESTING)
      add_test(NAME "app_${{app_test_name}}" COMMAND "${{app_test_target}}")
    endif()
  endforeach()
  add_custom_target(autra_app_tests DEPENDS ${{AUTRA_APP_TEST_TARGETS}})
else()
  add_custom_target(autra_app_tests)
endif()
"#
        )
    } else {
        String::new()
    };
    format!(
        r#"# Generated by Autra; regenerate the package instead of editing generator-owned directories.
# User-owned sources under app/ are preserved across regenerations.
# CMAKE_C_FLAGS or CFLAGS set by the caller are added by CMake on top of these flags.
cmake_minimum_required(VERSION 3.20)
file(REAL_PATH "${{CMAKE_SOURCE_DIR}}" ecu_source)
file(REAL_PATH "${{CMAKE_BINARY_DIR}}" ecu_build)
if(CMAKE_HOST_WIN32)
  string(TOLOWER "${{ecu_source}}" ecu_source)
  string(TOLOWER "${{ecu_build}}" ecu_build)
endif()
set(build_location_error "The ECU source root and its reserved directories cannot be used for builds.\nUse -B build or -B cmake-build-debug.")
if(ecu_build STREQUAL ecu_source)
  message(FATAL_ERROR "${{build_location_error}}")
endif()
foreach(layer IN ITEMS {reserved_dirs} app)
  set(reserved "${{ecu_source}}/${{layer}}")
  cmake_path(IS_PREFIX reserved "${{ecu_build}}" NORMALIZE inside_reserved)
  if(inside_reserved)
    message(FATAL_ERROR "${{build_location_error}}")
  endif()
endforeach()

project(autra_ecu LANGUAGES C)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

{definitions}set(AUTRA_FLAGS {flags})
set(AUTRA_LINK_LIBRARIES {libraries})
set(AUTRA_EXTRA_INCLUDES "" CACHE STRING "Optional extra include directories")
set(AUTRA_CONTROL_SOURCE "" CACHE FILEPATH "Optional native control C source overriding ecu_probe")
set(AUTRA_EXTRA_SOURCES "" CACHE STRING "Optional extra C sources for ecu_probe")

if(MSVC)
  # MSVC exposes the C99 library and syntax in its C11 mode. Use the
  # generator's optimization settings, including /RTC1 in Debug.
  set(CMAKE_C_STANDARD 11)
  set(CMAKE_C_STANDARD_REQUIRED ON)
  add_compile_definitions(_CRT_SECURE_NO_WARNINGS)
  if(CMAKE_GENERATOR MATCHES "Visual Studio")
    add_compile_options(/MP)
  endif()
else()
  add_compile_options(${{AUTRA_FLAGS}})
  add_link_options(${{AUTRA_FLAGS}})
endif()
add_library(autra_crc STATIC{crc_units}
)
add_library(autra_e2e STATIC{e2e_units}
)
target_link_libraries(autra_e2e PUBLIC autra_crc)
add_library(autra_ecu OBJECT{units}
)
target_link_libraries(autra_ecu PUBLIC autra_e2e)
foreach(target IN ITEMS autra_crc autra_e2e autra_ecu)
  target_include_directories(${{target}} PUBLIC{includes}
    ${{AUTRA_EXTRA_INCLUDES}}
  )
endforeach()
add_executable(ecu_host_batch "${{CMAKE_SOURCE_DIR}}/integration/src/ecu_host_batch.c")
target_link_libraries(ecu_host_batch PRIVATE autra_ecu ${{AUTRA_LINK_LIBRARIES}})
if(AUTRA_CONTROL_SOURCE)
  set(AUTRA_PROBE_ENTRY "${{AUTRA_CONTROL_SOURCE}}")
else()
  set(AUTRA_PROBE_ENTRY "${{CMAKE_SOURCE_DIR}}/integration/src/ecu_probe.c")
endif()
add_executable(ecu_probe "${{AUTRA_PROBE_ENTRY}}" ${{AUTRA_EXTRA_SOURCES}})
target_link_libraries(ecu_probe PRIVATE autra_ecu ${{AUTRA_LINK_LIBRARIES}})

include(CTest)
if(BUILD_TESTING)
  add_test(NAME ecu_probe COMMAND ecu_probe)
endif()
{app_tests_block}"#
    )
}

/// Reusable CMake integration seam module for config-only (GenData) delivery.
fn config_only_gendata_cmake(sources: &[&String]) -> String {
    let mut non_os_units = String::new();
    let mut cantrcv_append = "";
    let mut has_os_service = false;
    for path in sources {
        if path.as_str() == "generated/src/CanTrcv_PBcfg.c" {
            cantrcv_append = r#"
if(NOT AUTRA_EXTERNAL_CANTRCV)
  list(APPEND AUTRA_GENDATA_SOURCES "${AUTRA_GENDATA_ROOT}/generated/src/CanTrcv_PBcfg.c")
endif()"#;
            continue;
        }
        if path.as_str() == "generated/src/Rte_OsService.c" {
            has_os_service = true;
            continue;
        }
        non_os_units.push_str(&format!("\n  \"${{AUTRA_GENDATA_ROOT}}/{path}\""));
    }
    let os_service_append = if has_os_service {
        "\nif(NOT AUTRA_EXTERNAL_OS AND EXISTS \"${AUTRA_GENDATA_ROOT}/generated/src/Rte_OsService.c\")\n  list(APPEND AUTRA_GENDATA_SOURCES \"${AUTRA_GENDATA_ROOT}/generated/src/Rte_OsService.c\")\nendif()"
    } else {
        ""
    };
    format!(
        r#"# Generated by Autra (config-only / GenData CMake integration seam).
# Regenerate the package instead of editing generator-owned directories.
# Zero POSIX / Win32 host headers; commercial vendor SDK stays outside the Autra repo.
#
# Minimal external MCU / vendor SDK CMake integration example:
#   set(AUTRA_EXTERNAL_SDK_DIR "/path/to/vendor-chip-sdk")
#   set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS
#     "${{AUTRA_EXTERNAL_SDK_DIR}}/include"
#     "${{AUTRA_EXTERNAL_SDK_DIR}}/mcal/Can/include"
#   )
#   include("<path-to-gendata>/autra_gendata.cmake")
#   target_link_libraries(<your-firmware-target> PRIVATE autra_gendata)

set(AUTRA_EXTERNAL_SDK_DIR "${{AUTRA_EXTERNAL_SDK_DIR}}" CACHE PATH "Root directory of the external vendor chip SDK / MCAL")
set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS "${{AUTRA_EXTERNAL_SDK_INCLUDE_DIRS}}" CACHE STRING "Semicolon-separated include directories from the external chip SDK / MCAL")
set(AUTRA_BSW_INCLUDE_DIRS "${{AUTRA_BSW_INCLUDE_DIRS}}" CACHE STRING "Semicolon-separated external AUTOSAR BSW/MCAL/OS/common include directories")

option(AUTRA_GENDATA_WERROR "Treat GenData warnings as errors on GCC and Clang" ON)
option(AUTRA_EXTERNAL_CAN_MCAL "Use external vendor Can MCAL headers instead of Autra generated CAN MCAL fallback headers" OFF)
option(AUTRA_EXTERNAL_COMSTACK_CFG "Use external vendor ComStack_Cfg.h instead of Autra generated platform fallback header" OFF)
option(AUTRA_EXTERNAL_CANTRCV "Use external CanTrcv driver and configuration" OFF)
option(AUTRA_EXTERNAL_OS "Use external target OS headers and services instead of Autra generated OS headers and Rte_OsService.c" OFF)
set(AUTRA_EXTERNAL_MCAL_AR_MINOR "${{AUTRA_EXTERNAL_MCAL_AR_MINOR}}" CACHE STRING "Optional exact external MCAL AUTOSAR minor release (empty for strict default 4.10; set to 4 for AUTOSAR R4.4 or 7 for AUTOSAR R21-11 4.7 external MCAL)")

set(AUTRA_GENDATA_ROOT "${{CMAKE_CURRENT_LIST_DIR}}")
set(AUTRA_GENDATA_INCLUDE_DIRS
  "${{AUTRA_GENDATA_ROOT}}/generated/include"
)
set(AUTRA_GENDATA_MCAL_FALLBACK_INCLUDE_DIRS "")
if(NOT AUTRA_EXTERNAL_CAN_MCAL AND IS_DIRECTORY "${{AUTRA_GENDATA_ROOT}}/generated/mcal/include")
  list(APPEND AUTRA_GENDATA_MCAL_FALLBACK_INCLUDE_DIRS "${{AUTRA_GENDATA_ROOT}}/generated/mcal/include")
endif()
set(AUTRA_GENDATA_PLATFORM_FALLBACK_INCLUDE_DIRS "")
if(NOT AUTRA_EXTERNAL_COMSTACK_CFG AND IS_DIRECTORY "${{AUTRA_GENDATA_ROOT}}/generated/platform/include")
  list(APPEND AUTRA_GENDATA_PLATFORM_FALLBACK_INCLUDE_DIRS "${{AUTRA_GENDATA_ROOT}}/generated/platform/include")
endif()
set(AUTRA_GENDATA_OS_FALLBACK_INCLUDE_DIRS "")
if(NOT AUTRA_EXTERNAL_OS AND IS_DIRECTORY "${{AUTRA_GENDATA_ROOT}}/generated/os/include")
  list(APPEND AUTRA_GENDATA_OS_FALLBACK_INCLUDE_DIRS "${{AUTRA_GENDATA_ROOT}}/generated/os/include")
endif()
set(AUTRA_GENDATA_CANTRCV_FALLBACK_INCLUDE_DIRS "")
if(NOT AUTRA_EXTERNAL_CANTRCV AND IS_DIRECTORY "${{AUTRA_GENDATA_ROOT}}/generated/cantrcv/include")
  list(APPEND AUTRA_GENDATA_CANTRCV_FALLBACK_INCLUDE_DIRS "${{AUTRA_GENDATA_ROOT}}/generated/cantrcv/include")
endif()
set(_autra_external_mcal_defs "")
if(NOT "${{AUTRA_EXTERNAL_MCAL_AR_MINOR}}" STREQUAL "")
  if(NOT ("${{AUTRA_EXTERNAL_MCAL_AR_MINOR}}" STREQUAL "4" OR "${{AUTRA_EXTERNAL_MCAL_AR_MINOR}}" STREQUAL "7"))
    message(FATAL_ERROR "AUTRA_EXTERNAL_MCAL_AR_MINOR must be empty (strict R24-11 4.10), exact 4 (AUTOSAR R4.4), or exact 7 (AUTOSAR R21-11 4.7); got '${{AUTRA_EXTERNAL_MCAL_AR_MINOR}}'")
  endif()
  list(APPEND _autra_external_mcal_defs "AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION=${{AUTRA_EXTERNAL_MCAL_AR_MINOR}}U")
endif()
set(AUTRA_GENDATA_SOURCES{non_os_units}
){os_service_append}{cantrcv_append}

set(_autra_resolved_sdk_includes "")
if(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS)
  foreach(_autra_sdk_inc IN LISTS AUTRA_EXTERNAL_SDK_INCLUDE_DIRS)
    if(IS_ABSOLUTE "${{_autra_sdk_inc}}")
      list(APPEND _autra_resolved_sdk_includes "${{_autra_sdk_inc}}")
    elseif(AUTRA_EXTERNAL_SDK_DIR)
      list(APPEND _autra_resolved_sdk_includes "${{AUTRA_EXTERNAL_SDK_DIR}}/${{_autra_sdk_inc}}")
    else()
      list(APPEND _autra_resolved_sdk_includes "${{_autra_sdk_inc}}")
    endif()
  endforeach()
elseif(AUTRA_EXTERNAL_SDK_DIR)
  if(IS_DIRECTORY "${{AUTRA_EXTERNAL_SDK_DIR}}/include")
    list(APPEND _autra_resolved_sdk_includes "${{AUTRA_EXTERNAL_SDK_DIR}}/include")
  endif()
  list(APPEND _autra_resolved_sdk_includes "${{AUTRA_EXTERNAL_SDK_DIR}}")
endif()
if(_autra_resolved_sdk_includes)
  list(REMOVE_DUPLICATES _autra_resolved_sdk_includes)
endif()

# System paths follow all ordinary includes. Keep SDK headers ahead of BSW
# fallbacks while leaving BSW-only analysis builds on ordinary include paths.
set(_autra_external_system "")
if(_autra_resolved_sdk_includes)
  set(_autra_external_system SYSTEM)
endif()

if(NOT TARGET autra_gendata_headers)
  add_library(autra_gendata_headers INTERFACE)
  target_include_directories(autra_gendata_headers INTERFACE
    ${{AUTRA_GENDATA_INCLUDE_DIRS}}
    ${{AUTRA_GENDATA_MCAL_FALLBACK_INCLUDE_DIRS}}
    ${{AUTRA_GENDATA_PLATFORM_FALLBACK_INCLUDE_DIRS}}
    ${{AUTRA_GENDATA_OS_FALLBACK_INCLUDE_DIRS}}
    ${{AUTRA_GENDATA_CANTRCV_FALLBACK_INCLUDE_DIRS}}
  )
  target_include_directories(autra_gendata_headers ${{_autra_external_system}} INTERFACE
    ${{_autra_resolved_sdk_includes}}
    ${{AUTRA_BSW_INCLUDE_DIRS}}
  )
  if(_autra_external_mcal_defs)
    target_compile_definitions(autra_gendata_headers INTERFACE ${{_autra_external_mcal_defs}})
  endif()
endif()

if(NOT TARGET autra_gendata)
  add_library(autra_gendata OBJECT ${{AUTRA_GENDATA_SOURCES}})
  target_include_directories(autra_gendata PUBLIC
    ${{AUTRA_GENDATA_INCLUDE_DIRS}}
    ${{AUTRA_GENDATA_MCAL_FALLBACK_INCLUDE_DIRS}}
    ${{AUTRA_GENDATA_PLATFORM_FALLBACK_INCLUDE_DIRS}}
    ${{AUTRA_GENDATA_OS_FALLBACK_INCLUDE_DIRS}}
    ${{AUTRA_GENDATA_CANTRCV_FALLBACK_INCLUDE_DIRS}}
  )
  target_include_directories(autra_gendata ${{_autra_external_system}} PUBLIC
    ${{_autra_resolved_sdk_includes}}
    ${{AUTRA_BSW_INCLUDE_DIRS}}
  )
  if(_autra_external_mcal_defs)
    target_compile_definitions(autra_gendata PUBLIC ${{_autra_external_mcal_defs}})
  endif()
  if(MSVC)
    set_target_properties(autra_gendata PROPERTIES C_STANDARD 11 C_STANDARD_REQUIRED ON)
    target_compile_definitions(autra_gendata PRIVATE _CRT_SECURE_NO_WARNINGS)
  elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" AND
         CMAKE_C_COMPILER_ID STREQUAL CMAKE_MATCH_0)
    # Require a full ID match to exclude other frontends such as ARMClang.
    target_compile_options(autra_gendata PRIVATE -std=c99 -Wall -Wextra)
    if(AUTRA_GENDATA_WERROR)
      target_compile_options(autra_gendata PRIVATE -Werror)
    endif()
  endif()
endif()
"#
    )
}

/// Lightweight CMake fragment and static-analysis entry point for config-only (GenData) delivery.
fn config_only_cmake_lists(gendata_cmake: &str) -> String {
    format!(
        r#"# Generated by Autra (config-only / GenData delivery).
# Regenerate the package instead of editing generator-owned directories.
# External MCU / BSW CMake integration (either add_subdirectory or include autra_gendata.cmake):
#   set(AUTRA_EXTERNAL_SDK_DIR "/path/to/vendor-chip-sdk")
#   set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS "${{AUTRA_EXTERNAL_SDK_DIR}}/include")
#   add_subdirectory(<path-to-gendata> autra_gendata)
#   target_link_libraries(<your-target> PRIVATE autra_gendata)
# Standalone syntax / static-analysis check:
#   cmake -S . -B build -G Ninja -DCMAKE_EXPORT_COMPILE_COMMANDS=ON \
#     -DAUTRA_EXTERNAL_SDK_DIR="<path-to-external-sdk>" \
#     -DAUTRA_BSW_INCLUDE_DIRS="<semicolon-separated standard BSW/OS/common include dirs>"
cmake_minimum_required(VERSION 3.20)
if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
  file(REAL_PATH "${{CMAKE_SOURCE_DIR}}" gendata_source)
  file(REAL_PATH "${{CMAKE_BINARY_DIR}}" gendata_build)
  if(CMAKE_HOST_WIN32)
    string(TOLOWER "${{gendata_source}}" gendata_source)
    string(TOLOWER "${{gendata_build}}" gendata_build)
  endif()
  set(build_location_error "The GenData source root and its reserved directories cannot be used for builds.\nUse -B build.")
  if(gendata_build STREQUAL gendata_source)
    message(FATAL_ERROR "${{build_location_error}}")
  endif()
  foreach(layer IN ITEMS generated meta inputs)
    set(reserved "${{gendata_source}}/${{layer}}")
    cmake_path(IS_PREFIX reserved "${{gendata_build}}" NORMALIZE inside_reserved)
    if(inside_reserved)
      message(FATAL_ERROR "${{build_location_error}}")
    endif()
  endforeach()
  project(autra_gendata LANGUAGES C)
  set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
endif()

{gendata_cmake}"#
    )
}

fn finish_config_only<'a>(
    target: BuildTarget,
    handoff: bool,
    mut files: BTreeMap<String, PreparedFile<'a>>,
    native: NativePreparation,
) -> Result<PreparedProject<'a>, crate::LocalizedText> {
    for header in [
        "CanTrcv_Cfg.h",
        "SchM_CanTrcv.h",
        "SchM_CanTrcv_Type.h",
        "CanTrcv_MemMap.h",
    ] {
        if let Some(mut file) = files.remove(&format!("generated/include/{header}")) {
            file.path = format!("generated/cantrcv/include/{header}");
            files.insert(file.path.clone(), file);
        }
    }
    let include_paths = ["generated/include"];
    let all_include_paths = [
        "generated/include",
        "generated/mcal/include",
        "generated/platform/include",
        "generated/os/include",
        "generated/cantrcv/include",
    ];
    unique_include_names(files.keys(), &all_include_paths)?;
    let sources: Vec<_> = files
        .keys()
        .filter(|name| name.starts_with("generated/src/") && name.ends_with(".c"))
        .collect();
    let headers: Vec<_> = files
        .keys()
        .filter(|name| {
            name.starts_with("generated/include/")
                && name.ends_with(".h")
                && !name.ends_with("_MemMap.h")
        })
        .cloned()
        .collect();
    let memmap_headers: Vec<_> = files
        .keys()
        .filter(|name| name.starts_with("generated/include/") && name.ends_with("_MemMap.h"))
        .cloned()
        .collect();
    let mcal_fallback_headers: Vec<_> = files
        .keys()
        .filter(|name| name.starts_with("generated/mcal/include/") && name.ends_with(".h"))
        .cloned()
        .collect();
    let mcal_fallback_include_dirs: Vec<&str> = if mcal_fallback_headers.is_empty() {
        Vec::new()
    } else {
        vec!["generated/mcal/include"]
    };
    let platform_fallback_headers: Vec<_> = files
        .keys()
        .filter(|name| name.starts_with("generated/platform/include/") && name.ends_with(".h"))
        .cloned()
        .collect();
    let platform_fallback_include_dirs: Vec<&str> = if platform_fallback_headers.is_empty() {
        Vec::new()
    } else {
        vec!["generated/platform/include"]
    };
    let os_fallback_headers: Vec<_> = files
        .keys()
        .filter(|name| name.starts_with("generated/os/include/") && name.ends_with(".h"))
        .cloned()
        .collect();
    let os_fallback_include_dirs: Vec<&str> = if os_fallback_headers.is_empty() {
        Vec::new()
    } else {
        vec!["generated/os/include"]
    };
    let cantrcv_fallback_headers: Vec<_> = files
        .keys()
        .filter(|name| name.starts_with("generated/cantrcv/include/") && name.ends_with(".h"))
        .cloned()
        .collect();
    let cantrcv_fallback_include_dirs: Vec<&str> = if cantrcv_fallback_headers.is_empty() {
        Vec::new()
    } else {
        vec!["generated/cantrcv/include"]
    };
    let descriptions: Vec<_> = files
        .keys()
        .filter(|name| {
            name.starts_with("generated/descriptions/") || name.as_str() == "generated/Xcp.a2l"
        })
        .cloned()
        .collect();
    let templates: Vec<_> = files
        .keys()
        .filter(|name| name.starts_with("generated/templates/"))
        .cloned()
        .collect();
    let mut manifest = serde_json::to_vec_pretty(&serde_json::json!({
        "format": GENDATA_MANIFEST_FORMAT,
        "deliveryMode": DeliveryMode::ConfigOnly.as_str(),
        "producerVersion": env!("CARGO_PKG_VERSION"),
        "profile": "ecu",
        "handoff": handoff,
        "includeDirs": include_paths,
        "mcalFallbackIncludeDirs": mcal_fallback_include_dirs,
        "platformFallbackIncludeDirs": platform_fallback_include_dirs,
        "osFallbackIncludeDirs": os_fallback_include_dirs,
        "canTrcvFallbackIncludeDirs": cantrcv_fallback_include_dirs,
        "sources": sources,
        "headers": headers,
        "memmapHeaders": memmap_headers,
        "mcalFallbackHeaders": mcal_fallback_headers,
        "platformFallbackHeaders": platform_fallback_headers,
        "osFallbackHeaders": os_fallback_headers,
        "canTrcvFallbackHeaders": cantrcv_fallback_headers,
        "descriptions": descriptions,
        "templates": templates,
        "inputSha256": native.preparation_identity,
        "definitionFingerprint": native.definition_fingerprint,
        "ruleSetIdentity": native.metadata.resource_identities.rule_set_identity,
    }))
    .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    manifest.push(b'\n');
    let gendata_cmake = config_only_gendata_cmake(&sources);
    let cmake = config_only_cmake_lists(&gendata_cmake);
    insert(
        &mut files,
        crate::integration::GENDATA_MANIFEST_PATH.into(),
        Cow::Owned(manifest),
        None,
    )?;
    insert(
        &mut files,
        "CMakeLists.txt".into(),
        Cow::Owned(cmake.into_bytes()),
        None,
    )?;
    insert(
        &mut files,
        "autra_gendata.cmake".into(),
        Cow::Owned(gendata_cmake.into_bytes()),
        None,
    )?;
    let mut digest = Sha256::new();
    digest.update(DeliveryMode::ConfigOnly.as_str().as_bytes());
    for file in files.values() {
        digest.update((file.path.len() as u64).to_le_bytes());
        digest.update(file.path.as_bytes());
        digest.update((file.bytes.len() as u64).to_le_bytes());
        digest.update(file.bytes.as_ref());
    }
    digest.update(native.guard.revision_identity.as_bytes());
    let fingerprint = hex::encode(digest.finalize());
    Ok(PreparedProject {
        target,
        delivery_mode: DeliveryMode::ConfigOnly,
        handoff,
        with_app_tests: false,
        files: files.into_values().collect(),
        preflight: PreflightReport {
            status: PreflightStatus::NotRun,
            fingerprint: fingerprint.clone(),
            logs: Vec::new(),
        },
        fingerprint,
        native_guard: Some(native.guard),
        native_metadata: Some(native.metadata),
        definition_fingerprint: Some(native.definition_fingerprint),
        application_slots: native.application_slots,
    })
}

fn finish<'a>(
    target: BuildTarget,
    handoff: bool,
    with_app_tests: bool,
    mut files: BTreeMap<String, PreparedFile<'a>>,
    native: NativePreparation,
) -> Result<PreparedProject<'a>, crate::LocalizedText> {
    let spec = target.spec();
    let toolchain = serde_json::json!({
        "target": spec.abi,
    });
    let patches: Vec<serde_json::Value> = Vec::new();
    let kernel_digests = AssetInventory::embedded().kernel_digests(target)?;
    let linux = target == BuildTarget::LinuxX64ControlledV1;
    let sources: Vec<_> = files
        .keys()
        .filter(|name| {
            name.ends_with(".c")
                && SOURCE_ROOTS.iter().any(|root| name.starts_with(root))
                && !name.starts_with("app/tests/")
                && !ENTRIES.iter().any(|(_, entry)| entry == name)
        })
        .collect();
    let mut include_paths = vec!["common/include"];
    let module_include_paths: std::collections::BTreeSet<_> = files
        .keys()
        .filter(|path| path.starts_with("bsw/") || path.starts_with("mcal/"))
        .filter_map(|path| path.rsplit_once('/').map(|(parent, _)| parent))
        .collect();
    include_paths.extend(module_include_paths);
    include_paths.extend([
        "integration/include",
        "integration/src",
        "generated/include",
        "generated/src",
        "os",
        "os/include",
        "os/src",
        "os/src/host/common",
        "kernel/include",
    ]);
    let mut compiler_flags = vec![
        "-std=c99",
        "-O1",
        "-g",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-fexceptions",
    ];
    if files.contains_key("integration/src/SchM_FiM_Host.c") {
        compiler_flags.push("-DAUTRA_HOST_FIM=1");
    }
    let mut kernel_sources = Vec::new();
    if linux {
        compiler_flags.push("-pthread");
        include_paths.extend(["os/src/host/linux", "kernel/portable/ThirdParty/GCC/Posix"]);
        kernel_sources.push("portable/ThirdParty/GCC/Posix/port.c");
    } else {
        include_paths.extend(["os/src/host/windows", "kernel/portable/MSVC-MingW"]);
        kernel_sources.push("portable/MSVC-MingW/port.c");
    }
    kernel_sources.extend(["tasks.c", "list.c", "queue.c"]);
    unique_include_names(files.keys(), &include_paths)?;
    let mut metadata = serde_json::to_vec_pretty(&serde_json::json!({
        "format": TARGET_FORMAT,
        "hostBatchProtocol": "HostBatchV2",
        "canFrameProfile": CAN_FRAME_PROFILE,
        "target": spec.id,
        "abi": spec.abi,
        "toolchain": toolchain,
        "nativePort": spec.native_port,
        "kernelPatches": patches,
        "kernelSha256": kernel_digests,
        "linkLibraries": spec.link_libraries,
        "binaryName": spec.binary_name,
        "objectFormat": spec.object_format,
        "requiredSections": spec.required_sections,
        "logicalClock": spec.logical_clock,
        "sources": sources,
        "entries": BTreeMap::from(ENTRIES),
        "includePaths": include_paths,
        "compilerFlags": compiler_flags,
        "kernelSources": kernel_sources,
        "profile": "ecu",
        "handoff": handoff,
        "inputSha256": native.preparation_identity,
        "scope": "source-only preparation; native preflight not run",
        "definitionFingerprint": native.definition_fingerprint,
    }))
    .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    metadata.push(b'\n');
    let cmake = cmake_lists(
        &sources,
        &include_paths,
        &compiler_flags,
        &kernel_sources,
        &spec,
        with_app_tests,
    );
    insert(&mut files, "target.json".into(), Cow::Owned(metadata), None)?;
    insert(
        &mut files,
        "CMakeLists.txt".into(),
        Cow::Owned(cmake.into_bytes()),
        None,
    )?;
    insert(
        &mut files,
        ".clangd".into(),
        Cow::Borrowed(
            b"CompileFlags:\n  CompilationDatabase: build\nDiagnostics:\n  UnusedIncludes: None\n",
        ),
        None,
    )?;
    insert(
        &mut files,
        ".gitignore".into(),
        Cow::Borrowed(
            b"build*/\ncmake-build-*/\n.cache/\n.vscode/\n.idea/\n.DS_Store\nThumbs.db\n",
        ),
        None,
    )?;
    let mut digest = Sha256::new();
    for file in files.values() {
        digest.update((file.path.len() as u64).to_le_bytes());
        digest.update(file.path.as_bytes());
        digest.update((file.bytes.len() as u64).to_le_bytes());
        digest.update(file.bytes.as_ref());
        if let Some(asset) = file.source {
            digest.update(asset.relative_path.as_bytes());
            digest.update(asset.sha256.as_bytes());
        }
    }
    digest.update(native.guard.revision_identity.as_bytes());
    let fingerprint = hex::encode(digest.finalize());
    Ok(PreparedProject {
        target,
        delivery_mode: DeliveryMode::StandaloneVirtualEcu,
        handoff,
        with_app_tests,
        files: files.into_values().collect(),
        preflight: PreflightReport {
            status: PreflightStatus::NotRun,
            fingerprint: fingerprint.clone(),
            logs: Vec::new(),
        },
        fingerprint,
        native_guard: Some(native.guard),
        native_metadata: Some(native.metadata),
        definition_fingerprint: Some(native.definition_fingerprint),
        application_slots: native.application_slots,
    })
}

/// One caller-owned application producer, selected by its actual component
/// instance path. The physical source path is never a generated output path.
#[derive(Clone, Debug)]
pub struct ApplicationSource {
    pub component_instance: String,
    pub path: std::path::PathBuf,
}

/// Prepare a complete ECU with every caller application frozen
/// into the normal immutable source project. No reference algorithms are supplied.
pub fn prepare_ecu_project_with_applications(
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
    sources: &[ApplicationSource],
) -> Result<PreparedProject<'static>, Vec<PlanDiagnostic>> {
    let slots = plan.application_slot_descriptors()?;
    let mut inputs = NativeInputs::from_plan(plan).map_err(PlanDiagnostic::source_closure)?;
    let mut members = Vec::new();
    let mut applications = Vec::new();
    let mut paths = std::collections::BTreeSet::new();
    let mut producers = std::collections::BTreeSet::new();
    if sources.len() != slots.len() {
        return Err(PlanDiagnostic::source_closure(crate::product_message!(
            "backend.delivery.application_membership_mismatch"
        )));
    }
    for source in sources {
        let producer = format!(
            "{}:{}",
            crate::integration::PROFILE,
            source.component_instance
        );
        let slot = slots
            .iter()
            .find(|slot| slot.producer_slot == producer)
            .ok_or_else(|| {
                PlanDiagnostic::source_closure(crate::product_message!(
                    "backend.delivery.application_membership_mismatch"
                ))
            })?;
        let bytes = generator::delivery::read_source(&source.path)
            .map_err(PlanDiagnostic::source_closure)?;
        std::str::from_utf8(&bytes).map_err(|_| {
            PlanDiagnostic::source_closure(crate::product_message!(
                "backend.delivery.application_source_not_utf8"
            ))
        })?;
        let path = generator::delivery::comparison_path(&source.path)
            .map_err(PlanDiagnostic::source_closure)?;
        if !paths.insert(path.clone()) || !producers.insert(producer.clone()) {
            return Err(PlanDiagnostic::source_closure(crate::product_message!(
                "backend.delivery.application_membership_mismatch"
            )));
        }
        let [logical] = slot.source_paths.as_slice() else {
            return Err(PlanDiagnostic::source_closure(crate::product_message!(
                "backend.delivery.application_membership_mismatch"
            )));
        };
        let logical = logical.clone();
        members.push(crate::arxml::ApplicationInput {
            path: logical.clone(),
            producer_slot: producer,
        });
        applications.push((logical, bytes.clone()));
        inputs.guard.sources.push(generator::delivery::SourceGuard {
            path: path.clone(),
            sha256: generator::delivery::digest(&bytes),
        });
        inputs.guard.roots.push(path);
    }
    members.sort_by(|left, right| left.path.cmp(&right.path));
    applications.sort_by(|left, right| left.0.cmp(&right.0));
    inputs.manifest.application_inputs = members;
    inputs.application = applications;
    inputs
        .refresh_snapshot_identity()
        .map_err(PlanDiagnostic::source_closure)?;
    prepare_ecu_sources(
        plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff: false,
            with_app_tests: false,
        },
        inputs,
    )
}

pub fn prepare_ecu_project<'a>(
    plan: &'a ValidatedIntegrationPlan,
    target: BuildTarget,
    handoff: bool,
) -> Result<PreparedProject<'a>, Vec<PlanDiagnostic>> {
    prepare_ecu_project_with_options(
        plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff,
            with_app_tests: false,
        },
    )
}

pub fn prepare_ecu_project_for_mode<'a>(
    plan: &'a ValidatedIntegrationPlan,
    target: BuildTarget,
    delivery_mode: DeliveryMode,
    handoff: bool,
) -> Result<PreparedProject<'a>, Vec<PlanDiagnostic>> {
    prepare_ecu_project_with_options(
        plan,
        target,
        DeliveryOptions {
            delivery_mode,
            handoff,
            with_app_tests: false,
        },
    )
}

pub fn prepare_ecu_project_with_options<'a>(
    plan: &'a ValidatedIntegrationPlan,
    target: BuildTarget,
    options: DeliveryOptions,
) -> Result<PreparedProject<'a>, Vec<PlanDiagnostic>> {
    let native = NativeInputs::from_plan(plan).map_err(PlanDiagnostic::source_closure)?;
    prepare_ecu_sources(plan, target, options, native)
}

/// Workspace-aware native source preparation is the application/member entrypoint.
/// A plan-only native call remains valid for the product reference application.
pub fn prepare_ecu_project_for_workspace(
    workspace: &Workspace,
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
    handoff: bool,
) -> Result<PreparedProject<'static>, Vec<PlanDiagnostic>> {
    prepare_ecu_project_for_workspace_with_options(
        workspace,
        plan,
        target,
        DeliveryOptions {
            delivery_mode: DeliveryMode::StandaloneVirtualEcu,
            handoff,
            with_app_tests: false,
        },
    )
}

pub fn prepare_ecu_project_for_workspace_mode(
    workspace: &Workspace,
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
    delivery_mode: DeliveryMode,
    handoff: bool,
) -> Result<PreparedProject<'static>, Vec<PlanDiagnostic>> {
    prepare_ecu_project_for_workspace_with_options(
        workspace,
        plan,
        target,
        DeliveryOptions {
            delivery_mode,
            handoff,
            with_app_tests: false,
        },
    )
}

pub fn prepare_ecu_project_for_workspace_with_options(
    workspace: &Workspace,
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
    options: DeliveryOptions,
) -> Result<PreparedProject<'static>, Vec<PlanDiagnostic>> {
    if workspace
        .project_manifest()
        .is_some_and(|manifest| manifest.layers.is_some())
    {
        let identity = workspace
            .layered_plan_identity()
            .map_err(PlanDiagnostic::source_closure)?;
        let application =
            workspace.active_application_identity(&plan.application_slot_descriptors()?);
        if plan
            .sources()
            .first()
            .and_then(|source| source.project_identity())
            != Some(identity.as_str())
            || plan
                .description()
                .validation_dependencies
                .get("project.application.sha256")
                != application.as_ref()
        {
            return Err(PlanDiagnostic::source_closure(crate::product_message!(
                "backend.prepared.plan_source_members_stale"
            )));
        }
    }
    let native = NativeInputs::from_workspace(
        workspace,
        workspace
            .project_manifest()
            .filter(|manifest| manifest.layers.is_some())
            .map_or_else(
                || plan.description().required_extension_definitions.clone(),
                |manifest| manifest.accepted_extension_definitions.clone(),
            ),
    )
    .map_err(PlanDiagnostic::source_closure)?;
    if native.configuration.len() != plan.sources().len()
        || !plan.sources().iter().all(|source| {
            native.configuration.iter().any(|(path, bytes)| {
                path == source.logical_path() && bytes.as_slice() == source.bytes()
            })
        })
        || plan.description().rule_set_identity != native.resources.rule_set_identity
    {
        return Err(PlanDiagnostic::source_closure(crate::product_message!(
            "backend.prepared.plan_source_members_stale"
        )));
    }
    if plan
        .description()
        .validation_dependencies
        .get("definitions.sha256")
        != Some(&native.definition_fingerprint)
    {
        let scoped = workspace.integration_plan_for_catalog(&native.guard.catalog)?;
        prepare_ecu_sources(&scoped, target, options, native)
    } else {
        prepare_ecu_sources(plan, target, options, native)
    }
}

fn prepare_ecu_sources(
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
    options: DeliveryOptions,
    native: NativeInputs,
) -> Result<PreparedProject<'static>, Vec<PlanDiagnostic>> {
    let DeliveryOptions {
        delivery_mode,
        handoff,
        with_app_tests,
    } = options;
    if delivery_mode.is_config_only() && with_app_tests {
        return Err(PlanDiagnostic::source_closure(crate::product_message!(
            "backend.delivery.config_only_app_tests_conflict"
        )));
    }
    if with_app_tests
        && plan
            .description()
            .composition
            .as_ref()
            .is_some_and(|composition| {
                composition
                    .components
                    .iter()
                    .any(|c| c.instance_id.is_some())
            })
    {
        return Err(PlanDiagnostic::source_closure(crate::product_message!(
            "backend.delivery.multi_instance_app_tests_conflict"
        )));
    }
    if !delivery_mode.is_config_only() && native.application.is_empty() {
        return Err(PlanDiagnostic::application_uninitialized(plan));
    }
    let (rendered, mut readme) = plan.render_ecu_sources_for_mode(target, delivery_mode)?;
    let source_owners = if delivery_mode.is_config_only() {
        BTreeMap::new()
    } else {
        crate::integration::ecu::source_assets(target).map_err(PlanDiagnostic::source_closure)?
    };
    let mut files = BTreeMap::new();
    for (path, bytes) in rendered {
        let source = source_owners
            .get(&path)
            .copied()
            .filter(|asset| asset.bytes == bytes.as_ref());
        insert(&mut files, path, bytes, source).map_err(PlanDiagnostic::source_closure)?;
    }
    let slots = plan.application_slot_descriptors()?;
    if delivery_mode.is_config_only() {
        let native =
            NativePreparation::new_config_only(&mut files, native, slots, target, handoff, readme)
                .map_err(PlanDiagnostic::source_closure)?;
        return finish_config_only(target, handoff, files, native)
            .map_err(PlanDiagnostic::source_closure);
    }
    if with_app_tests {
        for (path, bytes) in
            crate::integration::emit::app_tests::files(plan, &slots, &native.application)?
        {
            insert(&mut files, path, Cow::Owned(bytes), None)
                .map_err(PlanDiagnostic::source_closure)?;
        }
        readme.push_str(
            "\n## Application unit test scaffold\n\n\
             `generated/test_mocks/` is generator-owned and holds stateful `Mock_Rte.h` / `Mock_Rte.c` alongside pinned MIT ThrowTheSwitch Unity v2.7.0 (`unity.h`, `unity_internals.h`, `unity.c`, `UNITY_LICENSE.txt`; see also `NOTICE`). It refreshes automatically when SWC ports change and is removed when app unit tests are disabled.\n\n\
             `app/tests/` is user-owned and preserved across regenerations. `app/tests/test_app_example.c` is seeded only on initial enablement when `app/tests/` has no existing files. Run only the SWC unit tests with `ctest --test-dir build -R '^app_' --output-on-failure`.\n",
        );
    }
    let native = NativePreparation::new(&mut files, native, slots, target, handoff, readme)
        .map_err(PlanDiagnostic::source_closure)?;
    finish(target, handoff, with_app_tests, files, native).map_err(PlanDiagnostic::source_closure)
}

#[cfg(test)]
mod localization_tests {
    use crate::LocalizedText;
    use crate::integration::PlanDiagnostic;

    #[test]
    fn source_closure_preserves_product_message_without_rendering() {
        let message = crate::product_message!(
            "backend.delivery.source_changed",
            "path" => "D:/用户/{{name}}.arxml",
        );
        let diagnostics = PlanDiagnostic::source_closure(message.clone());
        assert_eq!(diagnostics[0].code, "SOURCE_CLOSURE");
        assert_eq!(diagnostics[0].message, message);
        assert_eq!(
            serde_json::to_value(&diagnostics[0].remedy).unwrap(),
            serde_json::json!({"key": "backend.prepared.source_closure_remedy", "params": {}})
        );
    }

    #[test]
    fn source_closure_preserves_raw_system_error_evidence() {
        let evidence = "外部 {{path}}: permission denied\r\n";
        let diagnostics = PlanDiagnostic::source_closure(LocalizedText::from(evidence));
        assert_eq!(
            serde_json::to_value(&diagnostics[0].message).unwrap(),
            evidence
        );
    }
}

#[cfg(test)]
mod include_name_tests {
    #[test]
    fn a_header_name_may_occur_under_one_include_path_only() {
        let paths = [
            "bsw/comm/Com/include",
            "bsw/comm/Com/src",
            "mcal/Can/include",
            "generated/include",
        ];
        let files = |names: &[&str]| {
            names
                .iter()
                .map(|name| (*name).to_owned())
                .collect::<Vec<_>>()
        };
        let unique = files(&[
            "bsw/comm/Com/include/Com.h",
            "bsw/comm/Com/src/Com_Internal.h",
            "mcal/Can/include/Can.h",
            "kernel/include/list.h",
        ]);
        assert!(super::unique_include_names(unique.iter(), &paths).is_ok());
        for clash in [
            ["bsw/comm/Com/include/Com.h", "generated/include/Com.h"],
            // Quoted includes on case-insensitive file systems (SWS_BSW_00171).
            ["bsw/comm/Com/include/Com.h", "bsw/comm/Com/src/com.H"],
            ["mcal/Can/include/Can.h", "generated/include/can.h"],
        ] {
            let error = super::unique_include_names(files(&clash).iter(), &paths).unwrap_err();
            assert_eq!(
                serde_json::to_value(&error).unwrap()["key"],
                "backend.prepared.include_name_conflict"
            );
        }
    }
}

#[cfg(test)]
mod delivery_path_tests {
    // An unmapped runtime family would fall through to tools/ without an error.
    #[test]
    fn runtime_sources_deliver_to_their_owner_directories() {
        // These assets are placed by their emitters rather than delivered as original sources.
        let generated = std::collections::BTreeMap::from([
            (
                "runtime/bsw/diag/Det/include/Det_MemMap.h.in",
                ("memmap", "include/Det_MemMap.h"),
            ),
            (
                "runtime/ecu/include/Ecu_Config.h",
                ("ecu-config", "include/Ecu_Config.h"),
            ),
            (
                "runtime/ecu/include/Ecu_HostBridge_MemMap.h",
                ("memmap", "include/Ecu_HostBridge_MemMap.h"),
            ),
            (
                "runtime/ecu/include/Rte_Cfg.h",
                ("rte", "include/Rte_Cfg.h"),
            ),
            (
                "runtime/ecu/include/Rte_Com.h",
                ("rte", "include/Rte_Com.h"),
            ),
            (
                "runtime/ecu/include/Rte_DataHandleType.h",
                ("rte", "include/Rte_DataHandleType.h"),
            ),
            (
                "runtime/ecu/include/Rte_Main.h",
                ("rte", "include/Rte_Main.h"),
            ),
            (
                "runtime/ecu/src/Ecu_Execution.c",
                ("ecu-config", "src/Ecu_Execution.c"),
            ),
            (
                "runtime/ecu/src/Ecu_Execution.h",
                ("ecu-config", "src/Ecu_Execution.h"),
            ),
            (
                "runtime/ecu/templates/Ecu_TargetConfig.h.in",
                ("ecu-config", "include/Ecu_TargetConfig.h"),
            ),
            ("runtime/ecu/templates/Rte.h.in", ("rte", "include/Rte.h")),
            (
                "runtime/ecu/templates/SchM_Main.c.in",
                ("ecu-config", "src/SchM_Main.c"),
            ),
        ]);
        let targets = [
            crate::target::BuildTarget::LinuxX64ControlledV1,
            crate::target::BuildTarget::WindowsX64ControlledV1,
        ];
        let originals: Vec<_> = targets
            .into_iter()
            .map(|target| crate::integration::ecu::source_assets(target).unwrap())
            .collect();
        let mut seen = std::collections::BTreeSet::new();
        for asset in crate::resources::AssetInventory::embedded().entries() {
            let path = asset.relative_path;
            if let Some(&(producer, output)) = generated.get(path) {
                assert_eq!(
                    crate::integration::template_of(asset),
                    Some((producer, output.to_owned())),
                    "{path}"
                );
                for original in &originals {
                    assert!(
                        original.values().all(|entry| entry.relative_path != path),
                        "{path} must be rendered, not delivered as an original source"
                    );
                }
                seen.insert(path);
                continue;
            }
            let expected = [
                ("runtime/common/", "common/"),
                ("runtime/bsw/", "bsw/"),
                ("runtime/mcal/", "mcal/"),
                ("runtime/host/", "integration/"),
                ("runtime/ecu/src/", "integration/src/"),
                ("runtime/ecu/include/", "integration/include/"),
            ]
            .iter()
            .find_map(|(source, delivered)| {
                path.strip_prefix(source)
                    .map(|relative| format!("{delivered}{relative}"))
            });
            if let Some(expected) = expected {
                assert_eq!(super::deliver_path(asset).unwrap(), expected);
                if crate::integration::template_of(asset).is_none() {
                    for original in &originals {
                        assert_eq!(original[&expected].relative_path, path);
                    }
                }
            }
        }
        assert_eq!(seen, generated.keys().copied().collect());
        for original in &originals {
            for (delivered, source) in [
                (
                    "bsw/comm/CanSM/src/CanSM.c",
                    "runtime/bsw/comm/CanSM/src/CanSM.c",
                ),
                (
                    "bsw/comm/CanNm/src/CanNm.c",
                    "runtime/bsw/comm/CanNm/src/CanNm.c",
                ),
                ("bsw/comm/Nm/src/Nm.c", "runtime/bsw/comm/Nm/src/Nm.c"),
                ("bsw/mem/NvM/src/NvM.c", "runtime/bsw/mem/NvM/src/NvM.c"),
                ("mcal/Can/src/Can.c", "runtime/mcal/Can/src/Can.c"),
                ("mcal/Fls/src/Fls.c", "runtime/mcal/Fls/src/Fls.c"),
                ("mcal/Gpt/src/Gpt.c", "runtime/mcal/Gpt/src/Gpt.c"),
                ("mcal/Wdg/src/Wdg.c", "runtime/mcal/Wdg/src/Wdg.c"),
                ("bsw/sys/EcuM/src/EcuM.c", "runtime/bsw/sys/EcuM/src/EcuM.c"),
                ("bsw/sys/WdgM/src/WdgM.c", "runtime/bsw/sys/WdgM/src/WdgM.c"),
                (
                    "bsw/sys/WdgIf/src/WdgIf.c",
                    "runtime/bsw/sys/WdgIf/src/WdgIf.c",
                ),
                (
                    "bsw/comm/CanTrcv/src/CanTrcv.c",
                    "runtime/bsw/comm/CanTrcv/src/CanTrcv.c",
                ),
                ("mcal/Dio/src/Dio.c", "runtime/mcal/Dio/src/Dio.c"),
                ("mcal/Adc/src/Adc.c", "runtime/mcal/Adc/src/Adc.c"),
                ("mcal/Pwm/src/Pwm.c", "runtime/mcal/Pwm/src/Pwm.c"),
                (
                    "bsw/io/IoHwAb/src/IoHwAb.c",
                    "runtime/bsw/io/IoHwAb/src/IoHwAb.c",
                ),
                ("mcal/Lin/src/Lin.c", "runtime/mcal/Lin/src/Lin.c"),
                (
                    "bsw/comm/LinTrcv/src/LinTrcv.c",
                    "runtime/bsw/comm/LinTrcv/src/LinTrcv.c",
                ),
                (
                    "bsw/comm/LinIf/src/LinIf.c",
                    "runtime/bsw/comm/LinIf/src/LinIf.c",
                ),
                (
                    "bsw/comm/LinSM/src/LinSM.c",
                    "runtime/bsw/comm/LinSM/src/LinSM.c",
                ),
                (
                    "integration/src/Fls_HostStore.c",
                    "runtime/host/src/Fls_HostStore.c",
                ),
                (
                    "integration/include/Ecu_ComRejection.h",
                    "runtime/ecu/include/Ecu_ComRejection.h",
                ),
                (
                    "integration/src/Ecu_ComRejection.c",
                    "runtime/ecu/src/Ecu_ComRejection.c",
                ),
            ] {
                assert_eq!(original.get(delivered).unwrap().relative_path, source);
            }
            let status = original.get("integration/include/Ecu_Status.h").unwrap();
            assert_eq!(status.relative_path, "runtime/host/include/Ecu_Status.h");
            assert!(!original.contains_key("integration/src/Ecu_Status.c"));
            let version = original.get("common/include/Autra_Version.h").unwrap();
            assert_eq!(
                version.relative_path,
                "runtime/common/include/Autra_Version.h"
            );
            let header = original.get("bsw/comm/CanTp/src/CanTp_Internal.h").unwrap();
            assert_eq!(
                header.relative_path,
                "runtime/bsw/comm/CanTp/src/CanTp_Internal.h"
            );
        }
    }
}
