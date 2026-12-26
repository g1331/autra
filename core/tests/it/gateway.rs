use super::{Scratch, multichannel::gateway_ring_sources};
use autosar_config_core::{
    Workspace,
    arxml::gateway::{
        ComGwDeleteRequest, ComGwDestinationAddRequest, ComGwMappingCreateRequest, GatewayChange,
        GatewayIdFormat, GatewayIssueSeverity, PduRGatewayCreateRequest,
    },
};
use std::fs;
use std::path::Path;

fn write_sources(
    dir: &Path,
    sources: &[autosar_config_core::integration::InputSource],
) -> Vec<std::path::PathBuf> {
    let mut paths = Vec::new();
    for source in sources {
        let dest = dir.join(source.logical_path());
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&dest, source.bytes()).unwrap();
        paths.push(dest);
    }
    paths
}

#[test]
fn pdur_gateway_projection_splits_direct_routes_and_decodes_dual_endpoints() {
    let dir = Scratch::new();
    let paths = write_sources(&dir.0, &gateway_ring_sources(3, 3));
    let workspace = Workspace::open(paths).unwrap();
    let proj = workspace.gateway_projection().unwrap();

    assert_eq!(proj.channels.len(), 3);
    assert_eq!(proj.pdur_routes.len(), 3);
    assert!(proj.com_mappings.is_empty());
    assert!(!proj.other_routes.is_empty());
    assert!(proj.can_author_pdur);
    assert!(proj.can_author_com_gw);
    assert!(!proj.com_gw_generation_supported);

    for route in &proj.pdur_routes {
        assert!(route.generation_supported, "{route:?}");
        assert!(route.issues.is_empty(), "{route:?}");
        let src = route.source_endpoint.as_ref().expect("source endpoint");
        let dst = route.dest_endpoint.as_ref().expect("dest endpoint");
        assert_ne!(src.physical_channel_path, dst.physical_channel_path);
        // Raw CAN IDs must never leak EXTENDED (0x8000_0000) or FD (0x4000_0000) mask bits.
        assert_eq!(src.can_id, Some(933));
        assert_eq!(dst.can_id, Some(934));
        assert_eq!(src.length, dst.length);
        assert!(matches!(
            src.id_format,
            GatewayIdFormat::Standard | GatewayIdFormat::Extended
        ));
    }
}

#[test]
fn pdur_gateway_delete_recreate_undo_redo_save_and_reopen_roundtrip() {
    let dir = Scratch::new();
    let paths = write_sources(&dir.0, &gateway_ring_sources(3, 3));
    let mut workspace = Workspace::open(paths.clone()).unwrap();

    let before = workspace.gateway_projection().unwrap();
    let target = before
        .pdur_routes
        .iter()
        .find(|r| r.short_name == "Gateway0")
        .expect("Gateway0 route")
        .clone();
    let src_can_if = target
        .source_endpoint
        .as_ref()
        .unwrap()
        .can_if_pdu_path
        .clone();
    let dst_can_if = target
        .dest_endpoint
        .as_ref()
        .unwrap()
        .can_if_pdu_path
        .clone();

    // 1. Delete existing Gateway0 route (leaves dedicated CanIf PDUs untouched!)
    let delete_req = GatewayChange::DeletePduR {
        path: target.path.clone(),
    };
    let del_preview = workspace.preview_gateway_change(&delete_req).unwrap();
    assert!(
        del_preview.references.is_empty(),
        "{:?}",
        del_preview.references
    );
    assert!(del_preview.removed.contains(&target.path));
    assert!(!del_preview.files.is_empty());

    // Stale revision must be refused
    assert!(
        workspace
            .apply_gateway_change(&delete_req, Some("stale-revision"))
            .is_err()
    );

    workspace
        .apply_gateway_change(&delete_req, Some(&del_preview.revision))
        .unwrap();
    assert_eq!(workspace.history_state().undo_depth, 1);
    let after_del = workspace.gateway_projection().unwrap();
    assert_eq!(after_del.pdur_routes.len(), 2);
    assert!(workspace.validate().unwrap().issues.is_empty());

    // 2. Re-create a new PduR direct gateway route between the dedicated Rx & Tx CanIf PDUs
    let create_req = GatewayChange::CreatePduR(PduRGatewayCreateRequest {
        name: "GwCustomDirect".into(),
        source_can_if_pdu: src_can_if,
        dest_can_if_pdu: dst_can_if,
        data_provision: Some("PDUR_DIRECT".into()),
    });
    let create_preview = workspace.preview_gateway_change(&create_req).unwrap();
    assert!(
        create_preview.issues.is_empty(),
        "{:?}",
        create_preview.issues
    );
    assert!(!create_preview.files.is_empty());

    let created_path = workspace
        .apply_gateway_change(&create_req, Some(&create_preview.revision))
        .unwrap();
    assert_eq!(created_path, "/Configuration/PduR/Routes/GwCustomDirect");
    assert_eq!(workspace.history_state().undo_depth, 2);

    let after_create = workspace.gateway_projection().unwrap();
    assert_eq!(after_create.pdur_routes.len(), 3);
    assert!(
        after_create
            .pdur_routes
            .iter()
            .any(|r| r.short_name == "GwCustomDirect" && r.generation_supported)
    );
    // Integration plan must stay 100% green and generation-ready!
    assert!(workspace.inspect_integration().diagnostics.is_empty());

    // 3. Undo & Redo step checks
    workspace.undo().unwrap();
    assert_eq!(workspace.gateway_projection().unwrap().pdur_routes.len(), 2);
    workspace.redo().unwrap();
    assert_eq!(workspace.gateway_projection().unwrap().pdur_routes.len(), 3);

    // 4. Save to disk & reopen to verify lossless ARXML persistence
    let save_preview = workspace.preview_save().unwrap();
    workspace.save_previewed(&save_preview.revision).unwrap();
    let reopened = Workspace::open(paths).unwrap();
    let reopened_proj = reopened.gateway_projection().unwrap();
    assert_eq!(reopened_proj.pdur_routes.len(), 3);
    assert!(
        reopened_proj
            .pdur_routes
            .iter()
            .any(|r| r.short_name == "GwCustomDirect")
    );
}

