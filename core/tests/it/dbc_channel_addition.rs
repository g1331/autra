use super::{Scratch, support, tooling};
use autosar_config_core::Workspace;
use autosar_config_core::dbc::{
    DbcChannelAdditionRequest, DbcDeltaChangeKind, DbcFindingCode, DbcNameRemapKind, DbcTextInput,
    generate_dbc_project_files,
};
use std::fs;

const BUS: &str = r#"VERSION ""
NS_ :
BS_:
BU_: Ecu Sensor
BO_ 256 SpeedMsg: 8 Sensor
 SG_ SpeedKph : 0|16@1+ (1,0) [0|65535] "" Ecu
BO_ 512 StatusMsg: 8 Ecu
 SG_ State : 0|8@1+ (1,0) [0|255] "" Sensor
"#;

fn input(bytes: &str) -> DbcTextInput {
    DbcTextInput {
        channel_name: "ignored".into(),
        file_name: "bus.dbc".into(),
        bytes: bytes.as_bytes().to_vec(),
    }
}

fn request(channel: &str) -> DbcChannelAdditionRequest {
    DbcChannelAdditionRequest {
        dbc_path: String::new(),
        channel_name: channel.into(),
        ecu_node: None,
        fd_enabled: None,
        nominal_bitrate: None,
        data_bitrate: None,
        encoding: None,
    }
}

fn open_workspace(
    scratch: &Scratch,
    files: impl IntoIterator<Item = (String, Vec<u8>)>,
) -> Workspace {
    let paths: Vec<_> = files
        .into_iter()
        .map(|(name, contents)| {
            let path = scratch.0.join(name);
            fs::write(&path, contents).unwrap();
            path
        })
        .collect();
    Workspace::open(paths).unwrap()
}

fn dbc_workspace(scratch: &Scratch) -> Workspace {
    let mut first = input(BUS);
    first.channel_name = "CAN0".into();
    let (files, _) = generate_dbc_project_files("Ecu", "Ecu", &[first]).unwrap();
    open_workspace(
        scratch,
        files.into_iter().map(|file| {
            let text = if file.path == "extract.arxml" {
                file.contents.replace(
                    "<SHORT-NAME>CAN0</SHORT-NAME>",
                    "<!-- user note -->\n          <SHORT-NAME>CAN0</SHORT-NAME>",
                )
            } else {
                file.contents
            };
            (file.path, text.into_bytes())
        }),
    )
}

#[test]
fn addition_preserves_existing_xml_and_generates_both_channels_in_one_history_step() {
    let scratch = Scratch::new();
    let mut workspace = dbc_workspace(&scratch);
    let new_dbc = input(BUS);
    let path = scratch.0.join(&new_dbc.file_name);
    fs::write(&path, &new_dbc.bytes).unwrap();
    let request = DbcChannelAdditionRequest {
        dbc_path: path.to_string_lossy().into_owned(),
        ..request("CAN1")
    };
    let preview = workspace.preview_dbc_channel_addition(&request).unwrap();
    assert!(preview.can_apply, "{:?}", preview.findings);
    assert!(preview.matched_workspace_ecu_node);
    assert_eq!(preview.suggested_channel_name, "CAN1");
    assert_eq!(
        (
            preview.assigned_controller_id,
            preview.assigned_can_if_ctrl_id
        ),
        (1, 1)
    );
    for kind in [
        DbcNameRemapKind::Frame,
        DbcNameRemapKind::Pdu,
        DbcNameRemapKind::Signal,
        DbcNameRemapKind::Port,
    ] {
        assert!(preview.remapped_names.iter().any(|remap| remap.kind == kind
            && remap.generated_name.starts_with("CAN1_")
            && remap.conflict_channel.as_deref() == Some("CAN0")));
    }
    let extract = preview
        .files
        .iter()
        .find(|file| file.path.ends_with("extract.arxml"))
        .unwrap();
    assert!(
        extract
            .after
            .as_ref()
            .unwrap()
            .contains("<!-- user note -->\n          <SHORT-NAME>CAN0</SHORT-NAME>")
    );
    let changed_request = DbcChannelAdditionRequest {
        nominal_bitrate: Some(250_000),
        ..request.clone()
    };
    assert!(
        workspace
            .apply_dbc_channel_addition_text(&changed_request, &new_dbc, &preview.revision)
            .is_err()
    );
    assert_eq!(workspace.history_state().undo_depth, 0);
    let stats = workspace
        .apply_dbc_channel_addition(&request, &preview.revision)
        .unwrap();
    assert_eq!((stats.added_frames, stats.added_signals), (2, 2));
    assert_eq!(workspace.history_state().undo_depth, 1);
    assert!(workspace.validate().unwrap().issues.is_empty());
    generate(&workspace, &scratch);
    let changed = input(&BUS.replace("0|16", "0|12"));
    let delta = workspace
        .preview_dbc_delta_update_text(&stats.cluster_path, &changed, None)
        .unwrap();
    assert!(delta.can_apply, "{:?}", delta.conflicts);
    assert_eq!(delta.stats.modified_messages, 1);
    assert!(
        delta
            .messages
            .iter()
            .any(|item| item.kind == DbcDeltaChangeKind::Modified)
    );
    workspace.undo().unwrap();
    assert_eq!(workspace.list_dbc_channels().unwrap().len(), 1);
    assert_eq!(workspace.history_state().undo_depth, 0);
    workspace.redo().unwrap();
    assert_eq!(workspace.list_dbc_channels().unwrap().len(), 2);
    assert_eq!(workspace.history_state().undo_depth, 1);
}

