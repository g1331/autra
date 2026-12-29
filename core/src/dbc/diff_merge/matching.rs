use super::super::parse::{ParsedMessage, ParsedSignal, format_f64};
use super::super::{
    DbcDeltaChangeKind, DbcDeltaStats, DbcDirection, DbcFieldDiff, DbcFinding, DbcFindingCode,
    DbcMessageDelta, DbcNoticeSeverity, DbcReferenceCategory, DbcReferenceImpact, DbcSignalDelta,
};
use super::index::{
    ExistingFrame, ExistingSignal, ReferenceOccurrence, WorkspaceCommModel, is_path_within,
    is_path_within_set,
};
use super::{DocLookup, VECTOR_XXX};
use std::collections::{BTreeSet, HashMap};

// ---------------------------------------------------------------------------
// Frame & Signal Matching + Equivalence Comparison
// ---------------------------------------------------------------------------

pub(super) enum SignalMatch<'a> {
    Added(&'a ParsedSignal),
    Removed(&'a ExistingSignal),
    Matched {
        existing: &'a ExistingSignal,
        incoming: &'a ParsedSignal,
        renamed: bool,
        fields: Vec<DbcFieldDiff>,
    },
}

pub(super) enum FrameMatch<'a> {
    Added(&'a ParsedMessage),
    Removed(&'a ExistingFrame),
    Matched {
        existing: &'a ExistingFrame,
        incoming: &'a ParsedMessage,
        renamed: bool,
        direction_flipped: bool,
        signal_groups_changed: bool,
        fields: Vec<DbcFieldDiff>,
        signals: Vec<SignalMatch<'a>>,
    },
}

/// Detect collisions between incoming DBC messages and hand-authored (non-DBC) frames on the target channel.
pub(super) fn detect_hand_authored_collisions(
    channel_name: &str,
    existing_frames: &[ExistingFrame],
    incoming_messages: &[&ParsedMessage],
) -> Vec<DbcFinding> {
    let mut conflicts = Vec::new();
    let mut ids = HashMap::new();
    let mut names = HashMap::new();
    for (idx, ex) in existing_frames
        .iter()
        .enumerate()
        .filter(|(_, f)| !f.has_dbc_provenance)
    {
        ids.entry((ex.extended, ex.can_id))
            .or_insert_with(Vec::new)
            .push(idx);
        for name in [&ex.short_name, &ex.dbc_name, &ex.raw_frame_short_name] {
            names
                .entry(name.as_str())
                .or_insert_with(Vec::new)
                .push(idx);
        }
        if let Some(stem) = ex.raw_frame_short_name.strip_suffix("Frame") {
            names.entry(stem).or_insert_with(Vec::new).push(idx);
        }
    }
    for inc in incoming_messages {
        let collisions: BTreeSet<_> = ids
            .get(&(inc.extended, inc.can_id))
            .into_iter()
            .chain(names.get(inc.name.as_str()))
            .flatten()
            .copied()
            .collect();
        for idx in collisions {
            let ex = &existing_frames[idx];
            conflicts.push(DbcFinding {
                severity: DbcNoticeSeverity::Error,
                code: DbcFindingCode::HandAuthoredFrameCollision,
                channel: channel_name.to_owned(),
                message_name: Some(inc.name.clone()),
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.delta.hand_authored_frame_collision",
                    "message" => &inc.name,
                    "id" => format_can_id(inc.can_id, inc.extended),
                    "existing" => &ex.raw_frame_short_name
                ),
            });
        }
    }
    conflicts
}

/// Detect Tx cycle-time modifications that conflict with the single-core ECU COM/OS Tx period.
pub(super) fn detect_tx_cycle_time_conflicts(
    channel_name: &str,
    plan: &[FrameMatch<'_>],
    ecu_tx_period_ms: u32,
) -> Vec<DbcFinding> {
    let mut conflicts = Vec::new();
    for item in plan {
        if let FrameMatch::Matched {
            existing,
            incoming,
            direction_flipped,
            ..
        } = item
            && !*direction_flipped
            && !existing.receive
            && incoming.direction == DbcDirection::Tx
        {
            let effective_ms = existing.com_tx_period_ms.unwrap_or(ecu_tx_period_ms);
            if let Some(declared_ms) = incoming.cycle_time_ms.filter(|ms| *ms > 0)
                && declared_ms != effective_ms
            {
                conflicts.push(DbcFinding {
                    severity: DbcNoticeSeverity::Error,
                    code: DbcFindingCode::MixedTxCycleTime,
                    channel: channel_name.to_owned(),
                    message_name: Some(incoming.name.clone()),
                    signal_name: None,
                    message: crate::product_message!(
                        "backend.dbc.delta.tx_cycle_time_conflict",
                        "message" => &incoming.name,
                        "declared_ms" => declared_ms,
                        "ecu_ms" => effective_ms
                    ),
                });
            }
        }
    }
    conflicts
}

// Each pass sees only the unmatched rows. Reverse insertion and pop
// preserve first-in-document tie breaking without scanning the full list.
fn match_pass<K: Eq + std::hash::Hash>(
    existing: impl DoubleEndedIterator<Item = Option<K>> + ExactSizeIterator,
    incoming: impl Iterator<Item = K>,
    used_existing: &mut [bool],
    used_incoming: &mut [bool],
    unique_only: bool,
    mut matched: impl FnMut(usize, usize),
) {
    if used_incoming.iter().all(|used| *used) {
        return;
    }
    let mut by_key = HashMap::<K, Vec<usize>>::new();
    for (idx, key) in existing.enumerate().rev() {
        if !used_existing[idx]
            && let Some(key) = key
        {
            by_key.entry(key).or_default().push(idx);
        }
    }
    for (i, key) in incoming.enumerate() {
        if !used_incoming[i]
            && let Some(indices) = by_key.get_mut(&key)
            && (!unique_only || indices.len() == 1)
            && let Some(e) = indices.pop()
        {
            used_existing[e] = true;
            used_incoming[i] = true;
            matched(e, i);
        }
    }
}

pub(super) fn match_frames<'a>(
    existing_frames: &'a [ExistingFrame],
    incoming_messages: &'a [&'a ParsedMessage],
) -> Vec<FrameMatch<'a>> {
    // Only frames with proven DbcSource ownership participate in DBC matching and removal.
    // Hand-authored non-DBC frames are preserved untouched (and collisions are flagged separately).
    let mut used_existing = vec![false; existing_frames.len()];
    let mut used_incoming = vec![false; incoming_messages.len()];
    let mut pairs: Vec<(usize, usize)> = Vec::new();

    let mut record = |e, i| pairs.push((e, i));
    match_pass(
        existing_frames
            .iter()
            .map(|ex| ex.source_id.as_deref().filter(|_| ex.has_dbc_provenance)),
        incoming_messages.iter().map(|m| m.source_id.as_str()),
        &mut used_existing,
        &mut used_incoming,
        false,
        &mut record,
    );
    match_pass(
        existing_frames
            .iter()
            .map(|ex| ex.has_dbc_provenance.then_some((ex.extended, ex.can_id))),
        incoming_messages.iter().map(|m| (m.extended, m.can_id)),
        &mut used_existing,
        &mut used_incoming,
        false,
        &mut record,
    );
    match_pass(
        existing_frames
            .iter()
            .map(|ex| ex.has_dbc_provenance.then_some(ex.dbc_name.as_str())),
        incoming_messages.iter().map(|m| m.name.as_str()),
        &mut used_existing,
        &mut used_incoming,
        false,
        record,
    );

    let mut result = Vec::new();

    // Deterministic order: matched frames in existing order, then removed (DBC-owned only), then added.
    pairs.sort_by_key(|(e_idx, _)| *e_idx);
    for (e_idx, i_idx) in pairs {
        let existing = &existing_frames[e_idx];
        let incoming = incoming_messages[i_idx];
        let renamed = existing.dbc_name != incoming.name;
        let inc_receive = incoming.direction == DbcDirection::Rx;
        let direction_flipped = existing.receive != inc_receive;
        let fields = diff_frame_fields(existing, incoming);
        let signal_groups_changed = fields.iter().any(|f| f.field == "signalGroups");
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
            signal_groups_changed,
            fields,
            signals,
        });
    }

    for (e_idx, ex) in existing_frames.iter().enumerate() {
        if !used_existing[e_idx] && ex.has_dbc_provenance {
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

    let mut record = |e, i| pairs.push((e, i, false));
    match_pass(
        existing_signals.iter().map(|s| s.source_id.as_deref()),
        incoming_signals.iter().map(|s| s.source_id.as_str()),
        &mut used_existing,
        &mut used_incoming,
        false,
        &mut record,
    );
    match_pass(
        existing_signals.iter().map(|s| Some(s.dbc_name.as_str())),
        incoming_signals.iter().map(|s| s.name.as_str()),
        &mut used_existing,
        &mut used_incoming,
        false,
        record,
    );
    // A layout identifies a rename only if exactly one unmatched candidate remains.
    match_pass(
        existing_signals
            .iter()
            .map(|s| Some((s.start_bit, s.bit_length, s.big_endian))),
        incoming_signals
            .iter()
            .map(|s| (s.start_bit, s.bit_length, s.big_endian)),
        &mut used_existing,
        &mut used_incoming,
        true,
        |e, i| pairs.push((e, i, true)),
    );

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
    // For Rx frames, cycleTimeMs drives Rx signal timeout updates and informational metadata.
    // For Tx frames, ComTxModeTimePeriod is coupled to the ECU OS/COM transmit period, so any
    // mismatch is surfaced as an explicit blocking conflict instead of pretending metadata-only apply.
    if existing.receive && inc_receive {
        let ex_cycle = existing.cycle_time_ms.filter(|ms| *ms > 0);
        let inc_cycle = incoming.cycle_time_ms.filter(|ms| *ms > 0);
        if ex_cycle != inc_cycle {
            diffs.push(DbcFieldDiff {
                field: "cycleTimeMs".into(),
                before: ex_cycle.map_or_else(|| "0".into(), |v| format!("{v} ms")),
                after: inc_cycle.map_or_else(|| "0".into(), |v| format!("{v} ms")),
            });
        }
    }
    let ex_groups = format_existing_signal_groups(existing);
    let inc_groups = format_incoming_signal_groups(incoming);
    if ex_groups != inc_groups {
        diffs.push(DbcFieldDiff {
            field: "signalGroups".into(),
            before: if ex_groups.is_empty() {
                "—".into()
            } else {
                ex_groups
            },
            after: if inc_groups.is_empty() {
                "—".into()
            } else {
                inc_groups
            },
        });
    }
    let ex_comment = existing.comment.as_deref().unwrap_or("").trim();
    let inc_comment = incoming.comment.as_deref().unwrap_or("").trim();
    if !inc_comment.is_empty() && ex_comment != inc_comment {
        diffs.push(DbcFieldDiff {
            field: "comment".into(),
            before: if ex_comment.is_empty() {
                "—".into()
            } else {
                ex_comment.to_owned()
            },
            after: inc_comment.to_owned(),
        });
    }
    diffs
}

fn format_existing_signal_groups(existing: &ExistingFrame) -> String {
    let mut rows: Vec<String> = existing
        .signal_groups
        .iter()
        .map(|g| {
            format!(
                "{}:{}({})",
                g.dbc_name,
                g.repetitions,
                g.member_dbc_names.join(",")
            )
        })
        .collect();
    rows.sort();
    rows.join("; ")
}

fn format_incoming_signal_groups(incoming: &ParsedMessage) -> String {
    let mut rows: Vec<String> = incoming
        .signal_groups
        .iter()
        .map(|g| format!("{}:{}({})", g.name, g.repetitions, g.signal_names.join(",")))
        .collect();
    rows.sort();
    rows.join("; ")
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
    let inc_native = incoming.native_type.unwrap_or("uint32");
    let float_changed = (existing.native_type == "float32") != (inc_native == "float32");
    if float_changed {
        diffs.push(DbcFieldDiff {
            field: "signalType".into(),
            before: existing.native_type.clone(),
            after: inc_native.to_owned(),
        });
    } else if existing.signed != incoming.signed {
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
    if !numeric_strings_equivalent(&existing.initial_value, &incoming.initial_value) {
        diffs.push(DbcFieldDiff {
            field: "initialValue".into(),
            before: canonical_numeric_display(&existing.initial_value),
            after: canonical_numeric_display(&incoming.initial_value),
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
    let ex_comment = existing.comment.as_deref().unwrap_or("").trim();
    let inc_comment = incoming.comment.as_deref().unwrap_or("").trim();
    if !inc_comment.is_empty() && ex_comment != inc_comment {
        diffs.push(DbcFieldDiff {
            field: "comment".into(),
            before: if ex_comment.is_empty() {
                "—".into()
            } else {
                ex_comment.to_owned()
            },
            after: inc_comment.to_owned(),
        });
    }
    if !incoming.value_descriptions.is_empty()
        && existing.value_descriptions != incoming.value_descriptions
    {
        let fmt_vals = |entries: &[crate::dbc::DbcValueDescription]| {
            if entries.is_empty() {
                "—".to_owned()
            } else {
                entries
                    .iter()
                    .map(|e| format!("{}={}", e.value, e.description))
                    .collect::<Vec<_>>()
                    .join(", ")
            }
        };
        diffs.push(DbcFieldDiff {
            field: "valueTable".into(),
            before: fmt_vals(&existing.value_descriptions),
            after: fmt_vals(&incoming.value_descriptions),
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

pub(super) fn build_delta_summary(
    plan: &[FrameMatch<'_>],
) -> (Vec<DbcMessageDelta>, DbcDeltaStats) {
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
    for group in &frame.signal_groups {
        for p in [
            &group.i_signal_group_path,
            &group.system_signal_group_path,
            &group.group_mapping_path,
            &group.com_signal_group_path,
            &group.com_user_group_path,
            &group.swc_port_path,
            &group.var_access_path,
            &group.app_record_type_path,
            &group.impl_record_type_path,
            &group.interface_path,
        ]
        .into_iter()
        .flatten()
        {
            owned.insert(p.clone());
        }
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

pub(super) fn collect_reference_impacts(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    plan: &[FrameMatch<'_>],
) -> Vec<DbcReferenceImpact> {
    let mut scan = ReferenceImpactScan {
        model,
        doc_lookups,
        seen: BTreeSet::new(),
        impacts: Vec::new(),
    };

    for item in plan {
        match item {
            FrameMatch::Removed(frame) => {
                let target_paths = collect_frame_owned_paths(frame);
                scan.external_references(
                    &frame.dbc_name,
                    "removed",
                    &target_paths,
                    &target_paths,
                    None,
                );
            }
            FrameMatch::Matched {
                existing,
                incoming,
                renamed,
                direction_flipped,
                signal_groups_changed,
                signals,
                ..
            } => {
                if *renamed || *direction_flipped || *signal_groups_changed {
                    let target_paths = collect_frame_owned_paths(existing);
                    let action = if *direction_flipped {
                        "direction_changed"
                    } else if *renamed {
                        "renamed"
                    } else {
                        "signal_groups_changed"
                    };
                    let display = if *renamed {
                        format!("{} -> {}", existing.dbc_name, incoming.name)
                    } else {
                        existing.dbc_name.clone()
                    };
                    scan.external_references(&display, action, &target_paths, &target_paths, None);
                }
                let frame_owned = collect_frame_owned_paths(existing);
                for sig in signals {
                    match sig {
                        SignalMatch::Removed(ex_sig) => {
                            let target_paths = collect_signal_owned_paths(ex_sig);
                            scan.external_references(
                                &format!("{}.{}", existing.dbc_name, ex_sig.dbc_name),
                                "removed",
                                &target_paths,
                                &frame_owned,
                                Some(&existing.pdu_path),
                            );
                        }
                        SignalMatch::Matched {
                            existing: ex_sig,
                            incoming: inc_sig,
                            renamed: sig_renamed,
                            ..
                        } if *sig_renamed => {
                            let target_paths = collect_signal_owned_paths(ex_sig);
                            scan.external_references(
                                &format!(
                                    "{}.{} -> {}",
                                    existing.dbc_name, ex_sig.dbc_name, inc_sig.name
                                ),
                                "renamed",
                                &target_paths,
                                &frame_owned,
                                Some(&existing.pdu_path),
                            );
                        }
                        _ => {}
                    }
                }
            }
            FrameMatch::Added(_) => {}
        }
    }

    scan.impacts
}

struct ReferenceImpactScan<'a, 'doc> {
    model: &'a WorkspaceCommModel,
    doc_lookups: &'a [DocLookup<'doc>],
    seen: BTreeSet<(String, String)>,
    impacts: Vec<DbcReferenceImpact>,
}

impl ReferenceImpactScan<'_, '_> {
    fn external_references(
        &mut self,
        target_name: &str,
        action: &str,
        target_paths: &BTreeSet<String>,
        allowed_owner_paths: &BTreeSet<String>,
        allowed_pdu_path: Option<&str>,
    ) {
        let Self {
            model,
            doc_lookups,
            seen,
            impacts,
        } = self;
        for occurrence in &model.references {
            if !target_paths.contains(&occurrence.target_path) {
                continue;
            }
            // Ignore internal references owned by (or nested under) the frame/signal's own DBC lifecycle.
            if is_path_within_set(&occurrence.owner_path, allowed_owner_paths) {
                continue;
            }
            if allowed_pdu_path.is_some_and(|pdu| is_path_within(&occurrence.owner_path, pdu)) {
                continue;
            }
            // Ignore the standard 1:1 SENDER-RECEIVER-TO-SIGNAL(-GROUP)-MAPPING for EchoApplicationInstance
            // when it maps one of the target's own system signals/groups to EchoApplication/{short_name}.
            if matches!(
                occurrence.owner_tag.as_str(),
                "SENDER-RECEIVER-TO-SIGNAL-MAPPING" | "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"
            ) && is_default_echo_sr_mapping(model, doc_lookups, occurrence, target_paths)
            {
                continue;
            }
            // Ignore the DBC-owned DATA-TYPE-MAP inside ApplicationTypes when both ends belong to target_paths.
            if occurrence.owner_tag == "DATA-TYPE-MAP"
                && is_owned_group_data_type_map(doc_lookups, occurrence, target_paths)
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

            impacts.push(DbcReferenceImpact {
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
}

fn is_default_echo_sr_mapping(
    model: &WorkspaceCommModel,
    doc_lookups: &[DocLookup<'_>],
    occurrence: &ReferenceOccurrence,
    target_paths: &BTreeSet<String>,
) -> bool {
    // Only treat the exact XML mapping node at `occurrence.owner_range` as DBC-managed if it maps
    // EchoApplicationInstance -> EchoApplication/{short_name} for one of our target paths.
    let Some(echo_swc) = model.echo_swc_path.as_deref() else {
        return false;
    };
    let echo_prefix = format!("{echo_swc}/");
    let Some(lookup) = doc_lookups.get(occurrence.file_idx) else {
        return false;
    };
    let Some(mapping) = lookup.node_by_range(&occurrence.owner_range) else {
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

fn is_owned_group_data_type_map(
    doc_lookups: &[DocLookup<'_>],
    occurrence: &ReferenceOccurrence,
    target_paths: &BTreeSet<String>,
) -> bool {
    let Some(lookup) = doc_lookups.get(occurrence.file_idx) else {
        return false;
    };
    let Some(map_node) = lookup.node_by_range(&occurrence.owner_range) else {
        return false;
    };
    let app_ref = map_node
        .children()
        .find(|n| n.has_tag_name("APPLICATION-DATA-TYPE-REF"))
        .and_then(|n| n.text())
        .map(str::trim);
    let impl_ref = map_node
        .children()
        .find(|n| n.has_tag_name("IMPLEMENTATION-DATA-TYPE-REF"))
        .and_then(|n| n.text())
        .map(str::trim);
    app_ref.is_some_and(|p| target_paths.contains(p))
        && impl_ref.is_some_and(|p| target_paths.contains(p))
}

fn classify_reference(occ: &ReferenceOccurrence) -> DbcReferenceCategory {
    let path = occ.owner_path.as_str();
    let def = occ.owner_def_ref.as_deref().unwrap_or("");
    if matches!(
        occ.sdg_gid.as_deref(),
        Some(
            "AutosarWorkbenchDtc"
                | "AutosarWorkbenchDiagnostic"
                | "AutosarWorkbenchHostRestoreDidV1"
        )
    ) || path.contains("/Dcm")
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

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(can_id: u32, name: &str) -> ExistingFrame {
        ExistingFrame {
            can_id,
            dbc_name: name.into(),
            short_name: name.into(),
            raw_frame_short_name: format!("{name}Frame"),
            has_dbc_provenance: true,
            ..Default::default()
        }
    }

    fn message(can_id: u32, name: &str) -> ParsedMessage {
        ParsedMessage {
            can_id,
            name: name.into(),
            source_id: String::new(),
            extended: false,
            fd: false,
            dlc: 8,
            transmitter: String::new(),
            has_regular_receivers: true,
            direction: DbcDirection::Tx,
            cycle_time_ms: None,
            comment: None,
            signals: vec![],
            signal_groups: vec![],
        }
    }

    #[test]
    fn duplicate_ids_and_names_consume_first_available_frame() {
        let frames = [frame(1, "X"), frame(1, "Y"), frame(2, "Z"), frame(3, "Z")];
        let messages = [
            message(4, "Z"),
            message(1, "Y"),
            message(5, "Z"),
            message(1, "X"),
        ];
        let incoming = messages.iter().collect::<Vec<_>>();
        let plan = match_frames(&frames, &incoming);
        assert_eq!(plan.len(), 4);
        for (i, expected) in [1, 3, 0, 2].into_iter().enumerate() {
            let FrameMatch::Matched {
                existing, incoming, ..
            } = &plan[i]
            else {
                panic!()
            };
            assert!(std::ptr::eq(*existing, &frames[i]));
            assert!(std::ptr::eq(*incoming, &messages[expected]));
        }
    }

    #[test]
    fn layout_rename_requires_one_remaining_candidate_after_name_pass() {
        let existing = ["A", "B"].map(|name| ExistingSignal {
            dbc_name: name.into(),
            bit_length: 8,
            ..Default::default()
        });
        let [a, c] = ["A", "C"].map(|name| ParsedSignal {
            name: name.into(),
            source_id: String::new(),
            direction: DbcDirection::Tx,
            start_bit: 0,
            bit_length: 8,
            big_endian: false,
            signed: false,
            native_type: None,
            initial_value: String::new(),
            factor: 1.,
            offset: 0.,
            min: String::new(),
            max: String::new(),
            unit: String::new(),
            receivers: vec![],
            comment: None,
            value_descriptions: vec![],
            timeout_ms: 0,
            supported: true,
        });
        assert!(matches!(
            match_signals(&existing, &[&c], false).as_slice(),
            [
                SignalMatch::Removed(_),
                SignalMatch::Removed(_),
                SignalMatch::Added(_)
            ]
        ));
        assert!(matches!(match_signals(&existing,&[&c,&a],false).as_slice(),
            [SignalMatch::Matched{renamed:false,..},SignalMatch::Matched{existing,incoming,renamed:true,..}]
            if existing.dbc_name=="B" && incoming.name=="C"));
    }

    #[test]
    fn hand_authored_collisions_are_unique_and_in_document_order() {
        let mut frames = [frame(2, "X"), frame(1, "X"), frame(1, "Y"), frame(1, "Z")];
        frames[0].raw_frame_short_name = "Other".into();
        for f in &mut frames[..3] {
            f.has_dbc_provenance = false;
        }
        let findings = detect_hand_authored_collisions("CAN0", &frames, &[&message(1, "X")]);
        assert_eq!(findings.len(), 3);
        for (finding, name) in findings.iter().zip(["Other", "XFrame", "YFrame"]) {
            assert_eq!(finding.code, DbcFindingCode::HandAuthoredFrameCollision);
            assert_eq!(
                finding.message,
                crate::product_message!("backend.dbc.delta.hand_authored_frame_collision",
                "message" => "X","id" => format_can_id(1,false),"existing" => name)
            );
        }
    }
}
