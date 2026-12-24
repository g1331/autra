//! Product messages keep their identity and parameters on the wire.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

#[path = "../../build_support/message_catalog.rs"]
mod message_catalog;

fn render_template(template: &str, params: &BTreeMap<String, String>) -> String {
    let mut rendered = String::new();
    let mut remaining = template;
    while let Some(start) = remaining.find("{{") {
        rendered.push_str(&remaining[..start]);
        let rest = &remaining[start + 2..];
        let end = rest.find("}}").expect("closed placeholder");
        let name = &rest[..end];
        let value = params
            .get(name)
            .unwrap_or_else(|| panic!("missing parameter {name:?} for template {template:?}"));
        rendered.push_str(value);
        remaining = &rest[end + 2..];
    }
    rendered.push_str(remaining);
    rendered
}

fn load_catalog() -> BTreeMap<String, BTreeMap<String, String>> {
    serde_json::from_str(include_str!("../../src/messages.json")).expect("valid messages.json")
}

#[test]
fn workspace_product_errors_keep_message_identity_on_the_wire() {
    let error = autosar_config_core::Workspace::open(Vec::new())
        .err()
        .unwrap();
    assert_eq!(
        serde_json::to_value(&error).unwrap(),
        serde_json::json!({
            "key": "backend.arxml.input_files_required",
            "params": {}
        })
    );
    assert_eq!(error.to_string(), "Select at least one .arxml file.");
}

#[test]
fn workspace_localized_path_parameters_preserve_user_bytes() {
    let scratch = Scratch::new();
    let path = scratch.0.join("用户-raw-evidence.txt");
    std::fs::write(&path, "<AUTOSAR/>").unwrap();
    let error = autosar_config_core::Workspace::open(vec![path.clone()])
        .err()
        .unwrap();
    let value = serde_json::to_value(&error).unwrap();
    assert_eq!(value["key"], "backend.arxml.unique_arxml_required");
    assert_eq!(
        value["params"]["path"],
        std::fs::canonicalize(&path).unwrap().display().to_string()
    );
    assert_eq!(std::fs::read(&path).unwrap(), b"<AUTOSAR/>");
}

#[test]
fn integration_diagnostics_keep_message_identity_and_source_evidence() {
    use autosar_config_core::integration::InputSource;
    let source = InputSource::new("用户/input.arxml", vec![0xff]).unwrap_err();
    let wire = serde_json::to_value(&source).unwrap();
    assert_eq!(wire["code"], "XML_ENCODING");
    assert_eq!(wire["file"], "用户/input.arxml");
    assert_eq!(wire["object"], "/");
    assert_eq!(
        wire["message"]["key"],
        "backend.integration.mod.input_not_utf8_xml"
    );
    assert!(
        wire["message"]["params"]["error"]
            .as_str()
            .unwrap()
            .contains("utf-8")
    );
    assert_eq!(
        wire["remedy"]["key"],
        "backend.integration.mod.convert_source_to_utf8_arxml"
    );
    assert!(wire["message"].get("english").is_none());

    let bytes = b"<AUTOSAR><!-- retained evidence --></AUTOSAR>".to_vec();
    let source = InputSource::new("用户/input.arxml", bytes.clone()).unwrap();
    let identity = source.sha256();
    let diagnostic = InputSource::new("../input.arxml", bytes.clone()).unwrap_err();
    let messages = autosar_config_core::message::LocalizedText::messages([
        diagnostic.message.clone(),
        diagnostic.remedy.clone(),
        autosar_config_core::message::LocalizedText::evidence("用户/<tool output>"),
    ]);
    let wire = serde_json::to_value(messages).unwrap();
    assert_eq!(
        wire[0]["key"],
        "backend.integration.mod.input_identity_relative_arxml_required"
    );
    assert_eq!(
        wire[1]["key"],
        "backend.integration.mod.use_unique_portable_relative_path"
    );
    assert_eq!(wire[2], "用户/<tool output>");
    assert_eq!(source.bytes(), bytes);
    assert_eq!(source.sha256(), identity);
}

