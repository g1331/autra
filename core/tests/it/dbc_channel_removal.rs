use super::{Scratch, dbc_channel_addition::generate, support};
use autosar_config_core::Workspace;
use autosar_config_core::dbc::{
    CanChannelRemovalRequest, DbcChannelAdditionRequest, DbcFindingCode, DbcNoticeSeverity,
    DbcReferenceCategory, DbcTextInput, generate_dbc_project_files,
};
use autosar_config_core::project_model::{ValidationScope, ValidationStatus};
use roxmltree::Document;
use std::collections::BTreeMap;
use std::fs;

const BUS_A: &str = r#"VERSION ""
NS_ :
BS_:
BU_: Ecu Sensor
BO_ 256 SpeedMsg: 8 Sensor
 SG_ SpeedKph : 0|16@1+ (1,0) [0|65535] "" Ecu
BO_ 512 StatusMsg: 8 Ecu
 SG_ State : 0|8@1+ (1,0) [0|255] "" Sensor
"#;

const BUS_B_WITH_GROUP: &str = r#"VERSION ""
NS_ :
BS_:
BU_: Ecu Sensor
BO_ 320 WheelMsg: 8 Sensor
 SG_ WheelFL : 0|16@1+ (1,0) [0|65535] "" Ecu
 SG_ WheelFR : 16|16@1+ (1,0) [0|65535] "" Ecu
BO_ 576 HeartbeatMsg: 8 Ecu
 SG_ AliveCnt : 0|8@1+ (1,0) [0|255] "" Sensor
SIG_GROUP_ 320 WheelGroup 1 : WheelFL WheelFR;
"#;

fn input(channel: &str, bytes: &str) -> DbcTextInput {
    DbcTextInput {
        channel_name: channel.into(),
        file_name: format!("{channel}.dbc"),
        bytes: bytes.as_bytes().to_vec(),
    }
}

fn add_request(channel: &str) -> DbcChannelAdditionRequest {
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
    subdir: &str,
    files: impl IntoIterator<Item = (String, Vec<u8>)>,
) -> Workspace {
    let dir = scratch.0.join(subdir);
    fs::create_dir_all(&dir).unwrap();
    let paths: Vec<_> = files
        .into_iter()
        .map(|(name, contents)| {
            let path = dir.join(name);
            fs::write(&path, contents).unwrap();
            path
        })
        .collect();
    Workspace::open(paths).unwrap()
}

fn workspace_files(workspace: &Workspace) -> BTreeMap<String, String> {
    let view = workspace.view();
    let mut map = BTreeMap::new();
    let fp = workspace.input_fingerprint().unwrap();
    let proj = workspace.project_projection(&fp).unwrap();
    for file in &proj.sources {
        let content = workspace.source_text(&file.source_id).unwrap();
        let name = std::path::Path::new(&file.path)
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        map.insert(name, content);
    }
    let _ = view;
    map
}

fn module_contents<'a>(xml: &'a str, name: &str) -> &'a str {
    let doc = Document::parse(xml).unwrap();
    let module = doc
        .descendants()
        .find(|node| {
            node.has_tag_name("ECUC-MODULE-CONFIGURATION-VALUES")
                && node
                    .children()
                    .any(|child| child.has_tag_name("SHORT-NAME") && child.text() == Some(name))
        })
        .unwrap_or_else(|| panic!("module {name} not found"));
    &xml[module.range()]
}

fn dual_dbc_workspace(scratch: &Scratch, subdir: &str, second_dbc: &str) -> Workspace {
    let (files, _) = generate_dbc_project_files("Ecu", "Ecu", &[input("CAN0", BUS_A)]).unwrap();
    let mut workspace = open_workspace(
        scratch,
        subdir,
        files.into_iter().map(|file| {
            let text = if file.path == "extract.arxml" {
                file.contents.replace(
                    "<SHORT-NAME>CAN0</SHORT-NAME>",
                    "<!-- preserved channel 0 note -->\n          <SHORT-NAME>CAN0</SHORT-NAME>",
                )
            } else {
                file.contents
            };
            (file.path, text.into_bytes())
        }),
    );
    let add_req = add_request("CAN1");
    let add_in = input("CAN1", second_dbc);
    let preview = workspace
        .preview_dbc_channel_addition_text(&add_req, &add_in)
        .unwrap();
    assert!(preview.can_apply, "{:?}", preview.findings);
    workspace
        .apply_dbc_channel_addition_text(&add_req, &add_in, &preview.revision)
        .unwrap();
    // Re-open saved files into a clean workspace so undo history starts at 0.
    let saved_files = workspace_files(&workspace);
    open_workspace(
        scratch,
        &format!("{subdir}-clean"),
        saved_files
            .into_iter()
            .map(|(name, text)| (name, text.into_bytes())),
    )
}

