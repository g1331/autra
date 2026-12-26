//! Dcm services, DIDs and diagnostic routes of the mainline.
use super::*;
use autosar_config_core::integration::InputSource;
use std::path::Path;

#[test]
fn diagnostic_lengths_keep_selected_types_and_refuse_at_the_capacity_owner() {
    // Verifies: SWS_COMTYPE_00008, ECUC_EcuC_00042, ECUC_Dcm_00738
    for width in ["UINT8", "UINT16", "UINT32"] {
        for routes in [false, true] {
            let mut sources = sources_without_application_did(routes);
            parameter(&mut sources, "Pdus", "PduIdTypeEnum", "UINT8");
            parameter(&mut sources, "Pdus", "PduLengthTypeEnum", width);
            assert!(normal_validation(&sources).diagnostics.is_empty());
            let plan = build(&sources).unwrap();
            assert_eq!(plan.description().diagnostic_transport.is_some(), routes);
            if routes {
                assert_eq!(
                    plan.description()
                        .diagnostic_transport
                        .as_ref()
                        .unwrap()
                        .buffer_bytes,
                    64
                );
            }
            let files = prepared_pipeline_files(&plan);
            let header = &files
                .iter()
                .find(|(path, _)| path == "generated/include/ComStack_Cfg.h")
                .unwrap()
                .1;
            let expected = match width {
                "UINT8" => "typedef uint8 PduLengthType;",
                "UINT16" => "typedef uint16 PduLengthType;",
                _ => "typedef uint32 PduLengthType;",
            };
            assert!(std::str::from_utf8(header).unwrap().contains(expected));
        }
        // The selected 64-byte linear buffers and N-SDUs share one capacity.
        for (owner, field, object) in [
            (
                "RxBuffer",
                "DcmDslBufferSize",
                "/Configuration/Dcm/Config/Dsl/RxBuffer",
            ),
            (
                "TxBuffer",
                "DcmDslBufferSize",
                "/Configuration/Dcm/Config/Dsl/TxBuffer",
            ),
            (
                "DiagRequestSdu",
                "PduLength",
                "/Configuration/EcuC/Config/Pdus/DiagRequestSdu",
            ),
            (
                "DiagResponseSdu",
                "PduLength",
                "/Configuration/EcuC/Config/Pdus/DiagResponseSdu",
            ),
        ] {
            for length in ["8", "63", "65", "255", "256"] {
                // Only UINT8 has a separate overflow branch at 256 bytes.
                // Exercise the full mismatch matrix without overflow on UINT16.
                if width != "UINT16" && (owner, length) != ("RxBuffer", "256") {
                    continue;
                }
                let mut sources = sources_without_application_did(true);
                parameter(&mut sources, "Pdus", "PduLengthTypeEnum", width);
                parameter(&mut sources, owner, field, length);
                let issues = build(&sources)
                    .err()
                    .expect("unsupported capacity accepted");
                assert!(
                    issues.iter().any(|issue| issue.code == "LENGTH_CONFLICT"
                        && issue.object.as_deref() == Some(object)),
                    "{width}/{owner}/{length}: {issues:?}"
                );
                let validation = normal_validation(&sources);
                assert!(
                    validation
                        .diagnostics
                        .iter()
                        .any(|issue| issue.code == "LENGTH_CONFLICT"
                            && issue.path.as_deref() == Some(object)),
                    "{width}/{owner}/{length}: {:?}",
                    validation.diagnostics
                );
                assert_rejected_sources_preserved(&sources);
            }
        }
    }
}

#[test]
fn dcm_bridge_requires_actual_service_identity_and_follows_renames() {
    for (before, after) in [
        (
            "<SERVICE-KIND>DIAGNOSTIC-COMMUNICATION-MANAGER</SERVICE-KIND>",
            "<SERVICE-KIND>COM-MANAGER</SERVICE-KIND>",
        ),
        (
            "<IS-SERVICE>true</IS-SERVICE>",
            "<IS-SERVICE>false</IS-SERVICE>",
        ),
    ] {
        let mut sources = inputs();
        change(&mut sources, "types.arxml", before, after);
        rejects_in_both(&sources, "SERVICE_CLIENT_MISSING");
    }
    let mut sources = inputs();
    replace_all(
        &mut sources,
        "/Services/DcmService/DataServices_ApplicationValue",
        "/Services/DcmService/IncorrectPort",
    );
    change(
        &mut sources,
        "services.arxml",
        "<SHORT-NAME>DataServices_ApplicationValue</SHORT-NAME>",
        "<SHORT-NAME>IncorrectPort</SHORT-NAME>",
    );
    rejects_in_both(&sources, "SERVICE_CLIENT_MISSING");
    let mut sources = inputs();
    replace_all(&mut sources, "ApplicationValue", "VehicleValue");
    replace_all(&mut sources, "DcmService", "DiagnosticClient");
    // The application provider port is identified by its connector, not by the DID name.
    replace_all(
        &mut sources,
        "/Application/Ingress/VehicleValue",
        "/Application/Ingress/SnapshotRead",
    );
    change(
        &mut sources,
        "ingress.arxml",
        "<SHORT-NAME>VehicleValue</SHORT-NAME>",
        "<SHORT-NAME>SnapshotRead</SHORT-NAME>",
    );
    let plan = build(&sources).unwrap();
    assert_eq!(
        plan.description().diagnostic.as_ref().unwrap().client_port,
        "/Services/DiagnosticClient/DataServices_VehicleValue"
    );
    assert!(normal_validation(&sources).diagnostics.is_empty());
}

