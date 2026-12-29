mod additions;
mod channel;

use super::super::import::ecuc::can::canif_id_type;
use super::super::import::{
    NameAllocator, SCALAR_TYPES, ScalarTypeMeta, admin_data_block, format_seconds, scalar_meta,
    xml_escape,
};
use super::super::parse::{ParsedMessage, ParsedSignal, format_f64};
use super::super::{DbcDirection, DbcFieldDiff};
use super::DocLookup;
use super::index::{
    ExistingCluster, ExistingFrame, ExistingSignal, NodeLoc, WorkspaceCommModel, child_text,
    direct_ecuc_params, direct_ecuc_refs, ecuc_param_text,
};
use super::matching::{FrameMatch, SignalMatch};
use crate::message::LocalizedText;
use additions::{
    AddedSignal, AddedSignalGroup, ChannelAdditions, FrameHandles, PduSignalAnchors,
    PeriodicAccesses, SignalAnchors, SignalReferences,
};
use channel::{CanBitTiming, CanIfHandleCompaction, ChannelFrameFormats};
use roxmltree::Node;
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

// ---------------------------------------------------------------------------
// Surgical XML Patch Builder
// ---------------------------------------------------------------------------

#[derive(Default)]
pub(in crate::dbc) struct FilePatchSet {
    replacements: Vec<(Range<usize>, String)>,
    insertions: BTreeMap<usize, Vec<String>>,
}

impl FilePatchSet {
    pub(in crate::dbc) fn remove_element(&mut self, xml: &str, range: Range<usize>) {
        let expanded = expand_line_span(xml, range);
        self.replacements.push((expanded, String::new()));
    }

    pub(in crate::dbc) fn replace_range(&mut self, range: Range<usize>, value: String) {
        self.replacements.push((range, value));
    }

    pub(in crate::dbc) fn insert_at(&mut self, pos: usize, snippet: String) {
        self.insertions.entry(pos).or_default().push(snippet);
    }

    /// Decide once per group, after all child removals and additions are known.
    /// The native grammar requires at least one element in a present group.
    fn update_group(
        &mut self,
        owner: Node<'_, '_>,
        order: &[&str],
        contents: String,
    ) -> Result<(), LocalizedText> {
        let tag = order[0];
        let xml = owner.document().input_text();
        if let Some(group) = owner.children().find(|c| c.has_tag_name(tag)) {
            if contents.is_empty() {
                let mut children = group.children().filter(Node::is_element).peekable();
                if children.peek().is_some()
                    && children.all(|c| {
                        self.replacements.iter().any(|(range, value)| {
                            value.is_empty()
                                && range.contains(&c.range().start)
                                && range.end >= c.range().end
                        })
                    })
                {
                    let range = group.range();
                    self.replacements.retain(|(r, _)| !range.contains(&r.start));
                    let kept = group
                        .children()
                        .filter(|c| !c.is_element())
                        .map(|c| &xml[c.range()])
                        .collect();
                    self.replace_range(range, kept);
                }
            } else if let Some(pos) = closing_tag_insert_pos(xml, group.range(), tag) {
                self.insert_at(pos, contents);
            } else {
                let end = group.range().end;
                self.replace_range(end - 2..end, format!(">\n{contents}</{tag}>"));
            }
        } else if !contents.is_empty() {
            let pos = owner
                .children()
                .find(|c| order[1..].contains(&c.tag_name().name()))
                .map(|c| c.range().start)
                .or_else(|| closing_tag_insert_pos(xml, owner.range(), owner.tag_name().name()))
                .ok_or_else(|| {
                    crate::product_message!("backend.arxml.changes.container_closing_tag_missing")
                })?;
            let indent = element_indent(xml, owner.range().start);
            self.insert_at(
                pos,
                format!("{indent}  <{tag}>\n{contents}{indent}  </{tag}>\n"),
            );
        }
        Ok(())
    }

