//! Segmented streaming CAN trace parser (Vector `.asc` and JSONL) and safe batch planner.
//!
//! Splits long traces and high-burst timestamps into bounded `HostBatchV2/V3` segments so
//! single rounds never approach `ECU_BATCH_MAX_SPAN` (1000 ms) or `ECU_BATCH_CAPACITY` (256).

use super::codec::{format_hex_lower, is_valid_wire_length, parse_hex_bytes};
use super::{TestbenchDirection, TestbenchTraceFormat};
use crate::LocalizedText;
use serde::{Deserialize, Serialize};

/// Safe default per-segment logical time span, leaving headroom below `ECU_BATCH_MAX_SPAN` (1000 ms).
pub const SAFE_REPLAY_SPAN_MS: u64 = 500;
/// Hard ceiling accepted for user-configured segment spans (below `ECU_BATCH_MAX_SPAN` = 1000 ms).
pub const MAX_REPLAY_SPAN_MS: u64 = 900;
/// Safe default per-segment frame limit, leaving headroom below `ECU_BATCH_CAPACITY` (256).
pub const SAFE_REPLAY_FRAMES_PER_BATCH: usize = 128;
/// Hard ceiling accepted for user-configured frames per batch (below `ECU_BATCH_CAPACITY` = 256).
pub const MAX_REPLAY_FRAMES_PER_BATCH: usize = 200;

/// One parsed CAN / CAN FD frame from an `.asc` or JSONL trace file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TraceCanFrame {
    /// Timestamp in milliseconds relative to trace start (`0`-based or monotonic).
    pub timestamp_ms: u64,
    /// Zero-based AUTOSAR CAN controller index (`0` = CAN0).
    pub channel_id: u8,
    /// Raw 11-bit or 29-bit CAN identifier (without flag bits).
    pub can_id: u32,
    pub extended: bool,
    pub fd: bool,
    pub brs: bool,
    pub direction: TestbenchDirection,
    pub data: Vec<u8>,
}

/// Parsed trace bundle ready for segmented streaming replay.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedTrace {
    pub format: TestbenchTraceFormat,
    pub frames: Vec<TraceCanFrame>,
    pub skipped_tx_frames: u32,
}

/// One safe `HostBatchV2/V3` segment produced by [`plan_replay_segments`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReplaySegment {
    /// Target logical epoch relative to the starting epoch of the replay (`>= 0`).
    pub target_offset_ms: u64,
    /// Frames staged into this segment (always `<= max_frames_per_batch`).
    pub frames: Vec<TraceCanFrame>,
}

/// Configuration knobs for segmented streaming replay.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReplayPlanOptions {
    pub chunk_span_ms: u64,
    pub max_frames_per_batch: usize,
}

impl Default for ReplayPlanOptions {
    fn default() -> Self {
        Self {
            chunk_span_ms: SAFE_REPLAY_SPAN_MS,
            max_frames_per_batch: SAFE_REPLAY_FRAMES_PER_BATCH,
        }
    }
}

impl ReplayPlanOptions {
    pub fn clamped(chunk_span_ms: Option<u32>, max_frames_per_batch: Option<u16>) -> Self {
        let span = chunk_span_ms
            .map(u64::from)
            .unwrap_or(SAFE_REPLAY_SPAN_MS)
            .clamp(1, MAX_REPLAY_SPAN_MS);
        let frames = max_frames_per_batch
            .map(usize::from)
            .unwrap_or(SAFE_REPLAY_FRAMES_PER_BATCH)
            .clamp(1, MAX_REPLAY_FRAMES_PER_BATCH);
        Self {
            chunk_span_ms: span,
            max_frames_per_batch: frames,
        }
    }
}

fn parse_error(line: usize, detail: impl Into<String>) -> LocalizedText {
    crate::product_message!(
        "backend.testbench.replay_parse_failed",
        "line" => line,
        "detail" => detail.into()
    )
}

fn validate_can_id(line: usize, can_id: u32, extended: bool) -> Result<(), LocalizedText> {
    let max = if extended { 0x1FFF_FFFF } else { 0x7FF };
    if can_id > max {
        return Err(parse_error(
            line,
            format!("CAN ID 0x{can_id:X} exceeds format limit"),
        ));
    }
    Ok(())
}

