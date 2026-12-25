use encoding_rs::{BIG5, GB18030, SHIFT_JIS, UTF_16BE, UTF_16LE, WINDOWS_1252};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;

/// Supported text encodings for DBC and LDF network description files.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum NetworkTextEncoding {
    #[default]
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "utf-8")]
    Utf8,
    #[serde(rename = "gb18030")]
    Gb18030,
    #[serde(rename = "utf-16le")]
    Utf16Le,
    #[serde(rename = "utf-16be")]
    Utf16Be,
    #[serde(rename = "windows-1252")]
    Windows1252,
    #[serde(rename = "shift_jis")]
    ShiftJis,
    #[serde(rename = "big5")]
    Big5,
}

impl NetworkTextEncoding {
    /// Canonical wire/CLI identifier for this encoding.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Utf8 => "utf-8",
            Self::Gb18030 => "gb18030",
            Self::Utf16Le => "utf-16le",
            Self::Utf16Be => "utf-16be",
            Self::Windows1252 => "windows-1252",
            Self::ShiftJis => "shift_jis",
            Self::Big5 => "big5",
        }
    }

    /// Parse a user/CLI encoding name or common alias (case-insensitive).
    pub fn parse_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "" | "auto" => Some(Self::Auto),
            "utf-8" | "utf8" => Some(Self::Utf8),
            "gb18030" | "gbk" | "gb2312" | "cp936" => Some(Self::Gb18030),
            "utf-16le" | "utf16le" | "utf-16-le" => Some(Self::Utf16Le),
            "utf-16be" | "utf16be" | "utf-16-be" => Some(Self::Utf16Be),
            "windows-1252" | "cp1252" | "latin1" | "iso-8859-1" => Some(Self::Windows1252),
            "shift_jis" | "shift-jis" | "sjis" | "cp932" => Some(Self::ShiftJis),
            "big5" | "cp950" => Some(Self::Big5),
            _ => None,
        }
    }
}

/// Decoded network description text paired with the concrete encoding that was applied.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DecodedNetworkText<'a> {
    pub text: Cow<'a, str>,
    pub encoding: NetworkTextEncoding,
}

/// Decode DBC or LDF text using automatic detection (UTF-8/BOM -> UTF-16 LE/BE ->
/// tolerant GB18030 -> Windows-1252) without changing the source bytes used for import identity.
pub fn decode(bytes: &[u8]) -> Cow<'_, str> {
    decode_with_encoding(bytes, NetworkTextEncoding::Auto).text
}

/// Decode DBC or LDF text using either automatic detection or an explicit encoding override.
pub fn decode_with_encoding(bytes: &[u8], encoding: NetworkTextEncoding) -> DecodedNetworkText<'_> {
    match encoding {
        NetworkTextEncoding::Auto => decode_auto(bytes),
        NetworkTextEncoding::Utf8 => {
            let body = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
            let text = match std::str::from_utf8(body) {
                Ok(valid) => Cow::Borrowed(valid.strip_prefix('\u{feff}').unwrap_or(valid)),
                Err(_) => String::from_utf8_lossy(body),
            };
            DecodedNetworkText {
                text,
                encoding: NetworkTextEncoding::Utf8,
            }
        }
        NetworkTextEncoding::Utf16Le => {
            let body = bytes.strip_prefix(&[0xFF, 0xFE]).unwrap_or(bytes);
            let (text, _) = UTF_16LE.decode_without_bom_handling(body);
            DecodedNetworkText {
                text,
                encoding: NetworkTextEncoding::Utf16Le,
            }
        }
        NetworkTextEncoding::Utf16Be => {
            let body = bytes.strip_prefix(&[0xFE, 0xFF]).unwrap_or(bytes);
            let (text, _) = UTF_16BE.decode_without_bom_handling(body);
            DecodedNetworkText {
                text,
                encoding: NetworkTextEncoding::Utf16Be,
            }
        }
        NetworkTextEncoding::Gb18030 => DecodedNetworkText {
            text: decode_gb18030_tolerant(bytes),
            encoding: NetworkTextEncoding::Gb18030,
        },
        NetworkTextEncoding::Windows1252 => DecodedNetworkText {
            text: WINDOWS_1252.decode_without_bom_handling(bytes).0,
            encoding: NetworkTextEncoding::Windows1252,
        },
        NetworkTextEncoding::ShiftJis => DecodedNetworkText {
            text: SHIFT_JIS.decode_without_bom_handling(bytes).0,
            encoding: NetworkTextEncoding::ShiftJis,
        },
        NetworkTextEncoding::Big5 => DecodedNetworkText {
            text: BIG5.decode_without_bom_handling(bytes).0,
            encoding: NetworkTextEncoding::Big5,
        },
    }
}

