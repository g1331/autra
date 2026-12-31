//! Emit the validated IoHwAb configuration header, signal tables, and optional S/R MainFunction.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::composition::CompositionContract;
use crate::integration::inspect::iohwab::IoHwAbContract;

pub(super) fn emit(
    config: &IoHwAbContract,
    composition: &CompositionContract,
    dio_enabled: bool,
    adc_enabled: bool,
    pwm_enabled: bool,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, desc) in [
        (
            "IOHWAB_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC IoHwAbGeneral/IoHwAbDevErrorDetect pre-compile switch.",
        ),
        (
            "IOHWAB_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC IoHwAbGeneral/IoHwAbVersionInfoApi pre-compile switch.",
        ),
        (
            "IOHWAB_DIGITAL_SIGNAL_COUNT",
            &format!("{}u", config.digital_signals.len()),
            "Number of configured digital IoHwAb signals.",
        ),
        (
            "IOHWAB_ANALOG_SIGNAL_COUNT",
            &format!("{}u", config.analog_signals.len()),
            "Number of configured analog IoHwAb signals.",
        ),
        (
            "IOHWAB_PWM_SIGNAL_COUNT",
            &format!("{}u", config.pwm_signals.len()),
            "Number of configured PWM IoHwAb signals.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {desc} */\n"));
    }

    let mut handles: Vec<(String, String)> = Vec::new();
    for s in &config.digital_signals {
        handles.push((
            symbolic_names::name("IoHwAb", "IoHwAbDigitalSignal", &s.path),
            format!("{}u", s.signal_id),
        ));
    }
    for s in &config.analog_signals {
        handles.push((
            symbolic_names::name("IoHwAb", "IoHwAbAnalogSignal", &s.path),
            format!("{}u", s.signal_id),
        ));
    }
    for s in &config.pwm_signals {
        handles.push((
            symbolic_names::name("IoHwAb", "IoHwAbPwmSignal", &s.path),
            format!("{}u", s.signal_id),
        ));
    }
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated IoHwAb logical signal handle.",
        "TPS_ECUC_02108",
    ));

    let header_body = format!(
        r#"{includes}#include "IoHwAb.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable IoHwAb configuration set. */
extern const IOHWAB_SEC_CONFIG_DATA IoHwAb_ConfigType IoHwAb_Config;
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("IoHwAb_Cfg.h", "IoHwAb.h", "IOHWAB")
            + &c_layout::release_check("IoHwAb_Cfg.h", "IoHwAb_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start =
            c_layout::section("IOHWAB", "IoHwAb", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section(
            "IOHWAB",
            "IoHwAb",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            false
        ),
    );
    outputs.emit(
        ECU,
        "include/IoHwAb_Cfg.h",
        format!(
            "/** @file Generated IoHwAb pre-compile configuration and logical signal handles. */\n{}",
            c_layout::header("IOHWAB_CFG_H", &header_body)
        ),
    )?;

    let emit_main_fn = config.has_sr_bridge
        || composition.components.iter().any(|c| {
            crate::integration::short_name(&c.component) == "IoHwAb"
                && c.runnables
                    .iter()
                    .any(|r| r.symbol == "IoHwAb_MainFunction")
        });

    let mut extra_includes = String::new();
    let mut extra_checks = String::new();
    if dio_enabled {
        extra_includes.push_str("#include \"Dio.h\"\n");
        extra_checks.push_str(&c_layout::release_check("IoHwAb_PBcfg.c", "Dio.h", "DIO"));
    }
    if adc_enabled {
        extra_includes.push_str("#include \"Adc.h\"\n");
        extra_checks.push_str(&c_layout::release_check("IoHwAb_PBcfg.c", "Adc.h", "ADC"));
    }
    if pwm_enabled {
        extra_includes.push_str("#include \"Pwm.h\"\n");
        extra_checks.push_str(&c_layout::release_check("IoHwAb_PBcfg.c", "Pwm.h", "PWM"));
    }
    let rte_core_define = if emit_main_fn {
        extra_includes.push_str("#include \"Rte_IoHwAb.h\"\n");
        "#define RTE_CORE\n"
    } else {
        ""
    };

    let bool_lit = |v: bool| if v { "TRUE" } else { "FALSE" };
    let mut private_arrays = String::new();

    let dig_ptr = if config.digital_signals.is_empty() {
        "NULL_PTR"
    } else {
        let rows: Vec<c_layout::Item> = config
            .digital_signals
            .iter()
            .map(|s| {
                let sym = symbolic_names::name("IoHwAb", "IoHwAbDigitalSignal", &s.path);
                let dir = if s.output {
                    "IOHWAB_OUTPUT"
                } else {
                    "IOHWAB_INPUT"
                };
                c_layout::Item::Row(vec![
                    sym,
                    format!("{}u", s.dio_channel_id),
                    dir.into(),
                    bool_lit(s.active_low).into(),
                ])
            })
            .collect();
        private_arrays.push_str(&c_layout::labeled_initializer(
            "static const IOHWAB_SEC_CONFIG_DATA IoHwAb_DigitalSignalConfigType iohwab_digital_signals[IOHWAB_DIGITAL_SIGNAL_COUNT]",
            "",
            &rows,
        &["signal_id", "dio_channel_id", "direction", "active_low"]));
        private_arrays.push('\n');
        "iohwab_digital_signals"
    };

    let ana_ptr = if config.analog_signals.is_empty() {
        "NULL_PTR"
    } else {
        let rows: Vec<c_layout::Item> = config
            .analog_signals
            .iter()
            .map(|s| {
                c_layout::Item::Row(vec![
                    symbolic_names::name("IoHwAb", "IoHwAbAnalogSignal", &s.path),
                    format!("{}u", s.adc_group_id),
                    format!("{}u", s.channel_index),
                    format!("{}u", s.group_channel_count),
                ])
            })
            .collect();
        private_arrays.push_str(&c_layout::labeled_initializer(
            "static const IOHWAB_SEC_CONFIG_DATA IoHwAb_AnalogSignalConfigType iohwab_analog_signals[IOHWAB_ANALOG_SIGNAL_COUNT]",
            "",
            &rows,
        &["signal_id", "adc_group_id", "channel_index", "group_channel_count"]));
        private_arrays.push('\n');
        "iohwab_analog_signals"
    };

    let pwm_ptr = if config.pwm_signals.is_empty() {
        "NULL_PTR"
    } else {
        let rows: Vec<c_layout::Item> = config
            .pwm_signals
            .iter()
            .map(|s| {
                c_layout::Item::Row(vec![
                    symbolic_names::name("IoHwAb", "IoHwAbPwmSignal", &s.path),
                    format!("{}u", s.pwm_channel_id),
                ])
            })
            .collect();
        private_arrays.push_str(&c_layout::labeled_initializer(
            "static const IOHWAB_SEC_CONFIG_DATA IoHwAb_PwmSignalConfigType iohwab_pwm_signals[IOHWAB_PWM_SIGNAL_COUNT]",
            "",
            &rows,
        &["signal_id", "pwm_channel_id"]));
        private_arrays.push('\n');
        "iohwab_pwm_signals"
    };

    let mut main_fn_section = String::new();
    if emit_main_fn {
        let mut body = String::new();
        for s in &config.digital_signals {
            let Some(api) = &s.rte_api_symbol else {
                continue;
            };
            let sym = symbolic_names::name("IoHwAb", "IoHwAbDigitalSignal", &s.path);
            if s.output {
                body.push_str(&format!(
                    "    {{\n        IoHwAb_LevelType level = STD_LOW;\n        if ({api}(&level) == E_OK)\n        {{\n            if (IoHwAb_WriteDigital({sym}, level) != E_OK)\n            {{\n                /* Lower-layer error already reported to Det. */\n            }}\n        }}\n    }}\n"
                ));
            } else {
                body.push_str(&format!(
                    "    {{\n        IoHwAb_LevelType level = STD_LOW;\n        if (IoHwAb_ReadDigital({sym}, &level) == E_OK)\n        {{\n            if ({api}(level) != E_OK)\n            {{\n                /* RTE lifecycle stopped or unconnected receiver. */\n            }}\n        }}\n    }}\n"
                ));
            }
        }
        for s in &config.analog_signals {
            let Some(api) = &s.rte_api_symbol else {
                continue;
            };
            let sym = symbolic_names::name("IoHwAb", "IoHwAbAnalogSignal", &s.path);
            if adc_enabled {
                body.push_str(&format!(
                    "    {{\n        Adc_StatusType adc_status = Adc_GetGroupStatus({}u);\n        if ((adc_status == ADC_COMPLETED) || (adc_status == ADC_STREAM_COMPLETED))\n        {{\n            IoHwAb_AnalogValueType sample = 0u;\n            if (IoHwAb_ReadAnalog({sym}, &sample) == E_OK)\n            {{\n                if ({api}(sample) != E_OK)\n                {{\n                    /* RTE lifecycle stopped or unconnected receiver. */\n                }}\n            }}\n        }}\n    }}\n",
                    s.adc_group_id
                ));
            }
        }
        for s in &config.pwm_signals {
            let Some(api) = &s.rte_api_symbol else {
                continue;
            };
            let sym = symbolic_names::name("IoHwAb", "IoHwAbPwmSignal", &s.path);
            body.push_str(&format!(
                "    {{\n        IoHwAb_DutyCycleType duty = 0u;\n        if ({api}(&duty) == E_OK)\n        {{\n            if (IoHwAb_SetPwmDuty({sym}, duty) != E_OK)\n            {{\n                /* Lower-layer error already reported to Det. */\n            }}\n        }}\n    }}\n"
            ));
        }
        main_fn_section = format!(
            "{pub_fn}{code_start}IOHWAB_SEC_CODE void IoHwAb_MainFunction(void)\n{{\n{body}}}\n{code_stop}",
            pub_fn = c_layout::banner("Public Functions & Callbacks"),
            code_start = c_layout::section("IOHWAB", "IoHwAb", "CODE", true),
            code_stop = c_layout::section("IOHWAB", "IoHwAb", "CODE", false),
        );
    }

    let private_section = if private_arrays.is_empty() {
        String::new()
    } else {
        format!(
            "{private_data}{config_start}{private_arrays}{config_stop}",
            private_data = c_layout::banner("Private Data"),
            config_start =
                c_layout::section("IOHWAB", "IoHwAb", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
            config_stop = c_layout::section(
                "IOHWAB",
                "IoHwAb",
                "CONFIG_DATA_PREBUILD_UNSPECIFIED",
                false
            ),
        )
    };

    let source = format!(
        r#"/** @file Selected IoHwAb logical-to-MCAL signal mapping table and S/R bridge. */
{rte_core_define}{includes}#include "IoHwAb_Cfg.h"
{extra_includes}{versions}{checks}{private_section}{public_data}{config_start}const IOHWAB_SEC_CONFIG_DATA IoHwAb_ConfigType IoHwAb_Config = {{
    .digital_signals = {dig_ptr},
    .digital_count = IOHWAB_DIGITAL_SIGNAL_COUNT,
    .analog_signals = {ana_ptr},
    .analog_count = IOHWAB_ANALOG_SIGNAL_COUNT,
    .pwm_signals = {pwm_ptr},
    .pwm_count = IOHWAB_PWM_SIGNAL_COUNT,
    .dio_read_channel = {dio_read},
    .dio_write_channel = {dio_write},
    .adc_read_group = {adc_read},
    .pwm_set_duty_cycle = {pwm_duty},
    .pwm_set_period_and_duty = {pwm_period},
    .pwm_set_output_to_idle = {pwm_idle},
    .dev_error_detect = {det},
    .version_info_api = {ver},
}};
{config_stop}{main_fn_section}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("IoHwAb_PBcfg.c", "IoHwAb_Cfg.h", "IOHWAB")
            + &c_layout::release_check("IoHwAb_PBcfg.c", "IoHwAb_MemMap.h", "MEMMAP")
            + &extra_checks,
        public_data = c_layout::banner("Public Data"),
        config_start =
            c_layout::section("IOHWAB", "IoHwAb", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section(
            "IOHWAB",
            "IoHwAb",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            false
        ),
        dio_read = if dio_enabled {
            "&Dio_ReadChannel"
        } else {
            "NULL_PTR"
        },
        dio_write = if dio_enabled {
            "&Dio_WriteChannel"
        } else {
            "NULL_PTR"
        },
        adc_read = if adc_enabled {
            "&Adc_ReadGroup"
        } else {
            "NULL_PTR"
        },
        pwm_duty = if pwm_enabled {
            "&Pwm_SetDutyCycle"
        } else {
            "NULL_PTR"
        },
        pwm_period = if pwm_enabled {
            "&Pwm_SetPeriodAndDuty"
        } else {
            "NULL_PTR"
        },
        pwm_idle = if pwm_enabled {
            "&Pwm_SetOutputToIdle"
        } else {
            "NULL_PTR"
        },
        det = bool_lit(config.dev_error_detect),
        ver = bool_lit(config.version_info_api),
    );
    outputs.emit(ECU, "src/IoHwAb_PBcfg.c", source)
}