#[test]
fn fixed_single_brace_templates_interpolate_in_both_locales() {
    let catalog = load_catalog();

    let layout_field = "CanIfTxPduCanIdType";
    let layout_message = autosar_config_core::product_message!(
        "backend.integration.communication.invalid_signal_layout_field",
        "field" => layout_field,
    );
    let layout_en = layout_message.to_string();
    assert_eq!(
        layout_en,
        format!("The signal layout contract rejects the configuration of {layout_field}.")
    );
    assert!(layout_en.contains(layout_field));
    assert!(!layout_en.contains("{field}"));

    let layout_zh = render_template(
        &catalog["zh-CN"]["backend.integration.communication.invalid_signal_layout_field"],
        &BTreeMap::from([("field".to_string(), layout_field.to_string())]),
    );
    assert_eq!(
        layout_zh,
        format!("信号布局契约不接受字段 {layout_field} 的配置。")
    );
    assert!(layout_zh.contains(layout_field));
    assert!(!layout_zh.contains("{field}"));

    let data_type = "/App/DataTypes/BrakePressure";
    let type_map_message = autosar_config_core::product_message!(
        "backend.integration.component.sr_unique_data_type_map_required",
        "type" => data_type,
    );
    let type_map_en = type_map_message.to_string();
    assert_eq!(
        type_map_en,
        format!(
            "DataTypeMap must have exactly one APPLICATION-DATA-TYPE-REF for {data_type} in the selected mapping sets."
        )
    );
    assert!(type_map_en.contains(data_type));
    assert!(!type_map_en.contains("{type}"));

    let type_map_zh = render_template(
        &catalog["zh-CN"]["backend.integration.component.sr_unique_data_type_map_required"],
        &BTreeMap::from([("type".to_string(), data_type.to_string())]),
    );
    assert_eq!(
        type_map_zh,
        format!(
            "选定映射集的 DataTypeMap 必须恰有一个 APPLICATION-DATA-TYPE-REF 指向 {data_type}。"
        )
    );
    assert!(type_map_zh.contains(data_type));
    assert!(!type_map_zh.contains("{type}"));
}

#[test]
fn message_catalog_guard_rejects_single_brace_placeholders_and_preserves_parity() {
    let key = "backend.test.guard";

    // Valid double-brace placeholders and intentionally allowed non-identifier literal braces.
    assert_eq!(
        message_catalog::extract_placeholders("en", key, "No placeholders here.").unwrap(),
        BTreeSet::new()
    );
    assert_eq!(
        message_catalog::extract_placeholders("en", key, "Field {{foo}} and {{_bar_2}}.").unwrap(),
        BTreeSet::from(["foo", "_bar_2"])
    );
    assert_eq!(
        message_catalog::extract_placeholders(
            "en",
            key,
            r#"JSON {"key": 1}, set {0, 1}, value {{value}}, nested {"x": {{other}}}."#,
        )
        .unwrap(),
        BTreeSet::from(["value", "other"])
    );

    // Unescaped single-brace identifier tokens must fail with locale, key, and token details.
    for (locale, template, offending) in [
        ("en", "Invalid {foo} value.", "{foo}"),
        (
            "zh-CN",
            "信号布局契约不接受字段 {field} 的配置。",
            "{field}",
        ),
        ("en", "Prefix {{ok}} followed by {_bad_1}.", "{_bad_1}"),
        ("en", "Single letter {a} token.", "{a}"),
        ("en", "Mismatched closing {foo}}.", "{foo}"),
    ] {
        let error = message_catalog::extract_placeholders(locale, key, template).unwrap_err();
        assert!(
            error.contains(locale) && error.contains(key) && error.contains(offending),
            "expected locale, key, and offending token in error: {error}"
        );
    }

    // Malformed double-brace placeholders must also be rejected.
    for bad in [
        "Unclosed {{foo",
        "Half closed {{foo}",
        "Empty {{}}",
        "Whitespace {{ foo }}",
        "Triple {{{foo}}}",
    ] {
        let error = message_catalog::extract_placeholders("en", key, bad).unwrap_err();
        assert!(
            error.contains("en") && error.contains(key),
            "expected locale and key in error for {bad:?}: {error}"
        );
    }

    // Full catalog validation accepts the shipped catalog.
    let catalog = load_catalog();
    message_catalog::validate_catalog(&catalog).unwrap();

    // Even matching single-brace typos across both locales must fail catalog validation.
    let both_single = BTreeMap::from([
        (
            "zh-CN".to_string(),
            BTreeMap::from([(key.to_string(), "字段 {foo} 无效。".to_string())]),
        ),
        (
            "en".to_string(),
            BTreeMap::from([(key.to_string(), "Invalid {foo}.".to_string())]),
        ),
    ]);
    let error = message_catalog::validate_catalog(&both_single).unwrap_err();
    assert!(
        error.contains("zh-CN") && error.contains(key) && error.contains("{foo}"),
        "unexpected error: {error}"
    );

    // Cross-locale placeholder parity check remains enforced.
    let mismatched_parity = BTreeMap::from([
        (
            "zh-CN".to_string(),
            BTreeMap::from([(key.to_string(), "字段 {{foo}} 无效。".to_string())]),
        ),
        (
            "en".to_string(),
            BTreeMap::from([(key.to_string(), "Invalid {{bar}}.".to_string())]),
        ),
    ]);
    let error = message_catalog::validate_catalog(&mismatched_parity).unwrap_err();
    assert!(
        error.contains("placeholders mismatch") && error.contains(key),
        "unexpected error: {error}"
    );
}