fn decode_auto(bytes: &[u8]) -> DecodedNetworkText<'_> {
    // 1. Explicit BOMs (UTF-8, UTF-16 LE, UTF-16 BE).
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF])
        && let Ok(text) = std::str::from_utf8(rest)
    {
        return DecodedNetworkText {
            text: Cow::Borrowed(text),
            encoding: NetworkTextEncoding::Utf8,
        };
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let (text, _) = UTF_16LE.decode_without_bom_handling(rest);
        return DecodedNetworkText {
            text,
            encoding: NetworkTextEncoding::Utf16Le,
        };
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let (text, _) = UTF_16BE.decode_without_bom_handling(rest);
        return DecodedNetworkText {
            text,
            encoding: NetworkTextEncoding::Utf16Be,
        };
    }

    // 2. BOM-less UTF-16 LE / BE heuristic before strict UTF-8, because ASCII-only
    //    UTF-16 bytes (`[ascii, 0x00]` / `[0x00, ascii]`) are all <= 0x7F and would
    //    otherwise be misclassified as UTF-8 containing embedded NUL bytes.
    if bytes.contains(&0)
        && let Some(detected) = detect_bomless_utf16(bytes)
    {
        return detected;
    }

    // 3. Strict UTF-8 (including pure ASCII).
    if let Ok(text) = std::str::from_utf8(bytes) {
        return DecodedNetworkText {
            text: Cow::Borrowed(text.strip_prefix('\u{feff}').unwrap_or(text)),
            encoding: NetworkTextEncoding::Utf8,
        };
    }

    // 4. Score GB18030 vs Western European Windows-1252.
    let stats = analyze_gb18030_candidate(bytes);
    let cjk_signal = stats.strong_cjk + stats.cjk_punct;
    let prefer_gb18030 = cjk_signal > 0
        && stats.latin1_word_embedded <= cjk_signal.saturating_mul(2)
        && cjk_signal >= stats.unknown_invalid;

    if prefer_gb18030 {
        let text = if stats.isolated_units == 0
            && stats.unknown_invalid == 0
            && let Some(strict) = GB18030.decode_without_bom_handling_and_without_replacement(bytes)
        {
            strict
        } else {
            decode_gb18030_tolerant(bytes)
        };
        return DecodedNetworkText {
            text,
            encoding: NetworkTextEncoding::Gb18030,
        };
    }

    DecodedNetworkText {
        text: WINDOWS_1252.decode_without_bom_handling(bytes).0,
        encoding: NetworkTextEncoding::Windows1252,
    }
}

fn detect_bomless_utf16(bytes: &[u8]) -> Option<DecodedNetworkText<'_>> {
    let pairs = bytes.len() / 2;
    if pairs < 4 {
        return None;
    }
    let mut le_ascii_pairs = 0usize;
    let mut be_ascii_pairs = 0usize;
    for &[even, odd] in bytes.as_chunks::<2>().0 {
        if even != 0 && even.is_ascii() && odd == 0 {
            le_ascii_pairs += 1;
        } else if even == 0 && odd != 0 && odd.is_ascii() {
            be_ascii_pairs += 1;
        }
    }
    let min_pairs = (pairs * 3).div_ceil(10).max(4);
    if le_ascii_pairs >= min_pairs && le_ascii_pairs > be_ascii_pairs.saturating_mul(4) {
        let (text, had_errors) = UTF_16LE.decode_without_bom_handling(bytes);
        if !had_errors || text.chars().filter(|&c| c == '\u{FFFD}').count() * 10 < pairs {
            return Some(DecodedNetworkText {
                text,
                encoding: NetworkTextEncoding::Utf16Le,
            });
        }
    }
    if be_ascii_pairs >= min_pairs && be_ascii_pairs > le_ascii_pairs.saturating_mul(4) {
        let (text, had_errors) = UTF_16BE.decode_without_bom_handling(bytes);
        if !had_errors || text.chars().filter(|&c| c == '\u{FFFD}').count() * 10 < pairs {
            return Some(DecodedNetworkText {
                text,
                encoding: NetworkTextEncoding::Utf16Be,
            });
        }
    }
    None
}

