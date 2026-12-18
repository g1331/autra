//! Helpers shared by the test binaries.
// Loaded via `#[path = "../support/mod.rs"]` from sibling integration test crates,
// so rustc resolves child modules relative to this directory.
#![allow(clippy::mod_module_files)]
pub(crate) mod analysis_samples;
pub(crate) mod com_phase_two;
pub(crate) mod com_protection;
pub(crate) mod definition_sources;
pub(crate) mod dem;
mod dem_services;
pub(crate) mod ecum_wdg_cantrcv;
pub(crate) mod external_sdk;
pub(crate) mod generated_packages;
pub(crate) mod io_mcal;
pub(crate) mod lin_stack;
pub(crate) mod mainline;
pub(crate) mod multichannel;
pub(crate) mod nm;
pub(crate) mod os_variants;
pub(crate) mod packages;
pub(crate) mod persistence;
pub(crate) mod production_can;
pub(crate) mod protocol_oracles;
pub(crate) mod rte_tasks;
pub(crate) mod rule_inputs;
#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
pub(crate) mod sealed_builds;
pub(crate) mod tooling;
pub(crate) mod uds;
pub(crate) mod workspace;
