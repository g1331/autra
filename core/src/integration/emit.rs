//! C99, ARXML, MemMap, and ECU package emitters consuming the validated plan.

pub(in crate::integration) mod arti;
pub(in crate::integration) mod artifacts;
pub(in crate::integration) mod c_layout;
pub(in crate::integration) mod contracts;
pub(crate) mod ecu;
pub(in crate::integration) mod ecu_config;
pub(crate) mod handoff;
pub(in crate::integration) mod memmap;
pub(in crate::integration) mod module_documentation;
pub(in crate::integration) mod outputs;
pub(in crate::integration) mod rte;

// Plan contracts and shared integration helpers consumed by emitters.
use super::{
    ContractArgument, DiagnosticCategory, DiagnosticContract, InputSource, PROFILE,
    PlanDescription, PlanDiagnostic, SignalChannel, SymbolContract, ValidatedIntegrationPlan,
    can_id, can_runtime, catalog, com, comm_service, component, composition, configuration, graph,
    mode_binding, module_contracts, native_configuration, os_service, rte_memory, rte_types,
    schedule, short_name, signals, symbolic_names, xml_text,
};
