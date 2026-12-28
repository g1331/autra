//! A mainline project with a single application component.
use super::*;
use autosar_config_core::integration::InputSource;
use std::path::Path;

/// Verifies: ECUC_EcuC_00052, ECUC_EcuC_00054
#[test]
fn diagnostic_global_pdu_reference_selects_the_extract_trigger() {
    for (definition, destination, trigger) in [
        (
            "SysTPduToFrameTriggeringRef",
            "CAN-FRAME-TRIGGERING",
            "DiagRequestTrigger",
        ),
        (
            "SysTPduToPduTriggeringRef",
            "PDU-TRIGGERING",
            "DiagRequestPduTrigger",
        ),
    ] {
        let mut sources = single_component_sources();
        let path = format!("/Extract/ReferenceCan/Channel/{trigger}");
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| named(node, "ECUC-CONTAINER-VALUE", "DiagRequestPdu"),
            |text| {
                text.replace("</PARAMETER-VALUES>", &format!(
                    "</PARAMETER-VALUES>
                    <REFERENCE-VALUES>
                      <ECUC-REFERENCE-VALUE>
                        <DEFINITION-REF DEST=\"ECUC-FOREIGN-REFERENCE-DEF\">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/{definition}</DEFINITION-REF>
                        <VALUE-REF DEST=\"{destination}\">{path}</VALUE-REF>
                      </ECUC-REFERENCE-VALUE>
                    </REFERENCE-VALUES>"
                ))
            },
        );
        let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
        assert!(plan.description().diagnostic_transport.is_some());
        let validation = normal_validation(&sources);
        assert!(
            validation.diagnostics.is_empty(),
            "{:?}",
            validation.diagnostics
        );

        let wrong_path = path.replace("DiagRequest", "DiagResponse");
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| named(node, "ECUC-CONTAINER-VALUE", "DiagRequestPdu"),
            |text| text.replace(&path, &wrong_path),
        );
        rejected_at(
            &sources,
            "SIGNAL_MAPPING",
            "ecuc.arxml",
            "/Configuration/EcuC/Config/Pdus/DiagRequestPdu",
        );
    }
}

/// Verifies: SWS_CanTp_00354, SWS_CanTp_00248
#[test]
fn cantp_fd_configuration_checks_wire_length_and_physical_route_identity() {
    use crate::support::multichannel::multichannel_diagnostic_sources;

    let inputs = multichannel_diagnostic_sources();
    let validation = normal_validation(&inputs);
    assert!(
        validation.diagnostics.is_empty(),
        "{:?}",
        validation.diagnostics
    );

    let mut bad_length = inputs.clone();
    parameter(&mut bad_length, "DiagResponse1Pdu", "PduLength", "65");
    rejected_at(
        &bad_length,
        "LENGTH_CONFLICT",
        "ecuc.arxml",
        "/Configuration/EcuC/Config/Pdus/DiagResponse1Pdu",
    );

    let mut duplicate = inputs;
    parameter(&mut duplicate, "Frame1", "CanTpRxNPduId", "0");
    parameter(&mut duplicate, "FlowControl1", "CanTpRxFcNPduId", "0");
    rejected_at(
        &duplicate,
        "DIAGNOSTIC_IDENTIFIER",
        "ecuc.arxml",
        "/Configuration/Dcm/Config/Dsl/Protocols/UdsOnCan/Connection1/Physical1",
    );
}

#[test]
fn cantp_transport_configuration_is_derived_from_arxml() {
    // Verifies: SWS_CanTp_00146, 00147, 00286, 00289
    let mut sources = crate::support::multichannel::multichannel_diagnostic_sources();
    parameter(&mut sources, "DiagRequest", "CanTpNar", "0.037");
    parameter(&mut sources, "DiagResponse", "CanTpNcs", "0.053");
    let plan = build(&sources).unwrap();
    let transport = plan.description().diagnostic_transport.as_ref().unwrap();
    assert_eq!(transport.n_ar_ms, 37);
    assert_eq!(transport.n_cs_ms, 53);
    let files = prepared_pipeline_files(&plan);
    let delivered = |path| {
        std::str::from_utf8(&files.iter().find(|(name, _)| name == path).unwrap().1).unwrap()
    };
    assert!(
        delivered("generated/include/Bsw_ProfileConfig.h")
            .split_whitespace()
            .collect::<Vec<_>>()
            .windows(3)
            .any(|tokens| tokens == ["#define", "CANTP_CONNECTION_CAPACITY", "2u"])
    );
    let runtime = delivered("generated/src/Ecu_RuntimeConfig.c");
    let initializer = |name| {
        let (_, declaration) = runtime.split_once(name).unwrap();
        let (_, initializer) = declaration.split_once('=').unwrap();
        initializer.split_once(';').unwrap().0
    };
    assert_eq!(
        initializer("tp_config")
            .split(|character: char| character.is_whitespace() || "{}, ".contains(character))
            .filter(|token| !token.is_empty())
            .collect::<Vec<_>>(),
        ["tp_connections", "2u"]
    );
    let first_connection = initializer("tp_connections[]").split_once('}').unwrap().0;
    let fields: Vec<_> = first_connection
        .trim_start_matches(['{', ' ', '\r', '\n'])
        .split(',')
        .map(str::trim)
        .collect();
    assert_eq!(fields[6], "37u"); // N_Ar
    assert_eq!(fields[10], "53u"); // N_Cs

    parameter(&mut sources, "DiagRequest", "CanTpNar", "0.001");
    assert!(build(&sources).err().unwrap().iter().any(|issue| {
        issue.code == "DIAGNOSTIC_TIMING"
            && issue.object.as_deref()
                == Some("/Configuration/CanTp/Config/PhysicalChannel/DiagRequest")
    }));
}

/// Verifies: ECUC_Can_00473, ECUC_Can_00475, ECUC_Can_00481, ECUC_Can_00485
#[test]
fn fd_configuration_requires_the_selected_controller_and_preserves_brs_and_padding() {
    let sources = fd_can_sources();
    let validation = normal_validation(&sources);
    assert!(
        validation.diagnostics.is_empty(),
        "{:?}",
        validation.diagnostics
    );
    for brs in ["true", "false"] {
        let mut configured = sources.clone();
        parameter(&mut configured, "Fd", "CanControllerTxBitRateSwitch", brs);
        let plan = build(&configured).unwrap_or_else(|issues| panic!("{issues:?}"));
        let can = serde_json::to_value(&plan.description().communication_runtime).unwrap();
        assert_eq!(can["can"]["nominalBitrate"], 500_000);
        assert_eq!(can["can"]["dataBitrate"], 2_000_500);
        assert_eq!(can["can"]["brs"], brs == "true");
        assert_eq!(can["can"]["fdPadding"], 165);
    }
    for (owner, key, bad_value, code) in [
        (
            "DiagRequest",
            "CanIfRxPduCanIdType",
            "STANDARD_CAN",
            "CAN_FD_CONFIGURATION",
        ),
        ("Fd", "CanControllerFdBaudRate", "0", "CAN_FD_CONFIGURATION"),
        (
            "Fd",
            "CanControllerFdBaudRate",
            "2000.0001",
            "CAN_FD_CONFIGURATION",
        ),
        (
            "Fd",
            "CanControllerFdBaudRate",
            "16001",
            "CAN_FD_CONFIGURATION",
        ),
        ("Transmit", "CanFdPaddingValue", "256", "CAN_FD_PADDING"),
    ] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, owner, key, bad_value);
        let issues = build(&invalid).err().unwrap();
        assert!(
            issues.iter().any(|issue| issue.code == code
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.rsplit('/').next() == Some(owner))),
            "{issues:?}"
        );
    }
    let mut without_fd = sources;
    xml_edit(
        &mut without_fd,
        "ecuc.arxml",
        |node| {
            node.tag_name().name() == "SUB-CONTAINERS"
                && node
                    .children()
                    .any(|child| named(child, "ECUC-CONTAINER-VALUE", "Fd"))
        },
        |_| String::new(),
    );
    let issues = build(&without_fd).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "CAN_FD_CONFIGURATION"),
        "{issues:?}"
    );
}

#[test]
fn mixed_can_configuration_validates_width_format_and_conflicts() {
    let sources = mixed_can_sources();
    let validation = normal_validation(&sources);
    assert!(
        validation.diagnostics.is_empty(),
        "{:?}",
        validation.diagnostics
    );
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let description = plan.description();
    let receive = description
        .signals
        .iter()
        .find(|signal| signal.receive)
        .unwrap();
    let diagnostic = description.diagnostic.as_ref().unwrap();
    // The analysis baseline compiles these test sources with the old generator.
    // Check the new serialized fields without requiring them on its Rust types.
    let receive = serde_json::to_value(receive).unwrap();
    let diagnostic = serde_json::to_value(diagnostic).unwrap();
    assert_eq!(receive["canId"], 0x7ff);
    assert_eq!(receive["extended"], false);
    assert_eq!(receive["acceptsFd"], true);
    assert_eq!(diagnostic["requestCanId"], 0x7ff);
    assert_eq!(diagnostic["requestExtended"], true);
    assert_eq!(diagnostic["requestAcceptsFd"], false);
    assert_eq!(diagnostic["responseCanId"], 0x1fff_ffff);
    assert_eq!(diagnostic["responseExtended"], true);

    for (owner, key, invalid) in [
        ("RxValue", "CanIfRxPduCanId", "2048"),
        ("DiagResponse", "CanIfTxPduCanId", "536870912"),
        ("DiagRequest", "CanIfRxPduCanIdType", "EXTENDED_FD_CAN"),
        ("DiagResponse", "CanIfTxPduCanIdType", "EXTENDED_FD_CAN"),
        ("Receive", "CanIdType", "STANDARD"),
    ] {
        let mut rejected = sources.clone();
        parameter(&mut rejected, owner, key, invalid);
        let expected = if owner == "Receive" {
            "DiagRequest"
        } else {
            owner
        };
        let diagnostics = build(&rejected).err().unwrap();
        assert!(
            diagnostics.iter().any(|issue| {
                issue.code == "CAN_ID_CONFLICT"
                    && issue
                        .object
                        .as_deref()
                        .is_some_and(|path| path.rsplit('/').next() == Some(expected))
            }),
            "{diagnostics:?}"
        );
    }

    let mut signal_pair = single_component_sources();
    parameter(&mut signal_pair, "Transmit", "CanIdType", "MIXED");
    parameter(
        &mut signal_pair,
        "TxValue",
        "CanIfTxPduCanIdType",
        "EXTENDED_CAN",
    );
    parameter(&mut signal_pair, "TxValue", "CanIfTxPduCanId", "800");
    xml_edit(
        &mut signal_pair,
        "extract.arxml",
        |node| named(node, "CAN-FRAME-TRIGGERING", "TxValueTrigger"),
        |xml| {
            xml.replace(
                "<CAN-ADDRESSING-MODE>STANDARD",
                "<CAN-ADDRESSING-MODE>EXTENDED",
            )
            .replace(
                "<IDENTIFIER>801</IDENTIFIER>",
                "<IDENTIFIER>800</IDENTIFIER>",
            )
        },
    );
    let plan = build(&signal_pair).unwrap_or_else(|issues| panic!("{issues:?}"));
    assert!(
        plan.description()
            .signals
            .iter()
            .all(|signal| signal.can_id == 800)
    );
    let transmit = plan
        .description()
        .signals
        .iter()
        .find(|signal| !signal.receive)
        .unwrap();
    assert_eq!(serde_json::to_value(transmit).unwrap()["extended"], true);

    let mut ambiguous = sources;
    parameter(
        &mut ambiguous,
        "DiagRequest",
        "CanIfRxPduCanIdType",
        "STANDARD_NO_FD_CAN",
    );
    xml_edit(
        &mut ambiguous,
        "extract.arxml",
        |node| named(node, "CAN-FRAME-TRIGGERING", "DiagRequestTrigger"),
        |xml| {
            xml.replace(
                "<CAN-ADDRESSING-MODE>EXTENDED",
                "<CAN-ADDRESSING-MODE>STANDARD",
            )
        },
    );
    rejects_in_both(&ambiguous, "CAN_ID_CONFLICT");
}

#[test]
fn single_application_component_is_planned_by_the_mainline() {
    let sources = single_component_sources();
    let validation = normal_validation(&sources);
    assert!(
        validation.diagnostics.is_empty(),
        "{:?}",
        validation.diagnostics
    );
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    assert_eq!(plan.description().profile, "singlecore-ecu-v1");
    let slots = plan.application_slot_descriptors().unwrap();
    assert_eq!(
        slots
            .iter()
            .map(|slot| slot.producer_slot.as_str())
            .collect::<Vec<_>>(),
        ["singlecore-ecu-v1:/Application/Pipeline/IngressInstance"]
    );
    let files = plan.component_contract_files().unwrap();
    for (name, bytes) in files.files() {
        assert!(
            !String::from_utf8_lossy(bytes).contains("MR12 RULE 5.6 VIOLATION"),
            "{name}: one application translation unit has no cross-component typedef conflict"
        );
    }
}

#[test]
fn single_application_component_rejections_locate_source_objects() {
    fn rejected(sources: &[InputSource], code: &str, file: &str, object: &str) {
        let issues = build(sources)
            .err()
            .unwrap_or_else(|| panic!("{code} accepted"));
        assert!(
            issues.iter().any(|issue| issue.code == code
                && issue.file.as_deref() == Some(file)
                && issue.object.as_deref() == Some(object)),
            "{issues:?}"
        );
        let validation = normal_validation(sources);
        assert!(
            validation.diagnostics.iter().any(|issue| issue.code == code
                && issue.file.as_deref() == Some(file)
                && issue.path.as_deref() == Some(object)),
            "{code}: {:?}",
            validation.diagnostics
        );
    }

    let mut dangling = single_component_sources();
    change(
        &mut dangling,
        "composition.arxml",
        "/Application/Ingress/ApplicationValue</TARGET-P-PORT-REF>",
        "/Application/Ingress/MissingValue</TARGET-P-PORT-REF>",
    );
    rejected(
        &dangling,
        "REFERENCE_UNRESOLVED",
        "composition.arxml",
        "/Application/Pipeline/Diagnostic",
    );

    let mut missing_port = single_component_sources();
    change(
        &mut missing_port,
        "extract.arxml",
        "/Application/Ingress/RxValue</CONTEXT-PORT-REF>",
        "/Application/Ingress/MissingRx</CONTEXT-PORT-REF>",
    );
    rejected(
        &missing_port,
        "REFERENCE_UNRESOLVED",
        "extract.arxml",
        "/Extract/ReferenceExtract/Mapping",
    );

    let mut conflicting = single_component_sources();
    change(
        &mut conflicting,
        "ingress.arxml",
        "<OPERATION-INVOKED-EVENT>",
        "<TIMING-EVENT><SHORT-NAME>Periodic20ms</SHORT-NAME>\
         <START-ON-EVENT-REF DEST=\"RUNNABLE-ENTITY\">/Application/Ingress/Behavior/Periodic</START-ON-EVENT-REF>\
         <PERIOD>0.02</PERIOD></TIMING-EVENT><OPERATION-INVOKED-EVENT>",
    );
    rejected(
        &conflicting,
        "SCHEDULE_NOT_UNIQUE",
        "ingress.arxml",
        "/Application/Ingress/Behavior/Periodic",
    );

    // Removing the sole transport receiver leaves an unused COM Rx group.
    let mut unconnected = single_component_sources();
    xml_edit(
        &mut unconnected,
        "extract.arxml",
        |node| {
            node.has_tag_name("SENDER-RECEIVER-TO-SIGNAL-MAPPING")
                && node
                    .descendants()
                    .any(|child| child.text() == Some("/Application/Ingress/RxValue"))
        },
        |_| String::new(),
    );
    rejected(
        &unconnected,
        "COM_RX_GROUP",
        "ecuc.arxml",
        "/Configuration/Com/Config/RxGroup",
    );

    // Only the Dcm service component remains: nothing owns a periodic schedule.
    let mut services_only = single_component_sources();
    services_only.retain(|source| source.logical_path() != "ingress.arxml");
    for (file, tag) in [
        ("composition.arxml", "CONNECTORS"),
        ("extract.arxml", "DATA-MAPPINGS"),
    ] {
        xml_edit(
            &mut services_only,
            file,
            |node| node.has_tag_name(tag),
            |_| String::new(),
        );
    }
    xml_edit(
        &mut services_only,
        "composition.arxml",
        |node| named(node, "SW-COMPONENT-PROTOTYPE", "IngressInstance"),
        |_| String::new(),
    );
    for file in ["extract.arxml", "ecuc.arxml"] {
        xml_edit(
            &mut services_only,
            file,
            |node| {
                matches!(
                    node.tag_name().name(),
                    "COMPONENT-IREF" | "ECUC-INSTANCE-REFERENCE-VALUE"
                ) && node
                    .descendants()
                    .any(|child| child.text() == Some("/Application/Pipeline/IngressInstance"))
            },
            |_| String::new(),
        );
    }
    xml_edit(
        &mut services_only,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "Ingress")
                && node.children().any(|child| {
                    child.has_tag_name("DEFINITION-REF")
                        && child
                            .text()
                            .is_some_and(|text| text.ends_with("/RteSwComponentInstance"))
                })
        },
        |_| String::new(),
    );
    rejected(
        &services_only,
        "APPLICATION_COMPONENT_MISSING",
        "composition.arxml",
        "/Application/Pipeline",
    );
}