/// Strip diagnostic transport links (CanTp/Dcm/N-PDU) from a DBC-imported project so its
/// Channel 0 has no external diagnostic references and can be cleanly removed to reach 0 channels.
fn strip_diagnostics(files: Vec<(String, String)>) -> Vec<(String, Vec<u8>)> {
    files
        .into_iter()
        .map(|(name, mut xml)| {
            if name == "extract.arxml" {
                let doc = Document::parse(&xml).unwrap();
                let mut ranges = Vec::new();
                for node in doc.descendants().filter(|n| n.is_element()) {
                    let short = node
                        .children()
                        .find(|c| c.has_tag_name("SHORT-NAME"))
                        .and_then(|c| c.text())
                        .unwrap_or("");
                    if (matches!(
                        node.tag_name().name(),
                        "CAN-FRAME-TRIGGERING"
                            | "PDU-TRIGGERING"
                            | "FRAME-PORT"
                            | "I-PDU-PORT"
                            | "CAN-FRAME"
                            | "N-PDU"
                    ) && short.starts_with("Diag"))
                        || (node.has_tag_name("COMPONENT-IREF")
                            && node
                                .descendants()
                                .any(|d| d.text().is_some_and(|t| t.contains("DcmService"))))
                        || (node.has_tag_name("FIBEX-ELEMENT-REF-CONDITIONAL")
                            && node.descendants().any(|d| {
                                d.text().is_some_and(|t| {
                                    t.contains("/DiagRequest") || t.contains("/DiagResponse")
                                })
                            }))
                    {
                        ranges.push(node.range());
                    }
                }
                ranges.sort_by_key(|r| std::cmp::Reverse(r.start));
                for r in ranges {
                    xml.replace_range(r, "");
                }
            } else if name == "ecuc.arxml" {
                let doc = Document::parse(&xml).unwrap();
                let mut ranges = Vec::new();
                for node in doc.descendants().filter(|n| n.is_element()) {
                    let short = node
                        .children()
                        .find(|c| c.has_tag_name("SHORT-NAME"))
                        .and_then(|c| c.text())
                        .unwrap_or("");
                    let def = node
                        .children()
                        .find(|c| c.has_tag_name("DEFINITION-REF"))
                        .and_then(|c| c.text())
                        .unwrap_or("");
                    let remove_module = node.has_tag_name("ECUC-MODULE-CONFIGURATION-VALUES")
                        && matches!(short, "CanTp" | "Dcm");
                    let remove_diag_container = node.has_tag_name("ECUC-CONTAINER-VALUE")
                        && (short.starts_with("DiagRequest")
                            || short.starts_with("DiagResponse")
                            || (def.ends_with("/RteBswModuleInstance")
                                && matches!(short, "CanTp" | "Dcm"))
                            || (def.ends_with("/RteSwComponentInstance") && short == "DcmService")
                            || (def.ends_with("/RteEventToTaskMapping")
                                && node.descendants().any(|d| {
                                    d.has_tag_name("VALUE-REF")
                                        && d.text().is_some_and(|t| t.ends_with("/InvokeReadData"))
                                })));
                    let remove_dcm_ref = (node.has_tag_name("ECUC-INSTANCE-REFERENCE-VALUE")
                        && node.descendants().any(|d| {
                            d.has_tag_name("TARGET-REF")
                                && d.text() == Some("/Application/ReferenceComposition/DcmService")
                        }))
                        || (node.has_tag_name("ECUC-MODULE-CONFIGURATION-VALUES-REF-CONDITIONAL")
                            && node.descendants().any(|d| {
                                d.text()
                                    .is_some_and(|t| t.ends_with("/CanTp") || t.ends_with("/Dcm"))
                            }));
                    if remove_module || remove_diag_container || remove_dcm_ref {
                        ranges.push(node.range());
                    }
                }
                ranges.sort_by_key(|r| std::cmp::Reverse(r.start));
                // Deduplicate nested ranges before applying.
                let mut filtered: Vec<std::ops::Range<usize>> = Vec::new();
                for r in ranges {
                    if !filtered
                        .iter()
                        .any(|outer| outer.start <= r.start && r.end <= outer.end)
                    {
                        filtered.retain(|inner| !(r.start <= inner.start && inner.end <= r.end));
                        filtered.push(r);
                    }
                }
                filtered.sort_by_key(|r| std::cmp::Reverse(r.start));
                for r in filtered {
                    xml.replace_range(r, "");
                }
            } else if name == "composition.arxml" {
                let doc = Document::parse(&xml).unwrap();
                let mut ranges = Vec::new();
                for node in doc.descendants().filter(|n| n.is_element()) {
                    let short = node
                        .children()
                        .find(|c| c.has_tag_name("SHORT-NAME"))
                        .and_then(|c| c.text())
                        .unwrap_or("");
                    if (node.has_tag_name("SW-COMPONENT-PROTOTYPE") && short == "DcmService")
                        || (node.has_tag_name("ASSEMBLY-SW-CONNECTOR")
                            && node
                                .descendants()
                                .any(|d| d.text().is_some_and(|t| t.contains("DcmService"))))
                    {
                        ranges.push(node.range());
                    }
                }
                ranges.sort_by_key(|r| std::cmp::Reverse(r.start));
                for r in ranges {
                    xml.replace_range(r, "");
                }
                // Remove empty CONNECTORS wrapper if all connectors were deleted.
                let doc2 = Document::parse(&xml).unwrap();
                if let Some(empty_conn) = doc2
                    .descendants()
                    .find(|n| n.has_tag_name("CONNECTORS") && !n.children().any(|c| c.is_element()))
                {
                    xml.replace_range(empty_conn.range(), "");
                }
            } else if name == "services.arxml" {
                let doc = Document::parse(&xml).unwrap();
                let mut ranges = Vec::new();
                for node in doc.descendants().filter(|n| {
                    n.is_element()
                        && n.parent_element()
                            .is_some_and(|p| p.has_tag_name("ELEMENTS"))
                }) {
                    let short = node
                        .children()
                        .find(|c| c.has_tag_name("SHORT-NAME"))
                        .and_then(|c| c.text())
                        .unwrap_or("");
                    if short.starts_with("Dcm") || short.starts_with("DCM") {
                        ranges.push(node.range());
                    }
                }
                ranges.sort_by_key(|r| std::cmp::Reverse(r.start));
                for r in ranges {
                    xml.replace_range(r, "");
                }
            } else if name == "bsw.arxml" {
                let doc = Document::parse(&xml).unwrap();
                let mut ranges = Vec::new();
                for node in doc.descendants().filter(|n| n.has_tag_name("AR-PACKAGE")) {
                    let short = node
                        .children()
                        .find(|c| c.has_tag_name("SHORT-NAME"))
                        .and_then(|c| c.text())
                        .unwrap_or("");
                    if matches!(short, "AUTOSAR_CanTp" | "AUTOSAR_Dcm") {
                        ranges.push(node.range());
                    }
                }
                ranges.sort_by_key(|r| std::cmp::Reverse(r.start));
                for r in ranges {
                    xml.replace_range(r, "");
                }
            } else if name == "application.arxml" {
                let doc = Document::parse(&xml).unwrap();
                let mut ranges = Vec::new();
                for node in doc.descendants().filter(|n| n.is_element()) {
                    let short = node
                        .children()
                        .find(|c| c.has_tag_name("SHORT-NAME"))
                        .and_then(|c| c.text())
                        .unwrap_or("");
                    if matches!(
                        short,
                        "ApplicationValue" | "InvokeReadData" | "ServerReadData"
                    ) {
                        ranges.push(node.range());
                    }
                }
                ranges.sort_by_key(|r| std::cmp::Reverse(r.start));
                for r in ranges {
                    xml.replace_range(r, "");
                }
            }
            (name, xml.into_bytes())
        })
        .collect()
}

#[test]
fn dbc_source_unit_allows_package_edits_and_channel_removal() {
    use autosar_config_core::project_model::{ChangeSet, ConfigurationChange, ObjectRef};
    let scratch = Scratch::new();
    let original = dual_dbc_workspace(&scratch, "units", BUS_A);
    let mut files = workspace_files(&original);
    let extract = files.get_mut("extract.arxml").unwrap();
    *extract = extract.replacen(
        "<AR-PACKAGES>",
        r#"<AR-PACKAGES>
<AR-PACKAGE><SHORT-NAME>Units</SHORT-NAME><ADMIN-DATA><SDGS>
<SDG GID="DbcSource"><SD GID="unit">km/h</SD></SDG>
</SDGS></ADMIN-DATA></AR-PACKAGE>
<AR-PACKAGE><SHORT-NAME>h</SHORT-NAME></AR-PACKAGE>"#,
        1,
    );
    let mut ws = open_workspace(
        &scratch,
        "units-edits",
        files
            .into_iter()
            .map(|(name, text)| (name, text.into_bytes())),
    );
    let view = ws
        .project_projection(&ws.input_fingerprint().unwrap())
        .unwrap();
    let object = ObjectRef::Existing {
        object_id: view
            .objects
            .iter()
            .find(|o| o.path == "/h")
            .unwrap()
            .object_id
            .clone(),
    };
    for change in [
        ConfigurationChange::RenameInstance {
            change_id: "rename".into(),
            object: object.clone(),
            expected_short_name: "h".into(),
            short_name: "Hour".into(),
        },
        ConfigurationChange::RemoveInstance {
            change_id: "remove".into(),
            object,
            expected_short_name: "h".into(),
        },
    ] {
        let set = ChangeSet {
            workspace_epoch: view.workspace_epoch.clone(),
            input_fingerprint: ws.input_fingerprint().unwrap(),
            definition_fingerprint: view.definition_fingerprint.clone(),
            changes: vec![change],
        };
        let preview = ws.prepare_change(&set).unwrap();
        ws.apply_change(&set, &preview.change_revision).unwrap();
        ws.undo().unwrap();
    }
    let req = CanChannelRemovalRequest {
        cluster_path: "/Extract/CAN1".into(),
    };
    let preview = ws.preview_can_channel_removal(&req).unwrap();
    assert!(preview.can_apply, "{:?}", preview.findings);
    ws.apply_can_channel_removal(&req, &preview.revision)
        .unwrap();
    assert!(workspace_files(&ws)["extract.arxml"].contains(">km/h</SD>"));
}

