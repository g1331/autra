//! Integration, dual-mode generation, and ARXML rejection tests for EcuM, WdgM/WdgIf/Wdg, and CanTrcv.
use super::*;
use crate::support::ecum_wdg_cantrcv::{
    cantrcv_module_xml, ecum_module_xml, full_stack_variant, wdg_module_xml, wdgif_module_xml,
    wdgm_module_xml,
};
use crate::support::mainline::{build, change, live_pipeline_workspace, normal_validation};
use crate::support::os_variants::{
    RES_SCHEDULER, counter_variant, file, insert_ecuc_module, insert_os, project,
};
use autosar_config_core::arxml::DeliveryMode;
use autosar_config_core::integration::InputSource;
use autosar_config_core::prepared::prepare_ecu_project_for_mode;
use autosar_config_core::target::BuildTarget;

#[test]
fn ecum_wdg_stack_and_cantrcv_dual_mode_generation_contracts() {
    let scratch = Scratch::new();
    let sources = full_stack_variant();
    let plan = build(&sources).unwrap();

    let ecum = plan.description().ecum.as_ref().unwrap();
    assert!(ecum.dev_error_detect);
    assert!(ecum.version_info_api);
    assert_eq!(ecum.main_function_period_ms, 10);
    assert_eq!(ecum.users.len(), 2);
    assert!(ecum.users[0].godown_allowed);
    assert!(!ecum.users[1].godown_allowed);
    assert_eq!(ecum.sleep_modes.len(), 1);
    assert_eq!(ecum.reset_modes.len(), 1);
    assert_eq!(ecum.reset_modes[0].id, 256);
    assert_eq!(ecum.wakeup_sources.len(), 1);
    assert_eq!(ecum.wakeup_sources[0].id, 5);
    assert_eq!(ecum.wakeup_sources[0].validation_timeout_cycles, 3);

    let wdg = plan.description().watchdog.wdg.as_ref().unwrap();
    assert_eq!(wdg.initial_timeout_ms, 100);
    assert_eq!(wdg.max_timeout_ms, 500);
    let wdg_if = plan.description().watchdog.wdg_if.as_ref().unwrap();
    assert_eq!(wdg_if.devices.len(), 1);
    let wdg_m = plan.description().watchdog.wdg_m.as_ref().unwrap();
    assert_eq!(wdg_m.entities.len(), 2);
    assert_eq!(wdg_m.modes.len(), 1);
    assert_eq!(wdg_m.modes[0].alive_supervisions.len(), 1);
    assert_eq!(wdg_m.modes[0].deadlines.len(), 1);
    assert_eq!(wdg_m.modes[0].logical_graphs.len(), 2);
    assert_eq!(wdg_m.modes[0].triggers.len(), 1);

    let cantrcv = plan.description().cantrcv.as_ref().unwrap();
    assert!(cantrcv.wakeup_by_polling);
    assert_eq!(cantrcv.channels.len(), 1);
    assert_eq!(cantrcv.channels[0].wakeup_source_id, Some(5));

    // 1. Standalone virtual ECU mode emits all 5 configs and wires lifecycle calls.
    let standalone_dir = scratch.0.join("standalone");
    std::fs::create_dir_all(&standalone_dir).unwrap();
    let (_, standalone_files) =
        project(&sources, &standalone_dir, BuildTarget::LinuxX64ControlledV1);
    for path in [
        "generated/include/EcuM_Cfg.h",
        "generated/src/EcuM_PBcfg.c",
        "generated/include/EcuM_MemMap.h",
        "generated/include/SchM_EcuM.h",
        "generated/include/Wdg_Cfg.h",
        "generated/src/Wdg_PBcfg.c",
        "generated/include/Wdg_MemMap.h",
        "generated/include/SchM_Wdg.h",
        "generated/include/WdgIf_Cfg.h",
        "generated/src/WdgIf_PBcfg.c",
        "generated/include/WdgIf_MemMap.h",
        "generated/include/WdgM_Cfg.h",
        "generated/src/WdgM_PBcfg.c",
        "generated/include/WdgM_MemMap.h",
        "generated/include/SchM_WdgM.h",
        "generated/include/CanTrcv_Cfg.h",
        "generated/src/CanTrcv_PBcfg.c",
        "generated/include/CanTrcv_MemMap.h",
        "generated/include/SchM_CanTrcv.h",
    ] {
        assert!(
            standalone_files.iter().any(|(p, _)| p == path),
            "missing standalone artifact {path}"
        );
    }

    let runtime_cfg = file(&standalone_files, "generated/src/Ecu_RuntimeConfig.c");
    assert!(runtime_cfg.contains("EcuM_Init();"));
    assert!(runtime_cfg.contains("EcuM_StartupTwo();"));
    assert!(runtime_cfg.contains("EcuM_MainFunction();"));
    assert!(runtime_cfg.contains("EcuM_Shutdown();"));
    assert!(runtime_cfg.contains("Wdg_Init(&Wdg_Config);"));
    assert!(runtime_cfg.contains("WdgM_Init(&WdgM_Config);"));
    assert!(runtime_cfg.contains("WdgM_MainFunction();"));
    assert!(runtime_cfg.contains("WdgM_DeInit();"));
    assert!(runtime_cfg.contains("CanTrcv_Init(&CanTrcv_Config);"));
    assert!(runtime_cfg.contains("CanTrcv_MainFunction();"));

    let ecum_cfg = file(&standalone_files, "generated/include/EcuM_Cfg.h");
    assert!(ecum_cfg.contains("EcuMConf_EcuMWakeupSource_WakeupCan"));

    let cantrcv_pbcfg = file(&standalone_files, "generated/src/CanTrcv_PBcfg.c");
    assert!(cantrcv_pbcfg.contains("(UINT32_C(1) << 5u)"));
    assert!(cantrcv_pbcfg.contains("&EcuM_SetWakeupEvent"));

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
        "generated/include/EcuM_Cfg.h",
        "generated/src/EcuM_PBcfg.c",
        "generated/include/Wdg_Cfg.h",
        "generated/src/Wdg_PBcfg.c",
        "generated/include/WdgIf_Cfg.h",
        "generated/src/WdgIf_PBcfg.c",
        "generated/include/WdgM_Cfg.h",
        "generated/src/WdgM_PBcfg.c",
        "generated/include/CanTrcv_Cfg.h",
        "generated/src/CanTrcv_PBcfg.c",
    ] {
        assert!(
            config_only.iter().any(|(p, _)| p == path),
            "missing config-only artifact {path}"
        );
    }
    assert!(!config_only.iter().any(|(p, _)| p.contains("Wdg_Host")
        || p.contains("CanTrcv_Host")
        || p.contains("FreeRTOS")));
    assert!(
        !config_only
            .iter()
            .any(|(p, _)| p == "generated/src/Ecu_RuntimeConfig.c")
    );

    // 3. Projects without these 5 modules remain 100% backward compatible.
    let legacy_dir = scratch.0.join("legacy");
    std::fs::create_dir_all(&legacy_dir).unwrap();
    let (_, legacy_files) = project(
        &single_component_sources(),
        &legacy_dir,
        BuildTarget::LinuxX64ControlledV1,
    );
    for forbidden in [
        "EcuM_Cfg.h",
        "Wdg_Cfg.h",
        "WdgIf_Cfg.h",
        "WdgM_Cfg.h",
        "CanTrcv_Cfg.h",
    ] {
        assert!(
            !legacy_files.iter().any(|(p, _)| p.ends_with(forbidden)),
            "legacy project unexpectedly emitted {forbidden}"
        );
    }
}

