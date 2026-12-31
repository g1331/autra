//! Integration, dual-mode generation, and ARXML rejection tests for Dio, Adc, Pwm, and IoHwAb.
use super::single_component::{add_to_container, rejected_at, rejected_with};
use super::*;
use crate::support::io_mcal::{
    adc_module_xml, dio_module_xml, full_io_stack_variant, iohwab_module_xml, pwm_module_xml,
};
use crate::support::mainline::{build, named, parameter, xml_edit};
use crate::support::os_variants::{counter_variant, file, insert_ecuc_module, project};
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::integration::InputSource;
use autosar_config_core::prepared::prepare_ecu_project_for_mode;
use autosar_config_core::target::BuildTarget;

// Verifies: SWS_IoHwAb_00068, 00069, 00070, 00075
// Verifies: SWS_Dio_00026, ECUC_Dio_00145, 00147
// Verifies: SWS_Adc_00090, 00315, ECUC_Adc_00014, 00398, 00399
// Verifies: ECUC_Pwm_00122, 00124, 00125, 00136, 00137, 00138, 00147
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
    let dio_cfg_ws = super::collapse_c_ws(dio_cfg);
    for handle in [
        "DioConf_DioPort_PortA 0u",
        "DioConf_DioChannel_ChIn0 0u",
        "DioConf_DioChannel_ChOut1 1u",
        "DioConf_DioChannel_ChOut2 2u",
        "DioConf_DioChannelGroup_GrpLow4 (&Dio_ChannelGroup_DioGrpLow4)",
    ] {
        assert!(dio_cfg_ws.contains(handle), "{handle}: {dio_cfg}");
    }
    assert!(dio_cfg_ws.contains("#define DIO_DEV_ERROR_DETECT STD_ON"));
    let adc_cfg = super::collapse_c_ws(file(&standalone_files, "generated/include/Adc_Cfg.h"));
    assert!(adc_cfg.contains("AdcConf_AdcGroup_AdcGrp0 0u"));
    let adc_table = super::collapse_c_ws(file(&standalone_files, "generated/src/Adc_PBcfg.c"));
    assert!(adc_table.contains("adc_group_0_channels[2u] = {0u, 1u}"));
    assert!(adc_table.contains(concat!(
        ".conv_mode = ADC_CONV_MODE_ONESHOT, .access_mode = ADC_ACCESS_MODE_SINGLE, ",
        ".trigg_src = ADC_TRIGG_SRC_SW, .stream_buffer_mode = ADC_STREAM_BUFFER_LINEAR, .stream_num_samples = 1u, .notification = NULL_PTR"
    )));
    let pwm_cfg = super::collapse_c_ws(file(&standalone_files, "generated/include/Pwm_Cfg.h"));
    assert!(pwm_cfg.contains("PwmConf_PwmChannel_PwmCh0 0u"));
    assert!(pwm_cfg.contains("PwmConf_PwmChannel_PwmCh1 1u"));
    let pwm_table = super::collapse_c_ws(file(&standalone_files, "generated/src/Pwm_PBcfg.c"));
    assert!(pwm_table.contains(".channel_class = PWM_VARIABLE_PERIOD, .default_period = 80000u, .default_duty_cycle = 0x4000u, .polarity = PWM_HIGH, .idle_state = PWM_LOW"));
    assert!(pwm_table.contains(".channel_class = PWM_FIXED_PERIOD, .default_period = 160000u, .default_duty_cycle = 0x2000u, .polarity = PWM_LOW, .idle_state = PWM_HIGH"));

    let iohwab_pbcfg =
        super::collapse_c_ws(file(&standalone_files, "generated/src/IoHwAb_PBcfg.c"));
    assert!(iohwab_pbcfg.contains("&Dio_ReadChannel"));
    assert!(iohwab_pbcfg.contains("&Adc_ReadGroup"));
    assert!(iohwab_pbcfg.contains("&Pwm_SetDutyCycle"));
    assert!(iohwab_pbcfg.contains("IOHWAB_SEC_CODE void IoHwAb_MainFunction(void)"));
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

    // IoHwAb out-of-range AdcChannelIndex (group has 2 channels -> index 2 rejected).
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

    // IoHwAb dangling Dio channel reference (no Dio module).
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

    // IoHwAb unresolved S/R RTE port name when no IoHwAb service SWC exists.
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

