//! Stateful `Mock_Rte` test stub and user-owned `app/tests/` Unity seed emitter.
//!
//! Emitted strictly on opt-in (`with_app_tests = true`) in `standalone-virtual-ecu` mode.
//! Provides zero-external-script-dependency white-box unit testing for application SWCs
//! (ASPICE SWE.4) using pinned MIT ThrowTheSwitch Unity and CTest.

use super::c_layout;
use super::component::{DataPort, c_name, scalar_initializer};
use super::composition::{Component, CompositionContract, Operation, data_symbol};
use super::{PlanDiagnostic, ValidatedIntegrationPlan, handoff, short_name};
use std::collections::{BTreeMap, BTreeSet};

/// Relative path of the create-only user example test seeded when `app/tests/` is empty.
pub const APP_TEST_EXAMPLE_PATH: &str = "app/tests/test_app_example.c";

/// Generator-managed directory holding `Mock_Rte.{h,c}` and pinned Unity sources.
pub const TEST_MOCKS_DIR: &str = "generated/test_mocks";

struct SrMockEntry<'a> {
    component_scope: String,
    key: String,
    rte_symbol: String,
    port: &'a DataPort,
    native_scalar: Option<String>,
}

struct CsMockEntry<'a> {
    component_scope: String,
    key: String,
    operation: &'a Operation,
}

struct ModeMockEntry {
    component_scope: String,
    key: String,
    mode_type: String,
    initial_value: u32,
    read_symbol: Option<String>,
    switch_symbol: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ArgSnapshotKind {
    None,
    ScalarIn,
    PointerIn,
    PointerInOut,
    FixedArrayIn(u32),
}

fn classify_arg_snapshot(
    composition: &CompositionContract,
    arg: &super::ContractArgument,
) -> ArgSnapshotKind {
    let stripped = arg.native_type.trim_start_matches("const ").trim();
    if let Some(len) = composition
        .types
        .iter()
        .find(|ty| ty.symbol == stripped && ty.array_length.is_some())
        .and_then(|ty| ty.array_length)
    {
        return if arg.direction == "IN" {
            ArgSnapshotKind::FixedArrayIn(len)
        } else {
            ArgSnapshotKind::None
        };
    }
    match arg.direction.as_str() {
        "IN" => {
            if arg.native_type.trim_end().ends_with('*') {
                ArgSnapshotKind::PointerIn
            } else {
                ArgSnapshotKind::ScalarIn
            }
        }
        "INOUT" if arg.native_type.trim_end().ends_with('*') => ArgSnapshotKind::PointerInOut,
        _ => ArgSnapshotKind::None,
    }
}

fn pointer_base_type(native_type: &str) -> String {
    native_type
        .trim()
        .trim_end_matches('*')
        .trim()
        .trim_start_matches("const ")
        .trim()
        .to_owned()
}

fn zero_scalar_literal(composition: &CompositionContract, c_type: &str) -> String {
    let underlying = composition
        .types
        .iter()
        .find(|ty| ty.symbol == c_type)
        .map_or(c_type, |ty| ty.native_type.as_str());
    match underlying {
        "boolean" => "FALSE".to_owned(),
        "float32" => "0.0F".to_owned(),
        "float64" => "0.0".to_owned(),
        s if s.starts_with("sint") => "0".to_owned(),
        _ => format!("({c_type})0u"),
    }
}

fn disambiguate_keys(raw: &[(String, String)]) -> Vec<String> {
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for (_, base) in raw {
        *counts.entry(base.as_str()).or_insert(0) += 1;
    }
    raw.iter()
        .map(|(scope, base)| {
            if counts.get(base.as_str()).copied().unwrap_or(0) > 1 {
                format!("{scope}_{base}")
            } else {
                base.clone()
            }
        })
        .collect()
}

fn collect_app_components<'a>(
    composition: &'a CompositionContract,
    slots: &[crate::generator::delivery::ApplicationSlotDescriptor],
) -> Vec<&'a Component> {
    composition
        .components
        .iter()
        .filter(|component| {
            slots
                .iter()
                .any(|slot| slot.component_path == component.component)
        })
        .collect()
}