#[test]
fn ecum_wdg_cantrcv_rejection_boundaries() {
    let assert_code = |sources: &[InputSource], expected_code: &str| {
        let diagnostics = build(sources).err().expect("expected contract rejection");
        assert!(
            diagnostics.iter().any(|d| d.code == expected_code),
            "expected diagnostic code {expected_code}, got: {diagnostics:#?}"
        );
    };

    // 1. EcuM unsupported FlexGeneral flags.
    for (alarm, reset_loop, prog_irq) in [
        (true, false, false),
        (false, true, false),
        (false, false, true),
    ] {
        let mut s = counter_variant(false, 65535);
        insert_os(&mut s, RES_SCHEDULER);
        insert_ecuc_module(&mut s, &ecum_module_xml(alarm, reset_loop, prog_irq, 5));
        assert_code(&s, "TARGET_PARAMETER_UNSUPPORTED");
    }

    // 2. EcuM wakeup source ID in reserved 0..4 range.
    {
        let mut s = counter_variant(false, 65535);
        insert_os(&mut s, RES_SCHEDULER);
        insert_ecuc_module(&mut s, &ecum_module_xml(false, false, false, 4));
        assert_code(&s, "ECUM_WAKEUP_SOURCE_ID");
    }

    // 3. Wdg OFF default mode when WdgDisableAllowed = false.
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(
            &mut s,
            &wdg_module_xml(false, "0.1", "0.5", "WDGIF_OFF_MODE"),
        );
        assert_code(&s, "WDG_DISABLE_NOT_ALLOWED");
    }

    // 4. Wdg initial timeout exceeding max timeout.
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(
            &mut s,
            &wdg_module_xml(true, "0.6", "0.5", "WDGIF_SLOW_MODE"),
        );
        assert_code(&s, "WDG_TIMEOUT_RANGE");
    }

    // 5. WdgIf dangling WdgIfDriverRef (no Wdg module).
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(&mut s, &wdgif_module_xml("/Configuration/Wdg/WdgGeneral"));
        assert_code(&s, "REFERENCE_UNRESOLVED");
    }

    // 6. WdgM unsupported WdgMSwClusterSupport = ENABLE_SW_CLUSTER_SUPPORT.
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(
            &mut s,
            &wdg_module_xml(true, "0.1", "0.5", "WDGIF_SLOW_MODE"),
        );
        insert_ecuc_module(&mut s, &wdgif_module_xml("/Configuration/Wdg/WdgGeneral"));
        insert_ecuc_module(
            &mut s,
            &wdgm_module_xml(
                Some("ENABLE_SW_CLUSTER_SUPPORT"),
                "/Configuration/WdgM/WdgMGeneral/SeControl/CpWork",
            ),
        );
        assert_code(&s, "TARGET_PARAMETER_UNSUPPORTED");
    }

    // 7. WdgM Deadline supervision spanning two different SEs.
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(
            &mut s,
            &wdg_module_xml(true, "0.1", "0.5", "WDGIF_SLOW_MODE"),
        );
        insert_ecuc_module(&mut s, &wdgif_module_xml("/Configuration/Wdg/WdgGeneral"));
        insert_ecuc_module(
            &mut s,
            &wdgm_module_xml(None, "/Configuration/WdgM/WdgMGeneral/SeCom/CpCom"),
        );
        assert_code(&s, "WDGM_DEADLINE_ENTITY_MISMATCH");
    }

    // 8. CanTrcv unsupported power supply control and HW partial networking.
    for (power, pn) in [(true, false), (false, true)] {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(&mut s, &cantrcv_module_xml(power, pn, None));
        assert_code(&s, "TARGET_PARAMETER_UNSUPPORTED");
    }

    // 9. CanTrcv dangling wakeup source reference (no EcuM configured).
    {
        let mut s = counter_variant(false, 65535);
        insert_ecuc_module(
            &mut s,
            &cantrcv_module_xml(
                false,
                false,
                Some("/Configuration/EcuM/EcuMConfiguration/Common/WakeupCan"),
            ),
        );
        assert_code(&s, "REFERENCE_UNRESOLVED");
    }
}

