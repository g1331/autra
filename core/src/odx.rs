//! ISO 22901-1 (ODX 2.2.0) `.odx-d` diagnostic database export and structural validation.
//!
//! All exported diagnostic elements are extracted directly from the workspace's authoritative
//! AUTOSAR Classic ARXML sources (Dcm, CanTp, CanIf, Dem, COMPU-METHOD, UNIT, DATA-CONSTR),
//! shared by both `autra-cli` and the desktop workbench.

mod emit;
mod extract;
mod validate;

use crate::Workspace;
use crate::arxml::safe_path;
use crate::message::LocalizedText;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

pub use validate::{OdxValidationReport, validate_odx_d_xml};

/// ISO 22901-1 ODX model version emitted on the root `<ODX>` element.
pub const ODX_MODEL_VERSION: &str = "2.2.0";

/// Summary counts describing the exported ODX-D diagnostic database.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct OdxSummary {
    pub ecu_name: String,
    pub session_count: u32,
    pub did_count: u32,
    pub writable_did_count: u32,
    pub security_level_count: u32,
    pub routine_count: u32,
    pub dtc_count: u32,
    pub freeze_frame_count: u32,
    pub service_count: u32,
}

/// Complete rendered ISO 22901-1 ODX-D document produced from a workspace.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct OdxExportDocument {
    pub ecu_name: String,
    pub suggested_file_name: String,
    pub summary: OdxSummary,
    pub xml: String,
}

/// File export result returned by both CLI and desktop workbench ODX-D export flows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct OdxExportOutcome {
    pub ecu_name: String,
    pub output_path: String,
    pub bytes_written: u64,
    pub summary: OdxSummary,
}

/// Extract the workspace's AUTOSAR diagnostic configuration and emit a validated ISO 22901-1
/// (`MODEL-VERSION="2.2.0"`) `.odx-d` XML document.
pub fn export_workspace_odx_d(workspace: &Workspace) -> Result<OdxExportDocument, LocalizedText> {
    let model = extract::extract_odx_model(workspace)?;
    let (xml, summary) = emit::emit_odx_d(&model);
    if let Err(detail) = validate_odx_d_xml(&xml) {
        return Err(crate::product_message!(
            "backend.odx.export_self_check_failed",
            "detail" => detail
        ));
    }
    let stem = sanitize_file_stem(&model.ecu_name);
    Ok(OdxExportDocument {
        ecu_name: model.ecu_name,
        suggested_file_name: format!("{stem}.odx-d"),
        summary,
        xml,
    })
}

/// Export a validated ISO 22901-1 `.odx-d` diagnostic database directly to `output_path`.
pub fn export_workspace_odx_d_to_file(
    workspace: &Workspace,
    output_path: &Path,
) -> Result<OdxExportOutcome, LocalizedText> {
    if output_path.as_os_str().is_empty() {
        return Err(crate::product_message!(
            "backend.odx.export_output_path_required"
        ));
    }
    if output_path.exists() && output_path.is_dir() {
        return Err(crate::product_message!(
            "backend.odx.export_output_path_is_directory",
            "path" => output_path.display()
        ));
    }
    if let Some(parent) = output_path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent).map_err(|err| {
            crate::product_message!(
                "backend.odx.export_write_failed",
                "path" => output_path.display(),
                "detail" => err.to_string()
            )
        })?;
    }
    safe_path(output_path, true)?;

    let doc = export_workspace_odx_d(workspace)?;
    let bytes = doc.xml.as_bytes();
    fs::write(output_path, bytes).map_err(|err| {
        crate::product_message!(
            "backend.odx.export_write_failed",
            "path" => output_path.display(),
            "detail" => err.to_string()
        )
    })?;

    Ok(OdxExportOutcome {
        ecu_name: doc.ecu_name,
        output_path: output_path.display().to_string(),
        bytes_written: bytes.len() as u64,
        summary: doc.summary,
    })
}

fn sanitize_file_stem(raw: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "ecu-diagnostics".to_owned()
    } else {
        out
    }
}

impl Workspace {
    /// Render the workspace's configured AUTOSAR diagnostics as an ISO 22901-1 (ODX 2.2.0) `.odx-d` XML document.
    pub fn export_odx_d(&self) -> Result<OdxExportDocument, LocalizedText> {
        export_workspace_odx_d(self)
    }

    /// Export the workspace's configured AUTOSAR diagnostics to an ISO 22901-1 `.odx-d` file at `output_path`.
    pub fn export_odx_d_to_file(
        &self,
        output_path: &Path,
    ) -> Result<OdxExportOutcome, LocalizedText> {
        export_workspace_odx_d_to_file(self, output_path)
    }
}
