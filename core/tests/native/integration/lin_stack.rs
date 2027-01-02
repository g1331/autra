//! Native E2E execution for LDF-imported LIN stack (ComM <-> LinSM <-> LinIf <-> LinTrcv/Lin).
use super::*;
use crate::support::lin_stack::{
    SAMPLE_LIN22_LDF, edit_lin_ecuc, full_lin_stack_variant, lin_stack_from_ldf,
    lin_stack_with_extra_frames,
};
use crate::support::mainline::{build, single_component_project_from};
use autosar_config_core::integration::testbench::{
    TestbenchFreshness, TestbenchLinReceptionStatus, TestbenchTraceKind,
    VirtualEcuLinClearSlaveResponseRequest, VirtualEcuLinModeRequest, VirtualEcuLinScheduleRequest,
    VirtualEcuLinSetSlaveResponseRequest, VirtualEcuLinWakeupRequest, VirtualEcuSession,
};

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn ldf_imported_lin_stack_comm_linsm_schedule_and_sleep_run_end_to_end() {
    run_staged_frames(full_lin_stack_variant(), 0, 0, 1);
}

#[test]
fn lin_stack_mrf_sorted_before_normal_tx() {
    run_staged_frames(
        lin_stack_from_ldf(&SAMPLE_LIN22_LDF.replace("BodyCmdFrame", "ZCmdFrame")),
        4,
        0,
        1,
    );
}

#[test]
fn lin_stack_first_tx_after_32_rx() {
    let mut sources = lin_stack_with_extra_frames(32, "WindowSlave");
    edit_lin_ecuc(&mut sources, |xml| {
        xml.replace(
            "LinIfTxPduId</DEFINITION-REF>\n                  <VALUE>0",
            "LinIfTxPduId</DEFINITION-REF>\n                  <VALUE>7",
        )
    });
    run_staged_frames(sources, 32, 7, 0);
}