#[test]
fn pdur_gateway_blocks_com_owned_same_channel_length_fd_and_local_delete() {
    let dir = Scratch::new();
    let paths = write_sources(&dir.0, &gateway_ring_sources(3, 3));
    let mut workspace = Workspace::open(paths).unwrap();

    // Free Gateway0 (4B Classic) and Gateway1 (12B FD) so we have unowned 4B Classic + 12B FD endpoints
    for name in ["Gateway0", "Gateway1"] {
        let req = GatewayChange::DeletePduR {
            path: format!("/Configuration/PduR/Routes/{name}"),
        };
        workspace.apply_gateway_change(&req, None).unwrap();
    }
    let proj = workspace.gateway_projection().unwrap();

    let rx_classic_ch0 = proj
        .pdur_endpoints
        .iter()
        .find(|e| e.can_if_pdu_name == "RxGateway0")
        .unwrap();
    let tx_classic_ch0 = proj
        .pdur_endpoints
        .iter()
        .find(|e| e.can_if_pdu_name == "TxGateway0")
        .unwrap();
    let tx_fd_ch2 = proj
        .pdur_endpoints
        .iter()
        .find(|e| e.can_if_pdu_name == "TxGateway2")
        .unwrap();
    let rx_com_ch0 = proj
        .pdur_endpoints
        .iter()
        .find(|e| e.can_if_pdu_name == "RxValue")
        .unwrap();
    let tx_classic_ch1 = proj
        .pdur_endpoints
        .iter()
        .find(|e| e.can_if_pdu_name == "TxGateway1")
        .unwrap();

    // 1. Same physical channel blocked
    let same_ch = workspace
        .preview_gateway_change(&GatewayChange::CreatePduR(PduRGatewayCreateRequest {
            name: "SameCh".into(),
            source_can_if_pdu: rx_classic_ch0.can_if_pdu_path.clone(),
            dest_can_if_pdu: tx_classic_ch0.can_if_pdu_path.clone(),
            data_provision: None,
        }))
        .unwrap();
    assert!(
        same_ch
            .issues
            .iter()
            .any(|i| i.code == "SAME_PHYSICAL_CHANNEL" && i.severity == GatewayIssueSeverity::Error)
    );

    // 2. Length mismatch (4B -> 12B) & FD mismatch blocked
    let len_fd = workspace
        .preview_gateway_change(&GatewayChange::CreatePduR(PduRGatewayCreateRequest {
            name: "LenMismatch".into(),
            source_can_if_pdu: rx_classic_ch0.can_if_pdu_path.clone(),
            dest_can_if_pdu: tx_fd_ch2.can_if_pdu_path.clone(),
            data_provision: None,
        }))
        .unwrap();
    assert!(
        len_fd
            .issues
            .iter()
            .any(|i| i.code == "PAYLOAD_LENGTH_MISMATCH")
    );

    // 3. Com-owned PDU blocked (2A boundary)
    let com_owned = workspace
        .preview_gateway_change(&GatewayChange::CreatePduR(PduRGatewayCreateRequest {
            name: "ComOwned".into(),
            source_can_if_pdu: rx_com_ch0.can_if_pdu_path.clone(),
            dest_can_if_pdu: tx_classic_ch1.can_if_pdu_path.clone(),
            data_provision: None,
        }))
        .unwrap();
    assert!(
        com_owned
            .issues
            .iter()
            .any(|i| i.code == "PDU_OWNED_BY_OTHER_MODULE")
    );

    // 4. Local Com route cannot be deleted via DeletePduR
    let local_route = proj.other_routes.first().unwrap();
    assert!(
        workspace
            .preview_gateway_change(&GatewayChange::DeletePduR {
                path: local_route.path.clone(),
            })
            .is_err()
    );
}

