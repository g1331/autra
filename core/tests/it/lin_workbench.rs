//! Integration tests for transactional LDF workspace import, global Undo/Redo,
//! LIN communication projection, and atomic schedule table editing (#992).
use super::Scratch;
use crate::support::lin_stack::SAMPLE_LIN22_LDF;
use crate::support::os_variants::counter_variant;
use autosar_config_core::Workspace;
use autosar_config_core::ldf::{
    LdfCommChannelMode, LdfWorkspaceImportRequest, LinScheduleEditAction, LinScheduleEditRequest,
    apply_ldf_workspace_import, apply_lin_schedule_edit, preview_ldf_workspace_import,
    preview_lin_schedule_edit, project_lin_communication,
};
use std::fs;
use std::path::PathBuf;

#[test]
fn standard_can_ecu_has_an_empty_lin_projection() {
    let scratch = Scratch::new();
    let ecu = Workspace::create(&scratch.0, "CanOnly").unwrap();
    for channel in [None, Some("/Missing")] {
        let view = project_lin_communication(&ecu, channel).unwrap();
        assert!(view.channels.is_empty());
        assert_eq!(view.workspace_revision, ecu.revision());
    }
}

fn open_standard_ecu_workspace(scratch: &Scratch) -> (Workspace, PathBuf) {
    let project_dir = scratch.0.join("ecu");
    fs::create_dir_all(&project_dir).unwrap();
    let mut paths = Vec::new();
    for source in counter_variant(false, 1) {
        let dest = project_dir.join(source.logical_path());
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&dest, source.bytes()).unwrap();
        paths.push(dest);
    }
    let ws = Workspace::open(paths).unwrap();
    (ws, project_dir)
}

fn write_ldf(scratch: &Scratch, name: &str, content: &str) -> String {
    let path = scratch.0.join(name);
    fs::write(&path, content).unwrap();
    path.to_string_lossy().into_owned()
}

fn default_ldf_request(ldf_path: String) -> LdfWorkspaceImportRequest {
    LdfWorkspaceImportRequest {
        ldf_path,
        channel_name: None,
        package_name: None,
        lin_channel_id: None,
        include_trcv: false,
        trcv_channel_id: None,
        mcu_clock_ref: None,
        comm_channel_ref: None,
        ecuc_pdu_collection_path: None,
        allow_partial_import: false,
    }
}

#[test]
fn ldf_file_and_workspace_preserve_chinese_descriptions_and_source_bytes() {
    use autosar_config_core::ldf::{LdfEncodingRule, parse_ldf_file};
    use sha2::{Digest, Sha256};

    let scratch = Scratch::new();
    let (ws, _) = open_standard_ecu_workspace(&scratch);
    let path = scratch.0.join("body.ldf");
    let source = format!(
        "// 后视镜\n{}",
        SAMPLE_LIN22_LDF.replace("Unfolded", "已展开")
    );
    let (gbk, _, errors) = encoding_rs::GBK.encode(&source);
    assert!(!errors);
    for bytes in [
        source.as_bytes().to_vec(),
        format!("\u{feff}{source}").into_bytes(),
        gbk.into_owned(),
    ] {
        fs::write(&path, &bytes).unwrap();
        let parsed = parse_ldf_file(&path).unwrap();
        assert!(matches!(
            &parsed.signal_encodings[1].rules[0],
            LdfEncodingRule::Logical { description: Some(text), .. } if text == "已展开"
        ));
        let request = default_ldf_request(path.to_string_lossy().into_owned());
        let preview = preview_ldf_workspace_import(&ws, &request).unwrap();
        assert_eq!(preview.source_lines[0], "// 后视镜");
        assert_eq!(preview.ldf_sha256, hex::encode(Sha256::digest(&bytes)));
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }
}