fn shutdown_sources(
    target: &str,
    flex: bool,
    sleep_ref: bool,
    reset_ref: bool,
) -> Vec<InputSource> {
    let mut xml = ecum_module_xml(false, false, false, 5).replace("EcuMShutdownTargetOff", target);
    xml = xml.replace(
        "EcuMSleepModeId</DEFINITION-REF><VALUE>0",
        "EcuMSleepModeId</DEFINITION-REF><VALUE>7",
    );
    if !flex {
        let start = xml.find("<SHORT-NAME>Flex</SHORT-NAME>").unwrap();
        let start = xml[..start].rfind("<ECUC-CONTAINER-VALUE>").unwrap();
        let end = xml.rfind("      </SUB-CONTAINERS>").unwrap();
        xml.replace_range(start..end, "");
    }
    let xml = xml
        .lines()
        .filter(|line| {
            (sleep_ref || !line.contains("/EcuMDefaultSleepModeRef"))
                && (reset_ref || !line.contains("/EcuMDefaultResetModeRef"))
        })
        .collect::<Vec<_>>()
        .join("\n")
        .replace("<REFERENCE-VALUES>\n              </REFERENCE-VALUES>", "");
    let mut sources = counter_variant(false, 65535);
    crate::support::mainline::parameter(
        &mut sources,
        "OperatingSystem",
        "OsUseResScheduler",
        "true",
    );
    insert_os(&mut sources, RES_SCHEDULER);
    insert_ecuc_module(&mut sources, &xml);
    sources
}

