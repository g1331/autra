//! Deterministic C99 layout helpers for generated code.
//!
//! Emitters render each file once in a readable, deterministic C shape without
//! simulating LLVM `clang-format` penalty heuristics; `.clang-format` remains
//! enforced on handwritten `runtime/` C sources.

/// Autra generator version sourced directly from `Cargo.toml`.
pub(crate) const GENERATOR_VERSION: &str = env!("CARGO_PKG_VERSION");

const DIVIDER_RULE: &str =
    "============================================================================";

fn is_misra_comment_safe(text: &str) -> bool {
    let trimmed = text.trim();
    !trimmed.is_empty()
        && trimmed.is_ascii()
        && !trimmed.contains("//")
        && !trimmed.contains("/*")
        && !trimmed.contains("*/")
        && !trimmed.ends_with('\\')
        && !trimmed.contains('\n')
        && !trimmed.contains('\r')
}

/// Pure 7-bit ASCII, MISRA C:2012 Rule 3.1 safe AUTRA banner for generated C/H files.
pub(crate) fn generated_file_header(
    file: &str,
    module: &str,
    project: Option<&str>,
    details: Option<&str>,
) -> String {
    let mut output = String::from(concat!(
        "/**\n",
        " * ============================================================================\n",
        " *      ___     __  __  ______   ____     ___\n",
        " *     /   |   / / / / /_  __/  / __ \\   /   |\n",
        " *    / /| |  / / / /   / /    / /_/ /  / /| |\n",
        " *   / ___ | / /_/ /   / /    / _, _/  / ___ |\n",
        " *  /_/  |_| \\____/   /_/    /_/ |_|  /_/  |_|   AUTO-GENERATED  |  DO NOT EDIT\n",
        " * ----------------------------------------------------------------------------\n",
    ));
    output.push_str(&format!(" *  @file       {file}\n"));
    output.push_str(&format!(" *  @module     {module}\n"));
    output.push_str(&format!(" *  @generator  Autra v{GENERATOR_VERSION}\n"));
    if let Some(proj) = project.filter(|value| is_misra_comment_safe(value)) {
        output.push_str(&format!(" *  @project    {}\n", proj.trim()));
    }
    if let Some(detail) = details {
        let mut first = true;
        for raw_line in detail.lines() {
            let trimmed = raw_line.trim();
            if trimmed.is_empty() || !is_misra_comment_safe(trimmed) {
                continue;
            }
            let mut current = String::new();
            for word in trimmed.split_whitespace() {
                if !current.is_empty() && current.len() + 1 + word.len() > 63 {
                    let prefix = if first {
                        first = false;
                        " *  @details    "
                    } else {
                        " *              "
                    };
                    output.push_str(&format!("{prefix}{current}\n"));
                    current.clear();
                }
                if !current.is_empty() {
                    current.push(' ');
                }
                current.push_str(word);
            }
            if !current.is_empty() {
                let prefix = if first {
                    first = false;
                    " *  @details    "
                } else {
                    " *              "
                };
                output.push_str(&format!("{prefix}{current}\n"));
            }
        }
    }
    output.push_str(concat!(
        " *  @standard   AUTOSAR CP R24-11  |  MISRA C:2012\n",
        " * ============================================================================\n",
        " */\n",
    ));
    output
}

/// Map legacy or uppercase section titles to the canonical section name.
pub(crate) fn canonical_section_title(title: &str) -> std::borrow::Cow<'static, str> {
    match title {
        "Includes" | "INCLUDES" => std::borrow::Cow::Borrowed("INCLUDES"),
        "Version Checks" | "VERSION CHECKS" => std::borrow::Cow::Borrowed("VERSION CHECKS"),
        "Private Macros" | "PRIVATE MACROS" => std::borrow::Cow::Borrowed("PRIVATE MACROS"),
        "Private Types" | "PRIVATE TYPES" => std::borrow::Cow::Borrowed("PRIVATE TYPES"),
        "Private Data" | "PRIVATE DATA" => std::borrow::Cow::Borrowed("PRIVATE DATA"),
        "Public Macros"
        | "Public Macros & Constants"
        | "PUBLIC MACROS"
        | "PUBLIC MACROS & CONSTANTS" => std::borrow::Cow::Borrowed("PUBLIC MACROS & CONSTANTS"),
        "Public Types" | "PUBLIC TYPES" => std::borrow::Cow::Borrowed("PUBLIC TYPES"),
        "Public Data" | "PUBLIC DATA" => std::borrow::Cow::Borrowed("PUBLIC DATA"),
        "Private Functions" | "PRIVATE FUNCTIONS" => {
            std::borrow::Cow::Borrowed("PRIVATE FUNCTIONS")
        }
        "Public Functions & Callbacks" | "Public API" | "PUBLIC API" => {
            std::borrow::Cow::Borrowed("PUBLIC API")
        }
        other => std::borrow::Cow::Owned(other.to_ascii_uppercase()),
    }
}

/// Pure 7-bit ASCII 3-line numbered section divider with one trailing blank line.
pub(crate) fn section_divider(number: usize, title: &str) -> String {
    let canonical = canonical_section_title(title);
    format!("\n/* {DIVIDER_RULE}\n *  [{number:02}] {canonical}\n * {DIVIDER_RULE} */\n\n")
}

/// A 3-line numbered section divider; `renumber_sections` assigns sequential `[01]`, `[02]`, ...
pub(crate) fn banner(title: &str) -> String {
    section_divider(0, title)
}

/// Assign strictly sequential `[01]`, `[02]`, ... numbers to every 3-line section divider
/// and guarantee exactly one blank line immediately after each divider.
pub(crate) fn renumber_sections(source: &str) -> String {
    let top = format!("/* {DIVIDER_RULE}");
    let bottom = format!(" * {DIVIDER_RULE} */");
    let lines: Vec<&str> = source.split('\n').collect();
    let has_trailing_newline = source.ends_with('\n');
    let line_count = if has_trailing_newline {
        lines.len().saturating_sub(1)
    } else {
        lines.len()
    };
    let mut output = String::with_capacity(source.len() + 64);
    let mut number = 1usize;
    let mut idx = 0usize;
    while idx < line_count {
        if idx + 2 < line_count
            && lines[idx] == top
            && lines[idx + 2] == bottom
            && let Some(rest) = lines[idx + 1].strip_prefix(" *  [")
            && let Some((digits, tail)) = rest.split_once("] ")
            && digits.len() == 2
            && digits.bytes().all(|byte| byte.is_ascii_digit())
        {
            output.push_str(&top);
            output.push('\n');
            output.push_str(&format!(" *  [{number:02}] {tail}\n"));
            output.push_str(&bottom);
            output.push('\n');
            number += 1;
            idx += 3;
            while idx < line_count && lines[idx].is_empty() {
                idx += 1;
            }
            if idx < line_count {
                output.push('\n');
            }
            continue;
        }
        output.push_str(lines[idx]);
        if idx + 1 < line_count || has_trailing_newline {
            output.push('\n');
        }
        idx += 1;
    }
    output
}

fn infer_module_from_filename(filename: &str) -> String {
    if let Some(rest) = filename.strip_prefix("SchM_") {
        if rest == "Main.c" {
            return "SchM".to_owned();
        }
        let stem = rest
            .strip_suffix("_Type.h")
            .or_else(|| rest.strip_suffix(".h"))
            .or_else(|| rest.strip_suffix(".c"))
            .unwrap_or(rest);
        return format!("SchM / {stem}");
    }
    if filename == "Mock_Rte.h" || filename == "Mock_Rte.c" {
        return "Rte".to_owned();
    }
    if let Some(rest) = filename.strip_prefix("Rte_") {
        if let Some(stem) = rest.strip_suffix("_Type.h")
            && !stem.is_empty()
        {
            return format!("Rte / {stem}");
        }
        return "Rte".to_owned();
    }
    if filename == "Rte.h" || filename == "Rte.c" {
        return "Rte".to_owned();
    }
    let stem = filename
        .strip_suffix(".h")
        .or_else(|| filename.strip_suffix(".c"))
        .unwrap_or(filename);
    stem.split('_').next().unwrap_or(stem).to_owned()
}

