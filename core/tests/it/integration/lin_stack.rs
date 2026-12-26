//! Integration, LDF 2.1/2.2 parser/importer, dual-mode generation, and ARXML rejection tests
//! for the R24-11 LIN stack (Lin, LinTrcv, LinIf, LinSM).
use super::*;
use crate::support::lin_stack::{SAMPLE_LIN22_LDF, full_lin_stack_variant};
use crate::support::mainline::build;
use crate::support::os_variants::{file, project};
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::integration::InputSource;
use autosar_config_core::ldf::{
    LdfDiagnosticSeverity, LdfEncodingRule, LdfFrameDirection, LdfImportOptions,
    LdfScheduleSlotKind, apply_ldf_import_to_directory, parse_ldf, preview_ldf_import,
};
use autosar_config_core::prepared::prepare_ecu_project_for_mode;
use autosar_config_core::target::BuildTarget;

#[test]
fn ldf_22_parser_handles_full_sections_and_reports_line_numbered_unconsumed_diagnostics() {
    let parsed = parse_ldf(SAMPLE_LIN22_LDF).expect("valid LDF 2.2");
    assert_eq!(parsed.protocol_version, "2.2");
    assert_eq!(parsed.language_version, "2.2");
    assert_eq!(parsed.speed_bps, 19_200);
    assert_eq!(parsed.channel_name.as_deref(), Some("LinBody"));
    assert_eq!(parsed.master.name, "BodyMaster");
    assert_eq!(parsed.slaves, vec!["WindowSlave", "MirrorSlave"]);
    assert_eq!(parsed.signals.len(), 5);
    assert_eq!(parsed.frames.len(), 3);
    assert_eq!(parsed.frames[0].direction, LdfFrameDirection::Tx);
    assert_eq!(parsed.frames[1].direction, LdfFrameDirection::Rx);
    assert_eq!(parsed.schedule_tables.len(), 2);
    assert_eq!(
        parsed.schedule_tables[1].entries[0].kind,
        LdfScheduleSlotKind::MasterReq
    );
    assert_eq!(
        parsed.schedule_tables[1].entries[1].kind,
        LdfScheduleSlotKind::SlaveResp
    );
    assert_eq!(parsed.node_attributes.len(), 1);
    assert_eq!(parsed.node_attributes[0].configured_nad, Some(0x11));
    assert_eq!(parsed.signal_encodings.len(), 2);
    assert!(matches!(
        parsed.signal_encodings[0].rules[0],
        LdfEncodingRule::Physical { max_value: 100, .. }
    ));
    assert_eq!(parsed.signal_representations.len(), 2);
    assert!(parsed.diagnostics.is_empty());

    // Unconsumed Sporadic_frames, Event_triggered_frames, configurable_frames, and AssignNAD
    // produce explicit diagnostics with exact 1-based line numbers.
    let ldf_with_unconsumed = r#"LIN_description_file;
LIN_protocol_version = "2.1";
LIN_language_version = "2.1";
LIN_speed = 9.6 kbps;
Nodes {
  Master: M, 5 ms, 0.1 ms;
  Slaves: S1;
}
Signals {
  SigA: 8, 0, M, S1;
}
Frames {
  FrameA: 1, M, 1 {
    SigA, 0;
  }
}
Sporadic_frames {
  SporadicA: FrameA;
}
Event_triggered_frames {
  EventA: ResolveTable, 0x20, FrameA;
}
Node_attributes {
  S1 {
    LIN_protocol = "2.1";
    configured_NAD = 0x05;
    configurable_frames {
      FrameA;
    }
  }
}
Schedule_tables {
  MainTbl {
    AssignNAD { S1 } delay 10 ms;
    FrameA delay 10 ms;
  }
}
"#;
    let parsed_warn = parse_ldf(ldf_with_unconsumed).expect("parses with warnings");
    assert_eq!(parsed_warn.speed_bps, 9_600);
    assert_eq!(parsed_warn.diagnostics.len(), 4);
    assert!(
        parsed_warn
            .diagnostics
            .iter()
            .all(|d| { d.severity == LdfDiagnosticSeverity::Warning && d.line > 0 })
    );
    assert!(
        parsed_warn
            .diagnostics
            .iter()
            .any(|d| d.code == "LDF_UNCONSUMED_SECTION" && d.line == 17)
    );
    assert!(
        parsed_warn
            .diagnostics
            .iter()
            .any(|d| d.code == "LDF_UNCONSUMED_SECTION" && d.line == 20)
    );
    assert!(
        parsed_warn
            .diagnostics
            .iter()
            .any(|d| d.code == "LDF_UNCONSUMED_CONFIGURABLE_FRAMES" && d.line == 27)
    );
    assert!(
        parsed_warn
            .diagnostics
            .iter()
            .any(|d| d.code == "LDF_UNCONSUMED_SCHEDULE_COMMAND" && d.line == 34)
    );
}

