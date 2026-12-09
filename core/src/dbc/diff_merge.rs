use super::import::{
    NameAllocator, SCALAR_TYPES, ScalarTypeMeta, admin_data_block, format_seconds, scalar_meta,
    xml_escape,
};
use super::parse::{
    ParsedChannel, ParsedMessage, ParsedSignal, format_f64, parse_dbc_bundle_for_delta,
    read_channel_inputs,
};
use super::{
    DbcChannelInput, DbcDeltaChangeKind, DbcDeltaPreview, DbcDeltaRequest, DbcDeltaStats,
    DbcDirection, DbcFieldDiff, DbcFinding, DbcFindingCode, DbcMessageDelta, DbcNoticeSeverity,
    DbcPreservedSummary, DbcReferenceCategory, DbcReferenceImpact, DbcSignalDelta, DbcTextInput,
    WorkspaceDbcChannelInfo,
};
use crate::Workspace;
use crate::message::LocalizedText;
use crate::model::SavePreviewFile;
use roxmltree::{Document, Node};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;
use std::path::Path;

const VECTOR_XXX: &str = "Vector__XXX";
const DEFAULT_NOMINAL_BITRATE: u32 = 500_000;
const DEFAULT_ECU_TX_PERIOD_MS: u32 = 10;

/// Location of a specific XML element in one of the workspace's ARXML files.
#[derive(Clone, Debug)]
struct NodeLoc {
    file_idx: usize,
    range: Range<usize>,
    path: String,
}

/// One XML reference (`*-REF` / `*-TREF`, excluding `DEFINITION-REF`) anywhere in the workspace.
#[derive(Clone, Debug)]
struct ReferenceOccurrence {
    file_idx: usize,
    file_name: String,
    owner_path: String,
    owner_range: Range<usize>,
    owner_tag: String,
    owner_def_ref: Option<String>,
    target_path: String,
}

#[derive(Clone, Debug)]
struct ExistingSignal {
    dbc_name: String,
    source_id: Option<String>,
    receive: bool,
    start_bit: u16,
    bit_length: u16,
    big_endian: bool,
    signed: bool,
    initial_value: i64,
    factor: String,
    offset: String,
    min: String,
    max: String,
    unit: String,
    receivers: Vec<String>,
    timeout_ms: u32,
    i_signal_path: String,
    system_signal_path: Option<String>,
    mapping_path: String,
    signal_trigger_path: Option<String>,
    signal_port_path: Option<String>,
    com_signal_path: Option<String>,
    com_user_signal_path: Option<String>,
    swc_port_path: Option<String>,
    sr_mapping_loc: Option<NodeLoc>,
    var_access_path: Option<String>,
}

#[derive(Clone, Debug)]
struct ExistingFrame {
    short_name: String,
    dbc_name: String,
    source_id: Option<String>,
    can_id: u32,
    extended: bool,
    fd: bool,
    dlc: u8,
    receive: bool,
    transmitter: String,
    cycle_time_ms: Option<u32>,
    triggering_path: String,
    pdu_triggering_path: Option<String>,
    frame_port_path: Option<String>,
    pdu_port_path: Option<String>,
    frame_path: String,
    pdu_path: String,
    ecuc_pdu_path: Option<String>,
    canif_pdu_path: Option<String>,
    com_ipdu_path: Option<String>,
    pdur_standard_paths: Vec<String>,
    signals: Vec<ExistingSignal>,
}

#[derive(Clone, Debug)]
struct ExistingCluster {
    index: usize,
    short_name: String,
    channel_name: String,
    path: String,
    connector_path: Option<String>,
    nominal_bitrate: u32,
    fd_enabled: bool,
    frames: Vec<ExistingFrame>,
    diagnostic_frames: Vec<(String, u32, bool)>,
    hrh_ref: Option<String>,
    tx_buffer_ref: Option<String>,
    can_controller_path: Option<String>,
    rx_hoh_path: Option<String>,
    tx_hoh_path: Option<String>,
}

#[derive(Clone, Debug)]
struct PduRRouteInfo {
    route_path: String,
    src_container_path: String,
    dest_container_paths: Vec<String>,
    src_pdu_ref: Option<String>,
    dest_pdu_refs: Vec<String>,
    src_up_tx_conf: Option<bool>,
}

struct WorkspaceCommModel {
    files: Vec<(String, String)>,
    ecu_name: String,
    default_ecu_node: String,
    tx_period_ms: u32,
    clusters: Vec<ExistingCluster>,
    all_short_names: BTreeSet<String>,
    ecuc_modules: BTreeSet<String>,
    canif_rx_containers: Vec<(String, u16)>,
    canif_tx_containers: Vec<(String, u16)>,
    used_pdur_handles: BTreeSet<u16>,
    used_cbk_handles: BTreeSet<u16>,
    references: Vec<ReferenceOccurrence>,
    nodes_by_path: BTreeMap<String, NodeLoc>,
    echo_swc_path: Option<String>,
    echo_periodic_path: Option<String>,
    echo_instance_ref: String,
    root_composition_ref: String,
    extract_package_loc: Option<NodeLoc>,
    data_mappings_loc: Option<NodeLoc>,
    ecuc_pdus_loc: Option<NodeLoc>,
    com_config_loc: Option<NodeLoc>,
    canif_config_loc: Option<NodeLoc>,
    pdur_routes_loc: Option<NodeLoc>,
    rte_com_user_loc: Option<NodeLoc>,
    types_package_loc: Option<NodeLoc>,
    type_mapping_set_loc: Option<NodeLoc>,
    existing_types: BTreeSet<String>,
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
                default_ecu_node: model.default_ecu_node.clone(),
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
        request.ecu_node.as_deref(),
    )?
    .preview)
}

pub fn preview_dbc_delta_update_text(
    workspace: &Workspace,
    target_channel: &str,
    input: &DbcTextInput,
    ecu_node: Option<&str>,
) -> Result<DbcDeltaPreview, LocalizedText> {
    Ok(compute_delta(workspace, target_channel, input, ecu_node)?.preview)
}

pub fn apply_dbc_delta_update(
    workspace: &mut Workspace,
    request: &DbcDeltaRequest,
    revision: &str,
) -> Result<(DbcDeltaStats, u32), LocalizedText> {
    let input = read_delta_input(request)?;
    apply_dbc_delta_update_text(
        workspace,
        &request.target_channel,
        &input,
        request.ecu_node.as_deref(),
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
    workspace.ensure_current_for_edit()?;
    if workspace.is_layered_project() {
        return Err(crate::product_message!(
            "backend.dbc.delta.layered_project_unsupported"
        ));
    }
    let computed = compute_delta(workspace, target_channel, input, ecu_node)?;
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

fn compute_delta(
    workspace: &Workspace,
    target_channel_query: &str,
    input: &DbcTextInput,
    ecu_node_override: Option<&str>,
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
    let cluster_idx = model
        .clusters
        .iter()
        .position(|c| {
            c.channel_name == trimmed_target
                || c.short_name == trimmed_target
                || c.channel_name.eq_ignore_ascii_case(trimmed_target)
                || c.short_name.eq_ignore_ascii_case(trimmed_target)
        })
        .ok_or_else(|| {
            crate::product_message!(
                "backend.dbc.delta.channel_not_found",
                "channel" => trimmed_target
            )
        })?;
    let target_cluster = &model.clusters[cluster_idx];

    let effective_ecu = ecu_node_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&model.default_ecu_node)
        .to_owned();

    let normalized_input = DbcTextInput {
        channel_name: target_cluster.channel_name.clone(),
        file_name: input.file_name.clone(),
        bytes: input.bytes.clone(),
    };
    let bundle = parse_dbc_bundle_for_delta(&[normalized_input], Some(&effective_ecu))?;
    let incoming_channel = bundle
        .channels
        .first()
        .ok_or_else(|| crate::product_message!("backend.dbc.channels_required"))?;

    let mut conflicts = bundle.report.conflicts.clone();
    let unsupported_items = bundle.report.unsupported_items.clone();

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

    // Check total workspace Rx signals after merge (must retain at least 1 Rx signal across all channels).
    let other_channels_rx_signals: usize = model
        .clusters
        .iter()
        .enumerate()
        .filter(|(idx, _)| *idx != cluster_idx)
        .flat_map(|(_, ch)| ch.frames.iter())
        .flat_map(|f| f.signals.iter())
        .filter(|s| s.receive)
        .count();
    let incoming_rx_signals = usize::try_from(bundle.report.rx_signals).unwrap_or(0);
    if other_channels_rx_signals + incoming_rx_signals == 0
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

    // Step 1: Match existing frames <-> incoming frames deterministically.
    let frame_plan = match_frames(&target_cluster.frames, &active_incoming);

    // Step 2: Check reference impacts for all removed / renamed / direction-flipped frames & signals.
    let reference_impacts = collect_reference_impacts(&model, &frame_plan);

    // Step 3: Build structured DbcMessageDelta list and DbcDeltaStats.
    let (message_deltas, stats) = build_delta_summary(&frame_plan);

    // Check channel-level bitrate / FD changes.
    let bitrate_changed = target_cluster.nominal_bitrate != incoming_channel.nominal_bitrate;
    let fd_became_enabled = !target_cluster.fd_enabled && incoming_channel.fd_enabled;
    let semantic_frame_changes = stats.added_messages > 0
        || stats.modified_messages > 0
        || stats.removed_messages > 0
        || stats.added_signals > 0
        || stats.modified_signals > 0
        || stats.removed_signals > 0;
    let has_changes = semantic_frame_changes || bitrate_changed || fd_became_enabled;

    let has_blocking_refs = reference_impacts.iter().any(|impact| impact.blocking);
    let can_apply = has_changes && conflicts.is_empty() && !has_blocking_refs;

    // Step 4: Compute surgical ARXML replacements when changes exist and no parse conflicts block it.
    // Even when reference impacts block apply, computing the ARXML diff preview lets the user inspect
    // the exact proposed changes alongside the blocking reference warnings (while Confirm stays disabled).
    let replacements = if has_changes && conflicts.is_empty() {
        build_surgical_replacements(&model, target_cluster, incoming_channel, &frame_plan)?
    } else {
        BTreeMap::new()
    };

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
            .filter(|(idx, _)| *idx != cluster_idx)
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
        &target_cluster.channel_name,
        &effective_ecu,
        &input.bytes,
        &replacements,
    );

    let preview = DbcDeltaPreview {
        revision,
        target_channel: target_cluster.channel_name.clone(),
        cluster_short_name: target_cluster.short_name.clone(),
        ecu_node: effective_ecu,
        available_ecu_nodes: bundle.report.nodes,
        dbc_file_name: input.file_name.clone(),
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
    digest.update((dbc_bytes.len() as u64).to_le_bytes());
    digest.update(dbc_bytes);
    for (idx, text) in replacements {
        digest.update((*idx as u64).to_le_bytes());
        digest.update((text.len() as u64).to_le_bytes());
        digest.update(text.as_bytes());
    }
    hex::encode(digest.finalize())
}

// ---------------------------------------------------------------------------
// Frame & Signal Matching + Equivalence Comparison
// ---------------------------------------------------------------------------

enum SignalMatch<'a> {
    Added(&'a ParsedSignal),
    Removed(&'a ExistingSignal),
    Matched {
        existing: &'a ExistingSignal,
        incoming: &'a ParsedSignal,
        renamed: bool,
        fields: Vec<DbcFieldDiff>,
    },
}

enum FrameMatch<'a> {
    Added(&'a ParsedMessage),
    Removed(&'a ExistingFrame),
    Matched {
        existing: &'a ExistingFrame,
        incoming: &'a ParsedMessage,
        renamed: bool,
        direction_flipped: bool,
        fields: Vec<DbcFieldDiff>,
        signals: Vec<SignalMatch<'a>>,
    },
}

fn match_frames<'a>(
    existing_frames: &'a [ExistingFrame],
    incoming_messages: &'a [&'a ParsedMessage],
) -> Vec<FrameMatch<'a>> {
    let mut used_existing = vec![false; existing_frames.len()];
    let mut used_incoming = vec![false; incoming_messages.len()];
    let mut pairs: Vec<(usize, usize)> = Vec::new();

    // Pass 1: exact DbcSource source_id match.
    for (i_idx, inc) in incoming_messages.iter().enumerate() {
        if let Some(e_idx) = existing_frames.iter().enumerate().position(|(idx, ex)| {
            !used_existing[idx] && ex.source_id.as_deref() == Some(inc.source_id.as_str())
        }) {
            used_existing[e_idx] = true;
            used_incoming[i_idx] = true;
            pairs.push((e_idx, i_idx));
        }
    }

    // Pass 2: exact (extended, can_id) match.
    for (i_idx, inc) in incoming_messages.iter().enumerate() {
        if used_incoming[i_idx] {
            continue;
        }
        if let Some(e_idx) = existing_frames.iter().enumerate().position(|(idx, ex)| {
            !used_existing[idx] && ex.extended == inc.extended && ex.can_id == inc.can_id
        }) {
            used_existing[e_idx] = true;
            used_incoming[i_idx] = true;
            pairs.push((e_idx, i_idx));
        }
    }

    // Pass 3: exact DBC message name match (detects CAN ID change on an existing frame).
    for (i_idx, inc) in incoming_messages.iter().enumerate() {
        if used_incoming[i_idx] {
            continue;
        }
        if let Some(e_idx) = existing_frames
            .iter()
            .enumerate()
            .position(|(idx, ex)| !used_existing[idx] && ex.dbc_name == inc.name)
        {
            used_existing[e_idx] = true;
            used_incoming[i_idx] = true;
            pairs.push((e_idx, i_idx));
        }
    }

    let mut result = Vec::new();

    // Deterministic order: matched frames in existing order, then removed, then added.
    pairs.sort_by_key(|(e_idx, _)| *e_idx);
    for (e_idx, i_idx) in pairs {
        let existing = &existing_frames[e_idx];
        let incoming = incoming_messages[i_idx];
        let renamed = existing.dbc_name != incoming.name;
        let inc_receive = incoming.direction == DbcDirection::Rx;
        let direction_flipped = existing.receive != inc_receive;
        let fields = diff_frame_fields(existing, incoming);
        let inc_signals: Vec<&ParsedSignal> = incoming
            .signals
            .iter()
            .filter(|s| s.supported && s.direction == incoming.direction)
            .collect();
        let signals = match_signals(&existing.signals, &inc_signals, direction_flipped);
        result.push(FrameMatch::Matched {
            existing,
            incoming,
            renamed,
            direction_flipped,
            fields,
            signals,
        });
    }

    for (e_idx, ex) in existing_frames.iter().enumerate() {
        if !used_existing[e_idx] {
            result.push(FrameMatch::Removed(ex));
        }
    }
    for (i_idx, inc) in incoming_messages.iter().enumerate() {
        if !used_incoming[i_idx] {
            result.push(FrameMatch::Added(inc));
        }
    }

    result
}

