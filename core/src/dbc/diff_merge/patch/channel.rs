use super::super::super::parse::format_f64;
use super::super::DEFAULT_FD_DATA_BITRATE;
use super::{
    DocLookup, ExistingCluster, FilePatchSet, WorkspaceCommModel, child_text,
    closing_tag_insert_pos, ecuc_param_text, replace_ecuc_param_value, replace_leaf_text,
};
use roxmltree::Node;
use std::collections::{BTreeMap, BTreeSet};

pub(super) struct CanBitTiming {
    pub(super) nominal: u32,
    pub(super) fd_enabled: bool,
    pub(super) data: Option<u32>,
}

pub(super) struct ChannelFrameFormats {
    pub(super) rx_standard: bool,
    pub(super) rx_extended: bool,
    pub(super) tx_standard: bool,
    pub(super) tx_extended: bool,
}

pub(super) struct CanIfHandleCompaction<'a, 'doc> {
    pub(super) model: &'a WorkspaceCommModel,
    pub(super) doc_lookups: &'a [DocLookup<'doc>],
    pub(super) target_channel_name: &'a str,
    pub(super) removed_paths: &'a BTreeSet<String>,
    pub(super) renumbered_other_channels: BTreeSet<String>,
}

fn format_kbps(bps: u32) -> String {
    if bps.is_multiple_of(1000) {
        (bps / 1000).to_string()
    } else {
        format_f64(f64::from(bps) / 1000.0)
    }
}

