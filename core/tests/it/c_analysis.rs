//! Generation of the static-analysis samples (no compiler or official archives).

use crate::support::{analysis_samples, com_phase_two, mainline, workspace::Scratch};

#[test]
fn com_group_queue_opaque_configuration_boundaries() {
    for (field, value) in [
        ("ComSignalEndianness", "BIG_ENDIAN"),
        ("ComSignalEndianness", "LITTLE_ENDIAN"),
        ("ComSignalLength", "4"),
    ] {
        let mut sources = com_phase_two::grouped_receiver_sources(false);
        mainline::parameter(&mut sources, "Bytes", field, value);
        let rejected = mainline::build(&sources)
            .err()
            .expect("expected invalid group member");
        assert!(
            rejected.iter().any(|diagnostic| {
                diagnostic.code == "TYPE_CONFLICT"
                    && diagnostic.object.as_deref()
                        == Some("/Configuration/Com/Config/RxRecordGroup/Bytes")
            }),
            "{field}={value}: {rejected:#?}"
        );
    }
}

#[test]
fn nm_profiles_enforce_passive_mode_and_direct_routes() {
    use crate::support::nm;
    for (channels, configured, passive) in
        [(1, 0, false), (1, 1, true), (2, 1, false), (2, 2, false)]
    {
        mainline::build(&nm::sources(channels, configured, passive, false)).unwrap_or_else(
            |issues| {
                panic!(
                    "channels={channels}, configured={configured}, passive={passive}: {issues:#?}"
                )
            },
        );
    }
    let mut mismatch = nm::sources(1, 1, true, false);
    mainline::parameter(&mut mismatch, "Channel0", "NmPassiveModeEnabled", "false");
    let issues = mainline::build(&mismatch)
        .err()
        .expect("mixed passive mode was accepted");
    assert!(
        issues.iter().any(|issue| issue.code == "NM_CONFIGURATION"
            && issue.object.as_deref() == Some("/Configuration/Nm/Channel0")),
        "{issues:#?}"
    );
    let mut burst = nm::sources(1, 1, false, false);
    mainline::parameter(&mut burst, "Channel0", "CanNmImmediateNmTransmissions", "1");
    let issues = mainline::build(&burst)
        .err()
        .expect("immediate NM burst was accepted");
    assert!(
        issues.iter().any(
            |issue| issue.code == "NM_IMMEDIATE_TRANSMISSION_UNSUPPORTED"
                && issue.object.as_deref() == Some("/Configuration/CanNm/Global/Channel0")
        ),
        "{issues:#?}"
    );
    // ECUC_CanNm_00025: when CBV is OFF, enabled NID must sit at BYTE_0 (never BYTE_1).
    let mut nid_byte0_cbv_off = nm::sources(1, 1, false, false);
    mainline::parameter(
        &mut nid_byte0_cbv_off,
        "Channel0",
        "CanNmNodeDetectionEnabled",
        "false",
    );
    mainline::parameter(
        &mut nid_byte0_cbv_off,
        "Channel0",
        "CanNmPduNidPosition",
        "CANNM_PDU_BYTE_0",
    );
    mainline::parameter(
        &mut nid_byte0_cbv_off,
        "Channel0",
        "CanNmPduCbvPosition",
        "CANNM_PDU_OFF",
    );
    mainline::build(&nid_byte0_cbv_off)
        .unwrap_or_else(|issues| panic!("BYTE_0 + CBV OFF should remain valid: {issues:#?}"));

    let mut nid_byte1_cbv_off = nid_byte0_cbv_off;
    mainline::parameter(
        &mut nid_byte1_cbv_off,
        "Channel0",
        "CanNmPduNidPosition",
        "CANNM_PDU_BYTE_1",
    );
    let issues = mainline::build(&nid_byte1_cbv_off)
        .err()
        .expect("NID at BYTE_1 with CBV OFF must be rejected");
    assert!(
        issues.iter().any(|issue| issue.code == "NM_CONFIGURATION"
            && issue.object.as_deref() == Some("/Configuration/CanNm/Global/Channel0")),
        "{issues:#?}"
    );
}