#[test]
fn dual_channel_removal_preserves_remaining_channel_generates_c_and_supports_undo_redo() {
    let scratch = Scratch::new();
    let mut workspace = dual_dbc_workspace(&scratch, "dual-basic", BUS_A);
    let before_files = workspace_files(&workspace);
    assert_eq!(workspace.list_dbc_channels().unwrap().len(), 2);

    let req = CanChannelRemovalRequest {
        cluster_path: "/Extract/CAN1".into(),
    };
    let preview = workspace.preview_can_channel_removal(&req).unwrap();
    assert!(
        preview.can_apply,
        "findings={:?} impacts={:?}",
        preview.findings, preview.reference_impacts
    );
    assert_eq!(preview.channel_name, "CAN1");
    assert_eq!(preview.remaining_channels, 1);
    assert_eq!(preview.stats.removed_frames, 2);
    assert_eq!(preview.stats.removed_signals, 2);
    assert!(preview.reference_impacts.is_empty());
    assert_eq!(preview.preserved.other_channels, vec!["CAN0".to_owned()]);
    assert!(
        preview.files.iter().any(|f| f.changed),
        "preview must report changed ARXML files with red/green diffs"
    );

    // Untouched global modules and CAN0 comment must be preserved byte-for-byte.
    let extract_preview = preview
        .files
        .iter()
        .find(|f| f.path.ends_with("extract.arxml"))
        .unwrap();
    assert!(
        extract_preview
            .after
            .as_deref()
            .unwrap()
            .contains("<!-- preserved channel 0 note -->\n          <SHORT-NAME>CAN0</SHORT-NAME>")
    );
    let ecuc_preview = preview
        .files
        .iter()
        .find(|f| f.path.ends_with("ecuc.arxml"))
        .unwrap();
    for module in ["Os", "Dcm", "CanTp", "Mcu", "Dem", "Det"] {
        assert_eq!(
            module_contents(ecuc_preview.before.as_deref().unwrap(), module),
            module_contents(ecuc_preview.after.as_deref().unwrap(), module),
            "module {module} must be preserved byte-for-byte"
        );
    }

    // Stale revision must be rejected without modifying the workspace.
    assert!(
        workspace
            .apply_can_channel_removal(&req, "stale-revision")
            .is_err()
    );
    assert_eq!(workspace.history_state().undo_depth, 0);

    // Apply removal as one undoable step.
    let stats = workspace
        .apply_can_channel_removal(&req, &preview.revision)
        .unwrap();
    assert_eq!(stats.remaining_channels, 1);
    assert_eq!(stats.removed_frames, 2);
    assert_eq!(stats.removed_signals, 2);
    assert_eq!(workspace.history_state().undo_depth, 1);
    assert_eq!(workspace.list_dbc_channels().unwrap().len(), 1);
    assert!(workspace.validate().unwrap().issues.is_empty());

    // Remaining channel must pass full ECU integration planning and C code generation.
    generate(&workspace, &scratch);

    let after_files = workspace_files(&workspace);
    assert_ne!(before_files, after_files);

    // Single-step undo must restore every ARXML file byte-for-byte.
    workspace.undo().unwrap();
    assert_eq!(workspace_files(&workspace), before_files);
    assert_eq!(workspace.list_dbc_channels().unwrap().len(), 2);
    assert_eq!(workspace.history_state().undo_depth, 0);
    assert!(workspace.history_state().can_redo);

    // Single-step redo must re-apply the exact removal byte-for-byte.
    workspace.redo().unwrap();
    assert_eq!(workspace_files(&workspace), after_files);
    assert_eq!(workspace.list_dbc_channels().unwrap().len(), 1);
    assert_eq!(workspace.history_state().undo_depth, 1);
}

