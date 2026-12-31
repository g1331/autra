//! Actual bounded RTE producers from the immutable component composition contract.
mod queued;
mod tasks;
use super::c_layout;
use super::composition::{Endpoint, data_symbol};
use super::{ContractArgument, PlanDescription, PlanDiagnostic, ValidatedIntegrationPlan};
use std::collections::{BTreeMap, BTreeSet};

fn signal(plan: &PlanDescription, path: &str) -> Result<String, Vec<PlanDiagnostic>> {
    plan.handles
        .iter()
        .find(|handle| handle.domain == "com_signal" && handle.path == path)
        .map(|handle| super::com::symbolic_name(&handle.path))
        .ok_or_else(|| PlanDiagnostic::plan_premise(path))
}

fn section(source: &mut String, scope: &str, segment: &str, start: bool) {
    source.push_str(&c_layout::section(
        &format!("RTE_{scope}"),
        "Rte",
        segment,
        start,
    ));
}

/// The head of an RTE function definition in the component's code section.
fn function(scope: &str, symbol: &str, parameters: &[String]) -> String {
    c_layout::signature(
        &format!("RTE_{scope}_SEC_CODE Std_ReturnType"),
        symbol,
        parameters,
        "",
        true,
    )
}

/// Operation parameters, or `void` for none.
fn parameters(arguments: &[ContractArgument]) -> Vec<String> {
    if arguments.is_empty() {
        return vec!["void".into()];
    }
    arguments
        .iter()
        .map(|arg| c_layout::parameter(&arg.native_type, &arg.name))
        .collect()
}

fn names(arguments: &[ContractArgument]) -> Vec<String> {
    arguments.iter().map(|arg| arg.name.clone()).collect()
}

fn receive_fifo(head: &str, name: &str, depth: u16, copy: &str, config_only: bool) -> String {
    let (enter_lock, exit_lock) = queued::locks(config_only);
    let body = if config_only {
        format!(
            r#"    Std_ReturnType status = RTE_E_NO_DATA;
    if (data == NULL_PTR)
    {{
        status = E_NOT_OK;
    }}
    else
    {{
        {enter_lock}
        if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
        {{
            status = RTE_E_COM_STOPPED;
        }}
        else if ({name}_count != 0u)
        {{
            {copy}
            --{name}_count;
            ++{name}_head;
            if ({name}_head == {depth}u)
            {{
                {name}_head = 0u;
            }}
            status = ({name}_lost == TRUE) ? RTE_E_LOST_DATA : RTE_E_OK;
            {name}_lost = FALSE;
        }}
        else
        {{
            /* An empty queue preserves the caller's output. */
        }}
        {exit_lock}
    }}
    return status;"#
        )
    } else {
        format!(
            r#"    Std_ReturnType status = RTE_E_NO_DATA;
    if (data == NULL_PTR)
    {{
        return E_NOT_OK;
    }}
    {enter_lock}
    if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        status = RTE_E_COM_STOPPED;
    }}
    else if ({name}_count != 0u)
    {{
        {copy}
        --{name}_count;
        ++{name}_head;
        if ({name}_head == {depth}u)
        {{
            {name}_head = 0u;
        }}
        status = {name}_lost ? RTE_E_LOST_DATA : RTE_E_OK;
        {name}_lost = FALSE;
    }}
    else
    {{
        /* An empty queue preserves the caller's output. */
    }}
    {exit_lock}
    return status;"#
        )
    };
    format!("{head}\n{{\n{body}\n}}\n")
}

struct FifoPush<'a> {
    name: &'a str,
    c_type: &'a str,
    depth: u16,
    setup: &'a str,
    read: &'a str,
    copy: &'a str,
    wake: &'a str,
    config_only: bool,
}

fn push_fifo(spec: &FifoPush<'_>) -> String {
    let FifoPush {
        name,
        c_type,
        depth,
        setup,
        read,
        copy,
        wake,
        config_only,
    } = *spec;
    let (enter_lock, exit_lock) = queued::locks(config_only);
    format!(
        r#"        {c_type} value;
        boolean lost = FALSE;
{setup}        if ({read})
        {{
            {enter_lock}
            if ({name}_count < {depth}u)
            {{
                const uint32 slot = ((uint32){name}_head + (uint32){name}_count) % {depth}u;
                {copy}
                ++{name}_count;
            }}
            else
            {{
                lost = TRUE;
            }}
            {name}_lost = {name}_lost || lost;
            {exit_lock}
{wake}        }}
"#
    )
}

fn group_access(
    composition: &super::composition::CompositionContract,
    endpoint: &Endpoint,
    field_access: &str,
    write: bool,
) -> Option<(String, String, usize)> {
    let mut members = composition
        .network_endpoints
        .iter()
        .filter(|network| network.endpoint == *endpoint)
        .filter_map(|network| {
            network
                .transport
                .group_member
                .as_ref()
                .map(|member| (&network.transport.com_signal, member))
        })
        .collect::<Vec<_>>();
    members.sort_by_key(|member| member.0);
    let group = &members.first()?.1.group;
    let pointers = members
        .iter()
        .map(|(_, member)| format!("&{field_access}{}", member.field))
        .collect::<Vec<_>>()
        .join(", ");
    let qualifier = if write { "const " } else { "" };
    let id = super::symbolic_names::name("Com", "ComSignalGroup", group);
    Some((
        format!("{qualifier}void *const members[] = {{{pointers}}};"),
        id,
        members.len(),
    ))
}

