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
        "generated/cantrcv/include/CanTrcv_Cfg.h",
        "generated/cantrcv/include/SchM_CanTrcv.h",
        "generated/cantrcv/include/SchM_CanTrcv_Type.h",
        "generated/cantrcv/include/CanTrcv_MemMap.h",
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

#[test]
fn ecum_default_mode_metadata_and_conditional_cardinality() {
    use autosar_config_core::definitions::DefinitionCatalog;
    use autosar_config_core::project_model::ValidationStatus;

    const TARGET: &str = "/AUTOSAR/EcucDefs/EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMDefaultShutdownTarget";
    let catalog = DefinitionCatalog::builtin().unwrap();
    for name in ["EcuMDefaultResetModeRef", "EcuMDefaultSleepModeRef"] {
        let definition = catalog.get(&format!("{TARGET}/{name}")).unwrap();
        assert_eq!(definition.lower_multiplicity, 1);
        assert_eq!(definition.upper_multiplicity, Some(1));
    }

    // ECUC_EcuM_00205 / ECUC_EcuM_00106: only the selected target needs its mode.
    for target in [
        "EcuMShutdownTargetOff",
        "EcuMShutdownTargetReset",
        "EcuMShutdownTargetSleep",
    ] {
        for (sleep, reset) in [(false, false), (false, true), (true, false), (true, true)] {
            let sources = shutdown_sources(target, true, sleep, reset);
            let missing = match target {
                "EcuMShutdownTargetReset" if !reset => Some("EcuMDefaultResetModeRef"),
                "EcuMShutdownTargetSleep" if !sleep => Some("EcuMDefaultSleepModeRef"),
                _ => None,
            };
            let validation = normal_validation(&sources);
            if let Some(name) = missing {
                assert_eq!(validation.status, ValidationStatus::Failed);
                let errors: Vec<_> = validation
                    .diagnostics
                    .iter()
                    .filter(|d| d.code == "MULTIPLICITY_LOWER")
                    .collect();
                assert_eq!(errors.len(), 1, "{validation:?}");
                assert_eq!(
                    errors[0].path.as_deref(),
                    Some("/Configuration/EcuM/EcuMConfiguration/Common/DefaultTarget")
                );
                assert!(
                    serde_json::to_string(&errors[0].witness)
                        .unwrap()
                        .contains(name)
                );
            } else {
                assert_eq!(
                    validation.status,
                    ValidationStatus::Passed,
                    "{validation:?}"
                );
                assert!(build(&sources).is_ok());
            }
        }
    }
}

#[test]
fn ecum_inactive_default_mode_still_enforces_upper_multiplicity() {
    let mut sources = shutdown_sources("EcuMShutdownTargetOff", true, true, true);
    let source = sources
        .iter()
        .find(|s| s.logical_path() == "ecuc.arxml")
        .unwrap();
    let xml = std::str::from_utf8(source.bytes()).unwrap();
    let reference = xml
        .lines()
        .find(|line| line.contains("/EcuMDefaultResetModeRef"))
        .unwrap()
        .to_owned();
    change(
        &mut sources,
        "ecuc.arxml",
        &reference,
        &format!("{reference}\n{reference}"),
    );
    let validation = normal_validation(&sources);
    assert!(
        validation
            .diagnostics
            .iter()
            .any(|d| d.code == "MULTIPLICITY"
                && d.path.as_deref()
                    == Some("/Configuration/EcuM/EcuMConfiguration/Common/DefaultTarget")),
        "{validation:?}"
    );
}

