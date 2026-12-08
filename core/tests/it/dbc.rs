use super::{Scratch, tooling};
use autosar_config_core::Workspace;
use autosar_config_core::dbc::{
    DbcChannelInput, DbcDirection, DbcFindingCode, DbcNoticeSeverity, DbcProjectCreationRequest,
    DbcTextInput, inspect_dbc_files, inspect_dbc_texts,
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