#[test]
fn nm_accepts_zero_cycle_offset_and_hex_integers() {
    let scratch = Scratch::new();
    let mut sources = crate::support::nm::sources(1, 1, false, false);
    for (field, value) in [
        ("CanNmMsgCycleOffset", "0"),
        ("CanNmNodeId", "0x12"),
        ("CanNmImmediateNmTransmissions", "0x0"),
    ] {
        mainline::parameter(&mut sources, "Channel0", field, value);
    }
    let plan = mainline::build(&sources).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let (project, _) = mainline::single_component_project_from(
        &scratch.0,
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1,
        &plan,
    );
    let metadata: serde_json::Value =
        serde_json::from_slice(&std::fs::read(project.join("meta/integration.json")).unwrap())
            .unwrap();
    let channel = &metadata["networkManagement"]["canNm"][0];
    // Verifies: ECUC_CanNm_00029, 00031
    assert_eq!(channel["offset"], 0);
    assert_eq!(channel["nodeId"], 18);

    for field in [
        "CanNmMsgCycleTime",
        "CanNmRepeatMessageTime",
        "CanNmTimeoutTime",
    ] {
        let mut invalid = sources.clone();
        mainline::parameter(&mut invalid, "Channel0", field, "0");
        let issues = mainline::build(&invalid)
            .err()
            .expect("zero duration accepted");
        assert!(
            issues.iter().any(|issue| issue.code == "NM_TIMEBASE"),
            "{issues:#?}"
        );
    }
}

