use super::codec::{
    decode_frame_signals, encode_frame_request_signals, encode_frame_signals,
    encode_frame_typed_signals, initial_decoded_signal_value, is_valid_wire_length,
    parse_hex_bytes, signal_value_bounds,
};
use super::protocol::{
    HostBatchLine, HostBatchNmStateRecord, HostBatchOutRecord, HostBatchProtocolVersion,
    HostBatchReceipt, HostBatchReject, describe_can_rejection, parse_host_batch_line,
};
use super::uds::{
    encode_uds_isotp_frames, explain_nrc, parse_uds_response, parse_uds_response_with_context,
};
use super::{
    TestbenchCatalog, TestbenchChannel, TestbenchChannelMode, TestbenchDemEvent, TestbenchDemInfo,
    TestbenchDiagnosticInfo, TestbenchDirection, TestbenchFrame, TestbenchFreezeFrameDid,
    TestbenchSignal, TestbenchSignalKind, TestbenchSignalValue, UdsResponseStatus,
    VirtualEcuCanRequest,
};
use std::collections::BTreeMap;

fn sample_frame(
    big_endian: bool,
    signed: bool,
    start_bit: u16,
    bit_length: u16,
    dlc: u8,
) -> TestbenchFrame {
    let (min_value, max_value) = signal_value_bounds(bit_length, signed);
    TestbenchFrame {
        id: "/CanIf/RxPdu".into(),
        name: "RxFrame".into(),
        frame_path: "/Frames/RxFrame".into(),
        can_if_pdu: "/CanIf/RxPdu".into(),
        channel_id: 0,
        channel_name: "CAN0".into(),
        direction: TestbenchDirection::Rx,
        can_id: 0x320,
        extended: false,
        fd: dlc > 8,
        accepts_fd: dlc > 8,
        dlc,
        pdu_length: dlc,
        frame_offset: 0,
        unused_byte: 0x00,
        period_ms: Some(10),
        timeout_ms: None,
        first_timeout_ms: None,
        gateway_target_channel: None,
        gateway_target_can_id: None,
        signals: vec![TestbenchSignal {
            id: "/Com/SigA".into(),
            name: "SigA".into(),
            com_signal_path: "/Com/SigA".into(),
            frame_path: "/Frames/RxFrame".into(),
            start_bit,
            bit_length,
            big_endian,
            signed,
            native_type: if signed {
                "sint16".into()
            } else {
                "uint32".into()
            },
            signal_kind: TestbenchSignalKind::Integer,
            signal_group: None,
            initial_value: 0,
            initial_float: None,
            initial_bytes_hex: None,
            min_value,
            max_value,
            scale_factor: None,
            scale_offset: None,
            unit: None,
        }],
    }
}

#[test]
fn intel_and_motorola_signal_roundtrip_matches_com_c() {
    // Intel 32-bit unsigned at startBit 0: 0x12345678 -> 78 56 34 12
    let intel = sample_frame(false, false, 0, 32, 4);
    let bytes =
        encode_frame_signals(&intel, &BTreeMap::from([("/Com/SigA".into(), 0x1234_5678)])).unwrap();
    assert_eq!(bytes, vec![0x78, 0x56, 0x34, 0x12]);
    let decoded = decode_frame_signals(&intel, &bytes, 10);
    assert_eq!(decoded[0].raw_value, 0x1234_5678);

    // Motorola 16-bit signed at startBit 7 (MSB at byte 0 bit 7, spans byte 0 and byte 1): -1000 = 0xFC18
    let motorola = sample_frame(true, true, 7, 16, 8);
    let bytes_m =
        encode_frame_signals(&motorola, &BTreeMap::from([("SigA".into(), -1000)])).unwrap();
    assert_eq!(&bytes_m[..2], &[0xFC, 0x18]);
    let decoded_m = decode_frame_signals(&motorola, &bytes_m, 20);
    assert_eq!(decoded_m[0].raw_value, -1000);

    // Out-of-range check
    assert!(encode_frame_signals(&motorola, &BTreeMap::from([("SigA".into(), 40_000)])).is_err());
}

#[test]
fn can_fd_64_byte_frame_offset_and_unused_byte() {
    let mut frame = sample_frame(false, false, 8, 16, 64);
    frame.frame_offset = 16;
    frame.pdu_length = 8;
    frame.unused_byte = 0xAA;
    let bytes = encode_frame_signals(&frame, &BTreeMap::from([("SigA".into(), 0xBEEF)])).unwrap();
    assert_eq!(bytes.len(), 64);
    assert_eq!(bytes[16], 0xAA);
    assert_eq!(bytes[17], 0xEF);
    assert_eq!(bytes[18], 0xBE);
    assert_eq!(bytes[19], 0xAA);
    let decoded = decode_frame_signals(&frame, &bytes, 30);
    assert_eq!(decoded[0].raw_value, 0xBEEF);
}

#[test]
fn isotp_and_uds_positive_and_negative_parsing() {
    let diag = TestbenchDiagnosticInfo {
        channel_id: 0,
        channel_name: "CAN0".into(),
        request_can_id: 0x700,
        request_extended: false,
        request_fd: false,
        response_can_id: 0x708,
        response_extended: false,
        response_fd: false,
        rx_max_dl: 8,
        tx_dl: 8,
        padding_byte: 0x55,
        p2_ms: 50,
        p2_star_ms: 5000,
        s3_ms: 5000,
        n_cr_ms: 1000,
        buffer_bytes: 64,
        dids: Vec::new(),
        security_levels: Vec::new(),
        routines: Vec::new(),
        dem: None,
        persistence_enabled: false,
        supported_services: vec![0x10, 0x3E, 0x22],
        planned_services: Vec::new(),
        communication_control: Default::default(),
        ecu_reset: Default::default(),
        programming_session: Default::default(),
    };
    let sf = encode_uds_isotp_frames(&[0x22, 0x12, 0x34], &diag).unwrap();
    assert_eq!(
        sf,
        vec![vec![0x03, 0x22, 0x12, 0x34, 0x55, 0x55, 0x55, 0x55]]
    );

    // Multi-frame > 7 bytes on Classical CAN
    let mf = encode_uds_isotp_frames(
        &[0x22, 0x12, 0x34, 0xF1, 0x86, 0x12, 0x34, 0xF1, 0x86],
        &diag,
    )
    .unwrap();
    assert_eq!(mf.len(), 2);
    assert_eq!(mf[0][0], 0x10);
    assert_eq!(mf[0][1], 9);
    assert_eq!(mf[1][0], 0x21);

    // Positive 0x62 DID read
    let pos = parse_uds_response(
        &[0x22, 0x12, 0x34],
        Some(&[0x62, 0x12, 0x34, 0x12, 0x34, 0x56, 0x78]),
        1,
    );
    assert_eq!(pos.status, UdsResponseStatus::Positive);
    assert_eq!(pos.did, Some(0x1234));
    assert_eq!(pos.did_decoded_u32, Some(0x1234_5678));

    // Positive 0x50 Extended session
    let ses = parse_uds_response(
        &[0x10, 0x03],
        Some(&[0x50, 0x03, 0x00, 0x32, 0x01, 0xF4]),
        1,
    );
    assert_eq!(ses.status, UdsResponseStatus::Positive);
    assert_eq!(ses.session_id, Some(0x03));
    assert_eq!(ses.p2_ms, Some(50));
    assert_eq!(ses.p2_star_ms, Some(5000));

    // Negative 0x7F 0x2E 0x11
    let neg = parse_uds_response(&[0x2E, 0x12, 0x34, 0x00], Some(&[0x7F, 0x2E, 0x11]), 1);
    assert_eq!(neg.status, UdsResponseStatus::Negative);
    assert_eq!(neg.nrc_code, Some(0x11));
    assert_eq!(neg.nrc_name.as_deref(), Some("serviceNotSupported"));
    let zh_11 = neg.nrc_description_zh.as_deref().unwrap_or("");
    assert!(!zh_11.contains("M2 扩展服务尚未启用"), "{zh_11}");

    // Ensure NRC 0x33 no longer carries stale M2 placeholder text.
    let (_, zh_33, _) = explain_nrc(0x33);
    assert!(!zh_33.contains("M2 规划能力"), "{zh_33}");

    // Dynamic buffer capacity: 64 B rejects 65 B, whereas 128 B accepts 100 B.
    let mut big_diag = diag.clone();
    big_diag.buffer_bytes = 128;
    assert!(encode_uds_isotp_frames(&[0x2E; 65], &diag).is_err());
    assert!(encode_uds_isotp_frames(&[0x2E; 100], &big_diag).is_ok());

    // Decode 0x6E WriteDID, 0x67 Seed/Key, 0x71 Routine, 0x59 01/02 DTC, 0x54 RCRRP, 0xC5 DTC Setting.
    let write_pos = parse_uds_response(&[0x2E, 0xF1, 0x90, 0x41], Some(&[0x6E, 0xF1, 0x90]), 1);
    assert_eq!(write_pos.did, Some(0xF190));
    assert_eq!(write_pos.did_hex.as_deref(), Some("0xF190"));

    let seed_pos = parse_uds_response(
        &[0x27, 0x01],
        Some(&[0x67, 0x01, 0xA3, 0x5F, 0x19, 0xC0]),
        1,
    );
    assert_eq!(seed_pos.security_seed_hex.as_deref(), Some("A3 5F 19 C0"));
    assert_eq!(seed_pos.security_unlocked_level, None);

    let key_pos = parse_uds_response(
        &[0x27, 0x02, 0x5C, 0xA0, 0xE6, 0x3F],
        Some(&[0x67, 0x02]),
        1,
    );
    assert_eq!(key_pos.security_unlocked_level, Some(1));

    let routine_pos = parse_uds_response(
        &[0x31, 0x01, 0xFF, 0x00, 0x01],
        Some(&[0x71, 0x01, 0xFF, 0x00, 0xAA, 0xBB]),
        1,
    );
    assert_eq!(routine_pos.routine_subfunction, Some(0x01));
    assert_eq!(routine_pos.routine_id_hex.as_deref(), Some("0xFF00"));
    assert_eq!(routine_pos.routine_status_hex.as_deref(), Some("AA BB"));

    let dem_info = TestbenchDemInfo {
        status_mask: 0x7F,
        snapshot_supported: true,
        events: vec![TestbenchDemEvent {
            event_id: 1,
            name: "Ev_CanBusTimeout".into(),
            dtc: 0xC10087,
            dtc_hex: "0xC10087".into(),
            immediate: true,
            aging_threshold: Some(2),
            freeze_frame_records: vec![0x01, 0x03],
            freeze_frame_dids: vec![
                TestbenchFreezeFrameDid {
                    did: 0x1234,
                    hex: "0x1234".into(),
                    name: "VehicleSpeed".into(),
                    byte_length: 4,
                },
                TestbenchFreezeFrameDid {
                    did: 0xF101,
                    hex: "0xF101".into(),
                    name: "SupplyVoltage".into(),
                    byte_length: 2,
                },
            ],
        }],
    };
    let dtc_count = parse_uds_response_with_context(
        &[0x19, 0x01, 0xFF],
        Some(&[0x59, 0x01, 0x7F, 0x01, 0x00, 0x02]),
        1,
        120,
        0,
        Some(&dem_info),
    );
    assert_eq!(dtc_count.dtc_subfunction, Some(0x01));
    assert_eq!(dtc_count.dtc_status_availability_mask, Some(0x7F));
    assert_eq!(dtc_count.dtc_count, Some(2));

    let dtc_list = parse_uds_response_with_context(
        &[0x19, 0x02, 0xFF],
        Some(&[
            0x59, 0x02, 0x7F, 0xC1, 0x00, 0x87, 0x09, 0xD0, 0x01, 0x12, 0x6C,
        ]),
        2,
        150,
        0,
        Some(&dem_info),
    );
    assert_eq!(dtc_list.dtc_records.len(), 2);
    assert_eq!(dtc_list.dtc_records[0].dtc_hex, "0xC10087");
    assert_eq!(dtc_list.dtc_records[0].status_byte, 0x09);
    assert_eq!(
        dtc_list.dtc_records[0].event_name.as_deref(),
        Some("Ev_CanBusTimeout")
    );
    assert_eq!(dtc_list.dtc_records[1].dtc_hex, "0xD00112");
    assert_eq!(dtc_list.dtc_records[1].status_byte, 0x6C);
    assert_eq!(dtc_list.dtc_records[1].event_name, None);

    let clear_pos = parse_uds_response_with_context(
        &[0x14, 0xFF, 0xFF, 0xFF],
        Some(&[0x54]),
        1,
        200,
        1,
        Some(&dem_info),
    );
    assert_eq!(clear_pos.status, UdsResponseStatus::Positive);
    assert_eq!(clear_pos.rcrrp_count, 1);

    let dtc_off = parse_uds_response(&[0x85, 0x02], Some(&[0xC5, 0x02]), 1);
    assert_eq!(dtc_off.dtc_setting_on, Some(false));
    let dtc_on = parse_uds_response(&[0x85, 0x01], Some(&[0xC5, 0x01]), 1);
    assert_eq!(dtc_on.dtc_setting_on, Some(true));

    // Decode 0x68 CommunicationControl positive + SPRMIB + NRC
    let cc_pos = parse_uds_response(&[0x28, 0x03, 0x23], Some(&[0x68, 0x03]), 1);
    assert_eq!(cc_pos.status, UdsResponseStatus::Positive);
    assert_eq!(cc_pos.comm_control_type, Some(0x03));
    assert_eq!(cc_pos.comm_control_comm_type, Some(0x03));
    assert_eq!(cc_pos.comm_control_subnet, Some(0x02));

    let cc_recv = parse_uds_response(&[0x28, 0x00, 0xF1], Some(&[0x68, 0x00]), 1);
    assert_eq!(cc_recv.comm_control_type, Some(0x00));
    assert_eq!(cc_recv.comm_control_comm_type, Some(0x01));
    assert_eq!(cc_recv.comm_control_subnet, Some(0x0F));

    let cc_sprmib = parse_uds_response(&[0x28, 0x83, 0x03], None, 0);
    assert_eq!(cc_sprmib.status, UdsResponseStatus::Suppressed);
    assert_eq!(cc_sprmib.comm_control_type, Some(0x03));
    assert_eq!(cc_sprmib.comm_control_comm_type, Some(0x03));
    assert_eq!(cc_sprmib.comm_control_subnet, Some(0x00));

    // Decode 0x51 ECUReset (with and without powerDownTime + SPRMIB)
    let reset_hard = parse_uds_response(&[0x11, 0x01], Some(&[0x51, 0x01]), 1);
    assert_eq!(reset_hard.status, UdsResponseStatus::Positive);
    assert_eq!(reset_hard.ecu_reset_type, Some(0x01));
    assert_eq!(reset_hard.power_down_time, None);

    let reset_pdt = parse_uds_response(&[0x11, 0x04], Some(&[0x51, 0x04, 0x1E]), 1);
    assert_eq!(reset_pdt.ecu_reset_type, Some(0x04));
    assert_eq!(reset_pdt.power_down_time, Some(0x1E));

    let reset_sprmib = parse_uds_response(&[0x11, 0x83], None, 0);
    assert_eq!(reset_sprmib.status, UdsResponseStatus::Suppressed);
    assert_eq!(reset_sprmib.ecu_reset_type, Some(0x03));

    // Decode 0x50 02 ProgrammingSession + Bootloader handoff readiness
    assert_eq!(ses.bootloader_handoff_ready, None);
    let prog = parse_uds_response(
        &[0x10, 0x02],
        Some(&[0x50, 0x02, 0x00, 0x32, 0x01, 0xF4]),
        1,
    );
    assert_eq!(prog.status, UdsResponseStatus::Positive);
    assert_eq!(prog.session_id, Some(0x02));
    assert_eq!(prog.p2_ms, Some(50));
    assert_eq!(prog.p2_star_ms, Some(5000));
    assert_eq!(prog.bootloader_handoff_ready, Some(true));

    let prog_sprmib = parse_uds_response(&[0x10, 0x82], None, 0);
    assert_eq!(prog_sprmib.status, UdsResponseStatus::Suppressed);
    assert_eq!(prog_sprmib.session_id, Some(0x02));
    assert_eq!(prog_sprmib.bootloader_handoff_ready, Some(true));

    // Negative responses for 0x28 / 0x11 / 0x10 preserve readable NRC details
    for (req, nrc, expected_name) in [
        (
            &[0x28u8, 0x03, 0x03][..],
            0x7Eu8,
            "subFunctionNotSupportedInActiveSession",
        ),
        (&[0x28u8, 0x01, 0x01][..], 0x33u8, "securityAccessDenied"),
        (&[0x28u8, 0x03, 0x53][..], 0x31u8, "requestOutOfRange"),
        (&[0x11u8, 0x01][..], 0x22u8, "conditionsNotCorrect"),
        (&[0x10u8, 0x02][..], 0x12u8, "subFunctionNotSupported"),
    ] {
        let neg_resp = parse_uds_response(req, Some(&[0x7F, req[0], nrc]), 1);
        assert_eq!(neg_resp.status, UdsResponseStatus::Negative);
        assert_eq!(neg_resp.nrc_code, Some(nrc));
        assert_eq!(neg_resp.nrc_name.as_deref(), Some(expected_name));
        assert_eq!(neg_resp.comm_control_type, None);
        assert_eq!(neg_resp.ecu_reset_type, None);
        assert_eq!(neg_resp.bootloader_handoff_ready, None);
    }
}

