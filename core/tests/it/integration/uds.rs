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
