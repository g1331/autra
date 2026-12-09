use super::{Scratch, tooling};
use autosar_config_core::Workspace;
use autosar_config_core::dbc::{
    DbcChannelInput, DbcDeltaChangeKind, DbcDeltaRequest, DbcDirection, DbcFindingCode,
    DbcNoticeSeverity, DbcProjectCreationRequest, DbcReferenceCategory, DbcTextInput,
    inspect_dbc_files, inspect_dbc_texts,
};
use autosar_config_core::prepared::prepare_ecu_project_for_workspace;
use std::fs;

const CHASSIS_DBC: &str = r#"VERSION ""

NS_ :
    CM_
    BA_DEF_
    BA_
    BA_DEF_DEF_

BS_:

BU_: BodyEcu Gateway SensorNode

BO_ 256 VehicleSpeed: 8 SensorNode
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu,Gateway
 SG_ YawRate : 23|16@0- (1,0) [-32768|32767] "deg/s" BodyEcu

BO_ 2147484160 BodyStatusExt: 8 BodyEcu
 SG_ DoorState : 0|8@1+ (1,0) [0|255] "" Gateway
 SG_ CabinTemp : 8|16@1- (1,0) [-400|1200] "dC" Gateway

CM_ BO_ 256 "Primary vehicle speed frame";
CM_ SG_ 256 SpeedKph "Wheel speed";
BA_DEF_ "BusType" STRING ;
BA_DEF_ "Baudrate" INT 0 10000000;
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_DEF_ SG_ "GenSigStartValue" FLOAT -2147483648 4294967295;
BA_DEF_ SG_ "GenSigTimeoutTime" INT 0 65535;
BA_DEF_DEF_ "BusType" "CAN";
BA_DEF_DEF_ "Baudrate" 500000;
BA_DEF_DEF_ "GenMsgCycleTime" 0;
BA_DEF_DEF_ "GenSigStartValue" 0;
BA_DEF_DEF_ "GenSigTimeoutTime" 0;
BA_ "BusType" "CAN";
BA_ "Baudrate" 500000;
BA_ "GenMsgCycleTime" BO_ 2147484160 20;
BA_ "GenSigStartValue" SG_ 2147484160 CabinTemp -25;
BA_ "GenSigTimeoutTime" SG_ 256 SpeedKph 60;
BA_ "GenSigTimeoutTime" SG_ 256 YawRate 60;
"#;

const POWERTRAIN_FD_DBC: &str = r#"VERSION ""

NS_ :
    CM_
    BA_DEF_
    BA_
    BA_DEF_DEF_

BS_:

BU_: BodyEcu Inverter

BO_ 512 InverterTelemetry: 64 Inverter
 SG_ PackVoltage : 0|32@1+ (1,0) [0|1000000] "mV" BodyEcu
 SG_ PackCurrent : 103|32@0- (1,0) [-500000|500000] "mA" BodyEcu
 SG_ CellMaxTemp : 504|8@1- (1,0) [-40|125] "C" BodyEcu

BO_ 2147484672 TorqueCmdFd: 24 BodyEcu
 SG_ TorqueReq : 0|16@1- (1,0) [-5000|5000] "Nm" Inverter
 SG_ EnableFlags : 16|8@1+ (1,0) [0|255] "" Inverter
 SG_ RollingCounter : 184|8@1+ (1,0) [0|255] "" Inverter

BA_DEF_ "BusType" STRING ;
BA_DEF_ "Baudrate" INT 0 10000000;
BA_DEF_ "BaudrateCANFD" INT 0 10000000;
BA_DEF_ BO_ "VFrameFormat" ENUM "StandardCAN","ExtendedCAN","reserved","J1939PG","reserved","reserved","reserved","reserved","reserved","reserved","reserved","reserved","reserved","reserved","StandardCAN_FD","ExtendedCAN_FD";
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_DEF_ SG_ "GenSigTimeoutTime" INT 0 65535;
BA_DEF_DEF_ "BusType" "CAN";
BA_DEF_DEF_ "Baudrate" 500000;
BA_DEF_DEF_ "BaudrateCANFD" 2000000;
BA_DEF_DEF_ "VFrameFormat" "StandardCAN";
BA_DEF_DEF_ "GenMsgCycleTime" 0;
BA_DEF_DEF_ "GenSigTimeoutTime" 0;
BA_ "BusType" "CAN FD";
BA_ "Baudrate" 500000;
BA_ "BaudrateCANFD" 2000000;
BA_ "VFrameFormat" BO_ 512 14;
BA_ "VFrameFormat" BO_ 2147484672 15;
BA_ "GenMsgCycleTime" BO_ 2147484672 20;
BA_ "GenSigTimeoutTime" SG_ 512 PackVoltage 100;
"#;

