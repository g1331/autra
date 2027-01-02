//! Tests that need neither native tools nor official archives.
//!
//! Shared support modules serve every binary; each uses only part of them.
#![allow(dead_code)]

#[path = "../support/mod.rs"]
mod support;
use support::*;
use support::{mainline::*, os_variants::*, workspace::Scratch};

mod app_unit_tests;
mod assembly;
mod autra_project;
mod c_analysis;
mod dbc;
mod dbc_channel_addition;
mod dbc_channel_removal;
mod dbc_perf;
mod definitions;
mod delivery;
mod delivery_modes;
mod diagnostic_changes;
mod external_sdk;
mod format_compat;
mod gateway;
mod integration;
mod lin_workbench;
mod messages;
mod odx;
mod protocol_oracles;
mod r11_reference;
mod rules;
mod rx_signal_chain;
mod rx_signal_chain_packages;
mod variants;
mod workspace;