#[test]
fn removing_channel_with_cansm_cannm_and_com_signal_group_leaves_zero_dangling_references() {
    let scratch = Scratch::new();
    // Start from CanSM + CanNm + Nm + Dem + NvM single-channel ECU, then add CAN1 with ComSignalGroup.
    let sources = support::nm::sources(1, 1, false, true);
    let mut workspace = open_workspace(
        &scratch,
        "nm-siggroup",
        sources
            .iter()
            .map(|source| (source.logical_path().to_owned(), source.bytes().to_vec())),
    );
    let add_req = DbcChannelAdditionRequest {
        ecu_node: Some("Ecu".into()),
        ..add_request("CAN1")
    };
    let add_in = input("CAN1", BUS_B_WITH_GROUP);
    let add_preview = workspace
        .preview_dbc_channel_addition_text(&add_req, &add_in)
        .unwrap();
    assert!(add_preview.can_apply, "{:?}", add_preview.findings);
    workspace
        .apply_dbc_channel_addition_text(&add_req, &add_in, &add_preview.revision)
        .unwrap();
    assert!(workspace.validate().unwrap().issues.is_empty());

    // Also verify a CanNm + Nm binding attached to CAN1 gets cleanly removed alongside CanSM & ComSignalGroup.
    let mut files = workspace_files(&workspace);
    {
        let extract = files.get_mut("extract.arxml").unwrap();
        let nm_extract_elems = r#"        <NM-PDU>
          <SHORT-NAME>RxNmCan1Pdu</SHORT-NAME>
          <LENGTH>8</LENGTH>
        </NM-PDU>
        <CAN-FRAME>
          <SHORT-NAME>RxNmCan1Frame</SHORT-NAME>
          <FRAME-LENGTH>8</FRAME-LENGTH>
          <PDU-TO-FRAME-MAPPINGS>
            <PDU-TO-FRAME-MAPPING>
              <SHORT-NAME>RxNmCan1PduMap</SHORT-NAME>
              <PACKING-BYTE-ORDER>MOST-SIGNIFICANT-BYTE-LAST</PACKING-BYTE-ORDER>
              <PDU-REF DEST="NM-PDU">/Extract/RxNmCan1Pdu</PDU-REF>
              <START-POSITION>0</START-POSITION>
            </PDU-TO-FRAME-MAPPING>
          </PDU-TO-FRAME-MAPPINGS>
        </CAN-FRAME>
"#;
        let can1_pos = extract.find("<SHORT-NAME>CAN1</SHORT-NAME>").unwrap();
        let can1_start = extract[..can1_pos].rfind("<CAN-CLUSTER>").unwrap();
        extract.insert_str(can1_start, nm_extract_elems);

        let can1_pos = extract.find("<SHORT-NAME>CAN1</SHORT-NAME>").unwrap();
        let ft_pos = extract[can1_pos..].find("</FRAME-TRIGGERINGS>").unwrap() + can1_pos;
        extract.insert_str(
            ft_pos,
            r#"                    <CAN-FRAME-TRIGGERING>
                      <SHORT-NAME>RxNmCan1Trigger</SHORT-NAME>
                      <FRAME-PORT-REFS>
                        <FRAME-PORT-REF DEST="FRAME-PORT">/Extract/Ecu/CAN1_Connector/RxNmCan1FramePort</FRAME-PORT-REF>
                      </FRAME-PORT-REFS>
                      <FRAME-REF DEST="CAN-FRAME">/Extract/RxNmCan1Frame</FRAME-REF>
                      <PDU-TRIGGERINGS>
                        <PDU-TRIGGERING-REF-CONDITIONAL>
                          <PDU-TRIGGERING-REF DEST="PDU-TRIGGERING">/Extract/CAN1/Channel/RxNmCan1PduTrigger</PDU-TRIGGERING-REF>
                        </PDU-TRIGGERING-REF-CONDITIONAL>
                      </PDU-TRIGGERINGS>
                      <CAN-ADDRESSING-MODE>STANDARD</CAN-ADDRESSING-MODE>
                      <CAN-FD-FRAME-SUPPORT>false</CAN-FD-FRAME-SUPPORT>
                      <IDENTIFIER>1300</IDENTIFIER>
                    </CAN-FRAME-TRIGGERING>
"#,
        );
        let can1_pos = extract.find("<SHORT-NAME>CAN1</SHORT-NAME>").unwrap();
        let after_ft = extract[can1_pos..].find("</FRAME-TRIGGERINGS>").unwrap() + can1_pos;
        let pt_pos = extract[after_ft..].find("</PDU-TRIGGERINGS>").unwrap() + after_ft;
        extract.insert_str(
            pt_pos,
            r#"                    <PDU-TRIGGERING>
                      <SHORT-NAME>RxNmCan1PduTrigger</SHORT-NAME>
                      <I-PDU-PORT-REFS>
                        <I-PDU-PORT-REF DEST="I-PDU-PORT">/Extract/Ecu/CAN1_Connector/RxNmCan1PduPort</I-PDU-PORT-REF>
                      </I-PDU-PORT-REFS>
                      <I-PDU-REF DEST="NM-PDU">/Extract/RxNmCan1Pdu</I-PDU-REF>
                    </PDU-TRIGGERING>
"#,
        );
        let conn_pos = extract
            .find("<SHORT-NAME>CAN1_Connector</SHORT-NAME>")
            .unwrap();
        let ports_pos = extract[conn_pos..]
            .find("</ECU-COMM-PORT-INSTANCES>")
            .unwrap()
            + conn_pos;
        extract.insert_str(
            ports_pos,
            r#"                <FRAME-PORT>
                  <SHORT-NAME>RxNmCan1FramePort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>IN</COMMUNICATION-DIRECTION>
                </FRAME-PORT>
                <I-PDU-PORT>
                  <SHORT-NAME>RxNmCan1PduPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>IN</COMMUNICATION-DIRECTION>
                </I-PDU-PORT>
"#,
        );

        // Also add Tx NM frame so active CanNm mode passes full integration check.
        let can1_pos = extract.find("<SHORT-NAME>CAN1</SHORT-NAME>").unwrap();
        let can1_start = extract[..can1_pos].rfind("<CAN-CLUSTER>").unwrap();
        extract.insert_str(
            can1_start,
            r#"        <NM-PDU>
          <SHORT-NAME>TxNmCan1Pdu</SHORT-NAME>
          <LENGTH>8</LENGTH>
        </NM-PDU>
        <CAN-FRAME>
          <SHORT-NAME>TxNmCan1Frame</SHORT-NAME>
          <FRAME-LENGTH>8</FRAME-LENGTH>
          <PDU-TO-FRAME-MAPPINGS>
            <PDU-TO-FRAME-MAPPING>
              <SHORT-NAME>TxNmCan1PduMap</SHORT-NAME>
              <PACKING-BYTE-ORDER>MOST-SIGNIFICANT-BYTE-LAST</PACKING-BYTE-ORDER>
              <PDU-REF DEST="NM-PDU">/Extract/TxNmCan1Pdu</PDU-REF>
              <START-POSITION>0</START-POSITION>
            </PDU-TO-FRAME-MAPPING>
          </PDU-TO-FRAME-MAPPINGS>
        </CAN-FRAME>
"#,
        );
        let can1_pos = extract.find("<SHORT-NAME>CAN1</SHORT-NAME>").unwrap();
        let ft_pos = extract[can1_pos..].find("</FRAME-TRIGGERINGS>").unwrap() + can1_pos;
        extract.insert_str(
            ft_pos,
            r#"                    <CAN-FRAME-TRIGGERING>
                      <SHORT-NAME>TxNmCan1Trigger</SHORT-NAME>
                      <FRAME-PORT-REFS>
                        <FRAME-PORT-REF DEST="FRAME-PORT">/Extract/Ecu/CAN1_Connector/TxNmCan1FramePort</FRAME-PORT-REF>
                      </FRAME-PORT-REFS>
                      <FRAME-REF DEST="CAN-FRAME">/Extract/TxNmCan1Frame</FRAME-REF>
                      <PDU-TRIGGERINGS>
                        <PDU-TRIGGERING-REF-CONDITIONAL>
                          <PDU-TRIGGERING-REF DEST="PDU-TRIGGERING">/Extract/CAN1/Channel/TxNmCan1PduTrigger</PDU-TRIGGERING-REF>
                        </PDU-TRIGGERING-REF-CONDITIONAL>
                      </PDU-TRIGGERINGS>
                      <CAN-ADDRESSING-MODE>STANDARD</CAN-ADDRESSING-MODE>
                      <CAN-FD-FRAME-SUPPORT>false</CAN-FD-FRAME-SUPPORT>
                      <IDENTIFIER>1301</IDENTIFIER>
                    </CAN-FRAME-TRIGGERING>
"#,
        );
        let can1_pos = extract.find("<SHORT-NAME>CAN1</SHORT-NAME>").unwrap();
        let after_ft = extract[can1_pos..].find("</FRAME-TRIGGERINGS>").unwrap() + can1_pos;
        let pt_pos = extract[after_ft..].find("</PDU-TRIGGERINGS>").unwrap() + after_ft;
        extract.insert_str(
            pt_pos,
            r#"                    <PDU-TRIGGERING>
                      <SHORT-NAME>TxNmCan1PduTrigger</SHORT-NAME>
                      <I-PDU-PORT-REFS>
                        <I-PDU-PORT-REF DEST="I-PDU-PORT">/Extract/Ecu/CAN1_Connector/TxNmCan1PduPort</I-PDU-PORT-REF>
                      </I-PDU-PORT-REFS>
                      <I-PDU-REF DEST="NM-PDU">/Extract/TxNmCan1Pdu</I-PDU-REF>
                    </PDU-TRIGGERING>
"#,
        );
        let conn_pos = extract
            .find("<SHORT-NAME>CAN1_Connector</SHORT-NAME>")
            .unwrap();
        let ports_pos = extract[conn_pos..]
            .find("</ECU-COMM-PORT-INSTANCES>")
            .unwrap()
            + conn_pos;
        extract.insert_str(
            ports_pos,
            r#"                <FRAME-PORT>
                  <SHORT-NAME>TxNmCan1FramePort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>OUT</COMMUNICATION-DIRECTION>
                </FRAME-PORT>
                <I-PDU-PORT>
                  <SHORT-NAME>TxNmCan1PduPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>OUT</COMMUNICATION-DIRECTION>
                </I-PDU-PORT>
"#,
        );
        // Fix ECU-INSTANCE short name if fixture uses ReferenceEcu instead of Ecu.
        let doc = Document::parse(extract).unwrap();
        let ecu_name = doc
            .descendants()
            .find(|n| n.has_tag_name("ECU-INSTANCE"))
            .and_then(|n| {
                n.children()
                    .find(|c| c.has_tag_name("SHORT-NAME"))
                    .and_then(|c| c.text())
            })
            .unwrap()
            .to_owned();
        if ecu_name != "Ecu" {
            *extract = extract.replace(
                "/Extract/Ecu/CAN1_Connector/",
                &format!("/Extract/{ecu_name}/CAN1_Connector/"),
            );
        }
    }
    {
        let ecuc = files.get_mut("ecuc.arxml").unwrap();
        // Flip CAN1_ComM ComMNmVariant from NONE to FULL.
        let comm_pos = ecuc.find("<SHORT-NAME>CAN1_ComM</SHORT-NAME>").unwrap();
        let variant_pos = ecuc[comm_pos..].find("<VALUE>NONE</VALUE>").unwrap() + comm_pos;
        ecuc.replace_range(
            variant_pos..variant_pos + "<VALUE>NONE</VALUE>".len(),
            "<VALUE>FULL</VALUE>",
        );
        // Add EcuC Pdus for RxNmCan1 / TxNmCan1.
        let pdus_pos = ecuc.find("<SHORT-NAME>Pdus</SHORT-NAME>").unwrap();
        let pdus_sub = ecuc[pdus_pos..].find("<SUB-CONTAINERS>").unwrap()
            + pdus_pos
            + "<SUB-CONTAINERS>".len();
        ecuc.insert_str(
            pdus_sub,
            r#"
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>RxNmCan1Pdu</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/PduLength</DEFINITION-REF>
                          <VALUE>8</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef</DEFINITION-REF>
                          <VALUE-REF DEST="CAN-FRAME-TRIGGERING">/Extract/CAN1/Channel/RxNmCan1Trigger</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>TxNmCan1Pdu</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/PduLength</DEFINITION-REF>
                          <VALUE>8</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef</DEFINITION-REF>
                          <VALUE-REF DEST="CAN-FRAME-TRIGGERING">/Extract/CAN1/Channel/TxNmCan1Trigger</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#,
        );
        // Add CanIf Rx/Tx PDU Cfgs for RxNmCan1 / TxNmCan1 on CAN1 HRH/Buffer using next dense handles.
        let next_rx_id = ecuc.matches("/CanIfRxPduCfg</DEFINITION-REF>").count();
        let next_tx_id = ecuc.matches("/CanIfTxPduCfg</DEFINITION-REF>").count();
        let canif_init = ecuc.find("/CanIfInitCfg</DEFINITION-REF>").unwrap();
        let canif_sub = ecuc[canif_init..].find("<SUB-CONTAINERS>").unwrap()
            + canif_init
            + "<SUB-CONTAINERS>".len();
        let canif_nm_xml = format!(
            r#"
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>RxNmCan1</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId</DEFINITION-REF>
                          <VALUE>1300</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-TEXTUAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType</DEFINITION-REF>
                          <VALUE>STANDARD_NO_FD_CAN</VALUE>
                        </ECUC-TEXTUAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength</DEFINITION-REF>
                          <VALUE>8</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLengthCheck</DEFINITION-REF>
                          <VALUE>true</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduId</DEFINITION-REF>
                          <VALUE>{next_rx_id}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduReadData</DEFINITION-REF>
                          <VALUE>false</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduReadNotifyStatus</DEFINITION-REF>
                          <VALUE>false</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/CanIf/Config/Handles/CAN1_Receive</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/RxNmCan1Pdu</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>TxNmCan1</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId</DEFINITION-REF>
                          <VALUE>1301</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-TEXTUAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanIdType</DEFINITION-REF>
                          <VALUE>STANDARD_CAN</VALUE>
                        </ECUC-TEXTUAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduId</DEFINITION-REF>
                          <VALUE>{next_tx_id}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduReadNotifyStatus</DEFINITION-REF>
                          <VALUE>false</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduTruncation</DEFINITION-REF>
                          <VALUE>false</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-TEXTUAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduType</DEFINITION-REF>
                          <VALUE>STATIC</VALUE>
                        </ECUC-TEXTUAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduBufferRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/CanIf/Config/CAN1_TransmitBuffer</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/TxNmCan1Pdu</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#
        );
        ecuc.insert_str(canif_sub, &canif_nm_xml);
        // Add CanNmChannelConfig + NmChannelConfig for CAN1_ComM.
        let cannm_ch = ecuc.find("/CanNmGlobalConfig</DEFINITION-REF>").unwrap();
        let cannm_sub = ecuc[cannm_ch..].find("<SUB-CONTAINERS>").unwrap()
            + cannm_ch
            + "<SUB-CONTAINERS>".len();
        let cannm_channel_xml = format!(
            r#"
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>ChannelCan1</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmBusLoadReductionActive</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmCarWakeUpRxEnabled</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmMsgReducedTime</DEFINITION-REF><VALUE>0.003</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmRepeatMsgIndEnabled</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmStayInPbsEnabled</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmNodeId</DEFINITION-REF><VALUE>8</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmNodeIdEnabled</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmNodeDetectionEnabled</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmPduNidPosition</DEFINITION-REF><VALUE>CANNM_PDU_BYTE_0</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                        <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmPduCbvPosition</DEFINITION-REF><VALUE>CANNM_PDU_BYTE_1</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmImmediateNmTransmissions</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmMsgCycleTime</DEFINITION-REF><VALUE>0.005</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmMsgCycleOffset</DEFINITION-REF><VALUE>0.001</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmRepeatMessageTime</DEFINITION-REF><VALUE>0.010</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmTimeoutTime</DEFINITION-REF><VALUE>0.020</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmWaitBusSleepTime</DEFINITION-REF><VALUE>0.015</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmComMNetworkHandleRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/ComM/Config/CAN1_ComM</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                      <SUB-CONTAINERS>
                        <ECUC-CONTAINER-VALUE>
                          <SHORT-NAME>Rx</SHORT-NAME>
                          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmRxPdu</DEFINITION-REF>
                          <PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmRxPdu/CanNmRxPduId</DEFINITION-REF><VALUE>{next_rx_id}</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES>
                          <REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmRxPdu/CanNmRxPduRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/RxNmCan1Pdu</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>
                        </ECUC-CONTAINER-VALUE>
                        <ECUC-CONTAINER-VALUE>
                          <SHORT-NAME>Tx</SHORT-NAME>
                          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmTxPdu</DEFINITION-REF>
                          <PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmTxPdu/CanNmTxConfirmationPduId</DEFINITION-REF><VALUE>{next_tx_id}</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES>
                          <REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmTxPdu/CanNmTxPduRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/TxNmCan1Pdu</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>
                        </ECUC-CONTAINER-VALUE>
                      </SUB-CONTAINERS>
                    </ECUC-CONTAINER-VALUE>
"#
        );
        ecuc.insert_str(cannm_sub, &cannm_channel_xml);
        *ecuc = ecuc.replace(
            "/NmNumberOfChannels</DEFINITION-REF><VALUE>1</VALUE>",
            "/NmNumberOfChannels</DEFINITION-REF><VALUE>2</VALUE>",
        );
        let nm_mod = ecuc.find("/AUTOSAR/EcucDefs/Nm</DEFINITION-REF>").unwrap();
        let nm_con = ecuc[nm_mod..].find("</CONTAINERS>").unwrap() + nm_mod;
        ecuc.insert_str(
            nm_con,
            r#"
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>ChannelCan1</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Nm/NmChannelConfig</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmPassiveModeEnabled</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmPncBitVectorLength</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmChannelSleepMaster</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmComMChannelRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/ComM/Config/CAN1_ComM</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                      <SUB-CONTAINERS>
                        <ECUC-CONTAINER-VALUE>
                          <SHORT-NAME>Bus</SHORT-NAME>
                          <DEFINITION-REF DEST="ECUC-CHOICE-CONTAINER-DEF">/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType</DEFINITION-REF>
                          <SUB-CONTAINERS>
                            <ECUC-CONTAINER-VALUE>
                              <SHORT-NAME>CAN</SHORT-NAME>
                              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmStandardBusNmConfig</DEFINITION-REF>
                              <PARAMETER-VALUES>
                                <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmStandardBusNmConfig/NmStandardBusType</DEFINITION-REF><VALUE>NM_BUSNM_CANNM</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                              </PARAMETER-VALUES>
                            </ECUC-CONTAINER-VALUE>
                          </SUB-CONTAINERS>
                        </ECUC-CONTAINER-VALUE>
                      </SUB-CONTAINERS>
                    </ECUC-CONTAINER-VALUE>
"#,
        );
    }

    let mut workspace = open_workspace(
        &scratch,
        "nm-siggroup-2ch",
        files.into_iter().map(|(k, v)| (k, v.into_bytes())),
    );
    let issues = workspace.validate().unwrap().issues;
    assert!(issues.is_empty(), "fixture issues: {issues:?}");
    if let Err(diags) = workspace.integration_plan() {
        panic!("nm-siggroup-2ch fixture integration_plan failed: {diags:?}");
    }

    let before = workspace_files(&workspace);
    let req = CanChannelRemovalRequest {
        cluster_path: "/Extract/CAN1".into(),
    };
    let preview = workspace.preview_can_channel_removal(&req).unwrap();
    assert!(
        preview.can_apply,
        "findings={:?} impacts={:?}",
        preview.findings, preview.reference_impacts
    );
    assert_eq!(preview.stats.removed_signal_groups, 1);

    let stats = workspace
        .apply_can_channel_removal(&req, &preview.revision)
        .unwrap();
    assert_eq!(stats.remaining_channels, 1);
    assert_eq!(stats.removed_signal_groups, 1);
    assert!(workspace.validate().unwrap().issues.is_empty());

    let after = workspace_files(&workspace);
    // Dem, NvM, Fee must remain byte-for-byte untouched.
    for module in ["Dem", "NvM", "Fee"] {
        assert_eq!(
            module_contents(&before["ecuc.arxml"], module),
            module_contents(&after["ecuc.arxml"], module),
            "module {module} must be byte-for-byte preserved"
        );
    }
    // Verify CanSM, CanNm, Nm, ComSignalGroup, I-SIGNAL-GROUP, SYSTEM-SIGNAL-GROUP, and NM PDUs of CAN1 are gone.
    assert_eq!(
        after["ecuc.arxml"]
            .matches("/CanSMManagerNetwork</DEFINITION-REF>")
            .count(),
        1
    );
    assert_eq!(
        after["ecuc.arxml"]
            .matches("/CanNmChannelConfig</DEFINITION-REF>")
            .count(),
        1
    );
    assert_eq!(
        after["ecuc.arxml"]
            .matches("/NmChannelConfig</DEFINITION-REF>")
            .count(),
        1
    );
    assert!(!after["ecuc.arxml"].contains("ComSignalGroup</DEFINITION-REF>"));
    assert!(!after["ecuc.arxml"].contains("RxNmCan1"));
    assert!(!after["ecuc.arxml"].contains("TxNmCan1"));
    assert!(!after["extract.arxml"].contains("<I-SIGNAL-GROUP>"));
    assert!(!after["extract.arxml"].contains("<SYSTEM-SIGNAL-GROUP>"));
    assert!(!after["extract.arxml"].contains("RxNmCan1"));
    assert!(!after["types.arxml"].contains("WheelGroup"));

    // Remaining channel passes full ECU integration planning and C code generation.
    generate(&workspace, &scratch);
}

