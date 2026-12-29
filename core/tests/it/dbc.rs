use super::{Scratch, tooling};
use autosar_config_core::dbc::{
    DbcChannelAdditionRequest, DbcChannelInput, DbcDeltaChangeKind, DbcDeltaRequest, DbcDirection,
    DbcFindingCode, DbcNoticeSeverity, DbcProjectCreationRequest, DbcReferenceCategory,
    DbcTextInput, DbcValueDescription, inspect_dbc_files, inspect_dbc_files_with_encoding,
    inspect_dbc_texts, inspect_dbc_texts_with_encoding,
};
use autosar_config_core::prepared::prepare_ecu_project_for_workspace;
use autosar_config_core::{NetworkTextEncoding, Workspace};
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
fn derived_names_are_unique_after_suffixing_case_folding_and_truncation() {
    let scratch = Scratch::new();
    let file = scratch.0.join("Hub.dbc");
    let prefix = "X".repeat(96);
    let mut dbc = String::from("VERSION \"\"\nBS_:\nBU_: Hub Sensor\n");
    for (i, (frame, signal)) in [
        ("Status", "StatusPdu"),
        ("StatusPdu", "Value"),
        ("StatusSource", "ValueSystem"),
        ("StatusDestination", "value"),
        ("ValueSignal", "Value"),
        ("Flag", &format!("{prefix}A")),
        ("FlagPdu", &format!("{prefix}B")),
    ]
    .iter()
    .enumerate()
    {
        dbc.push_str(&format!(
            "BO_ {} {frame}: 8 Sensor\n SG_ {signal} : 0|8@1+ (1,0) [0|255] \"\" Hub\n",
            i + 1
        ));
    }
    fs::write(&file, dbc).unwrap();
    let request = DbcProjectCreationRequest {
        directory: scratch.0.join("out").display().to_string(),
        name: "Hub".into(),
        ecu_node: "Hub".into(),
        channels: vec![DbcChannelInput {
            channel_name: "Hub".into(),
            path: file.display().to_string(),
        }],
        encoding: None,
    };
    let preview = Workspace::preview_dbc_project_creation(&request).unwrap();
    assert_eq!(preview.inspection.rx_signals, 7);
    assert_eq!(
        preview.project,
        Workspace::preview_dbc_project_creation(&request)
            .unwrap()
            .project
    );
    let workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();
    let report = workspace.validation_report().unwrap();
    assert_eq!(
        (report.summary.error_count, report.summary.warning_count),
        (0, 0)
    );
}

fn synthetic_hub(scratch: &Scratch, name: &str, dbc: &str) -> Workspace {
    let file = scratch.0.join("CAN0.dbc");
    fs::write(&file, dbc).unwrap();
    let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: scratch.0.join("project").display().to_string(),
        name: name.into(),
        ecu_node: "Hub".into(),
        channels: vec![DbcChannelInput {
            channel_name: "CAN0".into(),
            path: file.display().to_string(),
        }],
        encoding: None,
    })
    .unwrap();
    Workspace::create_dbc_project_previewed(&preview).unwrap()
}

#[test]
fn reserved_suffix_fixed_extract_and_group_mapping_names_survive_initial_import() {
    let scratch = Scratch::new();
    let workspace = synthetic_hub(
        &scratch,
        "ReferenceExtract",
        r#"VERSION ""
BS_:
BU_: Hub Sensor
BO_ 101 First: 8 Sensor
 SG_ Foo_2 : 0|8@1+ (1,0) [0|255] "" Hub
BO_ 102 Second: 8 Sensor
 SG_ Foo : 0|8@1+ (1,0) [0|255] "" Hub
BO_ 103 Third: 8 Sensor
 SG_ Foo : 0|8@1+ (1,0) [0|255] "" Hub
 SG_ PairGroup : 8|8@1+ (1,0) [0|255] "" Hub
 SG_ Left : 16|8@1+ (1,0) [0|255] "" Hub
 SG_ Right : 24|8@1+ (1,0) [0|255] "" Hub
SIG_GROUP_ 103 Pair 1 : Left Right;
"#,
    );
    let extract = fs::read_to_string(scratch.0.join("project/extract.arxml")).unwrap();
    for name in [
        "ReferenceExtract_2",
        "FooSignal",
        "Foo_2Signal",
        "Foo_3Signal",
        "PairGroupMap",
        "Pair_2GroupMap",
    ] {
        assert!(
            extract.contains(&format!("<SHORT-NAME>{name}</SHORT-NAME>")),
            "{name}"
        );
    }
    let report = workspace.validation_report().unwrap();
    assert_eq!(
        (report.summary.error_count, report.summary.warning_count),
        (0, 0)
    );
}

#[test]
fn channel_add_disambiguates_colliding_cluster_frame_and_buffer_paths() {
    let scratch = Scratch::new();
    let base = synthetic_hub(
        &scratch,
        "Hub",
        r#"VERSION ""
BS_:
BU_: Hub Sensor
BO_ 100 Initial: 8 Hub
 SG_ Command : 0|8@1+ (1,0) [0|255] "" Sensor
BO_ 101 Feedback: 8 Sensor
 SG_ Reading : 0|8@1+ (1,0) [0|255] "" Hub
"#,
    );
    for (channel, cluster, frame, expected) in [
        ("Hub", "Hub_2", "Status", "StatusFrame"),
        (
            "ReferenceExtract",
            "ReferenceExtract_2",
            "Status",
            "StatusFrame",
        ),
        (
            "DiagRequestFrame",
            "DiagRequestFrame_2",
            "Status",
            "StatusFrame",
        ),
        ("InitialFrame", "InitialFrame_2", "Status", "StatusFrame"),
        ("ReadingSignal", "ReadingSignal_2", "Status", "StatusFrame"),
        (
            "StatusFrame",
            "StatusFrame",
            "Status",
            "StatusFrame_StatusFrame",
        ),
        (
            "CAN1",
            "CAN1",
            "TransmitBuffer",
            "CAN1_TransmitBuffer_2Frame",
        ),
    ] {
        let mut workspace = base.clone();
        let request = DbcChannelAdditionRequest {
            dbc_path: String::new(),
            channel_name: channel.into(),
            ecu_node: Some("Hub".into()),
            fd_enabled: None,
            nominal_bitrate: None,
            data_bitrate: None,
            encoding: None,
        };
        let input = DbcTextInput {
            channel_name: channel.into(),
            file_name: format!("{channel}.dbc"),
            bytes: format!(
                r#"VERSION ""
BS_:
BU_: Hub Sensor
BO_ 300 {frame}: 8 Hub
 SG_ Command : 0|8@1+ (1,0) [0|255] "" Sensor
BO_ 301 Other: 8 Sensor
 SG_ Command : 0|8@1+ (1,0) [0|255] "" Hub
"#
            )
            .into_bytes(),
        };
        let preview = workspace
            .preview_dbc_channel_addition_text(&request, &input)
            .unwrap();
        assert!(preview.can_apply, "{channel}: {:?}", preview.findings);
        let extract = preview
            .files
            .iter()
            .find(|file| file.path.ends_with("extract.arxml"))
            .unwrap()
            .after
            .as_ref()
            .unwrap();
        for name in [
            expected.to_owned(),
            format!("{channel}_CommandSignal"),
            format!("{channel}_Command_2Signal"),
        ] {
            assert!(
                extract.contains(&format!("<SHORT-NAME>{name}</SHORT-NAME>")),
                "{name}"
            );
        }
        let stats = workspace
            .apply_dbc_channel_addition_text(&request, &input, &preview.revision)
            .unwrap();
        assert_eq!(stats.cluster_path, format!("/Extract/{cluster}"));
        assert!(
            workspace
                .list_dbc_channels()
                .unwrap()
                .iter()
                .any(|added| added.channel_name == channel
                    && added.cluster_path == stats.cluster_path)
        );
        let report = workspace.validation_report().unwrap();
        assert_eq!(
            (report.summary.error_count, report.summary.warning_count),
            (0, 0),
            "{channel}"
        );
    }
}

#[test]
fn multi_channel_can_fd_11_29_bit_closed_loop_import_validate_generate_export_reparse() {
    let scratch = Scratch::new();
    let chassis_path = scratch.0.join("chassis.dbc");
    let fd_path = scratch.0.join("powertrain_fd.dbc");
    let chassis = CHASSIS_DBC
        .replace("Primary vehicle speed frame", "车辆速度报文")
        .replace("Wheel speed", "车轮转速");
    let (bytes, _, errors) = encoding_rs::GBK.encode(&chassis);
    assert!(!errors);
    fs::write(&chassis_path, &bytes).unwrap();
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
        encoding: None,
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
    assert!(extract_preview.contents.contains("车辆速度报文"));
    assert!(extract_preview.contents.contains("车轮转速"));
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
    assert_eq!(fs::read(&chassis_path).unwrap(), bytes.as_ref());

    let reimport_inputs: Vec<DbcChannelInput> = export_report
        .files
        .iter()
        .map(|f| {
            // Confirm raw can-dbc parseability of every written file
            let text = fs::read_to_string(&f.path).unwrap();
            if f.channel_name == "ChassisCan" {
                assert!(text.contains("CM_ BO_ 256 \"车辆速度报文\";"));
                assert!(text.contains("CM_ SG_ 256 SpeedKph \"车轮转速\";"));
            }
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
    SIG_GROUP_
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

BO_ 304 DoubleMsg: 8 PeerA
 SG_ DoubleVal : 0|64@1+ (1,0) [0|0] "" TargetEcu

BO_ 305 BadFloatWidthMsg: 8 PeerA
 SG_ Float16 : 0|16@1+ (1,0) [0|0] "" TargetEcu

BO_ 302 TxFast: 8 TargetEcu
 SG_ OutA : 0|8@1+ (1,0) [0|255] "" PeerA

BO_ 303 TxSlow: 8 TargetEcu
 SG_ OutB : 0|8@1+ (1,0) [0|255] "" PeerA

BO_TX_BU_ 300 : PeerA,PeerB;
SIG_VALTYPE_ 300 FloatVal : 1;
SIG_VALTYPE_ 304 DoubleVal : 2;
SIG_VALTYPE_ 305 Float16 : 1;
SIG_GROUP_ 300 BadGroup 1 : PlainRx MuxSwitch;
SIG_GROUP_ 999 OrphanGroup 1 : MissingSig;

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
    assert_eq!(report.rx_signals, 2);
    assert_eq!(report.tx_signals, 2);
    assert_eq!(report.ecu_tx_period_ms, 10);

    let codes: Vec<DbcFindingCode> = report.unsupported_items.iter().map(|i| i.code).collect();
    assert!(codes.contains(&DbcFindingCode::MultiplexedSignal));
    assert!(codes.contains(&DbcFindingCode::FloatSignal));
    assert!(codes.contains(&DbcFindingCode::SignalBitWidth));
    assert!(codes.contains(&DbcFindingCode::MultipleTransmitters));
    assert!(codes.contains(&DbcFindingCode::MixedTxCycleTime));
    assert!(codes.contains(&DbcFindingCode::ValidationFailed));

    // DoubleVal (64-bit IEEE double) and Float16 (non-32-bit IEEE float) must both emit FloatSignal.
    assert!(report.unsupported_items.iter().any(|i| {
        i.code == DbcFindingCode::FloatSignal && i.signal_name.as_deref() == Some("DoubleVal")
    }));
    assert!(report.unsupported_items.iter().any(|i| {
        i.code == DbcFindingCode::FloatSignal && i.signal_name.as_deref() == Some("Float16")
    }));
    // Unsupported SIG_GROUP_ (referencing a mux signal) and orphan SIG_GROUP_ must emit warnings.
    assert!(report.unsupported_items.iter().any(|i| {
        i.code == DbcFindingCode::ValidationFailed
            && i.severity == DbcNoticeSeverity::Warning
            && i.signal_name.as_deref() == Some("BadGroup")
    }));
    assert!(report.unsupported_items.iter().any(|i| {
        i.code == DbcFindingCode::ValidationFailed
            && i.severity == DbcNoticeSeverity::Warning
            && i.signal_name.as_deref() == Some("OrphanGroup")
    }));

    let msg300 = report.channels[0]
        .messages
        .iter()
        .find(|m| m.can_id == 300)
        .unwrap();
    assert_eq!(msg300.total_signal_count, 4);
    assert_eq!(msg300.mapped_signal_count, 2);
    let float_val = msg300
        .signals
        .iter()
        .find(|s| s.name == "FloatVal")
        .unwrap();
    assert!(float_val.supported);
    assert_eq!(float_val.native_type.as_deref(), Some("float32"));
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

    let msg304 = report.channels[0]
        .messages
        .iter()
        .find(|m| m.can_id == 304)
        .unwrap();
    assert!(!msg304.signals[0].supported);
    assert_eq!(msg304.signals[0].native_type, None);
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
        encoding: None,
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
        encoding: None,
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
        encoding: None,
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
        encoding: None,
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
        encoding: None,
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
        encoding: None,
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

    // Standard template frames have no DbcSource provenance (hand-authored); passing a DBC with
    // a new signed 16-bit frame adds sint16 types while preserving template frames untouched.
    let channels = workspace.list_dbc_channels().unwrap();
    let ch_path = channels[0].cluster_path.clone();
    let ch_name = channels[0].channel_name.clone();
    let upgraded_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: TemplateEcu SensorNode

BO_ 900 ExtraSensor: 8 SensorNode
 SG_ BatteryTemp : 0|16@1- (0.1,-40) [-40|125] "C" TemplateEcu
"#;
    let input = DbcTextInput {
        channel_name: ch_name,
        file_name: "template_v2.dbc".into(),
        bytes: upgraded_dbc.as_bytes().to_vec(),
    };
    let delta_preview = workspace
        .preview_dbc_delta_update_text(&ch_path, &input, Some("TemplateEcu"))
        .unwrap();
    assert!(
        delta_preview.can_apply,
        "expected clean apply: {delta_preview:?}"
    );
    assert_eq!(delta_preview.stats.added_messages, 1);
    assert_eq!(delta_preview.stats.removed_messages, 0);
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
            &ch_path,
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

fn create_two_channel_dbc_workspace(scratch: &Scratch, name: &str) -> Workspace {
    let ch0_path = scratch.0.join(format!("{name}_chassis.dbc"));
    let ch1_path = scratch.0.join(format!("{name}_powertrain_fd.dbc"));
    fs::write(&ch0_path, CHASSIS_DBC).unwrap();
    fs::write(&ch1_path, POWERTRAIN_FD_DBC).unwrap();
    let dir = scratch.0.join(name);
    let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: dir.to_string_lossy().into_owned(),
        name: name.into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![
            DbcChannelInput {
                channel_name: "ChassisCan".into(),
                path: ch0_path.to_string_lossy().into_owned(),
            },
            DbcChannelInput {
                channel_name: "PowertrainFd".into(),
                path: ch1_path.to_string_lossy().into_owned(),
            },
        ],
        encoding: None,
    })
    .unwrap();
    Workspace::create_dbc_project_previewed(&preview).unwrap()
}

#[test]
fn dbc_delta_protects_hand_authored_frames_and_blocks_collisions() {
    let scratch = Scratch::new();
    let _ws = create_two_channel_dbc_workspace(&scratch, "HandAuthoredGuard");

    // Strip DbcSource metadata from BodyStatusExtFrame and DoorStateSignal so BodyStatusExt
    // represents a hand-authored non-DBC frame on ChassisCan.
    let extract_path = scratch.0.join("HandAuthoredGuard/extract.arxml");
    let extract_xml = fs::read_to_string(&extract_path).unwrap();
    let strip_dbc_source_in_element = |xml: &str, short_name_tag: &str| -> String {
        let anchor = format!("<SHORT-NAME>{short_name_tag}</SHORT-NAME>");
        let pos = xml.find(&anchor).expect("short name anchor");
        let after = &xml[pos..];
        let admin_start = after.find("<ADMIN-DATA>").expect("admin-data start") + pos;
        let admin_end = xml[admin_start..]
            .find("</ADMIN-DATA>")
            .expect("admin-data end")
            + admin_start
            + "</ADMIN-DATA>".len();
        let mut out = xml.to_owned();
        out.replace_range(admin_start..admin_end, "");
        out
    };
    let stripped = strip_dbc_source_in_element(&extract_xml, "BodyStatusExtFrame");
    let stripped = strip_dbc_source_in_element(&stripped, "DoorStateSignal");
    let stripped = strip_dbc_source_in_element(&stripped, "CabinTempSignal");
    fs::write(&extract_path, stripped).unwrap();
    let mut workspace = Workspace::open_project_manifest(
        &scratch.0.join("HandAuthoredGuard"),
        &scratch.0.join("cache"),
    )
    .unwrap();

    // Case A: Incoming DBC omits BodyStatusExt and adds a new frame -> BodyStatusExt MUST be preserved untouched!
    let omit_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway SensorNode

BO_ 256 VehicleSpeed: 8 SensorNode
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
 SG_ YawRate : 23|16@0- (0.01,0) [-327.68|327.67] "deg/s" BodyEcu

BO_ 544 LampCmd: 8 BodyEcu
 SG_ HeadlightMode : 0|8@1+ (1,0) [0|3] "" Gateway

BA_DEF_ "Baudrate" INT 10000 1000000;
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_ "Baudrate" 500000;
BA_ "GenMsgCycleTime" BO_ 256 20;
BA_ "GenMsgCycleTime" BO_ 544 20;
"#;
    let omit_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "omit_hand_authored.dbc".into(),
        bytes: omit_dbc.as_bytes().to_vec(),
    };
    let preview_a = workspace
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &omit_input, Some("BodyEcu"))
        .unwrap();
    assert!(
        preview_a.can_apply,
        "omitting a hand-authored frame should preserve it and apply cleanly: {preview_a:?}"
    );
    assert_eq!(preview_a.stats.removed_messages, 0);
    assert_eq!(preview_a.stats.added_messages, 1);

    workspace
        .apply_dbc_delta_update_text(
            "/Extract/ChassisCan",
            &omit_input,
            Some("BodyEcu"),
            &preview_a.revision,
        )
        .unwrap();
    let extract_after = workspace
        .preview_save()
        .unwrap()
        .files
        .into_iter()
        .find(|f| f.path.ends_with("extract.arxml"))
        .unwrap()
        .after
        .unwrap();
    assert!(
        extract_after.contains("BodyStatusExtFrame"),
        "hand-authored frame must remain in extract.arxml"
    );
    assert!(extract_after.contains("LampCmdFrame"));
    assert!(workspace.validate().unwrap().issues.is_empty());
    assert!(workspace.integration_plan().is_ok());

    // Undo back to clean state before testing collisions.
    workspace.undo().unwrap();

    // Case B: Incoming DBC collides by CAN ID (0x200 extended = 0x80000200 = 2147484160)
    let id_collision_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway SensorNode

