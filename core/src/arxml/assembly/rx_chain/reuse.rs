use super::super::*;
use super::interface_compat::check_interface_compatibility;
use super::reuse_runnable::plan_runnable_strategy;
use super::schedule::{os_task_xml, rte_event_to_task_mapping_xml};
use super::staged::StagedFiles;
use super::types_iface::{
    InterfacePlanTarget, PlannedInterfaceSetup, apply_interface_setup, resolve_or_plan_interface,
};
use super::{
    ChainPlanEnv, blocker, file_display, push_unique_item, render_r_port_xml,
    render_signal_mapping_xml,
};

pub(super) struct ReuseInstanceSpec<'a> {
    pub instance_path: &'a str,
    pub port_strategy: &'a RxChainPortStrategy,
    pub runnable_strategy: &'a RxChainRunnableStrategy,
    pub task_binding_strategy: Option<&'a RxChainTaskBindingStrategy>,
}

pub(super) struct PlannedPort {
    pub port_path: String,
    pub data_element_path: String,
    pub mapping_set_path: String,
    pub iface_setup: Option<PlannedInterfaceSetup>,
    pub create_port_xml: Option<String>,
    pub reuse_port_file: Option<usize>,
}

pub(super) struct ReuseTargetContext<'a, 'doc> {
    pub instance_path: &'a str,
    pub swc_type_path: &'a str,
    pub swc_file: usize,
    pub behavior_node: Node<'a, 'doc>,
    pub behavior_path: &'a str,
    pub rte_inst_file: usize,
    pub rte_inst_path: &'a str,
    pub create_rte_inst_name: Option<&'a str>,
}