#[test]
fn network_routing_is_checked_without_optional_did() {
    let mut sources = sources_without_application_did(false);
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    assert!(plan.description().diagnostic.is_none());
    assert!(plan.description().diagnostic_transport.is_none());
    assert!(
        !plan
            .description()
            .schedule
            .entities
            .iter()
            .any(|entity| matches!(
                entity.symbol.as_str(),
                "CanTp_MainFunction" | "Dcm_MainFunction"
            ))
    );
    assert_eq!(plan.description().routes.len(), 2);
    assert!(normal_validation(&sources).diagnostics.is_empty());
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "RxValue")
                && node.children().any(|child| {
                    child
                        .text()
                        .is_some_and(|text| text.ends_with("/PduRRoutingPath"))
                })
        },
        |_| String::new(),
    );
    rejects_in_both(&sources, "PDU_ROUTE_NOT_UNIQUE");
}

#[test]
fn application_clients_require_a_service_component_for_service_interfaces() {
    let mut sources = inputs();
    let port = subtree(
        &sources,
        "services.arxml",
        "R-PORT-PROTOTYPE",
        "DataServices_ApplicationValue",
    );
    let call = subtree(
        &sources,
        "services.arxml",
        "SYNCHRONOUS-SERVER-CALL-POINT",
        "ReadApplicationValue",
    )
    .replace("/Services/DcmService", "/Application/Observe");
    change(
        &mut sources,
        "observe.arxml",
        "</PORTS>",
        &format!("{port}</PORTS>"),
    );
    change(
        &mut sources,
        "observe.arxml",
        "</SERVER-CALL-POINTS>",
        &format!("{call}</SERVER-CALL-POINTS>"),
    );
    let connector = subtree(
        &sources,
        "composition.arxml",
        "ASSEMBLY-SW-CONNECTOR",
        "Diagnostic",
    )
    .replace(
        "<SHORT-NAME>Diagnostic</SHORT-NAME>",
        "<SHORT-NAME>ApplicationDiagnostic</SHORT-NAME>",
    )
    .replace(
        "/Application/Pipeline/DcmService",
        "/Application/Pipeline/ObserveInstance",
    )
    .replace("/Services/DcmService", "/Application/Observe");
    change(
        &mut sources,
        "composition.arxml",
        "</CONNECTORS>",
        &format!("{connector}</CONNECTORS>"),
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "SERVICE_CONNECTION_IDENTITY"
                && issue.object.as_deref() == Some("/Application/Pipeline/ApplicationDiagnostic")),
        "{issues:?}"
    );
    assert!(!normal_validation(&sources).diagnostics.is_empty());
}

#[test]
fn two_real_dcm_requesters_are_rejected_without_dangling_references() {
    let mut sources = inputs();
    let component = subtree(
        &sources,
        "services.arxml",
        "SERVICE-SW-COMPONENT-TYPE",
        "DcmService",
    )
    .replace("DcmService", "DcmSecond");
    change(
        &mut sources,
        "services.arxml",
        "</ELEMENTS>",
        &format!("{component}</ELEMENTS>"),
    );
    for (tag, name) in [
        ("SWC-BSW-MAPPING", "DcmServicesMapping"),
        ("SWC-IMPLEMENTATION", "DcmServicesImplementation"),
    ] {
        let declaration = subtree(&sources, "services.arxml", tag, name)
            .replace(name, &format!("{name}Second"))
            .replace("/DcmService/", "/DcmSecond/");
        change(
            &mut sources,
            "services.arxml",
            "</ELEMENTS>",
            &format!("{declaration}</ELEMENTS>"),
        );
    }
    let prototype = subtree(
        &sources,
        "composition.arxml",
        "SW-COMPONENT-PROTOTYPE",
        "DcmService",
    )
    .replace("DcmService", "DcmSecond");
    change(
        &mut sources,
        "composition.arxml",
        "</COMPONENTS>",
        &format!("{prototype}</COMPONENTS>"),
    );
    let connector = subtree(
        &sources,
        "composition.arxml",
        "ASSEMBLY-SW-CONNECTOR",
        "Diagnostic",
    )
    .replace(
        "<SHORT-NAME>Diagnostic</SHORT-NAME>",
        "<SHORT-NAME>SecondDiagnostic</SHORT-NAME>",
    )
    .replace("DcmService", "DcmSecond");
    change(
        &mut sources,
        "composition.arxml",
        "</CONNECTORS>",
        &format!("{connector}</CONNECTORS>"),
    );
    let mapping = "<COMPONENT-IREF><CONTEXT-COMPOSITION-REF DEST=\"ROOT-SW-COMPOSITION-PROTOTYPE\">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF><TARGET-COMPONENT-REF DEST=\"SW-COMPONENT-PROTOTYPE\">/Application/Pipeline/DcmSecond</TARGET-COMPONENT-REF></COMPONENT-IREF>";
    change(
        &mut sources,
        "extract.arxml",
        "</COMPONENT-IREFS>",
        &format!("{mapping}</COMPONENT-IREFS>"),
    );
    let rte_instance = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "DcmService");
    change(
        &mut sources,
        "ecuc.arxml",
        &rte_instance,
        &format!(
            "{}{}",
            rte_instance,
            rte_instance.replace("DcmService", "DcmSecond")
        ),
    );
    rejects_in_both(&sources, "SERVICE_CLIENT_MISSING");
}

