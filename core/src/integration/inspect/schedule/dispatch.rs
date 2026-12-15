use super::super::composition::{CompositionContract, fail};
use super::{
    DataReceivedActivation, Graph, OsTaskConfiguration, OsTimingConfiguration, PlanDiagnostic,
    ScheduleContract, ScheduledEntity, TaskActivation, os_timing,
};
use std::collections::{BTreeMap, BTreeSet};

/// An ordinary synchronous call borrows its caller's context. A mapped
/// server must finish before the preempted client can observe its response.
pub(in crate::integration) fn validate_dispatch(
    graph: &Graph,
    schedule: &ScheduleContract,
    composition: &CompositionContract,
) -> Result<(), Vec<PlanDiagnostic>> {
    let owner = &schedule.os.tasks[0];
    let remote = |instance: &str, runnable: &str| {
        schedule
            .entities
            .iter()
            .any(|e| e.instance == instance && e.entity == runnable && e.task != owner.path)
            || schedule
                .data_received
                .iter()
                .any(|a| a.instance == instance && a.runnable == runnable && a.task != owner.path)
            || schedule.servers.iter().any(|s| {
                s.instance == instance
                    && graph
                        .target(graph.objects[&s.event], "START-ON-EVENT-REF")
                        .is_some_and(|r| graph.elements[r].object == runnable)
            })
    };
    for component in &composition.components {
        for access in &component.data_accesses {
            if remote(&component.instance, &access.runnable)
                && !component.data_ports.iter().any(|port| {
                    port.path == access.endpoint.port
                        && (port.queued_sender || port.queue_length.is_some())
                })
            {
                return Err(fail(
                    graph,
                    graph.index(&access.runnable)?,
                    "TASK_ACCESS_UNSUPPORTED",
                ));
            }
        }
        for op in component.operations.iter().filter(|op| op.read) {
            if op.callers.iter().any(|r| remote(&component.instance, r)) {
                return Err(fail(
                    graph,
                    graph.index(&op.port)?,
                    "TASK_ACCESS_UNSUPPORTED",
                ));
            }
        }
    }
    for activation in &schedule.servers {
        let index = graph.index(&activation.event)?;
        let invalid = || fail(graph, index, "SERVER_TASK_MAPPING");
        let (provider, server) = composition
            .components
            .iter()
            .filter(|c| c.instance == activation.instance)
            .find_map(|c| {
                c.operations
                    .iter()
                    .find(|op| op.event.as_ref() == Some(&activation.event))
                    .map(|op| (c, op))
            })
            .ok_or_else(invalid)?;
        let mut routes = composition.connections.iter().filter(|c| {
            c.provider.instance == provider.instance
                && c.provider.port == server.port
                && c.provider.member == server.operation
        });
        let client = &routes.next().ok_or_else(invalid)?.requester;
        let operation = composition
            .components
            .iter()
            .find(|c| c.instance == client.instance)
            .and_then(|c| {
                c.operations
                    .iter()
                    .find(|op| op.port == client.port && op.operation == client.member)
            })
            .ok_or_else(invalid)?;
        let task = schedule
            .os
            .tasks
            .iter()
            .find(|t| t.path == activation.task)
            .ok_or_else(invalid)?;
        if owner.nonpreemptive
            || owner.internal_resource != 0
            || task.priority <= owner.priority
            || routes.next().is_some()
            || operation.callers.len() != 1
            || !schedule.entities.iter().any(|e| {
                e.application
                    && e.instance == client.instance
                    && e.entity == operation.runnable
                    && e.task == owner.path
            })
            || provider.runnables.iter().any(|r| {
                r.path == server.runnable
                    && (r.bsw_target.is_some() || !r.additional_events.is_empty())
            })
            || provider
                .operations
                .iter()
                .filter(|o| !o.read && o.runnable == server.runnable)
                .count()
                != 1
        {
            return Err(invalid());
        }
    }
    Ok(())
}

/// A Basic task cannot distinguish different activations. Extended tasks
/// distinguish event bits, with one cadence or one receiver per bit.
pub(super) fn validate_sources<'a>(
    graph: &Graph,
    os: &OsTaskConfiguration,
    timing: &OsTimingConfiguration,
    entities: &[ScheduledEntity],
    data_received: &'a [DataReceivedActivation],
    servers: &[TaskActivation],
    mut positions: BTreeSet<(usize, u32)>,
) -> Result<BTreeSet<&'a str>, Vec<PlanDiagnostic>> {
    let owner_path = &os.tasks[0].path;
    let mut all_owner_events = BTreeSet::new();
    let mut bindings = BTreeMap::new();
    let mut sources = BTreeMap::new();
    for e in entities {
        if bindings
            .insert((&e.instance, &e.entity), &e.task)
            .is_some_and(|old| old != &e.task)
            || sources
                .insert((&e.task, e.os_event.as_str()), ("", e.trigger(), ""))
                .is_some_and(|old| e.os_event.is_empty() && old != ("", e.trigger(), ""))
        {
            return Err(fail(graph, graph.index(&e.mapping)?, "SCHEDULE_NOT_UNIQUE"));
        }
    }
    for a in data_received {
        let key = a.os_event.as_deref().unwrap_or("");
        if !positions.insert((graph.index(&a.task)?, a.position))
            || bindings
                .insert((&a.instance, &a.runnable), &a.task)
                .is_some_and(|old| old != &a.task)
            || sources
                .insert(
                    (&a.task, key),
                    (a.instance.as_str(), a.port.as_str(), a.element.as_str()),
                )
                .is_some_and(|old| {
                    old != (a.instance.as_str(), a.port.as_str(), a.element.as_str())
                })
        {
            return Err(fail(
                graph,
                graph.index(&a.mapping)?,
                "DATA_RECEIVED_MAPPING",
            ));
        }
        if a.task == *owner_path {
            all_owner_events.insert(key);
        }
    }
    let mut dedicated = BTreeSet::new();
    for s in servers {
        if !dedicated.insert(&s.task) || sources.keys().any(|(task, _)| *task == &s.task) {
            return Err(fail(graph, graph.index(&s.event)?, "SERVER_TASK_MAPPING"));
        }
    }
    for (path, action) in timing.alarms.iter().map(|a| (&a.path, &a.action)).chain(
        timing
            .tables
            .iter()
            .flat_map(|t| &t.points)
            .flat_map(|p| p.actions.iter().map(|a| (&p.path, a))),
    ) {
        let (id, event) = match action {
            os_timing::Action::ActivateTask { task } => (*task, ""),
            os_timing::Action::SetEvent { task, event } => (*task, event.as_str()),
            _ => continue,
        };
        let path_task = &os.tasks[usize::from(id)].path;
        if dedicated.contains(path_task)
            || sources.get(&(path_task, event)).is_some_and(|_| {
                !entities
                    .iter()
                    .any(|e| e.task == *path_task && e.os_event == event && e.trigger() == path)
            })
        {
            return Err(fail(graph, graph.index(path)?, "SCHEDULE_NOT_UNIQUE"));
        }
    }
    Ok(all_owner_events)
}