fn run_staged_frames(
    sources: Vec<autosar_config_core::integration::InputSource>,
    index: usize,
    normal: u16,
    mrf: u16,
) {
    let scratch = Scratch::new();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let frames = &plan.description().lin.lin_if.as_ref().unwrap().channels[0].frames;
    assert_eq!((frames[index].pid, frames[index].tx_pdu_id), (0x50, normal));
    assert_eq!(
        frames.iter().find(|f| f.pid == 0x3c).unwrap().tx_pdu_id,
        mrf
    );
    if index == 32 {
        assert!(frames[..index].iter().all(|f| f.tx_buffer_slot.is_none()));
        assert_eq!(frames[index].tx_buffer_slot, Some(0));
    }
    let (project_dir, _) =
        single_component_project_from(&scratch.0, tooling::native_target(), &plan);
    let output_dir = scratch.0.join("build");
    let mut command = tooling::ecu_fixture_build_command(
        &project_dir,
        &output_dir,
        "test",
        Some(&fixture("os/lin_stack_main.c")),
    );
    command.arg("-Wl,--wrap=BswM_Init");
    let binary = os::finish_build(command, &output_dir);
    let output = os::run(&binary, &[]);
    assert!(
        output.contains("lin_stack_e2e: LDF+ComM+LinSM+LinIf+LinTrcv+Lin verified"),
        "{output}"
    );
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn virtual_ecu_session_lin_slave_response_checksum_error_clear_and_wakeup_e2e() {
    let scratch = Scratch::new();
    let plan = build(&full_lin_stack_variant()).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let (project_dir, _) =
        single_component_project_from(&scratch.0, tooling::native_target(), &plan);
    let build_dir = scratch.0.join("host-batch-lin-build");
    let binary = sealed_builds::host_batch(&project_dir, &build_dir);
    let catalog = autosar_config_core::integration::testbench::TestbenchCatalog::from_plan(
        plan.description(),
    );
    assert_eq!(catalog.protocol_version, "HostBatchV3");
    assert_eq!(catalog.lin_channels.len(), 1);
    let lin_ch = catalog.lin_channels[0].clone();
    let rx_frame = lin_ch
        .frames
        .iter()
        .find(|f| f.slave_response_supported && f.frame_id == 0x11)
        .expect("WindowStatusFrame 0x11")
        .clone();
    let normal_sched = lin_ch
        .schedules
        .iter()
        .find(|s| s.handle > 0 && s.name.contains("Normal"))
        .expect("NormalTable")
        .clone();

    let mut session = VirtualEcuSession::start(
        binary,
        project_dir,
        build_dir,
        "lin-e2e-fp".into(),
        catalog,
        None,
    )
    .expect("start LIN virtual ECU session");

    // 1. Request FULL_COM and NormalTable so master polls slots
    let mode_turn = session
        .lin_request_mode(
            &VirtualEcuLinModeRequest {
                channel_key: lin_ch.channel_key.clone(),
                comm_channel_id: lin_ch.comm_channel_id,
                full_com: true,
                advance_ms: Some(30),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("request FULL_COM");
    assert!(mode_turn.rejection.is_none(), "{:?}", mode_turn.rejection);

    let sched_turn = session
        .lin_request_schedule(
            &VirtualEcuLinScheduleRequest {
                channel_key: lin_ch.channel_key.clone(),
                comm_channel_id: lin_ch.comm_channel_id,
                schedule_handle: normal_sched.handle,
                advance_ms: Some(50),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("request NormalTable");
    assert!(sched_turn.rejection.is_none(), "{:?}", sched_turn.rejection);

    // 2. Without staged slave response -> Rx frame 0x11 observes RX_NO_RESPONSE (no fake bytes)
    let poll_no_resp = session
        .step(40, TestbenchFreshness::Fresh, None)
        .expect("step without response");
    assert!(
        poll_no_resp.new_traces.iter().any(|tr| {
            tr.kind == TestbenchTraceKind::Lin
                && tr.lin.as_ref().is_some_and(|l| {
                    l.frame_id == rx_frame.frame_id
                        && l.reception_status == TestbenchLinReceptionStatus::RxNoResponse
                        && !l.payload_valid
                })
        }),
        "expected RX_NO_RESPONSE for 0x11, got {:?}",
        poll_no_resp.new_traces
    );

    // 3. Stage valid slave response (advance_ms=0: must NOT fake a received frame), then step to poll
    let set_turn = session
        .lin_set_slave_response(
            &VirtualEcuLinSetSlaveResponseRequest {
                channel_key: lin_ch.channel_key.clone(),
                lin_channel_id: lin_ch.lin_channel_id,
                frame_id: rx_frame.frame_id,
                payload_hex: "5A A5".into(),
                corrupt_checksum: false,
                advance_ms: Some(0),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("set valid slave response");
    assert!(set_turn.rejection.is_none(), "{:?}", set_turn.rejection);
    assert!(
        set_turn.new_traces.is_empty(),
        "staging slave response must not fake a received frame: {:?}",
        set_turn.new_traces
    );
    let rx_ok_turn = session
        .step(40, TestbenchFreshness::Fresh, None)
        .expect("step after valid slave response");
    assert!(
        rx_ok_turn.new_traces.iter().any(|tr| {
            tr.kind == TestbenchTraceKind::Lin
                && tr.payload_hex == "5A A5"
                && tr.lin.as_ref().is_some_and(|l| {
                    l.frame_id == rx_frame.frame_id
                        && l.reception_status == TestbenchLinReceptionStatus::RxOk
                        && l.payload_valid
                        && l.schedule_handle == Some(normal_sched.handle)
                })
        }),
        "expected RX_OK 5A A5 for 0x11, got {:?}",
        rx_ok_turn.new_traces
    );

    // 4. Stage corrupted checksum -> next poll receives RX_ERROR with raw wire bytes & payload_valid=false
    let bad_turn = session
        .lin_set_slave_response(
            &VirtualEcuLinSetSlaveResponseRequest {
                channel_key: lin_ch.channel_key.clone(),
                lin_channel_id: lin_ch.lin_channel_id,
                frame_id: rx_frame.frame_id,
                payload_hex: "12 34".into(),
                corrupt_checksum: true,
                advance_ms: Some(0),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("set corrupted checksum response");
    assert!(bad_turn.rejection.is_none(), "{:?}", bad_turn.rejection);
    let rx_err_turn = session
        .step(40, TestbenchFreshness::Fresh, None)
        .expect("step after corrupted checksum");
    assert!(
        rx_err_turn.new_traces.iter().any(|tr| {
            tr.kind == TestbenchTraceKind::Lin
                && tr.lin.as_ref().is_some_and(|l| {
                    l.frame_id == rx_frame.frame_id
                        && l.reception_status == TestbenchLinReceptionStatus::RxError
                        && l.has_wire_bytes
                        && !l.payload_valid
                })
        }),
        "expected RX_ERROR for 0x11, got {:?}",
        rx_err_turn.new_traces
    );

    // 5. Clear slave response -> next poll returns to RX_NO_RESPONSE
    let clear_turn = session
        .lin_clear_slave_response(
            &VirtualEcuLinClearSlaveResponseRequest {
                channel_key: lin_ch.channel_key.clone(),
                lin_channel_id: lin_ch.lin_channel_id,
                frame_id: rx_frame.frame_id,
                advance_ms: Some(0),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("clear slave response");
    assert!(clear_turn.rejection.is_none(), "{:?}", clear_turn.rejection);
    let after_clear_turn = session
        .step(40, TestbenchFreshness::Fresh, None)
        .expect("step after clear");
    assert!(
        after_clear_turn.new_traces.iter().any(|tr| {
            tr.kind == TestbenchTraceKind::Lin
                && tr.lin.as_ref().is_some_and(|l| {
                    l.frame_id == rx_frame.frame_id
                        && l.reception_status == TestbenchLinReceptionStatus::RxNoResponse
                })
        }),
        "expected RX_NO_RESPONSE after clear, got {:?}",
        after_clear_turn.new_traces
    );

    // 6. Sleep (NO_COM) -> step -> wake-up pulse -> step -> wakes back up
    let sleep_turn = session
        .lin_request_mode(
            &VirtualEcuLinModeRequest {
                channel_key: lin_ch.channel_key.clone(),
                comm_channel_id: lin_ch.comm_channel_id,
                full_com: false,
                advance_ms: Some(0),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("request NO_COM sleep");
    assert!(sleep_turn.rejection.is_none(), "{:?}", sleep_turn.rejection);
    let sleep_step = session
        .step(60, TestbenchFreshness::Fresh, None)
        .expect("step into sleep");
    let sleep_state = sleep_step
        .snapshot
        .lin_channels
        .iter()
        .find(|s| s.lin_channel_id == lin_ch.lin_channel_id)
        .expect("LIN channel state");
    assert!(sleep_state.observed);
    assert!(
        sleep_state.lin_status == "LIN_CH_SLEEP" || sleep_state.linsm_mode == "LINSM_NO_COM",
        "expected sleep state, got {sleep_state:?}"
    );

    let wake_turn = session
        .lin_trigger_wakeup(
            &VirtualEcuLinWakeupRequest {
                channel_key: lin_ch.channel_key.clone(),
                lin_channel_id: lin_ch.lin_channel_id,
                advance_ms: Some(0),
            },
            TestbenchFreshness::Fresh,
            None,
        )
        .expect("trigger LIN wakeup pulse");
    assert!(wake_turn.rejection.is_none(), "{:?}", wake_turn.rejection);
    let wake_step = session
        .step(60, TestbenchFreshness::Fresh, None)
        .expect("step after wakeup");
    let awake_state = wake_step
        .snapshot
        .lin_channels
        .iter()
        .find(|s| s.lin_channel_id == lin_ch.lin_channel_id)
        .expect("LIN channel state after wakeup");
    assert!(awake_state.observed);
    assert_ne!(
        awake_state.lin_status, "LIN_CH_SLEEP",
        "expected channel woken from sleep, got {awake_state:?}"
    );

    session.stop().expect("stop LIN virtual ECU");
}
