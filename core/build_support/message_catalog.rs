//! Compile-time validation for the backend message catalog (`core/src/messages.json`).
use std::collections::{BTreeMap, BTreeSet};

fn is_identifier_start(byte: u8) -> bool {
    byte.is_ascii_alphabetic() || byte == b'_'
}

fn is_identifier_continue(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

fn is_identifier(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.first().copied().is_some_and(is_identifier_start)
        && bytes[1..].iter().copied().all(is_identifier_continue)
}

/// Extract `{{identifier}}` placeholders from a localized template while rejecting
/// malformed interpolations and unescaped single-brace `{identifier}` tokens.
pub fn extract_placeholders<'a>(
    locale: &str,
    key: &str,
    template: &'a str,
) -> Result<BTreeSet<&'a str>, String> {
    let bytes = template.as_bytes();
    let mut placeholders = BTreeSet::new();
    let mut index = 0;

    while index < bytes.len() {
        if bytes[index..].starts_with(b"{{") {
            let content_start = index + 2;
            let Some(offset) = template[content_start..].find("}}") else {
                return Err(format!(
                    "{locale}:{key}: unclosed placeholder starting at {:?}",
                    &template[index..]
                ));
            };
            let name = &template[content_start..content_start + offset];
            if !is_identifier(name) {
                return Err(format!(
                    "{locale}:{key}: invalid placeholder token {:?}",
                    &template[index..content_start + offset + 2]
                ));
            }
            placeholders.insert(name);
            index = content_start + offset + 2;
            continue;
        }

        if bytes[index] == b'{' {
            let mut end = index + 1;
            if end < bytes.len() && is_identifier_start(bytes[end]) {
                end += 1;
                while end < bytes.len() && is_identifier_continue(bytes[end]) {
                    end += 1;
                }
                if bytes.get(end) == Some(&b'}') {
                    let token = &template[index..=end];
                    let name = &template[index + 1..end];
                    return Err(format!(
                        "{locale}:{key}: unescaped single-brace placeholder {token}; use {{{{{name}}}}}"
                    ));
                }
            }
        }

        index += 1;
    }

    Ok(placeholders)
}

/// Validate the full `zh-CN` / `en` backend catalog, including placeholder syntax
/// and cross-locale placeholder-set parity.
pub fn validate_catalog(
    resources: &BTreeMap<String, BTreeMap<String, String>>,
) -> Result<(), String> {
    if resources.len() != 2 {
        return Err("unexpected backend catalog language".into());
    }
    let chinese = resources
        .get("zh-CN")
        .ok_or_else(|| "missing Chinese backend messages".to_string())?;
    let english = resources
        .get("en")
        .ok_or_else(|| "missing English backend messages".to_string())?;
    if chinese.keys().collect::<Vec<_>>() != english.keys().collect::<Vec<_>>() {
        return Err("backend catalog language keys differ".into());
    }

    for (key, english_template) in english {
        if !key.starts_with("backend.") {
            return Err(format!("namespace: {key}"));
        }
        let chinese_template = &chinese[key];
        if english_template.is_empty() || chinese_template.is_empty() {
            return Err(format!("empty: {key}"));
        }
        let zh_placeholders = extract_placeholders("zh-CN", key, chinese_template)?;
        let en_placeholders = extract_placeholders("en", key, english_template)?;
        if zh_placeholders != en_placeholders {
            return Err(format!(
                "placeholders mismatch for {key}: zh-CN={zh_placeholders:?}, en={en_placeholders:?}"
            ));
        }
    }

    Ok(())
}