#[test]
fn ldf_import_auto_creates_comm_channel_commits_atomically_and_undoes_in_one_step() {
    let scratch = Scratch::new();
    let (mut ws, _dir) = open_standard_ecu_workspace(&scratch);
    let initial_files = ws.view().files.len();
    let ldf_path = write_ldf(&scratch, "body_22.ldf", SAMPLE_LIN22_LDF);

    let req = default_ldf_request(ldf_path);
    let preview = preview_ldf_workspace_import(&ws, &req).expect("preview LIN 2.2 LDF");
    assert!(preview.can_apply, "blockers={:?}", preview.blockers);
    assert!(preview.has_changes);
    assert_eq!(preview.stats.protocol_version, "2.2");
    assert_eq!(
        preview.stats.comm_channel_mode,
        LdfCommChannelMode::AutoCreate
    );
    assert!(preview.stats.auto_created_comm_channel_id.is_some());
    assert!(preview.stats.effective_comm_channel_ref.is_some());
    assert!(
        preview
            .files
            .iter()
            .any(|f| f.before.is_none() && f.changed)
    );

    // Apply with bad revision must fail without mutating workspace
    let bad_err = apply_ldf_workspace_import(&mut ws, &req, "wrong-revision")
        .expect_err("stale revision must fail");
    assert!(
        matches!(bad_err, autosar_config_core::LocalizedText::Message(message) if message.key == "backend.ldf.preview_stale")
    );
    assert_eq!(ws.view().files.len(), initial_files);
    assert!(!ws.view().dirty);

    // Apply with valid revision commits atomically in 1 undo step
    let (view, stats) =
        apply_ldf_workspace_import(&mut ws, &req, &preview.revision).expect("apply LDF import");
    assert!(view.dirty);
    assert_eq!(ws.history_state().undo_depth, 1);
    assert!(ws.view().files.len() > initial_files);
    assert!(!stats.lin_if_channel_path.is_empty());

    // Projection reflects imported channel, frames, and schedules
    let lin_proj = project_lin_communication(&ws, None).expect("project LIN");
    assert_eq!(lin_proj.channels.len(), 1);
    let ch = &lin_proj.channels[0];
    assert_eq!(ch.lin_if_channel_path, stats.lin_if_channel_path);
    assert!(ch.editable);
    assert!(ch.comm_channel_path.is_some());
    assert!(ch.frames.len() >= 3);
    assert!(
        ch.schedules
            .iter()
            .any(|s| s.is_null_schedule && !s.editable)
    );
    assert!(
        ch.schedules
            .iter()
            .any(|s| !s.is_null_schedule && s.editable)
    );

    // Save + reopen roundtrip preserves everything cleanly
    let saved = ws.save().expect("save imported workspace");
    assert!(!saved.dirty);
    assert!(!ws.view().dirty);
    let reopened_paths: Vec<PathBuf> = ws
        .view()
        .files
        .iter()
        .map(|s| PathBuf::from(&s.path))
        .collect();
    let reopened = Workspace::open(reopened_paths).expect("reopen saved workspace");
    let reopened_proj = project_lin_communication(&reopened, None).expect("reopen projection");
    assert_eq!(reopened_proj.channels.len(), 1);
    assert_eq!(reopened_proj.channels[0].frames.len(), ch.frames.len());

    // Single-step global Undo removes newly added files and reverts modified files
    ws.undo().expect("undo LDF import");
    assert_eq!(ws.view().files.len(), initial_files);
    let after_undo_proj = project_lin_communication(&ws, None).expect("proj after undo");
    assert!(after_undo_proj.channels.is_empty());

    // Single-step Redo restores the full LIN stack
    ws.redo().expect("redo LDF import");
    let after_redo_proj = project_lin_communication(&ws, None).expect("proj after redo");
    assert_eq!(after_redo_proj.channels.len(), 1);
}

