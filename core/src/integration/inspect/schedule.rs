mod dispatch;
use super::component::milliseconds;
use super::graph::Graph;
use super::os_tasks::{self, OsTaskConfiguration};
use super::os_timing::{self, OsTimingConfiguration};
use super::{DiagnosticCategory, PlanDiagnostic};
pub(in crate::integration) use dispatch::validate_dispatch;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ScheduledEntity {
    #[serde(skip)]
    pub(in crate::integration) instance: String,
    pub mapping: String,
    pub event: String,
    pub entity: String,
    pub symbol: String,
    pub task: String,
    pub alarm: String,
    pub expiry_point: Option<String>,
    pub schedule_table: Option<String>,
    pub expiry_offset: Option<u32>,
    pub table_start: Option<u32>,
    pub os_event: String,
    pub period_ms: u32,
    pub position: u32,
    pub application: bool,
}

impl ScheduledEntity {
    pub fn trigger(&self) -> &str {
        self.expiry_point.as_deref().unwrap_or(&self.alarm)
    }

    /// The host Fee event drives MemAcc and its dedicated Fls device in the same owner task.
    pub(in crate::integration) fn companions(&self) -> &'static [&'static str] {
        if !self.application && self.symbol == "Fee_MainFunction" {
            &["MemAcc_MainFunction", "Fls_MainFunction"]
        } else {
            &[]
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ScheduleContract {
    pub task: String,
    pub task_priority: u8,
    pub os: OsTaskConfiguration,
    pub timing: OsTimingConfiguration,
    pub input_event: String,
    #[serde(skip)]
    pub(in crate::integration) data_received: Vec<DataReceivedActivation>,
    #[serde(skip)]
    pub(in crate::integration) servers: Vec<TaskActivation>,
    pub counter: String,
    pub counter_maximum: u32,
    pub counter_ticks_per_base: u32,
    pub counter_minimum_cycle: u32,
    pub counter_tick_ms: u32,
    pub entities: Vec<ScheduledEntity>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub synchronous_events: Vec<String>,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct DataReceivedActivation {
    pub instance: String,
    pub mapping: String,
    pub event: String,
    pub runnable: String,
    pub symbol: String,
    pub task: String,
    pub os_event: Option<String>,
    pub port: String,
    pub element: String,
    pub position: u32,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct TaskActivation {
    pub instance: String,
    pub event: String,
    pub task: String,
    pub os_event: Option<String>,
    pub position: u32,
}

impl TaskActivation {
    pub(in crate::integration) fn storage_name(&self) -> String {
        format!("rte_server_{}", super::short_name(&self.task))
    }
}

fn target_task(
    instance: &str,
    graph: &Graph,
    mapping: usize,
    os: &OsTaskConfiguration,
) -> Option<TaskActivation> {
    let task_path = value(graph, mapping, "RteMappedToTaskRef", true)?;
    let task = os.tasks.iter().find(|task| task.path == task_path)?;
    let position = value(graph, mapping, "RtePositionInTask", false)
        .and_then(crate::definitions::unsigned_integer)
        .filter(|v| *v <= 65535)?;
    let events = values(graph, mapping, "RteUsedOsEventRef", true);
    let os_event = match events.as_slice() {
        [] if task.events.is_empty() && task.modes == 0 => None,
        [path] if task.events.contains(*path) && task.modes == (1 << os.modes.len()) - 1 => {
            Some((*path).to_owned())
        }
        _ => return None,
    };
    Some(TaskActivation {
        instance: instance.into(),
        event: value(graph, mapping, "RteEventRef", true)?.into(),
        task: task_path.into(),
        os_event,
        position,
    })
}

fn data_received_activation(
    instance: &str,
    graph: &Graph,
    mapping: usize,
    event: usize,
    os: &OsTaskConfiguration,
) -> Result<DataReceivedActivation, Vec<PlanDiagnostic>> {
    let invalid = || super::composition::fail(graph, mapping, "DATA_RECEIVED_MAPPING");
    let TaskActivation {
        task,
        os_event,
        position,
        ..
    } = target_task(instance, graph, mapping, os).ok_or_else(invalid)?;
    if !matches!(
        value(graph, mapping, "RteEventIsMappedToTask", false),
        Some("true" | "1")
    ) || !values(graph, mapping, "RteUsedOsAlarmRef", true).is_empty()
        || !values(graph, mapping, "RteUsedOsSchTblExpiryPointRef", true).is_empty()
    {
        return Err(invalid());
    }
    let runnable = graph
        .target(event, "START-ON-EVENT-REF")
        .ok_or_else(invalid)?;
    let data = super::component::one(
        graph,
        event,
        graph.children(event, "DATA-IREF"),
        "DATA_RECEIVED_MAPPING",
    )?;
    let port = graph
        .target(data, "CONTEXT-R-PORT-REF")
        .ok_or_else(invalid)?;
    let element = graph
        .target(data, "TARGET-DATA-ELEMENT-REF")
        .ok_or_else(invalid)?;
    Ok(DataReceivedActivation {
        instance: instance.into(),
        mapping: graph.elements[mapping].object.clone(),
        event: graph.elements[event].object.clone(),
        runnable: graph.elements[runnable].object.clone(),
        symbol: graph
            .text(runnable, "SYMBOL")
            .ok_or_else(invalid)?
            .to_owned(),
        task,
        os_event,
        port: graph.elements[port].object.clone(),
        element: graph.elements[element].object.clone(),
        position,
    })
}

fn reject(
    graph: &Graph,
    index: usize,
    code: &str,
    message: crate::message::LocalizedText,
) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        message,
        crate::product_message!(
            "backend.integration.schedule.explicit_event_task_alarm_mapping_required"
        ),
    )]
}

pub(in crate::integration) fn definition_is(graph: &Graph, index: usize, kind: &str) -> bool {
    graph
        .text(index, "DEFINITION-REF")
        .is_some_and(|definition| {
            let is_oseknm = definition == "/AUTOSAR_Autra/EcucDefs/OsekNm"
                || definition.starts_with("/AUTOSAR_Autra/EcucDefs/OsekNm/");
            let is_standard = definition.starts_with("/AUTOSAR/EcucDefs/")
                && definition != "/AUTOSAR/EcucDefs/OsekNm"
                && !definition.starts_with("/AUTOSAR/EcucDefs/OsekNm/");
            (is_standard || is_oseknm)
                && definition
                    .strip_suffix(kind)
                    .is_some_and(|prefix| prefix.ends_with('/'))
        })
}

/// Reverse lookup in object order. A repeated reference in one container
/// counts once for membership, but is invalid for a single-valued field.
pub(super) fn referencing<'a>(
    graph: &'a Graph,
    kind: &str,
    reference: &str,
    multiple: bool,
) -> std::collections::HashMap<&'a str, Vec<usize>> {
    let mut result = std::collections::HashMap::new();
    for &index in graph.containers(kind) {
        let paths = values(graph, index, reference, true);
        if multiple || paths.len() == 1 {
            for path in paths {
                let rows = result.entry(path).or_insert_with(Vec::new);
                if rows.last() != Some(&index) {
                    rows.push(index);
                }
            }
        }
    }
    result
}