#[test]
fn multi_channel_can_fd_11_29_bit_closed_loop_import_validate_generate_export_reparse() {
    let scratch = Scratch::new();
    let chassis_path = scratch.0.join("chassis.dbc");
    let fd_path = scratch.0.join("powertrain_fd.dbc");
    fs::write(&chassis_path, CHASSIS_DBC).unwrap();
    fs::write(&fd_path, POWERTRAIN_FD_DBC).unwrap();

    let channel_inputs = vec![
        DbcChannelInput {
            channel_name: "ChassisCan".into(),
            path: chassis_path.to_string_lossy().into_owned(),
        },
        DbcChannelInput {
            channel_name: "PowertrainFd".into(),
            path: fd_path.to_string_lossy().into_owned(),
        },
    ];

    // 1. Inspect before import
    let report = inspect_dbc_files(&channel_inputs, Some("BodyEcu")).unwrap();
    assert!(report.can_import, "expected clean import: {report:?}");
    assert!(report.conflicts.is_empty());
    assert_eq!(report.selected_ecu_node.as_deref(), Some("BodyEcu"));
    assert_eq!(report.ecu_tx_period_ms, 20);
    assert_eq!(report.channels.len(), 2);
    assert_eq!(report.rx_messages, 2);
    assert_eq!(report.tx_messages, 2);
    assert_eq!(report.rx_signals, 5);
    assert_eq!(report.tx_signals, 5);
    assert!(!report.channels[0].fd_enabled);
    assert!(report.channels[1].fd_enabled);
    assert_eq!(report.channels[1].data_bitrate, Some(2_000_000));
    // SpeedKph has factor 0.1 -> transparently reported as LinearScalingMetadataOnly (Info).
    assert!(report.unsupported_items.iter().any(|item| {
        item.code == DbcFindingCode::LinearScalingMetadataOnly
            && item.severity == DbcNoticeSeverity::Info
            && item.signal_name.as_deref() == Some("SpeedKph")
    }));

    // 2. Preview DBC project creation & verify M1.5 DbcSource provenance metadata
    let project_dir = scratch.0.join("BodyEcuProject");
    let request = DbcProjectCreationRequest {
        directory: project_dir.to_string_lossy().into_owned(),
        name: "BodyEcuApp".into(),
        ecu_node: "BodyEcu".into(),
        channels: channel_inputs,
    };
    let preview = Workspace::preview_dbc_project_creation(&request).unwrap();
    assert_eq!(preview.project.files.len(), 9);
    assert!(
        preview
            .project
            .files
            .iter()
            .any(|f| f.path == "BodyEcuApp.autra")
    );
    assert!(preview.project.files.iter().any(|f| f.path == ".gitignore"));
    let extract_preview = preview
        .project
        .files
        .iter()
        .find(|f| f.path.ends_with("extract.arxml"))
        .unwrap();
    assert!(extract_preview.contents.contains("SDG GID=\"DbcSource\""));
    assert!(extract_preview.contents.contains("dbc:channel:ChassisCan"));
    assert!(
        extract_preview
            .contents
            .contains("dbc:frame:PowertrainFd:ext:0x400")
    );
    assert!(
        extract_preview
            .contents
            .contains("dbc:signal:ChassisCan:std:0x100:SpeedKph")
    );

    // 3. Publish & open workspace, then validate + build integration plan + generate ECU handoff
    let mut workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();
    let validated = workspace.validate().unwrap();
    assert!(
        validated.issues.is_empty(),
        "unexpected validation issues: {:?}",
        validated.issues
    );

    let app_preview = workspace.preview_application_initialization().unwrap();
    workspace
        .initialize_application_previewed(&app_preview)
        .unwrap();
    let plan = workspace.saved_integration_plan().unwrap();
    assert_eq!(
        plan.description()
            .communication_runtime
            .as_ref()
            .unwrap()
            .channels
            .len(),
        2
    );
    assert_eq!(plan.description().signals.len(), 10);

    let handoff_dir = scratch.0.join("handoff");
    let prepared =
        prepare_ecu_project_for_workspace(&workspace, &plan, tooling::native_target(), false)
            .unwrap();
    prepared.generate(&handoff_dir).unwrap();
    assert!(handoff_dir.join("CMakeLists.txt").exists());

    // 4. Export per-channel DBC files to disk & re-parse them
    let export_dir = scratch.0.join("exported_dbc");
    let export_report = workspace.export_dbc_to_directory(&export_dir).unwrap();
    assert_eq!(export_report.files.len(), 2);

    let reimport_inputs: Vec<DbcChannelInput> = export_report
        .files
        .iter()
        .map(|f| {
            // Confirm raw can-dbc parseability of every written file
            let text = fs::read_to_string(&f.path).unwrap();
            let parsed = can_dbc::Dbc::try_from(text.as_str()).unwrap();
            assert!(!parsed.messages.is_empty());
            DbcChannelInput {
                channel_name: f.channel_name.clone(),
                path: f.path.clone(),
            }
        })
        .collect();

    let reparsed = inspect_dbc_files(&reimport_inputs, Some("BodyEcu")).unwrap();
    assert!(
        reparsed.can_import,
        "round-tripped DBC must be re-importable: {reparsed:?}"
    );
    assert!(reparsed.conflicts.is_empty());
    assert_eq!(reparsed.ecu_tx_period_ms, 20);
    assert_eq!(reparsed.channels.len(), 2);
    assert_eq!(reparsed.rx_messages, 2);
    assert_eq!(reparsed.tx_messages, 2);
    assert_eq!(reparsed.rx_signals, 5);
    assert_eq!(reparsed.tx_signals, 5);

    // Check ChassisCan round-trip details (11-bit + 29-bit, Intel + Motorola, signed + unsigned)
    let ch0 = &reparsed.channels[0];
    assert_eq!(ch0.channel_name, "ChassisCan");
    assert!(!ch0.fd_enabled);
    assert_eq!(ch0.nominal_bitrate, 500_000);
    let speed_msg = ch0
        .messages
        .iter()
        .find(|m| m.name == "VehicleSpeed")
        .unwrap();
    assert_eq!(speed_msg.can_id, 0x100);
    assert!(!speed_msg.extended);
    assert!(!speed_msg.fd);
    assert_eq!(speed_msg.dlc, 8);
    assert_eq!(speed_msg.direction, DbcDirection::Rx);
    let yaw = speed_msg
        .signals
        .iter()
        .find(|s| s.name == "YawRate")
        .unwrap();
    assert_eq!(yaw.start_bit, 23);
    assert_eq!(yaw.bit_length, 16);
    assert!(yaw.big_endian);
    assert!(yaw.signed);
    assert_eq!(yaw.timeout_ms, Some(60));
    let speed = speed_msg
        .signals
        .iter()
        .find(|s| s.name == "SpeedKph")
        .unwrap();
    assert_eq!(speed.start_bit, 0);
    assert_eq!(speed.bit_length, 16);
    assert!(!speed.big_endian);
    assert!(!speed.signed);
    assert!((speed.factor - 0.1).abs() < 1e-9);
    assert_eq!(speed.unit, "km/h");

    let status_msg = ch0
        .messages
        .iter()
        .find(|m| m.name == "BodyStatusExt")
        .unwrap();
    assert_eq!(status_msg.can_id, 0x200);
    assert!(status_msg.extended);
    assert_eq!(status_msg.direction, DbcDirection::Tx);
    assert_eq!(status_msg.cycle_time_ms, Some(20));

    // Check PowertrainFd round-trip details (CAN FD 64B + 24B, 11-bit + 29-bit, FD baudrate)
    let ch1 = &reparsed.channels[1];
    assert_eq!(ch1.channel_name, "PowertrainFd");
    assert!(ch1.fd_enabled);
    assert_eq!(ch1.data_bitrate, Some(2_000_000));
    let telem = ch1
        .messages
        .iter()
        .find(|m| m.name == "InverterTelemetry")
        .unwrap();
    assert_eq!(telem.can_id, 0x200);
    assert!(!telem.extended);
    assert!(telem.fd);
    assert_eq!(telem.dlc, 64);
    let cell_temp = telem
        .signals
        .iter()
        .find(|s| s.name == "CellMaxTemp")
        .unwrap();
    assert_eq!(cell_temp.start_bit, 504);
    assert_eq!(cell_temp.bit_length, 8);
    assert!(cell_temp.signed);
    let pack_cur = telem
        .signals
        .iter()
        .find(|s| s.name == "PackCurrent")
        .unwrap();
    assert_eq!(pack_cur.start_bit, 103);
    assert_eq!(pack_cur.bit_length, 32);
    assert!(pack_cur.big_endian);
    assert!(pack_cur.signed);

    let torque = ch1
        .messages
        .iter()
        .find(|m| m.name == "TorqueCmdFd")
        .unwrap();
    assert_eq!(torque.can_id, 0x400);
    assert!(torque.extended);
    assert!(torque.fd);
    assert_eq!(torque.dlc, 24);
    assert_eq!(torque.direction, DbcDirection::Tx);
}