#[test]
fn reference_shape_records_independent_verification_inputs() {
    let scratch = Scratch::new();
    let (project, _) = single_component_project(
        &scratch.0,
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1,
    );
    let inputs: serde_json::Value = serde_json::from_slice(
        &std::fs::read(project.join("meta/verification-inputs.json")).unwrap(),
    )
    .unwrap();
    // Configured endpoints of the fixture, not values read back from the plan.
    for (name, value) in [
        ("periodMs", 10),
        ("did", 0x1234),
        ("initialReceiveValue", 0),
        ("receiveTimeoutMs", 200),
    ] {
        assert_eq!(inputs[name], value, "{name}");
    }
    assert_eq!(
        inputs["channels"],
        serde_json::json!({"0": "/Extract/ReferenceCan/Channel"})
    );
    for (role, direction, handle, id, length) in [
        ("receive", "RX", 0, 0x320, 4),
        ("transmit", "TX", 0, 0x321, 4),
        ("request", "RX", 1, 0x700, 8),
        ("response", "TX", 1, 0x708, 8),
    ] {
        assert_eq!(
            inputs["endpoints"][role],
            serde_json::json!({
                "module": "CanIf", "direction": direction, "handle": handle, "channel": 0,
                "format": "STANDARD", "fdPolicy": "CLASSICAL", "id": id,
                "logicalLength": length, "wireLength": length, "frameOffset": 0,
            }),
            "{role}"
        );
    }
    assert_eq!(inputs["format"], "autosar-ecu-test-inputs-v2");
    let readme = std::fs::read_to_string(project.join("README.md")).unwrap();
    assert!(readme.contains("ctest --test-dir"), "{readme}");
    let config =
        std::fs::read_to_string(project.join("generated/src/Ecu_RuntimeConfig.c")).unwrap();
    assert!(
        config.contains("Ecu_DcmAuthenticationMode,\n    2u,\n    NULL_PTR,\n};"),
        "DcmDspMaxDidToRead"
    );
    assert!(config.contains("Det_Init(&det_config);"));

    // The verifier checks one reference echo application with an application
    // DID; other shapes get no inputs (3-SWC with DID: see the README test).
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    let plan = build(&sources_without_application_did(true)).unwrap();
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/component-pipeline/applications");
    let applications: Vec<_> = plan
        .application_slot_descriptors()
        .unwrap()
        .iter()
        .map(|slot| ApplicationSource {
            component_instance: slot
                .producer_slot
                .strip_prefix("singlecore-ecu-v1:")
                .unwrap()
                .into(),
            path: fixtures.join(slot.source_paths[0].rsplit('/').next().unwrap()),
        })
        .collect();
    let files = prepare_ecu_project_with_applications(
        &plan,
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1,
        &applications,
    )
    .unwrap()
    .into_files();
    assert!(
        !files
            .iter()
            .any(|(path, _)| path.starts_with("meta/verification"))
    );
    let readme = &files
        .iter()
        .find(|(path, _)| path == "README.md")
        .unwrap()
        .1;
    assert!(!String::from_utf8_lossy(readme).contains("ecu-tool.py"));
}

#[test]
fn mainline_enforces_fixed_os_class_and_did_read_limit() {
    for (owner, definition, value) in [
        ("Dsp", "DcmDspMaxDidToRead", "3"),
        ("OperatingSystem", "OsScalabilityClass", "SC2"),
    ] {
        let mut sources = single_component_sources();
        parameter(&mut sources, owner, definition, value);
        rejects_in_both(&sources, "TARGET_PARAMETER_UNSUPPORTED");
    }
    let plan = build(&single_component_sources()).unwrap();
    assert_eq!(
        plan.description()
            .diagnostic_transport
            .as_ref()
            .unwrap()
            .max_did_to_read,
        Some(2)
    );
}

/// The defect is rejected by plan construction and by normal definition
/// validation at the same source file and object.
pub(super) fn rejected_at(sources: &[InputSource], code: &str, file: &str, object: &str) {
    rejected_with(sources, (code, code), file, object);
}

/// As `rejected_at`, with distinct plan and normal-validation codes.
pub(super) fn rejected_with(
    sources: &[InputSource],
    (plan, normal): (&str, &str),
    file: &str,
    object: &str,
) {
    let issues = build(sources)
        .err()
        .unwrap_or_else(|| panic!("{plan} accepted"));
    assert!(
        issues.iter().any(|issue| issue.code == plan
            && issue.file.as_deref() == Some(file)
            && issue.object.as_deref() == Some(object)),
        "{plan}: {issues:?}"
    );
    let validation = normal_validation(sources);
    assert!(
        validation
            .diagnostics
            .iter()
            .any(|issue| issue.code == normal
                && issue.file.as_deref() == Some(file)
                && issue.path.as_deref() == Some(object)),
        "{normal}: {:?}",
        validation.diagnostics
    );
}

fn text<'a>(sources: &'a [InputSource], file: &str) -> &'a str {
    std::str::from_utf8(
        sources
            .iter()
            .find(|source| source.logical_path() == file)
            .unwrap()
            .bytes(),
    )
    .unwrap()
}

fn is_parameter(node: roxmltree::Node<'_, '_>, definition: &str) -> bool {
    node.children().any(|child| {
        child.has_tag_name("DEFINITION-REF")
            && child
                .text()
                .is_some_and(|text| text.ends_with(&format!("/{definition}")))
    })
}

#[test]
fn network_rejections_locate_extract_objects() {
    // A second ECU instance in the ECU extract. The ECU_EXTRACT system is the
    // object that must describe exactly one ECU, so the mainline locates the
    // defect there rather than at the first ECU instance.
    let mut second_ecu = single_component_sources();
    let extract = text(&second_ecu, "extract.arxml");
    let ecu = extract[extract.find("<ECU-INSTANCE>").unwrap()
        ..extract.find("</ECU-INSTANCE>").unwrap() + "</ECU-INSTANCE>".len()]
        .replacen(
            "<SHORT-NAME>ReferenceEcu</SHORT-NAME>",
            "<SHORT-NAME>ReferenceEcuSecond</SHORT-NAME>",
            1,
        );
    change(
        &mut second_ecu,
        "extract.arxml",
        "<CAN-CLUSTER>",
        &format!("{ecu}<CAN-CLUSTER>"),
    );
    rejected_at(
        &second_ecu,
        "TARGET_NOT_UNIQUE",
        "extract.arxml",
        "/Extract/ReferenceExtract",
    );

    // The received frame's port claims to transmit.
    let mut direction = single_component_sources();
    xml_edit(
        &mut direction,
        "extract.arxml",
        |node| named(node, "FRAME-PORT", "RxValueFramePort"),
        |text| text.replace(">IN<", ">OUT<"),
    );
    rejected_at(
        &direction,
        "DIRECTION_CONFLICT",
        "extract.arxml",
        "/Extract/ReferenceEcu/CanConnector/RxValueFramePort",
    );

    // The 16-bit network width fits UINT32. The mirrored ECUC mapping still
    // declares 32 bits and must be corrected at the actual ComSignal.
    let mut length = single_component_sources();
    xml_edit(
        &mut length,
        "extract.arxml",
        |node| named(node, "I-SIGNAL", "RxValueSignal"),
        |text| text.replace("<LENGTH>32</LENGTH>", "<LENGTH>16</LENGTH>"),
    );
    let issues = build(&length)
        .err()
        .expect("mismatched ComBitSize accepted");
    assert!(
        issues.iter().any(|issue| issue.code == "TYPE_CONFLICT"
            && issue.file.as_deref() == Some("ecuc.arxml")
            && issue.object.as_deref() == Some("/Configuration/Com/Config/RxValue")),
        "{issues:?}"
    );

    // An I-signal data transformation. Plan construction stops at the
    // product rule scope (the transformation is outside the supported
    // structure); normal validation names the transformer explicitly.
    let mut transformer = single_component_sources();
    xml_edit(
        &mut transformer,
        "extract.arxml",
        |node| named(node, "I-SIGNAL", "RxValueSignal"),
        |text| {
            text.replace(
                "<DATA-TYPE-POLICY>",
                "<DATA-TRANSFORMATIONS><DATA-TRANSFORMATION-REF-CONDITIONAL><DATA-TRANSFORMATION-REF DEST=\"DATA-TRANSFORMATION\">/Extract/UnsupportedTransformationSet/UnsupportedTransformation</DATA-TRANSFORMATION-REF></DATA-TRANSFORMATION-REF-CONDITIONAL></DATA-TRANSFORMATIONS><DATA-TYPE-POLICY>",
            )
        },
    );
    change(
        &mut transformer,
        "extract.arxml",
        "<SYSTEM>",
        "<DATA-TRANSFORMATION-SET><SHORT-NAME>UnsupportedTransformationSet</SHORT-NAME><DATA-TRANSFORMATIONS><DATA-TRANSFORMATION><SHORT-NAME>UnsupportedTransformation</SHORT-NAME><TRANSFORMER-CHAIN-REFS><TRANSFORMER-CHAIN-REF DEST=\"TRANSFORMATION-TECHNOLOGY\">/Extract/UnsupportedTransformationSet/UnsupportedTechnology</TRANSFORMER-CHAIN-REF></TRANSFORMER-CHAIN-REFS></DATA-TRANSFORMATION></DATA-TRANSFORMATIONS><TRANSFORMATION-TECHNOLOGYS><TRANSFORMATION-TECHNOLOGY><SHORT-NAME>UnsupportedTechnology</SHORT-NAME><PROTOCOL>ReferenceUnsupported</PROTOCOL></TRANSFORMATION-TECHNOLOGY></TRANSFORMATION-TECHNOLOGYS></DATA-TRANSFORMATION-SET><SYSTEM>",
    );
    rejected_with(
        &transformer,
        ("NATIVE_UNSUPPORTED", "TRANSFORMER_UNSUPPORTED"),
        "extract.arxml",
        "/Extract/RxValueSignal",
    );
}