#[test]
fn parses_host_batch_v2_lines() {
    let out = parse_host_batch_line(
        "OUT epoch=10 sequence=13 ticket=1 pdu=0 channel=0 format=STANDARD fd=0 id=801 length=4 data=78563412",
    );
    assert_eq!(
        out,
        HostBatchLine::Out(HostBatchOutRecord {
            epoch: 10,
            sequence: 13,
            ticket: 1,
            pdu: 0,
            channel: 0,
            extended: false,
            fd: false,
            id: 801,
            data: vec![0x78, 0x56, 0x34, 0x12],
        })
    );
    let commit = parse_host_batch_line(
        "COMMIT_OK batch=2 epoch=10 sequence=16 input_first=12 inputs=1 status=0 input_status=0 transport_status=0 transport_epoch=0 transport_count=0",
    );
    assert!(matches!(commit, HostBatchLine::Commit(r) if r.ok && r.batch == 2 && r.epoch == 10));
    let rej = parse_host_batch_line("REJECT status=8 epoch=10 sequence=17");
    assert!(matches!(rej, HostBatchLine::Reject(r) if r.status == 8 && r.epoch == 10));

    assert_eq!(
        parse_host_batch_line("READY HostBatchV2"),
        HostBatchLine::Ready(HostBatchProtocolVersion::V2)
    );
    assert_eq!(
        parse_host_batch_line("READY HostBatchV3"),
        HostBatchLine::Ready(HostBatchProtocolVersion::V3)
    );
    assert_eq!(
        parse_host_batch_line("PROTOCOL_OK HostBatchV2"),
        HostBatchLine::ProtocolOk(HostBatchProtocolVersion::V2)
    );
    assert_eq!(
        parse_host_batch_line("PROTOCOL_OK HostBatchV3"),
        HostBatchLine::ProtocolOk(HostBatchProtocolVersion::V3)
    );
    assert_eq!(
        parse_host_batch_line(
            "NM_STATE epoch=42 batch=5 channel=1 controller=0 comm_state=2 comm_mode=2 cansm=3 cannm=5 bor_count=3"
        ),
        HostBatchLine::NmState(HostBatchNmStateRecord {
            epoch: 42,
            batch: 5,
            channel: 1,
            controller: 0,
            comm_state: 2,
            comm_mode: 2,
            cansm: 3,
            cannm: 5,
            bor_count: 3,
        })
    );
}

#[test]
fn parse_hex_bytes_handles_64b_ascending_repeated_compact_and_65b_counterexample() {
    let expected_64: Vec<u8> = (0u8..=0x3F).collect();
    let spaced_64 = expected_64
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(" ");
    let compact_64 = expected_64
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join("");
    let repeated_aa = vec!["AA"; 64].join(" ");

    let parsed_spaced = parse_hex_bytes(&spaced_64).unwrap();
    let parsed_compact = parse_hex_bytes(&compact_64).unwrap();
    let parsed_repeated = parse_hex_bytes(&repeated_aa).unwrap();

    assert_eq!(parsed_spaced.len(), 64);
    assert_eq!(parsed_spaced, expected_64);
    assert_eq!(parsed_compact, parsed_spaced);
    assert_eq!(parsed_repeated, vec![0xAA; 64]);
    assert!(is_valid_wire_length(true, parsed_spaced.len()));

    // Mixed separators including 0x prefixes, commas, colons, semicolons, and NBSP.
    let mixed = "0x00, 0X01:02-03;04\u{00A0}05\t06\n07";
    assert_eq!(
        parse_hex_bytes(mixed).unwrap(),
        vec![0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]
    );

    // Real 65-byte counterexample (00..40) must parse as 65 bytes and fail FD wire length.
    let spaced_65 = format!("{spaced_64} 40");
    let parsed_65 = parse_hex_bytes(&spaced_65).unwrap();
    assert_eq!(parsed_65.len(), 65);
    assert!(!is_valid_wire_length(true, parsed_65.len()));

    // Odd-nibble tokens must never silently merge across whitespace separators.
    assert!(parse_hex_bytes("0 1").is_err());
    assert!(parse_hex_bytes("00 1 02").is_err());
    assert!(parse_hex_bytes("0x").is_err());
    assert!(parse_hex_bytes("GG").is_err());
}

#[test]
fn describe_can_rejection_explains_channel_fd_direction_dlc_and_mode_causes() {
    let mut rx_frame = sample_frame(false, false, 0, 32, 4);
    rx_frame.channel_id = 1;
    rx_frame.channel_name = "CAN1".into();
    rx_frame.can_id = 0x320;
    let mut tx_frame = sample_frame(false, false, 0, 32, 4);
    tx_frame.id = "/CanIf/TxPdu".into();
    tx_frame.name = "EgressTxFrame".into();
    tx_frame.direction = TestbenchDirection::Tx;
    tx_frame.channel_id = 0;
    tx_frame.channel_name = "CAN0".into();
    tx_frame.can_id = 0x321;

    let catalog = TestbenchCatalog {
        profile: "singlecore-ecu-v1".into(),
        protocol_version: "HostBatchV2".into(),
        default_step_ms: 10,
        persistence_enabled: false,
        channels: vec![
            TestbenchChannel {
                controller_id: 0,
                name: "CAN0".into(),
                physical_channel: "/Cluster/CAN0".into(),
                fd_enabled: true,
                nominal_bitrate: 500_000,
                data_bitrate: Some(2_000_000),
                brs: true,
            },
            TestbenchChannel {
                controller_id: 1,
                name: "CAN1".into(),
                physical_channel: "/Cluster/CAN1".into(),
                fd_enabled: false,
                nominal_bitrate: 500_000,
                data_bitrate: None,
                brs: false,
            },
        ],
        frames: vec![rx_frame, tx_frame],
        diagnostic: None,
        network_management: None,
        lin_channels: Vec::new(),
        os_tasks: Vec::new(),
        counter_tick_ms: 1,
    };
    let reject = HostBatchReject {
        status: 8,
        epoch: 10,
        sequence: 3,
    };
    let mut modes = BTreeMap::from([
        (0u8, TestbenchChannelMode::Started),
        (1u8, TestbenchChannelMode::Started),
    ]);

    // 1) CAN FD frame sent on Classical-only CAN1
    let fd_on_classic = VirtualEcuCanRequest {
        channel_id: 1,
        can_id: 0x18FF_50E5,
        extended: true,
        fd: true,
        frame_id: None,
        signal_values: BTreeMap::new(),
        typed_signal_values: BTreeMap::new(),
        raw_payload_hex: None,
        advance_ms: None,
    };
    let msg =
        describe_can_rejection(&catalog, &modes, &fd_on_classic, 64, None, Some(&reject)).unwrap();
    assert!(msg.contains("CAN1"), "{msg}");
    assert!(msg.contains("Classical CAN only"), "{msg}");
    assert!(msg.contains("E_OS_VALUE"), "{msg}");

    // 2) Injecting ECU Tx ID as Rx on CAN0
    let tx_as_rx = VirtualEcuCanRequest {
        channel_id: 0,
        can_id: 0x321,
        extended: false,
        fd: false,
        frame_id: None,
        signal_values: BTreeMap::new(),
        typed_signal_values: BTreeMap::new(),
        raw_payload_hex: None,
        advance_ms: None,
    };
    let msg_tx =
        describe_can_rejection(&catalog, &modes, &tx_as_rx, 4, None, Some(&reject)).unwrap();
    assert!(msg_tx.contains("CAN0"), "{msg_tx}");
    assert!(msg_tx.contains("EgressTxFrame"), "{msg_tx}");
    assert!(msg_tx.contains("ECU Tx"), "{msg_tx}");

    // 3) DLC mismatch against configured Rx frame on CAN1
    let bad_dlc = VirtualEcuCanRequest {
        channel_id: 1,
        can_id: 0x320,
        extended: false,
        fd: false,
        frame_id: None,
        signal_values: BTreeMap::new(),
        typed_signal_values: BTreeMap::new(),
        raw_payload_hex: None,
        advance_ms: None,
    };
    let msg_dlc =
        describe_can_rejection(&catalog, &modes, &bad_dlc, 8, None, Some(&reject)).unwrap();
    assert!(msg_dlc.contains("CAN1"), "{msg_dlc}");
    assert!(msg_dlc.contains("requires 4 B"), "{msg_dlc}");
    assert!(msg_dlc.contains("received 8 B"), "{msg_dlc}");

    // 4) Stopped controller mode
    modes.insert(0, TestbenchChannelMode::Stopped);
    let stopped_receipt = HostBatchReceipt {
        ok: false,
        batch: 2,
        epoch: 20,
        sequence: 5,
        status: 8,
        input_status: 7,
        transport_status: 0,
    };
    let msg_mode =
        describe_can_rejection(&catalog, &modes, &tx_as_rx, 4, Some(&stopped_receipt), None)
            .unwrap();
    assert!(msg_mode.contains("CAN0"), "{msg_mode}");
    assert!(msg_mode.contains("STOPPED"), "{msg_mode}");
    assert!(msg_mode.contains("ECU_ERR_CONTROLLER"), "{msg_mode}");
}