#[test]
fn required_dcm_channel_reference_is_strict_for_every_builtin_project() {
    use autosar_config_core::project_model::ValidationStatus;
    let template = template_inputs();
    let validation = normal_validation(&template);
    assert!(validation.diagnostics.is_empty());
    assert_eq!(validation.status, ValidationStatus::Passed);
    let plan = build(&template).unwrap();
    assert_eq!(
        plan.description().profile,
        autosar_config_core::integration::PROFILE
    );
    assert!(plan.description().mode_runtime.is_some());
    assert!(plan.component_contract_files().is_ok());
    // Historical single-component sources configure neither ComM nor BswM.
    // Built-in validation no longer relaxes their Dcm channel dependency.
    let fixtures =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/echo-application/positive");
    let historical: Vec<_> = [
        "application.arxml",
        "bsw.arxml",
        "ecuc.arxml",
        "extract.arxml",
        "services.arxml",
        "types.arxml",
    ]
    .into_iter()
    .map(|file| InputSource::new(file, std::fs::read(fixtures.join(file)).unwrap()).unwrap())
    .collect();
    let validation = normal_validation(&historical);
    assert!(
        validation
            .diagnostics
            .iter()
            .any(|issue| issue.code == "MULTIPLICITY_LOWER"
                && issue.witness.as_ref().is_some_and(|witness| format!(
                    "{:?}",
                    witness.constraint
                )
                .contains("DcmDslProtocolComMChannelRef"))),
        "{:?}",
        validation.diagnostics
    );
    assert!(build(&historical).is_err());
    let mut composition = inputs();
    xml_edit(
        &mut composition,
        "ecuc.arxml",
        |node| {
            node.tag_name().name() == "ECUC-REFERENCE-VALUE"
                && node.children().any(|child| {
                    child.tag_name().name() == "DEFINITION-REF"
                        && child
                            .text()
                            .is_some_and(|text| text.ends_with("/DcmDslProtocolComMChannelRef"))
                })
        },
        |_| String::new(),
    );
    assert!(
        normal_validation(&composition)
            .diagnostics
            .iter()
            .any(|issue| issue.code == "MULTIPLICITY_LOWER")
    );
    assert!(build(&composition).is_err());
    let source = historical
        .iter()
        .find(|source| source.logical_path() == "ecuc.arxml")
        .unwrap();
    let text = std::str::from_utf8(source.bytes()).unwrap();
    let document = roxmltree::Document::parse(text).unwrap();
    let dcm = document
        .descendants()
        .find(|node| named(*node, "ECUC-MODULE-CONFIGURATION-VALUES", "Dcm"))
        .unwrap();
    let standalone = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><AUTOSAR xmlns=\"http://autosar.org/schema/r4.0\"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Configuration</SHORT-NAME><ELEMENTS>{}</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>",
        &text[dcm.range()]
    );
    let standalone = [InputSource::new("dcm.arxml", standalone.into_bytes()).unwrap()];
    let validation = normal_validation(&standalone);
    assert!(
        validation
            .diagnostics
            .iter()
            .any(|issue| issue.code == "MULTIPLICITY_LOWER"
                && issue.witness.as_ref().is_some_and(|witness| format!(
                    "{:?}",
                    witness.constraint
                )
                .contains("DcmDslProtocolComMChannelRef"))),
        "{:?}",
        validation.diagnostics
    );
}

#[test]
fn internal_active_session_did_cannot_be_replaced_by_application_source() {
    let mut sources = inputs();
    parameter(
        &mut sources,
        "ApplicationDid",
        "DcmDspDidIdentifier",
        "61830",
    );
    rejects_in_both(&sources, "DIAGNOSTIC_IDENTIFIER");
    let issues = build(&sources).err().expect("reserved DID refused");
    let message = issues
        .iter()
        .find(|issue| issue.code == "DIAGNOSTIC_IDENTIFIER")
        .unwrap()
        .message
        .to_string();
    assert!(
        message.contains("0xF186") && message.contains("reserved") && message.contains("internal"),
        "{message}"
    );
    let validation = normal_validation(&sources);
    let message = validation
        .diagnostics
        .iter()
        .find(|issue| issue.code == "DIAGNOSTIC_IDENTIFIER")
        .unwrap()
        .message
        .to_string();
    assert!(
        message.contains("0xF186") && message.contains("reserved") && message.contains("internal"),
        "{message}"
    );
    let catalog: serde_json::Value =
        serde_json::from_str(include_str!("../../../src/messages.json")).unwrap();
    assert!(
        catalog["zh-CN"]["backend.integration.diagnostic.did_identifier_reserved"]
            .as_str()
            .unwrap()
            .contains("保留")
    );
}

#[test]
fn obd_availability_identifiers_are_reserved_but_data_identifiers_use_the_uds_bridge() {
    // Verifies: SWS_Dcm_01197, SWS_Dcm_01379, SWS_Dcm_01387
    for base in [0xf400u16, 0xf800] {
        for offset in (0..=0xe0).step_by(0x20) {
            let mut sources = inputs();
            parameter(
                &mut sources,
                "ApplicationDid",
                "DcmDspDidIdentifier",
                &(base + offset).to_string(),
            );
            service_identifier_refused_at(&sources);
        }
        let mut sources = inputs();
        parameter(
            &mut sources,
            "ApplicationDid",
            "DcmDspDidIdentifier",
            &(base + 0x21).to_string(),
        );
        assert_eq!(
            build(&sources)
                .unwrap()
                .description()
                .diagnostic
                .as_ref()
                .unwrap()
                .did,
            base + 0x21
        );
        assert!(normal_validation(&sources).diagnostics.is_empty());
    }
}

fn service_identifier_refused_at(sources: &[InputSource]) {
    let object = "/Configuration/Dcm/Config/Dsp/ApplicationDid";
    let issues = build(sources).err().expect("availability DID refused");
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "DIAGNOSTIC_IDENTIFIER"
                && issue.object.as_deref() == Some(object)),
        "{issues:?}"
    );
    let validation = normal_validation(sources);
    assert!(
        validation
            .diagnostics
            .iter()
            .any(|issue| issue.code == "DIAGNOSTIC_IDENTIFIER"
                && issue.path.as_deref() == Some(object)),
        "{:?}",
        validation.diagnostics
    );
}