#[test]
fn ldf_import_blocks_unconsumed_sections_until_checked_and_blocks_300ms_truncation() {
    let scratch = Scratch::new();
    let (ws, _dir) = open_standard_ecu_workspace(&scratch);

    // 1. LIN 2.1 with unconsumed Sporadic_frames section -> requires explicit allow_partial_import
    let ldf_partial = r#"
LIN_description_file;
LIN_protocol_version = "2.1";
LIN_language_version = "2.1";
LIN_speed = 19.2 kbps;

Nodes {
  Master: BodyMaster, 10 ms, 0.5 ms;
  Slaves: DoorSlave;
}

Signals {
  DoorCmd: 8, 0, BodyMaster, DoorSlave;
  DoorState: 8, 0, DoorSlave, BodyMaster;
}

Frames {
  DoorCmdFrame: 0x10, BodyMaster, 1 { DoorCmd, 0; }
  DoorStateFrame: 0x11, DoorSlave, 1 { DoorState, 0; }
}

Sporadic_frames {
  SporadicCmd: DoorCmdFrame;
}

Schedule_tables {
  MainSched {
    DoorCmdFrame delay 10 ms;
    DoorStateFrame delay 7 ms;
  }
}
"#;
    let partial_path = write_ldf(&scratch, "partial_21.ldf", ldf_partial);
    let mut req = default_ldf_request(partial_path);
    let preview = preview_ldf_workspace_import(&ws, &req).expect("preview partial LDF");
    assert!(!preview.unconsumed_sections.is_empty());
    assert!(preview.requires_partial_import_confirmation);
    assert!(!preview.can_apply, "must block until checkbox confirmed");
    assert!(
        !preview.quantization_notes.is_empty(),
        "7 ms delay at 10 ms main period must emit quantization note"
    );

    req.allow_partial_import = true;
    let preview_ok = preview_ldf_workspace_import(&ws, &req).expect("preview with opt-in");
    assert!(preview_ok.can_apply, "blockers={:?}", preview_ok.blockers);

    // 2. Slot delay > 255 ms (300 ms) must be blocked (never silently clamped to 255 ms)
    let ldf_300ms =
        SAMPLE_LIN22_LDF.replace("BodyCmdFrame delay 10 ms;", "BodyCmdFrame delay 300 ms;");
    let path_300 = write_ldf(&scratch, "over_255ms.ldf", &ldf_300ms);
    let preview_300 =
        preview_ldf_workspace_import(&ws, &default_ldf_request(path_300)).expect("preview 300ms");
    assert!(!preview_300.can_apply);
    assert!(
        preview_300.blockers.iter().any(|b| b
            .original_value
            .as_deref()
            .unwrap_or("")
            .contains("300")),
        "expected 300ms blocker, got {:?}",
        preview_300.blockers
    );

    // 3. Unsupported LIN 1.3 protocol version must be blocked
    let ldf_13 = SAMPLE_LIN22_LDF.replace("\"2.2\"", "\"1.3\"");
    let path_13 = write_ldf(&scratch, "lin_13.ldf", &ldf_13);
    let preview_13 =
        preview_ldf_workspace_import(&ws, &default_ldf_request(path_13)).expect("preview 1.3");
    assert!(!preview_13.can_apply);
}