BO_ 256 VehicleSpeed: 8 SensorNode
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
 SG_ YawRate : 23|16@0- (0.01,0) [-327.68|327.67] "deg/s" BodyEcu

BO_ 2147484160 CollidingIdMsg: 8 BodyEcu
 SG_ StateBit : 0|8@1+ (1,0) [0|1] "" Gateway
"#;
    let id_col_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "id_collision.dbc".into(),
        bytes: id_collision_dbc.as_bytes().to_vec(),
    };
    let preview_b = workspace
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &id_col_input, Some("BodyEcu"))
        .unwrap();
    assert!(!preview_b.can_apply);
    assert!(
        preview_b
            .conflicts
            .iter()
            .any(|c| c.code == DbcFindingCode::HandAuthoredFrameCollision),
        "expected HandAuthoredFrameCollision on CAN ID collision: {:?}",
        preview_b.conflicts
    );

    // Case C: Incoming DBC collides by short name ("BodyStatusExt") with a different CAN ID
    let name_collision_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway SensorNode

BO_ 256 VehicleSpeed: 8 SensorNode
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
 SG_ YawRate : 23|16@0- (0.01,0) [-327.68|327.67] "deg/s" BodyEcu

BO_ 800 BodyStatusExt: 8 BodyEcu
 SG_ StateBit : 0|8@1+ (1,0) [0|1] "" Gateway
"#;
    let name_col_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "name_collision.dbc".into(),
        bytes: name_collision_dbc.as_bytes().to_vec(),
    };
    let preview_c = workspace
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &name_col_input, Some("BodyEcu"))
        .unwrap();
    assert!(!preview_c.can_apply);
    assert!(
        preview_c
            .conflicts
            .iter()
            .any(|c| c.code == DbcFindingCode::HandAuthoredFrameCollision),
        "expected HandAuthoredFrameCollision on short-name collision: {:?}",
        preview_c.conflicts
    );
}

#[test]
fn dbc_delta_widens_signal_scalar_type_preserving_dest_and_applying_cleanly() {
    let scratch = Scratch::new();
    let mut workspace = create_two_channel_dbc_workspace(&scratch, "SignalTypeWiden");

    // Widen SpeedKph (uint16 -> uint32 via 24-bit) and DoorState (uint8 -> uint16 via 16-bit).
    let widened_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway SensorNode

BO_ 256 VehicleSpeed: 8 SensorNode
 SG_ SpeedKph : 0|24@1+ (0.1,0) [0|300] "km/h" BodyEcu
 SG_ YawRate : 31|16@0- (0.01,0) [-327.68|327.67] "deg/s" BodyEcu

BO_ 2147484160 BodyStatusExt: 8 BodyEcu
 SG_ DoorState : 0|16@1+ (1,0) [0|65535] "" Gateway

BA_DEF_ "Baudrate" INT 10000 1000000;
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_ "Baudrate" 500000;
BA_ "GenMsgCycleTime" BO_ 256 20;
BA_ "GenMsgCycleTime" BO_ 2147484160 20;
"#;
    let input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "widened.dbc".into(),
        bytes: widened_dbc.as_bytes().to_vec(),
    };
    let preview = workspace
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &input, Some("BodyEcu"))
        .unwrap();
    assert!(
        preview.can_apply,
        "widening scalar types must validate cleanly in preview: {preview:?}"
    );

    let extract_after = preview
        .files
        .iter()
        .find(|f| f.path.ends_with("extract.arxml"))
        .unwrap()
        .after
        .as_deref()
        .unwrap();
    assert!(
        extract_after
            .contains(r#"<BASE-TYPE-REF DEST="SW-BASE-TYPE">/Types/Base_uint32</BASE-TYPE-REF>"#),
        "BASE-TYPE-REF must preserve DEST attribute when widened to uint32"
    );
    assert!(
        extract_after
            .contains(r#"<BASE-TYPE-REF DEST="SW-BASE-TYPE">/Types/Base_uint16</BASE-TYPE-REF>"#),
        "BASE-TYPE-REF must preserve DEST attribute when widened to uint16"
    );

    let app_after = preview
        .files
        .iter()
        .find(|f| f.path.ends_with("application.arxml"))
        .unwrap()
        .after
        .as_deref()
        .unwrap();
    assert!(
        app_after.contains(
            r#"<REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/Uint32Interface</REQUIRED-INTERFACE-TREF>"#
        ),
        "REQUIRED-INTERFACE-TREF must preserve DEST attribute"
    );
    assert!(
        app_after.contains(
            r#"<PROVIDED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/Uint16Interface</PROVIDED-INTERFACE-TREF>"#
        ),
        "PROVIDED-INTERFACE-TREF must preserve DEST attribute"
    );
    assert!(
        app_after.contains(
            r#"<DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/Uint32Interface/Value</DATA-ELEMENT-REF>"#
        ),
        "DATA-ELEMENT-REF must preserve DEST attribute"
    );

    workspace
        .apply_dbc_delta_update_text(
            "/Extract/ChassisCan",
            &input,
            Some("BodyEcu"),
            &preview.revision,
        )
        .unwrap();
    let validated = workspace.validate().unwrap();
    assert!(
        validated.issues.is_empty(),
        "widened scalar type merge must pass native schema validation: {:?}",
        validated.issues
    );
    assert!(workspace.integration_plan().is_ok());
}

#[test]
fn dbc_delta_blocks_autosar_workbench_dtc_monitor_frame_sd_reference() {
    let scratch = Scratch::new();
    let _ws = create_two_channel_dbc_workspace(&scratch, "DtcMonitorRefGuard");

    // Inject an AutosarWorkbenchDtc <SD GID="MonitorFrameRef"> referencing BodyStatusExtFrame.
    let ecuc_path = scratch.0.join("DtcMonitorRefGuard/ecuc.arxml");
    let mut ecuc_xml = fs::read_to_string(&ecuc_path).unwrap();
    let dtc_sdg = r#"            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>DtcBodyLost</SHORT-NAME>
              <ADMIN-DATA>
                <SDGS>
                  <SDG GID="AutosarWorkbenchDtc">
                    <SD GID="MonitorFrameRef">/Extract/BodyStatusExtFrame</SD>
                  </SDG>
                </SDGS>
              </ADMIN-DATA>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet</DEFINITION-REF>
            </ECUC-CONTAINER-VALUE>
"#;
    let dcm_pos = ecuc_xml.find("<SHORT-NAME>Dcm</SHORT-NAME>").unwrap();
    let containers_pos =
        ecuc_xml[dcm_pos..].find("<CONTAINERS>").unwrap() + dcm_pos + "<CONTAINERS>".len();
    ecuc_xml.insert_str(containers_pos, &format!("\n{dtc_sdg}"));
    fs::write(&ecuc_path, ecuc_xml).unwrap();

    let mut workspace = Workspace::open_project_manifest(
        &scratch.0.join("DtcMonitorRefGuard"),
        &scratch.0.join("cache"),
    )
    .unwrap();

    // Remove BodyStatusExt in the updated DBC.
    let remove_body_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway SensorNode

BO_ 256 VehicleSpeed: 8 SensorNode
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
 SG_ YawRate : 23|16@0- (0.01,0) [-327.68|327.67] "deg/s" BodyEcu
"#;
    let input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "remove_dtc_monitored.dbc".into(),
        bytes: remove_body_dbc.as_bytes().to_vec(),
    };
    let preview = workspace
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &input, Some("BodyEcu"))
        .unwrap();
    assert!(!preview.can_apply, "MonitorFrameRef must block removal");
    assert!(
        preview.reference_impacts.iter().any(|i| {
            i.category == DbcReferenceCategory::Diagnostic
                && i.blocking
                && i.referencing_path.contains("DtcBodyLost")
                && i.target_path == "/Extract/BodyStatusExtFrame"
        }),
        "expected blocking Diagnostic impact for MonitorFrameRef: {:?}",
        preview.reference_impacts
    );
    assert!(
        workspace
            .apply_dbc_delta_update_text(
                "/Extract/ChassisCan",
                &input,
                Some("BodyEcu"),
                &preview.revision
            )
            .is_err()
    );
}

#[test]
fn dbc_delta_preserves_unspecified_baudrate_updates_fd_data_rate_and_upgrades_classic_to_fd() {
    let scratch = Scratch::new();
    let slow_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu SensorNode

BO_ 256 SlowStatus: 8 SensorNode
 SG_ TempRaw : 0|8@1+ (1,0) [0|255] "" BodyEcu

BA_DEF_ "Baudrate" INT 10000 1000000;
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_ "Baudrate" 250000;
BA_ "GenMsgCycleTime" BO_ 256 20;
"#;
    let slow_path = scratch.0.join("slow.dbc");
    let pt_path = scratch.0.join("pt.dbc");
    fs::write(&slow_path, slow_dbc).unwrap();
    fs::write(&pt_path, POWERTRAIN_FD_DBC).unwrap();
    let dir = scratch.0.join("BitrateFdDelta");
    let preview_create = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: dir.to_string_lossy().into_owned(),
        name: "BodyEcuApp".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![
            DbcChannelInput {
                channel_name: "SlowBus".into(),
                path: slow_path.to_string_lossy().into_owned(),
            },
            DbcChannelInput {
                channel_name: "PowertrainFd".into(),
                path: pt_path.to_string_lossy().into_owned(),
            },
        ],
        encoding: None,
    })
    .unwrap();
    let mut workspace = Workspace::create_dbc_project_previewed(&preview_create).unwrap();

    // Case A: DBC without BA_ "Baudrate" must preserve SlowBus's 250 kbps (zero false bitrate overwrite).
    let no_baud_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu SensorNode

