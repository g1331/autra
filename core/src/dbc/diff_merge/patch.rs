use super::super::import::{
    NameAllocator, SCALAR_TYPES, ScalarTypeMeta, admin_data_block, format_seconds, scalar_meta,
    xml_escape,
};
use super::super::parse::{ParsedMessage, ParsedSignal, format_f64};
use super::super::{DbcDirection, DbcFieldDiff};
use super::index::{
    ExistingCluster, ExistingFrame, ExistingSignal, NodeLoc, WorkspaceCommModel, child_text,
    direct_ecuc_params, direct_ecuc_refs, ecuc_param_text,
};
use super::matching::{FrameMatch, SignalMatch};
use super::{DEFAULT_FD_DATA_BITRATE, DocLookup};
use crate::message::LocalizedText;
use roxmltree::Node;
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

// ---------------------------------------------------------------------------
// Surgical XML Patch Builder
// ---------------------------------------------------------------------------

#[derive(Default)]
struct FilePatchSet {
    replacements: Vec<(Range<usize>, String)>,
    insertions: BTreeMap<usize, Vec<String>>,
}

impl FilePatchSet {
    fn remove_element(&mut self, xml: &str, range: Range<usize>) {
        let expanded = expand_line_span(xml, range);
        self.replacements.push((expanded, String::new()));
    }

    fn replace_range(&mut self, range: Range<usize>, value: String) {
        self.replacements.push((range, value));
    }

    fn insert_at(&mut self, pos: usize, snippet: String) {
        self.insertions.entry(pos).or_default().push(snippet);
    }

    fn apply_to(self, original: &str) -> Result<String, LocalizedText> {
        let mut combined: Vec<(Range<usize>, String)> = self.replacements;
        for (pos, snippets) in self.insertions {
            let joined: String = snippets.into_iter().collect();
            if !joined.is_empty() {
                combined.push((pos..pos, joined));
            }
        }
        if combined.is_empty() {
            return Ok(original.to_owned());
        }
        // Sort descending by start (and for same start, empty insertions before replacements).
        combined.sort_by(|a, b| {
            b.0.start
                .cmp(&a.0.start)
                .then_with(|| b.0.end.cmp(&a.0.end))
        });

        let mut next_start = original.len();
        let mut deduped: Vec<(Range<usize>, String)> = Vec::with_capacity(combined.len());
        for (range, val) in combined {
            if range.end > next_start {
                return Err(crate::product_message!(
                    "backend.arxml.persistence.overlapping_patch_ranges"
                ));
            }
            next_start = range.start;
            deduped.push((range, val));
        }
        let mut out = original.to_owned();
        for (range, val) in deduped {
            out.replace_range(range, &val);
        }
        Ok(out)
    }
}

fn expand_line_span(xml: &str, range: Range<usize>) -> Range<usize> {
    let bytes = xml.as_bytes();
    let mut start = range.start;
    while start > 0 && matches!(bytes[start - 1], b' ' | b'\t') {
        start -= 1;
    }
    let mut end = range.end;
    if end < bytes.len() && bytes[end] == b'\r' {
        end += 1;
    }
    if end < bytes.len() && bytes[end] == b'\n' {
        end += 1;
    }
    start..end
}

fn closing_tag_insert_pos(xml: &str, parent_range: Range<usize>, tag: &str) -> Option<usize> {
    let close = format!("</{tag}>");
    let slice = xml.get(parent_range.clone())?;
    let rel = slice.rfind(&close)?;
    let mut pos = parent_range.start + rel;
    let bytes = xml.as_bytes();
    while pos > parent_range.start && matches!(bytes[pos - 1], b' ' | b'\t') {
        pos -= 1;
    }
    Some(pos)
}

fn element_indent(xml: &str, range_start: usize) -> String {
    let bytes = xml.as_bytes();
    let mut pos = range_start;
    while pos > 0 && bytes[pos - 1] != b'\n' {
        pos -= 1;
    }
    let line_prefix = &xml[pos..range_start];
    line_prefix
        .chars()
        .take_while(|c| *c == ' ' || *c == '\t')
        .collect()
}

