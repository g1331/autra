pub(super) mod index;
mod matching;
pub(super) mod patch;

use self::index::{ExistingCluster, inspect_workspace_comm};
use self::matching::{
    build_delta_summary, collect_reference_impacts, detect_hand_authored_collisions,
    detect_tx_cycle_time_conflicts, match_frames,
};
use self::patch::build_surgical_replacements;
use super::parse::{ParsedMessage, parse_dbc_bundle_for_delta_with_encoding, read_channel_inputs};
use super::{
    DbcChannelInput, DbcDeltaPreview, DbcDeltaRequest, DbcDeltaStats, DbcDirection, DbcFinding,
    DbcFindingCode, DbcNoticeSeverity, DbcPreservedSummary, DbcTextInput, WorkspaceDbcChannelInfo,
};
use crate::NetworkTextEncoding;
use crate::Workspace;
use crate::message::LocalizedText;
use crate::model::SavePreviewFile;
use roxmltree::{Document, Node, NodeId};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::ops::Range;

pub(super) const VECTOR_XXX: &str = "Vector__XXX";
pub(super) const DEFAULT_NOMINAL_BITRATE: u32 = 500_000;
pub(super) const DEFAULT_FD_DATA_BITRATE: u32 = 2_000_000;
pub(super) const DEFAULT_ECU_TX_PERIOD_MS: u32 = 10;

pub(in crate::dbc) struct DocLookup<'a> {
    pub(in crate::dbc) doc: &'a Document<'a>,
    by_range: HashMap<(usize, usize), NodeId>,
}

impl<'a> DocLookup<'a> {
    pub(in crate::dbc) fn new(doc: &'a Document<'a>) -> Self {
        let mut by_range = HashMap::new();
        for node in doc.descendants() {
            if node.is_element() {
                let r = node.range();
                by_range.insert((r.start, r.end), node.id());
            }
        }
        Self { doc, by_range }
    }

    pub(in crate::dbc) fn node_by_range(&self, range: &Range<usize>) -> Option<Node<'a, 'a>> {
        let id = *self.by_range.get(&(range.start, range.end))?;
        self.doc.get_node(id)
    }
}

/// Internal computed merge plan shared by preview and apply.
struct ComputedDelta {
    preview: DbcDeltaPreview,
    replacements: BTreeMap<usize, String>,
}

pub fn list_workspace_dbc_channels(
    workspace: &Workspace,
) -> Result<Vec<WorkspaceDbcChannelInfo>, LocalizedText> {
    let model = inspect_workspace_comm(workspace)?;
    let channels = model
        .clusters
        .iter()
        .map(|cluster| {
            let signal_count: usize = cluster.frames.iter().map(|f| f.signals.len()).sum();
            WorkspaceDbcChannelInfo {
                channel_name: cluster.channel_name.clone(),
                cluster_short_name: cluster.short_name.clone(),
                cluster_path: cluster.path.clone(),
                nominal_bitrate: cluster.nominal_bitrate,
                fd_enabled: cluster.fd_enabled,
                frame_count: u32::try_from(cluster.frames.len()).unwrap_or(u32::MAX),
                signal_count: u32::try_from(signal_count).unwrap_or(u32::MAX),
                default_ecu_node: cluster
                    .dbc_ecu_node
                    .clone()
                    .unwrap_or_else(|| model.default_ecu_node.clone()),
            }
        })
        .collect();
    Ok(channels)
}

pub fn preview_dbc_delta_update(
    workspace: &Workspace,
    request: &DbcDeltaRequest,
) -> Result<DbcDeltaPreview, LocalizedText> {
    let input = read_delta_input(request)?;
    Ok(compute_delta(
        workspace,
        &request.target_channel,
        &input,
        request.dbc_path.trim(),
        request.ecu_node.as_deref(),
        request.encoding.unwrap_or_default(),
    )?
    .preview)
}