#[test]
fn blocking_references_prevent_removal_for_diagnostics_gateway_and_swc() {
    let scratch = Scratch::new();
    let workspace = dual_dbc_workspace(&scratch, "blocking", BUS_A);

    // 1. CAN0 carries built-in CanTp/Dcm diagnostic transport -> must be blocked with Diagnostic citations.
    let diag_req = CanChannelRemovalRequest {
        cluster_path: "/Extract/CAN0".into(),
    };
    let diag_preview = workspace.preview_can_channel_removal(&diag_req).unwrap();
    assert!(!diag_preview.can_apply);
    assert!(
        diag_preview
            .reference_impacts
            .iter()
            .any(|i| i.category == DbcReferenceCategory::Diagnostic
                && i.blocking
                && i.referencing_path.contains("/Dcm")),
        "expected Dcm diagnostic blocker: {:?}",
        diag_preview.reference_impacts
    );
    assert!(
        diag_preview
            .reference_impacts
            .iter()
            .any(|i| i.category == DbcReferenceCategory::Diagnostic
                && i.blocking
                && i.referencing_path.contains("/CanTp")),
        "expected CanTp diagnostic blocker: {:?}",
        diag_preview.reference_impacts
    );
    let mut diag_ws = workspace.clone();
    assert!(
        diag_ws
            .apply_can_channel_removal(&diag_req, &diag_preview.revision)
            .is_err()
    );
    assert!(!diag_ws.view().dirty);

    // 2. Inject cross-channel PduR gateway route AND external SWC port mapping referencing CAN1.
    let mut files = workspace_files(&workspace);
    {
        let ecuc = files.get_mut("ecuc.arxml").unwrap();
        let gw_snippet = r#"
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GwCan1Source</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSourcePduHandleId</DEFINITION-REF>
                      <VALUE>90</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduUpTxConf</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/CAN1_SpeedMsgPdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GwCan0Dest</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduHandleId</DEFINITION-REF>
                      <VALUE>91</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRTransmissionConfirmation</DEFINITION-REF>
                      <VALUE>true</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduDataProvision</DEFINITION-REF>
                      <VALUE>PDUR_DIRECT</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/StatusMsgPdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>GwCrossChannel</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath</DEFINITION-REF>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRSrcPduRRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/PduR/Routes/GwCan1Source</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRDestPduRRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/PduR/Routes/GwCan0Dest</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#;
        let routes_pos = ecuc.find("<SHORT-NAME>Routes</SHORT-NAME>").unwrap();
        let sub_pos = ecuc[routes_pos..].find("<SUB-CONTAINERS>").unwrap()
            + routes_pos
            + "<SUB-CONTAINERS>".len();
        ecuc.insert_str(sub_pos, gw_snippet);
    }
    {
        let extract = files.get_mut("extract.arxml").unwrap();
        let swc_mapping = r#"                <SENDER-RECEIVER-TO-SIGNAL-MAPPING>
                  <COMMUNICATION-DIRECTION>IN</COMMUNICATION-DIRECTION>
                  <DATA-ELEMENT-IREF>
                    <CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/CustomBrakeController</CONTEXT-COMPONENT-REF>
                    <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                    <CONTEXT-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/CustomBrakeSwc/WheelSpeedIn</CONTEXT-PORT-REF>
                    <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/Uint16Interface/Value</TARGET-DATA-PROTOTYPE-REF>
                  </DATA-ELEMENT-IREF>
                  <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/CAN1_SpeedKphSystemSignal</SYSTEM-SIGNAL-REF>
                </SENDER-RECEIVER-TO-SIGNAL-MAPPING>
"#;
        let dm_pos = extract.find("</DATA-MAPPINGS>").unwrap();
        extract.insert_str(dm_pos, swc_mapping);
    }

    let mut blocked_ws = open_workspace(
        &scratch,
        "blocked-gw-swc",
        files.into_iter().map(|(k, v)| (k, v.into_bytes())),
    );
    let can1_req = CanChannelRemovalRequest {
        cluster_path: "/Extract/CAN1".into(),
    };
    let blocked_preview = blocked_ws.preview_can_channel_removal(&can1_req).unwrap();
    assert!(!blocked_preview.can_apply);
    assert!(
        blocked_preview.reference_impacts.iter().any(|i| i.category
            == DbcReferenceCategory::GatewayRoute
            && i.blocking
            && i.referencing_path == "/Configuration/PduR/Routes/GwCan1Source"
            && i.target_path == "/Configuration/EcuC/Config/Pdus/CAN1_SpeedMsgPdu"),
        "expected PduR gateway blocker: {:?}",
        blocked_preview.reference_impacts
    );
    assert!(
        blocked_preview.reference_impacts.iter().any(|i| i.category
            == DbcReferenceCategory::SwcRte
            && i.blocking
            && i.referencing_path
                .contains("/Application/CustomBrakeSwc/WheelSpeedIn")
            && i.target_path == "/Extract/CAN1_SpeedKphSystemSignal"),
        "expected external SWC blocker: {:?}",
        blocked_preview.reference_impacts
    );
    assert!(
        blocked_ws
            .apply_can_channel_removal(&can1_req, &blocked_preview.revision)
            .is_err()
    );
    assert!(!blocked_ws.view().dirty);
}

