//! Planning, generation and editing of the mainline integration.
use super::*;

mod communication;
mod contracts;
mod dem;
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
