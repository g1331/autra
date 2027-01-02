//! ECU configuration and integration sources from the selected plan; applications remain caller owned.

mod adc;
mod cantrcv;
mod communication;
mod configuration_data;
mod dem;
mod det;
mod diagnostic;
mod dio;
mod ecum;
mod fim;
mod gpt;
mod headers;
mod iohwab;
mod lifecycle;
mod lin;
mod mode;
mod network_management;
mod persistence;
mod pwm;
mod watchdog;
mod xcp;

use super::{PlanDiagnostic, ValidatedIntegrationPlan, outputs, symbolic_names};
use crate::target::BuildTarget;
use communication::{
    build_signal_and_gateway_routes, emit_host_frame_policy, emit_post_build_modules,
    init_runtime_config_and_can,
};
use diagnostic::append_diagnostic_transport_config;
use headers::{emit_os_and_cfg_headers, emit_rte_and_dcm_headers, emit_schm_and_target_headers};
use lifecycle::{append_stack_lifecycle, emit_schm_main_and_package_outputs};
use mode::{append_bswm_action_and_startup, append_comm_and_bswm_tables};

pub(in crate::integration) fn files(
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
    delivery_mode: crate::arxml::DeliveryMode,
) -> Result<(outputs::EcuFiles, String), Vec<PlanDiagnostic>> {
    let description = plan.description();
    let composition = description.ecu_composition()?;
    let com = description.ecu_com()?;
    let authentication_group = composition.authentication_modes()?.group.as_ref();
    let communication = description.ecu_communication()?;
    let mode = description.ecu_mode()?;
    let symbolic = symbolic_names::Names::new(description)?;
    let mut outputs = outputs::EcuOutputs::new_for_mode(
        target,
        delivery_mode,
        outputs::OptionalModules {
            // mode inspection requires BswMDcmEnabled exactly for CommunicationControl.
            bswm_dcm: description
                .diagnostic_transport
                .as_ref()
                .is_some_and(|tp| tp.uds.control.subnets != 0),
            xcp: description.xcp.is_some(),
            dem: description.dem.is_some(),
            fim: description.dem.as_ref().is_some_and(|d| d.fim.is_some()),
            gpt: description.gpt.is_some(),
            ecum: description.ecum.is_some(),
            persistence: description.persistence.is_some(),
            wdg: description.watchdog.wdg.is_some(),
            wdg_if: description.watchdog.wdg_if.is_some(),
            wdg_m: description.watchdog.wdg_m.is_some(),
            cantrcv: description.cantrcv.is_some(),
            dio: description.dio.is_some(),
            adc: description.adc.is_some(),
            pwm: description.pwm.is_some(),
            iohwab: description.iohwab.is_some(),
            lin: description.lin.lin.is_some(),
            lin_trcv: description.lin.lin_trcv.is_some(),
            lin_if: description.lin.lin_if.is_some(),
            lin_sm: description.lin.lin_sm.is_some(),
            can_sm: !mode.network.can_sm.is_empty(),
            can_nm: !mode.network.can_nm.is_empty(),
            osek_nm: !mode.network.osek_nm.is_empty(),
        },
    )?;
    outputs.set_project(super::short_name(&composition.composition));

    det::emit(
        description.det_notifications()?,
        delivery_mode,
        &mut outputs,
    )?;
    emit_rte_and_dcm_headers(
        plan,
        composition,
        communication,
        authentication_group,
        &symbolic,
        delivery_mode,
        &mut outputs,
    )?;
    let os = emit_os_and_cfg_headers(
        description,
        communication,
        mode,
        &symbolic,
        delivery_mode,
        &mut outputs,
    )?;
    emit_schm_and_target_headers(
        description,
        composition,
        com,
        mode,
        &os,
        delivery_mode,
        &mut outputs,
    )?;

    if let Some(config) = &description.dem {
        dem::emit(config, composition, &mut outputs)?;
    }
    if let Some(config) = &description.gpt {
        gpt::emit(config, &description.schedule.timing.counters, &mut outputs)?;
    }
    if let Some(config) = &description.ecum {
        ecum::emit(
            config,
            description.persistence.is_some(),
            delivery_mode.is_config_only(),
            &mut outputs,
        )?;
    }
    watchdog::emit(&description.watchdog, &mut outputs)?;
    if let Some(config) = &description.cantrcv {
        cantrcv::emit(config, description.ecum.is_some(), &mut outputs)?;
    }
    if let Some(config) = &description.dio {
        dio::emit(config, &mut outputs)?;
    }
    if let Some(config) = &description.adc {
        adc::emit(config, &mut outputs)?;
    }
    if let Some(config) = &description.pwm {
        pwm::emit(config, &mut outputs)?;
    }
    if let Some(config) = &description.iohwab {
        iohwab::emit(
            config,
            composition,
            description.dio.is_some(),
            description.adc.is_some(),
            description.pwm.is_some(),
            &mut outputs,
        )?;
    }
    if !description.lin.is_empty() {
        lin::emit(&description.lin, description.ecum.is_some(), &mut outputs)?;
    }
    emit_crc_config(plan, &mut outputs)?;
    persistence::emit(
        description.persistence.as_ref(),
        description.storage_lower.as_ref(),
        description.dem.as_ref(),
        description.ecum.is_some(),
        delivery_mode,
        &mut outputs,
    )?;
    let mut config = init_runtime_config_and_can(description, composition, communication);
    let mut routing =
        build_signal_and_gateway_routes(description, com, delivery_mode, &mut config)?;
    append_diagnostic_transport_config(description, mode, &symbolic, &mut routing, &mut config)?;
    if let Some(xcp) = &description.xcp {
        xcp::emit(description, xcp, &mut routing, &mut outputs)?;
    }
    network_management::emit(description, mode, &mut routing, &mut config, &mut outputs)?;
    emit_post_build_modules(
        description,
        &symbolic,
        delivery_mode,
        &mut routing,
        &mut outputs,
    )?;
    if !delivery_mode.is_config_only() {
        append_comm_and_bswm_tables(description, composition, com, mode, &mut config)?;
        append_bswm_action_and_startup(mode, &mut config.private_functions)?;
        append_stack_lifecycle(description, com, &mut config)?;
        emit_host_frame_policy(description, composition, communication, &mut outputs)?;
    }
    let readme = emit_schm_main_and_package_outputs(
        plan,
        (target, delivery_mode),
        composition,
        communication,
        authentication_group,
        config,
        &mut outputs,
    )?;
    Ok((outputs.finish()?, readme))
}