fn extract_mr12_details(doc_comment: &str) -> Option<String> {
    let mut collecting = false;
    let mut lines = Vec::new();
    for raw in doc_comment.lines() {
        let cleaned = raw
            .trim()
            .trim_start_matches("/**")
            .trim_start_matches('*')
            .trim_end_matches("*/")
            .trim();
        let cleaned = cleaned
            .strip_prefix("@details")
            .map(str::trim_start)
            .unwrap_or(cleaned);
        if cleaned.is_empty()
            || cleaned.starts_with('@')
            || cleaned.starts_with("====")
            || cleaned.starts_with("----")
        {
            if collecting {
                break;
            }
            continue;
        }
        if cleaned.contains("MR12 ") {
            collecting = true;
            lines.push(cleaned);
        } else if collecting {
            lines.push(cleaned);
        }
    }
    if lines.is_empty() {
        None
    } else {
        Some(lines.join("\n"))
    }
}

/// Apply the standardized generated AUTRA file header banner (preserving any leading
/// `MR12 DIR 4.10` record) and renumber all 3-line section dividers sequentially.
pub(crate) fn stamp_generated_file(
    path: &str,
    module: Option<&str>,
    project: Option<&str>,
    source: &str,
) -> String {
    let filename = path.rsplit('/').next().unwrap_or(path);
    let (details, body) = if source.starts_with("/**")
        && let Some(end) = source.find("*/")
    {
        let leading = &source[..end + 2];
        let rest = &source[end + 2..];
        let rest = rest
            .strip_prefix("\r\n")
            .or_else(|| rest.strip_prefix('\n'))
            .unwrap_or(rest);
        (extract_mr12_details(leading), rest)
    } else {
        (None, source)
    };
    let inferred = infer_module_from_filename(filename);
    let module_name = module.unwrap_or(&inferred);
    let header = generated_file_header(filename, module_name, project, details.as_deref());
    let combined = format!("{header}{body}");
    let numbered = renumber_sections(&combined);
    normalize_c_formatting(&numbered)
}

/// Omit a section when the selected configuration produces no content.
pub(crate) fn append_banner(output: &mut String, title: &str, body: &str) {
    if !body.is_empty() {
        output.push_str(&banner(title));
        output.push_str(body);
    }
}

/// One side of a module's repeated-include memory-section protocol.
pub(crate) fn section(prefix: &str, module: &str, segment: &str, start: bool) -> String {
    let edge = if start { "START" } else { "STOP" };
    format!(
        r#"#define {prefix}_{edge}_SEC_{segment}
#include "{module}_MemMap.h"
"#
    )
}

/// Continue an immediately adjacent section; intervening code or directives keep their boundary.
pub(crate) fn begin_section(output: &mut String, prefix: &str, module: &str, segment: &str) {
    let stop = section(prefix, module, segment, false);
    let previous = output.trim_end_matches('\n');
    if let Some(body) = previous.strip_suffix(stop.trim_end_matches('\n')) {
        output.truncate(body.len());
    } else {
        output.push_str(&section(prefix, module, segment, true));
    }
}

/// C++ linkage boundaries around C declarations.
pub(crate) fn linkage(start: bool) -> &'static str {
    if start {
        r#"#ifdef __cplusplus
extern "C"
{
#endif
"#
    } else {
        r#"#ifdef __cplusplus
}
#endif
"#
    }
}

pub(crate) fn header_start(guard: &str) -> String {
    format!("#ifndef {guard}\n#define {guard}\n")
}

/// Include-guard body; callers supply the file comment and any intentional spacing.
pub(crate) fn header(guard: &str, body: &str) -> String {
    renumber_sections(&format!("{}{body}\n#endif\n", header_start(guard)))
}

/// A contract detail or one of its named state/context/ownership conditions.
pub(crate) enum ContractLine<'a> {
    Detail(&'a str),
    Condition(&'a str, &'a str),
}

pub(crate) const CONTRACT_FIELDS: [&str; 4] =
    ["Preconditions", "Context", "Reentrancy", "Ownership"];

/// Render structured contract lines with compact or paragraph layout.
pub(crate) fn contract_comment<'a>(
    purpose: &str,
    lines: impl IntoIterator<Item = ContractLine<'a>>,
    paragraphs: bool,
) -> String {
    let mut output = format!("/** {purpose}\n");
    for line in lines {
        match line {
            ContractLine::Detail(text) => output.push_str(&comment(" * ", text)),
            ContractLine::Condition(field, value) => {
                if paragraphs {
                    output.push_str(" *\n");
                }
                output.push_str(&comment(" * ", &format!("{field}: {value}")));
            }
        }
    }
    output.push_str(" */\n");
    output
}

/// Soft line width for readable wrapping of generated C.
pub(super) const COLUMNS: usize = 120;

fn fits(text: &str) -> bool {
    text.lines().all(|line| line.len() <= COLUMNS)
}

/// Align consecutive `Type [*]*name` parameter or declaration strings with right-aligned `*`.
fn align_declarations(items: &[String]) -> Vec<String> {
    let parsed: Vec<_> = items
        .iter()
        .map(|item| split_simple_declaration(item))
        .collect();
    let max_col = parsed
        .iter()
        .filter_map(|p| p.as_ref().map(|(ty, stars, _)| ty.len() + 1 + stars.len()))
        .max()
        .unwrap_or(0);
    if max_col == 0 {
        return items.to_vec();
    }
    items
        .iter()
        .zip(parsed)
        .map(|(orig, entry)| match entry {
            Some((ty, stars, rest)) => {
                let pad = max_col.saturating_sub(ty.len() + stars.len()).max(1);
                format!("{ty}{}{stars}{rest}", " ".repeat(pad))
            }
            None => orig.clone(),
        })
        .collect()
}