#[allow(clippy::too_many_arguments)]
pub(super) fn build_surgical_replacements(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    target_cluster: &ExistingCluster,
    effective_nominal_bitrate: u32,
    effective_fd_enabled: bool,
    effective_data_bitrate: Option<u32>,
    plan: &[FrameMatch<'_>],
) -> Result<(BTreeMap<usize, String>, BTreeSet<String>), LocalizedText> {
    let mut patches_by_file: BTreeMap<usize, FilePatchSet> = BTreeMap::new();

    // Name allocator seeded with every existing short name across the workspace.
    let mut name_alloc = NameAllocator::new(&[
        "DiagRequest",
        "DiagResponse",
        "Config",
        "General",
        "Handles",
        "TransmitBuffer",
        "RxGroup",
        "Rx",
        "Tx",
        "ApplicationValue",
        "Reception",
        "Timeout",
        "Periodic",
        "ServerReadData",
        "Behavior",
    ]);
    for name in &model.all_short_names {
        name_alloc.reserve(name);
    }

    // Pre-compute surviving CanIf Rx/Tx handles after removals/direction-flips so added frames
    // reuse freed slots first and remaining gaps (on net deletion) are compacted minimally.
    let mut removed_canif_paths: BTreeSet<String> = BTreeSet::new();
    for item in plan {
        match item {
            FrameMatch::Removed(frame) => {
                if let Some(p) = &frame.canif_pdu_path {
                    removed_canif_paths.insert(p.clone());
                }
            }
            FrameMatch::Matched {
                existing,
                direction_flipped: true,
                ..
            } => {
                if let Some(p) = &existing.canif_pdu_path {
                    removed_canif_paths.insert(p.clone());
                }
            }
            _ => {}
        }
    }

    let mut used_canif_rx: BTreeSet<u16> = model
        .canif_rx_containers
        .iter()
        .filter(|(p, _)| !removed_canif_paths.contains(p))
        .map(|(_, id)| *id)
        .collect();
    let mut used_canif_tx: BTreeSet<u16> = model
        .canif_tx_containers
        .iter()
        .filter(|(p, _)| !removed_canif_paths.contains(p))
        .map(|(_, id)| *id)
        .collect();
    let mut used_pdur = model.used_pdur_handles.clone();
    let mut used_cbk = model.used_cbk_handles.clone();

    let alloc_lowest_u16 = |used: &mut BTreeSet<u16>| -> Result<u16, LocalizedText> {
        for cand in 0..=u16::MAX {
            if used.insert(cand) {
                return Ok(cand);
            }
        }
        Err(crate::product_message!(
            "backend.dbc.handle_capacity_exceeded"
        ))
    };
    let alloc_u16 = |used: &mut BTreeSet<u16>| -> Result<u16, LocalizedText> {
        let next = used.iter().next_back().map_or(0, |v| v.saturating_add(1));
        if used.contains(&next) {
            for cand in 0..=u16::MAX {
                if used.insert(cand) {
                    return Ok(cand);
                }
            }
            return Err(crate::product_message!(
                "backend.dbc.handle_capacity_exceeded"
            ));
        }
        used.insert(next);
        Ok(next)
    };

    let mut needed_scalar_types: BTreeSet<&'static str> = BTreeSet::new();
    let mut added_rx_accesses: Vec<String> = Vec::new();
    let mut added_tx_accesses: Vec<String> = Vec::new();
    let mut removed_var_access_paths: BTreeSet<String> = BTreeSet::new();

    let tx_period_s = format_seconds(model.tx_period_ms);
    let connector_path = target_cluster
        .connector_path
        .clone()
        .unwrap_or_else(|| format!("/Extract/{}/CanConnector", model.ecu_name));
    let cluster_channel_path = target_cluster.physical_channel_path.clone();
    let suffix = if target_cluster.index == 0 {
        String::new()
    } else {
        target_cluster.index.to_string()
    };
    let hrh_ref = target_cluster
        .hrh_ref
        .clone()
        .unwrap_or_else(|| format!("/Configuration/CanIf/Config/Handles/Receive{suffix}"));
    let tx_buffer_ref = target_cluster
        .tx_buffer_ref
        .clone()
        .unwrap_or_else(|| format!("/Configuration/CanIf/Config/TransmitBuffer{suffix}"));
    let echo_swc_path = model
        .echo_swc_path
        .clone()
        .unwrap_or_else(|| "/Application/EchoApplication".into());

    // Pre-locate container insertion anchors.
    let connector_loc = model.nodes_by_path.get(&connector_path);
    let phys_channel_loc = model.nodes_by_path.get(&cluster_channel_path);
    let extract_pkg_loc = model.extract_package_loc.as_ref();
    let data_mappings_loc = model.data_mappings_loc.as_ref();
    let ecuc_pdus_loc = model.ecuc_pdus_loc.as_ref();
    let com_config_loc = model.com_config_loc.as_ref();
    let canif_config_loc = model.canif_config_loc.as_ref();
    let pdur_routes_loc = model.pdur_routes_loc.as_ref();
    let rte_com_user_loc = model.rte_com_user_loc.as_ref();
    let echo_swc_loc = model.nodes_by_path.get(&echo_swc_path);

    let find_subtag_insert = |loc: Option<&NodeLoc>, child_tag: &str| -> Option<(usize, usize)> {
        let loc = loc?;
        let xml = &model.files[loc.file_idx].1;
        let parent = doc_lookups[loc.file_idx].node_by_range(&loc.range)?;
        let child = parent.children().find(|c| c.has_tag_name(child_tag))?;
        let pos = closing_tag_insert_pos(xml, child.range(), child_tag)?;
        Some((loc.file_idx, pos))
    };

    let port_instances_anchor = find_subtag_insert(connector_loc, "ECU-COMM-PORT-INSTANCES");
    let frame_trigs_anchor = find_subtag_insert(phys_channel_loc, "FRAME-TRIGGERINGS");
    let sig_trigs_anchor = find_subtag_insert(phys_channel_loc, "I-SIGNAL-TRIGGERINGS");
    let pdu_trigs_anchor = find_subtag_insert(phys_channel_loc, "PDU-TRIGGERINGS");
    let extract_elems_anchor = find_subtag_insert(extract_pkg_loc, "ELEMENTS");
    let data_mappings_anchor = data_mappings_loc.and_then(|loc| {
        let xml = &model.files[loc.file_idx].1;
        closing_tag_insert_pos(xml, loc.range.clone(), "DATA-MAPPINGS")
            .map(|pos| (loc.file_idx, pos))
    });
    let echo_ports_anchor = find_subtag_insert(echo_swc_loc, "PORTS");
    let ecuc_pdus_anchor = find_subtag_insert(ecuc_pdus_loc, "SUB-CONTAINERS");
    let com_config_anchor = find_subtag_insert(com_config_loc, "SUB-CONTAINERS");
    let canif_config_anchor = find_subtag_insert(canif_config_loc, "SUB-CONTAINERS");
    let pdur_routes_anchor = find_subtag_insert(pdur_routes_loc, "SUB-CONTAINERS");
    let rte_user_anchor = find_subtag_insert(rte_com_user_loc, "SUB-CONTAINERS");

    // Check whether clearing the target channel would leave empty wrapper elements that violate
    // AUTOSAR XSD `min=1` cardinality (`<I-SIGNAL-TRIGGERINGS>`, `<FRAME-TRIGGERINGS>`, `<PDU-TRIGGERINGS>`).
    let hand_authored_frames = target_cluster
        .frames
        .iter()
        .filter(|f| !f.has_dbc_provenance)
        .count();
    let hand_authored_signals: usize = target_cluster
        .frames
        .iter()
        .filter(|f| !f.has_dbc_provenance)
        .map(|f| f.signals.len())
        .sum();
    let mut final_frames_on_target = target_cluster.diagnostic_frames.len() + hand_authored_frames;
    let mut final_signals_on_target = hand_authored_signals;
    for item in plan {
        match item {
            FrameMatch::Added(msg) => {
                final_frames_on_target += 1;
                final_signals_on_target += msg
                    .signals
                    .iter()
                    .filter(|s| s.supported && s.direction == msg.direction)
                    .count();
            }
            FrameMatch::Matched {
                incoming, signals, ..
            } => {
                final_frames_on_target += 1;
                final_signals_on_target += signals
                    .iter()
                    .filter(|s| !matches!(s, SignalMatch::Removed(_)))
                    .count()
                    .max(
                        incoming
                            .signals
                            .iter()
                            .filter(|s| s.supported && s.direction == incoming.direction)
                            .count(),
                    );
            }
            FrameMatch::Removed(_) => {}
        }
    }
    let drop_sig_triggers_wrapper = final_signals_on_target == 0;
    let drop_frame_pdu_triggers_wrapper = final_frames_on_target == 0;
    let mut skip_remove_paths: BTreeSet<String> = BTreeSet::new();
    if let Some(loc) = phys_channel_loc
        && let Some(phys_node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        let xml = &model.files[loc.file_idx].1;
        if drop_sig_triggers_wrapper
            && let Some(st_wrap) = phys_node
                .children()
                .find(|c| c.has_tag_name("I-SIGNAL-TRIGGERINGS"))
        {
            patches_by_file
                .entry(loc.file_idx)
                .or_default()
                .remove_element(xml, st_wrap.range());
            for frame in &target_cluster.frames {
                for sig in &frame.signals {
                    if let Some(p) = &sig.signal_trigger_path {
                        skip_remove_paths.insert(p.clone());
                    }
                }
            }
        }
        if drop_frame_pdu_triggers_wrapper {
            for tag in ["FRAME-TRIGGERINGS", "PDU-TRIGGERINGS"] {
                if let Some(wrap) = phys_node.children().find(|c| c.has_tag_name(tag)) {
                    patches_by_file
                        .entry(loc.file_idx)
                        .or_default()
                        .remove_element(xml, wrap.range());
                }
            }
            for frame in &target_cluster.frames {
                skip_remove_paths.insert(frame.triggering_path.clone());
                if let Some(p) = &frame.pdu_triggering_path {
                    skip_remove_paths.insert(p.clone());
                }
            }
        }
    }

    let remove_by_path = |path: &str, patches: &mut BTreeMap<usize, FilePatchSet>| {
        if skip_remove_paths.contains(path) {
            return;
        }
        if let Some(loc) = model.nodes_by_path.get(path) {
            let xml = &model.files[loc.file_idx].1;
            patches
                .entry(loc.file_idx)
                .or_default()
                .remove_element(xml, loc.range.clone());
        }
    };

    // Track final frames on this channel (including diagnostic and preserved hand-authored frames)
    // to update CanHardwareObject CanIdType if needed.
    let mut final_rx_std = target_cluster
        .diagnostic_frames
        .iter()
        .any(|(_, _, ext)| !ext);
    let mut final_rx_ext = target_cluster
        .diagnostic_frames
        .iter()
        .any(|(_, _, ext)| *ext);
    let mut final_tx_std = final_rx_std;
    let mut final_tx_ext = final_rx_ext;
    for hand_authored in target_cluster
        .frames
        .iter()
        .filter(|f| !f.has_dbc_provenance)
    {
        if hand_authored.receive {
            if hand_authored.extended {
                final_rx_ext = true;
            } else {
                final_rx_std = true;
            }
        } else if hand_authored.extended {
            final_tx_ext = true;
        } else {
            final_tx_std = true;
        }
    }

    for item in plan {
        match item {
            FrameMatch::Added(msg) => {
                let receive = msg.direction == DbcDirection::Rx;
                if receive {
                    if msg.extended {
                        final_rx_ext = true;
                    } else {
                        final_rx_std = true;
                    }
                } else if msg.extended {
                    final_tx_ext = true;
                } else {
                    final_tx_std = true;
                }

                let f_short = name_alloc.allocate(&msg.name, "Frame");
                let can_if_handle = if receive {
                    alloc_lowest_u16(&mut used_canif_rx)?
                } else {
                    alloc_lowest_u16(&mut used_canif_tx)?
                };
                let pdur_handle = alloc_u16(&mut used_pdur)?;

                let mapped_sigs: Vec<&ParsedSignal> = msg
                    .signals
                    .iter()
                    .filter(|s| s.supported && s.direction == msg.direction)
                    .collect();

                let mut planned_sigs = Vec::with_capacity(mapped_sigs.len());
                for sig in mapped_sigs {
                    let s_short = name_alloc.allocate(&sig.name, "Signal");
                    let meta = scalar_meta(sig.native_type.unwrap_or("uint32"));
                    needed_scalar_types.insert(meta.native);
                    let cbk = if receive {
                        Some(alloc_u16(&mut used_cbk)?)
                    } else {
                        None
                    };
                    planned_sigs.push((s_short, sig, meta, cbk));
                }

                emit_added_frame(
                    &f_short,
                    msg,
                    receive,
                    can_if_handle,
                    pdur_handle,
                    &planned_sigs,
                    &connector_path,
                    &cluster_channel_path,
                    &echo_swc_path,
                    &model.echo_instance_ref,
                    &model.root_composition_ref,
                    &hrh_ref,
                    &tx_buffer_ref,
                    &tx_period_s,
                    port_instances_anchor,
                    frame_trigs_anchor,
                    sig_trigs_anchor,
                    pdu_trigs_anchor,
                    extract_elems_anchor,
                    data_mappings_anchor,
                    echo_ports_anchor,
                    ecuc_pdus_anchor,
                    com_config_anchor,
                    canif_config_anchor,
                    pdur_routes_anchor,
                    rte_user_anchor,
                    &mut added_rx_accesses,
                    &mut added_tx_accesses,
                    &mut patches_by_file,
                );
            }
            FrameMatch::Removed(frame) => {
                remove_frame_elements(
                    frame,
                    &remove_by_path,
                    &mut removed_var_access_paths,
                    &mut patches_by_file,
                    model,
                );
            }
            FrameMatch::Matched {
                existing,
                incoming,
                direction_flipped,
                fields,
                signals,
                ..
            } => {
                let inc_receive = incoming.direction == DbcDirection::Rx;
                if inc_receive {
                    if incoming.extended {
                        final_rx_ext = true;
                    } else {
                        final_rx_std = true;
                    }
                } else if incoming.extended {
                    final_tx_ext = true;
                } else {
                    final_tx_std = true;
                }

                // If frame direction flipped, remove old frame elements and emit fresh frame with new direction.
                if *direction_flipped {
                    remove_frame_elements(
                        existing,
                        &remove_by_path,
                        &mut removed_var_access_paths,
                        &mut patches_by_file,
                        model,
                    );
                    let can_if_handle = if inc_receive {
                        alloc_lowest_u16(&mut used_canif_rx)?
                    } else {
                        alloc_lowest_u16(&mut used_canif_tx)?
                    };
                    let pdur_handle = alloc_u16(&mut used_pdur)?;
                    let mapped_sigs: Vec<&ParsedSignal> = incoming
                        .signals
                        .iter()
                        .filter(|s| s.supported && s.direction == incoming.direction)
                        .collect();
                    let mut planned_sigs = Vec::with_capacity(mapped_sigs.len());
                    for sig in mapped_sigs {
                        let s_short = name_alloc.allocate(&sig.name, "Signal");
                        let meta = scalar_meta(sig.native_type.unwrap_or("uint32"));
                        needed_scalar_types.insert(meta.native);
                        let cbk = if inc_receive {
                            Some(alloc_u16(&mut used_cbk)?)
                        } else {
                            None
                        };
                        planned_sigs.push((s_short, sig, meta, cbk));
                    }
                    let f_short = existing.short_name.clone();
                    emit_added_frame(
                        &f_short,
                        incoming,
                        inc_receive,
                        can_if_handle,
                        pdur_handle,
                        &planned_sigs,
                        &connector_path,
                        &cluster_channel_path,
                        &echo_swc_path,
                        &model.echo_instance_ref,
                        &model.root_composition_ref,
                        &hrh_ref,
                        &tx_buffer_ref,
                        &tx_period_s,
                        port_instances_anchor,
                        frame_trigs_anchor,
                        sig_trigs_anchor,
                        pdu_trigs_anchor,
                        extract_elems_anchor,
                        data_mappings_anchor,
                        echo_ports_anchor,
                        ecuc_pdus_anchor,
                        com_config_anchor,
                        canif_config_anchor,
                        pdur_routes_anchor,
                        rte_user_anchor,
                        &mut added_rx_accesses,
                        &mut added_tx_accesses,
                        &mut patches_by_file,
                    );
                    continue;
                }

                // In-place surgical updates for frame-level changed fields.
                if !fields.is_empty() {
                    patch_modified_frame(
                        model,
                        doc_lookups,
                        existing,
                        incoming,
                        fields,
                        &mut patches_by_file,
                    );
                }

                // Signal-level additions, removals, and in-place modifications within this frame.
                let pdu_loc = model.nodes_by_path.get(&existing.pdu_path);
                let pdu_trig_loc = existing
                    .pdu_triggering_path
                    .as_deref()
                    .and_then(|p| model.nodes_by_path.get(p));
                let com_ipdu_loc = existing
                    .com_ipdu_path
                    .as_deref()
                    .and_then(|p| model.nodes_by_path.get(p));
                let pdu_sig_maps_anchor = find_subtag_insert(pdu_loc, "I-SIGNAL-TO-PDU-MAPPINGS");
                let pdu_trig_sigs_anchor = find_subtag_insert(pdu_trig_loc, "I-SIGNAL-TRIGGERINGS");
                let com_ipdu_refs_anchor = find_subtag_insert(com_ipdu_loc, "REFERENCE-VALUES");

                for sig_match in signals {
                    match sig_match {
                        SignalMatch::Added(sig) => {
                            let s_short = name_alloc.allocate(&sig.name, "Signal");
                            let meta = scalar_meta(sig.native_type.unwrap_or("uint32"));
                            needed_scalar_types.insert(meta.native);
                            let cbk = if inc_receive {
                                Some(alloc_u16(&mut used_cbk)?)
                            } else {
                                None
                            };
                            emit_added_signal_into_existing_frame(
                                &s_short,
                                sig,
                                meta,
                                inc_receive,
                                cbk,
                                &existing.pdu_path,
                                &connector_path,
                                &cluster_channel_path,
                                &echo_swc_path,
                                &model.echo_instance_ref,
                                &model.root_composition_ref,
                                port_instances_anchor,
                                sig_trigs_anchor,
                                pdu_trig_sigs_anchor,
                                pdu_sig_maps_anchor,
                                extract_elems_anchor,
                                data_mappings_anchor,
                                echo_ports_anchor,
                                com_config_anchor,
                                com_ipdu_refs_anchor,
                                rte_user_anchor,
                                &mut added_rx_accesses,
                                &mut added_tx_accesses,
                                &mut patches_by_file,
                            );
                        }
                        SignalMatch::Removed(ex_sig) => {
                            remove_signal_elements(
                                ex_sig,
                                existing,
                                model,
                                doc_lookups,
                                &remove_by_path,
                                &mut removed_var_access_paths,
                                &mut patches_by_file,
                            );
                        }
                        SignalMatch::Matched {
                            existing: ex_sig,
                            incoming: inc_sig,
                            fields: sig_fields,
                            ..
                        } if !sig_fields.is_empty() => {
                            let new_meta = scalar_meta(inc_sig.native_type.unwrap_or("uint32"));
                            needed_scalar_types.insert(new_meta.native);
                            patch_modified_signal(
                                model,
                                doc_lookups,
                                ex_sig,
                                inc_sig,
                                new_meta,
                                sig_fields,
                                &mut patches_by_file,
                            );
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    // Apply EchoApplication Periodic VARIABLE-ACCESS additions & empty-block cleanup.
    if (!added_rx_accesses.is_empty()
        || !added_tx_accesses.is_empty()
        || !removed_var_access_paths.is_empty())
        && let Some(periodic_path) = model.echo_periodic_path.as_deref()
        && let Some(periodic_loc) = model.nodes_by_path.get(periodic_path)
    {
        patch_periodic_var_accesses(
            model,
            doc_lookups,
            periodic_loc,
            &added_rx_accesses,
            &added_tx_accesses,
            &removed_var_access_paths,
            &mut patches_by_file,
        );
    }

    // Ensure any newly required scalar types / interfaces exist in types.arxml.
    if !needed_scalar_types.is_empty() {
        ensure_scalar_types_in_types_file(
            model,
            doc_lookups,
            &needed_scalar_types,
            &mut patches_by_file,
        );
    }

    // Compact any remaining CanIf Rx/Tx handle gaps (e.g. after net deletions) so handles stay 0..N-1.
    // Prefer moving target-channel handles first; record any non-target channel whose handle was renumbered.
    let mut renumbered_other_channels = BTreeSet::new();
    compact_canif_handle_gaps(
        model,
        doc_lookups,
        &target_cluster.channel_name,
        &model.canif_rx_containers,
        &removed_canif_paths,
        &mut used_canif_rx,
        "/CanIfRxPduId",
        &mut renumbered_other_channels,
        &mut patches_by_file,
    );
    compact_canif_handle_gaps(
        model,
        doc_lookups,
        &target_cluster.channel_name,
        &model.canif_tx_containers,
        &removed_canif_paths,
        &mut used_canif_tx,
        "/CanIfTxPduId",
        &mut renumbered_other_channels,
        &mut patches_by_file,
    );

    // Channel-level baudrate, FD config, and CanHardwareObject CanIdType updates.
    patch_channel_level_updates(
        model,
        doc_lookups,
        target_cluster,
        effective_nominal_bitrate,
        effective_fd_enabled,
        effective_data_bitrate,
        final_rx_std,
        final_rx_ext,
        final_tx_std,
        final_tx_ext,
        &mut patches_by_file,
    );

    let mut replacements = BTreeMap::new();
    for (file_idx, patch_set) in patches_by_file {
        let original = &model.files[file_idx].1;
        let updated = patch_set.apply_to(original)?;
        if updated != *original {
            replacements.insert(file_idx, updated);
        }
    }
    Ok((replacements, renumbered_other_channels))
}

#[allow(clippy::too_many_arguments)]
fn emit_added_frame(
    f_short: &str,
    msg: &ParsedMessage,
    receive: bool,
    can_if_handle: u16,
    pdur_handle: u16,
    planned_sigs: &[(String, &ParsedSignal, ScalarTypeMeta, Option<u16>)],
    connector_path: &str,
    cluster_channel_path: &str,
    echo_swc_path: &str,
    echo_instance_ref: &str,
    root_composition_ref: &str,
    hrh_ref: &str,
    tx_buffer_ref: &str,
    tx_period_s: &str,
    port_instances_anchor: Option<(usize, usize)>,
    frame_trigs_anchor: Option<(usize, usize)>,
    sig_trigs_anchor: Option<(usize, usize)>,
    pdu_trigs_anchor: Option<(usize, usize)>,
    extract_elems_anchor: Option<(usize, usize)>,
    data_mappings_anchor: Option<(usize, usize)>,
    echo_ports_anchor: Option<(usize, usize)>,
    ecuc_pdus_anchor: Option<(usize, usize)>,
    com_config_anchor: Option<(usize, usize)>,
    canif_config_anchor: Option<(usize, usize)>,
    pdur_routes_anchor: Option<(usize, usize)>,
    rte_user_anchor: Option<(usize, usize)>,
    added_rx_accesses: &mut Vec<String>,
    added_tx_accesses: &mut Vec<String>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let dir = if receive { "IN" } else { "OUT" };
    let addr_mode = if msg.extended { "EXTENDED" } else { "STANDARD" };
    let fd_flag = if msg.fd { "true" } else { "false" };

    let mut port_xml = format!(
        r#"                <FRAME-PORT>
                  <SHORT-NAME>{f_short}FramePort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>{dir}</COMMUNICATION-DIRECTION>
                </FRAME-PORT>
                <I-PDU-PORT>
                  <SHORT-NAME>{f_short}PduPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>{dir}</COMMUNICATION-DIRECTION>
                </I-PDU-PORT>
"#
    );
    let mut sig_trigs_xml = String::new();
    let mut pdu_sig_trig_refs = String::new();
    let mut pdu_sig_maps = String::new();
    let mut sig_elems_xml = String::new();
    let mut sr_maps_xml = String::new();
    let mut echo_ports_xml = String::new();
    let mut com_sigs_xml = String::new();
    let mut com_ipdu_sig_refs = String::new();
    let mut rte_user_sigs_xml = String::new();

    for (s_short, sig, meta, cbk) in planned_sigs {
        append_signal_snippets(
            s_short,
            sig,
            *meta,
            receive,
            *cbk,
            &format!("/Extract/{f_short}Pdu"),
            connector_path,
            cluster_channel_path,
            echo_swc_path,
            echo_instance_ref,
            root_composition_ref,
            &mut port_xml,
            &mut sig_trigs_xml,
            &mut pdu_sig_trig_refs,
            &mut pdu_sig_maps,
            &mut sig_elems_xml,
            &mut sr_maps_xml,
            &mut echo_ports_xml,
            &mut com_sigs_xml,
            &mut com_ipdu_sig_refs,
            &mut rte_user_sigs_xml,
            added_rx_accesses,
            added_tx_accesses,
        );
    }

    if let Some((file_idx, pos)) = port_instances_anchor {
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, port_xml);
    }
    if let Some((file_idx, pos)) = frame_trigs_anchor {
        let trig_xml = format!(
            r#"                    <CAN-FRAME-TRIGGERING>
                      <SHORT-NAME>{f_short}Trigger</SHORT-NAME>
                      <FRAME-PORT-REFS>
                        <FRAME-PORT-REF DEST="FRAME-PORT">{connector_path}/{f_short}FramePort</FRAME-PORT-REF>
                      </FRAME-PORT-REFS>
                      <FRAME-REF DEST="CAN-FRAME">/Extract/{f_short}Frame</FRAME-REF>
                      <PDU-TRIGGERINGS>
                        <PDU-TRIGGERING-REF-CONDITIONAL>
                          <PDU-TRIGGERING-REF DEST="PDU-TRIGGERING">{cluster_channel_path}/{f_short}PduTrigger</PDU-TRIGGERING-REF>
                        </PDU-TRIGGERING-REF-CONDITIONAL>
                      </PDU-TRIGGERINGS>
                      <CAN-ADDRESSING-MODE>{addr_mode}</CAN-ADDRESSING-MODE>
                      <CAN-FD-FRAME-SUPPORT>{fd_flag}</CAN-FD-FRAME-SUPPORT>
                      <IDENTIFIER>{id}</IDENTIFIER>
                    </CAN-FRAME-TRIGGERING>
"#,
            id = msg.can_id,
        );
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, trig_xml);
    }
    if let Some((file_idx, pos)) = sig_trigs_anchor
        && !sig_trigs_xml.is_empty()
    {
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, sig_trigs_xml);
    }
    if let Some((file_idx, pos)) = pdu_trigs_anchor {
        let pdu_trig_xml = format!(
            r#"                    <PDU-TRIGGERING>
                      <SHORT-NAME>{f_short}PduTrigger</SHORT-NAME>
                      <I-PDU-PORT-REFS>
                        <I-PDU-PORT-REF DEST="I-PDU-PORT">{connector_path}/{f_short}PduPort</I-PDU-PORT-REF>
                      </I-PDU-PORT-REFS>
                      <I-PDU-REF DEST="I-SIGNAL-I-PDU">/Extract/{f_short}Pdu</I-PDU-REF>
                      <I-SIGNAL-TRIGGERINGS>
{pdu_sig_trig_refs}                      </I-SIGNAL-TRIGGERINGS>
                    </PDU-TRIGGERING>
"#
        );
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, pdu_trig_xml);
    }
    if let Some((file_idx, pos)) = extract_elems_anchor {
        let frame_admin = build_frame_admin_data("          ", msg);
        let frame_and_pdu = format!(
            r#"{sig_elems_xml}        <CAN-FRAME>
          <SHORT-NAME>{f_short}Frame</SHORT-NAME>
{frame_admin}          <FRAME-LENGTH>{dlc}</FRAME-LENGTH>
          <PDU-TO-FRAME-MAPPINGS>
            <PDU-TO-FRAME-MAPPING>
              <SHORT-NAME>{f_short}PduMap</SHORT-NAME>
              <PACKING-BYTE-ORDER>MOST-SIGNIFICANT-BYTE-LAST</PACKING-BYTE-ORDER>
              <PDU-REF DEST="I-SIGNAL-I-PDU">/Extract/{f_short}Pdu</PDU-REF>
              <START-POSITION>0</START-POSITION>
            </PDU-TO-FRAME-MAPPING>
          </PDU-TO-FRAME-MAPPINGS>
        </CAN-FRAME>
        <I-SIGNAL-I-PDU>
          <SHORT-NAME>{f_short}Pdu</SHORT-NAME>
          <LENGTH>{dlc}</LENGTH>
          <I-SIGNAL-TO-PDU-MAPPINGS>
{pdu_sig_maps}          </I-SIGNAL-TO-PDU-MAPPINGS>
        </I-SIGNAL-I-PDU>
"#,
            dlc = msg.dlc,
        );
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, frame_and_pdu);
    }
    if let Some((file_idx, pos)) = data_mappings_anchor
        && !sr_maps_xml.is_empty()
    {
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, sr_maps_xml);
    }
    if let Some((file_idx, pos)) = echo_ports_anchor
        && !echo_ports_xml.is_empty()
    {
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, echo_ports_xml);
    }
    if let Some((file_idx, pos)) = ecuc_pdus_anchor {
        let ecuc_pdu = format!(
            r#"                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>{f_short}Pdu</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/PduLength</DEFINITION-REF>
                          <VALUE>{dlc}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef</DEFINITION-REF>
                          <VALUE-REF DEST="CAN-FRAME-TRIGGERING">{cluster_channel_path}/{f_short}Trigger</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#,
            dlc = msg.dlc,
        );
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, ecuc_pdu);
    }
    if let Some((file_idx, pos)) = com_config_anchor {
        let com_dir = if receive { "RECEIVE" } else { "SEND" };
        let main_fn = if receive { "Rx" } else { "Tx" };
        let group_ref = if receive {
            r#"                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduGroupRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Com/Config/RxGroup</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
"#
        } else {
            ""
        };
        let tx_sub = if receive {
            String::new()
        } else {
            format!(
                r#"                  <SUB-CONTAINERS>
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>Transmit</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxIPduUnusedAreasDefault</DEFINITION-REF>
                          <VALUE>0</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComMinimumDelayTime</DEFINITION-REF>
                          <VALUE>0</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <SUB-CONTAINERS>
                        <ECUC-CONTAINER-VALUE>
                          <SHORT-NAME>ModeTrue</SHORT-NAME>
                          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue</DEFINITION-REF>
                          <SUB-CONTAINERS>
                            <ECUC-CONTAINER-VALUE>
                              <SHORT-NAME>Periodic</SHORT-NAME>
                              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode</DEFINITION-REF>
                              <PARAMETER-VALUES>
                                <ECUC-TEXTUAL-PARAM-VALUE>
                                  <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode/ComTxModeMode</DEFINITION-REF>
                                  <VALUE>PERIODIC</VALUE>
                                </ECUC-TEXTUAL-PARAM-VALUE>
                                <ECUC-NUMERICAL-PARAM-VALUE>
                                  <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode/ComTxModeTimePeriod</DEFINITION-REF>
                                  <VALUE>{tx_period_s}</VALUE>
                                </ECUC-NUMERICAL-PARAM-VALUE>
                              </PARAMETER-VALUES>
                            </ECUC-CONTAINER-VALUE>
                          </SUB-CONTAINERS>
                        </ECUC-CONTAINER-VALUE>
                      </SUB-CONTAINERS>
                    </ECUC-CONTAINER-VALUE>
                  </SUB-CONTAINERS>
"#
            )
        };
        let com_block = format!(
            r#"{com_sigs_xml}                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}Pdu</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduDirection</DEFINITION-REF>
                      <VALUE>{com_dir}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalProcessing</DEFINITION-REF>
                      <VALUE>IMMEDIATE</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduType</DEFINITION-REF>
                      <VALUE>NORMAL</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-CHOICE-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduMainFunctionRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Com/Config/{main_fn}</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
{group_ref}{com_ipdu_sig_refs}                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
{tx_sub}                </ECUC-CONTAINER-VALUE>
"#
        );
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, com_block);
    }
    if let Some((file_idx, pos)) = canif_config_anchor {
        let id_type = canif_id_type(receive, msg.extended, msg.fd);
        let canif_xml = if receive {
            format!(
                r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId</DEFINITION-REF>
                      <VALUE>{id}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType</DEFINITION-REF>
                      <VALUE>{id_type}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduId</DEFINITION-REF>
                      <VALUE>{can_if_handle}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduReadNotifyStatus</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength</DEFINITION-REF>
                      <VALUE>{dlc}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLengthCheck</DEFINITION-REF>
                      <VALUE>true</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduReadData</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">{hrh_ref}</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#,
                id = msg.can_id,
                dlc = msg.dlc,
            )
        } else {
            format!(
                r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId</DEFINITION-REF>
                      <VALUE>{id}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanIdType</DEFINITION-REF>
                      <VALUE>{id_type}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduId</DEFINITION-REF>
                      <VALUE>{can_if_handle}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduReadNotifyStatus</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduType</DEFINITION-REF>
                      <VALUE>STATIC</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduTruncation</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduBufferRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">{tx_buffer_ref}</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#,
                id = msg.can_id,
            )
        };
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, canif_xml);
    }
    if let Some((file_idx, pos)) = pdur_routes_anchor {
        let route_xml = format!(
            r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}Source</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSourcePduHandleId</DEFINITION-REF>
                      <VALUE>{pdur_handle}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduUpTxConf</DEFINITION-REF>
                      <VALUE>true</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}Destination</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduHandleId</DEFINITION-REF>
                      <VALUE>{pdur_handle}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRTransmissionConfirmation</DEFINITION-REF>
                      <VALUE>true</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath</DEFINITION-REF>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRSrcPduRRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/PduR/Routes/{f_short}Source</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRDestPduRRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/PduR/Routes/{f_short}Destination</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#
        );
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, route_xml);
    }
    if let Some((file_idx, pos)) = rte_user_anchor
        && !rte_user_sigs_xml.is_empty()
    {
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, rte_user_sigs_xml);
    }
}

