use super::super::*;

const RTE_EVENT_MAP_DEF: &str =
    "/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping";
const MAX_OS_TASKS: usize = 16;

#[derive(Clone, Debug)]
struct TimingTrigger {
    source_path: String,
    is_alarm: bool,
    task_path: String,
    os_event_path: Option<String>,
    period_ms: Option<u32>,
}

#[derive(Clone, Debug)]
pub(super) struct PositionShift {
    pub file: usize,
    pub mapping_path: String,
    pub is_bsw: bool,
    pub new_position: u32,
}

#[derive(Clone, Debug)]
pub(super) struct PlannedTaskBinding {
    pub task_path: String,
    pub task_file: Option<usize>,
    pub create_task: Option<(String, u32)>,
    pub os_event_path: Option<String>,
    pub timing_source_path: String,
    pub timing_source_is_alarm: bool,
    pub position: u32,
    pub position_shifts: Vec<PositionShift>,
}

fn blocker(code: &str, object_path: impl Into<String>, reason: LocalizedText) -> RxChainBlocker {
    RxChainBlocker {
        code: code.into(),
        object_path: object_path.into(),
        reason,
    }
}

pub(super) fn owner_task_path(index: &XmlIndex<'_>) -> Option<String> {
    if let Some(path) = index
        .containers("RteBswEventToTaskMapping")
        .iter()
        .find_map(|&(_, m)| ref_value(m, "RteBswMappedToTaskRef"))
    {
        return Some(path.to_owned());
    }
    let tasks = index.containers("OsTask");
    if tasks.len() == 1 {
        Some(path_of(tasks[0].1))
    } else {
        None
    }
}