#[test]
fn rejections_locate_application_objects() {
    // Unsupported component features: plan construction reports them as
    // outside the product rule scope, normal validation as an unsupported
    // component feature, both at the declaring object.
    let unsupported = ("NATIVE_UNSUPPORTED", "UNSUPPORTED_COMPONENT_FEATURE");
    let mut queued = single_component_sources();
    xml_edit(
        &mut queued,
        "ingress.arxml",
        |node| node.has_tag_name("NONQUEUED-RECEIVER-COM-SPEC"),
        |_| {
            "<QUEUED-RECEIVER-COM-SPEC><DATA-ELEMENT-REF DEST=\"VARIABLE-DATA-PROTOTYPE\">/Types/ValueInterface/Value</DATA-ELEMENT-REF><QUEUE-LENGTH>0</QUEUE-LENGTH></QUEUED-RECEIVER-COM-SPEC>".into()
        },
    );
    rejected_with(
        &queued,
        ("QUEUE_LENGTH", "QUEUE_LENGTH"),
        "ingress.arxml",
        "/Application/Ingress/RxValue",
    );

    let mut implicit = single_component_sources();
    xml_edit(
        &mut implicit,
        "ingress.arxml",
        |node| node.has_tag_name("DATA-RECEIVE-POINT-BY-ARGUMENTS"),
        |text| text.replace("DATA-RECEIVE-POINT-BY-ARGUMENTS", "DATA-READ-ACCESSS"),
    );
    rejected_with(
        &implicit,
        unsupported,
        "ingress.arxml",
        "/Application/Ingress/Behavior/Periodic",
    );

    let mut mode = single_component_sources();
    change(
        &mut mode,
        "ingress.arxml",
        "</PORTS>",
        "<R-PORT-PROTOTYPE><SHORT-NAME>RequiredMode</SHORT-NAME><REQUIRED-INTERFACE-TREF DEST=\"MODE-SWITCH-INTERFACE\">/Application/UnsupportedModeInterface</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE></PORTS>",
    );
    change(
        &mut mode,
        "ingress.arxml",
        "<SYMBOL>Ingress_Periodic</SYMBOL>",
        "<MODE-ACCESS-POINTS><MODE-ACCESS-POINT><IDENT><SHORT-NAME>ReadMode</SHORT-NAME></IDENT><MODE-GROUP-IREF><R-MODE-GROUP-IN-ATOMIC-SWC-INSTANCE-REF><CONTEXT-R-PORT-REF DEST=\"R-PORT-PROTOTYPE\">/Application/Ingress/RequiredMode</CONTEXT-R-PORT-REF><TARGET-MODE-GROUP-REF DEST=\"MODE-DECLARATION-GROUP-PROTOTYPE\">/Application/UnsupportedModeInterface/Mode</TARGET-MODE-GROUP-REF></R-MODE-GROUP-IN-ATOMIC-SWC-INSTANCE-REF></MODE-GROUP-IREF></MODE-ACCESS-POINT></MODE-ACCESS-POINTS><SYMBOL>Ingress_Periodic</SYMBOL>",
    );
    change(
        &mut mode,
        "ingress.arxml",
        "</ELEMENTS>",
        "<MODE-DECLARATION-GROUP><SHORT-NAME>UnsupportedModes</SHORT-NAME><INITIAL-MODE-REF DEST=\"MODE-DECLARATION\">/Application/UnsupportedModes/Idle</INITIAL-MODE-REF><MODE-DECLARATIONS><MODE-DECLARATION><SHORT-NAME>Idle</SHORT-NAME></MODE-DECLARATION></MODE-DECLARATIONS></MODE-DECLARATION-GROUP><MODE-SWITCH-INTERFACE><SHORT-NAME>UnsupportedModeInterface</SHORT-NAME><IS-SERVICE>false</IS-SERVICE><MODE-GROUP><SHORT-NAME>Mode</SHORT-NAME><TYPE-TREF DEST=\"MODE-DECLARATION-GROUP\">/Application/UnsupportedModes</TYPE-TREF></MODE-GROUP></MODE-SWITCH-INTERFACE></ELEMENTS>",
    );
    rejected_with(
        &mode,
        ("MODE_ACCESS_UNCONNECTED", "MODE_ACCESS_UNCONNECTED"),
        "ingress.arxml",
        "/Application/Ingress/Behavior/Periodic/ReadMode",
    );

    let mut variant = single_component_sources();
    change(
        &mut variant,
        "ingress.arxml",
        "<PORTS>",
        "<VARIATION-POINT><SHORT-LABEL>Unselected</SHORT-LABEL><SW-SYSCOND BINDING-TIME=\"CODE-GENERATION-TIME\"><SYSC-REF DEST=\"SW-SYSTEMCONST\">/Application/UnassignedSelection</SYSC-REF></SW-SYSCOND></VARIATION-POINT><PORTS>",
    );
    change(
        &mut variant,
        "ingress.arxml",
        "</ELEMENTS>",
        "<SW-SYSTEMCONST><SHORT-NAME>UnassignedSelection</SHORT-NAME></SW-SYSTEMCONST></ELEMENTS>",
    );
    rejected_with(
        &variant,
        unsupported,
        "ingress.arxml",
        "/Application/Ingress",
    );

    // Ingress declares SUPPORTS-MULTIPLE-INSTANTIATION false; the second
    // prototype of the type is the violating object.
    let mut multiple = single_component_sources();
    change(
        &mut multiple,
        "composition.arxml",
        "</COMPONENTS>",
        "<SW-COMPONENT-PROTOTYPE><SHORT-NAME>IngressSecond</SHORT-NAME><TYPE-TREF DEST=\"APPLICATION-SW-COMPONENT-TYPE\">/Application/Ingress</TYPE-TREF></SW-COMPONENT-PROTOTYPE></COMPONENTS>",
    );
    rejected_at(
        &multiple,
        "MULTIPLE_INSTANCES",
        "composition.arxml",
        "/Application/Pipeline/IngressSecond",
    );

    // The mapping set no longer maps the application type. The product rules
    // require a non-empty DATA-TYPE-MAPS wrapper, so the wrapper goes with its
    // only map; an empty wrapper is a structural (NATIVE_SCHEMA) rejection.
    let mut type_map = single_component_sources();
    xml_edit(
        &mut type_map,
        "types.arxml",
        |node| node.has_tag_name("DATA-TYPE-MAPS"),
        |_| String::new(),
    );
    rejected_at(
        &type_map,
        "TYPE_MAP_MISSING",
        "types.arxml",
        "/Types/ApplicationTypes",
    );

    // A 20 ms timing event against the 10 ms alarm. With only the event
    // changed, the 10 ms periodic Com PDU conflicts first; changing it too
    // isolates the event/alarm conflict at the timing event.
    let mut period = single_component_sources();
    change(
        &mut period,
        "ingress.arxml",
        "<PERIOD>0.01</PERIOD>",
        "<PERIOD>0.02</PERIOD>",
    );
    rejects_in_both(&period, "PERIOD_ALARM_CONFLICT");
    parameter(&mut period, "Periodic", "ComTxModeTimePeriod", "0.02");
    rejected_at(
        &period,
        "PERIOD_ALARM_CONFLICT",
        "ingress.arxml",
        "/Application/Ingress/Behavior/Periodic10ms",
    );

    // A standard BSW entry removed from its module description. The missing
    // entry is reported at the reference that names it, for a regular API
    // and for a scheduled main function.
    for (module, entry) in [("Com", "Com_SendSignal"), ("Dcm", "Dcm_MainFunction")] {
        let mut missing = single_component_sources();
        xml_edit(
            &mut missing,
            "bsw.arxml",
            |node| named(node, "BSW-MODULE-ENTRY", entry),
            |_| String::new(),
        );
        rejected_at(
            &missing,
            "BSW_ENTRY_MISSING",
            "bsw.arxml",
            &format!("/AUTOSAR_{module}/BswModuleEntrys/{entry}"),
        );
    }

    // A structurally invalid timing event. The official entrance reports
    // R24_XSD; the native mainline entrance has no XSD and rejects the unknown
    // element as outside the rule scope, normal validation the missing period.
    let mut structure = single_component_sources();
    change(
        &mut structure,
        "ingress.arxml",
        "<PERIOD>0.01</PERIOD>",
        "<NOT-A-PERIOD>0.01</NOT-A-PERIOD>",
    );
    rejected_with(
        &structure,
        ("NATIVE_UNSUPPORTED", "PERIOD_UNSUPPORTED"),
        "ingress.arxml",
        "/Application/Ingress/Behavior/Periodic10ms",
    );
}

#[test]
fn configuration_rejections_keep_identifier_width_and_order() {
    // A negative N-SDU identifier is outside the ECUC integer range; the
    // mainline reports the definition range before any handle derivation.
    let mut identifier = single_component_sources();
    parameter(&mut identifier, "DiagRequest", "CanTpRxNSduId", "-1");
    rejected_at(
        &identifier,
        "VALUE_RANGE",
        "ecuc.arxml",
        "/Configuration/CanTp/Config/PhysicalChannel/DiagRequest",
    );

    // The configured UINT16 PduIdType fits 256 but the handles must be consecutive.
    let mut wide = single_component_sources();
    parameter(&mut wide, "TxValue", "CanIfTxPduId", "256");
    rejected_at(
        &wide,
        "CANIF_HANDLE_SEQUENCE",
        "ecuc.arxml",
        "/Configuration/CanIf/Config/TxValue",
    );
    // SWS_Comtype_00007: a handle inside uint8 but past the PDU count leaves a gap
    // (Verifies: ECUC_CanIf_00591).
    let mut gap = single_component_sources();
    parameter(&mut gap, "TxValue", "CanIfTxPduId", "255");
    rejected_at(
        &gap,
        "CANIF_HANDLE_SEQUENCE",
        "ecuc.arxml",
        "/Configuration/CanIf/Config/TxValue",
    );

    // Without CanSM both controller notifications go to the configured host CDD
    // BusSM by UL and name (Verifies: SWS_CANIF_00014, 00450, 00524, 00558, 00560,
    // 00687, 00689, 00690, 00692, ECUC_CanIf_00250／00525／00547／00683／00684).
    // Rejects: ECUC_CanIf_00547, ECUC_CanIf_00684
    for (definition, value) in [
        ("CanIfDispatchUserCtrlBusOffUL", "CAN_SM"),
        ("CanIfDispatchUserCtrlModeIndicationUL", "CAN_SM"),
        (
            "CanIfDispatchUserCtrlModeIndicationName",
            "Other_ModeIndication",
        ),
    ] {
        let mut dispatch = single_component_sources();
        parameter(&mut dispatch, "Dispatch", definition, value);
        rejected_at(
            &dispatch,
            "CANIF_DISPATCH",
            "ecuc.arxml",
            "/Configuration/CanIf/Dispatch",
        );
    }

    // Each HOH names its own-direction Can hardware object (Verifies: SWS_CANIF_00467／00468),
    // and each Rx L-PDU its HRH (Tx L-PDUs reach the HTH through their buffer,
    // Verifies: SWS_CANIF_00466). Verifies: ECUC_CanIf_00257／00258／00259／00634／00602
    let mut hrh = single_component_sources();
    xml_edit(
        &mut hrh,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-REFERENCE-VALUE")
                && node.children().any(|child| {
                    child.has_tag_name("DEFINITION-REF")
                        && child
                            .text()
                            .is_some_and(|text| text.ends_with("/CanIfHrhIdSymRef"))
                })
        },
        |text| text.replace("/Can/Config/Receive<", "/Can/Config/Transmit<"),
    );
    rejected_at(
        &hrh,
        "CONTROLLER_MAPPING",
        "ecuc.arxml",
        "/Configuration/CanIf/Config/Handles/Receive",
    );
    let mut rx_pdu = single_component_sources();
    xml_edit(
        &mut rx_pdu,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "RxValue")
                && node.children().any(|child| {
                    child.has_tag_name("DEFINITION-REF")
                        && child
                            .text()
                            .is_some_and(|text| text.ends_with("/CanIfRxPduCfg"))
                })
        },
        |text| text.replace("/Handles/Receive<", "/Handles/Transmit<"),
    );
    rejected_at(
        &rx_pdu,
        "CONTROLLER_MAPPING",
        "ecuc.arxml",
        "/Configuration/CanIf/Config/RxValue",
    );

    // Can_MainFunction_Write moved before Can_MainFunction_Read.
    let mut reordered = single_component_sources();
    parameter(
        &mut reordered,
        "Can_MainFunction_Read",
        "RteBswPositionInTask",
        "10",
    );
    parameter(
        &mut reordered,
        "Can_MainFunction_Write",
        "RteBswPositionInTask",
        "9",
    );
    rejects_in_both(&reordered, "SCHEDULE_ORDER");

    // A runnable symbol naming a selected BSW producer.
    let mut producer = single_component_sources();
    change(
        &mut producer,
        "ingress.arxml",
        "<SYMBOL>Ingress_ReadData</SYMBOL>",
        "<SYMBOL>Com_Init</SYMBOL>",
    );
    rejects_in_both(&producer, "SYMBOL_PRODUCER_DUPLICATE");

    // The DID array type renamed to the platform scalar name `uint32`. The
    // mainline rejects the clash with the Platform_Types name itself.
    let mut scalar = single_component_sources();
    change(
        &mut scalar,
        "types.arxml",
        "<SHORT-NAME>uint32</SHORT-NAME>",
        "<SHORT-NAME>U32</SHORT-NAME>",
    );
    replace_all(&mut scalar, "/Types/uint32", "/Types/U32");
    replace_all(
        &mut scalar,
        "Dcm_DataElement_ApplicationValueType",
        "uint32",
    );
    rejected_at(
        &scalar,
        "CONTRACT_NAME_COLLISION",
        "types.arxml",
        "/Types/uint32",
    );
}

#[test]
fn omitted_event_masks_and_unrelated_sources_are_planned() {
    // R24-11 ECUC_Os_00034: an omitted OsEventMask is AUTO. The plan assigns
    // distinct single bits in event path order. The product rules require a
    // non-empty PARAMETER-VALUES wrapper, so the wrapper goes with the mask.
    let mut automatic = single_component_sources();
    for _ in 0..3 {
        xml_edit(
            &mut automatic,
            "ecuc.arxml",
            |node| {
                node.has_tag_name("PARAMETER-VALUES")
                    && node.children().filter(|child| child.is_element()).count() == 1
                    && node
                        .children()
                        .any(|child| child.is_element() && is_parameter(child, "OsEventMask"))
            },
            |_| String::new(),
        );
    }
    assert!(!text(&automatic, "ecuc.arxml").contains("OsEventMask"));
    let plan = build(&automatic).unwrap_or_else(|issues| panic!("{issues:?}"));
    assert_eq!(
        plan.description()
            .events
            .iter()
            .map(|event| (event.path.as_str(), event.mask))
            .collect::<Vec<_>>(),
        [
            ("/Configuration/Os/Ev_App", 1),
            ("/Configuration/Os/Ev_IO", 2),
            ("/Configuration/Os/Ev_Work", 4),
        ]
    );

    // A source no integration object consumes, including a second CAN
    // cluster, is retained byte for byte without changing the plan's network.
    let unrelated = InputSource::new(
        "unrelated.arxml",
        br#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Unrelated</SHORT-NAME>
      <ELEMENTS>
        <SW-BASE-TYPE>
          <SHORT-NAME>Value</SHORT-NAME>
          <CATEGORY>FIXED_LENGTH</CATEGORY>
          <BASE-TYPE-SIZE>16</BASE-TYPE-SIZE>
          <BASE-TYPE-ENCODING>NONE</BASE-TYPE-ENCODING>
          <NATIVE-DECLARATION>uint16</NATIVE-DECLARATION>
        </SW-BASE-TYPE>
        <CAN-CLUSTER>
          <SHORT-NAME>OtherNetwork</SHORT-NAME>
          <CAN-CLUSTER-VARIANTS>
            <CAN-CLUSTER-CONDITIONAL>
              <BAUDRATE>250000</BAUDRATE>
              <PHYSICAL-CHANNELS>
                <CAN-PHYSICAL-CHANNEL>
                  <SHORT-NAME>OtherChannel</SHORT-NAME>
                </CAN-PHYSICAL-CHANNEL>
              </PHYSICAL-CHANNELS>
            </CAN-CLUSTER-CONDITIONAL>
          </CAN-CLUSTER-VARIANTS>
        </CAN-CLUSTER>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#
        .to_vec(),
    )
    .unwrap();
    let mut retained = single_component_sources();
    retained.push(unrelated.clone());
    let validation = normal_validation(&retained);
    assert!(
        validation.diagnostics.is_empty(),
        "{:?}",
        validation.diagnostics
    );
    let plan = build(&retained).unwrap_or_else(|issues| panic!("{issues:?}"));
    let identity = plan
        .description()
        .sources
        .iter()
        .find(|source| source.logical_path == "unrelated.arxml")
        .unwrap();
    assert_eq!(identity.roles, ["retained"]);
    for path in ["/Unrelated/Value", "/Unrelated/OtherNetwork/OtherChannel"] {
        assert!(
            plan.description()
                .objects
                .iter()
                .any(|object| object.path == path),
            "{path}"
        );
    }
    assert_eq!(
        plan.sources()
            .iter()
            .find(|source| source.logical_path() == "unrelated.arxml")
            .unwrap()
            .bytes(),
        unrelated.bytes()
    );
    assert_eq!(
        plan.description()
            .signals
            .iter()
            .map(|signal| signal.can_id)
            .collect::<Vec<_>>(),
        build(&single_component_sources())
            .unwrap()
            .description()
            .signals
            .iter()
            .map(|signal| signal.can_id)
            .collect::<Vec<_>>()
    );
}

#[test]
fn input_sources_reject_unportable_aliases_and_missing_archives() {
    let sources = single_component_sources();
    let bytes = text(&sources, "ingress.arxml").as_bytes().to_vec();
    for name in [
        "../input.arxml",
        "a/../input.arxml",
        "a//input.arxml",
        "a/./input.arxml",
        "C:/input.arxml",
        "a\\input.arxml",
        "input.arxml.",
        "a/CON.arxml",
        "a/LPT1.arxml",
        "a?/input.arxml",
        "a\u{0}/input.arxml",
    ] {
        assert!(InputSource::new(name, bytes.clone()).is_err(), "{name}");
    }
    // Case-insensitive input filesystems: ASCII and Unicode case aliases.
    let mut duplicate = sources.clone();
    duplicate.push(InputSource::new("INGRESS.ARXML", bytes.clone()).unwrap());
    let issues = build(&duplicate).err().unwrap();
    assert_eq!(issues[0].code, "SOURCE_DUPLICATE", "{issues:?}");
    assert_eq!(issues[0].file.as_deref(), Some("INGRESS.ARXML"));
    for (first, second) in [("Ä.arxml", "ä.arxml"), ("Σ.arxml", "ς.arxml")] {
        let aliases = [
            InputSource::new(first, bytes.clone()).unwrap(),
            InputSource::new(second, bytes.clone()).unwrap(),
        ];
        let issues = build(&aliases).err().unwrap();
        assert_eq!(issues[0].code, "SOURCE_DUPLICATE", "{issues:?}");
    }
    assert_eq!(text(&sources, "ingress.arxml").as_bytes(), bytes.as_slice());
}