#[test]
fn unsupported_features_are_reported_transparently_and_never_silently_dropped() {
    let dbc = r#"VERSION ""
NS_ :
    SIG_VALTYPE_
    BO_TX_BU_
    SG_MUL_VAL_
    BA_DEF_
    BA_
    BA_DEF_DEF_

BS_:

BU_: TargetEcu PeerA PeerB

BO_ 300 MixedFeatures: 8 PeerA
 SG_ PlainRx : 0|16@1+ (1,0) [0|65535] "" TargetEcu
 SG_ MuxSwitch M : 16|8@1+ (1,0) [0|255] "" TargetEcu
 SG_ MuxPayload m0 : 24|8@1+ (1,0) [0|255] "" TargetEcu
 SG_ FloatVal : 32|32@1+ (1,0) [0|100] "" TargetEcu

BO_ 301 WideSignalMsg: 8 PeerA
 SG_ Counter64 : 0|64@1+ (1,0) [0|0] "" TargetEcu

BO_ 302 TxFast: 8 TargetEcu
 SG_ OutA : 0|8@1+ (1,0) [0|255] "" PeerA

BO_ 303 TxSlow: 8 TargetEcu
 SG_ OutB : 0|8@1+ (1,0) [0|255] "" PeerA

BO_TX_BU_ 300 : PeerA,PeerB;
SIG_VALTYPE_ 300 FloatVal : 1;

BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_DEF_DEF_ "GenMsgCycleTime" 0;
BA_ "GenMsgCycleTime" BO_ 302 10;
BA_ "GenMsgCycleTime" BO_ 303 50;
"#;

    let report = inspect_dbc_texts(
        &[DbcTextInput {
            channel_name: "Can0".into(),
            file_name: "mixed.dbc".into(),
            bytes: dbc.as_bytes().to_vec(),
        }],
        Some("TargetEcu"),
    )
    .unwrap();

    assert!(report.can_import);
    assert!(report.conflicts.is_empty());
    assert_eq!(report.rx_signals, 1);
    assert_eq!(report.tx_signals, 2);
    assert_eq!(report.ecu_tx_period_ms, 10);

    let codes: Vec<DbcFindingCode> = report.unsupported_items.iter().map(|i| i.code).collect();
    assert!(codes.contains(&DbcFindingCode::MultiplexedSignal));
    assert!(codes.contains(&DbcFindingCode::FloatSignal));
    assert!(codes.contains(&DbcFindingCode::SignalBitWidth));
    assert!(codes.contains(&DbcFindingCode::MultipleTransmitters));
    assert!(codes.contains(&DbcFindingCode::MixedTxCycleTime));

    let msg300 = report.channels[0]
        .messages
        .iter()
        .find(|m| m.can_id == 300)
        .unwrap();
    assert_eq!(msg300.total_signal_count, 4);
    assert_eq!(msg300.mapped_signal_count, 1);
    assert!(
        !msg300
            .signals
            .iter()
            .find(|s| s.name == "FloatVal")
            .unwrap()
            .supported
    );
    assert!(
        !msg300
            .signals
            .iter()
            .find(|s| s.name == "MuxSwitch")
            .unwrap()
            .supported
    );
    assert!(
        msg300
            .signals
            .iter()
            .find(|s| s.name == "PlainRx")
            .unwrap()
            .supported
    );
}

#[test]
fn detects_bit_overlap_out_of_bounds_duplicate_id_and_invalid_dbc() {
    // 1. Overlapping Motorola + Intel signals and out-of-bounds signal
    let overlap_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: Ecu Peer

BO_ 100 OverlapFrame: 4 Peer
 SG_ SigA : 0|16@1+ (1,0) [0|65535] "" Ecu
 SG_ SigB : 15|16@0+ (1,0) [0|65535] "" Ecu
 SG_ TooFar : 24|16@1+ (1,0) [0|65535] "" Ecu

BO_ 100 DupIdFrame: 4 Ecu
 SG_ Out : 0|8@1+ (1,0) [0|255] "" Peer
"#;
    let report = inspect_dbc_texts(
        &[DbcTextInput {
            channel_name: "Can0".into(),
            file_name: "overlap.dbc".into(),
            bytes: overlap_dbc.as_bytes().to_vec(),
        }],
        Some("Ecu"),
    )
    .unwrap();
    assert!(!report.can_import);
    let codes: Vec<DbcFindingCode> = report.conflicts.iter().map(|c| c.code).collect();
    assert!(codes.contains(&DbcFindingCode::SignalBitOverlap));
    assert!(codes.contains(&DbcFindingCode::SignalOutOfBounds));
    assert!(codes.contains(&DbcFindingCode::DuplicateCanId));

    // 2. Invalid DBC syntax fails cleanly with an error
    let err = inspect_dbc_texts(
        &[DbcTextInput {
            channel_name: "Can0".into(),
            file_name: "broken.dbc".into(),
            bytes: b"NOT_A_VALID_DBC $$$$".to_vec(),
        }],
        None,
    )
    .unwrap_err();
    assert!(!err.to_string().is_empty());

    // 3. Invalid CAN FD frame length (13 bytes) is blocked
    let bad_len_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: Ecu Peer
BO_ 200 BadLen: 13 Peer
 SG_ Sig : 0|8@1+ (1,0) [0|255] "" Ecu
"#;
    let len_report = inspect_dbc_texts(
        &[DbcTextInput {
            channel_name: "Can0".into(),
            file_name: "badlen.dbc".into(),
            bytes: bad_len_dbc.as_bytes().to_vec(),
        }],
        Some("Ecu"),
    )
    .unwrap();
    assert!(!len_report.can_import);
    assert!(
        len_report
            .conflicts
            .iter()
            .any(|c| c.code == DbcFindingCode::InvalidFrameLength)
    );

    // 4. ECU with Tx-only (no Rx signals) reports MissingRxSignals
    let tx_only = r#"VERSION ""
NS_ :
BS_:
BU_: Ecu Peer
BO_ 201 TxOnly: 8 Ecu
 SG_ Out : 0|8@1+ (1,0) [0|255] "" Peer
"#;
    let tx_report = inspect_dbc_texts(
        &[DbcTextInput {
            channel_name: "Can0".into(),
            file_name: "txonly.dbc".into(),
            bytes: tx_only.as_bytes().to_vec(),
        }],
        Some("Ecu"),
    )
    .unwrap();
    assert!(!tx_report.can_import);
    assert!(
        tx_report
            .conflicts
            .iter()
            .any(|c| c.code == DbcFindingCode::MissingRxSignals)
    );
}