BO_ 256 SlowStatus: 8 SensorNode
 SG_ TempRaw : 0|8@1+ (1,0) [0|255] "" BodyEcu
 SG_ PressRaw : 8|8@1+ (1,0) [0|255] "" BodyEcu

BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_ "GenMsgCycleTime" BO_ 256 20;
"#;
    let no_baud_input = DbcTextInput {
        channel_name: "SlowBus".into(),
        file_name: "slow_no_baud.dbc".into(),
        bytes: no_baud_dbc.as_bytes().to_vec(),
    };
    let preview_a = workspace
        .preview_dbc_delta_update_text("/Extract/SlowBus", &no_baud_input, Some("BodyEcu"))
        .unwrap();
    assert!(preview_a.can_apply);
    workspace
        .apply_dbc_delta_update_text(
            "/Extract/SlowBus",
            &no_baud_input,
            Some("BodyEcu"),
            &preview_a.revision,
        )
        .unwrap();
    let slow_ch = workspace
        .list_dbc_channels()
        .unwrap()
        .into_iter()
        .find(|c| c.cluster_path == "/Extract/SlowBus")
        .unwrap();
    assert_eq!(
        slow_ch.nominal_bitrate, 250_000,
        "omitted Baudrate in DBC must preserve existing 250 kbps bitrate"
    );

    // Case B: Explicit BaudrateCANFD change (2 Mbps -> 4 Mbps) on already-FD channel with no frame changes.
    let fd_4m_dbc = POWERTRAIN_FD_DBC.replace(
        r#"BA_ "BaudrateCANFD" 2000000;"#,
        r#"BA_ "BaudrateCANFD" 4000000;"#,
    );
    let fd_4m_input = DbcTextInput {
        channel_name: "PowertrainFd".into(),
        file_name: "pt_4m.dbc".into(),
        bytes: fd_4m_dbc.as_bytes().to_vec(),
    };
    let preview_b = workspace
        .preview_dbc_delta_update_text("/Extract/PowertrainFd", &fd_4m_input, Some("BodyEcu"))
        .unwrap();
    assert!(
        preview_b.has_changes && preview_b.can_apply,
        "FD data bitrate change must be detected and applicable: {preview_b:?}"
    );
    workspace
        .apply_dbc_delta_update_text(
            "/Extract/PowertrainFd",
            &fd_4m_input,
            Some("BodyEcu"),
            &preview_b.revision,
        )
        .unwrap();
    let ecuc_after_b = workspace
        .preview_save()
        .unwrap()
        .files
        .into_iter()
        .find(|f| f.path.ends_with("ecuc.arxml"))
        .unwrap()
        .after
        .unwrap();
    assert!(ecuc_after_b.contains("<VALUE>4000</VALUE>"));
    assert_eq!(
        ecuc_after_b
            .matches("/CanControllerFdBaudrateConfig</DEFINITION-REF>")
            .count(),
        1,
        "must update existing FD container without duplicating it"
    );
    assert!(workspace.validate().unwrap().issues.is_empty());
    assert!(workspace.integration_plan().is_ok());

    // Case C: Classic -> CAN FD upgrade on SlowBus (inserts FD container into active CanControllerBaudrateConfig).
    let upgrade_fd_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu SensorNode

BO_ 256 SlowStatus: 16 SensorNode
 SG_ TempRaw : 0|8@1+ (1,0) [0|255] "" BodyEcu
 SG_ PressRaw : 8|8@1+ (1,0) [0|255] "" BodyEcu

BA_DEF_ "BusType" STRING;
BA_DEF_ "Baudrate" INT 10000 1000000;
BA_DEF_ "BaudrateCANFD" INT 100000 16000000;
BA_DEF_ BO_ "VFrameFormat" ENUM "StandardCAN","ExtendedCAN","reserved","J1939PG","StandardCAN_FD","ExtendedCAN_FD";
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_ "BusType" "CAN FD";
BA_ "Baudrate" 250000;
BA_ "BaudrateCANFD" 4000000;
BA_ "VFrameFormat" BO_ 256 4;
BA_ "GenMsgCycleTime" BO_ 256 20;
"#;
    let upgrade_fd_input = DbcTextInput {
        channel_name: "SlowBus".into(),
        file_name: "slow_fd.dbc".into(),
        bytes: upgrade_fd_dbc.as_bytes().to_vec(),
    };
    let preview_c = workspace
        .preview_dbc_delta_update_text("/Extract/SlowBus", &upgrade_fd_input, Some("BodyEcu"))
        .unwrap();
    assert!(
        preview_c.can_apply,
        "Classic -> CAN FD upgrade must validate cleanly: {preview_c:?}"
    );
    workspace
        .apply_dbc_delta_update_text(
            "/Extract/SlowBus",
            &upgrade_fd_input,
            Some("BodyEcu"),
            &preview_c.revision,
        )
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    let plan = workspace.integration_plan().unwrap();
    let slow_rt = plan
        .description()
        .communication_runtime
        .as_ref()
        .unwrap()
        .channels
        .iter()
        .find(|ch| ch.nominal_bitrate == 250_000)
        .unwrap();
    assert!(slow_rt.brs);
    assert_eq!(slow_rt.data_bitrate, Some(4_000_000));
}

#[test]
fn dbc_delta_resolves_controller_non_positionally_disambiguates_cluster_path_and_checks_tx_cycle() {
    let scratch = Scratch::new();
    let _ws = create_two_channel_dbc_workspace(&scratch, "CtrlPathAndCycle");

    // 1. Rename ChassisCan physical channel from "Channel" to "Bus0" in extract.arxml & ecuc.arxml,
    //    AND swap CanControllerId values (Controller -> 1, Controller1 -> 0) so positional ID-sorted
    //    index 0 points to Controller1 (PowertrainFd) instead of Controller (ChassisCan).
    let extract_path = scratch.0.join("CtrlPathAndCycle/extract.arxml");
    let extract_xml = fs::read_to_string(&extract_path).unwrap();
    let extract_xml = extract_xml
        .replacen(
            "<CAN-PHYSICAL-CHANNEL>\n                  <SHORT-NAME>Channel</SHORT-NAME>",
            "<CAN-PHYSICAL-CHANNEL>\n                  <SHORT-NAME>Bus0</SHORT-NAME>",
            1,
        )
        .replace("/Extract/ChassisCan/Channel/", "/Extract/ChassisCan/Bus0/");
    // Only rename the first cluster's physical channel (ChassisCan); restore PowertrainFd if needed.
    fs::write(&extract_path, &extract_xml).unwrap();

    let ecuc_path = scratch.0.join("CtrlPathAndCycle/ecuc.arxml");
    let mut ecuc_xml = fs::read_to_string(&ecuc_path)
        .unwrap()
        .replace("/Extract/ChassisCan/Channel/", "/Extract/ChassisCan/Bus0/");
    // Swap CanControllerId of Controller (0 -> 1) and Controller1 (1 -> 0).
    let ctrl0_pos = ecuc_xml
        .find("<SHORT-NAME>Controller</SHORT-NAME>")
        .unwrap();
    let ctrl1_pos = ecuc_xml
        .find("<SHORT-NAME>Controller1</SHORT-NAME>")
        .unwrap();
    let swap_ctrl_id = |xml: &mut String, start: usize, from: &str, to: &str| {
        let needle = format!(
            "/CanControllerId</DEFINITION-REF>\n                      <VALUE>{from}</VALUE>"
        );
        let rel = xml[start..].find(&needle).expect("CanControllerId");
        let abs = start + rel;
        let replacement =
            format!("/CanControllerId</DEFINITION-REF>\n                      <VALUE>{to}</VALUE>");
        xml.replace_range(abs..abs + needle.len(), &replacement);
    };
    swap_ctrl_id(&mut ecuc_xml, ctrl1_pos, "1", "0");
    swap_ctrl_id(&mut ecuc_xml, ctrl0_pos, "0", "1");
    fs::write(&ecuc_path, &ecuc_xml).unwrap();

    let mut workspace = Workspace::open_project_manifest(
        &scratch.0.join("CtrlPathAndCycle"),
        &scratch.0.join("cache"),
    )
    .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());

    // Change ChassisCan baudrate to 250000 and add LampCmd -> must update Controller (NOT Controller1)
    // and insert triggerings under /Extract/ChassisCan/Bus0!
    let ctrl_update_dbc = format!(
        "{}\nBO_ 544 LampCmd: 8 BodyEcu\n SG_ HeadlightMode : 0|8@1+ (1,0) [0|3] \"\" Gateway\nBA_ \"GenMsgCycleTime\" BO_ 544 20;\n",
        CHASSIS_DBC.replace(r#"BA_ "Baudrate" 500000;"#, r#"BA_ "Baudrate" 250000;"#)
    );
    let ctrl_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "chassis_250k.dbc".into(),
        bytes: ctrl_update_dbc.as_bytes().to_vec(),
    };
    let preview = workspace
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &ctrl_input, Some("BodyEcu"))
        .unwrap();
    assert!(preview.can_apply, "expected clean apply: {preview:?}");
    let extract_after = preview
        .files
        .iter()
        .find(|f| f.path.ends_with("extract.arxml"))
        .unwrap()
        .after
        .as_deref()
        .unwrap();
    assert!(
        extract_after.contains("/Extract/ChassisCan/Bus0/LampCmdPduTrigger"),
        "new triggerings must use actual physical channel path /Extract/ChassisCan/Bus0"
    );
    workspace
        .apply_dbc_delta_update_text(
            "/Extract/ChassisCan",
            &ctrl_input,
            Some("BodyEcu"),
            &preview.revision,
        )
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    let plan = workspace.integration_plan().unwrap();
    let rt_channels = &plan
        .description()
        .communication_runtime
        .as_ref()
        .unwrap()
        .channels;
    assert!(
        rt_channels
            .iter()
            .any(|ch| ch.controller.ends_with("/Controller") && ch.nominal_bitrate == 250_000),
        "CanIf-referenced Controller (ChassisCan) must be updated to 250 kbps: {rt_channels:?}"
    );
    assert!(
        rt_channels
            .iter()
            .any(|ch| ch.controller.ends_with("/Controller1") && ch.nominal_bitrate == 500_000),
        "PowertrainFd Controller1 must remain at 500 kbps: {rt_channels:?}"
    );
    workspace.undo().unwrap();

    // 2. Existing Tx frame cycleTimeMs change (20 ms -> 50 ms) must surface an explicit blocking conflict.
    let bad_tx_cycle_dbc = CHASSIS_DBC.replace(
        "BA_ \"GenMsgCycleTime\" BO_ 2147484160 20;",
        "BA_ \"GenMsgCycleTime\" BO_ 2147484160 50;",
    );
    let tx_cycle_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "tx_cycle_conflict.dbc".into(),
        bytes: bad_tx_cycle_dbc.as_bytes().to_vec(),
    };
    let tx_cycle_preview = workspace
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &tx_cycle_input, Some("BodyEcu"))
        .unwrap();
    assert!(!tx_cycle_preview.can_apply);
    assert!(
        tx_cycle_preview
            .conflicts
            .iter()
            .any(|c| c.code == DbcFindingCode::MixedTxCycleTime),
        "expected MixedTxCycleTime error conflict: {:?}",
        tx_cycle_preview.conflicts
    );

    // 3. Clearing target channel when BodyEcu exists in BU_: and PowertrainFd still has Rx signals.
    let clear_channel_dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway SensorNode

BO_ 777 UnrelatedMsg: 8 SensorNode
 SG_ OtherSig : 0|8@1+ (1,0) [0|255] "" Gateway
