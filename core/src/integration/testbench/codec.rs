use super::{
    DecodedSignalValue, TestbenchFrame, TestbenchSignal, TestbenchSignalKind, TestbenchSignalValue,
};
use crate::LocalizedText;
use std::collections::BTreeMap;

pub fn signal_value_bounds(bit_length: u16, signed: bool) -> (i64, i64) {
    let bits = u32::from(bit_length.clamp(1, 32));
    if signed {
        if bits == 1 {
            (-1, 0)
        } else {
            let max = (1i64 << (bits - 1)) - 1;
            let min = -(1i64 << (bits - 1));
            (min, max)
        }
    } else {
        let max = (1i64 << bits) - 1;
        (0, max)
    }
}

pub fn effective_signal_kind(sig: &TestbenchSignal) -> TestbenchSignalKind {
    if sig.signal_kind != TestbenchSignalKind::Integer {
        sig.signal_kind
    } else {
        TestbenchSignalKind::from_native_type(&sig.native_type)
    }
}

pub fn format_f32_display(value: f32) -> String {
    if value.is_nan() {
        return "NaN".into();
    }
    if value.is_infinite() {
        return if value.is_sign_negative() {
            "-Infinity".into()
        } else {
            "Infinity".into()
        };
    }
    if value == 0.0 {
        return if value.is_sign_negative() {
            "-0.0".into()
        } else {
            "0.0".into()
        };
    }
    let rendered = format!("{value}");
    if !rendered.contains('.') && !rendered.contains('e') && !rendered.contains('E') {
        format!("{rendered}.0")
    } else {
        rendered
    }
}

pub fn is_valid_wire_length(fd: bool, length: usize) -> bool {
    if !fd {
        length <= 8
    } else {
        matches!(length, 0..=8 | 12 | 16 | 20 | 24 | 32 | 48 | 64)
    }
}

pub fn round_up_wire_length(fd: bool, length: usize) -> Result<usize, LocalizedText> {
    if !fd {
        if length <= 8 {
            return Ok(length);
        }
        return Err(crate::product_message!(
            "backend.testbench.invalid_dlc",
            "length" => length
        ));
    }
    for valid in [0usize, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64] {
        if valid >= length {
            return Ok(valid);
        }
    }
    Err(crate::product_message!(
        "backend.testbench.invalid_dlc",
        "length" => length
    ))
}

/// Bit coordinate matching `Com_Bit` in `runtime/bsw/comm/Com/src/Com.c`.
fn com_bit_position(start_bit: u16, big_endian: bool, ordinal: u16) -> u16 {
    if big_endian {
        ((start_bit ^ 7) + ordinal) ^ 7
    } else {
        start_bit + ordinal
    }
}

/// Bit shift matching `Com_Shift` in `runtime/bsw/comm/Com/src/Com.c`.
fn com_bit_shift(bit_length: u16, big_endian: bool, ordinal: u16) -> u16 {
    if big_endian {
        bit_length.saturating_sub(1).saturating_sub(ordinal)
    } else {
        ordinal
    }
}

fn pack_scalar_bits(
    payload: &mut [u8],
    pdu_start: usize,
    start_bit: u16,
    bit_length: u16,
    big_endian: bool,
    encoded: u64,
) {
    let wire_len = payload.len();
    for ordinal in 0..bit_length {
        let pdu_bit = com_bit_position(start_bit, big_endian, ordinal);
        let byte_offset = pdu_start + usize::from(pdu_bit / 8);
        if byte_offset >= wire_len {
            continue;
        }
        let bit_mask = 1u8 << (pdu_bit % 8);
        let shift = com_bit_shift(bit_length, big_endian, ordinal);
        if ((encoded >> shift) & 1) != 0 {
            payload[byte_offset] |= bit_mask;
        } else {
            payload[byte_offset] &= !bit_mask;
        }
    }
}