#[test]
fn avoids_diagnostic_can_id_collisions_and_supports_cp1252_encoding() {
    let scratch = Scratch::new();
    let dbc_path = scratch.0.join("vehicle.dbc");
    // Include 0x700 (1792) and 0x708 (1800) in DBC + Windows-1252 degree sign 0xB0 in unit "°C".
    let mut bytes = Vec::new();
    bytes.extend_from_slice(
        br#"VERSION ""
NS_ :
BS_:
BU_: Ecu Peer
BO_ 1792 AppFrame700: 8 Peer
 SG_ TempC : 0|16@1- (1,0) [-40|125] ""#,
    );
    bytes.push(0xB0); // Windows-1252 '°'
    bytes.extend_from_slice(
        br#"C" Ecu
BO_ 1800 AppFrame708: 8 Ecu
 SG_ StatusOut : 0|8@1+ (1,0) [0|255] "" Peer
"#,
    );
    fs::write(&dbc_path, &bytes).unwrap();

    let request = DbcProjectCreationRequest {
        directory: scratch
            .0
            .join("DiagSafeProject")
            .to_string_lossy()
            .into_owned(),
        name: "DiagSafeEcu".into(),
        ecu_node: "Ecu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "MainBus".into(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
    };
    let preview = Workspace::preview_dbc_project_creation(&request).unwrap();
    assert_eq!(
        preview.inspection.channels[0].messages[0].signals[0].unit,
        "°C"
    );

    let mut workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();
    let validated = workspace.validate().unwrap();
    assert!(
        validated.issues.is_empty(),
        "diagnostic IDs should avoid 0x700/0x708 collision: {:?}",
        validated.issues
    );
    let plan = workspace.integration_plan().unwrap();
    let diag = plan.description().diagnostic_transport.as_ref().unwrap();
    assert_ne!(diag.request_can_id, 0x700);
    assert_ne!(diag.response_can_id, 0x708);
}

#[test]
fn exports_standard_template_project_to_valid_roundtrip_dbc() {
    let scratch = Scratch::new();
    let project_dir = scratch.0.join("TemplateProject");
    let preview =
        Workspace::preview_project_creation(&project_dir, "TemplateEcu", "standard-ecu").unwrap();
    let workspace = Workspace::create_project_previewed(&preview).unwrap();

    let bundle = workspace.export_dbc().unwrap();
    assert_eq!(bundle.channels.len(), 1);
    assert_eq!(bundle.channels[0].frame_count, 2);
    assert_eq!(bundle.channels[0].signal_count, 2);

    // Must parse back cleanly with can-dbc and inspect_dbc_texts
    let parsed = can_dbc::Dbc::try_from(bundle.channels[0].contents.as_str()).unwrap();
    assert_eq!(parsed.messages.len(), 2);

    let report = inspect_dbc_texts(
        &[DbcTextInput {
            channel_name: bundle.channels[0].channel_name.clone(),
            file_name: bundle.channels[0].suggested_file_name.clone(),
            bytes: bundle.channels[0].contents.as_bytes().to_vec(),
        }],
        Some(&bundle.ecu_name),
    )
    .unwrap();
    assert!(report.can_import);
    assert_eq!(report.rx_messages, 1);
    assert_eq!(report.tx_messages, 1);
}