"#;
    let clear_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "clear_chassis.dbc".into(),
        bytes: clear_channel_dbc.as_bytes().to_vec(),
    };
    let clear_preview = workspace
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &clear_input, Some("BodyEcu"))
        .unwrap();
    assert!(
        clear_preview.can_apply,
        "clearing target channel while another channel retains Rx must be allowed: {clear_preview:?}"
    );
    assert_eq!(clear_preview.stats.removed_messages, 2);
    // Target-channel-first CanIf handle compaction moves ChassisCan's own diagnostic handle
    // into slot 0, leaving PowertrainFd untouched OR honestly omitting it from preserved.other_channels.
    let pt_renumbered = clear_preview
        .unsupported_items
        .iter()
        .any(|f| f.code == DbcFindingCode::CanIfHandleRenumbered && f.channel == "PowertrainFd");
    assert_eq!(
        clear_preview
            .preserved
            .other_channels
            .iter()
            .any(|ch| ch == "PowertrainFd"),
        !pt_renumbered,
        "preserved.other_channels must honestly match whether PowertrainFd had CanIf handles renumbered"
    );
    workspace
        .apply_dbc_delta_update_text(
            "/Extract/ChassisCan",
            &clear_input,
            Some("BodyEcu"),
            &clear_preview.revision,
        )
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    assert!(workspace.integration_plan().is_ok());
    let restored = workspace
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &ctrl_input, Some("BodyEcu"))
        .unwrap();
    assert!(restored.can_apply, "{:?}", restored.conflicts);
    let extract = restored
        .files
        .iter()
        .find(|f| f.path.ends_with("extract.arxml"))
        .unwrap()
        .after
        .as_deref()
        .unwrap();
    let doc = roxmltree::Document::parse(extract).unwrap();
    let channel = doc
        .descendants()
        .find(|n| {
            n.has_tag_name("CAN-PHYSICAL-CHANNEL") && n.children().any(|c| c.text() == Some("Bus0"))
        })
        .unwrap();
    for tag in [
        "FRAME-TRIGGERINGS",
        "I-SIGNAL-TRIGGERINGS",
        "PDU-TRIGGERINGS",
    ] {
        assert!(
            channel
                .children()
                .any(|n| n.has_tag_name(tag) && n.children().any(|c| c.is_element())),
            "{tag}"
        );
    }
    workspace
        .apply_dbc_delta_update_text(
            "/Extract/ChassisCan",
            &ctrl_input,
            Some("BodyEcu"),
            &restored.revision,
        )
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    workspace.integration_plan().unwrap();
    workspace.undo().unwrap();
    workspace.undo().unwrap();

    // 4. Duplicate CAN-CLUSTER short-names across two AR-PACKAGEs: short name must error as ambiguous,
    //    while canonical cluster_path disambiguates cleanly.
    let mut dup_extract = fs::read_to_string(&extract_path).unwrap();
    let alt_pkg = r#"    <AR-PACKAGE>
      <SHORT-NAME>AltExtract</SHORT-NAME>
      <ELEMENTS>
        <CAN-CLUSTER>
          <SHORT-NAME>ChassisCan</SHORT-NAME>
          <CAN-CLUSTER-VARIANTS>
            <CAN-CLUSTER-CONDITIONAL>
              <BAUDRATE>500000</BAUDRATE>
              <PHYSICAL-CHANNELS>
                <CAN-PHYSICAL-CHANNEL>
                  <SHORT-NAME>Channel</SHORT-NAME>
                </CAN-PHYSICAL-CHANNEL>
              </PHYSICAL-CHANNELS>
            </CAN-CLUSTER-CONDITIONAL>
          </CAN-CLUSTER-VARIANTS>
        </CAN-CLUSTER>
      </ELEMENTS>
    </AR-PACKAGE>
"#;
    let close_pkgs = dup_extract.rfind("</AR-PACKAGES>").unwrap();
    dup_extract.insert_str(close_pkgs, alt_pkg);
    fs::write(&extract_path, dup_extract).unwrap();

    let dup_ws = Workspace::open_project_manifest(
        &scratch.0.join("CtrlPathAndCycle"),
        &scratch.0.join("cache"),
    )
    .unwrap();
    let listed = dup_ws.list_dbc_channels().unwrap();
    assert!(
        listed
            .iter()
            .any(|c| c.cluster_path == "/Extract/ChassisCan")
    );
    assert!(
        listed
            .iter()
            .any(|c| c.cluster_path == "/AltExtract/ChassisCan")
    );

    assert!(
        dup_ws
            .preview_dbc_delta_update_text("ChassisCan", &ctrl_input, Some("BodyEcu"))
            .is_err(),
        "ambiguous short channel name must be rejected"
    );
    let disambiguated = dup_ws
        .preview_dbc_delta_update_text("/Extract/ChassisCan", &ctrl_input, Some("BodyEcu"))
        .unwrap();
    assert_eq!(disambiguated.cluster_path, "/Extract/ChassisCan");
    assert!(disambiguated.can_apply);
}

#[test]
fn float32_signals_round_trip_through_import_validate_codegen_export_reparse_and_delta_merge() {
    let scratch = Scratch::new();
    let float_dbc = r#"VERSION ""

NS_ :
    SIG_VALTYPE_
    BA_DEF_
    BA_
    BA_DEF_DEF_

BS_:

BU_: BodyEcu SensorNode

BO_ 256 FloatTelemetry: 8 SensorNode
 SG_ PressureBar : 0|32@1- (1,0) [-100|500] "bar" BodyEcu
 SG_ MotorTorque : 39|32@0- (1,0) [-1000|1000] "Nm" BodyEcu

BO_ 512 FloatCommand: 8 BodyEcu
 SG_ TargetTemp : 0|32@1- (1,0) [-40|150] "C" SensorNode
 SG_ ModeCode : 32|16@1+ (1,0) [0|65535] "" SensorNode

BA_DEF_ "BusType" STRING ;
BA_DEF_ "Baudrate" INT 0 10000000;
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_DEF_ SG_ "GenSigStartValue" FLOAT -3.4028235e+38 3.4028235e+38;
BA_DEF_ SG_ "GenSigTimeoutTime" INT 0 65535;
BA_DEF_DEF_ "BusType" "CAN";
BA_DEF_DEF_ "Baudrate" 500000;
BA_DEF_DEF_ "GenMsgCycleTime" 0;
BA_DEF_DEF_ "GenSigStartValue" 0;
BA_DEF_DEF_ "GenSigTimeoutTime" 0;
BA_ "BusType" "CAN";
BA_ "Baudrate" 500000;
BA_ "GenMsgCycleTime" BO_ 512 10;
BA_ "GenSigStartValue" SG_ 256 PressureBar 1.5;
BA_ "GenSigStartValue" SG_ 256 MotorTorque -3.25;
BA_ "GenSigStartValue" SG_ 512 TargetTemp 22.75;
BA_ "GenSigTimeoutTime" SG_ 256 PressureBar 50;
BA_ "GenSigTimeoutTime" SG_ 256 MotorTorque 50;
SIG_VALTYPE_ 256 PressureBar : 1;
SIG_VALTYPE_ 256 MotorTorque : 1;
SIG_VALTYPE_ 512 TargetTemp : 1;
"#;

    let dbc_path = scratch.0.join("float_bus.dbc");
    fs::write(&dbc_path, float_dbc).unwrap();

    let request = DbcProjectCreationRequest {
        directory: scratch.0.join("FloatProj").to_string_lossy().into_owned(),
        name: "FloatApp".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "SensorCan".into(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
        encoding: None,
    };
    let preview = Workspace::preview_dbc_project_creation(&request).unwrap();
    assert!(preview.inspection.can_import);
    assert!(preview.inspection.conflicts.is_empty());
    assert!(
        preview
            .inspection
            .unsupported_items
            .iter()
            .all(|f| f.code != DbcFindingCode::FloatSignal),
        "32-bit IEEEfloat32Bit must not be flagged as unsupported: {:?}",
        preview.inspection.unsupported_items
    );

    let mut workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();
    let validated = workspace.validate().unwrap();
    assert!(
        validated.issues.is_empty(),
        "FLOAT32 project validation issues: {:?}",
        validated.issues
    );

    let app_preview = workspace.preview_application_initialization().unwrap();
    workspace
        .initialize_application_previewed(&app_preview)
        .unwrap();
    let plan = workspace.saved_integration_plan().unwrap();
    let float_signals: Vec<_> = plan
        .description()
        .signals
        .iter()
        .filter(|s| s.native_type == "float32")
        .collect();
    assert_eq!(float_signals.len(), 3);
    assert!(
        float_signals
            .iter()
            .any(|s| f32::from_bits(s.initial_value as u32) == 1.5f32)
    );
    assert!(
        float_signals
            .iter()
            .any(|s| f32::from_bits(s.initial_value as u32) == -3.25f32)
    );
    assert!(
        float_signals
            .iter()
            .any(|s| f32::from_bits(s.initial_value as u32) == 22.75f32)
    );

    let handoff_dir = scratch.0.join("float_handoff");
    let prepared =
        prepare_ecu_project_for_workspace(&workspace, &plan, tooling::native_target(), false)
            .unwrap();
    prepared.generate(&handoff_dir).unwrap();
    assert!(handoff_dir.join("CMakeLists.txt").exists());

    // Export DBC and verify SIG_VALTYPE_ : 1 + float-safe GenSigStartValue round-trip losslessly.
    let bundle = workspace.export_dbc().unwrap();
    assert_eq!(bundle.channels.len(), 1);
    let exported = &bundle.channels[0].contents;
    assert!(exported.contains("SIG_VALTYPE_ 256 PressureBar : 1;"));
    assert!(exported.contains("SIG_VALTYPE_ 256 MotorTorque : 1;"));
    assert!(exported.contains("SIG_VALTYPE_ 512 TargetTemp : 1;"));
    assert!(!exported.contains("SIG_VALTYPE_ 512 ModeCode"));
    assert!(exported.contains("BA_ \"GenSigStartValue\" SG_ 256 PressureBar 1.5;"));
    assert!(exported.contains("BA_ \"GenSigStartValue\" SG_ 256 MotorTorque -3.25;"));
    assert!(exported.contains("BA_ \"GenSigStartValue\" SG_ 512 TargetTemp 22.75;"));

    let reparsed_raw = can_dbc::Dbc::try_from(exported.as_str()).unwrap();
    assert_eq!(
        reparsed_raw
            .extended_value_type_for_signal(can_dbc::MessageId::Standard(256), "PressureBar"),
        Some(&can_dbc::SignalExtendedValueType::IEEEfloat32Bit)
    );
    assert_eq!(
        reparsed_raw
            .extended_value_type_for_signal(can_dbc::MessageId::Standard(512), "TargetTemp"),
        Some(&can_dbc::SignalExtendedValueType::IEEEfloat32Bit)
    );

    // Zero false diff when running delta update with the exported DBC.
    let roundtrip_input = DbcTextInput {
        channel_name: "SensorCan".into(),
        file_name: "roundtrip.dbc".into(),
        bytes: exported.as_bytes().to_vec(),
    };
    let noop = workspace
        .preview_dbc_delta_update_text("SensorCan", &roundtrip_input, Some("BodyEcu"))
        .unwrap();
    assert!(
        !noop.has_changes,
        "re-exported FLOAT32 DBC must have zero semantic diff: {:?}",
        noop.messages
    );

    // Delta update changing a FLOAT32 initial value and converting an integer signal to FLOAT32.
    let updated_dbc = exported
        .replace(
            "BA_ \"GenSigStartValue\" SG_ 256 PressureBar 1.5;",
            "BA_ \"GenSigStartValue\" SG_ 256 PressureBar -4.125;",
        )
        .replace(
            " SG_ ModeCode : 32|16@1+ (1,0) [0|65535] \"\" SensorNode",
            " SG_ ModeCode : 32|32@1- (1,0) [-100|100] \"\" SensorNode",
        )
        + "SIG_VALTYPE_ 512 ModeCode : 1;\n";
    let updated_input = DbcTextInput {
        channel_name: "SensorCan".into(),
        file_name: "updated.dbc".into(),
        bytes: updated_dbc.as_bytes().to_vec(),
    };
    let delta = workspace
        .preview_dbc_delta_update_text("SensorCan", &updated_input, Some("BodyEcu"))
        .unwrap();
    assert!(delta.has_changes);
    assert!(delta.can_apply, "conflicts: {:?}", delta.conflicts);
    workspace
        .apply_dbc_delta_update_text(
            "SensorCan",
            &updated_input,
            Some("BodyEcu"),
            &delta.revision,
        )
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    assert!(workspace.integration_plan().is_ok());

    let exported_after = workspace.export_dbc().unwrap();
    let after_text = &exported_after.channels[0].contents;
    assert!(after_text.contains("BA_ \"GenSigStartValue\" SG_ 256 PressureBar -4.125;"));
    assert!(after_text.contains("SIG_VALTYPE_ 512 ModeCode : 1;"));
}

#[test]
fn signal_groups_round_trip_through_import_validate_codegen_export_reparse_and_delta_merge() {
    let scratch = Scratch::new();
    let grouped_dbc = r#"VERSION ""

NS_ :
    SIG_GROUP_
    SIG_VALTYPE_
    BA_DEF_
    BA_
    BA_DEF_DEF_

BS_:

BU_: BodyEcu SensorNode

BO_ 320 SensorBundle: 8 SensorNode
 SG_ StatusFlag : 0|8@1+ (1,0) [0|255] "" BodyEcu
 SG_ AxleSpeed : 8|16@1+ (1,0) [0|65535] "rpm" BodyEcu
 SG_ AxleTemp : 31|32@0- (1,0) [-50|200] "C" BodyEcu

BO_ 321 ActuatorBundle: 8 BodyEcu
 SG_ CmdAngle : 0|32@1- (1,0) [-180|180] "deg" SensorNode
 SG_ CmdEnable : 32|8@1+ (1,0) [0|1] "" SensorNode

BA_DEF_ "BusType" STRING ;
BA_DEF_ "Baudrate" INT 0 10000000;
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_DEF_ SG_ "GenSigStartValue" FLOAT -3.4028235e+38 3.4028235e+38;
BA_DEF_ SG_ "GenSigTimeoutTime" INT 0 65535;
BA_DEF_DEF_ "BusType" "CAN";
BA_DEF_DEF_ "Baudrate" 500000;
BA_DEF_DEF_ "GenMsgCycleTime" 0;
BA_DEF_DEF_ "GenSigStartValue" 0;
BA_DEF_DEF_ "GenSigTimeoutTime" 0;
BA_ "BusType" "CAN";
BA_ "Baudrate" 500000;
BA_ "GenMsgCycleTime" BO_ 321 10;
BA_ "GenSigStartValue" SG_ 320 AxleTemp 18.5;
BA_ "GenSigStartValue" SG_ 321 CmdAngle -12.25;
BA_ "GenSigTimeoutTime" SG_ 320 StatusFlag 40;
BA_ "GenSigTimeoutTime" SG_ 320 AxleSpeed 40;
BA_ "GenSigTimeoutTime" SG_ 320 AxleTemp 40;
SIG_GROUP_ 320 AxleGroup 1 : AxleSpeed AxleTemp;
SIG_GROUP_ 321 CmdGroup 1 : CmdAngle CmdEnable;
SIG_VALTYPE_ 320 AxleTemp : 1;
SIG_VALTYPE_ 321 CmdAngle : 1;
"#;

    let dbc_path = scratch.0.join("grouped.dbc");
    fs::write(&dbc_path, grouped_dbc).unwrap();

    let request = DbcProjectCreationRequest {
        directory: scratch.0.join("GroupProj").to_string_lossy().into_owned(),
        name: "GroupApp".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "ChassisCan".into(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
        encoding: None,
    };
    let preview = Workspace::preview_dbc_project_creation(&request).unwrap();
    assert!(preview.inspection.can_import);
    assert!(preview.inspection.conflicts.is_empty());

    let mut workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();
    let validated = workspace.validate().unwrap();
    assert!(
        validated.issues.is_empty(),
        "SIG_GROUP_ project validation issues: {:?}",
        validated.issues
    );

    let ecuc_xml = fs::read_to_string(scratch.0.join("GroupProj/ecuc.arxml")).unwrap();
    assert!(ecuc_xml.contains("/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup"));
    assert!(ecuc_xml.contains("/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal"));
    assert!(ecuc_xml.contains("/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalGroupRef"));
    assert!(
        ecuc_xml.contains("/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup")
    );

    let app_preview = workspace.preview_application_initialization().unwrap();
    workspace
        .initialize_application_previewed(&app_preview)
        .unwrap();
    let plan = workspace.saved_integration_plan().unwrap();
    assert_eq!(plan.description().signals.len(), 5);

    let handoff_dir = scratch.0.join("group_handoff");
    let prepared =
        prepare_ecu_project_for_workspace(&workspace, &plan, tooling::native_target(), false)
            .unwrap();
    prepared.generate(&handoff_dir).unwrap();
    assert!(handoff_dir.join("CMakeLists.txt").exists());

    // Export DBC and verify both SIG_GROUP_ declarations, SIG_VALTYPE_, and float init values survive.
    let bundle = workspace.export_dbc().unwrap();
    let exported = &bundle.channels[0].contents;
    assert!(exported.contains("SIG_GROUP_ 320 AxleGroup 1 : AxleSpeed AxleTemp;"));
    assert!(exported.contains("SIG_GROUP_ 321 CmdGroup 1 : CmdAngle CmdEnable;"));
    assert!(exported.contains("SIG_VALTYPE_ 320 AxleTemp : 1;"));
    assert!(exported.contains("SIG_VALTYPE_ 321 CmdAngle : 1;"));
    assert!(exported.contains("BA_ \"GenSigStartValue\" SG_ 320 AxleTemp 18.5;"));
    assert!(exported.contains("BA_ \"GenSigStartValue\" SG_ 321 CmdAngle -12.25;"));

    let reparsed_raw = can_dbc::Dbc::try_from(exported.as_str()).unwrap();
    assert_eq!(reparsed_raw.signal_groups.len(), 2);

    // Zero false diff when running delta update with the exported DBC.
    let roundtrip_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "grouped_roundtrip.dbc".into(),
        bytes: exported.as_bytes().to_vec(),
    };
    let noop = workspace
        .preview_dbc_delta_update_text("ChassisCan", &roundtrip_input, Some("BodyEcu"))
        .unwrap();
    assert!(
        !noop.has_changes,
        "re-exported SIG_GROUP_ DBC must have zero false diff: {:?}",
        noop.messages
    );

    // In-place update of grouped signal initial value + timeout across multiple group members.
    let in_place_dbc = exported
        .replace(
            "BA_ \"GenSigStartValue\" SG_ 320 AxleTemp 18.5;",
            "BA_ \"GenSigStartValue\" SG_ 320 AxleTemp 24.5;",
        )
        .replace(
            "BA_ \"GenSigTimeoutTime\" SG_ 320 StatusFlag 40;",
            "BA_ \"GenSigTimeoutTime\" SG_ 320 StatusFlag 80;",
        )
        .replace(
            "BA_ \"GenSigTimeoutTime\" SG_ 320 AxleSpeed 40;",
            "BA_ \"GenSigTimeoutTime\" SG_ 320 AxleSpeed 0;",
        )
        .replace(
            "BA_ \"GenSigTimeoutTime\" SG_ 320 AxleTemp 40;",
            "BA_ \"GenSigTimeoutTime\" SG_ 320 AxleTemp 80;",
        );
    let in_place_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "in_place.dbc".into(),
        bytes: in_place_dbc.as_bytes().to_vec(),
    };
    let in_place_delta = workspace
        .preview_dbc_delta_update_text("ChassisCan", &in_place_input, Some("BodyEcu"))
        .unwrap();
    assert!(in_place_delta.has_changes);
    assert!(
        in_place_delta.can_apply,
        "in-place grouped signal update conflicts: {:?}",
        in_place_delta.conflicts
    );
    workspace
        .apply_dbc_delta_update_text(
            "ChassisCan",
            &in_place_input,
            Some("BodyEcu"),
            &in_place_delta.revision,
        )
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    assert!(workspace.integration_plan().is_ok());

    assert!(
        workspace.export_dbc().unwrap().channels[0]
            .contents
            .contains("SG_ 320 AxleTemp 80;")
    );

    let saved = workspace.preview_save().unwrap();
    let application = saved
        .files
        .iter()
        .find(|f| f.path.ends_with("application.arxml"))
        .unwrap()
        .after
        .as_ref()
        .unwrap();
    assert_eq!(
        application
            .matches("<ALIVE-TIMEOUT>0.08</ALIVE-TIMEOUT>")
            .count(),
        2
    );

    let extract = saved
        .files
        .iter()
        .find(|f| f.path.ends_with("extract.arxml"))
        .unwrap()
        .after
        .as_deref()
        .unwrap();
    let doc = roxmltree::Document::parse(extract).unwrap();
    for name in ["AxleSpeedSignalPort", "AxleTempSignalPort"] {
        let port = doc
            .descendants()
            .find(|n| {
                n.has_tag_name("I-SIGNAL-PORT")
                    && n.children()
                        .any(|c| c.has_tag_name("SHORT-NAME") && c.text() == Some(name))
            })
            .unwrap();
        assert_eq!(
            port.children()
                .find(|n| n.has_tag_name("TIMEOUT"))
                .unwrap()
                .text(),
            Some("0.08"),
            "{name}"
        );
    }
    // Structural SIG_GROUP_ change via diff-merge: include StatusFlag into AxleGroup.
    let regrouped_dbc = in_place_dbc.replace(
        "SIG_GROUP_ 320 AxleGroup 1 : AxleSpeed AxleTemp;",
        "SIG_GROUP_ 320 AxleGroup 1 : StatusFlag AxleSpeed AxleTemp;",
    );
    let regrouped_input = DbcTextInput {
        channel_name: "ChassisCan".into(),
        file_name: "regrouped.dbc".into(),
        bytes: regrouped_dbc.as_bytes().to_vec(),
    };
    let regroup_delta = workspace
        .preview_dbc_delta_update_text("ChassisCan", &regrouped_input, Some("BodyEcu"))
        .unwrap();
    assert!(regroup_delta.has_changes);
    assert!(
        regroup_delta.can_apply,
        "regrouped delta conflicts: {:?}, impacts: {:?}",
        regroup_delta.conflicts, regroup_delta.reference_impacts
    );
    workspace
        .apply_dbc_delta_update_text(
            "ChassisCan",
            &regrouped_input,
            Some("BodyEcu"),
            &regroup_delta.revision,
        )
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    assert!(workspace.integration_plan().is_ok());
    let exported_regrouped = workspace.export_dbc().unwrap();
    assert!(
        exported_regrouped.channels[0]
            .contents
            .contains("SIG_GROUP_ 320 AxleGroup 1 : StatusFlag AxleSpeed AxleTemp;")
    );
}

