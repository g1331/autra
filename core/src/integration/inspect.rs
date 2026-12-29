//! Source-backed ARXML graph parsing, semantic inspection, and immutable plan building.

pub(in crate::integration) mod adc;
pub(crate) mod can_id;
pub(in crate::integration) mod can_runtime;
pub(in crate::integration) mod cantrcv;
pub(in crate::integration) mod catalog;
pub(in crate::integration) mod cdd;
pub(in crate::integration) mod com;
pub(in crate::integration) mod comm_service;
pub(in crate::integration) mod component;
pub(in crate::integration) mod composition;
pub(in crate::integration) mod configuration;
pub(in crate::integration) mod dem;
pub(in crate::integration) mod diagnostic;
pub(in crate::integration) mod dio;
mod ecuc_helpers;
pub(in crate::integration) mod ecum;
pub(in crate::integration) mod gpt;
pub(in crate::integration) mod graph;
pub(in crate::integration) mod iohwab;
pub(in crate::integration) mod lin;
pub(in crate::integration) mod mode;
pub(in crate::integration) mod mode_binding;
pub(in crate::integration) mod module_contracts;
pub(in crate::integration) mod native_configuration;
mod network_management;
pub(in crate::integration) mod os_service;
pub(in crate::integration) mod os_tasks;
pub(in crate::integration) mod os_timing;
pub(in crate::integration) mod persistence;
pub(in crate::integration) mod plan;
pub(in crate::integration) mod pwm;
pub(in crate::integration) mod routing;
pub(in crate::integration) mod rte_configuration;
pub(in crate::integration) mod rte_memory;
pub(in crate::integration) mod rte_types;
pub(in crate::integration) mod schedule;
pub(in crate::integration) mod signals;
pub(in crate::integration) mod symbolic_names;
pub(in crate::integration) mod watchdog;
pub(in crate::integration) mod xcp;

// Re-exports and shared integration items used by inspection submodules.
use super::{
    CommunicationIntegerType, ContractArgument, DiagnosticCategory, FORMAT_VERSION,
    InputInspection, InputSource, ObjectIdentity, PlanDescription, PlanDiagnostic, SignalChannel,
    SourceIdentity, SymbolContract, c_layout, contracts, ecu, inspect_inputs_native, outputs,
    short_name, xml_text,
};