fn unpack_scalar_bits(
    payload: &[u8],
    pdu_start: usize,
    start_bit: u16,
    bit_length: u16,
    big_endian: bool,
) -> Option<u32> {
    let mut raw: u32 = 0;
    for ordinal in 0..bit_length {
        let pdu_bit = com_bit_position(start_bit, big_endian, ordinal);
        let byte_offset = pdu_start + usize::from(pdu_bit / 8);
        let &byte = payload.get(byte_offset)?;
        let bit_val = u32::from((byte >> (pdu_bit % 8)) & 1);
        let shift = com_bit_shift(bit_length, big_endian, ordinal);
        raw |= bit_val << shift;
    }
    Some(raw)
}

fn resolve_initial_uint8_n(sig: &TestbenchSignal) -> Vec<u8> {
    let byte_len = usize::from(sig.bit_length / 8);
    if let Some(hex) = &sig.initial_bytes_hex
        && let Ok(parsed) = parse_hex_bytes(hex)
        && parsed.len() == byte_len
    {
        return parsed;
    }
    vec![0u8; byte_len]
}

/// Builds the initial `DecodedSignalValue` for a configured signal at epoch 0.
pub fn initial_decoded_signal_value(
    frame: &TestbenchFrame,
    sig: &TestbenchSignal,
) -> DecodedSignalValue {
    let kind = effective_signal_kind(sig);
    match kind {
        TestbenchSignalKind::Float32 => {
            let f = sig
                .initial_float
                .unwrap_or_else(|| f32::from_bits(sig.initial_value as u32));
            let bits = f.to_bits();
            DecodedSignalValue {
                signal_id: sig.id.clone(),
                signal_name: sig.name.clone(),
                frame_id: frame.id.clone(),
                frame_name: frame.name.clone(),
                channel_id: frame.channel_id,
                channel_name: frame.channel_name.clone(),
                direction: frame.direction,
                signal_kind: kind,
                signal_group: sig.signal_group.clone(),
                raw_value: i64::from(bits),
                float_value: f.is_finite().then_some(f),
                bytes_hex: None,
                bool_value: None,
                display_value: format_f32_display(f),
                hex_value: format!("0x{bits:08X}"),
                native_type: sig.native_type.clone(),
                updated_epoch_ms: 0,
            }
        }
        TestbenchSignalKind::Uint8N => {
            let bytes = resolve_initial_uint8_n(sig);
            let hex = format_hex_spaced(&bytes);
            DecodedSignalValue {
                signal_id: sig.id.clone(),
                signal_name: sig.name.clone(),
                frame_id: frame.id.clone(),
                frame_name: frame.name.clone(),
                channel_id: frame.channel_id,
                channel_name: frame.channel_name.clone(),
                direction: frame.direction,
                signal_kind: kind,
                signal_group: sig.signal_group.clone(),
                raw_value: 0,
                float_value: None,
                bytes_hex: Some(hex.clone()),
                bool_value: None,
                display_value: hex.clone(),
                hex_value: hex,
                native_type: sig.native_type.clone(),
                updated_epoch_ms: 0,
            }
        }
        TestbenchSignalKind::Boolean => {
            let flag = sig.initial_value != 0;
            let raw_u8 = u8::from(flag);
            let hex_digits = (usize::from(sig.bit_length).div_ceil(4)).max(2);
            DecodedSignalValue {
                signal_id: sig.id.clone(),
                signal_name: sig.name.clone(),
                frame_id: frame.id.clone(),
                frame_name: frame.name.clone(),
                channel_id: frame.channel_id,
                channel_name: frame.channel_name.clone(),
                direction: frame.direction,
                signal_kind: kind,
                signal_group: sig.signal_group.clone(),
                raw_value: i64::from(flag),
                float_value: None,
                bytes_hex: None,
                bool_value: Some(flag),
                display_value: if flag { "TRUE" } else { "FALSE" }.into(),
                hex_value: format!("0x{raw_u8:0width$X}", width = hex_digits),
                native_type: sig.native_type.clone(),
                updated_epoch_ms: 0,
            }
        }
        TestbenchSignalKind::Integer => {
            let width = u32::from(sig.bit_length.clamp(1, 32));
            let mask: u64 = if width == 32 {
                u64::from(u32::MAX)
            } else {
                (1u64 << width) - 1
            };
            let raw_masked = (sig.initial_value as u64) & mask;
            let hex_digits = (usize::from(sig.bit_length).div_ceil(4)).max(2);
            DecodedSignalValue {
                signal_id: sig.id.clone(),
                signal_name: sig.name.clone(),
                frame_id: frame.id.clone(),
                frame_name: frame.name.clone(),
                channel_id: frame.channel_id,
                channel_name: frame.channel_name.clone(),
                direction: frame.direction,
                signal_kind: kind,
                signal_group: sig.signal_group.clone(),
                raw_value: sig.initial_value,
                float_value: None,
                bytes_hex: None,
                bool_value: None,
                display_value: sig.initial_value.to_string(),
                hex_value: format!("0x{raw_masked:0width$X}", width = hex_digits),
                native_type: sig.native_type.clone(),
                updated_epoch_ms: 0,
            }
        }
    }
}