#[test]
fn exports_pr921_com_signal_group_with_float32_uint8n_and_rejects_over_64bit_uint8n() {
    let scratch = Scratch::new();
    let sources = super::support::com_phase_two::grouped_receiver_sources(false);
    let root = scratch.0.join("pr921_grouped");
    fs::create_dir_all(&root).unwrap();
    for src in &sources {
        let p = root.join(src.logical_path());
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&p, src.bytes()).unwrap();
    }
    let paths: Vec<_> = sources
        .iter()
        .map(|s| root.join(s.logical_path()))
        .collect();
    let workspace = Workspace::open(paths.clone()).unwrap();

    // 1. Export PR #921 ComSignalGroup (BOOLEAN + FLOAT32 BE + 3-byte UINT8_N OPAQUE).
    let bundle = workspace.export_dbc().unwrap();
    assert_eq!(bundle.channels.len(), 1);
    let dbc_text = &bundle.channels[0].contents;
    let parsed = can_dbc::Dbc::try_from(dbc_text.as_str()).unwrap();
    let rx_msg = parsed
        .messages
        .iter()
        .find(|m| m.signals.iter().any(|s| s.name == "SignalBytes"))
        .expect("grouped Rx message must be exported");

    let bytes_sig = rx_msg
        .signals
        .iter()
        .find(|s| s.name == "SignalBytes")
        .unwrap();
    assert_eq!(bytes_sig.start_bit, 40);
    assert_eq!(
        bytes_sig.size, 24,
        "UINT8_N with ComSignalLength=3 must export as 24 bits, not 8 bits"
    );
    assert_eq!(bytes_sig.byte_order, can_dbc::ByteOrder::LittleEndian);
    assert_eq!(bytes_sig.value_type, can_dbc::ValueType::Unsigned);

    let load_sig = rx_msg
        .signals
        .iter()
        .find(|s| s.name == "SignalLoad")
        .unwrap();
    assert_eq!(load_sig.start_bit, 15);
    assert_eq!(load_sig.size, 32);
    assert_eq!(load_sig.byte_order, can_dbc::ByteOrder::BigEndian);
    assert_eq!(
        parsed.extended_value_type_for_signal(rx_msg.id, "SignalLoad"),
        Some(&can_dbc::SignalExtendedValueType::IEEEfloat32Bit)
    );

    assert_eq!(
        parsed.signal_groups.len(),
        1,
        "ComSignalGroup must export as SIG_GROUP_: {dbc_text}"
    );
    let group = &parsed.signal_groups[0];
    assert_eq!(group.message_id, rx_msg.id);
    assert_eq!(
        group.signal_names,
        vec!["SignalFlag", "SignalLoad", "SignalBytes"]
    );

    // 2. UINT8_N within DBC 64-bit limit (8 bytes) with non-zero byte init value exports cleanly.
    let ecuc_path = root.join("ecuc.arxml");
    let extract_path = root.join("extract.arxml");
    let orig_ecuc = fs::read_to_string(&ecuc_path).unwrap();
    let orig_extract = fs::read_to_string(&extract_path).unwrap();

    let ecuc_8b = orig_ecuc.replace(
        "<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalLength</DEFINITION-REF><VALUE>3</VALUE></ECUC-NUMERICAL-PARAM-VALUE>",
        "<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalLength</DEFINITION-REF><VALUE>8</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-STRING-PARAM-DEF\">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalInitValue</DEFINITION-REF><VALUE>1 2 3 0 0 0 0 0</VALUE></ECUC-TEXTUAL-PARAM-VALUE>",
    );
    let extract_8b = orig_extract.replace("<LENGTH>24</LENGTH>", "<LENGTH>64</LENGTH>");
    fs::write(&ecuc_path, &ecuc_8b).unwrap();
    fs::write(&extract_path, &extract_8b).unwrap();
    let ws_8b = Workspace::open(paths.clone()).unwrap();
    let bundle_8b = ws_8b.export_dbc().unwrap();
    let parsed_8b = can_dbc::Dbc::try_from(bundle_8b.channels[0].contents.as_str()).unwrap();
    let bytes_8b = parsed_8b
        .messages
        .iter()
        .flat_map(|m| &m.signals)
        .find(|s| s.name == "SignalBytes")
        .unwrap();
    assert_eq!(bytes_8b.size, 64);
    assert!(
        bundle_8b.channels[0]
            .contents
            .contains("BA_ \"GenSigStartValue\" SG_ ")
    );
    // 1 + (2 << 8) + (3 << 16) = 197121
    assert!(bundle_8b.channels[0].contents.contains(" 197121;"));

    // 3. UINT8_N exceeding 64-bit DBC limit (ComSignalLength=9 -> 72 bits) must return explicit error.
    let ecuc_9b = orig_ecuc.replace(
        "<DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalLength</DEFINITION-REF><VALUE>3</VALUE>",
        "<DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalLength</DEFINITION-REF><VALUE>9</VALUE>",
    );
    let extract_9b = orig_extract.replace("<LENGTH>24</LENGTH>", "<LENGTH>72</LENGTH>");
    fs::write(&ecuc_path, &ecuc_9b).unwrap();
    fs::write(&extract_path, &extract_9b).unwrap();
    let ws_9b = Workspace::open(paths.clone()).unwrap();
    let err = ws_9b
        .export_dbc()
        .expect_err("UINT8_N > 64 bits must not silently truncate on DBC export");
    let err_text = err.to_string();
    assert!(
        err_text.contains("SignalBytes") && err_text.contains("72") && err_text.contains("64"),
        "expected explicit >64-bit diagnostic, got: {err_text}"
    );
}