#[derive(Debug)]
struct ProductMessageCall {
    file: String,
    line: usize,
    key: String,
    params: Vec<String>,
}

fn collect_rust_files(dir: &Path, files: &mut Vec<PathBuf>) {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            collect_rust_files(&path, files);
        } else if path.extension().and_then(|ext| ext.to_str()) == Some("rs") {
            files.push(path);
        }
    }
}

fn skip_quoted_string(bytes: &[u8], start: usize) -> usize {
    let mut index = start + 1;
    while index < bytes.len() {
        match bytes[index] {
            b'\\' => index += 2,
            b'"' => return index + 1,
            _ => index += 1,
        }
    }
    bytes.len()
}

fn try_skip_raw_string(bytes: &[u8], start: usize) -> Option<usize> {
    let mut index = start;
    if bytes.get(index) == Some(&b'b') {
        index += 1;
    }
    if bytes.get(index) != Some(&b'r') {
        return None;
    }
    index += 1;
    let hash_start = index;
    while bytes.get(index) == Some(&b'#') {
        index += 1;
    }
    if bytes.get(index) != Some(&b'"') {
        return None;
    }
    let hashes = index - hash_start;
    index += 1;
    while index < bytes.len() {
        if bytes[index] == b'"' {
            let mut close = index + 1;
            let mut count = 0;
            while count < hashes && bytes.get(close) == Some(&b'#') {
                close += 1;
                count += 1;
            }
            if count == hashes {
                return Some(close);
            }
        }
        index += 1;
    }
    Some(bytes.len())
}

fn skip_block_comment(bytes: &[u8], start: usize) -> usize {
    let mut index = start + 2;
    let mut depth = 1usize;
    while index + 1 < bytes.len() && depth > 0 {
        if bytes[index] == b'/' && bytes[index + 1] == b'*' {
            depth += 1;
            index += 2;
        } else if bytes[index] == b'*' && bytes[index + 1] == b'/' {
            depth -= 1;
            index += 2;
        } else {
            index += 1;
        }
    }
    index
}

fn skip_char_literal(bytes: &[u8], start: usize) -> usize {
    if bytes.get(start + 1) == Some(&b'\\') {
        let mut index = start + 2;
        while index < bytes.len() && index < start + 12 {
            if bytes[index] == b'\'' {
                return index + 1;
            }
            index += 1;
        }
        return start + 1;
    }
    if let Some(ch) = std::str::from_utf8(&bytes[start + 1..])
        .ok()
        .and_then(|s| s.chars().next())
    {
        let after = start + 1 + ch.len_utf8();
        if bytes.get(after) == Some(&b'\'') {
            return after + 1;
        }
    }
    start + 1
}

fn skip_ws_and_comments(bytes: &[u8], mut index: usize) -> usize {
    loop {
        while index < bytes.len() && bytes[index].is_ascii_whitespace() {
            index += 1;
        }
        if bytes[index..].starts_with(b"//") {
            while index < bytes.len() && bytes[index] != b'\n' {
                index += 1;
            }
        } else if bytes[index..].starts_with(b"/*") {
            index = skip_block_comment(bytes, index);
        } else {
            return index;
        }
    }
}

fn parse_string_literal(text: &str, start: usize) -> Option<(String, usize)> {
    let bytes = text.as_bytes();
    if bytes.get(start) != Some(&b'"') {
        return None;
    }
    let end = skip_quoted_string(bytes, start);
    let literal = &text[start..end];
    let parsed: String = serde_json::from_str(literal).ok()?;
    Some((parsed, end))
}

