use super::Scratch;
use autosar_config_core::{
    Workspace,
    arxml::assembly::*,
    dbc::{DbcTextInput, generate_dbc_project_files},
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

BO_ 257 YawMotion: 8 SensorNode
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
BA_ "GenSigTimeoutTime" SG_ 257 YawRate 60;
"#;

const SPEED_ONLY_DBC: &str = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu SensorNode
BO_ 256 VehicleMotion: 8 SensorNode
 SG_ VehicleSpeed : 0|16@1+ (1,0) [0|65535] "" BodyEcu
 SG_ AuxCount : 16|8@1+ (1,0) [0|255] "" BodyEcu
BO_ 512 BodyStatus: 8 BodyEcu
 SG_ DoorState : 0|8@1+ (1,0) [0|255] "" SensorNode
"#;

fn generate_chassis_files() -> Vec<(String, String)> {
    generate_dbc_project_files(
        "BodyEcu",
        "BodyEcu",
        &[DbcTextInput {
            channel_name: "BusA".into(),
            file_name: "bus.dbc".into(),
            bytes: CHASSIS_DBC.as_bytes().to_vec(),
        }],
    )
    .unwrap()
    .0
    .into_iter()
    .map(|f| (f.path, f.contents))
    .collect()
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

fn rename_template_packages(text: &str, file_path: &str) -> String {
    let mut out = text
        .replace("/Types/", "/VehiclePkg/DataTypes/")
        .replace("/Application/", "/VehiclePkg/Swcs/");
    if file_path == "types.arxml" {
        out = out
            .replace(
                "    <AR-PACKAGE>\n      <SHORT-NAME>Types</SHORT-NAME>",
                "    <AR-PACKAGE>\n      <SHORT-NAME>VehiclePkg</SHORT-NAME>\n      <AR-PACKAGES>\n        <AR-PACKAGE>\n          <SHORT-NAME>DataTypes</SHORT-NAME>",
            )
            .replace(
                "    </AR-PACKAGE>\n  </AR-PACKAGES>",
                "        </AR-PACKAGE>\n      </AR-PACKAGES>\n    </AR-PACKAGE>\n  </AR-PACKAGES>",
            );
    }
    if matches!(file_path, "application.arxml" | "composition.arxml") {
        out = out
            .replace(
                "    <AR-PACKAGE>\n      <SHORT-NAME>Application</SHORT-NAME>",
                "    <AR-PACKAGE>\n      <SHORT-NAME>VehiclePkg</SHORT-NAME>\n      <AR-PACKAGES>\n        <AR-PACKAGE>\n          <SHORT-NAME>Swcs</SHORT-NAME>",
            )
            .replace(
                "    </AR-PACKAGE>\n  </AR-PACKAGES>",
                "        </AR-PACKAGE>\n      </AR-PACKAGES>\n    </AR-PACKAGE>\n  </AR-PACKAGES>",
            );
    }
    out
}

fn build_non_template_workspace(dir: &Scratch) -> (Workspace, Vec<PathBuf>) {
    let files = generate_chassis_files();
    let paths: Vec<PathBuf> = files
        .into_iter()
        .map(|(file_path, contents)| {
            let mut content = rename_template_packages(&contents, &file_path)
                .replace("Sint16Interface", "QueuedSint16Interface")
                .replace("ApplicationSint16", "QueuedApplicationSint16");
            // Convert EchoApplication's YawRate port + interface to QUEUED so baseline passes
            // integration_plan() cleanly while CreateSwc must create brand-new non-queued
            // ApplicationSint16 + DATA-TYPE-MAP + Sint16Interface under /VehiclePkg/DataTypes
            // (with zero /Types package anywhere in the workspace).
            if file_path == "types.arxml" {
                content = content.replace(
                    "<TYPE-TREF DEST=\"APPLICATION-PRIMITIVE-DATA-TYPE\">/VehiclePkg/DataTypes/QueuedApplicationSint16</TYPE-TREF>",
                    concat!(
                        "<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL>",
                        "<SW-IMPL-POLICY>QUEUED</SW-IMPL-POLICY>",
                        "</SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>",
                        "<TYPE-TREF DEST=\"APPLICATION-PRIMITIVE-DATA-TYPE\">/VehiclePkg/DataTypes/QueuedApplicationSint16</TYPE-TREF>",
                    ),
                );
            } else if file_path == "application.arxml" {
                let needle = "<DATA-ELEMENT-REF DEST=\"VARIABLE-DATA-PROTOTYPE\">/VehiclePkg/DataTypes/QueuedSint16Interface/Value</DATA-ELEMENT-REF>";
                let pos = content.find(needle).expect("YawRate receiver com spec");
                let start = content[..pos]
                    .rfind("<NONQUEUED-RECEIVER-COM-SPEC>")
                    .expect("opening NONQUEUED-RECEIVER-COM-SPEC");
                let end = pos
                    + content[pos..]
                        .find("</NONQUEUED-RECEIVER-COM-SPEC>")
                        .expect("closing NONQUEUED-RECEIVER-COM-SPEC")
                    + "</NONQUEUED-RECEIVER-COM-SPEC>".len();
                content.replace_range(
                    start..end,
                    concat!(
                        "<QUEUED-RECEIVER-COM-SPEC>",
                        "<DATA-ELEMENT-REF DEST=\"VARIABLE-DATA-PROTOTYPE\">/VehiclePkg/DataTypes/QueuedSint16Interface/Value</DATA-ELEMENT-REF>",
                        "<QUEUE-LENGTH>4</QUEUE-LENGTH>",
                        "</QUEUED-RECEIVER-COM-SPEC>",
                    ),
                );
            }
            assert!(
                !content.contains("/Types"),
                "{file_path} must not contain /Types"
            );
            let p = dir.0.join(&file_path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    (Workspace::open(paths.clone()).unwrap(), paths)
}

#[test]
fn third_party_packages_without_types_create_and_reuse_in_vehicle_data_types_and_block_ambiguity() {
    let dir = Scratch::new();
    let (mut ws, _) = build_non_template_workspace(&dir);
    assert!(
        ws.integration_plan().is_ok(),
        "baseline non-/Types workspace must pass integration_plan: {:?}",
        ws.integration_plan().err()
    );

    // 1. CreateSwc creates missing ApplicationSint16 + Sint16Interface under /VehiclePkg/DataTypes
    //    and creates the SWC under /VehiclePkg/Swcs (zero /Types anywhere).
    let create_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/YawRate".into(),
        target: RxSignalChainTarget::CreateSwc {
            package_path: None,
            target_file: None,
            type_name: "YawMonitor".into(),
            composition: "/VehiclePkg/Swcs/ReferenceComposition".into(),
            instance_name: "YawMonitorInstance".into(),
            port_name: "YawIn".into(),
            runnable_name: "Step".into(),
            symbol: "YawMonitor_Step".into(),
            period_seconds: "0.02".into(),
            task_binding: RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: Some("/Configuration/Os/Alarm_App".into()),
                position: None,
            },
        },
    };
    let prev1 = ws.preview_rx_signal_chain(&create_req).unwrap();
    assert!(
        prev1.can_apply,
        "CreateSwc without /Types failed: blockers={:?} diags={:?}",
        prev1.blockers, prev1.generation_diagnostics
    );
    assert!(
        prev1.created.iter().any(|i| {
            i.kind == RxChainItemKind::PortInterface
                && i.path == "/VehiclePkg/DataTypes/Sint16Interface"
        }),
        "expected created interface under /VehiclePkg/DataTypes: {:?}",
        prev1.created
    );
    assert!(
        prev1.created.iter().any(|i| {
            i.kind == RxChainItemKind::DataType
                && i.path == "/VehiclePkg/DataTypes/ApplicationSint16"
        }),
        "expected created app type under /VehiclePkg/DataTypes: {:?}",
        prev1.created
    );
    assert!(
        prev1
            .created
            .iter()
            .any(|i| i.kind == RxChainItemKind::SwcType && i.path == "/VehiclePkg/Swcs/YawMonitor"),
        "expected SWC created in /VehiclePkg/Swcs: {:?}",
        prev1.created
    );
    ws.apply_rx_signal_chain(&create_req, &prev1.revision)
        .unwrap();
    assert!(
        ws.integration_plan().is_ok(),
        "non-/Types CreateSwc must pass integration_plan: {:?}",
        ws.integration_plan().err()
    );
    assert!(!find_source_text(&ws, "types.arxml").contains("/Types"));

    // 2. ReuseInstance + CreatePort reuses the newly created /VehiclePkg/DataTypes/Sint16Interface
    //    and /VehiclePkg/DataTypes/Uint16Interface with zero duplicate interfaces.
    let reuse_sint16 = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/YawRate".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/VehiclePkg/Swcs/ReferenceComposition/YawMonitorInstance".into(),
            port: RxChainPortStrategy::CreatePort {
                port_name: "YawCopyIn".into(),
                interface_path: None,
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/VehiclePkg/Swcs/YawMonitor/Behavior/Step".into(),
            },
            task_binding: None,
        },
    };
    let prev2 = ws.preview_rx_signal_chain(&reuse_sint16).unwrap();
    assert!(
        prev2.can_apply,
        "ReuseInstance + CreatePort without /Types failed: blockers={:?} diags={:?}",
        prev2.blockers, prev2.generation_diagnostics
    );
    assert!(
        prev2.reused.iter().any(|i| {
            i.kind == RxChainItemKind::PortInterface
                && i.path == "/VehiclePkg/DataTypes/Sint16Interface"
        }),
        "expected reuse of /VehiclePkg/DataTypes/Sint16Interface: {:?}",
        prev2.reused
    );
    assert!(
        !prev2.created.iter().any(|i| matches!(
            i.kind,
            RxChainItemKind::PortInterface | RxChainItemKind::DataType
        )),
        "expected zero duplicate type/interface creations: {:?}",
        prev2.created
    );
    ws.apply_rx_signal_chain(&reuse_sint16, &prev2.revision)
        .unwrap();
    assert!(
        ws.integration_plan().is_ok(),
        "reused non-/Types chain must pass integration_plan: {:?}",
        ws.integration_plan().err()
    );

    // 3. Multiple non-/Types writable candidate type packages fail closed with TARGET_PACKAGE_AMBIGUOUS
    //    rather than hardcoding TARGET_PACKAGE_NOT_FOUND ("/Types").
    let dir_amb = Scratch::new();
    let (_, paths_amb) = build_non_template_workspace(&dir_amb);
    let types_path = paths_amb
        .iter()
        .find(|p| p.ends_with("types.arxml"))
        .unwrap();
    let types_xml = fs::read_to_string(types_path).unwrap();
    let extra_pkg = r#"    <AR-PACKAGE>
      <SHORT-NAME>AltInterfaces</SHORT-NAME>
      <ELEMENTS>
        <SENDER-RECEIVER-INTERFACE>
          <SHORT-NAME>AltDummyInterface</SHORT-NAME>
          <IS-SERVICE>false</IS-SERVICE>
          <DATA-ELEMENTS>
            <VARIABLE-DATA-PROTOTYPE>
              <SHORT-NAME>Value</SHORT-NAME>
              <TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/VehiclePkg/DataTypes/ApplicationUint8</TYPE-TREF>
            </VARIABLE-DATA-PROTOTYPE>
          </DATA-ELEMENTS>
        </SENDER-RECEIVER-INTERFACE>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>"#;
    fs::write(
        types_path,
        types_xml.replace("  </AR-PACKAGES>\n</AUTOSAR>", extra_pkg),
    )
    .unwrap();
    let ws_amb = Workspace::open(paths_amb).unwrap();
    let amb_prev = ws_amb.preview_rx_signal_chain(&create_req).unwrap();
    assert!(!amb_prev.can_apply);
    let amb_blocker = amb_prev
        .blockers
        .iter()
        .find(|b| b.code == "TARGET_PACKAGE_AMBIGUOUS")
        .unwrap_or_else(|| {
            panic!(
                "expected TARGET_PACKAGE_AMBIGUOUS, got {:?}",
                amb_prev.blockers
            )
        });
    assert!(
        amb_blocker.object_path.contains("/AltInterfaces")
            && amb_blocker.object_path.contains("/VehiclePkg/DataTypes"),
        "ambiguity blocker must report both candidate packages: {}",
        amb_blocker.object_path
    );
    assert!(
        !amb_prev
            .blockers
            .iter()
            .any(|b| b.code == "TARGET_PACKAGE_NOT_FOUND"),
        "must never fall back to missing /Types error: {:?}",
        amb_prev.blockers
    );

    // 4. Fallback to target SWC package when the workspace has no dedicated writable type package
    //    (e.g., vendor /VehiclePkg/DataTypes is readonly in manifest).
    let dir_fallback = Scratch::new();
    let (_, paths_fb) = build_non_template_workspace(&dir_fallback);
    let fb_inputs: Vec<_> = paths_fb
        .iter()
        .map(|p| {
            let name = p.file_name().unwrap().to_string_lossy().into_owned();
            autosar_config_core::arxml::ProjectInput {
                readonly: name == "types.arxml",
                path: name,
                role_hint: Some("source".into()),
            }
        })
        .collect();
    let fb_manifest_path = dir_fallback.0.join("BodyEcu.autra");
    let fb_manifest = autosar_config_core::arxml::ProjectManifest {
        schema: None,
        format_version: 2,
        name: Some("BodyEcu".into()),
        declared_release: "R24-11".into(),
        profile_hint: autosar_config_core::integration::PROFILE.into(),
        inputs: fb_inputs,
        application_inputs: Vec::new(),
        accepted_extension_definitions: Vec::new(),
        delivery: None,
        extra: std::collections::BTreeMap::new(),
        layers: None,
    };
    fs::write(
        &fb_manifest_path,
        serde_json::to_string_pretty(&fb_manifest).unwrap(),
    )
    .unwrap();
    let mut ws_fb =
        Workspace::open_project_manifest(&fb_manifest_path, &dir_fallback.0.join("cache")).unwrap();
    let fb_prev = ws_fb.preview_rx_signal_chain(&create_req).unwrap();
    assert!(
        fb_prev.can_apply,
        "readonly type package should fall back to writable target SWC package /VehiclePkg/Swcs: blockers={:?} diags={:?}",
        fb_prev.blockers, fb_prev.generation_diagnostics
    );
    assert!(
        fb_prev.created.iter().any(|i| {
            i.kind == RxChainItemKind::PortInterface && i.path == "/VehiclePkg/Swcs/Sint16Interface"
        }),
        "expected fallback interface created in /VehiclePkg/Swcs: {:?}",
        fb_prev.created
    );
    assert!(
        fb_prev.created.iter().any(|i| {
            i.kind == RxChainItemKind::DataTypeMappingSet
                && i.path == "/VehiclePkg/Swcs/ApplicationTypes"
        }),
        "expected fallback mapping set created in /VehiclePkg/Swcs: {:?}",
        fb_prev.created
    );
    ws_fb
        .apply_rx_signal_chain(&create_req, &fb_prev.revision)
        .unwrap();
    assert!(
        ws_fb.integration_plan().is_ok(),
        "fallback target_swc_pkg chain must pass integration_plan: {:?}",
        ws_fb.integration_plan().err()
    );
}

#[test]
fn unit_only_signal_without_compu_method_emits_unit_ref_and_reuses_idempotently() {
    let dir = Scratch::new();
    let (files, _) = generate_dbc_project_files(
        "BodyEcu",
        "BodyEcu",
        &[DbcTextInput {
            channel_name: "BusA".into(),
            file_name: "bus.dbc".into(),
            bytes: SPEED_ONLY_DBC.as_bytes().to_vec(),
        }],
    )
    .unwrap();

    let paths: Vec<PathBuf> = files
        .into_iter()
        .map(|f| {
            let content = match f.path.as_str() {
                "types.arxml" => f.contents.replace(
                    "</ELEMENTS>",
                    "        <UNIT><SHORT-NAME>UnitRpm</SHORT-NAME><DISPLAY-NAME>rpm</DISPLAY-NAME></UNIT>\n      </ELEMENTS>",
                ),
                "extract.arxml" => f.contents.replace(
                    "<SHORT-NAME>VehicleSpeedSystemSignal</SHORT-NAME>",
                    concat!(
                        "<SHORT-NAME>VehicleSpeedSystemSignal</SHORT-NAME>",
                        "<PHYSICAL-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL>",
                        "<UNIT-REF DEST=\"UNIT\">/Types/UnitRpm</UNIT-REF>",
                        "</SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></PHYSICAL-PROPS>",
                    ),
                ),
                _ => f.contents,
            };
            let p = dir.0.join(&f.path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();

    let ws1 = Workspace::open(paths.clone()).unwrap();
    let req1 = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/Application/ReferenceComposition/EchoApplicationInstance".into(),
            port: RxChainPortStrategy::CreatePort {
                port_name: "RpmIn1".into(),
                interface_path: None,
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/Application/EchoApplication/Behavior/Periodic".into(),
            },
            task_binding: None,
        },
    };
    let prev1 = ws1.preview_rx_signal_chain(&req1).unwrap();
    assert!(
        !prev1.blockers.iter().any(|b| matches!(
            b.code.as_str(),
            "MODEL_VALIDATION_FAILED"
                | "PORT_UNIT_MISMATCH"
                | "PORT_SCALING_MISMATCH"
                | "PORT_DATA_TYPE_MISMATCH"
        )),
        "first connection must pass model validation and create unit-bearing app type: {:?}",
        prev1.blockers
    );
    assert_eq!(
        prev1.signal.as_ref().and_then(|s| s.unit.as_deref()),
        Some("rpm")
    );
    let created_iface = prev1
        .created
        .iter()
        .find(|i| i.kind == RxChainItemKind::PortInterface)
        .expect("first unit-only connection should create a dedicated S/R interface")
        .path
        .clone();
    let created_app_type = prev1
        .created
        .iter()
        .find(|i| i.kind == RxChainItemKind::DataType && i.path.contains("ApplicationUint16"))
        .expect("first unit-only connection should create a unit-bearing app data type")
        .path
        .clone();
    let types_diff = prev1
        .files
        .iter()
        .find(|f| f.path.ends_with("types.arxml"))
        .expect("validate_model_replacements must produce types.arxml diff");
    let types_after = types_diff.after.as_deref().unwrap();
    assert!(
        types_after.contains(
            "<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><UNIT-REF DEST=\"UNIT\">/Types/UnitRpm</UNIT-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>"
        ),
        "newly created APPLICATION-PRIMITIVE-DATA-TYPE must preserve UNIT-REF: {types_after}"
    );

    // Persist the validated candidate files from Call 1 and run Call 2 for a second port:
    // find_compatible_interface MUST reuse the exact newly created interface & app type!
    for file in &prev1.files {
        if let Some(after) = &file.after {
            fs::write(&file.path, after).unwrap();
        }
    }
    let ws2 = Workspace::open(paths).unwrap();
    let req2 = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/Application/ReferenceComposition/EchoApplicationInstance".into(),
            port: RxChainPortStrategy::CreatePort {
                port_name: "RpmIn2".into(),
                interface_path: None,
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/Application/EchoApplication/Behavior/Periodic".into(),
            },
            task_binding: None,
        },
    };
    let prev2 = ws2.preview_rx_signal_chain(&req2).unwrap();
    assert!(
        !prev2.blockers.iter().any(|b| matches!(
            b.code.as_str(),
            "MODEL_VALIDATION_FAILED"
                | "PORT_UNIT_MISMATCH"
                | "PORT_SCALING_MISMATCH"
                | "PORT_DATA_TYPE_MISMATCH"
        )),
        "second unit-only connection must have zero unit/type/validation blockers: {:?}",
        prev2.blockers
    );
    assert!(
        prev2
            .reused
            .iter()
            .any(|i| { i.kind == RxChainItemKind::PortInterface && i.path == created_iface }),
        "second connection must reuse {created_iface}: reused={:?} created={:?}",
        prev2.reused,
        prev2.created
    );
    assert!(
        prev2
            .reused
            .iter()
            .any(|i| i.kind == RxChainItemKind::DataType && i.path == created_app_type),
        "second connection must reuse {created_app_type}: reused={:?}",
        prev2.reused
    );
    assert!(
        !prev2.created.iter().any(|i| matches!(
            i.kind,
            RxChainItemKind::PortInterface | RxChainItemKind::DataType
        )),
        "second connection must not duplicate interfaces or app types: {:?}",
        prev2.created
    );

    // Explicit interface reuse check against the newly created interface also succeeds with zero PORT_UNIT_MISMATCH.
    let req2_explicit = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/Application/ReferenceComposition/EchoApplicationInstance".into(),
            port: RxChainPortStrategy::CreatePort {
                port_name: "RpmInExplicit".into(),
                interface_path: Some(created_iface),
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/Application/EchoApplication/Behavior/Periodic".into(),
            },
            task_binding: None,
        },
    };
    let prev2_explicit = ws2.preview_rx_signal_chain(&req2_explicit).unwrap();
    assert!(
        !prev2_explicit
            .blockers
            .iter()
            .any(|b| b.code == "PORT_UNIT_MISMATCH"),
        "explicit interface check must not report PORT_UNIT_MISMATCH: {:?}",
        prev2_explicit.blockers
    );

    // Combined COMPU-METHOD-REF (without embedded unit) + direct UNIT-REF emits COMPU-METHOD-REF
    // before UNIT-REF per AUTOSAR R24-11 SW-DATA-DEF-PROPS-CONDITIONAL XSD sequence.
    let dir_both = Scratch::new();
    let (files_both, _) = generate_dbc_project_files(
        "BodyEcu",
        "BodyEcu",
        &[DbcTextInput {
            channel_name: "BusA".into(),
            file_name: "bus.dbc".into(),
            bytes: SPEED_ONLY_DBC.as_bytes().to_vec(),
        }],
    )
    .unwrap();
    let paths_both: Vec<PathBuf> = files_both
        .into_iter()
        .map(|f| {
            let content = match f.path.as_str() {
                "types.arxml" => f.contents.replace(
                    "</ELEMENTS>",
                    concat!(
                        "        <UNIT><SHORT-NAME>UnitRpm</SHORT-NAME><DISPLAY-NAME>rpm</DISPLAY-NAME></UNIT>\n",
                        "        <COMPU-METHOD><SHORT-NAME>ScaleQuarter</SHORT-NAME><CATEGORY>LINEAR</CATEGORY>",
                        "<COMPU-INTERNAL-TO-PHYS><COMPU-SCALES><COMPU-SCALE><COMPU-RATIONAL-COEFFS>",
                        "<COMPU-NUMERATOR><V>0</V><V>1</V></COMPU-NUMERATOR><COMPU-DENOMINATOR><V>4</V></COMPU-DENOMINATOR>",
                        "</COMPU-RATIONAL-COEFFS></COMPU-SCALE></COMPU-SCALES></COMPU-INTERNAL-TO-PHYS></COMPU-METHOD>\n",
                        "      </ELEMENTS>",
                    ),
                ),
                "extract.arxml" => f.contents.replace(
                    "<SHORT-NAME>VehicleSpeedSystemSignal</SHORT-NAME>",
                    concat!(
                        "<SHORT-NAME>VehicleSpeedSystemSignal</SHORT-NAME>",
                        "<PHYSICAL-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL>",
                        "<COMPU-METHOD-REF DEST=\"COMPU-METHOD\">/Types/ScaleQuarter</COMPU-METHOD-REF>",
                        "<UNIT-REF DEST=\"UNIT\">/Types/UnitRpm</UNIT-REF>",
                        "</SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></PHYSICAL-PROPS>",
                    ),
                ),
                _ => f.contents,
            };
            let p = dir_both.0.join(&f.path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    let ws_both = Workspace::open(paths_both).unwrap();
    let prev_both = ws_both.preview_rx_signal_chain(&req1).unwrap();
    let both_types_after = prev_both
        .files
        .iter()
        .find(|f| f.path.ends_with("types.arxml"))
        .and_then(|f| f.after.as_deref())
        .expect("combined COMPU-METHOD-REF + UNIT-REF must pass validate_model_replacements");
    assert!(
        both_types_after.contains(
            "<SW-DATA-DEF-PROPS-CONDITIONAL><COMPU-METHOD-REF DEST=\"COMPU-METHOD\">/Types/ScaleQuarter</COMPU-METHOD-REF><UNIT-REF DEST=\"UNIT\">/Types/UnitRpm</UNIT-REF></SW-DATA-DEF-PROPS-CONDITIONAL>"
        ),
        "COMPU-METHOD-REF must precede UNIT-REF in R24-11 XSD order: {both_types_after}"
    );
}

fn build_single_instance_with_custom_rte_mapping(
    dir: &Scratch,
    rte_mapping_xml: &str,
) -> Workspace {
    let files = generate_chassis_files();
    let swc = r#"        <APPLICATION-SW-COMPONENT-TYPE>
          <SHORT-NAME>GuardCtrl</SHORT-NAME>
          <INTERNAL-BEHAVIORS>
            <SWC-INTERNAL-BEHAVIOR>
              <SHORT-NAME>Behavior</SHORT-NAME>
              <DATA-TYPE-MAPPING-REFS>
                <DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">/Types/ApplicationTypes</DATA-TYPE-MAPPING-REF>
              </DATA-TYPE-MAPPING-REFS>
              <EVENTS>
                <TIMING-EVENT>
                  <SHORT-NAME>GuardTick</SHORT-NAME>
                  <START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/Application/GuardCtrl/Behavior/Step</START-ON-EVENT-REF>
                  <PERIOD>0.02</PERIOD>
                </TIMING-EVENT>
              </EVENTS>
              <RUNNABLES>
                <RUNNABLE-ENTITY>
                  <SHORT-NAME>Step</SHORT-NAME>
                  <CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY>
                  <SYMBOL>GuardCtrl_Step</SYMBOL>
                </RUNNABLE-ENTITY>
              </RUNNABLES>
              <SUPPORTS-MULTIPLE-INSTANTIATION>false</SUPPORTS-MULTIPLE-INSTANTIATION>
            </SWC-INTERNAL-BEHAVIOR>
          </INTERNAL-BEHAVIORS>
        </APPLICATION-SW-COMPONENT-TYPE>"#;
    let proto = r#"            <SW-COMPONENT-PROTOTYPE>
              <SHORT-NAME>GuardCtrlInstance</SHORT-NAME>
              <TYPE-TREF DEST="APPLICATION-SW-COMPONENT-TYPE">/Application/GuardCtrl</TYPE-TREF>
            </SW-COMPONENT-PROTOTYPE>"#;
    let iref = r#"                    <COMPONENT-IREF>
                      <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                      <TARGET-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/GuardCtrlInstance</TARGET-COMPONENT-REF>
                    </COMPONENT-IREF>"#;
    let part_ref = r#"                    <ECUC-INSTANCE-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-INSTANCE-REFERENCE-DEF">/AUTOSAR/EcucDefs/EcuC/EcucPartitionCollection/EcucPartition/EcucPartitionSoftwareComponentInstanceRef</DEFINITION-REF>
                      <VALUE-IREF>
                        <CONTEXT-ELEMENT-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-ELEMENT-REF>
                        <TARGET-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/GuardCtrlInstance</TARGET-REF>
                      </VALUE-IREF>
                    </ECUC-INSTANCE-REFERENCE-VALUE>"#;
    let rte_inst = format!(
        r#"            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>GuardCtrlInstance</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance</DEFINITION-REF>
              <REFERENCE-VALUES>
                <ECUC-REFERENCE-VALUE>
                  <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteSoftwareComponentInstanceRef</DEFINITION-REF>
                  <VALUE-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/GuardCtrlInstance</VALUE-REF>
                </ECUC-REFERENCE-VALUE>
              </REFERENCE-VALUES>
              <SUB-CONTAINERS>
                {rte_mapping_xml}
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>"#
    );

    let paths: Vec<PathBuf> = files
        .into_iter()
        .map(|(file_path, contents)| {
            let content = match file_path.as_str() {
                "application.arxml" => contents
                    .replace("</ELEMENTS>", &format!("{swc}\n      </ELEMENTS>")),
                "composition.arxml" => contents
                    .replace("</COMPONENTS>", &format!("{proto}\n          </COMPONENTS>")),
                "extract.arxml" => contents.replace(
                    "</COMPONENT-IREFS>",
                    &format!("{iref}\n                  </COMPONENT-IREFS>"),
                ),
                "ecuc.arxml" => contents
                    .replace(
                        "<TARGET-REF DEST=\"SW-COMPONENT-PROTOTYPE\">/Application/ReferenceComposition/ComMService</TARGET-REF>\n                      </VALUE-IREF>\n                    </ECUC-INSTANCE-REFERENCE-VALUE>",
                        &format!(
                            "<TARGET-REF DEST=\"SW-COMPONENT-PROTOTYPE\">/Application/ReferenceComposition/ComMService</TARGET-REF>\n                      </VALUE-IREF>\n                    </ECUC-INSTANCE-REFERENCE-VALUE>\n{part_ref}"
                        ),
                    )
                    .replace(
                        "            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>EchoApplication</SHORT-NAME>",
                        &format!("{rte_inst}\n            <ECUC-CONTAINER-VALUE>\n              <SHORT-NAME>EchoApplication</SHORT-NAME>"),
                    ),
                _ => contents,
            };
            let p = dir.0.join(&file_path);
            fs::write(&p, content).unwrap();
            p
        })
        .collect();
    Workspace::open(paths).unwrap()
}

#[test]
fn half_configured_unknown_and_variation_point_rte_mappings_fail_closed_and_create_task_honestly_blocks()
 {
    let req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/Application/ReferenceComposition/GuardCtrlInstance".into(),
            port: RxChainPortStrategy::CreatePort {
                port_name: "SpeedIn".into(),
                interface_path: None,
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/Application/GuardCtrl/Behavior/Step".into(),
            },
            task_binding: Some(RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: Some("/Configuration/Os/Alarm_App".into()),
                position: None,
            }),
        },
    };

    // Case 1: Half-configured BindingState::Unknown mapping (mapped=true without task/position).
    let half_configured_mapping = r#"<ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GuardTick</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="TIMING-EVENT">/Application/GuardCtrl/Behavior/GuardTick</VALUE-REF></ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>"#;
    let dir_half = Scratch::new();
    let mut ws_half =
        build_single_instance_with_custom_rte_mapping(&dir_half, half_configured_mapping);
    let before_half = file_texts(&ws_half);
    let prev_half = ws_half.preview_rx_signal_chain(&req).unwrap();
    assert!(!prev_half.can_apply);
    assert!(
        prev_half.blockers.iter().any(|b| {
            b.code == "INSTANCE_MAPPING_AMBIGUOUS"
                && b.object_path == "/Configuration/Rte/GuardCtrlInstance/GuardTick"
        }),
        "expected INSTANCE_MAPPING_AMBIGUOUS on half-configured mapping: {:?}",
        prev_half.blockers
    );
    assert!(
        ws_half
            .apply_rx_signal_chain(&req, &prev_half.revision)
            .is_err()
    );
    assert_eq!(file_texts(&ws_half), before_half);

    // Case 2: Cleanly Unbound mapping (mapped=false) containing <VARIATION-POINT>.
    let variation_mapping = r#"<ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GuardTick</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="TIMING-EVENT">/Application/GuardCtrl/Behavior/GuardTick</VALUE-REF></ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                  <VARIATION-POINT><SHORT-LABEL>VarGuard</SHORT-LABEL></VARIATION-POINT>
                </ECUC-CONTAINER-VALUE>"#;
    let dir_var = Scratch::new();
    let mut ws_var = build_single_instance_with_custom_rte_mapping(&dir_var, variation_mapping);
    let before_var = file_texts(&ws_var);
    let prev_var = ws_var.preview_rx_signal_chain(&req).unwrap();
    assert!(!prev_var.can_apply);
    assert!(
        prev_var.blockers.iter().any(|b| {
            b.code == "INSTANCE_MAPPING_AMBIGUOUS"
                && b.object_path == "/Configuration/Rte/GuardCtrlInstance/GuardTick"
        }),
        "expected INSTANCE_MAPPING_AMBIGUOUS on VARIATION-POINT mapping: {:?}",
        prev_var.blockers
    );
    assert!(
        ws_var
            .apply_rx_signal_chain(&req, &prev_var.revision)
            .is_err()
    );
    assert_eq!(file_texts(&ws_var), before_var);

    // Case 3: Cleanly Unbound mapping (mapped=false) containing non-AUTOSAR namespace child.
    let foreign_ns_mapping = r#"<ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GuardTick</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="TIMING-EVENT">/Application/GuardCtrl/Behavior/GuardTick</VALUE-REF></ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                  <v:Extension xmlns:v="urn:vendor:ext">keep</v:Extension>
                </ECUC-CONTAINER-VALUE>"#;
    let dir_ns = Scratch::new();
    let mut ws_ns = build_single_instance_with_custom_rte_mapping(&dir_ns, foreign_ns_mapping);
    let before_ns = file_texts(&ws_ns);
    let prev_ns = ws_ns.preview_rx_signal_chain(&req).unwrap();
    assert!(!prev_ns.can_apply);
    assert!(
        prev_ns.blockers.iter().any(|b| {
            b.code == "INSTANCE_MAPPING_AMBIGUOUS"
                && b.object_path == "/Configuration/Rte/GuardCtrlInstance/GuardTick"
        }),
        "expected INSTANCE_MAPPING_AMBIGUOUS on foreign-namespace mapping: {:?}",
        prev_ns.blockers
    );
    assert!(
        ws_ns
            .apply_rx_signal_chain(&req, &prev_ns.revision)
            .is_err()
    );
    assert_eq!(file_texts(&ws_ns), before_ns);

    // Case 4 (positive control): Cleanly Unbound mapping WITHOUT unsafe markup updates atomically
    // via single-parse update_rte_event_mapping and passes integration_plan!
    let clean_unbound_mapping = r#"<ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GuardTick</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="TIMING-EVENT">/Application/GuardCtrl/Behavior/GuardTick</VALUE-REF></ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>"#;
    let dir_clean = Scratch::new();
    let mut ws_clean =
        build_single_instance_with_custom_rte_mapping(&dir_clean, clean_unbound_mapping);
    let prev_clean = ws_clean.preview_rx_signal_chain(&req).unwrap();
    assert!(
        prev_clean.can_apply,
        "cleanly Unbound RteEventToTaskMapping should bind cleanly: blockers={:?} diags={:?}",
        prev_clean.blockers, prev_clean.generation_diagnostics
    );
    ws_clean
        .apply_rx_signal_chain(&req, &prev_clean.revision)
        .unwrap();
    assert!(
        ws_clean.integration_plan().is_ok(),
        "bound GuardCtrlInstance must pass integration_plan: {:?}",
        ws_clean.integration_plan().err()
    );

    // Case 5: CreateTask when ECU owner task already exists returns TASK_INCOMPATIBLE immediately
    // (never misleadingly returning TIMING_SOURCE_MISSING for a non-existent task).
    let create_task_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::CreateSwc {
            package_path: None,
            target_file: None,
            type_name: "TaskTestSwc".into(),
            composition: "/Application/ReferenceComposition".into(),
            instance_name: "TaskTestInstance".into(),
            port_name: "SpeedIn".into(),
            runnable_name: "Step".into(),
            symbol: "TaskTest_Step".into(),
            period_seconds: "0.02".into(),
            task_binding: RxChainTaskBindingStrategy::CreateTask {
                task_name: "ExtraReaderTask".into(),
                priority: 5,
                timing_source_path: None,
                position: None,
            },
        },
    };
    let task_prev = ws_clean.preview_rx_signal_chain(&create_task_req).unwrap();
    assert!(!task_prev.can_apply);
    assert!(
        task_prev.blockers.iter().any(|b| {
            b.code == "TASK_INCOMPATIBLE" && b.object_path == "/Configuration/Os/ExtraReaderTask"
        }),
        "expected TASK_INCOMPATIBLE for CreateTask when owner task exists: {:?}",
        task_prev.blockers
    );
    assert!(
        !task_prev
            .blockers
            .iter()
            .any(|b| b.code == "TIMING_SOURCE_MISSING"),
        "must not misreport TIMING_SOURCE_MISSING when owner task already blocks CreateTask: {:?}",
        task_prev.blockers
    );
}

