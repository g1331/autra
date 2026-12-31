//! Emit the validated EcuM configuration header and post-build configuration table.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::ecum::{EcuMContract, EcuMShutdownTarget};

pub(super) fn emit(
    config: &EcuMContract,
    has_persistence: bool,
    config_only: bool,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "ECUM_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_EcuM_00108: EcuMDevErrorDetect.",
        ),
        (
            "ECUM_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_EcuM_00133: EcuMVersionInfoApi.",
        ),
        (
            "ECUM_MAIN_FUNCTION_PERIOD_MS",
            &format!("{}u", config.main_function_period_ms),
            "ECUC_EcuM_00121: EcuMMainFunctionPeriod in milliseconds.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let mut handles = Vec::new();
    for src in &config.wakeup_sources {
        handles.push((
            symbolic_names::name("EcuM", "EcuMWakeupSource", &src.path),
            format!("(UINT32_C(1) << {}u)", src.id),
        ));
    }
    for mode in &config.sleep_modes {
        handles.push((
            symbolic_names::name("EcuM", "EcuMSleepMode", &mode.path),
            format!("{}u", mode.id),
        ));
    }
    for mode in &config.reset_modes {
        handles.push((
            symbolic_names::name("EcuM", "EcuMResetMode", &mode.path),
            format!("{}u", mode.id),
        ));
    }
    for user in &config.users {
        handles.push((
            symbolic_names::name("EcuM", "EcuMFlexUserConfig", &user.path),
            format!("{}u", user.id),
        ));
    }
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated EcuM symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let wire_persistence = has_persistence && !config_only;
    let mut header_funcs = String::new();
    if wire_persistence {
        header_funcs.push_str(&format!(
            r#"{banner}{code_start}/** Initialize Fee, Fls, NvM, and Dem storage during EcuM_StartupTwo.
 * @par Return
 * None.
 * Preconditions: EcuM_Init completed and SchM timing is active.
 * Context: EcuM_StartupTwo callout outside ECUM_STATE.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE void Ecu_PersistenceStartupTwo(void);
{code_stop}"#,
            banner = c_layout::banner("Public Functions & Callbacks"),
            code_start = c_layout::section("ECUM", "EcuM", "CODE", true),
            code_stop = c_layout::section("ECUM", "EcuM", "CODE", false),
        ));
    }

    let header_body = format!(
        r#"{includes}#include "EcuM.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable EcuM configuration. */
extern const ECUM_SEC_CONFIG_DATA EcuM_ConfigType EcuM_Config;
{config_stop}{header_funcs}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("EcuM_Cfg.h", "EcuM.h", "ECUM")
            + &c_layout::release_check("EcuM_Cfg.h", "EcuM_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start = c_layout::section("ECUM", "EcuM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("ECUM", "EcuM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "include/EcuM_Cfg.h",
        format!(
            "/** @file Generated EcuM pre-compile configuration and symbolic handles. */\n{}",
            c_layout::header("ECUM_CFG_H", &header_body)
        ),
    )?;

    let has_comm_wakeup = config
        .wakeup_sources
        .iter()
        .any(|src| src.comm_channel.is_some());
    let mut extra_includes = String::new();
    let mut extra_checks = String::new();
    if has_comm_wakeup {
        extra_includes.push_str("#include \"ComM_EcuM.h\"\n");
        extra_checks.push_str(&c_layout::release_check(
            "EcuM_PBcfg.c",
            "ComM_EcuM.h",
            "COMM",
        ));
    }

    let mut private_data = String::new();
    let (users_expr, users_count) = if config.users.is_empty() {
        ("NULL_PTR".to_owned(), 0usize)
    } else {
        let rows: Vec<c_layout::Item> = config
            .users
            .iter()
            .map(|user| {
                c_layout::Item::Row(vec![
                    format!("{}u", user.id),
                    if user.godown_allowed { "TRUE" } else { "FALSE" }.into(),
                ])
            })
            .collect();
        private_data.push_str(&c_layout::labeled_initializer(
            &format!(
                "static const ECUM_SEC_CONFIG_DATA EcuM_UserConfigType ecum_users[{}u]",
                config.users.len()
            ),
            "",
            &rows,
            &["user_id", "godown_allowed"],
        ));
        private_data.push('\n');
        ("ecum_users".to_owned(), config.users.len())
    };
    let (sleep_expr, sleep_count) = if config.sleep_modes.is_empty() {
        ("NULL_PTR".to_owned(), 0usize)
    } else {
        let items: Vec<c_layout::Item> = config
            .sleep_modes
            .iter()
            .map(|m| c_layout::Item::Value(format!("{}u", m.id)))
            .collect();
        private_data.push_str(&c_layout::initializer(
            &format!(
                "static const ECUM_SEC_CONFIG_DATA EcuM_ShutdownModeType ecum_sleep_modes[{}u]",
                config.sleep_modes.len()
            ),
            "",
            &items,
        ));
        private_data.push('\n');
        ("ecum_sleep_modes".to_owned(), config.sleep_modes.len())
    };
    let (reset_expr, reset_count) = if config.reset_modes.is_empty() {
        ("NULL_PTR".to_owned(), 0usize)
    } else {
        let items: Vec<c_layout::Item> = config
            .reset_modes
            .iter()
            .map(|m| c_layout::Item::Value(format!("{}u", m.id)))
            .collect();
        private_data.push_str(&c_layout::initializer(
            &format!(
                "static const ECUM_SEC_CONFIG_DATA EcuM_ShutdownModeType ecum_reset_modes[{}u]",
                config.reset_modes.len()
            ),
            "",
            &items,
        ));
        private_data.push('\n');
        ("ecum_reset_modes".to_owned(), config.reset_modes.len())
    };
    let (wk_expr, wk_count) = if config.wakeup_sources.is_empty() {
        ("NULL_PTR".to_owned(), 0usize)
    } else {
        let rows: Vec<c_layout::Item> = config
            .wakeup_sources
            .iter()
            .map(|src| {
                let (has_ch, ch_id) = match src.comm_channel {
                    Some(id) => ("TRUE", id),
                    None => ("FALSE", 0u8),
                };
                c_layout::Item::Row(vec![
                    format!("(UINT32_C(1) << {}u)", src.id),
                    format!("{}u", src.validation_timeout_cycles),
                    if src.polling { "TRUE" } else { "FALSE" }.into(),
                    has_ch.into(),
                    format!("{ch_id}u"),
                ])
            })
            .collect();
        private_data.push_str(&c_layout::labeled_initializer(
            &format!(
                "static const ECUM_SEC_CONFIG_DATA EcuM_WakeupSourceConfigType ecum_wakeup_sources[{}u]",
                config.wakeup_sources.len()
            ),
            "",
            &rows,
        &["mask", "validation_timeout_cycles", "polling", "has_comm_channel", "comm_channel"]));
        private_data.push('\n');
        (
            "ecum_wakeup_sources".to_owned(),
            config.wakeup_sources.len(),
        )
    };

    let target_lit = match config.default_shutdown_target {
        EcuMShutdownTarget::Sleep => "ECUM_SHUTDOWN_TARGET_SLEEP",
        EcuMShutdownTarget::Reset => "ECUM_SHUTDOWN_TARGET_RESET",
        EcuMShutdownTarget::Off => "ECUM_SHUTDOWN_TARGET_OFF",
    };
    let startup_cb = if wire_persistence {
        "&Ecu_PersistenceStartupTwo"
    } else {
        "NULL_PTR"
    };
    let comm_cb = if has_comm_wakeup {
        "&ComM_EcuM_WakeUpIndication"
    } else {
        "NULL_PTR"
    };
    let bool_lit = |v: bool| if v { "TRUE" } else { "FALSE" };

    let source = format!(
        r#"/** @file Selected EcuM post-build configuration and configuration provider. */
{includes}#include "EcuM_Cfg.h"
{extra_includes}{versions}{checks}{private_banner}{config_start}{private_data}{config_stop}{public_banner}{config_start}const ECUM_SEC_CONFIG_DATA EcuM_ConfigType EcuM_Config = {{
    .default_shutdown_target = {target_lit},
    .default_shutdown_mode = {default_mode}u,
    .users = {users_expr},
    .user_count = {users_count}u,
    .sleep_modes = {sleep_expr},
    .sleep_mode_count = {sleep_count}u,
    .reset_modes = {reset_expr},
    .reset_mode_count = {reset_count}u,
    .wakeup_sources = {wk_expr},
    .wakeup_source_count = {wk_count}u,
    .dev_error_detect = {det},
    .ignore_wakeup_val_off_pre_os = {ignore_pre_os},
    .startup_two_callout = {startup_cb},
    .go_sleep_callout = NULL_PTR,
    .go_down_callout = NULL_PTR,
    .shutdown_callout = NULL_PTR,
    .comm_wakeup_indication = {comm_cb},
}};
{config_stop}{func_banner}{code_start}ECUM_SEC_CODE const EcuM_ConfigType *EcuM_DeterminePbConfiguration(void)
{{
    return &EcuM_Config;
}}
{code_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("EcuM_PBcfg.c", "EcuM_Cfg.h", "ECUM")
            + &c_layout::release_check("EcuM_PBcfg.c", "EcuM_MemMap.h", "MEMMAP")
            + &extra_checks,
        private_banner = c_layout::banner("Private Data"),
        public_banner = c_layout::banner("Public Data"),
        func_banner = c_layout::banner("Public Functions & Callbacks"),
        config_start = c_layout::section("ECUM", "EcuM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("ECUM", "EcuM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        code_start = c_layout::section("ECUM", "EcuM", "CODE", true),
        code_stop = c_layout::section("ECUM", "EcuM", "CODE", false),
        default_mode = config.default_shutdown_mode,
        det = bool_lit(config.dev_error_detect),
        ignore_pre_os = bool_lit(config.ignore_wakeup_val_off_pre_os),
    );
    outputs.emit(ECU, "src/EcuM_PBcfg.c", source)
}