#[test]
fn contract_names_reject_c_keywords_and_reserved_identifiers() {
    // Runnable symbols are external C producers: a keyword or reserved
    // identifier fails the producer identity check at the runnable itself.
    let runnable = Some((
        "SYMBOL_PRODUCER_DUPLICATE",
        "/Application/Ingress/Behavior/Periodic",
    ));
    for (before, after, producer) in [
        // Component `Type` would own the standard `Rte_Type.h` name.
        ("Ingress", "Type", None),
        ("Dcm_DataElement_ApplicationValueType", "RTE_H", None),
        ("Dcm_DataElement_ApplicationValueType", "restrict", None),
        ("Ingress_Periodic", "while", runnable),
        ("Ingress_Periodic", "_ReservedRunnable", runnable),
    ] {
        let mut sources = single_component_sources();
        replace_all(&mut sources, before, after);
        let issues = match build(&sources) {
            Err(issues) => issues,
            Ok(plan) => plan
                .component_contract_files()
                .err()
                .unwrap_or_else(|| panic!("{after} accepted")),
        };
        assert!(
            issues.iter().any(|issue| match producer {
                Some((code, object)) => {
                    issue.code == code
                        && issue.file.as_deref() == Some("ingress.arxml")
                        && issue.object.as_deref() == Some(object)
                }
                None => {
                    issue.code == "CONTRACT_NAME_COLLISION"
                        && issue.file.is_some()
                        && issue.object.is_some()
                }
            }),
            "{after}: {issues:?}"
        );
        assert!(
            !issues
                .iter()
                .any(|issue| issue.code == "REFERENCE_UNRESOLVED"),
            "{after}: dangling references mask the collision"
        );
    }
}

#[test]
fn source_preparation_is_target_complete_without_native_tools() {
    use autosar_config_core::prepared::PreflightStatus;
    use autosar_config_core::resources::AssetInventory;
    use autosar_config_core::target::BuildTarget;
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    use sha2::{Digest, Sha256};

    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let inventory = AssetInventory::embedded();
    let plan = build(&single_component_sources()).unwrap();
    let applications = [ApplicationSource {
        component_instance: "/Application/Pipeline/IngressInstance".into(),
        path: Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/component-pipeline/applications/Ingress.c"),
    }];
    let mut targets = Vec::new();
    let scratch = crate::support::workspace::Scratch::new();
    for target in BuildTarget::ALL {
        let first = prepare_ecu_project_with_applications(&plan, target, &applications).unwrap();
        let repeated = prepare_ecu_project_with_applications(&plan, target, &applications).unwrap();
        assert_eq!(first.fingerprint(), repeated.fingerprint());
        let preview = repeated.preview(&scratch.0.join("package")).unwrap();
        for path in ["mcal/Can/src/Can.c", "mcal/Fls/src/Fls.c"] {
            let file = preview.files.iter().find(|file| file.path == path).unwrap();
            assert_eq!(file.owner.as_deref(), Some("product"), "{path}");
            assert_eq!(
                file.producer_id.as_deref(),
                Some("autosar-product"),
                "{path}"
            );
        }
        assert_eq!(first.preflight().status, PreflightStatus::NotRun);
        assert_eq!(first.preflight().fingerprint, first.fingerprint());
        assert!(first.preflight().logs.is_empty());
        let has = |path: &str| first.files().iter().any(|file| file.path == path);
        let selected: Vec<_> = first
            .files()
            .iter()
            .filter_map(|file| file.source.map(|asset| asset.relative_path))
            .collect();
        // Both BSW and MCAL producers, and the Fls host adapter, are delivered.
        for asset in [
            "runtime/mcal/Can/src/Can.c",
            "runtime/mcal/Fls/src/Fls.c",
            "runtime/host/src/Fls_HostSector.c",
            "runtime/bsw/comm/Com/src/Com.c",
            "runtime/bsw/diag/Dcm/src/Dcm.c",
        ] {
            assert!(selected.contains(&asset), "{asset}: {selected:?}");
        }
        let delivered = |path: &str| {
            first
                .files()
                .iter()
                .find(|file| file.path == path)
                .unwrap_or_else(|| panic!("{path} is not delivered"))
        };
        let integration: serde_json::Value =
            serde_json::from_slice(&delivered("meta/integration.json").bytes).unwrap();
        let originals = integration["originalBswSources"].as_object().unwrap();
        for (original, path) in originals {
            let expected = std::fs::read(root.join(original)).unwrap();
            assert_eq!(
                delivered(path.as_str().unwrap()).bytes.as_ref(),
                expected,
                "{original}"
            );
        }
        // Every runtime producer/consumer named by the contract is a selected source.
        let contract: serde_json::Value =
            serde_json::from_slice(&delivered("meta/contract.json").bytes).unwrap();
        for symbol in contract["symbols"].as_array().unwrap() {
            let owners = ["declarationOwner", "definitionOwner"]
                .into_iter()
                .filter_map(|key| symbol[key].as_str())
                .chain(
                    symbol["consumers"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|value| value.as_str()),
                );
            for owner in owners.filter(|owner| owner.starts_with("runtime/")) {
                assert!(selected.contains(&owner), "{}: {owner}", symbol["symbol"]);
            }
        }
        let service = contract["symbols"]
            .as_array()
            .unwrap()
            .iter()
            .find(|symbol| symbol["symbol"] == "DcmService_ReadData")
            .expect("the selection has a DID service without an event");
        assert_eq!(
            service["consumers"],
            serde_json::json!(["runtime/bsw/diag/Dcm/src/Dcm.c"])
        );
        assert_eq!(
            originals["runtime/bsw/diag/Dcm/src/Dcm.c"], "bsw/diag/Dcm/src/Dcm.c",
            "the consumer must be the delivered Dcm implementation"
        );
        assert!(has("os/src/Os.c") && has("kernel/tasks.c") && has("generated/src/Rte.c"));
        let (native_host, native_kernel) = match target {
            BuildTarget::WindowsX64ControlledV1 => (
                "os/src/host/windows/Os_HostWindows.c",
                "kernel/portable/MSVC-MingW/port.c",
            ),
            BuildTarget::LinuxX64ControlledV1 => (
                "os/src/host/linux/Os_HostLinux.c",
                "kernel/portable/ThirdParty/GCC/Posix/port.c",
            ),
        };
        assert!(
            has(native_host) && has(native_kernel),
            "{}",
            target.spec().id
        );
        // Every delivered asset is the trusted inventory byte sequence.
        for file in first.files() {
            if let Some(asset) = file.source {
                let trusted = inventory.get(asset.relative_path).unwrap();
                assert_eq!(trusted.sha256, asset.sha256, "{}", file.path);
                assert_eq!(
                    hex::encode(Sha256::digest(&file.bytes)),
                    asset.sha256,
                    "{}",
                    file.path
                );
            }
        }
        let metadata: serde_json::Value = serde_json::from_slice(
            &first
                .files()
                .iter()
                .find(|file| file.path == "target.json")
                .unwrap()
                .bytes,
        )
        .unwrap();
        assert_eq!(metadata["format"], "autosar-build-target-v4");
        // Each mode's main is sealed, recorded once and never a shared translation unit.
        for (mode, entry) in metadata["entries"].as_object().unwrap() {
            assert!(has(entry.as_str().unwrap()), "{mode}");
            assert!(!metadata["sources"].as_array().unwrap().contains(entry));
        }
        assert_eq!(metadata["entries"].as_object().unwrap().len(), 2);
        assert_eq!(metadata["target"], target.spec().id);
        assert_eq!(metadata["logicalClock"], target.spec().logical_clock);
        assert_eq!(metadata["objectFormat"], target.spec().object_format);
        assert!(metadata["kernelPatches"].as_array().unwrap().is_empty());
        let hashes = metadata["kernelSha256"].as_object().unwrap();
        let kernel_files: std::collections::BTreeSet<_> = first
            .files()
            .iter()
            .filter_map(|file| file.path.strip_prefix("kernel/"))
            .collect();
        assert_eq!(
            hashes
                .keys()
                .map(String::as_str)
                .collect::<std::collections::BTreeSet<_>>(),
            kernel_files
        );
        for name in ["tasks.c", "include/task.h", "include/FreeRTOS.h", "list.c"] {
            let delivered = first
                .files()
                .iter()
                .find(|file| file.path == format!("kernel/{name}"))
                .unwrap();
            assert_eq!(
                hashes[name],
                hex::encode(Sha256::digest(&delivered.bytes)),
                "{name}"
            );
        }
        let shared_runtime: Vec<_> = selected
            .into_iter()
            .filter(|path| {
                [
                    "runtime/common/",
                    "runtime/bsw/",
                    "runtime/mcal/",
                    "runtime/host/",
                ]
                .iter()
                .any(|prefix| path.starts_with(prefix))
            })
            .collect();
        targets.push((shared_runtime, first.fingerprint().to_owned()));
    }
    assert_eq!(targets[0].0, targets[1].0);
    assert_ne!(targets[0].1, targets[1].1);
    assert!(serde_json::from_str::<BuildTarget>("\"windows-x64\"").is_err());
}