#[test]
fn lin_schedule_edit_supports_same_frame_multi_slot_bounds_and_equivalent_no_dirty() {
    let scratch = Scratch::new();
    let (mut ws, _dir) = open_standard_ecu_workspace(&scratch);
    let ldf_path = write_ldf(&scratch, "sched.ldf", SAMPLE_LIN22_LDF);
    let req = default_ldf_request(ldf_path);
    let preview = preview_ldf_workspace_import(&ws, &req).unwrap();
    apply_ldf_workspace_import(&mut ws, &req, &preview.revision).unwrap();
    ws.save().unwrap();
    assert!(!ws.view().dirty);

    let proj = project_lin_communication(&ws, None).unwrap();
    let ch = &proj.channels[0];
    let normal = ch
        .schedules
        .iter()
        .find(|s| !s.is_null_schedule && s.short_name.contains("Normal"))
        .expect("NormalTable");
    let null_sched = ch
        .schedules
        .iter()
        .find(|s| s.is_null_schedule)
        .expect("NULL_SCHEDULE");
    let frame0 = &ch.frames[0];

    // Handle 0 NULL_SCHEDULE must reject edits
    let null_err = preview_lin_schedule_edit(
        &ws,
        &LinScheduleEditRequest {
            channel_path: ch.lin_if_channel_path.clone(),
            schedule_table_path: null_sched.path.clone(),
            action: LinScheduleEditAction::AddSlot {
                frame_path: frame0.path.clone(),
                delay_ms: 10,
                insert_before_entry_path: None,
            },
        },
    )
    .expect_err("NULL_SCHEDULE must be read-only");
    assert!(
        matches!(null_err, autosar_config_core::LocalizedText::Message(message) if message.key == "backend.lin.projection.readonly_null_schedule")
    );

    // Equivalent delay (10 ms already configured as 0.01s) produces no changes and does NOT dirty workspace
    let first_entry = &normal.entries[0];
    let equiv_req = LinScheduleEditRequest {
        channel_path: ch.lin_if_channel_path.clone(),
        schedule_table_path: normal.path.clone(),
        action: LinScheduleEditAction::SetSlotDelay {
            entry_path: first_entry.path.clone(),
            delay_ms: first_entry.delay_ms.unwrap_or(10.0).round() as u16,
        },
    };
    let equiv_prev = preview_lin_schedule_edit(&ws, &equiv_req).expect("equiv preview");
    assert!(!equiv_prev.has_changes);
    assert!(!ws.view().dirty);

    // Out-of-bounds delay (0 or 256) must be rejected
    for bad_ms in [0u16, 256u16] {
        let err = preview_lin_schedule_edit(
            &ws,
            &LinScheduleEditRequest {
                channel_path: ch.lin_if_channel_path.clone(),
                schedule_table_path: normal.path.clone(),
                action: LinScheduleEditAction::SetSlotDelay {
                    entry_path: first_entry.path.clone(),
                    delay_ms: bad_ms,
                },
            },
        )
        .expect_err("delay outside 1..=255 must fail");
        assert!(
            matches!(err, autosar_config_core::LocalizedText::Message(message) if message.key == "backend.lin.schedule.invalid_delay_range")
        );
    }

    // Add duplicate frame slot (same frame in 2 slots) and delete only the added slot independently
    let add_req = LinScheduleEditRequest {
        channel_path: ch.lin_if_channel_path.clone(),
        schedule_table_path: normal.path.clone(),
        action: LinScheduleEditAction::AddSlot {
            frame_path: frame0.path.clone(),
            delay_ms: 15,
            insert_before_entry_path: None,
        },
    };
    let add_prev = preview_lin_schedule_edit(&ws, &add_req).expect("preview addSlot");
    assert!(add_prev.has_changes);
    let add_res =
        apply_lin_schedule_edit(&mut ws, &add_req, &add_prev.revision).expect("apply addSlot");
    let added_path = add_res.focus_entry_path.clone().expect("added entry path");
    let updated_normal = add_res.lin_projection.channels[0]
        .schedules
        .iter()
        .find(|s| s.path == normal.path)
        .unwrap();
    assert_eq!(updated_normal.entries.len(), normal.entries.len() + 1);
    assert_eq!(updated_normal.entries.last().unwrap().delay_ms, Some(15.0));

    // Delete only the newly added slot -> original slot with the same frame stays intact
    let del_req = LinScheduleEditRequest {
        channel_path: ch.lin_if_channel_path.clone(),
        schedule_table_path: normal.path.clone(),
        action: LinScheduleEditAction::DeleteSlot {
            entry_path: added_path,
        },
    };
    let del_prev = preview_lin_schedule_edit(&ws, &del_req).expect("preview deleteSlot");
    let del_res =
        apply_lin_schedule_edit(&mut ws, &del_req, &del_prev.revision).expect("apply deleteSlot");
    let after_del = del_res.lin_projection.channels[0]
        .schedules
        .iter()
        .find(|s| s.path == normal.path)
        .unwrap();
    assert_eq!(after_del.entries.len(), normal.entries.len());
    assert_eq!(after_del.entries[0].frame_ref, first_entry.frame_ref);
}