#[allow(clippy::too_many_arguments)]
fn emit_added_signal_into_existing_frame(
    s_short: &str,
    sig: &ParsedSignal,
    meta: ScalarTypeMeta,
    receive: bool,
    cbk: Option<u16>,
    pdu_path: &str,
    connector_path: &str,
    cluster_channel_path: &str,
    echo_swc_path: &str,
    echo_instance_ref: &str,
    root_composition_ref: &str,
    port_instances_anchor: Option<(usize, usize)>,
    sig_trigs_anchor: Option<(usize, usize)>,
    pdu_trig_sigs_anchor: Option<(usize, usize)>,
    pdu_sig_maps_anchor: Option<(usize, usize)>,
    extract_elems_anchor: Option<(usize, usize)>,
    data_mappings_anchor: Option<(usize, usize)>,
    echo_ports_anchor: Option<(usize, usize)>,
    com_config_anchor: Option<(usize, usize)>,
    com_ipdu_refs_anchor: Option<(usize, usize)>,
    rte_user_anchor: Option<(usize, usize)>,
    added_rx_accesses: &mut Vec<String>,
    added_tx_accesses: &mut Vec<String>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let mut port_xml = String::new();
    let mut sig_trigs_xml = String::new();
    let mut pdu_sig_trig_refs = String::new();
    let mut pdu_sig_maps = String::new();
    let mut sig_elems_xml = String::new();
    let mut sr_maps_xml = String::new();
    let mut echo_ports_xml = String::new();
    let mut com_sigs_xml = String::new();
    let mut com_ipdu_sig_refs = String::new();
    let mut rte_user_sigs_xml = String::new();

    append_signal_snippets(
        s_short,
        sig,
        meta,
        receive,
        cbk,
        pdu_path,
        connector_path,
        cluster_channel_path,
        echo_swc_path,
        echo_instance_ref,
        root_composition_ref,
        &mut port_xml,
        &mut sig_trigs_xml,
        &mut pdu_sig_trig_refs,
        &mut pdu_sig_maps,
        &mut sig_elems_xml,
        &mut sr_maps_xml,
        &mut echo_ports_xml,
        &mut com_sigs_xml,
        &mut com_ipdu_sig_refs,
        &mut rte_user_sigs_xml,
        added_rx_accesses,
        added_tx_accesses,
    );

    for (anchor, snippet) in [
        (port_instances_anchor, port_xml),
        (sig_trigs_anchor, sig_trigs_xml),
        (pdu_trig_sigs_anchor, pdu_sig_trig_refs),
        (pdu_sig_maps_anchor, pdu_sig_maps),
        (extract_elems_anchor, sig_elems_xml),
        (data_mappings_anchor, sr_maps_xml),
        (echo_ports_anchor, echo_ports_xml),
        (com_config_anchor, com_sigs_xml),
        (com_ipdu_refs_anchor, com_ipdu_sig_refs),
        (rte_user_anchor, rte_user_sigs_xml),
    ] {
        if let Some((file_idx, pos)) = anchor
            && !snippet.is_empty()
        {
            patches.entry(file_idx).or_default().insert_at(pos, snippet);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn append_signal_snippets(
    s_short: &str,
    sig: &ParsedSignal,
    meta: ScalarTypeMeta,
    receive: bool,
    cbk: Option<u16>,
    pdu_path: &str,
    connector_path: &str,
    cluster_channel_path: &str,
    echo_swc_path: &str,
    echo_instance_ref: &str,
    root_composition_ref: &str,
    port_xml: &mut String,
    sig_trigs_xml: &mut String,
    pdu_sig_trig_refs: &mut String,
    pdu_sig_maps: &mut String,
    sig_elems_xml: &mut String,
    sr_maps_xml: &mut String,
    echo_ports_xml: &mut String,
    com_sigs_xml: &mut String,
    com_ipdu_sig_refs: &mut String,
    rte_user_sigs_xml: &mut String,
    added_rx_accesses: &mut Vec<String>,
    added_tx_accesses: &mut Vec<String>,
) {
    let iface = meta.interface_name;
    let dir = if receive { "IN" } else { "OUT" };
    if receive {
        let timeout_s = format_seconds(sig.timeout_ms);
        port_xml.push_str(&format!(
            r#"                <I-SIGNAL-PORT>
                  <SHORT-NAME>{s_short}SignalPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>IN</COMMUNICATION-DIRECTION>
                  <FIRST-TIMEOUT>0</FIRST-TIMEOUT>
                  <TIMEOUT>{timeout_s}</TIMEOUT>
                </I-SIGNAL-PORT>
"#
        ));
    } else {
        port_xml.push_str(&format!(
            r#"                <I-SIGNAL-PORT>
                  <SHORT-NAME>{s_short}SignalPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>OUT</COMMUNICATION-DIRECTION>
                </I-SIGNAL-PORT>
"#
        ));
    }

    sig_trigs_xml.push_str(&format!(
        r#"                    <I-SIGNAL-TRIGGERING>
                      <SHORT-NAME>{s_short}SignalTrigger</SHORT-NAME>
                      <I-SIGNAL-PORT-REFS>
                        <I-SIGNAL-PORT-REF DEST="I-SIGNAL-PORT">{connector_path}/{s_short}SignalPort</I-SIGNAL-PORT-REF>
                      </I-SIGNAL-PORT-REFS>
                      <I-SIGNAL-REF DEST="I-SIGNAL">/Extract/{s_short}Signal</I-SIGNAL-REF>
                    </I-SIGNAL-TRIGGERING>
"#
    ));

    pdu_sig_trig_refs.push_str(&format!(
        r#"                        <I-SIGNAL-TRIGGERING-REF-CONDITIONAL>
                          <I-SIGNAL-TRIGGERING-REF DEST="I-SIGNAL-TRIGGERING">{cluster_channel_path}/{s_short}SignalTrigger</I-SIGNAL-TRIGGERING-REF>
                        </I-SIGNAL-TRIGGERING-REF-CONDITIONAL>
"#
    ));

    let order = if sig.big_endian {
        "MOST-SIGNIFICANT-BYTE-FIRST"
    } else {
        "MOST-SIGNIFICANT-BYTE-LAST"
    };
    pdu_sig_maps.push_str(&format!(
        r#"            <I-SIGNAL-TO-I-PDU-MAPPING>
              <SHORT-NAME>{s_short}Map</SHORT-NAME>
              <I-SIGNAL-REF DEST="I-SIGNAL">/Extract/{s_short}Signal</I-SIGNAL-REF>
              <PACKING-BYTE-ORDER>{order}</PACKING-BYTE-ORDER>
              <START-POSITION>{start}</START-POSITION>
              <TRANSFER-PROPERTY>PENDING</TRANSFER-PROPERTY>
            </I-SIGNAL-TO-I-PDU-MAPPING>
"#,
        start = sig.start_bit,
    ));

    let sig_admin = build_signal_admin_data("          ", sig);
    sig_elems_xml.push_str(&format!(
        r#"        <I-SIGNAL>
          <SHORT-NAME>{s_short}Signal</SHORT-NAME>
{sig_admin}          <DATA-TYPE-POLICY>OVERRIDE</DATA-TYPE-POLICY>
          <INIT-VALUE>
            <NUMERICAL-VALUE-SPECIFICATION>
              <VALUE>{init}</VALUE>
            </NUMERICAL-VALUE-SPECIFICATION>
          </INIT-VALUE>
          <LENGTH>{len}</LENGTH>
          <NETWORK-REPRESENTATION-PROPS>
            <SW-DATA-DEF-PROPS-VARIANTS>
              <SW-DATA-DEF-PROPS-CONDITIONAL>
                <BASE-TYPE-REF DEST="SW-BASE-TYPE">/Types/{base}</BASE-TYPE-REF>
              </SW-DATA-DEF-PROPS-CONDITIONAL>
            </SW-DATA-DEF-PROPS-VARIANTS>
          </NETWORK-REPRESENTATION-PROPS>
          <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/{s_short}SystemSignal</SYSTEM-SIGNAL-REF>
        </I-SIGNAL>
        <SYSTEM-SIGNAL>
          <SHORT-NAME>{s_short}SystemSignal</SHORT-NAME>
        </SYSTEM-SIGNAL>
"#,
        init = sig.initial_value,
        len = sig.bit_length,
        base = meta.base_name,
    ));

    let port_dest = if receive {
        "R-PORT-PROTOTYPE"
    } else {
        "P-PORT-PROTOTYPE"
    };
    sr_maps_xml.push_str(&format!(
        r#"                <SENDER-RECEIVER-TO-SIGNAL-MAPPING>
                  <COMMUNICATION-DIRECTION>{dir}</COMMUNICATION-DIRECTION>
                  <DATA-ELEMENT-IREF>
                    <CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{echo_instance_ref}</CONTEXT-COMPONENT-REF>
                    <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">{root_composition_ref}</CONTEXT-COMPOSITION-REF>
                    <CONTEXT-PORT-REF DEST="{port_dest}">{echo_swc_path}/{s_short}</CONTEXT-PORT-REF>
                    <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                  </DATA-ELEMENT-IREF>
                  <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/{s_short}SystemSignal</SYSTEM-SIGNAL-REF>
                </SENDER-RECEIVER-TO-SIGNAL-MAPPING>
"#
    ));

    if receive {
        let timeout_s = format_seconds(sig.timeout_ms);
        echo_ports_xml.push_str(&format!(
            r#"            <R-PORT-PROTOTYPE>
              <SHORT-NAME>{s_short}</SHORT-NAME>
              <REQUIRED-COM-SPECS>
                <NONQUEUED-RECEIVER-COM-SPEC>
                  <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</DATA-ELEMENT-REF>
                  <ALIVE-TIMEOUT>{timeout_s}</ALIVE-TIMEOUT>
                  <HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED>
                  <HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE>
                  <INIT-VALUE>
                    <NUMERICAL-VALUE-SPECIFICATION>
                      <VALUE>{init}</VALUE>
                    </NUMERICAL-VALUE-SPECIFICATION>
                  </INIT-VALUE>
                </NONQUEUED-RECEIVER-COM-SPEC>
              </REQUIRED-COM-SPECS>
              <REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/{iface}</REQUIRED-INTERFACE-TREF>
            </R-PORT-PROTOTYPE>
"#,
            init = sig.initial_value,
        ));
        added_rx_accesses.push(format!(
            r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>R{s_short}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">{echo_swc_path}/{s_short}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#
        ));
    } else {
        echo_ports_xml.push_str(&format!(
            r#"            <P-PORT-PROTOTYPE>
              <SHORT-NAME>{s_short}</SHORT-NAME>
              <PROVIDED-COM-SPECS>
                <NONQUEUED-SENDER-COM-SPEC>
                  <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</DATA-ELEMENT-REF>
                  <INIT-VALUE>
                    <NUMERICAL-VALUE-SPECIFICATION>
                      <VALUE>{init}</VALUE>
                    </NUMERICAL-VALUE-SPECIFICATION>
                  </INIT-VALUE>
                </NONQUEUED-SENDER-COM-SPEC>
              </PROVIDED-COM-SPECS>
              <PROVIDED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/{iface}</PROVIDED-INTERFACE-TREF>
            </P-PORT-PROTOTYPE>
"#,
            init = sig.initial_value,
        ));
        added_tx_accesses.push(format!(
            r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>P{s_short}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="P-PORT-PROTOTYPE">{echo_swc_path}/{s_short}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#
        ));
    }

    let endian = if sig.big_endian {
        "BIG_ENDIAN"
    } else {
        "LITTLE_ENDIAN"
    };
    let timeout_params = if receive {
        let timeout_s = format_seconds(sig.timeout_ms);
        format!(
            r#"                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComTimeout</DEFINITION-REF>
                      <VALUE>{timeout_s}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComFirstTimeout</DEFINITION-REF>
                      <VALUE>0</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComRxDataTimeoutAction</DEFINITION-REF>
                      <VALUE>NONE</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
"#
        )
    } else {
        String::new()
    };
    com_sigs_xml.push_str(&format!(
        r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{s_short}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition</DEFINITION-REF>
                      <VALUE>{start}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize</DEFINITION-REF>
                      <VALUE>{len}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType</DEFINITION-REF>
                      <VALUE>{com_type}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness</DEFINITION-REF>
                      <VALUE>{endian}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-STRING-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalInitValue</DEFINITION-REF>
                      <VALUE>{init}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComTransferProperty</DEFINITION-REF>
                      <VALUE>PENDING</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
{timeout_params}                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSystemTemplateSystemSignalRef</DEFINITION-REF>
                      <VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">{pdu_path}/{s_short}Map</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#,
        start = sig.start_bit,
        len = sig.bit_length,
        com_type = meta.com_enum,
        init = sig.initial_value,
    ));

    com_ipdu_sig_refs.push_str(&format!(
        r#"                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Com/Config/{s_short}</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
"#
    ));

    if receive && let Some(handle) = cbk {
        rte_user_sigs_xml.push_str(&format!(
            r#"                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>{s_short}</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCbkHandleId</DEFINITION-REF>
                          <VALUE>{handle}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserSystemTemplateSystemSignalRef</DEFINITION-REF>
                          <VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">{pdu_path}/{s_short}Map</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Reception</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Timeout</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#
        ));
    }
}

fn remove_frame_elements(
    frame: &ExistingFrame,
    remove_by_path: &impl Fn(&str, &mut BTreeMap<usize, FilePatchSet>),
    removed_var_access_paths: &mut BTreeSet<String>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
    model: &WorkspaceCommModel,
) {
    remove_by_path(&frame.triggering_path, patches);
    remove_by_path(&frame.frame_path, patches);
    remove_by_path(&frame.pdu_path, patches);
    if let Some(p) = &frame.pdu_triggering_path {
        remove_by_path(p, patches);
    }
    if let Some(p) = &frame.frame_port_path {
        remove_by_path(p, patches);
    }
    if let Some(p) = &frame.pdu_port_path {
        remove_by_path(p, patches);
    }
    if let Some(p) = &frame.ecuc_pdu_path {
        remove_by_path(p, patches);
    }
    if let Some(p) = &frame.canif_pdu_path {
        remove_by_path(p, patches);
    }
    if let Some(p) = &frame.com_ipdu_path {
        remove_by_path(p, patches);
    }
    for p in &frame.pdur_standard_paths {
        remove_by_path(p, patches);
    }
    for sig in &frame.signals {
        remove_by_path(&sig.i_signal_path, patches);
        if let Some(p) = &sig.system_signal_path {
            remove_by_path(p, patches);
        }
        if let Some(p) = &sig.signal_trigger_path {
            remove_by_path(p, patches);
        }
        if let Some(p) = &sig.signal_port_path {
            remove_by_path(p, patches);
        }
        if let Some(p) = &sig.com_signal_path {
            remove_by_path(p, patches);
        }
        if let Some(p) = &sig.com_user_signal_path {
            remove_by_path(p, patches);
        }
        if let Some(p) = &sig.swc_port_path {
            remove_by_path(p, patches);
        }
        if let Some(p) = &sig.var_access_path {
            removed_var_access_paths.insert(p.clone());
        }
        if let Some(sr_loc) = &sig.sr_mapping_loc {
            let xml = &model.files[sr_loc.file_idx].1;
            patches
                .entry(sr_loc.file_idx)
                .or_default()
                .remove_element(xml, sr_loc.range.clone());
        }
    }
}

fn remove_signal_elements(
    sig: &ExistingSignal,
    frame: &ExistingFrame,
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    remove_by_path: &impl Fn(&str, &mut BTreeMap<usize, FilePatchSet>),
    removed_var_access_paths: &mut BTreeSet<String>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    remove_by_path(&sig.i_signal_path, patches);
    remove_by_path(&sig.mapping_path, patches);
    if let Some(p) = &sig.system_signal_path {
        remove_by_path(p, patches);
    }
    if let Some(p) = &sig.signal_trigger_path {
        remove_by_path(p, patches);
        // Also remove the I-SIGNAL-TRIGGERING-REF-CONDITIONAL inside PDU-TRIGGERING.
        if let Some(pdu_trig_path) = frame.pdu_triggering_path.as_deref()
            && let Some(loc) = model.nodes_by_path.get(pdu_trig_path)
            && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
        {
            for cond in node
                .descendants()
                .filter(|n| n.has_tag_name("I-SIGNAL-TRIGGERING-REF-CONDITIONAL"))
            {
                if child_text(cond, "I-SIGNAL-TRIGGERING-REF") == Some(p.as_str()) {
                    let xml = &model.files[loc.file_idx].1;
                    patches
                        .entry(loc.file_idx)
                        .or_default()
                        .remove_element(xml, cond.range());
                }
            }
        }
    }
    if let Some(p) = &sig.signal_port_path {
        remove_by_path(p, patches);
    }
    if let Some(com_sig_path) = &sig.com_signal_path {
        remove_by_path(com_sig_path, patches);
        // Also remove the ComIPduSignalRef inside ComIPdu.
        if let Some(com_ipdu_path) = frame.com_ipdu_path.as_deref()
            && let Some(loc) = model.nodes_by_path.get(com_ipdu_path)
            && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
        {
            for ref_val in direct_ecuc_refs(node) {
                if child_text(ref_val, "DEFINITION-REF")
                    .is_some_and(|d| d.ends_with("/ComIPduSignalRef"))
                    && child_text(ref_val, "VALUE-REF") == Some(com_sig_path.as_str())
                {
                    let xml = &model.files[loc.file_idx].1;
                    patches
                        .entry(loc.file_idx)
                        .or_default()
                        .remove_element(xml, ref_val.range());
                }
            }
        }
    }
    if let Some(p) = &sig.com_user_signal_path {
        remove_by_path(p, patches);
    }
    if let Some(p) = &sig.swc_port_path {
        remove_by_path(p, patches);
    }
    if let Some(p) = &sig.var_access_path {
        removed_var_access_paths.insert(p.clone());
    }
    if let Some(sr_loc) = &sig.sr_mapping_loc {
        let xml = &model.files[sr_loc.file_idx].1;
        patches
            .entry(sr_loc.file_idx)
            .or_default()
            .remove_element(xml, sr_loc.range.clone());
    }
}

fn patch_modified_frame(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    existing: &ExistingFrame,
    incoming: &ParsedMessage,
    fields: &[DbcFieldDiff],
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let has_field = |name: &str| fields.iter().any(|f| f.field == name);

    // 1. CAN-FRAME-TRIGGERING: CAN ID / addressing mode / FD flag.
    if (has_field("canId") || has_field("fd"))
        && let Some(loc) = model.nodes_by_path.get(&existing.triggering_path)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        if has_field("canId") {
            replace_direct_child_text(
                node,
                "IDENTIFIER",
                &incoming.can_id.to_string(),
                loc.file_idx,
                patches,
            );
            replace_direct_child_text(
                node,
                "CAN-ADDRESSING-MODE",
                if incoming.extended {
                    "EXTENDED"
                } else {
                    "STANDARD"
                },
                loc.file_idx,
                patches,
            );
        }
        if has_field("fd") {
            replace_direct_child_text(
                node,
                "CAN-FD-FRAME-SUPPORT",
                if incoming.fd { "true" } else { "false" },
                loc.file_idx,
                patches,
            );
        }
    }

    // 2. CAN-FRAME: FRAME-LENGTH and DbcSource ADMIN-DATA.
    if let Some(loc) = model.nodes_by_path.get(&existing.frame_path)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        if has_field("dlc") {
            replace_direct_child_text(
                node,
                "FRAME-LENGTH",
                &incoming.dlc.to_string(),
                loc.file_idx,
                patches,
            );
        }
        if has_field("name")
            || has_field("canId")
            || has_field("transmitter")
            || has_field("cycleTimeMs")
        {
            let xml = &model.files[loc.file_idx].1;
            let entries = frame_admin_entries(incoming);
            patch_dbc_admin_data(node, xml, loc.file_idx, &entries, patches);
        }
    }

    // 3. I-SIGNAL-I-PDU: LENGTH.
    if has_field("dlc")
        && let Some(loc) = model.nodes_by_path.get(&existing.pdu_path)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        replace_direct_child_text(
            node,
            "LENGTH",
            &incoming.dlc.to_string(),
            loc.file_idx,
            patches,
        );
    }

    // 4. EcuC Pdu: PduLength.
    if has_field("dlc")
        && let Some(p) = existing.ecuc_pdu_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(p)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        replace_ecuc_param_value(
            node,
            "/PduLength",
            &incoming.dlc.to_string(),
            loc.file_idx,
            patches,
        );
    }

    // 5. CanIf Rx/Tx PDU: CanId, CanIdType, DataLength.
    if (has_field("canId") || has_field("fd") || has_field("dlc"))
        && let Some(p) = existing.canif_pdu_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(p)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        let id_type = canif_id_type(existing.receive, incoming.extended, incoming.fd);
        if existing.receive {
            if has_field("canId") {
                replace_ecuc_param_value(
                    node,
                    "/CanIfRxPduCanId",
                    &incoming.can_id.to_string(),
                    loc.file_idx,
                    patches,
                );
            }
            if has_field("canId") || has_field("fd") {
                replace_ecuc_param_value(
                    node,
                    "/CanIfRxPduCanIdType",
                    id_type,
                    loc.file_idx,
                    patches,
                );
            }
            if has_field("dlc") {
                replace_ecuc_param_value(
                    node,
                    "/CanIfRxPduDataLength",
                    &incoming.dlc.to_string(),
                    loc.file_idx,
                    patches,
                );
            }
        } else {
            if has_field("canId") {
                replace_ecuc_param_value(
                    node,
                    "/CanIfTxPduCanId",
                    &incoming.can_id.to_string(),
                    loc.file_idx,
                    patches,
                );
            }
            if has_field("canId") || has_field("fd") {
                replace_ecuc_param_value(
                    node,
                    "/CanIfTxPduCanIdType",
                    id_type,
                    loc.file_idx,
                    patches,
                );
            }
        }
    }
}

