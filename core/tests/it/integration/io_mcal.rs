//! Integration, dual-mode generation, and ARXML rejection tests for Dio, Adc, Pwm, and IoHwAb.
use super::*;
use crate::support::io_mcal::{
    adc_module_xml, dio_module_xml, full_io_stack_variant, iohwab_module_xml, pwm_module_xml,
};
use crate::support::mainline::build;
use crate::support::os_variants::{counter_variant, file, insert_ecuc_module, project};
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::integration::InputSource;
use autosar_config_core::prepared::prepare_ecu_project_for_mode;
use autosar_config_core::target::BuildTarget;

#[test]
fn io_mcal_and_iohwab_dual_mode_generation_and_rte_contracts() {
    let scratch = Scratch::new();
    let sources = full_io_stack_variant();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:#?}"));

    let dio = plan.description().dio.as_ref().unwrap();
    assert!(dio.dev_error_detect);
    assert!(dio.flip_channel_api);
    assert!(dio.version_info_api);
    assert_eq!(dio.ports.len(), 1);
    assert_eq!(dio.channels.len(), 3);
    assert_eq!(dio.channel_groups.len(), 1);

    let adc = plan.description().adc.as_ref().unwrap();
    assert!(adc.dev_error_detect);
    assert!(adc.deinit_api);
    assert_eq!(adc.max_channel_resolution, 12);
    assert_eq!(adc.groups.len(), 1);
    assert_eq!(adc.groups[0].channel_ids, vec![0, 1]);

    let pwm = plan.description().pwm.as_ref().unwrap();
    assert!(pwm.dev_error_detect);
    assert_eq!(pwm.channels.len(), 2);
    assert!(pwm.channels[0].variable_period);
    assert_eq!(pwm.channels[0].default_period_ticks, 80_000);
    assert_eq!(pwm.channels[0].default_duty_cycle, 0x4000);
    assert!(!pwm.channels[1].variable_period);
    assert_eq!(pwm.channels[1].default_period_ticks, 160_000);

    let iohwab = plan.description().iohwab.as_ref().unwrap();
    assert!(iohwab.dev_error_detect);
    assert!(iohwab.has_sr_bridge);
    assert_eq!(iohwab.digital_signals.len(), 3);
    assert_eq!(iohwab.analog_signals.len(), 1);
    assert_eq!(iohwab.pwm_signals.len(), 2);

    // IoHwAb service component is not a user application source slot.
    let slots = plan.application_slot_descriptors().unwrap();
    assert_eq!(slots.len(), 1);
    assert!(slots[0].component_path.ends_with("/Ingress"));

    // 1. Standalone virtual ECU mode emits all 4 module configs, host bridges, and lifecycle wiring.
    let standalone_dir = scratch.0.join("standalone");
    std::fs::create_dir_all(&standalone_dir).unwrap();
    let (_, standalone_files) =
        project(&sources, &standalone_dir, BuildTarget::LinuxX64ControlledV1);
    for path in [
        "generated/include/Dio_Cfg.h",
        "generated/src/Dio_PBcfg.c",
        "generated/include/Dio_MemMap.h",
        "generated/include/SchM_Dio.h",
        "generated/include/Adc_Cfg.h",
        "generated/src/Adc_PBcfg.c",
        "generated/include/Adc_MemMap.h",
        "generated/include/SchM_Adc.h",
        "generated/include/Pwm_Cfg.h",
        "generated/src/Pwm_PBcfg.c",
        "generated/include/Pwm_MemMap.h",
        "generated/include/SchM_Pwm.h",
        "generated/include/IoHwAb_Cfg.h",
        "generated/src/IoHwAb_PBcfg.c",
        "generated/include/IoHwAb_MemMap.h",
        "generated/include/SchM_IoHwAb.h",
        "generated/include/Rte_IoHwAb.h",
    ] {
        assert!(
            standalone_files.iter().any(|(p, _)| p == path),
            "missing standalone artifact {path}"
        );
    }

    let runtime_cfg = file(&standalone_files, "generated/src/Ecu_RuntimeConfig.c");
    assert!(runtime_cfg.contains("Adc_Init(&Adc_Config);"));
    assert!(runtime_cfg.contains("Pwm_Init(&Pwm_Config);"));
    assert!(runtime_cfg.contains("IoHwAb_Init(&IoHwAb_Config);"));

    let dio_cfg = file(&standalone_files, "generated/include/Dio_Cfg.h");
    assert!(dio_cfg.contains("DioConf_DioChannel_ChIn0"));
    assert!(dio_cfg.contains("DioConf_DioChannelGroup_GrpLow4"));

    let iohwab_pbcfg = file(&standalone_files, "generated/src/IoHwAb_PBcfg.c");
    assert!(iohwab_pbcfg.contains("&Dio_ReadChannel"));
    assert!(iohwab_pbcfg.contains("&Adc_ReadGroup"));
    assert!(iohwab_pbcfg.contains("&Pwm_SetDutyCycle"));
    assert!(iohwab_pbcfg.contains("IOHWAB_CODE void IoHwAb_MainFunction(void)"));
    assert!(iohwab_pbcfg.contains("Rte_Write_IoHwAb_SrDigIn_Level"));
    assert!(iohwab_pbcfg.contains("Rte_Read_IoHwAb_SrDigOut_Level"));
    assert!(iohwab_pbcfg.contains("Rte_Write_IoHwAb_SrAnaVolt_Value"));
    assert!(iohwab_pbcfg.contains("Rte_Read_IoHwAb_SrPwmFan_Duty"));

    let rte_c = file(&standalone_files, "generated/src/Rte.c");
    assert!(rte_c.contains("IoHwAb_ReadDigital((uint16)0U, Level)"));
    assert!(rte_c.contains("IoHwAb_WriteDigital((uint16)1U, Level)"));
    assert!(rte_c.contains("IoHwAb_ReadAnalog((uint16)0U, Value)"));
    assert!(rte_c.contains("IoHwAb_SetPwmDuty((uint16)0U, DutyCycle)"));
    assert!(rte_c.contains("IoHwAb_SetPwmPeriodAndDuty((uint16)0U, Period, DutyCycle)"));
    assert!(rte_c.contains("IoHwAb_SetPwmOutputToIdle((uint16)0U)"));

    // 2. Config-Only mode emits pure standard C99 GenData with ZERO host/FreeRTOS headers.
    let config_only = prepare_ecu_project_for_mode(
        &plan,
        BuildTarget::LinuxX64ControlledV1,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .into_files();
    for path in [
        "generated/include/Dio_Cfg.h",
        "generated/src/Dio_PBcfg.c",
        "generated/include/Adc_Cfg.h",
        "generated/src/Adc_PBcfg.c",
        "generated/include/Pwm_Cfg.h",
        "generated/src/Pwm_PBcfg.c",
        "generated/include/IoHwAb_Cfg.h",
        "generated/src/IoHwAb_PBcfg.c",
    ] {
        assert!(
            config_only.iter().any(|(p, _)| p == path),
            "missing config-only artifact {path}"
        );
    }
    assert!(!config_only.iter().any(|(p, _)| p.contains("Dio_Host")
        || p.contains("Adc_Host")
        || p.contains("Pwm_Host")
        || p.contains("FreeRTOS")));
    assert!(
        !config_only
            .iter()
            .any(|(p, _)| p == "generated/src/Ecu_RuntimeConfig.c")
    );

    // 3. Projects without Dio/Adc/Pwm/IoHwAb remain 100% backward compatible.
    let legacy_dir = scratch.0.join("legacy");
    std::fs::create_dir_all(&legacy_dir).unwrap();
    let (_, legacy_files) = project(
        &single_component_sources(),
        &legacy_dir,
        BuildTarget::LinuxX64ControlledV1,
    );
    for forbidden in ["Dio_Cfg.h", "Adc_Cfg.h", "Pwm_Cfg.h", "IoHwAb_Cfg.h"] {
        assert!(
            !legacy_files.iter().any(|(p, _)| p.ends_with(forbidden)),
            "legacy project unexpectedly emitted {forbidden}"
        );
    }
}

#[test]
fn io_mcal_and_iohwab_rejection_boundaries() {
    let assert_code = |sources: &[InputSource], expected_code: &str| {
        let diagnostics = build(sources).err().expect("expected contract rejection");
        assert!(
            diagnostics.iter().any(|d| d.code == expected_code),
            "expected diagnostic code {expected_code}, got: {diagnostics:#?}"
        );
    };

    // 1. Dio unsupported DioMaskedWritePortApi = true.
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(&mut s, &dio_module_xml(true));
        assert_code(&s, "TARGET_PARAMETER_UNSUPPORTED");
    }

    // 2. Adc unsupported extensions: limit check, queuing, HW trigger API, priority, HW trig src.
    for (limit, queue, hw_api, prio, trig) in [
        (true, false, false, "ADC_PRIORITY_NONE", "ADC_TRIGG_SRC_SW"),
        (false, true, false, "ADC_PRIORITY_NONE", "ADC_TRIGG_SRC_SW"),
        (false, false, true, "ADC_PRIORITY_NONE", "ADC_TRIGG_SRC_SW"),
        (false, false, false, "ADC_PRIORITY_HW", "ADC_TRIGG_SRC_SW"),
        (false, false, false, "ADC_PRIORITY_NONE", "ADC_TRIGG_SRC_HW"),
    ] {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(&mut s, &adc_module_xml(limit, queue, hw_api, prio, trig));
        assert_code(&s, "TARGET_PARAMETER_UNSUPPORTED");
    }

    // 3. Pwm unsupported extensions: shifted fixed period, notifications, low-power states.
    for (class, notif, low_power) in [
        ("PWM_FIXED_PERIOD_SHIFTED", false, false),
        ("PWM_VARIABLE_PERIOD", true, false),
        ("PWM_VARIABLE_PERIOD", false, true),
    ] {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(&mut s, &pwm_module_xml(class, notif, low_power));
        assert_code(&s, "TARGET_PARAMETER_UNSUPPORTED");
    }

    // 4. IoHwAb out-of-range AdcChannelIndex (group has 2 channels -> index 2 rejected).
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(&mut s, &dio_module_xml(false));
        insert_ecuc_module(
            &mut s,
            &adc_module_xml(false, false, false, "ADC_PRIORITY_NONE", "ADC_TRIGG_SRC_SW"),
        );
        insert_ecuc_module(&mut s, &pwm_module_xml("PWM_VARIABLE_PERIOD", false, false));
        insert_ecuc_module(
            &mut s,
            &iohwab_module_xml(
                "/Configuration/Dio/DioConfig/PortA/ChIn0",
                "/Configuration/Adc/AdcConfigSet/Unit0/AdcGrp0",
                2,
                "/Configuration/Pwm/PwmChannelConfigSet/PwmCh0",
                None,
            ),
        );
        assert_code(&s, "IOHWAB_ADC_CHANNEL_INDEX");
    }

    // 5. IoHwAb dangling Dio channel reference (no Dio module).
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(
            &mut s,
            &adc_module_xml(false, false, false, "ADC_PRIORITY_NONE", "ADC_TRIGG_SRC_SW"),
        );
        insert_ecuc_module(&mut s, &pwm_module_xml("PWM_VARIABLE_PERIOD", false, false));
        insert_ecuc_module(
            &mut s,
            &iohwab_module_xml(
                "/Configuration/Dio/DioConfig/PortA/ChIn0",
                "/Configuration/Adc/AdcConfigSet/Unit0/AdcGrp0",
                0,
                "/Configuration/Pwm/PwmChannelConfigSet/PwmCh0",
                None,
            ),
        );
        assert_code(&s, "REFERENCE_UNRESOLVED");
    }

    // 6. IoHwAb unresolved S/R RTE port name when no IoHwAb service SWC exists.
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(&mut s, &dio_module_xml(false));
        insert_ecuc_module(
            &mut s,
            &adc_module_xml(false, false, false, "ADC_PRIORITY_NONE", "ADC_TRIGG_SRC_SW"),
        );
        insert_ecuc_module(&mut s, &pwm_module_xml("PWM_VARIABLE_PERIOD", false, false));
        insert_ecuc_module(
            &mut s,
            &iohwab_module_xml(
                "/Configuration/Dio/DioConfig/PortA/ChIn0",
                "/Configuration/Adc/AdcConfigSet/Unit0/AdcGrp0",
                0,
                "/Configuration/Pwm/PwmChannelConfigSet/PwmCh0",
                Some(("MissingPort", "SrDigOut", "SrAnaVolt", "SrPwmFan")),
            ),
        );
        assert_code(&s, "IOHWAB_RTE_PORT_UNRESOLVED");
    }
}
