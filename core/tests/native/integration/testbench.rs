//! End-to-end native test of `VirtualEcuSession` driving a compiled `ecu_host_batch`.

use super::*;
use autosar_config_core::integration::testbench::{
    TestbenchCanSmState, TestbenchCatalog, TestbenchChannelMode, TestbenchComMMode,
    TestbenchDirection, TestbenchFreshness, TestbenchNmBusOffMode, TestbenchNmState,
    TestbenchTraceKind, UdsResponseStatus, VirtualEcuBusOffRequest, VirtualEcuCanRequest,
    VirtualEcuComMRequest, VirtualEcuNmFrameRequest, VirtualEcuSession, VirtualEcuStartOptions,
    VirtualEcuUdsRequest,
};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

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
    assert_eq!(catalog.protocol_version, "HostBatchV2");
    assert!(catalog.network_management.is_none());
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
    assert_eq!(
        session
            .snapshot(TestbenchFreshness::Fresh, None)
            .protocol_version,
        "HostBatchV2"
    );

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
                typed_signal_values: BTreeMap::new(),
                raw_payload_hex: None,
                advance_ms: Some(1200),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("send CAN stimulus");
    assert_eq!(session.current_epoch_ms(), 1200, "{:?}", can_turn.rejection);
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

fn prepare_nm_testbench_project(
    scratch: &Scratch,
    channels: usize,
    passive: bool,
    dem: bool,
) -> (PathBuf, PathBuf, TestbenchCatalog) {
    let sources = crate::support::nm::sources(channels, channels, passive, dem);
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let catalog = TestbenchCatalog::from_plan(plan.description());
    let application = if dem {
        let path = scratch.0.join("NmTestbenchApp.c");
        fs::write(
            &path,
            r#"#include "Dem.h"
#include "Rte_Ingress.h"

#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_SEC_CODE void Ingress_Periodic(void)
{
    uint8 status = 0u;
    (void)Dem_GetEventUdsStatus(1u, &status);
}

Ingress_SEC_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    uint8 status = 0u;
    (void)Dem_GetEventUdsStatus(1u, &status);
    Data[0] = status;
    Data[1] = 0u;
    Data[2] = 0u;
    Data[3] = 0u;
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
"#,
        )
        .unwrap();
        path
    } else {
        let path = scratch.0.join("NmTestbenchPassiveApp.c");
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/component-pipeline/applications/Ingress.c");
        let original = fs::read_to_string(fixture).unwrap();
        fs::write(
            &path,
            original.replace("        (void)Rte_Write_Value_Value(value);\n", ""),
        )
        .unwrap();
        path
    };
    let project = scratch.0.join("nm-project");
    autosar_config_core::prepare_ecu_project_with_applications(
        &plan,
        tooling::native_target(),
        &[autosar_config_core::ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: application,
        }],
    )
    .unwrap()
    .generate(&project)
    .unwrap();
    let build_dir = scratch.0.join("nm-host-batch-build");
    let binary = sealed_builds::host_batch(&project, &build_dir);
    (project, binary, catalog)
}