#[test]
fn ecum_shutdown_generates_without_unused_references() {
    for (target, literal, sleep, reset, mode) in [
        ("EcuMShutdownTargetOff", "OFF", false, false, 0),
        ("EcuMShutdownTargetSleep", "SLEEP", true, false, 7),
        ("EcuMShutdownTargetReset", "RESET", false, true, 256),
    ] {
        let sources = shutdown_sources(target, reset, sleep, reset);
        let scratch = Scratch::new();
        let validation = normal_validation(&sources);
        assert!(
            validation.status == autosar_config_core::project_model::ValidationStatus::Passed,
            "{:?}",
            validation.diagnostics
        );
        let workspace = live_pipeline_workspace(&scratch.0.join("inputs"), &sources);
        let plan = workspace.integration_plan().unwrap();
        let config = plan.description().ecum.as_ref().unwrap();
        assert_eq!(config.reset_modes.is_empty(), !reset);
        assert_eq!(config.default_shutdown_mode, mode);
        let (_, files) = project(&sources, &scratch.0, BuildTarget::LinuxX64ControlledV1);
        assert!(
            file(&files, "generated/src/EcuM_PBcfg.c")
                .contains(&format!("ECUM_SHUTDOWN_TARGET_{literal}"))
        );
    }
}

#[test]
fn ecum_shutdown_requires_the_selected_mode_reference() {
    for (target, sleep, reset) in [
        ("EcuMShutdownTargetReset", true, false),
        ("EcuMShutdownTargetSleep", false, true),
    ] {
        let sources = shutdown_sources(target, true, sleep, reset);
        let errors = build(&sources).err().unwrap();
        assert!(
            errors.iter().any(|d| d.code == "ECUM_CONFIGURATION"
                && d.object
                    .as_deref()
                    .is_some_and(|o| o.ends_with("/DefaultTarget"))),
            "{errors:?}"
        );
    }
}

#[test]
fn ecum_shutdown_rejects_dangling_inactive_modes() {
    for mode in ["Flex/Reset0", "Common/Sleep0"] {
        let mut sources = shutdown_sources("EcuMShutdownTargetOff", true, true, true);
        change(
            &mut sources,
            "ecuc.arxml",
            &format!("/{mode}</VALUE-REF>"),
            "/Missing</VALUE-REF>",
        );
        let errors = build(&sources).err().unwrap();
        assert!(
            errors.iter().any(|d| d.code == "REFERENCE_UNRESOLVED"
                && d.object
                    .as_deref()
                    .is_some_and(|o| o.contains("/DefaultTarget"))),
            "{errors:?}"
        );
    }
}