#[test]
fn ldf_collision_uses_emitted_frame_name() {
    let scratch = Scratch::new();
    let (ws, dir) = open_standard_ecu_workspace(&scratch);
    let path = dir.join("ecuc.arxml");
    let xml = fs::read_to_string(&path).unwrap();
    let xml = xml.replace(
        "<SHORT-NAME>RxValuePdu</SHORT-NAME>",
        "<SHORT-NAME>Pdu_Body__BodyCmdFrame</SHORT-NAME>",
    );
    assert!(xml.contains("Pdu_Body__BodyCmdFrame"));
    fs::write(path, xml).unwrap();
    let ws = Workspace::open(
        ws.view()
            .files
            .iter()
            .map(|f| f.path.clone().into())
            .collect(),
    )
    .unwrap();
    for (name, collision) in [("_BodyCmdFrame", true), ("BodyCmdFrame", false)] {
        let mut req = default_ldf_request(write_ldf(
            &scratch,
            "body.ldf",
            &SAMPLE_LIN22_LDF.replace("BodyCmdFrame", name),
        ));
        req.channel_name = Some("Body".into());
        let preview = preview_ldf_workspace_import(&ws, &req).unwrap();
        assert_eq!(
            preview
                .blockers
                .iter()
                .any(|b| b.code == "LDF_DUPLICATE_PDU_NAME"),
            collision
        );
    }
}

#[test]
fn ldf_combined_bsw_and_ecuc_preserve_both_edits() {
    check_bsw_merge(false);
}

#[test]
fn ldf_combined_bsw_and_pdu_collection_preserves_additions() {
    check_bsw_merge(true);
}

fn check_bsw_merge(split: bool) {
    let scratch = Scratch::new();
    let (ws, dir) = open_standard_ecu_workspace(&scratch);
    let path = dir.join("ecuc.arxml");
    let bsw = fs::read_to_string(dir.join("bsw.arxml")).unwrap();
    let mut paths: Vec<PathBuf> = ws
        .view()
        .files
        .iter()
        .map(|f| f.path.clone().into())
        .collect();
    let mut xml = fs::read_to_string(&path).unwrap();
    if split {
        let doc = roxmltree::Document::parse(&xml).unwrap();
        let module = doc
            .descendants()
            .find(|n| {
                n.has_tag_name("ECUC-MODULE-CONFIGURATION-VALUES")
                    && n.children()
                        .any(|c| c.has_tag_name("SHORT-NAME") && c.text() == Some("EcuC"))
            })
            .unwrap();
        let range = module.range();
        let package = format!(
            "<AR-PACKAGE><SHORT-NAME>Network</SHORT-NAME><ELEMENTS>{}</ELEMENTS></AR-PACKAGE>",
            &xml[range.clone()]
        );
        xml.replace_range(range, "");
        fs::write(
            dir.join("bsw.arxml"),
            bsw.replacen("<AR-PACKAGES>", &format!("<AR-PACKAGES>{package}"), 1),
        )
        .unwrap();
        xml = xml.replace("/Configuration/EcuC/", "/Network/EcuC/");
    } else {
        let packages = bsw
            .split_once("<AR-PACKAGES>")
            .unwrap()
            .1
            .rsplit_once("</AR-PACKAGES>")
            .unwrap()
            .0;
        xml = xml.replacen("<AR-PACKAGES>", &format!("<AR-PACKAGES>{packages}"), 1);
        paths.retain(|p| !p.ends_with("bsw.arxml"));
    }
    fs::write(path, xml).unwrap();
    let ws = Workspace::open(paths).unwrap();
    let mut req = default_ldf_request(write_ldf(&scratch, "body.ldf", SAMPLE_LIN22_LDF));
    req.channel_name = Some("Body".into());
    let preview = preview_ldf_workspace_import(&ws, &req).unwrap();
    let xml = preview
        .files
        .iter()
        .find(|f| {
            f.path
                .ends_with(if split { "bsw.arxml" } else { "ecuc.arxml" })
        })
        .unwrap()
        .after
        .as_ref()
        .unwrap();
    assert!(xml.contains("<SHORT-NAME>Pdu_Body_BodyCmdFrame</SHORT-NAME>"));
    assert!(xml.contains("<SHORT-NAME>ComM_MainFunction_Body_Entity</SHORT-NAME>"));
}