#[test]
fn virtual_ecu_session_host_batch_v3_active_nm_and_bus_off_lifecycle() {
    let scratch = Scratch::new();
    let (project, binary, catalog) = prepare_nm_testbench_project(&scratch, 1, false, true);
    assert_eq!(catalog.protocol_version, "HostBatchV3");
    let nm_catalog = catalog
        .network_management
        .as_ref()
        .expect("NM catalog present");
    assert!(!nm_catalog.passive_mode);
    assert!(nm_catalog.supports_sustained_bus_off);
    assert_eq!(nm_catalog.channels.len(), 1);
    assert!(nm_catalog.channels[0].controllable_user);
    assert!(nm_catalog.channels[0].dem_busoff_dtc_hex.is_some());

    let nv_store = scratch.0.join("nv-store");
    fs::create_dir_all(&nv_store).unwrap();
    let build_dir = scratch.0.join("nm-host-batch-build");
    let mut session = VirtualEcuSession::start_with_options(
        binary.clone(),
        project.clone(),
        build_dir.clone(),
        "nm-active-fp".into(),
        catalog.clone(),
        None,
        VirtualEcuStartOptions {
            nv_store_dir: Some(nv_store.clone()),
            ..Default::default()
        },
    )
    .expect("start HostBatchV3 session");

    // Epoch-0 NM_STATE hydrated automatically on start
    let initial = session.snapshot(TestbenchFreshness::Fresh, None);
    assert_eq!(initial.protocol_version, "HostBatchV3");
    assert_eq!(initial.nm_channels.len(), 1);
    assert_eq!(initial.nm_channels[0].nm_state, TestbenchNmState::BusSleep);

    // 1. Request FULL_COM on CAN0 -> RepeatMessage -> NormalOperation with NM Tx frames
    let wake_turn = session
        .set_comm_request(
            &VirtualEcuComMRequest {
                channel_id: 0,
                requested: true,
                advance_ms: Some(15),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("COMM 0 FULL");
    assert!(wake_turn.rejection.is_none(), "{:?}", wake_turn.rejection);
    // After initial SLEEP, CanSM indicates FULL at 5 ms. CanNm starts its 10 ms
    // Repeat Message timer on the next tick, so it expires at 16 ms.
    assert_eq!(
        wake_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::RepeatMessage
    );
    assert_eq!(
        wake_turn.snapshot.nm_channels[0].comm_mode,
        TestbenchComMMode::FullCom
    );
    assert!(
        wake_turn
            .new_traces
            .iter()
            .any(|t| t.kind == TestbenchTraceKind::Nm && t.direction == "Tx" && t.is_nm),
        "expected NM Tx frame in {:?}",
        wake_turn.new_traces
    );
    let normal_turn = session
        .step(1, TestbenchFreshness::Fresh, None)
        .expect("finish Repeat Message");
    assert_eq!(
        normal_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::NormalOperation
    );

    // 2. Release CAN0 -> ReadySleep, inject RMR -> back to RepeatMessage
    let rel_turn = session
        .set_comm_request(
            &VirtualEcuComMRequest {
                channel_id: 0,
                requested: false,
                advance_ms: Some(2),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("COMM 0 NO");
    assert_eq!(
        rel_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::ReadySleep
    );

    let rmr_turn = session
        .inject_nm_frame(
            &VirtualEcuNmFrameRequest {
                channel_id: 0,
                source_node_id: 0x09,
                repeat_msg_request: true,
                user_data_hex: None,
                advance_ms: Some(2),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("inject remote NM with RMR");
    assert!(rmr_turn.rejection.is_none());
    assert_eq!(
        rmr_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::RepeatMessage
    );

    // 3. Step into PrepareBusSleep -> interrupt with remote NM -> then let it sleep completely
    let prep_turn = session
        .step(28, TestbenchFreshness::Fresh, None)
        .expect("step to PrepareBusSleep");
    assert_eq!(
        prep_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::PrepareBusSleep
    );

    let interrupt_turn = session
        .inject_nm_frame(
            &VirtualEcuNmFrameRequest {
                channel_id: 0,
                source_node_id: 0x09,
                repeat_msg_request: false,
                user_data_hex: None,
                advance_ms: Some(2),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("interrupt PrepareBusSleep");
    assert_eq!(
        interrupt_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::RepeatMessage
    );

    let sleep_turn = session
        .step(60, TestbenchFreshness::Fresh, None)
        .expect("step to full BusSleep");
    assert_eq!(
        sleep_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::BusSleep
    );
    assert!(sleep_turn.snapshot.all_channels_bus_sleep);
    assert!(
        !sleep_turn.snapshot.nv_shutdown_committed,
        "NV shutdown commit must remain false until process cleanly shuts down"
    );
    assert!(
        sleep_turn
            .new_traces
            .iter()
            .any(|t| t.kind == TestbenchTraceKind::System && t.is_nm),
        "expected SYS NM sleep-ready transition trace"
    );

    // 4. Wake again, inject sustained Bus-Off (L1 -> L2), verify Dem DTC via UDS 19 02 FF, clear & recover
    session
        .set_comm_request(
            &VirtualEcuComMRequest {
                channel_id: 0,
                requested: true,
                advance_ms: Some(20),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("re-wake CAN0");
    let hold_turn = session
        .inject_bus_off(
            &VirtualEcuBusOffRequest {
                channel_id: 0,
                mode: TestbenchNmBusOffMode::LatchOn,
                advance_ms: Some(20),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("latch bus-off");
    assert!(hold_turn.rejection.is_none());
    assert!(
        hold_turn.snapshot.nm_channels[0].bor_counter >= 2,
        "expected L2 escalation, got {:?}",
        hold_turn.snapshot.nm_channels[0]
    );
    assert_eq!(
        hold_turn.snapshot.nm_channels[0].cansm_state,
        TestbenchCanSmState::BusOff
    );

    let clear_turn = session
        .inject_bus_off(
            &VirtualEcuBusOffRequest {
                channel_id: 0,
                mode: TestbenchNmBusOffMode::LatchOff,
                advance_ms: Some(60),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("clear bus-off latch");
    assert_eq!(clear_turn.snapshot.nm_channels[0].bor_counter, 0);
    assert_eq!(
        clear_turn.snapshot.nm_channels[0].cansm_state,
        TestbenchCanSmState::FullCom
    );

    // Read Dem Bus-Off event UDS status via configured application DID (0x22)
    let app_did = catalog
        .diagnostic
        .as_ref()
        .expect("diagnostic catalog")
        .dids
        .iter()
        .find(|d| !d.built_in)
        .expect("application DID")
        .did;
    let did_req = format!("22 {:02X} {:02X}", app_did >> 8, app_did & 0xFF);
    let dtc_turn = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: did_req.clone(),
                label: Some("Read Bus-Off Dem Status".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("UDS 22 Read Dem Status");
    let dtc_rsp = dtc_turn.uds_response.expect("UDS DID response");
    assert_eq!(
        dtc_rsp.status,
        UdsResponseStatus::Positive,
        "unexpected UDS response: {dtc_rsp:?}"
    );
    let status_before = dtc_rsp
        .did_data_hex
        .as_deref()
        .and_then(|hex| u8::from_str_radix(&hex[..2], 16).ok())
        .expect("status byte in DID payload");
    assert_eq!(
        status_before & 0x09,
        0x08,
        "expected ConfirmedDTC (0x08) after TxEnsured recovery, got 0x{status_before:02X}"
    );

    session
        .stop_gracefully_for_nv()
        .expect("graceful stop with NV flush");
    assert!(!session.is_alive());
    assert!(
        session
            .snapshot(TestbenchFreshness::Fresh, None)
            .nv_shutdown_committed,
        "clean exit with --nv-store must confirm verified NV shutdown commit"
    );

    // Restart with the same NV store and verify Dem Bus-Off ConfirmedDTC survived cold restart
    let mut restarted = VirtualEcuSession::start_with_options(
        binary,
        project,
        build_dir,
        "nm-active-fp".into(),
        catalog,
        None,
        VirtualEcuStartOptions {
            nv_store_dir: Some(nv_store),
            ..Default::default()
        },
    )
    .expect("restart session");
    restarted
        .set_comm_request(
            &VirtualEcuComMRequest {
                channel_id: 0,
                requested: true,
                advance_ms: Some(15),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("wake restarted session");
    let dtc_after = restarted
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: did_req,
                label: Some("Read persisted Dem status".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("read Dem status after restart");
    assert_eq!(
        dtc_after.uds_response.as_ref().map(|r| r.status),
        Some(UdsResponseStatus::Positive)
    );
    let status_after = dtc_after
        .uds_response
        .as_ref()
        .and_then(|r| r.did_data_hex.as_deref())
        .and_then(|hex| u8::from_str_radix(&hex[..2], 16).ok())
        .expect("status byte after restart");
    assert_eq!(
        status_after & 0x08,
        0x08,
        "expected ConfirmedDTC (0x08) preserved across NV restart, got 0x{status_after:02X}"
    );
    let before = restarted.current_epoch_ms();
    let nm = restarted
        .inject_nm_frame(
            &VirtualEcuNmFrameRequest {
                channel_id: 0,
                source_node_id: 9,
                repeat_msg_request: true,
                user_data_hex: None,
                advance_ms: Some(1200),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .unwrap();
    assert!(nm.rejection.is_none(), "{:?}", nm.rejection);
    assert_eq!(restarted.current_epoch_ms(), before + 1200);
    let off = restarted
        .inject_bus_off(
            &VirtualEcuBusOffRequest {
                channel_id: 0,
                mode: TestbenchNmBusOffMode::LatchOn,
                advance_ms: Some(1200),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .unwrap();
    assert!(off.rejection.is_none(), "{:?}", off.rejection);
    assert_eq!(restarted.current_epoch_ms(), before + 2400);
    let release = restarted
        .set_comm_request(
            &VirtualEcuComMRequest {
                channel_id: 0,
                requested: false,
                advance_ms: Some(1200),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .unwrap();
    assert!(release.rejection.is_none(), "{:?}", release.rejection);
    assert_eq!(restarted.current_epoch_ms(), before + 3600);
    restarted.stop().expect("stop restarted session");
}

#[test]
fn virtual_ecu_session_host_batch_v3_passive_mode_gates_local_request_and_wakes_on_rx() {
    let scratch = Scratch::new();
    let (project, binary, catalog) = prepare_nm_testbench_project(&scratch, 1, true, false);
    assert_eq!(catalog.protocol_version, "HostBatchV3");
    let nm_catalog = catalog
        .network_management
        .as_ref()
        .expect("passive NM catalog");
    assert!(nm_catalog.passive_mode);

    let mut session = VirtualEcuSession::start(
        binary,
        project,
        scratch.0.join("nm-host-batch-build"),
        "nm-passive-fp".into(),
        catalog,
        None,
    )
    .expect("start passive HostBatchV3 session");

    // Local FULL_COM request must be rejected honestly in passive mode
    let err = session
        .set_comm_request(
            &VirtualEcuComMRequest {
                channel_id: 0,
                requested: true,
                advance_ms: None,
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect_err("passive mode must reject local FULL_COM");
    assert!(!err.to_string().is_empty());

    // Remote NM frame wakes the passive ECU without emitting any NM Tx frames
    let rx_turn = session
        .inject_nm_frame(
            &VirtualEcuNmFrameRequest {
                channel_id: 0,
                source_node_id: 0x09,
                repeat_msg_request: false,
                user_data_hex: None,
                advance_ms: Some(8),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("inject remote NM in passive mode");
    assert_eq!(
        rx_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::RepeatMessage
    );
    assert!(
        !rx_turn
            .new_traces
            .iter()
            .any(|t| t.kind == TestbenchTraceKind::Nm && t.direction == "Tx"),
        "passive node must never transmit NM frames"
    );

    let sleep_turn = session
        .step(60, TestbenchFreshness::Fresh, None)
        .expect("passive sleep");
    assert_eq!(
        sleep_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::BusSleep
    );
    session.stop().expect("stop passive session");
}

#[test]
fn virtual_ecu_session_host_batch_v3_dual_channel_isolation() {
    let scratch = Scratch::new();
    let (project, binary, catalog) = prepare_nm_testbench_project(&scratch, 2, false, false);
    assert_eq!(catalog.protocol_version, "HostBatchV3");
    let nm_catalog = catalog
        .network_management
        .as_ref()
        .expect("dual-channel NM catalog");
    assert_eq!(nm_catalog.channels.len(), 2);

    let mut session = VirtualEcuSession::start(
        binary,
        project,
        scratch.0.join("nm-host-batch-build"),
        "nm-dual-fp".into(),
        catalog,
        None,
    )
    .expect("start dual-channel HostBatchV3 session");

    let initial = session.snapshot(TestbenchFreshness::Fresh, None);
    assert_eq!(initial.nm_channels.len(), 2);
    assert_eq!(initial.nm_channels[0].nm_state, TestbenchNmState::BusSleep);
    assert_eq!(initial.nm_channels[1].nm_state, TestbenchNmState::BusSleep);

    let wake_turn = session
        .set_comm_request(
            &VirtualEcuComMRequest {
                channel_id: 0,
                requested: true,
                advance_ms: Some(16),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("COMM 0 FULL");
    assert!(wake_turn.rejection.is_none());
    assert_eq!(
        wake_turn.snapshot.nm_channels[0].nm_state,
        TestbenchNmState::NormalOperation
    );
    assert_eq!(
        wake_turn.snapshot.nm_channels[0].comm_mode,
        TestbenchComMMode::FullCom
    );
    assert_eq!(
        wake_turn.snapshot.nm_channels[1].nm_state,
        TestbenchNmState::BusSleep
    );
    assert_eq!(
        wake_turn.snapshot.nm_channels[1].comm_mode,
        TestbenchComMMode::NoCom
    );

    session.stop().expect("stop dual-channel session");
}

#[test]
fn virtual_ecu_external_did_c_edit_reload_and_rebuild_returns_updated_did_without_reopen() {
    use autosar_config_core::Workspace;
    use autosar_config_core::arxml::diagnostics::{DiagnosticChange, DidRequest};
    use autosar_config_core::arxml::{ExternalReloadMode, ExternalSourceKind};
    use autosar_config_core::integration::testbench::TestbenchStaleReason;
    use autosar_config_core::prepared::prepare_ecu_project_for_workspace;

    let scratch = Scratch::new();
    let project_dir = scratch.0.join("DidReloadProject");

    // 1. Create a workspace with custom DID 0xF195 (4 bytes), save, and scaffold application/*.c.
    let mut workspace = Workspace::create(&project_dir, "DidReloadEcu").unwrap();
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
                read_callback: Some("ReadCustomBuildId".into()),
                write_callback: None,
                nvm_block: None,
            }),
            None,
        )
        .unwrap();
    workspace.save().unwrap();
    let mut workspace = workspace.with_app_scaffold().unwrap();

    // 2. Build and launch the real compiled virtual ECU (v1) and assert 22 F1 95 -> 62 F1 95 00 00 00 00.
    let plan_v1 = workspace.saved_integration_plan().unwrap();
    let catalog_v1 = TestbenchCatalog::from_plan(plan_v1.description());
    let gen_v1 = scratch.0.join("gen-v1");
    prepare_ecu_project_for_workspace(&workspace, &plan_v1, tooling::native_target(), false)
        .unwrap()
        .generate(&gen_v1)
        .unwrap();
    let build_v1 = scratch.0.join("build-v1");
    let binary_v1 = sealed_builds::host_batch(&gen_v1, &build_v1);

    let mut session_v1 = VirtualEcuSession::start(
        binary_v1,
        gen_v1,
        build_v1,
        "did-reload-v1".into(),
        catalog_v1,
        None,
    )
    .expect("start v1 virtual ECU session");
    let v1_turn = session_v1
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "22 F1 95".into(),
                label: Some("Read DID 0xF195 before edit".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("send UDS 22 F1 95 on v1");
    let v1_rsp = v1_turn.uds_response.expect("v1 UDS response");
    assert_eq!(v1_rsp.status, UdsResponseStatus::Positive);
    assert_eq!(v1_rsp.did, Some(0xF195));
    assert_eq!(
        v1_rsp.response_hex.as_deref(),
        Some("62 F1 95 00 00 00 00"),
        "initial compiled virtual ECU must return four zero bytes for DID 0xF195"
    );
    session_v1.stop().expect("stop v1 session cleanly");

    // 3. Externally edit application/*.c on disk while keeping the EXACT same Workspace open.
    let manifest = workspace.project_manifest().unwrap().clone();
    let app_rel = manifest.application_inputs[0].path.clone();
    let app_abs = project_dir.join(&app_rel);
    let original_c = fs::read_to_string(&app_abs).unwrap();
    assert!(
        original_c.contains("ReadCustomBuildId"),
        "expected ReadCustomBuildId callback in {app_rel}:\n{original_c}"
    );
    let fn_pos = original_c.find("ReadCustomBuildId").unwrap();
    let body_open = original_c[fn_pos..].find('{').unwrap() + fn_pos;
    let body_close = original_c[body_open..].find('}').unwrap() + body_open;
    let original_body = &original_c[body_open..=body_close];
    assert!(
        original_body.contains("Example zero-fill placeholder"),
        "expected placeholder annotation in newly generated DID callback body:\n{original_body}"
    );
    let updated_c = format!(
        "{}{{\n    Data[0] = 0x41u;\n    Data[1] = 0x42u;\n    Data[2] = 0x43u;\n    Data[3] = 0x44u;\n    return E_OK;\n}}{}",
        &original_c[..body_open],
        &original_c[body_close + 1..],
    );
    fs::write(&app_abs, &updated_c).unwrap();

    // 4. Verify external change detection AND stale / un-reloaded build rejection.
    let check = workspace.inspect_external_changes().unwrap();
    assert!(check.has_changes);
    assert!(!check.has_unsaved_edits);
    assert_eq!(check.changed_files.len(), 1);
    assert_eq!(check.changed_files[0].path, app_rel);
    assert_eq!(check.changed_files[0].kind, ExternalSourceKind::Application);
    assert!(workspace.verify_saved_sources().is_err());

    let rejected = workspace
        .saved_integration_plan()
        .err()
        .expect("un-reloaded plan must be rejected after external C edit");
    assert_eq!(rejected[0].code, "SOURCE_CHANGED");
    assert_eq!(rejected[0].file.as_deref(), Some(app_rel.as_str()));

    let stale_snapshot = session_v1.snapshot(
        TestbenchFreshness::Stale,
        Some(TestbenchStaleReason::ExternalChanges),
    );
    assert_eq!(stale_snapshot.freshness, TestbenchFreshness::Stale);
    assert_eq!(
        stale_snapshot.stale_reason,
        Some(TestbenchStaleReason::ExternalChanges)
    );

    // 5. Reload external sources on the EXACT same Workspace (no reopen), rebuild, and verify 62 F1 95 41 42 43 44.
    let reloaded = workspace
        .reload_external_sources(ExternalReloadMode::ReloadAll)
        .unwrap();
    assert_eq!(reloaded.reloaded_files, vec![app_rel]);
    assert!(!reloaded.kept_unsaved_edits);
    assert!(!workspace.inspect_external_changes().unwrap().has_changes);

    let plan_v2 = workspace.saved_integration_plan().unwrap();
    let catalog_v2 = TestbenchCatalog::from_plan(plan_v2.description());
    let gen_v2 = scratch.0.join("gen-v2");
    prepare_ecu_project_for_workspace(&workspace, &plan_v2, tooling::native_target(), false)
        .unwrap()
        .generate(&gen_v2)
        .unwrap();
    let build_v2 = scratch.0.join("build-v2");
    let binary_v2 = sealed_builds::host_batch(&gen_v2, &build_v2);

    let mut session_v2 = VirtualEcuSession::start(
        binary_v2,
        gen_v2,
        build_v2,
        "did-reload-v2".into(),
        catalog_v2,
        None,
    )
    .expect("start v2 virtual ECU session after reload and rebuild");
    let v2_turn = session_v2
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "22 F1 95".into(),
                label: Some("Read DID 0xF195 after external C reload".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("send UDS 22 F1 95 on v2");
    let v2_rsp = v2_turn.uds_response.expect("v2 UDS response");
    assert_eq!(v2_rsp.status, UdsResponseStatus::Positive);
    assert_eq!(v2_rsp.did, Some(0xF195));
    assert_eq!(
        v2_rsp.response_hex.as_deref(),
        Some("62 F1 95 41 42 43 44"),
        "reloaded and rebuilt virtual ECU must return updated DID 0xF195 bytes (ABCD)"
    );
    session_v2.stop().expect("stop v2 session cleanly");
}

#[test]
fn virtual_ecu_session_survives_long_idle_gaps_for_uds_and_can() {
    let scratch = Scratch::new();
    let plan = mainline::build(&mainline::single_component_sources())
        .unwrap_or_else(|issues| panic!("{issues:?}"));
    let (project, _) =
        mainline::single_component_project_from(&scratch.0, tooling::native_target(), &plan);
    let build_dir = scratch.0.join("host-batch-long-idle-build");
    let binary = sealed_builds::host_batch(&project, &build_dir);
    let catalog = TestbenchCatalog::from_plan(plan.description());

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
        .expect("diagnostic catalog")
        .dids
        .iter()
        .find(|d| !d.built_in)
        .expect("configured application DID")
        .did;
    let did_request_hex = format!("22 {:02X} {:02X}", app_did >> 8, app_did & 0xFF);

    let mut session = VirtualEcuSession::start(
        binary,
        project,
        build_dir,
        "long-idle-fp".into(),
        catalog,
        None,
    )
    .expect("start virtual ECU session");
    assert!(session.is_alive());

    // Idle > 2000 ms after startup before sending UDS and CAN turns.
    std::thread::sleep(std::time::Duration::from_millis(2500));

    let tp_turn = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "3E 00".into(),
                label: Some("TesterPresent after first long idle".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("UDS 3E 00 must succeed after 2500 ms idle");
    assert_eq!(
        tp_turn.uds_response.as_ref().map(|r| r.status),
        Some(UdsResponseStatus::Positive)
    );
    assert!(session.is_alive());

    let did_turn_1 = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: did_request_hex.clone(),
                label: Some("Read DID after first long idle".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("UDS 22 must succeed after 2500 ms idle");
    let did_rsp_1 = did_turn_1.uds_response.expect("first DID UDS response");
    assert_eq!(did_rsp_1.status, UdsResponseStatus::Positive);
    assert_eq!(did_rsp_1.did, Some(app_did));
    assert!(session.is_alive());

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
                typed_signal_values: BTreeMap::new(),
                raw_payload_hex: None,
                advance_ms: Some(1200),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("CAN stimulus must succeed after 2500 ms idle");
    assert!(can_turn.rejection.is_none(), "{:?}", can_turn.rejection);
    assert!(
        can_turn.new_traces.iter().any(|tr| {
            tr.direction == "Tx" && tr.signals.iter().any(|sig| sig.raw_value == 0x1234_5678)
        }),
        "expected echoed Tx signal 0x12345678 in {:?}",
        can_turn.new_traces
    );
    assert!(session.is_alive());

    // Second idle > 2000 ms followed by another UDS read + keep-alive.
    std::thread::sleep(std::time::Duration::from_millis(2500));

    let did_turn_2 = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: did_request_hex,
                label: Some("Read DID after second long idle".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("second UDS 22 must succeed after second 2500 ms idle");
    let did_rsp_2 = did_turn_2.uds_response.expect("second DID UDS response");
    assert_eq!(did_rsp_2.status, UdsResponseStatus::Positive);
    assert_eq!(did_rsp_2.did, Some(app_did));
    assert_eq!(did_rsp_2.did_decoded_u32, Some(0x1234_5678));
    assert!(session.is_alive());

    let tp_turn_2 = session
        .send_uds(
            &VirtualEcuUdsRequest {
                request_hex: "3E 00".into(),
                label: Some("TesterPresent after second long idle".into()),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("second UDS 3E 00 must succeed after second 2500 ms idle");
    assert_eq!(
        tp_turn_2.uds_response.as_ref().map(|r| r.status),
        Some(UdsResponseStatus::Positive)
    );
    assert!(session.is_alive());

    session
        .stop_gracefully_for_nv()
        .expect("clean virtual ECU shutdown must exit with code 0");
    assert!(!session.is_alive());
}