#[cfg(unix)]
#[test]
fn virtual_ecu_session_handles_nv_gating_s3_security_cooldown_and_rcrrp_chaining() {
    use super::{
        TestbenchFreshness, TestbenchSecurityLevel, TestbenchTraceKind, VirtualEcuSession,
        VirtualEcuStartOptions, VirtualEcuUdsRequest,
    };
    use std::os::unix::fs::PermissionsExt;

    let temp = std::env::temp_dir().join(format!("autra-tb-session-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&temp);
    std::fs::create_dir_all(&temp).unwrap();
    let script_path = temp.join("mock_ecu_host_batch.py");
    let nv_dir = temp.join("nv-store");
    std::fs::create_dir_all(&nv_dir).unwrap();

    // Minimal HostBatchV2 mock reproducing:
    // - Exit code 2 if --nv-store is passed when MOCK_REJECT_NV=1 (counterexample #1)
    // - 10 03 -> 50 03 00 32 01 F4
    // - 27 02 wrong key -> 7F 27 35, 3rd wrong -> 7F 27 36, during cooldown 27 01 -> 7F 27 37
    // - 85 02 -> C5 02
    // - 14 FF FF FF -> first commit emits 7F 14 78 (RCRRP), next commit emits 54 (counterexample #13)
    let script = r#"#!/usr/bin/env python3
import os, sys

has_nv = "--nv-store" in sys.argv
marker = os.path.join(os.path.dirname(os.path.abspath(__file__)), "nv_seen")
if has_nv:
    with open(marker, "w", encoding="utf-8") as f:
        f.write(" ".join(sys.argv))
elif os.path.exists(marker):
    os.remove(marker)

epoch = 0
seq = 1
batch = 0
pending_can = []
pending_clear_steps = 0
wrong_keys = 0

print("READY HostBatchV2", flush=True)
for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    if line == "PROTOCOL HostBatchV2":
        print("PROTOCOL_OK HostBatchV2", flush=True)
    elif line.startswith("BEGIN"):
        parts = line.split()
        if len(parts) >= 2:
            epoch = int(parts[1])
        pending_can = []
    elif line.startswith("RX "):
        parts = line.split()
        if len(parts) >= 7:
            pending_can.append(bytes.fromhex(parts[6]))
    elif line == "COMMIT":
        batch += 1
        print(f"LIN_FRAME epoch={epoch} sequence={batch} channel=0 comm=1 id=1 pid=193 cs=0 drc=0 length=1 status=1 wire=1 valid=1 sleep=0 checksum=60 has_slot=1 schedule=1 entry=0 data=02", flush=True)
        out_frames = []
        for frame in pending_can:
            if not frame:
                continue
            pci = frame[0]
            if (pci & 0xF0) == 0x00:
                slen = pci & 0x0F
                req = frame[1:1 + slen]
                if req == bytes([0x10, 0x03]):
                    out_frames.append(bytes([0x06, 0x50, 0x03, 0x00, 0x32, 0x01, 0xF4, 0x55]))
                elif req == bytes([0x85, 0x02]):
                    out_frames.append(bytes([0x02, 0xC5, 0x02, 0x55, 0x55, 0x55, 0x55, 0x55]))
                elif len(req) >= 2 and req[0] == 0x27 and req[1] == 0x02:
                    wrong_keys += 1
                    nrc = 0x36 if wrong_keys >= 3 else 0x35
                    out_frames.append(bytes([0x03, 0x7F, 0x27, nrc, 0x55, 0x55, 0x55, 0x55]))
                elif req == bytes([0x27, 0x01]) and wrong_keys >= 3:
                    out_frames.append(bytes([0x03, 0x7F, 0x27, 0x37, 0x55, 0x55, 0x55, 0x55]))
                elif req == bytes([0x14, 0xFF, 0xFF, 0xFF]):
                    out_frames.append(bytes([0x03, 0x7F, 0x14, 0x78, 0x55, 0x55, 0x55, 0x55]))
                    pending_clear_steps = 1
            elif pci == 0x21:
                out_frames.append(bytes.fromhex("03 6E F1 90 55 55 55 55"))
        if not pending_can and pending_clear_steps > 0:
            pending_clear_steps -= 1
            if pending_clear_steps == 0:
                out_frames.append(bytes([0x01, 0x54, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55]))
        for payload in out_frames:
            seq += 1
            print(
                f"OUT epoch={epoch} sequence={seq} ticket=1 pdu=0 channel=0 format=STANDARD fd=0 id=1800 length={len(payload)} data={payload.hex()}",
                flush=True,
            )
        seq += 1
        print(
            f"COMMIT_OK batch={batch} epoch={epoch} sequence={seq} input_first=1 inputs={len(pending_can)} status=0 input_status=0 transport_status=0 transport_epoch=0 transport_count=0",
            flush=True,
        )
"#;
    std::fs::write(&script_path, script).unwrap();
    let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&script_path, perms).unwrap();

    let make_catalog = |persistence_enabled: bool| TestbenchCatalog {
        profile: "singlecore-ecu-v1".into(),
        protocol_version: "HostBatchV2".into(),
        default_step_ms: 10,
        channels: vec![TestbenchChannel {
            controller_id: 0,
            name: "CAN0".into(),
            physical_channel: "/Cluster/CAN0".into(),
            fd_enabled: false,
            brs: false,
            nominal_bitrate: 500_000,
            data_bitrate: None,
        }],
        frames: Vec::new(),
        diagnostic: Some(TestbenchDiagnosticInfo {
            channel_id: 0,
            channel_name: "CAN0".into(),
            request_can_id: 0x700,
            request_extended: false,
            request_fd: false,
            response_can_id: 0x708,
            response_extended: false,
            response_fd: false,
            rx_max_dl: 8,
            tx_dl: 8,
            padding_byte: 0x55,
            p2_ms: 50,
            p2_star_ms: 5000,
            s3_ms: 5000,
            n_cr_ms: 1000,
            buffer_bytes: 64,
            dids: Vec::new(),
            security_levels: vec![TestbenchSecurityLevel {
                level: 1,
                name: "Level1".into(),
                seed_size: 4,
                key_size: 4,
                max_attempts: Some(3),
                delay_ms: 5000,
                boot_delay_ms: 0,
                reset_attempts_on_timeout: true,
            }],
            routines: Vec::new(),
            dem: None,
            persistence_enabled,
            supported_services: vec![0x10, 0x3E, 0x27, 0x14, 0x85],
            planned_services: Vec::new(),
            communication_control: Default::default(),
            ecu_reset: Default::default(),
            programming_session: Default::default(),
        }),
        persistence_enabled,
        network_management: None,
        lin_channels: Vec::new(),
        os_tasks: Vec::new(),
        counter_tick_ms: 1,
    };

    // Counterexample #1: persistence_enabled=false MUST NOT pass --nv-store even when nv_store_dir is Some
    let mut session_no_nv = VirtualEcuSession::start_with_options(
        script_path.clone(),
        temp.clone(),
        temp.clone(),
        "fp-1".into(),
        make_catalog(false),
        None,
        VirtualEcuStartOptions {
            nv_store_dir: Some(nv_dir.clone()),
            ..Default::default()
        },
    )
    .expect("session without persistence should start without --nv-store");
    let snap_no_nv = session_no_nv.snapshot(TestbenchFreshness::Fresh, None);
    assert!(!snap_no_nv.nv_store_active);
    assert!(
        !temp.join("nv_seen").exists(),
        "persistence_enabled=false must never pass --nv-store"
    );
    let _ = session_no_nv.stop();

    // Counterexamples #3, #4, #5, #13 with persistence_enabled=true
    let mut session = VirtualEcuSession::start_with_options(
        script_path.clone(),
        temp.clone(),
        temp.clone(),
        "fp-2".into(),
        make_catalog(true),
        None,
        VirtualEcuStartOptions {
            nv_store_dir: Some(nv_dir.clone()),
            startup_divider_summary: Some("─── ECU 正常关机重启（--nv-store 已保留）───".into()),
            ..Default::default()
        },
    )
    .expect("session with persistence should start with --nv-store");

    let snap0 = session.snapshot(TestbenchFreshness::Fresh, None);
    assert!(snap0.nv_store_active);
    assert!(
        temp.join("nv_seen").exists(),
        "persistence_enabled=true should pass --nv-store"
    );
    assert!(
        snap0
            .traces
            .iter()
            .any(|t| t.kind == TestbenchTraceKind::System)
    );

    // Switch to Extended Session (10 03) + disable DTC setting (85 02)
    let res_ext = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "10 03".into(),
                label: Some("Extended".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .unwrap();
    assert_eq!(res_ext.snapshot.active_session, 0x03);
    assert_eq!(res_ext.snapshot.s3_remaining_ms, Some(5000));

    let res_85 = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "85 02".into(),
                label: None,
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .unwrap();
    assert!(!res_85.snapshot.dtc_setting_enabled);

    // #13: 0x14 returns NRC 0x78 (RCRRP) then chains to 0x54 positive response while keeping BOTH frames in traces
    let res_clear = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "14 FF FF FF".into(),
                label: Some("Clear DTC".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .unwrap();
    let lin_sequences: Vec<_> = res_clear
        .new_traces
        .iter()
        .filter_map(|t| t.lin.as_ref().map(|l| l.sequence))
        .collect();
    assert_eq!(
        lin_sequences,
        [3, 4],
        "initial UDS and response-pending batches"
    );
    let uds_clear = res_clear.uds_response.expect("clear response");
    assert_eq!(uds_clear.status, UdsResponseStatus::Positive);
    assert_eq!(uds_clear.response_sid, Some(0x54));
    assert_eq!(uds_clear.rcrrp_count, 1);
    assert!(
        res_clear
            .snapshot
            .traces
            .iter()
            .any(|t| t.payload_hex.contains("7F 14 78")),
        "trace should keep real NRC 0x78 RCRRP frame"
    );
    assert!(
        res_clear
            .snapshot
            .traces
            .iter()
            .any(|t| t.kind == TestbenchTraceKind::UdsPositive && t.payload_hex.contains("54")),
        "trace should keep final 0x54 frame"
    );

    // #3: 3 wrong keys trigger NRC 0x35 -> 0x35 -> 0x36 (cooldown = 5000 ms), then 27 01 -> 0x37
    for expected_nrc in [0x35u8, 0x35u8, 0x36u8] {
        let turn = session
            .send_uds(
                &VirtualEcuUdsRequest {
                    request_hex: "27 02 00 00 00 00".into(),
                    label: None,
                },
                TestbenchFreshness::Fresh,
                None,
            )
            .unwrap();
        assert_eq!(
            turn.uds_response.as_ref().unwrap().nrc_code,
            Some(expected_nrc)
        );
    }
    let after_lock = session.snapshot(TestbenchFreshness::Fresh, None);
    assert_eq!(after_lock.security_attempt_count, 3);
    assert_eq!(after_lock.security_delay_remaining_ms, 5000);

    let turn_37 = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "27 01".into(),
                label: None,
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .unwrap();
    assert_eq!(turn_37.uds_response.as_ref().unwrap().nrc_code, Some(0x37));

    // #4: Stepping +5000 ms expires S3 (back to 0x01, relocked, DTC setting restored ON) AND expires cooldown
    let stepped = session.step(5000, TestbenchFreshness::Fresh, None).unwrap();
    assert_eq!(stepped.snapshot.active_session, 0x01);
    assert_eq!(stepped.snapshot.s3_remaining_ms, None);
    assert_eq!(stepped.snapshot.active_security_level, 0);
    assert_eq!(stepped.snapshot.security_delay_remaining_ms, 0);
    assert!(stepped.snapshot.dtc_setting_enabled);
    assert!(
        stepped
            .new_traces
            .iter()
            .any(|t| t.kind == TestbenchTraceKind::System && t.summary.contains("S3")),
        "expected S3 timeout system trace"
    );

    let segmented = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "2E F1 90 01 02 03 04 05".into(),
                label: None,
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .unwrap();
    let frames: Vec<_> = segmented
        .new_traces
        .iter()
        .filter_map(|t| t.lin.as_ref().map(|l| l.sequence))
        .collect();
    assert_eq!(frames.len(), 2, "first and consecutive request frames");
    assert_eq!(frames[1], frames[0] + 1);

    let _ = session.stop();
    let _ = std::fs::remove_dir_all(&temp);
}

#[cfg(unix)]
#[test]
fn virtual_ecu_session_enforces_dcm_relock_sprmib_per_level_security_deadlines_and_graceful_shutdown()
 {
    use super::{
        TestbenchFreshness, TestbenchSecurityLevel, VirtualEcuSession, VirtualEcuStartOptions,
        VirtualEcuUdsRequest,
    };
    use std::os::unix::fs::PermissionsExt;

    let temp = std::env::temp_dir().join(format!(
        "autra-tb-session-review-test-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&temp);
    std::fs::create_dir_all(&temp).unwrap();
    let script_path = temp.join("mock_ecu_review.py");
    let fail_exit_script = temp.join("mock_ecu_fail_exit.py");
    let nv_dir = temp.join("nv-store");
    std::fs::create_dir_all(&nv_dir).unwrap();

    // Mock ECU script reproducing:
    // - 10 03 -> 50 03 (normal)
    // - 10 83 -> silent positive (SPRMIB), 10 89 -> 7F 10 12 (negative never suppressed)
    // - 27 01 -> 67 01 AA BB CC DD (L1 seed), 27 02 11 22 33 44 -> 67 02 (L1 unlock), 27 02 00.. -> 7F 27 35
    // - 27 82 11 22 33 44 -> silent positive unlock L1 (SPRMIB)
    // - 27 03 -> 67 03 11 22 33 44 (L2 seed)
    // - 85 82 / 85 81 -> silent positive DTC setting OFF / ON (SPRMIB)
    // - 14 FF FF FF -> RCRRP 7F 14 78, then 54 after 350 ms (beyond old 250 ms cutoff, within P2* = 2000 ms)
    // - 22 DE AD -> incomplete First Frame (FF claiming 20 B, never sending CF) -> bounded NoResponse
    let script = r#"#!/usr/bin/env python3
import sys

epoch = 0
seq = 1
batch = 0
pending_can = []
clear_ready_at = None

print("READY HostBatchV2", flush=True)
for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    if line == "PROTOCOL HostBatchV2":
        print("PROTOCOL_OK HostBatchV2", flush=True)
    elif line.startswith("BEGIN"):
        parts = line.split()
        if len(parts) >= 2:
            epoch = int(parts[1])
        pending_can = []
    elif line.startswith("RX "):
        parts = line.split()
        if len(parts) >= 7:
            pending_can.append(bytes.fromhex(parts[6]))
    elif line == "COMMIT":
        batch += 1
        out_frames = []
        for frame in pending_can:
            if not frame:
                continue
            pci = frame[0]
            if (pci & 0xF0) == 0x00:
                slen = pci & 0x0F
                req = frame[1:1 + slen]
                if req == bytes([0x10, 0x03]):
                    out_frames.append(bytes([0x06, 0x50, 0x03, 0x00, 0x32, 0x00, 0xC8, 0x55]))
                elif req == bytes([0x10, 0x83]):
                    pass  # SPRMIB positive suppressed
                elif req == bytes([0x10, 0x89]):
                    out_frames.append(bytes([0x03, 0x7F, 0x10, 0x12, 0x55, 0x55, 0x55, 0x55]))
                elif req == bytes([0x27, 0x01]):
                    out_frames.append(bytes([0x06, 0x67, 0x01, 0xAA, 0xBB, 0xCC, 0xDD, 0x55]))
                elif req == bytes([0x27, 0x03]):
                    out_frames.append(bytes([0x06, 0x67, 0x03, 0x11, 0x22, 0x33, 0x44, 0x55]))
                elif req == bytes([0x27, 0x02, 0x11, 0x22, 0x33, 0x44]):
                    out_frames.append(bytes([0x02, 0x67, 0x02, 0x55, 0x55, 0x55, 0x55, 0x55]))
                elif req == bytes([0x27, 0x82, 0x11, 0x22, 0x33, 0x44]):
                    pass  # SPRMIB positive suppressed unlock L1
                elif len(req) >= 2 and req[0] == 0x27 and req[1] == 0x02:
                    out_frames.append(bytes([0x03, 0x7F, 0x27, 0x35, 0x55, 0x55, 0x55, 0x55]))
                elif req in (bytes([0x85, 0x82]), bytes([0x85, 0x81])):
                    pass  # SPRMIB positive suppressed
                elif req == bytes([0x14, 0xFF, 0xFF, 0xFF]):
                    out_frames.append(bytes([0x03, 0x7F, 0x14, 0x78, 0x55, 0x55, 0x55, 0x55]))
                    clear_ready_at = epoch + 350
                elif req == bytes([0x22, 0xDE, 0xAD]):
                    # Incomplete First Frame: 20 bytes declared, never sends CF
                    out_frames.append(bytes([0x10, 0x14, 0x62, 0xDE, 0xAD, 0x01, 0x02, 0x03]))
        if clear_ready_at is not None and epoch >= clear_ready_at:
            clear_ready_at = None
            out_frames.append(bytes([0x01, 0x54, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55]))
        for payload in out_frames:
            seq += 1
            print(
                f"OUT epoch={epoch} sequence={seq} ticket=1 pdu=0 channel=0 format=STANDARD fd=0 id=1800 length={len(payload)} data={payload.hex()}",
                flush=True,
            )
        seq += 1
        print(
            f"COMMIT_OK batch={batch} epoch={epoch} sequence={seq} input_first=1 inputs={len(pending_can)} status=0 input_status=0 transport_status=0 transport_epoch=0 transport_count=0",
            flush=True,
        )
"#;
    std::fs::write(&script_path, script).unwrap();
    let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&script_path, perms).unwrap();

    // Script that exits with non-zero code on stdin EOF (simulating failed NvM_WriteAll / Fee commit)
    let fail_script = format!("{script}\nsys.exit(3)\n");
    std::fs::write(&fail_exit_script, fail_script).unwrap();
    let mut perms2 = std::fs::metadata(&fail_exit_script).unwrap().permissions();
    perms2.set_mode(0o755);
    std::fs::set_permissions(&fail_exit_script, perms2).unwrap();

    let catalog = TestbenchCatalog {
        profile: "singlecore-ecu-v1".into(),
        protocol_version: "HostBatchV2".into(),
        default_step_ms: 10,
        channels: vec![TestbenchChannel {
            controller_id: 0,
            name: "CAN0".into(),
            physical_channel: "/Cluster/CAN0".into(),
            fd_enabled: false,
            brs: false,
            nominal_bitrate: 500_000,
            data_bitrate: None,
        }],
        frames: Vec::new(),
        diagnostic: Some(TestbenchDiagnosticInfo {
            channel_id: 0,
            channel_name: "CAN0".into(),
            request_can_id: 0x700,
            request_extended: false,
            request_fd: false,
            response_can_id: 0x708,
            response_extended: false,
            response_fd: false,
            rx_max_dl: 8,
            tx_dl: 8,
            padding_byte: 0x55,
            p2_ms: 50,
            p2_star_ms: 2000,
            s3_ms: 5000,
            n_cr_ms: 80,
            buffer_bytes: 64,
            dids: Vec::new(),
            security_levels: vec![
                TestbenchSecurityLevel {
                    level: 1,
                    name: "Level1".into(),
                    seed_size: 4,
                    key_size: 4,
                    max_attempts: Some(3),
                    delay_ms: 5000,
                    boot_delay_ms: 0,
                    reset_attempts_on_timeout: true,
                },
                TestbenchSecurityLevel {
                    level: 2,
                    name: "Level2".into(),
                    seed_size: 4,
                    key_size: 4,
                    max_attempts: Some(2),
                    delay_ms: 8000,
                    boot_delay_ms: 0,
                    reset_attempts_on_timeout: true,
                },
            ],
            routines: Vec::new(),
            dem: None,
            persistence_enabled: true,
            supported_services: vec![0x10, 0x22, 0x27, 0x14, 0x85],
            planned_services: Vec::new(),
            communication_control: Default::default(),
            ecu_reset: Default::default(),
            programming_session: Default::default(),
        }),
        persistence_enabled: true,
        network_management: None,
        lin_channels: Vec::new(),
        os_tasks: Vec::new(),
        counter_tick_ms: 1,
    };

    let mut session = VirtualEcuSession::start_with_options(
        script_path.clone(),
        temp.clone(),
        temp.clone(),
        "fp-review".into(),
        catalog.clone(),
        None,
        VirtualEcuStartOptions {
            nv_store_dir: Some(nv_dir.clone()),
            ..Default::default()
        },
    )
    .expect("review mock ECU should start");

    let send = |s: &mut VirtualEcuSession, hex: &str| {
        s.send_uds(
            &VirtualEcuUdsRequest {
                request_hex: hex.into(),
                label: None,
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .unwrap()
    };

    // 1) Enter Extended (10 03), get L1 seed, fail once, get L2 seed -> verify per-level isolation
    let r = send(&mut session, "10 03");
    assert_eq!(r.snapshot.active_session, 0x03);
    let r = send(&mut session, "27 01");
    assert_eq!(
        r.uds_response.as_ref().unwrap().security_seed_level,
        Some(1)
    );
    let _ = send(&mut session, "27 02 00 00 00 00");
    let r_l2 = send(&mut session, "27 03");
    assert_eq!(
        r_l2.uds_response.as_ref().unwrap().security_seed_level,
        Some(2)
    );
    let l1_state = r_l2
        .snapshot
        .security_level_states
        .iter()
        .find(|s| s.level == 1)
        .expect("L1 state");
    let l2_state = r_l2
        .snapshot
        .security_level_states
        .iter()
        .find(|s| s.level == 2)
        .expect("L2 state");
    assert_eq!(l1_state.failed_attempts, 1);
    assert_eq!(l1_state.latest_seed_hex.as_deref(), Some("AA BB CC DD"));
    assert_eq!(l2_state.failed_attempts, 0);
    assert_eq!(l2_state.latest_seed_hex.as_deref(), Some("11 22 33 44"));

    // 2) Unlock L1 with 27 02, then re-enter SAME session (10 03) -> Dcm_SetSession must relock!
    let r = send(&mut session, "27 02 11 22 33 44");
    assert_eq!(r.snapshot.active_security_level, 1);
    let r = send(&mut session, "10 03");
    assert_eq!(r.snapshot.active_session, 0x03);
    assert_eq!(
        r.snapshot.active_security_level, 0,
        "re-entering same session 10 03 must relock security just like Dcm_SetSession"
    );

    // 3) SPRMIB parity: suppressed 27 82 unlocks L1; suppressed 10 83 relocks; suppressed 85 82/81 toggles DTC setting;
    //    negative 7F on 10 89 is NOT suppressed and preserves session 0x03.
    let r = send(&mut session, "27 82 11 22 33 44");
    assert_eq!(
        r.uds_response.as_ref().unwrap().status,
        UdsResponseStatus::Suppressed
    );
    assert_eq!(r.snapshot.active_security_level, 1);
    let r = send(&mut session, "10 83");
    assert_eq!(
        r.uds_response.as_ref().unwrap().status,
        UdsResponseStatus::Suppressed
    );
    assert_eq!(r.snapshot.active_session, 0x03);
    assert_eq!(r.snapshot.active_security_level, 0);
    let r = send(&mut session, "10 89");
    assert_eq!(
        r.uds_response.as_ref().unwrap().status,
        UdsResponseStatus::Negative
    );
    assert_eq!(r.uds_response.as_ref().unwrap().nrc_code, Some(0x12));
    assert_eq!(r.snapshot.active_session, 0x03);
    let r = send(&mut session, "85 82");
    assert!(!r.snapshot.dtc_setting_enabled);
    let r = send(&mut session, "85 81");
    assert!(r.snapshot.dtc_setting_enabled);

    // 4) Configured P2* deadline: 0x14 clear finishes at +350 ms (> old 250 ms cutoff, < P2* 2000 ms)
    let r_clear = send(&mut session, "14 FF FF FF");
    let uds_clear = r_clear
        .uds_response
        .expect("slow clear should succeed within P2*");
    assert_eq!(uds_clear.status, UdsResponseStatus::Positive);
    assert_eq!(uds_clear.response_sid, Some(0x54));
    assert_eq!(uds_clear.rcrrp_count, 1);

    // 5) Incomplete multi-frame FF terminates deterministically (bounded by N_Cr / total cap)
    let r_ff = send(&mut session, "22 DE AD");
    assert_eq!(
        r_ff.uds_response.as_ref().unwrap().status,
        UdsResponseStatus::NoResponse
    );

    // 6) Clean graceful shutdown succeeds for NV-preserving warm restart
    session
        .stop_gracefully_for_nv()
        .expect("clean exit 0 should succeed for NV preservation");

    // 7) Non-zero exit on graceful shutdown fails honestly with backend.testbench.graceful_shutdown_failed
    let mut bad_session = VirtualEcuSession::start_with_options(
        fail_exit_script,
        temp.clone(),
        temp.clone(),
        "fp-fail".into(),
        catalog,
        None,
        VirtualEcuStartOptions {
            nv_store_dir: Some(nv_dir),
            ..Default::default()
        },
    )
    .expect("fail-exit mock ECU should start");
    let err = bad_session
        .stop_gracefully_for_nv()
        .expect_err("non-zero exit must reject NV-preserving warm restart");
    assert!(
        err.to_string().contains("exit code 3") || err.to_string().contains("退出"),
        "unexpected graceful shutdown error: {err}"
    );
    assert!(
        !bad_session
            .snapshot(TestbenchFreshness::Fresh, None)
            .nv_shutdown_committed,
        "non-zero exit must never mark NV shutdown committed"
    );

    let _ = std::fs::remove_dir_all(&temp);
}

#[cfg(unix)]
#[test]
fn host_batch_v3_mixed_nm_rx_endpoints_and_honest_sleep_vs_nv_commit() {
    use super::{
        TestbenchFreshness, TestbenchNmCatalog, TestbenchNmChannelCatalog, TestbenchNmRxEndpoint,
        VirtualEcuNmFrameRequest, VirtualEcuSession, VirtualEcuStartOptions,
    };
    use std::os::unix::fs::PermissionsExt;

    let temp = std::env::temp_dir().join(format!("autra-tb-nm-mixed-rx-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&temp);
    std::fs::create_dir_all(&temp).unwrap();
    let nv_dir = temp.join("nv-store");
    std::fs::create_dir_all(&nv_dir).unwrap();
    let rx_log = temp.join("rx_lines.txt");

    let script_path = temp.join("mock_v3_ecu.sh");
    let script = format!(
        r#"#!/bin/sh
RX_LOG="{rx_log}"
echo "READY HostBatchV3"
batch=0
state=1
while IFS= read -r line; do
  case "$line" in
    PROTOCOL*)
      echo "PROTOCOL_OK HostBatchV3"
      ;;
    BEGIN*)
      epoch=$(echo "$line" | awk '{{print $2}}')
      batch=$((batch + 1))
      ;;
    RX*)
      echo "$line" >> "$RX_LOG"
      state=5
      ;;
    COMMIT)
      if [ "$epoch" -ge 50 ]; then
        state=1
      fi
      echo "LIN_FRAME epoch=$epoch sequence=$batch channel=0 comm=1 id=1 pid=193 cs=0 drc=0 length=1 status=1 wire=1 valid=1 sleep=0 checksum=60 has_slot=1 schedule=1 entry=0 data=02"
      echo "NM_STATE epoch=$epoch batch=$batch channel=0 controller=0 comm_state=0 comm_mode=0 cansm=0 cannm=$state bor_count=0"
      echo "COMMIT_OK epoch=$epoch batch=$batch"
      ;;
  esac
done
exit 0
"#,
        rx_log = rx_log.display(),
    );
    std::fs::write(&script_path, script).unwrap();
    let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&script_path, perms).unwrap();

    let catalog = TestbenchCatalog {
        profile: "singlecore-ecu-v1".into(),
        protocol_version: "HostBatchV3".into(),
        default_step_ms: 10,
        channels: vec![TestbenchChannel {
            controller_id: 0,
            name: "CAN0".into(),
            physical_channel: "/Cluster/CAN0".into(),
            fd_enabled: false,
            nominal_bitrate: 500_000,
            data_bitrate: None,
            brs: false,
        }],
        frames: Vec::new(),
        diagnostic: None,
        persistence_enabled: true,
        lin_channels: Vec::new(),
        network_management: Some(TestbenchNmCatalog {
            supports_sustained_bus_off: true,
            passive_mode: false,
            channels: vec![TestbenchNmChannelCatalog {
                comm_channel_id: 0,
                controller_id: 0,
                channel_name: "CAN0".into(),
                comm_channel_name: "ComMChannel_0".into(),
                bus_type: "COMM_BUS_TYPE_CAN".into(),
                nm_variant: "FULL".into(),
                passive_mode: false,
                controllable_user: true,
                can_nm_enabled: true,
                tx_can_id: Some(0x501),
                tx_extended: false,
                rx_endpoints: vec![
                    TestbenchNmRxEndpoint {
                        can_id: 0x502,
                        extended: false,
                    },
                    TestbenchNmRxEndpoint {
                        can_id: 0x18FF_5009,
                        extended: true,
                    },
                ],
                pdu_length: 8,
                node_id: 0x01,
                nid_position: "CANNM_PDU_BYTE_0".into(),
                cbv_position: "CANNM_PDU_BYTE_1".into(),
                node_detection_enabled: true,
                msg_cycle_ms: 200,
                repeat_msg_ms: 400,
                timeout_ms: 1000,
                wait_bus_sleep_ms: 1500,
                bor_time_l1_ms: 100,
                bor_time_l2_ms: 1000,
                bor_counter_l1_to_l2: 5,
                bor_tx_ensured_ms: 2000,
                dem_busoff_event_id: None,
                dem_busoff_event_name: None,
                dem_busoff_dtc_hex: None,
            }],
        }),
        os_tasks: Vec::new(),
        counter_tick_ms: 1,
    };

    let mut session = VirtualEcuSession::start_with_options(
        script_path,
        temp.clone(),
        temp.clone(),
        "fp-mixed-rx".into(),
        catalog,
        None,
        VirtualEcuStartOptions {
            nv_store_dir: Some(nv_dir),
            ..Default::default()
        },
    )
    .expect("start mock HostBatchV3 session");

    // 1. Extended endpoint (source node 0x09 -> 0x18FF5009) MUST transmit EXTENDED
    let ext_turn = session
        .inject_nm_frame(
            &VirtualEcuNmFrameRequest {
                channel_id: 0,
                source_node_id: 0x09,
                repeat_msg_request: true,
                user_data_hex: None,
                advance_ms: Some(5),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("inject extended NM Rx");
    let lin_sequences: Vec<_> = ext_turn
        .new_traces
        .iter()
        .filter_map(|t| t.lin.as_ref().map(|l| l.sequence))
        .collect();
    assert_eq!(lin_sequences, [2, 3], "NM command and settle batches");
    let ext_trace = ext_turn
        .new_traces
        .iter()
        .find(|t| t.direction == "Rx")
        .expect("extended Rx trace");
    assert_eq!(ext_trace.can_id, Some(0x18FF_5009));
    assert!(ext_trace.extended);

    // 2. Standard endpoint (source node 0x02 -> 0x502) MUST transmit STANDARD
    let std_turn = session
        .inject_nm_frame(
            &VirtualEcuNmFrameRequest {
                channel_id: 0,
                source_node_id: 0x02,
                repeat_msg_request: false,
                user_data_hex: None,
                advance_ms: None,
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("inject standard NM Rx");
    let std_trace = std_turn
        .new_traces
        .iter()
        .find(|t| t.direction == "Rx")
        .expect("standard Rx trace");
    assert_eq!(std_trace.can_id, Some(0x502));
    assert!(!std_trace.extended);

    let wire = std::fs::read_to_string(&rx_log).unwrap();
    assert!(
        wire.contains("RX 0 EXTENDED 0 419385353 8 0901ffffffffffff"),
        "expected EXTENDED wire line, got:\n{wire}"
    );
    assert!(
        wire.contains("RX 0 STANDARD 0 1282 8 0200ffffffffffff"),
        "expected STANDARD wire line, got:\n{wire}"
    );

    // 3. Transitioning into BusSleep while running sets all_channels_bus_sleep ONLY (NOT nv_shutdown_committed)
    let sleep_turn = session
        .step(60, TestbenchFreshness::Fresh, None)
        .expect("step to BusSleep");
    assert!(sleep_turn.snapshot.all_channels_bus_sleep);
    assert!(!sleep_turn.snapshot.nv_shutdown_committed);

    // 4. Verified clean shutdown with --nv-store confirms nv_shutdown_committed
    session
        .stop_gracefully_for_nv()
        .expect("graceful shutdown should confirm NV commit");
    let stopped_snap = session.snapshot(TestbenchFreshness::Fresh, None);
    assert!(stopped_snap.nv_shutdown_committed);
    assert!(
        stopped_snap
            .traces
            .iter()
            .any(|t| t.payload_hex == "NV_SHUTDOWN_COMMITTED"),
        "expected verified NV shutdown commit SYS trace"
    );

    let _ = std::fs::remove_dir_all(&temp);
}

#[test]
fn float32_little_and_big_endian_roundtrip_and_non_finite_rejection() {
    let make_float_frame = |big_endian: bool, start_bit: u16, initial_f32: f32| TestbenchFrame {
        id: "/CanIf/FloatRx".into(),
        name: "FloatRx".into(),
        frame_path: "/Frames/FloatRx".into(),
        can_if_pdu: "/CanIf/FloatRx".into(),
        channel_id: 0,
        channel_name: "CAN0".into(),
        direction: TestbenchDirection::Rx,
        can_id: 0x340,
        extended: false,
        fd: false,
        accepts_fd: false,
        dlc: 8,
        pdu_length: 8,
        frame_offset: 0,
        unused_byte: 0x00,
        period_ms: Some(10),
        timeout_ms: None,
        first_timeout_ms: None,
        gateway_target_channel: None,
        gateway_target_can_id: None,
        signals: vec![TestbenchSignal {
            id: "/Com/TempF32".into(),
            name: "TempF32".into(),
            com_signal_path: "/Com/TempF32".into(),
            frame_path: "/Frames/FloatRx".into(),
            start_bit,
            bit_length: 32,
            big_endian,
            signed: false,
            native_type: "float32".into(),
            signal_kind: TestbenchSignalKind::Float32,
            signal_group: Some("SensorGroup".into()),
            initial_value: i64::from(initial_f32.to_bits()),
            initial_float: Some(initial_f32),
            initial_bytes_hex: None,
            min_value: 0,
            max_value: 0,
            scale_factor: None,
            scale_offset: None,
            unit: None,
        }],
    };

    // Little-endian initial value unpacking (1.5f -> 0x3FC00000 -> 00 00 C0 3F)
    let le_frame = make_float_frame(false, 0, 1.5);
    let init_decoded = initial_decoded_signal_value(&le_frame, &le_frame.signals[0]);
    assert_eq!(init_decoded.signal_kind, TestbenchSignalKind::Float32);
    assert_eq!(init_decoded.signal_group.as_deref(), Some("SensorGroup"));
    assert_eq!(init_decoded.float_value, Some(1.5));
    assert_eq!(init_decoded.display_value, "1.5");
    assert_eq!(init_decoded.hex_value, "0x3FC00000");

    let le_default = encode_frame_typed_signals(&le_frame, &BTreeMap::new()).unwrap();
    assert_eq!(&le_default[..4], &[0x00, 0x00, 0xC0, 0x3F]);

    // Little-endian negative value (-12.75f -> 0xC14C0000 -> 00 00 4C C1)
    let le_neg = encode_frame_typed_signals(
        &le_frame,
        &BTreeMap::from([("/Com/TempF32".into(), TestbenchSignalValue::Float32(-12.75))]),
    )
    .unwrap();
    assert_eq!(&le_neg[..4], &[0x00, 0x00, 0x4C, 0xC1]);
    let decoded_le_neg = decode_frame_signals(&le_frame, &le_neg, 15);
    assert_eq!(decoded_le_neg[0].float_value, Some(-12.75));
    assert_eq!(decoded_le_neg[0].display_value, "-12.75");
    assert_eq!(decoded_le_neg[0].hex_value, "0xC14C0000");

    // Little-endian 0.0f
    let le_zero = encode_frame_typed_signals(
        &le_frame,
        &BTreeMap::from([("TempF32".into(), TestbenchSignalValue::Float32(0.0))]),
    )
    .unwrap();
    assert_eq!(&le_zero[..4], &[0x00, 0x00, 0x00, 0x00]);
    let decoded_le_zero = decode_frame_signals(&le_frame, &le_zero, 20);
    assert_eq!(decoded_le_zero[0].float_value, Some(0.0));
    assert_eq!(decoded_le_zero[0].display_value, "0.0");

    // Big-endian Motorola start_bit 7: -12.75f -> C1 4C 00 00
    let be_frame = make_float_frame(true, 7, 1.5);
    let be_neg = encode_frame_typed_signals(
        &be_frame,
        &BTreeMap::from([("/Com/TempF32".into(), TestbenchSignalValue::Float32(-12.75))]),
    )
    .unwrap();
    assert_eq!(&be_neg[..4], &[0xC1, 0x4C, 0x00, 0x00]);
    let decoded_be_neg = decode_frame_signals(&be_frame, &be_neg, 25);
    assert_eq!(decoded_be_neg[0].float_value, Some(-12.75));
    assert_eq!(decoded_be_neg[0].display_value, "-12.75");
    assert_eq!(decoded_be_neg[0].hex_value, "0xC14C0000");

    // Non-finite (NaN, +Inf, -Inf, f32 overflow) and wrong value kind MUST be rejected
    for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 1.0e40] {
        let err = encode_frame_typed_signals(
            &le_frame,
            &BTreeMap::from([("/Com/TempF32".into(), TestbenchSignalValue::Float32(bad))]),
        )
        .unwrap_err();
        assert!(
            err.to_string().contains("TempF32"),
            "expected signal name in float error: {err}"
        );
    }
    assert!(
        encode_frame_typed_signals(
            &le_frame,
            &BTreeMap::from([("/Com/TempF32".into(), TestbenchSignalValue::Integer(1))]),
        )
        .is_err()
    );

    // Decoding a wire payload carrying IEEE-754 NaN preserves raw hex & display_value safely
    let wire_nan = [0x00, 0x00, 0xC0, 0x7F, 0x00, 0x00, 0x00, 0x00];
    let decoded_nan = decode_frame_signals(&le_frame, &wire_nan, 30);
    assert_eq!(decoded_nan[0].float_value, None);
    assert_eq!(decoded_nan[0].display_value, "NaN");
    assert_eq!(decoded_nan[0].hex_value, "0x7FC00000");
}

#[test]
fn uint8_n_opaque_byte_order_can_fd_and_length_validation() {
    let mut frame = sample_frame(false, false, 0, 8, 64);
    frame.id = "/CanIf/BlobRx".into();
    frame.name = "BlobRx".into();
    frame.fd = true;
    frame.accepts_fd = true;
    frame.dlc = 64;
    frame.pdu_length = 64;
    frame.signals = vec![
        TestbenchSignal {
            id: "/Com/ShortBlob".into(),
            name: "ShortBlob".into(),
            com_signal_path: "/Com/ShortBlob".into(),
            frame_path: "/Frames/BlobRx".into(),
            start_bit: 16,  // byte offset 2
            bit_length: 32, // 4 bytes
            big_endian: false,
            signed: false,
            native_type: "uint8_n".into(),
            signal_kind: TestbenchSignalKind::Uint8N,
            signal_group: Some("PayloadGroup".into()),
            initial_value: 0,
            initial_float: None,
            initial_bytes_hex: Some("01 A2 FF 3C".into()),
            min_value: 0,
            max_value: 0,
            scale_factor: None,
            scale_offset: None,
            unit: None,
        },
        TestbenchSignal {
            id: "/Com/TailBlob".into(),
            name: "TailBlob".into(),
            com_signal_path: "/Com/TailBlob".into(),
            frame_path: "/Frames/BlobRx".into(),
            start_bit: 480, // byte offset 60
            bit_length: 32, // bytes 60..64 (64B CAN FD boundary)
            big_endian: false,
            signed: false,
            native_type: "uint8_n".into(),
            signal_kind: TestbenchSignalKind::Uint8N,
            signal_group: None,
            initial_value: 0,
            initial_float: None,
            initial_bytes_hex: Some("DE AD BE EF".into()),
            min_value: 0,
            max_value: 0,
            scale_factor: None,
            scale_offset: None,
            unit: None,
        },
    ];

    // Default initial values preserve exact OPAQUE byte order
    let default_wire = encode_frame_typed_signals(&frame, &BTreeMap::new()).unwrap();
    assert_eq!(default_wire.len(), 64);
    assert_eq!(&default_wire[2..6], &[0x01, 0xA2, 0xFF, 0x3C]);
    assert_eq!(&default_wire[60..64], &[0xDE, 0xAD, 0xBE, 0xEF]);

    // Override with typed hex string preserves exact byte order
    let wire = encode_frame_typed_signals(
        &frame,
        &BTreeMap::from([(
            "/Com/ShortBlob".into(),
            TestbenchSignalValue::Uint8N("10 20 30 40".into()),
        )]),
    )
    .unwrap();
    assert_eq!(&wire[2..6], &[0x10, 0x20, 0x30, 0x40]);
    let decoded = decode_frame_signals(&frame, &wire, 40);
    assert_eq!(decoded.len(), 2);
    assert_eq!(decoded[0].signal_kind, TestbenchSignalKind::Uint8N);
    assert_eq!(decoded[0].signal_group.as_deref(), Some("PayloadGroup"));
    assert_eq!(decoded[0].bytes_hex.as_deref(), Some("10 20 30 40"));
    assert_eq!(decoded[0].display_value, "10 20 30 40");
    assert_eq!(decoded[1].bytes_hex.as_deref(), Some("DE AD BE EF"));

    // Wrong byte count and invalid hex MUST be rejected
    for bad_hex in ["10 20 30", "10 20 30 40 50", "10 20 3", "ZZ 00 00 00"] {
        assert!(
            encode_frame_typed_signals(
                &frame,
                &BTreeMap::from([(
                    "/Com/ShortBlob".into(),
                    TestbenchSignalValue::Uint8N(bad_hex.into()),
                )]),
            )
            .is_err(),
            "expected error for invalid uint8_n input '{bad_hex}'"
        );
    }

    // Short payload skips incomplete UINT8_N signal (SWS_Com_00574)
    let partial = decode_frame_signals(&frame, &wire[..8], 45);
    assert_eq!(partial.len(), 1);
    assert_eq!(partial[0].signal_name, "ShortBlob");
}

#[test]
fn boolean_signal_constraints_and_request_merge() {
    let mut frame = sample_frame(false, false, 0, 8, 8);
    frame.signals = vec![
        TestbenchSignal {
            id: "/Com/Bool8".into(),
            name: "Bool8".into(),
            com_signal_path: "/Com/Bool8".into(),
            frame_path: "/Frames/RxFrame".into(),
            start_bit: 0,
            bit_length: 8,
            big_endian: false,
            signed: false,
            native_type: "boolean".into(),
            signal_kind: TestbenchSignalKind::Boolean,
            signal_group: Some("ControlGroup".into()),
            initial_value: 0,
            initial_float: None,
            initial_bytes_hex: None,
            min_value: 0,
            max_value: 1,
            scale_factor: None,
            scale_offset: None,
            unit: None,
        },
        TestbenchSignal {
            id: "/Com/Bool1".into(),
            name: "Bool1".into(),
            com_signal_path: "/Com/Bool1".into(),
            frame_path: "/Frames/RxFrame".into(),
            start_bit: 8,
            bit_length: 1,
            big_endian: false,
            signed: false,
            native_type: "boolean".into(),
            signal_kind: TestbenchSignalKind::Boolean,
            signal_group: None,
            initial_value: 1,
            initial_float: None,
            initial_bytes_hex: None,
            min_value: 0,
            max_value: 1,
            scale_factor: None,
            scale_offset: None,
            unit: None,
        },
    ];

    let wire = encode_frame_request_signals(
        &frame,
        &BTreeMap::from([("/Com/Bool1".into(), 0)]),
        &BTreeMap::from([("/Com/Bool8".into(), TestbenchSignalValue::Boolean(true))]),
    )
    .unwrap();
    assert_eq!(wire[0], 0x01);
    assert_eq!(wire[1] & 0x01, 0x00);

    let decoded = decode_frame_signals(&frame, &wire, 55);
    assert_eq!(decoded[0].bool_value, Some(true));
    assert_eq!(decoded[0].raw_value, 1);
    assert_eq!(decoded[0].display_value, "TRUE");
    assert_eq!(decoded[0].signal_group.as_deref(), Some("ControlGroup"));
    assert_eq!(decoded[1].bool_value, Some(false));
    assert_eq!(decoded[1].raw_value, 0);
    assert_eq!(decoded[1].display_value, "FALSE");

    // Wire bits survive in hex even when the logical value normalizes to true.
    let noncanonical = decode_frame_signals(&frame, &[0xA0], 56);
    assert_eq!(noncanonical[0].raw_value, 1);
    assert_eq!(noncanonical[0].hex_value, "0xA0");
    assert_eq!(noncanonical[0].updated_epoch_ms, 56);

    // Out-of-range integer values (e.g. 2 or -1) MUST be rejected for 8-bit boolean
    assert!(encode_frame_signals(&frame, &BTreeMap::from([("/Com/Bool8".into(), 2)])).is_err());
    assert!(encode_frame_signals(&frame, &BTreeMap::from([("/Com/Bool8".into(), -1)])).is_err());
}

#[test]
fn catalog_from_plan_includes_float32_uint8_n_boolean_and_signal_group_metadata() {
    use super::super::composition::Component;
    use super::super::inspect::os_tasks::OsTaskConfiguration;
    use super::super::inspect::os_timing::OsTimingConfiguration;
    use super::super::signals::GroupMember;
    use super::super::{PlanDescription, ScheduleContract, SignalChannel};
    use crate::project_model::RuleSetIdentity;

    let make_sig = |name: &str,
                    start_bit: u16,
                    bit_length: u16,
                    native_type: &str,
                    initial_value: i64,
                    array_initial: Vec<u8>,
                    group: Option<&str>| SignalChannel {
        mapping_set: "/Mappings/Set".into(),
        application_type: format!("/Types/{name}App"),
        implementation_type: format!("/Types/{name}Impl"),
        network_from_com_spec: false,
        port: format!("/Swc/P_{name}"),
        system_signal: format!("/Sys/{name}"),
        signal: format!("/ISig/{name}"),
        signal_mapping: format!("/ISigMap/{name}"),
        system_pdu: "/Pdus/SensorPdu".into(),
        global_pdu: "/EcuC/SensorPdu".into(),
        com_signal: format!("/Com/{name}"),
        com_pdu: "/Com/SensorRxIPdu".into(),
        frame: "/Frames/SensorRxFrame".into(),
        trigger: "/Triggers/SensorRxTrigger".into(),
        can_if_pdu: "/CanIf/SensorRxPdu".into(),
        can_id: 0x320,
        extended: false,
        accepts_fd: true,
        fd: true,
        can_if_handle: 0,
        receive: true,
        dlc: 12,
        start_bit,
        bit_length,
        big_endian: false,
        native_type: native_type.into(),
        initial_value,
        array_initial,
        queue_length: None,
        group_member: group.map(|g| GroupMember {
            group: format!("/Com/{g}"),
            mapping: format!("/Mappings/{g}"),
            field: name.into(),
        }),
        pdu_length: 12,
        frame_mapping: "/FrameMaps/SensorRx".into(),
        frame_start_bit: 0,
        frame_big_endian: false,
        frame_offset: 0,
        unused_byte: 0,
        deadline_ms: None,
        transmit_period_ms: None,
        scale_factor: None,
        scale_offset: None,
        unit: None,
    };

    let plan = PlanDescription {
        format_version: 1,
        profile: "singlecore-ecu-v1".into(),
        sources: Vec::new(),
        objects: Vec::new(),
        composition: None,
        com_runtime: None,
        communication_runtime: None,
        mode_runtime: None,
        persistence: None,
        storage_lower: None,
        dem: None,
        xcp: None,
        gpt: None,
        ecum: None,
        watchdog: Default::default(),
        cantrcv: None,
        dio: None,
        adc: None,
        pwm: None,
        iohwab: None,
        lin: Default::default(),
        schedule: ScheduleContract {
            task: "/Os/Task_Main".into(),
            task_priority: 1,
            os: OsTaskConfiguration {
                tasks: Vec::new(),
                modes: Vec::new(),
                isrs: Vec::new(),
                resources: Vec::new(),
                internal_resources: Vec::new(),
                use_res_scheduler: false,
            },
            timing: OsTimingConfiguration {
                counters: Vec::new(),
                alarms: Vec::new(),
                tables: Vec::new(),
            },
            input_event: String::new(),
            data_received: Vec::new(),
            servers: Vec::new(),
            counter: "/Os/Counter_Main".into(),
            counter_maximum: 65535,
            counter_ticks_per_base: 1,
            counter_minimum_cycle: 1,
            counter_tick_ms: 1,
            entities: Vec::new(),
            synchronous_events: Vec::new(),
        },
        counter_service: Component {
            component: "/Counter".into(),
            instance: "/CounterInst".into(),
            ecu: "/Ecu".into(),
            ecu_mapping: "/EcuMap".into(),
            instance_id: None,
            context: Vec::new(),
            rte_instance: "Counter".into(),
            behavior: "/CounterBehavior".into(),
            header: "Rte_Counter.h".into(),
            interfaces: BTreeMap::new(),
            diagnostic_session_port: None,
            diagnostic_mode_ports: Vec::new(),
            mode_ports: Vec::new(),
            data_ports: Vec::new(),
            data_accesses: Vec::new(),
            operations: Vec::new(),
            port_arguments: BTreeMap::new(),
            runnables: Vec::new(),
        },
        additional_counter_services: Vec::new(),
        signals: vec![
            make_sig(
                "TempF32",
                0,
                32,
                "float32",
                i64::from(1.5f32.to_bits()),
                Vec::new(),
                Some("SensorDataGroup"),
            ),
            make_sig(
                "EnableFlag",
                32,
                8,
                "boolean",
                1,
                Vec::new(),
                Some("SensorDataGroup"),
            ),
            make_sig(
                "CalibBlob",
                64,
                32,
                "uint8_n",
                0,
                vec![0x01, 0xA2, 0xFF, 0x3C],
                Some("SensorDataGroup"),
            ),
        ],
        diagnostic: None,
        diagnostic_transport: None,
        tp_clients: Vec::new(),
        routes: Vec::new(),
        configuration: Vec::new(),
        events: Vec::new(),
        handles: Vec::new(),
        symbols: Vec::new(),
        runtime_sources: BTreeMap::new(),
        validation_dependencies: BTreeMap::new(),
        rule_set_identity: RuleSetIdentity {
            release: "R24-11".into(),
            rules_version: "1".into(),
            sha256: "test".into(),
        },
        required_extension_definitions: Vec::new(),
    };

    let catalog = TestbenchCatalog::from_plan(&plan);
    assert_eq!(catalog.frames.len(), 1);
    let frame = &catalog.frames[0];
    assert_eq!(frame.signals.len(), 3, "uint8_n must not be skipped");

    let float_sig = &frame.signals[0];
    assert_eq!(float_sig.signal_kind, TestbenchSignalKind::Float32);
    assert_eq!(float_sig.initial_float, Some(1.5));
    assert_eq!(float_sig.signal_group.as_deref(), Some("SensorDataGroup"));

    let bool_sig = &frame.signals[1];
    assert_eq!(bool_sig.signal_kind, TestbenchSignalKind::Boolean);
    assert_eq!(bool_sig.min_value, 0);
    assert_eq!(bool_sig.max_value, 1);
    assert_eq!(bool_sig.initial_value, 1);
    assert_eq!(bool_sig.signal_group.as_deref(), Some("SensorDataGroup"));

    let blob_sig = &frame.signals[2];
    assert_eq!(blob_sig.signal_kind, TestbenchSignalKind::Uint8N);
    assert_eq!(blob_sig.bit_length, 32);
    assert_eq!(blob_sig.initial_bytes_hex.as_deref(), Some("01 A2 FF 3C"));
    assert_eq!(blob_sig.signal_group.as_deref(), Some("SensorDataGroup"));
}

#[test]
fn parses_uds_0x19_04_freeze_frame_snapshots_and_edge_cases() {
    let dem_info = TestbenchDemInfo {
        status_mask: 0x7F,
        snapshot_supported: true,
        events: vec![TestbenchDemEvent {
            event_id: 1,
            name: "Ev_OverVoltage".into(),
            dtc: 0x123456,
            dtc_hex: "0x123456".into(),
            immediate: true,
            aging_threshold: Some(2),
            freeze_frame_records: vec![0x01, 0x03],
            freeze_frame_dids: vec![
                TestbenchFreezeFrameDid {
                    did: 0x1234,
                    hex: "0x1234".into(),
                    name: "BatteryVoltage".into(),
                    byte_length: 4,
                },
                TestbenchFreezeFrameDid {
                    did: 0x2001,
                    hex: "0x2001".into(),
                    name: "CoolantTemp".into(),
                    byte_length: 2,
                },
            ],
        }],
    };

    // Case 1: Positive 0x59 04 with 2 records (0xFF query), 2 DIDs in record #1, 1 DID in record #3
    let multi = parse_uds_response_with_context(
        &[0x19, 0x04, 0x12, 0x34, 0x56, 0xFF],
        Some(&[
            0x59, 0x04, 0x12, 0x34, 0x56, 0x2F, // header: DTC 0x123456, status 0x2F
            0x01, 0x02, // Record #1, 2 DIDs
            0x12, 0x34, 0x11, 0x22, 0x33, 0x44, // DID 0x1234 (4B)
            0x20, 0x01, 0x00, 0x5A, // DID 0x2001 (2B = 90)
            0x03, 0x01, // Record #3, 1 DID
            0x12, 0x34, 0x00, 0x00, 0x01, 0x90, // DID 0x1234 (4B = 400)
        ]),
        3,
        420,
        0,
        Some(&dem_info),
    );
    assert_eq!(multi.status, UdsResponseStatus::Positive);
    assert_eq!(multi.dtc_subfunction, Some(0x04));
    assert_eq!(
        multi.dtc_status_availability_mask, None,
        "0x59 04 does not carry an availability mask byte"
    );
    let snap = multi.dtc_snapshot.expect("parsed snapshot");
    assert_eq!(snap.dtc, 0x123456);
    assert_eq!(snap.dtc_hex, "0x123456");
    assert_eq!(snap.status_byte, 0x2F);
    assert_eq!(snap.event_name.as_deref(), Some("Ev_OverVoltage"));
    assert_eq!(snap.requested_record_number, Some(0xFF));
    assert_eq!(snap.parse_error, None);
    assert_eq!(snap.records.len(), 2);

    assert_eq!(snap.records[0].record_number, 1);
    assert_eq!(snap.records[0].record_hex, "0x01");
    assert_eq!(snap.records[0].did_count, 2);
    assert_eq!(snap.records[0].dids.len(), 2);
    assert_eq!(snap.records[0].dids[0].did_hex, "0x1234");
    assert_eq!(
        snap.records[0].dids[0].name.as_deref(),
        Some("BatteryVoltage")
    );
    assert_eq!(snap.records[0].dids[0].data_hex, "11 22 33 44");
    assert_eq!(snap.records[0].dids[0].decoded_u32, Some(0x1122_3344));
    assert_eq!(snap.records[0].dids[1].did_hex, "0x2001");
    assert_eq!(snap.records[0].dids[1].name.as_deref(), Some("CoolantTemp"));
    assert_eq!(snap.records[0].dids[1].data_hex, "00 5A");
    assert_eq!(snap.records[0].dids[1].decoded_u32, Some(90));

    assert_eq!(snap.records[1].record_number, 3);
    assert_eq!(snap.records[1].dids[0].decoded_u32, Some(400));

    // Case 2: DTC exists, no captured snapshot records (6-byte positive response)
    let empty = parse_uds_response_with_context(
        &[0x19, 0x04, 0x12, 0x34, 0x56, 0x03],
        Some(&[0x59, 0x04, 0x12, 0x34, 0x56, 0x60]),
        1,
        500,
        0,
        Some(&dem_info),
    );
    let empty_snap = empty.dtc_snapshot.expect("empty snapshot view");
    assert_eq!(empty_snap.dtc_hex, "0x123456");
    assert_eq!(empty_snap.status_byte, 0x60);
    assert_eq!(empty_snap.requested_record_number, Some(0x03));
    assert!(empty_snap.records.is_empty());
    assert_eq!(empty_snap.parse_error, None);

    // Case 3: Truncated payload reports explicit parse_error instead of panicking
    let truncated = parse_uds_response_with_context(
        &[0x19, 0x04, 0x12, 0x34, 0x56, 0x03],
        Some(&[
            0x59, 0x04, 0x12, 0x34, 0x56, 0x2F, 0x03, 0x01, 0x12, 0x34, 0x11,
        ]),
        1,
        520,
        0,
        Some(&dem_info),
    );
    let trunc_snap = truncated.dtc_snapshot.expect("truncated snapshot view");
    assert_eq!(
        trunc_snap.parse_error.as_deref(),
        Some("truncated_did_data:0x1234")
    );
}

#[test]
fn asc_and_jsonl_parsers_handle_classical_fd_and_errors() {
    use super::TestbenchTraceFormat;
    use super::replay::{detect_trace_format, parse_asc_trace, parse_jsonl_trace, parse_trace};

    let asc = "\
date Tue Dec 16 00:00:00 2026
base hex timestamps absolute
internal events logged
Begin Triggerblock Tue Dec 16 00:00:00 2026
  0.010000 1 120 Rx d 4 11 22 33 44
  0.025000 1 321 Tx d 4 AA BB CC DD
  0.050000 2 18DAF110x Rx d 8 02 10 03 55 55 55 55 55
  0.120000 CANFD 1 Rx 300 1 0 c 12 00 01 02 03 04 05 06 07 08 09 0A 0B
End Triggerblock
";
    assert_eq!(detect_trace_format(asc), TestbenchTraceFormat::Asc);
    let parsed_asc = parse_asc_trace(asc).expect("valid .asc trace");
    assert_eq!(parsed_asc.format, TestbenchTraceFormat::Asc);
    assert_eq!(parsed_asc.skipped_tx_frames, 1);
    assert_eq!(parsed_asc.frames.len(), 3);
    assert_eq!(parsed_asc.frames[0].timestamp_ms, 0);
    assert_eq!(parsed_asc.frames[0].channel_id, 0);
    assert_eq!(parsed_asc.frames[0].can_id, 0x120);
    assert!(!parsed_asc.frames[0].extended);
    assert!(!parsed_asc.frames[0].fd);
    assert_eq!(parsed_asc.frames[0].data, vec![0x11, 0x22, 0x33, 0x44]);

    assert_eq!(parsed_asc.frames[1].timestamp_ms, 40);
    assert_eq!(parsed_asc.frames[1].channel_id, 1);
    assert_eq!(parsed_asc.frames[1].can_id, 0x18DA_F110);
    assert!(parsed_asc.frames[1].extended);

    assert_eq!(parsed_asc.frames[2].timestamp_ms, 110);
    assert!(parsed_asc.frames[2].fd);
    assert!(parsed_asc.frames[2].brs);
    assert_eq!(parsed_asc.frames[2].data.len(), 12);

    let jsonl = "\
# comment line
{\"timestamp_ms\": 100, \"channel\": 0, \"can_id\": \"0x120\", \"data\": \"01 02 03 04\"}
{\"timestamp\": 1.600, \"channel\": 0, \"can_id\": 768, \"fd\": true, \"brs\": true, \"data\": [1,2,3,4,5,6,7,8,9,10,11,12]}
{\"timestamp_ms\": 1700, \"channel\": 0, \"can_id\": \"0x321\", \"direction\": \"tx\", \"data\": \"FF\"}
";
    assert_eq!(detect_trace_format(jsonl), TestbenchTraceFormat::Jsonl);
    let parsed_jsonl = parse_trace(jsonl, Some(TestbenchTraceFormat::Auto)).expect("valid jsonl");
    assert_eq!(parsed_jsonl.format, TestbenchTraceFormat::Jsonl);
    assert_eq!(parsed_jsonl.skipped_tx_frames, 1);
    assert_eq!(parsed_jsonl.frames.len(), 2);
    assert_eq!(parsed_jsonl.frames[0].timestamp_ms, 0);
    assert_eq!(parsed_jsonl.frames[1].timestamp_ms, 1500);
    assert!(parsed_jsonl.frames[1].fd);
    assert_eq!(parsed_jsonl.frames[1].data.len(), 12);

    // Invalid wire length in JSONL fails cleanly with line number.
    let bad = "{\"timestamp_ms\": 0, \"can_id\": \"0x120\", \"fd\": false, \"data\": \"01 02 03 04 05 06 07 08 09\"}";
    assert!(parse_jsonl_trace(bad).is_err());
}

#[test]
fn segmented_replay_planner_enforces_safe_span_and_batch_limits() {
    use super::replay::{ReplayPlanOptions, TraceCanFrame, plan_replay_segments};

    // 320 frames at t=0 followed by a single frame at t=2600 ms (exceeds both 256-frame and 1000-ms limits).
    let mut frames = Vec::new();
    for i in 0..320u32 {
        frames.push(TraceCanFrame {
            timestamp_ms: 0,
            channel_id: 0,
            can_id: 0x120,
            extended: false,
            fd: false,
            brs: false,
            direction: TestbenchDirection::Rx,
            data: vec![(i & 0xFF) as u8, 0, 0, 0],
        });
    }
    frames.push(TraceCanFrame {
        timestamp_ms: 2600,
        channel_id: 0,
        can_id: 0x120,
        extended: false,
        fd: false,
        brs: false,
        direction: TestbenchDirection::Rx,
        data: vec![0xDE, 0xAD, 0xBE, 0xEF],
    });

    let segments = plan_replay_segments(&frames, ReplayPlanOptions::default());
    // 320 frames at t=0 -> 128 + 128 + 64 (3 segments)
    // gap 0..2600 with 500 ms chunks -> 500, 1000, 1500, 2000, 2500 (5 empty) + 2600 (1 frame)
    assert_eq!(segments.len(), 9);
    let mut prev_offset = 0u64;
    let mut total = 0usize;
    for seg in &segments {
        assert!(
            seg.target_offset_ms.saturating_sub(prev_offset) <= 500,
            "every segment span must stay <= 500 ms (below 1000 ms HostBatch limit)"
        );
        assert!(
            seg.frames.len() <= 128,
            "every segment batch must stay <= 128 frames (below 256 HostBatch limit)"
        );
        prev_offset = seg.target_offset_ms;
        total += seg.frames.len();
    }
    assert_eq!(total, 321);
    assert_eq!(segments.last().unwrap().target_offset_ms, 2600);
}

#[test]
fn socketcan_wire_codec_roundtrips_classical_and_canfd_and_ignores_err_rtr() {
    use super::socketcan::{
        CAN_ERR_FLAG, CAN_MTU, CAN_RTR_FLAG, CANFD_MTU, CanBusFrame, decode_socketcan_packet,
        encode_can_frame_bytes, encode_canfd_frame_bytes,
    };

    let classic = CanBusFrame {
        channel_id: 0,
        can_id: 0x320,
        extended: false,
        fd: false,
        brs: false,
        data: vec![0x11, 0x22, 0x33, 0x44],
    };
    let wire_classic = encode_can_frame_bytes(&classic).expect("encode classical");
    assert_eq!(wire_classic.len(), CAN_MTU);
    let decoded_classic = decode_socketcan_packet(&wire_classic, 0)
        .expect("decode classical")
        .expect("data frame");
    assert_eq!(decoded_classic, classic);

    let fd_ext = CanBusFrame {
        channel_id: 1,
        can_id: 0x18DA_F110,
        extended: true,
        fd: true,
        brs: true,
        data: (0u8..24u8).collect(),
    };
    let wire_fd = encode_canfd_frame_bytes(&fd_ext).expect("encode canfd");
    assert_eq!(wire_fd.len(), CANFD_MTU);
    let decoded_fd = decode_socketcan_packet(&wire_fd, 1)
        .expect("decode canfd")
        .expect("fd data frame");
    assert_eq!(decoded_fd, fd_ext);

    // RTR and ERR frames are skipped cleanly without error.
    let mut rtr = [0u8; CAN_MTU];
    rtr[0..4].copy_from_slice(&(0x123u32 | CAN_RTR_FLAG).to_ne_bytes());
    assert_eq!(decode_socketcan_packet(&rtr, 0).unwrap(), None);

    let mut err_pkt = [0u8; CAN_MTU];
    err_pkt[0..4].copy_from_slice(&(0x004u32 | CAN_ERR_FLAG).to_ne_bytes());
    assert_eq!(decode_socketcan_packet(&err_pkt, 0).unwrap(), None);

    // Invalid size fails cleanly.
    assert!(decode_socketcan_packet(&[0u8; 7], 0).is_err());
}

#[cfg(target_os = "linux")]
#[test]
fn linux_socketcan_nonblocking_transport_roundtrips_over_socketpair() {
    use super::socketcan::{CanBusFrame, CanBusTransport, LinuxSocketCan};

    let mut fds = [-1 as libc::c_int; 2];
    // SAFETY: valid 2-element array for `socketpair`.
    let rc = unsafe {
        libc::socketpair(
            libc::AF_UNIX,
            libc::SOCK_DGRAM | libc::SOCK_NONBLOCK | libc::SOCK_CLOEXEC,
            0,
            fds.as_mut_ptr(),
        )
    };
    assert_eq!(rc, 0, "socketpair must succeed in headless CI");

    let mut a = LinuxSocketCan::from_raw_fd_for_test(fds[0], "vcan0-mock-a", 0, true);
    let mut b = LinuxSocketCan::from_raw_fd_for_test(fds[1], "vcan0-mock-b", 0, true);

    assert!(a.fd_enabled());
    assert!(b.poll_rx(8).unwrap().is_empty());

    let classic = CanBusFrame {
        channel_id: 0,
        can_id: 0x120,
        extended: false,
        fd: false,
        brs: false,
        data: vec![0xDE, 0xAD, 0xBE, 0xEF],
    };
    let fd_frame = CanBusFrame {
        channel_id: 0,
        can_id: 0x18FF_1001,
        extended: true,
        fd: true,
        brs: true,
        data: vec![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    };
    a.send_tx(&classic).unwrap();
    a.send_tx(&fd_frame).unwrap();

    let rx = b.poll_rx(8).unwrap();
    assert_eq!(rx.len(), 2);
    assert_eq!(rx[0], classic);
    assert_eq!(rx[1], fd_frame);
}

#[test]
fn bridge_wire_protocol_parses_frames_and_control_commands() {
    use super::bridge::{
        BridgeWireInbound, BridgeWireOutbound, format_bridge_outbound_line,
        parse_bridge_inbound_line,
    };

    let frame = parse_bridge_inbound_line(
        r#"{"type":"frame","channel":0,"can_id":"0x7DF","data":"02 10 03 55 55 55 55 55"}"#,
        0,
    )
    .expect("parse uds frame");
    match frame {
        BridgeWireInbound::Frame(f) => {
            assert_eq!(f.can_id, 0x7DF);
            assert!(!f.extended);
            assert_eq!(f.data.len(), 8);
        }
        other => panic!("unexpected variant: {other:?}"),
    }

    assert_eq!(
        parse_bridge_inbound_line(r#"{"type":"ping"}"#, 0).unwrap(),
        BridgeWireInbound::Ping
    );
    assert_eq!(
        parse_bridge_inbound_line(r#"{"type":"mode","channel":1,"mode":"BUS_OFF"}"#, 0).unwrap(),
        BridgeWireInbound::Mode {
            channel: 1,
            mode: TestbenchChannelMode::BusOff,
        }
    );

    let line = format_bridge_outbound_line(&BridgeWireOutbound::Pong { ecu_epoch_ms: 42 }).unwrap();
    assert!(line.ends_with('\n'));
    assert!(line.contains("\"pong\""));
}

#[cfg(unix)]
#[test]
fn free_running_tcp_bridge_handles_bidirectional_frames_mute_replay_and_reconnect() {
    use super::bridge::VirtualBusBridgeHandle;
    use super::{
        TestbenchBridgeTransport, TestbenchFreshness, TestbenchTraceFormat,
        VirtualEcuBridgeStartRequest, VirtualEcuRxMuteRequest, VirtualEcuSession,
        VirtualEcuStartOptions, VirtualEcuTraceReplayRequest,
    };
    use parking_lot::Mutex;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpStream;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::Arc;
    use std::time::Duration;

    let temp = std::env::temp_dir().join(format!(
        "autra-bridge-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&temp).unwrap();
    let script_path = temp.join("mock_ecu_bridge.py");
    let script = r#"#!/usr/bin/env python3
import sys

print("READY HostBatchV2", flush=True)
batch = 0
seq = 0
epoch = 0
pending_rx = []

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    parts = line.split()
    cmd = parts[0]
    if cmd == "PROTOCOL":
        print("PROTOCOL_OK HostBatchV2", flush=True)
    elif cmd == "BEGIN":
        epoch = int(parts[1])
        pending_rx = []
    elif cmd == "RX":
        pending_rx.append(parts)
    elif cmd == "MODE":
        pass
    elif cmd == "COMMIT":
        batch += 1
        from pathlib import Path
        reject = Path(__file__).with_name("reject-muted")
        if reject.exists() and not pending_rx:
            reject.unlink()
            print(f"COMMIT_ERROR epoch={epoch} batch={batch} status=8", flush=True)
            continue
        for rx in pending_rx:
            ch = int(rx[1])
            fmt = rx[2]
            fd = int(rx[3])
            cid = int(rx[4])
            dlc = int(rx[5])
            data = rx[6]
            seq += 1
            # Echo Rx 0x120 -> Tx 0x321; echo UDS 0x700 -> 0x708
            out_id = 0x321 if cid == 0x120 else (0x708 if cid == 0x700 else cid + 1)
            print(f"OUT epoch={epoch} sequence={seq} ticket={seq} pdu=0 channel={ch} format={fmt} fd={fd} id={out_id} length={dlc} data={data}", flush=True)
        seq += 1
        print(f"COMMIT_OK batch={batch} epoch={epoch} sequence={seq} input_first=1 inputs={len(pending_rx)} status=0 input_status=0 transport_status=0 transport_epoch=0 transport_count=0", flush=True)
"#;
    std::fs::write(&script_path, script).unwrap();
    let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&script_path, perms).unwrap();

    let mut rx_frame = sample_frame(false, false, 0, 32, 4);
    rx_frame.id = "/CanIf/RxVeh".into();
    rx_frame.name = "VehRx".into();
    rx_frame.can_id = 0x120;
    rx_frame.timeout_ms = Some(100);
    rx_frame.first_timeout_ms = Some(150);

    let mut tx_frame = sample_frame(false, false, 0, 32, 4);
    tx_frame.id = "/CanIf/TxVeh".into();
    tx_frame.name = "VehTx".into();
    tx_frame.direction = TestbenchDirection::Tx;
    tx_frame.can_id = 0x321;

    let catalog = TestbenchCatalog {
        profile: "singlecore-ecu-v1".into(),
        protocol_version: "HostBatchV2".into(),
        default_step_ms: 10,
        persistence_enabled: false,
        channels: vec![TestbenchChannel {
            controller_id: 0,
            name: "CAN0".into(),
            physical_channel: "/Cluster/CAN0".into(),
            fd_enabled: false,
            nominal_bitrate: 500_000,
            data_bitrate: None,
            brs: false,
        }],
        frames: vec![rx_frame, tx_frame],
        diagnostic: None,
        network_management: None,
        lin_channels: Vec::new(),
        os_tasks: Vec::new(),
        counter_tick_ms: 1,
    };

    let session = Arc::new(Mutex::new(
        VirtualEcuSession::start_with_options(
            script_path,
            temp.clone(),
            temp.clone(),
            "fp-bridge".into(),
            catalog,
            None,
            VirtualEcuStartOptions::default(),
        )
        .expect("start mock ecu"),
    ));

    // 1. Segmented replay across > 1000 ms gap succeeds cleanly.
    {
        let mut guard = session.lock();
        let trace = "\
{\"timestamp_ms\": 0, \"channel\": 0, \"can_id\": \"0x120\", \"data\": \"01 02 03 04\"}
{\"timestamp_ms\": 1300, \"channel\": 0, \"can_id\": \"0x120\", \"data\": \"05 06 07 08\"}
";
        let (turn, out) = guard
            .replay_trace(
                &VirtualEcuTraceReplayRequest {
                    content: trace.into(),
                    source_label: Some("demo.jsonl".into()),
                    format: Some(TestbenchTraceFormat::Jsonl),
                    chunk_span_ms: Some(500),
                    max_frames_per_chunk: Some(128),
                },
                TestbenchFreshness::Fresh,
                None,
            )
            .expect("segmented replay should succeed");
        assert_eq!(turn.rejection, None);
        assert_eq!(out.summary.dispatched_frames, 2);
        assert_eq!(out.summary.tx_frames, 2);
        assert!(out.summary.segments_executed >= 4);
    }

    // 2. Rx mute fault injection blocks frame delivery and marks Rx timeout after advancing > 100 ms.
    {
        let mut guard = session.lock();
        let muted = guard
            .set_rx_frame_muted(
                &VirtualEcuRxMuteRequest {
                    frame_id: "/CanIf/RxVeh".into(),
                    muted: true,
                    advance_ms: Some(120),
                },
                TestbenchFreshness::Fresh,
                None,
            )
            .expect("mute frame");
        let obs = muted
            .snapshot
            .runtime_observation
            .expect("runtime observation");
        assert_eq!(obs.muted_rx_frames, vec!["/CanIf/RxVeh".to_owned()]);
        assert!(obs.rx_timeouts[0].muted);
        assert!(obs.rx_timeouts[0].timed_out);
        std::fs::write(temp.join("reject-muted"), b"").unwrap();
        let rejected = guard
            .send_can(
                &super::VirtualEcuCanRequest {
                    channel_id: 0,
                    can_id: 0x120,
                    extended: false,
                    fd: false,
                    frame_id: Some("/CanIf/RxVeh".into()),
                    signal_values: Default::default(),
                    typed_signal_values: Default::default(),
                    raw_payload_hex: Some("00000000".into()),
                    advance_ms: Some(1),
                },
                TestbenchFreshness::Fresh,
                None,
            )
            .unwrap();
        assert!(
            rejected
                .rejection
                .as_deref()
                .is_some_and(|r| r.contains("COMMIT_ERROR")),
            "{:?}",
            rejected.rejection
        );
        assert!(!rejected.new_traces.iter().any(|t| t.direction == "Rx"));
        // Unmute before bridge loopback test.
        guard
            .set_rx_frame_muted(
                &VirtualEcuRxMuteRequest {
                    frame_id: "/CanIf/RxVeh".into(),
                    muted: false,
                    advance_ms: None,
                },
                TestbenchFreshness::Fresh,
                None,
            )
            .unwrap();
    }

    // 3. Free-running TCP/JSONL bridge: connect -> hello -> bidirectional frame -> disconnect -> reconnect.
    let mut bridge = VirtualBusBridgeHandle::start(
        Arc::clone(&session),
        &VirtualEcuBridgeStartRequest {
            transport: TestbenchBridgeTransport::TcpJsonl,
            endpoint: "127.0.0.1:0".into(),
            channel_id: 0,
            tick_ms: Some(10),
        },
    )
    .expect("start tcp bridge");
    let addr = bridge.endpoint().expect("bound addr");

    // Client #1: hello, ping/pong, send Rx 0x120 -> receive echoed Tx 0x321, then drop.
    {
        let mut stream = TcpStream::connect(&addr).expect("connect client 1");
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());

        let mut hello = String::new();
        reader.read_line(&mut hello).unwrap();
        assert!(hello.contains("\"autra-vbus-v1\""), "hello={hello}");

        stream.write_all(b"{\"type\":\"ping\"}\n").unwrap();
        let mut pong = String::new();
        reader.read_line(&mut pong).unwrap();
        assert!(pong.contains("\"pong\""), "pong={pong}");

        stream
            .write_all(
                b"{\"type\":\"frame\",\"channel\":0,\"can_id\":\"0x120\",\"data\":\"11223344\"}\n",
            )
            .unwrap();
        let mut echoed = String::new();
        reader.read_line(&mut echoed).unwrap();
        assert!(echoed.contains("\"can_id\":801"), "echoed={echoed}");
        assert!(echoed.contains("11223344"), "echoed={echoed}");
    }

    // Wait briefly for disconnect cleanup, then reconnect Client #2 and verify multi-frame UDS passthrough.
    std::thread::sleep(Duration::from_millis(60));
    {
        let mut stream2 = TcpStream::connect(&addr).expect("reconnect client 2");
        stream2
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut reader2 = BufReader::new(stream2.try_clone().unwrap());

        let mut hello2 = String::new();
        reader2.read_line(&mut hello2).unwrap();
        assert!(hello2.contains("\"hello\""), "hello2={hello2}");

        // Send 2 consecutive ISO-TP frames on 0x700 (FF + CF) and verify both echo back cleanly on 0x708.
        stream2
            .write_all(
                b"{\"type\":\"frame\",\"channel\":0,\"can_id\":\"0x700\",\"data\":\"100a2e0102030405\"}\n\
                  {\"type\":\"frame\",\"channel\":0,\"can_id\":\"0x700\",\"data\":\"21060708090a5555\"}\n",
            )
            .unwrap();
        let mut r1 = String::new();
        let mut r2 = String::new();
        reader2.read_line(&mut r1).unwrap();
        reader2.read_line(&mut r2).unwrap();
        assert!(r1.contains("\"can_id\":1800"), "r1={r1}");
        assert!(r2.contains("\"can_id\":1800"), "r2={r2}");
    }

    // The bridge must remain observable and stoppable while a caller owns the session.
    let guard = session.lock();
    let (send, recv) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || {
        for _ in 0..20 {
            std::thread::sleep(Duration::from_millis(2));
            assert!(bridge.status().running);
        }
        send.send(bridge.stop()).ok();
    });
    let stopped = recv.recv_timeout(Duration::from_secs(2));
    drop(guard);
    worker.join().unwrap();
    let final_status = stopped.unwrap();

    assert!(!final_status.running);
    assert!(final_status.rx_frames >= 3);
    assert!(final_status.tx_frames >= 3);
    let _ = session.lock().stop();
    let _ = std::fs::remove_dir_all(&temp);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires an isolated Linux vcan interface (set AUTRA_TEST_VCAN_IFACE=<iface>, e.g. vcan0)"]
fn linux_socketcan_vcan_two_peer_same_frame_echo_roundtrip() {
    use super::bridge::VirtualBusBridgeHandle;
    use super::socketcan::{
        CANFD_MTU, CanBusFrame, decode_socketcan_packet, encode_can_frame_bytes,
    };
    use super::{
        TestbenchBridgeTransport, VirtualEcuBridgeStartRequest, VirtualEcuSession,
        VirtualEcuStartOptions,
    };
    use parking_lot::Mutex;
    use std::ffi::CString;
    use std::io;
    use std::mem;
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::io::RawFd;
    use std::path::{Path, PathBuf};
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    struct RawCanPeer {
        fd: RawFd,
        interface: String,
    }

    impl RawCanPeer {
        fn open(interface: &str) -> Self {
            assert!(
                !interface.is_empty() && interface.len() < libc::IFNAMSIZ,
                "invalid AUTRA_TEST_VCAN_IFACE '{interface}'"
            );
            let c_iface = CString::new(interface)
                .unwrap_or_else(|_| panic!("AUTRA_TEST_VCAN_IFACE contains NUL: '{interface}'"));

            // SAFETY: `if_nametoindex` takes a valid NUL-terminated C string.
            let ifindex = unsafe { libc::if_nametoindex(c_iface.as_ptr()) };
            if ifindex == 0 {
                let err = io::Error::last_os_error();
                panic!(
                    "isolated vcan interface '{interface}' not found ({err}); \
                     create and bring it up first (e.g. sudo modprobe vcan && \
                     sudo ip link add dev {interface} type vcan && sudo ip link set up {interface})"
                );
            }

            if let Ok(flags_text) =
                std::fs::read_to_string(format!("/sys/class/net/{interface}/flags"))
            {
                let trimmed = flags_text.trim();
                let hex = trimmed
                    .strip_prefix("0x")
                    .or_else(|| trimmed.strip_prefix("0X"))
                    .unwrap_or(trimmed);
                if let Ok(flags) = u32::from_str_radix(hex, 16) {
                    assert!(
                        (flags & (libc::IFF_UP as u32)) != 0,
                        "isolated vcan interface '{interface}' is down (flags={trimmed}); \
                         bring it up with: sudo ip link set up {interface}"
                    );
                }
            }

            // SAFETY: standard Linux `PF_CAN` / `SOCK_RAW` socket creation.
            let fd = unsafe {
                libc::socket(
                    libc::PF_CAN,
                    libc::SOCK_RAW | libc::SOCK_NONBLOCK | libc::SOCK_CLOEXEC,
                    libc::CAN_RAW,
                )
            };
            assert!(
                fd >= 0,
                "socket(PF_CAN, SOCK_RAW, CAN_RAW) failed for '{interface}': {}",
                io::Error::last_os_error()
            );

            // SAFETY: `sockaddr_can` is plain-old-data zero-initializable.
            let mut addr: libc::sockaddr_can = unsafe { mem::zeroed() };
            addr.can_family = libc::AF_CAN as libc::sa_family_t;
            addr.can_ifindex = ifindex as libc::c_int;

            // SAFETY: valid fd and `sockaddr_can` pointer with exact struct size.
            let bind_rc = unsafe {
                libc::bind(
                    fd,
                    (&raw const addr).cast::<libc::sockaddr>(),
                    mem::size_of::<libc::sockaddr_can>() as libc::socklen_t,
                )
            };
            if bind_rc < 0 {
                let err = io::Error::last_os_error();
                // SAFETY: closing the socket we opened on bind failure.
                unsafe {
                    libc::close(fd);
                }
                panic!(
                    "bind(PF_CAN, '{interface}') failed ({err}); \
                     verify '{interface}' is an active Linux CAN/vcan interface"
                );
            }

            let peer = Self {
                fd,
                interface: interface.to_owned(),
            };
            peer.drain_stale();
            peer
        }

        fn drain_stale(&self) {
            while self.try_recv_with_flags().is_some() {}
        }

        fn try_recv_with_flags(&self) -> Option<(CanBusFrame, libc::c_int)> {
            loop {
                let mut buf = [0u8; CANFD_MTU];
                let mut iov = libc::iovec {
                    iov_base: buf.as_mut_ptr().cast::<libc::c_void>(),
                    iov_len: buf.len(),
                };
                // SAFETY: `msghdr` is plain-old-data zero-initializable.
                let mut msg: libc::msghdr = unsafe { mem::zeroed() };
                msg.msg_iov = &raw mut iov;
                msg.msg_iovlen = 1;

                // SAFETY: `self.fd` is a valid open non-blocking socket and `msg` points to `iov`.
                let n = unsafe { libc::recvmsg(self.fd, &raw mut msg, 0) };
                if n < 0 {
                    let err = io::Error::last_os_error();
                    if err.kind() == io::ErrorKind::WouldBlock {
                        return None;
                    }
                    if err.kind() == io::ErrorKind::Interrupted {
                        continue;
                    }
                    panic!("peer recvmsg({}) failed: {err}", self.interface);
                }
                if n == 0 {
                    return None;
                }
                let decoded = decode_socketcan_packet(&buf[..n as usize], 0)
                    .expect("peer should decode valid SocketCAN packet");
                if let Some(frame) = decoded {
                    return Some((frame, msg.msg_flags));
                }
            }
        }

        fn recv_with_flags(&self, timeout: Duration) -> Option<(CanBusFrame, libc::c_int)> {
            let deadline = Instant::now() + timeout;
            loop {
                if let Some(received) = self.try_recv_with_flags() {
                    return Some(received);
                }
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return None;
                }
                let timeout_ms = remaining.as_millis().clamp(1, i32::MAX as u128) as libc::c_int;
                let mut pfd = libc::pollfd {
                    fd: self.fd,
                    events: libc::POLLIN,
                    revents: 0,
                };
                // SAFETY: valid single-element `pollfd` slice.
                let rc = unsafe { libc::poll(&raw mut pfd, 1, timeout_ms) };
                if rc == 0 {
                    return None;
                }
                if rc < 0 {
                    let err = io::Error::last_os_error();
                    if err.kind() == io::ErrorKind::Interrupted {
                        continue;
                    }
                    panic!("peer poll({}) failed: {err}", self.interface);
                }
            }
        }

        fn send_classical(&self, frame: &CanBusFrame) {
            let wire = encode_can_frame_bytes(frame).expect("encode peer classical CAN frame");
            // SAFETY: `self.fd` is a valid bound `CAN_RAW` socket and `wire` is `CAN_MTU` bytes.
            let n =
                unsafe { libc::write(self.fd, wire.as_ptr().cast::<libc::c_void>(), wire.len()) };
            assert!(
                n >= 0,
                "peer write({}) failed: {} (is the interface up?)",
                self.interface,
                io::Error::last_os_error()
            );
            assert_eq!(
                n as usize,
                wire.len(),
                "short peer write on {}",
                self.interface
            );
        }
    }

    impl Drop for RawCanPeer {
        fn drop(&mut self) {
            if self.fd >= 0 {
                // SAFETY: `self.fd` is exclusively owned by this `RawCanPeer`.
                unsafe {
                    libc::close(self.fd);
                }
                self.fd = -1;
            }
        }
    }

    struct TempDirGuard(PathBuf);

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn read_rx_log_lines(path: &Path) -> Vec<String> {
        match std::fs::read_to_string(path) {
            Ok(content) => content
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(str::to_owned)
                .collect(),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(err) => panic!("failed to read mock ECU Rx log {}: {err}", path.display()),
        }
    }

    let iface = std::env::var("AUTRA_TEST_VCAN_IFACE")
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .expect(
            "AUTRA_TEST_VCAN_IFACE must be set to an active isolated Linux vcan interface \
             (for example: AUTRA_TEST_VCAN_IFACE=vcan0)",
        );

    // Bind the independent peer before starting the bridge so it cannot miss the first ECU Tx.
    let peer = RawCanPeer::open(&iface);

    let temp_dir = TempDirGuard(std::env::temp_dir().join(format!(
        "autra-vcan-echo-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    )));
    std::fs::create_dir_all(&temp_dir.0).expect("create temp test directory");
    let script_path = temp_dir.0.join("mock_ecu_vcan.py");
    let rx_log_path = temp_dir.0.join("ecu_rx_log.txt");

    let script = r#"#!/usr/bin/env python3
import pathlib
import sys

rx_log = pathlib.Path(__file__).with_name("ecu_rx_log.txt")
print("READY HostBatchV2", flush=True)
batch = 0
seq = 0
epoch = 0
pending_rx = []

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    parts = line.split()
    cmd = parts[0]
    if cmd == "PROTOCOL":
        print("PROTOCOL_OK HostBatchV2", flush=True)
    elif cmd == "BEGIN":
        epoch = int(parts[1])
        pending_rx = []
    elif cmd == "RX":
        pending_rx.append(parts)
    elif cmd == "MODE":
        pass
    elif cmd == "COMMIT":
        batch += 1
        if pending_rx:
            with rx_log.open("a", encoding="utf-8") as fh:
                for rx in pending_rx:
                    fh.write(" ".join(rx[1:]) + "\n")
                fh.flush()
        if batch == 1:
            seq += 1
            print(
                f"OUT epoch={epoch} sequence={seq} ticket={seq} pdu=0 channel=0 format=STANDARD fd=0 id=801 length=4 data=deadbeef",
                flush=True,
            )
        seq += 1
        print(
            f"COMMIT_OK batch={batch} epoch={epoch} sequence={seq} input_first=1 inputs={len(pending_rx)} status=0 input_status=0 transport_status=0 transport_epoch=0 transport_count=0",
            flush=True,
        )
"#;
    std::fs::write(&script_path, script).expect("write mock ECU script");
    let mut perms = std::fs::metadata(&script_path)
        .expect("stat mock ECU script")
        .permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&script_path, perms).expect("chmod mock ECU script");

    let mut rx_frame = sample_frame(false, false, 0, 32, 4);
    rx_frame.id = "/CanIf/RxEcho".into();
    rx_frame.name = "EchoRx".into();
    rx_frame.can_id = 0x321;

    let mut tx_frame = sample_frame(false, false, 0, 32, 4);
    tx_frame.id = "/CanIf/TxEcho".into();
    tx_frame.name = "EchoTx".into();
    tx_frame.direction = TestbenchDirection::Tx;
    tx_frame.can_id = 0x321;

    let catalog = TestbenchCatalog {
        profile: "singlecore-ecu-v1".into(),
        protocol_version: "HostBatchV2".into(),
        default_step_ms: 10,
        persistence_enabled: false,
        channels: vec![TestbenchChannel {
            controller_id: 0,
            name: "CAN0".into(),
            physical_channel: "/Cluster/CAN0".into(),
            fd_enabled: false,
            nominal_bitrate: 500_000,
            data_bitrate: None,
            brs: false,
        }],
        frames: vec![rx_frame, tx_frame],
        diagnostic: None,
        network_management: None,
        lin_channels: Vec::new(),
        os_tasks: Vec::new(),
        counter_tick_ms: 1,
    };

    let session = Arc::new(Mutex::new(
        VirtualEcuSession::start_with_options(
            script_path,
            temp_dir.0.clone(),
            temp_dir.0.clone(),
            "fp-vcan-echo".into(),
            catalog,
            None,
            VirtualEcuStartOptions::default(),
        )
        .expect("start mock ECU session"),
    ));

    let mut bridge = VirtualBusBridgeHandle::start(
        Arc::clone(&session),
        &VirtualEcuBridgeStartRequest {
            transport: TestbenchBridgeTransport::SocketCan,
            endpoint: iface.clone(),
            channel_id: 0,
            tick_ms: Some(10),
        },
    )
    .unwrap_or_else(|err| panic!("failed to start SocketCAN bridge on '{iface}': {err}"));

    let expected_frame = CanBusFrame {
        channel_id: 0,
        can_id: 0x321,
        extended: false,
        fd: false,
        brs: false,
        data: vec![0xDE, 0xAD, 0xBE, 0xEF],
    };

    // Scenario A: Autra emits one frame via LinuxSocketCan + VirtualBusBridgeHandle.
    // The independent PF_CAN/SOCK_RAW peer must receive it exactly once with MSG_DONTROUTE set
    // (the local-loopback flag that makes python-can 4.6.1 compute is_rx=False) and MSG_CONFIRM
    // clear, while Autra must not self-receive its own transmitted frame.
    let (observed, msg_flags) = peer
        .recv_with_flags(Duration::from_secs(2))
        .expect("independent peer must observe Autra's ECU Tx frame on vcan");
    assert_eq!(observed, expected_frame);
    assert_ne!(
        msg_flags & libc::MSG_DONTROUTE,
        0,
        "same-host SocketCAN frame from Autra must carry MSG_DONTROUTE (python-can 4.6.1 is_rx=False)"
    );
    assert_eq!(
        msg_flags & libc::MSG_CONFIRM,
        0,
        "frame sent by Autra must not carry MSG_CONFIRM on the independent peer socket"
    );
    assert_eq!(
        peer.recv_with_flags(Duration::from_millis(80)),
        None,
        "independent peer must receive Autra's frame exactly once"
    );

    let status_after_tx = bridge.status();
    assert_eq!(status_after_tx.last_error, None);
    assert_eq!(status_after_tx.tx_frames, 1);
    assert_eq!(
        status_after_tx.rx_frames, 0,
        "Autra LinuxSocketCan must not self-receive its own transmitted frame"
    );
    assert!(
        read_rx_log_lines(&rx_log_path).is_empty(),
        "virtual ECU must receive 0 frames before the independent peer echoes back"
    );

    // Scenario B: The independent peer transmits the exact same CAN ID and payload back onto vcan.
    // Autra must deliver that returned frame to the virtual ECU exactly once (catching both
    // self-receive bugs and naive CAN ID + payload deduplication that would drop a real echo).
    peer.send_classical(&expected_frame);
    assert_eq!(
        peer.recv_with_flags(Duration::from_millis(50)),
        None,
        "independent peer with default CAN_RAW_RECV_OWN_MSGS=0 must not self-receive its own echo"
    );

    let wait_deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < wait_deadline && bridge.status().rx_frames < 1 {
        std::thread::sleep(Duration::from_millis(10));
    }
    // Wait several additional bridge ticks to confirm no duplicate delivery occurs.
    std::thread::sleep(Duration::from_millis(80));

    let final_status = bridge.stop();
    let _ = session.lock().stop();

    assert_eq!(final_status.last_error, None);
    assert_eq!(final_status.tx_frames, 1);
    assert_eq!(
        final_status.rx_frames, 1,
        "Autra LinuxSocketCan must deliver the peer's identical echoed frame exactly once"
    );
    assert_eq!(
        read_rx_log_lines(&rx_log_path),
        vec!["0 STANDARD 0 801 4 deadbeef".to_owned()],
        "mock virtual ECU must observe the echoed frame exactly once"
    );
}

#[test]
fn virtual_ecu_session_reports_exit_code_and_stdout_tail_on_abnormal_exit() {
    use super::{TestbenchFreshness, VirtualEcuSession, VirtualEcuStartOptions};

    let python = crate::target::ExecutionSettings::python_from_environment()
        .expect("Python interpreter on PATH or AUTOSAR_PYTHON");
    let temp = std::env::temp_dir().join(format!("autra-tb-exit-diag-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&temp);
    std::fs::create_dir_all(&temp).expect("create temp directory");

    let write_launcher = |stem: &str, py_body: &str| -> std::path::PathBuf {
        let py_path = temp.join(format!("{stem}.py"));
        std::fs::write(&py_path, py_body).expect("write python mock ECU");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let launcher = temp.join(format!("{stem}.sh"));
            std::fs::write(
                &launcher,
                format!(
                    "#!/bin/sh\nexec \"{}\" -u \"{}\" \"$@\"\n",
                    python.display(),
                    py_path.display()
                ),
            )
            .expect("write unix launcher");
            let mut perms = std::fs::metadata(&launcher).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&launcher, perms).unwrap();
            launcher
        }
        #[cfg(windows)]
        {
            let launcher = temp.join(format!("{stem}.cmd"));
            std::fs::write(
                &launcher,
                format!(
                    "@echo off\r\n\"{}\" -u \"{}\" %*\r\nexit /b %ERRORLEVEL%\r\n",
                    python.display(),
                    py_path.display()
                ),
            )
            .expect("write windows launcher");
            launcher
        }
    };

    let catalog = TestbenchCatalog {
        profile: "singlecore-ecu-v1".into(),
        protocol_version: "HostBatchV2".into(),
        default_step_ms: 10,
        persistence_enabled: false,
        channels: vec![TestbenchChannel {
            controller_id: 0,
            name: "CAN0".into(),
            physical_channel: "/Cluster/CAN0".into(),
            fd_enabled: false,
            nominal_bitrate: 500_000,
            data_bitrate: None,
            brs: false,
        }],
        frames: Vec::new(),
        diagnostic: None,
        network_management: None,
        lin_channels: Vec::new(),
        os_tasks: Vec::new(),
        counter_tick_ms: 1,
    };

    let start = |stem: &str, script: &str| {
        VirtualEcuSession::start_with_options(
            write_launcher(stem, script),
            temp.clone(),
            temp.clone(),
            format!("fp-exit-diag-{stem}"),
            catalog.clone(),
            Some(python.as_path()),
            VirtualEcuStartOptions::default(),
        )
    };

    fn assert_exit_detail(error: &crate::LocalizedText) {
        let crate::LocalizedText::Message(msg) = error else {
            panic!("expected process_exited message, got: {error:?}");
        };
        assert_eq!(msg.key, "backend.testbench.process_exited");
        let detail = msg
            .params
            .get("detail")
            .and_then(|v| v.as_str())
            .expect("process_exited detail string");
        assert!(
            detail.contains("exit_code=7"),
            "missing exit code in {detail}"
        );
        assert!(
            detail.contains("reason=13"),
            "missing lifecycle reason in {detail}"
        );
    }

    let mut session = start(
        "batch_crash",
        r#"import sys
print("READY HostBatchV2", flush=True)
for raw in sys.stdin:
    line = raw.strip()
    if line == "PROTOCOL HostBatchV2":
        print("PROTOCOL_OK HostBatchV2", flush=True)
    elif line == "COMMIT":
        print("lifecycle=Closed state=Failed reason=13 trace=IRpqp threads=5", flush=True)
        sys.exit(7)
"#,
    )
    .expect("start batch-crash mock session");
    let err = session
        .step(10, TestbenchFreshness::Fresh, None)
        .expect_err("crash during COMMIT");
    assert_exit_detail(&err);
    assert!(!session.is_alive());
    let retry = session
        .step(10, TestbenchFreshness::Fresh, None)
        .expect_err("retry after crash");
    assert_eq!(retry, err);

    let assert_startup_crash = |stem: &str, script: &str| match start(stem, script) {
        Ok(_) => panic!("{stem} must fail startup"),
        Err(error) => assert_exit_detail(&error),
    };
    assert_startup_crash(
        "startup_crash",
        r#"import sys
print("lifecycle=Closed state=Failed reason=13 trace=IZ threads=0", flush=True)
sys.exit(7)
"#,
    );
    assert_startup_crash(
        "ready_crash",
        r#"import sys
sys.stdout.write("READY HostBatchV2\nlifecycle=Closed state=Failed reason=13\n")
sys.stdout.flush()
sys.exit(7)
"#,
    );
    assert_startup_crash(
        "initial_commit_crash",
        r#"import sys
print("READY HostBatchV3", flush=True)
for raw in sys.stdin:
    line = raw.strip()
    if line == "PROTOCOL HostBatchV3":
        print("PROTOCOL_OK HostBatchV3", flush=True)
    elif line == "COMMIT":
        print("lifecycle=Closed state=Failed reason=13", flush=True)
        sys.exit(7)
"#,
    );

    let _ = std::fs::remove_dir_all(&temp);
}

#[test]
fn format_exit_diagnostic_detail_prioritizes_real_signals_and_falls_back_only_when_empty() {
    use super::session::format_exit_diagnostic_detail;
    use crate::execution::{ProcessResult, ProcessStatus};
    use std::path::PathBuf;

    let result_with_code = ProcessResult {
        scope: "s".into(),
        pid: 1,
        pgid: None,
        exit_code: Some(7),
        status: ProcessStatus::Exited,
        stdout: PathBuf::new(),
        stderr: PathBuf::new(),
        descendants_reclaimed: false,
    };
    let result_timeout = ProcessResult {
        scope: "s".into(),
        pid: 1,
        pgid: None,
        exit_code: None,
        status: ProcessStatus::Timeout,
        stdout: PathBuf::new(),
        stderr: PathBuf::new(),
        descendants_reclaimed: false,
    };

    assert_eq!(
        format_exit_diagnostic_detail(None, &[], "   \n"),
        "process terminated"
    );
    assert_eq!(
        format_exit_diagnostic_detail(Some(Ok(&result_with_code)), &[], ""),
        "exit_code=7"
    );
    assert_eq!(
        format_exit_diagnostic_detail(Some(Ok(&result_timeout)), &[], ""),
        "status=Timeout"
    );
    assert_eq!(
        format_exit_diagnostic_detail(
            Some(Ok(&result_with_code)),
            &[
                "STACK role=T tid=1 low=0 high=1".into(),
                "FAULT role=T signal=0000000B".into(),
                "lifecycle=Closed state=Failed reason=13 trace=IR".into(),
            ],
            "fatal abort\n",
        ),
        "exit_code=7; stdout: FAULT role=T signal=0000000B | lifecycle=Closed state=Failed reason=13 trace=IR; stderr: fatal abort"
    );
    assert_eq!(
        format_exit_diagnostic_detail(None, &["   ".into(), "plain error line".into()], ""),
        "stdout: plain error line"
    );
}

#[test]
fn exit_diagnostic_preserves_wait_failure_and_output_tails() {
    let error = crate::LocalizedText::from("failed to reap child");
    assert_eq!(
        super::session::format_exit_diagnostic_detail(
            Some(Err(&error)),
            &["lifecycle=Closed state=Failed reason=13".into()],
            "host failure\n",
        ),
        "wait_error=failed to reap child; stdout: lifecycle=Closed state=Failed reason=13; stderr: host failure"
    );
}
