//! Interactive integration editing for signals, connections, and variant differences.

pub(crate) mod connections;
pub(crate) mod edits;
pub(in crate::integration) mod signal;

pub(crate) use edits::*;

// Aliases and shared types used by editor submodules.
use super::{
    ConnectionChoice, ConnectionEdit, DiagnosticCategory, PlanDescription, PlanDiagnostic,
    SignalChannel, SignalSetting, ValidatedIntegrationPlan, can_id,
};
use connections as editor_connections;
use edits as editor;