pub fn preview_dbc_delta_update_text(
    workspace: &Workspace,
    target_channel: &str,
    input: &DbcTextInput,
    ecu_node: Option<&str>,
) -> Result<DbcDeltaPreview, LocalizedText> {
    Ok(compute_delta(
        workspace,
        target_channel,
        input,
        &input.file_name,
        ecu_node,
        NetworkTextEncoding::Auto,
    )?
    .preview)
}

pub fn apply_dbc_delta_update(
    workspace: &mut Workspace,
    request: &DbcDeltaRequest,
    revision: &str,
) -> Result<(DbcDeltaStats, u32), LocalizedText> {
    let input = read_delta_input(request)?;
    apply_dbc_delta_update_with_path(
        workspace,
        &request.target_channel,
        &input,
        request.dbc_path.trim(),
        request.ecu_node.as_deref(),
        request.encoding.unwrap_or_default(),
        revision,
    )
}

pub fn apply_dbc_delta_update_text(
    workspace: &mut Workspace,
    target_channel: &str,
    input: &DbcTextInput,
    ecu_node: Option<&str>,
    revision: &str,
) -> Result<(DbcDeltaStats, u32), LocalizedText> {
    apply_dbc_delta_update_with_path(
        workspace,
        target_channel,
        input,
        &input.file_name,
        ecu_node,
        NetworkTextEncoding::Auto,
        revision,
    )
}

fn apply_dbc_delta_update_with_path(
    workspace: &mut Workspace,
    target_channel: &str,
    input: &DbcTextInput,
    dbc_path: &str,
    ecu_node: Option<&str>,
    encoding: NetworkTextEncoding,
    revision: &str,
) -> Result<(DbcDeltaStats, u32), LocalizedText> {
    workspace.ensure_current_for_edit()?;
    if workspace.is_layered_project() {
        return Err(crate::product_message!(
            "backend.dbc.delta.layered_project_unsupported"
        ));
    }
    let computed = compute_delta(
        workspace,
        target_channel,
        input,
        dbc_path,
        ecu_node,
        encoding,
    )?;
    if computed.preview.revision != revision {
        return Err(crate::product_message!("backend.dbc.delta.preview_stale"));
    }
    if !computed.preview.reference_impacts.is_empty()
        && computed
            .preview
            .reference_impacts
            .iter()
            .any(|impact| impact.blocking)
    {
        return Err(crate::product_message!(
            "backend.dbc.delta.blocked_by_references",
            "count" => computed.preview.reference_impacts.iter().filter(|i| i.blocking).count()
        ));
    }
    if !computed.preview.conflicts.is_empty() {
        return Err(crate::product_message!(
            "backend.dbc.delta.blocked_by_conflicts",
            "count" => computed.preview.conflicts.len()
        ));
    }
    if !computed.preview.has_changes || !computed.preview.can_apply {
        return Err(crate::product_message!("backend.dbc.delta.no_changes"));
    }

    let changed_files = workspace.apply_source_replacements(
        &computed.replacements,
        crate::product_message!("backend.operation.apply_dbc_delta"),
    )?;
    Ok((computed.preview.stats, changed_files))
}

fn read_delta_input(request: &DbcDeltaRequest) -> Result<DbcTextInput, LocalizedText> {
    if request.dbc_path.trim().is_empty() {
        return Err(crate::product_message!("backend.dbc.channels_required"));
    }
    let mut inputs = read_channel_inputs(&[DbcChannelInput {
        channel_name: request.target_channel.clone(),
        path: request.dbc_path.clone(),
    }])?;
    inputs
        .pop()
        .ok_or_else(|| crate::product_message!("backend.dbc.channels_required"))
}