fn collect_timing_triggers(index: &XmlIndex<'_>) -> Vec<TimingTrigger> {
    let default_mode = index
        .containers("OsAppMode")
        .iter()
        .find(|&&(_, n)| child_text(n, "SHORT-NAME").as_deref() == Some("OSDEFAULTAPPMODE"))
        .map(|&(_, n)| path_of(n));
    let mut triggers = Vec::new();

    for &(_, alarm) in index.containers("OsAlarm") {
        let source_path = path_of(alarm);
        let autostarts: Vec<_> = alarm
            .descendants()
            .filter(|c| {
                c.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*c) == "OsAlarmAutostart"
            })
            .collect();
        let period_ms = if autostarts.len() == 1 {
            let a = autostarts[0];
            let mode_ok = default_mode
                .as_deref()
                .is_none_or(|m| ref_values(a, "OsAlarmAppModeRef").contains(&m));
            if mode_ok {
                let t = param_value(a, "OsAlarmAlarmTime")
                    .and_then(crate::definitions::unsigned_integer);
                let c = param_value(a, "OsAlarmCycleTime")
                    .and_then(crate::definitions::unsigned_integer);
                t.filter(|&v| v > 0 && Some(v) == c)
            } else {
                None
            }
        } else {
            None
        };
        for act in alarm
            .descendants()
            .filter(|c| c.has_tag_name("ECUC-CONTAINER-VALUE"))
        {
            match def_tail(act).as_str() {
                "OsAlarmActivateTask" => {
                    if let Some(task) = ref_value(act, "OsAlarmActivateTaskRef") {
                        triggers.push(TimingTrigger {
                            source_path: source_path.clone(),
                            is_alarm: true,
                            task_path: task.to_owned(),
                            os_event_path: None,
                            period_ms,
                        });
                    }
                }
                "OsAlarmSetEvent" => {
                    if let (Some(task), Some(ev)) = (
                        ref_value(act, "OsAlarmSetEventTaskRef"),
                        ref_value(act, "OsAlarmSetEventRef"),
                    ) {
                        triggers.push(TimingTrigger {
                            source_path: source_path.clone(),
                            is_alarm: true,
                            task_path: task.to_owned(),
                            os_event_path: Some(ev.to_owned()),
                            period_ms,
                        });
                    }
                }
                _ => {}
            }
        }
    }

    for &(_, point) in index.containers("OsScheduleTableExpiryPoint") {
        let source_path = path_of(point);
        let table = point
            .ancestors()
            .find(|a| a.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*a) == "OsScheduleTable");
        let period_ms = table.and_then(|tbl| {
            let repeating = matches!(
                param_value(tbl, "OsScheduleTableRepeating"),
                Some("true" | "1")
            );
            let duration = param_value(tbl, "OsScheduleTableDuration")
                .and_then(crate::definitions::unsigned_integer)?;
            let offset = param_value(point, "OsScheduleTblExpPointOffset")
                .and_then(crate::definitions::unsigned_integer)?;
            let autostarts: Vec<_> = tbl
                .descendants()
                .filter(|c| {
                    c.has_tag_name("ECUC-CONTAINER-VALUE")
                        && def_tail(*c) == "OsScheduleTableAutostart"
                })
                .collect();
            if !repeating || autostarts.len() != 1 || offset >= duration {
                return None;
            }
            let a = autostarts[0];
            let mode_ok = default_mode
                .as_deref()
                .is_none_or(|m| ref_values(a, "OsScheduleTableAppModeRef").contains(&m));
            let start = param_value(a, "OsScheduleTableStartValue")
                .and_then(crate::definitions::unsigned_integer)?;
            (mode_ok && start > 0 && start.checked_add(offset) == Some(duration))
                .then_some(duration)
        });
        for act in point
            .descendants()
            .filter(|c| c.has_tag_name("ECUC-CONTAINER-VALUE"))
        {
            match def_tail(act).as_str() {
                "OsScheduleTableTaskActivation" => {
                    if let Some(task) = ref_value(act, "OsScheduleTableActivateTaskRef") {
                        triggers.push(TimingTrigger {
                            source_path: source_path.clone(),
                            is_alarm: false,
                            task_path: task.to_owned(),
                            os_event_path: None,
                            period_ms,
                        });
                    }
                }
                "OsScheduleTableEventSetting" => {
                    if let (Some(task), Some(ev)) = (
                        ref_value(act, "OsScheduleTableSetEventTaskRef"),
                        ref_value(act, "OsScheduleTableSetEventRef"),
                    ) {
                        triggers.push(TimingTrigger {
                            source_path: source_path.clone(),
                            is_alarm: false,
                            task_path: task.to_owned(),
                            os_event_path: Some(ev.to_owned()),
                            period_ms,
                        });
                    }
                }
                _ => {}
            }
        }
    }

    triggers
}

fn task_modes_valid(index: &XmlIndex<'_>, task_node: Node<'_, '_>, extended: bool) -> bool {
    let app_mode_count = index.containers("OsAppMode").len();
    let autostart_modes: BTreeSet<&str> = task_node
        .descendants()
        .filter(|c| c.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*c) == "OsTaskAutostart")
        .flat_map(|c| ref_values(c, "OsTaskAppModeRef"))
        .collect();
    if extended {
        app_mode_count == 0 || autostart_modes.len() == app_mode_count
    } else {
        autostart_modes.is_empty()
    }
}

fn occupied_positions_for_task(projection: &AssemblyProjection, task_path: &str) -> BTreeSet<u32> {
    let mut used = BTreeSet::new();
    if let Some(t) = projection.tasks.iter().find(|t| t.path == task_path) {
        used.extend(t.reserved_positions.iter().copied());
    }
    for ev in &projection.events {
        if ev.state == BindingState::Bound
            && ev.task.as_deref() == Some(task_path)
            && let Some(pos) = ev.position
        {
            used.insert(pos);
        }
    }
    used
}

fn is_pre_application_bsw_symbol(symbol: &str) -> bool {
    symbol.starts_with("ComM_MainFunction_")
        || symbol.starts_with("Com_MainFunctionRx_")
        || matches!(
            symbol,
            "Can_MainFunction_Wakeup"
                | "CanSM_MainFunction"
                | "CanNm_MainFunction"
                | "OsekNm_MainFunction"
                | "Nm_MainFunction"
                | "BswM_MainFunction"
                | "CanTp_MainFunction"
                | "Com_MainFunctionRx"
        )
}