#[test]
fn selected_dcm_subfunction_availability_matches_actual_service_dispatch() {
    for (service, available) in [
        ("SessionControl", "false"),
        ("TesterPresent", "false"),
        ("ReadDataByIdentifier", "true"),
    ] {
        let mut sources = inputs();
        parameter(&mut sources, service, "DcmDsdSidTabSubfuncAvail", available);
        rejects_in_both(&sources, "SERVICE_UNSUPPORTED");
    }
}

#[test]
fn dcm_service_table_offers_exactly_session_read_and_tester_present() {
    let services = "/Configuration/Dcm/Config/Dsd/Services";
    let tester = subtree(
        &inputs(),
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "TesterPresent",
    );
    // Rejects: ECUC_Dcm_00735
    // Every unselected UDS/OBD service is refused at its own source container.
    for id in [
        0x01u8, 0x02, 0x03, 0x04, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x11, 0x14, 0x19, 0x23, 0x24, 0x27,
        0x28, 0x29, 0x2a, 0x2c, 0x2e, 0x2f, 0x31, 0x34, 0x35, 0x36, 0x37, 0x38, 0x3d, 0x83, 0x84,
        0x85, 0x86, 0x87,
    ] {
        let name = format!("Unselected{id:02X}");
        let added = tester
            .replacen(
                "<SHORT-NAME>TesterPresent</SHORT-NAME>",
                &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
                1,
            )
            .replacen("<VALUE>62</VALUE>", &format!("<VALUE>{id}</VALUE>"), 1);
        let mut sources = inputs();
        change(
            &mut sources,
            "ecuc.arxml",
            &tester,
            &format!("{tester}{added}"),
        );
        service_refused_at(&sources, &format!("{services}/{name}"));
    }
    let mut sources = inputs();
    change(&mut sources, "ecuc.arxml", &tester, "");
    service_refused_at(&sources, services);
}

fn service_refused_at(sources: &[InputSource], object: &str) {
    let issues = build(sources)
        .err()
        .unwrap_or_else(|| panic!("{object} accepted"));
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "SERVICE_UNSUPPORTED"
                && issue.object.as_deref() == Some(object)),
        "{issues:?}"
    );
    let validation = normal_validation(sources);
    assert!(
        validation
            .diagnostics
            .iter()
            .any(|issue| issue.code == "SERVICE_UNSUPPORTED"
                && issue.file.as_deref() == Some("ecuc.arxml")
                && issue.path.as_deref() == Some(object)),
        "{:?}",
        validation.diagnostics
    );
}

#[test]
fn dcm_service_mode_source_requires_the_fixed_standard_contract() {
    let plan = build(&inputs()).unwrap();
    let service = plan
        .description()
        .composition
        .as_ref()
        .unwrap()
        .components
        .iter()
        .find(|component| component.component == "/Services/DcmService")
        .unwrap();
    let mode = service.diagnostic_session_port.as_ref().unwrap();
    assert_eq!(
        mode.port,
        "/Services/DcmService/DiagnosticSessionControlModeSwitchInterface"
    );
    assert_eq!(
        mode.prototype,
        "/Services/Dcm_DiagnosticSessionControlModeSwitchInterface/diagnosticSession"
    );
    assert_eq!(mode.mode_group, "/AUTOSAR_Dcm/DcmDiagnosticSessionControl");
    for (file, tag, name, before, after) in [
        (
            "services.arxml",
            "MODE-SWITCH-INTERFACE",
            "Dcm_DiagnosticSessionControlModeSwitchInterface",
            "<IS-SERVICE>true</IS-SERVICE>",
            "<IS-SERVICE>false</IS-SERVICE>",
        ),
        (
            "services.arxml",
            "P-PORT-PROTOTYPE",
            "DiagnosticSessionControlModeSwitchInterface",
            "<ENHANCED-MODE-API>false</ENHANCED-MODE-API>",
            "<ENHANCED-MODE-API>true</ENHANCED-MODE-API>",
        ),
        (
            "bsw.arxml",
            "MODE-DECLARATION-GROUP",
            "DcmDiagnosticSessionControl",
            "<ON-TRANSITION-VALUE>255</ON-TRANSITION-VALUE>",
            "<ON-TRANSITION-VALUE>254</ON-TRANSITION-VALUE>",
        ),
        (
            "bsw.arxml",
            "MODE-DECLARATION-GROUP",
            "DcmDiagnosticSessionControl",
            "<CATEGORY>EXPLICIT_ORDER</CATEGORY>",
            "<CATEGORY>ALPHABETIC_ORDER</CATEGORY>",
        ),
        (
            "bsw.arxml",
            "MODE-DECLARATION",
            "DCM_PROGRAMMING_SESSION",
            "<VALUE>1</VALUE>",
            "<VALUE>4</VALUE>",
        ),
    ] {
        let mut sources = inputs();
        xml_edit(
            &mut sources,
            file,
            |node| named(node, tag, name),
            |text| {
                assert!(text.contains(before));
                text.replace(before, after)
            },
        );
        rejects_in_both(&sources, "TYPE_CONFLICT");
    }
    let mut sources = inputs();
    xml_edit(
        &mut sources,
        "bsw.arxml",
        |node| named(node, "AR-PACKAGE", "AUTOSAR_Dcm"),
        |text| {
            text.replacen("</ELEMENTS>", "<MODE-DECLARATION-GROUP><SHORT-NAME>ForeignModes</SHORT-NAME><CATEGORY>EXPLICIT_ORDER</CATEGORY><INITIAL-MODE-REF DEST=\"MODE-DECLARATION\">/AUTOSAR_Dcm/ForeignModes/DCM_DEFAULT_SESSION</INITIAL-MODE-REF><MODE-DECLARATIONS><MODE-DECLARATION><SHORT-NAME>DCM_DEFAULT_SESSION</SHORT-NAME><VALUE>0</VALUE></MODE-DECLARATION></MODE-DECLARATIONS><ON-TRANSITION-VALUE>255</ON-TRANSITION-VALUE></MODE-DECLARATION-GROUP></ELEMENTS>", 1)
        },
    );
    xml_edit(
        &mut sources,
        "bsw.arxml",
        |node| {
            named(
                node,
                "MODE-DECLARATION-GROUP",
                "DcmDiagnosticSessionControl",
            )
        },
        |text| {
            text.replace(
                "/AUTOSAR_Dcm/DcmDiagnosticSessionControl/DCM_DEFAULT_SESSION</INITIAL-MODE-REF>",
                "/AUTOSAR_Dcm/ForeignModes/DCM_DEFAULT_SESSION</INITIAL-MODE-REF>",
            )
        },
    );
    rejects_in_both(&sources, "TYPE_CONFLICT");
    let mut sources = inputs();
    xml_edit(
        &mut sources,
        "services.arxml",
        |node| {
            named(
                node,
                "P-PORT-PROTOTYPE",
                "SecurityAccessModeSwitchInterface",
            )
        },
        |_| String::new(),
    );
    rejects_in_both(&sources, "SERVICE_TYPE_CONFLICT");
    for original in ["DCM_DEFAULT_SESSION", "DCM_EXTENDED_DIAGNOSTIC_SESSION"] {
        let mut sources = inputs();
        let source = sources
            .iter_mut()
            .find(|source| source.logical_path() == "ecuc.arxml")
            .unwrap();
        // Preserve all reference identities while editing only the ECUC row.
        replace_all(
            std::slice::from_mut(source),
            original,
            &format!("{original}_Changed"),
        );
        rejects_in_both(&sources, "DIAGNOSTIC_SESSION");
    }
}

