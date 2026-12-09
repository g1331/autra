use super::codec::{
    decode_frame_signals, encode_frame_signals, is_valid_wire_length, parse_hex_bytes,
    signal_value_bounds,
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
    TestbenchDiagnosticInfo, TestbenchDirection, TestbenchFrame, TestbenchSignal,
    UdsResponseStatus, VirtualEcuCanRequest,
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
        security_levels: Vec::new(),
        routines: Vec::new(),
        dem: None,
        persistence_enabled: false,
        supported_services: vec![0x10, 0x3E, 0x22],
        planned_services: Vec::new(),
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
        events: vec![TestbenchDemEvent {
            event_id: 1,
            name: "Ev_CanBusTimeout".into(),
            dtc: 0xC10087,
            dtc_hex: "0xC10087".into(),
            immediate: true,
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
        }),
        persistence_enabled,
        network_management: None,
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
        }),
        persistence_enabled: true,
        network_management: None,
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
                advance_ms: None,
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("inject extended NM Rx");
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