/// Every CanIf parameter outside its selected value, and every CanIf reference
/// to the wrong object, is refused at the CanIf container that holds it.
/// Containers (Verifies: ECUC_CanIf_00244／00245／00246／00247／00248／00249／00253／00546／00832)
#[test]
fn canif_parameters_outside_the_selection_are_refused_at_their_source() {
    let public = "/Configuration/CanIf/Public";
    let private = "/Configuration/CanIf/Private";
    let rx = "/Configuration/CanIf/Config/RxValue";
    let tx = "/Configuration/CanIf/Config/TxValue";
    for (owner, definition, value, code, object) in [
        // Unselected optional features (Verifies: ECUC_CanIf_00847／00614／00848／00854／00866／
        // 00612／00772／00607／00608／00609／00610／00865／00618／00733／00611／00844／
        // 00837／00613／00843).
        // Rejects: ECUC_CanIf_00847
        (
            "Public",
            "CanIfBusMirroringSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00614
        (
            "Public",
            "CanIfDevErrorDetect",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00848
        (
            "Public",
            "CanIfEnableSecurityEventReporting",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00854
        (
            "Public",
            "CanIfGlobalTimeSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00866
        (
            "Public",
            "CanIfPublicCtrlPnEnable",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00612
        (
            "Public",
            "CanIfPublicMultipleDrvSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00772
        (
            "Public",
            "CanIfPublicPnSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00607
        (
            "Public",
            "CanIfPublicReadRxPduDataApi",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00608
        (
            "Public",
            "CanIfPublicReadRxPduNotifyStatusApi",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00609
        (
            "Public",
            "CanIfPublicReadTxPduNotifyStatusApi",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00610
        (
            "Public",
            "CanIfPublicSetDynamicTxIdApi",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00865
        (
            "Public",
            "CanIfPublicTrcvPnEnable",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00733
        (
            "Public",
            "CanIfPublicTxConfirmPollingSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00611
        (
            "Public",
            "CanIfPublicWakeupCheckValidSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00844
        (
            "Public",
            "CanIfTriggerTransmitSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00837
        (
            "Public",
            "CanIfTxOfflineActiveSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00613
        (
            "Public",
            "CanIfVersionInfoApi",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Rejects: ECUC_CanIf_00843
        (
            "Public",
            "CanIfWakeupSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // No fixed buffer or TTCAN, and the data length check stays on
        // (Verifies: ECUC_CanIf_00827／00675／00617); the filter and handle type are
        // the implemented ones (Verifies: ECUC_CanIf_00619／00742).
        // Rejects: ECUC_CanIf_00827
        (
            "Private",
            "CanIfFixedBuffer",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            private,
        ),
        // Rejects: ECUC_CanIf_00675
        (
            "Private",
            "CanIfSupportTTCAN",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            private,
        ),
        // Rejects: ECUC_CanIf_00617
        (
            "Private",
            "CanIfPrivateDataLengthCheck",
            "false",
            "TARGET_PARAMETER_UNSUPPORTED",
            private,
        ),
        // Rejects: ECUC_CanIf_00619
        (
            "Private",
            "CanIfPrivateSoftwareFilterType",
            "BINARY",
            "TARGET_PARAMETER_UNSUPPORTED",
            private,
        ),
        // Rejects: ECUC_CanIf_00742
        (
            "Public",
            "CanIfPublicHandleTypeEnum",
            "UINT8",
            "TARGET_PARAMETER_UNSUPPORTED",
            public,
        ),
        // Verifies: ECUC_CanIf_00637
        // Rejects: ECUC_CanIf_00637
        (
            "Controller",
            "CanIfCtrlWakeupSupport",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/CanIf/Controller/Controller",
        ),
        // No CanIf Tx buffer (Verifies: ECUC_CanIf_00834).
        // Rejects: ECUC_CanIf_00834
        (
            "TransmitBuffer",
            "CanIfBufferSize",
            "1",
            "TARGET_PARAMETER_UNSUPPORTED",
            "/Configuration/CanIf/Config/TransmitBuffer",
        ),
        // Static Classical CAN L-PDUs without read access or truncation
        // (Verifies: ECUC_CanIf_00596／00590／00593／00600／00595／00589／00845).
        (
            "RxValue",
            "CanIfRxPduCanIdType",
            "STANDARD_FD_CAN",
            "CAN_ID_CONFLICT",
            rx,
        ),
        (
            "TxValue",
            "CanIfTxPduCanIdType",
            "STANDARD_FD_CAN",
            "CAN_ID_CONFLICT",
            tx,
        ),
        // Rejects: ECUC_CanIf_00593
        (
            "TxValue",
            "CanIfTxPduType",
            "DYNAMIC",
            "TARGET_PARAMETER_UNSUPPORTED",
            tx,
        ),
        // Rejects: ECUC_CanIf_00600
        (
            "RxValue",
            "CanIfRxPduReadData",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            rx,
        ),
        // Rejects: ECUC_CanIf_00595
        (
            "RxValue",
            "CanIfRxPduReadNotifyStatus",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            rx,
        ),
        // Rejects: ECUC_CanIf_00589
        (
            "TxValue",
            "CanIfTxPduReadNotifyStatus",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            tx,
        ),
        // Rejects: ECUC_CanIf_00845
        (
            "TxValue",
            "CanIfTxPduTruncation",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            tx,
        ),
        // The L-PDU CAN IDs and data length match the selected frame
        // (Verifies: ECUC_CanIf_00598／00592／00599).
        ("RxValue", "CanIfRxPduCanId", "801", "CAN_ID_CONFLICT", rx),
        ("TxValue", "CanIfTxPduCanId", "800", "CAN_ID_CONFLICT", tx),
        (
            "RxValue",
            "CanIfRxPduDataLength",
            "3",
            "LENGTH_CONFLICT",
            rx,
        ),
    ] {
        let mut sources = single_component_sources();
        parameter(&mut sources, owner, definition, value);
        rejected_at(&sources, code, "ecuc.arxml", object);
    }
    // Verifies: ECUC_CanIf_00601／00603／00627／00831／00833／00631／00625／00636／00638／00642
    for (definition, from, to, code, object) in [
        (
            "/CanIfTxPduBufferRef",
            "/Config/TransmitBuffer<",
            "/Config/Handles<",
            "REFERENCE_TARGET",
            "/Configuration/CanIf/Config/TxValue",
        ),
        (
            "/CanIfRxPduRef",
            "/Pdus/RxValuePdu<",
            "/Pdus/TxValuePdu<",
            "SIGNAL_MAPPING",
            "/Configuration/EcuC/Config/Pdus/RxValuePdu",
        ),
        (
            "/CanIfTxPduRef",
            "/Pdus/TxValuePdu<",
            "/Pdus/RxValuePdu<",
            "SIGNAL_MAPPING",
            "/Configuration/EcuC/Config/Pdus/TxValuePdu",
        ),
        (
            "/CanIfHthIdSymRef",
            "/Can/Config/Transmit<",
            "/Can/Config/Receive<",
            "CONTROLLER_MAPPING",
            "/Configuration/CanIf/Config/Handles/Transmit",
        ),
        (
            "/CanIfBufferHthRef",
            "/Handles/Transmit<",
            "/Handles/Receive<",
            "REFERENCE_TARGET",
            "/Configuration/CanIf/Config/TransmitBuffer",
        ),
        (
            "/CanIfHrhCanCtrlIdRef",
            "/Controller/Controller<",
            "/Controller<",
            "REFERENCE_TARGET",
            "/Configuration/CanIf/Config/Handles/Receive",
        ),
        (
            "/CanIfHthCanCtrlIdRef",
            "/Controller/Controller<",
            "/Controller<",
            "REFERENCE_TARGET",
            "/Configuration/CanIf/Config/Handles/Transmit",
        ),
        (
            "/CanIfCtrlCanCtrlRef",
            "/Can/Config/Controller<",
            "/Can/Config/Receive<",
            "REFERENCE_TARGET",
            "/Configuration/CanIf/Controller/Controller",
        ),
        (
            "/CanIfCtrlDrvNameRef",
            "/Can/General<",
            "/Can/Config<",
            "REFERENCE_TARGET",
            "/Configuration/CanIf/Controller",
        ),
        (
            "/CanIfCtrlDrvInitHohConfigRef",
            "/CanIf/Config/Handles<",
            "/CanIf/Config<",
            "REFERENCE_TARGET",
            "/Configuration/CanIf/Controller",
        ),
    ] {
        let mut sources = single_component_sources();
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| {
                node.has_tag_name("ECUC-REFERENCE-VALUE")
                    && node.children().any(|child| {
                        child.has_tag_name("DEFINITION-REF")
                            && child.text().is_some_and(|text| text.ends_with(definition))
                    })
            },
            |text| text.replacen(from, to, 1),
        );
        rejected_at(&sources, code, "ecuc.arxml", object);
    }
}

/// Containers and parameters of unselected CanIf features have no definition in
/// the selected catalog, so their source is refused before generation.
#[test]
fn canif_definitions_outside_the_selection_are_refused_at_their_source() {
    let owners = [
        ("CanIf", "", "/Configuration/CanIf"),
        ("Config", "/CanIfInitCfg", "/Configuration/CanIf/Config"),
        (
            "Receive",
            "/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg",
            "/Configuration/CanIf/Config/Handles/Receive",
        ),
        (
            "RxValue",
            "/CanIfInitCfg/CanIfRxPduCfg",
            "/Configuration/CanIf/Config/RxValue",
        ),
        (
            "TxValue",
            "/CanIfInitCfg/CanIfTxPduCfg",
            "/Configuration/CanIf/Config/TxValue",
        ),
        ("Public", "/CanIfPublicCfg", "/Configuration/CanIf/Public"),
        (
            "Dispatch",
            "/CanIfDispatchCfg",
            "/Configuration/CanIf/Dispatch",
        ),
    ];
    // (owner, definition, "" for a container or "KIND:value" for a parameter)
    for (owner, name, value) in [
        // Rejects: ECUC_CanIf_00273
        ("CanIf", "CanIfTrcvDrvCfg", ""),
        // Rejects: ECUC_CanIf_00849
        ("CanIf", "CanIfSecurityEventRefs", ""),
        // Rejects: ECUC_CanIf_00860
        ("RxValue", "CanIfRxPduXLParams", ""),
        // Rejects: ECUC_CanIf_00855
        ("TxValue", "CanIfTxPduXLParams", ""),
        // Rejects: ECUC_CanIf_00823
        ("TxValue", "CanIfTxPduCanIdMask", "INTEGER:2047"),
        // Rejects: ECUC_CanIf_00840
        ("TxValue", "CanIfTxPduTriggerTransmit", "BOOLEAN:false"),
        // Rejects: ECUC_CanIf_00773
        ("TxValue", "CanIfTxPduPnFilterPdu", "BOOLEAN:false"),
        // Rejects: ECUC_CanIf_00838
        ("Public", "CanIfSetBaudrateApi", "BOOLEAN:false"),
        // Rejects: ECUC_CanIf_00741
        ("Public", "CanIfPublicWakeupCheckValidByNM", "BOOLEAN:false"),
        // Rejects: ECUC_CanIf_00671
        ("Public", "CanIfPublicCddHeaderFile", "STRING:Cdd.h"),
        // Rejects: ECUC_CanIf_00828
        ("Config", "CanIfMaxBufferSize", "INTEGER:0"),
        // Rejects: ECUC_CanIf_00829
        ("Config", "CanIfMaxTxPduCfg", "INTEGER:2"),
        // Rejects: ECUC_CanIf_00830
        ("Config", "CanIfMaxRxPduCfg", "INTEGER:2"),
        // Rejects: ECUC_CanIf_00686
        (
            "Dispatch",
            "CanIfDispatchUserTrcvModeIndicationUL",
            "ENUMERATION:CDD",
        ),
        // Rejects: ECUC_CanIf_00790
        (
            "Dispatch",
            "CanIfDispatchUserClearTrcvWufFlagIndicationUL",
            "ENUMERATION:CDD",
        ),
        // Rejects: ECUC_CanIf_00792
        (
            "Dispatch",
            "CanIfDispatchUserCheckTrcvWakeFlagIndicationUL",
            "ENUMERATION:CDD",
        ),
        // Rejects: ECUC_CanIf_00549
        (
            "Dispatch",
            "CanIfDispatchUserValidateWakeupEventUL",
            "ENUMERATION:ECUM",
        ),
        // Rejects: ECUC_CanIf_00820
        (
            "Dispatch",
            "CanIfDispatchUserConfirmPnAvailabilityUL",
            "ENUMERATION:CAN_SM",
        ),
        // Rejects: ECUC_CanIf_00868
        (
            "Dispatch",
            "CanIfDispatchUserConfirmCtrlPnAvailabilityUL",
            "ENUMERATION:CAN_SM",
        ),
    ] {
        let (_, path, object) = owners.iter().find(|row| row.0 == owner).unwrap();
        let definition = format!("/AUTOSAR/EcucDefs/CanIf{path}/{name}");
        let mut sources = single_component_sources();
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| {
                matches!(
                    node.tag_name().name(),
                    "ECUC-CONTAINER-VALUE" | "ECUC-MODULE-CONFIGURATION-VALUES"
                ) && node.children().any(|child| {
                    child.has_tag_name("DEFINITION-REF")
                        && child
                            .text()
                            .is_some_and(|text| text == format!("/AUTOSAR/EcucDefs/CanIf{path}"))
                })
            },
            |text| match value.split_once(':') {
                Some((kind, value)) => {
                    let element = match kind {
                        "INTEGER" | "BOOLEAN" => "NUMERICAL",
                        _ => "TEXTUAL",
                    };
                    let parameter = format!(
                        "<ECUC-{element}-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-{kind}-PARAM-DEF\">{definition}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{element}-PARAM-VALUE>"
                    );
                    text.replacen(
                        "<PARAMETER-VALUES>",
                        &format!("<PARAMETER-VALUES>{parameter}"),
                        1,
                    )
                }
                None => {
                    let container = format!(
                        "<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{definition}</DEFINITION-REF></ECUC-CONTAINER-VALUE>"
                    );
                    if owner == "CanIf" {
                        text.replacen("<CONTAINERS>", &format!("<CONTAINERS>{container}"), 1)
                    } else {
                        // After the owner's references, before its closing tag.
                        let at = text.rfind("</REFERENCE-VALUES>").unwrap()
                            + "</REFERENCE-VALUES>".len();
                        format!(
                            "{}<SUB-CONTAINERS>{container}</SUB-CONTAINERS>{}",
                            &text[..at],
                            &text[at..]
                        )
                    }
                }
            },
        );
        let object = if value.is_empty() {
            format!("{object}/{name}")
        } else {
            (*object).to_owned()
        };
        rejected_with(
            &sources,
            ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
            "ecuc.arxml",
            &object,
        );
    }
}

/// Every Can driver parameter outside its selected value is refused at the Can
/// container that holds it.
/// Containers (Verifies: ECUC_Can_00489／00497／00343／00354／00387／00324)
#[test]
fn can_parameters_outside_the_selection_are_refused_at_their_source() {
    let general = "/Configuration/Can/General";
    let controller = "/Configuration/Can/Config/Controller";
    let receive = "/Configuration/Can/Config/Receive";
    let unsupported = "TARGET_PARAMETER_UNSUPPORTED";
    let feature = "CAN_FEATURE_UNSUPPORTED";
    for (owner, definition, value, code, object) in [
        // Unselected optional services (Verifies: ECUC_Can_00064／00106／00496／00498／00095).
        // Rejects: ECUC_Can_00064
        ("General", "CanDevErrorDetect", "true", feature, general),
        // Rejects: ECUC_Can_00106
        ("General", "CanVersionInfoApi", "true", feature, general),
        // Rejects: ECUC_Can_00496
        (
            "General",
            "CanEnableSecurityEventReporting",
            "true",
            unsupported,
            general,
        ),
        // Rejects: ECUC_Can_00498
        (
            "General",
            "CanGlobalTimeSupport",
            "true",
            unsupported,
            general,
        ),
        // Rejects: ECUC_Can_00095
        (
            "General",
            "CanMultiplexedTransmission",
            "true",
            unsupported,
            general,
        ),
        // One driver instance (Verifies: ECUC_Can_00320).
        // Rejects: ECUC_Can_00320
        ("General", "CanIndex", "1", unsupported, general),
        // An active polled controller without wakeup or partial networking
        // (Verifies: ECUC_Can_00315／00330／00529／00314／00317／00318／00319).
        // Rejects: ECUC_Can_00315
        (
            "Controller",
            "CanControllerActivation",
            "false",
            unsupported,
            controller,
        ),
        // Rejects: ECUC_Can_00330
        (
            "Controller",
            "CanWakeupSupport",
            "true",
            unsupported,
            controller,
        ),
        // Rejects: ECUC_Can_00529
        (
            "Controller",
            "CanHwPnSupport",
            "true",
            unsupported,
            controller,
        ),
        // Rejects: ECUC_Can_00314
        (
            "Controller",
            "CanBusoffProcessing",
            "INTERRUPT",
            "CAN_PROCESSING",
            controller,
        ),
        // Rejects: ECUC_Can_00317
        (
            "Controller",
            "CanRxProcessing",
            "INTERRUPT",
            "CAN_PROCESSING",
            controller,
        ),
        // Rejects: ECUC_Can_00318
        (
            "Controller",
            "CanTxProcessing",
            "MIXED",
            "CAN_PROCESSING",
            controller,
        ),
        // Rejects: ECUC_Can_00319
        (
            "Controller",
            "CanWakeupProcessing",
            "INTERRUPT",
            "CAN_PROCESSING",
            controller,
        ),
        // One BasicCAN object per direction
        // (Verifies: ECUC_Can_00323／00065／00467).
        // Rejects: ECUC_Can_00323
        ("Receive", "CanHandleType", "FULL", unsupported, receive),
        // Rejects: ECUC_Can_00467
        ("Receive", "CanHwObjectCount", "2", unsupported, receive),
    ] {
        let mut sources = single_component_sources();
        parameter(&mut sources, owner, definition, value);
        rejected_at(&sources, code, "ecuc.arxml", object);
    }
}

/// Containers, parameters and references of unselected Can driver features are
/// refused at their source: undefined ones before generation, defined ones by the
/// target.
#[test]
fn can_definitions_outside_the_selection_are_refused_at_their_source() {
    let owners = [
        ("Config", "/CanConfigSet", "/Configuration/Can/Config"),
        (
            "Controller",
            "/CanConfigSet/CanController",
            "/Configuration/Can/Config/Controller",
        ),
        (
            "Baudrate",
            "/CanConfigSet/CanController/CanControllerBaudrateConfig",
            "/Configuration/Can/Config/Controller/Baudrate",
        ),
        (
            "Receive",
            "/CanConfigSet/CanHardwareObject",
            "/Configuration/Can/Config/Receive",
        ),
        (
            "Transmit",
            "/CanConfigSet/CanHardwareObject",
            "/Configuration/Can/Config/Transmit",
        ),
        ("General", "/CanGeneral", "/Configuration/Can/General"),
    ];
    let unknown = ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN");
    let unsupported = (
        "TARGET_PARAMETER_UNSUPPORTED",
        "TARGET_PARAMETER_UNSUPPORTED",
    );
    // Unselected features (Verifies: ECUC_Can_00482／00434／00357／00491／00431／00524／
    // 00492／00359／00530／00001／00499／00512／00490／00468／00002／00526／
    // 00495／00486); partition mappings are refused (Verifies: SWS_Can_00507).
    // (owner, definition, "" for a container or "KIND:value", codes)
    for (owner, name, value, codes) in [
        // Rejects: ECUC_Can_00482
        ("General", "CanSetBaudrateApi", "BOOLEAN:false", unknown),
        // Rejects: ECUC_Can_00434
        (
            "General",
            "CanLPduReceiveCalloutFunction",
            "FUNCTION-NAME:Can_Callout",
            unknown,
        ),
        // Rejects: ECUC_Can_00357
        (
            "General",
            "CanMainFunctionWakeupPeriod",
            "FLOAT:0.001",
            unknown,
        ),
        // Rejects: ECUC_Can_00491
        ("General", "CanEcucPartitionRef", "REFERENCE:", unknown),
        // Rejects: ECUC_Can_00431
        ("General", "CanOsCounterRef", "REFERENCE:", unknown),
        // Rejects: ECUC_Can_00524
        ("General", "CanXLGeneral", "", unknown),
        // Rejects: ECUC_Can_00492
        (
            "Controller",
            "CanControllerEcucPartitionRef",
            "REFERENCE:",
            unknown,
        ),
        // Rejects: ECUC_Can_00359
        ("Controller", "CanWakeupSourceRef", "REFERENCE:", unknown),
        // Rejects: ECUC_Can_00530
        ("Controller", "CanPartialNetwork", "", unknown),
        // Rejects: ECUC_Can_00001
        ("Controller", "CanTTController", "", unknown),
        // Rejects: ECUC_Can_00499
        ("Controller", "CanXLController", "", unknown),
        // Rejects: ECUC_Can_00512
        ("Baudrate", "CanXLBaudrateConfig", "", unknown),
        // Rejects: ECUC_Can_00490
        (
            "Receive",
            "CanHardwareObjectUsesPolling",
            "BOOLEAN:true",
            unknown,
        ),
        // Rejects: ECUC_Can_00468
        ("Receive", "CanHwFilter", "", unknown),
        // Rejects: ECUC_Can_00002
        ("Transmit", "CanTTHardwareObjectTrigger", "", unknown),
        // Rejects: ECUC_Can_00526
        ("Config", "CanXLHardwareObject", "", unknown),
        // Rejects: ECUC_Can_00495
        (
            "Transmit",
            "CanObjectPayloadLength",
            "ENUMERATION:CAN_OBJECT_PL_8",
            unsupported,
        ),
        // Rejects: ECUC_Can_00486
        (
            "Transmit",
            "CanTriggerTransmitEnable",
            "BOOLEAN:true",
            ("CAN_FEATURE_UNSUPPORTED", "CAN_FEATURE_UNSUPPORTED"),
        ),
    ] {
        let (_, path, object) = owners.iter().find(|row| row.0 == owner).unwrap();
        let path = format!("/AUTOSAR/EcucDefs/Can{path}");
        let definition = format!("{path}/{name}");
        let mut sources = single_component_sources();
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| {
                named(node, "ECUC-CONTAINER-VALUE", owner)
                    && node.children().any(|child| {
                        child.has_tag_name("DEFINITION-REF") && child.text() == Some(path.as_str())
                    })
            },
            // The owner's own parameters and references precede its sub-containers.
            |text| {
                match value.split_once(':') {
                Some(("REFERENCE", _)) => text.replacen(
                    "<REFERENCE-VALUES>",
                    &format!(
                        "<REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">{definition}</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">{object}</VALUE-REF></ECUC-REFERENCE-VALUE>"
                    ),
                    1,
                ),
                Some((kind, value)) => {
                    let element = match kind {
                        "INTEGER" | "FLOAT" | "BOOLEAN" => "NUMERICAL",
                        _ => "TEXTUAL",
                    };
                    let dest = match kind {
                        "FUNCTION-NAME" => "ECUC-FUNCTION-NAME-DEF".to_owned(),
                        _ => format!("ECUC-{kind}-PARAM-DEF"),
                    };
                    text.replacen(
                        "<PARAMETER-VALUES>",
                        &format!(
                            "<PARAMETER-VALUES><ECUC-{element}-PARAM-VALUE><DEFINITION-REF DEST=\"{dest}\">{definition}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{element}-PARAM-VALUE>"
                        ),
                        1,
                    )
                }
                None => {
                    let close = "</ECUC-CONTAINER-VALUE>";
                    let body = text.trim_end().strip_suffix(close).unwrap();
                    let container = format!(
                        "<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{definition}</DEFINITION-REF></ECUC-CONTAINER-VALUE>"
                    );
                    match body.trim_end().strip_suffix("</SUB-CONTAINERS>") {
                        Some(inner) => format!("{inner}{container}</SUB-CONTAINERS>{close}"),
                        None => format!("{body}<SUB-CONTAINERS>{container}</SUB-CONTAINERS>{close}"),
                    }
                }
            }
            },
        );
        let object = if value.is_empty() {
            format!("{object}/{name}")
        } else {
            (*object).to_owned()
        };
        rejected_with(&sources, codes, "ecuc.arxml", &object);
    }
}

/// The driver has one read/write polling period; a second one is refused, so
/// Can_MainFunction_Read and Can_MainFunction_Write keep their names.
#[test]
fn second_can_read_write_period_is_refused() {
    let mut sources = single_component_sources();
    // Verifies: ECUC_Can_00437
    // Rejects: ECUC_Can_00437
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "Polling"),
        |text| {
            let copy = text.replacen(
                "<SHORT-NAME>Polling</SHORT-NAME>",
                "<SHORT-NAME>PollingSecond</SHORT-NAME>",
                1,
            );
            format!("{text}{copy}")
        },
    );
    rejected_at(
        &sources,
        "COMMUNICATION_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Can/General/Polling",
    );
}

/// Configuration is generated before compilation, so a module declaring the
/// link-time or post-build variant is refused (link-time CanIf: SWS_CANIF_00378).
#[test]
fn link_time_and_post_build_variants_are_refused_at_the_module() {
    // Rejects: ECUC_CanIf_00244, ECUC_PduR_00293, ECUC_Com_00540, ECUC_Can_00489
    // Rejects: ECUC_CanTp_00306 => SWS_CanTp_00169
    // Rejects: ECUC_Dcm_01082
    for (module, variant) in [
        ("Can", "VARIANT-POST-BUILD"),
        ("CanIf", "VARIANT-LINK-TIME"),
        ("CanIf", "VARIANT-POST-BUILD"),
        ("PduR", "VARIANT-POST-BUILD"),
        ("Com", "VARIANT-LINK-TIME"),
        ("Com", "VARIANT-POST-BUILD"),
        ("CanTp", "VARIANT-POST-BUILD"),
        ("Dcm", "VARIANT-LINK-TIME"),
        ("Dcm", "VARIANT-POST-BUILD"),
    ] {
        let mut sources = single_component_sources();
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", module),
            |text| text.replacen("VARIANT-PRE-COMPILE", variant, 1),
        );
        rejected_at(
            &sources,
            "TARGET_PARAMETER_UNSUPPORTED",
            "ecuc.arxml",
            &format!("/Configuration/{module}"),
        );
    }
}

/// LSduR routes are derived from the PduR, CanIf and CanTp configuration; an LSduR
/// module is refused where it is declared.
#[test]
fn lsdur_module_configuration_is_refused_at_the_module() {
    // The supported route plan is derived; these options require a standalone LSduR module.
    // Rejects: ECUC_LSduR_00001 => ECUC_LSduR_00001–00003, 00005–00024,
    // CP_SWS_LSduR_00004, 00009, 00010, 00013, 00014, 00024, 00025, 00032–00034,
    // 00037–00056, 91001, 91002, 91012, 91020
    for value in ["false", "true"] {
        let mut sources = single_component_sources();
        let module =
            include_str!("../../fixtures/lsdur-module.xml").replace("@VERSION_INFO_API@", value);
        change(
            &mut sources,
            "ecuc.arxml",
            "<ECUC-MODULE-CONFIGURATION-VALUES>",
            &format!("{module}<ECUC-MODULE-CONFIGURATION-VALUES>"),
        );
        rejected_at(
            &sources,
            "MODULE_UNSUPPORTED",
            "ecuc.arxml",
            "/Configuration/LSduR",
        );
    }
}

/// PduR features outside one-to-one IF and TP routing between the selected modules
/// are refused where they are configured.
#[test]
fn pdur_features_outside_the_selection_are_refused_at_their_source() {
    // Unselected switches (Verifies: ECUC_PduR_00302／00316／00317).
    for definition in [
        // Rejects: ECUC_PduR_00302
        "PduRDevErrorDetect",
        // Rejects: ECUC_PduR_00316
        "PduRVersionInfoApi",
        // Rejects: ECUC_PduR_00317
        "PduRZeroCostOperation",
    ] {
        let mut sources = single_component_sources();
        parameter(&mut sources, "General", definition, "true");
        rejected_at(
            &sources,
            "TARGET_PARAMETER_UNSUPPORTED",
            "ecuc.arxml",
            "/Configuration/PduR/General",
        );
    }
    // (owner, definition below the owner's, "" for a container or "KIND:value")
    for (owner, name, value) in [
        // Rejects: ECUC_PduR_00365
        ("PduR", "PduRDemEventParameterRefs", ""),
        // Rejects: ECUC_PduR_00308
        ("Routes", "PduRRoutingPathGroup", ""),
        // Rejects: ECUC_PduR_00336
        ("Routes", "PduRBuffer", ""),
        // Rejects: ECUC_PduR_00350
        ("Routes", "PduRMaxRoutingPathCnt", "INTEGER:4"),
        // Rejects: ECUC_PduR_00348
        ("Routes", "PduRMaxRoutingPathGroupCnt", "INTEGER:1"),
        // Rejects: ECUC_PduR_00355
        ("TxValueSource", "PduRSourcePduBlockSize", "INTEGER:8"),
        // Rejects: ECUC_PduR_00289
        (
            "TxValueDestination",
            "PduRDestPduDataProvision",
            "ENUMERATION:PDUR_TRIGGERTRANSMIT",
        ),
        // Rejects: ECUC_PduR_00299
        ("TxValue", "PduRDefaultValue", ""),
        // Rejects: ECUC_PduR_00356
        ("TxValue", "PduRQueueDepth", "INTEGER:1"),
        // Rejects: ECUC_PduR_00367
        ("TxValue", "PduRQueueingStrategy", "ENUMERATION:FIFO"),
        // Rejects: ECUC_PduR_00320
        ("TxValue", "PduRTpThreshold", "INTEGER:8"),
    ] {
        let (path, object) = match owner {
            "PduR" => ("", "/Configuration/PduR".to_owned()),
            "Routes" => ("/PduRRoutingPaths", "/Configuration/PduR/Routes".to_owned()),
            "TxValueSource" => (
                "/PduRRoutingPaths/PduRSrcPdu",
                format!("/Configuration/PduR/Routes/{owner}"),
            ),
            "TxValueDestination" => (
                "/PduRRoutingPaths/PduRDestPdu",
                format!("/Configuration/PduR/Routes/{owner}"),
            ),
            _ => (
                "/PduRRoutingPaths/PduRRoutingPath",
                format!("/Configuration/PduR/Routes/{owner}"),
            ),
        };
        let definition = format!("/AUTOSAR/EcucDefs/PduR{path}/{name}");
        let mut sources = single_component_sources();
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            // Short names such as TxValue recur in Com and CanIf; match the definition too.
            |node| {
                named(node, node.tag_name().name(), owner)
                    && node.children().any(|child| {
                        child.has_tag_name("DEFINITION-REF")
                            && child.text() == Some(&*format!("/AUTOSAR/EcucDefs/PduR{path}"))
                    })
            },
            |text| match value.split_once(':') {
                Some((kind, value)) => {
                    let element = if kind == "INTEGER" {
                        "NUMERICAL"
                    } else {
                        "TEXTUAL"
                    };
                    let parameter = format!(
                        "<ECUC-{element}-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-{kind}-PARAM-DEF\">{definition}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{element}-PARAM-VALUE>"
                    );
                    if text.contains("<PARAMETER-VALUES>") {
                        text.replacen(
                            "<PARAMETER-VALUES>",
                            &format!("<PARAMETER-VALUES>{parameter}"),
                            1,
                        )
                    } else {
                        text.replacen(
                            "<REFERENCE-VALUES>",
                            &format!(
                                "<PARAMETER-VALUES>{parameter}</PARAMETER-VALUES><REFERENCE-VALUES>"
                            ),
                            1,
                        )
                    }
                }
                None => {
                    let container = format!(
                        "<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{definition}</DEFINITION-REF></ECUC-CONTAINER-VALUE>"
                    );
                    match owner {
                        "PduR" => {
                            text.replacen("<CONTAINERS>", &format!("<CONTAINERS>{container}"), 1)
                        }
                        "Routes" => text.replacen(
                            "<SUB-CONTAINERS>",
                            &format!("<SUB-CONTAINERS>{container}"),
                            1,
                        ),
                        // After the routing path's references, before its closing tag.
                        _ => {
                            let at = text.rfind("</REFERENCE-VALUES>").unwrap()
                                + "</REFERENCE-VALUES>".len();
                            format!(
                                "{}<SUB-CONTAINERS>{container}</SUB-CONTAINERS>{}",
                                &text[..at],
                                &text[at..]
                            )
                        }
                    }
                }
            },
        );
        let object = if value.is_empty() {
            format!("{object}/{name}")
        } else {
            object
        };
        if name == "PduRDestPduDataProvision" {
            rejected_at(
                &sources,
                "TARGET_PARAMETER_UNSUPPORTED",
                "ecuc.arxml",
                &object,
            );
        } else {
            rejected_with(
                &sources,
                ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
                "ecuc.arxml",
                &object,
            );
        }
    }
}

#[test]
fn canif_buffers_only_selected_transmit_pdus_and_preserves_shared_slice() {
    let mut sources = single_component_sources();
    parameter(&mut sources, "Public", "CanIfPublicTxBuffering", "true");
    parameter(&mut sources, "TransmitBuffer", "CanIfBufferSize", "3");
    crate::support::production_can::add_unselected_buffered_tx(&mut sources, 2);

    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let delivered = prepared_pipeline_files(&plan);
    let (_, bytes) = delivered
        .iter()
        .find(|(path, _)| path == "generated/src/CanIf_PBcfg.c")
        .unwrap();
    let can_if = std::str::from_utf8(bytes).unwrap();
    let buffers = can_if
        .split_once("CanIf_TxBufferRouteType canif_buffers[]")
        .unwrap()
        .1
        .split_once("};")
        .unwrap()
        .0;
    let buffers = super::collapse_c_ws(buffers);
    assert!(buffers.contains("CanIfConf_CanIfTxPduCfg_TxValue, 0u, 3u"));
    assert!(buffers.contains("CanIfConf_CanIfTxPduCfg_DiagResponse, 0u, 3u"));
    assert!(!buffers.contains("UnusedTx"), "{buffers}");
    let tokens: Vec<_> = can_if.split_whitespace().collect();
    for array in ["can_tx,", "canif_buffers,"] {
        assert!(
            tokens.windows(2).any(|pair| pair == [array, "2u,"]),
            "{can_if}"
        );
    }
}

#[test]
fn production_can_rejects_incompatible_cdd_services_and_metadata() {
    let scratch = Scratch::new();
    let (sources, catalog) = crate::support::production_can::inputs(&scratch.0);
    for (owner, field, value, code, object) in [
        // IF-only CDD does not support cancellation or release.
        // Rejects: ECUC_PduR_00340, 00297, 00368
        (
            "RawCan",
            "PduRCancelReceive",
            "true",
            "CDD_MODULE",
            "/Configuration/PduR/RawCan",
        ),
        (
            "RawCan",
            "PduRCancelTransmit",
            "true",
            "CDD_MODULE",
            "/Configuration/PduR/RawCan",
        ),
        (
            "RawCan",
            "PduRReleaseRxBuffer",
            "true",
            "CDD_MODULE",
            "/Configuration/PduR/RawCan",
        ),
        (
            "General",
            "PduRMetaDataSupport",
            "false",
            "CDD_METADATA",
            "/Configuration/EcuC/Config/Pdus/CanIdMetaData",
        ),
        (
            "RawRange",
            "CanIfHrhRangeRxPduUpperCanId",
            "1791",
            "CANIF_RX_FILTER",
            "/Configuration/CanIf/Config/Handles/Receive/RawRange",
        ),
    ] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, owner, field, value);
        let issues = autosar_config_core::integration::build_plan_native(&invalid, &catalog)
            .err()
            .expect("expected validation failure");
        assert!(
            issues
                .iter()
                .any(|issue| issue.code == code && issue.object.as_deref() == Some(object)),
            "{field}: {issues:?}"
        );
    }
}

/// Unsupported COM parameters and mismatches with the selected source type
/// are refused at the Com container that holds them.
#[test]
fn com_parameters_outside_the_selection_are_refused_at_their_source() {
    let general = "/Configuration/Com/General";
    let rx = "/Configuration/Com/Config/RxValue";
    let tx = "/Configuration/Com/Config/TxValue";
    let rx_pdu = "/Configuration/Com/Config/RxValuePdu";
    let tx_pdu = "/Configuration/Com/Config/TxValuePdu";
    let mode = "/Configuration/Com/Config/TxValuePdu/Transmit/ModeTrue/Periodic";
    let callbacks = "/Configuration/Rte/ComUser/Callbacks";
    for (owner, definition, value, code, object) in [
        // Rejects: ECUC_Com_10042
        (
            "General",
            "ComEnableSecurityEventReporting",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            general,
        ),
        // Rejects: ECUC_Com_10002
        (
            "General",
            "ComEnableSignalGroupArrayApi",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            general,
        ),
        // Rejects: ECUC_Com_00438
        (
            "General",
            "ComVersionInfoApi",
            "true",
            "TARGET_PARAMETER_UNSUPPORTED",
            general,
        ),
        // Rejects: ECUC_Com_00127
        ("RxValue", "ComSignalType", "UINT8_DYN", "TYPE_CONFLICT", rx),
        ("RxValue", "ComSignalType", "UINT8_N", "TYPE_CONFLICT", rx),
        ("RxValue", "ComSignalType", "SINT32", "TYPE_CONFLICT", rx),
        ("RxValue", "ComSignalType", "FLOAT32", "TYPE_CONFLICT", rx),
        // Rejects: ECUC_Com_00157
        (
            "RxValue",
            "ComSignalEndianness",
            "BIG_ENDIAN",
            "TYPE_CONFLICT",
            rx,
        ),
        (
            "RxValue",
            "ComSignalEndianness",
            "OPAQUE",
            "TYPE_CONFLICT",
            rx,
        ),
        // Rejects: ECUC_Com_00158
        ("RxValue", "ComBitSize", "0", "TYPE_CONFLICT", rx),
        // Rejects: ECUC_Com_00560
        (
            "TxValue",
            "ComTransferProperty",
            "TRIGGERED",
            "PERIOD_ALARM_CONFLICT",
            mode,
        ),
        (
            "TxValue",
            "ComTransferProperty",
            "TRIGGERED_ON_CHANGE",
            "TYPE_CONFLICT",
            tx,
        ),
        // Rejects: ECUC_Com_00412
        (
            "RxValue",
            "ComRxDataTimeoutAction",
            "REPLACE",
            "TIMEOUT_CONFLICT",
            rx,
        ),
        (
            "RxValue",
            "ComRxDataTimeoutAction",
            "SUBSTITUTE",
            "TIMEOUT_CONFLICT",
            rx,
        ),
        // Rejects: ECUC_Com_00263
        ("RxValue", "ComTimeout", "0.031", "TIMEOUT_CONFLICT", rx),
        // Rejects: ECUC_Com_00119
        (
            "TxValuePdu",
            "ComIPduSignalProcessing",
            "DEFERRED",
            "COM_FEATURE_UNSUPPORTED",
            tx_pdu,
        ),
        // Rejects: ECUC_Com_00761
        (
            "RxValuePdu",
            "ComIPduType",
            "TP",
            "TARGET_PARAMETER_UNSUPPORTED",
            rx_pdu,
        ),
        // Rejects: ECUC_Com_00137
        (
            "Periodic",
            "ComTxModeMode",
            "DIRECT",
            "PERIOD_ALARM_CONFLICT",
            mode,
        ),
        (
            "Periodic",
            "ComTxModeMode",
            "NONE",
            "PERIOD_ALARM_CONFLICT",
            mode,
        ),
        // Rejects: ECUC_Com_10034
        (
            "Reception",
            "ComUserCallbackType",
            "COM_TX_ACK",
            "COM_CALLBACK",
            callbacks,
        ),
        (
            "Reception",
            "ComUserCallbackType",
            "COM_TX_ERR",
            "COM_CALLBACK",
            callbacks,
        ),
        (
            "Reception",
            "ComUserCallbackType",
            "COM_TX_TOUT",
            "COM_CALLBACK",
            callbacks,
        ),
        (
            "Reception",
            "ComUserCallbackType",
            "COM_INV",
            "COM_CALLBACK",
            callbacks,
        ),
    ] {
        let mut sources = single_component_sources();
        parameter(&mut sources, owner, definition, value);
        rejected_at(&sources, code, "ecuc.arxml", object);
    }
}

/// Containers and parameters of unselected Com features have no definition in the
/// selected catalog, or are refused where the selected profile cannot honour them.
/// Adds `name` below the ECUC container `owner` whose definition is `path`: a parameter
/// for a "KIND:value" `value`, otherwise a sub-container holding `content`.
pub(super) fn add_to_container(
    sources: &mut [InputSource],
    owner: &str,
    path: &str,
    name: &str,
    value: &str,
    content: &str,
) {
    let definition = format!("{path}/{name}");
    xml_edit(
        sources,
        "ecuc.arxml",
        // Short names such as RxValue recur in CanIf and PduR; match the definition too.
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", owner)
                && node
                    .children()
                    .any(|child| child.has_tag_name("DEFINITION-REF") && child.text() == Some(path))
        },
        |text| {
            let close = "</ECUC-CONTAINER-VALUE>";
            let body = text.trim_end().strip_suffix(close).unwrap();
            match value.split_once(':') {
                Some(("REFERENCE", target)) => {
                    let reference = format!(
                        "<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">{definition}</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">{target}</VALUE-REF></ECUC-REFERENCE-VALUE>"
                    );
                    if text.contains("<REFERENCE-VALUES>") {
                        text.replacen(
                            "<REFERENCE-VALUES>",
                            &format!("<REFERENCE-VALUES>{reference}"),
                            1,
                        )
                    } else {
                        let at = text
                            .find("<SUB-CONTAINERS>")
                            .unwrap_or_else(|| text.rfind(close).unwrap());
                        format!(
                            "{}<REFERENCE-VALUES>{reference}</REFERENCE-VALUES>{}",
                            &text[..at],
                            &text[at..]
                        )
                    }
                }
                Some((kind, value)) => {
                    let element = match kind {
                        "INTEGER" | "FLOAT" | "BOOLEAN" => "NUMERICAL",
                        _ => "TEXTUAL",
                    };
                    let dest = match kind {
                        "FUNCTION-NAME" => "ECUC-FUNCTION-NAME-DEF".to_owned(),
                        _ => format!("ECUC-{kind}-PARAM-DEF"),
                    };
                    let parameter = format!(
                        "<ECUC-{element}-PARAM-VALUE><DEFINITION-REF DEST=\"{dest}\">{definition}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{element}-PARAM-VALUE>"
                    );
                    // The owner's own parameters precede its sub-containers.
                    let at = text.find("</DEFINITION-REF>").unwrap() + "</DEFINITION-REF>".len();
                    if text[at..].trim_start().starts_with("<PARAMETER-VALUES>") {
                        text.replacen(
                            "<PARAMETER-VALUES>",
                            &format!("<PARAMETER-VALUES>{parameter}"),
                            1,
                        )
                    } else {
                        format!(
                            "{}<PARAMETER-VALUES>{parameter}</PARAMETER-VALUES>{}",
                            &text[..at],
                            &text[at..]
                        )
                    }
                }
                None => {
                    let container = format!(
                        "<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{definition}</DEFINITION-REF>{content}</ECUC-CONTAINER-VALUE>"
                    );
                    // The owner's own sub-containers close last.
                    match body.trim_end().strip_suffix("</SUB-CONTAINERS>") {
                        Some(inner) => format!("{inner}{container}</SUB-CONTAINERS>{close}"),
                        None => {
                            format!("{body}<SUB-CONTAINERS>{container}</SUB-CONTAINERS>{close}")
                        }
                    }
                }
            }
        },
    );
}

#[test]
fn com_features_outside_the_selection_are_refused_at_their_source() {
    let com = "/AUTOSAR/EcucDefs/Com";
    let owners = [
        (
            "General",
            format!("{com}/ComGeneral"),
            "/Configuration/Com/General",
        ),
        (
            "Config",
            format!("{com}/ComConfig"),
            "/Configuration/Com/Config",
        ),
        (
            "Tx",
            format!("{com}/ComConfig/ComMainFunctionTx"),
            "/Configuration/Com/Config/Tx",
        ),
        (
            "RxValuePdu",
            format!("{com}/ComConfig/ComIPdu"),
            "/Configuration/Com/Config/RxValuePdu",
        ),
        (
            "Transmit",
            format!("{com}/ComConfig/ComIPdu/ComTxIPdu"),
            "/Configuration/Com/Config/TxValuePdu/Transmit",
        ),
        (
            "Periodic",
            format!("{com}/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode"),
            "/Configuration/Com/Config/TxValuePdu/Transmit/ModeTrue/Periodic",
        ),
        (
            "RxValue",
            format!("{com}/ComConfig/ComSignal"),
            "/Configuration/Com/Config/RxValue",
        ),
        (
            "TxValue",
            format!("{com}/ComConfig/ComSignal"),
            "/Configuration/Com/Config/TxValue",
        ),
        (
            "Callbacks",
            "/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf".to_owned(),
            "/Configuration/Rte/ComUser/Callbacks",
        ),
    ];
    let unknown = ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN");
    // (owner, definition below the owner's, "" for a container or "KIND:value", codes)
    for (owner, name, value, codes) in [
        // Rejects: ECUC_Com_10000
        (
            "General",
            "ComCancellationSupport",
            "BOOLEAN:false",
            unknown,
        ),
        // Rejects: ECUC_Com_00141
        (
            "General",
            "ComConfigurationUseDet",
            "BOOLEAN:false",
            unknown,
        ),
        // Rejects: ECUC_Com_00788
        (
            "General",
            "ComEnableMDTForCyclicTransmission",
            "BOOLEAN:false",
            unknown,
        ),
        // Rejects: ECUC_Com_10004
        ("General", "ComMetaDataSupport", "BOOLEAN:false", unknown),
        // Rejects: ECUC_Com_10001
        ("General", "ComUserCbkHeaderFile", "STRING:User.h", unknown),
        // Rejects: ECUC_Com_10041
        ("General", "ComSecurityEventRefs", "", unknown),
        // Rejects: ECUC_Com_00783
        ("Config", "ComDataMemSize", "INTEGER:64", unknown),
        // Rejects: ECUC_Com_00782
        ("Config", "ComMaxIPduCnt", "INTEGER:2", unknown),
        // Rejects: ECUC_Com_10013
        ("Config", "ComMainFunctionRouteSignals", "", unknown),
        // Rejects: ECUC_Com_00544
        (
            "Config",
            "ComGwMapping",
            "",
            ("COM_GW_UNSUPPORTED", "COM_GW_UNSUPPORTED"),
        ),
        // Rejects: ECUC_Com_10031
        ("Config", "ComUserModule", "", unknown),
        // Rejects: ECUC_Com_10020
        (
            "Tx",
            "ComPreparationNotification",
            "FUNCTION-NAME:Prepare",
            unknown,
        ),
        // Rejects: ECUC_Com_00709
        (
            "RxValuePdu",
            "ComIPduCancellationSupport",
            "BOOLEAN:false",
            unknown,
        ),
        // Rejects: ECUC_Com_00765
        (
            "RxValuePdu",
            "ComIPduTriggerTransmitCallout",
            "FUNCTION-NAME:Callout",
            unknown,
        ),
        // Rejects: ECUC_Com_00387
        (
            "RxValuePdu",
            "ComIPduCallout",
            "FUNCTION-NAME:E2E_Invalid",
            ("COM_FEATURE_UNSUPPORTED", "COM_FEATURE_UNSUPPORTED"),
        ),
        // Rejects: ECUC_Com_00576
        (
            "Transmit",
            "ComTxIPduClearUpdateBit",
            "ENUMERATION:TRANSMIT",
            unknown,
        ),
        // Rejects: ECUC_Com_10022
        ("Transmit", "ComMetaDataDefaultItem", "", unknown),
        // Rejects: ECUC_Com_00454
        (
            "Transmit",
            "ComTxModeFalse",
            "",
            ("PERIOD_ALARM_CONFLICT", "PERIOD_ALARM_CONFLICT"),
        ),
        // Rejects: ECUC_Com_00281
        (
            "Periodic",
            "ComTxModeNumberOfRepetitions",
            "INTEGER:1",
            ("COM_FEATURE_UNSUPPORTED", "COM_FEATURE_UNSUPPORTED"),
        ),
        // Rejects: ECUC_Com_00282
        (
            "Periodic",
            "ComTxModeRepetitionPeriod",
            "FLOAT:0.01",
            ("COM_FEATURE_UNSUPPORTED", "COM_FEATURE_UNSUPPORTED"),
        ),
        // Rejects: ECUC_Com_00180
        ("Periodic", "ComTxModeTimeOffset", "FLOAT:0.01", unknown),
        // Rejects: ECUC_Com_00339
        ("RxValue", "ComFilter", "", unknown),
        // Rejects: ECUC_Com_00314
        (
            "RxValue",
            "ComDataInvalidAction",
            "ENUMERATION:NOTIFY",
            unknown,
        ),
        // Rejects: ECUC_Com_00811
        ("RxValue", "ComInitialValueOnly", "BOOLEAN:false", unknown),
        // Rejects: ECUC_Com_00391
        ("RxValue", "ComSignalDataInvalidValue", "STRING:0", unknown),
        // Rejects: ECUC_Com_10006
        (
            "RxValue",
            "ComTimeoutSubstitutionValue",
            "STRING:0",
            unknown,
        ),
        // Rejects: ECUC_Com_00257
        ("RxValue", "ComUpdateBitPosition", "INTEGER:32", unknown),
        // Rejects: ECUC_Com_00263, ECUC_Com_00183
        (
            "TxValue",
            "ComTimeout",
            "FLOAT:0.05",
            ("TIMEOUT_CONFLICT", "TIMEOUT_CONFLICT"),
        ),
        (
            "TxValue",
            "ComFirstTimeout",
            "FLOAT:0.05",
            ("TIMEOUT_CONFLICT", "TIMEOUT_CONFLICT"),
        ),
        // Rejects: ECUC_Com_00165
        (
            "RxValue",
            "ComHandleId",
            "INTEGER:0",
            (
                "TARGET_PARAMETER_UNSUPPORTED",
                "TARGET_PARAMETER_UNSUPPORTED",
            ),
        ),
        // Rejects: ECUC_Com_00175
        (
            "RxValuePdu",
            "ComIPduHandleId",
            "INTEGER:0",
            (
                "TARGET_PARAMETER_UNSUPPORTED",
                "TARGET_PARAMETER_UNSUPPORTED",
            ),
        ),
        (
            "Callbacks",
            "ComUserSignalGroup",
            "",
            ("COM_CALLBACK", "COM_CALLBACK"),
        ),
    ] {
        let (_, path, object) = owners.iter().find(|row| row.0 == owner).unwrap();
        // ComTxModeFalse and ComGwMapping are complete with required sub-containers so
        // definition validation succeeds and target-generation explicitly refuses them.
        let content = if name == "ComTxModeFalse" {
            format!(
                "<SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>None</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{path}/{name}/ComTxMode</DEFINITION-REF><PARAMETER-VALUES><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-ENUMERATION-PARAM-DEF\">{path}/{name}/ComTxMode/ComTxModeMode</DEFINITION-REF><VALUE>NONE</VALUE></ECUC-TEXTUAL-PARAM-VALUE></PARAMETER-VALUES></ECUC-CONTAINER-VALUE></SUB-CONTAINERS>"
            )
        } else if name == "ComGwMapping" {
            format!(
                "<SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Source</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-CHOICE-CONTAINER-DEF\">{path}/{name}/ComGwSource</DEFINITION-REF><SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Signal</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{path}/{name}/ComGwSource/ComGwSignal</DEFINITION-REF><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-CHOICE-REFERENCE-DEF\">{path}/{name}/ComGwSource/ComGwSignal/ComGwSignalRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Configuration/Com/Config/RxValue</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE></SUB-CONTAINERS></ECUC-CONTAINER-VALUE><ECUC-CONTAINER-VALUE><SHORT-NAME>Destination</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-CHOICE-CONTAINER-DEF\">{path}/{name}/ComGwDestination</DEFINITION-REF><SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Signal</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{path}/{name}/ComGwDestination/ComGwSignal</DEFINITION-REF><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-CHOICE-REFERENCE-DEF\">{path}/{name}/ComGwDestination/ComGwSignal/ComGwSignalRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Configuration/Com/Config/TxValue</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE></SUB-CONTAINERS></ECUC-CONTAINER-VALUE></SUB-CONTAINERS>"
            )
        } else {
            String::new()
        };
        let mut sources = single_component_sources();
        add_to_container(&mut sources, owner, path, name, value, &content);
        let object = if name == "ComTxModeFalse" {
            // A second transmission mode is refused at the I-PDU that selects between them.
            "/Configuration/Com/Config/TxValuePdu".to_owned()
        } else if value.is_empty() {
            format!("{object}/{name}")
        } else {
            (*object).to_owned()
        };
        rejected_with(&sources, codes, "ecuc.arxml", &object);
    }
}

// Verifies: ECUC_Com_00780
#[test]
fn com_retry_selects_scheduling_only_when_enabled() {
    for (setting, expected) in [
        (None, "STD_OFF"),
        (Some("BOOLEAN:false"), "STD_OFF"),
        (Some("BOOLEAN:true"), "STD_ON"),
    ] {
        let mut sources = single_component_sources();
        if let Some(value) = setting {
            add_to_container(
                &mut sources,
                "General",
                "/AUTOSAR/EcucDefs/Com/ComGeneral",
                "ComRetryFailedTransmitRequests",
                value,
                "",
            );
        }
        let plan = build(&sources).unwrap();
        let files = prepared_pipeline_files(&plan);
        let header = &files
            .iter()
            .find(|(path, _)| path == "generated/include/Com_Cfg.h")
            .unwrap()
            .1;
        let words = std::str::from_utf8(header)
            .unwrap()
            .split_whitespace()
            .collect::<Vec<_>>();
        for name in ["COM_RETRY_FAILED_TRANSMIT_REQUESTS", "COM_EXTENDED"] {
            assert!(
                words.windows(3).any(|w| w == ["#define", name, expected]),
                "{setting:?}: {name}"
            );
        }
    }
}

#[test]
fn fixed_length_parameter_does_not_change_an_integer_signal() {
    let mut sources = single_component_sources();
    add_to_container(
        &mut sources,
        "RxValue",
        "/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal",
        "ComSignalLength",
        "INTEGER:4",
        "",
    );
    let plan = build(&sources).unwrap();
    assert!(
        plan.description()
            .signals
            .iter()
            .any(|signal| { signal.com_signal.ends_with("/RxValue") && signal.bit_length == 32 })
    );
}

// Rejects: ECUC_Com_10003
#[test]
fn signal_group_array_api_is_refused_at_the_group() {
    let mut sources = crate::support::com_phase_two::grouped_receiver_sources(false);
    add_to_container(
        &mut sources,
        "RxRecordGroup",
        "/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup",
        "ComSignalGroupArrayAccess",
        "BOOLEAN:true",
        "",
    );
    rejected_with(
        &sources,
        ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
        "ecuc.arxml",
        "/Configuration/Com/Config/RxRecordGroup",
    );
}

/// CanTp parameters and containers outside the selected physical, padded Classical CAN
/// channel are refused where they are declared.
#[test]
fn cantp_features_outside_the_selection_are_refused_at_their_source() {
    let cantp = "/AUTOSAR/EcucDefs/CanTp";
    let owners = [
        (
            "General",
            format!("{cantp}/CanTpGeneral"),
            "/Configuration/CanTp/General",
        ),
        (
            "Config",
            format!("{cantp}/CanTpConfig"),
            "/Configuration/CanTp/Config",
        ),
        (
            "DiagRequest",
            format!("{cantp}/CanTpConfig/CanTpChannel/CanTpRxNSdu"),
            "/Configuration/CanTp/Config/PhysicalChannel/DiagRequest",
        ),
        (
            "DiagResponse",
            format!("{cantp}/CanTpConfig/CanTpChannel/CanTpTxNSdu"),
            "/Configuration/CanTp/Config/PhysicalChannel/DiagResponse",
        ),
    ];
    let unknown = ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN");
    let unsupported = ("SERVICE_UNSUPPORTED", "SERVICE_UNSUPPORTED");
    let disabled = (
        "TARGET_PARAMETER_UNSUPPORTED",
        "TARGET_PARAMETER_UNSUPPORTED",
    );
    // (owner, definition below the owner's, "" for a container or "KIND:value", codes)
    for (owner, name, value, codes) in [
        // Rejects: ECUC_CanTp_00302 => ECUC_CanTp_00302
        ("General", "CanTpDynIdSupport", "BOOLEAN:false", unknown),
        // Rejects: ECUC_CanTp_00305 => ECUC_CanTp_00305
        (
            "General",
            "CanTpFlexibleDataRateSupport",
            "BOOLEAN:false",
            unknown,
        ),
        // Rejects: ECUC_CanTp_00303 => SWS_CanTp_00330–00337, ECUC_CanTp_00303
        (
            "General",
            "CanTpGenericConnectionSupport",
            "BOOLEAN:false",
            unknown,
        ),
        // Rejects: ECUC_CanTp_00307 => SWS_CanTp_00291, 00361–00370, ECUC_CanTp_00307–00317
        ("General", "CanTpDemEventParameterRefs", "", unknown),
        // Rejects: ECUC_CanTp_00319 => ECUC_CanTp_00319–00329
        ("General", "CanTpEnableSecurityEventRefs", "", unknown),
        // Rejects: ECUC_CanTp_00304 => ECUC_CanTp_00304
        ("Config", "CanTpMaxChannelCnt", "INTEGER:1", unknown),
        // Rejects: ECUC_CanTp_00139 => ECUC_CanTp_00139, 00255
        ("DiagRequest", "CanTpNTa", "", unknown),
        // Rejects: ECUC_CanTp_00253 => ECUC_CanTp_00253, 00254
        ("DiagRequest", "CanTpNSa", "", unknown),
        // Rejects: ECUC_CanTp_00284 => ECUC_CanTp_00284, 00285
        ("DiagResponse", "CanTpNAe", "", unknown),
    ] {
        let (_, path, object) = owners.iter().find(|row| row.0 == owner).unwrap();
        let mut sources = single_component_sources();
        add_to_container(&mut sources, owner, path, name, value, "");
        let object = if value.is_empty() {
            format!("{object}/{name}")
        } else {
            (*object).to_owned()
        };
        rejected_with(&sources, codes, "ecuc.arxml", &object);
    }
    // Rejects: ECUC_CanTp_00239, ECUC_CanTp_00318 => SWS_CanTp_00217
    // Rejects: ECUC_CanTp_00250, ECUC_CanTp_00270 (physical Rx mismatch or functional Tx)
    // Rejects: ECUC_CanTp_00281, ECUC_CanTp_00262, ECUC_CanTp_00139, ECUC_CanTp_00284
    // => SWS_CanTp_00094, 00095, 00281, 00283, 00284
    // (owner, parameter, value outside the selection, codes)
    for (owner, name, value, codes) in [
        // Rejects: ECUC_CanTp_00299 => SWS_CanTp_00091, 00302–00304, 00338
        ("General", "CanTpChangeParameterApi", "true", disabled),
        // Rejects: ECUC_CanTp_00239 => SWS_CanTp_00031, 00254, 00260, 00293, 00305, 00319, 00321–00322,
        // 00324, 00356–00360
        ("General", "CanTpDevErrorDetect", "true", disabled),
        // Rejects: ECUC_CanTp_00318 => SWS_CanTp_00371–00383
        (
            "General",
            "CanTpEnableSecurityEventReporting",
            "true",
            disabled,
        ),
        // Rejects: ECUC_CanTp_00300 => SWS_CanTp_00323
        ("General", "CanTpReadParameterApi", "true", disabled),
        // Rejects: ECUC_CanTp_00283 => SWS_CanTp_00210
        ("General", "CanTpVersionInfoApi", "true", disabled),
        // Rejects: ECUC_CanTp_00298
        ("General", "CanTpPaddingByte", "256", unsupported),
        (
            "DiagRequest",
            "CanTpRxAddressingFormat",
            "CANTP_EXTENDED",
            unsupported,
        ),
        // Rejects: ECUC_CanTp_00249
        (
            "DiagRequest",
            "CanTpRxPaddingActivation",
            "CANTP_OFF",
            unsupported,
        ),
        (
            "DiagRequest",
            "CanTpRxTaType",
            "CANTP_FUNCTIONAL",
            unsupported,
        ),
        // Rejects: ECUC_CanTp_00252
        ("DiagRequest", "CanTpSTmin", "0.001", unsupported),
        // Rejects: ECUC_CanTp_00251
        ("DiagRequest", "CanTpRxWftMax", "1", unsupported),
        (
            "DiagResponse",
            "CanTpTxAddressingFormat",
            "CANTP_MIXED",
            unsupported,
        ),
        // Rejects: ECUC_CanTp_00269
        (
            "DiagResponse",
            "CanTpTxPaddingActivation",
            "CANTP_OFF",
            unsupported,
        ),
        (
            "DiagResponse",
            "CanTpTxTaType",
            "CANTP_FUNCTIONAL",
            unsupported,
        ),
        // The Dcm server still excludes transmit cancellation.
        ("DiagResponse", "CanTpTc", "true", unsupported),
    ] {
        let (_, _, object) = owners.iter().find(|row| row.0 == owner).unwrap();
        let mut sources = single_component_sources();
        parameter(&mut sources, owner, name, value);
        let unchanged = single_component_sources();
        assert_ne!(
            text(&sources, "ecuc.arxml"),
            text(&unchanged, "ecuc.arxml"),
            "{name}"
        );
        rejected_with(&sources, codes, "ecuc.arxml", object);
    }
}

/// A CanTp timer of one main-function period could expire at the call right after it starts.
#[test]
fn cantp_timer_shorter_than_two_periods_is_refused() {
    for (owner, name) in [("DiagRequest", "CanTpNar"), ("DiagResponse", "CanTpNcs")] {
        let mut sources = single_component_sources();
        parameter(&mut sources, owner, name, "0.001");
        let unchanged = single_component_sources();
        assert_ne!(
            text(&sources, "ecuc.arxml"),
            text(&unchanged, "ecuc.arxml"),
            "{name}"
        );
        let object = format!("/Configuration/CanTp/Config/PhysicalChannel/{owner}");
        rejected_at(&sources, "DIAGNOSTIC_TIMING", "ecuc.arxml", &object);
    }
}

/// The selected channel carries one connection per direction; a second N-SDU is refused.
#[test]
fn duplicate_cantp_nsdu_reference_is_refused() {
    // Rejects: ECUC_CanTp_00137, ECUC_CanTp_00138
    for (name, definition) in [
        ("DiagRequest", "/CanTpRxNSdu"),
        ("DiagResponse", "/CanTpTxNSdu"),
    ] {
        let mut sources = single_component_sources();
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| {
                named(node, "ECUC-CONTAINER-VALUE", name)
                    && node.children().any(|child| {
                        child.has_tag_name("DEFINITION-REF")
                            && child.text().is_some_and(|text| text.ends_with(definition))
                    })
            },
            |text| {
                let copy = text
                    .replacen(
                        &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
                        &format!("<SHORT-NAME>{name}Second</SHORT-NAME>"),
                        1,
                    )
                    .replace(
                        "<SHORT-NAME>Frame</SHORT-NAME>",
                        "<SHORT-NAME>FrameSecond</SHORT-NAME>",
                    )
                    .replace(
                        "<SHORT-NAME>FlowControl</SHORT-NAME>",
                        "<SHORT-NAME>FlowControlSecond</SHORT-NAME>",
                    );
                format!("{text}{copy}")
            },
        );
        rejected_at(
            &sources,
            "DIAGNOSTIC_NOT_UNIQUE",
            "ecuc.arxml",
            &format!("/Configuration/CanTp/Config/PhysicalChannel/{name}Second"),
        );
    }
}

#[test]
fn pdur_mandatory_general_and_configuration_id_are_required_and_generated() {
    // Verifies: ECUC_PduR_00305, ECUC_PduR_00327
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "General")
                && node.children().any(|child| {
                    child.has_tag_name("DEFINITION-REF")
                        && child.text() == Some("/AUTOSAR/EcucDefs/PduR/PduRGeneral")
                })
        },
        |_| String::new(),
    );
    rejected_at(
        &sources,
        "MULTIPLICITY_LOWER",
        "ecuc.arxml",
        "/Configuration/PduR",
    );
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE")
                && node.children().any(|child| {
                    child.text()
                        == Some("/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRConfigurationId")
                })
        },
        |_| String::new(),
    );
    rejected_with(
        &sources,
        ("NATIVE_SCHEMA", "MULTIPLICITY_LOWER"),
        "ecuc.arxml",
        "/Configuration/PduR/Routes",
    );
    // The configuration is identified by PduRConfigurationId and lives in PduR_PBcfg.c
    // (Verifies: SWS_PduR_00281, 00241).
    let mut sources = single_component_sources();
    parameter(&mut sources, "Routes", "PduRConfigurationId", "7");
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let files = prepared_pipeline_files(&plan);
    let config = files
        .iter()
        .find(|(name, _)| name == "generated/src/PduR_PBcfg.c")
        .map(|(_, bytes)| std::str::from_utf8(bytes).unwrap())
        .unwrap();
    assert!(
        config.contains("PduR_Config RTE_PduR_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED = {\n    7u,\n"),
        "{config}"
    );
}

#[test]
fn pdur_fan_out_fan_in_and_reused_local_pdus_are_refused_at_their_source() {
    // Rejects: ECUC_PduR_00354
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "TxValue")
                && node.children().any(|child| {
                    child.text() == Some("/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath")
                })
        },
        |text| {
            text.replacen(
                "</REFERENCE-VALUES>",
                "<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRDestPduRRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Configuration/PduR/Routes/RxValueDestination</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>",
                1,
            )
        },
    );
    rejected_at(
        &sources,
        "PDU_ROUTE_NOT_UNIQUE",
        "ecuc.arxml",
        "/Configuration/PduR/Routes/TxValueSource",
    );
    // Two routing paths into one destination (n:1).
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "RxValue")
                && node.children().any(|child| {
                    child.text() == Some("/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath")
                })
        },
        |text| {
            text.replacen(
                "/Routes/RxValueDestination<",
                "/Routes/TxValueDestination<",
                1,
            )
        },
    );
    rejected_at(
        &sources,
        "PDU_ROUTE_NOT_UNIQUE",
        "ecuc.arxml",
        "/Configuration/PduR/Routes/RxValueSource",
    );
    // Rejects: ECUC_PduR_00291 when the target PDU already belongs to a local route.
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "TxValueDestination"),
        |text| text.replacen("/Pdus/TxValuePdu<", "/Pdus/RxValuePdu<", 1),
    );
    rejected_at(
        &sources,
        "PDU_ROUTE_NOT_UNIQUE",
        "ecuc.arxml",
        "/Configuration/EcuC/Config/Pdus/RxValuePdu",
    );
}

