//! Emit the validated Pwm configuration header and post-build channel table.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::pwm::PwmContract;

pub(super) fn emit(
    config: &PwmContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "PWM_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_Pwm_00131: PwmDevErrorDetect.",
        ),
        (
            "PWM_DEINIT_API",
            std_switch(config.deinit_api),
            "ECUC_Pwm_00143: PwmDeInitApi.",
        ),
        (
            "PWM_GET_OUTPUT_STATE_API",
            std_switch(config.get_output_state_api),
            "ECUC_Pwm_00144: PwmGetOutputState.",
        ),
        (
            "PWM_SET_DUTY_CYCLE_API",
            std_switch(config.set_duty_cycle_api),
            "ECUC_Pwm_00145: PwmSetDutyCycle.",
        ),
        (
            "PWM_SET_OUTPUT_TO_IDLE_API",
            std_switch(config.set_output_to_idle_api),
            "ECUC_Pwm_00146: PwmSetOutputToIdle.",
        ),
        (
            "PWM_SET_PERIOD_AND_DUTY_API",
            std_switch(config.set_period_and_duty_api),
            "ECUC_Pwm_00147: PwmSetPeriodAndDuty.",
        ),
        (
            "PWM_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_Pwm_00142: PwmVersionInfoApi.",
        ),
        (
            "PWM_CHANNEL_COUNT",
            &format!("{}u", config.channels.len()),
            "Number of configured Pwm channels.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let handles: Vec<_> = config
        .channels
        .iter()
        .map(|ch| {
            (
                symbolic_names::name("Pwm", "PwmChannel", &ch.path),
                format!("{}u", ch.id),
            )
        })
        .collect();
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated Pwm channel symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let header_body = format!(
        r#"{includes}#include "Pwm.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable Pwm driver configuration. */
extern const PWM_SEC_CONFIG_DATA Pwm_ConfigType Pwm_Config;
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Pwm_Cfg.h", "Pwm.h", "PWM")
            + &c_layout::release_check("Pwm_Cfg.h", "Pwm_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start = c_layout::section("PWM", "Pwm", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("PWM", "Pwm", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "include/Pwm_Cfg.h",
        format!(
            "/** @file Generated Pwm pre-compile configuration and channel handles. */\n{}",
            c_layout::header("PWM_CFG_H", &header_body)
        ),
    )?;

    let bool_lit = |v: bool| if v { "TRUE" } else { "FALSE" };
    let level_lit = |high: bool| if high { "PWM_HIGH" } else { "PWM_LOW" };
    let mut rows = Vec::new();
    for ch in &config.channels {
        let handle = symbolic_names::name("Pwm", "PwmChannel", &ch.path);
        let class = if ch.variable_period {
            "PWM_VARIABLE_PERIOD"
        } else {
            "PWM_FIXED_PERIOD"
        };
        rows.push(c_layout::Item::Row(vec![
            handle,
            class.into(),
            format!("{}u", ch.default_period_ticks),
            format!("0x{:04X}u", ch.default_duty_cycle),
            level_lit(ch.polarity_high).into(),
            level_lit(ch.idle_high).into(),
        ]));
    }
    let channels_table = c_layout::labeled_initializer(
        "static const PWM_SEC_CONFIG_DATA Pwm_ChannelConfigType pwm_cfg_channels[PWM_CHANNEL_COUNT]",
        "",
        &rows,
        &[
            "channel_id",
            "channel_class",
            "default_period",
            "default_duty_cycle",
            "polarity",
            "idle_state",
        ],
    );

    let source = format!(
        r#"/** @file Selected Pwm channel configuration table. */
{includes}#include "Pwm_Cfg.h"
{versions}{checks}{private_data}{config_start}{channels_table}
{config_stop}{public_data}{config_start}const PWM_SEC_CONFIG_DATA Pwm_ConfigType Pwm_Config = {{
    .channels = pwm_cfg_channels,
    .channel_count = PWM_CHANNEL_COUNT,
    .dev_error_detect = {det},
    .deinit_api = {deinit},
    .set_duty_cycle_api = {set_duty},
    .set_period_and_duty_api = {set_period},
    .set_output_to_idle_api = {set_idle},
    .get_output_state_api = {get_out},
    .version_info_api = {ver},
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Pwm_PBcfg.c", "Pwm_Cfg.h", "PWM")
            + &c_layout::release_check("Pwm_PBcfg.c", "Pwm_MemMap.h", "MEMMAP"),
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start = c_layout::section("PWM", "Pwm", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("PWM", "Pwm", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        det = bool_lit(config.dev_error_detect),
        deinit = bool_lit(config.deinit_api),
        set_duty = bool_lit(config.set_duty_cycle_api),
        set_period = bool_lit(config.set_period_and_duty_api),
        set_idle = bool_lit(config.set_output_to_idle_api),
        get_out = bool_lit(config.get_output_state_api),
        ver = bool_lit(config.version_info_api),
    );
    outputs.emit(ECU, "src/Pwm_PBcfg.c", source)
}
