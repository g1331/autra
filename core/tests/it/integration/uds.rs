use super::*;

#[test]
fn uds_services_form_a_validated_plan() {
    let sources = crate::support::uds::sources();
    let plan = build(&sources).unwrap_or_else(|errors| panic!("{errors:#?}"));
    assert!(plan.description().diagnostic_transport.is_some());
}

#[test]
fn uds_configuration_rejects_inconsistent_lengths_access_and_bindings() {
    use super::single_component::rejected_at;
    use crate::support::mainline::parameter;
    let control = crate::support::uds::sources();
    for (owner, field, value, code, path) in [
        (
            "LevelOne",
            "DcmDspSecuritySeedSize",
            "5",
            "DIAGNOSTIC_SERVICE_BINDING",
            "/Configuration/Dcm/Config/Dsp/Security/LevelOne",
        ),
        (
            "LevelOne",
            "DcmDspSecurityDelayTime",
            "0",
            "DIAGNOSTIC_SECURITY",
            "/Configuration/Dcm/Config/Dsp/Security/LevelOne",
        ),
        (
            "SampleRoutine",
            "DcmDspRoutineUsePort",
            "false",
            "DIAGNOSTIC_ROUTINE",
            "/Configuration/Dcm/Config/Dsp/SampleRoutine",
        ),
        (
            "SecondaryDid",
            "DcmDspDidIdentifier",
            "4660",
            "DIAGNOSTIC_WRITE_DID",
            "/Configuration/Dcm/Config/Dsp/SecondaryDidInfo/Write",
        ),
    ] {
        let mut sources = control.clone();
        parameter(&mut sources, owner, field, value);
        rejected_at(&sources, code, "ecuc.arxml", path);
    }
    let mut sources = control;
    crate::support::mainline::diagnostic_buffer_capacity(&mut sources, 512);
    let plan = build(&sources).unwrap();
    assert_eq!(
        plan.description()
            .diagnostic_transport
            .as_ref()
            .unwrap()
            .buffer_bytes,
        512
    );
    parameter(&mut sources, "Pdus", "PduLengthTypeEnum", "UINT8");
    rejected_at(
        &sources,
        "LENGTH_CONFLICT",
        "ecuc.arxml",
        "/Configuration/Dcm/Config/Dsl/RxBuffer",
    );
}

#[test]
fn communication_control_and_restart_plan() {
    let sources = crate::support::uds::control_sources();
    let plan = build(&sources).unwrap_or_else(|e| panic!("{e:#?}"));
    let files = prepared_pipeline_files(&plan);
    let xml = &files
        .iter()
        .find(|(file, _)| file == "generated/descriptions/Host_Implementation.arxml")
        .unwrap()
        .1;
    let doc = roxmltree::Document::parse(std::str::from_utf8(xml).unwrap()).unwrap();
    for service in ["Nm_EnableCommunication", "Nm_DisableCommunication"] {
        assert!(
            doc.descendants()
                .any(|n| named(n, "BSW-MODULE-ENTRY", service))
        );
    }
    for boot in [
        "DCM_SYS_BOOT",
        "DCM_OEM_BOOT_RESPAPP",
        "DCM_SYS_BOOT_RESPAPP",
    ] {
        let mut valid = sources.clone();
        crate::support::mainline::parameter(
            &mut valid,
            "DCM_PROGRAMMING_SESSION",
            "DcmDspSessionForBoot",
            boot,
        );
        build(&valid).unwrap_or_else(|e| panic!("{boot}: {e:#?}"));
    }
    for (owner, key, value) in [
        ("Specific", "DcmDspSubnetNumber", "15"),
        ("General", "BswMDcmEnabled", "false"),
        ("Global", "CanNmComControlEnabled", "false"),
        ("Features", "NmComControlEnabled", "false"),
        // Rejects: ECUC_Nm_00242 => SWS_Nm_00286, 00287
        ("Channel0", "NmPassiveModeEnabled", "true"),
        (
            "DCM_PROGRAMMING_SESSION",
            "DcmDspSessionForBoot",
            "DCM_NO_BOOT",
        ),
        ("UdsOnCan", "DcmSendRespPendOnRestart", "true"),
        ("Reset1", "DcmDspEcuResetId", "3"),
    ] {
        let mut invalid = sources.clone();
        crate::support::mainline::parameter(&mut invalid, owner, key, value);
        assert!(build(&invalid).is_err(), "{key}={value}");
    }
}