fn match_signals<'a>(
    existing_signals: &'a [ExistingSignal],
    incoming_signals: &[&'a ParsedSignal],
    frame_direction_flipped: bool,
) -> Vec<SignalMatch<'a>> {
    let mut used_existing = vec![false; existing_signals.len()];
    let mut used_incoming = vec![false; incoming_signals.len()];
    let mut pairs: Vec<(usize, usize, bool)> = Vec::new();

    // Pass 1: exact source_id match.
    for (i_idx, inc) in incoming_signals.iter().enumerate() {
        if let Some(e_idx) = existing_signals.iter().enumerate().position(|(idx, ex)| {
            !used_existing[idx] && ex.source_id.as_deref() == Some(inc.source_id.as_str())
        }) {
            used_existing[e_idx] = true;
            used_incoming[i_idx] = true;
            pairs.push((e_idx, i_idx, false));
        }
    }

    // Pass 2: exact DBC signal name match.
    for (i_idx, inc) in incoming_signals.iter().enumerate() {
        if used_incoming[i_idx] {
            continue;
        }
        if let Some(e_idx) = existing_signals
            .iter()
            .enumerate()
            .position(|(idx, ex)| !used_existing[idx] && ex.dbc_name == inc.name)
        {
            used_existing[e_idx] = true;
            used_incoming[i_idx] = true;
            pairs.push((e_idx, i_idx, false));
        }
    }

    // Pass 3: unique bit-layout rename match (same start_bit, bit_length, big_endian).
    for (i_idx, inc) in incoming_signals.iter().enumerate() {
        if used_incoming[i_idx] {
            continue;
        }
        let candidates: Vec<usize> = existing_signals
            .iter()
            .enumerate()
            .filter(|(idx, ex)| {
                !used_existing[*idx]
                    && ex.start_bit == inc.start_bit
                    && ex.bit_length == inc.bit_length
                    && ex.big_endian == inc.big_endian
            })
            .map(|(idx, _)| idx)
            .collect();
        if candidates.len() == 1 {
            let e_idx = candidates[0];
            used_existing[e_idx] = true;
            used_incoming[i_idx] = true;
            pairs.push((e_idx, i_idx, true));
        }
    }

    let mut result = Vec::new();
    pairs.sort_by_key(|(e_idx, _, _)| *e_idx);
    for (e_idx, i_idx, layout_renamed) in pairs {
        let existing = &existing_signals[e_idx];
        let incoming = incoming_signals[i_idx];
        let renamed = layout_renamed || existing.dbc_name != incoming.name;
        let fields = diff_signal_fields(existing, incoming, frame_direction_flipped);
        result.push(SignalMatch::Matched {
            existing,
            incoming,
            renamed,
            fields,
        });
    }

    for (e_idx, ex) in existing_signals.iter().enumerate() {
        if !used_existing[e_idx] {
            result.push(SignalMatch::Removed(ex));
        }
    }
    for (i_idx, inc) in incoming_signals.iter().enumerate() {
        if !used_incoming[i_idx] {
            result.push(SignalMatch::Added(inc));
        }
    }

    result
}

fn diff_frame_fields(existing: &ExistingFrame, incoming: &ParsedMessage) -> Vec<DbcFieldDiff> {
    let mut diffs = Vec::new();
    if existing.dbc_name != incoming.name {
        diffs.push(DbcFieldDiff {
            field: "name".into(),
            before: existing.dbc_name.clone(),
            after: incoming.name.clone(),
        });
    }
    if existing.can_id != incoming.can_id || existing.extended != incoming.extended {
        diffs.push(DbcFieldDiff {
            field: "canId".into(),
            before: format_can_id(existing.can_id, existing.extended),
            after: format_can_id(incoming.can_id, incoming.extended),
        });
    }
    if existing.dlc != incoming.dlc {
        diffs.push(DbcFieldDiff {
            field: "dlc".into(),
            before: existing.dlc.to_string(),
            after: incoming.dlc.to_string(),
        });
    }
    if existing.fd != incoming.fd {
        diffs.push(DbcFieldDiff {
            field: "fd".into(),
            before: if existing.fd { "CAN FD" } else { "CAN" }.into(),
            after: if incoming.fd { "CAN FD" } else { "CAN" }.into(),
        });
    }
    let inc_receive = incoming.direction == DbcDirection::Rx;
    if existing.receive != inc_receive {
        diffs.push(DbcFieldDiff {
            field: "direction".into(),
            before: if existing.receive { "Rx" } else { "Tx" }.into(),
            after: if inc_receive { "Rx" } else { "Tx" }.into(),
        });
    }
    if !normalized_node_eq(&existing.transmitter, &incoming.transmitter) {
        diffs.push(DbcFieldDiff {
            field: "transmitter".into(),
            before: existing.transmitter.clone(),
            after: incoming.transmitter.clone(),
        });
    }
    let ex_cycle = existing.cycle_time_ms.filter(|ms| *ms > 0);
    let inc_cycle = incoming.cycle_time_ms.filter(|ms| *ms > 0);
    if ex_cycle != inc_cycle {
        diffs.push(DbcFieldDiff {
            field: "cycleTimeMs".into(),
            before: ex_cycle.map_or_else(|| "0".into(), |v| format!("{v} ms")),
            after: inc_cycle.map_or_else(|| "0".into(), |v| format!("{v} ms")),
        });
    }
    diffs
}

fn diff_signal_fields(
    existing: &ExistingSignal,
    incoming: &ParsedSignal,
    frame_direction_flipped: bool,
) -> Vec<DbcFieldDiff> {
    let mut diffs = Vec::new();
    if existing.dbc_name != incoming.name {
        diffs.push(DbcFieldDiff {
            field: "name".into(),
            before: existing.dbc_name.clone(),
            after: incoming.name.clone(),
        });
    }
    let inc_receive = incoming.direction == DbcDirection::Rx;
    if frame_direction_flipped || existing.receive != inc_receive {
        diffs.push(DbcFieldDiff {
            field: "direction".into(),
            before: if existing.receive { "Rx" } else { "Tx" }.into(),
            after: if inc_receive { "Rx" } else { "Tx" }.into(),
        });
    }
    if existing.start_bit != incoming.start_bit {
        diffs.push(DbcFieldDiff {
            field: "startBit".into(),
            before: existing.start_bit.to_string(),
            after: incoming.start_bit.to_string(),
        });
    }
    if existing.bit_length != incoming.bit_length {
        diffs.push(DbcFieldDiff {
            field: "bitLength".into(),
            before: existing.bit_length.to_string(),
            after: incoming.bit_length.to_string(),
        });
    }
    if existing.big_endian != incoming.big_endian {
        diffs.push(DbcFieldDiff {
            field: "endianness".into(),
            before: if existing.big_endian {
                "Motorola (BE)"
            } else {
                "Intel (LE)"
            }
            .into(),
            after: if incoming.big_endian {
                "Motorola (BE)"
            } else {
                "Intel (LE)"
            }
            .into(),
        });
    }
    if existing.signed != incoming.signed {
        diffs.push(DbcFieldDiff {
            field: "signedness".into(),
            before: if existing.signed {
                "Signed"
            } else {
                "Unsigned"
            }
            .into(),
            after: if incoming.signed {
                "Signed"
            } else {
                "Unsigned"
            }
            .into(),
        });
    }
    if existing.initial_value != incoming.initial_value {
        diffs.push(DbcFieldDiff {
            field: "initialValue".into(),
            before: existing.initial_value.to_string(),
            after: incoming.initial_value.to_string(),
        });
    }
    let inc_factor = format_f64(incoming.factor);
    if !numeric_strings_equivalent(&existing.factor, &inc_factor) {
        diffs.push(DbcFieldDiff {
            field: "factor".into(),
            before: canonical_numeric_display(&existing.factor),
            after: canonical_numeric_display(&inc_factor),
        });
    }
    let inc_offset = format_f64(incoming.offset);
    if !numeric_strings_equivalent(&existing.offset, &inc_offset) {
        diffs.push(DbcFieldDiff {
            field: "offset".into(),
            before: canonical_numeric_display(&existing.offset),
            after: canonical_numeric_display(&inc_offset),
        });
    }
    if !numeric_strings_equivalent(&existing.min, &incoming.min) {
        diffs.push(DbcFieldDiff {
            field: "min".into(),
            before: canonical_numeric_display(&existing.min),
            after: canonical_numeric_display(&incoming.min),
        });
    }
    if !numeric_strings_equivalent(&existing.max, &incoming.max) {
        diffs.push(DbcFieldDiff {
            field: "max".into(),
            before: canonical_numeric_display(&existing.max),
            after: canonical_numeric_display(&incoming.max),
        });
    }
    if existing.unit.trim() != incoming.unit.trim() {
        diffs.push(DbcFieldDiff {
            field: "unit".into(),
            before: existing.unit.clone(),
            after: incoming.unit.clone(),
        });
    }
    if !receiver_sets_equivalent(&existing.receivers, &incoming.receivers) {
        diffs.push(DbcFieldDiff {
            field: "receivers".into(),
            before: format_receiver_set(&existing.receivers),
            after: format_receiver_set(&incoming.receivers),
        });
    }
    if inc_receive && existing.timeout_ms != incoming.timeout_ms {
        diffs.push(DbcFieldDiff {
            field: "timeoutMs".into(),
            before: format!("{} ms", existing.timeout_ms),
            after: format!("{} ms", incoming.timeout_ms),
        });
    }
    diffs
}

fn format_can_id(can_id: u32, extended: bool) -> String {
    if extended {
        format!("0x{can_id:08X} (Ext)")
    } else {
        format!("0x{can_id:03X} (Std)")
    }
}

fn normalized_node_eq(left: &str, right: &str) -> bool {
    fn norm(s: &str) -> &str {
        let trimmed = s.trim();
        if trimmed.is_empty() || trimmed == VECTOR_XXX {
            ""
        } else {
            trimmed
        }
    }
    norm(left) == norm(right)
}

fn receiver_sets_equivalent(left: &[String], right: &[String]) -> bool {
    let to_set = |items: &[String]| -> BTreeSet<String> {
        items
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty() && *s != VECTOR_XXX)
            .map(str::to_owned)
            .collect()
    };
    to_set(left) == to_set(right)
}

fn format_receiver_set(items: &[String]) -> String {
    let set: BTreeSet<&str> = items
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != VECTOR_XXX)
        .collect();
    if set.is_empty() {
        "—".into()
    } else {
        set.into_iter().collect::<Vec<_>>().join(", ")
    }
}

/// Exact canonical decimal representation `(neg, digits, exp)` for noise-free numeric equivalence.
#[derive(PartialEq, Eq)]
struct CanonicalDecimal {
    neg: bool,
    digits: String,
    exp: i64,
}

fn parse_canonical_decimal(raw: &str) -> Option<CanonicalDecimal> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (neg, rest) = if let Some(r) = trimmed.strip_prefix('-') {
        (true, r)
    } else if let Some(r) = trimmed.strip_prefix('+') {
        (false, r)
    } else {
        (false, trimmed)
    };
    // Support 0x hex integers too.
    if let Some(hex_body) = rest.strip_prefix("0x").or_else(|| rest.strip_prefix("0X")) {
        let val = u128::from_str_radix(hex_body, 16).ok()?;
        if val == 0 {
            return Some(CanonicalDecimal {
                neg: false,
                digits: "0".into(),
                exp: 0,
            });
        }
        let s = val.to_string();
        let trimmed_right = s.trim_end_matches('0');
        let tz = (s.len() - trimmed_right.len()) as i64;
        return Some(CanonicalDecimal {
            neg,
            digits: trimmed_right.to_owned(),
            exp: tz,
        });
    }

    let (mantissa, exp_part) = match rest.find(['e', 'E']) {
        Some(pos) => (&rest[..pos], Some(&rest[pos + 1..])),
        None => (rest, None),
    };
    let raw_exp: i64 = match exp_part {
        Some(e) => e.parse::<i64>().ok()?,
        None => 0,
    };
    let (int_part, frac_part) = match mantissa.find('.') {
        Some(pos) => (&mantissa[..pos], &mantissa[pos + 1..]),
        None => (mantissa, ""),
    };
    if (int_part.is_empty() && frac_part.is_empty())
        || !int_part.bytes().all(|b| b.is_ascii_digit())
        || !frac_part.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let combined = format!("{int_part}{frac_part}");
    let no_leading = combined.trim_start_matches('0');
    if no_leading.is_empty() {
        return Some(CanonicalDecimal {
            neg: false,
            digits: "0".into(),
            exp: 0,
        });
    }
    let trimmed_right = no_leading.trim_end_matches('0');
    let trailing_zeros = (no_leading.len() - trimmed_right.len()) as i64;
    let exp = raw_exp
        .checked_sub(frac_part.len() as i64)?
        .checked_add(trailing_zeros)?;
    Some(CanonicalDecimal {
        neg,
        digits: trimmed_right.to_owned(),
        exp,
    })
}