fn plan_port_strategy(
    ws: &Workspace,
    env: &ChainPlanEnv<'_, '_>,
    target: &ReuseTargetContext<'_, '_>,
    port_strategy: &RxChainPortStrategy,
    preview: &mut RxSignalChainPreview,
) -> Option<PlannedPort> {
    let index = env.index;
    let projection = env.projection;
    let signal = env.signal;
    match port_strategy {
        RxChainPortStrategy::ReusePort { port_path } => {
            let Some((port_file, port_node)) = index.get(port_path) else {
                preview.blockers.push(blocker(
                    "PORT_NOT_FOUND",
                    port_path,
                    crate::product_message!("backend.assembly.rx_chain.port_not_found", "path" => port_path),
                ));
                return None;
            };
            if !port_node.has_tag_name("R-PORT-PROTOTYPE")
                || parent(port_path) != target.swc_type_path
            {
                preview.blockers.push(blocker(
                    "PORT_NOT_FOUND",
                    port_path,
                    crate::product_message!("backend.assembly.rx_chain.port_not_found", "path" => port_path),
                ));
                return None;
            }
            if port_node
                .descendants()
                .any(|n| n.has_tag_name("QUEUED-RECEIVER-COM-SPEC"))
            {
                preview.blockers.push(blocker(
                    "PORT_QUEUED_UNSUPPORTED",
                    port_path,
                    crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => port_path),
                ));
                return None;
            }
            let nonqueued_specs: Vec<_> = port_node
                .descendants()
                .filter(|n| n.has_tag_name("NONQUEUED-RECEIVER-COM-SPEC"))
                .collect();
            if nonqueued_specs.len() != 1 {
                preview.blockers.push(blocker(
                    "PORT_QUEUED_UNSUPPORTED",
                    port_path,
                    crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => port_path),
                ));
                return None;
            }
            if let Some(htt) = child_text(nonqueued_specs[0], "HANDLE-TIMEOUT-TYPE")
                && htt != "NONE"
            {
                preview.blockers.push(blocker(
                    "RX_TIMEOUT_ACTION_UNSUPPORTED",
                    port_path,
                    crate::product_message!("backend.assembly.rx_chain.timeout_action_unsupported", "path" => port_path),
                ));
                return None;
            }
            let connected = projection.connectors.iter().any(|c| {
                (c.from.context == target.instance_path && c.from.port == *port_path)
                    || (c.to.context == target.instance_path && c.to.port == *port_path)
            });
            let mapped = index
                .by_tag("SENDER-RECEIVER-TO-SIGNAL-MAPPING")
                .iter()
                .chain(index.by_tag("SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"))
                .any(|&(_, m)| {
                    m.descendants().any(|n| {
                        n.has_tag_name("CONTEXT-PORT-REF")
                            && n.text().map(str::trim) == Some(port_path.as_str())
                    })
                });
            if connected || mapped {
                preview.blockers.push(blocker(
                    "PORT_OCCUPIED",
                    port_path,
                    crate::product_message!("backend.assembly.rx_chain.port_occupied", "path" => port_path),
                ));
                return None;
            }
            let Some(iface_path) = child_text(port_node, "REQUIRED-INTERFACE-TREF") else {
                preview.blockers.push(blocker(
                    "PORT_QUEUED_UNSUPPORTED",
                    port_path,
                    crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => port_path),
                ));
                return None;
            };
            let resolved = match check_interface_compatibility(
                index,
                signal,
                &iface_path,
                Some(target.behavior_node),
                port_path,
            ) {
                Ok(r) => r,
                Err(b) => {
                    preview.blockers.push(b);
                    return None;
                }
            };
            let Some((set_file, set_path)) = resolved.mapping_set_path else {
                preview.blockers.push(blocker(
                    "PORT_DATA_TYPE_MISMATCH",
                    port_path,
                    crate::product_message!(
                        "backend.assembly.rx_chain.port_data_type_mismatch",
                        "path" => port_path,
                        "actual" => &resolved.app_type_path,
                        "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
                    ),
                ));
                return None;
            };
            if let Err(lock) = mapping::check_target_writable(ws, port_file, port_path) {
                preview.blockers.push(lock.into_blocker());
            }
            push_unique_item(
                &mut preview.reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::Port,
                    path: port_path.clone(),
                    file: Some(file_display(ws, port_file)),
                    detail: None,
                },
            );
            push_unique_item(
                &mut preview.reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::PortInterface,
                    path: resolved.interface_path.clone(),
                    file: Some(file_display(ws, resolved.interface_file)),
                    detail: None,
                },
            );
            push_unique_item(
                &mut preview.reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::DataType,
                    path: resolved.app_type_path.clone(),
                    file: index
                        .get(&resolved.app_type_path)
                        .map(|(f, _)| file_display(ws, f)),
                    detail: None,
                },
            );
            push_unique_item(
                &mut preview.reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::DataTypeMappingSet,
                    path: set_path.clone(),
                    file: Some(file_display(ws, set_file)),
                    detail: None,
                },
            );
            Some(PlannedPort {
                port_path: port_path.clone(),
                data_element_path: resolved.data_element_path,
                mapping_set_path: set_path,
                iface_setup: None,
                create_port_xml: None,
                reuse_port_file: Some(port_file),
            })
        }
        RxChainPortStrategy::CreatePort {
            port_name,
            interface_path,
        } => {
            let new_port_path = format!("{}/{port_name}", target.swc_type_path);
            if !valid_name(port_name) || index.get(&new_port_path).is_some() {
                preview.blockers.push(blocker(
                    "INVALID_IDENTIFIER",
                    &new_port_path,
                    crate::product_message!("backend.assembly.rx_chain.invalid_identifier", "path" => &new_port_path),
                ));
                return None;
            }
            let setup = match resolve_or_plan_interface(
                ws,
                env,
                InterfacePlanTarget {
                    behavior: Some(target.behavior_node),
                    explicit_interface: interface_path.as_deref(),
                    target_swc_file: target.swc_file,
                    target_swc_pkg: parent(target.swc_type_path),
                },
                preview,
            ) {
                Ok(s) => s,
                Err(b) => {
                    preview.blockers.push(b);
                    return None;
                }
            };
            let port_xml = render_r_port_xml(
                port_name,
                &setup.interface_path,
                &setup.data_element_path,
                env.timeout_s,
                &signal.initial_value,
            );
            push_unique_item(
                &mut preview.created,
                RxChainPlanItem {
                    kind: RxChainItemKind::Port,
                    path: new_port_path.clone(),
                    file: Some(file_display(ws, target.swc_file)),
                    detail: None,
                },
            );
            let data_element_path = setup.data_element_path.clone();
            let mapping_set_path = setup.mapping_set_path.clone();
            Some(PlannedPort {
                port_path: new_port_path,
                data_element_path,
                mapping_set_path,
                iface_setup: Some(setup),
                create_port_xml: Some(port_xml),
                reuse_port_file: None,
            })
        }
    }
}

