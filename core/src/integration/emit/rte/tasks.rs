//! One OS entry per application task, with one evaluation per mapped position.
use super::{PlanDescription, PlanDiagnostic, c_layout};
use crate::integration::inspect::composition::Operation;
use crate::integration::inspect::schedule::TaskActivation;

pub(super) struct Server {
    pub declarations: String,
    pub client: String,
    pub dispatch: String,
}

pub(super) fn server(
    plan: &PlanDescription,
    activation: &TaskActivation,
    op: &Operation,
    symbol: &str,
    arguments: &[String],
    head: &str,
) -> Result<Server, Vec<PlanDiagnostic>> {
    let task = plan
        .schedule
        .os
        .tasks
        .iter()
        .find(|task| task.path == activation.task)
        .ok_or_else(|| PlanDiagnostic::plan_premise(&activation.task))?;
    let name = activation.storage_name();
    let wake = if let Some(event) = &activation.os_event {
        format!("SetEvent({}, {}u)", task.symbol(), plan.event_mask(event)?)
    } else {
        format!("ActivateTask({})", task.symbol())
    };
    let mut declarations = format!(
        r#"/* Single client publishes before dispatch. The higher priority server
 * completes the response before the client resumes. Cleared on allocation. */
static boolean {name}_pending RTE_Rte_SEC_VAR_CLEARED_UNSPECIFIED;
static Std_ReturnType {name}_result RTE_Rte_SEC_VAR_CLEARED_UNSPECIFIED;
"#
    );
    let mut request = String::new();
    let mut response = String::new();
    let mut checks = String::new();
    let mut args = arguments[..arguments.len() - op.arguments.len()].to_vec();
    let composition = plan.ecu_composition()?;
    for (i, arg) in op.arguments.iter().enumerate() {
        let slot = format!("{name}_arg_{i}");
        let var = &arg.name;
        let ty = arg
            .native_type
            .trim_start_matches("const ")
            .trim_end_matches(" *");
        let array = composition.array_types.values().any(|t| t == ty);
        let pointer = arg.native_type.contains('*');
        declarations.push_str(&format!(
            "static {ty} {slot} RTE_Rte_SEC_VAR_CLEARED_UNSPECIFIED;\n"
        ));
        if pointer || array {
            checks.push_str(&format!(
                "    if ({var} == NULL_PTR)\n    {{\n        return E_NOT_OK;\n    }}\n"
            ));
        }
        let indirect = if pointer { "*" } else { "" };
        if arg.direction != "OUT" {
            if array {
                request.push_str(&format!(
                    "    (void)memcpy({slot}, {var}, sizeof({slot}));\n"
                ));
            } else {
                request.push_str(&format!("    {slot} = {indirect}{var};\n"));
            }
        }
        if arg.direction != "IN" {
            if array {
                response.push_str(&format!(
                    "    (void)memcpy({var}, {slot}, sizeof({slot}));\n"
                ));
            } else {
                response.push_str(&format!("    {indirect}{var} = {slot};\n"));
            }
        }
        args.push(if pointer { format!("&{slot}") } else { slot });
    }
    let owner = plan.schedule.os.tasks[0].symbol();
    let client = format!(
        r#"{head}
{{
    TaskType rte_server_caller = INVALID_TASK;
    if (rte_lifecycle != RTE_LIFECYCLE_STARTED)
    {{
        return RTE_E_COM_STOPPED;
    }}
    if ((GetTaskID(&rte_server_caller) != E_OK) || (rte_server_caller != {owner}))
    {{
        return E_NOT_OK;
    }}
{checks}{request}    {name}_pending = TRUE;
    const StatusType rte_server_dispatch = {wake};
    if ((rte_server_dispatch != E_OK) || ({name}_pending == TRUE))
    {{
        {name}_pending = FALSE;
        return E_NOT_OK;
    }}
{response}    return {name}_result;
}}
"#
    );
    let mut dispatch = format!("if ({name}_pending == TRUE)\n{{\n");
    let target = if op.application_errors.is_empty() {
        symbol.to_owned()
    } else {
        format!("{name}_result = {symbol}")
    };
    let outer_indent = if task.events.is_empty() {
        "    "
    } else {
        "            "
    };
    let full_indent = format!("{outer_indent}    ");
    let rendered_call = c_layout::call(&full_indent, &target, &args, ";");
    for (idx, line) in rendered_call.lines().enumerate() {
        if idx > 0 {
            dispatch.push('\n');
        }
        dispatch.push_str(line.strip_prefix(outer_indent).unwrap_or(line));
    }
    if op.application_errors.is_empty() {
        dispatch.push_str(&format!("\n    {name}_result = E_OK;"));
    }
    dispatch.push_str(&format!("\n    {name}_pending = FALSE;\n}}"));
    Ok(Server {
        declarations,
        client,
        dispatch,
    })
}

