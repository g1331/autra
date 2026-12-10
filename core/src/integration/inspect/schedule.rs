use super::component::milliseconds;
use super::graph::Graph;
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ScheduledEntity {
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

    /// The host Fee event drives its dedicated Fls device in the same owner task.
    pub(in crate::integration) fn companion(&self) -> Option<&'static str> {
        (!self.application && self.symbol == "Fee_MainFunction").then_some("Fls_MainFunction")
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ScheduleContract {
    pub task: String,
    pub task_priority: u8,
    pub input_event: String,
    pub counter: String,
    pub counter_maximum: u32,
    pub counter_ticks_per_base: u32,
    pub counter_minimum_cycle: u32,
    pub counter_tick_ms: u32,
    pub entities: Vec<ScheduledEntity>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub synchronous_events: Vec<String>,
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
        .is_some_and(|definition| definition.ends_with(&format!("/{kind}")))
}

pub(in crate::integration) fn values<'a>(
    graph: &'a Graph,
    container: usize,
    name: &str,
    reference: bool,
) -> Vec<&'a str> {
    graph
        .children(
            container,
            if reference {
                "REFERENCE-VALUES"
            } else {
                "PARAMETER-VALUES"
            },
        )
        .into_iter()
        .flat_map(|group| graph.elements[group].children.iter().copied())
        .filter(|index| definition_is(graph, *index, name))
        .filter_map(|index| graph.text(index, if reference { "VALUE-REF" } else { "VALUE" }))
        .collect()
}