#[test]
fn export_uses_live_autosar_model_as_single_source_of_truth() {
    let scratch = Scratch::new();
    let dbc_path = scratch.0.join("ssot.dbc");
    fs::write(&dbc_path, CHASSIS_DBC).unwrap();

    let project_dir = scratch.0.join("SsotProject");
    let request = DbcProjectCreationRequest {
        directory: project_dir.to_string_lossy().into_owned(),
        name: "SsotEcu".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "ChassisCan".into(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
    };
    let preview = Workspace::preview_dbc_project_creation(&request).unwrap();
    let _initial = Workspace::create_dbc_project_previewed(&preview).unwrap();

    // Update VehicleSpeed CAN ID (256 -> 320 / 0x140) in the live AUTOSAR extract
    let extract_path = project_dir.join("extract.arxml");
    let xml = fs::read_to_string(&extract_path).unwrap();
    let updated_xml = xml.replacen(
        "<IDENTIFIER>256</IDENTIFIER>",
        "<IDENTIFIER>320</IDENTIFIER>",
        1,
    );
    assert_ne!(xml, updated_xml);
    fs::write(&extract_path, updated_xml).unwrap();

    // Reopen workspace from disk so live AUTOSAR model reflects the edit
    let workspace =
        Workspace::open_project_manifest(&project_dir, &scratch.0.join("cache")).unwrap();
    let bundle = workspace.export_dbc().unwrap();
    let reparsed = inspect_dbc_texts(
        &[DbcTextInput {
            channel_name: bundle.channels[0].channel_name.clone(),
            file_name: bundle.channels[0].suggested_file_name.clone(),
            bytes: bundle.channels[0].contents.as_bytes().to_vec(),
        }],
        Some("BodyEcu"),
    )
    .unwrap();
    let speed = reparsed.channels[0]
        .messages
        .iter()
        .find(|m| m.name == "VehicleSpeed")
        .unwrap();
    assert_eq!(speed.can_id, 0x140);
}

#[test]
fn dbc_delta_merge_adds_modifies_deletes_preserves_non_dbc_and_supports_atomic_undo_redo() {
    let scratch = Scratch::new();
    let chassis_path = scratch.0.join("chassis_v1.dbc");
    let fd_path = scratch.0.join("powertrain_fd.dbc");
    fs::write(&chassis_path, CHASSIS_DBC).unwrap();
    fs::write(&fd_path, POWERTRAIN_FD_DBC).unwrap();

    let project_dir = scratch.0.join("DeltaMergeProject");
    let create_req = DbcProjectCreationRequest {
        directory: project_dir.to_string_lossy().into_owned(),
        name: "DeltaEcu".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![
            DbcChannelInput {
                channel_name: "ChassisCan".into(),
                path: chassis_path.to_string_lossy().into_owned(),
            },
            DbcChannelInput {
                channel_name: "PowertrainFd".into(),
                path: fd_path.to_string_lossy().into_owned(),
            },
        ],
    };
    let create_preview = Workspace::preview_dbc_project_creation(&create_req).unwrap();
    let mut workspace = Workspace::create_dbc_project_previewed(&create_preview).unwrap();
    assert!(!workspace.view().dirty);
    assert!(!workspace.can_undo());

    // Record pre-merge non-DBC & untouched-channel baselines.
    let channels = workspace.list_dbc_channels().unwrap();
    assert_eq!(channels.len(), 2);
    assert_eq!(channels[0].channel_name, "ChassisCan");
    assert_eq!(channels[0].default_ecu_node, "BodyEcu");
    assert_eq!(channels[1].channel_name, "PowertrainFd");

    let before_ecuc = fs::read_to_string(project_dir.join("ecuc.arxml")).unwrap();
    let before_bsw = fs::read_to_string(project_dir.join("bsw.arxml")).unwrap();
    let before_services = fs::read_to_string(project_dir.join("services.arxml")).unwrap();
    assert!(before_ecuc.contains("<SHORT-NAME>Dcm</SHORT-NAME>"));
    assert!(before_ecuc.contains("<SHORT-NAME>Dem</SHORT-NAME>"));
    assert!(before_ecuc.contains("<SHORT-NAME>Os</SHORT-NAME>"));

    // Upgraded ChassisCan v2 DBC:
    // - Modifies VehicleSpeed (0x100): SpeedKph bit_length 16->12, factor 0.1->0.05, offset 0->-10,
    //   timeout 60->80ms; YawRate timeout 60->80ms; adds new signal WheelPulse (32|8@1+)
    // - Removes unreferenced BodyStatusExt (0x200 Ext)
    // - Adds new Rx frame BrakeStatus (0x120) with BrakePedalPct & AbsActive
    // - Adds new Tx frame LampCmd (0x220) with HeadlightMode
    let chassis_v2 = r#"VERSION ""

NS_ :
    CM_
    BA_DEF_
    BA_
    BA_DEF_DEF_

BS_:

BU_: BodyEcu Gateway SensorNode

BO_ 256 VehicleSpeed: 8 SensorNode
 SG_ SpeedKph : 0|12@1+ (0.05,-10) [-10|194.75] "km/h" BodyEcu,Gateway
 SG_ YawRate : 23|16@0- (1,0) [-32768|32767] "deg/s" BodyEcu
 SG_ WheelPulse : 32|8@1+ (1,0) [0|255] "" BodyEcu

BO_ 288 BrakeStatus: 8 SensorNode
 SG_ BrakePedalPct : 0|8@1+ (0.5,0) [0|100] "%" BodyEcu
 SG_ AbsActive : 8|1@1+ (1,0) [0|1] "" BodyEcu

BO_ 544 LampCmd: 8 BodyEcu
 SG_ HeadlightMode : 0|8@1+ (1,0) [0|7] "" Gateway

BA_DEF_ "BusType" STRING ;
BA_DEF_ "Baudrate" INT 0 10000000;
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_DEF_ SG_ "GenSigStartValue" FLOAT -2147483648 4294967295;
BA_DEF_ SG_ "GenSigTimeoutTime" INT 0 65535;
BA_DEF_DEF_ "BusType" "CAN";
BA_DEF_DEF_ "Baudrate" 500000;
BA_DEF_DEF_ "GenMsgCycleTime" 0;
BA_DEF_DEF_ "GenSigStartValue" 0;
BA_DEF_DEF_ "GenSigTimeoutTime" 0;
BA_ "BusType" "CAN";
BA_ "Baudrate" 500000;
BA_ "GenMsgCycleTime" BO_ 544 20;
BA_ "GenSigTimeoutTime" SG_ 256 SpeedKph 80;
BA_ "GenSigTimeoutTime" SG_ 256 YawRate 80;
BA_ "GenSigTimeoutTime" SG_ 256 WheelPulse 80;
BA_ "GenSigTimeoutTime" SG_ 288 BrakePedalPct 100;
BA_ "GenSigTimeoutTime" SG_ 288 AbsActive 100;
"#;
    let chassis_v2_path = scratch.0.join("chassis_v2.dbc");
    fs::write(&chassis_v2_path, chassis_v2).unwrap();

    let delta_req = DbcDeltaRequest {
        target_channel: "ChassisCan".into(),
        dbc_path: chassis_v2_path.to_string_lossy().into_owned(),
        ecu_node: Some("BodyEcu".into()),
    };

    // 1. Preview delta update
    let preview = workspace.preview_dbc_delta_update(&delta_req).unwrap();
    assert!(preview.has_changes);
    assert!(preview.can_apply, "expected clean apply: {preview:?}");
    assert!(preview.conflicts.is_empty());
    assert!(preview.reference_impacts.is_empty());
    assert_eq!(preview.stats.added_messages, 2);
    assert_eq!(preview.stats.modified_messages, 1);
    assert_eq!(preview.stats.removed_messages, 1);
    assert_eq!(preview.stats.added_signals, 4); // WheelPulse + BrakePedalPct + AbsActive + HeadlightMode
    assert_eq!(preview.stats.modified_signals, 2); // SpeedKph + YawRate (timeout 60->80)
    assert_eq!(preview.stats.removed_signals, 2); // DoorState + CabinTemp
    assert_eq!(preview.preserved.other_channels, vec!["PowertrainFd"]);
    assert!(
        preview
            .preserved
            .preserved_modules
            .iter()
            .any(|m| m == "Dcm")
    );
    assert!(
        preview
            .preserved
            .preserved_modules
            .iter()
            .any(|m| m == "Os")
    );
    assert!(
        preview
            .preserved
            .preserved_modules
            .iter()
            .any(|m| m == "Dem")
    );

    // Verify structured SpeedKph diff fields
    let vs_delta = preview
        .messages
        .iter()
        .find(|m| m.name == "VehicleSpeed")
        .unwrap();
    assert_eq!(vs_delta.kind, DbcDeltaChangeKind::Modified);
    let speed_delta = vs_delta
        .signals
        .iter()
        .find(|s| s.name == "SpeedKph")
        .unwrap();
    assert_eq!(speed_delta.kind, DbcDeltaChangeKind::Modified);
    assert!(
        speed_delta
            .fields
            .iter()
            .any(|f| f.field == "bitLength" && f.before == "16" && f.after == "12")
    );
    assert!(
        speed_delta
            .fields
            .iter()
            .any(|f| f.field == "factor" && f.before == "0.1" && f.after == "0.05")
    );
    assert!(
        speed_delta
            .fields
            .iter()
            .any(|f| f.field == "offset" && f.before == "0" && f.after == "-10")
    );
    assert!(
        speed_delta
            .fields
            .iter()
            .any(|f| f.field == "timeoutMs" && f.before == "60 ms" && f.after == "80 ms")
    );

    // Non-DBC files must be untouched in diff preview.
    let bsw_diff = preview
        .files
        .iter()
        .find(|f| f.path.ends_with("bsw.arxml"))
        .unwrap();
    assert!(!bsw_diff.changed);
    let svc_diff = preview
        .files
        .iter()
        .find(|f| f.path.ends_with("services.arxml"))
        .unwrap();
    assert!(!svc_diff.changed);
    assert_eq!(bsw_diff.after.as_deref(), Some(before_bsw.as_str()));
    assert_eq!(svc_diff.after.as_deref(), Some(before_services.as_str()));

    // 2. Apply delta update atomically
    let (stats, changed_files) = workspace
        .apply_dbc_delta_update(&delta_req, &preview.revision)
        .unwrap();
    assert_eq!(stats, preview.stats);
    assert!(changed_files >= 3); // extract.arxml, ecuc.arxml, application.arxml
    assert!(workspace.view().dirty);
    assert!(workspace.can_undo());
    assert!(!workspace.can_redo());

    // 3. Validate merged workspace & full integration plan
    let validated = workspace.validate().unwrap();
    assert!(
        validated.issues.is_empty(),
        "merged workspace must validate cleanly: {:?}",
        validated.issues
    );
    let plan = workspace.integration_plan().unwrap();
    assert_eq!(
        plan.description()
            .communication_runtime
            .as_ref()
            .unwrap()
            .channels
            .len(),
        2
    );
    // 6 ChassisCan signals (3 in VehicleSpeed + 2 in BrakeStatus + 1 in LampCmd)
    // + 6 PowertrainFd signals (3 in InverterTelemetry + 3 in TorqueCmdFd) = 12
    assert_eq!(plan.description().signals.len(), 12);
    assert!(plan.description().diagnostic_transport.is_some());

    // 4. Verify exported DBC reflects merged ChassisCan and completely untouched PowertrainFd
    let exported = workspace.export_dbc().unwrap();
    assert_eq!(exported.channels.len(), 2);
    let ch0_exported = exported
        .channels
        .iter()
        .find(|c| c.channel_name == "ChassisCan")
        .unwrap();
    let ch0_parsed = inspect_dbc_texts(
        &[DbcTextInput {
            channel_name: "ChassisCan".into(),
            file_name: "chassis.dbc".into(),
            bytes: ch0_exported.contents.as_bytes().to_vec(),
        }],
        Some("BodyEcu"),
    )
    .unwrap();
    assert_eq!(ch0_parsed.channels[0].messages.len(), 3);
    assert!(
        ch0_parsed.channels[0]
            .messages
            .iter()
            .any(|m| m.name == "BrakeStatus")
    );
    assert!(
        ch0_parsed.channels[0]
            .messages
            .iter()
            .any(|m| m.name == "LampCmd")
    );
    assert!(
        !ch0_parsed.channels[0]
            .messages
            .iter()
            .any(|m| m.name == "BodyStatusExt")
    );
    let exported_vs = ch0_parsed.channels[0]
        .messages
        .iter()
        .find(|m| m.name == "VehicleSpeed")
        .unwrap();
    let exported_spd = exported_vs
        .signals
        .iter()
        .find(|s| s.name == "SpeedKph")
        .unwrap();
    assert_eq!(exported_spd.bit_length, 12);
    assert!((exported_spd.factor - 0.05).abs() < 1e-9);
    assert!((exported_spd.offset - (-10.0)).abs() < 1e-9);
    assert_eq!(exported_spd.timeout_ms, Some(80));
    assert!(exported_vs.signals.iter().any(|s| s.name == "WheelPulse"));

    let ch1_exported = exported
        .channels
        .iter()
        .find(|c| c.channel_name == "PowertrainFd")
        .unwrap();
    assert_eq!(ch1_exported.frame_count, 2);
    assert_eq!(ch1_exported.signal_count, 6);

    // 5. Atomic 1-step Undo restores exact pre-merge workspace and clean dirty baseline
    workspace.undo().unwrap();
    assert!(!workspace.view().dirty);
    assert!(!workspace.can_undo());
    assert!(workspace.can_redo());
    let undone_export = workspace.export_dbc().unwrap();
    let undone_ch0 = undone_export
        .channels
        .iter()
        .find(|c| c.channel_name == "ChassisCan")
        .unwrap();
    assert_eq!(undone_ch0.frame_count, 2);
    assert!(undone_ch0.contents.contains("BodyStatusExt"));
    assert!(!undone_ch0.contents.contains("BrakeStatus"));
    let undone_plan = workspace.integration_plan().unwrap();
    assert_eq!(undone_plan.description().signals.len(), 10);

    // 6. Atomic 1-step Redo restores exact merged state cleanly
    workspace.redo().unwrap();
    assert!(workspace.view().dirty);
    assert!(workspace.can_undo());
    assert!(!workspace.can_redo());
    let redone_validated = workspace.validate().unwrap();
    assert!(redone_validated.issues.is_empty());
    let redone_plan = workspace.integration_plan().unwrap();
    assert_eq!(redone_plan.description().signals.len(), 12);
}

#[test]
fn dbc_delta_merge_filters_equivalent_numbers_and_ordering_noise_zero_false_dirty() {
    let scratch = Scratch::new();
    let chassis_path = scratch.0.join("chassis.dbc");
    fs::write(&chassis_path, CHASSIS_DBC).unwrap();

    let project_dir = scratch.0.join("NoiseFreeProject");
    let create_req = DbcProjectCreationRequest {
        directory: project_dir.to_string_lossy().into_owned(),
        name: "NoiseFreeEcu".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "ChassisCan".into(),
            path: chassis_path.to_string_lossy().into_owned(),
        }],
    };
    let create_preview = Workspace::preview_dbc_project_creation(&create_req).unwrap();
    let mut workspace = Workspace::create_dbc_project_previewed(&create_preview).unwrap();

    // Equivalent DBC: reversed message order, reversed signal order, equivalent decimal/scientific
    // numbers (0.100, -0.0, 1.00, 300.0, 500 kbps), reordered receiver nodes.
    let equivalent_dbc = r#"VERSION ""

