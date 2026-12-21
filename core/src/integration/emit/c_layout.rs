//! Deterministic C99 layout helpers for generated code.
//!
//! Emitters render each file once in a readable, deterministic C shape without
//! simulating LLVM `clang-format` penalty heuristics; `.clang-format` remains
//! enforced on handwritten `runtime/` C sources.

/// A 78-column divider shared with the handwritten C layout checked by quality.
pub(crate) fn banner(title: &str) -> String {
    format!(
        "\n/* === {title} {:=<width$} */\n",
        "",
        width = 67 - title.len()
    )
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
extern "C" {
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
    format!("{}{body}\n#endif\n", header_start(guard))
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
const COLUMNS: usize = 100;

fn fits(text: &str) -> bool {
    text.lines().all(|line| line.len() <= COLUMNS)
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
    let head = format!("{prefix} {name}");
    let one = format!("{head}({}){end}", params.join(", "));
    if fits(&one) || params.is_empty() {
        return one;
    }
    let items = params.join(",\n    ");
    format!("{head}(\n    {items}){end}")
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
    let one = format!("{indent}{head}({}){end}", args.join(", "));
    if fits(&one) || args.is_empty() {
        return one;
    }
    let items = args.join(&format!(",\n{indent}    "));
    format!("{indent}{head}(\n{indent}    {items}){end}")
}

/// A definition whose body is one statement, or empty; on one line when it fits.
pub(crate) fn short_function(head: &str, statement: &str) -> String {
    let body = if statement.is_empty() {
        "{}".to_owned()
    } else {
        format!("{{ {statement} }}")
    };
    let one = format!("{head} {body}");
    if fits(&one) {
        one
    } else if statement.is_empty() {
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

impl Item {
    fn inline(&self) -> String {
        match self {
            Item::Value(value) => value.clone(),
            Item::Row(fields) => format!("{{{}}}", fields.join(", ")),
        }
    }
}

/// A braced initializer `{declaration} {attribute} = {...};`.
/// Short scalar lists stay on one line; tables and long lists place one item per line.
pub(crate) fn initializer(declaration: &str, attribute: &str, items: &[Item]) -> String {
    let head = if attribute.is_empty() {
        declaration.to_owned()
    } else {
        format!("{declaration} {attribute}")
    };
    let table = items.iter().any(|item| matches!(item, Item::Row(_)));
    let inline = format!(
        "{{{}}}",
        items
            .iter()
            .map(Item::inline)
            .collect::<Vec<_>>()
            .join(", ")
    );
    let one = format!("{head} = {inline};");
    if fits(&one) && !table {
        return one;
    }
    let mut body = String::new();
    for item in items {
        let line = format!("    {},", item.inline());
        match item {
            Item::Row(fields) if !fits(&line) => {
                body.push_str("    {\n");
                for field in fields {
                    body.push_str(&format!("        {field},\n"));
                }
                body.push_str("    },\n");
            }
            _ => body.push_str(&format!("{line}\n")),
        }
    }
    format!("{head} = {{\n{body}}};")
}

/// A preprocessor disjunction; long conditions break with explicit line continuations.
pub(crate) fn condition(directive: &str, clauses: &[String]) -> String {
    let one = format!("#{directive} {}", clauses.join(" || "));
    if fits(&one) || clauses.len() <= 1 {
        return format!("{one}\n");
    }
    format!("#{directive} {}\n", clauses.join(" || \\\n    "))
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
            "#ifdef __cplusplus\nextern \"C\" {\n#endif\n"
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
            "RTE_CODE StatusType",
            "OsService_SystemCounter_GetCounterValue",
            &params,
            "",
            true,
        );
        assert_eq!(
            long,
            "RTE_CODE StatusType OsService_SystemCounter_GetCounterValue(\n    CounterType CounterID,\n    TimeInMicrosecondsType *Value)"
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
            "#if defined(RTE_EchoApplication_STOP_SEC_VAR_INIT_UNSPECIFIED) || \\\n    defined(RTE_Ecu_START_SEC_CODE) || \\\n    defined(RTE_Ecu_STOP_SEC_CODE)\n"
        );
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
            initializer("const T x[]", "ATTR", &[row]),
            "const T x[] ATTR = {\n    {7u, 9u},\n};"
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