/// Split `Type [*]*ident[suffix]` into `(type_prefix, stars, ident_and_suffix)`.
fn split_simple_declaration(text: &str) -> Option<(&str, &str, &str)> {
    let trimmed = text.trim();
    if trimmed.is_empty()
        || trimmed == "void"
        || trimmed.contains('(')
        || trimmed.contains(')')
        || trimmed.contains('{')
        || trimmed.contains('}')
    {
        return None;
    }
    // Find start of final declarator token (identifier optionally followed by `[...]`).
    let declarator = trimmed
        .rsplit_once(' ')
        .filter(|(_, attr)| attr.contains("_SEC_"))
        .map_or(trimmed, |(decl, _)| decl.trim_end());
    let bytes = declarator.as_bytes();
    let mut end = bytes.len();
    if end > 0 && bytes[end - 1] == b']' {
        let mut depth = 0usize;
        while end > 0 {
            end -= 1;
            if bytes[end] == b']' {
                depth += 1;
            } else if bytes[end] == b'[' {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
        }
    }
    let mut ident_start = end;
    while ident_start > 0
        && (bytes[ident_start - 1].is_ascii_alphanumeric() || bytes[ident_start - 1] == b'_')
    {
        ident_start -= 1;
    }
    if ident_start == end
        || (!bytes[ident_start].is_ascii_alphabetic() && bytes[ident_start] != b'_')
    {
        return None;
    }
    let rest = &trimmed[ident_start..];
    let mut star_start = ident_start;
    while star_start > 0 && bytes[star_start - 1] == b'*' {
        star_start -= 1;
    }
    let stars = &trimmed[star_start..ident_start];
    let ty = trimmed[..star_start].trim_end();
    if ty.is_empty() {
        return None;
    }
    // Every whitespace-separated word in `ty` must be a valid C identifier/qualifier or `*const`/`*`.
    let valid_type_word = |word: &str| {
        let w = word.trim_start_matches('*');
        if w.is_empty() {
            return !word.is_empty();
        }
        let b = w.as_bytes();
        (b[0].is_ascii_alphabetic() || b[0] == b'_')
            && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
    };
    if !ty.split_whitespace().all(valid_type_word) {
        return None;
    }
    // Reject keywords that are statements rather than types.
    let first_word = ty.split_whitespace().next().unwrap_or("");
    if matches!(
        first_word,
        "return" | "if" | "else" | "for" | "while" | "switch" | "case" | "default" | "goto"
    ) {
        return None;
    }
    Some((ty, stars, rest))
}

/// A function head `{prefix} {name}({params}){end}`; `end` is `;` for a
/// declaration and empty for a definition, whose brace follows on its own line.
pub(crate) fn signature(
    prefix: &str,
    name: &str,
    params: &[String],
    end: &str,
    _sectioned: bool,
) -> String {
    let joined = params.join(", ");
    if end.is_empty() {
        let def_sig = format!("{name}({joined})");
        if fits(&def_sig) || params.is_empty() {
            return format!("{prefix}\n{def_sig}");
        }
        let aligned = align_declarations(params);
        let items = aligned.join(",\n    ");
        return format!("{prefix}\n{name}(\n    {items})");
    }
    let head = format!("{prefix} {name}");
    let one = format!("{head}({joined}){end}");
    if fits(&one) || params.is_empty() {
        return one;
    }
    let split_head = format!("{name}({joined}){end}");
    if fits(&split_head) {
        return format!("{prefix}\n{split_head}");
    }
    let aligned = align_declarations(params);
    let items = aligned.join(",\n    ");
    if head.len() + 1 > COLUMNS {
        format!("{prefix}\n{name}(\n    {items}){end}")
    } else {
        format!("{head}(\n    {items}){end}")
    }
}

/// A parameter declaration; a pointer's `*` binds to the name (`uint32 *data`).
pub(crate) fn parameter(native_type: &str, name: &str) -> String {
    match native_type.strip_suffix('*') {
        Some(base) => format!("{base}*{name}"),
        None => format!("{native_type} {name}"),
    }
}

/// A call statement `{indent}{head}({args}){end}`; long argument lists wrap one per line.
pub(crate) fn call(indent: &str, head: &str, args: &[String], end: &str) -> String {
    let joined = args.join(", ");
    let one = format!("{indent}{head}({joined}){end}");
    if fits(&one) || args.is_empty() {
        return one;
    }
    if let Some((lhs, rhs)) = head.split_once(" = ") {
        let broken = format!("{indent}{lhs} =\n{indent}    {rhs}({joined}){end}");
        if fits(&broken) {
            return broken;
        }
    }
    let items = args.join(&format!(",\n{indent}    "));
    format!("{indent}{head}(\n{indent}    {items}){end}")
}

/// A definition whose body is one statement, or empty; always uses Allman braces.
pub(crate) fn short_function(head: &str, statement: &str) -> String {
    if statement.is_empty() {
        format!("{head}\n{{\n}}")
    } else {
        format!("{head}\n{{\n    {statement}\n}}")
    }
}

/// One initializer item.
pub(crate) enum Item {
    Value(String),
    Row(Vec<String>),
}

fn validate_labels(labels: &[&str]) {
    assert!(!labels.is_empty(), "missing structure members");
    for (index, label) in labels.iter().enumerate() {
        assert!(
            crate::integration::inspect::catalog::c_identifier(label),
            "invalid member {label:?}"
        );
        assert!(!labels[..index].contains(label), "duplicate member {label}");
    }
}

/// Render rows with the member names in C declaration order. The width includes
/// indentation, both braces and the trailing comma, even for a one-row table.
pub(crate) fn table_rows(items: &[Item], labels: &[&str], indent: &str) -> String {
    validate_labels(labels);
    // Each member contributes ".name = " and ", ". The final "}," replaces
    // the last separator, so only the opening brace needs an extra column.
    let fixed = indent.len() + 1 + labels.iter().map(|name| name.len() + 6).sum::<usize>();
    let compact = |fields: &[String]| {
        fixed + fields.iter().map(String::len).sum::<usize>() <= COLUMNS
            && !fields.iter().any(|value| value.contains('\n'))
    };
    let rows = items.iter().map(|item| {
        let Item::Row(fields) = item else {
            unreachable!("scalar in structure table")
        };
        assert_eq!(labels.len(), fields.len(), "members: {labels:?}");
        fields
    });
    let mut widths = vec![0; labels.len()];
    for fields in rows.clone().filter(|fields| compact(fields)) {
        for (width, value) in widths.iter_mut().zip(fields) {
            *width = (*width).max(value.len());
        }
    }
    // Independent maxima may exceed the limit even if each row fits.
    let align = fixed + widths.iter().sum::<usize>() <= COLUMNS;
    let name_width = labels.iter().map(|s| s.len()).max().unwrap_or(0);
    let mut body = String::new();
    for fields in rows {
        body.push_str(indent);
        body.push('{');
        if compact(fields) {
            for (i, (name, value)) in labels.iter().zip(fields).enumerate() {
                body.push_str(&format!(".{name} = {value}"));
                if i + 1 < fields.len() {
                    body.push_str(", ");
                }
                if align {
                    body.push_str(&" ".repeat(widths[i] - value.len()));
                }
            }
        } else {
            body.push('\n');
            for (name, value) in labels.iter().zip(fields) {
                body.push_str(&format!("{indent}    .{name:name_width$} = {value},\n"));
            }
            body.push_str(indent);
        }
        body.push_str("},\n");
    }
    body
}

/// A braced initializer `{declaration} {attribute} = {...};`.
/// Short scalar lists stay on one line; tables and long lists place one item per line.
pub(crate) fn initializer(declaration: &str, attribute: &str, items: &[Item]) -> String {
    render_initializer(declaration, attribute, items, None)
}

pub(crate) fn labeled_initializer(
    declaration: &str,
    attribute: &str,
    items: &[Item],
    labels: &[&str],
) -> String {
    render_initializer(declaration, attribute, items, Some(labels))
}

pub(super) fn initializer_open(declaration: &str, attribute: &str) -> (String, &'static str) {
    let head = if attribute.is_empty() {
        declaration.to_owned()
    } else {
        format!("{declaration} {attribute}")
    };
    let open_one = format!("{head} = {{");
    if fits(&open_one) {
        (open_one, "    ")
    } else if !attribute.is_empty() && !declaration.ends_with(']') && fits(declaration) {
        (format!("{declaration}\n    {attribute} = {{"), "        ")
    } else if let Some((decl_prefix, decl_name)) = declaration.rsplit_once(' ') {
        let wrapped = if attribute.is_empty() {
            format!("{decl_prefix}\n    {decl_name} = {{")
        } else {
            format!("{decl_prefix}\n    {decl_name} {attribute} = {{")
        };
        (wrapped, "        ")
    } else {
        (open_one, "    ")
    }
}

fn render_initializer(
    declaration: &str,
    attribute: &str,
    items: &[Item],
    labels: Option<&[&str]>,
) -> String {
    let (open, row_indent) = initializer_open(declaration, attribute);
    if items.iter().any(|item| matches!(item, Item::Row(_))) {
        let body = table_rows(items, labels.unwrap_or_default(), row_indent);
        return format!("{open}\n{body}}};");
    }
    if let Some(names) = labels {
        validate_labels(names);
        assert_eq!(names.len(), items.len(), "{declaration}");
    }
    let fields = |name_width: usize| {
        items.iter().enumerate().map(move |(index, item)| {
            let Item::Value(value) = item else {
                unreachable!()
            };
            match labels {
                Some(names) => format!(".{:name_width$} = {value}", names[index]),
                None => value.clone(),
            }
        })
    };
    let one = format!("{open}{}}};", fields(0).collect::<Vec<_>>().join(", "));
    if !one.contains('\n') && fits(&one) {
        return one;
    }
    let width = labels
        .unwrap_or_default()
        .iter()
        .map(|s| s.len())
        .max()
        .unwrap_or(0);
    let mut body = String::new();
    for field in fields(width) {
        // Continuation lines carry only their indentation relative to this member.
        for (i, line) in field.lines().enumerate() {
            if i > 0 {
                body.push('\n');
            }
            if !line.is_empty() {
                body.push_str(row_indent);
                body.push_str(line);
            }
        }
        body.push_str(",\n");
    }
    format!("{open}\n{body}}};")
}

/// A preprocessor disjunction; long conditions pack to 120 columns with left-aligned continuations.
pub(crate) fn condition(directive: &str, clauses: &[String]) -> String {
    let one = format!("#{directive} {}", clauses.join(" || "));
    if fits(&one) || clauses.len() <= 1 {
        return format!("{one}\n");
    }
    let mut lines: Vec<String> = Vec::new();
    let mut current = format!("#{directive} {}", clauses[0]);
    let mut current_multiline_paren = false;
    for (idx, clause) in clauses.iter().enumerate().skip(1) {
        let is_last = idx + 1 == clauses.len();
        let tail_reserve = if is_last { 0 } else { 5 };
        let candidate = format!("{current} || {clause}");
        if !current_multiline_paren && candidate.len() + tail_reserve <= COLUMNS {
            current = candidate;
            continue;
        }
        lines.push(format!("{current} ||"));
        current_multiline_paren = false;
        // Wrap long parenthesized `&&` conjunctions across continuation lines (5-space indent).
        if clause.len() + 4 + tail_reserve > COLUMNS
            && clause.starts_with('(')
            && clause.ends_with(')')
            && clause.contains(" && ")
        {
            let inner = &clause[1..clause.len() - 1];
            let parts: Vec<&str> = inner.split(" && ").collect();
            let mut sub = format!("    ({}", parts[0]);
            let mut wrapped = false;
            for (p_idx, part) in parts.iter().enumerate().skip(1) {
                let p_last = p_idx + 1 == parts.len();
                let next = if p_last {
                    format!("{sub} && {part})")
                } else {
                    format!("{sub} && {part}")
                };
                let reserve = if p_last { tail_reserve } else { 5 };
                if next.len() + reserve <= COLUMNS {
                    sub = next;
                } else {
                    lines.push(format!("{sub} &&"));
                    wrapped = true;
                    sub = if p_last {
                        format!("     {part})")
                    } else {
                        format!("     {part}")
                    };
                }
            }
            current = sub;
            current_multiline_paren = wrapped;
        } else {
            current = format!("    {clause}");
        }
    }
    lines.push(current);
    let max_cont = lines[..lines.len() - 1]
        .iter()
        .map(String::len)
        .max()
        .unwrap_or(0);
    let mut output = String::new();
    for line in &lines[..lines.len() - 1] {
        let pad = max_cont.saturating_sub(line.len()) + 1;
        output.push_str(line);
        output.push_str(&" ".repeat(pad));
        output.push_str("\\\n");
    }
    output.push_str(&lines[lines.len() - 1]);
    output.push('\n');
    output
}

/// Consecutive `#define name value` lines, each ending with a newline.
pub(crate) fn defines<N: AsRef<str>, V: AsRef<str>>(entries: &[(N, V)]) -> String {
    let mut text = String::new();
    for (name, value) in entries {
        text.push_str(&format!("#define {} {}\n", name.as_ref(), value.as_ref()));
    }
    text
}

/// Required preprocessor interfaces remain published even when a consumer leaves them unused.
pub(crate) fn required_defines<N: AsRef<str>, V: AsRef<str>>(
    entries: &[(N, V)],
    purpose: &str,
    requirement: &str,
) -> String {
    if entries.is_empty() {
        return String::new();
    }
    format!(
        "/* MR12 RULE 2.5 VIOLATION: {requirement} requires these macros even when unused. */\n{}",
        commented_defines(entries, purpose)
    )
}

/// Keep selected public preprocessing interfaces without inventing a use.
pub(crate) fn retained_defines<N: AsRef<str>, V: AsRef<str>>(
    entries: &[(N, V)],
    purpose: &str,
    retained: &[&str],
) -> String {
    let mut output = String::new();
    let mut retaining = false;
    for (name, value) in entries {
        let retain = retained.contains(&name.as_ref());
        if retain && !retaining {
            output.push_str(
                "/* MR12 RULE 2.5 VIOLATION: retain public macros even when unused. */\n",
            );
        }
        retaining = retain;
        output.push_str(&format!(
            "#define {} {} /**< {purpose} */\n",
            name.as_ref(),
            value.as_ref()
        ));
    }
    output
}

/// Constants sharing a short purpose, with Doxygen trailing comments.
pub(crate) fn commented_defines<N: AsRef<str>, V: AsRef<str>>(
    entries: &[(N, V)],
    purpose: &str,
) -> String {
    let mut output = String::new();
    for (name, value) in entries {
        output.push_str(&format!(
            "#define {} {} /**< {purpose} */\n",
            name.as_ref(),
            value.as_ref()
        ));
    }
    output
}

/// A comment line `{prefix}{text}` wrapped at spaces, each continuation repeating `prefix`.
pub(crate) fn comment(prefix: &str, text: &str) -> String {
    let mut output = String::new();
    let mut line = prefix.to_owned();
    for word in text.split(' ') {
        if line.len() > prefix.len() && line.len() + 1 + word.len() > COLUMNS {
            output.push_str(&format!("{line}\n"));
            line = prefix.to_owned();
        } else if line.len() > prefix.len() {
            line.push(' ');
        }
        line.push_str(word);
    }
    output.push_str(&format!("{line}\n"));
    output
}

/// SWS_BSW_00036 checks an actual external include, independently of its producer.
pub(crate) fn release_check(consumer: &str, header: &str, prefix: &str) -> String {
    let missing = condition(
        "if",
        &[
            format!("!defined({prefix}_AR_RELEASE_MAJOR_VERSION)"),
            format!("!defined({prefix}_AR_RELEASE_MINOR_VERSION)"),
        ],
    );
    let wrong = condition(
        "elif",
        &[
            format!("({prefix}_AR_RELEASE_MAJOR_VERSION != 4U)"),
            format!("({prefix}_AR_RELEASE_MINOR_VERSION != 10U)"),
        ],
    );
    format!(
        "/* SWS_BSW_00036: imported AUTOSAR major/minor release. */\n{missing}#error \"{consumer} -> {header}: missing AUTOSAR release\"\n{wrong}#error \"{consumer} -> {header}: incompatible AUTOSAR release\"\n#endif\n"
    )
}

/// SWS_BSW_00036 check for external MCAL/platform header boundaries: strict 4.10 by default,
/// with explicit opt-in to exact 4.4 or 4.7 when `AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION`
/// is defined as `4U` or `7U`.
pub(crate) fn external_mcal_release_check(consumer: &str, header: &str, prefix: &str) -> String {
    if prefix == "STD_TYPES" {
        return format!(
            "/* SWS_BSW_00036: imported AUTOSAR major/minor release. */\n\
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \\
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \\
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || \\
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \\
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))\n\
#error \"{consumer} -> {header}: missing AUTOSAR release\"\n\
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \\
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || \\
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) && \\
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \\
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || \\
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \\
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))\n\
#error \"{consumer} -> {header}: incompatible AUTOSAR release\"\n\
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \\
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) && \\
    defined(STD_AR_RELEASE_MINOR_VERSION) && \\
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) || \\
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))\n\
#error \"{consumer} -> {header}: incompatible AUTOSAR release\"\n\
#endif\n"
        );
    }
    format!(
        "/* SWS_BSW_00036: imported AUTOSAR major/minor release. */\n\
#if !defined({prefix}_AR_RELEASE_MAJOR_VERSION) || !defined({prefix}_AR_RELEASE_MINOR_VERSION)\n\
#error \"{consumer} -> {header}: missing AUTOSAR release\"\n\
#elif ({prefix}_AR_RELEASE_MAJOR_VERSION != 4U) || \\
    (({prefix}_AR_RELEASE_MINOR_VERSION != 10U) && \\
     !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \\
       ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || \\
        (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \\
       ({prefix}_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION)))\n\
#error \"{consumer} -> {header}: incompatible AUTOSAR release\"\n\
#endif\n"
    )
}