#[test]
fn testbench_catalog_exposes_comm_control_ecu_reset_and_programming_session() {
    use autosar_config_core::integration::testbench::{
        TestbenchBootloaderType, TestbenchCatalog, TestbenchRestartResponseTiming,
    };

    // Baseline UDS project without 0x28 / 0x11 / 0x10 02 must honestly report all three disabled.
    let baseline_plan = build(&crate::support::uds::sources()).unwrap();
    let baseline_catalog = TestbenchCatalog::from_plan(baseline_plan.description());
    let baseline_diag = baseline_catalog
        .diagnostic
        .as_ref()
        .expect("baseline diagnostic catalog");
    assert!(!baseline_diag.supported_services.contains(&0x11));
    assert!(!baseline_diag.supported_services.contains(&0x28));
    assert!(!baseline_diag.communication_control.enabled);
    assert!(baseline_diag.communication_control.control_types.is_empty());
    assert!(
        baseline_diag
            .communication_control
            .communication_types
            .is_empty()
    );
    assert!(baseline_diag.communication_control.subnets.is_empty());
    assert!(!baseline_diag.ecu_reset.enabled);
    assert!(baseline_diag.ecu_reset.reset_types.is_empty());
    assert!(!baseline_diag.programming_session.enabled);
    assert_eq!(baseline_diag.programming_session.boot_type, None);
    assert_eq!(baseline_diag.programming_session.response_timing, None);

    // Full control/boot project must expose exact configured subnets, control types, reset types, and boot handoff.
    let control_sources = crate::support::uds::control_sources();
    let control_plan = build(&control_sources).unwrap();
    let control_catalog = TestbenchCatalog::from_plan(control_plan.description());
    let control_diag = control_catalog
        .diagnostic
        .as_ref()
        .expect("control diagnostic catalog");
    assert!(control_diag.supported_services.contains(&0x11));
    assert!(control_diag.supported_services.contains(&0x28));

    let cc = &control_diag.communication_control;
    assert!(cc.enabled);
    assert_eq!(cc.control_types, vec![0x00, 0x01, 0x02, 0x03]);
    assert_eq!(cc.communication_types, vec![0x01, 0x02, 0x03]);
    assert_eq!(cc.subnets, vec![0x00, 0x02, 0x0F]);
    assert_eq!(cc.sessions, vec![0x03]);
    assert!(cc.security_levels.is_empty());
    let sub1 = cc
        .subfunction_access
        .iter()
        .find(|a| a.subfunction == 0x01)
        .expect("subfunction 0x01 access");
    assert_eq!(sub1.security_levels, vec![1]);
    let sub2 = cc
        .subfunction_access
        .iter()
        .find(|a| a.subfunction == 0x02)
        .expect("subfunction 0x02 access");
    assert_eq!(sub2.sessions, vec![0x01]);

    let rst = &control_diag.ecu_reset;
    assert!(rst.enabled);
    assert_eq!(rst.reset_types.len(), 2);
    assert_eq!(rst.reset_types[0].reset_type, 0x01);
    assert_eq!(rst.reset_types[0].name, "HardReset");
    assert_eq!(
        rst.reset_types[0].response_timing,
        TestbenchRestartResponseTiming::AfterReset
    );
    assert_eq!(rst.reset_types[1].reset_type, 0x03);
    assert_eq!(rst.reset_types[1].name, "SoftReset");
    assert_eq!(
        rst.reset_types[1].response_timing,
        TestbenchRestartResponseTiming::BeforeReset
    );

    let prog = &control_diag.programming_session;
    assert!(prog.enabled);
    assert_eq!(prog.boot_type, Some(TestbenchBootloaderType::OemBoot));
    assert_eq!(
        prog.response_timing,
        Some(TestbenchRestartResponseTiming::AfterReset)
    );

    // Verify SysBoot + BeforeReset variant is reflected accurately.
    let mut sys_respapp = control_sources;
    crate::support::mainline::parameter(
        &mut sys_respapp,
        "DCM_PROGRAMMING_SESSION",
        "DcmDspSessionForBoot",
        "DCM_SYS_BOOT_RESPAPP",
    );
    let sys_plan = build(&sys_respapp).unwrap();
    let sys_catalog = TestbenchCatalog::from_plan(sys_plan.description());
    let sys_prog = &sys_catalog
        .diagnostic
        .as_ref()
        .expect("sys boot diagnostic catalog")
        .programming_session;
    assert!(sys_prog.enabled);
    assert_eq!(sys_prog.boot_type, Some(TestbenchBootloaderType::SysBoot));
    assert_eq!(
        sys_prog.response_timing,
        Some(TestbenchRestartResponseTiming::BeforeReset)
    );
}

#[test]
fn bswm_dcm_delivery_tracks_communication_control() {
    // Verifies: SWS_BswM_00279
    use autosar_config_core::arxml::DeliveryMode;
    use autosar_config_core::prepared::prepare_ecu_project_for_mode;
    use autosar_config_core::target::BuildTarget;

    for (sources, enabled) in [
        (crate::support::uds::sources(), false),
        (crate::support::uds::control_sources(), true),
    ] {
        let plan = build(&sources).unwrap();
        let standalone = prepared_pipeline_files(&plan);
        let config_only = prepare_ecu_project_for_mode(
            &plan,
            BuildTarget::LinuxX64ControlledV1,
            DeliveryMode::ConfigOnly,
            false,
        )
        .unwrap()
        .into_files();
        assert_eq!(
            standalone
                .iter()
                .any(|(path, _)| path.ends_with("/BswM_Dcm.h")),
            enabled
        );
        let runtime =
            crate::support::os_variants::file(&standalone, "generated/src/Ecu_RuntimeConfig.c");
        assert_eq!(runtime.contains("#include \"BswM_Dcm.h\""), enabled);
        assert_eq!(
            runtime.contains("BswM_Dcm_CommunicationMode_CurrentState"),
            enabled
        );

        // GenData leaves runtime bindings and private headers to the external BSW.
        for (path, bytes) in &config_only {
            assert!(!path.ends_with("/BswM_Dcm.h"));
            if path.ends_with(".c") || path.ends_with(".h") {
                assert!(
                    !String::from_utf8_lossy(bytes).contains("BswM_Dcm.h"),
                    "{path}"
                );
            }
        }
        for files in [&standalone, &config_only] {
            let profile =
                crate::support::os_variants::file(files, "generated/include/Bsw_ProfileConfig.h");
            assert_eq!(profile.contains("DCM_COMM_CONTROL"), enabled);
        }
    }
}