/// Packs configured integer signal values into a CAN / CAN FD wire payload matching
/// `runtime/bsw/comm/Com/src/Com.c` (`Com_Pack`) plus `CanIf` `frame_offset`.
pub fn encode_frame_signals(
    frame: &TestbenchFrame,
    overrides: &BTreeMap<String, i64>,
) -> Result<Vec<u8>, LocalizedText> {
    let typed: BTreeMap<String, TestbenchSignalValue> = overrides
        .iter()
        .map(|(key, &value)| (key.clone(), TestbenchSignalValue::Integer(value)))
        .collect();
    encode_frame_typed_signals(frame, &typed)
}

/// Merges legacy integer `signal_values` with explicit `typed_signal_values` (with
/// `typed_signal_values` taking precedence) and packs the CAN / CAN FD wire payload.
pub fn encode_frame_request_signals(
    frame: &TestbenchFrame,
    legacy_overrides: &BTreeMap<String, i64>,
    typed_overrides: &BTreeMap<String, TestbenchSignalValue>,
) -> Result<Vec<u8>, LocalizedText> {
    let mut merged: BTreeMap<String, TestbenchSignalValue> = legacy_overrides
        .iter()
        .map(|(key, &value)| (key.clone(), TestbenchSignalValue::Integer(value)))
        .collect();
    for (key, value) in typed_overrides {
        merged.insert(key.clone(), value.clone());
    }
    encode_frame_typed_signals(frame, &merged)
}

