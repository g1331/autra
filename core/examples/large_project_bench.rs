//! Reproducible offline benchmark for Issue #66 (large-scale ARXML projects).
//!
//! Generates deterministic R24-11 ARXML projects at ~15,500-16,000 object scale
//! (3 CAN channels, 120 frames, 560 signals, full BSW/ECUC stack + 12,000 preserved types;
//! plus the 16,000 preserved types scenario) and measures cold open, projection build,
//! JSON serialization, integration inspection, parameter edit prepare/apply, and undo/redo.
//!
//! Usage:
//!   cargo run --release --locked -p autosar-config-core --example large_project_bench -- \
//!     [--profile both|production|preserved] [--json] [--emit-projection /path/to/out.json]

use autosar_config_core::Workspace;
use autosar_config_core::dbc::{DbcTextInput, generate_dbc_project_files};
use autosar_config_core::integration::IntegrationInspection;
use autosar_config_core::project_model::{
    ChangeSet, ConfigurationChange, FieldRef, ProjectProjection, TypedValue, ValueKind, ValueState,
};
use serde::Serialize;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const AUTOSAR_OPEN: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<AUTOSAR xmlns=\"http://autosar.org/schema/r4.0\" \
xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" \
xsi:schemaLocation=\"http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd\">\
<AR-PACKAGES><AR-PACKAGE><SHORT-NAME>PreservedCatalog</SHORT-NAME><ELEMENTS>";
const AUTOSAR_CLOSE: &str = "</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>\n";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileMetrics {
    profile: String,
    arxml_files: usize,
    arxml_total_bytes: usize,
    object_count: usize,
    field_count: usize,
    reference_count: usize,
    reference_candidate_count: usize,
    instance_definition_count: usize,
    diagnostic_count: usize,
    cold_open_ms: f64,
    projection_build_ms: f64,
    projection_json_ms: f64,
    projection_json_bytes: usize,
    integration_inspect_ms: Option<f64>,
    prepare_change_ms: Option<f64>,
    apply_change_ms: Option<f64>,
    undo_ms: Option<f64>,
    redo_ms: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmittedBundle {
    projection: ProjectProjection,
    integration_inspection: Option<IntegrationInspection>,
}

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Result<Self, Box<dyn std::error::Error>> {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = env::temp_dir().join(format!("{prefix}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&path)?;
        Ok(Self(fs::canonicalize(path)?))
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn elapsed_ms(start: Instant) -> f64 {
    (start.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0
}

fn generate_channel_dbc(
    channel_prefix: &str,
    base_can_id: u32,
    frame_count: usize,
    signals_per_frame: usize,
    fd: bool,
) -> String {
    let mut dbc = String::with_capacity(frame_count * 512);
    dbc.push_str("VERSION \"\"\n\nNS_ :\n\nBS_:\n\nBU_: VehicleEcu GatewayPeer\n\n");
    let dlc = if fd { 16 } else { 8 };
    for index in 0..frame_count {
        let is_tx = index % 2 == 0;
        let can_id = base_can_id + u32::try_from(index).unwrap_or(0);
        let dir_tag = if is_tx { "Tx" } else { "Rx" };
        let sender = if is_tx { "VehicleEcu" } else { "GatewayPeer" };
        let receiver = if is_tx { "GatewayPeer" } else { "VehicleEcu" };
        let msg_name = format!("{channel_prefix}_{dir_tag}Msg_{index:03}");
        dbc.push_str(&format!("BO_ {can_id} {msg_name}: {dlc} {sender}\n"));
        for sig in 0..signals_per_frame {
            let start_bit = sig * 16;
            let sig_name = format!("{channel_prefix}_{dir_tag}Sig_{index:03}_{sig}");
            dbc.push_str(&format!(
                " SG_ {sig_name} : {start_bit}|16@1+ (0.1,0) [0|6553.5] \"unit\" {receiver}\n"
            ));
        }
        dbc.push('\n');
    }
    dbc.push_str("BA_DEF_ \"BusType\" STRING ;\n");
    dbc.push_str("BA_DEF_ BO_ \"GenMsgCycleTime\" INT 0 65535 ;\n");
    dbc.push_str("BA_DEF_ BO_ \"VFrameFormat\" ENUM \"StandardCAN\",\"ExtendedCAN\",\"reserved\",\"J1939PG\",\"StandardCAN_FD\",\"ExtendedCAN_FD\" ;\n");
    dbc.push_str("BA_DEF_DEF_ \"BusType\" \"CAN\" ;\n");
    dbc.push_str("BA_DEF_DEF_ \"GenMsgCycleTime\" 20 ;\n");
    dbc.push_str("BA_DEF_DEF_ \"VFrameFormat\" \"StandardCAN\" ;\n");
    if fd {
        dbc.push_str("BA_ \"BusType\" \"CAN FD\";\n");
    }
    for index in 0..frame_count {
        let can_id = base_can_id + u32::try_from(index).unwrap_or(0);
        let cycle = 10 + (index % 5) * 10;
        dbc.push_str(&format!("BA_ \"GenMsgCycleTime\" BO_ {can_id} {cycle};\n"));
        if fd {
            dbc.push_str(&format!("BA_ \"VFrameFormat\" BO_ {can_id} 4;\n"));
        }
    }
    dbc
}

fn generate_preserved_types_arxml(count: usize) -> String {
    let mut xml = String::with_capacity(AUTOSAR_OPEN.len() + AUTOSAR_CLOSE.len() + count * 176);
    xml.push_str(AUTOSAR_OPEN);
    for index in 0..count {
        xml.push_str(&format!(
            "<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>Preserved_{index:05}</SHORT-NAME>\
             <CATEGORY>VALUE</CATEGORY><ADMIN-DATA><LANGUAGE>EN</LANGUAGE></ADMIN-DATA>\
             </IMPLEMENTATION-DATA-TYPE>"
        ));
    }
    xml.push_str(AUTOSAR_CLOSE);
    xml
}

fn run_production_profile(
    frames_per_channel: usize,
    preserved_count: usize,
    emit_path: Option<&Path>,
) -> Result<ProfileMetrics, Box<dyn std::error::Error>> {
    let scratch = TempDir::new("autra-bench-prod")?;
    let inputs = vec![
        DbcTextInput {
            channel_name: "PowertrainFd".into(),
            file_name: "powertrain_fd.dbc".into(),
            bytes: generate_channel_dbc("PT", 0x100, frames_per_channel, 6, true).into_bytes(),
        },
        DbcTextInput {
            channel_name: "ChassisCan".into(),
            file_name: "chassis.dbc".into(),
            bytes: generate_channel_dbc("CH", 0x200, frames_per_channel, 4, false).into_bytes(),
        },
        DbcTextInput {
            channel_name: "BodyCan".into(),
            file_name: "body.dbc".into(),
            bytes: generate_channel_dbc("BD", 0x300, frames_per_channel, 4, false).into_bytes(),
        },
    ];
    let (generated_files, _report) =
        generate_dbc_project_files("VehicleBench", "VehicleEcu", &inputs)
            .map_err(|err| format!("DBC project generation failed: {err:?}"))?;

    let mut arxml_paths = Vec::new();
    let mut total_bytes = 0usize;
    for file in generated_files {
        if !file.path.ends_with(".arxml") {
            continue;
        }
        let target = scratch.path().join(&file.path);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        total_bytes += file.contents.len();
        fs::write(&target, &file.contents)?;
        arxml_paths.push(target);
    }
    if preserved_count > 0 {
        let preserved_xml = generate_preserved_types_arxml(preserved_count);
        total_bytes += preserved_xml.len();
        let preserved_path = scratch.path().join("preserved_types.arxml");
        fs::write(&preserved_path, &preserved_xml)?;
        arxml_paths.push(preserved_path);
    }

    let arxml_files = arxml_paths.len();
    let open_start = Instant::now();
    let mut workspace =
        Workspace::open(arxml_paths).map_err(|err| format!("Workspace::open failed: {err:?}"))?;
    let cold_open_ms = elapsed_ms(open_start);

    let fingerprint = workspace
        .input_fingerprint()
        .map_err(|err| format!("input_fingerprint failed: {err:?}"))?;

    let proj_start = Instant::now();
    let projection = workspace
        .project_projection(&fingerprint)
        .map_err(|err| format!("project_projection failed: {err:?}"))?;
    let projection_build_ms = elapsed_ms(proj_start);

    let json_start = Instant::now();
    let encoded = serde_json::to_vec(&projection)?;
    let projection_json_ms = elapsed_ms(json_start);
    let projection_json_bytes = encoded.len();

    let inspect_start = Instant::now();
    let inspection = workspace.inspect_integration();
    let integration_inspect_ms = Some(elapsed_ms(inspect_start));

    if let Some(out_path) = emit_path {
        let bundle = EmittedBundle {
            projection: projection.clone(),
            integration_inspection: Some(inspection),
        };
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(out_path, serde_json::to_vec(&bundle)?)?;
    }

    // Measure a realistic writable parameter edit: update a ComSignalInitValue (or CanIfTxPduCanId).
    let target_field = projection
        .fields
        .iter()
        .find(|f| {
            f.definition.writable
                && f.definition.definition_id.ends_with("/ComSignalInitValue")
                && matches!(f.current, ValueState::Explicit { .. })
        })
        .or_else(|| {
            projection.fields.iter().find(|f| {
                f.definition.writable
                    && f.definition.kind == Some(ValueKind::Integer)
                    && matches!(f.current, ValueState::Explicit { .. })
            })
        });

    let (prepare_change_ms, apply_change_ms, undo_ms, redo_ms) = if let Some(field) = target_field {
        let current_lex = match &field.current {
            ValueState::Explicit { value } => value.lexeme.clone(),
            ValueState::Absent => "0".into(),
        };
        let kind = field.definition.kind.unwrap_or(ValueKind::String);
        let next_lex = if current_lex == "42" { "43" } else { "42" };
        let change_set = ChangeSet {
            workspace_epoch: projection.workspace_epoch.clone(),
            input_fingerprint: projection.input_fingerprint.clone(),
            definition_fingerprint: projection.definition_fingerprint.clone(),
            changes: vec![ConfigurationChange::SetValue {
                change_id: field.field_id.clone(),
                field: FieldRef::Existing {
                    field_id: field.field_id.clone(),
                },
                expected: field.current.clone(),
                value: ValueState::Explicit {
                    value: TypedValue {
                        kind,
                        lexeme: next_lex.into(),
                    },
                },
            }],
        };

        let prep_start = Instant::now();
        let preview = workspace
            .prepare_change(&change_set)
            .map_err(|err| format!("prepare_change failed: {err:?}"))?;
        let prep_ms = elapsed_ms(prep_start);

        let apply_start = Instant::now();
        let _outcome = workspace
            .apply_change(&change_set, &preview.change_revision)
            .map_err(|err| format!("apply_change failed: {err:?}"))?;
        let apply_ms = elapsed_ms(apply_start);

        let undo_start = Instant::now();
        let _ = workspace
            .undo()
            .map_err(|err| format!("undo failed: {err:?}"))?;
        let undo_elapsed = elapsed_ms(undo_start);

        let redo_start = Instant::now();
        let _ = workspace
            .redo()
            .map_err(|err| format!("redo failed: {err:?}"))?;
        let redo_elapsed = elapsed_ms(redo_start);

        (
            Some(prep_ms),
            Some(apply_ms),
            Some(undo_elapsed),
            Some(redo_elapsed),
        )
    } else {
        (None, None, None, None)
    };

    Ok(ProfileMetrics {
        profile: "production_ecu_16k".into(),
        arxml_files,
        arxml_total_bytes: total_bytes,
        object_count: projection.objects.len(),
        field_count: projection.fields.len(),
        reference_count: projection.references.len(),
        reference_candidate_count: projection.reference_candidates.len()
            + projection
                .reference_targets_by_definition
                .values()
                .map(Vec::len)
                .sum::<usize>(),
        instance_definition_count: projection.instance_definitions.len()
            + projection.definition_templates.len(),
        diagnostic_count: projection.diagnostics.len(),
        cold_open_ms,
        projection_build_ms,
        projection_json_ms,
        projection_json_bytes,
        integration_inspect_ms,
        prepare_change_ms,
        apply_change_ms,
        undo_ms,
        redo_ms,
    })
}

fn run_preserved_16k_profile(
    emit_path: Option<&Path>,
) -> Result<ProfileMetrics, Box<dyn std::error::Error>> {
    let scratch = TempDir::new("autra-bench-preserved")?;
    let xml = generate_preserved_types_arxml(16_000);
    let total_bytes = xml.len();
    let path = scratch.path().join("large_16k.arxml");
    fs::write(&path, &xml)?;

    let open_start = Instant::now();
    let workspace = Workspace::open(vec![path])
        .map_err(|err| format!("Workspace::open (preserved_16k) failed: {err:?}"))?;
    let cold_open_ms = elapsed_ms(open_start);

    let fingerprint = workspace
        .input_fingerprint()
        .map_err(|err| format!("input_fingerprint failed: {err:?}"))?;

    let proj_start = Instant::now();
    let projection = workspace
        .project_projection(&fingerprint)
        .map_err(|err| format!("project_projection failed: {err:?}"))?;
    let projection_build_ms = elapsed_ms(proj_start);

    let json_start = Instant::now();
    let encoded = serde_json::to_vec(&projection)?;
    let projection_json_ms = elapsed_ms(json_start);
    let projection_json_bytes = encoded.len();

    if let Some(out_path) = emit_path {
        let bundle = EmittedBundle {
            projection: projection.clone(),
            integration_inspection: None,
        };
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(out_path, serde_json::to_vec(&bundle)?)?;
    }

    Ok(ProfileMetrics {
        profile: "preserved_16k".into(),
        arxml_files: 1,
        arxml_total_bytes: total_bytes,
        object_count: projection.objects.len(),
        field_count: projection.fields.len(),
        reference_count: projection.references.len(),
        reference_candidate_count: projection.reference_candidates.len()
            + projection
                .reference_targets_by_definition
                .values()
                .map(Vec::len)
                .sum::<usize>(),
        instance_definition_count: projection.instance_definitions.len()
            + projection.definition_templates.len(),
        diagnostic_count: projection.diagnostics.len(),
        cold_open_ms,
        projection_build_ms,
        projection_json_ms,
        projection_json_bytes,
        integration_inspect_ms: None,
        prepare_change_ms: None,
        apply_change_ms: None,
        undo_ms: None,
        redo_ms: None,
    })
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let mut profile = "both".to_owned();
    let mut json_output = false;
    let mut emit_projection: Option<PathBuf> = None;
    let mut emit_preserved: Option<PathBuf> = None;
    let mut frames_per_channel: usize = 40;
    let mut preserved_count: usize = 12_000;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--profile" => {
                profile = args.next().ok_or("missing value for --profile")?;
            }
            "--frames-per-channel" => {
                frames_per_channel = args
                    .next()
                    .ok_or("missing value for --frames-per-channel")?
                    .parse()?;
            }
            "--preserved" => {
                preserved_count = args
                    .next()
                    .ok_or("missing value for --preserved")?
                    .parse()?;
            }
            "--json" => json_output = true,
            "--emit-projection" => {
                emit_projection = Some(PathBuf::from(
                    args.next().ok_or("missing value for --emit-projection")?,
                ));
            }
            "--emit-preserved-projection" => {
                emit_preserved = Some(PathBuf::from(
                    args.next()
                        .ok_or("missing value for --emit-preserved-projection")?,
                ));
            }
            other => return Err(format!("unknown argument: {other}").into()),
        }
    }

    let mut results = Vec::new();
    if profile == "both" || profile == "production" {
        results.push(run_production_profile(
            frames_per_channel,
            preserved_count,
            emit_projection.as_deref(),
        )?);
    }
    if profile == "both" || profile == "preserved" {
        results.push(run_preserved_16k_profile(emit_preserved.as_deref())?);
    }

    if json_output {
        println!("{}", serde_json::to_string_pretty(&results)?);
    } else {
        for m in &results {
            println!("=== {} ===", m.profile);
            println!(
                "  Inputs:     {} files, {:.2} MiB ARXML",
                m.arxml_files,
                m.arxml_total_bytes as f64 / (1024.0 * 1024.0)
            );
            println!(
                "  Projection: {} objects, {} fields, {} refs, {} ref_candidates, {} inst_defs, {} diags",
                m.object_count,
                m.field_count,
                m.reference_count,
                m.reference_candidate_count,
                m.instance_definition_count,
                m.diagnostic_count
            );
            println!(
                "  Payload:    {:.2} MiB JSON ({} bytes)",
                m.projection_json_bytes as f64 / (1024.0 * 1024.0),
                m.projection_json_bytes
            );
            println!("  cold_open:           {:>8.2} ms", m.cold_open_ms);
            println!("  projection_build:    {:>8.2} ms", m.projection_build_ms);
            println!("  projection_json:     {:>8.2} ms", m.projection_json_ms);
            if let Some(v) = m.integration_inspect_ms {
                println!("  integration_inspect: {:>8.2} ms", v);
            }
            if let Some(v) = m.prepare_change_ms {
                println!("  prepare_change:      {:>8.2} ms", v);
            }
            if let Some(v) = m.apply_change_ms {
                println!("  apply_change:        {:>8.2} ms", v);
            }
            if let Some(v) = m.undo_ms {
                println!("  undo:                {:>8.2} ms", v);
            }
            if let Some(v) = m.redo_ms {
                println!("  redo:                {:>8.2} ms", v);
            }
        }
    }
    Ok(())
}
