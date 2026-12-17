use super::graph::Graph;
use super::os_tasks::OsTaskConfiguration;
use super::schedule::{ScheduledEntity, definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic, short_name};
use serde::Serialize;
use std::collections::BTreeSet;

const MAX_COUNTERS: usize = 8;
const MAX_ALARMS: usize = 16;
const MAX_TABLES: usize = 8;
const MAX_POINTS: usize = 32;
const MAX_ACTIONS: usize = 16;
const HOST_TICK_NS: u64 = 1_000_000;

pub(in crate::integration) const COUNTER_CONVERSIONS: [(&str, &str, u32); 4] = [
    ("NS", "Ns", 1),
    ("US", "Us", 1_000),
    ("MS", "Ms", 1_000_000),
    ("SEC", "Sec", 1_000_000_000),
];

type Checked<T> = Result<T, Vec<PlanDiagnostic>>;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GptCounterDriver {
    pub channel_path: String,
    pub channel_id: u32,
    pub target_ticks: u32,
    pub notification_symbol: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Counter {
    pub path: String,
    pub id: u8,
    pub hardware: bool,
    pub maximum: u32,
    pub ticks_per_base: u32,
    pub minimum_cycle: u32,
    pub tick_nanoseconds: Option<u32>,
    pub resolution_configured: bool,
    pub constants: Vec<TimeConstant>,
    #[serde(skip)]
    pub gpt_driver: Option<GptCounterDriver>,
}

impl Counter {
    pub(in crate::integration) fn symbol(&self) -> String {
        format!("OS_COUNTER_ID_{}", short_name(&self.path))
    }

    pub(in crate::integration) fn macros(&self) -> Vec<(String, String)> {
        let counter_name = short_name(&self.path);
        let symbol = self.symbol();
        let mut macros = vec![
            (symbol.clone(), format!("{}u", self.id)),
            (
                format!("OSMAXALLOWEDVALUE_{counter_name}"),
                format!("UINT64_C({})", self.maximum),
            ),
            (
                format!("OSTICKSPERBASE_{counter_name}"),
                format!("UINT64_C({})", self.ticks_per_base),
            ),
            (
                format!("OSMINCYCLE_{counter_name}"),
                format!("UINT64_C({})", self.minimum_cycle),
            ),
        ];
        for constant in ["OSMAXALLOWEDVALUE", "OSTICKSPERBASE", "OSMINCYCLE"] {
            macros.push((
                format!("{constant}_{symbol}"),
                format!("{constant}_{counter_name}"),
            ));
        }
        if self.id == 0 {
            for constant in ["OSMAXALLOWEDVALUE", "OSTICKSPERBASE", "OSMINCYCLE"] {
                macros.push((constant.to_owned(), format!("{constant}_{counter_name}")));
            }
            macros.push((
                "OSTICKDURATION".to_owned(),
                format!("UINT64_C({})", self.tick_nanoseconds.unwrap_or_default()),
            ));
        }
        macros
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct TimeConstant {
    pub path: String,
    pub ticks: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Autostart {
    pub modes: u8,
    pub absolute: bool,
    pub start: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum Action {
    ActivateTask { task: u8 },
    SetEvent { task: u8, event: String },
    Callback { symbol: String },
    IncrementCounter { counter: u8 },
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Alarm {
    pub path: String,
    pub counter: u8,
    pub action: Action,
    pub autostart: Option<Autostart>,
    pub cycle: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExpiryPoint {
    pub path: String,
    #[cfg_attr(feature = "ipc-types", specta(type = f64))]
    pub offset: u64,
    pub actions: Vec<Action>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ScheduleTable {
    pub path: String,
    pub counter: u8,
    #[cfg_attr(feature = "ipc-types", specta(type = f64))]
    pub duration: u64,
    pub repeating: bool,
    pub autostart: Option<Autostart>,
    pub points: Vec<ExpiryPoint>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct OsTimingConfiguration {
    pub counters: Vec<Counter>,
    pub alarms: Vec<Alarm>,
    pub tables: Vec<ScheduleTable>,
}

impl OsTimingConfiguration {
    pub(super) fn validate_names(
        &self,
        graph: &Graph,
        os: &OsTaskConfiguration,
        composition: &super::composition::CompositionContract,
        producers: &BTreeSet<String>,
    ) -> Checked<()> {
        let mut names = BTreeSet::new();
        for counter in &self.counters {
            let mut counter_names: Vec<_> =
                counter.macros().into_iter().map(|(name, _)| name).collect();
            if counter.tick_nanoseconds.is_some() {
                for (unit, function, _) in COUNTER_CONVERSIONS {
                    let name = short_name(&counter.path);
                    counter_names.push(format!("OS_TICKS2{unit}_{name}"));
                    counter_names.push(format!("Os_TicksTo{function}_{name}"));
                }
            }
            if counter_names.into_iter().any(|name| !names.insert(name)) {
                return Err(error(
                    graph,
                    graph.index(&counter.path)?,
                    "OS_COUNTER_MACRO_COLLISION",
                ));
            }
        }

        let constants = self.counters.iter().flat_map(|counter| &counter.constants);
        let callbacks = self.alarms.iter().filter_map(|alarm| match &alarm.action {
            Action::Callback { symbol } => Some((&alarm.path, symbol)),
            _ => None,
        });
        if os.isrs.is_empty()
            && constants.clone().next().is_none()
            && callbacks.clone().next().is_none()
        {
            return Ok(());
        }
        let (_, reserved) = super::composition::seed_reserved_namespace(graph, composition)?;
        names.extend(reserved);
        names.extend(producers.iter().cloned());
        names.extend(
            composition
                .types
                .iter()
                .filter(|datatype| {
                    datatype.array_length.is_some() || datatype.symbol != datatype.native_type
                })
                .map(|datatype| datatype.symbol.clone()),
        );
        names.extend(os.tasks.iter().map(|task| task.symbol()));
        names.extend(os.resources.iter().map(|resource| resource.symbol()));
        for (prefix, paths) in [
            (
                "OS_APP_MODE",
                os.modes[1..]
                    .iter()
                    .map(|mode| mode.path.as_str())
                    .collect::<Vec<_>>(),
            ),
            (
                "OS_INTERNAL_RESOURCE_ID",
                os.internal_resources
                    .iter()
                    .map(|resource| resource.path.as_str())
                    .collect(),
            ),
            (
                "OS_EVENT_MASK",
                os.tasks[1..]
                    .iter()
                    .flat_map(|task| task.events.iter().map(String::as_str))
                    .collect(),
            ),
            (
                "OS_ALARM_ID",
                self.alarms
                    .iter()
                    .map(|alarm| alarm.path.as_str())
                    .collect(),
            ),
            (
                "OS_SCHEDULE_TABLE_ID",
                self.tables
                    .iter()
                    .map(|table| table.path.as_str())
                    .collect(),
            ),
        ] {
            names.extend(
                paths
                    .into_iter()
                    .map(|path| format!("{prefix}_{}", short_name(path))),
            );
        }
        names.extend("ecu_tasks ecu_counters configured_alarms schedule_tables scheduler_resource ecu_resources ecu_internal_resources ecu_hooks time_config ecu_interrupts ecu_isr_entries task_name Ecu_GptHardwareTick AUTOSAR_OS_CFG_H AUTOSAR_GENERATED_OS_COUNTER_H OS_STATUS_EXTENDED OS_USE_GET_SERVICE_ID OS_USE_PARAMETER_ACCESS TASK ISR ALARMCALLBACK DeclareTask DeclareResource DeclareEvent DeclareAlarm NULL".split_whitespace().map(str::to_owned));
        for counter in &self.counters {
            if let Some(driver) = &counter.gpt_driver {
                names.insert(driver.notification_symbol.clone());
            }
        }
        names.extend(
            os.tasks[1..]
                .iter()
                .map(|task| format!("task_name_{}", task.id)),
        );
        for (id, table) in self.tables.iter().enumerate() {
            names.insert(format!("table_points_{id}"));
            names
                .extend((0..table.points.len()).map(|point| format!("table_actions_{id}_{point}")));
        }
        for isr in &os.isrs {
            let symbol = isr.symbol();
            if !super::catalog::c_identifier(symbol)
                || super::contracts::reserved_identifier(symbol)
                || super::composition::runtime_namespace(symbol)
                || !names.insert(symbol.into())
                || !names.insert(isr.handle())
            {
                return Err(error(graph, graph.index(&isr.path)?, "OS_ISR_SYMBOL"));
            }
        }
        for constant in constants {
            let name = short_name(&constant.path);
            if !super::catalog::c_identifier(name)
                || super::contracts::reserved_identifier(name)
                || !names.insert(name.into())
            {
                return Err(error(
                    graph,
                    graph.index(&constant.path)?,
                    "OS_TIME_CONSTANT_NAME",
                ));
            }
        }
        for (path, symbol) in callbacks {
            if super::contracts::reserved_identifier(symbol)
                || super::composition::runtime_namespace(symbol)
                || names.contains(symbol)
            {
                return Err(error(
                    graph,
                    alarm_action(graph, graph.index(path)?)?,
                    "OS_ALARM_CALLBACK",
                ));
            }
        }
        Ok(())
    }
}

fn error(graph: &Graph, index: usize, code: &str) -> Vec<PlanDiagnostic> {
    let message = match code {
        "COUNTER_PROFILE" => crate::product_message!(
            "backend.integration.schedule.system_counter_configuration_required"
        ),
        "SWS_Os_00303" => crate::product_message!("backend.integration.os_timing.increment_cycle"),
        "OS_ISR_SYMBOL" => crate::product_message!("backend.integration.os_tasks.isr_symbol"),
        _ => crate::product_message!(
            "backend.integration.composition.contract_invalid", "code" => code
        ),
    };
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        message,
        crate::product_message!(
            "backend.integration.configuration.fixed_target_implementation_contract_required"
        ),
    )]
}

fn objects(graph: &Graph, parent: usize, tag: &str, kind: &str) -> Vec<usize> {
    graph
        .children(parent, tag)
        .into_iter()
        .flat_map(|group| graph.children(group, "ECUC-CONTAINER-VALUE"))
        .filter(|index| kind.is_empty() || definition_is(graph, *index, kind))
        .collect()
}

fn children(graph: &Graph, parent: usize, kind: &str) -> Vec<usize> {
    objects(graph, parent, "SUB-CONTAINERS", kind)
}

fn selected(
    graph: &Graph,
    parent: usize,
    kind: &str,
    maximum: usize,
    code: &str,
) -> Checked<Vec<usize>> {
    let mut found = objects(graph, parent, "CONTAINERS", kind);
    found.sort_by_key(|index| &graph.elements[*index].object);
    if let Some(index) = found.get(maximum) {
        return Err(error(graph, *index, code));
    }
    Ok(found)
}

fn number(graph: &Graph, index: usize, parameter: &str) -> Option<u32> {
    value(graph, index, parameter, false).and_then(crate::definitions::unsigned_integer)
}

fn ticks(graph: &Graph, index: usize, parameter: &str) -> Option<u64> {
    value(graph, index, parameter, false)
        .and_then(|raw| crate::definitions::integer(raw).ok())
        .and_then(|n| u64::try_from(n).ok())
}

/// Round a physical duration to the closest tick without binary float ties.
fn rounded_ticks(seconds: &str, tick_ns: u32) -> Option<u32> {
    let (amount, exponent) = super::component::decimal_parts(seconds)?;
    let scale = exponent.checked_add(9)?;
    let (numerator, denominator) = if scale >= 0 {
        (
            amount.checked_mul(10u128.checked_pow(scale as u32)?)?,
            u128::from(tick_ns),
        )
    } else {
        (
            amount,
            u128::from(tick_ns).checked_mul(10u128.checked_pow(scale.unsigned_abs())?)?,
        )
    };
    let remainder = numerator % denominator;
    let ticks = numerator / denominator + u128::from(remainder >= denominator - remainder);
    u32::try_from(ticks).ok().filter(|ticks| *ticks > 0)
}

fn counter(
    graph: &Graph,
    index: usize,
    id: u8,
    gpt: Option<&super::gpt::GptContract>,
    used_gpt_channels: &mut BTreeSet<String>,
) -> Checked<Counter> {
    let invalid = || error(graph, index, "COUNTER_PROFILE");
    let maximum = number(graph, index, "OsCounterMaxAllowedValue")
        .filter(|n| *n > 0)
        .ok_or_else(invalid)?;
    let ticks_per_base = number(graph, index, "OsCounterTicksPerBase")
        .filter(|n| *n > 0)
        .ok_or_else(invalid)?;
    let minimum_cycle = number(graph, index, "OsCounterMinCycle")
        .filter(|n| (1..=maximum).contains(n))
        .ok_or_else(invalid)?;
    let hardware = match value(graph, index, "OsCounterType", false) {
        Some("SOFTWARE") => false,
        Some("HARDWARE") => true,
        _ => return Err(invalid()),
    };
    let resolution = values(graph, index, "OsSecondsPerTick", false);
    let parsed_resolution = match resolution.as_slice() {
        [] => None,
        [seconds] => Some(
            super::component::decimal_scaled(seconds, 9)
                .and_then(|n| u32::try_from(n).ok())
                .filter(|n| *n > 0)
                .ok_or_else(invalid)?,
        ),
        _ => return Err(invalid()),
    };
    let drivers = children(graph, index, "OsDriver");
    let (tick_nanoseconds, gpt_driver) = match drivers.as_slice() {
        [] => {
            let tick_nanoseconds = match parsed_resolution {
                None if hardware => Some(HOST_TICK_NS as u32),
                other => other,
            };
            if (id == 0 && hardware)
                || ((id == 0 || hardware) && tick_nanoseconds.map(u64::from) != Some(HOST_TICK_NS))
            {
                return Err(invalid());
            }
            (tick_nanoseconds, None)
        }
        [driver] => {
            if !hardware || id == 0 {
                return Err(error(graph, *driver, "OS_COUNTER_DRIVER_TYPE"));
            }
            let refs = values(graph, *driver, "OsGptChannelRef", true);
            let [channel_path] = refs.as_slice() else {
                return Err(error(graph, *driver, "OS_COUNTER_DRIVER_UNSUPPORTED"));
            };
            let Some(gpt_cfg) = gpt else {
                return Err(error(graph, *driver, "OS_GPT_CHANNEL_REF"));
            };
            let Some(channel) = gpt_cfg
                .channels
                .iter()
                .find(|channel| channel.path == *channel_path)
            else {
                return Err(error(graph, *driver, "OS_GPT_CHANNEL_REF"));
            };
            if !used_gpt_channels.insert(channel.path.clone()) {
                return Err(error(graph, *driver, "OS_GPT_CHANNEL_CONFLICT"));
            }
            if !channel.continuous {
                return Err(error(graph, *driver, "OS_GPT_CHANNEL_MODE"));
            }
            if !gpt_cfg.enable_disable_notification_api {
                return Err(error(graph, *driver, "OS_GPT_NOTIFICATION_API_DISABLED"));
            }
            let freq = u128::from(channel.tick_frequency_hz);
            let (tick_ns, target_ticks) = match parsed_resolution {
                None => {
                    if !1_000_000_000u128.is_multiple_of(freq) {
                        return Err(error(graph, *driver, "OS_GPT_TIMING_MISMATCH"));
                    }
                    let ns = u32::try_from(1_000_000_000u128 / freq)
                        .ok()
                        .filter(|ns| *ns > 0)
                        .ok_or_else(|| error(graph, *driver, "OS_GPT_TIMING_MISMATCH"))?;
                    (ns, 1u32)
                }
                Some(ns) => {
                    let product = u128::from(ns) * freq;
                    if !product.is_multiple_of(1_000_000_000u128) {
                        return Err(error(graph, *driver, "OS_GPT_TIMING_MISMATCH"));
                    }
                    let ticks = u32::try_from(product / 1_000_000_000u128)
                        .ok()
                        .filter(|ticks| *ticks >= 1 && *ticks <= channel.tick_value_max)
                        .ok_or_else(|| error(graph, *driver, "OS_GPT_TIMING_MISMATCH"))?;
                    (ns, ticks)
                }
            };
            let counter_name = super::component::c_name(short_name(&graph.elements[index].object));
            let notification_symbol = format!("Os_GptNotification_{counter_name}");
            if channel
                .notification
                .as_deref()
                .is_some_and(|configured| configured != notification_symbol)
            {
                return Err(error(graph, *driver, "OS_GPT_NOTIFICATION_CONFLICT"));
            }
            (
                Some(tick_ns),
                Some(GptCounterDriver {
                    channel_path: channel.path.clone(),
                    channel_id: channel.id,
                    target_ticks,
                    notification_symbol,
                }),
            )
        }
        [_, second, ..] => return Err(error(graph, *second, "OS_COUNTER_DRIVER_UNSUPPORTED")),
    };
    let constants = children(graph, index, "OsTimeConstant")
        .into_iter()
        .map(|constant| {
            let ticks = value(graph, constant, "OsTimeValue", false)
                .zip(tick_nanoseconds)
                .and_then(|(seconds, ns)| rounded_ticks(seconds, ns))
                .filter(|ticks| *ticks <= maximum)
                .ok_or_else(|| error(graph, constant, "OS_TIME_CONSTANT"))?;
            Ok(TimeConstant {
                path: graph.elements[constant].object.clone(),
                ticks,
            })
        })
        .collect::<Checked<_>>()?;
    Ok(Counter {
        path: graph.elements[index].object.clone(),
        id,
        hardware,
        maximum,
        ticks_per_base,
        minimum_cycle,
        tick_nanoseconds,
        resolution_configured: !resolution.is_empty(),
        constants,
        gpt_driver,
    })
}

fn counter_reference<'a>(
    graph: &Graph,
    index: usize,
    field: &str,
    counters: &'a [Counter],
) -> Checked<&'a Counter> {
    value(graph, index, field, true)
        .and_then(|path| counters.iter().find(|counter| counter.path == path))
        .ok_or_else(|| error(graph, index, "OS_COUNTER_REFERENCE"))
}

fn task_action(
    graph: &Graph,
    index: usize,
    field: &str,
    event_field: Option<&str>,
    os: &OsTaskConfiguration,
) -> Checked<Action> {
    let invalid = || error(graph, index, "OS_TIMING_TASK_ACTION");
    let task = value(graph, index, field, true)
        .and_then(|path| os.tasks.iter().find(|task| task.path == path))
        .ok_or_else(invalid)?;
    if let Some(event_field) = event_field {
        let event = value(graph, index, event_field, true)
            .filter(|event| task.events.contains(*event))
            .ok_or_else(invalid)?;
        Ok(Action::SetEvent {
            task: task.id,
            event: event.into(),
        })
    } else if task.id != 0 {
        Ok(Action::ActivateTask { task: task.id })
    } else {
        Err(invalid())
    }
}

fn autostart(
    graph: &Graph,
    index: usize,
    is_alarm: bool,
    maximum: u32,
    first_offset: u32,
    os: &OsTaskConfiguration,
) -> Checked<Autostart> {
    let invalid = || error(graph, index, "OS_TIMING_AUTOSTART");
    let (prefix, parameter) = if is_alarm {
        ("OsAlarm", "OsAlarmAlarmTime")
    } else {
        ("OsScheduleTable", "OsScheduleTableStartValue")
    };
    let absolute = match value(graph, index, &format!("{prefix}AutostartType"), false) {
        Some("ABSOLUTE") => true,
        Some("RELATIVE") => false,
        Some("SYNCHRON") if !is_alarm => {
            return Err(error(graph, index, "TARGET_PARAMETER_UNSUPPORTED"));
        }
        _ => return Err(invalid()),
    };
    let start = number(graph, index, parameter)
        .filter(|n| *n <= maximum && (absolute || (*n > 0 && *n <= maximum - first_offset)))
        .ok_or_else(invalid)?;
    let mut modes = 0;
    for path in values(graph, index, &format!("{prefix}AppModeRef"), true) {
        modes |= os
            .modes
            .iter()
            .find(|mode| mode.path == path && modes & mode.bit == 0)
            .ok_or_else(invalid)?
            .bit;
    }
    if modes == 0 {
        return Err(invalid());
    }
    Ok(Autostart {
        modes,
        absolute,
        start,
    })
}

fn alarm_action(graph: &Graph, index: usize) -> Checked<usize> {
    let choice = children(graph, index, "OsAlarmAction");
    let direct: Vec<_> = children(graph, index, "")
        .into_iter()
        .filter(|child| {
            [
                "OsAlarmActivateTask",
                "OsAlarmSetEvent",
                "OsAlarmCallback",
                "OsAlarmIncrementCounter",
            ]
            .iter()
            .any(|kind| definition_is(graph, *child, kind))
        })
        .collect();
    match (choice.as_slice(), direct.as_slice()) {
        ([], [action]) => Ok(*action),
        ([choice], []) => match children(graph, *choice, "").as_slice() {
            [action] => Ok(*action),
            _ => Err(error(graph, *choice, "OS_ALARM_ACTION")),
        },
        _ => Err(error(graph, index, "OS_ALARM_ACTION")),
    }
}

fn alarm(
    graph: &Graph,
    index: usize,
    counters: &[Counter],
    os: &OsTaskConfiguration,
) -> Checked<Alarm> {
    let counter = counter_reference(graph, index, "OsAlarmCounterRef", counters)?;
    let action = alarm_action(graph, index)?;
    let action = if definition_is(graph, action, "OsAlarmActivateTask") {
        task_action(graph, action, "OsAlarmActivateTaskRef", None, os)?
    } else if definition_is(graph, action, "OsAlarmSetEvent") {
        task_action(
            graph,
            action,
            "OsAlarmSetEventTaskRef",
            Some("OsAlarmSetEventRef"),
            os,
        )?
    } else if definition_is(graph, action, "OsAlarmCallback") {
        let symbol = value(graph, action, "OsAlarmCallbackName", false)
            .filter(|name| super::catalog::c_identifier(name))
            .ok_or_else(|| error(graph, action, "OS_ALARM_CALLBACK"))?;
        Action::Callback {
            symbol: symbol.into(),
        }
    } else if definition_is(graph, action, "OsAlarmIncrementCounter") {
        let dest = counter_reference(graph, action, "OsAlarmIncrementCounterRef", counters)?;
        if dest.hardware {
            return Err(error(graph, action, "OS_ALARM_INCREMENT_HARDWARE"));
        }
        Action::IncrementCounter { counter: dest.id }
    } else {
        return Err(error(graph, action, "OS_ALARM_ACTION"));
    };
    let starts = children(graph, index, "OsAlarmAutostart");
    let (autostart, cycle) = match starts.as_slice() {
        [] => (None, 0),
        [start] => {
            let auto = autostart(graph, *start, true, counter.maximum, 0, os)?;
            let cycle = number(graph, *start, "OsAlarmCycleTime")
                .filter(|n| *n == 0 || (counter.minimum_cycle..=counter.maximum).contains(n))
                .ok_or_else(|| error(graph, *start, "OS_ALARM_CYCLE"))?;
            (Some(auto), cycle)
        }
        _ => return Err(error(graph, starts[1], "OS_TIMING_AUTOSTART")),
    };
    Ok(Alarm {
        path: graph.elements[index].object.clone(),
        counter: counter.id,
        action,
        autostart,
        cycle,
    })
}

fn table(
    graph: &Graph,
    index: usize,
    counters: &[Counter],
    os: &OsTaskConfiguration,
) -> Checked<ScheduleTable> {
    let counter = counter_reference(graph, index, "OsScheduleTableCounterRef", counters)?;
    let invalid = || error(graph, index, "OS_SCHEDULE_TABLE");
    let duration = ticks(graph, index, "OsScheduleTableDuration").ok_or_else(invalid)?;
    let repeating = match value(graph, index, "OsScheduleTableRepeating", false) {
        Some("true" | "1") => true,
        Some("false" | "0") => false,
        _ => return Err(invalid()),
    };
    let sync = children(graph, index, "OsScheduleTableSync");
    for &node in &sync {
        if value(graph, node, "OsScheduleTblSyncStrategy", false) != Some("NONE") {
            return Err(error(graph, node, "TARGET_PARAMETER_UNSUPPORTED"));
        }
    }
    let mut points = children(graph, index, "OsScheduleTableExpiryPoint")
        .into_iter()
        .map(|point| {
            let offset = ticks(graph, point, "OsScheduleTblExpPointOffset")
                .filter(|offset| *offset <= duration)
                .ok_or_else(|| error(graph, point, "OS_EXPIRY_OFFSET"))?;
            Ok((offset, point))
        })
        .collect::<Checked<Vec<_>>>()?;
    if points.is_empty() || points.len() > MAX_POINTS {
        return Err(invalid());
    }
    points.sort_by_key(|(offset, _)| *offset);
    let mut previous = 0u64;
    let delays = u64::from(counter.minimum_cycle)..=u64::from(counter.maximum);
    let mut validated = Vec::new();
    for (ordinal, (offset, point)) in points.into_iter().enumerate() {
        if !(ordinal == 0 && offset == 0) && !delays.contains(&(offset - previous)) {
            return Err(error(graph, point, "OS_EXPIRY_OFFSET"));
        }
        let actions = children(graph, point, "");
        if actions.is_empty() || actions.len() > MAX_ACTIONS {
            return Err(error(graph, point, "OS_EXPIRY_ACTIONS"));
        }
        let actions = actions
            .into_iter()
            .map(|action| {
                if definition_is(graph, action, "OsScheduleTableTaskActivation") {
                    task_action(graph, action, "OsScheduleTableActivateTaskRef", None, os)
                } else if definition_is(graph, action, "OsScheduleTableEventSetting") {
                    task_action(
                        graph,
                        action,
                        "OsScheduleTableSetEventTaskRef",
                        Some("OsScheduleTableSetEventRef"),
                        os,
                    )
                } else {
                    Err(error(graph, action, "OS_EXPIRY_ACTIONS"))
                }
            })
            .collect::<Checked<_>>()?;
        validated.push(ExpiryPoint {
            path: graph.elements[point].object.clone(),
            offset,
            actions,
        });
        previous = offset;
    }
    let final_delay = duration - previous;
    if final_delay > u64::from(counter.maximum)
        || (repeating && final_delay < u64::from(counter.minimum_cycle))
    {
        return Err(error(graph, index, "OS_SCHEDULE_FINAL_DELAY"));
    }
    let starts = children(graph, index, "OsScheduleTableAutostart");
    let autostart = match starts.as_slice() {
        [] => None,
        [start] => Some(autostart(
            graph,
            *start,
            false,
            counter.maximum,
            validated[0].offset as u32,
            os,
        )?),
        _ => return Err(error(graph, starts[1], "OS_TIMING_AUTOSTART")),
    };
    Ok(ScheduleTable {
        path: graph.elements[index].object.clone(),
        counter: counter.id,
        duration,
        repeating,
        autostart,
        points: validated,
    })
}

fn check_increment_cycles(graph: &Graph, alarms: &[Alarm]) -> Checked<()> {
    let mut reachable = [[false; MAX_COUNTERS]; MAX_COUNTERS];
    for alarm in alarms {
        if let Action::IncrementCounter { counter } = alarm.action {
            reachable[usize::from(alarm.counter)][usize::from(counter)] = true;
        }
    }
    for via in 0..MAX_COUNTERS {
        for from in 0..MAX_COUNTERS {
            for to in 0..MAX_COUNTERS {
                reachable[from][to] |= reachable[from][via] && reachable[via][to];
            }
        }
    }
    let mut issues = Vec::new();
    for alarm in alarms {
        if let Action::IncrementCounter { counter } = alarm.action
            && reachable[usize::from(counter)][usize::from(alarm.counter)]
        {
            issues.extend(error(graph, graph.index(&alarm.path)?, "SWS_Os_00303"));
        }
    }
    if issues.is_empty() {
        Ok(())
    } else {
        Err(issues)
    }
}

fn check_owner_events(
    graph: &Graph,
    trigger: &str,
    actions: &[Action],
    entities: &[ScheduledEntity],
) -> Checked<()> {
    for action in actions {
        if let Action::SetEvent { task: 0, event } = action
            && !entities
                .iter()
                .any(|entity| entity.trigger() == trigger && entity.os_event == *event)
        {
            return Err(error(graph, graph.index(trigger)?, "OS_TIMING_OWNER_EVENT"));
        }
    }
    Ok(())
}

pub(super) fn inspect(
    graph: &Graph,
    system: usize,
    os: &OsTaskConfiguration,
    entities: &[ScheduledEntity],
    gpt: Option<&super::gpt::GptContract>,
) -> Checked<OsTimingConfiguration> {
    let module = graph
        .ancestor(system, "ECUC-MODULE-CONFIGURATION-VALUES")
        .ok_or_else(|| error(graph, system, "COUNTER_PROFILE"))?;
    let mut nodes = selected(
        graph,
        module,
        "OsCounter",
        MAX_COUNTERS,
        "OS_COUNTER_CAPACITY",
    )?;
    nodes.retain(|index| *index != system);
    nodes.insert(0, system);
    let mut used_gpt_channels = BTreeSet::new();
    let counters = nodes
        .into_iter()
        .enumerate()
        .map(|(id, index)| counter(graph, index, id as u8, gpt, &mut used_gpt_channels))
        .collect::<Checked<Vec<_>>>()?;
    let alarms = selected(graph, module, "OsAlarm", MAX_ALARMS, "OS_ALARM_CAPACITY")?
        .into_iter()
        .map(|index| alarm(graph, index, &counters, os))
        .collect::<Checked<Vec<_>>>()?;
    let tables = selected(
        graph,
        module,
        "OsScheduleTable",
        MAX_TABLES,
        "OS_SCHEDULE_CAPACITY",
    )?
    .into_iter()
    .map(|index| table(graph, index, &counters, os))
    .collect::<Checked<Vec<_>>>()?;
    check_increment_cycles(graph, &alarms)?;
    for alarm in &alarms {
        if matches!(alarm.action, Action::IncrementCounter { counter: 0 }) {
            return Err(error(
                graph,
                graph.index(&alarm.path)?,
                "OS_INCREMENT_SYSTEM_COUNTER",
            ));
        }
        check_owner_events(
            graph,
            &alarm.path,
            std::slice::from_ref(&alarm.action),
            entities,
        )?;
    }
    for point in tables.iter().flat_map(|table| &table.points) {
        check_owner_events(graph, &point.path, &point.actions, entities)?;
    }
    Ok(OsTimingConfiguration {
        counters,
        alarms,
        tables,
    })
}