#[test]
fn authentication_mode_source_follows_actual_connection_and_rejects_invalid_standard_state() {
    let mut source = inputs();
    replace_all(&mut source, "Physical", "Link");
    let plan = build(&source).unwrap();
    assert!(
        plan.description()
            .composition
            .as_ref()
            .unwrap()
            .dcm_modes
            .iter()
            .any(|mode| mode.group == "DcmAuthenticationState_Link")
    );
    let files: std::collections::BTreeMap<_, _> =
        prepared_pipeline_files(&plan).into_iter().collect();
    for (path, symbol) in [
        (
            "generated/src/Ecu_RuntimeConfig.c",
            "SchM_Switch_Dcm_DcmAuthenticationState_Link",
        ),
        (
            "generated/src/SchM_Main.c",
            "SchM_Mode_Dcm_DcmAuthenticationState_Link",
        ),
        (
            "generated/include/SchM_Dcm.h",
            "SchM_Switch_Dcm_DcmAuthenticationState_Link",
        ),
    ] {
        let text = std::str::from_utf8(&files[path]).unwrap();
        assert!(text.contains(symbol), "{path}");
        assert!(!text.contains("DcmAuthenticationState_Physical"), "{path}");
    }
    let mut source = inputs();
    xml_edit(
        &mut source,
        "bsw.arxml",
        |node| named(node, "MODE-DECLARATION", "DCM_AUTHENTICATED"),
        |text| text.replace("<VALUE>1</VALUE>", "<VALUE>2</VALUE>"),
    );
    rejects_in_both(&source, "TYPE_CONFLICT");
    let mut source = inputs();
    xml_edit(
        &mut source,
        "services.arxml",
        |node| {
            named(
                node,
                "P-PORT-PROTOTYPE",
                "AuthenticationStateModeSwitchInterface_Physical",
            )
        },
        |_| String::new(),
    );
    rejects_in_both(&source, "SERVICE_TYPE_CONFLICT");
}

#[test]
fn destination_only_diagnostic_routes_and_explicit_lsdu_policy_cannot_be_ignored() {
    let mut source = sources_without_application_did(true);
    xml_edit(
        &mut source,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "DiagRequestSource"),
        |_| String::new(),
    );
    xml_edit(
        &mut source,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "DiagRequest")
                && node.children().any(|child| {
                    child.has_tag_name("DEFINITION-REF")
                        && child
                            .text()
                            .is_some_and(|text| text.ends_with("/PduRRoutingPath"))
                })
        },
        |_| String::new(),
    );
    rejects_in_both(&source, "PDU_ROUTE_NOT_UNIQUE");
    let mut source = inputs();
    xml_edit(
        &mut source,
        "ecuc.arxml",
        |node| named(node, "AR-PACKAGE", "Configuration"),
        |text| {
            text.replacen("</ELEMENTS>", "<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>LSduR</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-MODULE-DEF\">/AUTOSAR/EcucDefs/LSduR</DEFINITION-REF></ECUC-MODULE-CONFIGURATION-VALUES></ELEMENTS>", 1)
        },
    );
    rejects_in_both(&source, "MODULE_UNSUPPORTED");
}

