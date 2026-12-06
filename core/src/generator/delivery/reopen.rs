use super::{
    HANDOFF_PATH, HandoffMetadata, InputKind, PROJECT_PATH, consumer_catalog, digest, read_source,
    refuse_links,
};
use crate::Workspace;
use crate::arxml::ProjectManifest;
use crate::definitions::DefinitionCatalog;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

/// A reconstructed native project imported from a handoff package.
pub struct NativeHandoff {
    pub workspace: Workspace,
    pub metadata: HandoffMetadata,
}

struct PrivateDirectory(PathBuf);
impl Drop for PrivateDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct VerifiedPackage {
    directory: PrivateDirectory,
    metadata: HandoffMetadata,
    catalog: DefinitionCatalog,
    files: BTreeMap<String, Vec<u8>>,
}

fn diagnostics(errors: Vec<crate::integration::PlanDiagnostic>) -> crate::LocalizedText {
    crate::LocalizedText::messages(errors.into_iter().map(|error| {
        crate::LocalizedText::messages([
            crate::product_message!("backend.delivery.plan_diagnostic", "code" => error.code),
            error.message,
            error.remedy,
        ])
    }))
}

fn verify_members(
    manifest: &ProjectManifest,
    metadata: &HandoffMetadata,
) -> Result<(), crate::LocalizedText> {
    if manifest.declared_release != "R24-11"
        || manifest.accepted_extension_definitions
            != metadata.resource_identities.required_extension_definitions
        || manifest.inputs.len() + manifest.application_inputs.len()
            != metadata.input_snapshots.len()
    {
        return Err(crate::product_message!(
            "backend.delivery.source_membership_mismatch"
        ));
    }
    for input in &metadata.input_snapshots {
        let matched = match input.kind {
            InputKind::Arxml => manifest
                .inputs
                .iter()
                .any(|member| member.path == input.logical_path && member.role_hint == input.role),
            InputKind::Application | InputKind::InactiveApplication => {
                manifest.application_inputs.iter().any(|member| {
                    member.path == input.logical_path
                        && Some(member.producer_slot.as_str()) == input.producer_slot.as_deref()
                })
            }
        };
        if !matched {
            return Err(
                crate::product_message!("backend.delivery.manifest_snapshot_unowned", "path" => input.logical_path),
            );
        }
    }
    Ok(())
}

fn check_retired_profile(
    target_bytes: &[u8],
    metadata: &HandoffMetadata,
) -> Result<(), crate::LocalizedText> {
    if let Ok(target) = serde_json::from_slice::<serde_json::Value>(target_bytes)
        && target.get("profile").and_then(serde_json::Value::as_str) == Some("host")
    {
        return Err(crate::product_message!(
            "backend.delivery.retired_profile",
            "profile" => "host-can-v1"
        ));
    }
    if matches!(
        metadata.profile_id.as_str(),
        "singlecore-multi-swc-v1" | "host-can-v1" | "epic4-single-application-v1"
    ) {
        return Err(crate::product_message!(
            "backend.delivery.retired_profile",
            "profile" => metadata.profile_id
        ));
    }
    Ok(())
}