pub(super) fn plan_reuse_instance(
    ws: &Workspace,
    env: &ChainPlanEnv<'_, '_>,
    spec: ReuseInstanceSpec<'_>,
    staged: &mut StagedFiles<'_>,
    preview: &mut RxSignalChainPreview,
) -> Result<()> {
    let ChainPlanEnv {
        index,
        projection,
        ctx,
        signal,
        timeout_s,
        ..
    } = *env;
    let instance_path = spec.instance_path;
    preview.primary_path = instance_path.to_owned();
    let Some(inst) = projection
        .instances
        .iter()
        .find(|i| i.path == instance_path)
    else {
        preview.blockers.push(blocker(
            "INSTANCE_NOT_FOUND",
            instance_path,
            crate::product_message!("backend.assembly.rx_chain.instance_not_found", "path" => instance_path),
        ));
        return Ok(());
    };
    if inst.composition != ctx.root_composition_path {
        preview.blockers.push(blocker(
            "MULTI_ROOT_AMBIGUOUS",
            &inst.composition,
            crate::product_message!("backend.assembly.mapping.root_composition_required", "path" => &inst.composition),
        ));
        return Ok(());
    }
    let Some(ty) = projection
        .types
        .iter()
        .find(|t| t.path == inst.type_path && t.kind == APPLICATION)
    else {
        preview.blockers.push(blocker(
            "INSTANCE_NOT_FOUND",
            instance_path,
            crate::product_message!("backend.assembly.rx_chain.instance_not_found", "path" => instance_path),
        ));
        return Ok(());
    };

    let Some((swc_file, swc_node)) = index.get(&ty.path) else {
        preview.blockers.push(blocker(
            "INSTANCE_NOT_FOUND",
            &ty.path,
            crate::product_message!("backend.assembly.rx_chain.instance_not_found", "path" => &ty.path),
        ));
        return Ok(());
    };
    push_unique_item(
        &mut preview.reused,
        RxChainPlanItem {
            kind: RxChainItemKind::SwcType,
            path: ty.path.clone(),
            file: Some(file_display(ws, swc_file)),
            detail: None,
        },
    );
    push_unique_item(
        &mut preview.reused,
        RxChainPlanItem {
            kind: RxChainItemKind::SwcInstance,
            path: inst.path.clone(),
            file: Some(inst.file.clone()),
            detail: None,
        },
    );

    let sibling_instances: Vec<String> = ty
        .instances
        .iter()
        .filter(|other| other.as_str() != instance_path)
        .cloned()
        .collect();
    for sibling in &sibling_instances {
        preview.impacts_other_instances.push(RxChainInstanceImpact {
            kind: RxChainImpactKind::SharedSwcTypeInstance,
            instance_path: sibling.clone(),
            object_path: ty.path.clone(),
            reason: crate::product_message!(
                "backend.assembly.rx_chain.impact_shared_type",
                "typePath" => &ty.path
            ),
        });
    }
    if ty.supports_multiple_instantiation == Some(true) || !sibling_instances.is_empty() {
        let others = if sibling_instances.is_empty() {
            ty.path.clone()
        } else {
            sibling_instances.join(", ")
        };
        preview.blockers.push(blocker(
            "MULTI_INSTANCE_DIRECT_SIGNAL_MAPPING_UNSUPPORTED",
            &ty.path,
            crate::product_message!(
                "backend.assembly.rx_chain.multi_instance_blocked",
                "typePath" => &ty.path,
                "otherInstances" => others
            ),
        ));
        return Ok(());
    }

    if let Err(lock) = mapping::check_target_writable(ws, swc_file, &ty.path) {
        preview.blockers.push(lock.into_blocker());
    }
    if let Some((inst_file, _)) = index.get(instance_path)
        && let Err(lock) = mapping::check_target_writable(ws, inst_file, instance_path)
    {
        preview.blockers.push(lock.into_blocker());
    }

    let behaviors: Vec<_> = swc_node
        .descendants()
        .filter(|n| n.has_tag_name("SWC-INTERNAL-BEHAVIOR"))
        .collect();
    if behaviors.len() != 1 {
        preview.blockers.push(blocker(
            "INSTANCE_NOT_FOUND",
            &ty.path,
            crate::product_message!("backend.assembly.rx_chain.instance_not_found", "path" => &ty.path),
        ));
        return Ok(());
    }
    let behavior_node = behaviors[0];
    let behavior_path = path_of(behavior_node);

    let mapping_state = match mapping::inspect_instance_mapping(index, ctx, instance_path) {
        Ok(state) => state,
        Err((path, reason)) => {
            preview
                .blockers
                .push(blocker("INSTANCE_MAPPING_AMBIGUOUS", path, reason));
            return Ok(());
        }
    };
    let instance_short = instance_path.rsplit('/').next().unwrap_or(instance_path);
    let create_ecu_mapping = if let Some((ecu_file, ecu_map_path)) = &mapping_state.ecu_mapping_path
    {
        push_unique_item(
            &mut preview.reused,
            RxChainPlanItem {
                kind: RxChainItemKind::EcuMapping,
                path: ecu_map_path.clone(),
                file: Some(file_display(ws, *ecu_file)),
                detail: None,
            },
        );
        None
    } else {
        let (target_file, target_owner, is_existing_mapping, mapping_path_created, xml) =
            if let Some((f, m_path)) = &ctx.unique_ecu_mapping {
                (
                    *f,
                    m_path.clone(),
                    true,
                    m_path.clone(),
                    mapping::component_iref_xml(&ctx.root_proto_path, instance_path),
                )
            } else {
                let m_name = mapping::allocate_unique_child_name(
                    index,
                    &ctx.system_mapping_path,
                    &format!("{instance_short}ToEcu"),
                    "ToEcu",
                );
                let m_path = format!("{}/{m_name}", ctx.system_mapping_path);
                (
                    ctx.system_mapping_file,
                    ctx.system_mapping_path.clone(),
                    false,
                    m_path,
                    mapping::swc_to_ecu_mapping_xml(
                        &m_name,
                        &ctx.root_proto_path,
                        instance_path,
                        &ctx.ecu_path,
                    ),
                )
            };
        if let Err(lock) = mapping::check_target_writable(ws, target_file, &target_owner) {
            preview.blockers.push(lock.into_blocker());
        }
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::EcuMapping,
                path: mapping_path_created,
                file: Some(file_display(ws, target_file)),
                detail: None,
            },
        );
        Some((target_file, target_owner, is_existing_mapping, xml))
    };

    let (rte_inst_file, rte_inst_path, create_rte_inst_name) =
        if let Some((f, p)) = &mapping_state.rte_instance_path {
            push_unique_item(
                &mut preview.reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::RteInstance,
                    path: p.clone(),
                    file: Some(file_display(ws, *f)),
                    detail: None,
                },
            );
            (*f, p.clone(), None)
        } else {
            if let Err(lock) =
                mapping::check_target_writable(ws, ctx.rte_module_file, &ctx.rte_module_path)
            {
                preview.blockers.push(lock.into_blocker());
            }
            let rte_name = mapping::allocate_unique_child_name(
                index,
                &ctx.rte_module_path,
                instance_short,
                "_Rte",
            );
            let p = format!("{}/{rte_name}", ctx.rte_module_path);
            push_unique_item(
                &mut preview.created,
                RxChainPlanItem {
                    kind: RxChainItemKind::RteInstance,
                    path: p.clone(),
                    file: Some(file_display(ws, ctx.rte_module_file)),
                    detail: None,
                },
            );
            (ctx.rte_module_file, p, Some(rte_name))
        };

    let target_ctx = ReuseTargetContext {
        instance_path,
        swc_type_path: &ty.path,
        swc_file,
        behavior_node,
        behavior_path: &behavior_path,
        rte_inst_file,
        rte_inst_path: &rte_inst_path,
        create_rte_inst_name: create_rte_inst_name.as_deref(),
    };

    let Some(port) = plan_port_strategy(ws, env, &target_ctx, spec.port_strategy, preview) else {
        return Ok(());
    };
    let need_mapping_set_ref = !behavior_node
        .descendants()
        .filter(|n| n.has_tag_name("DATA-TYPE-MAPPING-REF"))
        .any(|n| n.text().map(str::trim) == Some(port.mapping_set_path.as_str()));

    let Some(runnable) = plan_runnable_strategy(ws, env, &target_ctx, &port, &spec, preview) else {
        return Ok(());
    };

    if let Some(ref planned) = runnable.planned_binding {
        let binding = &planned.binding;
        if binding.create_task.is_some()
            && let Some((os_file, os_module)) = &ctx.os_module_path
            && let Err(lock) = mapping::check_target_writable(ws, *os_file, os_module)
        {
            preview.blockers.push(lock.into_blocker());
        }
        for shift in &binding.position_shifts {
            if let Err(lock) = mapping::check_target_writable(ws, shift.file, &shift.mapping_path) {
                preview.blockers.push(lock.into_blocker());
            }
        }
    }
    let need_partition_ref = !mapping_state.partition_mapped;
    if need_partition_ref
        && let Some((part_file, part_path)) = &ctx.ecuc_partition
        && let Err(lock) = mapping::check_target_writable(ws, *part_file, part_path)
    {
        preview.blockers.push(lock.into_blocker());
    }

    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::SignalMapping,
            path: format!(
                "{} -> {}",
                port.port_path, signal.summary.system_signal_path
            ),
            file: Some(file_display(ws, ctx.system_mapping_file)),
            detail: None,
        },
    );

    if !preview.blockers.is_empty() {
        return Ok(());
    }

    if let Some(setup) = &port.iface_setup {
        apply_interface_setup(staged, setup)?;
    }
    if let Some(port_xml) = &port.create_port_xml {
        staged.insert_into_path(swc_file, &ty.path, "PORTS/R-PORT-PROTOTYPE", port_xml)?;
    }
    if let Some(port_file) = port.reuse_port_file {
        staged.update_nonqueued_receiver_com_spec(
            port_file,
            &port.port_path,
            timeout_s,
            &signal.initial_value,
        )?;
    }
    if need_mapping_set_ref {
        let ref_xml = format!(
            r#"<DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">{}</DATA-TYPE-MAPPING-REF>"#,
            port.mapping_set_path
        );
        staged.insert_into_path(
            swc_file,
            &behavior_path,
            "DATA-TYPE-MAPPING-REFS/DATA-TYPE-MAPPING-REF",
            &ref_xml,
        )?;
    }
    if let Some(ev_xml) = &runnable.create_timing_event_xml {
        staged.insert_into_path(swc_file, &behavior_path, "EVENTS/TIMING-EVENT", ev_xml)?;
    }
    if let Some(run_xml) = &runnable.create_runnable_xml {
        staged.insert_into_path(
            swc_file,
            &behavior_path,
            "RUNNABLES/RUNNABLE-ENTITY",
            run_xml,
        )?;
    }
    if let Some((run_path, access_xml)) = &runnable.create_var_access {
        staged.insert_into_path(
            swc_file,
            run_path,
            "DATA-RECEIVE-POINT-BY-ARGUMENTS/VARIABLE-ACCESS",
            access_xml,
        )?;
    }
    if let Some((target_file, target_owner, is_existing, xml)) = &create_ecu_mapping {
        let element = if *is_existing {
            "COMPONENT-IREFS/COMPONENT-IREF"
        } else {
            "SW-MAPPINGS/SWC-TO-ECU-MAPPING"
        };
        staged.insert_into_path(*target_file, target_owner, element, xml)?;
    }
    let sig_map_xml = render_signal_mapping_xml(
        instance_path,
        &ctx.root_proto_path,
        &port.port_path,
        &port.data_element_path,
        &signal.summary.system_signal_path,
    );
    staged.insert_into_path(
        ctx.system_mapping_file,
        &ctx.system_mapping_path,
        "DATA-MAPPINGS/SENDER-RECEIVER-TO-SIGNAL-MAPPING",
        &sig_map_xml,
    )?;
    if let Some(ref planned) = runnable.planned_binding {
        let binding = &planned.binding;
        staged.set_mapping_positions(&binding.position_shifts)?;
        if let Some((task_name, priority)) = &binding.create_task
            && let Some((os_file, os_module)) = &ctx.os_module_path
        {
            staged.insert_into_path(
                *os_file,
                os_module,
                "CONTAINERS/ECUC-CONTAINER-VALUE",
                &os_task_xml(index, task_name, *priority),
            )?;
        }
    }
    if need_partition_ref && let Some((part_file, part_path)) = &ctx.ecuc_partition {
        staged.insert_into_path(
            *part_file,
            part_path,
            "REFERENCE-VALUES/ECUC-INSTANCE-REFERENCE-VALUE",
            &mapping::ecuc_partition_instance_ref_xml(&ctx.root_proto_path, instance_path),
        )?;
    }
    if let Some(rte_name) = &create_rte_inst_name {
        let sub_xml = runnable.planned_binding.as_ref().map(|planned| {
            let map_short = planned
                .event_path
                .rsplit('/')
                .next()
                .unwrap_or("TimingEvent");
            rte_event_to_task_mapping_xml(map_short, &planned.event_path, &planned.binding)
        });
        staged.insert_into_path(
            ctx.rte_module_file,
            &ctx.rte_module_path,
            "CONTAINERS/ECUC-CONTAINER-VALUE",
            &mapping::rte_swc_instance_xml(rte_name, instance_path, sub_xml.as_deref()),
        )?;
    } else if let Some(planned) = &runnable.planned_binding {
        let ev_path = &planned.event_path;
        let existing_mapping = &planned.existing_mapping;
        let binding = &planned.binding;
        if let Some((m_file, m_path)) = existing_mapping {
            staged.update_rte_event_mapping(*m_file, m_path, binding)?;
        } else {
            let map_short = mapping::allocate_unique_child_name(
                index,
                &rte_inst_path,
                ev_path.rsplit('/').next().unwrap_or("TimingEvent"),
                "_Map",
            );
            let map_xml = rte_event_to_task_mapping_xml(&map_short, ev_path, binding);
            staged.insert_into_path(
                rte_inst_file,
                &rte_inst_path,
                "SUB-CONTAINERS/ECUC-CONTAINER-VALUE",
                &map_xml,
            )?;
        }
    }

    Ok(())
}
