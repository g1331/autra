use super::codec::{
    decode_frame_signals, encode_frame_signals, is_valid_wire_length, parse_hex_bytes,
    signal_value_bounds,
};
use super::protocol::{
    HostBatchLine, HostBatchOutRecord, HostBatchReceipt, HostBatchReject, describe_can_rejection,
    parse_host_batch_line,
};
use super::uds::{encode_uds_isotp_frames, parse_uds_response};
use super::{
    TestbenchCatalog, TestbenchChannel, TestbenchChannelMode, TestbenchDiagnosticInfo,
    TestbenchDirection, TestbenchFrame, TestbenchSignal, UdsResponseStatus, VirtualEcuCanRequest,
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
            initial_value: 0,
            min_value,
            max_value,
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
        supported_services: vec![0x10, 0x3E, 0x22],
        planned_services: vec![0x2E, 0x27, 0x31, 0x19, 0x14],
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
    assert!(neg.nrc_description_zh.is_some());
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
        default_step_ms: 10,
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
