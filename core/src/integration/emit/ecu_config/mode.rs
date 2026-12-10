use super::super::c_layout::Item;
use super::super::symbolic_names::name;
use super::super::{
    PlanDescription, PlanDiagnostic, c_layout, com, comm_service, composition, short_name,
};
use super::configuration_data::{
    RuntimeConfigSource, config_callbacks, config_data, init_data, periods, row, values,
};

pub(super) fn append_comm_and_bswm_tables(
    description: &PlanDescription,
    composition: &composition::CompositionContract,
    com: &com::ComRuntimeContract,
    mode: &crate::integration::ModeRuntimeContract,
    source: &mut RuntimeConfigSource,
) -> Result<(), Vec<PlanDiagnostic>> {
    let config = &mut source.private_data;
    let functions = &mut source.private_functions;
    let bus_rows = mode
        .channels
        .iter()
        .filter(|channel| !channel.can_bus)
        .map(|channel| {
            row(&format!(
                "{}, {}",
                name("ComM", "ComMChannel", &channel.channel),
                name("CanIf", "CanIfCtrlCfg", &channel.can_if_controller),
            ))
        })
        .collect::<Vec<_>>();
    if !bus_rows.is_empty() {
        config_data(
            config,
            "Ecu_HostBusSM",
            "static const Ecu_HostBusSM_ChannelConfigType bus_channels[]",
            &bus_rows,
        );
        config_data(
            config,
            "Ecu_HostBusSM",
            "static const Ecu_HostBusSM_ConfigType bus_config",
            &values(&format!("bus_channels, {}u", bus_rows.len())),
        );
    }
    let mut user_modes = Vec::new();
    for user in &mode.users {
        let port = format!("UM_{}", short_name(&user.path));
        let machine = composition
            .mode_machines
            .iter()
            .find(|machine| machine.module == "ComM" && short_name(&machine.publisher.port) == port)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&user.path))?;
        let callback = comm_service::callback_name(&user.path);
        config_callbacks(
            config,
            "ComM",
            &format!("static RTE_ComM_CODE void {callback}(ComM_ModeType mode);\n"),
        );
        functions.push_str(&c_layout::section("RTE_ComM", "Rte", "CODE", true));
        functions.push_str(&format!(
            "static RTE_ComM_CODE void {callback}(ComM_ModeType mode)\n{{\n"
        ));
        // ComMMode is ALPHABETIC_ORDER; ComM_ModeType uses the C API's numeric order.
        for (index, declaration) in [
            "COMM_NO_COMMUNICATION",
            "COMM_SILENT_COMMUNICATION",
            "COMM_FULL_COMMUNICATION",
        ]
        .iter()
        .enumerate()
        {
            let prefix = if index == 0 { "    if" } else { "else if" };
            functions.push_str(&format!(
                "{prefix} (mode == {declaration}) {{\n        (void){}(RTE_MODE_ComMMode_{declaration});\n    }} ",
                machine.switch_symbol
            ));
        }
        functions.push_str(
            "else {\n        /* ComM publishes only declared actual bus modes. */\n    }\n}\n",
        );
        functions.push_str(&c_layout::section("RTE_ComM", "Rte", "CODE", false));
        let channels = comm_service::channels_name(user.handle);
        config_data(
            config,
            "ComM",
            &format!("static const NetworkHandleType {channels}[]"),
            &user
                .channels
                .iter()
                .map(|channel| Item::Value(name("ComM", "ComMChannel", channel)))
                .collect::<Vec<_>>(),
        );
        user_modes.push(row(&format!(
            "{}, {channels}, {}u, &{callback}",
            name("ComM", "ComMUser", &user.path),
            user.channels.len()
        )));
    }
    config_data(
        config,
        "ComM",
        "static const ComM_UserModeConfigType comm_user_modes[]",
        &user_modes,
    );
    let comm_rows = mode
        .channels
        .iter()
        .map(|channel| {
            Ok(row(&format!(
                "{}, {}u, {}, {}",
                name("ComM", "ComMChannel", &channel.channel),
                periods(mode.minimum_full_ms, channel.period_ms, &channel.main_symbol)?,
                if description.diagnostic_transport.is_some()
                    && mode
                        .dcm_connections
                        .values()
                        .any(|configured| configured == &channel.channel)
                {
                    "&Dcm_ComM_NoComModeEntered, &Dcm_ComM_SilentComModeEntered, &Dcm_ComM_FullComModeEntered"
                } else {
                    "NULL_PTR, NULL_PTR, NULL_PTR"
                },
                channel.nm_variant.c_name(),
            )))
        })
        .collect::<Result<Vec<_>, Vec<PlanDiagnostic>>>()?;
    config_data(
        config,
        "ComM",
        "static const ComM_ChannelConfigType comm_channel_config[]",
        &comm_rows,
    );
    let bus = match (bus_rows.is_empty(), mode.network.can_sm.is_empty()) {
        (true, _) => "&CanSM_RequestComMode, &CanSM_GetCurrentComMode",
        (false, true) => "&Ecu_HostBusSM_RequestComMode, &Ecu_HostBusSM_GetCurrentComMode",
        (false, false) => "&Ecu_RequestBusMode, &Ecu_GetBusMode",
    };
    if !bus_rows.is_empty() && !mode.network.can_sm.is_empty() {
        config_callbacks(
            config,
            "Ecu",
            "static RTE_Ecu_CODE Std_ReturnType Ecu_RequestBusMode(NetworkHandleType channel, ComM_ModeType mode);\nstatic RTE_Ecu_CODE Std_ReturnType Ecu_GetBusMode(NetworkHandleType channel, ComM_ModeType *mode);\n",
        );
        functions.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", true));
        functions.push_str(
            r#"static RTE_Ecu_CODE boolean Ecu_UsesCdd(NetworkHandleType channel)
{
    boolean uses_cdd = FALSE;
    for (uint16 i = 0u; i < bus_config.channel_count; ++i) {
        if (bus_config.channels[i].channel == channel) {
            uses_cdd = TRUE;
            break;
        }
    }
    return uses_cdd;
}
static RTE_Ecu_CODE Std_ReturnType Ecu_RequestBusMode(NetworkHandleType channel, ComM_ModeType mode)
{
    return Ecu_UsesCdd(channel) ? Ecu_HostBusSM_RequestComMode(channel, mode) :
        CanSM_RequestComMode(channel, mode);
}
static RTE_Ecu_CODE Std_ReturnType Ecu_GetBusMode(
    NetworkHandleType channel,
    ComM_ModeType *mode)
{
    return Ecu_UsesCdd(channel) ? Ecu_HostBusSM_GetCurrentComMode(channel, mode) :
        CanSM_GetCurrentComMode(channel, mode);
}
"#,
        );
        functions.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", false));
    }
    let nm = if mode.network.can_nm.is_empty() {
        "NULL_PTR"
    } else {
        config_data(
            config,
            "ComM",
            "static const ComM_NmFunctionsType comm_nm",
            &values("&Nm_PassiveStartUp, &Nm_NetworkRequest, &Nm_NetworkRelease"),
        );
        "&comm_nm"
    };
    init_data(
        config,
        "ComM",
        "static const ComM_ConfigType comm_config",
        &values(&format!(
            "comm_channel_config, {}u, comm_user_modes, {}u, {bus}, {nm}",
            comm_rows.len(),
            mode.users.len(),
        )),
    );
    let bswm_channels = mode
        .channels
        .iter()
        .map(|channel| Item::Value(name("ComM", "ComMChannel", &channel.channel)))
        .collect::<Vec<_>>();
    config_data(
        config,
        "BswM",
        "static const NetworkHandleType bswm_comm_channels[]",
        &bswm_channels,
    );
    let bswm_actions = if bus_rows.is_empty() {
        "NULL_PTR, NULL_PTR"
    } else {
        "&Ecu_BswMAction, &Ecu_HostBusSM_QueueModePublication"
    };
    init_data(
        config,
        "BswM",
        "static const BswM_ConfigType bswm_config",
        &values(&format!(
            "bswm_comm_channels, {}u, {bswm_actions}",
            bswm_channels.len()
        )),
    );
    let main_functions = [
        (
            &com.receive_main.symbol,
            "Com",
            "Ecu_ComMainFunctionRx();".to_owned(),
        ),
        (
            &com.transmit_main.symbol,
            "Com",
            "Ecu_ComMainFunctionTx();".to_owned(),
        ),
    ]
    .into_iter()
    .chain(mode.channels.iter().map(|channel| {
        (
            &channel.main_symbol,
            "ComM",
            format!(
                "(void)ComM_RunChannel({});",
                name("ComM", "ComMChannel", &channel.channel),
            ),
        )
    }));
    let public_functions = &mut source.public_functions;
    for (symbol, scope, body) in main_functions {
        let function =
            c_layout::short_function(&format!("RTE_{scope}_CODE void {symbol}(void)"), &body);
        c_layout::begin_section(public_functions, &format!("RTE_{scope}"), "Rte", "CODE");
        public_functions.push_str(&format!(
            r#"{function}
{stop_code}"#,
            stop_code = c_layout::section(&format!("RTE_{scope}"), "Rte", "CODE", false)
        ));
    }
    // SWS_CanTp_00229 timeouts reach the HostBatch receipt through the
    // standard runtime callout (DetReportRuntimeErrorCallout), not a CanTp hook.
    config_data(
        config,
        "Det",
        "static const Det_ErrorHookType det_runtime_callouts[1]",
        &values("&Ecu_DetRuntimeCallout"),
    );
    init_data(
        config,
        "Det",
        "static const Det_ConfigType det_config",
        &values("NULL_PTR, 0u, det_runtime_callouts, 1u"),
    );
    Ok(())
}