#[test]
fn com_gw_mapping_authoring_fanout_undo_redo_reopen_and_generation_refusal() {
    let dir = Scratch::new();
    let paths = write_sources(&dir.0, &gateway_ring_sources(3, 2));
    // Remove SWC P-Port mappings for TxValue1/TxValue2 in extract.arxml so we have free Tx ComSignals
    // (while keeping TxValue0 SWC-written to test existing writer conflict!)
    let extract_path = dir.0.join("extract.arxml");
    let extract_xml = fs::read_to_string(&extract_path).unwrap();
    // Leave extract untouched first to verify SWC writer detection on TxValue1
    let workspace = Workspace::open(paths.clone()).unwrap();
    let proj = workspace.gateway_projection().unwrap();

    let rx_ch0 = proj
        .com_signals
        .iter()
        .find(|s| s.signal_name == "RxValue")
        .expect("RxValue signal")
        .clone();
    let tx_ch1 = proj
        .com_signals
        .iter()
        .find(|s| s.signal_name == "TxValue1")
        .expect("TxValue1 signal")
        .clone();
    let tx_ch2 = proj
        .com_signals
        .iter()
        .find(|s| s.signal_name == "TxValue2")
        .expect("TxValue2 signal")
        .clone();

    // TxValue1 already has an SWC writer -> must be blocked by DESTINATION_ALREADY_WRITTEN!
    assert!(!tx_ch1.existing_writers.is_empty());
    let blocked_writer = workspace
        .preview_gateway_change(&GatewayChange::CreateComGw(ComGwMappingCreateRequest {
            name: "GwConflictWriter".into(),
            source_signal: rx_ch0.signal_path.clone(),
            dest_signals: vec![tx_ch1.signal_path.clone()],
        }))
        .unwrap();
    assert!(
        blocked_writer
            .issues
            .iter()
            .any(|i| i.code == "DESTINATION_ALREADY_WRITTEN")
    );

    // Now strip the SWC P-Port mapping for TxValue1 & TxValue2 on a fresh scratch copy so they are free Tx signals
    let dir2 = Scratch::new();
    let paths2 = write_sources(&dir2.0, &gateway_ring_sources(3, 2));
    let extract2_path = dir2.0.join("extract.arxml");
    let mut cleaned_extract = extract_xml;
    for target in ["TxValue1SystemSignal", "TxValue2SystemSignal"] {
        let mut cursor = 0usize;
        while let Some(rel_start) =
            cleaned_extract[cursor..].find("<SENDER-RECEIVER-TO-SIGNAL-MAPPING>")
        {
            let start = cursor + rel_start;
            let end_tag = "</SENDER-RECEIVER-TO-SIGNAL-MAPPING>";
            let end = cleaned_extract[start..].find(end_tag).unwrap() + start + end_tag.len();
            if cleaned_extract[start..end].contains(target) {
                cleaned_extract.replace_range(start..end, "");
                cursor = start;
            } else {
                cursor = end;
            }
        }
    }
    fs::write(&extract2_path, cleaned_extract).unwrap();

    let mut ws = Workspace::open(paths2.clone()).unwrap();
    let create_req = GatewayChange::CreateComGw(ComGwMappingCreateRequest {
        name: "GwSpeedSignal".into(),
        source_signal: rx_ch0.signal_path.clone(),
        dest_signals: vec![tx_ch1.signal_path.clone()],
    });
    let preview = ws.preview_gateway_change(&create_req).unwrap();
    assert!(preview.issues.is_empty(), "{:?}", preview.issues);
    assert!(!preview.files.is_empty());

    let map_path = ws
        .apply_gateway_change(&create_req, Some(&preview.revision))
        .unwrap();
    assert_eq!(map_path, "/Configuration/Com/Config/GwSpeedSignal");

    let after = ws.gateway_projection().unwrap();
    assert_eq!(after.com_mappings.len(), 1);
    assert!(!after.com_mappings[0].generation_supported);
    assert_eq!(after.com_mappings[0].destinations.len(), 1);
    assert!(
        ws.preview_gateway_change(&GatewayChange::DeleteComGw(ComGwDeleteRequest {
            mapping_path: map_path.clone(),
            destination_path: Some(format!("{map_path}/Missing"))
        }))
        .is_err()
    );

    // 1A contract: ECU generation plan must explicitly refuse with COM_GW_UNSUPPORTED!
    let report = ws.inspect_integration();
    assert!(
        report
            .diagnostics
            .iter()
            .any(|d| d.code == "COM_GW_UNSUPPORTED"),
        "{:?}",
        report.diagnostics
    );

    // Fan-out: add second destination branch on CH2
    let add_branch = GatewayChange::AddComGwDestination(ComGwDestinationAddRequest {
        mapping_path: map_path.clone(),
        dest_signal: tx_ch2.signal_path.clone(),
    });
    let branch_preview = ws.preview_gateway_change(&add_branch).unwrap();
    assert!(
        branch_preview.issues.is_empty(),
        "{:?}",
        branch_preview.issues
    );
    let branch_path = ws
        .apply_gateway_change(&add_branch, Some(&branch_preview.revision))
        .unwrap();
    assert_eq!(
        ws.gateway_projection().unwrap().com_mappings[0]
            .destinations
            .len(),
        2
    );

    // Delete ONLY the second destination branch
    let del_branch = GatewayChange::DeleteComGw(ComGwDeleteRequest {
        mapping_path: map_path.clone(),
        destination_path: Some(branch_path),
    });
    ws.apply_gateway_change(&del_branch, None).unwrap();
    assert_eq!(
        ws.gateway_projection().unwrap().com_mappings[0]
            .destinations
            .len(),
        1
    );

    // Undo restores 2 branches; Redo drops back to 1; Save & Reopen preserves lossless ARXML
    ws.undo().unwrap();
    assert_eq!(
        ws.gateway_projection().unwrap().com_mappings[0]
            .destinations
            .len(),
        2
    );
    ws.redo().unwrap();
    assert_eq!(
        ws.gateway_projection().unwrap().com_mappings[0]
            .destinations
            .len(),
        1
    );

    let save_preview = ws.preview_save().unwrap();
    ws.save_previewed(&save_preview.revision).unwrap();
    let reopened = Workspace::open(paths2).unwrap();
    assert_eq!(reopened.gateway_projection().unwrap().com_mappings.len(), 1);
}

#[test]
fn single_channel_project_marks_gateway_authoring_readonly() {
    let dir = Scratch::new();
    let workspace = Workspace::create(&dir.0, "SingleCanDemo").unwrap();
    let proj = workspace.gateway_projection().unwrap();
    assert_eq!(proj.channels.len(), 1);
    assert!(!proj.can_author_pdur);
    assert!(!proj.can_author_com_gw);
    assert!(proj.pdur_author_blocked_reason.is_some());
    assert!(proj.com_gw_author_blocked_reason.is_some());
}

#[test]
fn gateway_delete_blocks_opaque_field() {
    let dir = Scratch::new();
    let files = write_sources(&dir.0, &gateway_ring_sources(3, 3));
    let ws = Workspace::open(files.clone()).unwrap();
    let path = ws.gateway_projection().unwrap().pdur_routes[0].path.clone();
    super::diagnostic_changes::add_opaque_parameter(&dir.0.join("ecuc.arxml"), &path);
    let ws = Workspace::open(files).unwrap();
    let err = ws
        .preview_gateway_change(&GatewayChange::DeletePduR { path })
        .err()
        .unwrap();
    assert!(
        serde_json::to_string(&err)
            .unwrap()
            .contains("opaque_field_reference_impact_unknown")
    );
}