/// Packs configured typed signal values (`integer`, `float32`, `uint8_n`, `boolean`)
/// into a CAN / CAN FD wire payload matching `runtime/bsw/comm/Com/src/Com.c`.
pub fn encode_frame_typed_signals(
    frame: &TestbenchFrame,
    overrides: &BTreeMap<String, TestbenchSignalValue>,
) -> Result<Vec<u8>, LocalizedText> {
    let wire_len = round_up_wire_length(
        frame.fd || frame.dlc > 8,
        usize::from(frame.dlc).max(usize::from(frame.frame_offset) + usize::from(frame.pdu_length)),
    )?;
    let mut payload = vec![0u8; wire_len];
    let pdu_start = usize::from(frame.frame_offset);
    let pdu_end = (pdu_start + usize::from(frame.pdu_length)).min(wire_len);
    for byte in &mut payload[pdu_start..pdu_end] {
        *byte = frame.unused_byte;
    }

    for sig in &frame.signals {
        let override_val = overrides.get(&sig.id).or_else(|| overrides.get(&sig.name));
        let kind = effective_signal_kind(sig);
        match kind {
            TestbenchSignalKind::Float32 => {
                let float_val = match override_val {
                    None => {
                        let initial = sig
                            .initial_float
                            .unwrap_or_else(|| f32::from_bits(sig.initial_value as u32));
                        if !initial.is_finite() {
                            return Err(crate::product_message!(
                                "backend.testbench.signal_invalid_float",
                                "signal" => &sig.name,
                                "value" => format_f32_display(initial)
                            ));
                        }
                        initial
                    }
                    Some(TestbenchSignalValue::Float32(v)) => {
                        if !v.is_finite() {
                            return Err(crate::product_message!(
                                "backend.testbench.signal_invalid_float",
                                "signal" => &sig.name,
                                "value" => v.to_string()
                            ));
                        }
                        let f = *v as f32;
                        if !f.is_finite() {
                            return Err(crate::product_message!(
                                "backend.testbench.signal_invalid_float",
                                "signal" => &sig.name,
                                "value" => v.to_string()
                            ));
                        }
                        f
                    }
                    Some(_) => {
                        return Err(crate::product_message!(
                            "backend.testbench.signal_type_mismatch",
                            "signal" => &sig.name,
                            "expected" => "float32"
                        ));
                    }
                };
                let bits = u64::from(float_val.to_bits());
                pack_scalar_bits(
                    &mut payload,
                    pdu_start,
                    sig.start_bit,
                    32,
                    sig.big_endian,
                    bits,
                );
            }
            TestbenchSignalKind::Uint8N => {
                let expected_bytes = usize::from(sig.bit_length / 8);
                if !sig.bit_length.is_multiple_of(8)
                    || !sig.start_bit.is_multiple_of(8)
                    || !(1..=64).contains(&expected_bytes)
                {
                    return Err(crate::product_message!(
                        "backend.testbench.signal_byte_length_mismatch",
                        "signal" => &sig.name,
                        "expected" => expected_bytes,
                        "actual" => 0usize
                    ));
                }
                let bytes = match override_val {
                    None => resolve_initial_uint8_n(sig),
                    Some(TestbenchSignalValue::Uint8N(hex_str)) => parse_hex_bytes(hex_str)?,
                    Some(_) => {
                        return Err(crate::product_message!(
                            "backend.testbench.signal_type_mismatch",
                            "signal" => &sig.name,
                            "expected" => "uint8_n"
                        ));
                    }
                };
                if bytes.len() != expected_bytes {
                    return Err(crate::product_message!(
                        "backend.testbench.signal_byte_length_mismatch",
                        "signal" => &sig.name,
                        "expected" => expected_bytes,
                        "actual" => bytes.len()
                    ));
                }
                let byte_offset = pdu_start + usize::from(sig.start_bit / 8);
                let byte_end = byte_offset + expected_bytes;
                if byte_end > wire_len {
                    return Err(crate::product_message!(
                        "backend.testbench.invalid_dlc",
                        "length" => byte_end
                    ));
                }
                payload[byte_offset..byte_end].copy_from_slice(&bytes);
            }
            TestbenchSignalKind::Boolean => {
                let flag = match override_val {
                    None => sig.initial_value != 0,
                    Some(TestbenchSignalValue::Boolean(b)) => *b,
                    Some(TestbenchSignalValue::Integer(0)) => false,
                    Some(TestbenchSignalValue::Integer(1)) => true,
                    Some(TestbenchSignalValue::Integer(v)) => {
                        return Err(crate::product_message!(
                            "backend.testbench.signal_out_of_range",
                            "signal" => &sig.name,
                            "value" => *v,
                            "min" => 0i64,
                            "max" => 1i64
                        ));
                    }
                    Some(_) => {
                        return Err(crate::product_message!(
                            "backend.testbench.signal_type_mismatch",
                            "signal" => &sig.name,
                            "expected" => "boolean"
                        ));
                    }
                };
                let bit_length = sig.bit_length.clamp(1, 32);
                pack_scalar_bits(
                    &mut payload,
                    pdu_start,
                    sig.start_bit,
                    bit_length,
                    sig.big_endian,
                    u64::from(flag),
                );
            }
            TestbenchSignalKind::Integer => {
                let value = match override_val {
                    None => sig.initial_value,
                    Some(TestbenchSignalValue::Integer(v)) => *v,
                    Some(_) => {
                        return Err(crate::product_message!(
                            "backend.testbench.signal_type_mismatch",
                            "signal" => &sig.name,
                            "expected" => &sig.native_type
                        ));
                    }
                };
                if value < sig.min_value || value > sig.max_value {
                    return Err(crate::product_message!(
                        "backend.testbench.signal_out_of_range",
                        "signal" => &sig.name,
                        "value" => value,
                        "min" => sig.min_value,
                        "max" => sig.max_value
                    ));
                }
                let width = u32::from(sig.bit_length.clamp(1, 32));
                let mask: u64 = if width == 32 {
                    u64::from(u32::MAX)
                } else {
                    (1u64 << width) - 1
                };
                let encoded = (value as u64) & mask;
                pack_scalar_bits(
                    &mut payload,
                    pdu_start,
                    sig.start_bit,
                    sig.bit_length,
                    sig.big_endian,
                    encoded,
                );
            }
        }
    }
    Ok(payload)
}