pub(in crate::integration) fn values<'a>(
    graph: &'a Graph,
    container: usize,
    name: &str,
    reference: bool,
) -> Vec<&'a str> {
    matching_values(graph, container, name, reference).collect()
}

fn matching_values<'a>(
    graph: &'a Graph,
    container: usize,
    name: &str,
    reference: bool,
) -> impl Iterator<Item = &'a str> {
    let tag = if reference {
        "REFERENCE-VALUES"
    } else {
        "PARAMETER-VALUES"
    };
    graph.elements[container]
        .children
        .iter()
        .copied()
        .filter(move |index| graph.elements[*index].tag == tag)
        .flat_map(move |group| graph.elements[group].children.iter().copied())
        .filter(move |index| definition_is(graph, *index, name))
        .filter_map(move |index| graph.text(index, if reference { "VALUE-REF" } else { "VALUE" }))
}

pub(in crate::integration) fn value<'a>(
    graph: &'a Graph,
    container: usize,
    name: &str,
    reference: bool,
) -> Option<&'a str> {
    let mut found = matching_values(graph, container, name, reference);
    let first = found.next()?;
    found.next().is_none().then_some(first)
}

fn enclosing(graph: &Graph, mut index: usize, kind: &str) -> Option<usize> {
    while let Some(parent) = graph.elements[index].parent {
        if definition_is(graph, parent, kind) {
            return Some(parent);
        }
        index = parent;
    }
    None
}

fn counter_profile(graph: &Graph, counter: usize) -> Vec<PlanDiagnostic> {
    reject(
        graph,
        counter,
        "COUNTER_PROFILE",
        crate::product_message!(
            "backend.integration.schedule.system_counter_configuration_required"
        ),
    )
}

fn container(graph: &Graph, kind: &str, context: usize) -> Result<usize, Vec<PlanDiagnostic>> {
    let found: Vec<_> = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, kind))
        .collect();
    if found.len() == 1 {
        return Ok(found[0]);
    }
    // Duplicates are each named; a missing container at the requester.
    let objects = if found.is_empty() {
        vec![context]
    } else {
        found
    };
    Err(objects
        .into_iter()
        .flat_map(|index| {
            reject(
                graph,
                index,
                "SCHEDULE_NOT_UNIQUE",
                crate::product_message!(
                    "backend.integration.schedule.ecuc_scheduling_object_missing_or_duplicate"
                ),
            )
        })
        .collect())
}