#[test]
fn ecum_layer_deletions_validate_the_resolved_shutdown_target() {
    use autosar_config_core::arxml::{
        BaseReference, LayerAction, LayerObject, LayerOperation, LayerTarget, ProjectBase,
        ProjectLayer, ProjectLayers, base_source_digest,
    };
    use autosar_config_core::project_model::{TypedValue, ValueKind};
    use std::collections::BTreeMap;

    const TARGET: &str = "/AUTOSAR/EcucDefs/EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMDefaultShutdownTarget";
    let operation = |field: &str, action| LayerOperation {
        target: LayerTarget {
            object: LayerObject {
                release: "R24-11".into(),
                definition_type: TARGET.into(),
                path: "/Configuration/EcuM/EcuMConfiguration/Common/DefaultTarget".into(),
                instance_context: Vec::new(),
            },
            field: Some(format!("{TARGET}/{field}")),
        },
        action,
    };
    for (target, reference, accepted) in [
        ("EcuMShutdownTargetOff", "EcuMDefaultResetModeRef", true),
        ("EcuMShutdownTargetOff", "EcuMDefaultSleepModeRef", true),
        ("EcuMShutdownTargetReset", "EcuMDefaultSleepModeRef", true),
        ("EcuMShutdownTargetSleep", "EcuMDefaultResetModeRef", true),
        ("EcuMShutdownTargetReset", "EcuMDefaultResetModeRef", false),
        ("EcuMShutdownTargetSleep", "EcuMDefaultSleepModeRef", false),
    ] {
        let sources = shutdown_sources(target, true, true, true);
        let scratch = Scratch::new();
        let root = scratch.0.join("inputs");
        let workspace = live_pipeline_workspace(&root, &sources);
        let mut manifest = workspace.project_manifest().unwrap().clone();
        let base = ProjectBase {
            reference: BaseReference {
                base_id: "ecum-shutdown".into(),
                revision: "1".into(),
                source_sha256: base_source_digest(
                    sources.iter().map(|s| (s.logical_path(), s.bytes())),
                ),
            },
            release: "R24-11".into(),
            rules: autosar_config_core::rules::rule_set_identity().unwrap(),
            extensions: Vec::new(),
            members: manifest.inputs.iter().map(|i| i.path.clone()).collect(),
            migrations: Vec::new(),
        };
        manifest.layers = Some(ProjectLayers {
            base_reference: base.reference.clone(),
            base,
            project: ProjectLayer::default(),
            groups: BTreeMap::new(),
            selection: BTreeMap::new(),
            conflicts: Vec::new(),
        });
        let path = root.join("workbench-project.json");
        std::fs::write(&path, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();
        let mut workspace =
            autosar_config_core::Workspace::open_project_manifest(&path, &root.join("cache"))
                .unwrap();
        let deletion = operation(reference, LayerAction::Delete);
        let result = workspace.replace_layer_operations(None, vec![deletion.clone()]);
        if accepted {
            result.unwrap();
        } else {
            let errors = result.unwrap_err();
            assert!(
                errors.iter().any(|d| d.code == "ECUM_CONFIGURATION"
                    && d.object.as_deref()
                        == Some("/Configuration/EcuM/EcuMConfiguration/Common/DefaultTarget")),
                "{errors:?}"
            );
            assert!(
                workspace
                    .project_manifest()
                    .unwrap()
                    .layers
                    .as_ref()
                    .unwrap()
                    .project
                    .operations
                    .is_empty()
            );
        }
        // A layer may change the target and remove the now-inactive reference together.
        let next = if reference == "EcuMDefaultResetModeRef" {
            "EcuMShutdownTargetSleep"
        } else {
            "EcuMShutdownTargetReset"
        };
        workspace
            .replace_layer_operations(
                None,
                vec![
                    operation(
                        "EcuMDefaultShutdownTarget",
                        LayerAction::Set {
                            values: vec![TypedValue {
                                kind: ValueKind::Enumeration,
                                lexeme: next.into(),
                            }],
                            default_origin: None,
                        },
                    ),
                    deletion,
                ],
            )
            .unwrap();
        assert!(workspace.integration_plan().is_ok());
        for source in &sources {
            assert_eq!(
                std::fs::read(root.join(source.logical_path())).unwrap(),
                source.bytes()
            );
        }
    }
}

// Verifies: ECUC_CanSM_00137, ECUC_CanIf_00273, 00587, 00654, 00605
// Verifies: SWS_CANIF_00710, 00697, 00362, 00367, 00730
#[test]
fn non_pn_bindings_are_optional_and_use_distinct_ids() {
    use crate::support::mainline::parameter;
    let inputs = crate::support::nm::transceiver();
    for (sources, bound) in [
        (&inputs, true),
        (&crate::support::nm::sources(1, 0, false, false), false),
    ] {
        let plan = build(sources).unwrap();
        let files = prepare_ecu_project_for_mode(
            &plan,
            BuildTarget::LinuxX64ControlledV1,
            DeliveryMode::ConfigOnly,
            false,
        )
        .unwrap()
        .into_files();
        let canif = file(&files, "generated/src/CanIf_PBcfg.c");
        let cansm = file(&files, "generated/src/CanSM_PBcfg.c");
        assert_eq!(canif.contains("CanTrcv"), bound);
        assert_eq!(
            canif.contains("static const CanIf_TransceiverType canif_transceivers[]"),
            bound
        );
        let compact = canif.split_whitespace().collect::<String>();
        let expected = if bound {
            ".transceivers=canif_transceivers,.transceiver_count=1u,"
        } else {
            ".transceivers=NULL_PTR,.transceiver_count=0u,"
        };
        assert!(compact.contains(expected), "{canif}");
        assert!(
            file(&files, "generated/include/Bsw_ProfileConfig.h")
                .lines()
                .any(|line| line.split_whitespace().take(3).eq([
                    "#define",
                    "CANIF_DEV_ERROR_DETECT",
                    "STD_OFF"
                ]))
        );
        assert_eq!(canif.contains("&CanSM_TransceiverModeIndication"), bound);
        assert_eq!(cansm.contains("&CanIf_SetTrcvMode"), bound);
        if bound {
            assert!(cansm.contains("CanIfConf_CanIfTrcvCfg_Phy"), "{cansm}");
            assert!(
                file(&files, "generated/src/CanTrcv_PBcfg.c").contains("&CanIf_TrcvModeIndication")
            );
        }
    }
    // Rejects: ECUC_CanIf_00686 => SWS_CANIF_00698
    for (user, callback, valid) in [
        ("CAN_SM", "CanSM_TransceiverModeIndication", true),
        ("CAN_SM", "Other", false),
        ("CDD", "Other", false),
    ] {
        let mut dispatch = crate::support::nm::transceiver();
        for (name, kind, v) in [
            ("CanIfDispatchUserTrcvModeIndicationUL", "ENUMERATION", user),
            (
                "CanIfDispatchUserTrcvModeIndicationName",
                "FUNCTION-NAME",
                callback,
            ),
        ] {
            super::single_component::add_to_container(
                &mut dispatch,
                "Dispatch",
                "/AUTOSAR/EcucDefs/CanIf/CanIfDispatchCfg",
                name,
                &format!("{kind}:{v}"),
                "",
            );
        }
        assert_eq!(build(&dispatch).is_ok(), valid, "{user} {callback}");
    }
    // Rejects: ECUC_CanIf_00606
    for (owner, field, invalid) in [
        ("Phy", "CanIfTrcvWakeupSupport", "true"),
        ("Phy", "CanIfTrcvId", "1"),
        ("Channel0", "CanTrcvChannelUsed", "false"),
    ] {
        let mut broken = crate::support::nm::transceiver();
        parameter(&mut broken, owner, field, invalid);
        assert!(build(&broken).is_err(), "{field}");
    }
}

#[test]
fn explicit_can_sm_dispatch_requires_a_bound_network() {
    use crate::support::{mainline, nm};
    for mut inputs in [mainline::inputs(), nm::sources(1, 0, false, false)] {
        nm::add_transceiver(&mut inputs);
        build(&inputs).unwrap();
        super::single_component::add_to_container(
            &mut inputs,
            "Dispatch",
            "/AUTOSAR/EcucDefs/CanIf/CanIfDispatchCfg",
            "CanIfDispatchUserTrcvModeIndicationUL",
            "ENUMERATION:CAN_SM",
            "",
        );
        assert!(build(&inputs).is_err());
    }
}

#[test]
fn non_pn_bindings_map_both_directions_and_require_unique_owners() {
    use crate::support::mainline::{named, parameter, subtree, xml_edit};
    use crate::support::nm;
    let mut inputs = nm::sources(2, 0, false, false);
    nm::add_transceiver(&mut inputs);
    nm::bind_transceiver(&mut inputs, "Network0", "Phy");
    nm::bind_transceiver(&mut inputs, "Network1", "PhyB");
    let ecuc = "ecuc.arxml";
    let container = "ECUC-CONTAINER-VALUE";
    for (original, second) in [("Channel0", "Channel1"), ("Phy", "PhyB")] {
        xml_edit(
            &mut inputs,
            ecuc,
            |n| named(n, container, original),
            |text| {
                format!(
                    "{text}{}",
                    text.replace(original, second)
                        .replace("/Channel0", "/Channel1")
                )
            },
        );
    }
    parameter(&mut inputs, "Channel1", "CanTrcvChannelId", "3");
    parameter(&mut inputs, "PhyB", "CanIfTrcvId", "1");
    let plan = build(&inputs).unwrap();
    let files = prepare_ecu_project_for_mode(
        &plan,
        BuildTarget::LinuxX64ControlledV1,
        DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .into_files();
    let fields = |path: &str, field: &str| {
        file(&files, path)
            .lines()
            .filter_map(|line| {
                let (name, value) = line.split_once('=')?;
                (name.trim() == field).then(|| value.trim().trim_end_matches(',').to_owned())
            })
            .collect::<Vec<_>>()
    };
    let driver = "generated/src/CanTrcv_PBcfg.c";
    assert_eq!(
        fields("generated/src/CanIf_PBcfg.c", ".channel"),
        ["7u", "3u"]
    );
    assert_eq!(
        fields(driver, ".channel_id"),
        [
            "CanTrcvConf_CanTrcvChannel_Channel1",
            "CanTrcvConf_CanTrcvChannel_Channel0"
        ]
    );
    assert_eq!(fields(driver, ".can_if_id"), ["1u", "0u"]);
    for (before, after) in [
        (
            "/Configuration/CanIf/Driver/PhyB",
            "/Configuration/CanIf/Driver/Phy",
        ),
        (
            "/Configuration/CanTrcv/ConfigSet/Channel1",
            "/Configuration/CanTrcv/ConfigSet/Channel0",
        ),
    ] {
        let mut duplicate = inputs.clone();
        change(&mut duplicate, ecuc, before, after);
        assert!(build(&duplicate).is_err(), "{before}");
    }
    let mut split = inputs.clone();
    let phy = subtree(&split, ecuc, container, "PhyB");
    change(&mut split, ecuc, &phy, "");
    xml_edit(
        &mut split,
        ecuc,
        |n| named(n, container, "Driver"),
        |text| {
            let first = subtree(&inputs, ecuc, container, "Phy");
            format!(
                "{text}{}",
                text.replace(&first, &phy).replace(">Driver<", ">DriverB<")
            )
        },
    );
    change(&mut split, ecuc, "/Driver/PhyB", "/DriverB/PhyB");
    assert!(build(&split).is_err());
    xml_edit(
        &mut inputs,
        ecuc,
        |n| named(n, "ECUC-MODULE-CONFIGURATION-VALUES", "CanTrcv"),
        |_| String::new(),
    );
    assert!(build(&inputs).is_err());
}