#[test]
fn addition_reports_blocking_input_findings() {
    let scratch = Scratch::new();
    let mut workspace = dbc_workspace(&scratch);
    for (channel, expected) in [
        ("can0", DbcFindingCode::DuplicateChannelName),
        ("", DbcFindingCode::InvalidChannelName),
        ("7Invalid", DbcFindingCode::InvalidChannelName),
    ] {
        let preview = workspace
            .preview_dbc_channel_addition_text(&request(channel), &input(BUS))
            .unwrap();
        assert!(!preview.can_apply);
        assert!(
            preview
                .findings
                .iter()
                .any(|finding| finding.code == expected)
        );
    }
    let mut request = request("CAN1");
    request.fd_enabled = Some(false);
    let fd = input(&BUS.replace("SpeedMsg: 8", "SpeedMsg: 12"));
    let preview = workspace
        .preview_dbc_channel_addition_text(&request, &fd)
        .unwrap();
    assert!(!preview.can_apply);
    assert!(preview.inferred_fd);
    assert!(
        preview
            .findings
            .iter()
            .any(|finding| finding.code == DbcFindingCode::InvalidFrameLength
                && finding.message_name.as_deref() == Some("SpeedMsg"))
    );
    assert!(
        workspace
            .apply_dbc_channel_addition_text(&request, &fd, &preview.revision)
            .is_err()
    );
    assert_eq!(workspace.history_state().undo_depth, 0);
}

pub(super) fn generate(workspace: &Workspace, scratch: &Scratch) {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    let plan = workspace.integration_plan().unwrap();
    let seeds = plan.application_seed_files().unwrap();
    let applications: Vec<_> = plan
        .application_slot_descriptors()
        .unwrap()
        .iter()
        .map(|slot| {
            let (path, contents) = seeds
                .iter()
                .find(|(path, _)| slot.source_paths.contains(path))
                .unwrap();
            let local = scratch.0.join("seed").join(path);
            fs::create_dir_all(local.parent().unwrap()).unwrap();
            fs::write(&local, contents).unwrap();
            ApplicationSource {
                component_instance: slot.producer_slot.split_once(':').unwrap().1.to_owned(),
                path: local,
            }
        })
        .collect();
    let dir = scratch.0.join("generated");
    prepare_ecu_project_with_applications(&plan, tooling::native_target(), &applications)
        .unwrap()
        .generate(&dir)
        .unwrap();
    assert!(dir.join("CMakeLists.txt").is_file());
}

