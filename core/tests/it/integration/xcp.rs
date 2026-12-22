//! Ensure both participants consume one validated CAN/RAM contract.
use super::*;

#[test]
fn xcp_generated_contract() {
    let sources = crate::support::nm::xcp_sources(false);
    let plan = build(&sources).unwrap();
    let files = prepared_pipeline_files(&plan);
    let file = |suffix: &str| {
        std::str::from_utf8(
            &files
                .iter()
                .find(|(p, _)| p.ends_with(suffix))
                .unwrap_or_else(|| panic!("missing {suffix}"))
                .1,
        )
        .unwrap()
    };
    let a2l = file("Xcp.a2l");
    let config_only = autosar_config_core::prepared::prepare_ecu_project_for_mode(
        &plan,
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1,
        autosar_config_core::arxml::DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .into_files();
    let asset = |name: &str| {
        config_only
            .iter()
            .find(|(p, _)| p == name)
            .unwrap()
            .1
            .as_slice()
    };
    assert_eq!(asset("generated/Xcp.a2l"), a2l.as_bytes());
    let manifest: serde_json::Value = serde_json::from_slice(asset(
        autosar_config_core::integration::GENDATA_MANIFEST_PATH,
    ))
    .unwrap();
    assert!(
        manifest["descriptions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "generated/Xcp.a2l")
    );
    // Verifies: SWS_Xcp_00853, ECUC_Xcp_00004, 00005
    assert!(a2l.contains("/begin IF_DATA XCP") && a2l.contains("1000 8 8"));
    assert!(!a2l.contains("OPTIONAL_CMD SHORT_DOWNLOAD"));
    assert!(a2l.contains("CAN_ID_MASTER 0x510") && a2l.contains("CAN_ID_SLAVE 0x511"));
    assert!(a2l.contains("MEASUREMENT Xcp_Ram_Speed") && a2l.contains("ECU_ADDRESS 0x00001000"));
    assert!(a2l.contains("CHARACTERISTIC Xcp_Ram_Gain \"\" VAL_BLK 0x00002000"));
    assert!(file("Xcp_PBcfg.c").contains("4096u, 4u, Xcp_Ram_Speed, NULL_PTR"));
    assert!(file("PduR_PBcfg.c").contains("Xcp_CanIfRxIndication"));
    assert!(file("Host_Implementation.arxml").contains("Xcp_TxConfirmation"));
    for (name, key, value, code) in [
        ("Gain", "XcpAddress", "4097", "XCP_MEMORY_REGION"),
        ("Gain", "XcpAddress", "4294967294", "XCP_MEMORY_REGION"),
        // Rejects: ECUC_Xcp_00181 => ECUC_Xcp_00181, SWS_Xcp_00855, 00856
        (
            "XcpGeneral",
            "XcpFlashProgrammingEnabled",
            "true",
            "XCP_CONFIGURATION",
        ),
    ] {
        let mut bad = sources.clone();
        crate::support::mainline::parameter(&mut bad, name, key, value);
        let Err(issues) = build(&bad) else {
            panic!("accepted {key}={value}")
        };
        assert!(issues.iter().any(|d| d.code == code), "{issues:?}");
    }
}