#[test]
fn removing_last_channel_reaches_valid_zero_channel_state_and_allows_readdition() {
    let scratch = Scratch::new();
    let (raw_files, _) = generate_dbc_project_files("Ecu", "Ecu", &[input("CAN0", BUS_A)]).unwrap();
    let stripped = strip_diagnostics(
        raw_files
            .into_iter()
            .map(|f| (f.path, f.contents))
            .collect(),
    );
    let mut workspace = open_workspace(&scratch, "zero-channel", stripped);
    let issues = workspace.validate().unwrap().issues;
    assert!(issues.is_empty(), "zero-channel fixture issues: {issues:?}");
    assert_eq!(workspace.list_dbc_channels().unwrap().len(), 1);
    let initial_files = workspace_files(&workspace);

    let req = CanChannelRemovalRequest {
        cluster_path: "/Extract/CAN0".into(),
    };
    let preview = workspace.preview_can_channel_removal(&req).unwrap();
    assert!(
        preview.can_apply,
        "findings={:?} impacts={:?}",
        preview.findings, preview.reference_impacts
    );
    assert_eq!(preview.remaining_channels, 0);

    let stats = workspace
        .apply_can_channel_removal(&req, &preview.revision)
        .unwrap();
    assert_eq!(stats.remaining_channels, 0);
    assert!(workspace.list_dbc_channels().unwrap().is_empty());
    assert!(workspace.validate().unwrap().issues.is_empty());

    // SourceSafety and Schema scopes must pass cleanly in 0-channel state.
    let fp = workspace.input_fingerprint().unwrap();
    let projection = workspace.project_projection(&fp).unwrap();
    for scope in [ValidationScope::SourceSafety, ValidationScope::Schema] {
        let report = projection
            .validation
            .iter()
            .find(|s| s.scope == scope)
            .unwrap();
        assert_eq!(
            report.status,
            ValidationStatus::Passed,
            "scope {scope:?} diagnostics: {:?}",
            report.diagnostics
        );
    }

    // Re-add a fresh CAN channel via apply_dbc_channel_addition on the 0-channel workspace.
    let readd_req = add_request("BodyCan");
    let readd_in = input("BodyCan", BUS_B_WITH_GROUP);
    let readd_preview = workspace
        .preview_dbc_channel_addition_text(&readd_req, &readd_in)
        .unwrap();
    assert!(readd_preview.can_apply, "{:?}", readd_preview.findings);
    assert_eq!(readd_preview.assigned_controller_id, 0);
    assert_eq!(readd_preview.assigned_can_if_ctrl_id, 0);

    workspace
        .apply_dbc_channel_addition_text(&readd_req, &readd_in, &readd_preview.revision)
        .unwrap();
    assert_eq!(workspace.list_dbc_channels().unwrap().len(), 1);
    assert!(workspace.validate().unwrap().issues.is_empty());
    let fp2 = workspace.input_fingerprint().unwrap();
    let proj2 = workspace.project_projection(&fp2).unwrap();
    for scope in [
        ValidationScope::SourceSafety,
        ValidationScope::Schema,
        ValidationScope::Definition,
    ] {
        let report = proj2.validation.iter().find(|s| s.scope == scope).unwrap();
        assert_eq!(
            report.status,
            ValidationStatus::Passed,
            "post-readd scope {scope:?} diagnostics: {:?}",
            report.diagnostics
        );
    }

    // Undo twice: back to 0 channels, then back to original 1-channel bytes.
    workspace.undo().unwrap();
    assert!(workspace.list_dbc_channels().unwrap().is_empty());
    workspace.undo().unwrap();
    assert_eq!(workspace_files(&workspace), initial_files);
}

