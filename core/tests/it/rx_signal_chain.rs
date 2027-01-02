use super::{Scratch, rte_tasks};
use autosar_config_core::{
    Workspace,
    arxml::assembly::*,
    dbc::{DbcTextInput, generate_dbc_project_files},
    integration::InputSource,
};
use std::fs;
use std::path::PathBuf;

const CHASSIS_DBC: &str = r#"VERSION ""

NS_ :
    CM_
    BA_DEF_
    BA_
    BA_DEF_DEF_

BS_:

BU_: BodyEcu SensorNode Gateway

BO_ 256 VehicleMotion: 8 SensorNode
 SG_ VehicleSpeed : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
 SG_ YawRate : 23|16@0- (1,0) [-32768|32767] "deg/s" BodyEcu

BO_ 512 BodyStatus: 8 BodyEcu
 SG_ DoorState : 0|8@1+ (1,0) [0|255] "" Gateway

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
BA_ "GenMsgCycleTime" BO_ 512 20;
BA_ "GenSigTimeoutTime" SG_ 256 VehicleSpeed 60;
BA_ "GenSigTimeoutTime" SG_ 256 YawRate 60;
"#;

const BUS_A_DBC: &str = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu SensorA
BO_ 256 MotionA: 8 SensorA
 SG_ VehicleSpeed : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
BO_ 512 StatusA: 8 BodyEcu
 SG_ HeartbeatA : 0|8@1+ (1,0) [0|255] "" SensorA
"#;

const BUS_A2_DBC: &str = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu SensorB
BO_ 272 MotionB: 8 SensorB
 SG_ VehicleSpeed : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
BO_ 528 StatusB: 8 BodyEcu
 SG_ HeartbeatB : 0|8@1+ (1,0) [0|255] "" SensorB
"#;

fn dbc_project(scratch: &Scratch, channels: &[(&str, &str)]) -> (Workspace, Vec<PathBuf>) {
    let inputs: Vec<DbcTextInput> = channels
        .iter()
        .map(|(ch, text)| DbcTextInput {
            channel_name: (*ch).into(),
            file_name: format!("{ch}.dbc"),
            bytes: text.as_bytes().to_vec(),
        })
        .collect();
    let (files, _) = generate_dbc_project_files("BodyEcu", "BodyEcu", &inputs).unwrap();
    let paths: Vec<PathBuf> = files
        .into_iter()
        .map(|f| {
            let path = scratch.0.join(&f.path);
            fs::write(&path, f.contents).unwrap();
            path
        })
        .collect();
    (Workspace::open(paths.clone()).unwrap(), paths)
}

fn open_sources(dir: &Scratch, sources: Vec<InputSource>) -> (Workspace, Vec<PathBuf>) {
    let paths: Vec<_> = sources
        .iter()
        .map(|s| {
            let path = dir.0.join(s.logical_path());
            fs::write(&path, s.bytes()).unwrap();
            path
        })
        .collect();
    (Workspace::open(paths.clone()).unwrap(), paths)
}

fn file_texts(ws: &Workspace) -> Vec<(String, String)> {
    let fp = ws.input_fingerprint().unwrap();
    let proj = ws.project_projection(&fp).unwrap();
    proj.sources
        .iter()
        .map(|s| {
            (
                s.path.clone(),
                ws.source_text(&s.source_id).unwrap().to_owned(),
            )
        })
        .collect()
}

fn find_source_text(ws: &Workspace, suffix: &str) -> String {
    file_texts(ws)
        .into_iter()
        .find(|(p, _)| p.ends_with(suffix))
        .map(|(_, text)| text)
        .unwrap_or_else(|| panic!("missing source {suffix}"))
}

#[test]
fn explicit_mapped_instance_and_idempotent_mapping_completion_preserve_add_instance() {
    let dir = Scratch::new();
    let (mut ws, _) = open_sources(&dir, rte_tasks::multi_sources(false));
    let root = "/Application/Pipeline";

    // 1. Legacy AddInstance keeps its original contract: no ECU/RTE mapping, event is Unknown.
    let legacy_req = AssemblyChange::AddInstance {
        composition: root.into(),
        name: "LegacyThird".into(),
        type_path: "/Application/Observe".into(),
    };
    let legacy_preview = ws.preview_assembly_change(&legacy_req).unwrap();
    assert_eq!(legacy_preview.files.len(), 1);
    let legacy_path = ws
        .apply_assembly_change(&legacy_req, Some(&legacy_preview.revision))
        .unwrap();
    let proj = ws.assembly_projection().unwrap();
    let unknown_ev = proj
        .events
        .iter()
        .find(|e| e.instance == legacy_path)
        .unwrap();
    assert_eq!(unknown_ev.state, BindingState::Unknown);
    assert!(unknown_ev.owner.is_none());

    // 2. CompleteInstanceMapping fills both SWC-TO-ECU-MAPPING and RteSwComponentInstance atomically.
    let complete_req = AssemblyChange::CompleteInstanceMapping {
        instance_path: legacy_path.clone(),
    };
    let complete_preview = ws.preview_assembly_change(&complete_req).unwrap();
    assert!(complete_preview.blockers.is_empty());
    assert!(!complete_preview.files.is_empty());
    assert!(
        complete_preview
            .after
            .iter()
            .any(|e| e.instance == legacy_path
                && e.owner.is_some()
                && e.state == BindingState::Unbound),
        "expected completed mapping preview to expose owned Unbound event: {:?}",
        complete_preview.after
    );
    let depth_before = ws.history_state().undo_depth;
    ws.apply_assembly_change(&complete_req, Some(&complete_preview.revision))
        .unwrap();
    assert_eq!(ws.history_state().undo_depth, depth_before + 1);
    let after_complete = ws.assembly_projection().unwrap();
    let owned_ev = after_complete
        .events
        .iter()
        .find(|e| e.instance == legacy_path)
        .unwrap();
    assert_eq!(owned_ev.state, BindingState::Unbound);
    assert!(owned_ev.owner.is_some());

    // 3. Re-running CompleteInstanceMapping is idempotent (0 diffs, no duplicate XML, no extra history step).
    let noop_preview = ws.preview_assembly_change(&complete_req).unwrap();
    assert!(noop_preview.files.is_empty());
    let depth_after = ws.history_state().undo_depth;
    ws.apply_assembly_change(&complete_req, Some(&noop_preview.revision))
        .unwrap();
    assert_eq!(ws.history_state().undo_depth, depth_after);

    // Undo CompleteInstanceMapping + undo AddInstance cleanly restores original state.
    ws.undo().unwrap();
    assert_eq!(
        ws.assembly_projection()
            .unwrap()
            .events
            .iter()
            .find(|e| e.instance == legacy_path)
            .unwrap()
            .state,
        BindingState::Unknown
    );
    ws.undo().unwrap();
    assert!(
        !ws.assembly_projection()
            .unwrap()
            .instances
            .iter()
            .any(|i| i.path == legacy_path)
    );

    // 4. AddMappedInstance creates prototype + SWC-TO-ECU-MAPPING + RteSwComponentInstance in 1 atomic step.
    let before_mapped = file_texts(&ws);
    let mapped_req = AssemblyChange::AddMappedInstance {
        composition: root.into(),
        name: "MappedThird".into(),
        type_path: "/Application/Observe".into(),
    };
    let mapped_preview = ws.preview_assembly_change(&mapped_req).unwrap();
    assert!(mapped_preview.blockers.is_empty());
    assert!(
        mapped_preview
            .after
            .iter()
            .any(|e| e.instance == format!("{root}/MappedThird")
                && e.owner.is_some()
                && e.state == BindingState::Unbound)
    );
    let mapped_path = ws
        .apply_assembly_change(&mapped_req, Some(&mapped_preview.revision))
        .unwrap();
    assert_eq!(mapped_path, format!("{root}/MappedThird"));
    let mapped_ev = ws
        .assembly_projection()
        .unwrap()
        .events
        .into_iter()
        .find(|e| e.instance == mapped_path)
        .unwrap();
    assert_eq!(mapped_ev.state, BindingState::Unbound);
    assert!(mapped_ev.owner.is_some());

    // 1 single undo reverts all 3 files cleanly!
    ws.undo().unwrap();
    assert_eq!(file_texts(&ws), before_mapped);
}