fn parse_seconds_to_ms(token: &str, line: usize) -> Result<u64, LocalizedText> {
    let parsed: f64 = token
        .trim()
        .parse()
        .map_err(|_| parse_error(line, format!("invalid timestamp '{token}'")))?;
    if !parsed.is_finite() || parsed < 0.0 {
        return Err(parse_error(
            line,
            format!("negative or non-finite timestamp '{token}'"),
        ));
    }
    Ok((parsed * 1000.0).round() as u64)
}

fn parse_asc_id(raw: &str, base_hex: bool, line: usize) -> Result<(u32, bool), LocalizedText> {
    let (body, forced_ext) = match raw.strip_suffix('x').or_else(|| raw.strip_suffix('X')) {
        Some(stripped) => (stripped, true),
        None => (raw, false),
    };
    let (digits, radix) =
        if let Some(hex_body) = body.strip_prefix("0x").or_else(|| body.strip_prefix("0X")) {
            (hex_body, 16)
        } else if base_hex {
            (body, 16)
        } else {
            (body, 10)
        };
    let id = u32::from_str_radix(digits, radix)
        .map_err(|_| parse_error(line, format!("invalid CAN ID '{raw}'")))?;
    let extended = forced_ext || id > 0x7FF;
    validate_can_id(line, id, extended)?;
    Ok((id, extended))
}

fn parse_asc_byte(token: &str, base_hex: bool, line: usize) -> Result<u8, LocalizedText> {
    let (digits, radix) = if let Some(hex_body) = token
        .strip_prefix("0x")
        .or_else(|| token.strip_prefix("0X"))
    {
        (hex_body, 16)
    } else if base_hex {
        (token, 16)
    } else {
        (token, 10)
    };
    u8::from_str_radix(digits, radix)
        .map_err(|_| parse_error(line, format!("invalid data byte '{token}'")))
}

fn parse_asc_channel(raw: &str, line: usize) -> Result<u8, LocalizedText> {
    let parsed: u16 = raw
        .parse()
        .map_err(|_| parse_error(line, format!("invalid channel '{raw}'")))?;
    // Vector .asc channels are conventionally 1-based (1 -> CAN0, 2 -> CAN1).
    let zero_based = parsed.saturating_sub(1);
    u8::try_from(zero_based)
        .map_err(|_| parse_error(line, format!("channel index out of range '{raw}'")))
}

fn parse_asc_direction(token: &str) -> Option<TestbenchDirection> {
    if token.eq_ignore_ascii_case("rx") {
        Some(TestbenchDirection::Rx)
    } else if token.eq_ignore_ascii_case("tx") {
        Some(TestbenchDirection::Tx)
    } else {
        None
    }
}