#[test]
fn chassis_dbc_testbench_scaling_bounds_and_external_c_reload_without_reopen() {
    use autosar_config_core::arxml::diagnostics::{DiagnosticChange, DidRequest};
    use autosar_config_core::arxml::{ExternalReloadMode, ExternalSourceKind};
    use autosar_config_core::integration::testbench::{
        TestbenchCatalog, decode_frame_signals, encode_frame_signals,
    };
    use std::collections::BTreeMap;

    let scratch = Scratch::new();
    let dbc_path = scratch.0.join("chassis.dbc");
    fs::write(&dbc_path, CHASSIS_DBC).unwrap();

    let project_dir = scratch.0.join("ChassisDidProject");
    let request = DbcProjectCreationRequest {
        directory: project_dir.to_string_lossy().into_owned(),
        name: "ChassisEcu".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "ChassisCan".into(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
        encoding: None,
    };
    let preview = Workspace::preview_dbc_project_creation(&request).unwrap();
    let mut workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();

    // Add custom DID 0xF195 (4 bytes) and save + initialize application scaffold.
    workspace
        .apply_diagnostic_change(
            &DiagnosticChange::Did(DidRequest {
                id: "0xF195".into(),
                name: "CustomBuildId".into(),
                length: Some(4),
                writable: Some(false),
                read_sessions: None,
                write_sessions: None,
                write_security: None,
                data_ref: None,
                byte_offset: None,
                use_port: None,
                read_callback: None,
                write_callback: None,
                nvm_block: None,
            }),
            None,
        )
        .unwrap();
    workspace.save().unwrap();
    let mut workspace = workspace.with_app_scaffold().unwrap();

    // 1. Verify TestbenchCatalog exposes full-range bounds and DBC scaling metadata.
    let plan = workspace.saved_integration_plan().unwrap();
    let catalog = TestbenchCatalog::from_plan(plan.description());
    let rx_frame = catalog
        .frames
        .iter()
        .find(|f| f.can_id == 0x100 && f.signals.iter().any(|s| s.name.contains("YawRate")))
        .expect("VehicleSpeed Rx frame must exist in TestbenchCatalog");

    let yaw = rx_frame
        .signals
        .iter()
        .find(|s| s.name.contains("YawRate"))
        .unwrap();
    assert!(yaw.signed);
    assert_eq!(yaw.bit_length, 16);
    assert_eq!(yaw.min_value, -32768);
    assert_eq!(yaw.max_value, 32767);
    assert_eq!(yaw.unit.as_deref(), Some("deg/s"));

    let speed = rx_frame
        .signals
        .iter()
        .find(|s| s.name.contains("SpeedKph"))
        .unwrap();
    assert!(!speed.signed);
    assert_eq!(speed.bit_length, 16);
    assert_eq!(speed.min_value, 0);
    assert_eq!(speed.max_value, 65535);
    assert_eq!(speed.scale_factor, Some(0.1));
    assert_eq!(speed.scale_offset, Some(0.0));
    assert_eq!(speed.unit.as_deref(), Some("km/h"));

    // Verify full-range encode/decode roundtrip (min, zero, midpoint, max).
    for (yaw_raw, speed_raw) in [(-32768i64, 0i64), (0, 500), (0, 32768), (32767, 65535)] {
        let bytes = encode_frame_signals(
            rx_frame,
            &BTreeMap::from([(yaw.id.clone(), yaw_raw), (speed.id.clone(), speed_raw)]),
        )
        .unwrap();
        let decoded = decode_frame_signals(rx_frame, &bytes, 10);
        let decoded_yaw = decoded.iter().find(|d| d.signal_id == yaw.id).unwrap();
        let decoded_speed = decoded.iter().find(|d| d.signal_id == speed.id).unwrap();
        assert_eq!(decoded_yaw.raw_value, yaw_raw);
        assert_eq!(decoded_speed.raw_value, speed_raw);
    }

    // 2. Externally edit application C source on disk and verify structured detection + reload.
    let manifest = workspace.project_manifest().unwrap().clone();
    let app_rel = manifest.application_inputs[0].path.clone();
    let app_abs = project_dir.join(&app_rel);
    let original_c = fs::read_to_string(&app_abs).unwrap();
    let updated_c = format!("{original_c}\n/* custom DID 0xF195 payload 41 42 43 44 */\n");
    fs::write(&app_abs, &updated_c).unwrap();

    // Backend MUST reject stale plan with structured SOURCE_CHANGED pointing at app_rel.
    let rejected = workspace.saved_integration_plan().err().unwrap();
    assert_eq!(rejected[0].code, "SOURCE_CHANGED");
    assert_eq!(rejected[0].file.as_deref(), Some(app_rel.as_str()));

    let check = workspace.inspect_external_changes().unwrap();
    assert!(check.has_changes);
    assert!(!check.has_unsaved_edits);
    assert_eq!(check.changed_files.len(), 1);
    assert_eq!(check.changed_files[0].path, app_rel);
    assert_eq!(check.changed_files[0].kind, ExternalSourceKind::Application);

    // Reload directly without closing/reopening the project; verify new baseline & generation snapshot.
    let reloaded = workspace
        .reload_external_sources(ExternalReloadMode::ReloadAll)
        .unwrap();
    assert_eq!(reloaded.reloaded_files, vec![app_rel.clone()]);
    assert!(!reloaded.kept_unsaved_edits);
    assert!(!workspace.inspect_external_changes().unwrap().has_changes);
    let plan_after = workspace.saved_integration_plan().unwrap();
    let prepared =
        prepare_ecu_project_for_workspace(&workspace, &plan_after, tooling::native_target(), false)
            .unwrap();
    let files = prepared.into_files();
    assert!(
        files.iter().any(|(_, bytes)| String::from_utf8_lossy(bytes)
            .contains("custom DID 0xF195 payload 41 42 43 44")),
        "reloaded external C edit must propagate into prepared ECU project without reopening"
    );
}

#[test]
fn mixed_gbk_dbc_with_latin1_units_and_val_table_roundtrips_through_arxml_and_export() {
    let scratch = Scratch::new();

    // Build a real mixed-encoding GBK DBC:
    // - Latin-1 °C (0xB0 'C') and µs (0xB5 's') unit strings
    // - GBK Chinese CM_ BO_, CM_ SG_, and VAL_ enum descriptions
    // - Stray 0xB0 degree symbol in a Chinese comment (breaks strict GB18030!)
    let mut mixed_bytes = Vec::new();
    mixed_bytes.extend_from_slice(
        b"VERSION \"\"\nNS_ :\nBS_:\nBU_: BodyEcu Inverter\n\n\
BO_ 256 MotorStatus: 8 Inverter\n\
 SG_ StatorTemp : 0|8@1+ (1,-40) [-40|215] \"\xb0C\" BodyEcu\n\
 SG_ DelayUs : 8|8@1+ (1,0) [0|255] \"\xb5s\" BodyEcu\n\
 SG_ WorkMode : 16|4@1+ (1,0) [0|15] \"\" BodyEcu\n\n\
BO_ 257 MotorCmd: 8 BodyEcu\n\
 SG_ TargetTorque : 0|16@1- (0.5,-500) [-500|500] \"Nm\" Inverter\n\n",
    );
    let (gbk_cm_val, _, _) = encoding_rs::GB18030.encode(
        "CM_ BO_ 256 \"电机实时状态，最高 120\";\n\
CM_ SG_ 256 StatorTemp \"定子绕组温度\";\n\
CM_ SG_ 256 WorkMode \"工作模式状态字\";\n\
VAL_ 256 WorkMode 0 \"关闭\" 1 \"开启\" 2 \"故障\" ;\n",
    );
    // Inject stray Latin-1 0xB0 after 120 inside CM_ BO_ 256 to exercise mixed GBK recovery
    let marker = b"120";
    let pos = gbk_cm_val
        .windows(marker.len())
        .position(|w| w == marker)
        .unwrap()
        + marker.len();
    mixed_bytes.extend_from_slice(&gbk_cm_val[..pos]);
    mixed_bytes.push(0xB0);
    mixed_bytes.extend_from_slice(&gbk_cm_val[pos..]);

    let dbc_path = scratch.0.join("motor_mixed_gbk.dbc");
    fs::write(&dbc_path, &mixed_bytes).unwrap();

    // 1. Inspect with Auto encoding: must detect GB18030 and decode Chinese + °C + µs cleanly.
    let report = inspect_dbc_files(
        &[DbcChannelInput {
            channel_name: "MainCan".into(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
        Some("BodyEcu"),
    )
    .unwrap();
    assert!(report.can_import);
    let ch = &report.channels[0];
    assert_eq!(ch.detected_encoding, NetworkTextEncoding::Gb18030);
    let status_msg = ch
        .messages
        .iter()
        .find(|m| m.name == "MotorStatus")
        .unwrap();
    assert_eq!(
        status_msg.comment.as_deref(),
        Some("电机实时状态，最高 120°")
    );
    let temp_sig = status_msg
        .signals
        .iter()
        .find(|s| s.name == "StatorTemp")
        .unwrap();
    assert_eq!(temp_sig.unit, "°C");
    assert_eq!(temp_sig.comment.as_deref(), Some("定子绕组温度"));
    let delay_sig = status_msg
        .signals
        .iter()
        .find(|s| s.name == "DelayUs")
        .unwrap();
    assert_eq!(delay_sig.unit, "µs");
    let mode_sig = status_msg
        .signals
        .iter()
        .find(|s| s.name == "WorkMode")
        .unwrap();
    assert_eq!(mode_sig.comment.as_deref(), Some("工作模式状态字"));
    assert_eq!(
        mode_sig.value_descriptions,
        vec![
            DbcValueDescription {
                value: 0,
                description: "关闭".into(),
            },
            DbcValueDescription {
                value: 1,
                description: "开启".into(),
            },
            DbcValueDescription {
                value: 2,
                description: "故障".into(),
            },
        ]
    );

    // 2. Create project -> ARXML persists CM_ BO_, CM_ SG_, and VAL_ inside DbcSource ADMIN-DATA.
    let proj_dir = scratch.0.join("MotorMixedProj");
    let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: proj_dir.to_string_lossy().into_owned(),
        name: "MotorMixedEcu".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "MainCan".into(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
        encoding: None,
    })
    .unwrap();
    let mut workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());

    let extract_xml = fs::read_to_string(proj_dir.join("extract.arxml")).unwrap();
    assert!(extract_xml.contains("<SD GID=\"comment\">电机实时状态，最高 120°</SD>"));
    assert!(extract_xml.contains("<SD GID=\"comment\">定子绕组温度</SD>"));
    assert!(extract_xml.contains("<SD GID=\"unit\">°C</SD>"));
    assert!(extract_xml.contains("<SD GID=\"unit\">µs</SD>"));
    assert!(extract_xml.contains("<SD GID=\"valueTable\">"));
    assert!(extract_xml.contains("关闭") && extract_xml.contains("故障"));

    // 3. Export DBC -> round-trips CM_ BO_, CM_ SG_, and VAL_ cleanly.
    let exported = workspace.export_dbc().unwrap();
    let exported_dbc = &exported.channels[0].contents;
    assert!(exported_dbc.contains("CM_ BO_ 256 \"电机实时状态，最高 120°\";"));
    assert!(exported_dbc.contains("CM_ SG_ 256 StatorTemp \"定子绕组温度\";"));
    assert!(exported_dbc.contains("VAL_ 256 WorkMode 0 \"关闭\" 1 \"开启\" 2 \"故障\" ;"));

    // 4. Delta update with modified Chinese comment & VAL_ table (UTF-16LE without BOM!).
    let v2_text = "VERSION \"\"\nNS_ :\nBS_:\nBU_: BodyEcu Inverter\n\n\
BO_ 256 MotorStatus: 8 Inverter\n\
 SG_ StatorTemp : 0|8@1+ (1,-40) [-40|215] \"°C\" BodyEcu\n\
 SG_ DelayUs : 8|8@1+ (1,0) [0|255] \"µs\" BodyEcu\n\
 SG_ WorkMode : 16|4@1+ (1,0) [0|15] \"\" BodyEcu\n\n\
BO_ 257 MotorCmd: 8 BodyEcu\n\
 SG_ TargetTorque : 0|16@1- (0.5,-500) [-500|500] \"Nm\" Inverter\n\n\
CM_ BO_ 256 \"电机实时状态（新版）\";\n\
CM_ SG_ 256 StatorTemp \"定子绕组温度\";\n\
CM_ SG_ 256 WorkMode \"工作模式状态字\";\n\
VAL_ 256 WorkMode 0 \"关闭\" 1 \"待机\" 2 \"驱动\" 3 \"故障\" ;\n";
    let mut utf16le_bytes = Vec::new();
    for unit in v2_text.encode_utf16() {
        utf16le_bytes.extend_from_slice(&unit.to_le_bytes());
    }
    let v2_path = scratch.0.join("motor_v2_utf16le.dbc");
    fs::write(&v2_path, &utf16le_bytes).unwrap();

    let delta_req = DbcDeltaRequest {
        target_channel: "MainCan".into(),
        dbc_path: v2_path.to_string_lossy().into_owned(),
        ecu_node: Some("BodyEcu".into()),
        encoding: None,
    };
    let delta_preview = workspace.preview_dbc_delta_update(&delta_req).unwrap();
    assert_eq!(
        delta_preview.detected_encoding,
        NetworkTextEncoding::Utf16Le
    );
    assert!(delta_preview.has_changes);
    assert!(delta_preview.can_apply);
    let msg_delta = delta_preview
        .messages
        .iter()
        .find(|m| m.name == "MotorStatus")
        .unwrap();
    assert!(
        msg_delta
            .fields
            .iter()
            .any(|f| f.field == "comment" && f.after == "电机实时状态（新版）")
    );
    let sig_delta = msg_delta
        .signals
        .iter()
        .find(|s| s.name == "WorkMode")
        .unwrap();
    assert!(
        sig_delta
            .fields
            .iter()
            .any(|f| f.field == "valueTable" && f.after.contains("3=故障"))
    );

    workspace
        .apply_dbc_delta_update(&delta_req, &delta_preview.revision)
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    let exported_v2 = workspace.export_dbc().unwrap();
    assert!(
        exported_v2.channels[0]
            .contents
            .contains("CM_ BO_ 256 \"电机实时状态（新版）\";")
    );
    assert!(
        exported_v2.channels[0]
            .contents
            .contains("VAL_ 256 WorkMode 0 \"关闭\" 1 \"待机\" 2 \"驱动\" 3 \"故障\" ;")
    );
}

#[test]
fn explicit_encoding_override_works_for_shift_jis_big5_and_channel_add() {
    let scratch = Scratch::new();

    let sjis_src = "VERSION \"\"\nNS_ :\nBS_:\nBU_: BodyEcu Sensor\n\n\
BO_ 256 MotorJP: 8 Sensor\n\
 SG_ Speed : 0|16@1+ (1,0) [0|65535] \"rpm\" BodyEcu\n\n\
CM_ BO_ 256 \"モータ状態監視\";\n\
VAL_ 256 Speed 0 \"停止\" 1 \"運転\" ;\n";
    let (sjis_bytes, _, _) = encoding_rs::SHIFT_JIS.encode(sjis_src);
    let sjis_path = scratch.0.join("motor_sjis.dbc");
    fs::write(&sjis_path, &sjis_bytes).unwrap();

    let sjis_report = inspect_dbc_files_with_encoding(
        &[DbcChannelInput {
            channel_name: "JpCan".into(),
            path: sjis_path.to_string_lossy().into_owned(),
        }],
        Some("BodyEcu"),
        NetworkTextEncoding::ShiftJis,
    )
    .unwrap();
    assert_eq!(
        sjis_report.channels[0].detected_encoding,
        NetworkTextEncoding::ShiftJis
    );
    assert_eq!(
        sjis_report.channels[0].messages[0].comment.as_deref(),
        Some("モータ状態監視")
    );

    let big5_src = "VERSION \"\"\nNS_ :\nBS_:\nBU_: BodyEcu Sensor\n\n\
BO_ 288 MotorTW: 8 Sensor\n\
 SG_ ModeTw : 0|8@1+ (1,0) [0|255] \"\" BodyEcu\n\n\
CM_ BO_ 288 \"馬達轉速監控\";\n\
VAL_ 288 ModeTw 0 \"關閉\" 1 \"運轉\" ;\n";
    let (big5_bytes, _, _) = encoding_rs::BIG5.encode(big5_src);
    let big5_report = inspect_dbc_texts_with_encoding(
        &[DbcTextInput {
            channel_name: "TwCan".into(),
            file_name: "tw.dbc".into(),
            bytes: big5_bytes.to_vec(),
        }],
        Some("BodyEcu"),
        NetworkTextEncoding::Big5,
    )
    .unwrap();
    assert_eq!(
        big5_report.channels[0].detected_encoding,
        NetworkTextEncoding::Big5
    );
    assert_eq!(
        big5_report.channels[0].messages[0].comment.as_deref(),
        Some("馬達轉速監控")
    );
    assert_eq!(
        big5_report.channels[0].messages[0].signals[0].value_descriptions[1].description,
        "運轉"
    );

    // Channel addition with explicit Big5 override binds encoding into revision and ARXML.
    let base_proj = scratch.0.join("BaseProj");
    let base_preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: base_proj.to_string_lossy().into_owned(),
        name: "BaseEcu".into(),
        ecu_node: "BodyEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "MainCan".into(),
            path: sjis_path.to_string_lossy().into_owned(),
        }],
        encoding: Some(NetworkTextEncoding::ShiftJis),
    })
    .unwrap();
    let mut ws = Workspace::create_dbc_project_previewed(&base_preview).unwrap();

    let big5_path = scratch.0.join("motor_big5.dbc");
    fs::write(&big5_path, &big5_bytes).unwrap();
    let add_req_auto = DbcChannelAdditionRequest {
        dbc_path: big5_path.to_string_lossy().into_owned(),
        channel_name: "AuxCan".into(),
        ecu_node: Some("BodyEcu".into()),
        fd_enabled: None,
        nominal_bitrate: None,
        data_bitrate: None,
        encoding: None,
    };
    let add_req_big5 = DbcChannelAdditionRequest {
        encoding: Some(NetworkTextEncoding::Big5),
        ..add_req_auto.clone()
    };
    let prev_auto = ws.preview_dbc_channel_addition(&add_req_auto).unwrap();
    let prev_big5 = ws.preview_dbc_channel_addition(&add_req_big5).unwrap();
    assert_ne!(prev_auto.revision, prev_big5.revision);
    assert_eq!(prev_big5.detected_encoding, NetworkTextEncoding::Big5);
    assert_eq!(
        prev_big5.messages[0].comment.as_deref(),
        Some("馬達轉速監控")
    );
    ws.apply_dbc_channel_addition(&add_req_big5, &prev_big5.revision)
        .unwrap();
    assert!(ws.validate().unwrap().issues.is_empty());
}

