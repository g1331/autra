//! Local fanout commits to every receiver before waking a higher priority task.
use super::{Endpoint, PlanDescription, PlanDiagnostic, wake_receiver};
use crate::integration::emit::component::DataPort;

pub(super) fn locks(config_only: bool) -> (&'static str, &'static str) {
    if config_only {
        ("SuspendAllInterrupts();", "ResumeAllInterrupts();")
    } else {
        (
            "Can_HostAreaEnter(CAN_HOST_AREA_RTE);",
            "Can_HostAreaExit(CAN_HOST_AREA_RTE);",
        )
    }
}

pub(super) fn send(
    plan: &PlanDescription,
    endpoint: &Endpoint,
    port: &DataPort,
    head: &str,
    config_only: bool,
) -> Result<String, Vec<PlanDiagnostic>> {
    let composition = plan.ecu_composition()?;
    let receivers = super::super::rte_memory::receivers(composition);
    let (enter, exit) = locks(config_only);
    let mut declarations = String::new();
    let mut delivery = String::new();
    let mut notifications = String::new();
    for connection in composition
        .connections
        .iter()
        .filter(|c| c.provider == *endpoint)
    {
        let receiver = receivers
            .iter()
            .find(|r| r.endpoint == connection.requester)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.path))?;
        let depth = receiver
            .queue_length
            .ok_or_else(|| PlanDiagnostic::plan_premise(&connection.path))?;
        let name = &receiver.name;
        let copy = if !port.array_initial.is_empty() {
            format!(
                "(void)memcpy({name}_fifo[slot], data, {}u);",
                port.array_initial.len()
            )
        } else if !port.record_members.is_empty() {
            format!("{name}_fifo[slot] = *data;")
        } else {
            format!("{name}_fifo[slot] = data;")
        };
        let wake = wake_receiver(plan, &receiver.endpoint, "        ")?;
        let mut mark = String::new();
        if !wake.is_empty() {
            declarations.push_str(&format!("    boolean {name}_notify = FALSE;\n"));
            mark = format!("            {name}_notify = TRUE;\n");
            notifications.push_str(&format!(
                "    if ({name}_notify == TRUE)\n    {{\n{wake}    }}\n"
            ));
        }
        delivery.push_str(&format!(
            r#"        if ({name}_count < {depth}u)
        {{
            const uint32 slot = ((uint32){name}_head + (uint32){name}_count) % {depth}u;
            {copy}
            ++{name}_count;
{mark}        }}
        else
        {{
            {name}_lost = TRUE;
            result = RTE_E_LIMIT;
        }}
"#
        ));
    }
    let guard = if port.array_initial.is_empty() && port.record_members.is_empty() {
        ""
    } else {
        "    if (data == NULL_PTR)\n    {\n        return E_NOT_OK;\n    }\n"
    };
    Ok(format!(
        r#"{head}
{{
    Std_ReturnType result = RTE_E_OK;
{declarations}{guard}    {enter}
    if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        result = RTE_E_COM_STOPPED;
    }}
    else
    {{
{delivery}    }}
    {exit}
{notifications}    return result;
}}
"#
    ))
}
