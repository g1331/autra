//! Ensure both participants consume one validated CAN/RAM contract.
use super::*;

#[test]
fn xcp_dev_error_detect_follows_ecuc() {
    for (value, expected) in [("true", "STD_ON"), ("false", "STD_OFF")] {
        let mut sources = crate::support::nm::xcp_sources(false);
        parameter(&mut sources, "XcpGeneral", "XcpDevErrorDetect", value);
        let files = prepared_pipeline_files(&build(&sources).unwrap());
        let (_, header) = files
            .iter()
            .find(|(p, _)| p.ends_with("Xcp_Cfg.h"))
            .unwrap();
        let config = super::collapse_c_ws(std::str::from_utf8(header).unwrap());
        assert!(config.contains(&format!("#define XCP_DEV_ERROR_DETECT {expected}")));
    }
}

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
        ("Gain", "AutraXcpAddress", "4097", "XCP_MEMORY_REGION"),
        ("Gain", "AutraXcpAddress", "4294967294", "XCP_MEMORY_REGION"),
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

#[test]
fn xcp_r24_11_mod_bounds_accept_standard_values_while_profile_rejects_them() {
    use autosar_config_core::definitions::DefinitionCatalog;
    use autosar_config_core::integration::InputSource;
    use autosar_config_core::model::Severity;
    use autosar_config_core::project_model::{ValidationScope, ValueKind};

    let catalog = DefinitionCatalog::builtin().unwrap();
    let dev_error = catalog
        .get("/AUTOSAR/EcucDefs/Xcp/XcpGeneral/XcpDevErrorDetect")
        .unwrap();
    assert_eq!(
        dev_error
            .default_value
            .as_ref()
            .map(|v| (v.kind, v.lexeme.as_str())),
        Some((ValueKind::Boolean, "false"))
    );
    assert_eq!(
        dev_error.default_origin.as_deref(),
        Some("builtin:product-ecuc-r24-11")
    );
    assert_eq!(
        catalog
            .get("/AUTOSAR/EcucDefs/Xcp/XcpGeneral/XcpMaxCto")
            .unwrap()
            .maximum
            .as_deref(),
        Some("255")
    );
    assert_eq!(
        catalog
            .get("/AUTOSAR/EcucDefs/Xcp/XcpGeneral/XcpMaxDto")
            .unwrap()
            .maximum
            .as_deref(),
        Some("65535")
    );
    let xcp_pdu = catalog
        .get("/AUTOSAR/EcucDefs/Xcp/XcpConfig/XcpPdu")
        .unwrap();
    assert_eq!(
        (xcp_pdu.lower_multiplicity, xcp_pdu.upper_multiplicity),
        (1, None)
    );
    let region_def = catalog
        .get("/AUTOSAR/EcucDefs/Xcp/XcpConfig/AutraXcpMemoryRegion")
        .unwrap();
    assert_eq!(
        (region_def.lower_multiplicity, region_def.upper_multiplicity),
        (0, Some(65535))
    );

    let sources = crate::support::nm::xcp_sources(false);
    let assert_profile_rejected =
        |label: &str, invalid: &[InputSource], code: &str, suffix: &str| {
            let validation = normal_validation(invalid);
            let def_errors: Vec<_> = validation
                .diagnostics
                .iter()
                .filter(|d| {
                    matches!(d.scope, ValidationScope::Definition)
                        && matches!(d.severity, Severity::Error)
                })
                .collect();
            assert!(
                def_errors.is_empty(),
                "{label}: expected R24-11 definition validation to accept value, got {def_errors:?}"
            );
            assert!(
                validation.diagnostics.iter().any(|d| {
                    matches!(d.scope, ValidationScope::TargetGeneration)
                        && d.code == code
                        && d.path.as_deref().is_some_and(|path| path.ends_with(suffix))
                }),
                "{label}: expected target-generation rejection {code} at {suffix}, got {:?}",
                validation.diagnostics
            );
            let issues = build(invalid)
                .err()
                .unwrap_or_else(|| panic!("{label}: expected inspect rejection"));
            assert!(
                issues.iter().any(|issue| {
                    issue.code == code
                        && issue
                            .object
                            .as_deref()
                            .is_some_and(|path| path.ends_with(suffix))
                }),
                "{label}: {issues:?}"
            );
        };

    for (field, value) in [("XcpMaxCto", "255"), ("XcpMaxDto", "65535")] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, "XcpGeneral", field, value);
        assert_profile_rejected(
            &format!("{field}={value}"),
            &invalid,
            "XCP_CONFIGURATION",
            "/Xcp",
        );
    }

    // Only 1 XcpPdu choice (valid per R24-11 lower=1, rejected by Autra 1 Rx + 1 Tx profile).
    let mut single_pdu = sources.clone();
    xml_edit(
        &mut single_pdu,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "TxChoice"),
        |_| String::new(),
    );
    assert_profile_rejected("single XcpPdu", &single_pdu, "XCP_PDU", "/Xcp/Config");

    // 3 XcpPdu choices (valid per R24-11 upper=None, rejected by Autra 1 Rx + 1 Tx profile).
    let mut three_pdus = sources.clone();
    let rx_choice = subtree(
        &three_pdus,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "RxChoice",
    );
    let extra_choice = rx_choice
        .replace(
            "<SHORT-NAME>RxChoice</SHORT-NAME>",
            "<SHORT-NAME>RxChoiceExtra</SHORT-NAME>",
        )
        .replace(
            "<SHORT-NAME>Rx</SHORT-NAME>",
            "<SHORT-NAME>RxExtra</SHORT-NAME>",
        );
    change(
        &mut three_pdus,
        "ecuc.arxml",
        &rx_choice,
        &format!("{rx_choice}{extra_choice}"),
    );
    assert_profile_rejected(
        "three XcpPdu choices",
        &three_pdus,
        "XCP_PDU",
        "/Xcp/Config",
    );

    // Standard R24-11 XcpConfig without AutraXcpMemoryRegion (valid per definition lower=0,
    // rejected by Autra host profile inspect).
    let mut no_regions = sources;
    for region in ["Gain", "Speed"] {
        xml_edit(
            &mut no_regions,
            "ecuc.arxml",
            |node| named(node, "ECUC-CONTAINER-VALUE", region),
            |_| String::new(),
        );
    }
    assert_profile_rejected(
        "no AutraXcpMemoryRegion",
        &no_regions,
        "XCP_MEMORY_REGION",
        "/Xcp/Config",
    );
}