#[test]
fn io_drivers_reject_unsupported_options_at_the_owning_container() {
    let check = |module: String, owner: &str| {
        let mut sources = counter_variant(false, 65535);
        insert_ecuc_module(&mut sources, &module);
        rejected_at(
            &sources,
            "TARGET_PARAMETER_UNSUPPORTED",
            "ecuc.arxml",
            owner,
        );
    };

    // Rejects: ECUC_Dio_00155 => SWS_Dio_00200–00204, 00300
    check(dio_module_xml(true), "/Configuration/Dio/DioGeneral");

    // Rejects: ECUC_Adc_00452 => SWS_Adc_00445–00451
    // Rejects: ECUC_Adc_00391 => SWS_Adc_00333, 00351, 00428
    // Rejects: ECUC_Adc_00408 => SWS_Adc_91001, 91002
    // Rejects: ECUC_Adc_00393 => SWS_Adc_00340, 00341
    for (limit, queue, hw_api, priority) in [
        (true, false, false, "ADC_PRIORITY_NONE"),
        (false, true, false, "ADC_PRIORITY_NONE"),
        (false, false, true, "ADC_PRIORITY_NONE"),
        (false, false, false, "ADC_PRIORITY_HW"),
        (false, false, false, "ADC_PRIORITY_HW_SW"),
    ] {
        check(
            adc_module_xml(limit, queue, hw_api, priority, "ADC_TRIGG_SRC_SW"),
            "/Configuration/Adc/AdcGeneral",
        );
    }
    // Rejects: ECUC_Adc_00399 => SWS_Adc_00357, 00133, 00164
    check(
        adc_module_xml(false, false, false, "ADC_PRIORITY_NONE", "ADC_TRIGG_SRC_HW"),
        "/Configuration/Adc/AdcConfigSet/Unit0/AdcGrp0",
    );

    // Rejects: ECUC_Pwm_00136
    check(
        pwm_module_xml("PWM_FIXED_PERIOD_SHIFTED", false, false),
        "/Configuration/Pwm/PwmChannelConfigSet/PwmCh0",
    );
    // Rejects: ECUC_Pwm_00133 => SWS_Pwm_91003, 91004
    check(
        pwm_module_xml("PWM_VARIABLE_PERIOD", true, false),
        "/Configuration/Pwm/PwmGeneral",
    );
    // Rejects: ECUC_Pwm_00142 => SWS_Pwm_00154–00164
    check(
        pwm_module_xml("PWM_VARIABLE_PERIOD", false, true),
        "/Configuration/Pwm/PwmGeneral",
    );
}

#[test]
fn io_drivers_reject_power_and_limit_switches_individually() {
    for (owner, definition, parameter, object) in [
        // Rejects: ECUC_Adc_00457 => SWS_Adc_00462–00467, 00469–00473
        (
            "AdcGeneral",
            "Adc/AdcGeneral",
            "AdcLowPowerStatesSupport",
            "Adc/AdcGeneral",
        ),
        // Rejects: ECUC_Adc_00458 => SWS_Adc_00479, 00480
        (
            "AdcGeneral",
            "Adc/AdcGeneral",
            "AdcPowerStateAsynchTransitionMode",
            "Adc/AdcGeneral",
        ),
        // Rejects: ECUC_Pwm_00143 => SWS_Pwm_00189–00193
        (
            "PwmGeneral",
            "Pwm/PwmGeneral",
            "PwmPowerStateAsynchTransitionMode",
            "Pwm/PwmGeneral",
        ),
        // Rejects: ECUC_Adc_00453 => SWS_Adc_00524
        (
            "AdcCh0",
            "Adc/AdcConfigSet/AdcHwUnit/AdcChannel",
            "AdcChannelLimitCheck",
            "Adc/AdcConfigSet/Unit0/AdcCh0",
        ),
    ] {
        let mut sources = full_io_stack_variant();
        add_to_container(
            &mut sources,
            owner,
            &format!("/AUTOSAR/EcucDefs/{definition}"),
            parameter,
            "BOOLEAN:true",
            "",
        );
        rejected_at(
            &sources,
            "TARGET_PARAMETER_UNSUPPORTED",
            "ecuc.arxml",
            &format!("/Configuration/{object}"),
        );
    }
}