#[test]
fn addition_extends_can_sm_and_preserves_can_nm_dem_and_nvm() {
    let scratch = Scratch::new();
    let sources = support::nm::sources(1, 1, false, true);
    let mut workspace = open_workspace(
        &scratch,
        sources
            .iter()
            .map(|source| (source.logical_path().to_owned(), source.bytes().to_vec())),
    );
    let previous = workspace.integration_plan().unwrap();
    let request = DbcChannelAdditionRequest {
        ecu_node: Some("Ecu".into()),
        ..request("CAN1")
    };
    let preview = workspace
        .preview_dbc_channel_addition_text(&request, &input(BUS))
        .unwrap();
    assert!(preview.can_apply, "{:?}", preview.findings);
    assert!(["CanNm", "Dem", "NvM"].iter().all(|module| {
        preview
            .preserved
            .preserved_modules
            .iter()
            .any(|name| name == module)
    }));
    workspace
        .apply_dbc_channel_addition_text(&request, &input(BUS), &preview.revision)
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    let next = workspace.integration_plan().unwrap();
    let previous = serde_json::to_value(previous.description()).unwrap();
    let description = serde_json::to_value(next.description()).unwrap();
    let ecuc = preview
        .files
        .iter()
        .find(|file| file.path.ends_with("ecuc.arxml"))
        .unwrap();
    let before = ecuc.before.as_deref().unwrap();
    let after = ecuc.after.as_deref().unwrap();
    assert_eq!(
        after
            .matches("/CanSMManagerNetwork</DEFINITION-REF>")
            .count(),
        2
    );
    assert_eq!(
        after
            .matches("/CanNmChannelConfig</DEFINITION-REF>")
            .count(),
        1
    );
    for module in ["CanNm", "Dem", "NvM"] {
        assert_eq!(
            module_contents(before, module),
            module_contents(after, module),
            "{module}"
        );
    }
    assert_eq!(
        next.description()
            .mode_runtime
            .as_ref()
            .unwrap()
            .channels
            .len(),
        2
    );
    for key in ["dem", "persistence"] {
        assert!(!description[key].is_null(), "{key}");
        assert_eq!(description[key], previous[key], "{key}");
    }
    generate(&workspace, &scratch);
}

fn module_contents<'a>(xml: &'a str, name: &str) -> &'a str {
    let doc = roxmltree::Document::parse(xml).unwrap();
    let module = doc
        .descendants()
        .find(|node| {
            node.has_tag_name("ECUC-MODULE-CONFIGURATION-VALUES")
                && node
                    .children()
                    .any(|child| child.has_tag_name("SHORT-NAME") && child.text() == Some(name))
        })
        .unwrap();
    &xml[module.range()]
}

