//! End-to-end native test of `VirtualEcuSession` driving a compiled `ecu_host_batch`.

use super::*;
use autosar_config_core::integration::testbench::{
    TestbenchCatalog, TestbenchChannelMode, TestbenchDirection, TestbenchFreshness,
    UdsResponseStatus, VirtualEcuCanRequest, VirtualEcuSession, VirtualEcuUdsRequest,
};
use std::collections::BTreeMap;

#[test]
fn virtual_ecu_session_roundtrips_can_signals_uds_and_clean_stop() {
    let scratch = Scratch::new();
    let plan = mainline::build(&mainline::single_component_sources())
        .unwrap_or_else(|issues| panic!("{issues:?}"));
    let (project, _) =
        mainline::single_component_project_from(&scratch.0, tooling::native_target(), &plan);
    let build_dir = scratch.0.join("host-batch-build");
    let binary = sealed_builds::host_batch(&project, &build_dir);
    let catalog = TestbenchCatalog::from_plan(plan.description());
    assert!(!catalog.channels.is_empty());
    assert!(catalog.diagnostic.is_some());

    let rx_frame = catalog
        .frames
        .iter()
        .find(|f| f.direction == TestbenchDirection::Rx)
        .expect("configured Rx frame")
        .clone();
    let rx_signal = rx_frame
        .signals
        .first()
        .expect("configured Rx signal")
        .clone();
    let app_did = catalog
        .diagnostic
        .as_ref()
        .unwrap()
        .dids
        .iter()
        .find(|d| !d.built_in)
        .expect("configured application DID")
        .did;

    let mut session = VirtualEcuSession::start(
        binary,
        project,
        build_dir,
        "test-fingerprint".into(),
        catalog,
        None,
    )
    .expect("start virtual ECU session");
    assert!(session.is_alive());

    // 1. Send CAN stimulus by signal value -> verify echoed Tx frame decodes the exact same value.
    let mut signal_values = BTreeMap::new();
    signal_values.insert(rx_signal.id.clone(), 0x1234_5678);
    let can_turn = session
        .send_can(
            &VirtualEcuCanRequest {
                channel_id: rx_frame.channel_id,
                can_id: rx_frame.can_id,
                extended: rx_frame.extended,
                fd: rx_frame.fd,
                frame_id: Some(rx_frame.id.clone()),
                signal_values,
                raw_payload_hex: None,
                advance_ms: None,
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("send CAN stimulus");
    assert!(can_turn.rejection.is_none(), "{:?}", can_turn.rejection);
    assert!(
        can_turn.new_traces.iter().any(|tr| {
            tr.direction == "Tx" && tr.signals.iter().any(|sig| sig.raw_value == 0x1234_5678)
        }),
        "expected echoed Tx signal 0x12345678 in {:?}",
        can_turn.new_traces
    );

    // 2. UDS 0x10 03 Extended session switch
    let ses_turn = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "10 03".into(),
                label: Some("Extended Session".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("send UDS 10 03");
    let ses = ses_turn.uds_response.expect("UDS response");
    assert_eq!(ses.status, UdsResponseStatus::Positive);
    assert_eq!(ses.session_id, Some(0x03));
    assert_eq!(ses_turn.snapshot.active_session, 0x03);

    // 3. UDS 0x3E 00 TesterPresent
    let tp_turn = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "3E 00".into(),
                label: Some("TesterPresent".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("send UDS 3E 00");
    assert_eq!(
        tp_turn.uds_response.as_ref().map(|r| r.status),
        Some(UdsResponseStatus::Positive)
    );

    // 4. UDS 0x22 <app_did> ReadDataByIdentifier -> returns committed 0x12345678
    let did_turn = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: format!("22 {:02X} {:02X}", app_did >> 8, app_did & 0xFF),
                label: Some("Read DID".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("send UDS 22 DID");
    let did_rsp = did_turn.uds_response.expect("DID UDS response");
    assert_eq!(did_rsp.status, UdsResponseStatus::Positive);
    assert_eq!(did_rsp.did, Some(app_did));
    assert_eq!(did_rsp.did_decoded_u32, Some(0x1234_5678));

    // 5. UDS 0x22 F1 86 built-in ActiveDiagnosticSession -> 0x03
    let active_ses = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "22 F1 86".into(),
                label: None,
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("read F186");
    assert_eq!(
        active_ses.uds_response.as_ref().and_then(|r| r.session_id),
        Some(0x03)
    );

    // 6. UDS 0x2E unsupported M2 service -> Negative NRC 0x11 (serviceNotSupported)
    let neg_turn = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: format!("2E {:02X} {:02X} 00", app_did >> 8, app_did & 0xFF),
                label: Some("Unsupported WriteDID".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("send unsupported UDS 2E");
    let neg_rsp = neg_turn.uds_response.expect("NRC response");
    assert_eq!(neg_rsp.status, UdsResponseStatus::Negative);
    assert_eq!(neg_rsp.nrc_code, Some(0x11));
    assert_eq!(neg_rsp.nrc_name.as_deref(), Some("serviceNotSupported"));

    // 7. Channel mode transition + graceful stop leaves zero running processes
    let mode_turn = session
        .set_channel_mode(
            0,
            TestbenchChannelMode::Stopped,
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("stop channel");
    assert!(mode_turn.rejection.is_none());
    let mode_turn2 = session
        .set_channel_mode(
            0,
            TestbenchChannelMode::Started,
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("restart channel");
    assert!(mode_turn2.rejection.is_none());

    session.stop().expect("stop session cleanly");
    assert!(!session.is_alive());
}