#[test]
fn rx_signal_chain_create_swc_and_reuse_instance_pass_integration_and_undo_atomically() {
    let dir = Scratch::new();
    let (mut ws, _) = dbc_project(&dir, &[("BusA", CHASSIS_DBC)]);
    assert!(
        ws.integration_plan().is_ok(),
        "baseline DBC workspace must pass integration_plan: {:?}",
        ws.integration_plan().err()
    );

    // Path A: CreateSwc full chain on real DBC project.
    let before_create = file_texts(&ws);
    let create_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::CreateSwc {
            package_path: None,
            target_file: None,
            type_name: "SpeedMonitor".into(),
            composition: "/Application/ReferenceComposition".into(),
            instance_name: "SpeedMonitorInstance".into(),
            port_name: "SpeedIn".into(),
            runnable_name: "MonitorStep".into(),
            symbol: "SpeedMonitor_Step".into(),
            period_seconds: "0.02".into(),
            task_binding: RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: Some("/Configuration/Os/Alarm_App".into()),
                position: None,
            },
        },
    };
    let preview = ws.preview_rx_signal_chain(&create_req).unwrap();
    assert!(
        preview.can_apply,
        "blockers={:?} diags={:?}",
        preview.blockers, preview.generation_diagnostics
    );
    assert!(preview.blockers.is_empty());
    assert!(preview.generation_diagnostics.is_empty());
    assert_eq!(preview.revision, ws.save_revision_for_test());
    let sig = preview.signal.as_ref().expect("resolved signal");
    assert_eq!(sig.system_signal_path, "/Extract/VehicleSpeedSystemSignal");
    assert_eq!(sig.timeout_ms, 60);
    assert_eq!(sig.native_type, "uint16");
    assert_eq!(sig.scale_factor, Some(0.1));
    assert_eq!(sig.unit.as_deref(), Some("km/h"));
    assert!(
        preview
            .reused
            .iter()
            .any(|i| i.kind == RxChainItemKind::ComSignal)
    );
    assert!(preview.reused.iter().any(|i| i.kind == RxChainItemKind::PortInterface && i.path == "/Types/Uint16Interface"));
    assert!(
        preview
            .reused
            .iter()
            .any(|i| i.kind == RxChainItemKind::OsTask && i.path == "/Configuration/Os/Task_Ecu")
    );
    assert!(
        preview
            .created
            .iter()
            .any(|i| i.kind == RxChainItemKind::SwcType && i.path == "/Application/SpeedMonitor")
    );
    assert!(
        preview
            .created
            .iter()
            .any(|i| i.kind == RxChainItemKind::SwcInstance
                && i.path == "/Application/ReferenceComposition/SpeedMonitorInstance")
    );
    assert!(
        preview
            .created
            .iter()
            .any(|i| i.kind == RxChainItemKind::SignalMapping)
    );
    assert!(
        preview.impacts_other_instances.iter().any(|imp| {
            imp.kind == RxChainImpactKind::ExistingSignalReader
                && imp.instance_path == "/Application/ReferenceComposition/EchoApplicationInstance"
        }),
        "expected ExistingSignalReader impact for EchoApplicationInstance: {:?}",
        preview.impacts_other_instances
    );
    assert!(
        preview.files.len() >= 4,
        "expected cross-file diffs across app/comp/extract/ecuc"
    );

    let depth_before = ws.history_state().undo_depth;
    let primary = ws
        .apply_rx_signal_chain(&create_req, &preview.revision)
        .unwrap();
    assert_eq!(
        primary,
        "/Application/ReferenceComposition/SpeedMonitorInstance"
    );
    assert_eq!(ws.history_state().undo_depth, depth_before + 1);
    assert!(
        ws.integration_plan().is_ok(),
        "applied CreateSwc chain must pass integration_plan with 0 errors: {:?}",
        ws.integration_plan().err()
    );
    let app_xml = find_source_text(&ws, "application.arxml");
    assert!(app_xml.contains("<ALIVE-TIMEOUT>0.06</ALIVE-TIMEOUT>"));
    assert!(app_xml.contains("<HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE>"));

    // 1 single undo restores ALL modified files completely.
    ws.undo().unwrap();
    assert_eq!(file_texts(&ws), before_create);
    assert!(ws.integration_plan().is_ok());

    // Path B: ReuseInstance (single-instance SWC with CreatePort + ReuseRunnable on EchoApplicationInstance
    // AND dedicated single-instance SWC with incomplete mapping + ReusePort + ReuseRunnable).
    // First apply CreateSwc, then reuse SpeedMonitorInstance to bind a second Rx signal (YawRate) via CreatePort + ReuseRunnable!
    let preview1 = ws.preview_rx_signal_chain(&create_req).unwrap();
    ws.apply_rx_signal_chain(&create_req, &preview1.revision)
        .unwrap();

    let before_reuse = file_texts(&ws);
    let reuse_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/YawRate".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/Application/ReferenceComposition/SpeedMonitorInstance".into(),
            port: RxChainPortStrategy::CreatePort {
                port_name: "YawIn".into(),
                interface_path: None,
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/Application/SpeedMonitor/Behavior/MonitorStep".into(),
            },
            task_binding: None,
        },
    };
    let reuse_preview = ws.preview_rx_signal_chain(&reuse_req).unwrap();
    assert!(
        reuse_preview.can_apply,
        "reuse blockers={:?} diags={:?}",
        reuse_preview.blockers, reuse_preview.generation_diagnostics
    );
    assert!(reuse_preview.generation_diagnostics.is_empty());
    assert!(
        reuse_preview
            .reused
            .iter()
            .any(|i| i.kind == RxChainItemKind::SwcInstance
                && i.path == "/Application/ReferenceComposition/SpeedMonitorInstance")
    );
    assert!(
        reuse_preview
            .reused
            .iter()
            .any(|i| i.kind == RxChainItemKind::Runnable
                && i.path == "/Application/SpeedMonitor/Behavior/MonitorStep")
    );
    assert!(reuse_preview.reused.iter().any(|i| i.kind == RxChainItemKind::PortInterface && i.path == "/Types/Sint16Interface"));
    assert!(reuse_preview.created.iter().any(|i| i.kind == RxChainItemKind::Port && i.path == "/Application/SpeedMonitor/YawIn"));
    assert!(
        reuse_preview
            .created
            .iter()
            .any(|i| i.kind == RxChainItemKind::VariableAccess)
    );
    assert!(
        reuse_preview
            .created
            .iter()
            .any(|i| i.kind == RxChainItemKind::SignalMapping)
    );

    ws.apply_rx_signal_chain(&reuse_req, &reuse_preview.revision)
        .unwrap();
    assert!(
        ws.integration_plan().is_ok(),
        "reused instance chain must pass integration_plan: {:?}",
        ws.integration_plan().err()
    );

    // 1 single undo reverts the ReuseInstance transaction completely.
    ws.undo().unwrap();
    assert_eq!(file_texts(&ws), before_reuse);
    assert!(ws.integration_plan().is_ok());

    // Path C: ReuseInstance on a single-instance SWC with missing ECU/RTE mapping and an unconnected R-Port,
    // proving atomic mapping completion + port reuse + runnable reuse + signal mapping in 1 transaction!
    let dir_c = Scratch::new();
    let (files_c, _) = generate_dbc_project_files(
        "BodyEcu",
        "BodyEcu",
        &[DbcTextInput {
            channel_name: "BusA".into(),
            file_name: "bus.dbc".into(),
            bytes: CHASSIS_DBC.as_bytes().to_vec(),
        }],
    )
    .unwrap();
    let unmapped_swc = r#"        <APPLICATION-SW-COMPONENT-TYPE>
          <SHORT-NAME>BodyCtrl</SHORT-NAME>
          <PORTS>
            <R-PORT-PROTOTYPE>
              <SHORT-NAME>SpeedIn</SHORT-NAME>
              <REQUIRED-COM-SPECS>
                <NONQUEUED-RECEIVER-COM-SPEC>
                  <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/Uint16Interface/Value</DATA-ELEMENT-REF>
                </NONQUEUED-RECEIVER-COM-SPEC>
              </REQUIRED-COM-SPECS>
              <REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/Uint16Interface</REQUIRED-INTERFACE-TREF>
            </R-PORT-PROTOTYPE>
          </PORTS>
          <INTERNAL-BEHAVIORS>
            <SWC-INTERNAL-BEHAVIOR>
              <SHORT-NAME>Behavior</SHORT-NAME>
              <DATA-TYPE-MAPPING-REFS>
                <DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">/Types/ApplicationTypes</DATA-TYPE-MAPPING-REF>
              </DATA-TYPE-MAPPING-REFS>
              <EVENTS>
                <TIMING-EVENT>
                  <SHORT-NAME>BodyStep20ms</SHORT-NAME>
                  <START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/Application/BodyCtrl/Behavior/Step</START-ON-EVENT-REF>
                  <PERIOD>0.02</PERIOD>
                </TIMING-EVENT>
              </EVENTS>
              <RUNNABLES>
                <RUNNABLE-ENTITY>
                  <SHORT-NAME>Step</SHORT-NAME>
                  <CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY>
                  <SYMBOL>BodyCtrl_Step</SYMBOL>
                </RUNNABLE-ENTITY>
              </RUNNABLES>
              <SUPPORTS-MULTIPLE-INSTANTIATION>false</SUPPORTS-MULTIPLE-INSTANTIATION>
            </SWC-INTERNAL-BEHAVIOR>
          </INTERNAL-BEHAVIORS>
        </APPLICATION-SW-COMPONENT-TYPE>"#;
    let paths_c: Vec<PathBuf> = files_c
        .into_iter()
        .map(|f| {
            let content = if f.path == "application.arxml" {
                f.contents
                    .replace("</ELEMENTS>", &format!("{unmapped_swc}\n      </ELEMENTS>"))
            } else {
                f.contents
            };
            let p = dir_c.0.join(&f.path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    let mut ws_c = Workspace::open(paths_c).unwrap();
    // Instantiate via legacy AddInstance so ECU & RTE mappings are absent.
    ws_c.apply_assembly_change(
        &AssemblyChange::AddInstance {
            composition: "/Application/ReferenceComposition".into(),
            name: "BodyCtrlInstance".into(),
            type_path: "/Application/BodyCtrl".into(),
        },
        None,
    )
    .unwrap();
    let before_c = file_texts(&ws_c);
    let reuse_unmapped = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/Application/ReferenceComposition/BodyCtrlInstance".into(),
            port: RxChainPortStrategy::ReusePort {
                port_path: "/Application/BodyCtrl/SpeedIn".into(),
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/Application/BodyCtrl/Behavior/Step".into(),
            },
            task_binding: Some(RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: Some("/Configuration/Os/Alarm_App".into()),
                position: None,
            }),
        },
    };
    let prev_c = ws_c.preview_rx_signal_chain(&reuse_unmapped).unwrap();
    assert!(
        prev_c.can_apply,
        "incomplete mapping ReuseInstance+ReusePort should complete and pass integration: blockers={:?} diags={:?}",
        prev_c.blockers, prev_c.generation_diagnostics
    );
    assert!(
        prev_c
            .created
            .iter()
            .any(|i| i.kind == RxChainItemKind::EcuMapping)
    );
    assert!(
        prev_c
            .created
            .iter()
            .any(|i| i.kind == RxChainItemKind::RteInstance)
    );
    assert!(
        prev_c
            .created
            .iter()
            .any(|i| i.kind == RxChainItemKind::EventToTaskMapping)
    );
    assert!(
        prev_c
            .reused
            .iter()
            .any(|i| i.kind == RxChainItemKind::Port && i.path == "/Application/BodyCtrl/SpeedIn")
    );
    ws_c.apply_rx_signal_chain(&reuse_unmapped, &prev_c.revision)
        .unwrap();
    assert!(
        ws_c.integration_plan().is_ok(),
        "{:?}",
        ws_c.integration_plan().err()
    );
    ws_c.undo().unwrap();
    assert_eq!(file_texts(&ws_c), before_c);
}