fn collect_entries<'a>(
    composition: &'a CompositionContract,
    app_components: &[&'a Component],
) -> (
    Vec<SrMockEntry<'a>>,
    Vec<CsMockEntry<'a>>,
    Vec<ModeMockEntry>,
) {
    // 1. S/R data ports
    let sr_raw: Vec<(String, String)> = app_components
        .iter()
        .flat_map(|component| {
            let scope = c_name(short_name(&component.component));
            component.data_ports.iter().map(move |port| {
                (
                    scope.clone(),
                    format!("{}_{}", c_name(&port.name), c_name(&port.element_name)),
                )
            })
        })
        .collect();
    let sr_keys = disambiguate_keys(&sr_raw);
    let mut sr_entries = Vec::new();
    let mut sr_index = 0usize;
    for component in app_components {
        let scope = c_name(short_name(&component.component));
        for port in &component.data_ports {
            let native_scalar = if port.array_initial.is_empty() && port.record_members.is_empty() {
                composition
                    .types
                    .iter()
                    .find(|ty| ty.symbol == port.c_type)
                    .map(|ty| ty.native_type.clone())
                    .or_else(|| Some(port.c_type.clone()))
            } else {
                None
            };
            sr_entries.push(SrMockEntry {
                component_scope: scope.clone(),
                key: sr_keys[sr_index].clone(),
                rte_symbol: data_symbol(component, port),
                port,
                native_scalar,
            });
            sr_index += 1;
        }
    }

    // 2. C/S client ports (operation.read == true)
    let cs_raw: Vec<(String, String)> = app_components
        .iter()
        .flat_map(|component| {
            let scope = c_name(short_name(&component.component));
            component
                .operations
                .iter()
                .filter(|op| op.read)
                .map(move |op| {
                    (
                        scope.clone(),
                        format!(
                            "{}_{}",
                            c_name(short_name(&op.port)),
                            c_name(short_name(&op.operation))
                        ),
                    )
                })
        })
        .collect();
    let cs_keys = disambiguate_keys(&cs_raw);
    let mut cs_entries = Vec::new();
    let mut cs_index = 0usize;
    for component in app_components {
        let scope = c_name(short_name(&component.component));
        for operation in component.operations.iter().filter(|op| op.read) {
            cs_entries.push(CsMockEntry {
                component_scope: scope.clone(),
                key: cs_keys[cs_index].clone(),
                operation,
            });
            cs_index += 1;
        }
    }

    // 3. Mode ports on application components
    let mut grouped_modes: BTreeMap<(String, String, String), ModeMockEntry> = BTreeMap::new();
    for component in app_components {
        let scope = c_name(short_name(&component.component));
        for machine in &composition.mode_machines {
            for api in &machine.apis {
                let Some(mode_port) = component.mode_ports.iter().find(|p| p.port == api.port)
                else {
                    continue;
                };
                let port_short = c_name(short_name(&mode_port.port));
                let proto_short = c_name(short_name(&mode_port.prototype));
                let base_key = format!("{port_short}_{proto_short}");
                let map_key = (scope.clone(), port_short, proto_short);
                let entry = grouped_modes
                    .entry(map_key)
                    .or_insert_with(|| ModeMockEntry {
                        component_scope: scope.clone(),
                        key: base_key,
                        mode_type: machine.native_type(),
                        initial_value: machine.initial,
                        read_symbol: None,
                        switch_symbol: None,
                    });
                if api.switch {
                    entry.switch_symbol = Some(api.symbol.clone());
                } else {
                    entry.read_symbol = Some(api.symbol.clone());
                }
            }
        }
    }
    let mode_raw: Vec<(String, String)> = grouped_modes
        .values()
        .map(|entry| (entry.component_scope.clone(), entry.key.clone()))
        .collect();
    let mode_keys = disambiguate_keys(&mode_raw);
    let mode_entries: Vec<ModeMockEntry> = grouped_modes
        .into_values()
        .zip(mode_keys)
        .map(|(mut entry, key)| {
            entry.key = key;
            entry
        })
        .collect();

    (sr_entries, cs_entries, mode_entries)
}

fn sr_initial_expr(entry: &SrMockEntry<'_>) -> String {
    if !entry.port.record_members.is_empty() {
        let fields = entry
            .port
            .record_members
            .iter()
            .map(|member| format!(".{} = {}", member.field, member.initializer))
            .collect::<Vec<_>>()
            .join(", ");
        return format!("{{{fields}}}");
    }
    if !entry.port.array_initial.is_empty() {
        let bytes = entry
            .port
            .array_initial
            .iter()
            .map(|byte| format!("{byte}u"))
            .collect::<Vec<_>>()
            .join(", ");
        return format!("{{{bytes}}}");
    }
    let native = entry.native_scalar.as_deref().unwrap_or("uint32");
    scalar_initializer(native, entry.port.initial_value)
}