fn bsw_mapping_symbol(index: &XmlIndex<'_>, mapping: Node<'_, '_>) -> Option<String> {
    let ev_path = ref_value(mapping, "RteBswEventRef")?;
    let (_, ev) = index.get(ev_path)?;
    let entity_path = child_text(ev, "STARTS-ON-EVENT-REF")?;
    let (_, entity) = index.get(&entity_path)?;
    let entry_path = child_text(entity, "IMPLEMENTED-ENTRY-REF")?;
    let (_, entry) = index.get(&entry_path)?;
    child_text(entry, "SHORT-NAME")
}

/// Allocate an application-window position on `task_path`, shifting post-application
/// BSW/app mappings upward by +1 when the application window sits adjacent to Com_MainFunctionTx
/// (preserving AUTOSAR `SCHEDULE_ORDER` in `core/src/integration/inspect/schedule.rs`).
fn allocate_position_with_shifts(
    index: &XmlIndex<'_>,
    projection: &AssemblyProjection,
    task_path: &str,
    is_owner_task: bool,
    requested: Option<u32>,
) -> std::result::Result<(u32, Vec<PositionShift>), RxChainBlocker> {
    let mut bsw_rows: Vec<(u32, usize, String, bool)> = Vec::new();
    for &(file, m) in index.containers("RteBswEventToTaskMapping") {
        if ref_value(m, "RteBswMappedToTaskRef") != Some(task_path) {
            continue;
        }
        if let Some(pos) =
            param_value(m, "RteBswPositionInTask").and_then(crate::definitions::unsigned_integer)
        {
            let pre_app = bsw_mapping_symbol(index, m)
                .as_deref()
                .is_some_and(is_pre_application_bsw_symbol);
            bsw_rows.push((pos, file, path_of(m), pre_app));
        }
    }
    let mut app_rows: Vec<(u32, usize, String)> = Vec::new();
    for ev in &projection.events {
        if ev.state == BindingState::Bound
            && ev.task.as_deref() == Some(task_path)
            && let (Some(pos), Some(m_path)) = (ev.position, &ev.mapping)
            && let Some((file, _)) = index.get(m_path)
        {
            app_rows.push((pos, file, m_path.clone()));
        }
    }

    let pre_app_max = bsw_rows
        .iter()
        .filter(|(_, _, _, pre)| *pre)
        .map(|(pos, _, _, _)| *pos)
        .max();
    let post_app_min = bsw_rows
        .iter()
        .filter(|(_, _, _, pre)| !*pre)
        .map(|(pos, _, _, _)| *pos)
        .min();
    let app_max = app_rows.iter().map(|(pos, _, _)| *pos).max();

    let used = occupied_positions_for_task(projection, task_path);

    let insert_pos = if let Some(pos) = requested {
        if pos > 65535
            || used.contains(&pos)
            || (is_owner_task && pre_app_max.is_some_and(|m| pos <= m))
            || (is_owner_task && post_app_min.is_some_and(|m| pos >= m))
        {
            return Err(blocker(
                "TASK_INCOMPATIBLE",
                task_path,
                crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
            ));
        }
        return Ok((pos, Vec::new()));
    } else if is_owner_task {
        let candidate = match (app_max, pre_app_max) {
            (Some(a), Some(p)) => a.max(p).saturating_add(1),
            (Some(a), None) => a.saturating_add(1),
            (None, Some(p)) => p.saturating_add(1),
            (None, None) => 0,
        };
        if candidate > 65535 {
            return Err(blocker(
                "TASK_INCOMPATIBLE",
                task_path,
                crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
            ));
        }
        candidate
    } else {
        return Ok((allocate_position(&used, None, task_path)?, Vec::new()));
    };

    // If insert_pos is completely free and strictly before post_app_min, no shifts are needed.
    if !used.contains(&insert_pos) && post_app_min.is_none_or(|m| insert_pos < m) {
        return Ok((insert_pos, Vec::new()));
    }

    // Shift all mappings on task_path with pos >= insert_pos up by +1.
    let mut shifts = Vec::new();
    for (pos, file, path, _) in bsw_rows {
        if pos >= insert_pos {
            let next = pos.checked_add(1).filter(|&v| v <= 65535).ok_or_else(|| {
                blocker(
                    "TASK_INCOMPATIBLE",
                    task_path,
                    crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
                )
            })?;
            shifts.push(PositionShift {
                file,
                mapping_path: path,
                is_bsw: true,
                new_position: next,
            });
        }
    }
    for (pos, file, path) in app_rows {
        if pos >= insert_pos {
            let next = pos.checked_add(1).filter(|&v| v <= 65535).ok_or_else(|| {
                blocker(
                    "TASK_INCOMPATIBLE",
                    task_path,
                    crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
                )
            })?;
            shifts.push(PositionShift {
                file,
                mapping_path: path,
                is_bsw: false,
                new_position: next,
            });
        }
    }
    Ok((insert_pos, shifts))
}