pub(super) fn update_configuration(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    target_cluster: &ExistingCluster,
    bit_timing: CanBitTiming,
    formats: ChannelFrameFormats,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let CanBitTiming {
        nominal: effective_nominal_bitrate,
        fd_enabled: effective_fd_enabled,
        data: effective_data_bitrate,
    } = bit_timing;
    let ChannelFrameFormats {
        rx_standard: final_rx_std,
        rx_extended: final_rx_ext,
        tx_standard: final_tx_std,
        tx_extended: final_tx_ext,
    } = formats;
    // 1. CAN-CLUSTER BAUDRATE if changed.
    if target_cluster.nominal_bitrate != effective_nominal_bitrate
        && let Some(loc) = model.nodes_by_path.get(&target_cluster.path)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
        && let Some(baud) = node.descendants().find(|n| n.has_tag_name("BAUDRATE"))
    {
        replace_leaf_text(
            baud,
            &effective_nominal_bitrate.to_string(),
            loc.file_idx,
            patches,
        );
    }

    // 2. CanController active baudrate config & FD sub-container.
    if let Some(ctrl_path) = target_cluster.can_controller_path.as_deref()
        && let Some(ctrl_loc) = model.nodes_by_path.get(ctrl_path)
        && let Some(ctrl_node) = doc_lookups[ctrl_loc.file_idx].node_by_range(&ctrl_loc.range)
    {
        let active_baud: Option<(usize, Node<'_, '_>)> = target_cluster
            .default_baudrate_config_path
            .as_deref()
            .and_then(|p| model.nodes_by_path.get(p))
            .and_then(|bl| {
                doc_lookups[bl.file_idx]
                    .node_by_range(&bl.range)
                    .map(|n| (bl.file_idx, n))
            })
            .or_else(|| {
                ctrl_node
                    .descendants()
                    .find(|n| {
                        n.has_tag_name("ECUC-CONTAINER-VALUE")
                            && child_text(*n, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/CanControllerBaudrateConfig"))
                    })
                    .map(|n| (ctrl_loc.file_idx, n))
            });

        if let Some((baud_file_idx, baud_cfg)) = active_baud {
            if target_cluster.nominal_bitrate != effective_nominal_bitrate {
                let baud_kbps = format_kbps(effective_nominal_bitrate.max(10_000));
                replace_ecuc_param_value(
                    baud_cfg,
                    "/CanControllerBaudRate",
                    &baud_kbps,
                    baud_file_idx,
                    patches,
                );
            }

            if effective_fd_enabled {
                let existing_fd_cfg = baud_cfg.descendants().find(|n| {
                    n.has_tag_name("ECUC-CONTAINER-VALUE")
                        && child_text(*n, "DEFINITION-REF")
                            .is_some_and(|d| d.ends_with("/CanControllerFdBaudrateConfig"))
                });
                let desired_fd_bps = effective_data_bitrate
                    .or(target_cluster.data_bitrate)
                    .unwrap_or(DEFAULT_FD_DATA_BITRATE)
                    .max(100_000);
                let fd_kbps = format_kbps(desired_fd_bps);

                if let Some(fd_cfg) = existing_fd_cfg {
                    if target_cluster.data_bitrate != Some(desired_fd_bps) {
                        replace_ecuc_param_value(
                            fd_cfg,
                            "/CanControllerFdBaudRate",
                            &fd_kbps,
                            baud_file_idx,
                            patches,
                        );
                    }
                } else {
                    let xml = &model.files[baud_file_idx].1;
                    let fd_container = format!(
                        r#"                        <ECUC-CONTAINER-VALUE>
                          <SHORT-NAME>Fd</SHORT-NAME>
                          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudrateConfig/CanControllerFdBaudrateConfig</DEFINITION-REF>
                          <PARAMETER-VALUES>
                            <ECUC-NUMERICAL-PARAM-VALUE>
                              <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudrateConfig/CanControllerFdBaudrateConfig/CanControllerFdBaudRate</DEFINITION-REF>
                              <VALUE>{fd_kbps}</VALUE>
                            </ECUC-NUMERICAL-PARAM-VALUE>
                            <ECUC-NUMERICAL-PARAM-VALUE>
                              <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudrateConfig/CanControllerFdBaudrateConfig/CanControllerTxBitRateSwitch</DEFINITION-REF>
                              <VALUE>true</VALUE>
                            </ECUC-NUMERICAL-PARAM-VALUE>
                            <ECUC-NUMERICAL-PARAM-VALUE>
                              <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudrateConfig/CanControllerFdBaudrateConfig/CanControllerPropSeg</DEFINITION-REF>
                              <VALUE>1</VALUE>
                            </ECUC-NUMERICAL-PARAM-VALUE>
                            <ECUC-NUMERICAL-PARAM-VALUE>
                              <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudrateConfig/CanControllerFdBaudrateConfig/CanControllerSeg1</DEFINITION-REF>
                              <VALUE>5</VALUE>
                            </ECUC-NUMERICAL-PARAM-VALUE>
                            <ECUC-NUMERICAL-PARAM-VALUE>
                              <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudrateConfig/CanControllerFdBaudrateConfig/CanControllerSeg2</DEFINITION-REF>
                              <VALUE>2</VALUE>
                            </ECUC-NUMERICAL-PARAM-VALUE>
                            <ECUC-NUMERICAL-PARAM-VALUE>
                              <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudrateConfig/CanControllerFdBaudrateConfig/CanControllerSyncJumpWidth</DEFINITION-REF>
                              <VALUE>1</VALUE>
                            </ECUC-NUMERICAL-PARAM-VALUE>
                          </PARAMETER-VALUES>
                        </ECUC-CONTAINER-VALUE>
"#
                    );
                    if let Some(sub_containers) = baud_cfg
                        .children()
                        .find(|c| c.has_tag_name("SUB-CONTAINERS"))
                        && let Some(pos) =
                            closing_tag_insert_pos(xml, sub_containers.range(), "SUB-CONTAINERS")
                    {
                        patches
                            .entry(baud_file_idx)
                            .or_default()
                            .insert_at(pos, fd_container);
                    } else if let Some(pos) =
                        closing_tag_insert_pos(xml, baud_cfg.range(), "ECUC-CONTAINER-VALUE")
                    {
                        let fd_block = format!(
                            "                      <SUB-CONTAINERS>\n{fd_container}                      </SUB-CONTAINERS>\n"
                        );
                        patches
                            .entry(baud_file_idx)
                            .or_default()
                            .insert_at(pos, fd_block);
                    }
                }
            }
        }
    }

    // 3. CanHardwareObject CanIdType and CanFdPaddingValue.
    let hoh_id_type = |std: bool, ext: bool| match (std, ext) {
        (true, true) => "MIXED",
        (false, true) => "EXTENDED",
        _ => "STANDARD",
    };
    if let Some(rx_hoh) = target_cluster.rx_hoh_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(rx_hoh)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        let desired = hoh_id_type(final_rx_std, final_rx_ext);
        let current = ecuc_param_text(node, "/CanIdType");
        if current != Some(desired) {
            replace_ecuc_param_value(node, "/CanIdType", desired, loc.file_idx, patches);
        }
    }
    if let Some(tx_hoh) = target_cluster.tx_hoh_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(tx_hoh)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        let desired = hoh_id_type(final_tx_std, final_tx_ext);
        let current = ecuc_param_text(node, "/CanIdType");
        if current != Some(desired) {
            replace_ecuc_param_value(node, "/CanIdType", desired, loc.file_idx, patches);
        }
        if effective_fd_enabled
            && ecuc_param_text(node, "/CanFdPaddingValue").is_none()
            && let Some(pv) = node.children().find(|c| c.has_tag_name("PARAMETER-VALUES"))
        {
            let xml = &model.files[loc.file_idx].1;
            if let Some(pos) = closing_tag_insert_pos(xml, pv.range(), "PARAMETER-VALUES") {
                patches.entry(loc.file_idx).or_default().insert_at(
                    pos,
                    r#"                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Can/CanConfigSet/CanHardwareObject/CanFdPaddingValue</DEFINITION-REF>
                      <VALUE>0</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
"#
                    .to_owned(),
                );
            }
        }
    }
}