fn resolve_target_cluster(
    clusters: &[ExistingCluster],
    trimmed_target: &str,
) -> Result<usize, LocalizedText> {
    // Primary lookup: canonical ARXML cluster_path (always unique).
    if let Some(idx) = clusters.iter().position(|c| c.path == trimmed_target) {
        return Ok(idx);
    }
    // Fallback lookup by channel_name / short_name: reject ambiguous duplicates explicitly.
    let exact_matches: Vec<usize> = clusters
        .iter()
        .enumerate()
        .filter(|(_, c)| c.channel_name == trimmed_target || c.short_name == trimmed_target)
        .map(|(i, _)| i)
        .collect();
    let matches = if !exact_matches.is_empty() {
        exact_matches
    } else {
        clusters
            .iter()
            .enumerate()
            .filter(|(_, c)| {
                c.channel_name.eq_ignore_ascii_case(trimmed_target)
                    || c.short_name.eq_ignore_ascii_case(trimmed_target)
            })
            .map(|(i, _)| i)
            .collect()
    };
    match matches.as_slice() {
        [single] => Ok(*single),
        [] => Err(crate::product_message!(
            "backend.dbc.delta.channel_not_found",
            "channel" => trimmed_target
        )),
        many => {
            let paths = many
                .iter()
                .map(|&i| clusters[i].path.as_str())
                .collect::<Vec<_>>()
                .join(", ");
            Err(crate::product_message!(
                "backend.dbc.delta.ambiguous_channel",
                "channel" => trimmed_target,
                "paths" => paths
            ))
        }
    }
}