#[test]
fn demo_ecu_uses_symbolic_canif_bswm_callouts_and_accepts_second_dbc_channel() {
    use autosar_config_core::prepared::prepare_ecu_project_for_workspace;

    let scratch = Scratch::new();
    let project_dir = scratch.0.join("DemoEcu");
    let mut workspace = Workspace::create_demo_ecu(&project_dir).unwrap();

    // 1. Shipped DemoEcu validates cleanly with zero diagnostics and explicit symbolic
    //    CanIfConf_CanIfCtrlCfg_* BswM static callouts.
    let initial_validation = workspace.validate().unwrap();
    assert!(
        initial_validation.issues.is_empty(),
        "shipped DemoEcu must validate cleanly: {:?}",
        initial_validation.issues
    );
    let initial_plan = workspace.saved_integration_plan().unwrap();
    let initial_mode = initial_plan.description().mode_runtime.as_ref().unwrap();
    assert_eq!(initial_mode.channels.len(), 1);
    assert_eq!(initial_mode.rules.len(), 3);
    for (rule, expected_mode) in initial_mode.rules.iter().zip([
        "COMM_NO_COMMUNICATION",
        "COMM_SILENT_COMMUNICATION",
        "COMM_FULL_COMMUNICATION",
    ]) {
        assert_eq!(
            rule.callout,
            format!(
                "Ecu_HostBusSM_ConfirmControllerMode(0u, CanIfConf_CanIfCtrlCfg_Controller, {expected_mode})"
            )
        );
    }

    let initial_dir = scratch.0.join("demo-initial-gen");
    prepare_ecu_project_for_workspace(&workspace, &initial_plan, tooling::native_target(), false)
        .unwrap()
        .generate(&initial_dir)
        .unwrap();
    let initial_canif_cfg =
        fs::read_to_string(initial_dir.join("generated/include/CanIf_Cfg.h")).unwrap();
    assert!(
        initial_canif_cfg
            .lines()
            .any(|line| line.split_whitespace().take(3).eq([
                "#define",
                "CanIfConf_CanIfCtrlCfg_Controller",
                "0u"
            ])),
        "{initial_canif_cfg}"
    );
    let initial_runtime_cfg =
        fs::read_to_string(initial_dir.join("generated/src/Ecu_RuntimeConfig.c")).unwrap();
    assert!(
        initial_runtime_cfg.contains("Ecu_HostBusSM_ConfirmControllerMode("),
        "{initial_runtime_cfg}"
    );
    assert!(
        initial_runtime_cfg.contains("CanIfConf_CanIfCtrlCfg_Controller"),
        "{initial_runtime_cfg}"
    );
    assert!(
        !initial_runtime_cfg.contains("Ecu_HostBusSM_ConfirmMode("),
        "shipped DemoEcu should not fall back to single-channel ConfirmMode: {initial_runtime_cfg}"
    );
    let host_impl =
        fs::read_to_string(initial_dir.join("generated/descriptions/Host_Implementation.arxml"))
            .unwrap();
    let host_doc = roxmltree::Document::parse(&host_impl).unwrap();
    let confirm_ctrl_entry = host_doc
        .descendants()
        .find(|node| {
            node.has_tag_name("BSW-MODULE-ENTRY")
                && node.children().any(|child| {
                    child.has_tag_name("SHORT-NAME")
                        && child.text() == Some("Ecu_HostBusSM_ConfirmControllerMode")
                })
        })
        .expect("Host_Implementation.arxml must describe Ecu_HostBusSM_ConfirmControllerMode");
    assert_eq!(
        confirm_ctrl_entry
            .children()
            .find(|node| node.has_tag_name("IS-REENTRANT"))
            .and_then(|node| node.text()),
        Some("true")
    );
    assert_eq!(
        confirm_ctrl_entry
            .children()
            .find(|node| node.has_tag_name("CALL-TYPE"))
            .and_then(|node| node.text()),
        Some("CALLOUT")
    );

    // 2. Adding a second valid CAN channel via DBC import onto DemoEcu succeeds with zero
    //    MODE_STATIC_CALLOUT blockers, validates cleanly, and prepares/generates cleanly.
    let second_dbc = BUS
        .replace("BU_: Ecu Sensor", "BU_: DemoEcu Sensor")
        .replace(" Ecu\n", " DemoEcu\n")
        .replace("8 Ecu\n", "8 DemoEcu\n");
    let add_req = request("AuxCan");
    let add_input = input(&second_dbc);
    let preview = workspace
        .preview_dbc_channel_addition_text(&add_req, &add_input)
        .unwrap();
    assert!(
        preview.can_apply,
        "adding a second CAN channel to DemoEcu must not be blocked: {:?}",
        preview.findings
    );
    assert!(
        preview.findings.is_empty(),
        "unexpected findings when adding second channel to DemoEcu: {:?}",
        preview.findings
    );
    assert!(preview.matched_workspace_ecu_node);
    assert_eq!(
        (
            preview.assigned_controller_id,
            preview.assigned_can_if_ctrl_id
        ),
        (1, 1)
    );

    let stats = workspace
        .apply_dbc_channel_addition_text(&add_req, &add_input, &preview.revision)
        .unwrap();
    assert_eq!((stats.added_frames, stats.added_signals), (2, 2));

    let post_validation = workspace.validate().unwrap();
    assert!(
        post_validation.issues.is_empty(),
        "DemoEcu with second CAN channel must validate cleanly: {:?}",
        post_validation.issues
    );
    workspace.save().unwrap();

    let post_plan = workspace.saved_integration_plan().unwrap();
    let post_comm = post_plan
        .description()
        .communication_runtime
        .as_ref()
        .unwrap();
    assert_eq!(post_comm.channels.len(), 2);
    let post_mode = post_plan.description().mode_runtime.as_ref().unwrap();
    assert_eq!(post_mode.channels.len(), 2);
    assert_eq!(post_mode.rules.len(), 6);
    for channel in &post_mode.channels {
        let ctrl_short = channel
            .can_if_controller
            .rsplit('/')
            .next()
            .unwrap_or(&channel.can_if_controller);
        let expected_symbol = format!("CanIfConf_CanIfCtrlCfg_{ctrl_short}");
        let channel_rules: Vec<_> = post_mode
            .rules
            .iter()
            .filter(|rule| rule.channel == channel.channel)
            .collect();
        assert_eq!(channel_rules.len(), 3, "{channel:?}");
        for rule in channel_rules {
            assert!(
                rule.callout.contains(&expected_symbol),
                "expected symbolic controller {expected_symbol} in rule callout: {}",
                rule.callout
            );
        }
    }

    let post_dir = scratch.0.join("demo-two-channel-gen");
    prepare_ecu_project_for_workspace(&workspace, &post_plan, tooling::native_target(), false)
        .unwrap()
        .generate(&post_dir)
        .unwrap();
    assert!(post_dir.join("CMakeLists.txt").is_file());
    let post_canif_cfg =
        fs::read_to_string(post_dir.join("generated/include/CanIf_Cfg.h")).unwrap();
    assert!(post_canif_cfg.contains("#define CanIfConf_CanIfCtrlCfg_Controller "));
    assert_eq!(
        post_canif_cfg
            .lines()
            .filter(|line| line.starts_with("#define CanIfConf_CanIfCtrlCfg_"))
            .count(),
        2,
        "{post_canif_cfg}"
    );
    let post_runtime_cfg =
        fs::read_to_string(post_dir.join("generated/src/Ecu_RuntimeConfig.c")).unwrap();
    assert!(
        post_runtime_cfg.contains("Ecu_HostBusSM_ConfirmControllerMode("),
        "{post_runtime_cfg}"
    );
}