fn wake_receiver(
    plan: &PlanDescription,
    endpoint: &Endpoint,
    indent: &str,
) -> Result<String, Vec<PlanDiagnostic>> {
    let mut wake = String::new();
    // Publish all bits for one task in a single service call. A higher priority
    // task may preempt the sender before the first SetEvent returns.
    let mut masks = BTreeMap::new();
    for activation in plan.schedule.data_received.iter().filter(|activation| {
        activation.instance == endpoint.instance
            && activation.port == endpoint.port
            && activation.element == endpoint.member
    }) {
        let mask = masks.entry(&activation.task).or_insert(0u32);
        if let Some(event) = &activation.os_event {
            *mask |= plan.event_mask(event)?;
        }
    }
    for (path, mask) in masks {
        let task = plan
            .schedule
            .os
            .tasks
            .iter()
            .find(|task| task.path == *path)
            .ok_or_else(|| PlanDiagnostic::plan_premise(path))?
            .symbol();
        let (call, allowable) = if mask != 0 {
            (format!("SetEvent({task}, {mask}u)"), "")
        } else {
            (
                format!("ActivateTask({task})"),
                " && (status != E_OS_LIMIT)",
            )
        };
        wake.push_str(&format!(
            "{indent}{{\n{indent}    const StatusType status = {call};\n{indent}    if ((status != E_OK){allowable})\n{indent}    {{\n{indent}        ShutdownOS(status);\n{indent}    }}\n{indent}}}\n"
        ));
    }
    Ok(wake)
}

