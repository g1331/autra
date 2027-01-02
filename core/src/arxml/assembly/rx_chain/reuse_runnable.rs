use super::super::*;
use super::reuse::{PlannedPort, ReuseInstanceSpec, ReuseTargetContext};
use super::schedule::{owner_task_path, plan_timing_binding};
use super::staged::has_unsafe_mapping_markup;
use super::{
    BindingPlanTarget, ChainPlanEnv, PlannedEventBinding, blocker, c_identifier, file_display,
    push_unique_item, record_binding_plan_items, render_variable_access_xml,
};

pub(super) struct PlannedRunnable {
    pub create_runnable_xml: Option<String>,
    pub create_timing_event_xml: Option<String>,
    pub create_var_access: Option<(String, String)>,
    pub planned_binding: Option<PlannedEventBinding>,
}

pub(super) fn plan_runnable_strategy(
    ws: &Workspace,
    env: &ChainPlanEnv<'_, '_>,
    target: &ReuseTargetContext<'_, '_>,
    port: &PlannedPort,
    spec: &ReuseInstanceSpec<'_>,
    preview: &mut RxSignalChainPreview,
) -> Option<PlannedRunnable> {
    let index = env.index;
    let projection = env.projection;
    let ctx = env.ctx;
    let mut create_runnable_xml = None;
    let mut create_timing_event_xml = None;
    let mut create_var_access = None;
    let mut planned_binding = None;

    match spec.runnable_strategy {
        RxChainRunnableStrategy::ReuseRunnable { runnable_path } => {
            let Some((_, runnable_node)) = index.get(runnable_path) else {
                preview.blockers.push(blocker(
                    "RUNNABLE_NOT_FOUND",
                    runnable_path,
                    crate::product_message!("backend.assembly.rx_chain.runnable_not_found", "path" => runnable_path),
                ));
                return None;
            };
            if !runnable_node.has_tag_name("RUNNABLE-ENTITY")
                || !runnable_node.ancestors().any(|a| a == target.behavior_node)
            {
                preview.blockers.push(blocker(
                    "RUNNABLE_NOT_FOUND",
                    runnable_path,
                    crate::product_message!("backend.assembly.rx_chain.runnable_not_found", "path" => runnable_path),
                ));
                return None;
            }
            let is_bsw = index
                .by_tag("SWC-BSW-RUNNABLE-MAPPING")
                .iter()
                .any(|&(_, n)| {
                    child_text(n, "SWC-RUNNABLE-REF").as_deref() == Some(runnable_path.as_str())
                });
            let timing_events: Vec<_> = target
                .behavior_node
                .descendants()
                .filter(|n| {
                    n.has_tag_name("TIMING-EVENT")
                        && child_text(*n, "START-ON-EVENT-REF").as_deref()
                            == Some(runnable_path.as_str())
                })
                .collect();
            let other_events = target.behavior_node.descendants().any(|n| {
                matches!(
                    n.tag_name().name(),
                    "OPERATION-INVOKED-EVENT" | "DATA-RECEIVED-EVENT"
                ) && child_text(n, "START-ON-EVENT-REF").as_deref() == Some(runnable_path.as_str())
            });
            if is_bsw || timing_events.len() != 1 || other_events {
                preview.blockers.push(blocker(
                    "RUNNABLE_NOT_PERIODIC",
                    runnable_path,
                    crate::product_message!("backend.assembly.rx_chain.runnable_not_periodic", "path" => runnable_path),
                ));
                return None;
            }
            let ev_node = timing_events[0];
            let event_path = path_of(ev_node);
            let Some(period_ms) = child_text(ev_node, "PERIOD")
                .as_deref()
                .and_then(crate::integration::milliseconds)
            else {
                preview.blockers.push(blocker(
                    "TIMING_PERIOD_INVALID",
                    &event_path,
                    crate::product_message!(
                        "backend.assembly.rx_chain.period_invalid",
                        "period" => child_text(ev_node, "PERIOD").unwrap_or_default()
                    ),
                ));
                return None;
            };
            if let Err(lock) = mapping::check_target_writable(ws, target.swc_file, runnable_path) {
                preview.blockers.push(lock.into_blocker());
            }
            push_unique_item(
                &mut preview.reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::Runnable,
                    path: runnable_path.clone(),
                    file: Some(file_display(ws, target.swc_file)),
                    detail: None,
                },
            );
            push_unique_item(
                &mut preview.reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::TimingEvent,
                    path: event_path.clone(),
                    file: Some(file_display(ws, target.swc_file)),
                    detail: None,
                },
            );

            let existing_access = runnable_node
                .descendants()
                .filter(|n| n.has_tag_name("VARIABLE-ACCESS"))
                .find(|va| {
                    va.ancestors()
                        .any(|a| a.has_tag_name("DATA-RECEIVE-POINT-BY-ARGUMENTS"))
                        && va.descendants().any(|r| {
                            r.has_tag_name("PORT-PROTOTYPE-REF")
                                && r.text().map(str::trim) == Some(port.port_path.as_str())
                        })
                        && va.descendants().any(|r| {
                            r.has_tag_name("TARGET-DATA-PROTOTYPE-REF")
                                && r.text().map(str::trim) == Some(port.data_element_path.as_str())
                        })
                });
            if let Some(va) = existing_access {
                push_unique_item(
                    &mut preview.reused,
                    RxChainPlanItem {
                        kind: RxChainItemKind::VariableAccess,
                        path: path_of(va),
                        file: Some(file_display(ws, target.swc_file)),
                        detail: None,
                    },
                );
            } else {
                let port_short = port.port_path.rsplit('/').next().unwrap_or("Signal");
                let access_name = mapping::allocate_unique_child_name(
                    index,
                    runnable_path,
                    &format!("R{port_short}"),
                    "_Access",
                );
                let access_path = format!("{runnable_path}/{access_name}");
                push_unique_item(
                    &mut preview.created,
                    RxChainPlanItem {
                        kind: RxChainItemKind::VariableAccess,
                        path: access_path,
                        file: Some(file_display(ws, target.swc_file)),
                        detail: None,
                    },
                );
                create_var_access = Some((
                    runnable_path.clone(),
                    render_variable_access_xml(
                        &access_name,
                        &port.port_path,
                        &port.data_element_path,
                    ),
                ));
            }

            let ev_row = projection
                .events
                .iter()
                .find(|e| e.instance == target.instance_path && e.event == event_path);
            if let Some(row) = ev_row
                && row.state == BindingState::Bound
            {
                let bound_task = row.task.as_deref().unwrap_or("");
                if let Some(owner) = owner_task_path(index)
                    && bound_task != owner
                {
                    preview.blockers.push(blocker(
                        "TASK_INCOMPATIBLE",
                        bound_task,
                        crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => bound_task),
                    ));
                    return None;
                }
                if let Some(req_tb) = spec.task_binding_strategy {
                    let conflict = match req_tb {
                        RxChainTaskBindingStrategy::ReuseTask {
                            task_path,
                            os_event_path,
                            timing_source_path,
                            ..
                        } => {
                            task_path != bound_task
                                || os_event_path
                                    .as_ref()
                                    .is_some_and(|bit| row.os_event.as_ref() != Some(bit))
                                || timing_source_path
                                    .as_ref()
                                    .is_some_and(|src| row.timing_source.as_ref() != Some(src))
                        }
                        RxChainTaskBindingStrategy::CreateTask { .. } => true,
                    };
                    if conflict {
                        preview.blockers.push(blocker(
                            "EVENT_ALREADY_BOUND_DIFFERENT_TASK",
                            &event_path,
                            crate::product_message!(
                                "backend.assembly.rx_chain.event_bound_conflict",
                                "event" => &event_path,
                                "task" => bound_task
                            ),
                        ));
                        return None;
                    }
                }
                if let Some(task) = &row.task {
                    push_unique_item(
                        &mut preview.reused,
                        RxChainPlanItem {
                            kind: RxChainItemKind::OsTask,
                            path: task.clone(),
                            file: index.get(task).map(|(f, _)| file_display(ws, f)),
                            detail: None,
                        },
                    );
                }
                if let Some(src) = &row.timing_source {
                    push_unique_item(
                        &mut preview.reused,
                        RxChainPlanItem {
                            kind: RxChainItemKind::TimingSource,
                            path: src.clone(),
                            file: index.get(src).map(|(f, _)| file_display(ws, f)),
                            detail: None,
                        },
                    );
                }
                if let Some(m) = &row.mapping {
                    push_unique_item(
                        &mut preview.reused,
                        RxChainPlanItem {
                            kind: RxChainItemKind::EventToTaskMapping,
                            path: m.clone(),
                            file: index.get(m).map(|(f, _)| file_display(ws, f)),
                            detail: None,
                        },
                    );
                }
            } else {
                // Fail-closed on half-configured / ambiguous RteEventToTaskMapping containers
                // (matching AssemblyChange::Bind): never overwrite user-authored partial mappings,
                // VARIATION-POINT branches, or non-AUTOSAR extension elements.
                let existing_mapping_node = ev_row
                    .and_then(|r| r.mapping.as_ref())
                    .and_then(|m| index.get(m).map(|(f, n)| (f, m.clone(), n)));
                if target.create_rte_inst_name.is_none()
                    && ev_row.is_some_and(|r| r.state == BindingState::Unknown)
                {
                    let report_path = ev_row
                        .and_then(|r| r.mapping.as_deref())
                        .unwrap_or(target.instance_path);
                    preview.blockers.push(blocker(
                        "INSTANCE_MAPPING_AMBIGUOUS",
                        report_path,
                        crate::product_message!(
                            "backend.assembly.mapping.ambiguous_instance_mapping",
                            "path" => report_path
                        ),
                    ));
                    return None;
                }
                if let Some((_, ref m_path, m_node)) = existing_mapping_node
                    && (has_unsafe_mapping_markup(m_node)
                        || ws
                            .snapshot
                            .objects
                            .iter()
                            .any(|o| o.view.path == *m_path && o.unsafe_semantics))
                {
                    preview.blockers.push(blocker(
                        "INSTANCE_MAPPING_AMBIGUOUS",
                        m_path,
                        crate::product_message!(
                            "backend.assembly.mapping.ambiguous_instance_mapping",
                            "path" => m_path
                        ),
                    ));
                    return None;
                }

                let Some(tb) = spec.task_binding_strategy else {
                    preview.blockers.push(blocker(
                        "TIMING_SOURCE_MISSING",
                        &event_path,
                        crate::product_message!(
                            "backend.assembly.rx_chain.timing_source_missing",
                            "task" => target.instance_path,
                            "periodMs" => period_ms.to_string()
                        ),
                    ));
                    return None;
                };
                let binding = match plan_timing_binding(index, projection, ctx, tb, period_ms) {
                    Ok(b) => b,
                    Err(b) => {
                        preview.blockers.push(b);
                        return None;
                    }
                };
                let existing_mapping = existing_mapping_node.map(|(f, m, _)| (f, m));
                if let Some((m_file, m_path)) = &existing_mapping
                    && let Err(lock) = mapping::check_target_writable(ws, *m_file, m_path)
                {
                    preview.blockers.push(lock.into_blocker());
                } else if existing_mapping.is_none()
                    && target.create_rte_inst_name.is_none()
                    && let Err(lock) = mapping::check_target_writable(
                        ws,
                        target.rte_inst_file,
                        target.rte_inst_path,
                    )
                {
                    preview.blockers.push(lock.into_blocker());
                }
                record_binding_plan_items(
                    ws,
                    index,
                    BindingPlanTarget {
                        rte_inst_path: target.rte_inst_path,
                        rte_inst_file: target.rte_inst_file,
                        event_path: &event_path,
                        existing_mapping: existing_mapping.as_ref().map(|(_, p)| p.as_str()),
                    },
                    &binding,
                    preview,
                );
                planned_binding = Some(PlannedEventBinding {
                    event_path,
                    existing_mapping,
                    binding,
                });
            }
        }
        RxChainRunnableStrategy::CreateRunnable {
            runnable_name,
            symbol,
            period_seconds,
        } => {
            let runnable_path = format!("{}/{runnable_name}", target.behavior_path);
            if !valid_name(runnable_name)
                || index.get(&runnable_path).is_some()
                || !c_identifier(symbol)
            {
                preview.blockers.push(blocker(
                    "INVALID_IDENTIFIER",
                    &runnable_path,
                    crate::product_message!("backend.assembly.rx_chain.invalid_identifier", "path" => &runnable_path),
                ));
                return None;
            }
            let Some(period_ms) = crate::integration::milliseconds(period_seconds.trim()) else {
                preview.blockers.push(blocker(
                    "TIMING_PERIOD_INVALID",
                    &runnable_path,
                    crate::product_message!(
                        "backend.assembly.rx_chain.period_invalid",
                        "period" => period_seconds
                    ),
                ));
                return None;
            };
            let Some(tb) = spec.task_binding_strategy else {
                preview.blockers.push(blocker(
                    "TIMING_SOURCE_MISSING",
                    &runnable_path,
                    crate::product_message!(
                        "backend.assembly.rx_chain.timing_source_missing",
                        "task" => target.instance_path,
                        "periodMs" => period_ms.to_string()
                    ),
                ));
                return None;
            };
            let binding = match plan_timing_binding(index, projection, ctx, tb, period_ms) {
                Ok(b) => b,
                Err(b) => {
                    preview.blockers.push(b);
                    return None;
                }
            };
            if target.create_rte_inst_name.is_none()
                && let Err(lock) =
                    mapping::check_target_writable(ws, target.rte_inst_file, target.rte_inst_path)
            {
                preview.blockers.push(lock.into_blocker());
            }
            let event_name = mapping::allocate_unique_child_name(
                index,
                target.behavior_path,
                &format!("Periodic{period_ms}ms_{runnable_name}"),
                "_Event",
            );
            let event_path = format!("{}/{event_name}", target.behavior_path);
            let port_short = port.port_path.rsplit('/').next().unwrap_or("Signal");
            let access_name = format!("R{port_short}");
            let access_xml =
                render_variable_access_xml(&access_name, &port.port_path, &port.data_element_path);
            create_runnable_xml = Some(format!(
                r#"<RUNNABLE-ENTITY><SHORT-NAME>{runnable_name}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><DATA-RECEIVE-POINT-BY-ARGUMENTS>{access_xml}</DATA-RECEIVE-POINT-BY-ARGUMENTS><SYMBOL>{symbol}</SYMBOL></RUNNABLE-ENTITY>"#
            ));
            create_timing_event_xml = Some(format!(
                r#"<TIMING-EVENT><SHORT-NAME>{event_name}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">{runnable_path}</START-ON-EVENT-REF><PERIOD>{}</PERIOD></TIMING-EVENT>"#,
                period_seconds.trim()
            ));
            push_unique_item(
                &mut preview.created,
                RxChainPlanItem {
                    kind: RxChainItemKind::Runnable,
                    path: runnable_path.clone(),
                    file: Some(file_display(ws, target.swc_file)),
                    detail: None,
                },
            );
            push_unique_item(
                &mut preview.created,
                RxChainPlanItem {
                    kind: RxChainItemKind::VariableAccess,
                    path: format!("{runnable_path}/{access_name}"),
                    file: Some(file_display(ws, target.swc_file)),
                    detail: None,
                },
            );
            push_unique_item(
                &mut preview.created,
                RxChainPlanItem {
                    kind: RxChainItemKind::TimingEvent,
                    path: event_path.clone(),
                    file: Some(file_display(ws, target.swc_file)),
                    detail: None,
                },
            );
            record_binding_plan_items(
                ws,
                index,
                BindingPlanTarget {
                    rte_inst_path: target.rte_inst_path,
                    rte_inst_file: target.rte_inst_file,
                    event_path: &event_path,
                    existing_mapping: None,
                },
                &binding,
                preview,
            );
            planned_binding = Some(PlannedEventBinding {
                event_path,
                existing_mapping: None,
                binding,
            });
        }
    }

    Some(PlannedRunnable {
        create_runnable_xml,
        create_timing_event_xml,
        create_var_access,
        planned_binding,
    })
}