fn allocate_position(
    used: &BTreeSet<u32>,
    requested: Option<u32>,
    task_path: &str,
) -> std::result::Result<u32, RxChainBlocker> {
    if let Some(pos) = requested {
        if pos > 65535 || used.contains(&pos) {
            return Err(blocker(
                "TASK_INCOMPATIBLE",
                task_path,
                crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
            ));
        }
        return Ok(pos);
    }
    if let Some(&max_pos) = used.iter().next_back()
        && max_pos < 65535
    {
        return Ok(max_pos + 1);
    }
    for pos in 0..=65535u32 {
        if !used.contains(&pos) {
            return Ok(pos);
        }
    }
    Err(blocker(
        "TASK_INCOMPATIBLE",
        task_path,
        crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
    ))
}

#[derive(Clone, Debug)]
enum SlotKind {
    Timing {
        trigger: Option<String>,
        period_ms: Option<u32>,
    },
    Data,
}

fn collect_slot_owners(
    index: &XmlIndex<'_>,
    projection: &AssemblyProjection,
) -> BTreeMap<(String, String), Vec<SlotKind>> {
    let mut owners: BTreeMap<(String, String), Vec<SlotKind>> = BTreeMap::new();
    for &(_, m) in index.containers("RteBswEventToTaskMapping") {
        let Some(task) = ref_value(m, "RteBswMappedToTaskRef") else {
            continue;
        };
        let bit = ref_value(m, "RteBswUsedOsEventRef")
            .unwrap_or_default()
            .to_owned();
        let trigger = ref_value(m, "RteBswUsedOsAlarmRef")
            .or_else(|| ref_value(m, "RteBswUsedOsSchTblExpiryPointRef"))
            .map(str::to_owned);
        let period_ms = ref_value(m, "RteBswEventRef")
            .and_then(|p| index.get(p))
            .and_then(|(_, ev)| child_text(ev, "PERIOD"))
            .and_then(|raw| crate::integration::milliseconds(&raw));
        owners
            .entry((task.to_owned(), bit))
            .or_default()
            .push(SlotKind::Timing { trigger, period_ms });
    }
    for ev in &projection.events {
        if ev.state != BindingState::Bound || ev.kind == "OPERATION-INVOKED-EVENT" {
            continue;
        }
        let Some(task) = &ev.task else {
            continue;
        };
        let bit = ev.os_event.clone().unwrap_or_default();
        let entry = if ev.kind == "DATA-RECEIVED-EVENT" {
            SlotKind::Data
        } else {
            SlotKind::Timing {
                trigger: ev.timing_source.clone(),
                period_ms: ev
                    .period_seconds
                    .as_deref()
                    .and_then(crate::integration::milliseconds),
            }
        };
        owners.entry((task.clone(), bit)).or_default().push(entry);
    }
    owners
}