// Verifies: SWS_Dio_00205, SWS_Adc_00531, SWS_Pwm_00203
// Rejects: ECUC_Dio_00156, 00157, 00158, 00159
// Rejects: ECUC_Adc_00463, 00464, 00465
// Rejects: ECUC_Pwm_00149, 00150, 00151
#[test]
fn io_drivers_reject_partition_mappings_before_generation() {
    for (definition, object, reference) in [
        ("Dio/DioGeneral", "Dio/DioGeneral", "DioEcucPartitionRef"),
        (
            "Dio/DioConfig/DioPort",
            "Dio/DioConfig/PortA",
            "DioPortEcucPartitionRef",
        ),
        (
            "Dio/DioConfig/DioPort/DioChannel",
            "Dio/DioConfig/PortA/ChIn0",
            "DioChannelEcucPartitionRef",
        ),
        (
            "Dio/DioConfig/DioPort/DioChannelGroup",
            "Dio/DioConfig/PortA/GrpLow4",
            "DioChannelGroupEcucPartitionRef",
        ),
        ("Adc/AdcGeneral", "Adc/AdcGeneral", "AdcEcucPartitionRef"),
        (
            "Adc/AdcGeneral",
            "Adc/AdcGeneral",
            "AdcKernelEcucPartitionRef",
        ),
        (
            "Adc/AdcConfigSet/AdcHwUnit/AdcGroup",
            "Adc/AdcConfigSet/Unit0/AdcGrp0",
            "AdcGroupEcucPartitionRef",
        ),
        ("Pwm/PwmGeneral", "Pwm/PwmGeneral", "PwmEcucPartitionRef"),
        (
            "Pwm/PwmGeneral",
            "Pwm/PwmGeneral",
            "PwmKernelEcucPartitionRef",
        ),
        (
            "Pwm/PwmChannelConfigSet/PwmChannel",
            "Pwm/PwmChannelConfigSet/PwmCh0",
            "PwmChannelEcucPartitionRef",
        ),
    ] {
        let mut sources = full_io_stack_variant();
        add_to_container(
            &mut sources,
            object.rsplit('/').next().unwrap(),
            &format!("/AUTOSAR/EcucDefs/{definition}"),
            reference,
            "REFERENCE:/Configuration/EcuC/Partitions/OwnerPartition",
            "",
        );
        rejected_with(
            &sources,
            ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
            "ecuc.arxml",
            &format!("/Configuration/{object}"),
        );
    }
}

// Verifies: ECUC_Adc_00317, 00397, 00316, 00292, 00402
#[test]
fn adc_streaming_settings_and_notification_reach_the_group_table() {
    let mut sources = full_io_stack_variant();
    for (field, value) in [
        ("AdcGroupAccessMode", "ADC_ACCESS_MODE_STREAMING"),
        ("AdcGroupConversionMode", "ADC_CONV_MODE_CONTINUOUS"),
        ("AdcStreamingBufferMode", "ADC_STREAM_BUFFER_CIRCULAR"),
        ("AdcStreamingNumSamples", "3"),
    ] {
        parameter(&mut sources, "AdcGrp0", field, value);
    }
    add_to_container(
        &mut sources,
        "AdcGrp0",
        "/AUTOSAR/EcucDefs/Adc/AdcConfigSet/AdcHwUnit/AdcGroup",
        "AdcNotification",
        "FUNCTION-NAME:SampleReady",
        "",
    );
    let scratch = Scratch::new();
    let (_, files) = project(&sources, &scratch.0, BuildTarget::LinuxX64ControlledV1);
    let table = file(&files, "generated/src/Adc_PBcfg.c");
    assert!(table.contains("extern ADC_SEC_CODE void SampleReady(void);"));
    assert!(super::collapse_c_ws(table).contains(concat!(
        ".conv_mode = ADC_CONV_MODE_CONTINUOUS, .access_mode = ADC_ACCESS_MODE_STREAMING, ",
        ".trigg_src = ADC_TRIGG_SRC_SW, .stream_buffer_mode = ADC_STREAM_BUFFER_CIRCULAR, .stream_num_samples = 3u, .notification = &SampleReady"
    )));
}

