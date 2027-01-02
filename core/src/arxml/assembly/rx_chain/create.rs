use super::super::*;
use super::schedule::{os_task_xml, plan_timing_binding, rte_event_to_task_mapping_xml};
use super::staged::StagedFiles;
use super::types_iface::{InterfacePlanTarget, apply_interface_setup, resolve_or_plan_interface};
use super::{
    BindingPlanTarget, ChainPlanEnv, blocker, c_identifier, file_display, find_package_files,
    push_unique_item, record_binding_plan_items, render_r_port_xml, render_signal_mapping_xml,
    render_variable_access_xml, select_target_package_file,
};

pub(super) struct CreateSwcSpec<'a> {
    pub package_path: Option<&'a str>,
    pub target_file: Option<&'a str>,
    pub type_name: &'a str,
    pub composition: &'a str,
    pub instance_name: &'a str,
    pub port_name: &'a str,
    pub runnable_name: &'a str,
    pub symbol: &'a str,
    pub period_seconds: &'a str,
    pub task_binding_strategy: &'a RxChainTaskBindingStrategy,
}

pub(super) fn plan_create_swc(
    ws: &Workspace,
    env: &ChainPlanEnv<'_, '_>,
    spec: CreateSwcSpec<'_>,
    staged: &mut StagedFiles<'_>,
    preview: &mut RxSignalChainPreview,
) -> Result<()> {
    let ChainPlanEnv {
        docs,
        index,
        projection,
        ctx,
        signal,
        timeout_s,
    } = *env;
    let CreateSwcSpec {
        package_path,
        target_file,
        type_name,
        composition,
        instance_name,
        port_name,
        runnable_name,
        symbol,
        period_seconds,
        task_binding_strategy,
    } = spec;
    if composition != ctx.root_composition_path {
        preview.blockers.push(blocker(
            "MULTI_ROOT_AMBIGUOUS",
            composition,
            crate::product_message!("backend.assembly.mapping.root_composition_required", "path" => composition),
        ));
        return Ok(());
    }
    let Some((comp_file, _)) = index.get(composition) else {
        preview.blockers.push(blocker(
            "MULTI_ROOT_AMBIGUOUS",
            composition,
            crate::product_message!("backend.assembly.mapping.root_composition_required", "path" => composition),
        ));
        return Ok(());
    };
    if let Err(lock) = mapping::check_target_writable(ws, comp_file, composition) {
        preview.blockers.push(lock.into_blocker());
    }

    let pkg = package_path.unwrap_or_else(|| {
        if !find_package_files(docs, "/Application").is_empty() {
            "/Application"
        } else {
            parent(composition)
        }
    });
    let swc_file = match select_target_package_file(ws, docs, pkg, target_file, true) {
        Ok(f) => f,
        Err(b) => {
            preview.blockers.push(b);
            return Ok(());
        }
    };

    let swc_path = format!("{pkg}/{type_name}");
    let instance_path = format!("{composition}/{instance_name}");
    preview.primary_path = instance_path.clone();

    for (ok, path) in [
        (
            valid_name(type_name) && index.get(&swc_path).is_none(),
            swc_path.clone(),
        ),
        (
            valid_name(instance_name) && index.get(&instance_path).is_none(),
            instance_path.clone(),
        ),
        (valid_name(port_name), format!("{swc_path}/{port_name}")),
        (
            valid_name(runnable_name),
            format!("{swc_path}/Behavior/{runnable_name}"),
        ),
        (c_identifier(symbol), symbol.to_owned()),
    ] {
        if !ok {
            preview.blockers.push(blocker(
                "INVALID_IDENTIFIER",
                &path,
                crate::product_message!("backend.assembly.rx_chain.invalid_identifier", "path" => &path),
            ));
            return Ok(());
        }
    }

    let Some(period_ms) = crate::integration::milliseconds(period_seconds.trim()) else {
        preview.blockers.push(blocker(
            "TIMING_PERIOD_INVALID",
            &swc_path,
            crate::product_message!(
                "backend.assembly.rx_chain.period_invalid",
                "period" => period_seconds
            ),
        ));
        return Ok(());
    };

    let binding =
        match plan_timing_binding(index, projection, ctx, task_binding_strategy, period_ms) {
            Ok(b) => b,
            Err(b) => {
                preview.blockers.push(b);
                return Ok(());
            }
        };

    let setup = match resolve_or_plan_interface(
        ws,
        env,
        InterfacePlanTarget {
            behavior: None,
            explicit_interface: None,
            target_swc_file: swc_file,
            target_swc_pkg: pkg,
        },
        preview,
    ) {
        Ok(s) => s,
        Err(b) => {
            preview.blockers.push(b);
            return Ok(());
        }
    };

    let (ecu_file, ecu_owner, ecu_is_existing, ecu_path_created, ecu_xml) =
        if let Some((f, m_path)) = &ctx.unique_ecu_mapping {
            (
                *f,
                m_path.clone(),
                true,
                m_path.clone(),
                mapping::component_iref_xml(&ctx.root_proto_path, &instance_path),
            )
        } else {
            let m_name = mapping::allocate_unique_child_name(
                index,
                &ctx.system_mapping_path,
                &format!("{instance_name}ToEcu"),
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
                    &instance_path,
                    &ctx.ecu_path,
                ),
            )
        };
    if let Err(lock) = mapping::check_target_writable(ws, ecu_file, &ecu_owner) {
        preview.blockers.push(lock.into_blocker());
    }
    if let Err(lock) = mapping::check_target_writable(ws, ctx.rte_module_file, &ctx.rte_module_path)
    {
        preview.blockers.push(lock.into_blocker());
    }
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
    if let Some((part_file, part_path)) = &ctx.ecuc_partition
        && let Err(lock) = mapping::check_target_writable(ws, *part_file, part_path)
    {
        preview.blockers.push(lock.into_blocker());
    }

    let port_path = format!("{swc_path}/{port_name}");
    let behavior_path = format!("{swc_path}/Behavior");
    let runnable_path = format!("{behavior_path}/{runnable_name}");
    let event_name = format!("Periodic{period_ms}ms");
    let event_path = format!("{behavior_path}/{event_name}");
    let access_name = format!("R{port_name}");
    let access_path = format!("{runnable_path}/{access_name}");
    let rte_inst_name =
        mapping::allocate_unique_child_name(index, &ctx.rte_module_path, instance_name, "_Rte");
    let rte_inst_path = format!("{}/{rte_inst_name}", ctx.rte_module_path);

    let swc_file_disp = file_display(ws, swc_file);
    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::SwcType,
            path: swc_path.clone(),
            file: Some(swc_file_disp.clone()),
            detail: None,
        },
    );
    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::SwcInstance,
            path: instance_path.clone(),
            file: Some(file_display(ws, comp_file)),
            detail: None,
        },
    );
    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::Port,
            path: port_path.clone(),
            file: Some(swc_file_disp.clone()),
            detail: None,
        },
    );
    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::Runnable,
            path: runnable_path.clone(),
            file: Some(swc_file_disp.clone()),
            detail: None,
        },
    );
    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::VariableAccess,
            path: access_path,
            file: Some(swc_file_disp.clone()),
            detail: None,
        },
    );
    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::TimingEvent,
            path: event_path.clone(),
            file: Some(swc_file_disp),
            detail: None,
        },
    );
    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::EcuMapping,
            path: ecu_path_created,
            file: Some(file_display(ws, ecu_file)),
            detail: None,
        },
    );
    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::RteInstance,
            path: rte_inst_path.clone(),
            file: Some(file_display(ws, ctx.rte_module_file)),
            detail: None,
        },
    );
    record_binding_plan_items(
        ws,
        index,
        BindingPlanTarget {
            rte_inst_path: &rte_inst_path,
            rte_inst_file: ctx.rte_module_file,
            event_path: &event_path,
            existing_mapping: None,
        },
        &binding,
        preview,
    );
    push_unique_item(
        &mut preview.created,
        RxChainPlanItem {
            kind: RxChainItemKind::SignalMapping,
            path: format!("{} -> {}", port_path, signal.summary.system_signal_path),
            file: Some(file_display(ws, ctx.system_mapping_file)),
            detail: None,
        },
    );

    if !preview.blockers.is_empty() {
        return Ok(());
    }

    apply_interface_setup(staged, &setup)?;

    let r_port_xml = render_r_port_xml(
        port_name,
        &setup.interface_path,
        &setup.data_element_path,
        timeout_s,
        &signal.initial_value,
    );
    let access_xml = render_variable_access_xml(&access_name, &port_path, &setup.data_element_path);
    let swc_xml = format!(
        r#"<APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>{type_name}</SHORT-NAME><PORTS>{r_port_xml}</PORTS><INTERNAL-BEHAVIORS><SWC-INTERNAL-BEHAVIOR><SHORT-NAME>Behavior</SHORT-NAME><DATA-TYPE-MAPPING-REFS><DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">{}</DATA-TYPE-MAPPING-REF></DATA-TYPE-MAPPING-REFS><EVENTS><TIMING-EVENT><SHORT-NAME>{event_name}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">{runnable_path}</START-ON-EVENT-REF><PERIOD>{}</PERIOD></TIMING-EVENT></EVENTS><RUNNABLES><RUNNABLE-ENTITY><SHORT-NAME>{runnable_name}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><DATA-RECEIVE-POINT-BY-ARGUMENTS>{access_xml}</DATA-RECEIVE-POINT-BY-ARGUMENTS><SYMBOL>{symbol}</SYMBOL></RUNNABLE-ENTITY></RUNNABLES><SUPPORTS-MULTIPLE-INSTANTIATION>false</SUPPORTS-MULTIPLE-INSTANTIATION></SWC-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS></APPLICATION-SW-COMPONENT-TYPE>"#,
        setup.mapping_set_path,
        period_seconds.trim(),
    );
    staged.insert_into_path(
        swc_file,
        pkg,
        "ELEMENTS/APPLICATION-SW-COMPONENT-TYPE",
        &swc_xml,
    )?;

    let proto_xml = format!(
        r#"<SW-COMPONENT-PROTOTYPE><SHORT-NAME>{instance_name}</SHORT-NAME><TYPE-TREF DEST="{APPLICATION}">{swc_path}</TYPE-TREF></SW-COMPONENT-PROTOTYPE>"#
    );
    staged.insert_into_path(
        comp_file,
        composition,
        "COMPONENTS/SW-COMPONENT-PROTOTYPE",
        &proto_xml,
    )?;

    let ecu_element = if ecu_is_existing {
        "COMPONENT-IREFS/COMPONENT-IREF"
    } else {
        "SW-MAPPINGS/SWC-TO-ECU-MAPPING"
    };
    staged.insert_into_path(ecu_file, &ecu_owner, ecu_element, &ecu_xml)?;

    let sig_map_xml = render_signal_mapping_xml(
        &instance_path,
        &ctx.root_proto_path,
        &port_path,
        &setup.data_element_path,
        &signal.summary.system_signal_path,
    );
    staged.insert_into_path(
        ctx.system_mapping_file,
        &ctx.system_mapping_path,
        "DATA-MAPPINGS/SENDER-RECEIVER-TO-SIGNAL-MAPPING",
        &sig_map_xml,
    )?;

    staged.set_mapping_positions(&binding.position_shifts)?;
    if let Some((part_file, part_path)) = &ctx.ecuc_partition {
        staged.insert_into_path(
            *part_file,
            part_path,
            "REFERENCE-VALUES/ECUC-INSTANCE-REFERENCE-VALUE",
            &mapping::ecuc_partition_instance_ref_xml(&ctx.root_proto_path, &instance_path),
        )?;
    }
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

    let map_xml = rte_event_to_task_mapping_xml(&event_name, &event_path, &binding);
    staged.insert_into_path(
        ctx.rte_module_file,
        &ctx.rte_module_path,
        "CONTAINERS/ECUC-CONTAINER-VALUE",
        &mapping::rte_swc_instance_xml(&rte_inst_name, &instance_path, Some(&map_xml)),
    )?;

    Ok(())
}
