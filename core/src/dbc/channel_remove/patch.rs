use super::super::diff_merge::DocLookup;
use super::super::diff_merge::index::WorkspaceCommModel;
use super::super::diff_merge::patch::FilePatchSet;
use super::ownership::{definition_short, named_path};
use crate::message::LocalizedText;
use roxmltree::{Document, Node, NodeId};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::ops::Range;

/// AUTOSAR R24-11 XML wrapper tags whose child group has `1..n` (`+`) cardinality in `rules/grammar.rs`.
/// Removing the last element child of any of these wrappers requires removing the wrapper itself.
const NON_EMPTY_WRAPPERS: &[&str] = &[
    "SUB-CONTAINERS",
    "CONTAINERS",
    "PARAMETER-VALUES",
    "REFERENCE-VALUES",
    "COMM-CONTROLLERS",
    "CONNECTORS",
    "ECU-COMM-PORT-INSTANCES",
    "FIBEX-ELEMENTS",
    "DATA-MAPPINGS",
    "DATA-TYPE-MAPS",
    "PORTS",
    "DATA-RECEIVE-POINT-BY-ARGUMENTS",
    "DATA-SEND-POINTS",
    "IMPLEMENTED-ENTRYS",
    "ENTITYS",
    "EVENTS",
    "I-SIGNAL-TRIGGERINGS",
    "FRAME-TRIGGERINGS",
    "PDU-TRIGGERINGS",
];