#[test]
fn dcm_read_data_declares_the_standard_error_and_status_return() {
    // Verifies: SWS_Dcm_00686, SWS_Dcm_00793
    // Verifies: SWS_Rte_08913, SWS_Rte_02575, SWS_Rte_02576, SWS_Rte_01103
    let sources = inputs();
    let plan = build(&sources).unwrap();
    let symbol = plan
        .description()
        .symbols
        .iter()
        .find(|symbol| symbol.symbol == "Ingress_ReadData")
        .unwrap();
    assert_eq!(symbol.return_type, "Std_ReturnType");
    let files = prepared_pipeline_files(&plan);
    let header = files
        .iter()
        .find(|(path, _)| path == "generated/include/Rte_Ingress.h")
        .unwrap();
    let header = std::str::from_utf8(&header.1).unwrap();
    assert!(header.contains("RTE_E_DataServices_ApplicationValue_E_NOT_OK 1U"));
    assert!(header.contains("Std_ReturnType Ingress_ReadData("));
    // An unchanged standard data declaration remains valid if the source array is renamed.
    let mut renamed = sources.clone();
    replace_all(
        &mut renamed,
        "Dcm_DataElement_ApplicationValueType",
        "ReadValueBytes",
    );
    let files = prepared_pipeline_files(&build(&renamed).unwrap());
    let header = &files
        .iter()
        .find(|(path, _)| path == "generated/include/Rte_Dcm_Type.h")
        .unwrap()
        .1;
    let header = std::str::from_utf8(header).unwrap();
    assert!(header.contains("typedef ReadValueBytes Dcm_DataElement_ApplicationValueType;"));
    assert!(header.contains("Dcm_DataElement_ApplicationValue_ArrayType"));
    assert!(header.contains("Dcm_DataArrayTypeUint8_ApplicationValueType"));
    for code in ["+1", "01", "0x01", "0X1", "0b01", "0B1", " 1 "] {
        let mut equivalent = sources.clone();
        change(
            &mut equivalent,
            "types.arxml",
            "<ERROR-CODE>1</ERROR-CODE>",
            &format!("<ERROR-CODE>{code}</ERROR-CODE>"),
        );
        assert!(build(&equivalent).is_ok(), "{code}");
        assert!(
            !normal_validation(&equivalent)
                .diagnostics
                .iter()
                .any(|issue| matches!(issue.severity, autosar_config_core::model::Severity::Error)),
            "{code}"
        );
    }
    let reference = r#"<POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/Types/DataServices_ApplicationValue/E_NOT_OK</POSSIBLE-ERROR-REF>"#;
    let scalar_end = "</OPERATIONS>\n        </CLIENT-SERVER-INTERFACE>\n      </ELEMENTS>";
    let scalar_error = "</OPERATIONS>\n          <POSSIBLE-ERRORS>\n            <APPLICATION-ERROR>\n              <SHORT-NAME>E_NOT_OK</SHORT-NAME>\n              <ERROR-CODE>1</ERROR-CODE>\n            </APPLICATION-ERROR>\n          </POSSIBLE-ERRORS>\n        </CLIENT-SERVER-INTERFACE>\n      </ELEMENTS>";
    // Each condition of the standard contract is refused on its own: no reference, another
    // code, another error name, a second reference, and an E_NOT_OK owned by another interface.
    let variants: Vec<Vec<(String, String)>> = vec![
        vec![],
        vec![(
            "<ERROR-CODE>1</ERROR-CODE>".into(),
            "<ERROR-CODE>2</ERROR-CODE>".into(),
        )],
        vec![
            (
                "<SHORT-NAME>E_NOT_OK</SHORT-NAME>".into(),
                "<SHORT-NAME>E_FAILED</SHORT-NAME>".into(),
            ),
            (reference.into(), reference.replace("E_NOT_OK", "E_FAILED")),
        ],
        vec![(reference.into(), format!("{reference}{reference}"))],
        vec![
            (scalar_end.into(), scalar_error.into()),
            (
                reference.into(),
                reference.replace("DataServices_ApplicationValue", "ScalarService"),
            ),
        ],
    ];
    for (index, edits) in variants.iter().enumerate() {
        let mut bad = sources.clone();
        if edits.is_empty() {
            xml_edit(
                &mut bad,
                "types.arxml",
                |node| node.has_tag_name("POSSIBLE-ERROR-REFS"),
                |_| String::new(),
            );
        }
        for (before, after) in edits {
            change(&mut bad, "types.arxml", before, after);
        }
        let object = "/Types/DataServices_ApplicationValue/ReadData";
        let issues = build(&bad)
            .err()
            .expect("invalid standard error contract refused");
        assert!(
            issues
                .iter()
                .any(|issue| issue.code == "APPLICATION_ERROR_UNSUPPORTED"
                    && issue.object.as_deref() == Some(object)),
            "{index}: {issues:?}"
        );
        let validation = normal_validation(&bad);
        assert!(
            validation
                .diagnostics
                .iter()
                .any(|issue| issue.code == "APPLICATION_ERROR_UNSUPPORTED"
                    && issue.path.as_deref() == Some(object)),
            "{index}: {:?}",
            validation.diagnostics
        );
    }
    // Ordinary C/S errors use the same status return without the Dcm-specific constraints.
    let mut ordinary = sources.clone();
    change(
        &mut ordinary,
        "types.arxml",
        &format!("</ARGUMENTS>\n            </CLIENT-SERVER-OPERATION>\n          {scalar_end}"),
        &format!(
            "</ARGUMENTS>\n              <POSSIBLE-ERROR-REFS>{}</POSSIBLE-ERROR-REFS>\n            </CLIENT-SERVER-OPERATION>\n          {scalar_error}",
            reference.replace("DataServices_ApplicationValue", "ScalarService")
        ),
    );
    let plan = build(&ordinary).unwrap();
    let symbol = plan
        .description()
        .symbols
        .iter()
        .find(|symbol| symbol.symbol == "Process_Transform")
        .unwrap();
    assert_eq!(symbol.return_type, "Std_ReturnType");
    assert!(normal_validation(&ordinary).diagnostics.is_empty());
}