/// Normalize consecutive C formatting constructs to match the repository `.clang-format`:
/// single blank lines, consecutive `#define` alignment/wrapping, consecutive designated
/// initializers, and consecutive declarations/assignments (never bleeding across blank lines).
pub(crate) fn normalize_c_formatting(source: &str) -> String {
    let step0 = break_definition_return_types(source);
    let step1 = align_condition_continuations(&collapse_blank_lines(&step0));
    let step2 = align_define_runs(&step1);
    let step3 = align_designated_init_runs(&step2);
    let step4 = align_decl_and_assign_runs(&step3);
    align_trailing_comment_runs(&step4)
}

// Keep nested condition indentation from the template and align the backslashes.
fn align_condition_continuations(source: &str) -> String {
    let mut out = String::new();
    let mut lines = source.lines().peekable();
    while let Some(line) = lines.next() {
        if line.starts_with("#if ") || line.starts_with("#elif ") {
            let mut continuation = Vec::new();
            let mut current = line;
            while let Some(part) = current.strip_suffix('\\') {
                continuation.push(part.trim_end());
                current = lines.next().unwrap_or_default();
            }
            let width = continuation.iter().map(|s| s.len()).max().unwrap_or(0);
            for part in continuation {
                out.push_str(&format!("{part:width$} \\\n"));
            }
            out.push_str(current);
        } else {
            out.push_str(line);
        }
        out.push('\n');
    }
    out
}