#[derive(Default)]
struct Gb18030Stats {
    strong_cjk: usize,
    cjk_punct: usize,
    latin1_word_embedded: usize,
    isolated_units: usize,
    unknown_invalid: usize,
}

fn is_unit_delimiter(byte: Option<u8>) -> bool {
    byte.is_none_or(|b| !b.is_ascii_alphanumeric())
}

/// Returns true when `bytes[i]` is a common Windows-1252 engineering symbol
/// (e.g. `°C`, `°F`, `µs`, `µA`, `°`, `±`, `²`, `³`, `×`, `©`, `®`) that would
/// otherwise either fail strict GB18030 or swallow the following ASCII unit letter.
fn is_isolated_latin1_unit(bytes: &[u8], i: usize) -> bool {
    let b0 = bytes[i];
    let b1 = bytes.get(i + 1).copied();
    let b2 = bytes.get(i + 2).copied();
    match b0 {
        // Degree symbol `°`: `°C`, `°F`, or followed by non-GBK-trail delimiter/EOF (`° `, `°"`, `°/s`).
        0xB0 => {
            (matches!(b1, Some(b'C' | b'F')) && is_unit_delimiter(b2))
                || b1.is_none_or(|b| b < 0x40)
        }
        // Micro sign `µ`: `µs`, `µA`, `µV`, `µm`, `µg`, `µl`, `µF`, `µH`, `µW`, or delimiter/EOF.
        0xB5 => {
            (matches!(
                b1,
                Some(b's' | b'A' | b'V' | b'm' | b'g' | b'l' | b'F' | b'H' | b'W')
            ) && is_unit_delimiter(b2))
                || b1.is_none_or(|b| b < 0x40)
        }
        // `±`, `²`, `³`, `×`, `©`, `®` followed by EOF or non-GBK-trail byte (< 0x40).
        0xB1 | 0xB2 | 0xB3 | 0xD7 | 0xA9 | 0xAE => b1.is_none_or(|b| b < 0x40),
        _ => false,
    }
}

fn is_win1252_latin_letter(b: u8) -> bool {
    (0xC0..=0xFF).contains(&b) && !matches!(b, 0xD7 | 0xF7)
        || matches!(b, 0x8A | 0x8C | 0x8E | 0x9A | 0x9C | 0x9E | 0x9F)
}

fn is_gb_valid_pair(slice: &[u8]) -> bool {
    slice.len() == 2
        && GB18030
            .decode_without_bom_handling_and_without_replacement(slice)
            .is_some()
}

fn is_gb_valid_quad(slice: &[u8]) -> bool {
    slice.len() == 4
        && GB18030
            .decode_without_bom_handling_and_without_replacement(slice)
            .is_some()
}