NS_ :
    CM_
    BA_DEF_
    BA_
    BA_DEF_DEF_

BS_:

BU_: SensorNode Gateway BodyEcu

BO_ 2147484160 BodyStatusExt: 8 BodyEcu
 SG_ CabinTemp : 8|16@1- (1.00,-0.0) [-400.0|1200.0] "dC" Gateway
 SG_ DoorState : 0|8@1+ (1.0,0.0) [0.0|255.0] "" Gateway

BO_ 256 VehicleSpeed: 8 SensorNode
 SG_ YawRate : 23|16@0- (1.000,0) [-32768.0|32767.0] "deg/s" BodyEcu
 SG_ SpeedKph : 0|16@1+ (0.100,0.0) [0.0|300.0] "km/h" Gateway,BodyEcu

BA_DEF_ "BusType" STRING ;
BA_DEF_ "Baudrate" INT 0 10000000;
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_DEF_ SG_ "GenSigStartValue" FLOAT -2147483648 4294967295;
BA_DEF_ SG_ "GenSigTimeoutTime" INT 0 65535;
BA_DEF_DEF_ "BusType" "CAN";
BA_DEF_DEF_ "Baudrate" 500;
BA_DEF_DEF_ "GenMsgCycleTime" 0;
BA_DEF_DEF_ "GenSigStartValue" 0.0;
BA_DEF_DEF_ "GenSigTimeoutTime" 0;
BA_ "BusType" "CAN";
BA_ "Baudrate" 500;
BA_ "GenMsgCycleTime" BO_ 2147484160 20;
BA_ "GenSigStartValue" SG_ 2147484160 CabinTemp -25.0;
BA_ "GenSigTimeoutTime" SG_ 256 SpeedKph 60;
BA_ "GenSigTimeoutTime" SG_ 256 YawRate 60;
"#;

    let input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "chassis_reformatted.dbc".into(),
        bytes: equivalent_dbc.as_bytes().to_vec(),
    };
    let preview = workspace
        .preview_dbc_delta_update_text("ChassisCan", &input, Some("BodyEcu"))
        .unwrap();

    assert!(
        !preview.has_changes,
        "expected zero semantic changes: {preview:?}"
    );
    assert!(!preview.can_apply);
    assert_eq!(preview.stats.added_messages, 0);
    assert_eq!(preview.stats.modified_messages, 0);
    assert_eq!(preview.stats.removed_messages, 0);
    assert_eq!(preview.stats.added_signals, 0);
    assert_eq!(preview.stats.modified_signals, 0);
    assert_eq!(preview.stats.removed_signals, 0);
    assert_eq!(preview.stats.unchanged_messages, 2);
    assert_eq!(preview.stats.unchanged_signals, 4);
    assert!(preview.messages.is_empty());
    assert!(preview.files.iter().all(|f| !f.changed));

    // Applying a no-op delta must fail cleanly without dirtying workspace or pushing history.
    assert!(
        workspace
            .apply_dbc_delta_update_text("ChassisCan", &input, Some("BodyEcu"), &preview.revision)
            .is_err()
    );
    assert!(!workspace.view().dirty);
    assert!(!workspace.can_undo());
}