fn prepare_package(
    package: &Path,
    catalog: &DefinitionCatalog,
) -> Result<VerifiedPackage, crate::LocalizedText> {
    refuse_links(package, false)?;
    let target = read_source(&package.join("target.json"))?;
    let metadata = super::ownership::metadata_from_target(&target)?
        .ok_or_else(|| crate::product_message!("backend.delivery.native_identity_required"))?;
    check_retired_profile(&target, &metadata)?;
    super::ownership::validate_metadata(&metadata)?;
    let handoff_bytes = read_source(&package.join(HANDOFF_PATH))?;
    let declared: HandoffMetadata = serde_json::from_slice(&handoff_bytes)
        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    if declared != metadata {
        return Err(crate::product_message!(
            "backend.delivery.handoff_snapshot_mismatch"
        ));
    }
    let selected = consumer_catalog(
        catalog,
        &metadata.resource_identities.required_extension_definitions,
    )?;
    let manifest_bytes = read_source(&package.join(PROJECT_PATH))?;
    let manifest: ProjectManifest = serde_json::from_slice(&manifest_bytes)
        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    verify_members(&manifest, &metadata)?;
    let mut payload = BTreeMap::new();
    payload.insert(PROJECT_PATH.to_owned(), manifest_bytes);
    let mut total = payload[PROJECT_PATH].len();
    for input in &metadata.input_snapshots {
        let bytes = read_source(&package.join(&input.package_path))?;
        if digest(&bytes) != input.sha256 {
            return Err(
                crate::product_message!("backend.delivery.mapped_snapshot_changed", "path" => input.logical_path),
            );
        }
        total = total
            .checked_add(bytes.len())
            .ok_or_else(|| crate::product_message!("backend.delivery.package_size_overflow"))?;
        if total > 512 * 1024 * 1024 {
            return Err(crate::product_message!(
                "backend.delivery.package_size_exceeded"
            ));
        }
        payload.insert(input.package_path.clone(), bytes);
    }
    let directory = PrivateDirectory(super::super::output::reserve_directory(
        &std::env::temp_dir(),
        "native-import",
        std::ffi::OsStr::new("source"),
    )?);
    fs::write(
        directory.0.join("workbench-project.json"),
        &payload[PROJECT_PATH],
    )
    .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    for input in &metadata.input_snapshots {
        let path = directory.0.join(super::safe_relative(&input.logical_path)?);
        fs::create_dir_all(
            path.parent()
                .ok_or_else(|| crate::product_message!("backend.delivery.input_parent_required"))?,
        )
        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
        fs::write(path, &payload[&input.package_path])
            .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    }
    let workspace = Workspace::open_project_with_catalog(
        &directory.0.join("workbench-project.json"),
        &selected,
    )?;
    let plan = workspace.saved_integration_plan().map_err(diagnostics)?;
    if manifest.layers.is_none()
        && plan.description().required_extension_definitions
            != metadata.resource_identities.required_extension_definitions
    {
        return Err(crate::product_message!(
            "backend.delivery.extension_dependency_mismatch"
        ));
    }
    Ok(VerifiedPackage {
        directory,
        metadata,
        catalog: selected,
        files: payload,
    })
}

/// Refuses a package by its declared handoff format before reading anything else.
pub fn require_current_format(package: &Path) -> Result<(), crate::LocalizedText> {
    let path = [HANDOFF_PATH, "handoff.json"]
        .map(|path| package.join(path))
        .into_iter()
        .find(|path| path.exists())
        .ok_or_else(|| crate::product_message!("backend.delivery.explicit_handoff_required"))?;
    let file = fs::symlink_metadata(&path)
        .map_err(|error| crate::LocalizedText::from(format!("{}: {error}", path.display())))?;
    if !file.is_file() || file.file_type().is_symlink() || file.len() > 50 * 1024 * 1024 {
        return Err(crate::product_message!(
            "backend.project.handoff_metadata_invalid"
        ));
    }
    let metadata: serde_json::Value = serde_json::from_slice(
        &fs::read(&path).map_err(|error| crate::LocalizedText::from(error.to_string()))?,
    )
    .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    match metadata["format"].as_str() {
        Some(super::FORMAT) => Ok(()),
        Some(
            format @ ("autosar-ecu-handoff-v1"
            | "autosar-host-handoff-v1"
            | "autosar-workbench-handoff-v2"
            | "autosar-workbench-handoff-v3"
            | "autosar-workbench-handoff-v4"),
        ) => Err(crate::product_message!(
            "backend.project.retired_handoff_format",
            "format" => format
        )),
        _ => Err(crate::product_message!(
            "backend.project.handoff_format_unsupported"
        )),
    }
}