    pub(in crate::dbc) fn apply_to(self, original: &str) -> Result<String, LocalizedText> {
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
        // Stream untouched bytes once. At a shared start, insertions
        // precede the replacement, as in reverse-order splicing.
        combined.reverse();
        combined.sort_by_key(|(range, _)| (range.start, range.end));
        let mut cursor = 0;
        let mut out = String::with_capacity(original.len());
        for (range, value) in combined {
            if range.start < cursor
                || range.end > original.len()
                || range.start > range.end
                || !original.is_char_boundary(range.start)
                || !original.is_char_boundary(range.end)
            {
                return Err(crate::product_message!(
                    "backend.arxml.persistence.overlapping_patch_ranges"
                ));
            }
            out.push_str(&original[cursor..range.start]);
            out.push_str(&value);
            cursor = range.end;
        }
        out.push_str(&original[cursor..]);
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

pub(in crate::dbc) fn closing_tag_insert_pos(
    xml: &str,
    parent_range: Range<usize>,
    tag: &str,
) -> Option<usize> {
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
                direction_flipped,
                signal_groups_changed,
                signals,
                ..
            } if *direction_flipped
                || *signal_groups_changed
                || grouped_signal_type_changed(signals) =>
            {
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
    let types_elems_anchor = find_subtag_insert(model.types_package_loc.as_ref(), "ELEMENTS");
    let type_maps_anchor =
        find_subtag_insert(model.type_mapping_set_loc.as_ref(), "DATA-TYPE-MAPS");

    let mut additions = ChannelAdditions {
        references: SignalReferences {
            connector_path: &connector_path,
            cluster_channel_path: &cluster_channel_path,
            echo_swc_path: &echo_swc_path,
            echo_instance_ref: &model.echo_instance_ref,
            root_composition_ref: &model.root_composition_ref,
        },
        signal_anchors: SignalAnchors {
            extract_elems_anchor,
            data_mappings_anchor,
            echo_ports_anchor,
            com_config_anchor,
            rte_user_anchor,
        },
        ports: String::new(),
        frame_triggers: String::new(),
        signal_triggers: String::new(),
        pdu_triggers: String::new(),
        ecuc_pdus_anchor,
        canif_config_anchor,
        pdur_routes_anchor,
        types_elems_anchor,
        type_maps_anchor,
        hrh_ref: &hrh_ref,
        tx_buffer_ref: &tx_buffer_ref,
        tx_period_s: &tx_period_s,
        periodic: PeriodicAccesses::default(),
    };

    let remove_by_path = |path: &str, patches: &mut BTreeMap<usize, FilePatchSet>| {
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

                let (planned_sigs, planned_groups) = plan_frame_signals_and_groups(
                    msg,
                    receive,
                    &mut name_alloc,
                    &mut needed_scalar_types,
                    &mut used_cbk,
                    &alloc_u16,
                )?;

                additions.emit_frame(
                    &f_short,
                    msg,
                    FrameHandles {
                        can_if: can_if_handle,
                        pdur: pdur_handle,
                    },
                    &planned_sigs,
                    &planned_groups,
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
                signal_groups_changed,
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

                // If frame direction flipped, signal groups changed, or a grouped signal's type changed,
                // remove old frame elements and emit fresh frame cleanly.
                if *direction_flipped
                    || *signal_groups_changed
                    || grouped_signal_type_changed(signals)
                {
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
                    let (planned_sigs, planned_groups) = plan_frame_signals_and_groups(
                        incoming,
                        inc_receive,
                        &mut name_alloc,
                        &mut needed_scalar_types,
                        &mut used_cbk,
                        &alloc_u16,
                    )?;
                    let f_short = existing.short_name.clone();
                    additions.emit_frame(
                        &f_short,
                        incoming,
                        FrameHandles {
                            can_if: can_if_handle,
                            pdur: pdur_handle,
                        },
                        &planned_sigs,
                        &planned_groups,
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

                // Include unchanged members. Zero disables only that member's deadline.
                let mut group_timeouts = BTreeMap::<_, GroupTimeout>::new();
                for sig in signals {
                    if let SignalMatch::Matched {
                        existing, incoming, ..
                    } = sig
                        && let Some(path) = &existing.com_signal_group_path
                    {
                        let timeout = &mut group_timeouts.entry(path.clone()).or_default().ms;
                        if *timeout == 0
                            || (incoming.timeout_ms > 0 && incoming.timeout_ms < *timeout)
                        {
                            *timeout = incoming.timeout_ms;
                        }
                    }
                }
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
                            additions.emit_signal(
                                &AddedSignal {
                                    short_name: s_short,
                                    signal: sig,
                                    scalar: meta,
                                    callback: cbk,
                                    grouped: false,
                                    group_timeout_ms: None,
                                },
                                inc_receive,
                                &existing.pdu_path,
                                PduSignalAnchors {
                                    pdu_trig_sigs_anchor,
                                    pdu_sig_maps_anchor,
                                    com_ipdu_refs_anchor,
                                },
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
                        } => {
                            let group_timeout = ex_sig
                                .com_signal_group_path
                                .as_ref()
                                .and_then(|path| group_timeouts.get_mut(path));
                            // A member with zero timeout can be unchanged even when another
                            // member enables the deadline for the entire group.
                            if sig_fields.is_empty()
                                && group_timeout
                                    .as_ref()
                                    .is_none_or(|t| !ex_sig.receive || t.ms == ex_sig.timeout_ms)
                            {
                                continue;
                            }
                            let new_meta = scalar_meta(inc_sig.native_type.unwrap_or("uint32"));
                            needed_scalar_types.insert(new_meta.native);
                            let mut ctx = SignalPatchContext {
                                model,
                                doc_lookups,
                                group_timeout,
                                patches: &mut patches_by_file,
                            };
                            patch_modified_signal(
                                &mut ctx, existing, ex_sig, inc_sig, new_meta, sig_fields,
                            );
                        }
                    }
                }
            }
        }
    }

    // Apply EchoApplication Periodic VARIABLE-ACCESS additions & empty-block cleanup.
    if (!additions.periodic.rx.is_empty()
        || !additions.periodic.tx.is_empty()
        || !removed_var_access_paths.is_empty())
        && let Some(periodic_path) = model.echo_periodic_path.as_deref()
        && let Some(periodic_loc) = model.nodes_by_path.get(periodic_path)
    {
        patch_periodic_var_accesses(
            model,
            doc_lookups,
            periodic_loc,
            &additions.periodic.rx,
            &additions.periodic.tx,
            &removed_var_access_paths,
            &mut patches_by_file,
        );
    }

    // AUTOSAR_00053.xsd PHYSICAL-CHANNEL and COMMUNICATION-CONNECTOR
    // sequences. Insert in schema order when several groups share an anchor.
    const CHANNEL: &[&str] = &[
        "FRAME-TRIGGERINGS",
        "I-SIGNAL-TRIGGERINGS",
        "MANAGED-PHYSICAL-CHANNEL-REFS",
        "PDU-TRIGGERINGS",
        "VARIATION-POINT",
    ];
    const CONNECTOR: &[&str] = &[
        "ECU-COMM-PORT-INSTANCES",
        "PNC-FILTER-ARRAY-MASKS",
        "PNC-GATEWAY-TYPE",
        "VARIATION-POINT",
    ];
    for (owner, order, contents) in [
        (connector_loc, CONNECTOR, additions.ports),
        (phys_channel_loc, CHANNEL, additions.frame_triggers),
        (phys_channel_loc, &CHANNEL[1..], additions.signal_triggers),
        (phys_channel_loc, &CHANNEL[3..], additions.pdu_triggers),
    ] {
        if let Some(loc) = owner
            && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
        {
            patches_by_file
                .entry(loc.file_idx)
                .or_default()
                .update_group(node, order, contents)?;
        }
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
    let mut compaction = CanIfHandleCompaction {
        model,
        doc_lookups,
        target_channel_name: &target_cluster.channel_name,
        removed_paths: &removed_canif_paths,
        renumbered_other_channels: BTreeSet::new(),
    };
    compaction.compact(
        &model.canif_rx_containers,
        &mut used_canif_rx,
        "/CanIfRxPduId",
        &mut patches_by_file,
    );
    compaction.compact(
        &model.canif_tx_containers,
        &mut used_canif_tx,
        "/CanIfTxPduId",
        &mut patches_by_file,
    );

    // Channel-level baudrate, FD config, and CanHardwareObject CanIdType updates.
    channel::update_configuration(
        model,
        doc_lookups,
        target_cluster,
        CanBitTiming {
            nominal: effective_nominal_bitrate,
            fd_enabled: effective_fd_enabled,
            data: effective_data_bitrate,
        },
        ChannelFrameFormats {
            rx_standard: final_rx_std,
            rx_extended: final_rx_ext,
            tx_standard: final_tx_std,
            tx_extended: final_tx_ext,
        },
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
    Ok((replacements, compaction.renumbered_other_channels))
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
        if sig.com_signal_group_path.is_none()
            && let Some(p) = &sig.com_signal_path
        {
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
    for group in &frame.signal_groups {
        for p in [
            &group.i_signal_group_path,
            &group.system_signal_group_path,
            &group.com_signal_group_path,
            &group.com_user_group_path,
            &group.swc_port_path,
            &group.app_record_type_path,
            &group.impl_record_type_path,
            &group.interface_path,
        ]
        .into_iter()
        .flatten()
        {
            remove_by_path(p, patches);
        }
        if let Some(p) = &group.var_access_path {
            removed_var_access_paths.insert(p.clone());
        }
        if let Some(sr_loc) = &group.sr_mapping_loc {
            let xml = &model.files[sr_loc.file_idx].1;
            patches
                .entry(sr_loc.file_idx)
                .or_default()
                .remove_element(xml, sr_loc.range.clone());
        }
        if let Some(map_loc) = &group.data_type_map_loc {
            let xml = &model.files[map_loc.file_idx].1;
            patches
                .entry(map_loc.file_idx)
                .or_default()
                .remove_element(xml, map_loc.range.clone());
        }
    }
}

fn grouped_signal_type_changed(signals: &[SignalMatch<'_>]) -> bool {
    signals.iter().any(|item| {
        if let SignalMatch::Matched {
            existing,
            incoming,
            fields,
            ..
        } = item
            && existing.com_signal_group_path.is_some()
            && !fields.is_empty()
        {
            let old_meta = scalar_meta(&existing.native_type);
            let new_meta = scalar_meta(incoming.native_type.unwrap_or("uint32"));
            old_meta.native != new_meta.native
        } else {
            false
        }
    })
}

fn plan_frame_signals_and_groups<'a>(
    msg: &'a ParsedMessage,
    receive: bool,
    name_alloc: &mut NameAllocator,
    needed_scalar_types: &mut BTreeSet<&'static str>,
    used_cbk: &mut BTreeSet<u16>,
    alloc_u16: &impl Fn(&mut BTreeSet<u16>) -> Result<u16, LocalizedText>,
) -> Result<(Vec<AddedSignal<'a>>, Vec<AddedSignalGroup<'a>>), LocalizedText> {
    let mapped_sigs: Vec<&ParsedSignal> = msg
        .signals
        .iter()
        .filter(|s| s.supported && s.direction == msg.direction)
        .collect();
    let grouped_names: BTreeSet<&str> = msg
        .signal_groups
        .iter()
        .flat_map(|g| g.signal_names.iter().map(String::as_str))
        .collect();

    let mut planned_sigs = Vec::with_capacity(mapped_sigs.len());
    for sig in mapped_sigs {
        let s_short = name_alloc.allocate(&sig.name, "Signal");
        let meta = scalar_meta(sig.native_type.unwrap_or("uint32"));
        needed_scalar_types.insert(meta.native);
        let grouped = grouped_names.contains(sig.name.as_str());
        let cbk = if receive && !grouped {
            Some(alloc_u16(used_cbk)?)
        } else {
            None
        };
        planned_sigs.push(AddedSignal {
            short_name: s_short,
            signal: sig,
            scalar: meta,
            callback: cbk,
            grouped,
            group_timeout_ms: None,
        });
    }

    let mut planned_groups = Vec::with_capacity(msg.signal_groups.len());
    for group in &msg.signal_groups {
        let member_indices: Vec<usize> = group
            .signal_names
            .iter()
            .filter_map(|member_name| {
                planned_sigs
                    .iter()
                    .position(|s| s.signal.name == *member_name)
            })
            .collect();
        if member_indices.len() != group.signal_names.len() || member_indices.is_empty() {
            continue;
        }
        let g_short = name_alloc.allocate(&group.name, "SignalGroup");
        let app_record_name =
            name_alloc.allocate(&format!("Application{g_short}Record"), "AppRecord");
        let impl_record_name = name_alloc.allocate(&format!("{g_short}Record"), "Record");
        let interface_name = name_alloc.allocate(&format!("{g_short}Interface"), "GroupInterface");
        let timeout_ms = if receive {
            member_indices
                .iter()
                .map(|&idx| planned_sigs[idx].signal.timeout_ms)
                .filter(|ms| *ms > 0)
                .min()
                .unwrap_or(0)
        } else {
            0
        };
        for &idx in &member_indices {
            planned_sigs[idx].group_timeout_ms = Some(timeout_ms);
        }
        let cbk = if receive {
            Some(alloc_u16(used_cbk)?)
        } else {
            None
        };
        planned_groups.push(AddedSignalGroup {
            short_name: g_short,
            app_record_name,
            impl_record_name,
            interface_name,
            group,
            timeout_ms,
            callback: cbk,
            member_indices,
        });
    }

    Ok((planned_sigs, planned_groups))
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
            || has_field("comment")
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

#[derive(Default)]
struct GroupTimeout {
    ms: u32,
    patched: bool,
}

struct SignalPatchContext<'a, 'doc> {
    model: &'a WorkspaceCommModel,
    doc_lookups: &'a [DocLookup<'doc>],
    group_timeout: Option<&'a mut GroupTimeout>,
    patches: &'a mut BTreeMap<usize, FilePatchSet>,
}

fn patch_modified_signal(
    ctx: &mut SignalPatchContext<'_, '_>,
    frame: &ExistingFrame,
    existing: &ExistingSignal,
    incoming: &ParsedSignal,
    new_meta: ScalarTypeMeta,
    fields: &[DbcFieldDiff],
) {
    let model = ctx.model;
    let doc_lookups = ctx.doc_lookups;

    let patches = &mut *ctx.patches;
    let has_field = |name: &str| fields.iter().any(|f| f.field == name);
    let old_meta = scalar_meta(&existing.native_type);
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
            || has_field("comment")
            || has_field("valueTable")
        {
            let xml = &model.files[loc.file_idx].1;
            let entries = signal_admin_entries(incoming);
            patch_dbc_admin_data(node, xml, loc.file_idx, &entries, patches);
        }
    }

    // Each member port needs the group deadline. Only the shared ComSignalGroup
    // and application port writes are deduplicated.
    let effective_ms = ctx
        .group_timeout
        .as_ref()
        .map_or(incoming.timeout_ms, |t| t.ms);
    let update_timeout =
        existing.receive && (has_field("timeoutMs") || effective_ms != existing.timeout_ms);
    if update_timeout
        && let Some(p) = existing.signal_port_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(p)
        && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
    {
        let timeout_s = format_seconds(effective_ms);
        replace_direct_child_text(node, "TIMEOUT", &timeout_s, loc.file_idx, patches);
    }

    let group_timeout = ctx
        .group_timeout
        .as_mut()
        .filter(|t| update_timeout && !t.patched)
        .map(|t| {
            t.patched = true;
            t.ms
        });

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
        if update_timeout {
            if let Some(group_path) = existing.com_signal_group_path.as_deref() {
                if let Some(timeout) = group_timeout
                    && let Some(g_loc) = model.nodes_by_path.get(group_path)
                    && let Some(g_node) = doc_lookups[g_loc.file_idx].node_by_range(&g_loc.range)
                {
                    replace_ecuc_param_value(
                        g_node,
                        "/ComTimeout",
                        &format_seconds(timeout),
                        g_loc.file_idx,
                        patches,
                    );
                }
            } else {
                replace_ecuc_param_value(
                    node,
                    "/ComTimeout",
                    &format_seconds(effective_ms),
                    loc.file_idx,
                    patches,
                );
            }
        }
    }

    // 5. EchoApplication port (standalone or signal-group record port), VARIABLE-ACCESS, and SR mapping.
    if let Some(group_path) = existing.com_signal_group_path.as_deref() {
        if (has_field("initialValue") || group_timeout.is_some())
            && let Some(group) = frame
                .signal_groups
                .iter()
                .find(|g| g.com_signal_group_path.as_deref() == Some(group_path))
            && let Some(p) = group.swc_port_path.as_deref()
            && let Some(loc) = model.nodes_by_path.get(p)
            && let Some(node) = doc_lookups[loc.file_idx].node_by_range(&loc.range)
        {
            if has_field("initialValue")
                && let Some(member_idx) = group
                    .member_dbc_names
                    .iter()
                    .position(|name| *name == existing.dbc_name)
                && let Some(val_node) = node
                    .descendants()
                    .filter(|n| n.has_tag_name("VALUE"))
                    .nth(member_idx)
            {
                replace_leaf_text(val_node, &incoming.initial_value, loc.file_idx, patches);
            }
            if let Some(timeout) = group_timeout
                && let Some(n) = node.descendants().find(|n| n.has_tag_name("ALIVE-TIMEOUT"))
            {
                let timeout_s = format_seconds(timeout);
                replace_leaf_text(n, &timeout_s, loc.file_idx, patches);
            }
        }
    } else if (type_changed
        || has_field("initialValue")
        || (existing.receive && has_field("timeoutMs")))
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
            replace_leaf_text(n, &incoming.initial_value, loc.file_idx, patches);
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

pub(in crate::dbc) fn ensure_scalar_types_in_types_file(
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
    if !sig.value_descriptions.is_empty()
        && let Ok(encoded) = serde_json::to_string(&sig.value_descriptions)
    {
        entries.push(("valueTable", encoded));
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_byte_ranges_return_persistence_error() {
        let error = crate::product_message!("backend.arxml.persistence.overlapping_patch_ranges");
        for (start, end) in [(3, 1), (2, 3), (1, 2), (0, 5)] {
            let mut patches = FilePatchSet::default();
            patches.replace_range(start..end, String::new());
            assert_eq!(patches.apply_to("aéb"), Err(error.clone()));
        }
        let mut patches = FilePatchSet::default();
        patches.replace_range(1..4, String::new());
        patches.replace_range(0..3, String::new());
        assert_eq!(patches.apply_to("aéb"), Err(error));
    }

    #[test]
    fn insertions_keep_call_order_before_shared_replacement_and_at_edges() {
        let mut patches = FilePatchSet::default();
        patches.insert_at(0, "<".into());
        patches.insert_at(1, "1".into());
        patches.replace_range(1..3, "x".into());
        patches.insert_at(1, "2".into());
        patches.insert_at(4, ">".into());
        assert_eq!(patches.apply_to("aéb").unwrap(), "<a12xb>");
    }
}