#[test]
fn dbc_delta_merge_blocks_dangling_references_across_diagnostics_gateway_and_swc() {
    let scratch = Scratch::new();
    let chassis_path = scratch.0.join("chassis.dbc");
    let fd_path = scratch.0.join("powertrain_fd.dbc");
    fs::write(&chassis_path, CHASSIS_DBC).unwrap();
    fs::write(&fd_path, POWERTRAIN_FD_DBC).unwrap();

    let project_dir = scratch.0.join("RefGuardProject");
    let create_req = DbcProjectCreationRequest {
        directory: project_dir.to_string_lossy().into_owned(),
        name: "RefGuardEcu".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![
            DbcChannelInput {
                channel_name: "ChassisCan".into(),
                path: chassis_path.to_string_lossy().into_owned(),
            },
            DbcChannelInput {
                channel_name: "PowertrainFd".into(),
                path: fd_path.to_string_lossy().into_owned(),
            },
        ],
    };
    let create_preview = Workspace::preview_dbc_project_creation(&create_req).unwrap();
    let _initial = Workspace::create_dbc_project_previewed(&create_preview).unwrap();

    // Inject three real external references onto disk before reopening:
    // 1. A Dcm DID data container referencing /Configuration/Com/Config/SpeedKph
    // 2. A PduR gateway route forwarding /Configuration/EcuC/Config/Pdus/VehicleSpeedPdu -> TorqueCmdFdPdu
    // 3. A custom SWC SENDER-RECEIVER-TO-SIGNAL-MAPPING referencing /Extract/DoorStateSystemSignal
    let ecuc_path = project_dir.join("ecuc.arxml");
    let mut ecuc_xml = fs::read_to_string(&ecuc_path).unwrap();
    let dcm_ref_snippet = r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>DidSpeedRef</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData</DEFINITION-REF>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData/DcmDspDataSignalRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Com/Config/SpeedKph</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#;
    let dcm_anchor = "<SHORT-NAME>Dcm</SHORT-NAME>";
    let dcm_pos = ecuc_xml.find(dcm_anchor).unwrap();
    let dcm_containers_pos =
        ecuc_xml[dcm_pos..].find("<CONTAINERS>").unwrap() + dcm_pos + "<CONTAINERS>".len();
    ecuc_xml.insert_str(dcm_containers_pos, &format!("\n{dcm_ref_snippet}"));

    let gw_snippet = r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GwSpeedSource</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSourcePduHandleId</DEFINITION-REF>
                      <VALUE>90</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduUpTxConf</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/VehicleSpeedPdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GwSpeedDest</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduHandleId</DEFINITION-REF>
                      <VALUE>90</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRTransmissionConfirmation</DEFINITION-REF>
                      <VALUE>true</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/TorqueCmdFdPdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GwSpeedRoute</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath</DEFINITION-REF>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRSrcPduRRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/PduR/Routes/GwSpeedSource</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRDestPduRRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/PduR/Routes/GwSpeedDest</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#;
    let pdur_routes_anchor = "<SHORT-NAME>Routes</SHORT-NAME>";
    let pdur_pos = ecuc_xml.find(pdur_routes_anchor).unwrap();
    let pdur_sub_pos = ecuc_xml[pdur_pos..].find("<SUB-CONTAINERS>").unwrap()
        + pdur_pos
        + "<SUB-CONTAINERS>".len();
    ecuc_xml.insert_str(pdur_sub_pos, &format!("\n{gw_snippet}"));
    fs::write(&ecuc_path, ecuc_xml).unwrap();

    let extract_path = project_dir.join("extract.arxml");
    let mut extract_xml = fs::read_to_string(&extract_path).unwrap();
    let custom_swc_map = r#"                <SENDER-RECEIVER-TO-SIGNAL-MAPPING>
                  <COMMUNICATION-DIRECTION>OUT</COMMUNICATION-DIRECTION>
                  <DATA-ELEMENT-IREF>
                    <CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/CustomDoorController</CONTEXT-COMPONENT-REF>
                    <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                    <CONTEXT-PORT-REF DEST="P-PORT-PROTOTYPE">/Application/CustomDoorSwc/DoorOut</CONTEXT-PORT-REF>
                    <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/Uint8Interface/Value</TARGET-DATA-PROTOTYPE-REF>
                  </DATA-ELEMENT-IREF>
                  <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/DoorStateSystemSignal</SYSTEM-SIGNAL-REF>
                </SENDER-RECEIVER-TO-SIGNAL-MAPPING>
"#;
    let dm_pos = extract_xml.find("</DATA-MAPPINGS>").unwrap();
    extract_xml.insert_str(dm_pos, custom_swc_map);
    fs::write(&extract_path, extract_xml).unwrap();

    let mut workspace =
        Workspace::open_project_manifest(&project_dir, &scratch.0.join("cache")).unwrap();

    // Case 1: Delete VehicleSpeed (referenced by Dcm + PduR gateway) and rename DoorState (referenced by CustomDoorSwc)
    let breaking_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway SensorNode

BO_ 2147484160 BodyStatusExt: 8 BodyEcu
 SG_ DoorLatchState : 0|8@1+ (1,0) [0|255] "" Gateway
 SG_ CabinTemp : 8|16@1- (1,0) [-400|1200] "dC" Gateway

BO_ 300 ReplacementRx: 8 SensorNode
 SG_ AuxVal : 0|8@1+ (1,0) [0|255] "" BodyEcu
"#;
    let input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "breaking.dbc".into(),
        bytes: breaking_dbc.as_bytes().to_vec(),
    };
    let preview = workspace
        .preview_dbc_delta_update_text("ChassisCan", &input, Some("BodyEcu"))
        .unwrap();

    assert!(!preview.can_apply, "blocking references must disable apply");
    assert!(
        preview
            .reference_impacts
            .iter()
            .any(|i| i.category == DbcReferenceCategory::Diagnostic
                && i.blocking
                && i.referencing_path.contains("DidSpeedRef")
                && i.target_path == "/Configuration/Com/Config/SpeedKph"),
        "expected Dcm diagnostic impact: {:?}",
        preview.reference_impacts
    );
    assert!(
        preview
            .reference_impacts
            .iter()
            .any(|i| i.category == DbcReferenceCategory::GatewayRoute
                && i.blocking
                && i.referencing_path.contains("GwSpeedSource")
                && i.target_path == "/Configuration/EcuC/Config/Pdus/VehicleSpeedPdu"),
        "expected PduR gateway impact: {:?}",
        preview.reference_impacts
    );
    assert!(
        preview
            .reference_impacts
            .iter()
            .any(|i| i.category == DbcReferenceCategory::SwcRte
                && i.blocking
                && i.target_path == "/Extract/DoorStateSystemSignal"),
        "expected custom SWC/RTE rename impact: {:?}",
        preview.reference_impacts
    );

    // Attempting to apply must be rejected and leave workspace completely clean.
    assert!(
        workspace
            .apply_dbc_delta_update_text("ChassisCan", &input, Some("BodyEcu"), &preview.revision)
            .is_err()
    );
    assert!(!workspace.view().dirty);

    // Case 2: Stale revision check on a valid non-breaking update
    let safe_dbc = format!(
        "{CHASSIS_DBC}\nBO_ 310 SafeNewMsg: 8 SensorNode\n SG_ SafeSig : 0|8@1+ (1,0) [0|255] \"\" BodyEcu\n"
    );
    let safe_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "safe.dbc".into(),
        bytes: safe_dbc.as_bytes().to_vec(),
    };
    let safe_preview = workspace
        .preview_dbc_delta_update_text("ChassisCan", &safe_input, Some("BodyEcu"))
        .unwrap();
    assert!(safe_preview.can_apply);
    assert!(
        workspace
            .apply_dbc_delta_update_text(
                "ChassisCan",
                &safe_input,
                Some("BodyEcu"),
                "stale-revision-token",
            )
            .is_err()
    );
    assert!(!workspace.view().dirty);
}