fn failure() -> Vec<PlanDiagnostic> {
    vec![PlanDiagnostic::dependency(
        "ECU_SOURCE_CLOSURE",
        crate::product_message!("backend.integration.composition.consumer_unsupported"),
        crate::product_message!("backend.integration.composition.repair_contract"),
    )]
}

fn emit_crc_config(
    plan: &ValidatedIntegrationPlan,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    use super::c_layout;
    let mut header = c_layout::banner("Includes");
    header.push_str("#include \"Crc_Version.h\"\n");
    header.push_str(&c_layout::banner("Version Checks"));
    header.push_str(&c_layout::release_check(
        "Crc_Cfg.h",
        "Crc_Version.h",
        "CRC",
    ));
    header.push_str(&c_layout::banner("Public Macros"));
    header.push_str("#define CRC_TABLE 1u /**< Two four-bit table lookups per byte. */\n");
    header.push_str("#define CRC_RUNTIME 2u /**< Eight polynomial steps per byte. */\n");
    for (parameter, prefix) in crate::definitions::CRC_MODES {
        let mode = if plan.crc_runtime_modes.contains(prefix) {
            "CRC_RUNTIME"
        } else {
            "CRC_TABLE"
        };
        header.push_str(&format!(
            "#define {prefix}_MODE {mode} /**< Pre-compile selection for {parameter}. */\n"
        ));
    }
    outputs.emit(
        outputs::ECU,
        "include/Crc_Cfg.h",
        c_layout::header("CRC_CFG_H", &header),
    )
}