fn break_definition_return_types(source: &str) -> String {
    let lines: Vec<&str> = source.lines().collect();
    let mut out = String::with_capacity(source.len() + 256);
    let mut in_block = false;
    let mut i = 0usize;
    while i < lines.len() {
        let line = lines[i];
        let was_block = in_block;
        let _ = update_block_comment_state(line, &mut in_block);
        if !was_block
            && !in_block
            && !line.is_empty()
            && !line.starts_with(' ')
            && !line.starts_with('\t')
            && !line.starts_with('#')
            && !line.starts_with("typedef ")
            && !line.contains('=')
            && !line.trim_end().ends_with(';')
            && let Some(open_paren) = line.find('(')
        {
            let mut depth = 0i32;
            let mut close_line = None;
            'scan: for (j, candidate) in lines.iter().enumerate().skip(i) {
                for b in candidate.bytes() {
                    if b == b'(' {
                        depth += 1;
                    } else if b == b')' {
                        depth -= 1;
                        if depth == 0 {
                            close_line = Some(j);
                            break 'scan;
                        }
                    }
                }
            }
            if let Some(j) = close_line
                && lines.get(j + 1).is_some_and(|next| *next == "{")
            {
                let before_paren = line[..open_paren].trim_end();
                let bytes = before_paren.as_bytes();
                let mut name_start = bytes.len();
                while name_start > 0
                    && (bytes[name_start - 1].is_ascii_alphanumeric()
                        || bytes[name_start - 1] == b'_')
                {
                    name_start -= 1;
                }
                if name_start > 0 && name_start < bytes.len() {
                    let prefix = before_paren[..name_start].trim_end();
                    let rest = &line[name_start..];
                    if !prefix.is_empty() && !prefix.contains('(') && !prefix.contains(')') {
                        out.push_str(prefix);
                        out.push('\n');
                        out.push_str(rest);
                        out.push('\n');
                        i += 1;
                        continue;
                    }
                }
            }
        }
        out.push_str(line);
        out.push('\n');
        i += 1;
    }
    out
}