fn patch_modified_signal(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    existing: &ExistingSignal,
    incoming: &ParsedSignal,
    new_meta: ScalarTypeMeta,
    fields: &[DbcFieldDiff],
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let has_field = |name: &str| fields.iter().any(|f| f.field == name);
    let old_meta = scalar_meta(native_type_for(existing.signed, existing.bit_length));
    let type_changed = old_meta.native != new_meta.native;

    // 1. I-SIGNAL-TO-I-PDU-MAPPING: START-POSITION, PACKING-BYTE-ORDER.
    if (has_field("startBit") || has_field("endianness"))
        && let Some(loc) = model.nodes_by_path.get(&existing.mapping_path)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        if has_field("startBit") {
            replace_direct_child_text(
                node,
                "START-POSITION",
                &incoming.start_bit.to_string(),
                loc.file_idx,
                patches,
            );
        }
        if has_field("endianness") {
            replace_direct_child_text(
                node,
                "PACKING-BYTE-ORDER",
                if incoming.big_endian {
                    "MOST-SIGNIFICANT-BYTE-FIRST"
                } else {
                    "MOST-SIGNIFICANT-BYTE-LAST"
                },
                loc.file_idx,
                patches,
            );
        }
    }

    // 2. I-SIGNAL: LENGTH, INIT-VALUE, BASE-TYPE-REF, DbcSource ADMIN-DATA.
    if let Some(loc) = model.nodes_by_path.get(&existing.i_signal_path)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        if has_field("bitLength") {
            replace_direct_child_text(
                node,
                "LENGTH",
                &incoming.bit_length.to_string(),
                loc.file_idx,
                patches,
            );
        }
        if has_field("initialValue")
            && let Some(val_node) = node.descendants().find(|n| n.has_tag_name("VALUE"))
        {
            replace_leaf_text(
                val_node,
                &incoming.initial_value.to_string(),
                loc.file_idx,
                patches,
            );
        }
        if type_changed
            && let Some(base_ref) = node.descendants().find(|n| n.has_tag_name("BASE-TYPE-REF"))
        {
            replace_leaf_text(
                base_ref,
                &format!("/Types/{}", new_meta.base_name),
                loc.file_idx,
                patches,
            );
        }
        if has_field("name")
            || has_field("factor")
            || has_field("offset")
            || has_field("min")
            || has_field("max")
            || has_field("unit")
            || has_field("receivers")
        {
            let xml = &model.files[loc.file_idx].1;
            let entries = signal_admin_entries(incoming);
            patch_dbc_admin_data(node, xml, loc.file_idx, &entries, patches);
        }
    }

    // 3. I-SIGNAL-PORT: TIMEOUT (for Rx signals).
    if existing.receive
        && has_field("timeoutMs")
        && let Some(p) = existing.signal_port_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(p)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        let timeout_s = format_seconds(incoming.timeout_ms);
        replace_direct_child_text(node, "TIMEOUT", &timeout_s, loc.file_idx, patches);
    }

    // 4. ComSignal: ComBitPosition, ComBitSize, ComSignalType, ComSignalEndianness, ComSignalInitValue, ComTimeout.
    if let Some(p) = existing.com_signal_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(p)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        if has_field("startBit") {
            replace_ecuc_param_value(
                node,
                "/ComBitPosition",
                &incoming.start_bit.to_string(),
                loc.file_idx,
                patches,
            );
        }
        if has_field("bitLength") {
            replace_ecuc_param_value(
                node,
                "/ComBitSize",
                &incoming.bit_length.to_string(),
                loc.file_idx,
                patches,
            );
        }
        if type_changed {
            replace_ecuc_param_value(
                node,
                "/ComSignalType",
                new_meta.com_enum,
                loc.file_idx,
                patches,
            );
        }
        if has_field("endianness") {
            replace_ecuc_param_value(
                node,
                "/ComSignalEndianness",
                if incoming.big_endian {
                    "BIG_ENDIAN"
                } else {
                    "LITTLE_ENDIAN"
                },
                loc.file_idx,
                patches,
            );
        }
        if has_field("initialValue") {
            replace_ecuc_param_value(
                node,
                "/ComSignalInitValue",
                &incoming.initial_value.to_string(),
                loc.file_idx,
                patches,
            );
        }
        if existing.receive && has_field("timeoutMs") {
            let timeout_s = format_seconds(incoming.timeout_ms);
            replace_ecuc_param_value(node, "/ComTimeout", &timeout_s, loc.file_idx, patches);
        }
    }

    // 5. EchoApplication port, VARIABLE-ACCESS, and SENDER-RECEIVER-TO-SIGNAL-MAPPING if type/init/timeout changed.
    if (type_changed || has_field("initialValue") || (existing.receive && has_field("timeoutMs")))
        && let Some(p) = existing.swc_port_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(p)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        let iface_path = format!("/Types/{}", new_meta.interface_name);
        let elem_path = format!("{iface_path}/Value");
        if type_changed {
            if let Some(n) = node
                .descendants()
                .find(|n| n.has_tag_name("DATA-ELEMENT-REF"))
            {
                replace_leaf_text(n, &elem_path, loc.file_idx, patches);
            }
            if let Some(n) = node.children().find(|n| {
                n.has_tag_name("REQUIRED-INTERFACE-TREF")
                    || n.has_tag_name("PROVIDED-INTERFACE-TREF")
            }) {
                replace_leaf_text(n, &iface_path, loc.file_idx, patches);
            }
        }
        if has_field("initialValue")
            && let Some(n) = node.descendants().find(|n| n.has_tag_name("VALUE"))
        {
            replace_leaf_text(
                n,
                &incoming.initial_value.to_string(),
                loc.file_idx,
                patches,
            );
        }
        if existing.receive
            && has_field("timeoutMs")
            && let Some(n) = node.descendants().find(|n| n.has_tag_name("ALIVE-TIMEOUT"))
        {
            let timeout_s = format_seconds(incoming.timeout_ms);
            replace_leaf_text(n, &timeout_s, loc.file_idx, patches);
        }
    }

    if type_changed {
        let elem_path = format!("/Types/{}/Value", new_meta.interface_name);
        if let Some(p) = existing.var_access_path.as_deref()
            && let Some(loc) = model.nodes_by_path.get(p)
            && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
            && let Some(n) = node
                .descendants()
                .find(|n| n.has_tag_name("TARGET-DATA-PROTOTYPE-REF"))
        {
            replace_leaf_text(n, &elem_path, loc.file_idx, patches);
        }
        if let Some(sr_loc) = &existing.sr_mapping_loc
            && let Some(node) = doc_lookups[sr_loc.file_idx].node_by_range(&sr_loc.range)
            && let Some(n) = node
                .descendants()
                .find(|n| n.has_tag_name("TARGET-DATA-PROTOTYPE-REF"))
        {
            replace_leaf_text(n, &elem_path, sr_loc.file_idx, patches);
        }
    }
}

