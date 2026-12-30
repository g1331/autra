//! Planning, generation and editing of the mainline integration.
use super::*;

mod communication;
mod contracts;
mod dem;
mod dem_storage;
mod descriptions;
mod det;
mod diagnostic_configuration;
mod diagnostics;
mod ecum_wdg_cantrcv;
mod handoff;
mod io_mcal;
mod lin_stack;
mod linked_edits;
mod modes;
mod nm;
mod os;
mod os_configuration;
mod persistence;
mod rte;
mod rte_vendor;
mod scheduling;
mod single_component;
mod symbolic_names;
mod system_profile;
mod validation;
mod workbench;
mod workspace;
mod xcp;

#[test]
fn input_sha256_preserves_lowercase_hex_and_leading_zero_bytes() {
    use autosar_config_core::integration::InputSource;

    for (bytes, expected) in [
        (
            "",
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        ),
        (
            "abc",
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        ),
        (
            "286",
            "00328ce57bbc14b33bd6695bc8eb32cdf2fb5f3a7d89ec14a42825e15d39df60",
        ),
    ] {
        let source = InputSource::new("input.arxml", bytes.as_bytes().to_vec()).unwrap();
        assert_eq!(source.sha256(), expected);
    }
}
mod uds;

/// Collapse line continuations and runs of whitespace to single spaces for semantic C checks.
pub(super) fn collapse_c_ws(text: &str) -> String {
    text.replace("\\\n", " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn has_definition(node: roxmltree::Node<'_, '_>, definition: &str) -> bool {
    node.children().any(|child| {
        child.has_tag_name("DEFINITION-REF")
            && child
                .text()
                .is_some_and(|text| text.ends_with(&format!("/{definition}")))
    })
}

fn assert_profile_rejected(
    label: &str,
    invalid: &[autosar_config_core::integration::InputSource],
    code: &str,
    suffix: &str,
) {
    use autosar_config_core::model::Severity;
    use autosar_config_core::project_model::ValidationScope;

    let validation = normal_validation(invalid);
    let def_errors: Vec<_> = validation
        .diagnostics
        .iter()
        .filter(|d| {
            matches!(d.scope, ValidationScope::Definition) && matches!(d.severity, Severity::Error)
        })
        .collect();
    assert!(
        def_errors.is_empty(),
        "{label}: expected R24-11 definition validation to accept value, got {def_errors:?}"
    );
    assert!(
        validation.diagnostics.iter().any(|d| {
            matches!(d.scope, ValidationScope::TargetGeneration)
                && d.code == code
                && d.path.as_deref().is_some_and(|path| path.ends_with(suffix))
        }),
        "{label}: expected target-generation rejection {code} at {suffix}, got {:?}",
        validation.diagnostics
    );
    let issues = build(invalid)
        .err()
        .unwrap_or_else(|| panic!("{label}: expected inspect rejection"));
    assert!(
        issues.iter().any(|issue| {
            issue.code == code
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.ends_with(suffix))
        }),
        "{label}: {issues:?}"
    );
}
