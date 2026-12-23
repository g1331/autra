use encoding_rs::{GB18030, WINDOWS_1252};
use std::borrow::Cow;

/// Decode DBC or LDF text (UTF-8 / BOM -> GB18030 -> Windows-1252) without
/// changing the source bytes used for import identity.
pub fn decode(bytes: &[u8]) -> Cow<'_, str> {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Cow::Borrowed(text.strip_prefix('\u{feff}').unwrap_or(text));
    }

    // CP1252 °C and µs also form legal GBK pairs. Prefer the unit reading when
    // these isolated symbols are the only non-ASCII bytes in the file.
    let units_only = bytes.iter().enumerate().all(|(i, byte)| {
        byte.is_ascii()
            || (matches!(byte, 0xb0 | 0xb5) && bytes.get(i + 1).is_none_or(u8::is_ascii))
    });
    if !units_only
        && let Some(text) = GB18030.decode_without_bom_handling_and_without_replacement(bytes)
    {
        return text;
    }
    WINDOWS_1252.decode_without_bom_handling(bytes).0
}

#[test]
fn isolated_windows_units_are_not_gbk_characters() {
    assert_eq!(decode(b"\"\xb0C\" \"\xb5s\""), "\"°C\" \"µs\"");
}