/// Parses a Vector ASCII (`.asc`) CAN / CAN FD log into normalized frames.
pub fn parse_asc_trace(content: &str) -> Result<ParsedTrace, LocalizedText> {
    let mut base_hex = true;
    let mut frames = Vec::new();
    let mut skipped_tx_frames: u32 = 0;

    for (idx, raw_line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let trimmed = raw_line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("//")
            || trimmed.starts_with(';')
            || trimmed.starts_with('#')
        {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("date ")
            || lower.starts_with("internal events")
            || lower.starts_with("begin triggerblock")
            || lower.starts_with("end triggerblock")
            || lower.starts_with("version ")
            || lower.starts_with("no internal events")
        {
            continue;
        }
        if lower.starts_with("base ") {
            if lower.contains("base dec") {
                base_hex = false;
            } else if lower.contains("base hex") {
                base_hex = true;
            }
            continue;
        }

        let tokens: Vec<&str> = trimmed.split_ascii_whitespace().collect();
        if tokens.len() < 5 {
            continue;
        }
        // Ignore non-CAN status lines like "0.000000 Start of measurement"
        if tokens[0].parse::<f64>().is_err() {
            continue;
        }
        let timestamp_ms = parse_seconds_to_ms(tokens[0], line_no)?;

        if tokens[1].eq_ignore_ascii_case("CANFD") {
            // Vector CAN FD format:
            // <time> CANFD <ch> <Rx|Tx> <id>[x] [<sym_name>] <brs> <esi> <dlc_hex> <data_len> <bytes...>
            if tokens.len() < 9 {
                return Err(parse_error(line_no, "truncated CANFD frame record"));
            }
            let channel_id = parse_asc_channel(tokens[2], line_no)?;
            let Some(direction) = parse_asc_direction(tokens[3]) else {
                continue;
            };
            let (can_id, extended) = parse_asc_id(tokens[4], base_hex, line_no)?;
            // Optional symbolic name appears before <brs> <esi> when tokens[5] is not 0/1.
            let flag_idx = if matches!(tokens[5], "0" | "1")
                && tokens.get(6).is_some_and(|t| matches!(*t, "0" | "1"))
            {
                5
            } else {
                6
            };
            if tokens.len() < flag_idx + 4 {
                return Err(parse_error(line_no, "missing CANFD flags or data length"));
            }
            let brs = tokens[flag_idx] == "1";
            let data_len: usize = tokens[flag_idx + 3].parse().map_err(|_| {
                parse_error(
                    line_no,
                    format!("invalid CANFD data length '{}'", tokens[flag_idx + 3]),
                )
            })?;
            if !is_valid_wire_length(true, data_len) {
                return Err(parse_error(
                    line_no,
                    format!("invalid CANFD wire length {data_len}"),
                ));
            }
            let data_start = flag_idx + 4;
            if tokens.len() < data_start + data_len {
                return Err(parse_error(
                    line_no,
                    format!(
                        "expected {data_len} CANFD data bytes, found {}",
                        tokens.len().saturating_sub(data_start)
                    ),
                ));
            }
            let mut data = Vec::with_capacity(data_len);
            for tok in &tokens[data_start..data_start + data_len] {
                data.push(parse_asc_byte(tok, base_hex, line_no)?);
            }
            if direction == TestbenchDirection::Tx {
                skipped_tx_frames = skipped_tx_frames.saturating_add(1);
                continue;
            }
            frames.push(TraceCanFrame {
                timestamp_ms,
                channel_id,
                can_id,
                extended,
                fd: true,
                brs,
                direction,
                data,
            });
            continue;
        }

        // Classical CAN format:
        // <time> <ch> <id>[x] <Rx|Tx> d <dlc> <bytes...>
        if tokens[2].eq_ignore_ascii_case("Statistic:")
            || tokens[2].eq_ignore_ascii_case("ErrorFrame")
        {
            continue;
        }
        let channel_id = parse_asc_channel(tokens[1], line_no)?;
        let (can_id, extended) = parse_asc_id(tokens[2], base_hex, line_no)?;
        let Some(direction) = parse_asc_direction(tokens[3]) else {
            continue;
        };
        // Skip remote frames ("r") cleanly.
        if tokens[4].eq_ignore_ascii_case("r") {
            continue;
        }
        if !tokens[4].eq_ignore_ascii_case("d") {
            return Err(parse_error(
                line_no,
                format!("unexpected frame type token '{}'", tokens[4]),
            ));
        }
        if tokens.len() < 6 {
            return Err(parse_error(line_no, "missing Classical CAN DLC"));
        }
        let dlc: usize = tokens[5]
            .parse()
            .map_err(|_| parse_error(line_no, format!("invalid DLC '{}'", tokens[5])))?;
        if !is_valid_wire_length(false, dlc) {
            return Err(parse_error(
                line_no,
                format!("invalid Classical CAN wire length {dlc}"),
            ));
        }
        if tokens.len() < 6 + dlc {
            return Err(parse_error(
                line_no,
                format!(
                    "expected {dlc} CAN data bytes, found {}",
                    tokens.len().saturating_sub(6)
                ),
            ));
        }
        let mut data = Vec::with_capacity(dlc);
        for tok in &tokens[6..6 + dlc] {
            data.push(parse_asc_byte(tok, base_hex, line_no)?);
        }
        if direction == TestbenchDirection::Tx {
            skipped_tx_frames = skipped_tx_frames.saturating_add(1);
            continue;
        }
        frames.push(TraceCanFrame {
            timestamp_ms,
            channel_id,
            can_id,
            extended,
            fd: false,
            brs: false,
            direction,
            data,
        });
    }

    normalize_timestamps(&mut frames);
    Ok(ParsedTrace {
        format: TestbenchTraceFormat::Asc,
        frames,
        skipped_tx_frames,
    })
}

#[derive(Deserialize)]
#[serde(untagged)]
enum JsonCanId {
    Number(u32),
    Text(String),
}

#[derive(Deserialize)]
#[serde(untagged)]
enum JsonDataField {
    Hex(String),
    Bytes(Vec<u8>),
}

#[derive(Deserialize)]
struct JsonlFrameLine {
    #[serde(default, alias = "ts_ms", alias = "epoch_ms", alias = "time_ms")]
    timestamp_ms: Option<u64>,
    #[serde(default, alias = "ts")]
    timestamp: Option<f64>,
    #[serde(default, alias = "channel_id", alias = "bus")]
    channel: Option<u8>,
    #[serde(alias = "arbitration_id", alias = "id")]
    can_id: JsonCanId,
    #[serde(default, alias = "is_extended_id")]
    extended: Option<bool>,
    #[serde(default, alias = "is_fd")]
    fd: Option<bool>,
    #[serde(default, alias = "bitrate_switch")]
    brs: Option<bool>,
    #[serde(default)]
    direction: Option<String>,
    #[serde(default)]
    data: Option<JsonDataField>,
}

/// Parses a JSON Lines (`.jsonl`) CAN / CAN FD trace into normalized frames.
pub fn parse_jsonl_trace(content: &str) -> Result<ParsedTrace, LocalizedText> {
    let mut frames = Vec::new();
    let mut skipped_tx_frames: u32 = 0;

    for (idx, raw_line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with("//") {
            continue;
        }
        let rec: JsonlFrameLine = serde_json::from_str(trimmed)
            .map_err(|err| parse_error(line_no, format!("invalid JSONL record: {err}")))?;

        let direction = match rec.direction.as_deref() {
            None => TestbenchDirection::Rx,
            Some(dir) if dir.eq_ignore_ascii_case("rx") => TestbenchDirection::Rx,
            Some(dir) if dir.eq_ignore_ascii_case("tx") => TestbenchDirection::Tx,
            Some(other) => {
                return Err(parse_error(
                    line_no,
                    format!("unsupported direction '{other}' (expected rx or tx)"),
                ));
            }
        };

        let timestamp_ms = if let Some(ms) = rec.timestamp_ms {
            ms
        } else if let Some(sec) = rec.timestamp {
            if !sec.is_finite() || sec < 0.0 {
                return Err(parse_error(line_no, "negative or non-finite timestamp"));
            }
            (sec * 1000.0).round() as u64
        } else {
            0
        };

        let (can_id, forced_ext) = match rec.can_id {
            JsonCanId::Number(id) => (id, id > 0x7FF),
            JsonCanId::Text(raw) => {
                let s = raw.trim();
                let (id, ext) = if let Some(hex_body) =
                    s.strip_prefix("0x").or_else(|| s.strip_prefix("0X"))
                {
                    let parsed = u32::from_str_radix(hex_body, 16)
                        .map_err(|_| parse_error(line_no, format!("invalid hex can_id '{s}'")))?;
                    (parsed, parsed > 0x7FF)
                } else {
                    let parsed = s
                        .parse::<u32>()
                        .map_err(|_| parse_error(line_no, format!("invalid can_id '{s}'")))?;
                    (parsed, parsed > 0x7FF)
                };
                (id, ext)
            }
        };
        let extended = rec.extended.unwrap_or(forced_ext);
        validate_can_id(line_no, can_id, extended)?;

        let data = match rec.data {
            None => Vec::new(),
            Some(JsonDataField::Bytes(bytes)) => bytes,
            Some(JsonDataField::Hex(hex_str)) => {
                parse_hex_bytes(&hex_str).map_err(|err| parse_error(line_no, err.to_string()))?
            }
        };
        let fd = rec.fd.unwrap_or(data.len() > 8);
        if !is_valid_wire_length(fd, data.len()) {
            return Err(parse_error(
                line_no,
                format!(
                    "payload length {} B is invalid for {}",
                    data.len(),
                    if fd { "CAN FD" } else { "Classical CAN" }
                ),
            ));
        }

        if direction == TestbenchDirection::Tx {
            skipped_tx_frames = skipped_tx_frames.saturating_add(1);
            continue;
        }

        frames.push(TraceCanFrame {
            timestamp_ms,
            channel_id: rec.channel.unwrap_or(0),
            can_id,
            extended,
            fd,
            brs: rec.brs.unwrap_or(false) && fd,
            direction,
            data,
        });
    }

    normalize_timestamps(&mut frames);
    Ok(ParsedTrace {
        format: TestbenchTraceFormat::Jsonl,
        frames,
        skipped_tx_frames,
    })
}

/// Auto-detects `.asc` vs `.jsonl` (or honors an explicit `format`) and parses the trace.
pub fn parse_trace(
    content: &str,
    format: Option<TestbenchTraceFormat>,
) -> Result<ParsedTrace, LocalizedText> {
    let resolved = match format.unwrap_or(TestbenchTraceFormat::Auto) {
        TestbenchTraceFormat::Asc => TestbenchTraceFormat::Asc,
        TestbenchTraceFormat::Jsonl => TestbenchTraceFormat::Jsonl,
        TestbenchTraceFormat::Auto => detect_trace_format(content),
    };
    let parsed = match resolved {
        TestbenchTraceFormat::Asc => parse_asc_trace(content)?,
        TestbenchTraceFormat::Jsonl | TestbenchTraceFormat::Auto => parse_jsonl_trace(content)?,
    };
    if parsed.frames.is_empty() {
        return Err(crate::product_message!("backend.testbench.replay_empty"));
    }
    Ok(parsed)
}

pub fn detect_trace_format(content: &str) -> TestbenchTraceFormat {
    for raw in content.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with("//") {
            continue;
        }
        if trimmed.starts_with('{') {
            return TestbenchTraceFormat::Jsonl;
        }
        return TestbenchTraceFormat::Asc;
    }
    TestbenchTraceFormat::Jsonl
}