pub(in crate::integration) fn value<'a>(
    graph: &'a Graph,
    container: usize,
    name: &str,
    reference: bool,
) -> Option<&'a str> {
    let found = values(graph, container, name, reference);
    if found.len() == 1 {
        Some(found[0])
    } else {
        None
    }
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
) -> Result<ScheduleContract, Vec<PlanDiagnostic>> {
    let behavior = graph.index(components[0].1)?;
    let task = container(graph, "OsTask", behavior)?;
    let counter = container(graph, "OsCounter", behavior)?;
    let priority = value(graph, task, "OsTaskPriority", false)
        .and_then(|value| value.parse::<u8>().ok())
        .filter(|value| (1..=30).contains(value));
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
    let Some(priority) = priority else {
        return Err(task_profile());
    };
    if value(graph, task, "OsTaskActivation", false) != Some("1")
        || value(graph, task, "OsTaskSchedule", false) != Some("FULL")
        || graph
            .descendants(task, "ECUC-CONTAINER-VALUE")
            .into_iter()
            .filter(|index| definition_is(graph, *index, "OsTaskAutostart"))
            .count()
            != 1
    {
        return Err(task_profile());
    }
    let maximum = value(graph, counter, "OsCounterMaxAllowedValue", false)
        .and_then(crate::definitions::unsigned_integer)
        .filter(|value| *value <= 65535);
    let counter_tick_ms = value(graph, counter, "OsSecondsPerTick", false).and_then(milliseconds);
    let counter_ticks_per_base = value(graph, counter, "OsCounterTicksPerBase", false)
        .and_then(crate::definitions::unsigned_integer);
    let counter_minimum_cycle = value(graph, counter, "OsCounterMinCycle", false)
        .and_then(crate::definitions::unsigned_integer);
    let (
        Some(maximum),
        Some(counter_ticks_per_base @ 1),
        Some(counter_minimum_cycle @ 1),
        Some(counter_tick_ms @ 1),
    ) = (
        maximum,
        counter_ticks_per_base,
        counter_minimum_cycle,
        counter_tick_ms,
    )
    else {
        return Err(counter_profile(graph, counter));
    };
    if value(graph, counter, "OsCounterType", false) != Some("SOFTWARE")
        || value(graph, counter, "OsCounterTicksPerBase", false) != Some("1")
        || value(graph, counter, "OsCounterMinCycle", false) != Some("1")
    {
        return Err(counter_profile(graph, counter));
    }
    let event_refs = values(graph, task, "OsTaskEventRef", true);
    let task_events: BTreeSet<_> = event_refs.iter().copied().collect();
    let task_autostart = graph
        .descendants(task, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .find(|index| definition_is(graph, *index, "OsTaskAutostart"))
        .ok_or_else(task_profile)?;
    let modes: BTreeSet<_> = values(graph, task_autostart, "OsTaskAppModeRef", true)
        .into_iter()
        .collect();
    if modes.len() != 1
        || !modes.iter().all(|path| {
            graph
                .objects
                .get(*path)
                .is_some_and(|index| definition_is(graph, *index, "OsAppMode"))
        })
    {
        return Err(reject(
            graph,
            task_autostart,
            "TASK_PROFILE",
            crate::product_message!(
                "backend.integration.schedule.owner_task_autostart_application_mode_required"
            ),
        ));
    }
    // ECUC_Os_00022: an OsAppMode called OSDEFAULTAPPMODE must always be there; it is
    // the single generated mode, StartOS(OSDEFAULTAPPMODE).
    if let Some(index) = modes
        .iter()
        .filter_map(|path| graph.objects.get(*path).copied())
        .find(|index| graph.text(*index, "SHORT-NAME") != Some("OSDEFAULTAPPMODE"))
    {
        return Err(reject(
            graph,
            index,
            "OS_DEFAULT_APP_MODE_REQUIRED",
            crate::product_message!("backend.integration.schedule.default_app_mode_required"),
        ));
    }
    if task_events.len() != event_refs.len() {
        return Err(reject(
            graph,
            task,
            "TASK_PROFILE",
            crate::product_message!(
                "backend.integration.schedule.owner_task_event_references_must_be_distinct"
            ),
        ));
    }
    let mut entities = Vec::new();
    let mut event_set = BTreeSet::new();
    let mut positions = BTreeSet::new();
    let mut synchronous = Vec::new();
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
        if application {
            let owner = value(graph, instance, "RteSoftwareComponentInstanceRef", true);
            if !components
                .iter()
                .any(|(component_instance, component_behavior)| {
                    owner == Some(*component_instance)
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
        if !event_set.insert(event) {
            return Err(reject(
                graph,
                mapping,
                "SCHEDULE_NOT_UNIQUE",
                crate::product_message!("backend.integration.schedule.event_mapped_multiple_times"),
            ));
        }
        if graph.elements[event].tag == "OPERATION-INVOKED-EVENT" {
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
        let os_event = reference(graph, mapping, &format!("{prefix}UsedOsEventRef"))?;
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
        if mapped_task != task
            || (!using_table && !definition_is(graph, alarm, "OsAlarm"))
            || (using_table
                && (!definition_is(graph, alarm, "OsScheduleTableExpiryPoint") || table.is_none()))
            || !definition_is(graph, os_event, "OsEvent")
            || !positions.insert(position)
            || !task_events.contains(graph.elements[os_event].object.as_str())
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
                    if using_table {
                        "OsScheduleTableEventSetting"
                    } else {
                        "OsAlarmSetEvent"
                    },
                )
            })
            .collect();
        if autostarts.len() != 1 || actions.len() != 1 {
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
        if alarm_modes != modes {
            return Err(reject(
                graph,
                autostart,
                "PERIOD_ALARM_CONFLICT",
                crate::product_message!(
                    "backend.integration.schedule.periodic_alarm_owner_task_autostart_mode_mismatch"
                ),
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
            let points: Vec<_> = graph
                .descendants(table, "ECUC-CONTAINER-VALUE")
                .into_iter()
                .filter(|index| definition_is(graph, *index, "OsScheduleTableExpiryPoint"))
                .collect();
            // The table itself: one unsynchronized repeating expiry point.
            if sync.len() != 1
                || points != vec![alarm]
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
                || reference(graph, actions[0], "OsScheduleTableSetEventTaskRef")? != task
                || reference(graph, actions[0], "OsScheduleTableSetEventRef")? != os_event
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
            || reference(graph, actions[0], "OsAlarmSetEventTaskRef")? != task
            || reference(graph, actions[0], "OsAlarmSetEventRef")? != os_event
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
        if symbol == "Dem_MainFunction"
            && graph
                .of_kind("ECUC-CONTAINER-VALUE")
                .into_iter()
                .find(|index| definition_is(graph, *index, "DemGeneral"))
                .and_then(|index| value(graph, index, "DemTaskTime", false))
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
            mapping: graph.elements[mapping].object.clone(),
            event: graph.elements[event].object.clone(),
            entity: graph.elements[entity].object.clone(),
            symbol,
            task: graph.elements[task].object.clone(),
            alarm: if using_table {
                String::new()
            } else {
                graph.elements[alarm].object.clone()
            },
            expiry_point: using_table.then(|| graph.elements[alarm].object.clone()),
            schedule_table: table.map(|index| graph.elements[index].object.clone()),
            expiry_offset,
            table_start,
            os_event: graph.elements[os_event].object.clone(),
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
    if synchronous.iter().cloned().collect::<BTreeSet<_>>() != server_events
        || entities.iter().filter(|entity| entity.application).count() != periodic_events.len()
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
        if !event_set.contains(&event) {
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
    let mapped_tables: BTreeSet<_> = entities
        .iter()
        .filter_map(|entity| entity.schedule_table.as_deref())
        .collect();
    if let Some(unbound) = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .find(|index| {
            definition_is(graph, *index, "OsScheduleTable")
                && !mapped_tables.contains(graph.elements[*index].object.as_str())
        })
    {
        return Err(reject(
            graph,
            unbound,
            "SCHEDULE_TABLE_UNBOUND",
            crate::product_message!(
                "backend.integration.schedule.reference_ecu_tables_require_periodic_rte_groups"
            ),
        ));
    }
    // The generated OS contains only these objects; anything else would be dropped silently.
    let mapped_alarms: BTreeSet<_> = entities
        .iter()
        .filter(|entity| entity.schedule_table.is_none())
        .map(|entity| entity.alarm.as_str())
        .collect();
    let mapped_events: BTreeSet<_> = entities
        .iter()
        .map(|entity| entity.os_event.as_str())
        .collect();
    let mut input_events = task_events.difference(&mapped_events).copied();
    let input_event = input_events.next().ok_or_else(task_profile)?;
    if mapped_alarms.len() > 16
        || mapped_tables.len() > 8
        || !(3..=32).contains(&task_events.len())
        || mapped_events.len() < 2
        || input_events.next().is_some()
        || !graph
            .objects
            .get(input_event)
            .is_some_and(|index| definition_is(graph, *index, "OsEvent"))
    {
        return Err(task_profile());
    }
    for (kind, used) in [
        ("OsAlarm", &mapped_alarms),
        ("OsEvent", &task_events),
        ("OsAppMode", &modes),
    ] {
        if let Some(unused) = graph
            .of_kind("ECUC-CONTAINER-VALUE")
            .into_iter()
            .find(|index| {
                definition_is(graph, *index, kind)
                    && !used.contains(graph.elements[*index].object.as_str())
            })
        {
            return Err(reject(
                graph,
                unused,
                "OS_OBJECT_UNUSED",
                crate::product_message!(
                    "backend.integration.schedule.unused_os_object_unsupported"
                ),
            ));
        }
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
        .filter_map(|path| path.rsplit('/').next())
        .collect();
    let mut groups = vec![comm_main];
    for (module, symbol) in [
        ("Can", "Can_MainFunction_Wakeup"),
        ("CanSM", "CanSM_MainFunction"),
        ("CanNm", "CanNm_MainFunction"),
        ("BswM", "BswM_MainFunction"),
        ("CanTp", "CanTp_MainFunction"),
        ("Com", "Com_MainFunctionRx"),
        ("", ""),
        ("Com", "Com_MainFunctionTx"),
        ("Dcm", "Dcm_MainFunction"),
        ("Dem", "Dem_MainFunction"),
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
                    .filter(|entity| entity.application)
                    .map(|entity| entity.symbol.clone())
                    .collect(),
            );
        } else if (module == "Dem" && super::dem::configured(graph))
            || (modules.contains(module)
                && module != "Dem"
                && (!matches!(module, "CanSM" | "CanNm" | "BswM")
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
    if entities
        .iter()
        .filter(|entity| entity.application)
        .map(|entity| entity.period_ms)
        .collect::<BTreeSet<_>>()
        .len()
        != 1
    {
        return Err(reject(
            graph,
            behavior,
            "PERIOD_UNSUPPORTED",
            crate::product_message!(
                "backend.integration.schedule.declared_task_positions_order_mismatch"
            ),
        ));
    }
    let mut scheduled = entities.iter();
    let in_group_order = groups.into_iter().all(|mut group| {
        (0..group.len()).all(|_| {
            scheduled
                .next()
                .is_some_and(|entity| group.remove(&entity.symbol))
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
    Ok(ScheduleContract {
        task: graph.elements[task].object.clone(),
        task_priority: priority,
        input_event: input_event.into(),
        counter: graph.elements[counter].object.clone(),
        counter_maximum: maximum,
        counter_ticks_per_base,
        counter_minimum_cycle,
        counter_tick_ms,
        entities,
        synchronous_events: synchronous,
    })
}