pub(crate) fn numeric_strings_equivalent(left: &str, right: &str) -> bool {
    let l = left.trim();
    let r = right.trim();
    if l == r {
        return true;
    }
    match (parse_canonical_decimal(l), parse_canonical_decimal(r)) {
        (Some(a), Some(b)) => a == b,
        _ => match (l.parse::<f64>(), r.parse::<f64>()) {
            (Ok(a), Ok(b)) if a.is_finite() && b.is_finite() => (a - b).abs() <= 1e-12,
            _ => false,
        },
    }
}

fn canonical_numeric_display(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Ok(v) = trimmed.parse::<f64>()
        && v.is_finite()
    {
        return format_f64(v);
    }
    trimmed.to_owned()
}

fn build_delta_summary(plan: &[FrameMatch<'_>]) -> (Vec<DbcMessageDelta>, DbcDeltaStats) {
    let mut stats = DbcDeltaStats::default();
    let mut deltas = Vec::new();

    for item in plan {
        match item {
            FrameMatch::Added(msg) => {
                stats.added_messages = stats.added_messages.saturating_add(1);
                let mut sig_deltas = Vec::new();
                for sig in msg
                    .signals
                    .iter()
                    .filter(|s| s.supported && s.direction == msg.direction)
                {
                    stats.added_signals = stats.added_signals.saturating_add(1);
                    sig_deltas.push(DbcSignalDelta {
                        kind: DbcDeltaChangeKind::Added,
                        name: sig.name.clone(),
                        previous_name: None,
                        direction: sig.direction,
                        start_bit: sig.start_bit,
                        bit_length: sig.bit_length,
                        fields: Vec::new(),
                    });
                }
                deltas.push(DbcMessageDelta {
                    kind: DbcDeltaChangeKind::Added,
                    name: msg.name.clone(),
                    previous_name: None,
                    can_id: msg.can_id,
                    extended: msg.extended,
                    fd: msg.fd,
                    dlc: msg.dlc,
                    direction: msg.direction,
                    fields: Vec::new(),
                    signals: sig_deltas,
                });
            }
            FrameMatch::Removed(frame) => {
                stats.removed_messages = stats.removed_messages.saturating_add(1);
                let dir = if frame.receive {
                    DbcDirection::Rx
                } else {
                    DbcDirection::Tx
                };
                let mut sig_deltas = Vec::new();
                for sig in &frame.signals {
                    stats.removed_signals = stats.removed_signals.saturating_add(1);
                    sig_deltas.push(DbcSignalDelta {
                        kind: DbcDeltaChangeKind::Removed,
                        name: sig.dbc_name.clone(),
                        previous_name: None,
                        direction: dir,
                        start_bit: sig.start_bit,
                        bit_length: sig.bit_length,
                        fields: Vec::new(),
                    });
                }
                deltas.push(DbcMessageDelta {
                    kind: DbcDeltaChangeKind::Removed,
                    name: frame.dbc_name.clone(),
                    previous_name: None,
                    can_id: frame.can_id,
                    extended: frame.extended,
                    fd: frame.fd,
                    dlc: frame.dlc,
                    direction: dir,
                    fields: Vec::new(),
                    signals: sig_deltas,
                });
            }
            FrameMatch::Matched {
                existing,
                incoming,
                renamed,
                fields,
                signals,
                ..
            } => {
                let mut sig_deltas = Vec::new();
                for sig in signals {
                    match sig {
                        SignalMatch::Added(s) => {
                            stats.added_signals = stats.added_signals.saturating_add(1);
                            sig_deltas.push(DbcSignalDelta {
                                kind: DbcDeltaChangeKind::Added,
                                name: s.name.clone(),
                                previous_name: None,
                                direction: s.direction,
                                start_bit: s.start_bit,
                                bit_length: s.bit_length,
                                fields: Vec::new(),
                            });
                        }
                        SignalMatch::Removed(s) => {
                            stats.removed_signals = stats.removed_signals.saturating_add(1);
                            sig_deltas.push(DbcSignalDelta {
                                kind: DbcDeltaChangeKind::Removed,
                                name: s.dbc_name.clone(),
                                previous_name: None,
                                direction: if s.receive {
                                    DbcDirection::Rx
                                } else {
                                    DbcDirection::Tx
                                },
                                start_bit: s.start_bit,
                                bit_length: s.bit_length,
                                fields: Vec::new(),
                            });
                        }
                        SignalMatch::Matched {
                            existing: ex_sig,
                            incoming: inc_sig,
                            renamed: sig_renamed,
                            fields: sig_fields,
                        } => {
                            if sig_fields.is_empty() {
                                stats.unchanged_signals = stats.unchanged_signals.saturating_add(1);
                            } else {
                                stats.modified_signals = stats.modified_signals.saturating_add(1);
                                sig_deltas.push(DbcSignalDelta {
                                    kind: DbcDeltaChangeKind::Modified,
                                    name: inc_sig.name.clone(),
                                    previous_name: sig_renamed.then(|| ex_sig.dbc_name.clone()),
                                    direction: inc_sig.direction,
                                    start_bit: inc_sig.start_bit,
                                    bit_length: inc_sig.bit_length,
                                    fields: sig_fields.clone(),
                                });
                            }
                        }
                    }
                }
                if fields.is_empty() && sig_deltas.is_empty() {
                    stats.unchanged_messages = stats.unchanged_messages.saturating_add(1);
                } else {
                    stats.modified_messages = stats.modified_messages.saturating_add(1);
                    deltas.push(DbcMessageDelta {
                        kind: DbcDeltaChangeKind::Modified,
                        name: incoming.name.clone(),
                        previous_name: renamed.then(|| existing.dbc_name.clone()),
                        can_id: incoming.can_id,
                        extended: incoming.extended,
                        fd: incoming.fd,
                        dlc: incoming.dlc,
                        direction: incoming.direction,
                        fields: fields.clone(),
                        signals: sig_deltas,
                    });
                }
            }
        }
    }

    (deltas, stats)
}

// ---------------------------------------------------------------------------
// Reference Impact Analysis (Blocks Silent Dangling References)
// ---------------------------------------------------------------------------

fn collect_frame_owned_paths(frame: &ExistingFrame) -> BTreeSet<String> {
    let mut owned = BTreeSet::new();
    owned.insert(frame.triggering_path.clone());
    owned.insert(frame.frame_path.clone());
    owned.insert(frame.pdu_path.clone());
    if let Some(p) = &frame.pdu_triggering_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &frame.frame_port_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &frame.pdu_port_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &frame.ecuc_pdu_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &frame.canif_pdu_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &frame.com_ipdu_path {
        owned.insert(p.clone());
    }
    for p in &frame.pdur_standard_paths {
        owned.insert(p.clone());
    }
    for sig in &frame.signals {
        owned.extend(collect_signal_owned_paths(sig));
    }
    owned
}

fn collect_signal_owned_paths(sig: &ExistingSignal) -> BTreeSet<String> {
    let mut owned = BTreeSet::new();
    owned.insert(sig.i_signal_path.clone());
    owned.insert(sig.mapping_path.clone());
    if let Some(p) = &sig.system_signal_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &sig.signal_trigger_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &sig.signal_port_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &sig.com_signal_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &sig.com_user_signal_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &sig.swc_port_path {
        owned.insert(p.clone());
    }
    if let Some(p) = &sig.var_access_path {
        owned.insert(p.clone());
    }
    owned
}

fn collect_reference_impacts(
    model: &WorkspaceCommModel,
    plan: &[FrameMatch<'_>],
) -> Vec<DbcReferenceImpact> {
    let mut impacts = Vec::new();
    let mut seen = BTreeSet::new();

    for item in plan {
        match item {
            FrameMatch::Removed(frame) => {
                let target_paths = collect_frame_owned_paths(frame);
                scan_external_references(
                    model,
                    &frame.dbc_name,
                    "removed",
                    &target_paths,
                    &target_paths,
                    None,
                    &mut seen,
                    &mut impacts,
                );
            }
            FrameMatch::Matched {
                existing,
                incoming,
                renamed,
                direction_flipped,
                signals,
                ..
            } => {
                if *renamed || *direction_flipped {
                    let target_paths = collect_frame_owned_paths(existing);
                    let action = if *direction_flipped {
                        "direction_changed"
                    } else {
                        "renamed"
                    };
                    let display = if *renamed {
                        format!("{} -> {}", existing.dbc_name, incoming.name)
                    } else {
                        existing.dbc_name.clone()
                    };
                    scan_external_references(
                        model,
                        &display,
                        action,
                        &target_paths,
                        &target_paths,
                        None,
                        &mut seen,
                        &mut impacts,
                    );
                }
                let frame_owned = collect_frame_owned_paths(existing);
                for sig in signals {
                    match sig {
                        SignalMatch::Removed(ex_sig) => {
                            let target_paths = collect_signal_owned_paths(ex_sig);
                            scan_external_references(
                                model,
                                &format!("{}.{}", existing.dbc_name, ex_sig.dbc_name),
                                "removed",
                                &target_paths,
                                &frame_owned,
                                Some(&existing.pdu_path),
                                &mut seen,
                                &mut impacts,
                            );
                        }
                        SignalMatch::Matched {
                            existing: ex_sig,
                            incoming: inc_sig,
                            renamed: sig_renamed,
                            ..
                        } if *sig_renamed => {
                            let target_paths = collect_signal_owned_paths(ex_sig);
                            scan_external_references(
                                model,
                                &format!(
                                    "{}.{} -> {}",
                                    existing.dbc_name, ex_sig.dbc_name, inc_sig.name
                                ),
                                "renamed",
                                &target_paths,
                                &frame_owned,
                                Some(&existing.pdu_path),
                                &mut seen,
                                &mut impacts,
                            );
                        }
                        _ => {}
                    }
                }
            }
            FrameMatch::Added(_) => {}
        }
    }

    impacts
}

fn is_path_within_set(path: &str, owned: &BTreeSet<String>) -> bool {
    if owned.contains(path) {
        return true;
    }
    owned.iter().any(|base| {
        path.len() > base.len()
            && path.starts_with(base.as_str())
            && path.as_bytes().get(base.len()) == Some(&b'/')
    })
}

#[allow(clippy::too_many_arguments)]
fn scan_external_references(
    model: &WorkspaceCommModel,
    target_name: &str,
    action: &str,
    target_paths: &BTreeSet<String>,
    allowed_owner_paths: &BTreeSet<String>,
    allowed_pdu_path: Option<&str>,
    seen: &mut BTreeSet<(String, String)>,
    out: &mut Vec<DbcReferenceImpact>,
) {
    for occurrence in &model.references {
        if !target_paths.contains(&occurrence.target_path) {
            continue;
        }
        // Ignore internal references owned by (or nested under) the frame/signal's own DBC lifecycle.
        if is_path_within_set(&occurrence.owner_path, allowed_owner_paths) {
            continue;
        }
        if allowed_pdu_path.is_some_and(|pdu| {
            occurrence.owner_path == pdu
                || (occurrence.owner_path.len() > pdu.len()
                    && occurrence.owner_path.starts_with(pdu)
                    && occurrence.owner_path.as_bytes().get(pdu.len()) == Some(&b'/'))
        }) {
            continue;
        }
        // Ignore the standard 1:1 SENDER-RECEIVER-TO-SIGNAL-MAPPING for EchoApplicationInstance
        // when it maps one of the target's own system signals to EchoApplication/{short_name}.
        if occurrence.owner_tag == "SENDER-RECEIVER-TO-SIGNAL-MAPPING"
            && is_default_echo_sr_mapping(model, occurrence, target_paths)
        {
            continue;
        }
        // Deduplicate by (referencing_path, target_path).
        if !seen.insert((
            occurrence.owner_path.clone(),
            occurrence.target_path.clone(),
        )) {
            continue;
        }

        let category = classify_reference(occurrence);
        let reason = match (category, action) {
            (DbcReferenceCategory::Diagnostic, "renamed") => crate::product_message!(
                "backend.dbc.delta.ref_diagnostic_rename",
                "target" => target_name,
                "referrer" => &occurrence.owner_path
            ),
            (DbcReferenceCategory::Diagnostic, _) => crate::product_message!(
                "backend.dbc.delta.ref_diagnostic_remove",
                "target" => target_name,
                "referrer" => &occurrence.owner_path
            ),
            (DbcReferenceCategory::GatewayRoute, "renamed") => crate::product_message!(
                "backend.dbc.delta.ref_gateway_rename",
                "target" => target_name,
                "referrer" => &occurrence.owner_path
            ),
            (DbcReferenceCategory::GatewayRoute, _) => crate::product_message!(
                "backend.dbc.delta.ref_gateway_remove",
                "target" => target_name,
                "referrer" => &occurrence.owner_path
            ),
            (DbcReferenceCategory::SwcRte, "renamed") => crate::product_message!(
                "backend.dbc.delta.ref_swc_rename",
                "target" => target_name,
                "referrer" => &occurrence.owner_path
            ),
            (DbcReferenceCategory::SwcRte, _) => crate::product_message!(
                "backend.dbc.delta.ref_swc_remove",
                "target" => target_name,
                "referrer" => &occurrence.owner_path
            ),
            (DbcReferenceCategory::Scheduling, _) => crate::product_message!(
                "backend.dbc.delta.ref_scheduling",
                "target" => target_name,
                "referrer" => &occurrence.owner_path
            ),
            (DbcReferenceCategory::OtherReference, _) => crate::product_message!(
                "backend.dbc.delta.ref_other",
                "target" => target_name,
                "referrer" => &occurrence.owner_path
            ),
        };

        out.push(DbcReferenceImpact {
            category,
            target_name: target_name.to_owned(),
            target_path: occurrence.target_path.clone(),
            referencing_path: occurrence.owner_path.clone(),
            referencing_file: occurrence.file_name.clone(),
            blocking: true,
            reason,
        });
    }
}

fn is_default_echo_sr_mapping(
    model: &WorkspaceCommModel,
    occurrence: &ReferenceOccurrence,
    target_paths: &BTreeSet<String>,
) -> bool {
    // Only treat the exact XML mapping node at `occurrence.owner_range` as DBC-managed if it maps
    // EchoApplicationInstance -> EchoApplication/{short_name} for one of our target paths.
    let Some(echo_swc) = model.echo_swc_path.as_deref() else {
        return false;
    };
    let echo_prefix = format!("{echo_swc}/");
    let Some((_, xml)) = model.files.get(occurrence.file_idx) else {
        return false;
    };
    let Ok(doc) = Document::parse(xml) else {
        return false;
    };
    let Some(mapping) = find_node_by_range(&doc, occurrence.owner_range.clone()) else {
        return false;
    };
    let port = mapping
        .descendants()
        .find(|n| n.has_tag_name("CONTEXT-PORT-REF"))
        .and_then(|n| n.text())
        .map(str::trim);
    let comp = mapping
        .descendants()
        .find(|n| n.has_tag_name("CONTEXT-COMPONENT-REF"))
        .and_then(|n| n.text())
        .map(str::trim);
    comp == Some(model.echo_instance_ref.as_str())
        && port.is_some_and(|p| p.starts_with(&echo_prefix) && target_paths.contains(p))
}

fn classify_reference(occ: &ReferenceOccurrence) -> DbcReferenceCategory {
    let path = occ.owner_path.as_str();
    let def = occ.owner_def_ref.as_deref().unwrap_or("");
    if path.contains("/Dcm")
        || path.contains("/Dem")
        || path.contains("/CanTp")
        || path.contains("/FiM")
        || def.contains("/Dcm/")
        || def.contains("/Dem/")
        || def.contains("/CanTp/")
        || def.contains("/FiM/")
    {
        DbcReferenceCategory::Diagnostic
    } else if path.contains("/PduR") || def.contains("/PduR/") {
        DbcReferenceCategory::GatewayRoute
    } else if path.contains("/Os") || def.contains("/Os/") || def.contains("/RteEventToTaskMapping")
    {
        DbcReferenceCategory::Scheduling
    } else if path.contains("/Application")
        || path.contains("/Rte")
        || def.contains("/Rte/")
        || matches!(
            occ.owner_tag.as_str(),
            "SENDER-RECEIVER-TO-SIGNAL-MAPPING"
                | "ASSEMBLY-SW-CONNECTOR"
                | "DELEGATION-SW-CONNECTOR"
                | "VARIABLE-ACCESS"
                | "DATA-RECEIVED-EVENT"
                | "DATA-RECEIVE-ERROR-EVENT"
                | "RUNNABLE-ENTITY"
                | "APPLICATION-SW-COMPONENT-TYPE"
        )
    {
        DbcReferenceCategory::SwcRte
    } else {
        DbcReferenceCategory::OtherReference
    }
}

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

fn build_surgical_replacements(
    model: &WorkspaceCommModel,
    target_cluster: &ExistingCluster,
    incoming_channel: &ParsedChannel,
    plan: &[FrameMatch<'_>],
) -> Result<BTreeMap<usize, String>, LocalizedText> {
    let mut patches_by_file: BTreeMap<usize, FilePatchSet> = BTreeMap::new();
    let mut docs = Vec::with_capacity(model.files.len());
    for (_, xml) in &model.files {
        docs.push(Document::parse(xml).map_err(|e| e.to_string())?);
    }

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
    let cluster_channel_path = format!("{}/Channel", target_cluster.path);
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
        let doc = &docs[loc.file_idx];
        let parent = find_node_by_range(doc, loc.range.clone())?;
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

    let remove_by_path = |path: &str, patches: &mut BTreeMap<usize, FilePatchSet>| {
        if let Some(loc) = model.nodes_by_path.get(path) {
            let xml = &model.files[loc.file_idx].1;
            patches
                .entry(loc.file_idx)
                .or_default()
                .remove_element(xml, loc.range.clone());
        }
    };

    // Track final frames on this channel to update CanHardwareObject CanIdType if needed.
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
                        &docs,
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
                                &docs,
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
                                &docs,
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
            &docs,
            periodic_loc,
            &added_rx_accesses,
            &added_tx_accesses,
            &removed_var_access_paths,
            &mut patches_by_file,
        );
    }

    // Ensure any newly required scalar types / interfaces exist in types.arxml.
    if !needed_scalar_types.is_empty() {
        ensure_scalar_types_in_types_file(model, &docs, &needed_scalar_types, &mut patches_by_file);
    }

    // Compact any remaining CanIf Rx/Tx handle gaps (e.g. after net deletions) so handles stay 0..N-1.
    compact_canif_handle_gaps(
        model,
        &docs,
        &model.canif_rx_containers,
        &removed_canif_paths,
        &mut used_canif_rx,
        "/CanIfRxPduId",
        &mut patches_by_file,
    );
    compact_canif_handle_gaps(
        model,
        &docs,
        &model.canif_tx_containers,
        &removed_canif_paths,
        &mut used_canif_tx,
        "/CanIfTxPduId",
        &mut patches_by_file,
    );

    // Channel-level baudrate, FD config, and CanHardwareObject CanIdType updates.
    patch_channel_level_updates(
        model,
        &docs,
        target_cluster,
        incoming_channel,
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
    Ok(replacements)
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
    docs: &[Document<'_>],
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
            && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
            && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
    docs: &[Document<'_>],
    existing: &ExistingFrame,
    incoming: &ParsedMessage,
    fields: &[DbcFieldDiff],
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let has_field = |name: &str| fields.iter().any(|f| f.field == name);

    // 1. CAN-FRAME-TRIGGERING: CAN ID / addressing mode / FD flag.
    if (has_field("canId") || has_field("fd"))
        && let Some(loc) = model.nodes_by_path.get(&existing.triggering_path)
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
    docs: &[Document<'_>],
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
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
    {
        let timeout_s = format_seconds(incoming.timeout_ms);
        replace_direct_child_text(node, "TIMEOUT", &timeout_s, loc.file_idx, patches);
    }

    // 4. ComSignal: ComBitPosition, ComBitSize, ComSignalType, ComSignalEndianness, ComSignalInitValue, ComTimeout.
    if let Some(p) = existing.com_signal_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(p)
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
            && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
            && let Some(n) = node
                .descendants()
                .find(|n| n.has_tag_name("TARGET-DATA-PROTOTYPE-REF"))
        {
            replace_leaf_text(n, &elem_path, loc.file_idx, patches);
        }
        if let Some(sr_loc) = &existing.sr_mapping_loc
            && let Some(node) = find_node_by_range(&docs[sr_loc.file_idx], sr_loc.range.clone())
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
    docs: &[Document<'_>],
    periodic_loc: &NodeLoc,
    added_rx: &[String],
    added_tx: &[String],
    removed_paths: &BTreeSet<String>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let xml = &model.files[periodic_loc.file_idx].1;
    let Some(periodic) =
        find_node_by_range(&docs[periodic_loc.file_idx], periodic_loc.range.clone())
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
    docs: &[Document<'_>],
    needed: &BTreeSet<&'static str>,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    let Some(types_pkg_loc) = model.types_package_loc.as_ref() else {
        return;
    };
    let types_xml = &model.files[types_pkg_loc.file_idx].1;
    let Some(types_pkg) =
        find_node_by_range(&docs[types_pkg_loc.file_idx], types_pkg_loc.range.clone())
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
        let node = find_node_by_range(&docs[loc.file_idx], loc.range.clone())?;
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

#[allow(clippy::too_many_arguments)]
fn patch_channel_level_updates(
    model: &WorkspaceCommModel,
    docs: &[Document<'_>],
    target_cluster: &ExistingCluster,
    incoming_channel: &ParsedChannel,
    final_rx_std: bool,
    final_rx_ext: bool,
    final_tx_std: bool,
    final_tx_ext: bool,
    patches: &mut BTreeMap<usize, FilePatchSet>,
) {
    // 1. CAN-CLUSTER BAUDRATE if changed.
    if target_cluster.nominal_bitrate != incoming_channel.nominal_bitrate
        && let Some(loc) = model.nodes_by_path.get(&target_cluster.path)
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
        && let Some(baud) = node.descendants().find(|n| n.has_tag_name("BAUDRATE"))
    {
        replace_leaf_text(
            baud,
            &incoming_channel.nominal_bitrate.to_string(),
            loc.file_idx,
            patches,
        );
    }

    // 2. CanController baudrate & FD sub-container.
    if let Some(ctrl_path) = target_cluster.can_controller_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(ctrl_path)
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
    {
        if target_cluster.nominal_bitrate != incoming_channel.nominal_bitrate {
            let baud_kbps = (incoming_channel.nominal_bitrate / 1000).max(10);
            for param in node
                .descendants()
                .filter(|n| n.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE"))
            {
                if child_text(param, "DEFINITION-REF")
                    .is_some_and(|d| d.ends_with("/CanControllerBaudRate"))
                    && let Some(val) = param.children().find(|c| c.has_tag_name("VALUE"))
                {
                    replace_leaf_text(val, &baud_kbps.to_string(), loc.file_idx, patches);
                }
            }
        }

        if incoming_channel.fd_enabled
            && !node.descendants().any(|n| {
                n.has_tag_name("ECUC-CONTAINER-VALUE")
                    && child_text(n, "DEFINITION-REF")
                        .is_some_and(|d| d.ends_with("/CanControllerFdBaudrateConfig"))
            })
            && let Some(baud_cfg) = node.descendants().find(|n| {
                n.has_tag_name("ECUC-CONTAINER-VALUE")
                    && child_text(*n, "DEFINITION-REF")
                        .is_some_and(|d| d.ends_with("/CanControllerBaudrateConfig"))
            })
        {
            let xml = &model.files[loc.file_idx].1;
            if let Some(pos) = closing_tag_insert_pos(xml, baud_cfg.range(), "ECUC-CONTAINER-VALUE")
            {
                let fd_kbps = (incoming_channel.data_bitrate.unwrap_or(2_000_000) / 1000).max(100);
                let fd_block = format!(
                    r#"                      <SUB-CONTAINERS>
                        <ECUC-CONTAINER-VALUE>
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
                      </SUB-CONTAINERS>
"#
                );
                patches
                    .entry(loc.file_idx)
                    .or_default()
                    .insert_at(pos, fd_block);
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
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
    {
        let desired = hoh_id_type(final_rx_std, final_rx_ext);
        let current = ecuc_param_text(node, "/CanIdType");
        if current != Some(desired) {
            replace_ecuc_param_value(node, "/CanIdType", desired, loc.file_idx, patches);
        }
    }
    if let Some(tx_hoh) = target_cluster.tx_hoh_path.as_deref()
        && let Some(loc) = model.nodes_by_path.get(tx_hoh)
        && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
    {
        let desired = hoh_id_type(final_tx_std, final_tx_ext);
        let current = ecuc_param_text(node, "/CanIdType");
        if current != Some(desired) {
            replace_ecuc_param_value(node, "/CanIdType", desired, loc.file_idx, patches);
        }
        if incoming_channel.fd_enabled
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

fn compact_canif_handle_gaps(
    model: &WorkspaceCommModel,
    docs: &[Document<'_>],
    existing_containers: &[(String, u16)],
    removed_paths: &BTreeSet<String>,
    used_handles: &mut BTreeSet<u16>,
    param_suffix: &str,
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
    // Reassign only surviving containers whose current handle >= total_u16 into the free slots.
    let mut high_containers: Vec<(&str, u16)> = existing_containers
        .iter()
        .filter(|(p, id)| !removed_paths.contains(p) && *id >= total_u16)
        .map(|(p, id)| (p.as_str(), *id))
        .collect();
    high_containers.sort_by_key(|(_, id)| *id);
    for ((path, old_id), new_id) in high_containers.into_iter().zip(free_slots.drain(..)) {
        if let Some(loc) = model.nodes_by_path.get(path)
            && let Some(node) = find_node_by_range(&docs[loc.file_idx], loc.range.clone())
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
    let tag = leaf.tag_name().name();
    let replacement = format!("<{tag}>{}</{tag}>", xml_escape(new_text));
    patches
        .entry(file_idx)
        .or_default()
        .replace_range(leaf.range(), replacement);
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

fn ecuc_param_text<'a>(container: Node<'a, 'a>, def_suffix: &str) -> Option<&'a str> {
    direct_ecuc_params(container).into_iter().find_map(|param| {
        if child_text(param, "DEFINITION-REF").is_some_and(|d| d.ends_with(def_suffix)) {
            child_text(param, "VALUE")
        } else {
            None
        }
    })
}

fn find_node_by_range<'a>(doc: &'a Document<'a>, range: Range<usize>) -> Option<Node<'a, 'a>> {
    doc.descendants()
        .find(|n| n.is_element() && n.range() == range)
}

// ---------------------------------------------------------------------------
// Workspace ARXML Communication Model Indexer
// ---------------------------------------------------------------------------

struct RawSignalInfo {
    short_name: String,
    bit_length: u16,
    initial_value: i64,
    base_type_ref: Option<String>,
    system_signal_ref: Option<String>,
    meta: BTreeMap<String, String>,
}

struct RawSignalMapping {
    mapping_path: String,
    i_signal_ref: String,
    start_position: u16,
    big_endian: bool,
}

struct RawPduInfo {
    length: u8,
    mappings: Vec<RawSignalMapping>,
}

struct RawFrameInfo {
    short_name: String,
    frame_length: u8,
    pdu_ref: Option<String>,
    pdu_dest: Option<String>,
    meta: BTreeMap<String, String>,
}

#[derive(Default)]
struct RawComSignal {
    path: String,
    mapping_ref: Option<String>,
    bit_position: Option<u16>,
    bit_size: Option<u16>,
    big_endian: Option<bool>,
    signed: Option<bool>,
    init_value: Option<i64>,
    timeout_ms: Option<u32>,
}

struct RawComIPdu {
    path: String,
    direction_send: Option<bool>,
}

struct RawCanIfPdu {
    path: String,
    receive: bool,
    can_id: Option<u32>,
    hrh_ref: Option<String>,
    tx_buffer_ref: Option<String>,
}

struct RawTriggering {
    path: String,
    frame_ref: String,
    pdu_trigger_ref: Option<String>,
    frame_port_ref: Option<String>,
    can_id: u32,
    extended: bool,
    fd: bool,
}

struct RawCluster {
    short_name: String,
    path: String,
    connector_path: Option<String>,
    nominal_bitrate: u32,
    meta: BTreeMap<String, String>,
    triggerings: Vec<RawTriggering>,
    signal_triggers_by_isig: BTreeMap<String, (String, Option<String>)>,
    pdu_triggers_port_by_path: BTreeMap<String, Option<String>>,
}

struct RawSrMapping {
    loc: NodeLoc,
    system_signal_ref: String,
    component_ref: Option<String>,
    composition_ref: Option<String>,
    port_ref: Option<String>,
}

fn inspect_workspace_comm(workspace: &Workspace) -> Result<WorkspaceCommModel, LocalizedText> {
    let files = workspace.source_files_with_paths();
    let mut parsed_docs = Vec::with_capacity(files.len());
    for (path, xml) in &files {
        let doc = Document::parse(xml).map_err(|err| {
            crate::product_message!(
                "backend.dbc.export_xml_parse_failed",
                "file" => path,
                "detail" => err.to_string()
            )
        })?;
        parsed_docs.push(doc);
    }

    let mut ecu_name = String::new();
    let mut ecu_node_override: Option<String> = None;
    let mut tx_period_ms: Option<u32> = None;
    let mut frame_port_dirs: BTreeMap<String, String> = BTreeMap::new();
    let mut signal_port_timeouts: BTreeMap<String, u32> = BTreeMap::new();
    let mut base_type_signed: BTreeMap<String, bool> = BTreeMap::new();
    let mut signals: BTreeMap<String, RawSignalInfo> = BTreeMap::new();
    let mut pdus: BTreeMap<String, RawPduInfo> = BTreeMap::new();
    let mut frames: BTreeMap<String, RawFrameInfo> = BTreeMap::new();
    let mut clusters: Vec<RawCluster> = Vec::new();
    let mut ecuc_pdu_by_trigger: BTreeMap<String, String> = BTreeMap::new();
    let mut com_signals_by_mapping: BTreeMap<String, RawComSignal> = BTreeMap::new();
    let mut com_ipdus_by_ecuc_pdu: BTreeMap<String, RawComIPdu> = BTreeMap::new();
    let mut canif_pdus_by_ecuc_pdu: BTreeMap<String, RawCanIfPdu> = BTreeMap::new();
    let mut com_user_by_mapping: BTreeMap<String, String> = BTreeMap::new();
    let mut pdur_src_by_path: BTreeMap<String, (Option<String>, Option<bool>)> = BTreeMap::new();
    let mut pdur_dest_by_path: BTreeMap<String, Option<String>> = BTreeMap::new();
    let mut pdur_raw_routes: Vec<(String, Option<String>, Vec<String>)> = Vec::new();
    let mut can_controllers: Vec<(u32, String, Option<u32>, bool)> = Vec::new();
    let mut can_hohs: Vec<(String, String, Option<String>)> = Vec::new();
    let mut sr_mappings: Vec<RawSrMapping> = Vec::new();
    let mut var_access_by_port: BTreeMap<String, String> = BTreeMap::new();
    let mut all_short_names = BTreeSet::new();
    let mut ecuc_modules = BTreeSet::new();
    let mut canif_rx_containers: Vec<(String, u16)> = Vec::new();
    let mut canif_tx_containers: Vec<(String, u16)> = Vec::new();
    let mut used_pdur_handles = BTreeSet::new();
    let mut used_cbk_handles = BTreeSet::new();
    let mut references = Vec::new();
    let mut nodes_by_path = BTreeMap::new();
    let mut echo_swc_path: Option<String> = None;
    let mut echo_periodic_path: Option<String> = None;
    let mut extract_package_loc: Option<NodeLoc> = None;
    let mut data_mappings_loc: Option<NodeLoc> = None;
    let mut ecuc_pdus_loc: Option<NodeLoc> = None;
    let mut com_config_loc: Option<NodeLoc> = None;
    let mut canif_config_loc: Option<NodeLoc> = None;
    let mut pdur_routes_loc: Option<NodeLoc> = None;
    let mut rte_com_user_loc: Option<NodeLoc> = None;
    let mut types_package_loc: Option<NodeLoc> = None;
    let mut type_mapping_set_loc: Option<NodeLoc> = None;
    let mut existing_types = BTreeSet::new();

    for (file_idx, doc) in parsed_docs.iter().enumerate() {
        let file_name = Path::new(&files[file_idx].0)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| files[file_idx].0.clone());
        let mut stack: Vec<(String, Range<usize>, String, Option<String>)> = Vec::new();
        walk_arxml(
            doc.root_element(),
            file_idx,
            &file_name,
            "",
            &mut stack,
            &mut ecu_name,
            &mut ecu_node_override,
            &mut tx_period_ms,
            &mut frame_port_dirs,
            &mut signal_port_timeouts,
            &mut base_type_signed,
            &mut signals,
            &mut pdus,
            &mut frames,
            &mut clusters,
            &mut ecuc_pdu_by_trigger,
            &mut com_signals_by_mapping,
            &mut com_ipdus_by_ecuc_pdu,
            &mut canif_pdus_by_ecuc_pdu,
            &mut com_user_by_mapping,
            &mut pdur_src_by_path,
            &mut pdur_dest_by_path,
            &mut pdur_raw_routes,
            &mut can_controllers,
            &mut can_hohs,
            &mut sr_mappings,
            &mut var_access_by_port,
            &mut all_short_names,
            &mut ecuc_modules,
            &mut canif_rx_containers,
            &mut canif_tx_containers,
            &mut used_pdur_handles,
            &mut used_cbk_handles,
            &mut references,
            &mut nodes_by_path,
            &mut echo_swc_path,
            &mut echo_periodic_path,
            &mut extract_package_loc,
            &mut data_mappings_loc,
            &mut ecuc_pdus_loc,
            &mut com_config_loc,
            &mut canif_config_loc,
            &mut pdur_routes_loc,
            &mut rte_com_user_loc,
            &mut types_package_loc,
            &mut type_mapping_set_loc,
            &mut existing_types,
        );
    }

    // Resolve PduR routes to distinguish standard 1:1 Com<->CanIf routes from gateway routes.
    let mut pdur_routes_by_pdu: BTreeMap<String, Vec<PduRRouteInfo>> = BTreeMap::new();
    for (route_path, src_ref_opt, dest_refs) in pdur_raw_routes {
        let Some(src_path) = src_ref_opt else {
            continue;
        };
        let (src_pdu, src_up_tx_conf) = pdur_src_by_path
            .get(&src_path)
            .cloned()
            .unwrap_or((None, None));
        let dest_pdus: Vec<String> = dest_refs
            .iter()
            .filter_map(|dp| pdur_dest_by_path.get(dp).cloned().flatten())
            .collect();
        let info = PduRRouteInfo {
            route_path,
            src_container_path: src_path,
            dest_container_paths: dest_refs,
            src_pdu_ref: src_pdu.clone(),
            dest_pdu_refs: dest_pdus,
            src_up_tx_conf,
        };
        if let Some(pdu) = src_pdu {
            pdur_routes_by_pdu.entry(pdu).or_default().push(info);
        }
    }

    // Determine default EchoApplication instance & composition refs from existing SR mappings.
    let echo_instance_ref = sr_mappings
        .iter()
        .find_map(|m| {
            m.component_ref
                .as_ref()
                .filter(|c| c.contains("EchoApplication"))
                .cloned()
        })
        .unwrap_or_else(|| "/Application/ReferenceComposition/EchoApplicationInstance".to_owned());
    let root_composition_ref = sr_mappings
        .iter()
        .find_map(|m| m.composition_ref.clone())
        .unwrap_or_else(|| "/Extract/ReferenceExtract/RootComposition".to_owned());

    let echo_prefix = echo_swc_path
        .as_deref()
        .map(|p| format!("{p}/"))
        .unwrap_or_else(|| "/Application/EchoApplication/".to_owned());

    can_controllers.sort_by_key(|(id, _, _, _)| *id);

    let mut existing_clusters = Vec::with_capacity(clusters.len());
    for (cluster_idx, raw_cluster) in clusters.into_iter().enumerate() {
        let channel_name = raw_cluster
            .meta
            .get("channelName")
            .filter(|v| !v.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| raw_cluster.short_name.clone());

        let mut existing_frames = Vec::new();
        let mut diagnostic_frames = Vec::new();
        let mut hrh_ref: Option<String> = None;
        let mut tx_buffer_ref: Option<String> = None;
        let mut any_fd = false;

        for trig in raw_cluster.triggerings {
            let Some(raw_frame) = frames.get(&trig.frame_ref) else {
                continue;
            };
            if raw_frame.pdu_dest.as_deref() == Some("N-PDU") {
                diagnostic_frames.push((raw_frame.short_name.clone(), trig.can_id, trig.extended));
                continue;
            }
            let Some(pdu_ref) = &raw_frame.pdu_ref else {
                continue;
            };
            let Some(raw_pdu) = pdus.get(pdu_ref) else {
                continue;
            };

            let ecuc_pdu_path = ecuc_pdu_by_trigger.get(&trig.path).cloned();
            let canif_pdu = ecuc_pdu_path
                .as_deref()
                .and_then(|ep| canif_pdus_by_ecuc_pdu.get(ep));
            let com_ipdu = ecuc_pdu_path
                .as_deref()
                .and_then(|ep| com_ipdus_by_ecuc_pdu.get(ep));

            if hrh_ref.is_none()
                && let Some(h) = canif_pdu.and_then(|c| c.hrh_ref.clone())
            {
                hrh_ref = Some(h);
            }
            if tx_buffer_ref.is_none()
                && let Some(b) = canif_pdu.and_then(|c| c.tx_buffer_ref.clone())
            {
                tx_buffer_ref = Some(b);
            }

            let mut receive = trig
                .frame_port_ref
                .as_deref()
                .and_then(|p| frame_port_dirs.get(p))
                .is_some_and(|dir| dir == "IN");
            if let Some(send) = com_ipdu.and_then(|c| c.direction_send) {
                receive = !send;
            } else if let Some(canif) = canif_pdu {
                receive = canif.receive;
            }

            // Standard 1:1 non-gateway PduR paths owned by this frame.
            let mut pdur_standard_paths = Vec::new();
            if let Some(ep) = ecuc_pdu_path.as_deref()
                && let Some(routes) = pdur_routes_by_pdu.get(ep)
            {
                for route in routes {
                    // Only 1:1 local Com<->CanIf path (src_pdu == dest_pdu == ep, UpTxConf == true).
                    // Gateway routes (src != dest, fan-out, or UpTxConf == false) are NOT owned here,
                    // so the reference impact scanner flags them as blocking GatewayRoute impacts!
                    if route.dest_pdu_refs.len() == 1
                        && route.dest_pdu_refs[0] == ep
                        && route.src_pdu_ref.as_deref() == Some(ep)
                        && route.src_up_tx_conf == Some(true)
                    {
                        pdur_standard_paths.push(route.route_path.clone());
                        pdur_standard_paths.push(route.src_container_path.clone());
                        pdur_standard_paths.extend(route.dest_container_paths.iter().cloned());
                    }
                }
            }

            let can_id = canif_pdu.and_then(|c| c.can_id).unwrap_or(trig.can_id);
            let dlc = if raw_frame.frame_length > 0 {
                raw_frame.frame_length
            } else {
                raw_pdu.length
            };
            let fd = trig.fd || dlc > 8;
            if fd {
                any_fd = true;
            }

            let frame_base_short = raw_frame
                .short_name
                .strip_suffix("Frame")
                .unwrap_or(&raw_frame.short_name)
                .to_owned();
            let dbc_msg_name = raw_frame
                .meta
                .get("messageName")
                .filter(|s| !s.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| frame_base_short.clone());
            let transmitter = raw_frame
                .meta
                .get("transmitter")
                .filter(|s| !s.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| {
                    if !receive {
                        ecu_node_override
                            .clone()
                            .unwrap_or_else(|| ecu_name.clone())
                    } else {
                        VECTOR_XXX.to_owned()
                    }
                });
            let cycle_time_ms = raw_frame
                .meta
                .get("cycleTimeMs")
                .and_then(|s| s.trim().parse::<u32>().ok())
                .filter(|ms| *ms > 0);

            let mut existing_sigs = Vec::new();
            for mapping in &raw_pdu.mappings {
                let Some(raw_sig) = signals.get(&mapping.i_signal_ref) else {
                    continue;
                };
                let com_sig = com_signals_by_mapping.get(&mapping.mapping_path);
                let start_bit = com_sig
                    .and_then(|c| c.bit_position)
                    .unwrap_or(mapping.start_position);
                let bit_length = com_sig
                    .and_then(|c| c.bit_size)
                    .unwrap_or(raw_sig.bit_length);
                let big_endian = com_sig
                    .and_then(|c| c.big_endian)
                    .unwrap_or(mapping.big_endian);
                let signed = com_sig
                    .and_then(|c| c.signed)
                    .or_else(|| {
                        raw_sig
                            .base_type_ref
                            .as_ref()
                            .and_then(|r| base_type_signed.get(r).copied())
                    })
                    .unwrap_or(false);
                let initial_value = com_sig
                    .and_then(|c| c.init_value)
                    .unwrap_or(raw_sig.initial_value);
                let (sig_trig_path, sig_port_path) = raw_cluster
                    .signal_triggers_by_isig
                    .get(&mapping.i_signal_ref)
                    .cloned()
                    .map(|(t, p)| (Some(t), p))
                    .unwrap_or((None, None));
                let timeout_ms = com_sig
                    .and_then(|c| c.timeout_ms)
                    .or_else(|| {
                        sig_port_path
                            .as_deref()
                            .and_then(|p| signal_port_timeouts.get(p).copied())
                    })
                    .unwrap_or(0);

                let sig_base_short = raw_sig
                    .short_name
                    .strip_suffix("Signal")
                    .unwrap_or(&raw_sig.short_name)
                    .to_owned();
                let dbc_sig_name = raw_sig
                    .meta
                    .get("signalName")
                    .filter(|s| !s.trim().is_empty())
                    .cloned()
                    .unwrap_or_else(|| sig_base_short.clone());

                let sr_match = raw_sig.system_signal_ref.as_deref().and_then(|ss| {
                    sr_mappings.iter().find(|m| {
                        m.system_signal_ref == ss
                            && m.component_ref.as_deref() == Some(echo_instance_ref.as_str())
                            && m.port_ref
                                .as_deref()
                                .is_some_and(|p| p.starts_with(&echo_prefix))
                    })
                });
                let swc_port_path = sr_match.and_then(|m| m.port_ref.clone());
                let var_access_path = swc_port_path
                    .as_deref()
                    .and_then(|p| var_access_by_port.get(p).cloned());

                let receivers: Vec<String> = raw_sig
                    .meta
                    .get("receivers")
                    .map(|raw| {
                        raw.split(',')
                            .map(str::trim)
                            .filter(|s| !s.is_empty() && *s != VECTOR_XXX)
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default();

                existing_sigs.push(ExistingSignal {
                    dbc_name: dbc_sig_name,
                    source_id: raw_sig.meta.get("sourceId").cloned(),
                    receive,
                    start_bit,
                    bit_length,
                    big_endian,
                    signed,
                    initial_value,
                    factor: raw_sig
                        .meta
                        .get("factor")
                        .cloned()
                        .unwrap_or_else(|| "1".into()),
                    offset: raw_sig
                        .meta
                        .get("offset")
                        .cloned()
                        .unwrap_or_else(|| "0".into()),
                    min: raw_sig
                        .meta
                        .get("min")
                        .cloned()
                        .unwrap_or_else(|| "0".into()),
                    max: raw_sig
                        .meta
                        .get("max")
                        .cloned()
                        .unwrap_or_else(|| "0".into()),
                    unit: raw_sig.meta.get("unit").cloned().unwrap_or_default(),
                    receivers,
                    timeout_ms,
                    i_signal_path: mapping.i_signal_ref.clone(),
                    system_signal_path: raw_sig.system_signal_ref.clone(),
                    mapping_path: mapping.mapping_path.clone(),
                    signal_trigger_path: sig_trig_path,
                    signal_port_path: sig_port_path,
                    com_signal_path: com_sig.map(|c| c.path.clone()),
                    com_user_signal_path: com_user_by_mapping.get(&mapping.mapping_path).cloned(),
                    swc_port_path,
                    sr_mapping_loc: sr_match.map(|m| m.loc.clone()),
                    var_access_path,
                });
            }

            let pdu_port_path = trig
                .pdu_trigger_ref
                .as_deref()
                .and_then(|pt| raw_cluster.pdu_triggers_port_by_path.get(pt).cloned())
                .flatten();

            existing_frames.push(ExistingFrame {
                short_name: frame_base_short,
                dbc_name: dbc_msg_name,
                source_id: raw_frame.meta.get("sourceId").cloned(),
                can_id,
                extended: trig.extended,
                fd,
                dlc,
                receive,
                transmitter,
                cycle_time_ms,
                triggering_path: trig.path,
                pdu_triggering_path: trig.pdu_trigger_ref,
                frame_port_path: trig.frame_port_ref,
                pdu_port_path,
                frame_path: trig.frame_ref,
                pdu_path: pdu_ref.clone(),
                ecuc_pdu_path,
                canif_pdu_path: canif_pdu.map(|c| c.path.clone()),
                com_ipdu_path: com_ipdu.map(|c| c.path.clone()),
                pdur_standard_paths,
                signals: existing_sigs,
            });
        }

        let ctrl_entry = can_controllers.get(cluster_idx);
        let can_controller_path = ctrl_entry.map(|(_, p, _, _)| p.clone());
        let ctrl_fd = ctrl_entry.is_some_and(|(_, _, _, fd)| *fd);
        let rx_hoh_path = can_controller_path.as_deref().and_then(|cp| {
            can_hohs.iter().find_map(|(path, kind, ctrl_ref)| {
                (kind == "RECEIVE" && ctrl_ref.as_deref() == Some(cp)).then(|| path.clone())
            })
        });
        let tx_hoh_path = can_controller_path.as_deref().and_then(|cp| {
            can_hohs.iter().find_map(|(path, kind, ctrl_ref)| {
                (kind == "TRANSMIT" && ctrl_ref.as_deref() == Some(cp)).then(|| path.clone())
            })
        });

        existing_clusters.push(ExistingCluster {
            index: cluster_idx,
            short_name: raw_cluster.short_name,
            channel_name,
            path: raw_cluster.path,
            connector_path: raw_cluster.connector_path,
            nominal_bitrate: raw_cluster.nominal_bitrate,
            fd_enabled: any_fd || ctrl_fd,
            frames: existing_frames,
            diagnostic_frames,
            hrh_ref,
            tx_buffer_ref,
            can_controller_path,
            rx_hoh_path,
            tx_hoh_path,
        });
    }

    if ecu_name.is_empty() {
        ecu_name = "Ecu".to_owned();
    }
    let default_ecu_node = ecu_node_override.unwrap_or_else(|| ecu_name.clone());

    Ok(WorkspaceCommModel {
        files,
        ecu_name,
        default_ecu_node,
        tx_period_ms: tx_period_ms.unwrap_or(DEFAULT_ECU_TX_PERIOD_MS),
        clusters: existing_clusters,
        all_short_names,
        ecuc_modules,
        canif_rx_containers,
        canif_tx_containers,
        used_pdur_handles,
        used_cbk_handles,
        references,
        nodes_by_path,
        echo_swc_path,
        echo_periodic_path,
        echo_instance_ref,
        root_composition_ref,
        extract_package_loc,
        data_mappings_loc,
        ecuc_pdus_loc,
        com_config_loc,
        canif_config_loc,
        pdur_routes_loc,
        rte_com_user_loc,
        types_package_loc,
        type_mapping_set_loc,
        existing_types,
    })
}

#[allow(clippy::too_many_arguments)]
fn walk_arxml(
    node: Node<'_, '_>,
    file_idx: usize,
    file_name: &str,
    parent_path: &str,
    owner_stack: &mut Vec<(String, Range<usize>, String, Option<String>)>,
    ecu_name: &mut String,
    ecu_node_override: &mut Option<String>,
    tx_period_ms: &mut Option<u32>,
    frame_port_dirs: &mut BTreeMap<String, String>,
    signal_port_timeouts: &mut BTreeMap<String, u32>,
    base_type_signed: &mut BTreeMap<String, bool>,
    signals: &mut BTreeMap<String, RawSignalInfo>,
    pdus: &mut BTreeMap<String, RawPduInfo>,
    frames: &mut BTreeMap<String, RawFrameInfo>,
    clusters: &mut Vec<RawCluster>,
    ecuc_pdu_by_trigger: &mut BTreeMap<String, String>,
    com_signals_by_mapping: &mut BTreeMap<String, RawComSignal>,
    com_ipdus_by_ecuc_pdu: &mut BTreeMap<String, RawComIPdu>,
    canif_pdus_by_ecuc_pdu: &mut BTreeMap<String, RawCanIfPdu>,
    com_user_by_mapping: &mut BTreeMap<String, String>,
    pdur_src_by_path: &mut BTreeMap<String, (Option<String>, Option<bool>)>,
    pdur_dest_by_path: &mut BTreeMap<String, Option<String>>,
    pdur_raw_routes: &mut Vec<(String, Option<String>, Vec<String>)>,
    can_controllers: &mut Vec<(u32, String, Option<u32>, bool)>,
    can_hohs: &mut Vec<(String, String, Option<String>)>,
    sr_mappings: &mut Vec<RawSrMapping>,
    var_access_by_port: &mut BTreeMap<String, String>,
    all_short_names: &mut BTreeSet<String>,
    ecuc_modules: &mut BTreeSet<String>,
    canif_rx_containers: &mut Vec<(String, u16)>,
    canif_tx_containers: &mut Vec<(String, u16)>,
    used_pdur_handles: &mut BTreeSet<u16>,
    used_cbk_handles: &mut BTreeSet<u16>,
    references: &mut Vec<ReferenceOccurrence>,
    nodes_by_path: &mut BTreeMap<String, NodeLoc>,
    echo_swc_path: &mut Option<String>,
    echo_periodic_path: &mut Option<String>,
    extract_package_loc: &mut Option<NodeLoc>,
    data_mappings_loc: &mut Option<NodeLoc>,
    ecuc_pdus_loc: &mut Option<NodeLoc>,
    com_config_loc: &mut Option<NodeLoc>,
    canif_config_loc: &mut Option<NodeLoc>,
    pdur_routes_loc: &mut Option<NodeLoc>,
    rte_com_user_loc: &mut Option<NodeLoc>,
    types_package_loc: &mut Option<NodeLoc>,
    type_mapping_set_loc: &mut Option<NodeLoc>,
    existing_types: &mut BTreeSet<String>,
) {
    let tag = node.tag_name().name();
    let short_name = child_text(node, "SHORT-NAME");
    let def_ref = child_text(node, "DEFINITION-REF").map(str::to_owned);

    let (current_path, pushed_owner) = match short_name {
        Some(name) if !name.is_empty() => {
            all_short_names.insert(name.to_owned());
            let path = if parent_path.is_empty() {
                format!("/{name}")
            } else {
                format!("{parent_path}/{name}")
            };
            nodes_by_path.insert(
                path.clone(),
                NodeLoc {
                    file_idx,
                    range: node.range(),
                    path: path.clone(),
                },
            );
            owner_stack.push((path.clone(), node.range(), tag.to_owned(), def_ref.clone()));
            (path, true)
        }
        _ => {
            if matches!(
                tag,
                "SENDER-RECEIVER-TO-SIGNAL-MAPPING"
                    | "ASSEMBLY-SW-CONNECTOR"
                    | "DELEGATION-SW-CONNECTOR"
            ) {
                let display_owner = if tag == "SENDER-RECEIVER-TO-SIGNAL-MAPPING" {
                    let port = node
                        .descendants()
                        .find(|n| n.has_tag_name("CONTEXT-PORT-REF"))
                        .and_then(|n| n.text())
                        .map(str::trim);
                    match port {
                        Some(p) if !p.is_empty() => format!("{parent_path}/{tag} ({p})"),
                        _ => format!("{parent_path}/{tag}"),
                    }
                } else {
                    format!("{parent_path}/{tag}")
                };
                owner_stack.push((display_owner, node.range(), tag.to_owned(), def_ref.clone()));
                (parent_path.to_owned(), true)
            } else {
                (parent_path.to_owned(), false)
            }
        }
    };

    // Record every *-REF / *-TREF (excluding DEFINITION-REF) for complete reference impact scanning.
    if (tag.ends_with("-REF") || tag.ends_with("-TREF"))
        && tag != "DEFINITION-REF"
        && let Some(target) = node.text().map(str::trim).filter(|s| s.starts_with('/'))
        && !target.starts_with("/AUTOSAR/EcucDefs/")
        && let Some((owner_path, owner_range, owner_tag, owner_def)) = owner_stack.last()
    {
        references.push(ReferenceOccurrence {
            file_idx,
            file_name: file_name.to_owned(),
            owner_path: owner_path.clone(),
            owner_range: owner_range.clone(),
            owner_tag: owner_tag.clone(),
            owner_def_ref: owner_def.clone(),
            target_path: target.to_owned(),
        });
    }

    match tag {
        "AR-PACKAGE" => {
            if short_name == Some("Extract") && extract_package_loc.is_none() {
                *extract_package_loc = nodes_by_path.get(&current_path).cloned();
            } else if short_name == Some("Types") && types_package_loc.is_none() {
                *types_package_loc = nodes_by_path.get(&current_path).cloned();
            }
        }
        "DATA-MAPPINGS" => {
            if data_mappings_loc.is_none() {
                *data_mappings_loc = Some(NodeLoc {
                    file_idx,
                    range: node.range(),
                    path: current_path.clone(),
                });
            }
        }
        "DATA-TYPE-MAPPING-SET" => {
            if short_name == Some("ApplicationTypes")
                || (type_mapping_set_loc.is_none() && current_path.starts_with("/Types/"))
            {
                *type_mapping_set_loc = nodes_by_path.get(&current_path).cloned();
            }
        }
        "SW-BASE-TYPE"
        | "IMPLEMENTATION-DATA-TYPE"
        | "APPLICATION-PRIMITIVE-DATA-TYPE"
        | "SENDER-RECEIVER-INTERFACE" => {
            existing_types.insert(current_path.clone());
            if tag == "SW-BASE-TYPE" {
                let encoding = child_text(node, "BASE-TYPE-ENCODING").unwrap_or("");
                let native = child_text(node, "NATIVE-DECLARATION").unwrap_or("");
                let signed =
                    encoding == "2C" || native.starts_with("sint") || native.starts_with("int");
                base_type_signed.insert(current_path.clone(), signed);
            }
        }
        "ECU-INSTANCE" => {
            if ecu_name.is_empty()
                && let Some(name) = short_name
            {
                *ecu_name = name.to_owned();
            }
            let meta = extract_dbc_admin_data(node);
            if ecu_node_override.is_none()
                && let Some(n) = meta.get("ecuNode").filter(|s| !s.trim().is_empty())
            {
                *ecu_node_override = Some(n.clone());
            }
        }
        "APPLICATION-SW-COMPONENT-TYPE" => {
            if echo_swc_path.is_none() || short_name == Some("EchoApplication") {
                *echo_swc_path = Some(current_path.clone());
            }
        }
        "RUNNABLE-ENTITY" => {
            if short_name == Some("Periodic")
                && echo_swc_path
                    .as_deref()
                    .is_some_and(|p| current_path.starts_with(p))
            {
                *echo_periodic_path = Some(current_path.clone());
            }
        }
        "VARIABLE-ACCESS" => {
            if echo_periodic_path
                .as_deref()
                .is_some_and(|p| current_path.starts_with(p))
                && let Some(port_ref) = node
                    .descendants()
                    .find(|n| n.has_tag_name("PORT-PROTOTYPE-REF"))
                    .and_then(|n| n.text())
                    .map(str::trim)
            {
                var_access_by_port.insert(port_ref.to_owned(), current_path.clone());
            }
        }
        "SENDER-RECEIVER-TO-SIGNAL-MAPPING" => {
            if let Some(sys_sig) = child_text(node, "SYSTEM-SIGNAL-REF") {
                let component_ref = node
                    .descendants()
                    .find(|n| n.has_tag_name("CONTEXT-COMPONENT-REF"))
                    .and_then(|n| n.text())
                    .map(|s| s.trim().to_owned());
                let composition_ref = node
                    .descendants()
                    .find(|n| n.has_tag_name("CONTEXT-COMPOSITION-REF"))
                    .and_then(|n| n.text())
                    .map(|s| s.trim().to_owned());
                let port_ref = node
                    .descendants()
                    .find(|n| n.has_tag_name("CONTEXT-PORT-REF"))
                    .and_then(|n| n.text())
                    .map(|s| s.trim().to_owned());
                sr_mappings.push(RawSrMapping {
                    loc: NodeLoc {
                        file_idx,
                        range: node.range(),
                        path: current_path.clone(),
                    },
                    system_signal_ref: sys_sig.to_owned(),
                    component_ref,
                    composition_ref,
                    port_ref,
                });
            }
        }
        "FRAME-PORT" => {
            if let Some(dir) = child_text(node, "COMMUNICATION-DIRECTION") {
                frame_port_dirs.insert(current_path.clone(), dir.to_owned());
            }
        }
        "I-SIGNAL-PORT" => {
            if let Some(timeout_s) = child_text(node, "TIMEOUT")
                && let Some(ms) = seconds_str_to_ms(timeout_s)
            {
                signal_port_timeouts.insert(current_path.clone(), ms);
            }
        }
        "I-SIGNAL" => {
            let bit_length = child_text(node, "LENGTH")
                .and_then(|v| v.parse::<u16>().ok())
                .unwrap_or(0);
            let initial_value = node
                .descendants()
                .find(|n| n.has_tag_name("VALUE"))
                .and_then(|n| n.text())
                .and_then(|v| v.trim().parse::<i64>().ok())
                .unwrap_or(0);
            let base_type_ref = node
                .descendants()
                .find(|n| n.has_tag_name("BASE-TYPE-REF"))
                .and_then(|n| n.text())
                .map(|s| s.trim().to_owned());
            let system_signal_ref = child_text(node, "SYSTEM-SIGNAL-REF").map(str::to_owned);
            signals.insert(
                current_path.clone(),
                RawSignalInfo {
                    short_name: short_name.unwrap_or("").to_owned(),
                    bit_length,
                    initial_value,
                    base_type_ref,
                    system_signal_ref,
                    meta: extract_dbc_admin_data(node),
                },
            );
        }
        "I-SIGNAL-I-PDU" => {
            let length = child_text(node, "LENGTH")
                .and_then(|v| v.parse::<u8>().ok())
                .unwrap_or(0);
            let mut mappings = Vec::new();
            for map in node
                .descendants()
                .filter(|n| n.has_tag_name("I-SIGNAL-TO-I-PDU-MAPPING"))
            {
                let map_short = child_text(map, "SHORT-NAME").unwrap_or("");
                let mapping_path = if map_short.is_empty() {
                    current_path.clone()
                } else {
                    format!("{current_path}/{map_short}")
                };
                let Some(sig_ref) = child_text(map, "I-SIGNAL-REF") else {
                    continue;
                };
                let start_position = child_text(map, "START-POSITION")
                    .and_then(|v| v.parse::<u16>().ok())
                    .unwrap_or(0);
                let big_endian =
                    child_text(map, "PACKING-BYTE-ORDER") == Some("MOST-SIGNIFICANT-BYTE-FIRST");
                mappings.push(RawSignalMapping {
                    mapping_path,
                    i_signal_ref: sig_ref.to_owned(),
                    start_position,
                    big_endian,
                });
            }
            pdus.insert(current_path.clone(), RawPduInfo { length, mappings });
        }
        "CAN-FRAME" => {
            let frame_length = child_text(node, "FRAME-LENGTH")
                .and_then(|v| v.parse::<u8>().ok())
                .unwrap_or(0);
            let pdu_ref_node = node.descendants().find(|n| n.has_tag_name("PDU-REF"));
            let pdu_ref = pdu_ref_node
                .and_then(|n| n.text())
                .map(|s| s.trim().to_owned());
            let pdu_dest = pdu_ref_node
                .and_then(|n| n.attribute("DEST"))
                .map(str::to_owned);
            frames.insert(
                current_path.clone(),
                RawFrameInfo {
                    short_name: short_name.unwrap_or("").to_owned(),
                    frame_length,
                    pdu_ref,
                    pdu_dest,
                    meta: extract_dbc_admin_data(node),
                },
            );
        }
        "CAN-CLUSTER" => {
            let nominal_bitrate = node
                .descendants()
                .find(|n| n.has_tag_name("BAUDRATE"))
                .and_then(|n| n.text())
                .and_then(|v| v.trim().parse::<u32>().ok())
                .unwrap_or(DEFAULT_NOMINAL_BITRATE);
            let connector_path = node
                .descendants()
                .find(|n| n.has_tag_name("COMMUNICATION-CONNECTOR-REF"))
                .and_then(|n| n.text())
                .map(|s| s.trim().to_owned());
            let channel_short = node
                .descendants()
                .find(|n| n.has_tag_name("CAN-PHYSICAL-CHANNEL"))
                .and_then(|c| child_text(c, "SHORT-NAME"))
                .unwrap_or("Channel");
            let channel_prefix = format!("{current_path}/{channel_short}");

            let mut triggerings = Vec::new();
            for trig in node
                .descendants()
                .filter(|n| n.has_tag_name("CAN-FRAME-TRIGGERING"))
            {
                let Some(frame_ref) = child_text(trig, "FRAME-REF") else {
                    continue;
                };
                let t_short = child_text(trig, "SHORT-NAME").unwrap_or("");
                let t_path = format!("{channel_prefix}/{t_short}");
                let can_id = child_text(trig, "IDENTIFIER")
                    .and_then(parse_u32_any_radix)
                    .unwrap_or(0);
                let extended = child_text(trig, "CAN-ADDRESSING-MODE") == Some("EXTENDED");
                let fd = child_text(trig, "CAN-FD-FRAME-SUPPORT") == Some("true");
                let frame_port_ref = trig
                    .descendants()
                    .find(|n| n.has_tag_name("FRAME-PORT-REF"))
                    .and_then(|n| n.text())
                    .map(|s| s.trim().to_owned());
                let pdu_trigger_ref = trig
                    .descendants()
                    .find(|n| n.has_tag_name("PDU-TRIGGERING-REF"))
                    .and_then(|n| n.text())
                    .map(|s| s.trim().to_owned());
                triggerings.push(RawTriggering {
                    path: t_path,
                    frame_ref: frame_ref.to_owned(),
                    pdu_trigger_ref,
                    frame_port_ref,
                    can_id,
                    extended,
                    fd,
                });
            }

            let mut signal_triggers_by_isig = BTreeMap::new();
            for st in node
                .descendants()
                .filter(|n| n.has_tag_name("I-SIGNAL-TRIGGERING"))
            {
                let st_short = child_text(st, "SHORT-NAME").unwrap_or("");
                let st_path = format!("{channel_prefix}/{st_short}");
                if let Some(isig_ref) = child_text(st, "I-SIGNAL-REF") {
                    let port_ref = st
                        .descendants()
                        .find(|n| n.has_tag_name("I-SIGNAL-PORT-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    signal_triggers_by_isig.insert(isig_ref.to_owned(), (st_path, port_ref));
                }
            }

            let mut pdu_triggers_port_by_path = BTreeMap::new();
            for pt in node
                .descendants()
                .filter(|n| n.has_tag_name("PDU-TRIGGERING"))
            {
                let pt_short = child_text(pt, "SHORT-NAME").unwrap_or("");
                let pt_path = format!("{channel_prefix}/{pt_short}");
                let port_ref = pt
                    .descendants()
                    .find(|n| n.has_tag_name("I-PDU-PORT-REF"))
                    .and_then(|n| n.text())
                    .map(|s| s.trim().to_owned());
                pdu_triggers_port_by_path.insert(pt_path, port_ref);
            }

            clusters.push(RawCluster {
                short_name: short_name.unwrap_or("CanCluster").to_owned(),
                path: current_path.clone(),
                connector_path,
                nominal_bitrate,
                meta: extract_dbc_admin_data(node),
                triggerings,
                signal_triggers_by_isig,
                pdu_triggers_port_by_path,
            });
        }
        "ECUC-MODULE-CONFIGURATION-VALUES" => {
            if let Some(name) = short_name {
                ecuc_modules.insert(name.to_owned());
            }
        }
        "ECUC-CONTAINER-VALUE" => {
            if let Some(def) = def_ref.as_deref() {
                if def.ends_with("/EcuC/EcucConfigSet/EcucPduCollection") {
                    ecuc_pdus_loc.get_or_insert_with(|| nodes_by_path[&current_path].clone());
                } else if def.ends_with("/EcuC/EcucConfigSet/EcucPduCollection/Pdu") {
                    for r in direct_ecuc_refs(node) {
                        if child_text(r, "DEFINITION-REF")
                            .is_some_and(|d| d.ends_with("/SysTPduToFrameTriggeringRef"))
                            && let Some(target) = child_text(r, "VALUE-REF")
                        {
                            ecuc_pdu_by_trigger.insert(target.to_owned(), current_path.clone());
                        }
                    }
                } else if def.ends_with("/Com/ComConfig") {
                    com_config_loc.get_or_insert_with(|| nodes_by_path[&current_path].clone());
                } else if def.ends_with("/Com/ComConfig/ComMainFunctionTx") {
                    if tx_period_ms.is_none()
                        && let Some(v) = ecuc_param_text(node, "/ComMainTxTimeBase")
                        && let Some(ms) = seconds_str_to_ms(v)
                        && ms > 0
                    {
                        *tx_period_ms = Some(ms);
                    }
                } else if def.ends_with("/Com/ComConfig/ComSignal") {
                    let cs = parse_raw_com_signal(node, &current_path);
                    if let Some(mref) = cs.mapping_ref.clone() {
                        com_signals_by_mapping.insert(mref, cs);
                    }
                } else if def.ends_with("/Com/ComConfig/ComIPdu") {
                    let dir_send = ecuc_param_text(node, "/ComIPduDirection").map(|v| v == "SEND");
                    let ecuc_ref = direct_ecuc_refs(node).into_iter().find_map(|r| {
                        child_text(r, "DEFINITION-REF")
                            .is_some_and(|d| d.ends_with("/ComPduIdRef"))
                            .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                            .flatten()
                    });
                    if let Some(ep) = ecuc_ref {
                        com_ipdus_by_ecuc_pdu.insert(
                            ep,
                            RawComIPdu {
                                path: current_path.clone(),
                                direction_send: dir_send,
                            },
                        );
                    }
                } else if def.ends_with("/CanIf/CanIfInitCfg") {
                    canif_config_loc.get_or_insert_with(|| nodes_by_path[&current_path].clone());
                } else if def.ends_with("/CanIf/CanIfInitCfg/CanIfRxPduCfg") {
                    if let Some(id) =
                        ecuc_param_text(node, "/CanIfRxPduId").and_then(|s| s.parse::<u16>().ok())
                    {
                        canif_rx_containers.push((current_path.clone(), id));
                    }
                    let can_id =
                        ecuc_param_text(node, "/CanIfRxPduCanId").and_then(parse_u32_any_radix);
                    let mut ecuc_pdu = None;
                    let mut hrh = None;
                    for r in direct_ecuc_refs(node) {
                        if let Some(d) = child_text(r, "DEFINITION-REF") {
                            if d.ends_with("/CanIfRxPduRef") {
                                ecuc_pdu = child_text(r, "VALUE-REF").map(str::to_owned);
                            } else if d.ends_with("/CanIfRxPduHrhIdRef") {
                                hrh = child_text(r, "VALUE-REF").map(str::to_owned);
                            }
                        }
                    }
                    if let Some(ep) = ecuc_pdu {
                        canif_pdus_by_ecuc_pdu.insert(
                            ep,
                            RawCanIfPdu {
                                path: current_path.clone(),
                                receive: true,
                                can_id,
                                hrh_ref: hrh,
                                tx_buffer_ref: None,
                            },
                        );
                    }
                } else if def.ends_with("/CanIf/CanIfInitCfg/CanIfTxPduCfg") {
                    if let Some(id) =
                        ecuc_param_text(node, "/CanIfTxPduId").and_then(|s| s.parse::<u16>().ok())
                    {
                        canif_tx_containers.push((current_path.clone(), id));
                    }
                    let can_id =
                        ecuc_param_text(node, "/CanIfTxPduCanId").and_then(parse_u32_any_radix);
                    let mut ecuc_pdu = None;
                    let mut buf = None;
                    for r in direct_ecuc_refs(node) {
                        if let Some(d) = child_text(r, "DEFINITION-REF") {
                            if d.ends_with("/CanIfTxPduRef") {
                                ecuc_pdu = child_text(r, "VALUE-REF").map(str::to_owned);
                            } else if d.ends_with("/CanIfTxPduBufferRef") {
                                buf = child_text(r, "VALUE-REF").map(str::to_owned);
                            }
                        }
                    }
                    if let Some(ep) = ecuc_pdu {
                        canif_pdus_by_ecuc_pdu.insert(
                            ep,
                            RawCanIfPdu {
                                path: current_path.clone(),
                                receive: false,
                                can_id,
                                hrh_ref: None,
                                tx_buffer_ref: buf,
                            },
                        );
                    }
                } else if def.ends_with("/PduR/PduRRoutingPaths") {
                    pdur_routes_loc.get_or_insert_with(|| nodes_by_path[&current_path].clone());
                } else if def.ends_with("/PduR/PduRRoutingPaths/PduRSrcPdu") {
                    if let Some(h) = ecuc_param_text(node, "/PduRSourcePduHandleId")
                        .and_then(|s| s.parse::<u16>().ok())
                    {
                        used_pdur_handles.insert(h);
                    }
                    let up_conf = ecuc_param_text(node, "/PduRSrcPduUpTxConf")
                        .map(|v| matches!(v, "true" | "1"));
                    let pdu_ref = direct_ecuc_refs(node).into_iter().find_map(|r| {
                        child_text(r, "DEFINITION-REF")
                            .is_some_and(|d| d.ends_with("/PduRSrcPduRef"))
                            .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                            .flatten()
                    });
                    pdur_src_by_path.insert(current_path.clone(), (pdu_ref, up_conf));
                } else if def.ends_with("/PduR/PduRRoutingPaths/PduRDestPdu") {
                    if let Some(h) = ecuc_param_text(node, "/PduRDestPduHandleId")
                        .and_then(|s| s.parse::<u16>().ok())
                    {
                        used_pdur_handles.insert(h);
                    }
                    let pdu_ref = direct_ecuc_refs(node).into_iter().find_map(|r| {
                        child_text(r, "DEFINITION-REF")
                            .is_some_and(|d| d.ends_with("/PduRDestPduRef"))
                            .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                            .flatten()
                    });
                    pdur_dest_by_path.insert(current_path.clone(), pdu_ref);
                } else if def.ends_with("/PduR/PduRRoutingPaths/PduRRoutingPath") {
                    let mut src_ref = None;
                    let mut dest_refs = Vec::new();
                    for r in direct_ecuc_refs(node) {
                        if let Some(d) = child_text(r, "DEFINITION-REF") {
                            if d.ends_with("/PduRSrcPduRRef") {
                                src_ref = child_text(r, "VALUE-REF").map(str::to_owned);
                            } else if d.ends_with("/PduRDestPduRRef")
                                && let Some(v) = child_text(r, "VALUE-REF")
                            {
                                dest_refs.push(v.to_owned());
                            }
                        }
                    }
                    pdur_raw_routes.push((current_path.clone(), src_ref, dest_refs));
                } else if def.ends_with("/Rte/RteComUser/ComUserModuleCnf") {
                    rte_com_user_loc.get_or_insert_with(|| nodes_by_path[&current_path].clone());
                } else if def.ends_with("/Rte/RteComUser/ComUserModuleCnf/ComUserSignal") {
                    if let Some(h) = ecuc_param_text(node, "/ComUserCbkHandleId")
                        .and_then(|s| s.parse::<u16>().ok())
                    {
                        used_cbk_handles.insert(h);
                    }
                    for r in direct_ecuc_refs(node) {
                        if child_text(r, "DEFINITION-REF")
                            .is_some_and(|d| d.ends_with("/ComUserSystemTemplateSystemSignalRef"))
                            && let Some(target) = child_text(r, "VALUE-REF")
                        {
                            com_user_by_mapping.insert(target.to_owned(), current_path.clone());
                        }
                    }
                } else if def.ends_with("/Can/CanConfigSet/CanController") {
                    let ctrl_id = ecuc_param_text(node, "/CanControllerId")
                        .and_then(|s| s.parse::<u32>().ok())
                        .unwrap_or(can_controllers.len() as u32);
                    let mut nominal_bps = None;
                    let mut fd = false;
                    for desc in node
                        .descendants()
                        .filter(|n| n.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE"))
                    {
                        if let Some(d) = child_text(desc, "DEFINITION-REF")
                            && let Some(v) = child_text(desc, "VALUE")
                        {
                            if d.ends_with("/CanControllerBaudRate")
                                && let Ok(kbps) = v.parse::<f64>()
                                && kbps.is_finite()
                                && kbps > 0.0
                            {
                                nominal_bps = Some((kbps * 1000.0).round() as u32);
                            } else if d.ends_with("/CanControllerFdBaudRate") {
                                fd = true;
                            }
                        }
                    }
                    can_controllers.push((ctrl_id, current_path.clone(), nominal_bps, fd));
                } else if def.ends_with("/Can/CanConfigSet/CanHardwareObject") {
                    let obj_type = ecuc_param_text(node, "/CanObjectType")
                        .unwrap_or("")
                        .to_owned();
                    let ctrl_ref = direct_ecuc_refs(node).into_iter().find_map(|r| {
                        child_text(r, "DEFINITION-REF")
                            .is_some_and(|d| d.ends_with("/CanControllerRef"))
                            .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                            .flatten()
                    });
                    can_hohs.push((current_path.clone(), obj_type, ctrl_ref));
                }
            }
        }
        _ => {}
    }

    for child in node.children().filter(|c| c.is_element()) {
        walk_arxml(
            child,
            file_idx,
            file_name,
            &current_path,
            owner_stack,
            ecu_name,
            ecu_node_override,
            tx_period_ms,
            frame_port_dirs,
            signal_port_timeouts,
            base_type_signed,
            signals,
            pdus,
            frames,
            clusters,
            ecuc_pdu_by_trigger,
            com_signals_by_mapping,
            com_ipdus_by_ecuc_pdu,
            canif_pdus_by_ecuc_pdu,
            com_user_by_mapping,
            pdur_src_by_path,
            pdur_dest_by_path,
            pdur_raw_routes,
            can_controllers,
            can_hohs,
            sr_mappings,
            var_access_by_port,
            all_short_names,
            ecuc_modules,
            canif_rx_containers,
            canif_tx_containers,
            used_pdur_handles,
            used_cbk_handles,
            references,
            nodes_by_path,
            echo_swc_path,
            echo_periodic_path,
            extract_package_loc,
            data_mappings_loc,
            ecuc_pdus_loc,
            com_config_loc,
            canif_config_loc,
            pdur_routes_loc,
            rte_com_user_loc,
            types_package_loc,
            type_mapping_set_loc,
            existing_types,
        );
    }

    if pushed_owner {
        owner_stack.pop();
    }
}

fn parse_raw_com_signal(node: Node<'_, '_>, path: &str) -> RawComSignal {
    let mut info = RawComSignal {
        path: path.to_owned(),
        ..RawComSignal::default()
    };
    for param in direct_ecuc_params(node) {
        let Some(def) = child_text(param, "DEFINITION-REF") else {
            continue;
        };
        let Some(val) = child_text(param, "VALUE") else {
            continue;
        };
        if def.ends_with("/ComBitPosition") {
            info.bit_position = val.parse::<u16>().ok();
        } else if def.ends_with("/ComBitSize") {
            info.bit_size = val.parse::<u16>().ok();
        } else if def.ends_with("/ComSignalEndianness") {
            info.big_endian = Some(val == "BIG_ENDIAN");
        } else if def.ends_with("/ComSignalType") {
            info.signed = Some(val.starts_with("SINT"));
        } else if def.ends_with("/ComSignalInitValue") {
            info.init_value = val.parse::<i64>().ok();
        } else if def.ends_with("/ComTimeout") {
            info.timeout_ms = seconds_str_to_ms(val);
        }
    }
    for r in direct_ecuc_refs(node) {
        if child_text(r, "DEFINITION-REF")
            .is_some_and(|d| d.ends_with("/ComSystemTemplateSystemSignalRef"))
        {
            info.mapping_ref = child_text(r, "VALUE-REF").map(str::to_owned);
        }
    }
    info
}

fn direct_ecuc_params<'a>(node: Node<'a, 'a>) -> Vec<Node<'a, 'a>> {
    node.children()
        .find(|c| c.has_tag_name("PARAMETER-VALUES"))
        .map(|pv| {
            pv.children()
                .filter(|c| {
                    c.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE")
                        || c.has_tag_name("ECUC-TEXTUAL-PARAM-VALUE")
                })
                .collect()
        })
        .unwrap_or_default()
}

fn direct_ecuc_refs<'a>(node: Node<'a, 'a>) -> Vec<Node<'a, 'a>> {
    node.children()
        .find(|c| c.has_tag_name("REFERENCE-VALUES"))
        .map(|rv| {
            rv.children()
                .filter(|c| c.has_tag_name("ECUC-REFERENCE-VALUE"))
                .collect()
        })
        .unwrap_or_default()
}

fn extract_dbc_admin_data(node: Node<'_, '_>) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let Some(admin) = node.children().find(|c| c.has_tag_name("ADMIN-DATA")) else {
        return map;
    };
    for sdg in admin.descendants().filter(|n| n.has_tag_name("SDG")) {
        if sdg.attribute("GID") != Some("DbcSource") {
            continue;
        }
        for sd in sdg.children().filter(|c| c.has_tag_name("SD")) {
            if let Some(gid) = sd.attribute("GID") {
                map.insert(gid.to_owned(), sd.text().unwrap_or("").to_owned());
            }
        }
    }
    map
}

fn child_text<'a>(node: Node<'a, 'a>, tag: &str) -> Option<&'a str> {
    node.children()
        .find(|c| c.has_tag_name(tag))
        .and_then(|c| c.text())
        .map(str::trim)
}

fn parse_u32_any_radix(raw: &str) -> Option<u32> {
    let trimmed = raw.trim();
    if let Some(hex) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        u32::from_str_radix(hex, 16).ok()
    } else {
        trimmed.parse::<u32>().ok()
    }
}

fn seconds_str_to_ms(raw: &str) -> Option<u32> {
    let seconds = raw.trim().parse::<f64>().ok()?;
    if !seconds.is_finite() || seconds < 0.0 {
        return None;
    }
    let ms = (seconds * 1000.0).round();
    if ms > f64::from(u32::MAX) {
        return None;
    }
    Some(ms as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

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