fn analyze_gb18030_candidate(bytes: &[u8]) -> Gb18030Stats {
    let mut stats = Gb18030Stats::default();
    let mut i = 0usize;
    while i < bytes.len() {
        let b0 = bytes[i];
        if b0 < 0x80 {
            i += 1;
            continue;
        }
        if is_isolated_latin1_unit(bytes, i) {
            stats.isolated_units += 1;
            i += 1;
            continue;
        }
        if i + 2 <= bytes.len() && is_gb_valid_pair(&bytes[i..i + 2]) {
            let b1 = bytes[i + 1];
            let prev_is_ascii_alpha = i > 0 && bytes[i - 1].is_ascii_alphabetic();
            let next_is_ascii_lower = bytes.get(i + 2).is_some_and(u8::is_ascii_lowercase);
            if b1 >= 0xA1 && (0xB0..=0xF7).contains(&b0) {
                // Distinguish real Chinese runs from solitary Western European pairs
                // embedded inside an ASCII word (e.g. German "Größe" -> r + 0xF6 0xDF + e).
                let solitary_in_latin_word = prev_is_ascii_alpha
                    && next_is_ascii_lower
                    && is_win1252_latin_letter(b0)
                    && is_win1252_latin_letter(b1);
                if solitary_in_latin_word {
                    stats.latin1_word_embedded += 1;
                } else {
                    stats.strong_cjk += 1;
                }
            } else if b1 >= 0xA1 && (0xA1..=0xA9).contains(&b0) {
                stats.cjk_punct += 1;
            } else if b1 >= 0x80 && (0x81..=0xA0).contains(&b0) {
                stats.strong_cjk += 1;
            } else if b1 < 0x80 && is_win1252_latin_letter(b0) && b1.is_ascii_alphabetic() {
                stats.latin1_word_embedded += 1;
            }
            i += 2;
            continue;
        }
        if i + 4 <= bytes.len() && is_gb_valid_quad(&bytes[i..i + 4]) {
            stats.strong_cjk += 1;
            i += 4;
            continue;
        }
        if is_win1252_latin_letter(b0) {
            stats.latin1_word_embedded += 1;
        }
        stats.unknown_invalid += 1;
        i += 1;
    }
    stats
}

fn decode_single_fallback_byte(b: u8) -> char {
    // Unmapped C1 control bytes in Windows-1252 produce U+FFFD rather than raw control chars.
    if matches!(b, 0x81 | 0x8D | 0x8F | 0x90 | 0x9D) {
        return '\u{FFFD}';
    }
    let slice = [b];
    let (decoded, _) = WINDOWS_1252.decode_without_bom_handling(&slice);
    decoded.chars().next().unwrap_or('\u{FFFD}')
}