fn update_block_comment_state(line: &str, in_block: &mut bool) -> bool {
    let was_in = *in_block;
    let bytes = line.as_bytes();
    let mut i = 0usize;
    let mut in_str = false;
    while i < bytes.len() {
        if *in_block {
            if i + 1 < bytes.len() && bytes[i] == b'*' && bytes[i + 1] == b'/' {
                *in_block = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        if in_str {
            if bytes[i] == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if bytes[i] == b'"' {
                in_str = false;
            }
            i += 1;
            continue;
        }
        if bytes[i] == b'"' {
            in_str = true;
            i += 1;
            continue;
        }
        if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            *in_block = true;
            i += 2;
            continue;
        }
        if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'/' {
            break;
        }
        i += 1;
    }
    was_in || *in_block
}

fn collapse_blank_lines(source: &str) -> String {
    let mut out = String::with_capacity(source.len());
    let mut in_block = false;
    let mut prev_blank = false;
    for raw in source.lines() {
        let line = raw.trim_end();
        let comment_active = update_block_comment_state(line, &mut in_block);
        if !comment_active && line.is_empty() {
            if prev_blank {
                continue;
            }
            prev_blank = true;
        } else {
            prev_blank = false;
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}

struct DefineLine {
    name: String,
    value: String,
    comment: Option<String>,
}

fn parse_object_define(line: &str) -> Option<DefineLine> {
    let rest = line.strip_prefix("#define ")?;
    if line.ends_with('\\') {
        return None;
    }
    let name_end = rest.find(|c: char| c.is_ascii_whitespace())?;
    let name = &rest[..name_end];
    if name.is_empty()
        || name.contains('(')
        || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return None;
    }
    let after_name = rest[name_end..].trim();
    if after_name.is_empty() {
        return None;
    }
    let (value, comment) = if let Some(idx) = after_name.find("/**<") {
        let val = after_name[..idx].trim_end();
        let cmt = after_name[idx..].trim();
        if val.is_empty() || !cmt.ends_with("*/") {
            return None;
        }
        (val.to_owned(), Some(cmt.to_owned()))
    } else if after_name.contains("/*") || after_name.contains("//") {
        return None;
    } else {
        (after_name.to_owned(), None)
    };
    Some(DefineLine {
        name: name.to_owned(),
        value,
        comment,
    })
}

fn render_wrapped_define(entry: &DefineLine) -> String {
    match &entry.comment {
        Some(cmt) => format!("#define {} \\\n    {} {cmt}\n", entry.name, entry.value),
        None => format!("#define {} \\\n    {}\n", entry.name, entry.value),
    }
}

fn flush_define_run(run: &[DefineLine], out: &mut String) {
    if run.is_empty() {
        return;
    }
    // Individual `#define ... /**< ... */` lines reserve 2 columns for ` \` during clang-format
    // comment reflow; consecutive macro alignment runs after reflow up to the full `COLUMNS`.
    let reflow_len = |e: &DefineLine| -> usize {
        let base = 8 + e.name.len() + 1 + e.value.len();
        match &e.comment {
            Some(c) => base + 1 + c.len() + 2,
            None => base,
        }
    };
    let aligned_len = |e: &DefineLine, name_col: usize| -> usize {
        let base = 8 + name_col + 1 + e.value.len();
        match &e.comment {
            Some(c) => base + 1 + c.len(),
            None => base,
        }
    };
    let mut start = 0usize;
    while start < run.len() {
        if reflow_len(&run[start]) > COLUMNS {
            let raw_no_cmt = 8 + run[start].name.len() + 1 + run[start].value.len();
            if raw_no_cmt > COLUMNS {
                out.push_str(&render_wrapped_define(&run[start]));
            } else if let Some(cmt) = &run[start].comment {
                let raw_with_cmt = raw_no_cmt + 1 + cmt.len();
                if raw_with_cmt > COLUMNS {
                    out.push_str(&render_wrapped_define(&run[start]));
                } else {
                    // 119..=120 col `#define ... /**< ... */`: hoist comment above to avoid `*/` wrap.
                    let body = cmt.trim_start_matches("/**<").trim_end_matches("*/").trim();
                    out.push_str(&format!(
                        "/** {body} */\n#define {} {}\n",
                        run[start].name, run[start].value
                    ));
                }
            } else {
                out.push_str(&render_wrapped_define(&run[start]));
            }
            start += 1;
            continue;
        }
        // Greedily grow the aligned macro sub-run while every line stays within COLUMNS.
        let mut end = start + 1;
        let mut max_name = run[start].name.len();
        while end < run.len() {
            if reflow_len(&run[end]) > COLUMNS {
                break;
            }
            let next_max = max_name.max(run[end].name.len());
            if (start..=end).all(|k| aligned_len(&run[k], next_max) <= COLUMNS) {
                max_name = next_max;
                end += 1;
            } else {
                break;
            }
        }
        for e in &run[start..end] {
            let pad = max_name - e.name.len() + 1;
            match &e.comment {
                Some(cmt) => out.push_str(&format!(
                    "#define {}{}{} {cmt}\n",
                    e.name,
                    " ".repeat(pad),
                    e.value
                )),
                None => out.push_str(&format!(
                    "#define {}{}{}\n",
                    e.name,
                    " ".repeat(pad),
                    e.value
                )),
            }
        }
        start = end;
    }
}

fn align_define_runs(source: &str) -> String {
    let mut out = String::with_capacity(source.len() + 128);
    let mut in_block = false;
    let mut in_pp_cont = false;
    let mut run: Vec<DefineLine> = Vec::new();
    for line in source.lines() {
        let was_block = in_block;
        let _ = update_block_comment_state(line, &mut in_block);
        if was_block || in_block || in_pp_cont {
            flush_define_run(&run, &mut out);
            run.clear();
            out.push_str(line);
            out.push('\n');
            in_pp_cont = !in_block && line.ends_with('\\');
            continue;
        }
        if let Some(parsed) = parse_object_define(line) {
            run.push(parsed);
        } else {
            flush_define_run(&run, &mut out);
            run.clear();
            out.push_str(line);
            out.push('\n');
            in_pp_cont = line.ends_with('\\');
        }
    }
    flush_define_run(&run, &mut out);
    out
}

fn parse_designated_init(line: &str) -> Option<(&str, &str, &str)> {
    let trimmed = line.trim_start();
    let indent = &line[..line.len() - trimmed.len()];
    if !trimmed.starts_with('.') || trimmed.contains("/*") || trimmed.contains("//") {
        return None;
    }
    let eq = trimmed.find('=')?;
    // Ignore `==`, `!=`, etc.
    if trimmed.as_bytes().get(eq + 1) == Some(&b'=') {
        return None;
    }
    let field = trimmed[..eq].trim_end();
    if field.len() < 2
        || !field[1..]
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return None;
    }
    let value = trimmed[eq + 1..].trim_start();
    if value.is_empty() {
        return None;
    }
    Some((indent, field, value))
}

fn align_designated_init_runs(source: &str) -> String {
    let mut out = String::with_capacity(source.len() + 64);
    let mut in_block = false;
    let mut run: Vec<(String, String, String)> = Vec::new();
    let flush = |run: &mut Vec<(String, String, String)>, out: &mut String| {
        if run.is_empty() {
            return;
        }
        let max_field = run.iter().map(|(_, f, _)| f.len()).max().unwrap_or(0);
        for (indent, field, value) in run.drain(..) {
            let pad = max_field - field.len() + 1;
            let candidate = format!("{indent}{field}{}= {value}", " ".repeat(pad));
            if candidate.len() <= COLUMNS {
                out.push_str(&candidate);
            } else {
                out.push_str(&format!("{indent}{field} = {value}"));
            }
            out.push('\n');
        }
    };
    for line in source.lines() {
        let comment_active = update_block_comment_state(line, &mut in_block);
        if comment_active {
            flush(&mut run, &mut out);
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if let Some((indent, field, value)) = parse_designated_init(line) {
            if run.first().is_some_and(|(ind, _, _)| ind != indent) {
                flush(&mut run, &mut out);
            }
            run.push((indent.to_owned(), field.to_owned(), value.to_owned()));
        } else {
            flush(&mut run, &mut out);
            out.push_str(line);
            out.push('\n');
        }
    }
    flush(&mut run, &mut out);
    out
}

struct DeclOrAssign {
    indent: String,
    decl: Option<(String, String, String)>,
    assign_lhs: Option<String>,
    assign_rhs: Option<String>,
    comment: Option<String>,
    original: String,
}

fn parse_decl_or_assign(line: &str) -> Option<DeclOrAssign> {
    let trimmed = line.trim_start();
    if trimmed.is_empty()
        || trimmed.starts_with('#')
        || trimmed.starts_with('.')
        || trimmed.starts_with("/*")
        || trimmed.starts_with("//")
        || trimmed == "*"
        || trimmed.starts_with("* ")
        || trimmed.starts_with("typedef ")
        || trimmed.starts_with("return ")
        || trimmed.starts_with("if ")
        || trimmed.starts_with("else")
        || trimmed.starts_with("for ")
        || trimmed.starts_with("while ")
        || trimmed.starts_with("switch ")
        || trimmed.starts_with("case ")
        || trimmed.starts_with("default:")
        || trimmed.starts_with("goto ")
        || trimmed.starts_with("(void)")
        || trimmed.contains("/* ")
    {
        return None;
    }
    let indent = &line[..line.len() - trimmed.len()];
    let (code, comment) = if let Some(idx) = trimmed.find("/**<") {
        let c = trimmed[idx..].trim();
        if !c.ends_with("*/") {
            return None;
        }
        (trimmed[..idx].trim_end(), Some(c.to_owned()))
    } else if trimmed.contains("/*") || trimmed.contains("//") {
        return None;
    } else {
        (trimmed, None)
    };
    if code.is_empty() {
        return None;
    }
    // Check for `=` (not `==`, `!=`, `<=`, `>=`, `+=`, etc.).
    let eq_pos = code.as_bytes().windows(2).enumerate().find_map(|(i, w)| {
        if w[0] == b'='
            && w[1] != b'='
            && (i == 0
                || !matches!(
                    code.as_bytes()[i - 1],
                    b'=' | b'!'
                        | b'<'
                        | b'>'
                        | b'+'
                        | b'-'
                        | b'*'
                        | b'/'
                        | b'%'
                        | b'&'
                        | b'|'
                        | b'^'
                ))
        {
            Some(i)
        } else {
            None
        }
    });
    if let Some(eq) = eq_pos {
        let lhs = code[..eq].trim_end();
        let rhs = code[eq + 1..].trim_start();
        if lhs.is_empty() || rhs.is_empty() || !(rhs.ends_with(';') || rhs.ends_with('{')) {
            return None;
        }
        if let Some((ty, stars, rest)) = split_simple_declaration(lhs) {
            return Some(DeclOrAssign {
                indent: indent.to_owned(),
                decl: Some((ty.to_owned(), stars.to_owned(), rest.to_owned())),
                assign_lhs: None,
                assign_rhs: Some(rhs.to_owned()),
                comment,
                original: line.to_owned(),
            });
        }
        if !lhs.contains(' ') && !lhs.contains('(') {
            return Some(DeclOrAssign {
                indent: indent.to_owned(),
                decl: None,
                assign_lhs: Some(lhs.to_owned()),
                assign_rhs: Some(rhs.to_owned()),
                comment,
                original: line.to_owned(),
            });
        }
        return None;
    }
    // No `=`: must be a simple declaration ending in `;` (no function calls/prototypes).
    let no_semi = code.strip_suffix(';')?;
    if no_semi.contains('(') || no_semi.contains(')') {
        return None;
    }
    let (ty, stars, rest) = split_simple_declaration(no_semi)?;
    Some(DeclOrAssign {
        indent: indent.to_owned(),
        decl: Some((ty.to_owned(), stars.to_owned(), rest.to_owned())),
        assign_lhs: None,
        assign_rhs: None,
        comment,
        original: line.to_owned(),
    })
}

fn flush_decl_assign_run(run: &[DeclOrAssign], out: &mut String) {
    if run.is_empty() {
        return;
    }
    let mut start = 0usize;
    while start < run.len() {
        let mut end = start + 1;
        while end < run.len() {
            let sub = &run[start..=end];
            let max_decl_col = sub
                .iter()
                .filter_map(|item| {
                    item.decl
                        .as_ref()
                        .map(|(ty, stars, _)| ty.len() + 1 + stars.len())
                })
                .max()
                .unwrap_or(0);
            let fits_all = sub.iter().all(|item| {
                let lhs_len = if let Some((ty, stars, rest)) = &item.decl {
                    let pad = max_decl_col.saturating_sub(ty.len() + stars.len()).max(1);
                    item.indent.len() + ty.len() + pad + stars.len() + rest.len()
                } else if let Some(lhs) = &item.assign_lhs {
                    item.indent.len() + lhs.len()
                } else {
                    item.original.len()
                };
                let full_len = lhs_len
                    + item.assign_rhs.as_deref().map_or(1, |r| 3 + r.len())
                    + item.comment.as_deref().map_or(0, |c| 1 + c.len());
                full_len <= COLUMNS
            });
            if fits_all {
                end += 1;
            } else {
                break;
            }
        }
        flush_decl_assign_subrun(&run[start..end], out);
        start = end;
    }
}

fn flush_decl_assign_subrun(run: &[DeclOrAssign], out: &mut String) {
    if run.is_empty() {
        return;
    }
    if run.len() == 1 {
        out.push_str(&run[0].original);
        out.push('\n');
        return;
    }
    let max_decl_col = run
        .iter()
        .filter_map(|item| {
            item.decl
                .as_ref()
                .map(|(ty, stars, _)| ty.len() + 1 + stars.len())
        })
        .max()
        .unwrap_or(0);
    let mut rendered_lhs: Vec<String> = Vec::with_capacity(run.len());
    for item in run {
        if let Some((ty, stars, rest)) = &item.decl {
            let pad = max_decl_col.saturating_sub(ty.len() + stars.len()).max(1);
            rendered_lhs.push(format!(
                "{}{ty}{}{stars}{rest}",
                item.indent,
                " ".repeat(pad)
            ));
        } else if let Some(lhs) = &item.assign_lhs {
            rendered_lhs.push(format!("{}{lhs}", item.indent));
        } else {
            rendered_lhs.push(item.original.clone());
        }
    }
    let width = run
        .iter()
        .zip(&rendered_lhs)
        .filter(|(item, _)| item.assign_rhs.is_some())
        .map(|(_, lhs)| lhs.len())
        .max()
        .unwrap_or(0);
    for (item, lhs) in run.iter().zip(&rendered_lhs) {
        let code = if let Some(rhs) = &item.assign_rhs {
            let candidate = format!("{lhs:width$} = {rhs}");
            if candidate.len() + item.comment.as_deref().map_or(0, |c| 1 + c.len()) <= COLUMNS {
                candidate
            } else {
                format!("{lhs} = {rhs}")
            }
        } else {
            format!("{lhs};")
        };
        match &item.comment {
            Some(cmt) => out.push_str(&format!("{code} {cmt}\n")),
            None => out.push_str(&format!("{code}\n")),
        }
    }
}

fn align_trailing_comment_runs(source: &str) -> String {
    let mut out = String::with_capacity(source.len() + 128);
    let mut in_block = false;
    let mut run: Vec<(String, String)> = Vec::new();
    let flush = |run: &mut Vec<(String, String)>, out: &mut String| {
        let mut start = 0usize;
        while start < run.len() {
            let mut end = start + 1;
            let mut max_code = run[start].0.len();
            while end < run.len() {
                let next_max = max_code.max(run[end].0.len());
                let fits = (start..=end).all(|k| next_max + 1 + run[k].1.len() <= COLUMNS);
                if fits {
                    max_code = next_max;
                    end += 1;
                } else {
                    break;
                }
            }
            for (code, cmt) in &run[start..end] {
                let pad = max_code - code.len() + 1;
                out.push_str(&format!("{code}{}{cmt}\n", " ".repeat(pad)));
            }
            start = end;
        }
        run.clear();
    };
    for line in source.lines() {
        let was_block = in_block;
        let _ = update_block_comment_state(line, &mut in_block);
        if was_block || in_block {
            flush(&mut run, &mut out);
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if let Some(idx) = line.find("/**<")
            && line.ends_with("*/")
            && !line[..idx].trim().is_empty()
            && !line[..idx].contains("/*")
        {
            let code = line[..idx].trim_end().to_owned();
            let cmt = line[idx..].trim().to_owned();
            run.push((code, cmt));
        } else {
            flush(&mut run, &mut out);
            out.push_str(line);
            out.push('\n');
        }
    }
    flush(&mut run, &mut out);
    out
}

fn align_decl_and_assign_runs(source: &str) -> String {
    let mut out = String::with_capacity(source.len() + 128);
    let mut in_block = false;
    let mut run: Vec<DeclOrAssign> = Vec::new();
    for line in source.lines() {
        let comment_active = update_block_comment_state(line, &mut in_block);
        if comment_active {
            flush_decl_assign_run(&run, &mut out);
            run.clear();
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if let Some(parsed) = parse_decl_or_assign(line) {
            let same_indent = run
                .first()
                .is_none_or(|first| first.indent == parsed.indent);
            let opens_brace = parsed
                .assign_rhs
                .as_deref()
                .is_some_and(|rhs| rhs.ends_with('{'));
            if !same_indent {
                flush_decl_assign_run(&run, &mut out);
                run.clear();
            }
            run.push(parsed);
            if opens_brace {
                flush_decl_assign_run(&run, &mut out);
                run.clear();
            }
        } else {
            flush_decl_assign_run(&run, &mut out);
            run.clear();
            out.push_str(line);
            out.push('\n');
        }
    }
    flush_decl_assign_run(&run, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rule_2_5_is_documented_once_per_macro_group() {
        let entries = [("A", "1u"), ("B", "2u"), ("C", "3u")];
        let macros = commented_defines(&entries, "Handle.");
        for group in [
            required_defines(&entries, "Handle.", "TPS_ECUC_02108"),
            retained_defines(&entries, "Handle.", &["A", "B"]),
        ] {
            assert_eq!(group.matches("MR12 RULE 2.5").count(), 1);
            assert!(group.ends_with(&macros));
        }
        assert!(required_defines(&entries[..0], "Handle.", "TPS_ECUC_02108").is_empty());
        assert_eq!(retained_defines(&entries, "Handle.", &[]), macros);
    }

    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|item| (*item).to_owned()).collect()
    }

    #[test]
    fn structural_boundaries_preserve_sections_linkage_and_nested_guards() {
        assert_eq!(
            section("RTE_App", "Rte", "CODE", true),
            "#define RTE_App_START_SEC_CODE\n#include \"Rte_MemMap.h\"\n"
        );
        assert_eq!(
            section("App", "App", "VAR_CLEARED_UNSPECIFIED", false),
            "#define App_STOP_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"App_MemMap.h\"\n"
        );
        assert_eq!(
            linkage(true),
            "#ifdef __cplusplus\nextern \"C\"\n{\n#endif\n"
        );
        assert_eq!(linkage(false), "#ifdef __cplusplus\n}\n#endif\n");
        assert_eq!(
            header("A_H", "#if VALUE\n#endif"),
            "#ifndef A_H\n#define A_H\n#if VALUE\n#endif\n#endif\n"
        );
    }

    #[test]
    fn contract_conditions_preserve_compact_and_paragraph_layouts() {
        let render = |paragraphs| {
            contract_comment(
                "Run.",
                [
                    ContractLine::Detail("@par Return"),
                    ContractLine::Detail("None."),
                    ContractLine::Condition("Preconditions", "Ready."),
                    ContractLine::Condition("Context", "Owner."),
                ],
                paragraphs,
            )
        };
        assert_eq!(
            render(false),
            "/** Run.\n * @par Return\n * None.\n * Preconditions: Ready.\n * Context: Owner.\n */\n"
        );
        assert_eq!(
            render(true),
            "/** Run.\n * @par Return\n * None.\n *\n * Preconditions: Ready.\n *\n * Context: Owner.\n */\n"
        );
    }

    #[test]
    fn signatures_and_conditions_wrap_deterministically() {
        let params = strings(&["CounterType CounterID", "TimeInMicrosecondsType *Value"]);
        assert_eq!(
            signature(
                "StatusType",
                "OsService_GetCounterValue",
                &params,
                ";",
                false
            ),
            "StatusType OsService_GetCounterValue(CounterType CounterID, TimeInMicrosecondsType *Value);"
        );
        let long = signature(
            "RTE_SEC_CODE StatusType",
            "OsService_SystemCounter_GetExtendedCounterValue",
            &params,
            "",
            true,
        );
        assert_eq!(
            long,
            "RTE_SEC_CODE StatusType\nOsService_SystemCounter_GetExtendedCounterValue(CounterType CounterID, TimeInMicrosecondsType *Value)"
        );
        let very_long = signature(
            "RTE_Rte_SEC_CODE StatusType",
            "OsService_SystemCounter_GetElapsedValue",
            &strings(&[
                "CounterType CounterID",
                "TimeInMicrosecondsType *Value",
                "TimeInMicrosecondsType *ElapsedValue",
            ]),
            ";",
            true,
        );
        assert_eq!(
            very_long,
            "RTE_Rte_SEC_CODE StatusType OsService_SystemCounter_GetElapsedValue(\n    CounterType             CounterID,\n    TimeInMicrosecondsType *Value,\n    TimeInMicrosecondsType *ElapsedValue);"
        );
        let cond = condition(
            "if",
            &strings(&[
                "defined(RTE_EchoApplication_STOP_SEC_VAR_INIT_UNSPECIFIED)",
                "defined(RTE_Ecu_START_SEC_CODE)",
                "defined(RTE_Ecu_STOP_SEC_CODE)",
            ]),
        );
        assert_eq!(
            cond,
            "#if defined(RTE_EchoApplication_STOP_SEC_VAR_INIT_UNSPECIFIED) || defined(RTE_Ecu_START_SEC_CODE) || \\\n    defined(RTE_Ecu_STOP_SEC_CODE)\n"
        );
    }

    #[test]
    fn compound_assignments_end_the_alignment_run() {
        assert_eq!(
            normalize_c_formatting("x = 1;\ndata[0] = 2;\nwork->message.resDataLen += 4u;\n"),
            "x       = 1;\ndata[0] = 2;\nwork->message.resDataLen += 4u;\n"
        );
    }

    #[test]
    fn align_attributes_and_tables() {
        assert_eq!(
            normalize_c_formatting(
                "static uint8 x DEMO_SEC_DATA;\nstatic uint16 y[2] DEMO_SEC_DATA;\n"
            ),
            "static uint8  x DEMO_SEC_DATA;\nstatic uint16 y[2] DEMO_SEC_DATA;\n"
        );
        let rows = [
            Item::Row(strings(&["1u", "TRUE"])),
            Item::Row(strings(&["22u", "FALSE"])),
        ];
        assert_eq!(
            labeled_initializer("const T x[]", "", &rows, &["id", "ok"]),
            "const T x[] = {\n    {.id = 1u,  .ok = TRUE },\n    {.id = 22u, .ok = FALSE},\n};"
        );
    }

    #[test]
    fn table_width_includes_padding_indent_and_punctuation() {
        let rows = [
            Item::Row(vec!["a".repeat(99), "b".into()]),
            Item::Row(vec!["a".into(), "b".repeat(99)]),
            Item::Row(vec!["a".repeat(100), "b".into()]),
        ];
        let body = table_rows(&rows, &["x", "yz"], "    ");
        assert!(fits(&body));
        assert_eq!(body.lines().next().unwrap().len(), 120);
        assert!(body.contains(&format!(
            "    {{\n        .x  = {},\n        .yz = b,\n    }},",
            "a".repeat(100)
        )));
    }

    #[test]
    #[should_panic(expected = "members:")]
    fn a_short_row_must_have_all_members() {
        labeled_initializer("T x[]", "", &[Item::Row(strings(&["1u"]))], &["id", "ok"]);
    }

    #[test]
    #[should_panic(expected = "duplicate member")]
    fn a_member_may_only_be_designated_once() {
        labeled_initializer(
            "T x[]",
            "",
            &[Item::Row(strings(&["1u", "2u"]))],
            &["id", "id"],
        );
    }

    #[test]
    #[should_panic(expected = "scalar in structure table")]
    fn table_rejects_scalar_items() {
        labeled_initializer(
            "T x[]",
            "",
            &[Item::Value("1u".into()), Item::Row(strings(&["2u"]))],
            &["id"],
        );
    }

    #[test]
    fn single_object_compacts_or_aligns_without_postprocessing() {
        let fields = [Item::Value("1u".into()), Item::Value("TRUE".into())];
        let render = |attr| labeled_initializer("T x", attr, &fields, &["id", "enabled"]);
        assert_eq!(render(""), "T x = {.id = 1u, .enabled = TRUE};");
        let attr = "A".repeat(100);
        assert_eq!(
            render(&attr),
            format!("T x {attr} = {{\n    .id      = 1u,\n    .enabled = TRUE,\n}};")
        );
    }

    #[test]
    fn multiline_values_follow_the_outer_declaration_indent() {
        let port = Item::Value("{\n    .read = Read,\n}".into());
        let render =
            |attr| labeled_initializer("T object", attr, std::slice::from_ref(&port), &["port"]);
        assert_eq!(
            render(""),
            "T object = {\n    .port = {\n        .read = Read,\n    },\n};"
        );
        let attr = "A".repeat(109);
        assert_eq!(
            render(&attr),
            format!(
                "T object\n    {attr} = {{\n        .port = {{\n            .read = Read,\n        }},\n}};"
            )
        );
    }

    #[test]
    #[should_panic(expected = "T x")]
    fn single_object_requires_all_members() {
        labeled_initializer("T x", "", &[Item::Value("1u".into())], &["id", "ok"]);
    }

    #[test]
    #[should_panic(expected = "duplicate member")]
    fn single_object_rejects_duplicate_labels() {
        labeled_initializer(
            "T x",
            "",
            &[Item::Value("1u".into()), Item::Value("2u".into())],
            &["id", "id"],
        );
    }

    #[test]
    fn objects_and_tables_reject_missing_or_invalid_member_names() {
        for label in ["", "1st", "x-y", "a b", "ø"] {
            for item in [Item::Value("0u".into()), Item::Row(strings(&["0u"]))] {
                assert!(
                    std::panic::catch_unwind(|| {
                        labeled_initializer("T x", "", &[item], &[label])
                    })
                    .is_err(),
                    "{label:?}"
                );
            }
        }
    }

    #[test]
    fn initializers_and_defines_render_cleanly() {
        let items = [Item::Value("0u".into()), Item::Value("0u".into())];
        assert_eq!(
            initializer("static const T x", "", &items),
            "static const T x = {0u, 0u};"
        );
        let row = Item::Row(vec!["7u".into(), "9u".into()]);
        assert_eq!(
            labeled_initializer("const T x[]", "ATTR", &[row], &["a", "b"]),
            "const T x[] ATTR = {\n    {.a = 7u, .b = 9u},\n};"
        );
        assert_eq!(
            defines(&[("RTE_E_OK", "0U"), ("RTE_E_LIMIT", "130U")]),
            "#define RTE_E_OK 0U\n#define RTE_E_LIMIT 130U\n"
        );
        assert_eq!(
            commented_defines(&[("A", "1U")], "API alias."),
            "#define A 1U /**< API alias. */\n"
        );
    }

    #[test]
    fn adjacent_sections_keep_memory_class_and_header_boundaries() {
        let mut source = String::new();
        begin_section(&mut source, "RTE_Com", "Rte", "CODE");
        source.push_str("void first(void) {}\n");
        source.push_str(&section("RTE_Com", "Rte", "CODE", false));
        source.push('\n');
        begin_section(&mut source, "RTE_Com", "Rte", "CODE");
        assert_eq!(source.matches("#define RTE_Com_START_SEC_CODE").count(), 1);
        source.push_str("void second(void) {}\n");
        source.push_str(&section("RTE_Com", "Rte", "CODE", false));
        begin_section(
            &mut source,
            "RTE_Com",
            "Rte",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
        );
        assert!(source.contains(&section("RTE_Com", "Rte", "CODE", false)));
    }

    #[test]
    fn generated_banner_and_numbered_dividers_are_pure_ascii_and_sequential() {
        let header = generated_file_header("Xcp_Cfg.h", "Xcp", Some("BodyController"), None);
        assert!(header.is_ascii());
        assert!(header.contains("AUTO-GENERATED  |  DO NOT EDIT"));
        assert!(header.contains("@file       Xcp_Cfg.h"));
        assert!(header.contains("@module     Xcp"));
        assert!(header.contains(&format!("@generator  Autra v{GENERATOR_VERSION}")));
        assert!(header.contains("@project    BodyController"));
        assert!(header.contains("@standard   AUTOSAR CP R24-11  |  MISRA C:2012"));
        let without_project = generated_file_header("CanIf_Cfg.h", "CanIf", None, None);
        assert!(!without_project.contains("@project"));

        let sample = format!(
            "/** @file Legacy. */\n{}#include \"A.h\"\n{}#define X 1u\n",
            banner("Includes"),
            banner("Public Macros"),
        );
        let stamped = stamp_generated_file("include/A_Cfg.h", None, Some("Demo"), &sample);
        assert!(stamped.contains(" *  [01] INCLUDES\n * ============================================================================ */\n\n#include \"A.h\""));
        assert!(stamped.contains(" *  [02] PUBLIC MACROS & CONSTANTS\n * ============================================================================ */\n\n#define X 1u"));
        assert!(!stamped.contains("[00]"));
    }

    #[test]
    fn comments_wrap_at_the_last_fitting_space() {
        let text = "word ".repeat(30);
        let wrapped = comment(" * ", text.trim_end());
        assert!(
            wrapped
                .lines()
                .all(|line| line.len() <= COLUMNS && line.starts_with(" * "))
        );
        assert_eq!(wrapped.lines().count(), 2);
    }
}