#[test]
fn ldf_import_preview_and_apply_follow_arxml_single_source_of_truth() {
    let scratch = Scratch::new();
    let out_dir = scratch.0.join("ldf-out");
    let options = LdfImportOptions::default();
    let preview = preview_ldf_import(SAMPLE_LIN22_LDF, &options).expect("preview succeeds");
    assert_eq!(preview.files.len(), 1);
    assert!(preview.files[0].changed);
    assert!(preview.files[0].before.is_none());
    assert!(preview.files[0].after.is_some());
    assert_eq!(preview.stats.frame_count, 3);
    assert_eq!(preview.stats.schedule_table_count, 2);
    assert_eq!(preview.stats.diagnostic_slot_count, 2);

    let applied = apply_ldf_import_to_directory(SAMPLE_LIN22_LDF, &options, &out_dir)
        .expect("apply writes ARXML");
    let written = out_dir.join(&applied.files[0].path);
    assert!(written.is_file());
    let disk_text = std::fs::read_to_string(&written).unwrap();
    assert_eq!(disk_text, preview.generated_arxml);
}

// Verifies: SWS_Lin_00011
#[test]
fn lin_stack_dual_mode_generation_and_ldf_to_ecu_plan() {
    let scratch = Scratch::new();
    let sources = full_lin_stack_variant();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:#?}"));

    let lin = plan.description().lin.lin.as_ref().unwrap();
    assert_eq!(lin.channels.len(), 1);
    assert_eq!(lin.channels[0].baudrate, 19_200);
    let trcv = plan.description().lin.lin_trcv.as_ref().unwrap();
    assert_eq!(trcv.channels.len(), 1);
    let linif = plan.description().lin.lin_if.as_ref().unwrap();
    assert_eq!(linif.channels.len(), 1);
    assert_eq!(linif.channels[0].frames.len(), 5); // 3 unconditional + MasterReq + SlaveResp
    assert_eq!(linif.channels[0].schedules.len(), 2); // NormalTable + DiagTable
    let linsm = plan.description().lin.lin_sm.as_ref().unwrap();
    assert_eq!(linsm.channels.len(), 1);

    // 1. Standalone virtual ECU mode
    let standalone_dir = scratch.0.join("standalone");
    std::fs::create_dir_all(&standalone_dir).unwrap();
    let (_, standalone_files) =
        project(&sources, &standalone_dir, BuildTarget::LinuxX64ControlledV1);
    for path in [
        "generated/include/Lin_Cfg.h",
        "generated/src/Lin_PBcfg.c",
        "generated/include/Lin_MemMap.h",
        "generated/include/SchM_Lin.h",
        "generated/include/LinTrcv_Cfg.h",
        "generated/src/LinTrcv_PBcfg.c",
        "generated/include/LinTrcv_MemMap.h",
        "generated/include/SchM_LinTrcv.h",
        "generated/include/LinIf_Cfg.h",
        "generated/src/LinIf_PBcfg.c",
        "generated/include/LinIf_MemMap.h",
        "generated/include/SchM_LinIf.h",
        "generated/include/LinSM_Cfg.h",
        "generated/src/LinSM_PBcfg.c",
        "generated/include/LinSM_MemMap.h",
        "generated/include/SchM_LinSM.h",
    ] {
        assert!(
            standalone_files.iter().any(|(p, _)| p == path),
            "missing standalone artifact {path}"
        );
    }

    let driver_cfg = file(&standalone_files, "generated/src/Lin_PBcfg.c");
    assert!(driver_cfg.contains(", 19200u, "));
    let runtime_cfg = file(&standalone_files, "generated/src/Ecu_RuntimeConfig.c");
    assert!(runtime_cfg.contains("Lin_Init(&Lin_Config);"));
    assert!(runtime_cfg.contains("LinTrcv_Init(&LinTrcv_Config);"));
    assert!(runtime_cfg.contains("LinIf_Init(&LinIf_Config);"));
    assert!(runtime_cfg.contains("LinSM_Init(&LinSM_Config);"));
    assert!(runtime_cfg.contains("LinIf_MainFunction();"));
    assert!(runtime_cfg.contains("LinSM_MainFunction();"));
    assert!(runtime_cfg.contains("LinSM_RequestComMode"));

    let profile_cfg = super::collapse_c_ws(file(
        &standalone_files,
        "generated/include/Bsw_ProfileConfig.h",
    ));
    assert!(profile_cfg.contains("#define ECU_LINIF_ENABLED STD_ON"));
    assert!(profile_cfg.contains("#define ECU_LINSM_ENABLED STD_ON"));

    // 2. Config-Only mode emits pure standard C99 GenData with ZERO host/FreeRTOS headers.
    let config_only = prepare_ecu_project_for_mode(
        &plan,
        BuildTarget::LinuxX64ControlledV1,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .into_files();
    for path in [
        "generated/include/Lin_Cfg.h",
        "generated/src/Lin_PBcfg.c",
        "generated/include/LinTrcv_Cfg.h",
        "generated/src/LinTrcv_PBcfg.c",
        "generated/include/LinIf_Cfg.h",
        "generated/src/LinIf_PBcfg.c",
        "generated/include/LinSM_Cfg.h",
        "generated/src/LinSM_PBcfg.c",
    ] {
        assert!(
            config_only.iter().any(|(p, _)| p == path),
            "missing config-only artifact {path}"
        );
    }
    for files in [&standalone_files, &config_only] {
        for (module, switch) in [
            ("Lin", "LIN_DEV_ERROR_DETECT"),
            ("LinIf", "LINIF_DEV_ERROR_DETECT"),
            ("LinSM", "LINSM_DEV_ERROR_DETECT"),
        ] {
            let path = format!("generated/include/{module}_Cfg.h");
            let header = super::collapse_c_ws(file(files, &path));
            assert!(
                header.contains(&format!("#define {switch} STD_ON")),
                "{path}"
            );
        }
    }
    for (path, bytes) in &config_only {
        if path.ends_with(".c") || path.ends_with(".h") {
            let text = String::from_utf8_lossy(bytes);
            assert!(
                !text.contains("FreeRTOS")
                    && !text.contains("Lin_Host.h")
                    && !text.contains("LinTrcv_Host.h")
                    && !text.contains("Can_Host")
                    && !text.contains("Ecu_HostBridge"),
                "config-only file {path} leaked host/FreeRTOS reference"
            );
        }
    }
}

#[test]
fn lin_stack_rejects_unconsumed_slave_tp_and_sporadic_parameters() {
    let base = full_lin_stack_variant();

    build(&base).expect("valid master profile");

    // Rejects: ECUC_Lin_00191 => SWS_Lin_00272
    // Rejects: ECUC_LinSM_00211 => SWS_LinSM_00243
    // Rejects: ECUC_LinIf_00045 => SWS_LinIf_00561
    // Rejects: ECUC_LinIf_00657 => SWS_LinIf_00872
    // Rejects: ECUC_LinIf_00017 => SWS_LinIf_00588, SWS_LinIf_00470
    // Rejects: ECUC_LinIf_00649 => SWS_LinIf_00763
    let source = base
        .iter()
        .find(|s| s.logical_path() == "lin_ecuc.arxml")
        .unwrap();
    let xml = std::str::from_utf8(source.bytes()).unwrap();
    let mutate = |needle: &str, replacement: &str| {
        assert!(xml.contains(needle), "missing needle {needle}");
        let mut modified = base.clone();
        let lin_file = modified
            .iter_mut()
            .find(|s| s.logical_path() == source.logical_path())
            .unwrap();
        *lin_file = InputSource::new(
            source.logical_path(),
            xml.replacen(needle, replacement, 1).into_bytes(),
        )
        .unwrap();
        let errors = build(&modified).err().expect("expected rejection");
        assert!(
            errors
                .iter()
                .any(|d| d.code == "TARGET_PARAMETER_UNSUPPORTED"),
            "expected unsupported parameter for {replacement}, got {errors:#?}"
        );
    };

    let change_value = |param: &str, original: &str, new: &str| {
        let field = format!("/{param}</DEFINITION-REF>\n                  <VALUE>");
        mutate(
            &format!("{field}{original}</VALUE>"),
            &format!("{field}{new}</VALUE>"),
        );
    };
    for param in ["LinNodeType", "LinSMNodeType"] {
        change_value(param, "MASTER", "SLAVE");
    }
    for switch in [
        "LinIfTpSupported",
        "LinIfBusMirroringSupported",
        "LinIfMultipleDriversSupported",
        "LinIfMultipleTrcvDriverSupported",
        "LinIfNcOptionalRequestSupported",
    ] {
        change_value(switch, "false", "true");
    }
    for frame in [
        "EVENT_TRIGGERED",
        "SPORADIC",
        "ASSIGN",
        "ASSIGN_FRAME_ID_RANGE",
        "ASSIGN_NAD",
        "CONDITIONAL",
        "FREE",
        "SAVE_CONFIGURATION",
        "UNASSIGN",
    ] {
        change_value("LinIfFrameType", "UNCONDITIONAL", frame);
    }

    // Replace the whole choice, including the master-only jitter parameter.
    let start = xml.find("<SHORT-NAME>LinIfMaster</SHORT-NAME>").unwrap();
    let master = xml[start..].split_once("</PARAMETER-VALUES>").unwrap().0;
    let (head, _) = master.split_once("<PARAMETER-VALUES>").unwrap();
    let slave = format!(
        r#"{}<PARAMETER-VALUES>
          <ECUC-TEXTUAL-PARAM-VALUE>
            <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfNodeType/LinIfSlave/LinIfLinProtocolVersion</DEFINITION-REF>
            <VALUE>LIN22</VALUE>
          </ECUC-TEXTUAL-PARAM-VALUE>
"#,
        head.replace("LinIfMaster", "LinIfSlave")
    );
    mutate(master, &slave);
}

#[test]
fn mixed_bus_profile_rejects_selective_wakeup_and_power_control() {
    use crate::support::ecum_wdg_cantrcv::cantrcv_module_xml;
    use crate::support::os_variants::insert_ecuc_module;

    // Rejects: ECUC_CanTrcv_00160 => SWS_CanTrcv_00177
    for (power, pn) in [(false, false), (false, true), (true, false)] {
        let mut sources = full_lin_stack_variant();
        insert_ecuc_module(&mut sources, &cantrcv_module_xml(power, pn, None));
        let result = build(&sources);
        if power || pn {
            let errors = result.err().expect("unsupported transceiver option");
            assert!(
                errors
                    .iter()
                    .any(|d| d.code == "TARGET_PARAMETER_UNSUPPORTED"),
                "{errors:#?}"
            );
        } else {
            let plan = result.expect("LIN and CAN transceivers together");
            assert!(plan.description().cantrcv.is_some());
        }
    }
}

#[test]
fn lin_stack_limits_staging_slots_across_normal_and_diagnostic_frames() {
    use crate::support::lin_stack::lin_stack_with_extra_frames;

    let plan = build(&lin_stack_with_extra_frames(30, "BodyMaster")).unwrap();
    let frames = &plan.description().lin.lin_if.as_ref().unwrap().channels[0].frames;
    let slots: Vec<_> = frames
        .iter()
        .filter_map(|frame| frame.tx_buffer_slot)
        .collect();
    assert_eq!(slots, (0..32).collect::<Vec<_>>());
    let mrf = frames.iter().find(|f| f.pid == 0x3c).unwrap();
    assert_eq!((mrf.tx_pdu_id, mrf.tx_buffer_slot), (31, Some(31)));
    let errors = build(&lin_stack_with_extra_frames(31, "BodyMaster"))
        .err()
        .unwrap();
    assert!(
        errors.iter().any(|d| d.code == "LINIF_TX_BUFFER_CAPACITY"),
        "{errors:#?}"
    );
}

#[test]
fn lin_stack_explicit_mrf_handle_shares_the_normal_tx_namespace() {
    use crate::support::lin_stack::{edit_lin_ecuc, lin_stack_from_ldf};

    let mut sources =
        lin_stack_from_ldf(&SAMPLE_LIN22_LDF.replace("0x10, BodyMaster, 2", "0x10, BodyMaster, 8"));
    edit_lin_ecuc(&mut sources, |xml| {
        // Reuse the eight-byte Tx PDU reference and direction for an explicit MRF.
        let doc = roxmltree::Document::parse(xml).unwrap();
        let frame = |name: &str| {
            doc.descendants()
                .find(|node| node.has_tag_name("SHORT-NAME") && node.text() == Some(name))
                .unwrap()
                .parent()
                .unwrap()
        };
        let direction = frame("BodyCmdFrame")
            .children()
            .find(|node| node.has_tag_name("SUB-CONTAINERS"))
            .unwrap();
        let pos = frame("MasterReq")
            .children()
            .find(|node| node.has_tag_name("PARAMETER-VALUES"))
            .unwrap()
            .range()
            .end;
        let tx = xml[direction.range()].replace(
            "<SHORT-NAME>LinIfTxPdu</SHORT-NAME>",
            "<SHORT-NAME>DiagTx</SHORT-NAME>",
        );
        format!("{}{tx}{}", &xml[..pos], &xml[pos..])
    });
    let errors = build(&sources).err().unwrap();
    assert!(
        errors.iter().any(|d| d.code == "LINIF_TX_PDU_ID_DUPLICATE"),
        "{errors:#?}"
    );
    edit_lin_ecuc(&mut sources, |xml| {
        let (before, after) = xml
            .split_once("<SHORT-NAME>MasterReq</SHORT-NAME>")
            .unwrap();
        format!(
            "{before}<SHORT-NAME>MasterReq</SHORT-NAME>{}",
            after.replacen("<VALUE>0</VALUE>", "<VALUE>9</VALUE>", 1)
        )
    });
    let plan = build(&sources).unwrap();
    let frames = &plan.description().lin.lin_if.as_ref().unwrap().channels[0].frames;
    assert_eq!(frames.iter().find(|f| f.pid == 0x3c).unwrap().tx_pdu_id, 9);
}