pub(super) fn build_replacements(
    model: &WorkspaceCommModel,
    docs: &[Document<'_>],
    lookups: &[DocLookup<'_>],
    removed_nodes: &[(usize, Range<usize>)],
    removed_paths: &BTreeSet<String>,
    remaining_channels: usize,
) -> Result<BTreeMap<usize, String>, LocalizedText> {
    let mut deleted_by_file: BTreeMap<usize, HashSet<NodeId>> = BTreeMap::new();
    for (file_idx, range) in removed_nodes {
        if let Some(node) = lookups[*file_idx].node_by_range(range) {
            deleted_by_file
                .entry(*file_idx)
                .or_default()
                .insert(node.id());
        }
    }

    let mut patches_by_file: BTreeMap<usize, FilePatchSet> = BTreeMap::new();

    for (file_idx, mut deleted) in deleted_by_file {
        let doc = &docs[file_idx];
        let xml = &model.files[file_idx].1;

        // Prune redundant descendants whose ancestor is already marked deleted.
        let pruned: HashSet<NodeId> = deleted
            .iter()
            .copied()
            .filter(|id| {
                doc.get_node(*id).is_some_and(|node| {
                    !node
                        .ancestors()
                        .skip(1)
                        .any(|anc| deleted.contains(&anc.id()))
                })
            })
            .collect();
        deleted = pruned;

        // Recursively promote empty 1..n wrapper elements so XML schema stays 100% valid.
        loop {
            let mut promoted = Vec::new();
            let mut candidate_parents = HashSet::new();
            for &id in &deleted {
                if let Some(parent) = doc.get_node(id).and_then(|n| n.parent_element()) {
                    candidate_parents.insert(parent.id());
                }
            }
            for parent_id in candidate_parents {
                if deleted.contains(&parent_id) {
                    continue;
                }
                let Some(parent) = doc.get_node(parent_id) else {
                    continue;
                };
                if !NON_EMPTY_WRAPPERS.contains(&parent.tag_name().name()) {
                    continue;
                }
                let elem_children: Vec<NodeId> = parent
                    .children()
                    .filter(Node::is_element)
                    .map(|c| c.id())
                    .collect();
                if !elem_children.is_empty() && elem_children.iter().all(|c| deleted.contains(c)) {
                    promoted.push((parent_id, elem_children));
                }
            }
            if promoted.is_empty() {
                break;
            }
            for (parent_id, children) in promoted {
                for c in children {
                    deleted.remove(&c);
                }
                deleted.insert(parent_id);
            }
        }

        let mut ordered_nodes: Vec<Node<'_, '_>> = deleted
            .into_iter()
            .filter_map(|id| doc.get_node(id))
            .collect();
        ordered_nodes.sort_by_key(|n| n.range().start);

        let patch_set = patches_by_file.entry(file_idx).or_default();
        for node in ordered_nodes {
            // Preserve XML comments that lived directly inside a deleted wrapper element.
            let comments: String = if NON_EMPTY_WRAPPERS.contains(&node.tag_name().name()) {
                node.children()
                    .filter(|c| c.is_comment())
                    .map(|c| &xml[c.range()])
                    .collect()
            } else {
                String::new()
            };
            if comments.is_empty() {
                patch_set.remove_element(xml, node.range());
            } else {
                patch_set.replace_range(node.range(), comments);
            }
        }
    }

    // Minimal dense compaction of driver/CanIf 0..N-1 IDs (CanControllerId, CanIfCtrlId,
    // CanObjectId, CanIfRxPduId, CanIfTxPduId) ONLY when remaining_channels > 0 AND removing
    // this channel opened a gap below surviving IDs. When no gap exists (e.g. removing the
    // last-indexed channel), surviving channels remain untouched byte-for-byte.
    if remaining_channels > 0 {
        sync_nm_count(docs, removed_paths, &mut patches_by_file);
        for (container_def, param_def) in [
            ("CanController", "CanControllerId"),
            ("CanIfCtrlCfg", "CanIfCtrlId"),
            ("CanHardwareObject", "CanObjectId"),
            ("CanIfTxPduCfg", "CanIfTxPduId"),
        ] {
            compact_dense_driver_ids(
                docs,
                removed_paths,
                container_def,
                param_def,
                None,
                &mut patches_by_file,
            );
        }
        let remapped_rx_pdus = compact_dense_driver_ids(
            docs,
            removed_paths,
            "CanIfRxPduCfg",
            "CanIfRxPduId",
            Some("CanIfRxPduRef"),
            &mut patches_by_file,
        );
        if !remapped_rx_pdus.is_empty() {
            sync_cannm_rx_pdu_ids(
                docs.iter(),
                removed_paths,
                &remapped_rx_pdus,
                &mut patches_by_file,
            );
        }
    }

    let mut replacements = BTreeMap::new();
    for (file_idx, patch_set) in patches_by_file {
        let original = &model.files[file_idx].1;
        let updated = patch_set.apply_to(original)?;
        if updated != *original {
            replacements.insert(file_idx, updated);
        }
    }
    Ok(replacements)
}

fn sync_nm_count(
    docs: &[Document<'_>],
    removed_paths: &BTreeSet<String>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let mut total = 0;
    let mut removed = 0;
    for channel in docs
        .iter()
        .flat_map(|doc| doc.descendants())
        .filter(|node| {
            node.has_tag_name("ECUC-CONTAINER-VALUE")
                && definition_short(*node) == Some("NmChannelConfig")
        })
    {
        total += 1;
        if removed_paths.contains(&named_path(channel)) {
            removed += 1;
        }
    }
    if removed == 0 || total == removed {
        return;
    }
    for (index, doc) in docs.iter().enumerate() {
        for value in doc
            .descendants()
            .filter(|node| {
                node.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE")
                    && definition_short(*node) == Some("NmNumberOfChannels")
            })
            .filter_map(|node| node.children().find(|child| child.has_tag_name("VALUE")))
        {
            if value.text().and_then(crate::definitions::unsigned_integer) == Some(total) {
                patches
                    .entry(index)
                    .or_default()
                    .replace_range(value.range(), format!("<VALUE>{}</VALUE>", total - removed));
            }
        }
    }
}

fn compact_dense_driver_ids(
    docs: &[Document<'_>],
    removed_paths: &BTreeSet<String>,
    container_def: &str,
    param_def: &str,
    coupled_ref_def: Option<&str>,
    patches_by_file: &mut BTreeMap<usize, FilePatchSet>,
) -> BTreeMap<String, (u32, u32)> {
    let mut surviving: Vec<(u32, usize, Range<usize>, Option<String>)> = Vec::new();
    for (file_idx, doc) in docs.iter().enumerate() {
        for container in doc.descendants().filter(|n| {
            n.has_tag_name("ECUC-CONTAINER-VALUE") && definition_short(*n) == Some(container_def)
        }) {
            let path = named_path(container);
            if removed_paths.contains(&path) {
                continue;
            }
            let Some(value_node) = container
                .children()
                .find(|c| c.has_tag_name("PARAMETER-VALUES"))
                .into_iter()
                .flat_map(|pv| pv.children())
                .find(|p| definition_short(*p) == Some(param_def))
                .and_then(|p| p.children().find(|c| c.has_tag_name("VALUE")))
            else {
                continue;
            };
            let Some(current_id) = value_node
                .text()
                .map(str::trim)
                .and_then(crate::definitions::unsigned_integer)
            else {
                continue;
            };
            let coupled_target = coupled_ref_def.and_then(|ref_def| {
                container
                    .children()
                    .find(|c| c.has_tag_name("REFERENCE-VALUES"))
                    .into_iter()
                    .flat_map(|rv| rv.children())
                    .find(|r| definition_short(*r) == Some(ref_def))
                    .and_then(|r| r.children().find(|c| c.has_tag_name("VALUE-REF")))
                    .and_then(|v| v.text())
                    .map(|t| t.trim().to_owned())
            });
            surviving.push((current_id, file_idx, value_node.range(), coupled_target));
        }
    }
    surviving.sort_by_key(|(id, _, _, _)| *id);
    let mut remapped = BTreeMap::new();
    for (expected, (current_id, file_idx, range, coupled_target)) in
        surviving.into_iter().enumerate()
    {
        let Ok(expected_u32) = u32::try_from(expected) else {
            break;
        };
        if current_id != expected_u32 {
            patches_by_file
                .entry(file_idx)
                .or_default()
                .replace_range(range, format!("<VALUE>{expected_u32}</VALUE>"));
            if let Some(target) = coupled_target {
                remapped.insert(target, (current_id, expected_u32));
            }
        }
    }
    remapped
}

pub(in crate::dbc) fn sync_cannm_rx_pdu_ids<'a, 'doc: 'a>(
    docs: impl Iterator<Item = &'a Document<'doc>>,
    removed_paths: &BTreeSet<String>,
    remapped_rx_pdus: &BTreeMap<String, (u32, u32)>,
    patches_by_file: &mut BTreeMap<usize, FilePatchSet>,
) {
    // CanNm owns a separate upper-layer namespace. Reserve every surviving ID,
    // even when its PDU is unrelated to this CanIf compaction.
    let mut occupied = BTreeSet::new();
    let mut target_counts = BTreeMap::new();
    let mut moves = BTreeMap::new();
    for (file_idx, doc) in docs.enumerate() {
        for container in doc.descendants().filter(|n| {
            n.has_tag_name("ECUC-CONTAINER-VALUE") && definition_short(*n) == Some("CanNmRxPdu")
        }) {
            let path = named_path(container);
            if removed_paths.contains(&path) {
                continue;
            }
            let Some(value_node) = container
                .children()
                .find(|c| c.has_tag_name("PARAMETER-VALUES"))
                .into_iter()
                .flat_map(|pv| pv.children())
                .find(|p| definition_short(*p) == Some("CanNmRxPduId"))
                .and_then(|p| p.children().find(|c| c.has_tag_name("VALUE")))
            else {
                continue;
            };
            let Some(current) = value_node
                .text()
                .map(str::trim)
                .and_then(crate::definitions::unsigned_integer)
            else {
                continue;
            };
            if !occupied.insert(current) {
                // A pre-existing duplicate has no unambiguous owner.
                return;
            }
            let Some(pdu_ref) = container
                .children()
                .find(|c| c.has_tag_name("REFERENCE-VALUES"))
                .into_iter()
                .flat_map(|rv| rv.children())
                .find(|r| definition_short(*r) == Some("CanNmRxPduRef"))
                .and_then(|r| r.children().find(|c| c.has_tag_name("VALUE-REF")))
                .and_then(|v| v.text())
                .map(str::trim)
            else {
                continue;
            };
            if let Some(&(old, new)) = remapped_rx_pdus.get(pdu_ref)
                && current == old
                && new < old
            {
                *target_counts.entry(new).or_insert(0usize) += 1;
                moves.insert(old, (new, file_idx, value_node.range()));
            }
        }
    }

    // Both compactors move downwards. In ascending old-ID order, every lower
    // slot has its final owner, including a move blocked earlier in a chain.
    for (old, (new, file_idx, range)) in moves {
        if target_counts[&new] == 1 && occupied.insert(new) {
            occupied.remove(&old);
            patches_by_file
                .entry(file_idx)
                .or_default()
                .replace_range(range, format!("<VALUE>{new}</VALUE>"));
        }
    }
}

#[test]
fn channel_removal_preserves_occupied_nm_ids_through_chained_moves() {
    fn container(kind: &str, name: &str, id: u32, pdu: &str) -> String {
        let field = kind.trim_end_matches("Cfg");
        format!(
            r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF>/{kind}</DEFINITION-REF>
        <PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF>/{field}Id</DEFINITION-REF><VALUE>{id}</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES>
        <REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF>/{field}Ref</DEFINITION-REF><VALUE-REF>/Pdus/{pdu}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#
        )
    }
    let driver = format!(
        "<Root>{}{}{}</Root>",
        container("CanIfRxPduCfg", "One", 1, "A"),
        container("CanIfRxPduCfg", "Two", 2, "B"),
        container("CanIfRxPduCfg", "Three", 3, "C")
    );
    let nm = format!(
        "<Root>{}{}</Root>",
        container("CanNmRxPdu", "B", 2, "B"),
        container("CanNmRxPdu", "A", 1, "A")
    );
    let other = container("CanNmRxPdu", "Independent", 0, "C");
    let docs = [&driver, &nm, &other].map(|xml| Document::parse(xml).unwrap());
    let mut conflicting = BTreeMap::new();
    sync_cannm_rx_pdu_ids(
        docs.iter(),
        &BTreeSet::from(["/Independent".into()]),
        &BTreeMap::from([("/Pdus/A".into(), (1, 0)), ("/Pdus/B".into(), (2, 0))]),
        &mut conflicting,
    );
    assert!(conflicting.is_empty());

    for blocked in [true, false] {
        let removed = if blocked {
            BTreeSet::new()
        } else {
            BTreeSet::from(["/Independent".to_owned()])
        };
        let mut patches = BTreeMap::new();
        let moves = compact_dense_driver_ids(
            &docs,
            &removed,
            "CanIfRxPduCfg",
            "CanIfRxPduId",
            Some("CanIfRxPduRef"),
            &mut patches,
        );
        sync_cannm_rx_pdu_ids(docs.iter(), &removed, &moves, &mut patches);
        if blocked {
            assert!(!patches.contains_key(&1) && !patches.contains_key(&2));
        } else {
            let updated = patches.remove(&1).unwrap().apply_to(&nm).unwrap();
            assert_eq!(
                updated,
                nm.replace("<VALUE>1</VALUE>", "<VALUE>0</VALUE>")
                    .replace("<VALUE>2</VALUE>", "<VALUE>1</VALUE>")
            );
        }
    }
}