#[test]
fn multi_file_rx_chain_undo_redo_undo_round_trip_preserves_full_text_and_integration() {
    let dir = Scratch::new();
    let (mut ws, _) = build_non_template_workspace(&dir);
    let baseline = file_texts(&ws);
    assert!(ws.integration_plan().is_ok());

    // Step 1: Multi-file CreateSwc (touches types.arxml, application.arxml, composition.arxml,
    // extract.arxml, and ecuc.arxml = 5 files in one atomic history step).
    let create_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/YawRate".into(),
        target: RxSignalChainTarget::CreateSwc {
            package_path: None,
            target_file: None,
            type_name: "RoundTripMonitor".into(),
            composition: "/VehiclePkg/Swcs/ReferenceComposition".into(),
            instance_name: "RoundTripMonitorInstance".into(),
            port_name: "YawIn".into(),
            runnable_name: "Step".into(),
            symbol: "RoundTripMonitor_Step".into(),
            period_seconds: "0.02".into(),
            task_binding: RxChainTaskBindingStrategy::ReuseTask {
                task_path: "/Configuration/Os/Task_Ecu".into(),
                os_event_path: Some("/Configuration/Os/Ev_App".into()),
                timing_source_path: Some("/Configuration/Os/Alarm_App".into()),
                position: None,
            },
        },
    };
    let prev1 = ws.preview_rx_signal_chain(&create_req).unwrap();
    assert!(prev1.can_apply, "{:?}", prev1.blockers);
    assert_eq!(
        prev1.files.len(),
        5,
        "expected 5 modified ARXML files (types/app/comp/extract/ecuc), got {}",
        prev1.files.len()
    );
    ws.apply_rx_signal_chain(&create_req, &prev1.revision)
        .unwrap();
    let after_create = file_texts(&ws);
    assert_ne!(after_create, baseline);
    assert!(
        ws.integration_plan().is_ok(),
        "{:?}",
        ws.integration_plan().err()
    );

    // Step 2: Second multi-file transaction (ReuseInstance + CreatePort).
    let reuse_req = RxSignalChainRequest {
        com_signal_path: "/Configuration/Com/Config/VehicleSpeed".into(),
        target: RxSignalChainTarget::ReuseInstance {
            instance_path: "/VehiclePkg/Swcs/ReferenceComposition/RoundTripMonitorInstance".into(),
            port: RxChainPortStrategy::CreatePort {
                port_name: "SpeedIn".into(),
                interface_path: None,
            },
            runnable: RxChainRunnableStrategy::ReuseRunnable {
                runnable_path: "/VehiclePkg/Swcs/RoundTripMonitor/Behavior/Step".into(),
            },
            task_binding: None,
        },
    };
    let prev2 = ws.preview_rx_signal_chain(&reuse_req).unwrap();
    assert!(prev2.can_apply, "{:?}", prev2.blockers);
    ws.apply_rx_signal_chain(&reuse_req, &prev2.revision)
        .unwrap();
    let after_reuse = file_texts(&ws);
    assert_ne!(after_reuse, after_create);
    assert!(
        ws.integration_plan().is_ok(),
        "{:?}",
        ws.integration_plan().err()
    );

    // Full undo -> redo -> undo round-trip across both multi-file steps.
    ws.undo().unwrap();
    assert_eq!(file_texts(&ws), after_create);
    assert!(ws.integration_plan().is_ok());

    ws.redo().unwrap();
    assert_eq!(file_texts(&ws), after_reuse);
    assert!(ws.integration_plan().is_ok());

    ws.undo().unwrap();
    assert_eq!(file_texts(&ws), after_create);
    assert!(ws.integration_plan().is_ok());

    ws.undo().unwrap();
    assert_eq!(file_texts(&ws), baseline);
    assert!(ws.integration_plan().is_ok());

    ws.redo().unwrap();
    assert_eq!(file_texts(&ws), after_create);
    assert!(ws.integration_plan().is_ok());

    ws.undo().unwrap();
    assert_eq!(file_texts(&ws), baseline);
    assert!(ws.integration_plan().is_ok());
}