pub(super) fn plan_timing_binding(
    index: &XmlIndex<'_>,
    projection: &AssemblyProjection,
    ctx: &mapping::SingleEcuMappingContext,
    strategy: &RxChainTaskBindingStrategy,
    period_ms: u32,
) -> std::result::Result<PlannedTaskBinding, RxChainBlocker> {
    let owner = owner_task_path(index);
    let triggers = collect_timing_triggers(index);
    let slot_owners = collect_slot_owners(index, projection);

    match strategy {
        RxChainTaskBindingStrategy::ReuseTask {
            task_path,
            os_event_path,
            timing_source_path,
            position,
        } => {
            let Some(task) = projection.tasks.iter().find(|t| t.path == *task_path) else {
                return Err(blocker(
                    "TASK_INCOMPATIBLE",
                    task_path,
                    crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
                ));
            };
            let Some((task_file, task_node)) = index.get(task_path) else {
                return Err(blocker(
                    "TASK_INCOMPATIBLE",
                    task_path,
                    crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
                ));
            };
            // Non-queued S/R readers must execute in the ECU owner task (dispatch.rs:28-44).
            if owner.as_deref().is_some_and(|op| op != task_path.as_str()) {
                return Err(blocker(
                    "TASK_INCOMPATIBLE",
                    task_path,
                    crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
                ));
            }
            if !task_modes_valid(index, task_node, task.extended)
                || projection.events.iter().any(|ev| {
                    ev.state == BindingState::Bound
                        && ev.kind == "OPERATION-INVOKED-EVENT"
                        && ev.task.as_deref() == Some(task_path.as_str())
                })
            {
                return Err(blocker(
                    "TASK_INCOMPATIBLE",
                    task_path,
                    crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => task_path),
                ));
            }
            let owner_used_bits: BTreeSet<&str> = owner
                .as_deref()
                .map(|op| {
                    slot_owners
                        .keys()
                        .filter(|(t, b)| t == op && !b.is_empty())
                        .map(|(_, b)| b.as_str())
                        .collect()
                })
                .unwrap_or_default();
            let owner_bit_budget_allows = |bit: &str| -> bool {
                if !task.is_owner || !task.extended {
                    return true;
                }
                owner_used_bits.contains(bit) || owner_used_bits.len() + 1 < task.os_events.len()
            };

            let compatible: Vec<&TimingTrigger> = triggers
                .iter()
                .filter(|trig| {
                    if trig.task_path != *task_path || trig.period_ms != Some(period_ms) {
                        return false;
                    }
                    if task.extended {
                        let Some(bit) = trig.os_event_path.as_deref() else {
                            return false;
                        };
                        if !task.os_events.iter().any(|b| b == bit) {
                            return false;
                        }
                        if os_event_path.as_deref().is_some_and(|req| req != bit) {
                            return false;
                        }
                        if !owner_bit_budget_allows(bit) {
                            return false;
                        }
                        slot_owners
                            .get(&(task_path.clone(), bit.to_owned()))
                            .is_none_or(|list| {
                                list.iter().all(|o| {
                                    matches!(
                                        o,
                                        SlotKind::Timing { period_ms: p, .. } if *p == Some(period_ms)
                                    )
                                })
                            })
                    } else {
                        if trig.os_event_path.is_some() || os_event_path.is_some() {
                            return false;
                        }
                        slot_owners
                            .get(&(task_path.clone(), String::new()))
                            .is_none_or(|list| {
                                list.iter().all(|o| {
                                    matches!(
                                        o,
                                        SlotKind::Timing { trigger, period_ms: p }
                                            if trigger.as_deref() == Some(trig.source_path.as_str())
                                                && *p == Some(period_ms)
                                    )
                                })
                            })
                    }
                })
                .collect();

            let chosen = if let Some(req_src) = timing_source_path {
                if !projection.timing_sources.contains(req_src) {
                    return Err(blocker(
                        "TIMING_SOURCE_MISSING",
                        req_src,
                        crate::product_message!(
                            "backend.assembly.rx_chain.timing_source_missing",
                            "task" => task_path,
                            "periodMs" => period_ms.to_string()
                        ),
                    ));
                }
                let matching: Vec<_> = compatible
                    .into_iter()
                    .filter(|t| t.source_path == *req_src)
                    .collect();
                match matching.as_slice() {
                    [only] => *only,
                    [] => {
                        return Err(blocker(
                            "TIMING_SOURCE_INCOMPATIBLE",
                            req_src,
                            crate::product_message!(
                                "backend.assembly.rx_chain.timing_source_incompatible",
                                "path" => req_src,
                                "task" => task_path,
                                "periodMs" => period_ms.to_string()
                            ),
                        ));
                    }
                    _ => {
                        return Err(blocker(
                            "TIMING_SOURCE_AMBIGUOUS",
                            req_src,
                            crate::product_message!(
                                "backend.assembly.rx_chain.timing_source_ambiguous",
                                "task" => task_path,
                                "periodMs" => period_ms.to_string()
                            ),
                        ));
                    }
                }
            } else {
                match compatible.as_slice() {
                    [only] => *only,
                    [] => {
                        return Err(blocker(
                            "TIMING_SOURCE_MISSING",
                            task_path,
                            crate::product_message!(
                                "backend.assembly.rx_chain.timing_source_missing",
                                "task" => task_path,
                                "periodMs" => period_ms.to_string()
                            ),
                        ));
                    }
                    _ => {
                        return Err(blocker(
                            "TIMING_SOURCE_AMBIGUOUS",
                            task_path,
                            crate::product_message!(
                                "backend.assembly.rx_chain.timing_source_ambiguous",
                                "task" => task_path,
                                "periodMs" => period_ms.to_string()
                            ),
                        ));
                    }
                }
            };

            let is_owner = owner.as_deref() == Some(task_path.as_str());
            let (pos, position_shifts) =
                allocate_position_with_shifts(index, projection, task_path, is_owner, *position)?;

            Ok(PlannedTaskBinding {
                task_path: task_path.clone(),
                task_file: Some(task_file),
                create_task: None,
                os_event_path: chosen.os_event_path.clone(),
                timing_source_path: chosen.source_path.clone(),
                timing_source_is_alarm: chosen.is_alarm,
                position: pos,
                position_shifts,
            })
        }
        RxChainTaskBindingStrategy::CreateTask {
            task_name,
            priority,
            timing_source_path,
            position,
        } => {
            let Some((os_file, os_module)) = &ctx.os_module_path else {
                return Err(blocker(
                    "MULTI_ROOT_AMBIGUOUS",
                    "/AUTOSAR/EcucDefs/Os",
                    crate::product_message!("backend.assembly.mapping.single_os_module_required"),
                ));
            };
            let new_task_path = format!("{os_module}/{task_name}");
            if !valid_name(task_name)
                || index.get(&new_task_path).is_some()
                || *priority == 0
                || projection.tasks.len() >= MAX_OS_TASKS
            {
                return Err(blocker(
                    "TASK_INCOMPATIBLE",
                    &new_task_path,
                    crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => &new_task_path),
                ));
            }
            let matching_triggers: Vec<&TimingTrigger> = triggers
                .iter()
                .filter(|t| {
                    t.task_path == new_task_path
                        && t.os_event_path.is_none()
                        && t.period_ms == Some(period_ms)
                })
                .collect();
            let chosen = if let Some(req_src) = timing_source_path {
                if !projection.timing_sources.contains(req_src) {
                    return Err(blocker(
                        "TIMING_SOURCE_MISSING",
                        req_src,
                        crate::product_message!(
                            "backend.assembly.rx_chain.timing_source_missing",
                            "task" => &new_task_path,
                            "periodMs" => period_ms.to_string()
                        ),
                    ));
                }
                let Some(&trig) = matching_triggers.iter().find(|t| t.source_path == *req_src)
                else {
                    return Err(blocker(
                        "TIMING_SOURCE_INCOMPATIBLE",
                        req_src,
                        crate::product_message!(
                            "backend.assembly.rx_chain.timing_source_incompatible",
                            "path" => req_src,
                            "task" => &new_task_path,
                            "periodMs" => period_ms.to_string()
                        ),
                    ));
                };
                trig
            } else {
                match matching_triggers.as_slice() {
                    [only] => *only,
                    [] => {
                        return Err(blocker(
                            "TIMING_SOURCE_MISSING",
                            &new_task_path,
                            crate::product_message!(
                                "backend.assembly.rx_chain.timing_source_missing",
                                "task" => &new_task_path,
                                "periodMs" => period_ms.to_string()
                            ),
                        ));
                    }
                    _ => {
                        return Err(blocker(
                            "TIMING_SOURCE_AMBIGUOUS",
                            &new_task_path,
                            crate::product_message!(
                                "backend.assembly.rx_chain.timing_source_ambiguous",
                                "task" => &new_task_path,
                                "periodMs" => period_ms.to_string()
                            ),
                        ));
                    }
                }
            };
            // Non-queued S/R readers must run on the ECU owner task when one already exists.
            if owner.is_some() {
                return Err(blocker(
                    "TASK_INCOMPATIBLE",
                    &new_task_path,
                    crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => &new_task_path),
                ));
            }
            let pos = allocate_position(&BTreeSet::new(), *position, &new_task_path)?;
            Ok(PlannedTaskBinding {
                task_path: new_task_path,
                task_file: Some(*os_file),
                create_task: Some((task_name.clone(), *priority)),
                os_event_path: None,
                timing_source_path: chosen.source_path.clone(),
                timing_source_is_alarm: chosen.is_alarm,
                position: pos,
                position_shifts: Vec::new(),
            })
        }
    }
}

