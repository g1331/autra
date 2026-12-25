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