#[test]
fn client_transport_owns_only_its_configured_channels() {
    for server in [true, false] {
        let scratch = Scratch::new();
        let (sources, catalog) = crate::support::production_can::client_inputs(&scratch.0, server);
        let plan = autosar_config_core::integration::build_plan_native(&sources, &catalog)
            .unwrap_or_else(|issues| panic!("{issues:?}"));
        assert_eq!(plan.description().diagnostic_transport.is_some(), server);
        let scheduled = |symbol| {
            plan.description()
                .schedule
                .entities
                .iter()
                .any(|entity| entity.symbol == symbol)
        };
        assert!(scheduled("CanTp_MainFunction"));
        assert_eq!(scheduled("Dcm_MainFunction"), server);
        for (owner, field, value, code) in [
            ("ClientBTx", "CanTpTxNSduId", "2", "DIAGNOSTIC_IDENTIFIER"),
            (
                "ClientBRxDestination",
                "PduRDestPduHandleId",
                "12",
                "PDU_ROUTE_HANDLE",
            ),
            ("RawCan", "PduRCopyTxData", "false", "CDD_MODULE"),
        ] {
            let mut modified = sources.clone();
            parameter(&mut modified, owner, field, value);
            let issues = autosar_config_core::integration::build_plan_native(&modified, &catalog)
                .err()
                .unwrap_or_else(|| panic!("{field}={value} accepted"));
            assert!(issues.iter().any(|issue| issue.code == code), "{issues:?}");
        }
        let mut optional = sources;
        parameter(&mut optional, "RawCan", "PduRCancelTransmit", "false");
        parameter(&mut optional, "RawCan", "PduRCancelReceive", "false");
        parameter(&mut optional, "ClientATx", "CanTpTc", "false");
        autosar_config_core::integration::build_plan_native(&optional, &catalog)
            .unwrap_or_else(|issues| panic!("{issues:?}"));
    }
}