fn compute_delta(
    workspace: &Workspace,
    target_channel_query: &str,
    input: &DbcTextInput,
    dbc_path: &str,
    ecu_node_override: Option<&str>,
    encoding: NetworkTextEncoding,
) -> Result<ComputedDelta, LocalizedText> {
    workspace.ensure_current_for_edit()?;
    if workspace.is_layered_project() {
        return Err(crate::product_message!(
            "backend.dbc.delta.layered_project_unsupported"
        ));
    }
    let model = inspect_workspace_comm(workspace)?;
    if model.clusters.is_empty() {
        return Err(crate::product_message!("backend.dbc.delta.no_channels"));
    }

    let trimmed_target = target_channel_query.trim();
    let cluster_idx = resolve_target_cluster(&model.clusters, trimmed_target)?;
    let target_cluster = &model.clusters[cluster_idx];

    let effective_ecu = ecu_node_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(target_cluster.dbc_ecu_node.as_deref())
        .unwrap_or(&model.default_ecu_node)
        .to_owned();

    let normalized_input = DbcTextInput {
        channel_name: target_cluster.channel_name.clone(),
        file_name: input.file_name.clone(),
        bytes: input.bytes.clone(),
    };
    let bundle = parse_dbc_bundle_for_delta_with_encoding(
        &[normalized_input],
        Some(&effective_ecu),
        encoding,
    )?;
    let incoming_channel = bundle
        .channels
        .first()
        .ok_or_else(|| crate::product_message!("backend.dbc.channels_required"))?;

    let mut conflicts = bundle.report.conflicts.clone();
    let mut unsupported_items = bundle.report.unsupported_items.clone();

    // If the selected ECU node is declared in the DBC (just with 0 mapped signals on this channel),
    // allow clearing this channel to proceed through workspace-level Rx and reference-impact checks.
    // If the ECU node is absent from the DBC entirely, keep `NoMappedSignals` as a blocking conflict.
    let ecu_present_in_dbc = incoming_channel
        .nodes
        .iter()
        .any(|node| node == &effective_ecu);
    if ecu_present_in_dbc {
        conflicts.retain(|c| c.code != DbcFindingCode::NoMappedSignals);
    }

    // Check if incoming frames collide with existing diagnostic N-PDU CAN IDs on this channel.
    for msg in &incoming_channel.messages {
        if msg.direction == DbcDirection::Ignored {
            continue;
        }
        if !msg
            .signals
            .iter()
            .any(|s| s.supported && s.direction == msg.direction)
        {
            continue;
        }
        for (diag_name, diag_id, diag_ext) in &target_cluster.diagnostic_frames {
            if *diag_id == msg.can_id && *diag_ext == msg.extended {
                conflicts.push(DbcFinding {
                    severity: DbcNoticeSeverity::Error,
                    code: DbcFindingCode::DuplicateCanId,
                    channel: target_cluster.channel_name.clone(),
                    message_name: Some(msg.name.clone()),
                    signal_name: None,
                    message: crate::product_message!(
                        "backend.dbc.delta.diagnostic_can_id_collision",
                        "message" => &msg.name,
                        "id" => format!("0x{:X}", msg.can_id),
                        "diagnostic" => diag_name
                    ),
                });
            }
        }
    }

    // Preserve the last-Rx guard unless the incoming source can form a valid
    // Tx-only ECU without regular cross-node receivers, as during creation.
    let other_channels_rx_signals: usize = model
        .clusters
        .iter()
        .enumerate()
        .filter(|(idx, _)| *idx != cluster_idx)
        .flat_map(|(_, ch)| ch.frames.iter())
        .flat_map(|f| f.signals.iter())
        .filter(|s| s.receive)
        .count();
    let preserved_target_hand_authored_rx_signals: usize = target_cluster
        .frames
        .iter()
        .filter(|f| !f.has_dbc_provenance)
        .flat_map(|f| f.signals.iter())
        .filter(|s| s.receive)
        .count();
    let incoming_rx_signals = usize::try_from(bundle.report.rx_signals).unwrap_or(0);
    if other_channels_rx_signals + preserved_target_hand_authored_rx_signals + incoming_rx_signals
        == 0
        && (bundle.report.tx_signals == 0
            || incoming_channel
                .messages
                .iter()
                .any(|message| message.has_regular_receivers))
        && !conflicts.iter().any(|c| {
            matches!(
                c.code,
                DbcFindingCode::NoMappedSignals | DbcFindingCode::MissingRxSignals
            )
        })
    {
        conflicts.push(DbcFinding {
            severity: DbcNoticeSeverity::Error,
            code: DbcFindingCode::MissingRxSignals,
            channel: target_cluster.channel_name.clone(),
            message_name: None,
            signal_name: None,
            message: crate::product_message!(
                "backend.dbc.finding.missing_rx_signals",
                "ecu" => &effective_ecu
            ),
        });
    }

    // Filter incoming messages to active mapped messages for this ECU.
    let active_incoming: Vec<&ParsedMessage> = incoming_channel
        .messages
        .iter()
        .filter(|msg| {
            msg.direction != DbcDirection::Ignored
                && msg
                    .signals
                    .iter()
                    .any(|s| s.supported && s.direction == msg.direction)
        })
        .collect();

    // Flag collisions with hand-authored non-DBC frames on the target channel instead of overwriting them.
    conflicts.extend(detect_hand_authored_collisions(
        &target_cluster.channel_name,
        &target_cluster.frames,
        &active_incoming,
    ));

    // Parse workspace XML documents once and build O(1) range -> NodeId lookup tables.
    let mut parsed_docs = Vec::with_capacity(model.files.len());
    for (_, xml) in &model.files {
        parsed_docs.push(Document::parse(xml).map_err(|e| e.to_string())?);
    }
    let doc_lookups: Vec<DocLookup<'_>> = parsed_docs.iter().map(DocLookup::new).collect();

    // Step 1: Match existing DBC-owned frames <-> incoming frames deterministically.
    let frame_plan = match_frames(&target_cluster.frames, &active_incoming);

    // Flag existing Tx cycle-time modifications that conflict with the ECU COM/OS transmit period.
    conflicts.extend(detect_tx_cycle_time_conflicts(
        &target_cluster.channel_name,
        &frame_plan,
        model.tx_period_ms,
    ));

    // Step 2: Check reference impacts for all removed / renamed / direction-flipped frames & signals.
    let reference_impacts = collect_reference_impacts(&model, &doc_lookups, &frame_plan);

    // Step 3: Build structured DbcMessageDelta list and DbcDeltaStats.
    let (message_deltas, stats) = build_delta_summary(&frame_plan);

    // Check channel-level bitrate / FD changes (preserve existing bitrates when omitted in DBC).
    let effective_nominal_bitrate = if incoming_channel.nominal_bitrate_explicit {
        incoming_channel.nominal_bitrate
    } else {
        target_cluster.nominal_bitrate
    };
    let effective_fd_enabled = target_cluster.fd_enabled || incoming_channel.fd_enabled;
    let effective_data_bitrate = if incoming_channel.data_bitrate_explicit {
        incoming_channel.data_bitrate
    } else if target_cluster.data_bitrate.is_some() {
        target_cluster.data_bitrate
    } else if effective_fd_enabled {
        Some(DEFAULT_FD_DATA_BITRATE)
    } else {
        None
    };

    let bitrate_changed = target_cluster.nominal_bitrate != effective_nominal_bitrate;
    let fd_became_enabled = !target_cluster.fd_enabled && effective_fd_enabled;
    let data_bitrate_changed = effective_fd_enabled
        && effective_data_bitrate.is_some()
        && target_cluster.data_bitrate != effective_data_bitrate;
    let semantic_frame_changes = stats.added_messages > 0
        || stats.modified_messages > 0
        || stats.removed_messages > 0
        || stats.added_signals > 0
        || stats.modified_signals > 0
        || stats.removed_signals > 0;
    let has_changes =
        semantic_frame_changes || bitrate_changed || fd_became_enabled || data_bitrate_changed;

    let has_blocking_refs = reference_impacts.iter().any(|impact| impact.blocking);

    // Step 4: Compute surgical ARXML replacements when changes exist and no parse/model conflicts block it.
    // Even when reference impacts block apply, computing the ARXML diff preview lets the user inspect
    // the exact proposed changes alongside the blocking reference warnings (while Confirm stays disabled).
    let (replacements, renumbered_other_channels) = if has_changes && conflicts.is_empty() {
        build_surgical_replacements(
            &model,
            &doc_lookups,
            target_cluster,
            effective_nominal_bitrate,
            effective_fd_enabled,
            effective_data_bitrate,
            &frame_plan,
        )?
    } else {
        (BTreeMap::new(), std::collections::BTreeSet::new())
    };

    for ch in &renumbered_other_channels {
        unsupported_items.push(DbcFinding {
            severity: DbcNoticeSeverity::Info,
            code: DbcFindingCode::CanIfHandleRenumbered,
            channel: ch.clone(),
            message_name: None,
            signal_name: None,
            message: crate::product_message!(
                "backend.dbc.delta.canif_handle_renumbered",
                "channel" => ch
            ),
        });
    }

    // Validate candidate workspace during preview so `can_apply` never reports `true` for a patch
    // that `apply` would reject (e.g. schema/attribute or unresolved-reference errors).
    if has_changes
        && conflicts.is_empty()
        && !has_blocking_refs
        && !replacements.is_empty()
        && let Err(validation_err) = workspace.validate_source_replacements(&replacements)
    {
        conflicts.push(DbcFinding {
            severity: DbcNoticeSeverity::Error,
            code: DbcFindingCode::ValidationFailed,
            channel: target_cluster.channel_name.clone(),
            message_name: None,
            signal_name: None,
            message: validation_err,
        });
    }

    let can_apply = has_changes && conflicts.is_empty() && !has_blocking_refs;

    // Build SavePreviewFile list for GitDiffViewer.
    let files: Vec<SavePreviewFile> = model
        .files
        .iter()
        .enumerate()
        .map(|(idx, (path, before))| {
            if let Some(after) = replacements.get(&idx) {
                let changed = before != after;
                SavePreviewFile {
                    path: path.clone(),
                    changed,
                    before: Some(before.clone()),
                    after: Some(after.clone()),
                }
            } else {
                SavePreviewFile {
                    path: path.clone(),
                    changed: false,
                    before: Some(before.clone()),
                    after: Some(before.clone()),
                }
            }
        })
        .collect();

    let preserved = DbcPreservedSummary {
        other_channels: model
            .clusters
            .iter()
            .enumerate()
            .filter(|(idx, ch)| {
                *idx != cluster_idx && !renumbered_other_channels.contains(&ch.channel_name)
            })
            .map(|(_, ch)| ch.channel_name.clone())
            .collect(),
        preserved_modules: model
            .ecuc_modules
            .iter()
            .filter(|m| {
                !matches!(
                    m.as_str(),
                    "Com" | "CanIf" | "Can" | "EcuC" | "PduR" | "Rte"
                )
            })
            .cloned()
            .collect(),
        diagnostic_frames: target_cluster
            .diagnostic_frames
            .iter()
            .map(|(name, id, _)| format!("{name} (0x{id:X})"))
            .collect(),
    };

    let revision = compute_preview_revision(
        workspace,
        &target_cluster.path,
        &effective_ecu,
        encoding,
        &input.bytes,
        &replacements,
    );

    let preview = DbcDeltaPreview {
        revision,
        target_channel: target_cluster.channel_name.clone(),
        cluster_short_name: target_cluster.short_name.clone(),
        cluster_path: target_cluster.path.clone(),
        dbc_path: dbc_path.to_owned(),
        ecu_node: effective_ecu,
        available_ecu_nodes: bundle.report.nodes,
        dbc_file_name: input.file_name.clone(),
        detected_encoding: incoming_channel.detected_encoding,
        stats,
        has_changes,
        can_apply,
        messages: message_deltas,
        reference_impacts,
        conflicts,
        unsupported_items,
        preserved,
        files,
    };

    Ok(ComputedDelta {
        preview,
        replacements,
    })
}

