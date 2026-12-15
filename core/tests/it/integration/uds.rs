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
    build(&sources).unwrap_or_else(|e| panic!("{e:#?}"));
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