fn render_mock_rte_header(
    composition: &CompositionContract,
    sr_entries: &[SrMockEntry<'_>],
    cs_entries: &[CsMockEntry<'_>],
    mode_entries: &[ModeMockEntry],
) -> String {
    let mut body = format!(
        r#"{includes}#include "Std_Types.h"
#include "Rte.h"
#include "Rte_Type.h"
#include "Rte_Dcm_Type.h"

{linkage_start}{functions}/** Reset all mock RTE port values, return codes, callbacks, and call counters. */
void Mock_Rte_Reset(void);
"#,
        includes = c_layout::banner("Includes"),
        linkage_start = c_layout::linkage(true),
        functions = c_layout::banner("Public Functions & Callbacks"),
    );

    if !sr_entries.is_empty() {
        body.push_str("\n/* Sender/Receiver port fakes and call counters. */\n");
        for entry in sr_entries {
            let key = &entry.key;
            let ty = &entry.port.c_type;
            let is_array = !entry.port.array_initial.is_empty();
            let is_record = !entry.port.record_members.is_empty();
            if is_array {
                body.push_str(&format!(
                    "void Mock_Rte_Set_{key}(const uint8 *value);\n\
                     void Mock_Rte_Get_{key}(uint8 *out_value);\n"
                ));
            } else if is_record {
                body.push_str(&format!(
                    "void Mock_Rte_Set_{key}(const {ty} *value);\n\
                     {ty} Mock_Rte_Get_{key}(void);\n"
                ));
            } else {
                body.push_str(&format!(
                    "void Mock_Rte_Set_{key}({ty} value);\n\
                     {ty} Mock_Rte_Get_{key}(void);\n"
                ));
            }
            body.push_str(&format!(
                "void Mock_Rte_Set_{key}_Status(Std_ReturnType status);\n"
            ));
            if entry.port.read {
                body.push_str(&format!("uint32 Mock_Rte_Get_{key}_ReadCount(void);\n"));
            } else {
                body.push_str(&format!("uint32 Mock_Rte_Get_{key}_WriteCount(void);\n"));
            }
        }
    }

    if !cs_entries.is_empty() {
        body.push_str(
            "\n/* Client/Server port fakes, handler callbacks, and argument snapshots. */\n",
        );
        for entry in cs_entries {
            let key = &entry.key;
            let params: Vec<String> = if entry.operation.arguments.is_empty() {
                vec!["void".to_owned()]
            } else {
                entry
                    .operation
                    .arguments
                    .iter()
                    .map(|arg| c_layout::parameter(&arg.native_type, &arg.name))
                    .collect()
            };
            body.push_str(&format!(
                "typedef Std_ReturnType (*Mock_Rte_{key}_HandlerType)({});\n\
                 void Mock_Rte_Set_{key}_Return(Std_ReturnType status);\n\
                 void Mock_Rte_Set_{key}_Handler(Mock_Rte_{key}_HandlerType handler);\n\
                 uint32 Mock_Rte_Get_{key}_CallCount(void);\n",
                params.join(", ")
            ));
            for arg in &entry.operation.arguments {
                match classify_arg_snapshot(composition, arg) {
                    ArgSnapshotKind::None => {}
                    ArgSnapshotKind::ScalarIn => {
                        body.push_str(&format!(
                            "{} Mock_Rte_Get_{key}_Last_{}(void);\n",
                            arg.native_type, arg.name
                        ));
                    }
                    ArgSnapshotKind::PointerIn | ArgSnapshotKind::PointerInOut => {
                        let base = pointer_base_type(&arg.native_type);
                        body.push_str(&format!(
                            "{base} Mock_Rte_Get_{key}_Last_{}(void);\n",
                            arg.name
                        ));
                    }
                    ArgSnapshotKind::FixedArrayIn(_) => {
                        body.push_str(&format!(
                            "void Mock_Rte_Get_{key}_Last_{}(uint8 *out_value);\n",
                            arg.name
                        ));
                    }
                }
            }
        }
    }

    if !mode_entries.is_empty() {
        body.push_str("\n/* Mode-switch port fakes and call counters. */\n");
        for entry in mode_entries {
            let key = &entry.key;
            let ty = &entry.mode_type;
            body.push_str(&format!(
                "void Mock_Rte_Set_{key}_Mode({ty} mode);\n\
                 {ty} Mock_Rte_Get_{key}_Mode(void);\n"
            ));
            if entry.read_symbol.is_some() {
                body.push_str(&format!("uint32 Mock_Rte_Get_{key}_ModeCallCount(void);\n"));
            }
            if entry.switch_symbol.is_some() {
                body.push_str(&format!(
                    "{ty} Mock_Rte_Get_{key}_LastMode(void);\n\
                     void Mock_Rte_Set_{key}_SwitchReturn(Std_ReturnType status);\n\
                     uint32 Mock_Rte_Get_{key}_SwitchCallCount(void);\n"
                ));
            }
        }
    }

    body.push('\n');
    body.push_str(c_layout::linkage(false));

    format!(
        "/** @file Stateful Mock_Rte harness for white-box SWC unit testing. */\n{}",
        c_layout::header("MOCK_RTE_H", &body)
    )
}

fn render_mock_rte_source(
    composition: &CompositionContract,
    app_components: &[&Component],
    sr_entries: &[SrMockEntry<'_>],
    cs_entries: &[CsMockEntry<'_>],
    mode_entries: &[ModeMockEntry],
) -> String {
    let needs_string_h = sr_entries
        .iter()
        .any(|entry| !entry.port.array_initial.is_empty())
        || cs_entries.iter().any(|entry| {
            entry.operation.arguments.iter().any(|arg| {
                matches!(
                    classify_arg_snapshot(composition, arg),
                    ArgSnapshotKind::PointerIn
                        | ArgSnapshotKind::PointerInOut
                        | ArgSnapshotKind::FixedArrayIn(_)
                )
            })
        });

    let mut source = format!(
        "/** @file Stateful Mock_Rte implementation for application SWC unit tests. */\n\
         #define RTE_CORE\n\
         {}#include \"Mock_Rte.h\"\n",
        c_layout::banner("Includes")
    );
    if needs_string_h {
        source.push_str("#include <string.h>\n");
    }
    let mut included_headers = BTreeSet::new();
    for component in app_components {
        let header = component.header.trim_start_matches("include/");
        if included_headers.insert(header) {
            source.push_str(&format!("#include \"{header}\"\n"));
        }
    }

    // Private state
    source.push_str(&c_layout::banner("Private Data"));
    for entry in sr_entries {
        let key = &entry.key;
        let ty = &entry.port.c_type;
        let init = sr_initial_expr(entry);
        let is_array = !entry.port.array_initial.is_empty();
        let is_record = !entry.port.record_members.is_empty();
        if is_array {
            let len = entry.port.array_initial.len();
            source.push_str(&format!(
                "static const uint8 mock_sr_{key}_init[{len}u] = {init};\n\
                 static uint8 mock_sr_{key}_value[{len}u] = {init};\n"
            ));
        } else if is_record {
            source.push_str(&format!(
                "static const {ty} mock_sr_{key}_init = {init};\n\
                 static {ty} mock_sr_{key}_value = {init};\n"
            ));
        } else {
            source.push_str(&format!("static {ty} mock_sr_{key}_value = {init};\n"));
        }
        source.push_str(&format!(
            "static Std_ReturnType mock_sr_{key}_status = RTE_E_OK;\n"
        ));
        if entry.port.read {
            source.push_str(&format!("static uint32 mock_sr_{key}_read_count = 0u;\n"));
        } else {
            source.push_str(&format!("static uint32 mock_sr_{key}_write_count = 0u;\n"));
        }
    }

    for entry in cs_entries {
        let key = &entry.key;
        source.push_str(&format!(
            "static Std_ReturnType mock_cs_{key}_return_code = RTE_E_OK;\n\
             static Mock_Rte_{key}_HandlerType mock_cs_{key}_handler = NULL_PTR;\n\
             static uint32 mock_cs_{key}_call_count = 0u;\n"
        ));
        for arg in &entry.operation.arguments {
            match classify_arg_snapshot(composition, arg) {
                ArgSnapshotKind::None => {}
                ArgSnapshotKind::ScalarIn => {
                    let zero = zero_scalar_literal(composition, &arg.native_type);
                    source.push_str(&format!(
                        "static {} mock_cs_{key}_last_{} = {zero};\n",
                        arg.native_type, arg.name
                    ));
                }
                ArgSnapshotKind::PointerIn | ArgSnapshotKind::PointerInOut => {
                    let base = pointer_base_type(&arg.native_type);
                    source.push_str(&format!("static {base} mock_cs_{key}_last_{};\n", arg.name));
                }
                ArgSnapshotKind::FixedArrayIn(len) => {
                    source.push_str(&format!(
                        "static uint8 mock_cs_{key}_last_{}[{len}u];\n",
                        arg.name
                    ));
                }
            }
        }
    }

    for entry in mode_entries {
        let key = &entry.key;
        let ty = &entry.mode_type;
        let init = entry.initial_value;
        source.push_str(&format!(
            "static {ty} mock_mode_{key}_value = ({ty}){init}u;\n"
        ));
        if entry.read_symbol.is_some() {
            source.push_str(&format!("static uint32 mock_mode_{key}_read_count = 0u;\n"));
        }
        if entry.switch_symbol.is_some() {
            source.push_str(&format!(
                "static {ty} mock_mode_{key}_last_switch = ({ty}){init}u;\n\
                 static Std_ReturnType mock_mode_{key}_switch_return = SCHM_E_OK;\n\
                 static uint32 mock_mode_{key}_switch_count = 0u;\n"
            ));
        }
    }

    // Public CDS instances so SWCs referencing Rte_Inst_<Swc> link cleanly.
    if !app_components.is_empty() {
        source.push_str(&c_layout::banner("Public Data"));
        for component in app_components {
            let scope = short_name(&component.component);
            source.push_str(&c_layout::section(
                &format!("RTE_{scope}"),
                "Rte",
                "CONST_UNSPECIFIED",
                true,
            ));
            source.push_str(&c_layout::initializer(
                &format!("const Rte_CDS_{scope} Rte_Instance_{scope}"),
                &format!("RTE_{scope}_SEC_CONST_UNSPECIFIED"),
                &[c_layout::Item::Value(".Rte_Dummy = 0u".into())],
            ));
            source.push('\n');
            source.push_str(&c_layout::section(
                &format!("RTE_{scope}"),
                "Rte",
                "CONST_UNSPECIFIED",
                false,
            ));
        }
    }

    // Mock_Rte_Reset and helper getters/setters
    source.push_str(&c_layout::banner("Public Functions & Callbacks"));
    source.push_str("void Mock_Rte_Reset(void)\n{\n");
    for entry in sr_entries {
        let key = &entry.key;
        if !entry.port.array_initial.is_empty() {
            let len = entry.port.array_initial.len();
            source.push_str(&format!(
                "    (void)memcpy(mock_sr_{key}_value, mock_sr_{key}_init, {len}u);\n"
            ));
        } else if !entry.port.record_members.is_empty() {
            source.push_str(&format!("    mock_sr_{key}_value = mock_sr_{key}_init;\n"));
        } else {
            let init = sr_initial_expr(entry);
            source.push_str(&format!("    mock_sr_{key}_value = {init};\n"));
        }
        source.push_str(&format!("    mock_sr_{key}_status = RTE_E_OK;\n"));
        if entry.port.read {
            source.push_str(&format!("    mock_sr_{key}_read_count = 0u;\n"));
        } else {
            source.push_str(&format!("    mock_sr_{key}_write_count = 0u;\n"));
        }
    }
    for entry in cs_entries {
        let key = &entry.key;
        source.push_str(&format!(
            "    mock_cs_{key}_return_code = RTE_E_OK;\n\
             \x20   mock_cs_{key}_handler = NULL_PTR;\n\
             \x20   mock_cs_{key}_call_count = 0u;\n"
        ));
        for arg in &entry.operation.arguments {
            match classify_arg_snapshot(composition, arg) {
                ArgSnapshotKind::None => {}
                ArgSnapshotKind::ScalarIn => {
                    let zero = zero_scalar_literal(composition, &arg.native_type);
                    source.push_str(&format!("    mock_cs_{key}_last_{} = {zero};\n", arg.name));
                }
                ArgSnapshotKind::PointerIn | ArgSnapshotKind::PointerInOut => {
                    source.push_str(&format!(
                        "    (void)memset(&mock_cs_{key}_last_{}, 0, sizeof(mock_cs_{key}_last_{}));\n",
                        arg.name, arg.name
                    ));
                }
                ArgSnapshotKind::FixedArrayIn(_) => {
                    source.push_str(&format!(
                        "    (void)memset(mock_cs_{key}_last_{}, 0, sizeof(mock_cs_{key}_last_{}));\n",
                        arg.name, arg.name
                    ));
                }
            }
        }
    }
    for entry in mode_entries {
        let key = &entry.key;
        let ty = &entry.mode_type;
        let init = entry.initial_value;
        source.push_str(&format!("    mock_mode_{key}_value = ({ty}){init}u;\n"));
        if entry.read_symbol.is_some() {
            source.push_str(&format!("    mock_mode_{key}_read_count = 0u;\n"));
        }
        if entry.switch_symbol.is_some() {
            source.push_str(&format!(
                "    mock_mode_{key}_last_switch = ({ty}){init}u;\n\
                 \x20   mock_mode_{key}_switch_return = SCHM_E_OK;\n\
                 \x20   mock_mode_{key}_switch_count = 0u;\n"
            ));
        }
    }
    source.push_str("}\n");

    // S/R accessors
    for entry in sr_entries {
        let key = &entry.key;
        let ty = &entry.port.c_type;
        if !entry.port.array_initial.is_empty() {
            let len = entry.port.array_initial.len();
            source.push_str(&format!(
                "\nvoid Mock_Rte_Set_{key}(const uint8 *value)\n{{\n\
                 \x20   if (value != NULL_PTR)\n\
                 \x20   {{\n\
                 \x20       (void)memcpy(mock_sr_{key}_value, value, {len}u);\n\
                 \x20   }}\n\
                 }}\n\
                 void Mock_Rte_Get_{key}(uint8 *out_value)\n{{\n\
                 \x20   if (out_value != NULL_PTR)\n\
                 \x20   {{\n\
                 \x20       (void)memcpy(out_value, mock_sr_{key}_value, {len}u);\n\
                 \x20   }}\n\
                 }}\n"
            ));
        } else if !entry.port.record_members.is_empty() {
            source.push_str(&format!(
                "\nvoid Mock_Rte_Set_{key}(const {ty} *value)\n{{\n\
                 \x20   if (value != NULL_PTR)\n\
                 \x20   {{\n\
                 \x20       mock_sr_{key}_value = *value;\n\
                 \x20   }}\n\
                 }}\n\
                 {ty} Mock_Rte_Get_{key}(void)\n{{\n\
                 \x20   return mock_sr_{key}_value;\n\
                 }}\n"
            ));
        } else {
            source.push_str(&format!(
                "\nvoid Mock_Rte_Set_{key}({ty} value)\n{{\n\
                 \x20   mock_sr_{key}_value = value;\n\
                 }}\n\
                 {ty} Mock_Rte_Get_{key}(void)\n{{\n\
                 \x20   return mock_sr_{key}_value;\n\
                 }}\n"
            ));
        }
        source.push_str(&format!(
            "void Mock_Rte_Set_{key}_Status(Std_ReturnType status)\n{{\n\
             \x20   mock_sr_{key}_status = status;\n\
             }}\n"
        ));
        if entry.port.read {
            source.push_str(&format!(
                "uint32 Mock_Rte_Get_{key}_ReadCount(void)\n{{\n\
                 \x20   return mock_sr_{key}_read_count;\n\
                 }}\n"
            ));
        } else {
            source.push_str(&format!(
                "uint32 Mock_Rte_Get_{key}_WriteCount(void)\n{{\n\
                 \x20   return mock_sr_{key}_write_count;\n\
                 }}\n"
            ));
        }
    }

    // C/S accessors
    for entry in cs_entries {
        let key = &entry.key;
        source.push_str(&format!(
            "\nvoid Mock_Rte_Set_{key}_Return(Std_ReturnType status)\n{{\n\
             \x20   mock_cs_{key}_return_code = status;\n\
             }}\n\
             void Mock_Rte_Set_{key}_Handler(Mock_Rte_{key}_HandlerType handler)\n{{\n\
             \x20   mock_cs_{key}_handler = handler;\n\
             }}\n\
             uint32 Mock_Rte_Get_{key}_CallCount(void)\n{{\n\
             \x20   return mock_cs_{key}_call_count;\n\
             }}\n"
        ));
        for arg in &entry.operation.arguments {
            match classify_arg_snapshot(composition, arg) {
                ArgSnapshotKind::None => {}
                ArgSnapshotKind::ScalarIn => {
                    source.push_str(&format!(
                        "{} Mock_Rte_Get_{key}_Last_{}(void)\n{{\n\
                         \x20   return mock_cs_{key}_last_{};\n\
                         }}\n",
                        arg.native_type, arg.name, arg.name
                    ));
                }
                ArgSnapshotKind::PointerIn | ArgSnapshotKind::PointerInOut => {
                    let base = pointer_base_type(&arg.native_type);
                    source.push_str(&format!(
                        "{base} Mock_Rte_Get_{key}_Last_{}(void)\n{{\n\
                         \x20   return mock_cs_{key}_last_{};\n\
                         }}\n",
                        arg.name, arg.name
                    ));
                }
                ArgSnapshotKind::FixedArrayIn(len) => {
                    source.push_str(&format!(
                        "void Mock_Rte_Get_{key}_Last_{}(uint8 *out_value)\n{{\n\
                         \x20   if (out_value != NULL_PTR)\n\
                         \x20   {{\n\
                         \x20       (void)memcpy(out_value, mock_cs_{key}_last_{}, {len}u);\n\
                         \x20   }}\n\
                         }}\n",
                        arg.name, arg.name
                    ));
                }
            }
        }
    }

    // Mode accessors
    for entry in mode_entries {
        let key = &entry.key;
        let ty = &entry.mode_type;
        source.push_str(&format!(
            "\nvoid Mock_Rte_Set_{key}_Mode({ty} mode)\n{{\n\
             \x20   mock_mode_{key}_value = mode;\n\
             }}\n\
             {ty} Mock_Rte_Get_{key}_Mode(void)\n{{\n\
             \x20   return mock_mode_{key}_value;\n\
             }}\n"
        ));
        if entry.read_symbol.is_some() {
            source.push_str(&format!(
                "uint32 Mock_Rte_Get_{key}_ModeCallCount(void)\n{{\n\
                 \x20   return mock_mode_{key}_read_count;\n\
                 }}\n"
            ));
        }
        if entry.switch_symbol.is_some() {
            source.push_str(&format!(
                "{ty} Mock_Rte_Get_{key}_LastMode(void)\n{{\n\
                 \x20   return mock_mode_{key}_last_switch;\n\
                 }}\n\
                 void Mock_Rte_Set_{key}_SwitchReturn(Std_ReturnType status)\n{{\n\
                 \x20   mock_mode_{key}_switch_return = status;\n\
                 }}\n\
                 uint32 Mock_Rte_Get_{key}_SwitchCallCount(void)\n{{\n\
                 \x20   return mock_mode_{key}_switch_count;\n\
                 }}\n"
            ));
        }
    }

    // Standard RTE API stub implementations, grouped by component scope MemMap section.
    for component in app_components {
        let scope = short_name(&component.component);
        let c_scope = c_name(scope);
        let has_sr = sr_entries.iter().any(|e| e.component_scope == c_scope);
        let has_cs = cs_entries.iter().any(|e| e.component_scope == c_scope);
        let has_mode = mode_entries.iter().any(|e| {
            e.component_scope == c_scope && (e.read_symbol.is_some() || e.switch_symbol.is_some())
        });
        if !has_sr && !has_cs && !has_mode {
            continue;
        }
        source.push('\n');
        source.push_str(&c_layout::section(
            &format!("RTE_{scope}"),
            "Rte",
            "CODE",
            true,
        ));

        for entry in sr_entries.iter().filter(|e| e.component_scope == c_scope) {
            let key = &entry.key;
            let param = c_layout::parameter(&entry.port.parameter_type(), "data");
            let head = c_layout::signature(
                &format!("RTE_{scope}_SEC_CODE Std_ReturnType"),
                &entry.rte_symbol,
                &[param],
                "",
                true,
            );
            let is_array = !entry.port.array_initial.is_empty();
            let is_record = !entry.port.record_members.is_empty();
            if entry.port.read {
                let copy_out = if is_array {
                    format!(
                        "(void)memcpy(data, mock_sr_{key}_value, {}u);",
                        entry.port.array_initial.len()
                    )
                } else {
                    format!("*data = mock_sr_{key}_value;")
                };
                if entry.port.queue_length.is_some() {
                    source.push_str(&format!(
                        "{head}\n{{\n\
                         \x20   ++mock_sr_{key}_read_count;\n\
                         \x20   if (data == NULL_PTR)\n\
                         \x20   {{\n\
                         \x20       return E_NOT_OK;\n\
                         \x20   }}\n\
                         \x20   if (mock_sr_{key}_status != RTE_E_NO_DATA)\n\
                         \x20   {{\n\
                         \x20       {copy_out}\n\
                         \x20   }}\n\
                         \x20   return mock_sr_{key}_status;\n\
                         }}\n"
                    ));
                } else {
                    source.push_str(&format!(
                        "{head}\n{{\n\
                         \x20   ++mock_sr_{key}_read_count;\n\
                         \x20   if (data == NULL_PTR)\n\
                         \x20   {{\n\
                         \x20       return E_NOT_OK;\n\
                         \x20   }}\n\
                         \x20   {copy_out}\n\
                         \x20   return mock_sr_{key}_status;\n\
                         }}\n"
                    ));
                }
            } else if is_array {
                let len = entry.port.array_initial.len();
                source.push_str(&format!(
                    "{head}\n{{\n\
                     \x20   ++mock_sr_{key}_write_count;\n\
                     \x20   if (data == NULL_PTR)\n\
                     \x20   {{\n\
                     \x20       return E_NOT_OK;\n\
                     \x20   }}\n\
                     \x20   (void)memcpy(mock_sr_{key}_value, data, {len}u);\n\
                     \x20   return mock_sr_{key}_status;\n\
                     }}\n"
                ));
            } else if is_record {
                source.push_str(&format!(
                    "{head}\n{{\n\
                     \x20   ++mock_sr_{key}_write_count;\n\
                     \x20   if (data == NULL_PTR)\n\
                     \x20   {{\n\
                     \x20       return E_NOT_OK;\n\
                     \x20   }}\n\
                     \x20   mock_sr_{key}_value = *data;\n\
                     \x20   return mock_sr_{key}_status;\n\
                     }}\n"
                ));
            } else {
                source.push_str(&format!(
                    "{head}\n{{\n\
                     \x20   mock_sr_{key}_value = data;\n\
                     \x20   ++mock_sr_{key}_write_count;\n\
                     \x20   return mock_sr_{key}_status;\n\
                     }}\n"
                ));
            }
        }

        for entry in cs_entries.iter().filter(|e| e.component_scope == c_scope) {
            let key = &entry.key;
            let params: Vec<String> = if entry.operation.arguments.is_empty() {
                vec!["void".to_owned()]
            } else {
                entry
                    .operation
                    .arguments
                    .iter()
                    .map(|arg| c_layout::parameter(&arg.native_type, &arg.name))
                    .collect()
            };
            let head = c_layout::signature(
                &format!("RTE_{scope}_SEC_CODE Std_ReturnType"),
                &entry.operation.implementation_symbol,
                &params,
                "",
                true,
            );
            source.push_str(&format!("{head}\n{{\n    ++mock_cs_{key}_call_count;\n"));
            for arg in &entry.operation.arguments {
                match classify_arg_snapshot(composition, arg) {
                    ArgSnapshotKind::None => {}
                    ArgSnapshotKind::ScalarIn => {
                        source.push_str(&format!(
                            "    mock_cs_{key}_last_{} = {};\n",
                            arg.name, arg.name
                        ));
                    }
                    ArgSnapshotKind::PointerIn | ArgSnapshotKind::PointerInOut => {
                        source.push_str(&format!(
                            "    if ({} != NULL_PTR)\n    {{\n        mock_cs_{key}_last_{} = *{};\n    }}\n",
                            arg.name, arg.name, arg.name
                        ));
                    }
                    ArgSnapshotKind::FixedArrayIn(len) => {
                        source.push_str(&format!(
                            "    if ({} != NULL_PTR)\n    {{\n        (void)memcpy(mock_cs_{key}_last_{}, {}, {len}u);\n    }}\n",
                            arg.name, arg.name, arg.name
                        ));
                    }
                }
            }
            let arg_names: Vec<String> = entry
                .operation
                .arguments
                .iter()
                .map(|arg| arg.name.clone())
                .collect();
            let handler_call = c_layout::call(
                "        ",
                &format!("return mock_cs_{key}_handler"),
                &arg_names,
                ";",
            );
            source.push_str(&format!(
                "    if (mock_cs_{key}_handler != NULL_PTR)\n    {{\n{handler_call}\n    }}\n"
            ));
            for arg in &entry.operation.arguments {
                if matches!(
                    classify_arg_snapshot(composition, arg),
                    ArgSnapshotKind::None
                ) {
                    source.push_str(&format!("    (void){};\n", arg.name));
                }
            }
            source.push_str(&format!("    return mock_cs_{key}_return_code;\n}}\n"));
        }

        for entry in mode_entries.iter().filter(|e| e.component_scope == c_scope) {
            let key = &entry.key;
            let ty = &entry.mode_type;
            if let Some(read_symbol) = &entry.read_symbol {
                let head = c_layout::signature(
                    &format!("RTE_{scope}_SEC_CODE {ty}"),
                    read_symbol,
                    &["void".to_owned()],
                    "",
                    true,
                );
                source.push_str(&format!(
                    "{head}\n{{\n\
                     \x20   ++mock_mode_{key}_read_count;\n\
                     \x20   return mock_mode_{key}_value;\n\
                     }}\n"
                ));
            }
            if let Some(switch_symbol) = &entry.switch_symbol {
                let head = c_layout::signature(
                    &format!("RTE_{scope}_SEC_CODE Std_ReturnType"),
                    switch_symbol,
                    &[format!("{ty} mode")],
                    "",
                    true,
                );
                source.push_str(&format!(
                    "{head}\n{{\n\
                     \x20   mock_mode_{key}_value = mode;\n\
                     \x20   mock_mode_{key}_last_switch = mode;\n\
                     \x20   ++mock_mode_{key}_switch_count;\n\
                     \x20   return mock_mode_{key}_switch_return;\n\
                     }}\n"
                ));
            }
        }

        source.push_str(&c_layout::section(
            &format!("RTE_{scope}"),
            "Rte",
            "CODE",
            false,
        ));
    }

    source
}

fn render_example_test(
    plan: &ValidatedIntegrationPlan,
    app_components: &[&Component],
    sr_entries: &[SrMockEntry<'_>],
    cs_entries: &[CsMockEntry<'_>],
    mode_entries: &[ModeMockEntry],
    application_sources: &[(String, Vec<u8>)],
) -> String {
    let first_header = app_components
        .first()
        .map(|component| component.header.trim_start_matches("include/"));
    let header_include = first_header
        .map(|header| format!("#include \"{header}\"\n"))
        .unwrap_or_default();

    // When the project matches the reference echo application and still uses the seeded echo
    // implementation, emit a concrete white-box test exercising Mock_Rte + Unity assertions.
    if let Some(shape) = handoff::reference_shape(plan) {
        let seed_matches = plan.application_seed_files().ok().is_some_and(|seeds| {
            !seeds.is_empty()
                && seeds.iter().all(|(path, bytes)| {
                    application_sources
                        .iter()
                        .any(|(live_path, live_bytes)| live_path == path && live_bytes == bytes)
                })
        });
        let rx_entry = sr_entries
            .iter()
            .find(|entry| entry.port.read && entry.port.path == shape.read.path);
        let tx_entry = sr_entries
            .iter()
            .find(|entry| !entry.port.read && entry.port.path == shape.write.path);
        if seed_matches && let (Some(rx), Some(tx)) = (rx_entry, tx_entry) {
            let rx_key = &rx.key;
            let tx_key = &tx.key;
            let runnable = shape.periodic_symbol;
            return format!(
                r#"/** @file User-owned SWC white-box unit test example (Unity + Mock_Rte).
 *
 * Seeded once when app unit tests are enabled and app/tests/ has no existing files.
 * Subsequent regenerations refresh generated/test_mocks/ while preserving app/tests/.
 */

#include "unity.h"
#include "Mock_Rte.h"
{header_include}
void setUp(void)
{{
    Mock_Rte_Reset();
}}

void tearDown(void)
{{
}}

static void test_periodic_step_echoes_received_value(void)
{{
    Mock_Rte_Set_{rx_key}(0x12345678u);
    {runnable}();

    TEST_ASSERT_EQUAL_UINT32(1u, Mock_Rte_Get_{rx_key}_ReadCount());
    TEST_ASSERT_EQUAL_UINT32(1u, Mock_Rte_Get_{tx_key}_WriteCount());
    TEST_ASSERT_EQUAL_UINT32(0x12345678u, Mock_Rte_Get_{tx_key}());
}}

static void test_periodic_step_skips_write_when_never_received(void)
{{
    Mock_Rte_Set_{rx_key}(0xDEADBEEFu);
    Mock_Rte_Set_{rx_key}_Status(RTE_E_NEVER_RECEIVED);
    {runnable}();

    TEST_ASSERT_EQUAL_UINT32(1u, Mock_Rte_Get_{rx_key}_ReadCount());
    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_{tx_key}_WriteCount());
}}

int main(void)
{{
    UNITY_BEGIN();
    RUN_TEST(test_periodic_step_echoes_received_value);
    RUN_TEST(test_periodic_step_skips_write_when_never_received);
    return UNITY_END();
}}
"#
            );
        }
    }

    // Neutral, universally passing example test for arbitrary SWC compositions.
    let mut assertions = String::new();
    if let Some(sr) = sr_entries.first() {
        let key = &sr.key;
        if sr.port.read {
            assertions.push_str(&format!(
                "    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_{key}_ReadCount());\n"
            ));
        } else {
            assertions.push_str(&format!(
                "    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_{key}_WriteCount());\n"
            ));
        }
    } else if let Some(cs) = cs_entries.first() {
        assertions.push_str(&format!(
            "    TEST_ASSERT_EQUAL_UINT32(0u, Mock_Rte_Get_{}_CallCount());\n",
            cs.key
        ));
    } else if let Some(mode) = mode_entries.first() {
        assertions.push_str(&format!(
            "    TEST_ASSERT_EQUAL_UINT32({}u, (uint32)Mock_Rte_Get_{}_Mode());\n",
            mode.initial_value, mode.key
        ));
    } else {
        assertions.push_str("    TEST_PASS();\n");
    }

    format!(
        r#"/** @file User-owned SWC white-box unit test example (Unity + Mock_Rte).
 *
 * Seeded once when app unit tests are enabled and app/tests/ has no existing files.
 * Subsequent regenerations refresh generated/test_mocks/ while preserving app/tests/.
 */

#include "unity.h"
#include "Mock_Rte.h"
{header_include}
void setUp(void)
{{
    Mock_Rte_Reset();
}}

void tearDown(void)
{{
}}

static void test_mock_rte_reset_initializes_counters(void)
{{
{assertions}}}

int main(void)
{{
    UNITY_BEGIN();
    RUN_TEST(test_mock_rte_reset_initializes_counters);
    return UNITY_END();
}}
"#
    )
}

/// Generates all `generated/test_mocks/` files (Mock_Rte + pinned MIT Unity)
/// and the create-only `app/tests/test_app_example.c` seed.
pub(crate) fn files(
    plan: &ValidatedIntegrationPlan,
    slots: &[crate::generator::delivery::ApplicationSlotDescriptor],
    application_sources: &[(String, Vec<u8>)],
) -> Result<Vec<(String, Vec<u8>)>, Vec<PlanDiagnostic>> {
    let composition = plan.description().ecu_composition()?;
    let app_components = collect_app_components(composition, slots);
    let (sr_entries, cs_entries, mode_entries) = collect_entries(composition, &app_components);

    let project = super::short_name(&composition.composition);
    let mock_header = c_layout::stamp_generated_file(
        "Mock_Rte.h",
        Some("Rte"),
        Some(project),
        &render_mock_rte_header(composition, &sr_entries, &cs_entries, &mode_entries),
    );
    let mock_source = c_layout::stamp_generated_file(
        "Mock_Rte.c",
        Some("Rte"),
        Some(project),
        &render_mock_rte_source(
            composition,
            &app_components,
            &sr_entries,
            &cs_entries,
            &mode_entries,
        ),
    );
    let example_test = render_example_test(
        plan,
        &app_components,
        &sr_entries,
        &cs_entries,
        &mode_entries,
        application_sources,
    );

    let mut result = vec![
        (
            format!("{TEST_MOCKS_DIR}/Mock_Rte.h"),
            mock_header.into_bytes(),
        ),
        (
            format!("{TEST_MOCKS_DIR}/Mock_Rte.c"),
            mock_source.into_bytes(),
        ),
        (APP_TEST_EXAMPLE_PATH.to_owned(), example_test.into_bytes()),
    ];

    for asset in crate::resources::unity_assets() {
        let dest = match asset.relative_path {
            "third_party/unity/LICENSE.txt" => format!("{TEST_MOCKS_DIR}/UNITY_LICENSE.txt"),
            "third_party/unity/src/unity.c" => format!("{TEST_MOCKS_DIR}/unity.c"),
            "third_party/unity/src/unity.h" => format!("{TEST_MOCKS_DIR}/unity.h"),
            "third_party/unity/src/unity_internals.h" => {
                format!("{TEST_MOCKS_DIR}/unity_internals.h")
            }
            _ => continue,
        };
        result.push((dest, asset.bytes.to_vec()));
    }

    Ok(result)
}