fn parse_product_message_calls(file_label: &str, source: &str) -> Vec<ProductMessageCall> {
    let bytes = source.as_bytes();
    let needle = b"product_message!";
    let mut calls = Vec::new();
    let mut index = 0;

    while index < bytes.len() {
        if bytes[index..].starts_with(b"//") {
            while index < bytes.len() && bytes[index] != b'\n' {
                index += 1;
            }
            continue;
        }
        if bytes[index..].starts_with(b"/*") {
            index = skip_block_comment(bytes, index);
            continue;
        }
        if let Some(next) = try_skip_raw_string(bytes, index) {
            index = next;
            continue;
        }
        if bytes[index] == b'"' {
            index = skip_quoted_string(bytes, index);
            continue;
        }
        if bytes[index] == b'\'' {
            index = skip_char_literal(bytes, index);
            continue;
        }

        if bytes[index..].starts_with(needle) {
            let prev_is_ident =
                index > 0 && (bytes[index - 1].is_ascii_alphanumeric() || bytes[index - 1] == b'_');
            if !prev_is_ident {
                let open = skip_ws_and_comments(bytes, index + needle.len());
                if matches!(bytes.get(open), Some(b'(' | b'[' | b'{')) {
                    let line = bytes[..index].iter().filter(|&&b| b == b'\n').count() + 1;
                    let body_start = open + 1;
                    let mut cursor = body_start;
                    let mut depth = 1usize;
                    while cursor < bytes.len() && depth > 0 {
                        if bytes[cursor..].starts_with(b"//") {
                            while cursor < bytes.len() && bytes[cursor] != b'\n' {
                                cursor += 1;
                            }
                        } else if bytes[cursor..].starts_with(b"/*") {
                            cursor = skip_block_comment(bytes, cursor);
                        } else if let Some(next) = try_skip_raw_string(bytes, cursor) {
                            cursor = next;
                        } else if bytes[cursor] == b'"' {
                            cursor = skip_quoted_string(bytes, cursor);
                        } else if bytes[cursor] == b'\'' {
                            cursor = skip_char_literal(bytes, cursor);
                        } else {
                            match bytes[cursor] {
                                b'(' | b'[' | b'{' => depth += 1,
                                b')' | b']' | b'}' => depth -= 1,
                                _ => {}
                            }
                            cursor += 1;
                        }
                    }
                    assert_eq!(
                        depth, 0,
                        "{file_label}:{line}: unclosed product_message! invocation"
                    );
                    let body = &source[body_start..cursor - 1];
                    let body_bytes = body.as_bytes();
                    let key_start = skip_ws_and_comments(body_bytes, 0);
                    let (key, mut arg_cursor) =
                        parse_string_literal(body, key_start).unwrap_or_else(|| {
                            panic!(
                                "{file_label}:{line}: expected string literal key in product_message!"
                            )
                        });

                    let mut params = Vec::new();
                    loop {
                        arg_cursor = skip_ws_and_comments(body_bytes, arg_cursor);
                        if arg_cursor >= body_bytes.len() {
                            break;
                        }
                        assert_eq!(
                            body_bytes[arg_cursor], b',',
                            "{file_label}:{line}: expected ',' after key/param in product_message!({key:?})"
                        );
                        arg_cursor = skip_ws_and_comments(body_bytes, arg_cursor + 1);
                        if arg_cursor >= body_bytes.len() {
                            break;
                        }
                        let (param_name, after_name) = parse_string_literal(body, arg_cursor)
                            .unwrap_or_else(|| {
                                panic!(
                                    "{file_label}:{line}: expected string literal param name in product_message!({key:?})"
                                )
                            });
                        let arrow = skip_ws_and_comments(body_bytes, after_name);
                        assert!(
                            body_bytes[arrow..].starts_with(b"=>"),
                            "{file_label}:{line}: expected '=>' after param {param_name:?} in product_message!({key:?})"
                        );
                        params.push(param_name);

                        // Advance to the next top-level comma or end of invocation.
                        arg_cursor = arrow + 2;
                        let mut expr_depth = 0usize;
                        while arg_cursor < body_bytes.len() {
                            if body_bytes[arg_cursor..].starts_with(b"//") {
                                while arg_cursor < body_bytes.len()
                                    && body_bytes[arg_cursor] != b'\n'
                                {
                                    arg_cursor += 1;
                                }
                            } else if body_bytes[arg_cursor..].starts_with(b"/*") {
                                arg_cursor = skip_block_comment(body_bytes, arg_cursor);
                            } else if let Some(next) = try_skip_raw_string(body_bytes, arg_cursor) {
                                arg_cursor = next;
                            } else if body_bytes[arg_cursor] == b'"' {
                                arg_cursor = skip_quoted_string(body_bytes, arg_cursor);
                            } else if body_bytes[arg_cursor] == b'\'' {
                                arg_cursor = skip_char_literal(body_bytes, arg_cursor);
                            } else {
                                match body_bytes[arg_cursor] {
                                    b'(' | b'[' | b'{' => expr_depth += 1,
                                    b')' | b']' | b'}' => expr_depth -= 1,
                                    b',' if expr_depth == 0 => break,
                                    _ => {}
                                }
                                arg_cursor += 1;
                            }
                        }
                    }

                    calls.push(ProductMessageCall {
                        file: file_label.to_string(),
                        line,
                        key,
                        params,
                    });
                    index = cursor;
                    continue;
                }
            }
        }

        index += 1;
    }

    calls
}