pub(in crate::integration) fn files(
    plan: &ValidatedIntegrationPlan,
    delivery_mode: crate::arxml::DeliveryMode,
) -> Result<BTreeMap<String, Vec<u8>>, Vec<PlanDiagnostic>> {
    let config_only = delivery_mode.is_config_only();
    let description = plan.description();
    let composition = description.ecu_composition()?;
    let receivers = super::rte_memory::receivers(composition);
    let com = description.ecu_com()?;
    let has_queues = receivers
        .iter()
        .any(|receiver| receiver.queue_length.is_some());
    let needs_os = !config_only
        || has_queues
        || !description.schedule.data_received.is_empty()
        || !description.schedule.servers.is_empty()
        || description.schedule.os.tasks.iter().skip(1).any(|task| {
            description
                .schedule
                .entities
                .iter()
                .any(|entity| entity.task == task.path)
        });
    let os_include = if needs_os { "#include \"Os.h\"\n" } else { "" };
    let target_include = if config_only {
        ""
    } else {
        "#include \"Ecu_Target.h\"\n"
    };
    let mut preamble = format!(
        r#"/** @file Generated RTE for the checked single-owner component graph. */
#define RTE_CORE
{includes}#include "Rte_Main.h"
#include "Rte_Cfg.h"
#include "Rte_Com.h"
#include "Com.h"
#include "Com_Cfg.h"
{os_include}#include "Rte.h"
{target_include}"#,
        includes = c_layout::banner("Includes"),
    );
    if (!description.schedule.servers.is_empty() && !composition.array_types.is_empty())
        || composition
            .components
            .iter()
            .flat_map(|component| &component.data_ports)
            .any(|port| !port.array_initial.is_empty())
    {
        preamble.push_str("#include <string.h>\n");
    }
    if has_queues
        || description
            .signals
            .iter()
            .any(|signal| signal.group_member.is_some())
    {
        preamble.push_str("#include \"Com_Internal.h\"\n");
    }
    if has_queues && !config_only {
        preamble.push_str("#include \"Can_HostLock.h\"\n");
    }
    let mut versions = String::new();
    for (module, prefix) in [
        ("Com", "COM"),
        ("Os", "OS"),
        ("Std_Types", "STD_TYPES"),
        ("Platform", "PLATFORM"),
        ("ComStack_Types", "COMSTACKTYPE"),
    ] {
        if prefix == "OS" && !needs_os {
            continue;
        }
        if prefix == "STD_TYPES" {
            versions.push_str(&format!(
                "#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \\
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \\
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || \\
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \\
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))\n\
#error Missing {module} AUTOSAR release\n\
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \\
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || \\
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) && \\
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \\
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || \\
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \\
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))\n\
#error Incompatible {module} AUTOSAR release\n\
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \\
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) && \\
    defined(STD_AR_RELEASE_MINOR_VERSION) && \\
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) || \\
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))\n\
#error Incompatible {module} AUTOSAR release\n\
#endif\n"
            ));
        } else if prefix == "COMSTACKTYPE" {
            versions.push_str(&format!(
                "#if (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \\
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \\
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || \\
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \\
      defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMTYPE_AR_RELEASE_MINOR_VERSION))\n\
#error Missing {module} AUTOSAR release\n\
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \\
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) || \\
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) && \\
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \\
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || \\
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \\
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))\n\
#error Incompatible {module} AUTOSAR release\n\
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \\
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && \\
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) && \\
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) || \\
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))\n\
#error Incompatible {module} AUTOSAR release\n\
#endif\n"
            ));
        } else if matches!(prefix, "OS" | "PLATFORM") {
            versions.push_str(&format!(
                "#if !defined({prefix}_AR_RELEASE_MAJOR_VERSION) || !defined({prefix}_AR_RELEASE_MINOR_VERSION)\n\
#error Missing {module} AUTOSAR release\n\
#elif ({prefix}_AR_RELEASE_MAJOR_VERSION != 4U) || \\
    (({prefix}_AR_RELEASE_MINOR_VERSION != 10U) && \\
     !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \\
       ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || \\
        (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \\
       ({prefix}_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION)))\n\
#error Incompatible {module} AUTOSAR release\n\
#endif\n"
            ));
        } else {
            versions.push_str(&c_layout::condition(
                "if",
                &[
                    format!("!defined({prefix}_AR_RELEASE_MAJOR_VERSION)"),
                    format!("!defined({prefix}_AR_RELEASE_MINOR_VERSION)"),
                ],
            ));
            versions.push_str(&format!("#error Missing {module} AUTOSAR release\n"));
            versions.push_str(&c_layout::condition(
                "elif",
                &[
                    format!("({prefix}_AR_RELEASE_MAJOR_VERSION != 4U)"),
                    format!("({prefix}_AR_RELEASE_MINOR_VERSION != 10U)"),
                ],
            ));
            versions.push_str(&format!(
                r#"#error Incompatible {module} AUTOSAR release
#endif
"#
            ));
        }
    }
    let mut headers = composition
        .components
        .iter()
        .flat_map(|component| &component.runnables)
        .filter_map(|runnable| runnable.bsw_target.as_ref())
        .map(|target| super::short_name(&target.contract.declaration_owner))
        .collect::<BTreeSet<_>>();
    if com.receptions.iter().any(|rx| rx.timeout_event.is_some()) {
        headers.insert("Dem.h");
        versions.push_str(&c_layout::release_check("Rte.c", "Dem.h", "DEM"));
    }
    for header in headers {
        preamble.push_str(&format!("#include \"{header}\"\n"));
        if header == "IoHwAb.h" {
            versions.push_str(&c_layout::release_check("Rte.c", "IoHwAb.h", "IOHWAB"));
        }
    }
    versions.push_str(&c_layout::release_check("Rte.c", "Com_Cfg.h", "COM"));
    if composition.components.iter().any(|component| {
        component
            .runnables
            .iter()
            .any(|runnable| runnable.event.is_none())
    }) {
        preamble.push_str("#include \"Rte_Dcm_Type.h\"\n");
        versions.push_str(&c_layout::release_check("Rte.c", "Rte_Dcm_Type.h", "DCM"));
    }
    for component in composition.component_types() {
        preamble.push_str(&format!(
            "#include \"{}\"\n",
            component.header.trim_start_matches("include/")
        ));
    }
    for module in composition
        .mode_machines
        .iter()
        .map(|machine| &machine.module)
        .collect::<BTreeSet<_>>()
    {
        preamble.push_str(&format!("#include \"SchM_{module}.h\"\n"));
    }
    c_layout::append_banner(&mut preamble, "Version Checks", &versions);
    preamble.push_str(&c_layout::banner("Private Macros"));
    preamble.push_str(&format!(
        r#"#define RTE_LIFECYCLE_UNALLOCATED 0u
#define RTE_LIFECYCLE_STARTED     1u
#define RTE_LIFECYCLE_STOPPED     2u
{private_data}{start_var_cleared_unspecified}/* Owner only; Stop cannot permit a second allocation. */
static uint8 rte_lifecycle RTE_Rte_SEC_VAR_CLEARED_UNSPECIFIED;
"#,
        private_data = c_layout::banner("Private Data"),
        start_var_cleared_unspecified =
            c_layout::section("RTE_Rte", "Rte", "VAR_CLEARED_UNSPECIFIED", true)
    ));
    let mut source = String::new();
    let mut servers = Vec::new();
    let states: BTreeMap<_, _> = receivers
        .iter()
        .map(|receiver| (receiver.endpoint.clone(), receiver.name.clone()))
        .collect();
    let received_states: BTreeSet<_> = receivers
        .iter()
        .filter(|receiver| receiver.received)
        .map(|receiver| receiver.endpoint.clone())
        .collect();
    let scopes = super::memmap::rte_sections_for_mode(description, delivery_mode)?;
    section(&mut source, "Rte", "VAR_CLEARED_UNSPECIFIED", false);
    source.push_str(&c_layout::release_check("Rte.c", "Rte_MemMap.h", "MEMMAP"));
    for component in composition.component_types() {
        let scope = super::short_name(&component.component);
        // Default SWC mode storage belongs to the RTE, not to the SWC application.
        if component
            .data_ports
            .iter()
            .any(|port| port.read && port.queue_length.is_none())
        {
            section(&mut source, scope, "VAR_INIT_UNSPECIFIED", true);
            for receiver in receivers
                .iter()
                .filter(|receiver| receiver.scope == scope && receiver.queue_length.is_none())
            {
                let initializers = if !receiver.record_initial.is_empty() {
                    receiver
                        .record_initial
                        .iter()
                        .cloned()
                        .map(c_layout::Item::Value)
                        .collect()
                } else if receiver.array_initial.is_empty() {
                    let native = composition
                        .types
                        .iter()
                        .find(|datatype| datatype.symbol == receiver.native_type)
                        .ok_or_else(|| PlanDiagnostic::plan_premise(&receiver.native_type))?;
                    vec![c_layout::Item::Value(super::component::scalar_initializer(
                        &native.native_type,
                        receiver.initial_value,
                    ))]
                } else {
                    receiver
                        .array_initial
                        .iter()
                        .map(|byte| c_layout::Item::Value(format!("{byte}u")))
                        .collect()
                };
                let definition = c_layout::initializer(
                    &format!("static {} {}", receiver.native_type, receiver.name),
                    &format!("RTE_{scope}_SEC_VAR_INIT_UNSPECIFIED"),
                    &initializers,
                );
                source.push_str("/* Owner-only receiver value, initialized from its ComSpec. */\n");
                source.push_str(&definition);
                source.push('\n');
            }
            section(&mut source, scope, "VAR_INIT_UNSPECIFIED", false);
            if receivers
                .iter()
                .any(|receiver| receiver.scope == scope && (receiver.received || receiver.expired))
            {
                section(&mut source, scope, "VAR_CLEARED_UNSPECIFIED", true);
                for receiver in receivers.iter().filter(|receiver| receiver.scope == scope) {
                    let name = &receiver.name;
                    if receiver.received {
                        source.push_str(&format!(
 r#"/* Owner-only reception status; starts FALSE and publication sets TRUE. */
static RTE_{scope}_SEC_VAR_CLEARED_UNSPECIFIED boolean {name}_received;
"#));
                    }
                    if receiver.expired {
                        source.push_str(&format!(
                            r#"/* Owner-only timeout status; a successful reception clears it. */
static RTE_{scope}_SEC_VAR_CLEARED_UNSPECIFIED boolean {name}_expired;
"#
                        ));
                    }
                }
                section(&mut source, scope, "VAR_CLEARED_UNSPECIFIED", false);
            }
        }
        if receivers
            .iter()
            .any(|receiver| receiver.scope == scope && receiver.queue_length.is_some())
        {
            section(&mut source, scope, "VAR_CLEARED_UNSPECIFIED", true);
            for receiver in receivers.iter().filter(|receiver| receiver.scope == scope) {
                let Some(depth) = receiver.queue_length else {
                    continue;
                };
                let name = &receiver.name;
                let ty = &receiver.native_type;
                source.push_str(&format!(
                    r#"/* The RTE area protects the FIFO and its overflow indication. */
static RTE_{scope}_SEC_VAR_CLEARED_UNSPECIFIED {ty} {name}_fifo[{depth}u];
static RTE_{scope}_SEC_VAR_CLEARED_UNSPECIFIED uint16 {name}_head;
static RTE_{scope}_SEC_VAR_CLEARED_UNSPECIFIED uint16 {name}_count;
static RTE_{scope}_SEC_VAR_CLEARED_UNSPECIFIED boolean {name}_lost;
"#
                ));
            }
            section(&mut source, scope, "VAR_CLEARED_UNSPECIFIED", false);
        }
    }
    if !composition.components.is_empty() {
        source.push_str(&c_layout::banner("Public Data"));
        for component in &composition.components {
            let scope = super::short_name(&component.component);
            section(&mut source, scope, "CONST_UNSPECIFIED", true);
            let declaration = format!(
                "const Rte_CDS_{scope} Rte_Instance_{}",
                component.storage_scope()
            );
            let attribute = format!("RTE_{scope}_SEC_CONST_UNSPECIFIED");
            let mut values = Vec::new();
            if let Some(id) = component.instance_id {
                let (_, indent) = c_layout::initializer_open(&declaration, &attribute);
                // Follow the same ordered port and function maps as the CDS/PDS declarations.
                for ((_, port), functions) in component.port_tables() {
                    let bindings = functions
                        .into_iter()
                        .map(|(field, entry)| format!(".{field} = {}", entry.symbol))
                        .collect::<Vec<_>>();
                    let inline = format!(".{port} = {{{}}}", bindings.join(", "));
                    let value = if indent.len() + inline.len() < c_layout::COLUMNS {
                        inline
                    } else {
                        format!(".{port} = {{\n    {},\n}}", bindings.join(",\n    "))
                    };
                    values.push(c_layout::Item::Value(value));
                }
                values.push(c_layout::Item::Value(format!(".Instance_Id = {id}u")));
            } else {
                values.push(c_layout::Item::Value(".Rte_Dummy = 0u".into()));
            }
            source.push_str(&c_layout::initializer(&declaration, &attribute, &values));
            source.push('\n');
            section(&mut source, scope, "CONST_UNSPECIFIED", false);
        }
    }
    let start_context_guard = if config_only {
        ""
    } else {
        "    if (Ecu_TargetCheckLifecycleContext(TRUE) != E_OK)\n    {\n        return RTE_E_LIMIT;\n    }\n"
    };
    let stop_context_guard = if config_only {
        ""
    } else {
        "    if (Ecu_TargetCheckLifecycleContext(FALSE) != E_OK)\n    {\n        return RTE_E_LIMIT;\n    }\n"
    };
    let owner_guard = if config_only {
        ""
    } else {
        "    if (Ecu_TargetIsOwner() == 0)\n    {\n        return E_NOT_OK;\n    }\n"
    };
    let owner_void_guard = if config_only {
        ""
    } else {
        "    if (Ecu_TargetIsOwner() == 0)\n    {\n        return;\n    }\n"
    };
    let lifecycle_write = |value| {
        if has_queues {
            if config_only {
                format!(
                    "    SuspendAllInterrupts();\n    rte_lifecycle = {value};\n    ResumeAllInterrupts();"
                )
            } else {
                format!(
                    "    Can_HostAreaEnter(CAN_HOST_AREA_RTE);\n    rte_lifecycle = {value};\n    Can_HostAreaExit(CAN_HOST_AREA_RTE);"
                )
            }
        } else {
            format!("    rte_lifecycle = {value};")
        }
    };
    source.push_str(&c_layout::banner("Public Functions & Callbacks"));
    let start_code = c_layout::section("RTE_Rte", "Rte", "CODE", true);
    let stop_body = lifecycle_write("RTE_LIFECYCLE_STOPPED")
        .lines()
        .map(|line| format!("    {line}"))
        .collect::<Vec<_>>()
        .join("\n");
    if config_only {
        let start_body = lifecycle_write("RTE_LIFECYCLE_STARTED")
            .lines()
            .map(|line| format!("    {line}"))
            .collect::<Vec<_>>()
            .join("\n");
        source.push_str(&format!(
            r#"{start_code}RTE_Rte_SEC_CODE Std_ReturnType Rte_Start(void)
{{
    Std_ReturnType status = RTE_E_LIMIT;
    if (rte_lifecycle == RTE_LIFECYCLE_UNALLOCATED)
    {{
{start_body}
        status = E_OK;
    }}
    return status;
}}
RTE_Rte_SEC_CODE Std_ReturnType Rte_Stop(void)
{{
    if (rte_lifecycle != RTE_LIFECYCLE_UNALLOCATED)
    {{
{stop_body}
    }}
    return E_OK;
}}
"#
        ));
    } else {
        source.push_str(&format!(
            r#"{start_code}RTE_Rte_SEC_CODE Std_ReturnType Rte_Start(void)
{{
{start_context_guard}    if (rte_lifecycle != RTE_LIFECYCLE_UNALLOCATED)
    {{
        return RTE_E_LIMIT;
    }}
{start}
    return E_OK;
}}
RTE_Rte_SEC_CODE Std_ReturnType Rte_Stop(void)
{{
{stop_context_guard}    if (rte_lifecycle != RTE_LIFECYCLE_UNALLOCATED)
    {{
{stop_body}
    }}
    return E_OK;
}}
"#,
            start = lifecycle_write("RTE_LIFECYCLE_STARTED"),
        ));
    }
    section(&mut source, "Rte", "CODE", false);
    source.push_str(&super::mode_binding::rte_functions(composition));
    for component in &composition.components {
        let scope = super::short_name(&component.component);
        if !scopes.contains(&(scope.to_owned(), "CODE")) {
            continue;
        }
        section(&mut source, scope, "CODE", true);
        for port in &component.data_ports {
            let endpoint = Endpoint {
                instance: component.instance.clone(),
                port: port.path.clone(),
                member: port.element.clone(),
            };
            let network = composition
                .network_endpoints
                .iter()
                .find(|network| network.endpoint == endpoint);
            let symbol = data_symbol(component, port);
            let array = !port.array_initial.is_empty();
            let head = function(
                scope,
                &symbol,
                &[c_layout::parameter(&port.parameter_type(), "data")],
            );
            let copy = |destination: &str, source: &str| {
                if array {
                    format!(
                        "(void)memcpy({destination}, {source}, {}u);",
                        port.array_initial.len()
                    )
                } else {
                    let destination = if destination == "data" {
                        "*data"
                    } else {
                        destination
                    };
                    format!("{destination} = {source};")
                }
            };
            if (port.queued_sender || port.queue_length.is_some())
                && !composition.data_connected(&endpoint)
            {
                let status = if port.read {
                    "RTE_E_UNCONNECTED"
                } else {
                    "RTE_E_OK"
                };
                source.push_str(&format!(
                    "{head}\n{{\n    (void)data;\n    return {status};\n}}\n"
                ));
                continue;
            }
            if port.queued_sender {
                source.push_str(&queued::send(
                    description,
                    &endpoint,
                    port,
                    &head,
                    config_only,
                )?);
                continue;
            }
            if port.read {
                let name = &states[&endpoint];
                if let Some(depth) = port.queue_length {
                    let copy = copy("data", &format!("{name}_fifo[{name}_head]"));
                    source.push_str(&receive_fifo(&head, name, depth, &copy, config_only));
                    continue;
                }
                if config_only {
                    source.push_str(&format!(
                        r#"{head}
{{
    Std_ReturnType result = E_NOT_OK;
    if (data == NULL_PTR)
    {{
        result = E_NOT_OK;
    }}
    else if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        result = RTE_E_COM_STOPPED;
    }}
    else
    {{
"#
                    ));
                    if let Some(network) = network {
                        let (declaration, address) = if array {
                            (format!("{} value;", port.c_type), "value")
                        } else {
                            (format!("{} value = {name};", port.c_type), "&value")
                        };
                        let read = if let Some((members, id, count)) =
                            group_access(composition, &endpoint, "value.", false)
                        {
                            format!(
                                "{members}\n        const uint8 status = Ecu_ComReadGroup({id}, members, {count}u, NULL_PTR);"
                            )
                        } else {
                            let id = signal(description, &network.transport.com_signal)?;
                            format!("const uint8 status = Com_ReceiveSignal({id}, {address});")
                        };
                        let initial = if port.handle_never_received {
                            "RTE_E_NEVER_RECEIVED"
                        } else {
                            "E_OK"
                        };
                        let initial = if network.transport.deadline_ms.unwrap_or(0) != 0
                            && com.first_ticks.contains_key(&network.transport.com_pdu)
                        {
                            let expired = if port.handle_never_received {
                                "(RTE_E_NEVER_RECEIVED | RTE_E_MAX_AGE_EXCEEDED)"
                            } else {
                                "RTE_E_MAX_AGE_EXCEEDED"
                            };
                            format!("({name}_expired == TRUE) ? {expired} : {initial}")
                        } else {
                            initial.to_owned()
                        };
                        source.push_str(&format!(
                            r#"        {declaration}
        {read}
        if (status == COM_SERVICE_NOT_AVAILABLE)
        {{
            {cached}
            result = RTE_E_COM_STOPPED;
        }}
        else if (status != E_OK)
        {{
            result = E_NOT_OK;
        }}
        else if ({name}_received == FALSE)
        {{
            {cached}
            result = {initial};
        }}
        else
        {{
            {remember}
            {deliver}
            result = ({name}_expired == TRUE) ? RTE_E_MAX_AGE_EXCEEDED : E_OK;
        }}
"#,
                            cached = copy("data", name),
                            remember = copy(name, "value"),
                            deliver = copy("data", "value"),
                        ));
                    } else {
                        source.push_str(&format!("        {}\n", copy("data", name)));
                        if !composition.data_connected(&endpoint) {
                            source.push_str("        result = RTE_E_UNCONNECTED;\n");
                        } else if port.handle_never_received {
                            source.push_str(&format!(
                                "        result = ({name}_received == TRUE) ? E_OK : RTE_E_NEVER_RECEIVED;\n"
                            ));
                        } else {
                            source.push_str("        result = E_OK;\n");
                        }
                    }
                    source.push_str("    }\n    return result;\n}\n");
                    continue;
                }
                source.push_str(&format!(
                    r#"{head}
{{
    if (data == NULL_PTR)
    {{
        return E_NOT_OK;
    }}
    if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        return RTE_E_COM_STOPPED;
    }}
{owner_guard}"#
                ));
                if let Some(network) = network {
                    let (declaration, address) = if array {
                        (format!("{} value;", port.c_type), "value")
                    } else {
                        (format!("{} value = {name};", port.c_type), "&value")
                    };
                    let read = if let Some((members, id, count)) =
                        group_access(composition, &endpoint, "value.", false)
                    {
                        format!(
                            "{members}\n        const uint8 status = Ecu_ComReadGroup({id}, members, {count}u, NULL_PTR);"
                        )
                    } else {
                        let id = signal(description, &network.transport.com_signal)?;
                        format!("const uint8 status = Com_ReceiveSignal({id}, {address});")
                    };
                    let initial = if port.handle_never_received {
                        "RTE_E_NEVER_RECEIVED"
                    } else {
                        "E_OK"
                    };
                    let initial = if network.transport.deadline_ms.unwrap_or(0) != 0
                        && com.first_ticks.contains_key(&network.transport.com_pdu)
                    {
                        let expired = if port.handle_never_received {
                            "(RTE_E_NEVER_RECEIVED | RTE_E_MAX_AGE_EXCEEDED)"
                        } else {
                            "RTE_E_MAX_AGE_EXCEEDED"
                        };
                        let cond = format!("({name}_expired == TRUE)");
                        let one = format!("            return {cond} ? {expired} : {initial};");
                        if one.len() <= 120 {
                            format!("{cond} ? {expired} : {initial}")
                        } else {
                            let colon_col = "            return ".len() + cond.len() + 1;
                            format!("{cond} ? {expired}\n{}: {initial}", " ".repeat(colon_col))
                        }
                    } else {
                        initial.to_owned()
                    };
                    source.push_str(&format!(
                        r#"    {{
        {declaration}
        {read}
        if (status == COM_SERVICE_NOT_AVAILABLE)
        {{
            {cached}
            return RTE_E_COM_STOPPED;
        }}
        if (status != E_OK)
        {{
            return E_NOT_OK;
        }}
        if ({name}_received == FALSE)
        {{
            {cached}
            return {initial};
        }}
        {remember}
        {deliver}
        return ({name}_expired == TRUE) ? RTE_E_MAX_AGE_EXCEEDED : E_OK;
    }}
"#,
                        cached = copy("data", name),
                        remember = copy(name, "value"),
                        deliver = copy("data", "value"),
                    ));
                } else {
                    source.push_str(&format!("    {}\n", copy("data", name)));
                    if !composition.data_connected(&endpoint) {
                        source.push_str("    return RTE_E_UNCONNECTED;\n");
                    } else if port.handle_never_received {
                        source.push_str(&format!(
                            "    return ({name}_received == TRUE) ? E_OK : RTE_E_NEVER_RECEIVED;\n"
                        ));
                    } else {
                        source.push_str("    return E_OK;\n");
                    }
                }
            } else if config_only {
                source.push_str(&format!(
                    r#"{head}
{{
    Std_ReturnType result = RTE_E_COM_STOPPED;
    if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        result = RTE_E_COM_STOPPED;
    }}"#
                ));
                if array || !port.record_members.is_empty() {
                    source.push_str(
                        "\n    else if (data == NULL_PTR)\n    {\n        result = E_NOT_OK;\n    }",
                    );
                }
                source.push_str("\n    else\n    {\n");
                if let Some(network) = network {
                    let address = if array { "data" } else { "&data" };
                    let write = if let Some((members, id, count)) =
                        group_access(composition, &endpoint, "data->", true)
                    {
                        format!(
                            "{members}\n        const uint8 status = Ecu_ComWriteGroup({id}, members, {count}u);"
                        )
                    } else {
                        let id = signal(description, &network.transport.com_signal)?;
                        format!("const uint8 status = Com_SendSignal({id}, {address});")
                    };
                    source.push_str(&format!(
                        r#"        {write}
        result = (status == COM_SERVICE_NOT_AVAILABLE) ? RTE_E_COM_STOPPED : status;
"#
                    ));
                } else {
                    if !composition.data_connected(&endpoint) {
                        source.push_str("        (void)data;\n");
                    }
                    for connection in composition
                        .connections
                        .iter()
                        .filter(|connection| !connection.service && connection.provider == endpoint)
                    {
                        source.push_str(&format!(
                            "        {}\n",
                            copy(&states[&connection.requester], "data")
                        ));
                        if received_states.contains(&connection.requester) {
                            source.push_str(&format!(
                                "        {}_received = TRUE;\n",
                                states[&connection.requester]
                            ));
                        }
                        source.push_str(&wake_receiver(
                            description,
                            &connection.requester,
                            "        ",
                        )?);
                    }
                    source.push_str("        result = E_OK;\n");
                }
                source.push_str("    }\n    return result;\n");
            } else {
                source.push_str(&format!(
                    r#"{head}
{{
    if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        return RTE_E_COM_STOPPED;
    }}
{owner_guard}"#
                ));
                if array || !port.record_members.is_empty() {
                    source.push_str(
                        "    if (data == NULL_PTR)\n    {\n        return E_NOT_OK;\n    }\n",
                    );
                }
                if let Some(network) = network {
                    let address = if array { "data" } else { "&data" };
                    let write = if let Some((members, id, count)) =
                        group_access(composition, &endpoint, "data->", true)
                    {
                        format!(
                            "{members}\n    const uint8 status = Ecu_ComWriteGroup({id}, members, {count}u);"
                        )
                    } else {
                        let id = signal(description, &network.transport.com_signal)?;
                        format!("const uint8 status = Com_SendSignal({id}, {address});")
                    };
                    source.push_str(&format!(
                        r#"    {write}
    return (status == COM_SERVICE_NOT_AVAILABLE) ? RTE_E_COM_STOPPED : status;
"#
                    ));
                } else {
                    if !composition.data_connected(&endpoint) {
                        source.push_str("    (void)data;\n");
                    }
                    for connection in composition
                        .connections
                        .iter()
                        .filter(|connection| !connection.service && connection.provider == endpoint)
                    {
                        source.push_str(&format!(
                            "    {}\n",
                            copy(&states[&connection.requester], "data")
                        ));
                        if received_states.contains(&connection.requester) {
                            source.push_str(&format!(
                                "    {}_received = TRUE;\n",
                                states[&connection.requester]
                            ));
                        }
                        source.push_str(&wake_receiver(
                            description,
                            &connection.requester,
                            "    ",
                        )?);
                    }
                    source.push_str("    return E_OK;\n");
                }
            }
            source.push_str("}\n");
        }
        for operation in component
            .operations
            .iter()
            .filter(|operation| operation.read)
        {
            let connection = composition.connections.iter().find(|connection| {
                connection.service
                    && connection.requester.instance == component.instance
                    && connection.requester.port == operation.port
                    && connection.requester.member == operation.operation
            });
            let Some(connection) = connection else {
                let head = function(
                    scope,
                    &operation.implementation_symbol,
                    &parameters(&operation.arguments),
                );
                source.push_str(&format!(
                    r#"{head}
{{
"#
                ));
                for argument in &operation.arguments {
                    source.push_str(&format!("    (void){};\n", argument.name));
                }
                source.push_str(
                    r#"    return RTE_E_UNCONNECTED;
}
"#,
                );
                continue;
            };
            let provider = composition
                .components
                .iter()
                .find(|component| component.instance == connection.provider.instance)
                .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.provider.instance))?;
            let server = provider
                .operations
                .iter()
                .find(|operation| {
                    !operation.read
                        && operation.port == connection.provider.port
                        && operation.operation == connection.provider.member
                })
                .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.provider.member))?;
            let runnable = provider
                .runnables
                .iter()
                .find(|runnable| runnable.path == server.runnable)
                .ok_or_else(|| PlanDiagnostic::plan_premise(&server.runnable))?;
            let head = function(
                scope,
                &operation.implementation_symbol,
                &parameters(&operation.arguments),
            );
            let arguments: Vec<_> = provider
                .handle()
                .into_iter()
                .chain(
                    provider
                        .port_arguments
                        .get(&server.port)
                        .into_iter()
                        .flatten()
                        .map(|argument| format!("({}){}", argument.native_type, argument.value)),
                )
                .chain(names(&operation.arguments))
                .collect();
            if let Some(activation) = description.schedule.servers.iter().find(|s| {
                s.instance == provider.instance && server.event.as_ref() == Some(&s.event)
            }) {
                let binding = tasks::server(
                    description,
                    activation,
                    operation,
                    &runnable.symbol,
                    &arguments,
                    &head,
                )?;
                preamble.push_str(&binding.declarations);
                source.push_str(&binding.client);
                servers.push((activation.task.clone(), binding.dispatch));
                continue;
            }
            if config_only {
                let null_error = operation
                    .application_errors
                    .iter()
                    .find(|(_, code)| **code == 1)
                    .map(|(symbol, _)| symbol.as_str())
                    .unwrap_or("E_NOT_OK");
                let null_checks: Vec<_> = operation
                    .arguments
                    .iter()
                    .filter(|argument| {
                        argument.native_type.contains('*')
                            || composition.array_types.values().any(|name| {
                                name == argument.native_type.trim_start_matches("const ")
                            })
                    })
                    .map(|argument| format!("{} == NULL_PTR", argument.name))
                    .collect();
                source.push_str(&format!(
                    r#"{head}
{{
    Std_ReturnType result = RTE_E_COM_STOPPED;
    if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        result = RTE_E_COM_STOPPED;
    }}"#
                ));
                if !null_checks.is_empty() {
                    let condition = if null_checks.len() == 1 {
                        null_checks[0].clone()
                    } else {
                        null_checks
                            .iter()
                            .map(|check| format!("({check})"))
                            .collect::<Vec<_>>()
                            .join(" || ")
                    };
                    source.push_str(&format!(
                        "\n    else if ({condition})\n    {{\n        result = {null_error};\n    }}"
                    ));
                }
                let target = if !server.application_errors.is_empty() {
                    format!("result = {}", runnable.symbol)
                } else {
                    runnable.symbol.clone()
                };
                let call = c_layout::call("        ", &target, &arguments, ";");
                source.push_str(&format!("\n    else\n    {{\n{call}\n"));
                if server.application_errors.is_empty() {
                    source.push_str("        result = E_OK;\n");
                }
                source.push_str("    }\n    return result;\n}\n");
                continue;
            }
            source.push_str(&format!(
                r#"{head}
{{
    if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        return RTE_E_COM_STOPPED;
    }}
{owner_guard}"#
            ));
            for argument in &operation.arguments {
                if argument.native_type.contains('*')
                    || composition
                        .array_types
                        .values()
                        .any(|name| name == argument.native_type.trim_start_matches("const "))
                {
                    source.push_str(&format!(
                        r#"    if ({} == NULL_PTR)
    {{
        return {};
    }}
"#,
                        argument.name,
                        operation
                            .application_errors
                            .iter()
                            .find(|(_, code)| **code == 1)
                            .map(|(symbol, _)| symbol.as_str())
                            .unwrap_or("E_NOT_OK")
                    ));
                }
            }
            let call = server.invocation(
                &runnable.symbol,
                &arguments,
                !server.application_errors.is_empty(),
            );
            source.push_str(&format!("{call}\n"));
            if server.application_errors.is_empty() {
                source.push_str("    return E_OK;\n");
            }
            source.push_str("}\n");
        }
        for runnable in component
            .runnables
            .iter()
            .filter(|runnable| runnable.event.is_none())
        {
            let operation = component
                .operations
                .iter()
                .find(|operation| operation.runnable == runnable.path)
                .ok_or_else(|| PlanDiagnostic::plan_premise(&runnable.path))?;
            // Same parameter type names as the component header declaration (MISRA 8.3).
            let arguments = operation
                .arguments
                .iter()
                .map(|argument| c_layout::parameter(&argument.native_type, &argument.name))
                .collect::<Vec<_>>();
            let head = function(scope, &runnable.symbol, &arguments);
            let call = c_layout::call(
                "    ",
                &format!("return {}", operation.implementation_symbol),
                &names(&operation.arguments),
                ";",
            );
            source.push_str(&format!(
                r#"{head}
{{
{call}
}}
"#
            ));
        }
        section(&mut source, scope, "CODE", false);
    }
    let partition = &description.ecu_communication()?.partition.name;
    section(&mut source, partition, "CALLOUT_CODE", true);
    if !com.acknowledgements.is_empty() {
        source.push_str(&format!(
            r#"RTE_{partition}_SEC_CALLOUT_CODE void Rte_COMCbkTAck(CbkHandleIdType handle)
{{
    Ecu_ComTxAcknowledged(handle);
}}
"#
        ));
    }
    for (callback, timeout) in [("Rte_COMCbk", false), ("Rte_COMCbkRxTOut", true)] {
        if config_only {
            source.push_str(&format!(
                r#"RTE_{partition}_SEC_CALLOUT_CODE void {callback}(CbkHandleIdType handle)
{{
    if (rte_lifecycle == RTE_LIFECYCLE_STARTED)
    {{
"#
            ));
        } else {
            source.push_str(&format!(
                r#"RTE_{partition}_SEC_CALLOUT_CODE void {callback}(CbkHandleIdType handle)
{{
    if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        return;
    }}
{owner_void_guard}"#
            ));
        }
        let body_start = source.len();
        let mut handle_used = false;
        for reception in &com.receptions {
            let mut visited = BTreeSet::new();
            let matching_networks: Vec<_> = composition
                .network_endpoints
                .iter()
                .filter(|network| {
                    network.transport.receive
                        && network
                            .transport
                            .group_member
                            .as_ref()
                            .map_or(network.transport.com_signal.as_str(), |group| {
                                group.group.as_str()
                            })
                            == reception.signal
                        && visited.insert(&network.endpoint)
                })
                .filter_map(|network| {
                    let receiver = receivers
                        .iter()
                        .find(|receiver| receiver.endpoint == network.endpoint);
                    match receiver {
                        Some(receiver) if timeout && receiver.queue_length.is_some() => None,
                        Some(receiver) => Some(Ok((network, receiver))),
                        None => Some(Err(PlanDiagnostic::plan_premise(&network.endpoint.port))),
                    }
                })
                .collect::<Result<Vec<_>, _>>()?;
            handle_used |= !matching_networks.is_empty() || reception.timeout_event.is_some();
            if config_only && matching_networks.is_empty() && reception.timeout_event.is_none() {
                continue;
            }
            if config_only {
                source.push_str(&format!(
                    "    if (handle == {})\n    {{\n",
                    reception.symbolic_name()
                ));
            }
            let isolate_receivers = config_only && matching_networks.len() > 1;
            for (network, receiver) in matching_networks {
                if isolate_receivers {
                    source.push_str("        {\n");
                }
                let name = &states[&network.endpoint];
                if !config_only {
                    source.push_str(&format!(
                        "    if (handle == {})\n    {{\n",
                        reception.symbolic_name()
                    ));
                }
                if timeout && reception.first_timeout_ms != 0 {
                    source.push_str(&format!("        {name}_expired = TRUE;\n"));
                } else if timeout {
                    source.push_str(&format!(
                        r#"        if ({name}_received == TRUE)
        {{
            {name}_expired = TRUE;
        }}
"#
                    ));
                } else if let Some(depth) = receiver.queue_length {
                    let copy = if receiver.array_initial.is_empty() {
                        format!("{name}_fifo[slot] = value;")
                    } else {
                        format!(
                            "(void)memcpy({name}_fifo[slot], value, {}u);",
                            receiver.array_initial.len()
                        )
                    };
                    let address = if receiver.array_initial.is_empty() {
                        "&value"
                    } else {
                        "value"
                    };
                    let (setup, read) = if let Some((members, id, count)) =
                        group_access(composition, &network.endpoint, "value.", false)
                    {
                        (
                            format!("        {members}\n"),
                            format!("Ecu_ComReadGroup({id}, members, {count}u, &lost) == E_OK"),
                        )
                    } else {
                        let id = signal(description, &reception.signal)?;
                        (
                            String::new(),
                            format!("Ecu_ComReadNotification({id}, {address}, &lost)"),
                        )
                    };
                    let wake = wake_receiver(description, &network.endpoint, "            ")?;
                    source.push_str(&push_fifo(&FifoPush {
                        name,
                        c_type: &receiver.native_type,
                        depth,
                        setup: &setup,
                        read: &read,
                        copy: &copy,
                        wake: &wake,
                        config_only,
                    }));
                } else {
                    let value = if network.transport.array_initial.is_empty() {
                        format!("&{name}")
                    } else {
                        name.clone()
                    };
                    let read = if let Some((members, id, count)) =
                        group_access(composition, &network.endpoint, &format!("{name}."), false)
                    {
                        source.push_str(&format!("        {members}\n"));
                        format!("Ecu_ComReadGroup({id}, members, {count}u, NULL_PTR)")
                    } else {
                        let id = signal(description, &reception.signal)?;
                        format!("Com_ReceiveSignal({id}, {value})")
                    };
                    let wake = wake_receiver(description, &network.endpoint, "            ")?;
                    source.push_str(&format!(
                        r#"        if ({read} == E_OK)
        {{
            {name}_received = TRUE;
            {name}_expired = FALSE;
{wake}        }}
"#
                    ));
                }
                if isolate_receivers {
                    source.push_str("        }\n");
                } else if !config_only {
                    source.push_str("    }\n");
                }
            }
            if let Some(event) = reception.timeout_event {
                let status = if timeout { "FAILED" } else { "PASSED" };
                if config_only {
                    source.push_str(&format!(
                        "        /* A disabled Dem monitor can reject this sample. Keep RTE freshness independent. */\n        (void)Dem_SetEventStatus({event}u, DEM_EVENT_STATUS_{status});\n"
                    ));
                } else {
                    source.push_str(&format!(
                        r#"    if (handle == {})
    {{
        /* A disabled Dem monitor can reject this sample. Keep RTE freshness independent. */
        if (Dem_SetEventStatus({event}u, DEM_EVENT_STATUS_{status}) != E_OK)
        {{
            return;
        }}
    }}
"#,
                        reception.symbolic_name()
                    ));
                }
            }
            if config_only {
                source.push_str("    }\n");
            }
        }
        if !handle_used {
            source.push_str("    (void)handle;\n");
        }
        if config_only {
            let body = source.split_off(body_start);
            for line in body.lines() {
                source.push_str("    ");
                source.push_str(line);
                source.push('\n');
            }
            source.push_str("    }\n");
        }
        source.push_str("}\n");
    }
    section(&mut source, partition, "CALLOUT_CODE", false);

    preamble.push_str(&source);
    preamble.push_str(&tasks::emit(description, &servers)?);
    let project = super::short_name(&composition.composition);
    let rte_memmap = c_layout::stamp_generated_file(
        "include/Rte_MemMap.h",
        Some("Rte"),
        Some(project),
        &super::memmap::rte(
            &scopes,
            Some(".rte_code"),
            super::memmap::dcm_scope(composition),
        ),
    );
    let rte_source =
        c_layout::stamp_generated_file("src/Rte.c", Some("Rte"), Some(project), &preamble);
    Ok(BTreeMap::from([
        // The delivered targets place all RTE code in their executable RTE section.
        ("include/Rte_MemMap.h".into(), rte_memmap.into_bytes()),
        ("src/Rte.c".into(), rte_source.into_bytes()),
    ]))
}