fn patch_periodic_var_accesses(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    periodic_loc: &NodeLoc,
    added_rx: &[String],
    added_tx: &[String],
    removed_paths: &BTreeSet<String>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let xml = &model.files[periodic_loc.file_idx].1;
    let Some(periodic) = doc_lookups[periodic_loc.file_idx].node_by_range(&periodic_loc.range)
    else {
        return;
    };

    for (wrapper_tag, additions) in [
        ("DATA-RECEIVE-POINT-BY-ARGUMENTS", added_rx),
        ("DATA-SEND-POINTS", added_tx),
    ] {
        if let Some(wrapper) = periodic.children().find(|c| c.has_tag_name(wrapper_tag)) {
            let mut surviving = 0usize;
            let mut to_remove = Vec::new();
            for va in wrapper
                .children()
                .filter(|c| c.has_tag_name("VARIABLE-ACCESS"))
            {
                let va_name = child_text(va, "SHORT-NAME").unwrap_or("");
                let va_path = format!("{}/{va_name}", periodic_loc.path);
                if removed_paths.contains(&va_path) {
                    to_remove.push(va.range());
                } else {
                    surviving += 1;
                }
            }
            if surviving == 0 && additions.is_empty() && !to_remove.is_empty() {
                patches
                    .entry(periodic_loc.file_idx)
                    .or_default()
                    .remove_element(xml, wrapper.range());
            } else {
                for r in to_remove {
                    patches
                        .entry(periodic_loc.file_idx)
                        .or_default()
                        .remove_element(xml, r);
                }
                if !additions.is_empty()
                    && let Some(pos) = closing_tag_insert_pos(xml, wrapper.range(), wrapper_tag)
                {
                    let block: String = additions.iter().cloned().collect();
                    patches
                        .entry(periodic_loc.file_idx)
                        .or_default()
                        .insert_at(pos, block);
                }
            }
        } else if !additions.is_empty()
            && let Some(sym) = periodic.children().find(|c| c.has_tag_name("SYMBOL"))
        {
            let mut pos = sym.range().start;
            let bytes = xml.as_bytes();
            while pos > periodic_loc.range.start && matches!(bytes[pos - 1], b' ' | b'\t') {
                pos -= 1;
            }
            let inner: String = additions.iter().cloned().collect();
            let block = format!(
                "                  <{wrapper_tag}>\n{inner}                  </{wrapper_tag}>\n"
            );
            patches
                .entry(periodic_loc.file_idx)
                .or_default()
                .insert_at(pos, block);
        }
    }
}