#[test]
fn dcm_services_contract_and_real_producer_are_selected() {
    // Verifies: SWS_Dcm_00698, SWS_Dcm_01030
    let plan = build(&dcm_service_inputs()).unwrap_or_else(|issues| panic!("{issues:?}"));
    let component = plan
        .description()
        .composition
        .as_ref()
        .unwrap()
        .components
        .iter()
        .find(|component| component.component == "/Services/DcmService")
        .unwrap();
    let operations: Vec<_> = component.operations.iter().filter(|op| !op.read).collect();
    assert_eq!(operations.len(), 4);
    for operation in operations {
        assert_eq!(operation.port, "/Services/DcmService/DCMServices");
        let symbol = format!("Dcm_{}", operation.operation.rsplit('/').next().unwrap());
        let target = component
            .runnables
            .iter()
            .find(|runnable| runnable.path == operation.runnable)
            .unwrap()
            .bsw_target
            .as_ref()
            .unwrap();
        assert_eq!(target.contract.symbol, symbol);
        assert_eq!(
            target.contract.definition_owner,
            "runtime/bsw/diag/Dcm/src/Dcm.c"
        );
        assert_eq!(
            plan.description()
                .symbols
                .iter()
                .filter(|entry| entry.symbol == symbol)
                .count(),
            1
        );
    }
    assert!(
        normal_validation(&dcm_service_inputs())
            .diagnostics
            .is_empty()
    );
}

#[test]
fn dcm_services_reject_nonstandard_operations_at_the_source() {
    for (operation, before, after) in [
        (
            "GetSecurityLevel",
            "<DIRECTION>OUT</DIRECTION>",
            "<DIRECTION>INOUT</DIRECTION>",
        ),
        (
            "GetSesCtrlType",
            "/Services/Dcm_SesCtrlType</TYPE-TREF>",
            "/Services/Dcm_SecLevelType</TYPE-TREF>",
        ),
        (
            "SetActiveDiagnostic",
            "<DIRECTION>IN</DIRECTION>",
            "<DIRECTION>OUT</DIRECTION>",
        ),
        (
            "SetActiveDiagnostic",
            "/Services/DCMServices/E_OK</POSSIBLE-ERROR-REF>",
            "/Services/DCMServices/E_NOT_OK</POSSIBLE-ERROR-REF>",
        ),
        (
            "ResetToDefaultSession",
            "<POSSIBLE-ERROR-REF DEST=\"APPLICATION-ERROR\">/Services/DCMServices/E_NOT_OK</POSSIBLE-ERROR-REF>",
            "",
        ),
    ] {
        let mut sources = dcm_service_inputs();
        xml_edit(
            &mut sources,
            "services.arxml",
            |node| named(node, "CLIENT-SERVER-OPERATION", operation),
            |text| {
                assert!(text.contains(before));
                text.replace(before, after)
            },
        );
        let issues = build(&sources).err().expect("standard contract rejected");
        let object = format!("/Services/DCMServices/{operation}");
        assert!(
            issues
                .iter()
                .any(|issue| issue.code == "SERVICE_TYPE_CONFLICT"
                    && issue.file.as_deref() == Some("services.arxml")
                    && issue.object.as_deref() == Some(object.as_str())),
            "{operation}: {issues:?}"
        );
    }
}

#[test]
fn dcm_services_reject_missing_port_and_wrong_error_definitions() {
    for (tag, short, before, after, object) in [
        (
            "P-PORT-PROTOTYPE",
            "DCMServices",
            "<SHORT-NAME>DCMServices</SHORT-NAME>",
            "<SHORT-NAME>Other</SHORT-NAME>",
            "/Services/DcmService",
        ),
        (
            "APPLICATION-ERROR",
            "E_NOT_OK",
            "<ERROR-CODE>1</ERROR-CODE>",
            "<ERROR-CODE>2</ERROR-CODE>",
            "/Services/DCMServices",
        ),
        (
            "CLIENT-SERVER-INTERFACE",
            "DCMServices",
            "<IS-SERVICE>true</IS-SERVICE>",
            "<IS-SERVICE>false</IS-SERVICE>",
            "/Services/DcmService/DCMServices",
        ),
    ] {
        let mut sources = inputs();
        xml_edit(
            &mut sources,
            "services.arxml",
            |node| named(node, tag, short),
            |text| text.replace(before, after),
        );
        if tag == "P-PORT-PROTOTYPE" {
            replace_all(
                &mut sources,
                "/DcmService/DCMServices</",
                "/DcmService/Other</",
            );
        }
        let issues = build(&sources).err().expect("standard contract rejected");
        assert!(
            issues
                .iter()
                .any(|issue| issue.code == "SERVICE_TYPE_CONFLICT"
                    && issue.file.as_deref() == Some("services.arxml")
                    && issue.object.as_deref() == Some(object)),
            "{short}: {issues:?}"
        );
    }
}