/// Writes the samples to `AUTOSAR_C_ANALYSIS_SAMPLES` when set, for CI and
/// `c-check`; otherwise to a scratch directory that is removed afterwards.
#[test]
fn generated_c_analysis_samples() {
    let scratch = Scratch::new();
    let output = std::env::var_os("AUTOSAR_C_ANALYSIS_SAMPLES")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| scratch.0.join("samples"));
    assert!(
        !output.exists(),
        "Sample output must be new; refusing to overwrite {}",
        output.display()
    );
    analysis_samples::generate(&output, &scratch);
    let standard = output.join("standard-ecu/generated/src");
    let nvm = std::fs::read_to_string(standard.join("NvM_PBcfg.c")).unwrap();
    assert!(
        nvm.split_whitespace()
            .collect::<Vec<_>>()
            .windows(3)
            .any(|w| w == [".management", "=", "NVM_BLOCK_NATIVE,"])
    );
    let schm = std::fs::read_to_string(standard.join("SchM_Main.c")).unwrap();
    assert!(schm.contains("= {.partition = 0u};"));
    for (sample, id) in [("standard-ecu", "0x700u"), ("no-diagnostic", "0xFFFFFFFFu")] {
        let target = std::fs::read_to_string(
            output
                .join(sample)
                .join("generated/include/Ecu_TargetConfig.h"),
        )
        .unwrap();
        assert!(
            target
                .split_whitespace()
                .collect::<Vec<_>>()
                .windows(3)
                .any(|w| w == ["#define", "ECU_TARGET_DIAGNOSTIC_RX_CAN_ID", id]),
            "{sample}"
        );
    }
    for (sample, id, length, mapping_count) in [
        ("standard-ecu", "UINT16", "UINT16", 23),
        ("user-application", "UINT16", "UINT16", 23),
        ("component-pipeline", "UINT8", "UINT32", 25),
        ("no-diagnostic", "UINT8", "UINT8", 24),
        ("production-can", "UINT16", "UINT16", 23),
        ("host-cantp", "UINT16", "UINT16", 23),
        ("host-persistence", "UINT16", "UINT16", 24),
        ("host-dem", "UINT16", "UINT16", 26),
        ("host-xcp", "UINT16", "UINT16", 24),
        ("host-uds", "UINT16", "UINT16", 25),
        ("host-control", "UINT16", "UINT16", 28),
        ("host-nm", "UINT16", "UINT16", 28),
        ("host-can-transceiver", "UINT16", "UINT16", 25),
        ("host-ecum-wdg-cantrcv", "UINT16", "UINT16", 28),
        ("host-io-mcal", "UINT16", "UINT16", 27),
        ("host-lin-stack", "UINT16", "UINT16", 27),
        ("host-osek-nm", "UINT16", "UINT16", 26),
        ("host-dual-bus-nm", "UINT16", "UINT16", 27),
    ] {
        let include = output.join(sample).join("generated/include");
        // The bridge uses the host .text section and runs only in the host delivery layer.
        let host_mapping = include.join("Ecu_HostBridge_MemMap.h");
        assert!(
            host_mapping.is_file(),
            "{sample}: missing host bridge mapping"
        );
        assert!(include.join("E2E_MemMap.h").is_file(), "{sample}");
        let mappings = std::fs::read_dir(&include)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| {
                *path != host_mapping
                    && path
                        .file_name()
                        .unwrap()
                        .to_string_lossy()
                        .ends_with("_MemMap.h")
            })
            .collect::<Vec<_>>();
        assert_eq!(mappings.len(), mapping_count, "{sample}: mapping headers");
        for path in mappings {
            let contents = std::fs::read_to_string(&path).unwrap();
            let file_comment = contents.split_once("*/").unwrap().0;
            assert!(
                file_comment.starts_with("/**\n")
                    && file_comment.contains("AUTO-GENERATED  |  DO NOT EDIT")
                    && file_comment.contains("@file")
                    && file_comment.contains("MR12 DIR 4.10 VIOLATION:"),
                "{sample}: {} requires its D4.10 file record",
                path.display()
            );
        }
        let metadata: serde_json::Value = serde_json::from_slice(
            &std::fs::read(output.join(sample).join("meta/integration.json")).unwrap(),
        )
        .unwrap();
        let target: serde_json::Value = serde_json::from_slice(
            &std::fs::read(output.join(sample).join("target.json")).unwrap(),
        )
        .unwrap();
        let sources = target["sources"].as_array().unwrap();
        for path in [
            "mcal/Can/src/Can.c",
            "mcal/Fls/src/Fls.c",
            "integration/src/Fls_HostSector.c",
            "integration/src/SchM_Fls_Host.c",
        ] {
            assert!(
                sources.iter().any(|source| source == path),
                "{sample}: {path}"
            );
        }
        let includes = target["includePaths"].as_array().unwrap();
        assert!(includes.iter().any(|path| path == "common/include"));
        for (original, delivered) in metadata["originalBswSources"].as_object().unwrap() {
            if !(original.starts_with("runtime/bsw/") || original.starts_with("runtime/mcal/")) {
                continue;
            }
            let delivered = delivered.as_str().unwrap();
            assert_eq!(original.strip_prefix("runtime/"), Some(delivered));
            let (directory, _) = delivered.rsplit_once('/').unwrap();
            assert!(
                includes.iter().any(|path| path == directory),
                "{sample}: {directory}"
            );
            if delivered.ends_with(".c") {
                assert!(
                    sources.iter().any(|source| source == delivered),
                    "{sample}: {delivered}"
                );
            }
        }
        let flags = target["compilerFlags"].as_array().unwrap();
        let xcp = sample == "host-xcp";
        assert_eq!(include.join("Xcp_Cfg.h").is_file(), xcp);
        assert_eq!(output.join(sample).join("generated/Xcp.a2l").is_file(), xcp);
        let fim = sample == "host-dem";
        assert_eq!(flags.iter().any(|flag| flag == "-DAUTRA_HOST_FIM=1"), fim);
        assert_eq!(include.join("FiM_Cfg.h").is_file(), fim);
        assert_eq!(
            sources
                .iter()
                .any(|path| path == "integration/src/SchM_FiM_Host.c"),
            fim
        );
        assert!(
            flags.iter().any(|flag| flag == "-fexceptions"),
            "{sample}: native unwind contract"
        );
        assert!(
            !flags
                .iter()
                .any(|flag| flag.as_str().unwrap().starts_with("-D_GNU_SOURCE")),
            "{sample}: reserved feature selection"
        );
        let communication = &metadata["plan"]["communicationRuntime"];
        assert_eq!(communication["pduIdType"], id, "{sample}: PDU ID selection");
        assert_eq!(
            communication["pduLengthType"], length,
            "{sample}: PDU length selection"
        );
    }
}