pub(super) fn os_task_xml(index: &XmlIndex<'_>, name: &str, priority: u32) -> String {
    let code_loc_ref = index
        .containers("OsTask")
        .iter()
        .find_map(|&(_, n)| ref_value(n, "OsMemoryMappingCodeLocationRef"))
        .map(|target| {
            format!(
                r#"<REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsMemoryMappingCodeLocationRef</DEFINITION-REF><VALUE-REF DEST="SW-ADDR-METHOD">{target}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>"#
            )
        })
        .unwrap_or_default();
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Os/OsTask</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskActivation</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskPriority</DEFINITION-REF><VALUE>{priority}</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskSchedule</DEFINITION-REF><VALUE>FULL</VALUE></ECUC-TEXTUAL-PARAM-VALUE></PARAMETER-VALUES>{code_loc_ref}</ECUC-CONTAINER-VALUE>"#
    )
}

pub(super) fn rte_event_to_task_mapping_xml(
    short_name: &str,
    event_path: &str,
    binding: &PlannedTaskBinding,
) -> String {
    let mut refs = format!(
        r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">{RTE_EVENT_MAP_DEF}/RteEventRef</DEFINITION-REF><VALUE-REF DEST="TIMING-EVENT">{event_path}</VALUE-REF></ECUC-REFERENCE-VALUE><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{RTE_EVENT_MAP_DEF}/RteMappedToTaskRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{}</VALUE-REF></ECUC-REFERENCE-VALUE>"#,
        binding.task_path
    );
    if let Some(bit) = &binding.os_event_path {
        refs.push_str(&format!(
            r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{RTE_EVENT_MAP_DEF}/RteUsedOsEventRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{bit}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
        ));
    }
    let timing_key = if binding.timing_source_is_alarm {
        "RteUsedOsAlarmRef"
    } else {
        "RteUsedOsSchTblExpiryPointRef"
    };
    refs.push_str(&format!(
        r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{RTE_EVENT_MAP_DEF}/{timing_key}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{}</VALUE-REF></ECUC-REFERENCE-VALUE>"#,
        binding.timing_source_path
    ));
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{short_name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{RTE_EVENT_MAP_DEF}</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{RTE_EVENT_MAP_DEF}/RteEventIsMappedToTask</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{RTE_EVENT_MAP_DEF}/RtePositionInTask</DEFINITION-REF><VALUE>{}</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES>{refs}</REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#,
        binding.position
    )
}