#[test]
fn ldf_import_checks_both_destinations_before_writing() {
    use autosar_config_core::ldf::{
        apply_ldf_import_to_workspace, preview_ldf_import, preview_ldf_import_into_workspace,
    };
    use autosar_config_core::project_model::{DerivedSourceKind, ValueProvenance};
    let scratch = Scratch::new();
    let dir = scratch.0.join("Lin");
    let ws = Workspace::create(&dir, "Lin").unwrap();
    let path = ws.project_manifest_path().unwrap();
    let mut manifest = ws.project_manifest().unwrap().clone();
    let preview = preview_ldf_import(SAMPLE_LIN22_LDF, &Default::default()).unwrap();
    let filename = &preview.files[0].path;
    let generated = dir.join(filename);
    let ecuc = dir.join("ecuc.arxml");
    let original = fs::read(&ecuc).unwrap();
    for existing in [false, true] {
        if existing {
            fs::write(&generated, &preview.generated_arxml).unwrap();
            manifest
                .inputs
                .push(autosar_config_core::arxml::ProjectInput {
                    path: filename.clone(),
                    readonly: true,
                    role_hint: None,
                });
        }
        manifest
            .inputs
            .iter_mut()
            .find(|i| i.path == "ecuc.arxml")
            .unwrap()
            .readonly = !existing;
        fs::write(path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        let w = Workspace::open_project_manifest(path, &scratch.0.join("cache")).unwrap();
        let blocked = if existing {
            filename.as_str()
        } else {
            "ecuc.arxml"
        };
        for import in [
            preview_ldf_import_into_workspace,
            apply_ldf_import_to_workspace,
        ] {
            let error = import(&w, SAMPLE_LIN22_LDF, Default::default()).unwrap_err();
            assert!(error.message.contains(blocked), "{error:?}");
            assert_eq!(fs::read(&ecuc).unwrap(), original);
            assert_eq!(generated.exists(), existing);
        }
        if existing {
            assert_eq!(
                fs::read_to_string(&generated).unwrap(),
                preview.generated_arxml
            );
            let view = w.project_projection("").unwrap();
            assert!(view.fields.iter().any(|f| matches!(
                f.provenance,
                ValueProvenance::Derived {
                    source_kind: DerivedSourceKind::Ldf,
                    ..
                }
            )));
            let metadata = view
                .fields
                .iter()
                .filter(|f| f.definition.definition_id.ends_with("#SDsourceId"))
                .collect::<Vec<_>>();
            assert!(!metadata.is_empty());
            assert!(
                metadata
                    .iter()
                    .all(|f| f.provenance == ValueProvenance::Unconfirmed)
            );
            let lin = project_lin_communication(&w, None).unwrap();
            let schedules = lin
                .channels
                .iter()
                .flat_map(|c| &c.schedules)
                .collect::<Vec<_>>();
            assert!(!schedules.is_empty() && schedules.iter().all(|s| !s.editable));
        }
    }
}