pub(super) fn emit(
    plan: &PlanDescription,
    servers: &[(String, String)],
) -> Result<String, Vec<PlanDiagnostic>> {
    let mut source = String::new();
    let schedule = &plan.schedule;
    let composition = plan.ecu_composition()?;
    for task in schedule.os.tasks.iter().skip(1) {
        let mut calls = Vec::new();
        for entity in schedule.entities.iter().filter(|e| e.task == task.path) {
            calls.push((
                entity.position,
                entity.os_event.as_str(),
                composition.invocation(&entity.instance, &entity.symbol),
            ));
        }
        for a in schedule
            .data_received
            .iter()
            .filter(|a| a.task == task.path)
        {
            calls.push((
                a.position,
                a.os_event.as_deref().unwrap_or(""),
                composition.invocation(&a.instance, &a.symbol),
            ));
        }
        for s in schedule.servers.iter().filter(|s| s.task == task.path) {
            let (_, dispatch) = servers
                .iter()
                .find(|(task, _)| *task == s.task)
                .ok_or_else(|| PlanDiagnostic::plan_premise(&s.event))?;
            calls.push((
                s.position,
                s.os_event.as_deref().unwrap_or(""),
                dispatch.clone(),
            ));
        }
        if calls.is_empty() {
            continue;
        }
        calls.sort_by_key(|c| c.0);
        let symbol = task.symbol();
        source.push_str(&format!(
            "#define OS_START_SEC_CODE\n#include \"Os_MemMap.h\"\nTASK({symbol})\n{{\n"
        ));
        if task.events.is_empty() {
            for (_, _, body) in calls {
                for line in body.lines() {
                    source.push_str(&format!("    {line}\n"));
                }
            }
            source.push_str("    const StatusType status = TerminateTask();\n    if (status != E_OK)\n    {\n        ShutdownOS(status);\n    }\n");
        } else {
            let mut mask = 0;
            let mut body = String::new();
            for (_, event, code) in calls {
                let bit = plan.event_mask(event)?;
                mask |= bit;
                body.push_str(&format!(
                    "        if ((events & {bit}u) != 0u)\n        {{\n"
                ));
                for line in code.lines() {
                    body.push_str(&format!("            {line}\n"));
                }
                body.push_str("        }\n");
            }
            source.push_str(&format!(
                r#"    for (;;)
    {{
        EventMaskType events = 0u;
        StatusType status = WaitEvent({mask}u);
        if (status == E_OK)
        {{
            status = GetEvent({symbol}, &events);
        }}
        if (status == E_OK)
        {{
            status = ClearEvent(events & {mask}u);
        }}
        if (status != E_OK)
        {{
            ShutdownOS(status);
        }}
{body}    }}
"#
            ));
        }
        source.push_str("}\n#define OS_STOP_SEC_CODE\n#include \"Os_MemMap.h\"\n");
    }
    Ok(source)
}