#[test]
fn dbc_delta_merge_on_standard_template_adds_missing_scalar_types_cleanly() {
    let scratch = Scratch::new();
    let project_dir = scratch.0.join("StdTemplateDelta");
    let preview_create =
        Workspace::preview_project_creation(&project_dir, "TemplateEcu", "standard-ecu").unwrap();
    let mut workspace = Workspace::create_project_previewed(&preview_create).unwrap();

    // Start from exported DBC of standard-ecu, then add a signed 16-bit signal (sint16 is absent in standard-ecu types.arxml).
    let exported = workspace.export_dbc().unwrap();
    let ch_name = exported.channels[0].channel_name.clone();
    let upgraded_dbc = format!(
        "{}\nBO_ 900 ExtraSensor: 8 Vector__XXX\n SG_ BatteryTemp : 0|16@1- (0.1,-40) [-40|125] \"C\" TemplateEcu\n",
        exported.channels[0].contents
    );
    let input = DbcTextInput {
        channel_name: ch_name.clone(),
        file_name: "template_v2.dbc".into(),
        bytes: upgraded_dbc.as_bytes().to_vec(),
    };
    let delta_preview = workspace
        .preview_dbc_delta_update_text(&ch_name, &input, Some("TemplateEcu"))
        .unwrap();
    assert!(
        delta_preview.can_apply,
        "expected clean apply: {delta_preview:?}"
    );
    assert_eq!(delta_preview.stats.added_messages, 1);
    assert_eq!(delta_preview.stats.added_signals, 1);

    // types.arxml must be updated to include Base_sint16 / sint16 / ApplicationSint16 / Sint16Interface
    let types_file = delta_preview
        .files
        .iter()
        .find(|f| f.path.ends_with("types.arxml"))
        .unwrap();
    assert!(types_file.changed);
    assert!(types_file.after.as_deref().unwrap().contains("Base_sint16"));
    assert!(
        types_file
            .after
            .as_deref()
            .unwrap()
            .contains("Sint16Interface")
    );
    assert!(
        types_file
            .after
            .as_deref()
            .unwrap()
            .contains("DataServices_ApplicationValue")
    );

    workspace
        .apply_dbc_delta_update_text(
            &ch_name,
            &input,
            Some("TemplateEcu"),
            &delta_preview.revision,
        )
        .unwrap();
    let validated = workspace.validate().unwrap();
    assert!(
        validated.issues.is_empty(),
        "standard-ecu delta merge must validate cleanly: {:?}",
        validated.issues
    );
    let plan = workspace.integration_plan().unwrap();
    assert_eq!(plan.description().signals.len(), 3);
}