#[test]
fn standard_ecu_template_uses_symbolic_canif_bswm_callouts_and_accepts_second_dbc_channel() {
    let scratch = Scratch::new();
    let project_dir = scratch.0.join("StandardEcu");
    let mut workspace = Workspace::create(&project_dir, "StandardEcu").unwrap();

    let initial_validation = workspace.validate().unwrap();
    assert!(
        initial_validation.issues.is_empty(),
        "shipped StandardEcu must validate cleanly: {:?}",
        initial_validation.issues
    );
    let initial_plan = workspace.integration_plan().unwrap();
    let initial_mode = initial_plan.description().mode_runtime.as_ref().unwrap();
    assert_eq!(initial_mode.rules.len(), 3);
    assert!(initial_mode.rules.iter().all(|rule| {
        rule.callout.starts_with(
            "Ecu_HostBusSM_ConfirmControllerMode(0u, CanIfConf_CanIfCtrlCfg_Controller, COMM_",
        )
    }));

    let second_dbc = BUS
        .replace("BU_: Ecu Sensor", "BU_: StandardEcu Sensor")
        .replace(" Ecu\n", " StandardEcu\n")
        .replace("8 Ecu\n", "8 StandardEcu\n");
    let add_req = request("BodyCan");
    let add_input = input(&second_dbc);
    let preview = workspace
        .preview_dbc_channel_addition_text(&add_req, &add_input)
        .unwrap();
    assert!(
        preview.can_apply,
        "adding a second CAN channel to StandardEcu must succeed: {:?}",
        preview.findings
    );
    workspace
        .apply_dbc_channel_addition_text(&add_req, &add_input, &preview.revision)
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());
    let plan = workspace.integration_plan().unwrap();
    let mode = plan.description().mode_runtime.as_ref().unwrap();
    assert_eq!(mode.channels.len(), 2);
    assert_eq!(mode.rules.len(), 6);
    generate(&workspace, &scratch);
}