#[test]
fn dcm_binding_keeps_selected_behavior_and_backend_identity() {
    for renamed in [false, true] {
        let mut sources = dcm_service_inputs();
        let code = if renamed {
            xml_edit(
                &mut sources,
                "bsw.arxml",
                |node| named(node, "BSW-MODULE-DESCRIPTION", "Dcm"),
                |text| {
                    let document = roxmltree::Document::parse(text).unwrap();
                    let entities: String = document
                        .descendants()
                        .filter(|node| node.has_tag_name("BSW-CALLED-ENTITY"))
                        .map(|node| &text[node.range()])
                        .collect();
                    let references: Vec<_> = document
                        .descendants()
                        .filter(|node| {
                            node.has_tag_name("BSW-MODULE-ENTRY-REF-CONDITIONAL")
                                && node.descendants().any(|child| {
                                    child.text().is_some_and(|value| {
                                        [
                                            "GetSecurityLevel",
                                            "GetSesCtrlType",
                                            "ResetToDefaultSession",
                                            "SetActiveDiagnostic",
                                        ]
                                        .iter()
                                        .any(|operation| {
                                            value.ends_with(&format!("Dcm_{operation}"))
                                        })
                                    })
                                })
                        })
                        .map(|node| node.range())
                        .collect();
                    let entries: String = references
                        .iter()
                        .map(|range| &text[range.clone()])
                        .collect();
                    let mut original = text.to_owned();
                    for range in references.into_iter().rev() {
                        original.replace_range(range, "");
                    }
                    format!(
                        "{original}<BSW-MODULE-DESCRIPTION><SHORT-NAME>OtherDcm</SHORT-NAME><CATEGORY>BSW_MODULE</CATEGORY><IMPLEMENTED-ENTRYS>{entries}</IMPLEMENTED-ENTRYS><MODULE-ID>53</MODULE-ID><INTERNAL-BEHAVIORS><BSW-INTERNAL-BEHAVIOR><SHORT-NAME>Behavior</SHORT-NAME><ENTITYS>{entities}</ENTITYS></BSW-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS></BSW-MODULE-DESCRIPTION>"
                    )
                },
            );
            xml_edit(
                &mut sources,
                "bsw.arxml",
                |node| named(node, "BSW-IMPLEMENTATION", "Dcm_Implementation"),
                |text| {
                    format!(
                        "{text}{}",
                        text.replace("Dcm_Implementation", "OtherDcmImplementation")
                            .replace("/Dcm/Behavior", "/OtherDcm/Behavior")
                    )
                },
            );
            xml_edit(
                &mut sources,
                "services.arxml",
                |node| named(node, "SWC-BSW-MAPPING", "DcmServicesMapping"),
                |text| text.replace("/Dcm/Behavior", "/OtherDcm/Behavior"),
            );
            "BSW_EXECUTION_CONFLICT"
        } else {
            xml_edit(
                &mut sources,
                "bsw.arxml",
                |node| {
                    named(node, "BSW-INTERNAL-BEHAVIOR", "Behavior")
                        && node
                            .ancestors()
                            .any(|node| named(node, "BSW-MODULE-DESCRIPTION", "Dcm"))
                },
                |text| {
                    let document = roxmltree::Document::parse(text).unwrap();
                    let entities: String = document
                        .descendants()
                        .filter(|node| node.has_tag_name("BSW-CALLED-ENTITY"))
                        .map(|node| &text[node.range()])
                        .collect();
                    format!(
                        "{text}<BSW-INTERNAL-BEHAVIOR><SHORT-NAME>Unselected</SHORT-NAME><ENTITYS>{entities}</ENTITYS></BSW-INTERNAL-BEHAVIOR>"
                    )
                },
            );
            xml_edit(
                &mut sources,
                "services.arxml",
                |node| named(node, "SWC-BSW-MAPPING", "DcmServicesMapping"),
                |text| text.replace("/Dcm/Behavior", "/Dcm/Unselected"),
            );
            "BSW_MAPPING_INVALID"
        };
        let issues = build(&sources).err().expect("wrong producer rejected");
        assert!(
            issues.iter().any(|issue| issue.code == code
                && issue.file.as_deref() == Some("services.arxml")
                && issue.object.as_deref() == Some("/Services/DcmServicesMapping")),
            "{issues:?}"
        );
    }
}

#[test]
fn dcm_services_reject_wrong_api_and_type_producer() {
    let mut sources = inputs();
    xml_edit(
        &mut sources,
        "services.arxml",
        |node| named(node, "RUNNABLE-ENTITY", "GetSecurityLevel"),
        |text| {
            text.replace(
                "Dcm_GetSecurityLevel</SYMBOL>",
                "Dcm_GetSesCtrlType</SYMBOL>",
            )
        },
    );
    xml_edit(
        &mut sources,
        "services.arxml",
        |node| named(node, "SWC-BSW-MAPPING", "DcmServicesMapping"),
        |text| {
            text.replace(
                "Dcm_GetSecurityLevel_Entity</BSW-ENTITY-REF>",
                "Dcm_GetSesCtrlType_Entity</BSW-ENTITY-REF>",
            )
        },
    );
    let issues = build(&sources).err().expect("wrong API rejected");
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "BSW_MAPPING_INVALID"
                && issue.file.as_deref() == Some("services.arxml")
                && issue.object.as_deref() == Some("/Services/DCMServices/GetSecurityLevel")),
        "{issues:?}"
    );
    for typ in ["Dcm_SecLevelType", "Dcm_SesCtrlType"] {
        let mut sources = inputs();
        xml_edit(
            &mut sources,
            "services.arxml",
            |node| named(node, "IMPLEMENTATION-DATA-TYPE", typ),
            |text| {
                text.replace(
                    "<TYPE-EMITTER>Rte_Dcm_Type.h</TYPE-EMITTER>",
                    "<TYPE-EMITTER>RTE</TYPE-EMITTER>",
                )
            },
        );
        let issues = build(&sources)
            .err()
            .expect("duplicate type producer rejected");
        assert!(
            issues
                .iter()
                .any(|issue| issue.code == "RTE_TYPE_UNSUPPORTED"
                    && issue.file.as_deref() == Some("services.arxml")
                    && issue.object.as_deref() == Some(format!("/Services/{typ}").as_str())),
            "{issues:?}"
        );
    }
}