#[test]
fn dbc_auto_detect_parses_ascii_only_bomless_utf16_le_and_be() {
    let ascii_dbc = "VERSION \"\"\nNS_ :\nBS_:\nBU_: BodyEcu Sensor\n\n\
BO_ 256 MotorAscii: 8 Sensor\n\
 SG_ Speed : 0|16@1+ (0.1,0) [0|6553.5] \"rpm\" BodyEcu\n\n\
CM_ BO_ 256 \"Motor status ASCII\";\n\
CM_ SG_ 256 Speed \"Motor speed\";\n";
    assert!(ascii_dbc.is_ascii());

    let le_bytes: Vec<u8> = ascii_dbc
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    let le_report = inspect_dbc_texts_with_encoding(
        &[DbcTextInput {
            channel_name: "CanLe".into(),
            file_name: "motor_le.dbc".into(),
            bytes: le_bytes,
        }],
        Some("BodyEcu"),
        NetworkTextEncoding::Auto,
    )
    .expect("ASCII-only BOM-less UTF-16 LE DBC must parse cleanly");
    assert_eq!(
        le_report.channels[0].detected_encoding,
        NetworkTextEncoding::Utf16Le
    );
    assert_eq!(le_report.channels[0].messages.len(), 1);
    assert_eq!(le_report.channels[0].messages[0].name, "MotorAscii");
    assert_eq!(
        le_report.channels[0].messages[0].comment.as_deref(),
        Some("Motor status ASCII")
    );
    assert_eq!(le_report.channels[0].messages[0].signals[0].name, "Speed");

    let be_bytes: Vec<u8> = ascii_dbc
        .encode_utf16()
        .flat_map(u16::to_be_bytes)
        .collect();
    let be_report = inspect_dbc_texts_with_encoding(
        &[DbcTextInput {
            channel_name: "CanBe".into(),
            file_name: "motor_be.dbc".into(),
            bytes: be_bytes,
        }],
        Some("BodyEcu"),
        NetworkTextEncoding::Auto,
    )
    .expect("ASCII-only BOM-less UTF-16 BE DBC must parse cleanly");
    assert_eq!(
        be_report.channels[0].detected_encoding,
        NetworkTextEncoding::Utf16Be
    );
    assert_eq!(be_report.channels[0].messages.len(), 1);
    assert_eq!(be_report.channels[0].messages[0].name, "MotorAscii");
    assert_eq!(
        be_report.channels[0].messages[0].comment.as_deref(),
        Some("Motor status ASCII")
    );
    assert_eq!(be_report.channels[0].messages[0].signals[0].name, "Speed");
}

#[test]
fn dbc_delta_restores_all_trigger_groups_on_an_empty_secondary_channel() {
    let scratch = Scratch::new();
    let mut ws = create_two_channel_dbc_workspace(&scratch, "RestoreSecondary");
    for (dbc, cleared) in [
        (
            r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Gateway SensorNode

BO_ 777 UnrelatedMsg: 8 SensorNode
 SG_ OtherSig : 0|8@1+ (1,0) [0|255] "" Gateway
"#,
            true,
        ),
        (POWERTRAIN_FD_DBC, false),
    ] {
        let input = DbcTextInput {
            channel_name: "PowertrainFd".into(),
            file_name: "powertrain.dbc".into(),
            bytes: dbc.as_bytes().to_vec(),
        };
        let path = "/Extract/PowertrainFd";
        let preview = ws
            .preview_dbc_delta_update_text(path, &input, Some("BodyEcu"))
            .unwrap();
        assert!(preview.can_apply, "{:?}", preview.conflicts);
        let xml = preview
            .files
            .iter()
            .find(|f| f.path.ends_with("extract.arxml"))
            .unwrap()
            .after
            .as_deref()
            .unwrap();
        let doc = roxmltree::Document::parse(xml).unwrap();
        let channel = doc
            .descendants()
            .find(|n| {
                n.has_tag_name("CAN-PHYSICAL-CHANNEL")
                    && n.ancestors()
                        .any(|a| a.children().any(|c| c.text() == Some("PowertrainFd")))
            })
            .unwrap();
        let tags = channel
            .children()
            .map(|c| c.tag_name().name())
            .filter(|t| t.ends_with("-TRIGGERINGS"))
            .collect::<Vec<_>>();
        if cleared {
            assert!(tags.is_empty());
        } else {
            assert_eq!(
                tags,
                [
                    "FRAME-TRIGGERINGS",
                    "I-SIGNAL-TRIGGERINGS",
                    "PDU-TRIGGERINGS"
                ]
            );
        }
        ws.apply_dbc_delta_update_text(path, &input, Some("BodyEcu"), &preview.revision)
            .unwrap();
        assert!(ws.validate().unwrap().issues.is_empty());
        // An idle secondary controller has no mapped PDU until the restore.
        if !cleared {
            ws.integration_plan().unwrap();
        }
    }
}