#[test]
fn product_message_callsites_match_declared_template_placeholders() {
    let catalog = load_catalog();
    let declared: BTreeMap<String, BTreeSet<String>> = catalog["en"]
        .iter()
        .map(|(key, template)| {
            let placeholders = message_catalog::extract_placeholders("en", key, template)
                .unwrap()
                .into_iter()
                .map(str::to_string)
                .collect();
            (key.clone(), placeholders)
        })
        .collect();

    let workspace_root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("workspace root");
    let scanned_roots = ["core/src", "src-tauri/src", "cli/src", "core-assets/src"];
    let mut files = Vec::new();
    for rel_root in scanned_roots {
        let dir = workspace_root.join(rel_root);
        assert!(
            dir.is_dir(),
            "expected workspace source directory {rel_root}"
        );
        collect_rust_files(&dir, &mut files);
    }

    let mut core_calls = 0usize;
    let mut desktop_calls = 0usize;
    let mut layout_field_calls = 0usize;
    let mut type_map_calls = 0usize;
    let mut desktop_open_failed_calls = 0usize;
    let mut mismatches = Vec::new();

    for path in files {
        let rel = path
            .strip_prefix(workspace_root)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let source = std::fs::read_to_string(&path).unwrap();
        for call in parse_product_message_calls(&rel, &source) {
            if rel.starts_with("core/src/") {
                core_calls += 1;
            } else if rel.starts_with("src-tauri/src/") {
                desktop_calls += 1;
            }
            if call.key == "backend.integration.communication.invalid_signal_layout_field" {
                layout_field_calls += 1;
            }
            if call.key == "backend.integration.component.sr_unique_data_type_map_required" {
                type_map_calls += 1;
            }
            if call.key == "backend.desktop.open_file_manager_failed" {
                desktop_open_failed_calls += 1;
            }

            let Some(expected) = declared.get(&call.key) else {
                mismatches.push(format!(
                    "{}:{}: unknown key {:?}",
                    call.file, call.line, call.key
                ));
                continue;
            };

            let provided: BTreeSet<String> = call.params.iter().cloned().collect();
            if provided.len() != call.params.len() {
                mismatches.push(format!(
                    "{}:{}: duplicate params in {:?}: {:?}",
                    call.file, call.line, call.key, call.params
                ));
                continue;
            }

            // `core/src/message.rs` intentionally supplies an extra `"other"` param in
            // `interpolation_does_not_reinterpret_user_text` to prove single-pass interpolation.
            let allowed_extra_test_param = call.file == "core/src/message.rs"
                && call.key == "backend.test.evidence"
                && provided == BTreeSet::from(["evidence".to_string(), "other".to_string()]);

            if !allowed_extra_test_param && provided != *expected {
                mismatches.push(format!(
                    "{}:{}: {:?} declared {:?} but callsite supplied {:?}",
                    call.file, call.line, call.key, expected, provided
                ));
            }
        }
    }

    assert!(
        core_calls > 1000,
        "expected scanner to inspect all core/src product_message! callsites, found {core_calls}"
    );
    assert!(
        desktop_calls > 100,
        "expected scanner to inspect all src-tauri/src product_message! callsites, found {desktop_calls}"
    );
    assert_eq!(layout_field_calls, 6);
    assert_eq!(type_map_calls, 1);
    assert!(
        desktop_open_failed_calls >= 1,
        "expected scanner to inspect backend.desktop.open_file_manager_failed callsites"
    );
    assert!(
        mismatches.is_empty(),
        "product_message! placeholder mismatches:\n{}",
        mismatches.join("\n")
    );
}