fn compute_preview_revision(
    workspace: &Workspace,
    target_channel: &str,
    ecu_node: &str,
    encoding: NetworkTextEncoding,
    dbc_bytes: &[u8],
    replacements: &BTreeMap<usize, String>,
) -> String {
    let mut digest = Sha256::new();
    digest.update(b"dbc-delta-v1\0");
    let ws_rev = workspace.save_revision_digest();
    digest.update((ws_rev.len() as u64).to_le_bytes());
    digest.update(ws_rev.as_bytes());
    digest.update((target_channel.len() as u64).to_le_bytes());
    digest.update(target_channel.as_bytes());
    digest.update((ecu_node.len() as u64).to_le_bytes());
    digest.update(ecu_node.as_bytes());
    let enc_str = encoding.as_str();
    digest.update((enc_str.len() as u64).to_le_bytes());
    digest.update(enc_str.as_bytes());
    digest.update((dbc_bytes.len() as u64).to_le_bytes());
    digest.update(dbc_bytes);
    for (idx, text) in replacements {
        digest.update((*idx as u64).to_le_bytes());
        digest.update((text.len() as u64).to_le_bytes());
        digest.update(text.as_bytes());
    }
    hex::encode(digest.finalize())
}

#[cfg(test)]
mod tests {
    use super::matching::numeric_strings_equivalent;

    #[test]
    fn canonical_decimal_equivalence_filters_numeric_noise() {
        assert!(numeric_strings_equivalent("0.1", "0.100"));
        assert!(numeric_strings_equivalent("0.1", "1e-1"));
        assert!(numeric_strings_equivalent("0", "0.0"));
        assert!(numeric_strings_equivalent("-0.0", "0"));
        assert!(numeric_strings_equivalent("1", "1.000"));
        assert!(numeric_strings_equivalent("300", "300.0"));
        assert!(numeric_strings_equivalent("0x100", "256"));
        assert!(!numeric_strings_equivalent("0.1", "0.2"));
        assert!(!numeric_strings_equivalent("-1", "1"));
    }
}