impl CanIfHandleCompaction<'_, '_> {
    pub(super) fn compact(
        &mut self,
        existing_containers: &[(String, u16)],
        used_handles: &mut BTreeSet<u16>,
        param_suffix: &str,
        patches: &mut BTreeMap<usize, FilePatchSet>,
    ) {
        let Self {
            model,
            doc_lookups,
            target_channel_name,
            removed_paths,
            renumbered_other_channels,
        } = self;
        let target_channel_name = *target_channel_name;
        let total = used_handles.len();
        if total == 0 {
            return;
        }
        let total_u16 = u16::try_from(total).unwrap_or(u16::MAX);
        // Find free slots strictly below `total_u16`.
        let mut free_slots: Vec<u16> = (0..total_u16)
            .filter(|id| !used_handles.contains(id))
            .collect();
        if free_slots.is_empty() {
            return;
        }
        // Reassign surviving containers with handle >= total_u16 into free slots,
        // preferring target-channel containers first to avoid touching other channels whenever possible.
        let mut high_containers: Vec<(&str, u16, bool)> = existing_containers
            .iter()
            .filter(|(p, id)| !removed_paths.contains(p) && *id >= total_u16)
            .map(|(p, id)| {
                let is_other_channel = model
                    .canif_pdu_channel
                    .get(p)
                    .is_some_and(|ch| ch != target_channel_name);
                (p.as_str(), *id, is_other_channel)
            })
            .collect();
        high_containers.sort_by_key(|(_, id, is_other)| (*is_other, *id));
        let mut remapped = BTreeMap::new();
        for ((path, old_id, _), new_id) in high_containers.into_iter().zip(free_slots.drain(..)) {
            if let Some(loc) = model.nodes_by_path.get(path)
                && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
            {
                replace_ecuc_param_value(
                    node,
                    param_suffix,
                    &new_id.to_string(),
                    loc.file_idx,
                    patches,
                );
                if param_suffix == "/CanIfRxPduId"
                    && let Some(reference) = crate::dbc::diff_merge::index::direct_ecuc_refs(node)
                        .into_iter()
                        .find(|r| {
                            child_text(*r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/CanIfRxPduRef"))
                        })
                    && let Some(pdu) = child_text(reference, "VALUE-REF")
                {
                    remapped.insert(pdu.to_owned(), (u32::from(old_id), u32::from(new_id)));
                }
                used_handles.remove(&old_id);
                used_handles.insert(new_id);
                if let Some(ch) = model.canif_pdu_channel.get(path)
                    && ch != target_channel_name
                {
                    renumbered_other_channels.insert(ch.clone());
                }
            }
        }
        if !remapped.is_empty() {
            crate::dbc::channel_remove::sync_cannm_rx_pdu_ids(
                doc_lookups.iter().map(|lookup| lookup.doc),
                removed_paths,
                &remapped,
                patches,
            );
        }
    }
}

#[test]
fn compaction_syncs_cannm_by_pdu_reference() {
    check_rx_compaction([1, 2], [1, 0]);
}

#[test]
fn compaction_preserves_decoupled_cannm_ids() {
    check_rx_compaction([0, 1], [0, 1]);
    check_rx_compaction([0, 2], [0, 2]);
}

#[cfg(test)]
fn check_rx_compaction(before: [u16; 2], expected: [u16; 2]) {
    use crate::dbc::diff_merge::index::{index_documents, resolve_index};
    fn rx(kind: &str, name: &str, id: u16, pdu: &str) -> String {
        let (def, field) = if kind == "CanIf" {
            ("CanIf/CanIfInitCfg/CanIfRxPduCfg", "CanIfRxPdu")
        } else {
            ("CanNm/CanNmRxPdu", "CanNmRxPdu")
        };
        format!(
            r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF>/{def}</DEFINITION-REF>
        <PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF>/{field}Id</DEFINITION-REF><VALUE>{id}</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES>
        <REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF>/{field}Ref</DEFINITION-REF><VALUE-REF>/Pdus/{pdu}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#
        )
    }
    let canif = format!(
        "<Root>{}{}{}</Root>",
        rx("CanIf", "AppRx", 0, "App"),
        rx("CanIf", "NmRx0", 1, "Nm0"),
        rx("CanIf", "NmRx1", 2, "Nm1")
    );
    let nm = |ids: [u16; 2]| {
        format!(
            "<Root>{}{}</Root>",
            rx("CanNm", "Ch0", ids[0], "Nm0"),
            rx("CanNm", "Ch1", ids[1], "Nm1")
        )
    };
    let files = vec![
        ("canif.arxml".into(), canif),
        ("nm.arxml".into(), nm(before)),
    ];
    let docs: Vec<_> = files
        .iter()
        .map(|(_, xml)| roxmltree::Document::parse(xml).unwrap())
        .collect();
    let model = resolve_index(index_documents(&files, &docs), files.clone());
    let lookups: Vec<_> = docs.iter().map(DocLookup::new).collect();
    let mut patches = BTreeMap::new();
    let mut used = BTreeSet::from([1, 2]);
    CanIfHandleCompaction {
        model: &model,
        doc_lookups: &lookups,
        target_channel_name: "Host",
        removed_paths: &BTreeSet::from(["/AppRx".into()]),
        renumbered_other_channels: BTreeSet::new(),
    }
    .compact(
        &model.canif_rx_containers,
        &mut used,
        "/CanIfRxPduId",
        &mut patches,
    );
    assert_eq!(used, BTreeSet::from([0, 1]));
    let updated = patches
        .remove(&1)
        .unwrap_or_default()
        .apply_to(&files[1].1)
        .unwrap();
    assert_eq!(updated, nm(expected));
}