/// The new mechanism has a sealed, real-application input beside the four regression profiles.
#[test]
fn typed_synchronous_application_analysis_sample() {
    use autosar_config_core::target::BuildTarget;
    let sources = mainline::typed_operation_inputs();
    let plan = mainline::build(&sources).unwrap();
    let scratch = Scratch::new();
    let output = std::env::var_os("AUTOSAR_TYPED_C_ANALYSIS_SAMPLE")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| scratch.0.join("typed-services"));
    let target = if cfg!(windows) {
        BuildTarget::WindowsX64ControlledV1
    } else {
        BuildTarget::LinuxX64ControlledV1
    };
    mainline::prepared_typed_pipeline(&plan, target)
        .generate(&output)
        .unwrap();
    assert!(output.join("generated/src/Rte.c").is_file());
}

#[test]
fn mapped_bsw_service_analysis_sample() {
    let plan = mainline::build(&mainline::mapped_operation_inputs()).unwrap();
    let scratch = Scratch::new();
    let output = std::env::var_os("AUTOSAR_BSW_C_ANALYSIS_SAMPLE")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| scratch.0.join("mapped-services"));
    assert!(!output.exists());
    let target = if cfg!(windows) {
        autosar_config_core::target::BuildTarget::WindowsX64ControlledV1
    } else {
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1
    };
    mainline::write_files(
        &output,
        &mainline::prepared_pipeline_files_for_target(&plan, target),
    );
    assert!(output.join("generated/src/Rte.c").is_file());
}

#[test]
fn synchronized_mode_analysis_sample() {
    let plan = mainline::build(&mainline::mode_binding_inputs()).unwrap();
    let scratch = Scratch::new();
    let output = std::env::var_os("AUTOSAR_MODE_C_ANALYSIS_SAMPLE")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| scratch.0.join("synchronized-modes"));
    assert!(!output.exists());
    let target = if cfg!(windows) {
        autosar_config_core::target::BuildTarget::WindowsX64ControlledV1
    } else {
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1
    };
    mainline::write_files(
        &output,
        &mainline::prepared_pipeline_files_for_target(&plan, target),
    );
    assert!(output.join("generated/src/SchM_Main.c").is_file());
}

#[test]
fn dcm_services_analysis_sample() {
    let plan = mainline::build(&mainline::dcm_service_inputs()).unwrap();
    let scratch = Scratch::new();
    let output = std::env::var_os("AUTOSAR_DCM_C_ANALYSIS_SAMPLE")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| scratch.0.join("dcm-services"));
    assert!(!output.exists());
    let target = if cfg!(windows) {
        autosar_config_core::target::BuildTarget::WindowsX64ControlledV1
    } else {
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1
    };
    let applications: Vec<_> = plan
        .application_slot_descriptors()
        .unwrap()
        .iter()
        .map(|slot| {
            let file = slot.source_paths[0].rsplit('/').next().unwrap();
            let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fixtures/component-pipeline/applications")
                .join(file);
            let mut text = std::fs::read_to_string(fixture).unwrap();
            if file == "Observe.c" {
                text = text.replace(
                    "    (void)Observe_CallContext(TRUE);",
                    r#"
    Dcm_SecLevelType security = 0u;
    Dcm_SesCtrlType session = 0u;
    Std_ReturnType status = Rte_Call_Diagnostics_GetSecurityLevel(&security);
    if (status == RTE_E_DCMServices_E_OK) {
        status = Rte_Call_Diagnostics_GetSesCtrlType(&session);
    }
    if (status == RTE_E_DCMServices_E_OK) {
        status = Rte_Call_Diagnostics_ResetToDefaultSession();
    }
    if (status == RTE_E_DCMServices_E_OK) {
        status = Rte_Call_Diagnostics_SetActiveDiagnostic(TRUE);
    }
    (void)Observe_Result(security, session, 0u, status);
    (void)Observe_CallContext(TRUE);"#,
                );
            }
            let path = scratch.0.join(file);
            std::fs::write(&path, text).unwrap();
            autosar_config_core::ApplicationSource {
                component_instance: slot
                    .producer_slot
                    .strip_prefix("singlecore-ecu-v1:")
                    .unwrap()
                    .into(),
                path,
            }
        })
        .collect();
    autosar_config_core::prepare_ecu_project_with_applications(&plan, target, &applications)
        .unwrap()
        .generate(&output)
        .unwrap();
}