fn ensure_scalar_types_in_types_file(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    needed: &BTreeSet<&'static str>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let Some(types_pkg_loc) = model.types_package_loc.as_ref() else {
        return;
    };
    let types_xml = &model.files[types_pkg_loc.file_idx].1;
    let Some(types_pkg) = doc_lookups[types_pkg_loc.file_idx].node_by_range(&types_pkg_loc.range)
    else {
        return;
    };
    let Some(elements_node) = types_pkg.children().find(|c| c.has_tag_name("ELEMENTS")) else {
        return;
    };
    let Some(elems_pos) = closing_tag_insert_pos(types_xml, elements_node.range(), "ELEMENTS")
    else {
        return;
    };

    let maps_anchor = model.type_mapping_set_loc.as_ref().and_then(|loc| {
        let xml = &model.files[loc.file_idx].1;
        let node = doc_lookups[loc.file_idx].node_by_range(&loc.range)?;
        let maps = node.children().find(|c| c.has_tag_name("DATA-TYPE-MAPS"))?;
        let pos = closing_tag_insert_pos(xml, maps.range(), "DATA-TYPE-MAPS")?;
        Some((loc.file_idx, pos))
    });

    let mut missing_elements = String::new();
    let mut missing_maps = String::new();

    for meta in SCALAR_TYPES {
        if !needed.contains(meta.native) {
            continue;
        }
        if !model
            .existing_types
            .contains(&format!("/Types/{}", meta.base_name))
        {
            missing_elements.push_str(&format!(
                r#"        <SW-BASE-TYPE>
          <SHORT-NAME>{base}</SHORT-NAME>
          <CATEGORY>FIXED_LENGTH</CATEGORY>
          <BASE-TYPE-SIZE>{bits}</BASE-TYPE-SIZE>
          <BASE-TYPE-ENCODING>{enc}</BASE-TYPE-ENCODING>
          <NATIVE-DECLARATION>{native}</NATIVE-DECLARATION>
        </SW-BASE-TYPE>
"#,
                base = meta.base_name,
                bits = meta.bits,
                enc = meta.encoding,
                native = meta.native,
            ));
        }
        if !model
            .existing_types
            .contains(&format!("/Types/{}", meta.native))
        {
            missing_elements.push_str(&format!(
                r#"        <IMPLEMENTATION-DATA-TYPE>
          <SHORT-NAME>{native}</SHORT-NAME>
          <CATEGORY>VALUE</CATEGORY>
          <SW-DATA-DEF-PROPS>
            <SW-DATA-DEF-PROPS-VARIANTS>
              <SW-DATA-DEF-PROPS-CONDITIONAL>
                <BASE-TYPE-REF DEST="SW-BASE-TYPE">/Types/{base}</BASE-TYPE-REF>
              </SW-DATA-DEF-PROPS-CONDITIONAL>
            </SW-DATA-DEF-PROPS-VARIANTS>
          </SW-DATA-DEF-PROPS>
        </IMPLEMENTATION-DATA-TYPE>
"#,
                native = meta.native,
                base = meta.base_name,
            ));
        }
        if !model
            .existing_types
            .contains(&format!("/Types/{}", meta.app_name))
        {
            missing_elements.push_str(&format!(
                r#"        <APPLICATION-PRIMITIVE-DATA-TYPE>
          <SHORT-NAME>{app}</SHORT-NAME>
          <CATEGORY>VALUE</CATEGORY>
        </APPLICATION-PRIMITIVE-DATA-TYPE>
"#,
                app = meta.app_name,
            ));
            missing_maps.push_str(&format!(
                r#"            <DATA-TYPE-MAP>
              <APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/{app}</APPLICATION-DATA-TYPE-REF>
              <IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/{native}</IMPLEMENTATION-DATA-TYPE-REF>
            </DATA-TYPE-MAP>
"#,
                app = meta.app_name,
                native = meta.native,
            ));
        }
        if !model
            .existing_types
            .contains(&format!("/Types/{}", meta.interface_name))
        {
            missing_elements.push_str(&format!(
                r#"        <SENDER-RECEIVER-INTERFACE>
          <SHORT-NAME>{iface}</SHORT-NAME>
          <IS-SERVICE>false</IS-SERVICE>
          <DATA-ELEMENTS>
            <VARIABLE-DATA-PROTOTYPE>
              <SHORT-NAME>Value</SHORT-NAME>
              <TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/{app}</TYPE-TREF>
            </VARIABLE-DATA-PROTOTYPE>
          </DATA-ELEMENTS>
        </SENDER-RECEIVER-INTERFACE>
"#,
                iface = meta.interface_name,
                app = meta.app_name,
            ));
        }
    }

    if !missing_elements.is_empty() {
        patches
            .entry(types_pkg_loc.file_idx)
            .or_default()
            .insert_at(elems_pos, missing_elements);
    }
    if !missing_maps.is_empty()
        && let Some((file_idx, pos)) = maps_anchor
    {
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(pos, missing_maps);
    }
}