pub(super) fn append_bswm_action_and_startup(
    mode: &crate::integration::ModeRuntimeContract,
    config: &mut String,
) -> Result<(), Vec<PlanDiagnostic>> {
    config.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", true));
    let cdd: Vec<_> = mode
        .channels
        .iter()
        .filter(|channel| !channel.can_bus)
        .collect();
    if cdd.is_empty() {
        config.push_str(
            r#"static RTE_Ecu_CODE Std_ReturnType Ecu_StartCommunication(void)
{
    for (uint16 i = 0u; i < COMM_CHANNEL_CAPACITY; ++i) {
        ComM_CommunicationAllowed(bswm_comm_channels[i], TRUE);
    }
    return E_OK;
}
"#,
        );
        config.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", false));
        return Ok(());
    }
    if cdd.len() == 1 && mode.network.can_sm.is_empty() {
        // The validated callout text contains the complete preconfigured arguments.
        config.push_str(&format!(
            r#"static RTE_Ecu_CODE Std_ReturnType Ecu_BswMAction(NetworkHandleType channel,
                                                  ComM_ModeType requested)
{{
    Std_ReturnType result;
    if (channel != {}) {{
        return E_NOT_OK;
    }}
    switch (requested) {{
"#,
            name("ComM", "ComMChannel", &cdd[0].channel)
        ));
        for rule in &mode.rules {
            config.push_str(&format!(
                "        case {}u:\n            result = {};\n            break;\n",
                rule.mode, rule.callout
            ));
        }
        config.push_str(
            r#"        default:
            result = E_NOT_OK;
            break;
    }
    return result;
}
"#,
        );
    } else {
        // The validator requires the same three confirmation actions for each channel.
        // The controller argument is taken from their validated symbolic binding.
        config.push_str(
            r#"static RTE_Ecu_CODE Std_ReturnType Ecu_BswMAction(NetworkHandleType channel,
                                                  ComM_ModeType requested)
{
    Std_ReturnType result = E_OK;
    switch (requested) {
        case COMM_NO_COMMUNICATION:
        case COMM_SILENT_COMMUNICATION:
        case COMM_FULL_COMMUNICATION:
            for (uint16 index = 0u; index < bus_config.channel_count; ++index) {
                if (bus_config.channels[index].channel == channel) {
                    result = Ecu_HostBusSM_ConfirmControllerMode(
                        channel, bus_config.channels[index].controller, requested);
                    break;
                }
            }
            break;
        default:
            result = E_NOT_OK;
            break;
    }
    return result;
}
"#,
        );
    }
    let mut startup_users = std::collections::BTreeSet::new();
    for channel in cdd {
        let user = mode
            .users
            .iter()
            .find(|user| user.channels.contains(&channel.channel))
            .ok_or_else(|| PlanDiagnostic::plan_premise(&channel.channel))?;
        startup_users.insert(user.path.as_str());
    }
    let users = startup_users
        .into_iter()
        .map(|user| Item::Value(name("ComM", "ComMUser", user)))
        .collect::<Vec<_>>();
    config.push_str("static RTE_Ecu_CODE Std_ReturnType Ecu_StartCommunication(void)\n{\n");
    let startup = c_layout::initializer("const ComM_UserHandleType starter_users[]", "", &users);
    for line in startup.lines() {
        config.push_str(&format!("    {line}\n"));
    }
    config.push_str(
        r#"    Std_ReturnType result = E_OK;
    for (uint16 i = 0u; i < COMM_CHANNEL_CAPACITY; ++i) {
        ComM_CommunicationAllowed(bswm_comm_channels[i], TRUE);
    }
    for (uint16 i = 0u;
         (i < (sizeof(starter_users) / sizeof(starter_users[0]))) && (result == E_OK);
         ++i) {
        result = ComM_RequestComMode(starter_users[i], COMM_FULL_COMMUNICATION);
    }
    if (result == E_OK) {
        for (uint16 i = 0u; i < bus_config.channel_count; ++i) {
            (void)ComM_RunChannel(bus_config.channels[i].channel);
        }
        Can_MainFunction_Mode();
        for (uint16 i = 0u; (i < bus_config.channel_count) && (result == E_OK); ++i) {
            Can_ControllerStateType actual = CAN_CS_UNINIT;
            result = CanIf_GetControllerMode(bus_config.channels[i].controller, &actual);
            if (actual != CAN_CS_STARTED) {
                result = E_NOT_OK;
            }
        }
    }
    return result;
}
"#,
    );
    config.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", false));
    Ok(())
}