#[test]
fn controller_fallback_follows_canif_instead_of_document_order() {
    let dir = Scratch::new();
    let mut files = Vec::new();
    for source in crate::support::os_variants::counter_variant(false, 1) {
        let path = dir.0.join(source.logical_path());
        let mut xml = std::str::from_utf8(source.bytes())
            .unwrap()
            .replace("<BAUDRATE>500000</BAUDRATE>", "");
        if path.ends_with("ecuc.arxml") {
            let doc = roxmltree::Document::parse(&xml).unwrap();
            let controller = doc
                .descendants()
                .find(|n| {
                    n.has_tag_name("DEFINITION-REF")
                        && n.text().unwrap().ends_with("/CanConfigSet/CanController")
                })
                .unwrap()
                .parent()
                .unwrap();
            let range = controller.range();
            let name = controller
                .children()
                .find(|n| n.has_tag_name("SHORT-NAME"))
                .unwrap()
                .text()
                .unwrap();
            let other = xml[range.clone()].replacen(
                &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
                "<SHORT-NAME>Unused</SHORT-NAME>",
                1,
            );
            let actual = xml[range.clone()].replace("<VALUE>500</VALUE>", "<VALUE>250</VALUE>");
            xml.replace_range(range, &format!("{other}{actual}"));
            // This fixture normally has a single controller and omits the triggering link.
            let start = xml.find("<SHORT-NAME>RxValuePdu</SHORT-NAME>").unwrap();
            let end = start + xml[start..].find("</ECUC-CONTAINER-VALUE>").unwrap();
            xml.insert_str(end, r#"<REFERENCE-VALUES><ECUC-REFERENCE-VALUE>
              <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef</DEFINITION-REF>
              <VALUE-REF DEST="CAN-FRAME-TRIGGERING">/Extract/ReferenceCan/Channel/RxValueTrigger</VALUE-REF>
              </ECUC-REFERENCE-VALUE></REFERENCE-VALUES>"#);
        }
        fs::write(&path, xml).unwrap();
        files.push(path);
    }
    assert_eq!(
        Workspace::open(files)
            .unwrap()
            .export_dbc()
            .unwrap()
            .channels[0]
            .nominal_bitrate,
        250_000
    );
}

#[test]
fn tx_only_sources_without_cross_node_receivers_keep_their_transmit_direction() {
    for receivers in ["Sender,Vector__XXX", "Sender", "Vector__XXX"] {
        let source = format!(
            "VERSION \"\"\nBS_:\nBU_: Sender Vector__XXX\nBO_ 321 Status: 8 Sender\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" {receivers}\n"
        );
        let inputs = [DbcTextInput {
            channel_name: "Bus".into(),
            file_name: "bus.dbc".into(),
            bytes: source.into_bytes(),
        }];
        let (_, report) =
            autosar_config_core::dbc::generate_dbc_project_files("Sender", "Sender", &inputs)
                .unwrap();
        assert!(report.can_import);
        assert_eq!((report.rx_signals, report.tx_signals), (0, 1));
        assert_eq!(
            (report.imported_signal_count, report.skipped_signal_count),
            (1, 0)
        );
        assert_eq!(report.channels[0].messages[0].direction, DbcDirection::Tx);
    }
}

#[test]
fn inspection_signal_counts_include_unsupported_and_ecu_filtered_signals() {
    let inputs = [DbcTextInput {
        channel_name: "Bus".into(), file_name: "bus.dbc".into(),
        bytes: b"VERSION \"\"\nBS_:\nBU_: Sender Receiver Other\nBO_ 321 Status: 16 Sender\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" Receiver\n SG_ Wide : 8|64@1+ (1,0) [0|100] \"\" Receiver\n SG_ Mux M : 72|8@1+ (1,0) [0|255] \"\" Receiver\n SG_ Branch m1 : 80|8@1+ (1,0) [0|255] \"\" Receiver\nBO_ 322 OtherStatus: 8 Sender\n SG_ OtherValue : 0|8@1+ (1,0) [0|255] \"\" Other\n".to_vec(),
    }];
    for (ecu, retained, skipped) in [(None, 2, 3), (Some("Receiver"), 1, 4)] {
        let report = inspect_dbc_texts(&inputs, ecu).unwrap();
        assert_eq!(report.total_signals, 5);
        assert_eq!(report.imported_signal_count, retained);
        assert_eq!(report.skipped_signal_count, skipped);
        let mut wire = serde_json::to_value(&report).unwrap();
        assert_eq!(wire["importedSignalCount"], retained);
        assert_eq!(wire["skippedSignalCount"], skipped);
        assert_eq!(
            serde_json::from_value::<autosar_config_core::dbc::DbcInspectionReport>(wire.clone())
                .unwrap(),
            report
        );
        wire.as_object_mut().unwrap().remove("importedSignalCount");
        wire.as_object_mut().unwrap().remove("skippedSignalCount");
        let legacy: autosar_config_core::dbc::DbcInspectionReport =
            serde_json::from_value(wire).unwrap();
        assert_eq!(
            (legacy.imported_signal_count, legacy.skipped_signal_count),
            (0, 0)
        );
    }
}

#[test]
fn additional_transmitters_are_not_mistaken_for_cross_node_receivers() {
    let inputs = [DbcTextInput { channel_name: "Bus".into(), file_name: "bus.dbc".into(), bytes: b"VERSION \"\"\nBS_:\nBU_: Sender Extra\nBO_ 321 Status: 8 Sender\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" Extra\nBO_TX_BU_ 321 : Sender,Extra;\n".to_vec() }];
    for node in ["Sender", "Extra"] {
        let report = inspect_dbc_texts(&inputs, Some(node)).unwrap();
        assert!(report.can_import, "{:?}", report.conflicts);
        assert_eq!((report.rx_signals, report.tx_signals), (0, 1));
    }
}

#[test]
fn skipped_count_includes_signals_in_omitted_independent_messages() {
    let inputs = [DbcTextInput { channel_name: "Bus".into(), file_name: "bus.dbc".into(), bytes: b"VERSION \"\"\nBS_:\nBU_: Sender Receiver\nBO_ 321 Status: 8 Sender\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" Receiver\nBO_ 322 VECTOR__INDEPENDENT_SIG_MSG: 8 Vector__XXX\n SG_ Independent : 0|8@1+ (1,0) [0|255] \"\" Vector__XXX\n".to_vec() }];
    for ecu in [None, Some("Receiver")] {
        let report = inspect_dbc_texts(&inputs, ecu).unwrap();
        assert_eq!(report.total_signals, 2);
        assert_eq!(
            (report.imported_signal_count, report.skipped_signal_count),
            (1, 1)
        );
    }
}

fn line_diff_summary(before: &str, after: &str) -> (Vec<String>, Vec<String>) {
    let old_lines: Vec<&str> = before.lines().collect();
    let new_lines: Vec<&str> = after.lines().collect();
    let prefix = old_lines
        .iter()
        .zip(&new_lines)
        .take_while(|(a, b)| a == b)
        .count();
    let suffix = old_lines[prefix..]
        .iter()
        .rev()
        .zip(new_lines[prefix..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let old_mid = &old_lines[prefix..old_lines.len() - suffix];
    let new_mid = &new_lines[prefix..new_lines.len() - suffix];
    let mut removed = Vec::new();
    let mut added = Vec::new();
    if old_mid.len() == new_mid.len() {
        for (o, n) in old_mid.iter().zip(new_mid) {
            if o != n {
                removed.push((*o).to_owned());
                added.push((*n).to_owned());
            }
        }
    } else {
        removed.extend(old_mid.iter().map(|line| (*line).to_owned()));
        added.extend(new_mid.iter().map(|line| (*line).to_owned()));
    }
    (removed, added)
}

#[test]
fn save_preview_reflects_real_disk_vs_memory_diff_for_can_id_and_first_timeout_edits() {
    use autosar_config_core::project_model::{
        ChangeSet, ConfigurationChange, FieldRef, TypedValue, ValueKind, ValueState,
    };

    let scratch = Scratch::new();
    let dbc_path = scratch.0.join("ev_powertrain.dbc");
    let dbc_content = r#"VERSION ""

NS_ :
    CM_
    BA_DEF_
    BA_
    BA_DEF_DEF_

BS_:

BU_: VcuEcu DcdcNode

BO_ 260 DcdcStatus: 8 DcdcNode
 SG_ DCDC_OperatingMode : 0|8@1+ (1,0) [0|15] "" VcuEcu
 SG_ DCDC_OutputVoltage : 8|16@1+ (0.1,0) [0|600] "V" VcuEcu

BO_ 288 VcuCommand: 8 VcuEcu
 SG_ VCU_EnableRequest : 0|8@1+ (1,0) [0|1] "" DcdcNode

BA_DEF_ "BusType" STRING ;
BA_DEF_ "Baudrate" INT 0 10000000;
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;
BA_DEF_ SG_ "GenSigTimeoutTime" INT 0 65535;
BA_DEF_DEF_ "BusType" "CAN";
BA_DEF_DEF_ "Baudrate" 500000;
BA_DEF_DEF_ "GenMsgCycleTime" 0;
BA_DEF_DEF_ "GenSigTimeoutTime" 0;
BA_ "BusType" "CAN";
BA_ "Baudrate" 500000;
BA_ "GenMsgCycleTime" BO_ 288 20;
BA_ "GenSigTimeoutTime" SG_ 260 DCDC_OperatingMode 500;
BA_ "GenSigTimeoutTime" SG_ 260 DCDC_OutputVoltage 500;
"#;
    fs::write(&dbc_path, dbc_content).unwrap();
    let original_dbc_bytes = fs::read(&dbc_path).unwrap();

    let project_dir = scratch.0.join("EvVcuProject");
    let creation = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: project_dir.to_string_lossy().into_owned(),
        name: "EvVcuProject".into(),
        ecu_node: "VcuEcu".into(),
        channels: vec![DbcChannelInput {
            channel_name: "PowertrainCan".into(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
        encoding: None,
    })
    .unwrap();
    Workspace::create_dbc_project_previewed(&creation).unwrap();

    let cache_dir = scratch.0.join("def-cache");
    fs::create_dir_all(&cache_dir).unwrap();
    let mut workspace = Workspace::open_project_manifest(&project_dir, &cache_dir).unwrap();

    let initial_disk_bytes: std::collections::BTreeMap<String, String> = workspace
        .view()
        .files
        .iter()
        .map(|f| (f.path.clone(), fs::read_to_string(&f.path).unwrap()))
        .collect();

    // Case 1: Edit CAN frame ID 0x104 (260) -> 0x124 (292) and apply in memory.
    let fp1 = workspace.input_fingerprint().unwrap();
    let proj1 = workspace.project_projection(&fp1).unwrap();
    let can_id_field = proj1
        .fields
        .iter()
        .find(|f| {
            f.definition.definition_id.ends_with("/CanIfRxPduCanId")
                && matches!(
                    &f.current,
                    ValueState::Explicit { value } if value.lexeme == "260"
                )
        })
        .expect("expected CanIfRxPduCanId=260 field");
    let can_id_change = ChangeSet {
        workspace_epoch: proj1.workspace_epoch.clone(),
        input_fingerprint: proj1.input_fingerprint.clone(),
        definition_fingerprint: proj1.definition_fingerprint.clone(),
        changes: vec![ConfigurationChange::SetValue {
            change_id: "chg-can-id".into(),
            field: FieldRef::Existing {
                field_id: can_id_field.field_id.clone(),
            },
            expected: can_id_field.current.clone(),
            value: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "292".into(),
                },
            },
        }],
    };
    let can_id_prepared = workspace.prepare_change(&can_id_change).unwrap();
    workspace
        .apply_change(&can_id_change, &can_id_prepared.change_revision)
        .unwrap();

    for preview in [
        workspace.preview_save().unwrap(),
        workspace.preview_integration_save().unwrap(),
    ] {
        let changed: Vec<_> = preview.files.iter().filter(|f| f.changed).collect();
        assert!(
            changed.iter().any(|f| f.path.ends_with("ecuc.arxml")),
            "ecuc.arxml must be listed as changed"
        );
        assert!(
            changed.iter().any(|f| f.path.ends_with("extract.arxml")),
            "extract.arxml must be listed as changed"
        );
        for file in &changed {
            let before = file
                .before
                .as_deref()
                .expect("changed file must carry disk before");
            let after = file
                .after
                .as_deref()
                .expect("changed file must carry pending after");
            assert_eq!(
                before, initial_disk_bytes[&file.path],
                "before must match exact disk bytes for {}",
                file.path
            );
            assert_ne!(
                before, after,
                "changed file must not have identical before/after"
            );
            let (removed, added) = line_diff_summary(before, after);
            assert!(
                !removed.is_empty() && !added.is_empty(),
                "changed file {} must have non-zero removed/added lines",
                file.path
            );
            assert!(
                removed.iter().any(|line| line.contains("260"))
                    && added.iter().any(|line| line.contains("292")),
                "diff for {} must show 260 -> 292, got removed={removed:?} added={added:?}",
                file.path
            );
        }
        let app_file = preview
            .files
            .iter()
            .find(|f| f.path.ends_with("application.arxml"))
            .expect("application.arxml must exist in preview");
        assert!(
            !app_file.changed,
            "unchanged application.arxml must not be marked changed"
        );
        assert!(app_file.before.is_none() && app_file.after.is_none());
    }

    // Cancelling save preview writes zero bytes to disk.
    for (path, expected) in &initial_disk_bytes {
        assert_eq!(&fs::read_to_string(path).unwrap(), expected);
    }

    // Case 2: Also edit DCDC_OperatingMode ComFirstTimeout 0 -> 0.75 and apply in memory.
    let fp2 = workspace.input_fingerprint().unwrap();
    let proj2 = workspace.project_projection(&fp2).unwrap();
    let dcdc_obj = proj2
        .objects
        .iter()
        .find(|o| {
            o.short_name == "DCDC_OperatingMode"
                && o.definition_id
                    .as_deref()
                    .is_some_and(|d| d.ends_with("/ComSignal"))
        })
        .expect("expected DCDC_OperatingMode ComSignal object");
    let first_timeout_field = proj2
        .fields
        .iter()
        .find(|f| {
            f.object_id == dcdc_obj.object_id
                && f.definition.definition_id.ends_with("/ComFirstTimeout")
        })
        .expect("expected DCDC_OperatingMode ComFirstTimeout field");
    let timeout_change = ChangeSet {
        workspace_epoch: proj2.workspace_epoch.clone(),
        input_fingerprint: proj2.input_fingerprint.clone(),
        definition_fingerprint: proj2.definition_fingerprint.clone(),
        changes: vec![ConfigurationChange::SetValue {
            change_id: "chg-first-timeout".into(),
            field: FieldRef::Existing {
                field_id: first_timeout_field.field_id.clone(),
            },
            expected: first_timeout_field.current.clone(),
            value: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Float,
                    lexeme: "0.75".into(),
                },
            },
        }],
    };
    let timeout_prepared = workspace.prepare_change(&timeout_change).unwrap();
    workspace
        .apply_change(&timeout_change, &timeout_prepared.change_revision)
        .unwrap();

    let combined_save_preview = workspace.preview_save().unwrap();
    let combined_preview = workspace.preview_integration_save().unwrap();
    for preview in [&combined_save_preview, &combined_preview] {
        let changed_combined: Vec<_> = preview.files.iter().filter(|f| f.changed).collect();
        let mut saw_ecuc = false;
        let mut saw_extract = false;
        for file in &changed_combined {
            let before = file
                .before
                .as_deref()
                .expect("changed file must carry disk before");
            let after = file
                .after
                .as_deref()
                .expect("changed file must carry pending after");
            assert_eq!(before, initial_disk_bytes[&file.path]);
            assert_ne!(before, after);
            let (removed, added) = line_diff_summary(before, after);
            assert!(!removed.is_empty() && !added.is_empty());
            if file.path.ends_with("ecuc.arxml") {
                saw_ecuc = true;
                assert!(
                    removed.iter().any(|l| l.contains("260"))
                        && added.iter().any(|l| l.contains("292")),
                    "ecuc.arxml diff must include CAN ID 260 -> 292"
                );
                assert!(
                    removed.iter().any(|l| l.contains("<VALUE>0</VALUE>"))
                        && added.iter().any(|l| l.contains("<VALUE>0.75</VALUE>")),
                    "ecuc.arxml diff must include ComFirstTimeout 0 -> 0.75"
                );
            } else if file.path.ends_with("extract.arxml") {
                saw_extract = true;
                assert!(
                    removed.iter().any(|l| l.contains("260"))
                        && added.iter().any(|l| l.contains("292")),
                    "extract.arxml diff must include IDENTIFIER 260 -> 292"
                );
            }
        }
        assert!(
            saw_ecuc,
            "combined preview must include changed ecuc.arxml with both CAN ID and ComFirstTimeout edits"
        );
        assert!(
            saw_extract,
            "combined preview must include changed extract.arxml with CAN ID edit"
        );
        let app_file = preview
            .files
            .iter()
            .find(|f| f.path.ends_with("application.arxml"))
            .expect("application.arxml must exist in combined preview");
        assert!(!app_file.changed);
        assert!(app_file.before.is_none() && app_file.after.is_none());
    }

    // Confirm save writes exact previewed contents to disk and preserves the source DBC file.
    workspace
        .save_previewed(&combined_preview.revision)
        .unwrap();
    for file in &combined_preview.files {
        let on_disk = fs::read_to_string(&file.path).unwrap();
        if file.changed {
            assert_eq!(on_disk, file.after.as_deref().unwrap());
        } else if let Some(initial) = initial_disk_bytes.get(&file.path) {
            assert_eq!(&on_disk, initial);
        }
    }
    assert_eq!(
        fs::read(&dbc_path).unwrap(),
        original_dbc_bytes,
        "original imported DBC file must remain untouched"
    );

    // Reopen from disk and confirm persistence.
    let reopened = Workspace::open_project_manifest(&project_dir, &cache_dir).unwrap();
    assert!(!reopened.view().dirty);
    let reopened_fp = reopened.input_fingerprint().unwrap();
    let reopened_proj = reopened.project_projection(&reopened_fp).unwrap();
    assert!(reopened_proj.fields.iter().any(|f| {
        f.definition.definition_id.ends_with("/CanIfRxPduCanId")
            && matches!(&f.current, ValueState::Explicit { value } if value.lexeme == "292")
    }));
    assert!(reopened_proj.fields.iter().any(|f| {
        f.definition.definition_id.ends_with("/ComFirstTimeout")
            && matches!(&f.current, ValueState::Explicit { value } if value.lexeme == "0.75")
    }));
}