#[test]
fn removing_lower_index_channel_warns_on_hand_authored_frame_and_compacts_driver_ids() {
    let scratch = Scratch::new();
    let (raw_files, _) = generate_dbc_project_files("Ecu", "Ecu", &[input("CAN0", BUS_A)]).unwrap();
    let mut files_map: BTreeMap<String, String> = strip_diagnostics(
        raw_files
            .into_iter()
            .map(|f| (f.path, f.contents))
            .collect(),
    )
    .into_iter()
    .map(|(k, v)| (k, String::from_utf8(v).unwrap()))
    .collect();
    // Strip DbcSource ADMIN-DATA from SpeedMsgFrame on CAN0 to make it a hand-authored frame.
    {
        let extract = files_map.get_mut("extract.arxml").unwrap();
        let doc = Document::parse(extract).unwrap();
        let admin_range = doc
            .descendants()
            .find(|n| {
                n.has_tag_name("CAN-FRAME")
                    && n.children()
                        .any(|c| c.has_tag_name("SHORT-NAME") && c.text() == Some("SpeedMsgFrame"))
            })
            .and_then(|f| f.children().find(|c| c.has_tag_name("ADMIN-DATA")))
            .unwrap()
            .range();
        let sig_admin_range = doc
            .descendants()
            .find(|n| {
                n.has_tag_name("I-SIGNAL")
                    && n.children()
                        .any(|c| c.has_tag_name("SHORT-NAME") && c.text() == Some("SpeedKphSignal"))
            })
            .and_then(|s| s.children().find(|c| c.has_tag_name("ADMIN-DATA")))
            .unwrap()
            .range();
        let mut ranges = [admin_range, sig_admin_range];
        ranges.sort_by_key(|r| std::cmp::Reverse(r.start));
        for r in ranges {
            extract.replace_range(r, "");
        }
    }
    let mut workspace = open_workspace(
        &scratch,
        "lower-index",
        files_map.into_iter().map(|(k, v)| (k, v.into_bytes())),
    );
    let add_req = add_request("CAN1");
    let add_in = input("CAN1", BUS_B_WITH_GROUP);
    let add_preview = workspace
        .preview_dbc_channel_addition_text(&add_req, &add_in)
        .unwrap();
    assert!(add_preview.can_apply, "{:?}", add_preview.findings);
    workspace
        .apply_dbc_channel_addition_text(&add_req, &add_in, &add_preview.revision)
        .unwrap();

    // Remove CAN0 (index 0) while CAN1 (index 1) survives.
    let req = CanChannelRemovalRequest {
        cluster_path: "/Extract/CAN0".into(),
    };
    let preview = workspace.preview_can_channel_removal(&req).unwrap();
    assert!(
        preview.can_apply,
        "findings={:?} impacts={:?}",
        preview.findings, preview.reference_impacts
    );
    assert!(
        preview.findings.iter().any(|f| {
            f.severity == DbcNoticeSeverity::Warning
                && f.code == DbcFindingCode::HandAuthoredFrame
                && f.message_name.as_deref() == Some("SpeedMsgFrame")
        }),
        "expected transparent hand-authored frame warning: {:?}",
        preview.findings
    );

    workspace
        .apply_can_channel_removal(&req, &preview.revision)
        .unwrap();
    assert_eq!(workspace.list_dbc_channels().unwrap().len(), 1);
    assert_eq!(
        workspace.list_dbc_channels().unwrap()[0].channel_name,
        "CAN1"
    );
    assert!(workspace.validate().unwrap().issues.is_empty());
    // Verify driver controller/CanIf/HOH IDs were compacted to dense 0..N-1.
    let after = workspace_files(&workspace);
    let ecuc_doc = Document::parse(&after["ecuc.arxml"]).unwrap();
    let param_values = |suffix: &str| -> Vec<String> {
        ecuc_doc
            .descendants()
            .filter(|n| n.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE"))
            .filter(|n| {
                n.children()
                    .find(|c| c.has_tag_name("DEFINITION-REF"))
                    .and_then(|c| c.text())
                    .is_some_and(|d| d.ends_with(suffix))
            })
            .filter_map(|n| {
                n.children()
                    .find(|c| c.has_tag_name("VALUE"))
                    .and_then(|c| c.text())
                    .map(str::to_owned)
            })
            .collect()
    };
    assert_eq!(param_values("/CanControllerId"), vec!["0"]);
    assert_eq!(param_values("/CanIfCtrlId"), vec!["0"]);
    assert_eq!(param_values("/CanObjectId"), vec!["0", "1"]);
    assert_eq!(param_values("/CanIfRxPduId"), vec!["0"]);
    assert_eq!(param_values("/CanIfTxPduId"), vec!["0"]);
    let fp = workspace.input_fingerprint().unwrap();
    let proj = workspace.project_projection(&fp).unwrap();
    for scope in [
        ValidationScope::SourceSafety,
        ValidationScope::Schema,
        ValidationScope::Definition,
    ] {
        let report = proj.validation.iter().find(|s| s.scope == scope).unwrap();
        assert_eq!(
            report.status,
            ValidationStatus::Passed,
            "scope {scope:?} diagnostics: {:?}",
            report.diagnostics
        );
    }
}

#[test]
fn delta_removal_preserves_independent_cannm_ids_and_plan() {
    let scratch = Scratch::new();
    let sources = support::nm::sources(2, 2, false, false);
    let mut workspace = open_workspace(
        &scratch,
        "nm-before",
        sources
            .iter()
            .map(|s| (s.logical_path().to_owned(), s.bytes().to_vec())),
    );
    workspace.integration_plan().unwrap();
    let req = DbcChannelAdditionRequest {
        ecu_node: Some("Ecu".into()),
        ..add_request("AppCan")
    };
    let bus = input("AppCan", BUS_A);
    let add = workspace
        .preview_dbc_channel_addition_text(&req, &bus)
        .unwrap();
    assert!(add.can_apply, "{:?}", add.findings);
    workspace
        .apply_dbc_channel_addition_text(&req, &bus, &add.revision)
        .unwrap();

    let mut files = workspace_files(&workspace);
    let xml = files.get_mut("ecuc.arxml").unwrap();
    let doc = Document::parse(xml).unwrap();
    fn ids<'a>(doc: &'a Document<'a>, field: &str) -> Vec<roxmltree::Node<'a, 'a>> {
        doc.descendants()
            .filter(|n| {
                n.has_tag_name("DEFINITION-REF") && n.text().is_some_and(|s| s.ends_with(field))
            })
            .map(|n| {
                n.parent()
                    .unwrap()
                    .children()
                    .find(|v| v.has_tag_name("VALUE"))
                    .unwrap()
            })
            .collect::<Vec<_>>()
    }
    let handles = ids(&doc, "/CanIfRxPduId");
    let last = handles.len() - 1;
    // Put the DBC receive handle at zero, and move RxNm1 into the highest slot.
    let mut edits = Vec::new();
    for value in &handles {
        let old = value.text().unwrap().parse::<usize>().unwrap();
        let new = if old == last {
            0
        } else if old == 0 {
            last - 1
        } else if old == last - 1 {
            last
        } else {
            continue;
        };
        edits.push((value.range(), new));
    }
    let nm = ids(&doc, "/CanNmRxPduId");
    assert_eq!(nm.len(), 2);
    for (id, value) in nm.iter().enumerate() {
        edits.push((value.range(), id));
    }
    edits.sort_by_key(|(range, _)| std::cmp::Reverse(range.start));
    for (range, id) in edits {
        xml.replace_range(range, &format!("<VALUE>{id}</VALUE>"));
    }
    let mut workspace = open_workspace(
        &scratch,
        "nm-remap",
        files
            .into_iter()
            .map(|(path, xml)| (path, xml.into_bytes())),
    );
    workspace.integration_plan().unwrap();
    let tx_only = input(
        "AppCan",
        &BUS_A.replace(
            "BO_ 256 SpeedMsg: 8 Sensor\n SG_ SpeedKph : 0|16@1+ (1,0) [0|65535] \"\" Ecu\n",
            "",
        ),
    );
    let delta = workspace
        .preview_dbc_delta_update_text("AppCan", &tx_only, Some("Ecu"))
        .unwrap();
    assert!(delta.can_apply, "{:?}", delta.conflicts);
    workspace
        .apply_dbc_delta_update_text("AppCan", &tx_only, Some("Ecu"), &delta.revision)
        .unwrap();
    let after = workspace_files(&workspace);
    let doc = Document::parse(&after["ecuc.arxml"]).unwrap();
    let remaining = ids(&doc, "/CanIfRxPduId");
    assert_eq!(remaining.len(), last);
    let moved = remaining.iter().find(|v| v.text() == Some("0")).unwrap();
    assert!(
        moved
            .ancestors()
            .find(|n| n.has_tag_name("ECUC-CONTAINER-VALUE"))
            .unwrap()
            .children()
            .any(|c| c.has_tag_name("SHORT-NAME") && c.text() == Some("RxNm1"))
    );
    let nm_ids = ids(&doc, "/CanNmRxPduId")
        .into_iter()
        .map(|n| n.text().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(nm_ids, ["0", "1"]);
    workspace.integration_plan().unwrap();
}