/// Unpacks all configured signals of `frame` from a CAN / CAN FD wire payload,
/// matching `runtime/bsw/comm/Com/src/Com.c` (`Com_Unpack`, `Com_Extend`, `Com_Signed`).
pub fn decode_frame_signals(
    frame: &TestbenchFrame,
    payload: &[u8],
    epoch_ms: u64,
) -> Vec<DecodedSignalValue> {
    let pdu_start = usize::from(frame.frame_offset);
    let mut decoded = Vec::with_capacity(frame.signals.len());
    for sig in &frame.signals {
        let kind = effective_signal_kind(sig);
        match kind {
            TestbenchSignalKind::Uint8N => {
                if !sig.bit_length.is_multiple_of(8) || !sig.start_bit.is_multiple_of(8) {
                    continue;
                }
                let byte_len = usize::from(sig.bit_length / 8);
                if byte_len == 0 {
                    continue;
                }
                let byte_offset = pdu_start + usize::from(sig.start_bit / 8);
                let Some(slice) = payload.get(byte_offset..byte_offset + byte_len) else {
                    continue;
                };
                let hex = format_hex_spaced(slice);
                decoded.push(DecodedSignalValue {
                    signal_id: sig.id.clone(),
                    signal_name: sig.name.clone(),
                    frame_id: frame.id.clone(),
                    frame_name: frame.name.clone(),
                    channel_id: frame.channel_id,
                    channel_name: frame.channel_name.clone(),
                    direction: frame.direction,
                    signal_kind: kind,
                    signal_group: sig.signal_group.clone(),
                    raw_value: 0,
                    float_value: None,
                    bytes_hex: Some(hex.clone()),
                    bool_value: None,
                    display_value: hex.clone(),
                    hex_value: hex,
                    native_type: sig.native_type.clone(),
                    updated_epoch_ms: epoch_ms,
                });
            }
            TestbenchSignalKind::Float32 => {
                let Some(raw) =
                    unpack_scalar_bits(payload, pdu_start, sig.start_bit, 32, sig.big_endian)
                else {
                    continue;
                };
                let float_val = f32::from_bits(raw);
                decoded.push(DecodedSignalValue {
                    signal_id: sig.id.clone(),
                    signal_name: sig.name.clone(),
                    frame_id: frame.id.clone(),
                    frame_name: frame.name.clone(),
                    channel_id: frame.channel_id,
                    channel_name: frame.channel_name.clone(),
                    direction: frame.direction,
                    signal_kind: kind,
                    signal_group: sig.signal_group.clone(),
                    raw_value: i64::from(raw),
                    float_value: float_val.is_finite().then_some(float_val),
                    bytes_hex: None,
                    bool_value: None,
                    display_value: format_f32_display(float_val),
                    hex_value: format!("0x{raw:08X}"),
                    native_type: sig.native_type.clone(),
                    updated_epoch_ms: epoch_ms,
                });
            }
            TestbenchSignalKind::Boolean => {
                let bit_length = sig.bit_length.clamp(1, 32);
                let Some(raw) = unpack_scalar_bits(
                    payload,
                    pdu_start,
                    sig.start_bit,
                    bit_length,
                    sig.big_endian,
                ) else {
                    continue;
                };
                let width = u32::from(bit_length);
                let mask: u32 = if width == 32 {
                    u32::MAX
                } else {
                    (1u32 << width) - 1
                };
                let raw_masked = raw & mask;
                let flag = raw_masked != 0;
                let hex_digits = (usize::from(bit_length).div_ceil(4)).max(2);
                decoded.push(DecodedSignalValue {
                    signal_id: sig.id.clone(),
                    signal_name: sig.name.clone(),
                    frame_id: frame.id.clone(),
                    frame_name: frame.name.clone(),
                    channel_id: frame.channel_id,
                    channel_name: frame.channel_name.clone(),
                    direction: frame.direction,
                    signal_kind: kind,
                    signal_group: sig.signal_group.clone(),
                    raw_value: i64::from(flag),
                    float_value: None,
                    bytes_hex: None,
                    bool_value: Some(flag),
                    display_value: if flag { "TRUE" } else { "FALSE" }.into(),
                    hex_value: format!("0x{raw_masked:0width$X}", width = hex_digits),
                    native_type: sig.native_type.clone(),
                    updated_epoch_ms: epoch_ms,
                });
            }
            TestbenchSignalKind::Integer => {
                let Some(raw) = unpack_scalar_bits(
                    payload,
                    pdu_start,
                    sig.start_bit,
                    sig.bit_length,
                    sig.big_endian,
                ) else {
                    continue;
                };
                let width = u32::from(sig.bit_length.clamp(1, 32));
                let mask: u32 = if width == 32 {
                    u32::MAX
                } else {
                    (1u32 << width) - 1
                };
                let raw_masked = raw & mask;
                let value = if sig.signed && raw_masked > (mask >> 1) {
                    let extended = raw_masked | !mask;
                    i64::from(extended as i32)
                } else {
                    i64::from(raw_masked)
                };
                let hex_digits = (usize::from(sig.bit_length).div_ceil(4)).max(2);
                decoded.push(DecodedSignalValue {
                    signal_id: sig.id.clone(),
                    signal_name: sig.name.clone(),
                    frame_id: frame.id.clone(),
                    frame_name: frame.name.clone(),
                    channel_id: frame.channel_id,
                    channel_name: frame.channel_name.clone(),
                    direction: frame.direction,
                    signal_kind: kind,
                    signal_group: sig.signal_group.clone(),
                    raw_value: value,
                    float_value: None,
                    bytes_hex: None,
                    bool_value: None,
                    display_value: value.to_string(),
                    hex_value: format!("0x{raw_masked:0width$X}", width = hex_digits),
                    native_type: sig.native_type.clone(),
                    updated_epoch_ms: epoch_ms,
                });
            }
        }
    }
    decoded
}