fn format_kbps(bps: u32) -> String {
    if bps.is_multiple_of(1000) {
        (bps / 1000).to_string()
    } else {
        format_f64(f64::from(bps) / 1000.0)
    }
}

#[allow(clippy::too_many_arguments)]
fn patch_channel_level_updates(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    target_cluster: &ExistingCluster,
    effective_nominal_bitrate: u32,
    effective_fd_enabled: bool,
    effective_data_bitrate: Option<u32>,
    final_rx_std: bool,
    final_rx_ext: bool,
    final_tx_std: bool,
    final_tx_ext: bool,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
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

#[allow(clippy::too_many_arguments)]
fn compact_canif_handle_gaps(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    target_channel_name: &str,
    existing_containers: &[(String, u16)],
    removed_paths: &BTreeSet<String>,
    used_handles: &mut BTreeSet<u16>,
    param_suffix: &str,
    renumbered_other_channels: &mut BTreeSet<String>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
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
            used_handles.remove(&old_id);
            used_handles.insert(new_id);
            if let Some(ch) = model.canif_pdu_channel.get(path)
                && ch != target_channel_name
            {
                renumbered_other_channels.insert(ch.clone());
            }
        }
    }
}

fn canif_id_type(receive: bool, extended: bool, fd: bool) -> &'static str {
    match (receive, extended, fd) {
        (true, false, false) => "STANDARD_NO_FD_CAN",
        (true, true, false) => "EXTENDED_NO_FD_CAN",
        (true, false, true) => "STANDARD_FD_CAN",
        (true, true, true) => "EXTENDED_FD_CAN",
        (false, false, false) => "STANDARD_CAN",
        (false, true, false) => "EXTENDED_CAN",
        (false, false, true) => "STANDARD_FD_CAN",
        (false, true, true) => "EXTENDED_FD_CAN",
    }
}