fn reference(graph: &Graph, mapping: usize, name: &str) -> Result<usize, Vec<PlanDiagnostic>> {
    value(graph, mapping, name, true)
        .and_then(|path| graph.objects.get(path).copied())
        .ok_or_else(|| {
            reject(
                graph,
                mapping,
                "SCHEDULE_NOT_UNIQUE",
                crate::product_message!(
                    "backend.integration.schedule.scheduling_reference_missing_or_duplicate"
                ),
            )
        })
}

pub(in crate::integration) fn inspect_events(
    graph: &Graph,
    components: &[(&str, &str)],
    periodic_events: &[String],
    server_runnables: &[String],
    gpt: Option<&super::gpt::GptContract>,
) -> Result<ScheduleContract, Vec<PlanDiagnostic>> {
    let behavior = graph.index(components[0].1)?;
    // BSW owns the ECU mailbox independently of application mapping order.
    let task = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .find(|&m| definition_is(graph, m, "RteBswEventToTaskMapping"))
        .map_or_else(
            || container(graph, "OsTask", behavior),
            |m| reference(graph, m, "RteBswMappedToTaskRef"),
        )?;
    let counter = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .find_map(|mapping| {
            let prefix = if definition_is(graph, mapping, "RteEventToTaskMapping") {
                "Rte"
            } else if definition_is(graph, mapping, "RteBswEventToTaskMapping") {
                "RteBsw"
            } else {
                return None;
            };
            let (trigger, field) =
                if let Ok(alarm) = reference(graph, mapping, &format!("{prefix}UsedOsAlarmRef")) {
                    (alarm, "OsAlarmCounterRef")
                } else {
                    let point = reference(
                        graph,
                        mapping,
                        &format!("{prefix}UsedOsSchTblExpiryPointRef"),
                    )
                    .ok()?;
                    (
                        enclosing(graph, point, "OsScheduleTable")?,
                        "OsScheduleTableCounterRef",
                    )
                };
            reference(graph, trigger, field)
                .ok()
                .filter(|index| definition_is(graph, *index, "OsCounter"))
        })
        .map_or_else(|| container(graph, "OsCounter", behavior), Ok)?;
    let os = os_tasks::inspect(graph, task)?;
    let priority = os.tasks[0].priority;
    let task_profile = || {
        reject(
            graph,
            task,
            "TASK_PROFILE",
            crate::product_message!(
                "backend.integration.schedule.ecu_owner_task_configuration_required"
            ),
        )
    };
    let maximum = value(graph, counter, "OsCounterMaxAllowedValue", false)
        .and_then(crate::definitions::unsigned_integer)
        .ok_or_else(|| counter_profile(graph, counter))?;
    let counter_tick_ms = 1;
    let task_events: BTreeSet<_> = os.tasks[0].events.iter().map(String::as_str).collect();
    let default_mode = os.modes[0].path.as_str();
    let mut entities = Vec::new();
    let mut event_modes = BTreeMap::new();
    let mut event_set = BTreeSet::new();
    let mut positions = BTreeSet::new();
    let mut servers = Vec::new();
    let mut synchronous = Vec::new();
    let mut data_received = Vec::new();
    for mapping in graph.of_kind("ECUC-CONTAINER-VALUE") {
        let application = definition_is(graph, mapping, "RteEventToTaskMapping");
        if !application && !definition_is(graph, mapping, "RteBswEventToTaskMapping") {
            continue;
        }
        let prefix = if application { "Rte" } else { "RteBsw" };
        let event = reference(graph, mapping, &format!("{prefix}EventRef"))?;
        let instance_kind = if application {
            "RteSwComponentInstance"
        } else {
            "RteBswModuleInstance"
        };
        let instance = enclosing(graph, mapping, instance_kind).ok_or_else(|| {
            reject(
                graph,
                mapping,
                "INSTANCE_MAPPING",
                crate::product_message!(
                    "backend.integration.schedule.event_mapping_owner_instance_missing"
                ),
            )
        })?;
        let owner = value(graph, instance, "RteSoftwareComponentInstanceRef", true)
            .filter(|_| application)
            .unwrap_or_default();
        if application {
            if !components
                .iter()
                .any(|(component_instance, component_behavior)| {
                    owner == *component_instance
                        && graph
                            .objects
                            .get(*component_behavior)
                            .is_some_and(|behavior| graph.within(event, *behavior))
                })
            {
                return Err(reject(
                    graph,
                    mapping,
                    "INSTANCE_MAPPING",
                    crate::product_message!(
                        "backend.integration.schedule.application_event_mapping_component_mismatch"
                    ),
                ));
            }
        } else {
            let implementation = reference(graph, instance, "RteBswImplementationRef")?;
            let implementation_behavior =
                graph
                    .target(implementation, "BEHAVIOR-REF")
                    .ok_or_else(|| {
                        reject(
                            graph,
                            instance,
                            "BSW_ENTRY_MISSING",
                            crate::product_message!(
                                "backend.integration.schedule.bsw_implementation_behavior_missing"
                            ),
                        )
                    })?;
            if !graph.within(event, implementation_behavior)
                || graph.text(implementation, "PROGRAMMING-LANGUAGE") != Some("C")
            {
                return Err(reject(
                    graph,
                    mapping,
                    "INSTANCE_MAPPING",
                    crate::product_message!(
                        "backend.integration.schedule.bsw_event_implementation_behavior_mismatch"
                    ),
                ));
            }
        }
        if !event_set.insert((owner, event)) {
            return Err(reject(
                graph,
                mapping,
                "SCHEDULE_NOT_UNIQUE",
                crate::product_message!("backend.integration.schedule.event_mapped_multiple_times"),
            ));
        }
        if application && graph.elements[event].tag == "DATA-RECEIVED-EVENT" {
            data_received.push(data_received_activation(owner, graph, mapping, event, &os)?);
            continue;
        }
        if graph.elements[event].tag == "OPERATION-INVOKED-EVENT" {
            if application
                && matches!(
                    value(graph, mapping, "RteEventIsMappedToTask", false),
                    Some("true" | "1")
                )
                && !values(graph, mapping, "RteMappedToTaskRef", true).is_empty()
            {
                let invalid = || super::composition::fail(graph, mapping, "SERVER_TASK_MAPPING");
                let target = target_task(owner, graph, mapping, &os).ok_or_else(invalid)?;
                if target.task == os.tasks[0].path
                    || !values(graph, mapping, "RteUsedOsAlarmRef", true).is_empty()
                    || !values(graph, mapping, "RteUsedOsSchTblExpiryPointRef", true).is_empty()
                {
                    return Err(invalid());
                }
                servers.push(target);
                continue;
            }
            if !application
                || !graph
                    .target(event, "START-ON-EVENT-REF")
                    .is_some_and(|runnable| {
                        server_runnables.contains(&graph.elements[runnable].object)
                    })
                || !matches!(
                    value(graph, mapping, "RteEventIsMappedToTask", false),
                    Some("false" | "0")
                )
                || !values(graph, mapping, "RteMappedToTaskRef", true).is_empty()
                || !values(graph, mapping, "RteUsedOsAlarmRef", true).is_empty()
                || !values(graph, mapping, "RteUsedOsSchTblExpiryPointRef", true).is_empty()
                || !values(graph, mapping, "RteUsedOsEventRef", true).is_empty()
                || !values(graph, mapping, "RtePositionInTask", false).is_empty()
            {
                return Err(reject(
                    graph,
                    mapping,
                    "SERVICE_ASYNC_MAPPING",
                    crate::product_message!(
                        "backend.integration.schedule.synchronous_operation_separate_activation_forbidden"
                    ),
                ));
            }
            synchronous.push(graph.elements[event].object.clone());
            continue;
        }
        if !matches!(
            value(
                graph,
                mapping,
                &format!("{prefix}EventIsMappedToTask"),
                false
            ),
            Some("true" | "1")
        ) {
            return Err(reject(
                graph,
                mapping,
                "INSTANCE_MAPPING",
                crate::product_message!(
                    "backend.integration.schedule.scheduling_mapping_inconsistent"
                ),
            ));
        }
        let period = graph
            .text(event, "PERIOD")
            .and_then(milliseconds)
            .ok_or_else(|| {
                reject(
                    graph,
                    event,
                    "PERIOD_UNSUPPORTED",
                    crate::product_message!("backend.integration.schedule.mapped_period_must_be_positive_whole_millisecond"),
                )
            })?;
        if period > maximum {
            return Err(reject(
                graph,
                event,
                "PERIOD_ALARM_CONFLICT",
                crate::product_message!(
                    "backend.integration.schedule.event_period_alarm_and_set_event_mismatch"
                ),
            ));
        }
        let mapped_task = reference(graph, mapping, &format!("{prefix}MappedToTaskRef"))?;
        let alarm_refs = values(graph, mapping, &format!("{prefix}UsedOsAlarmRef"), true);
        let expiry_refs = values(
            graph,
            mapping,
            &format!("{prefix}UsedOsSchTblExpiryPointRef"),
            true,
        );
        if alarm_refs.len() + expiry_refs.len() != 1 {
            return Err(reject(
                graph,
                mapping,
                "SCHEDULE_NOT_UNIQUE",
                crate::product_message!(
                    "backend.integration.schedule.single_alarm_or_expiry_point_timing_source_required"
                ),
            ));
        }
        let using_table = !expiry_refs.is_empty();
        let alarm = reference(
            graph,
            mapping,
            &format!(
                "{prefix}UsedOs{}Ref",
                if using_table {
                    "SchTblExpiryPoint"
                } else {
                    "Alarm"
                }
            ),
        )?;
        let table = if using_table {
            enclosing(graph, alarm, "OsScheduleTable")
        } else {
            None
        };
        let target = os
            .tasks
            .iter()
            .find(|t| t.path == graph.elements[mapped_task].object)
            .ok_or_else(task_profile)?;
        let basic = target.events.is_empty();
        let os_event = if basic {
            if target.modes != 0 || !values(graph, mapping, "RteUsedOsEventRef", true).is_empty() {
                return Err(task_profile());
            }
            None
        } else {
            let index = reference(graph, mapping, &format!("{prefix}UsedOsEventRef"))?;
            if !target.events.contains(&graph.elements[index].object)
                || target.modes != (1 << os.modes.len()) - 1
            {
                return Err(task_profile());
            }
            Some(index)
        };
        let position = value(graph, mapping, &format!("{prefix}PositionInTask"), false)
            .and_then(crate::definitions::unsigned_integer)
            .filter(|value| *value <= 65535)
            .ok_or_else(|| {
                reject(
                    graph,
                    mapping,
                    "SCHEDULE_NOT_UNIQUE",
                    crate::product_message!("backend.integration.schedule.periodic_mapping_positive_task_position_required"),
                )
            })?;
        if (!application && mapped_task != task)
            || (!using_table && !definition_is(graph, alarm, "OsAlarm"))
            || (using_table
                && (!definition_is(graph, alarm, "OsScheduleTableExpiryPoint") || table.is_none()))
            || !positions.insert((mapped_task, position))
            || reference(
                graph,
                table.unwrap_or(alarm),
                if using_table {
                    "OsScheduleTableCounterRef"
                } else {
                    "OsAlarmCounterRef"
                },
            )? != counter
        {
            return Err(reject(
                graph,
                mapping,
                "SCHEDULE_NOT_UNIQUE",
                crate::product_message!(
                    "backend.integration.schedule.scheduling_mapping_inconsistent"
                ),
            ));
        }
        let autostarts: Vec<_> = graph
            .descendants(table.unwrap_or(alarm), "ECUC-CONTAINER-VALUE")
            .into_iter()
            .filter(|index| {
                definition_is(
                    graph,
                    *index,
                    if using_table {
                        "OsScheduleTableAutostart"
                    } else {
                        "OsAlarmAutostart"
                    },
                )
            })
            .collect();
        let actions: Vec<_> = graph
            .descendants(alarm, "ECUC-CONTAINER-VALUE")
            .into_iter()
            .filter(|index| {
                definition_is(
                    graph,
                    *index,
                    match (using_table, basic) {
                        (true, true) => "OsScheduleTableTaskActivation",
                        (true, false) => "OsScheduleTableEventSetting",
                        (false, true) => "OsAlarmActivateTask",
                        (false, false) => "OsAlarmSetEvent",
                    },
                )
            })
            .collect();
        if autostarts.len() != 1 || actions.is_empty() {
            return Err(reject(
                graph,
                alarm,
                "PERIOD_ALARM_CONFLICT",
                crate::product_message!(
                    "backend.integration.schedule.periodic_alarm_autostart_and_set_event_required"
                ),
            ));
        }
        let autostart = autostarts[0];
        let alarm_modes: BTreeSet<_> = values(
            graph,
            autostart,
            if using_table {
                "OsScheduleTableAppModeRef"
            } else {
                "OsAlarmAppModeRef"
            },
            true,
        )
        .into_iter()
        .collect();
        if !alarm_modes.contains(default_mode) {
            return Err(reject(
                graph,
                autostart,
                "PERIOD_ALARM_CONFLICT",
                crate::product_message!(
                    "backend.integration.schedule.periodic_alarm_owner_task_autostart_mode_mismatch"
                ),
            ));
        }
        let modes = event_modes
            .entry((mapped_task, os_event))
            .or_insert_with(|| alarm_modes.clone());
        if *modes != alarm_modes {
            return Err(reject(
                graph,
                mapping,
                "SCHEDULE_NOT_UNIQUE",
                crate::product_message!("backend.integration.schedule.shared_event_mode_mismatch"),
            ));
        }
        let expiry_offset = using_table
            .then(|| {
                value(graph, alarm, "OsScheduleTblExpPointOffset", false)
                    .and_then(crate::definitions::unsigned_integer)
            })
            .flatten();
        let table_start = using_table
            .then(|| {
                value(graph, autostart, "OsScheduleTableStartValue", false)
                    .and_then(crate::definitions::unsigned_integer)
            })
            .flatten();
        // A table-driven mapping without its table was rejected above.
        if let Some(table) = table {
            let sync: Vec<_> = graph
                .descendants(table, "ECUC-CONTAINER-VALUE")
                .into_iter()
                .filter(|index| definition_is(graph, *index, "OsScheduleTableSync"))
                .collect();
            if sync.len() > 1
                || !matches!(
                    value(graph, table, "OsScheduleTableRepeating", false),
                    Some("true" | "1")
                )
            {
                return Err(reject(
                    graph,
                    table,
                    "PERIOD_SCHEDULE_TABLE_CONFLICT",
                    crate::product_message!(
                        "backend.integration.schedule.periodic_rte_group_expiry_point_configuration_required"
                    ),
                ));
            }
            if value(graph, table, "OsScheduleTableDuration", false)
                .and_then(crate::definitions::unsigned_integer)
                != Some(period)
                || expiry_offset.is_none_or(|offset| offset >= period)
                || table_start.is_none_or(|start| {
                    start == 0
                        || start.checked_add(expiry_offset.unwrap_or(u32::MAX)) != Some(period)
                })
                || !actions.iter().any(|action| {
                    if let Some(event) = os_event {
                        reference(graph, *action, "OsScheduleTableSetEventTaskRef").ok()
                            == Some(mapped_task)
                            && reference(graph, *action, "OsScheduleTableSetEventRef").ok()
                                == Some(event)
                    } else {
                        reference(graph, *action, "OsScheduleTableActivateTaskRef").ok()
                            == Some(mapped_task)
                    }
                })
            {
                return Err(reject(
                    graph,
                    mapping,
                    "PERIOD_SCHEDULE_TABLE_CONFLICT",
                    crate::product_message!(
                        "backend.integration.schedule.periodic_rte_group_expiry_point_configuration_required"
                    ),
                ));
            }
        } else if value(graph, autostart, "OsAlarmAlarmTime", false)
            .and_then(crate::definitions::unsigned_integer)
            != Some(period)
            || value(graph, autostart, "OsAlarmCycleTime", false)
                .and_then(crate::definitions::unsigned_integer)
                != Some(period)
            || if let Some(event) = os_event {
                reference(graph, actions[0], "OsAlarmSetEventTaskRef")? != mapped_task
                    || reference(graph, actions[0], "OsAlarmSetEventRef")? != event
            } else {
                reference(graph, actions[0], "OsAlarmActivateTaskRef")? != mapped_task
            }
        {
            return Err(reject(
                graph,
                event,
                "PERIOD_ALARM_CONFLICT",
                crate::product_message!(
                    "backend.integration.schedule.event_period_alarm_and_set_event_mismatch"
                ),
            ));
        }
        let entity = graph
            .target(
                event,
                if application {
                    "START-ON-EVENT-REF"
                } else {
                    "STARTS-ON-EVENT-REF"
                },
            )
            .ok_or_else(|| {
                reject(
                    graph,
                    event,
                    "SCHEDULE_NOT_UNIQUE",
                    crate::product_message!(
                        "backend.integration.schedule.scheduled_event_unique_entity_missing"
                    ),
                )
            })?;
        let symbol = if application {
            if !periodic_events.contains(&graph.elements[event].object)
                || !components.iter().any(|(_, owner)| {
                    graph
                        .objects
                        .get(*owner)
                        .is_some_and(|behavior| graph.within(entity, *behavior))
                })
            {
                return Err(reject(
                    graph,
                    event,
                    "SCHEDULE_NOT_UNIQUE",
                    crate::product_message!(
                        "backend.integration.schedule.application_timing_mapping_behavior_mismatch"
                    ),
                ));
            }
            graph.text(entity, "SYMBOL").unwrap_or("").to_owned()
        } else {
            let entry = graph
                .target(entity, "IMPLEMENTED-ENTRY-REF")
                .ok_or_else(|| {
                    reject(
                        graph,
                        entity,
                        "BSW_ENTRY_MISSING",
                        crate::product_message!("backend.integration.schedule.schedulable_bsw_entity_implementation_entry_missing"),
                    )
                })?;
            graph.text(entry, "SHORT-NAME").unwrap_or("").to_owned()
        };
        let (general, time) = if symbol == "FiM_MainFunction" {
            ("FiMGeneral", "FiMMainFunctionPeriod")
        } else {
            ("DemGeneral", "DemTaskTime")
        };
        if matches!(symbol.as_str(), "Dem_MainFunction" | "FiM_MainFunction")
            && graph
                .of_kind("ECUC-CONTAINER-VALUE")
                .into_iter()
                .find(|index| definition_is(graph, *index, general))
                .and_then(|index| value(graph, index, time, false))
                .and_then(milliseconds)
                != Some(period)
        {
            return Err(reject(
                graph,
                event,
                "PERIOD_ALARM_CONFLICT",
                crate::product_message!(
                    "backend.integration.configuration.bsw_main_function_period_mismatch"
                ),
            ));
        }
        if !application
            && matches!(symbol.as_str(), "Dcm_MainFunction" | "CanTp_MainFunction")
            && period != counter_tick_ms
        {
            return Err(reject(
                graph,
                event,
                "PERIOD_ALARM_CONFLICT",
                crate::product_message!(
                    "backend.integration.configuration.bsw_main_function_period_mismatch"
                ),
            ));
        }
        entities.push(ScheduledEntity {
            instance: owner.into(),
            mapping: graph.elements[mapping].object.clone(),
            event: graph.elements[event].object.clone(),
            entity: graph.elements[entity].object.clone(),
            symbol,
            task: target.path.clone(),
            alarm: if using_table {
                String::new()
            } else {
                graph.elements[alarm].object.clone()
            },
            expiry_point: using_table.then(|| graph.elements[alarm].object.clone()),
            schedule_table: table.map(|index| graph.elements[index].object.clone()),
            expiry_offset,
            table_start,
            os_event: os_event
                .map(|e| graph.elements[e].object.clone())
                .unwrap_or_default(),
            period_ms: period,
            position,
            application,
        });
    }
    let server_events: BTreeSet<_> = graph
        .of_kind("OPERATION-INVOKED-EVENT")
        .into_iter()
        .filter(|event| {
            graph
                .target(*event, "START-ON-EVENT-REF")
                .is_some_and(|runnable| server_runnables.contains(&graph.elements[runnable].object))
        })
        .map(|event| graph.elements[event].object.clone())
        .collect();
    for path in periodic_events {
        let event = graph.index(path)?;
        if components.iter().any(|(instance, behavior)| {
            graph.within(event, graph.objects[*behavior])
                && !event_set.contains(&(*instance, event))
        }) {
            let runnable = graph.target(event, "START-ON-EVENT-REF").unwrap_or(event);
            return Err(super::composition::fail(
                graph,
                runnable,
                "SCHEDULE_NOT_UNIQUE",
            ));
        }
    }
    if server_events.iter().any(|path| {
        let event = graph.objects[path];
        components.iter().any(|(instance, behavior)| {
            graph.within(event, graph.objects[*behavior])
                && !event_set.contains(&(*instance, event))
        })
    }) || synchronous
        .iter()
        .chain(servers.iter().map(|s| &s.event))
        .cloned()
        .collect::<BTreeSet<_>>()
        != server_events
    {
        return Err(reject(
            graph,
            behavior,
            "SCHEDULE_NOT_UNIQUE",
            crate::product_message!(
                "backend.integration.schedule.application_periodic_and_synchronous_mappings_required"
            ),
        ));
    }
    for event in graph.of_kind("BSW-TIMING-EVENT") {
        if !event_set.contains(&("", event)) {
            return Err(reject(
                graph,
                event,
                "SCHEDULE_NOT_UNIQUE",
                crate::product_message!(
                    "backend.integration.schedule.bsw_timing_event_ecu_task_mapping_missing"
                ),
            ));
        }
    }
    // Each admitted alarm/table first fires at period_ms and repeats at that
    // period. A task event cannot distinguish different cadences or triggers.
    let mut event_periods = BTreeMap::new();
    for entity in &entities {
        if event_periods
            .insert((&entity.task, &entity.os_event), entity.period_ms)
            .is_some_and(|period| period != entity.period_ms)
        {
            return Err(reject(
                graph,
                graph.objects[&entity.mapping],
                "SCHEDULE_NOT_UNIQUE",
                crate::product_message!(
                    "backend.integration.schedule.shared_event_period_mismatch"
                ),
            ));
        }
    }
    entities.sort_by_key(|entity| entity.position);
    let mapped_events: BTreeSet<_> = entities
        .iter()
        .filter(|e| e.task == os.tasks[0].path)
        .map(|entity| entity.os_event.as_str())
        .collect();
    let owner_path = &graph.elements[task].object;
    let timing = os_timing::inspect(graph, counter, &os, &entities, gpt)?;
    let mut all_owner_events = mapped_events.clone();
    all_owner_events.extend(dispatch::validate_sources(
        graph,
        &os,
        &timing,
        &entities,
        &data_received,
        &servers,
        positions,
    )?);
    let mut input_events = task_events.difference(&all_owner_events).copied();
    let input_event = input_events.next().ok_or_else(task_profile)?;
    if !(3..=32).contains(&task_events.len())
        || mapped_events.len() < 2
        || input_events.next().is_some()
        || !graph
            .objects
            .get(input_event)
            .is_some_and(|index| definition_is(graph, *index, "OsEvent"))
    {
        return Err(task_profile());
    }
    let configured_symbol = |kind: &str, prefix: &str| {
        graph
            .of_kind("ECUC-CONTAINER-VALUE")
            .into_iter()
            .find(|index| definition_is(graph, *index, kind))
            .map(|index| format!("{prefix}_{}", graph.text(index, "SHORT-NAME").unwrap_or("")))
            .or_else(|| {
                entities
                    .iter()
                    .find(|entity| entity.symbol.starts_with(&format!("{prefix}_")))
                    .map(|entity| entity.symbol.clone())
            })
            .unwrap_or_default()
    };
    let comm_main: BTreeSet<_> = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "ComMChannel"))
        .filter_map(|index| graph.text(index, "SHORT-NAME"))
        .map(|name| format!("ComM_MainFunction_{name}"))
        .collect();
    let modules: BTreeSet<_> = graph
        .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
        .into_iter()
        .filter_map(|index| graph.text(index, "DEFINITION-REF"))
        .filter_map(|path| {
            path.strip_prefix("/AUTOSAR/EcucDefs/")
                .filter(|name| *name != "OsekNm")
                .or_else(|| (path == "/AUTOSAR_Autra/EcucDefs/OsekNm").then_some("OsekNm"))
        })
        .collect();
    let mut groups = vec![comm_main];
    for (module, symbol) in [
        ("Can", "Can_MainFunction_Wakeup"),
        ("CanSM", "CanSM_MainFunction"),
        ("CanNm", "CanNm_MainFunction"),
        ("OsekNm", "OsekNm_MainFunction"),
        ("Nm", "Nm_MainFunction"),
        ("BswM", "BswM_MainFunction"),
        ("CanTp", "CanTp_MainFunction"),
        ("Com", "Com_MainFunctionRx"),
        ("", ""),
        ("Com", "Com_MainFunctionTx"),
        ("Dcm", "Dcm_MainFunction"),
        ("Dem", "Dem_MainFunction"),
        ("FiM", "FiM_MainFunction"),
        ("NvM", "NvM_MainFunction"),
        ("Fee", "Fee_MainFunction"),
        ("Can", "Can_MainFunction_Read"),
        ("Can", "Can_MainFunction_Write"),
        ("Can", "Can_MainFunction_Mode"),
        ("Can", "Can_MainFunction_BusOff"),
    ] {
        if module.is_empty() {
            groups.push(
                entities
                    .iter()
                    .filter(|entity| entity.application && entity.task == *owner_path)
                    .map(|entity| entity.mapping.clone())
                    .collect(),
            );
        } else if (module == "Dem" && super::dem::configured(graph))
            || (modules.contains(module)
                && module != "Dem"
                && (!matches!(module, "CanSM" | "CanNm" | "OsekNm" | "Nm" | "BswM")
                // These modules can have authoring configuration without a runtime integration.
                || graph.objects.contains_key(&format!("/AUTOSAR_{module}/BswModuleEntrys/{symbol}"))))
        {
            let symbol = match symbol {
                "Com_MainFunctionRx" => configured_symbol("ComMainFunctionRx", symbol),
                "Com_MainFunctionTx" => configured_symbol("ComMainFunctionTx", symbol),
                _ => symbol.to_owned(),
            };
            groups.push(BTreeSet::from([symbol]));
        }
    }
    let mut scheduled = entities.iter().filter(|e| e.task == *owner_path);
    let in_group_order = groups.into_iter().all(|mut group| {
        (0..group.len()).all(|_| {
            scheduled.next().is_some_and(|entity| {
                group.remove(if entity.application {
                    &entity.mapping
                } else {
                    &entity.symbol
                })
            })
        })
    });
    if !in_group_order || scheduled.next().is_some() {
        return Err(reject(
            graph,
            behavior,
            "SCHEDULE_ORDER",
            crate::product_message!(
                "backend.integration.schedule.declared_task_positions_order_mismatch"
            ),
        ));
    }
    let system = &timing.counters[0];
    Ok(ScheduleContract {
        task: graph.elements[task].object.clone(),
        task_priority: priority,
        input_event: input_event.into(),
        data_received,
        servers,
        os,
        counter: graph.elements[counter].object.clone(),
        counter_maximum: system.maximum,
        counter_ticks_per_base: system.ticks_per_base,
        counter_minimum_cycle: system.minimum_cycle,
        timing,
        counter_tick_ms,
        entities,
        synchronous_events: synchronous,
    })
}