// Verifies: SWS_Adc_00092, 00138, 00277
#[test]
fn adc_groups_may_share_channels_only_inside_their_hardware_unit() {
    let mut sources = full_io_stack_variant();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |n| named(n, "ECUC-CONTAINER-VALUE", "Unit0"),
        |unit| {
            let second = unit
                .replace("Unit0", "Unit1")
                .replace("AdcGrp0", "AdcGrp1")
                .replace("AdcCh0", "AdcCh2")
                .replace("AdcCh1", "AdcCh3");
            format!("{unit}{second}")
        },
    );
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |n| named(n, "ECUC-CONTAINER-VALUE", "AdcGrp0"),
        |group| {
            let shared = group.replace("AdcGrp0", "AdcGrp2");
            format!("{group}{shared}")
        },
    );
    parameter(&mut sources, "AdcCh2", "AdcChannelId", "2");
    parameter(&mut sources, "AdcCh3", "AdcChannelId", "3");
    parameter(&mut sources, "AdcGrp1", "AdcGroupId", "1");
    parameter(&mut sources, "AdcGrp2", "AdcGroupId", "2");
    let plan = build(&sources).unwrap();
    let groups = &plan.description().adc.as_ref().unwrap().groups;
    assert_eq!(groups.len(), 3);
    assert_eq!(groups[0].channel_ids, vec![0, 1]);
    assert_eq!(groups[1].channel_ids, vec![2, 3]);
    assert_eq!(groups[2].channel_ids, groups[0].channel_ids);
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |n| named(n, "ECUC-CONTAINER-VALUE", "AdcGrp2"),
        |group| group.replace("/Unit0/AdcCh1", "/Unit1/AdcCh3"),
    );
    rejected_at(
        &sources,
        "ADC_GROUP_CHANNELS",
        "ecuc.arxml",
        "/Configuration/Adc/AdcConfigSet/Unit0/AdcGrp2",
    );
}

// Rejects: ECUC_Adc_00444
// Rejects: ECUC_Adc_00410
#[test]
fn adc_rejects_left_alignment_and_signed_samples() {
    for (owner, field, value) in [
        ("AdcGeneral", "AdcResultAlignment", "ADC_ALIGN_LEFT"),
        ("AdcPublishedInformation", "AdcChannelValueSigned", "true"),
    ] {
        let mut sources = full_io_stack_variant();
        parameter(&mut sources, owner, field, value);
        rejected_at(
            &sources,
            "TARGET_PARAMETER_UNSUPPORTED",
            "ecuc.arxml",
            &format!("/Configuration/Adc/{owner}"),
        );
    }
}

// Verifies: ECUC_Dio_00142
#[test]
fn dio_disabling_det_reaches_the_driver_configuration() {
    let mut sources = full_io_stack_variant();
    parameter(&mut sources, "DioGeneral", "DioDevErrorDetect", "false");
    let scratch = Scratch::new();
    let (_, files) = project(&sources, &scratch.0, BuildTarget::LinuxX64ControlledV1);
    assert!(
        file(&files, "generated/include/Dio_Cfg.h")
            .contains("#define DIO_DEV_ERROR_DETECT STD_OFF")
    );
    let table = file(&files, "generated/src/Dio_PBcfg.c");
    assert!(super::collapse_c_ws(table).contains(".channel_count = DIO_CHANNEL_COUNT, .dev_error_detect = FALSE, .flip_channel_api = TRUE, .version_info_api = TRUE"));
}