/// Import a handoff package into a new empty workspace directory without official resources.
pub fn open_handoff(
    package: &Path,
    new_workspace_directory: &Path,
    catalog: &DefinitionCatalog,
) -> Result<NativeHandoff, crate::LocalizedText> {
    require_current_format(package)?;
    let verified = prepare_package(package, catalog)?;
    let output = super::super::output::output_path(new_workspace_directory)?;
    let output_identity = super::comparison_path(&output)?;
    let package = super::comparison_path(package)?;
    if output_identity.starts_with(&package) || package.starts_with(&output_identity) {
        return Err(crate::product_message!(
            "backend.delivery.import_output_overlap"
        ));
    }
    let existed = match fs::symlink_metadata(&output) {
        Ok(metadata) if metadata.is_dir() => {
            if fs::read_dir(&output)
                .map_err(|error| crate::LocalizedText::from(error.to_string()))?
                .next()
                .is_some()
            {
                return Err(crate::product_message!(
                    "backend.delivery.import_empty_directory_required"
                ));
            }
            true
        }
        Ok(_) => {
            return Err(crate::product_message!(
                "backend.delivery.import_plain_directory_required"
            ));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(error.to_string().into()),
    };
    let parent = output
        .parent()
        .ok_or_else(|| crate::product_message!("backend.delivery.import_parent_required"))?;
    fs::create_dir_all(parent).map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    let publish = PrivateDirectory(super::super::output::reserve_directory(
        parent,
        "native-source",
        output
            .file_name()
            .ok_or_else(|| crate::product_message!("backend.delivery.import_name_required"))?,
    )?);
    fs::write(
        publish.0.join("workbench-project.json"),
        &verified.files[PROJECT_PATH],
    )
    .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    for input in &verified.metadata.input_snapshots {
        let path = publish.0.join(super::safe_relative(&input.logical_path)?);
        fs::create_dir_all(
            path.parent()
                .ok_or_else(|| crate::product_message!("backend.delivery.input_parent_required"))?,
        )
        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
        fs::write(path, &verified.files[&input.package_path])
            .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    }
    let check = Workspace::open_project_with_catalog(
        &publish.0.join("workbench-project.json"),
        &verified.catalog,
    )?;
    check.generation_snapshot()?;
    refuse_links(&output, true)?;
    if existed {
        fs::remove_dir(&output).map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    }
    if let Err(error) = fs::rename(&publish.0, &output) {
        if existed {
            fs::create_dir(&output).map_err(|restore| {
                crate::product_message!("backend.delivery.import_restore_failed", "error" => error.to_string(), "restore" => restore.to_string())
            })?;
        }
        return Err(
            crate::product_message!("backend.delivery.import_publication_failed", "error" => error.to_string()),
        );
    }
    let workspace = Workspace::open_project_with_catalog(
        &output.join("workbench-project.json"),
        &verified.catalog,
    )?;
    drop(verified.directory);
    Ok(NativeHandoff {
        workspace,
        metadata: verified.metadata,
    })
}

#[cfg(test)]
mod localization_tests {
    use super::diagnostics;
    use crate::LocalizedText;
    use crate::integration::{DiagnosticCategory, PlanDiagnostic};

    #[test]
    fn plan_errors_preserve_code_message_remedy_and_external_evidence() {
        let evidence = "xml parser {{name}}\r\n原始证据";
        let error = diagnostics(vec![PlanDiagnostic {
            category: DiagnosticCategory::Tool,
            code: "SOURCE_CLOSURE".into(),
            file: None,
            object: None,
            message: LocalizedText::from(evidence),
            remedy: crate::product_message!("backend.prepared.source_closure_remedy",),
        }]);
        assert_eq!(
            serde_json::to_value(error).unwrap(),
            serde_json::json!([[
                {"key": "backend.delivery.plan_diagnostic", "params": {"code": "SOURCE_CLOSURE"}},
                evidence,
                {"key": "backend.prepared.source_closure_remedy", "params": {}},
            ]])
        );
    }
}