fn decode_gb18030_tolerant(bytes: &[u8]) -> Cow<'_, str> {
    let mut out = String::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        let b0 = bytes[i];
        if b0 < 0x80 {
            out.push(char::from(b0));
            i += 1;
            continue;
        }
        if is_isolated_latin1_unit(bytes, i) {
            out.push(decode_single_fallback_byte(b0));
            i += 1;
            continue;
        }
        if i + 2 <= bytes.len()
            && let Some(ch) =
                GB18030.decode_without_bom_handling_and_without_replacement(&bytes[i..i + 2])
        {
            out.push_str(&ch);
            i += 2;
            continue;
        }
        if i + 4 <= bytes.len()
            && let Some(ch) =
                GB18030.decode_without_bom_handling_and_without_replacement(&bytes[i..i + 4])
        {
            out.push_str(&ch);
            i += 4;
            continue;
        }
        out.push(decode_single_fallback_byte(b0));
        i += 1;
    }
    Cow::Owned(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolated_windows_units_are_not_gbk_characters() {
        let res = decode_with_encoding(b"\"\xb0C\" \"\xb5s\"", NetworkTextEncoding::Auto);
        assert_eq!(res.encoding, NetworkTextEncoding::Windows1252);
        assert_eq!(res.text, "\"°C\" \"µs\"");
    }

    #[test]
    fn strict_utf8_with_and_without_bom() {
        let plain = "CM_ BO_ 256 \"电机状态\";";
        let res = decode_with_encoding(plain.as_bytes(), NetworkTextEncoding::Auto);
        assert_eq!(res.encoding, NetworkTextEncoding::Utf8);
        assert_eq!(res.text, plain);

        let mut with_bom = vec![0xEF, 0xBB, 0xBF];
        with_bom.extend_from_slice(plain.as_bytes());
        let res_bom = decode_with_encoding(&with_bom, NetworkTextEncoding::Auto);
        assert_eq!(res_bom.encoding, NetworkTextEncoding::Utf8);
        assert_eq!(res_bom.text, plain);
    }

    #[test]
    fn utf16_le_and_be_with_and_without_bom() {
        let src = "VERSION \"\"\nBU_: ECU\nBO_ 256 Motor: 8 ECU\nCM_ BO_ 256 \"电机实时状态\";\n";

        let mut le_bom = vec![0xFF, 0xFE];
        for unit in src.encode_utf16() {
            le_bom.extend_from_slice(&unit.to_le_bytes());
        }
        let dec_le_bom = decode_with_encoding(&le_bom, NetworkTextEncoding::Auto);
        assert_eq!(dec_le_bom.encoding, NetworkTextEncoding::Utf16Le);
        assert_eq!(dec_le_bom.text, src);

        let dec_le_nobom = decode_with_encoding(&le_bom[2..], NetworkTextEncoding::Auto);
        assert_eq!(dec_le_nobom.encoding, NetworkTextEncoding::Utf16Le);
        assert_eq!(dec_le_nobom.text, src);

        let mut be_bom = vec![0xFE, 0xFF];
        for unit in src.encode_utf16() {
            be_bom.extend_from_slice(&unit.to_be_bytes());
        }
        let dec_be_bom = decode_with_encoding(&be_bom, NetworkTextEncoding::Auto);
        assert_eq!(dec_be_bom.encoding, NetworkTextEncoding::Utf16Be);
        assert_eq!(dec_be_bom.text, src);

        let dec_be_nobom = decode_with_encoding(&be_bom[2..], NetworkTextEncoding::Auto);
        assert_eq!(dec_be_nobom.encoding, NetworkTextEncoding::Utf16Be);
        assert_eq!(dec_be_nobom.text, src);
    }

    #[test]
    fn ascii_only_bomless_utf16_le_and_be_auto_detect_without_nul_bytes() {
        let src = "VERSION \"\"\nNS_ :\nBS_:\nBU_: ECU Sensor\n\nBO_ 256 Motor: 8 Sensor\n SG_ Speed : 0|16@1+ (0.1,0) [0|6553.5] \"rpm\" ECU\n";
        assert!(src.is_ascii());

        let le_nobom: Vec<u8> = src.encode_utf16().flat_map(u16::to_le_bytes).collect();
        // Raw bytes are all <= 0x7F so std::str::from_utf8 succeeds on them, yet auto-detect
        // must classify them as UTF-16 LE rather than UTF-8 with embedded NULs.
        assert!(std::str::from_utf8(&le_nobom).is_ok());
        let dec_le = decode_with_encoding(&le_nobom, NetworkTextEncoding::Auto);
        assert_eq!(dec_le.encoding, NetworkTextEncoding::Utf16Le);
        assert_eq!(dec_le.text, src);
        assert!(!dec_le.text.contains('\0'));

        let be_nobom: Vec<u8> = src.encode_utf16().flat_map(u16::to_be_bytes).collect();
        assert!(std::str::from_utf8(&be_nobom).is_ok());
        let dec_be = decode_with_encoding(&be_nobom, NetworkTextEncoding::Auto);
        assert_eq!(dec_be.encoding, NetworkTextEncoding::Utf16Be);
        assert_eq!(dec_be.text, src);
        assert!(!dec_be.text.contains('\0'));
    }

    #[test]
    fn clean_gbk_and_mixed_gbk_with_latin1_units_and_stray_bytes() {
        let clean_src = "CM_ BO_ 256 \"电机状态\";\nCM_ SG_ 256 Mode \"工作模式\";\nVAL_ 256 Mode 0 \"关闭\" 1 \"开启\";\n";
        let (gbk_bytes, _, _) = GB18030.encode(clean_src);
        let clean_dec = decode_with_encoding(&gbk_bytes, NetworkTextEncoding::Auto);
        assert_eq!(clean_dec.encoding, NetworkTextEncoding::Gb18030);
        assert_eq!(clean_dec.text, clean_src);

        // Mixed real-world GBK DBC: valid GBK Chinese comments + Latin-1 °C / µs / stray 0xB0 / stray 0x81 control byte.
        let mut mixed = Vec::new();
        mixed.extend_from_slice(b"SG_ Temp : 0|8@1+ (1,-40) [-40|215] \"\xb0C\" ECU\n");
        mixed.extend_from_slice(b"SG_ Delay : 8|8@1+ (1,0) [0|255] \"\xb5s\" ECU\n");
        let (cn_comment, _, _) = GB18030.encode("CM_ BO_ 256 \"电机温度保护 ");
        mixed.extend_from_slice(&cn_comment);
        mixed.extend_from_slice(b"90\xb0 \xb1");
        mixed.extend_from_slice(b" 5\xb0C ");
        mixed.push(0x81); // unmapped stray byte
        mixed.extend_from_slice(b"\";\n");

        let mixed_dec = decode_with_encoding(&mixed, NetworkTextEncoding::Auto);
        assert_eq!(mixed_dec.encoding, NetworkTextEncoding::Gb18030);
        assert!(mixed_dec.text.contains("\"°C\""), "got: {}", mixed_dec.text);
        assert!(mixed_dec.text.contains("\"µs\""), "got: {}", mixed_dec.text);
        assert!(
            mixed_dec.text.contains("电机温度保护 90° ± 5°C \u{FFFD}"),
            "got: {}",
            mixed_dec.text
        );
    }

    #[test]
    fn genuine_german_and_french_windows_1252_stay_windows_1252() {
        let german = "CM_ BO_ 256 \"Motortemperatur größer 90 °C, Ölfüllstand prüfen\";\nCM_ SG_ 256 Temp \"Änderung für Straße\";\n";
        let (de_bytes, _, _) = WINDOWS_1252.encode(german);
        let de_dec = decode_with_encoding(&de_bytes, NetworkTextEncoding::Auto);
        assert_eq!(de_dec.encoding, NetworkTextEncoding::Windows1252);
        assert_eq!(de_dec.text, german);

        let french = "CM_ BO_ 256 \"Température élevée à 80°C, vérifier l'état\";\n";
        let (fr_bytes, _, _) = WINDOWS_1252.encode(french);
        let fr_dec = decode_with_encoding(&fr_bytes, NetworkTextEncoding::Auto);
        assert_eq!(fr_dec.encoding, NetworkTextEncoding::Windows1252);
        assert_eq!(fr_dec.text, french);
    }

    #[test]
    fn explicit_encoding_overrides_shift_jis_big5_and_gb18030() {
        let jp = "CM_ BO_ 256 \"モータ状態\";";
        let (sjis_bytes, _, _) = SHIFT_JIS.encode(jp);
        let dec_jp = decode_with_encoding(&sjis_bytes, NetworkTextEncoding::ShiftJis);
        assert_eq!(dec_jp.encoding, NetworkTextEncoding::ShiftJis);
        assert_eq!(dec_jp.text, jp);

        let tw = "CM_ BO_ 256 \"馬達轉速監控\";";
        let (big5_bytes, _, _) = BIG5.encode(tw);
        let dec_tw = decode_with_encoding(&big5_bytes, NetworkTextEncoding::Big5);
        assert_eq!(dec_tw.encoding, NetworkTextEncoding::Big5);
        assert_eq!(dec_tw.text, tw);

        let cn = "CM_ BO_ 256 \"电机转速监控\";";
        let (gb_bytes, _, _) = GB18030.encode(cn);
        let dec_cn = decode_with_encoding(&gb_bytes, NetworkTextEncoding::Gb18030);
        assert_eq!(dec_cn.encoding, NetworkTextEncoding::Gb18030);
        assert_eq!(dec_cn.text, cn);
    }

    #[test]
    fn parse_str_accepts_canonical_names_and_aliases() {
        assert_eq!(
            NetworkTextEncoding::parse_str("auto"),
            Some(NetworkTextEncoding::Auto)
        );
        assert_eq!(
            NetworkTextEncoding::parse_str("UTF-8"),
            Some(NetworkTextEncoding::Utf8)
        );
        assert_eq!(
            NetworkTextEncoding::parse_str("gbk"),
            Some(NetworkTextEncoding::Gb18030)
        );
        assert_eq!(
            NetworkTextEncoding::parse_str("utf-16le"),
            Some(NetworkTextEncoding::Utf16Le)
        );
        assert_eq!(
            NetworkTextEncoding::parse_str("utf-16be"),
            Some(NetworkTextEncoding::Utf16Be)
        );
        assert_eq!(
            NetworkTextEncoding::parse_str("cp1252"),
            Some(NetworkTextEncoding::Windows1252)
        );
        assert_eq!(
            NetworkTextEncoding::parse_str("shift_jis"),
            Some(NetworkTextEncoding::ShiftJis)
        );
        assert_eq!(
            NetworkTextEncoding::parse_str("big5"),
            Some(NetworkTextEncoding::Big5)
        );
        assert_eq!(NetworkTextEncoding::parse_str("unknown-charset"), None);
    }
}