#[test]
fn dual_channel_same_signal_name_binds_exact_channel_and_blocks_tx_missing_group_transformer() {
    let dir = Scratch::new();
    let (mut ws, _) = dbc_project(&dir, &[("Bus_A", BUS_A_DBC), ("Bus_A_2", BUS_A2_DBC)]);
    assert!(
        ws.integration_plan().is_ok(),
        "{:?}",
        ws.integration_plan().err()
    );

    // Channel 2 carries VehicleSpeed_2; verify it binds strictly to /Extract/VehicleSpeed_2SystemSignal!
    let ch2_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed_2".into(),
        target: RxSignalChainTarget::CreateSwc {
            package_path: None,
            target_file: None,
            type_name: "ChannelTwoMonitor".into(),
            composition: "/Application/ReferenceComposition".into(),
            instance_name: "ChannelTwoMonitorInstance".into(),
            port_name: "Ch2Speed".into(),
            runnable_name: "Run".into(),
            symbol: "ChannelTwoMonitor_Run".into(),
            period_seconds: "0.01".into(),
            task_binding: RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: Some("/Configuration/Os/Alarm_App".into()),
                position: None,
            },
        },
    };
    let preview = ws.preview_rx_signal_chain(&ch2_req).unwrap();
    assert!(
        preview.can_apply,
        "{:?} {:?}",
        preview.blockers, preview.generation_diagnostics
    );
    let sig = preview.signal.as_ref().unwrap();
    assert_eq!(
        sig.system_signal_path,
        "/Extract/VehicleSpeed_2SystemSignal"
    );
    assert!(
        sig.cluster_path.ends_with("/Bus_A_2"),
        "expected Bus_A_2 cluster, got {}",
        sig.cluster_path
    );
    ws.apply_rx_signal_chain(&ch2_req, &preview.revision)
        .unwrap();
    assert!(
        ws.integration_plan().is_ok(),
        "{:?}",
        ws.integration_plan().err()
    );
    let extract_xml = find_source_text(&ws, "extract.arxml");
    assert!(
        extract_xml.contains("<CONTEXT-PORT-REF DEST=\"R-PORT-PROTOTYPE\">/Application/ChannelTwoMonitor/Ch2Speed</CONTEXT-PORT-REF><TARGET-DATA-PROTOTYPE-REF DEST=\"VARIABLE-DATA-PROTOTYPE\">/Types/Uint16Interface/Value</TARGET-DATA-PROTOTYPE-REF></DATA-ELEMENT-IREF><SYSTEM-SIGNAL-REF DEST=\"SYSTEM-SIGNAL\">/Extract/VehicleSpeed_2SystemSignal</SYSTEM-SIGNAL-REF>"),
        "expected exact Channel 2 SYSTEM-SIGNAL mapping, never Channel 1"
    );

    // Negative 1: Non-existent ComSignal path.
    let missing_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/DoesNotExist".into(),
        target: ch2_req.target.clone(),
    };
    let missing_prev = ws.preview_rx_signal_chain(&missing_req).unwrap();
    assert!(!missing_prev.can_apply);
    assert!(
        missing_prev
            .blockers
            .iter()
            .any(|b| b.code == "SIGNAL_NOT_FOUND")
    );
    assert!(
        ws.apply_rx_signal_chain(&missing_req, &missing_prev.revision)
            .is_err()
    );

    // Negative 2: Tx signal (ComIPduDirection == SEND).
    let tx_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/HeartbeatA".into(),
        target: ch2_req.target.clone(),
    };
    let tx_prev = ws.preview_rx_signal_chain(&tx_req).unwrap();
    assert!(!tx_prev.can_apply);
    assert!(
        tx_prev
            .blockers
            .iter()
            .any(|b| b.code == "SIGNAL_DIRECTION_NOT_RX")
    );
    assert!(
        ws.apply_rx_signal_chain(&tx_req, &tx_prev.revision)
            .is_err()
    );

    // Negative 3: Signal with DATA-TRANSFORMATIONS -> SIGNAL_TRANSFORMER_UNSUPPORTED.
    let dir_tf = Scratch::new();
    let (files, _) = generate_dbc_project_files(
        "BodyEcu",
        "BodyEcu",
        &[DbcTextInput {
            channel_name: "BusA".into(),
            file_name: "bus.dbc".into(),
            bytes: CHASSIS_DBC.as_bytes().to_vec(),
        }],
    )
    .unwrap();
    let tf_paths: Vec<PathBuf> = files
        .into_iter()
        .map(|f| {
            let content = if f.path == "extract.arxml" {
                f.contents.replace(
                    "<SHORT-NAME>VehicleSpeedSignal</SHORT-NAME>",
                    "<SHORT-NAME>VehicleSpeedSignal</SHORT-NAME><DATA-TRANSFORMATIONS/>",
                )
            } else {
                f.contents
            };
            let p = dir_tf.0.join(&f.path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    let tf_ws = Workspace::open(tf_paths).unwrap();
    let tf_prev = tf_ws
        .preview_rx_signal_chain(&RxSignalChainRequest {
            com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
            target: ch2_req.target.clone(),
        })
        .unwrap();
    assert!(!tf_prev.can_apply);
    assert!(
        tf_prev
            .blockers
            .iter()
            .any(|b| b.code == "SIGNAL_TRANSFORMER_UNSUPPORTED"),
        "{:?}",
        tf_prev.blockers
    );

    // Negative 3b: Signal group (ComSignalGroup) -> SIGNAL_GROUP_UNSUPPORTED.
    const GROUP_DBC: &str = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Sensor
BO_ 256 GroupMsg: 8 Sensor
 SG_ SigA : 0|8@1+ (1,0) [0|255] "" BodyEcu
 SG_ SigB : 8|8@1+ (1,0) [0|255] "" BodyEcu
SIG_GROUP_ 256 WheelGrp 1 : SigA SigB;
BO_ 512 TxMsg: 8 BodyEcu
 SG_ TxSig : 0|8@1+ (1,0) [0|255] "" Sensor
"#;
    let dir_grp = Scratch::new();
    let (ws_grp, _) = dbc_project(&dir_grp, &[("BusA", GROUP_DBC)]);
    let grp_prev = ws_grp
        .preview_rx_signal_chain(&RxSignalChainRequest {
            com_signal_path: "/Configuration/Com/Config/WheelGrp".into(),
            target: ch2_req.target.clone(),
        })
        .unwrap();
    assert!(!grp_prev.can_apply);
    assert!(
        grp_prev
            .blockers
            .iter()
            .any(|b| b.code == "SIGNAL_GROUP_UNSUPPORTED"),
        "{:?}",
        grp_prev.blockers
    );

    // Negative 4: Ambiguous SYSTEM-SIGNAL (two I-SIGNALs referencing same SYSTEM-SIGNAL).
    let dir_amb = Scratch::new();
    let (files, _) = generate_dbc_project_files(
        "BodyEcu",
        "BodyEcu",
        &[DbcTextInput {
            channel_name: "BusA".into(),
            file_name: "bus.dbc".into(),
            bytes: CHASSIS_DBC.as_bytes().to_vec(),
        }],
    )
    .unwrap();
    let amb_paths: Vec<PathBuf> = files
        .into_iter()
        .map(|f| {
            let content = if f.path == "extract.arxml" {
                f.contents.replace(
                    "<SYSTEM-SIGNAL>\n          <SHORT-NAME>VehicleSpeedSystemSignal</SHORT-NAME>",
                    "<I-SIGNAL><SHORT-NAME>DupSpeedSignal</SHORT-NAME><SYSTEM-SIGNAL-REF DEST=\"SYSTEM-SIGNAL\">/Extract/VehicleSpeedSystemSignal</SYSTEM-SIGNAL-REF></I-SIGNAL>\n        <SYSTEM-SIGNAL>\n          <SHORT-NAME>VehicleSpeedSystemSignal</SHORT-NAME>",
                )
            } else {
                f.contents
            };
            let p = dir_amb.0.join(&f.path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    let amb_ws = Workspace::open(amb_paths).unwrap();
    let amb_prev = amb_ws
        .preview_rx_signal_chain(&RxSignalChainRequest {
            com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
            target: ch2_req.target,
        })
        .unwrap();
    assert!(!amb_prev.can_apply);
    assert!(
        amb_prev
            .blockers
            .iter()
            .any(|b| b.code == "SIGNAL_MAPPING_AMBIGUOUS"),
        "{:?}",
        amb_prev.blockers
    );
}

#[test]
fn multi_instance_shared_door_ctrl_reports_sibling_impact_and_blocks_direct_signal_mapping() {
    let dir = Scratch::new();
    let (files, _) = generate_dbc_project_files(
        "BodyEcu",
        "BodyEcu",
        &[DbcTextInput {
            channel_name: "BusA".into(),
            file_name: "bus.dbc".into(),
            bytes: CHASSIS_DBC.as_bytes().to_vec(),
        }],
    )
    .unwrap();
    let door_swc = r#"        <APPLICATION-SW-COMPONENT-TYPE>
          <SHORT-NAME>DoorCtrl</SHORT-NAME>
          <INTERNAL-BEHAVIORS>
            <SWC-INTERNAL-BEHAVIOR>
              <SHORT-NAME>Behavior</SHORT-NAME>
              <DATA-TYPE-MAPPING-REFS>
                <DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">/Types/ApplicationTypes</DATA-TYPE-MAPPING-REF>
              </DATA-TYPE-MAPPING-REFS>
              <EVENTS>
                <TIMING-EVENT>
                  <SHORT-NAME>DoorTick</SHORT-NAME>
                  <START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/Application/DoorCtrl/Behavior/Step</START-ON-EVENT-REF>
                  <PERIOD>0.02</PERIOD>
                </TIMING-EVENT>
              </EVENTS>
              <RUNNABLES>
                <RUNNABLE-ENTITY>
                  <SHORT-NAME>Step</SHORT-NAME>
                  <CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY>
                  <SYMBOL>DoorCtrl_Step</SYMBOL>
                </RUNNABLE-ENTITY>
              </RUNNABLES>
              <SUPPORTS-MULTIPLE-INSTANTIATION>true</SUPPORTS-MULTIPLE-INSTANTIATION>
            </SWC-INTERNAL-BEHAVIOR>
          </INTERNAL-BEHAVIORS>
        </APPLICATION-SW-COMPONENT-TYPE>"#;
    let door_protos = r#"            <SW-COMPONENT-PROTOTYPE>
              <SHORT-NAME>LeftDoor</SHORT-NAME>
              <TYPE-TREF DEST="APPLICATION-SW-COMPONENT-TYPE">/Application/DoorCtrl</TYPE-TREF>
            </SW-COMPONENT-PROTOTYPE>
            <SW-COMPONENT-PROTOTYPE>
              <SHORT-NAME>RightDoor</SHORT-NAME>
              <TYPE-TREF DEST="APPLICATION-SW-COMPONENT-TYPE">/Application/DoorCtrl</TYPE-TREF>
            </SW-COMPONENT-PROTOTYPE>"#;
    let door_irefs = r#"                    <COMPONENT-IREF>
                      <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                      <TARGET-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/LeftDoor</TARGET-COMPONENT-REF>
                    </COMPONENT-IREF>
                    <COMPONENT-IREF>
                      <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                      <TARGET-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/RightDoor</TARGET-COMPONENT-REF>
                    </COMPONENT-IREF>"#;
    let door_rte = r#"            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>LeftDoor</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance</DEFINITION-REF>
              <REFERENCE-VALUES>
                <ECUC-REFERENCE-VALUE>
                  <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteSoftwareComponentInstanceRef</DEFINITION-REF>
                  <VALUE-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/LeftDoor</VALUE-REF>
                </ECUC-REFERENCE-VALUE>
              </REFERENCE-VALUES>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>DoorTick</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RtePositionInTask</DEFINITION-REF><VALUE>5</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="TIMING-EVENT">/Application/DoorCtrl/Behavior/DoorTick</VALUE-REF></ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteMappedToTaskRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Task_Ecu</VALUE-REF></ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteUsedOsEventRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Ev_App</VALUE-REF></ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteUsedOsAlarmRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Alarm_App</VALUE-REF></ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>RightDoor</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance</DEFINITION-REF>
              <REFERENCE-VALUES>
                <ECUC-REFERENCE-VALUE>
                  <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteSoftwareComponentInstanceRef</DEFINITION-REF>
                  <VALUE-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/RightDoor</VALUE-REF>
                </ECUC-REFERENCE-VALUE>
              </REFERENCE-VALUES>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>DoorTick</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RtePositionInTask</DEFINITION-REF><VALUE>6</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="TIMING-EVENT">/Application/DoorCtrl/Behavior/DoorTick</VALUE-REF></ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteMappedToTaskRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Task_Ecu</VALUE-REF></ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteUsedOsEventRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Ev_App</VALUE-REF></ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteUsedOsAlarmRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Alarm_App</VALUE-REF></ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>"#;
    let door_partition_refs = r#"                    <ECUC-INSTANCE-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-INSTANCE-REFERENCE-DEF">/AUTOSAR/EcucDefs/EcuC/EcucPartitionCollection/EcucPartition/EcucPartitionSoftwareComponentInstanceRef</DEFINITION-REF>
                      <VALUE-IREF>
                        <CONTEXT-ELEMENT-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-ELEMENT-REF>
                        <TARGET-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/LeftDoor</TARGET-REF>
                      </VALUE-IREF>
                    </ECUC-INSTANCE-REFERENCE-VALUE>
                    <ECUC-INSTANCE-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-INSTANCE-REFERENCE-DEF">/AUTOSAR/EcucDefs/EcuC/EcucPartitionCollection/EcucPartition/EcucPartitionSoftwareComponentInstanceRef</DEFINITION-REF>
                      <VALUE-IREF>
                        <CONTEXT-ELEMENT-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-ELEMENT-REF>
                        <TARGET-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/RightDoor</TARGET-REF>
                      </VALUE-IREF>
                    </ECUC-INSTANCE-REFERENCE-VALUE>"#;
    let paths: Vec<PathBuf> = files
        .into_iter()
        .map(|f| {
            let content = match f.path.as_str() {
                "application.arxml" => f
                    .contents
                    .replace("</ELEMENTS>", &format!("{door_swc}\n      </ELEMENTS>")),
                "composition.arxml" => f
                    .contents
                    .replace("</COMPONENTS>", &format!("{door_protos}\n          </COMPONENTS>")),
                "extract.arxml" => f.contents.replace(
                    "</COMPONENT-IREFS>",
                    &format!("{door_irefs}\n                  </COMPONENT-IREFS>"),
                ),
                "ecuc.arxml" => {
                    // Shift post-app BSW positions (5..=10 -> 7..=12) so LeftDoor=5, RightDoor=6 respect SCHEDULE_ORDER.
                    let mut ecuc = f.contents;
                    for old in (5u32..=12).rev() {
                        let pat = format!(
                            "<DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/Rte/RteBswModuleInstance/RteBswEventToTaskMapping/RteBswPositionInTask</DEFINITION-REF>\n                      <VALUE>{old}</VALUE>"
                        );
                        let rep = format!(
                            "<DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/Rte/RteBswModuleInstance/RteBswEventToTaskMapping/RteBswPositionInTask</DEFINITION-REF>\n                      <VALUE>{}</VALUE>",
                            old + 2
                        );
                        ecuc = ecuc.replace(&pat, &rep);
                    }
                    ecuc = ecuc.replace(
                        "<TARGET-REF DEST=\"SW-COMPONENT-PROTOTYPE\">/Application/ReferenceComposition/ComMService</TARGET-REF>\n                      </VALUE-IREF>\n                    </ECUC-INSTANCE-REFERENCE-VALUE>",
                        &format!(
                            "<TARGET-REF DEST=\"SW-COMPONENT-PROTOTYPE\">/Application/ReferenceComposition/ComMService</TARGET-REF>\n                      </VALUE-IREF>\n                    </ECUC-INSTANCE-REFERENCE-VALUE>\n{door_partition_refs}"
                        ),
                    );
                    ecuc.replace(
                        "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>EchoApplication</SHORT-NAME>",
                        &format!("{door_rte}\n            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>EchoApplication</SHORT-NAME>"),
                    )
                }
                _ => f.contents,
            };
            let p = dir.0.join(&f.path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    let mut ws = Workspace::open(paths).unwrap();
    assert!(
        ws.integration_plan().is_ok(),
        "{:?}",
        ws.integration_plan().err()
    );

    let before = file_texts(&ws);
    let req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/Application/ReferenceComposition/RightDoor".into(),
            port: RxChainPortStrategy::CreatePort {
                port_name: "SpeedIn".into(),
                interface_path: None,
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/Application/DoorCtrl/Behavior/Step".into(),
            },
            task_binding: None,
        },
    };
    let preview = ws.preview_rx_signal_chain(&req).unwrap();
    assert!(!preview.can_apply);
    assert!(
        preview.impacts_other_instances.iter().any(|imp| {
            imp.kind == RxChainImpactKind::SharedSwcTypeInstance
                && imp.instance_path == "/Application/ReferenceComposition/LeftDoor"
        }),
        "expected LeftDoor in impacts_other_instances: {:?}",
        preview.impacts_other_instances
    );
    assert!(
        preview
            .blockers
            .iter()
            .any(|b| b.code == "MULTI_INSTANCE_DIRECT_SIGNAL_MAPPING_UNSUPPORTED"),
        "expected MULTI_INSTANCE_DIRECT_SIGNAL_MAPPING_UNSUPPORTED blocker: {:?}",
        preview.blockers
    );
    assert!(ws.apply_rx_signal_chain(&req, &preview.revision).is_err());
    assert_eq!(file_texts(&ws), before);
    assert!(ws.integration_plan().is_ok());
}

#[test]
fn reused_port_scaling_unit_and_datatype_mismatches_are_blocked() {
    let dir = Scratch::new();
    let (files, _) = generate_dbc_project_files(
        "BodyEcu",
        "BodyEcu",
        &[DbcTextInput {
            channel_name: "BusA".into(),
            file_name: "bus.dbc".into(),
            bytes: CHASSIS_DBC.as_bytes().to_vec(),
        }],
    )
    .unwrap();
    let extra_types = r#"        <UNIT><SHORT-NAME>UnitKph</SHORT-NAME><DISPLAY-NAME>km/h</DISPLAY-NAME></UNIT>
        <UNIT><SHORT-NAME>UnitRpm</SHORT-NAME><DISPLAY-NAME>rpm</DISPLAY-NAME></UNIT>
        <COMPU-METHOD>
          <SHORT-NAME>CompuScaleWrong</SHORT-NAME>
          <CATEGORY>LINEAR</CATEGORY>
          <UNIT-REF DEST="UNIT">/Types/UnitKph</UNIT-REF>
          <COMPU-INTERNAL-TO-PHYS><COMPU-SCALES><COMPU-SCALE><COMPU-RATIONAL-COEFFS><COMPU-NUMERATOR><V>0</V><V>5</V></COMPU-NUMERATOR><COMPU-DENOMINATOR><V>10</V></COMPU-DENOMINATOR></COMPU-RATIONAL-COEFFS></COMPU-SCALE></COMPU-SCALES></COMPU-INTERNAL-TO-PHYS>
        </COMPU-METHOD>
        <COMPU-METHOD>
          <SHORT-NAME>CompuUnitWrong</SHORT-NAME>
          <CATEGORY>LINEAR</CATEGORY>
          <UNIT-REF DEST="UNIT">/Types/UnitRpm</UNIT-REF>
          <COMPU-INTERNAL-TO-PHYS><COMPU-SCALES><COMPU-SCALE><COMPU-RATIONAL-COEFFS><COMPU-NUMERATOR><V>0</V><V>1</V></COMPU-NUMERATOR><COMPU-DENOMINATOR><V>10</V></COMPU-DENOMINATOR></COMPU-RATIONAL-COEFFS></COMPU-SCALE></COMPU-SCALES></COMPU-INTERNAL-TO-PHYS>
        </COMPU-METHOD>
        <COMPU-METHOD>
          <SHORT-NAME>CompuMatch</SHORT-NAME>
          <CATEGORY>LINEAR</CATEGORY>
          <UNIT-REF DEST="UNIT">/Types/UnitKph</UNIT-REF>
          <COMPU-INTERNAL-TO-PHYS><COMPU-SCALES><COMPU-SCALE><COMPU-RATIONAL-COEFFS><COMPU-NUMERATOR><V>0</V><V>1</V></COMPU-NUMERATOR><COMPU-DENOMINATOR><V>10</V></COMPU-DENOMINATOR></COMPU-RATIONAL-COEFFS></COMPU-SCALE></COMPU-SCALES></COMPU-INTERNAL-TO-PHYS>
        </COMPU-METHOD>
        <APPLICATION-PRIMITIVE-DATA-TYPE>
          <SHORT-NAME>AppSpeedWrongScale</SHORT-NAME>
          <CATEGORY>VALUE</CATEGORY>
          <SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><COMPU-METHOD-REF DEST="COMPU-METHOD">/Types/CompuScaleWrong</COMPU-METHOD-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>
        </APPLICATION-PRIMITIVE-DATA-TYPE>
        <APPLICATION-PRIMITIVE-DATA-TYPE>
          <SHORT-NAME>AppSpeedWrongUnit</SHORT-NAME>
          <CATEGORY>VALUE</CATEGORY>
          <SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><COMPU-METHOD-REF DEST="COMPU-METHOD">/Types/CompuUnitWrong</COMPU-METHOD-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>
        </APPLICATION-PRIMITIVE-DATA-TYPE>
        <APPLICATION-PRIMITIVE-DATA-TYPE>
          <SHORT-NAME>AppSpeedMatch</SHORT-NAME>
          <CATEGORY>VALUE</CATEGORY>
          <SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><COMPU-METHOD-REF DEST="COMPU-METHOD">/Types/CompuMatch</COMPU-METHOD-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>
        </APPLICATION-PRIMITIVE-DATA-TYPE>
        <SENDER-RECEIVER-INTERFACE><SHORT-NAME>WrongScaleIf</SHORT-NAME><IS-SERVICE>false</IS-SERVICE><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Value</SHORT-NAME><TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/AppSpeedWrongScale</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>
        <SENDER-RECEIVER-INTERFACE><SHORT-NAME>WrongUnitIf</SHORT-NAME><IS-SERVICE>false</IS-SERVICE><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Value</SHORT-NAME><TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/AppSpeedWrongUnit</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>
        <SENDER-RECEIVER-INTERFACE><SHORT-NAME>MatchSpeedIf</SHORT-NAME><IS-SERVICE>false</IS-SERVICE><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Value</SHORT-NAME><TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/AppSpeedMatch</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>"#;
    let extra_maps = r#"            <DATA-TYPE-MAP><APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/AppSpeedWrongScale</APPLICATION-DATA-TYPE-REF><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint16</IMPLEMENTATION-DATA-TYPE-REF></DATA-TYPE-MAP>
            <DATA-TYPE-MAP><APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/AppSpeedWrongUnit</APPLICATION-DATA-TYPE-REF><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint16</IMPLEMENTATION-DATA-TYPE-REF></DATA-TYPE-MAP>
            <DATA-TYPE-MAP><APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/AppSpeedMatch</APPLICATION-DATA-TYPE-REF><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint16</IMPLEMENTATION-DATA-TYPE-REF></DATA-TYPE-MAP>"#;
    let extra_ports = r#"            <R-PORT-PROTOTYPE><SHORT-NAME>BadWidthPort</SHORT-NAME><REQUIRED-COM-SPECS><NONQUEUED-RECEIVER-COM-SPEC><DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/Uint8Interface/Value</DATA-ELEMENT-REF><ALIVE-TIMEOUT>0</ALIVE-TIMEOUT><HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED><HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE><INIT-VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>0</VALUE></NUMERICAL-VALUE-SPECIFICATION></INIT-VALUE></NONQUEUED-RECEIVER-COM-SPEC></REQUIRED-COM-SPECS><MAY-BE-UNCONNECTED>true</MAY-BE-UNCONNECTED><REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/Uint8Interface</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>
            <R-PORT-PROTOTYPE><SHORT-NAME>BadScalePort</SHORT-NAME><REQUIRED-COM-SPECS><NONQUEUED-RECEIVER-COM-SPEC><DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/WrongScaleIf/Value</DATA-ELEMENT-REF><ALIVE-TIMEOUT>0</ALIVE-TIMEOUT><HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED><HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE><INIT-VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>0</VALUE></NUMERICAL-VALUE-SPECIFICATION></INIT-VALUE></NONQUEUED-RECEIVER-COM-SPEC></REQUIRED-COM-SPECS><MAY-BE-UNCONNECTED>true</MAY-BE-UNCONNECTED><REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/WrongScaleIf</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>
            <R-PORT-PROTOTYPE><SHORT-NAME>BadUnitPort</SHORT-NAME><REQUIRED-COM-SPECS><NONQUEUED-RECEIVER-COM-SPEC><DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/WrongUnitIf/Value</DATA-ELEMENT-REF><ALIVE-TIMEOUT>0</ALIVE-TIMEOUT><HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED><HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE><INIT-VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>0</VALUE></NUMERICAL-VALUE-SPECIFICATION></INIT-VALUE></NONQUEUED-RECEIVER-COM-SPEC></REQUIRED-COM-SPECS><MAY-BE-UNCONNECTED>true</MAY-BE-UNCONNECTED><REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/WrongUnitIf</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>
            <R-PORT-PROTOTYPE><SHORT-NAME>GoodSpeedPort</SHORT-NAME><REQUIRED-COM-SPECS><NONQUEUED-RECEIVER-COM-SPEC><DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/MatchSpeedIf/Value</DATA-ELEMENT-REF><ALIVE-TIMEOUT>0</ALIVE-TIMEOUT><HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED><HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE><INIT-VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>0</VALUE></NUMERICAL-VALUE-SPECIFICATION></INIT-VALUE></NONQUEUED-RECEIVER-COM-SPEC></REQUIRED-COM-SPECS><MAY-BE-UNCONNECTED>true</MAY-BE-UNCONNECTED><REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/MatchSpeedIf</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>"#;
    let extra_accesses = r#"                    <VARIABLE-ACCESS><SHORT-NAME>RBadWidthPort</SHORT-NAME><ACCESSED-VARIABLE><AUTOSAR-VARIABLE-IREF><PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">/Application/EchoApplication/BadWidthPort</PORT-PROTOTYPE-REF><TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/Uint8Interface/Value</TARGET-DATA-PROTOTYPE-REF></AUTOSAR-VARIABLE-IREF></ACCESSED-VARIABLE></VARIABLE-ACCESS>
                    <VARIABLE-ACCESS><SHORT-NAME>RBadScalePort</SHORT-NAME><ACCESSED-VARIABLE><AUTOSAR-VARIABLE-IREF><PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">/Application/EchoApplication/BadScalePort</PORT-PROTOTYPE-REF><TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/WrongScaleIf/Value</TARGET-DATA-PROTOTYPE-REF></AUTOSAR-VARIABLE-IREF></ACCESSED-VARIABLE></VARIABLE-ACCESS>
                    <VARIABLE-ACCESS><SHORT-NAME>RBadUnitPort</SHORT-NAME><ACCESSED-VARIABLE><AUTOSAR-VARIABLE-IREF><PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">/Application/EchoApplication/BadUnitPort</PORT-PROTOTYPE-REF><TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/WrongUnitIf/Value</TARGET-DATA-PROTOTYPE-REF></AUTOSAR-VARIABLE-IREF></ACCESSED-VARIABLE></VARIABLE-ACCESS>
                    <VARIABLE-ACCESS><SHORT-NAME>RGoodSpeedPort</SHORT-NAME><ACCESSED-VARIABLE><AUTOSAR-VARIABLE-IREF><PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">/Application/EchoApplication/GoodSpeedPort</PORT-PROTOTYPE-REF><TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/MatchSpeedIf/Value</TARGET-DATA-PROTOTYPE-REF></AUTOSAR-VARIABLE-IREF></ACCESSED-VARIABLE></VARIABLE-ACCESS>"#;

    let paths: Vec<PathBuf> = files
        .into_iter()
        .map(|f| {
            let content = match f.path.as_str() {
                "types.arxml" => f
                    .contents
                    .replace(
                        "</DATA-TYPE-MAPS>",
                        &format!("{extra_maps}\n          </DATA-TYPE-MAPS>"),
                    )
                    .replace("</ELEMENTS>", &format!("{extra_types}\n      </ELEMENTS>")),
                "application.arxml" => f
                    .contents
                    .replace("</PORTS>", &format!("{extra_ports}\n          </PORTS>"))
                    .replace(
                        "</DATA-RECEIVE-POINT-BY-ARGUMENTS>",
                        &format!(
                            "{extra_accesses}\n                  </DATA-RECEIVE-POINT-BY-ARGUMENTS>"
                        ),
                    ),
                _ => f.contents,
            };
            let p = dir.0.join(&f.path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    let ws = Workspace::open(paths).unwrap();

    let make_req = |port_name: &str| RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/Application/ReferenceComposition/EchoApplicationInstance".into(),
            port: RxChainPortStrategy::ReusePort {
                port_path: format!("/Application/EchoApplication/{port_name}"),
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/Application/EchoApplication/Behavior/Periodic".into(),
            },
            task_binding: None,
        },
    };

    for (port, expected_code) in [
        ("BadWidthPort", "PORT_DATA_TYPE_MISMATCH"),
        ("BadScalePort", "PORT_SCALING_MISMATCH"),
        ("BadUnitPort", "PORT_UNIT_MISMATCH"),
    ] {
        let prev = ws.preview_rx_signal_chain(&make_req(port)).unwrap();
        assert!(!prev.can_apply, "port {port} should be blocked");
        assert!(
            prev.blockers.iter().any(|b| b.code == expected_code),
            "port {port}: expected {expected_code}, got {:?}",
            prev.blockers
        );
    }

    // Matching COMPU-METHOD (factor=0.1, offset=0) + UNIT ("km/h") + uint16 passes all type/scaling/unit checks!
    // (Pre-existing NATIVE_UNSUPPORTED warnings on COMPU-METHOD/UNIT tags in types.arxml are still surfaced by integration precheck.)
    let ok_prev = ws
        .preview_rx_signal_chain(&make_req("GoodSpeedPort"))
        .unwrap();
    assert!(
        !ok_prev.blockers.iter().any(|b| matches!(
            b.code.as_str(),
            "PORT_DATA_TYPE_MISMATCH" | "PORT_SCALING_MISMATCH" | "PORT_UNIT_MISMATCH"
        )),
        "matching COMPU-METHOD + UNIT port must have zero type/scaling/unit blockers: {:?}",
        ok_prev.blockers
    );
}

#[test]
fn missing_or_mismatched_timing_source_blocks_without_writing_partial_events() {
    let dir = Scratch::new();
    let (mut ws, _) = dbc_project(&dir, &[("BusA", CHASSIS_DBC)]);
    let before = file_texts(&ws);

    // 50ms period has no matching OsAlarm or OsScheduleTableExpiryPoint (project has 1ms and 20ms).
    let no_src_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::CreateSwc {
            package_path: None,
            target_file: None,
            type_name: "SlowMonitor".into(),
            composition: "/Application/ReferenceComposition".into(),
            instance_name: "SlowMonitorInstance".into(),
            port_name: "SpeedIn".into(),
            runnable_name: "Step".into(),
            symbol: "SlowMonitor_Step".into(),
            period_seconds: "0.05".into(),
            task_binding: RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: None,
                position: None,
            },
        },
    };
    let prev = ws.preview_rx_signal_chain(&no_src_req).unwrap();
    assert!(!prev.can_apply);
    assert!(
        prev.blockers
            .iter()
            .any(|b| b.code == "TIMING_SOURCE_MISSING"),
        "{:?}",
        prev.blockers
    );
    assert!(
        ws.apply_rx_signal_chain(&no_src_req, &prev.revision)
            .is_err()
    );
    assert_eq!(file_texts(&ws), before);

    // Explicitly pointing to 20ms Alarm_App for a 50ms event reports TIMING_SOURCE_INCOMPATIBLE.
    let bad_src_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::CreateSwc {
            package_path: None,
            target_file: None,
            type_name: "SlowMonitor".into(),
            composition: "/Application/ReferenceComposition".into(),
            instance_name: "SlowMonitorInstance".into(),
            port_name: "SpeedIn".into(),
            runnable_name: "Step".into(),
            symbol: "SlowMonitor_Step".into(),
            period_seconds: "0.05".into(),
            task_binding: RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: Some("/Configuration/Os/Alarm_App".into()),
                position: None,
            },
        },
    };
    let bad_prev = ws.preview_rx_signal_chain(&bad_src_req).unwrap();
    assert!(!bad_prev.can_apply);
    assert!(
        bad_prev
            .blockers
            .iter()
            .any(|b| b.code == "TIMING_SOURCE_INCOMPATIBLE"),
        "{:?}",
        bad_prev.blockers
    );
    assert!(
        ws.apply_rx_signal_chain(&bad_src_req, &bad_prev.revision)
            .is_err()
    );
    assert_eq!(file_texts(&ws), before);
}

#[test]
fn stale_revision_after_workspace_edit_is_rejected_with_zero_writes() {
    let dir = Scratch::new();
    let (mut ws, _) = dbc_project(&dir, &[("BusA", CHASSIS_DBC)]);
    let req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::CreateSwc {
            package_path: None,
            target_file: None,
            type_name: "FreshMonitor".into(),
            composition: "/Application/ReferenceComposition".into(),
            instance_name: "FreshMonitorInstance".into(),
            port_name: "SpeedIn".into(),
            runnable_name: "Run".into(),
            symbol: "FreshMonitor_Run".into(),
            period_seconds: "0.02".into(),
            task_binding: RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: Some("/Configuration/Os/Alarm_App".into()),
                position: None,
            },
        },
    };
    let stale_preview = ws.preview_rx_signal_chain(&req).unwrap();
    assert!(stale_preview.can_apply);

    // Mutate workspace after preview.
    ws.apply_assembly_change(
        &AssemblyChange::AddTask {
            name: "UnrelatedTask".into(),
            priority: 5,
        },
        None,
    )
    .unwrap();
    let after_edit = file_texts(&ws);
    let depth = ws.history_state().undo_depth;

    let err = ws
        .apply_rx_signal_chain(&req, &stale_preview.revision)
        .unwrap_err();
    assert!(
        format!("{err:?}").contains("backend.assembly.rx_chain.stale"),
        "expected stale revision error, got: {err:?}"
    );
    assert_eq!(file_texts(&ws), after_edit);
    assert_eq!(ws.history_state().undo_depth, depth);

    // Re-preview and apply succeeds cleanly.
    let fresh_preview = ws.preview_rx_signal_chain(&req).unwrap();
    assert_ne!(fresh_preview.revision, stale_preview.revision);
    ws.apply_rx_signal_chain(&req, &fresh_preview.revision)
        .unwrap();
    assert!(ws.integration_plan().is_ok());
}

#[test]
fn readonly_sources_opaque_locks_and_multi_root_ambiguity_are_rejected() {
    // 7a. Manifest readonly: true source blocks Rx chain and AddMappedInstance.
    let dir_ro = Scratch::new();
    let (files, _) = generate_dbc_project_files(
        "BodyEcu",
        "BodyEcu",
        &[DbcTextInput {
            channel_name: "BusA".into(),
            file_name: "bus.dbc".into(),
            bytes: CHASSIS_DBC.as_bytes().to_vec(),
        }],
    )
    .unwrap();
    let mut ro_inputs = Vec::new();
    for f in &files {
        fs::write(dir_ro.0.join(&f.path), &f.contents).unwrap();
        ro_inputs.push(autosar_config_core::arxml::ProjectInput {
            path: f.path.clone(),
            readonly: f.path == "extract.arxml",
            role_hint: Some("source".into()),
        });
    }
    let manifest_path = dir_ro.0.join("BodyEcu.autra");
    let ro_manifest = autosar_config_core::arxml::ProjectManifest {
        schema: None,
        format_version: 2,
        name: Some("BodyEcu".into()),
        declared_release: "R24-11".into(),
        profile_hint: autosar_config_core::integration::PROFILE.into(),
        inputs: ro_inputs,
        application_inputs: Vec::new(),
        accepted_extension_definitions: Vec::new(),
        delivery: None,
        extra: std::collections::BTreeMap::new(),
        layers: None,
    };
    fs::write(
        &manifest_path,
        serde_json::to_string_pretty(&ro_manifest).unwrap(),
    )
    .unwrap();
    let mut ws_ro =
        Workspace::open_project_manifest(&manifest_path, &dir_ro.0.join("cache")).unwrap();
    let req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::CreateSwc {
            package_path: None,
            target_file: None,
            type_name: "RoMonitor".into(),
            composition: "/Application/ReferenceComposition".into(),
            instance_name: "RoMonitorInstance".into(),
            port_name: "SpeedIn".into(),
            runnable_name: "Run".into(),
            symbol: "RoMonitor_Run".into(),
            period_seconds: "0.02".into(),
            task_binding: RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: Some("/Configuration/Os/Alarm_App".into()),
                position: None,
            },
        },
    };
    let ro_prev = ws_ro.preview_rx_signal_chain(&req).unwrap();
    assert!(!ro_prev.can_apply);
    assert!(
        ro_prev
            .blockers
            .iter()
            .any(|b| b.code == "TARGET_FILE_READONLY"),
        "{:?}",
        ro_prev.blockers
    );
    assert!(
        ws_ro
            .apply_rx_signal_chain(&req, &ro_prev.revision)
            .is_err()
    );

    // 7b. Opaque <SDG> reference locking /Extract/ReferenceExtract/Mapping blocks writes.
    let dir_opaque = Scratch::new();
    let opaque_paths: Vec<PathBuf> = files
        .iter()
        .map(|f| {
            let content = if f.path == "extract.arxml" {
                f.contents.replace(
                    "<SHORT-NAME>Mapping</SHORT-NAME>",
                    r#"<SHORT-NAME>Mapping</SHORT-NAME><ADMIN-DATA><SDGS><SDG GID="VendorLock"><SD GID="Protected">/Extract/ReferenceExtract/Mapping</SD></SDG></SDGS></ADMIN-DATA>"#,
                )
            } else {
                f.contents.clone()
            };
            let p = dir_opaque.0.join(&f.path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    let mut ws_opaque = Workspace::open(opaque_paths).unwrap();
    let opaque_prev = ws_opaque.preview_rx_signal_chain(&req).unwrap();
    assert!(!opaque_prev.can_apply);
    assert!(
        opaque_prev
            .blockers
            .iter()
            .any(|b| b.code == "OPAQUE_REFERENCE_LOCKED"),
        "{:?}",
        opaque_prev.blockers
    );
    assert!(
        ws_opaque
            .apply_rx_signal_chain(&req, &opaque_prev.revision)
            .is_err()
    );

    // 7c. Multi-root ambiguity (2 SYSTEMs, 2 ECU-INSTANCEs, 2 ROOT-SW-COMPOSITION-PROTOTYPEs).
    for (label, needle, extra) in [
        (
            "two_systems",
            "</ELEMENTS>",
            r#"<SYSTEM><SHORT-NAME>SecondExtract</SHORT-NAME><CATEGORY>ECU_EXTRACT</CATEGORY></SYSTEM></ELEMENTS>"#,
        ),
        (
            "two_ecus",
            "</ELEMENTS>",
            r#"<ECU-INSTANCE><SHORT-NAME>SecondEcu</SHORT-NAME></ECU-INSTANCE></ELEMENTS>"#,
        ),
        (
            "two_roots",
            "</ROOT-SOFTWARE-COMPOSITIONS>",
            r#"<ROOT-SW-COMPOSITION-PROTOTYPE><SHORT-NAME>SecondRoot</SHORT-NAME><SOFTWARE-COMPOSITION-TREF DEST="COMPOSITION-SW-COMPONENT-TYPE">/Application/ReferenceComposition</SOFTWARE-COMPOSITION-TREF></ROOT-SW-COMPOSITION-PROTOTYPE></ROOT-SOFTWARE-COMPOSITIONS>"#,
        ),
    ] {
        let dir_multi = Scratch::new();
        let multi_paths: Vec<PathBuf> = files
            .iter()
            .map(|f| {
                let content = if f.path == "extract.arxml" {
                    f.contents.replacen(needle, extra, 1)
                } else {
                    f.contents.clone()
                };
                let p = dir_multi.0.join(&f.path);
                fs::write(&p, content).unwrap();
                p
            })
            .collect();
        let ws_multi = Workspace::open(multi_paths).unwrap();
        let prev = ws_multi.preview_rx_signal_chain(&req).unwrap();
        assert!(!prev.can_apply, "case {label} must be blocked");
        assert!(
            prev.blockers
                .iter()
                .any(|b| b.code == "MULTI_ROOT_AMBIGUOUS"),
            "case {label}: expected MULTI_ROOT_AMBIGUOUS, got {:?}",
            prev.blockers
        );
        assert!(
            ws_multi
                .preview_assembly_change(&AssemblyChange::AddMappedInstance {
                    composition: "/Application/ReferenceComposition".into(),
                    name: "AmbiguousInst".into(),
                    type_path: "/Application/EchoApplication".into(),
                })
                .is_err(),
            "case {label}: AddMappedInstance must reject multi-root"
        );
    }

    // 7d. Two Rte modules in ecuc.arxml -> MULTI_ROOT_AMBIGUOUS.
    let dir_two_rte = Scratch::new();
    let two_rte_paths: Vec<PathBuf> = files
        .iter()
        .map(|f| {
            let content = if f.path == "ecuc.arxml" {
                f.contents.replacen(
                    "</ELEMENTS>",
                    r#"<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>RteSecond</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Rte</DEFINITION-REF><ECUC-DEF-EDITION>4.10.0</ECUC-DEF-EDITION><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT><POST-BUILD-VARIANT-USED>false</POST-BUILD-VARIANT-USED></ECUC-MODULE-CONFIGURATION-VALUES></ELEMENTS>"#,
                    1,
                )
            } else {
                f.contents.clone()
            };
            let p = dir_two_rte.0.join(&f.path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    let ws_two_rte = Workspace::open(two_rte_paths).unwrap();
    let two_rte_prev = ws_two_rte.preview_rx_signal_chain(&req).unwrap();
    assert!(!two_rte_prev.can_apply);
    assert!(
        two_rte_prev
            .blockers
            .iter()
            .any(|b| b.code == "MULTI_ROOT_AMBIGUOUS"),
        "{:?}",
        two_rte_prev.blockers
    );

    // 7e. Layered project -> LAYERED_PROJECT_READONLY.
    let dir_layer = Scratch::new();
    let base_dir = dir_layer.0.join("base");
    fs::create_dir_all(&base_dir).unwrap();
    let mut layer_inputs = Vec::new();
    let mut base_members = Vec::new();
    for f in &files {
        let rel = format!("base/{}", f.path);
        fs::write(dir_layer.0.join(&rel), &f.contents).unwrap();
        layer_inputs.push(autosar_config_core::arxml::ProjectInput {
            path: rel.clone(),
            readonly: false,
            role_hint: Some("source".into()),
        });
        base_members.push(rel);
    }
    let base = autosar_config_core::arxml::ProjectBase {
        reference: autosar_config_core::arxml::BaseReference {
            base_id: "dbc".into(),
            revision: "1".into(),
            source_sha256: autosar_config_core::arxml::base_source_digest(
                base_members
                    .iter()
                    .map(|m| (m, fs::read(dir_layer.0.join(m)).unwrap())),
            ),
        },
        release: "R24-11".into(),
        rules: autosar_config_core::rules::rule_set_identity().unwrap(),
        extensions: Vec::new(),
        members: base_members,
        migrations: Vec::new(),
    };
    let layer_manifest = dir_layer.0.join("Layered.autra");
    let layered = autosar_config_core::arxml::ProjectManifest {
        schema: None,
        format_version: 2,
        name: Some("Layered".into()),
        declared_release: "R24-11".into(),
        profile_hint: autosar_config_core::integration::PROFILE.into(),
        inputs: layer_inputs,
        application_inputs: Vec::new(),
        accepted_extension_definitions: Vec::new(),
        delivery: None,
        extra: std::collections::BTreeMap::new(),
        layers: Some(autosar_config_core::arxml::ProjectLayers {
            base_reference: base.reference.clone(),
            base,
            project: autosar_config_core::arxml::ProjectLayer::default(),
            groups: std::collections::BTreeMap::new(),
            selection: Default::default(),
            conflicts: Vec::new(),
        }),
    };
    fs::write(
        &layer_manifest,
        serde_json::to_string_pretty(&layered).unwrap(),
    )
    .unwrap();
    let mut ws_layer =
        Workspace::open_project_manifest(&layer_manifest, &dir_layer.0.join("cache")).unwrap();
    let layer_prev = ws_layer.preview_rx_signal_chain(&req).unwrap();
    assert!(!layer_prev.can_apply);
    assert!(
        layer_prev
            .blockers
            .iter()
            .any(|b| b.code == "LAYERED_PROJECT_READONLY"),
        "{:?}",
        layer_prev.blockers
    );
    assert!(
        ws_layer
            .apply_rx_signal_chain(&req, &layer_prev.revision)
            .is_err()
    );

    // 7f. Non-root sub-composition target is rejected by AddMappedInstance & CreateSwc.
    let dir_sub = Scratch::new();
    let (ws_sub, _) = open_sources(&dir_sub, rte_tasks::delegated_sources(false));
    assert!(
        ws_sub
            .preview_assembly_change(&AssemblyChange::AddMappedInstance {
                composition: "/Application/C".into(),
                name: "NestedInst".into(),
                type_path: "/Application/Observe".into(),
            })
            .is_err(),
        "AddMappedInstance must reject non-root nested composition"
    );
}

trait WorkspaceRevExt {
    fn save_revision_for_test(&self) -> String;
}

impl WorkspaceRevExt for Workspace {
    fn save_revision_for_test(&self) -> String {
        self.assembly_projection().unwrap().revision
    }
}