fn normalize_timestamps(frames: &mut [TraceCanFrame]) {
    if frames.is_empty() {
        return;
    }
    // Preserve stable order for equal timestamps while ensuring monotonic non-decreasing time.
    frames.sort_by_key(|f| f.timestamp_ms);
    let base = frames[0].timestamp_ms;
    for frame in frames.iter_mut() {
        frame.timestamp_ms = frame.timestamp_ms.saturating_sub(base);
    }
}

/// Plans a sequence of safe `HostBatchV2/V3` segments for `frames`.
///
/// Guarantees:
/// - Every consecutive pair of segments advances logical time by at most `options.chunk_span_ms`
///   (clamped `<= 900 ms`, default `500 ms`, strictly below `ECU_BATCH_MAX_SPAN = 1000 ms`).
/// - Every segment contains at most `options.max_frames_per_batch` frames (clamped `<= 200`,
///   default `128`, strictly below `ECU_BATCH_CAPACITY = 256`).
pub fn plan_replay_segments(
    frames: &[TraceCanFrame],
    options: ReplayPlanOptions,
) -> Vec<ReplaySegment> {
    if frames.is_empty() {
        return Vec::new();
    }
    let max_span = options.chunk_span_ms.clamp(1, MAX_REPLAY_SPAN_MS);
    let max_batch = options
        .max_frames_per_batch
        .clamp(1, MAX_REPLAY_FRAMES_PER_BATCH);

    let mut segments: Vec<ReplaySegment> = Vec::new();
    let mut cursor_offset_ms: u64 = 0;

    // Group frames that share the exact same millisecond timestamp so each group executes
    // at its precise logical epoch without jumping more than `max_span` in any single batch.
    let mut idx = 0;
    while idx < frames.len() {
        let ts = frames[idx].timestamp_ms;
        let mut group_end = idx + 1;
        while group_end < frames.len() && frames[group_end].timestamp_ms == ts {
            group_end += 1;
        }

        // Advance logical clock in safe intermediate steps when the gap exceeds `max_span`.
        while ts.saturating_sub(cursor_offset_ms) > max_span {
            cursor_offset_ms = cursor_offset_ms.saturating_add(max_span);
            segments.push(ReplaySegment {
                target_offset_ms: cursor_offset_ms,
                frames: Vec::new(),
            });
        }
        cursor_offset_ms = ts;

        for chunk in frames[idx..group_end].chunks(max_batch) {
            segments.push(ReplaySegment {
                target_offset_ms: cursor_offset_ms,
                frames: chunk.to_vec(),
            });
        }

        idx = group_end;
    }

    segments
}

/// Formats one `TraceCanFrame` into the exact `HostBatchV2/V3` `RX` protocol line.
pub fn format_rx_command(frame: &TraceCanFrame) -> String {
    format!(
        "RX {} {} {} {} {} {}",
        frame.channel_id,
        if frame.extended {
            "EXTENDED"
        } else {
            "STANDARD"
        },
        if frame.fd { 1 } else { 0 },
        frame.can_id,
        frame.data.len(),
        format_hex_lower(&frame.data),
    )
}