fn native_type_for(signed: bool, bits: u16) -> &'static str {
    match (signed, bits) {
        (false, 0..=8) => "uint8",
        (false, 9..=16) => "uint16",
        (false, _) => "uint32",
        (true, 0..=8) => "sint8",
        (true, 9..=16) => "sint16",
        (true, _) => "sint32",
    }
}

fn frame_admin_entries(msg: &ParsedMessage) -> Vec<(&'static str, String)> {
    let mut entries = vec![
        ("sourceId", msg.source_id.clone()),
        ("messageName", msg.name.clone()),
        ("transmitter", msg.transmitter.clone()),
    ];
    if let Some(cycle) = msg.cycle_time_ms {
        entries.push(("cycleTimeMs", cycle.to_string()));
    }
    if let Some(comment) = &msg.comment {
        entries.push(("comment", comment.clone()));
    }
    entries
}

fn signal_admin_entries(sig: &ParsedSignal) -> Vec<(&'static str, String)> {
    let mut entries = vec![
        ("sourceId", sig.source_id.clone()),
        ("signalName", sig.name.clone()),
        ("factor", format_f64(sig.factor)),
        ("offset", format_f64(sig.offset)),
        ("min", sig.min.clone()),
        ("max", sig.max.clone()),
        ("unit", sig.unit.clone()),
        ("receivers", sig.receivers.join(",")),
    ];
    if let Some(comment) = &sig.comment {
        entries.push(("comment", comment.clone()));
    }
    entries
}

fn build_frame_admin_data(indent: &str, msg: &ParsedMessage) -> String {
    let entries = frame_admin_entries(msg);
    admin_data_block(indent, &entries)
}

fn build_signal_admin_data(indent: &str, sig: &ParsedSignal) -> String {
    let entries = signal_admin_entries(sig);
    admin_data_block(indent, &entries)
}

fn patch_dbc_admin_data(
    parent: Node<'_, '_>,
    xml: &str,
    file_idx: usize,
    entries: &[(&str, String)],
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    if let Some(admin) = parent.children().find(|c| c.has_tag_name("ADMIN-DATA")) {
        if let Some(sdg) = admin
            .descendants()
            .find(|n| n.has_tag_name("SDG") && n.attribute("GID") == Some("DbcSource"))
        {
            let indent = element_indent(xml, sdg.range().start);
            let mut body = String::from("<SDG GID=\"DbcSource\">\n");
            for (k, v) in entries {
                body.push_str(&format!(
                    "{indent}  <SD GID=\"{k}\">{}</SD>\n",
                    xml_escape(v)
                ));
            }
            body.push_str(&format!("{indent}</SDG>"));
            patches
                .entry(file_idx)
                .or_default()
                .replace_range(sdg.range(), body);
        } else if let Some(sdgs) = admin.children().find(|c| c.has_tag_name("SDGS"))
            && let Some(pos) = closing_tag_insert_pos(xml, sdgs.range(), "SDGS")
        {
            let indent = element_indent(xml, sdgs.range().start);
            let mut body = format!("{indent}  <SDG GID=\"DbcSource\">\n");
            for (k, v) in entries {
                body.push_str(&format!(
                    "{indent}    <SD GID=\"{k}\">{}</SD>\n",
                    xml_escape(v)
                ));
            }
            body.push_str(&format!("{indent}  </SDG>\n"));
            patches.entry(file_idx).or_default().insert_at(pos, body);
        }
    } else if let Some(sn) = parent.children().find(|c| c.has_tag_name("SHORT-NAME")) {
        let indent = element_indent(xml, sn.range().start);
        let mut insert_pos = sn.range().end;
        let bytes = xml.as_bytes();
        if insert_pos < bytes.len() && bytes[insert_pos] == b'\r' {
            insert_pos += 1;
        }
        if insert_pos < bytes.len() && bytes[insert_pos] == b'\n' {
            insert_pos += 1;
        }
        let block = admin_data_block(&indent, entries);
        patches
            .entry(file_idx)
            .or_default()
            .insert_at(insert_pos, block);
    }
}

fn replace_direct_child_text(
    parent: Node<'_, '_>,
    tag: &str,
    new_text: &str,
    file_idx: usize,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    if let Some(child) = parent.children().find(|c| c.has_tag_name(tag)) {
        replace_leaf_text(child, new_text, file_idx, patches);
    }
}

fn replace_leaf_text(
    leaf: Node<'_, '_>,
    new_text: &str,
    file_idx: usize,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let range = leaf.range();
    let xml = leaf.document().input_text();
    let escaped = xml_escape(new_text);
    if let Some(slice) = xml.get(range.clone())
        && let Some(open_end_rel) = slice.find('>')
    {
        if slice[..open_end_rel].ends_with('/') {
            let open_prefix = &slice[..open_end_rel - 1];
            let tag = leaf.tag_name().name();
            patches
                .entry(file_idx)
                .or_default()
                .replace_range(range, format!("{open_prefix}>{escaped}</{tag}>"));
            return;
        }
        if let Some(close_start_rel) = slice.rfind("</")
            && close_start_rel > open_end_rel
        {
            let inner = (range.start + open_end_rel + 1)..(range.start + close_start_rel);
            patches
                .entry(file_idx)
                .or_default()
                .replace_range(inner, escaped);
            return;
        }
    }
    let tag = leaf.tag_name().name();
    let replacement = format!("<{tag}>{escaped}</{tag}>");
    patches
        .entry(file_idx)
        .or_default()
        .replace_range(range, replacement);
}

fn replace_ecuc_param_value(
    container: Node<'_, '_>,
    def_suffix: &str,
    new_text: &str,
    file_idx: usize,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    for param in direct_ecuc_params(container) {
        if child_text(param, "DEFINITION-REF").is_some_and(|d| d.ends_with(def_suffix))
            && let Some(val) = param.children().find(|c| c.has_tag_name("VALUE"))
        {
            replace_leaf_text(val, new_text, file_idx, patches);
        }
    }
}