pub fn parse_hex_bytes(input: &str) -> Result<Vec<u8>, LocalizedText> {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed == "-" {
        return Ok(Vec::new());
    }
    let mut out = Vec::with_capacity(trimmed.len() / 2);
    for token in trimmed.split(|c: char| c.is_whitespace() || matches!(c, ',' | '-' | ':' | ';')) {
        if token.is_empty() {
            continue;
        }
        let hex_part = token
            .strip_prefix("0x")
            .or_else(|| token.strip_prefix("0X"))
            .unwrap_or(token);
        if hex_part.is_empty() || !hex_part.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(crate::product_message!(
                "backend.testbench.invalid_hex",
                "detail" => token
            ));
        }
        if !hex_part.len().is_multiple_of(2) {
            return Err(crate::product_message!(
                "backend.testbench.invalid_hex",
                "detail" => format!("{token} (odd number of hex digits)")
            ));
        }
        for pair in hex_part.as_bytes().as_chunks::<2>().0 {
            let s = std::str::from_utf8(pair).map_err(|error| {
                crate::product_message!("backend.testbench.invalid_hex", "detail" => error.to_string())
            })?;
            let val = u8::from_str_radix(s, 16).map_err(
                |_| crate::product_message!("backend.testbench.invalid_hex", "detail" => s),
            )?;
            out.push(val);
        }
    }
    Ok(out)
}

pub fn format_hex_spaced(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return "-".into();
    }
    let mut out = String::with_capacity(bytes.len() * 3 - 1);
    for (idx, b) in bytes.iter().enumerate() {
        if idx > 0 {
            out.push(' ');
        }
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02X}");
    }
    out
}

pub fn format_hex_lower(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return "-".into();
    }
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}
