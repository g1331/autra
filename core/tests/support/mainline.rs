//! Mainline fixture inputs, XML edits and project helpers.
#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
use super::tooling;
use super::workspace::Scratch;
use autosar_config_core::{
    definitions::DefinitionCatalog,
    integration::{InputSource, ValidatedIntegrationPlan, build_plan_native},
};
use std::path::Path;

pub(crate) fn inputs() -> Vec<InputSource> {
    let directory =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/component-pipeline/arxml");
    let mut sources = std::fs::read_dir(directory)
        .unwrap()
        .map(|entry| {
            let entry = entry.unwrap();
            InputSource::new(
                entry.file_name().to_str().unwrap(),
                std::fs::read(entry.path()).unwrap(),
            )
            .unwrap()
        })
        .collect::<Vec<_>>();
    sources.sort_by(|left, right| left.logical_path().cmp(right.logical_path()));
    sources
}

pub(crate) fn build(
    sources: &[InputSource],
) -> Result<ValidatedIntegrationPlan, Vec<autosar_config_core::integration::PlanDiagnostic>> {
    build_plan_native(sources, &DefinitionCatalog::builtin().unwrap())
}

pub(crate) fn change(sources: &mut [InputSource], file: &str, before: &str, after: &str) {
    let source = sources
        .iter_mut()
        .find(|source| source.logical_path() == file)
        .unwrap();
    let text = std::str::from_utf8(source.bytes()).unwrap();
    assert!(text.contains(before), "{file}: {before}");
    *source = InputSource::new(file, text.replacen(before, after, 1).into_bytes()).unwrap();
}

/// Fixture inputs with two simultaneous network receivers: the existing `RxValue` path
/// (Com user handle 43) and a clone named `RxSecond` (handle 61, 50 ms timeout, CAN id 802).
pub(crate) fn two_receiver_inputs() -> Vec<InputSource> {
    // (file, element, anchor, definition the anchor's DEFINITION-REF must end with, edits)
    // Each edit sets the first <element> after `anchor` (empty anchor: block start) to `value`.
    type Edit = (&'static str, &'static str, &'static str);
    type Clone = (&'static str, &'static str, String, &'static str, Vec<Edit>);
    fn named(
        file: &'static str,
        tag: &'static str,
        short: &str,
        definition: &'static str,
        edits: &[Edit],
    ) -> Clone {
        let anchor = format!("<SHORT-NAME>{short}</SHORT-NAME>");
        (file, tag, anchor, definition, edits.to_vec())
    }
    let ecuc = |tag, short: &str, definition, edits: &[Edit]| {
        named("ecuc.arxml", tag, short, definition, edits)
    };
    let extract = |tag, short: &str, edits: &[Edit]| named("extract.arxml", tag, short, "", edits);
    let clones: Vec<Clone> = vec![
        extract("FRAME-PORT", "RxValueFramePort", &[]),
        extract("I-PDU-PORT", "RxValuePduPort", &[]),
        extract(
            "I-SIGNAL-PORT",
            "RxValueSignalPort",
            &[("", "TIMEOUT", "0.05")],
        ),
        extract(
            "CAN-FRAME-TRIGGERING",
            "RxValueTrigger",
            &[("", "IDENTIFIER", "802")],
        ),
        extract("I-SIGNAL-TRIGGERING", "RxValueSignalTrigger", &[]),
        extract("PDU-TRIGGERING", "RxValuePduTrigger", &[]),
        extract("CAN-FRAME", "RxValueFrame", &[]),
        extract("I-SIGNAL-I-PDU", "RxValuePdu", &[]),
        extract("I-SIGNAL", "RxValueSignal", &[]),
        extract("SYSTEM-SIGNAL", "RxValueSystemSignal", &[]),
        (
            "extract.arxml",
            "SENDER-RECEIVER-TO-SIGNAL-MAPPING",
            "/Application/Ingress/RxValue</CONTEXT-PORT-REF>".to_string(),
            "",
            vec![],
        ),
        ecuc(
            "ECUC-CONTAINER-VALUE",
            "RxValue",
            "/ComUserModuleCnf/ComUserSignal",
            &[("ComUserCbkHandleId", "VALUE", "61")],
        ),
        ecuc(
            "ECUC-CONTAINER-VALUE",
            "RxValuePdu",
            "/EcucPduCollection/Pdu",
            &[],
        ),
        ecuc(
            "ECUC-CONTAINER-VALUE",
            "RxValue",
            "/ComConfig/ComSignal",
            &[("ComTimeout", "VALUE", "0.05")],
        ),
        ecuc(
            "ECUC-CONTAINER-VALUE",
            "RxValuePdu",
            "/ComConfig/ComIPdu",
            &[],
        ),
        ecuc(
            "ECUC-CONTAINER-VALUE",
            "RxValue",
            "/CanIfInitCfg/CanIfRxPduCfg",
            &[
                ("CanIfRxPduCanId", "VALUE", "802"),
                ("CanIfRxPduId", "VALUE", "2"),
            ],
        ),
        ecuc(
            "ECUC-CONTAINER-VALUE",
            "RxValueSource",
            "/PduRRoutingPaths/PduRSrcPdu",
            &[("PduRSourcePduHandleId", "VALUE", "4")],
        ),
        ecuc(
            "ECUC-CONTAINER-VALUE",
            "RxValueDestination",
            "/PduRRoutingPaths/PduRDestPdu",
            &[("PduRDestPduHandleId", "VALUE", "4")],
        ),
        ecuc(
            "ECUC-CONTAINER-VALUE",
            "RxValue",
            "/PduRRoutingPaths/PduRRoutingPath",
            &[],
        ),
        (
            "ingress.arxml",
            "R-PORT-PROTOTYPE",
            "<SHORT-NAME>RxValue</SHORT-NAME>".to_string(),
            "",
            vec![("", "ALIVE-TIMEOUT", "0.05"), ("", "VALUE", "9")],
        ),
        (
            "ingress.arxml",
            "VARIABLE-ACCESS",
            "<SHORT-NAME>RRxValue</SHORT-NAME>".to_string(),
            "",
            vec![],
        ),
    ];
    let mut sources = inputs();
    for (file, tag, anchor, definition, edits) in clones {
        let source = sources
            .iter_mut()
            .find(|source| source.logical_path() == file)
            .unwrap();
        let mut text = std::str::from_utf8(source.bytes()).unwrap().to_owned();
        let start = text
            .match_indices(&anchor)
            .find(|(at, _)| {
                let rest = &text[*at..];
                definition.is_empty()
                    || rest[..rest.find("</DEFINITION-REF>").unwrap()].ends_with(definition)
            })
            .map(|(at, _)| text[..at].rfind(&format!("<{tag}>")).unwrap())
            .unwrap_or_else(|| panic!("{file}: no <{tag}> with {anchor} {definition}"));
        let end = start + text[start..].find(&format!("</{tag}>")).unwrap() + tag.len() + 3;
        let mut block = text[start..end].replace("RxValue", "RxSecond");
        for (anchor, element, value) in edits {
            let from = block.find(anchor).unwrap();
            let open = format!("<{element}>");
            let value_start = from + block[from..].find(&open).unwrap() + open.len();
            let value_end = value_start + block[value_start..].find('<').unwrap();
            block.replace_range(value_start..value_end, value);
        }
        // Keep the original's indentation for the copy that follows it.
        let line = text[..start].rfind('\n').map_or(0, |at| at + 1);
        let indent = text[line..start].to_owned();
        text.insert_str(end, &format!("\n{indent}{block}"));
        *source = InputSource::new(file, text.into_bytes()).unwrap();
    }
    change(
        &mut sources,
        "ecuc.arxml",
        "<VALUE>17</VALUE>",
        "<VALUE>43</VALUE>",
    );
    change(
        &mut sources,
        "ingress.arxml",
        "<VALUE>0</VALUE>",
        "<VALUE>7</VALUE>",
    );
    sources
}

pub(crate) fn live_pipeline_workspace(
    root: &Path,
    sources: &[InputSource],
) -> autosar_config_core::Workspace {
    std::fs::create_dir_all(root).unwrap();
    for source in sources {
        std::fs::write(root.join(source.logical_path()), source.bytes()).unwrap();
    }
    // The analysis baseline runs these current inputs with the first-parent
    // generator. Use that producer's own manifest version and membership.
    let direct = autosar_config_core::Workspace::open(
        sources
            .iter()
            .map(|source| root.join(source.logical_path()))
            .collect(),
    )
    .unwrap();
    let mut manifest = direct.generation_snapshot().unwrap().manifest;
    manifest.profile_hint = "singlecore-ecu-v1".into();
    for source in &mut manifest.inputs {
        source.role_hint = Some("standard".into());
    }
    let path = root.join("workbench-project.json");
    std::fs::write(&path, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();
    autosar_config_core::Workspace::open_project_manifest(&path, &root.join("cache")).unwrap()
}

pub(crate) fn initialized_pipeline_workspace(root: &Path) -> autosar_config_core::Workspace {
    let mut arxml = inputs();
    change(
        &mut arxml,
        "ingress.arxml",
        "<VALUE>0</VALUE>",
        "<VALUE>7</VALUE>",
    );
    let mut workspace = live_pipeline_workspace(root, &arxml);
    let initialization = workspace.preview_application_initialization().unwrap();
    workspace
        .initialize_application_previewed(&initialization)
        .unwrap();
    for file in &initialization.files {
        let name = Path::new(&file.path).file_name().unwrap();
        std::fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fixtures/component-pipeline/applications")
                .join(name),
            root.join(&file.path),
        )
        .unwrap();
    }
    autosar_config_core::Workspace::open_project_manifest(
        &root.join("workbench-project.json"),
        &root.join("cache"),
    )
    .unwrap()
}

// Consume the normal complete producer rather than a public source-fragment API.
pub(crate) fn prepared_pipeline_files(plan: &ValidatedIntegrationPlan) -> Vec<(String, Vec<u8>)> {
    prepared_pipeline_files_for_target(
        plan,
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1,
    )
}

pub(crate) fn prepared_pipeline_files_for_target(
    plan: &ValidatedIntegrationPlan,
    target: autosar_config_core::target::BuildTarget,
) -> Vec<(String, Vec<u8>)> {
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/component-pipeline/applications");
    let scratch = Scratch::new();
    let renamed = plan
        .application_slot_descriptors()
        .unwrap()
        .iter()
        .any(|slot| slot.source_paths[0] == "application/Compute.c");
    let sources: Vec<_> = plan
        .application_slot_descriptors()
        .unwrap()
        .iter()
        .map(|slot| {
            let file = slot.source_paths[0].rsplit('/').next().unwrap();
            let mut text = std::fs::read_to_string(fixture.join(if file == "Compute.c" {
                "Process.c"
            } else {
                file
            }))
            .unwrap();
            if renamed {
                for (before, after) in [
                    ("Process", "Compute"),
                    ("ResultService", "Calculation"),
                    ("Transform", "Calculate"),
                ] {
                    text = text.replace(before, after);
                }
                if file == "Compute.c" {
                    text = text.replace("Rte_Read_Value_Value", "Rte_Read_InputValue_Value");
                }
            }
            // The mode fixture's real application gates its data work on the
            // declared modes, so the analysis program consumes the new APIs.
            if plan.description().composition.as_ref().is_some_and(|composition| {
                composition.mode_machines.iter().any(|machine| machine.group == "/Types/PowerState")
            }) {
                if file == "Ingress.c" {
                    text = text.replace("Ingress_Periodic(void)\n{", "Ingress_Periodic(void)\n{\n    if ((Rte_Mode_First_Mode() != RTE_MODE_PowerState_Active) ||\n        (Rte_Mode_Session_diagnosticSession() != RTE_MODE_DcmDiagnosticSessionControl_DCM_DEFAULT_SESSION)) {\n        return;\n    }");
                } else if file == "Observe.c" {
                    text = text.replace("Observe_Periodic(void)\n{", "Observe_Periodic(void)\n{\n    if ((Rte_Mode_First_Mode() == RTE_MODE_PowerState_Idle) &&\n        (Rte_Mode_Second_Mode() == RTE_MODE_PowerState_Idle)) {\n        return;\n    }");
                }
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
    autosar_config_core::prepare_ecu_project_with_applications(plan, target, &sources)
        .unwrap()
        .into_files()
}

pub(crate) fn replace_all(sources: &mut [InputSource], before: &str, after: &str) {
    for source in sources {
        let text = std::str::from_utf8(source.bytes()).unwrap();
        *source = InputSource::new(
            source.logical_path(),
            text.replace(before, after).into_bytes(),
        )
        .unwrap();
    }
}

pub(crate) fn conflicting_schedule_sources() -> Vec<InputSource> {
    let mut sources = inputs();
    let original = sources
        .iter()
        .find(|source| source.logical_path() == "ecuc.arxml")
        .unwrap();
    let text = std::str::from_utf8(original.bytes()).unwrap().to_owned();
    let (task, app) = text
        .split_once("<SHORT-NAME>Alarm_App</SHORT-NAME>")
        .unwrap();
    let changed = format!(
        "{task}<SHORT-NAME>Alarm_App</SHORT-NAME>{}",
        app.replace(
            "/Configuration/Os/Ev_App</VALUE-REF>",
            "/Configuration/Os/Ev_Work</VALUE-REF>"
        )
    );
    change(&mut sources, "ecuc.arxml", &text, &changed);
    sources
}

pub(crate) fn assert_rejected_sources_preserved(sources: &[InputSource]) {
    let scratch = Scratch::new();
    let live = scratch.0.join("live");
    let workspace = live_pipeline_workspace(&live, sources);
    assert!(workspace.saved_integration_plan().is_err());
    assert!(workspace.preview_application_initialization().is_err());
    assert!(!live.join("application").exists());
    for source in sources {
        assert_eq!(
            std::fs::read(live.join(source.logical_path())).unwrap(),
            source.bytes()
        );
    }
}

pub(crate) fn equivalent_schedule_triggers(tables: bool) -> Vec<InputSource> {
    let mut sources = inputs();
    let alarm = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Alarm_App");
    let second_alarm = alarm.replace(
        "<SHORT-NAME>Alarm_App</SHORT-NAME>",
        "<SHORT-NAME>Alarm_Process</SHORT-NAME>",
    );
    change(
        &mut sources,
        "ecuc.arxml",
        &alarm,
        &format!("{alarm}{second_alarm}"),
    );
    let mapping = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Process");
    change(
        &mut sources,
        "ecuc.arxml",
        &mapping,
        &mapping.replace(
            "/Configuration/Os/Alarm_App</VALUE-REF>",
            "/Configuration/Os/Alarm_Process</VALUE-REF>",
        ),
    );
    if !tables {
        return sources;
    }
    // Process moves to its own table below; its alarm would stay unused.
    change(&mut sources, "ecuc.arxml", &second_alarm, "");
    let table_source = InputSource::new(
        "tables.arxml",
        std::fs::read(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fixtures/os-timing/schedule_tables.arxml"),
        )
        .unwrap(),
    )
    .unwrap();
    let table = subtree(
        &[table_source],
        "tables.arxml",
        "ECUC-CONTAINER-VALUE",
        "Table_App",
    );
    for component in ["Process", "Observe"] {
        let name = format!("Table_{component}");
        let cloned = table.replace(
            "<SHORT-NAME>Table_App</SHORT-NAME>",
            &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
        );
        change(
            &mut sources,
            "ecuc.arxml",
            &alarm,
            &format!("{alarm}{cloned}"),
        );
        let mapping = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", component);
        let changed = mapping
            .replace("RteUsedOsAlarmRef", "RteUsedOsSchTblExpiryPointRef")
            .replace(
                if component == "Process" {
                    "/Configuration/Os/Alarm_Process</VALUE-REF>"
                } else {
                    "/Configuration/Os/Alarm_App</VALUE-REF>"
                },
                &format!("/Configuration/Os/{name}/Point</VALUE-REF>"),
            );
        change(&mut sources, "ecuc.arxml", &mapping, &changed);
    }
    parameter(
        &mut sources,
        "Table_Observe",
        "OsScheduleTableStartValue",
        "8",
    );
    parameter(
        &mut sources,
        "Table_Observe",
        "OsScheduleTblExpPointOffset",
        "2",
    );
    sources
}

pub(crate) fn subtree(sources: &[InputSource], file: &str, tag: &str, short_name: &str) -> String {
    let source = sources
        .iter()
        .find(|source| source.logical_path() == file)
        .unwrap();
    let text = std::str::from_utf8(source.bytes()).unwrap();
    let document = roxmltree::Document::parse(text).unwrap();
    let node = document
        .descendants()
        .find(|node| {
            node.tag_name().name() == tag
                && node.children().any(|child| {
                    child.tag_name().name() == "SHORT-NAME" && child.text() == Some(short_name)
                })
        })
        .unwrap();
    text[node.range()].to_owned()
}

pub(crate) fn normal_validation(
    sources: &[InputSource],
) -> autosar_config_core::project_model::ScopeValidation {
    let files = sources
        .iter()
        .map(|source| {
            (
                Path::new(source.logical_path()),
                std::str::from_utf8(source.bytes()).unwrap(),
            )
        })
        .collect::<Vec<_>>();
    DefinitionCatalog::builtin()
        .unwrap()
        .validate_documents(&files)
        .unwrap()
}

pub(crate) fn xml_edit(
    sources: &mut [InputSource],
    file: &str,
    select: impl Fn(roxmltree::Node<'_, '_>) -> bool,
    replacement: impl Fn(&str) -> String,
) {
    let source = sources
        .iter_mut()
        .find(|source| source.logical_path() == file)
        .unwrap();
    let text = std::str::from_utf8(source.bytes()).unwrap();
    let document = roxmltree::Document::parse(text).unwrap();
    let range = document
        .descendants()
        .find(|node| select(*node))
        .unwrap()
        .range();
    let changed = format!(
        "{}{}{}",
        &text[..range.start],
        replacement(&text[range.clone()]),
        &text[range.end..]
    );
    *source = InputSource::new(file, changed.into_bytes()).unwrap();
}

pub(crate) fn named(node: roxmltree::Node<'_, '_>, tag: &str, name: &str) -> bool {
    node.tag_name().name() == tag
        && node
            .children()
            .any(|child| child.tag_name().name() == "SHORT-NAME" && child.text() == Some(name))
}

pub(crate) fn diagnostic_buffer_capacity(sources: &mut [InputSource], capacity: u16) {
    let size = capacity.to_string();
    for buffer in ["RxBuffer", "TxBuffer"] {
        parameter(sources, buffer, "DcmDslBufferSize", &size);
    }
    for pdu in ["DiagRequestSdu", "DiagResponseSdu"] {
        parameter(sources, pdu, "PduLength", &size);
    }
}

pub(crate) fn parameter(
    sources: &mut [InputSource],
    owner: &str,
    definition: &str,
    new_value: &str,
) {
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            node.tag_name().name() == "VALUE"
                && node.parent().is_some_and(|parent| {
                    parent.children().any(|child| {
                        child.tag_name().name() == "DEFINITION-REF"
                            && child
                                .text()
                                .is_some_and(|text| text.ends_with(&format!("/{definition}")))
                    })
                })
                && node
                    .ancestors()
                    .any(|ancestor| named(ancestor, "ECUC-CONTAINER-VALUE", owner))
        },
        |_| format!("<VALUE>{new_value}</VALUE>"),
    );
}

pub(crate) fn rejects_in_both(sources: &[InputSource], code: &str) {
    let issues = build(sources)
        .err()
        .unwrap_or_else(|| panic!("{code} accepted"));
    assert!(issues.iter().any(|issue| issue.code == code), "{issues:?}");
    let validation = normal_validation(sources);
    assert!(
        validation
            .diagnostics
            .iter()
            .any(|issue| issue.code == code && issue.file.is_some() && issue.path.is_some()),
        "{code}: {:?}",
        validation.diagnostics
    );
}

pub(crate) fn sources_without_application_did(retain_routes: bool) -> Vec<InputSource> {
    let mut sources = inputs();
    remove_application_did(&mut sources, retain_routes);
    sources
}

pub(crate) fn remove_application_did(sources: &mut [InputSource], retain_routes: bool) {
    for name in [
        "ApplicationValue",
        "ApplicationDid",
        "DcmService",
        "DiagRequest",
        "DiagResponse",
        "DiagRequestSource",
        "DiagRequestDestination",
        "DiagResponseSource",
        "DiagResponseDestination",
    ]
    .into_iter()
    .filter(|name| !retain_routes || !name.starts_with("Diag"))
    {
        xml_edit(
            sources,
            "ecuc.arxml",
            |node| {
                named(node, "ECUC-CONTAINER-VALUE", name)
                    && (!name.starts_with("Diag")
                        || node.children().any(|child| {
                            child.tag_name().name() == "DEFINITION-REF"
                                && child.text().is_some_and(|text| text.contains("/PduR/"))
                        }))
            },
            |_| String::new(),
        );
    }
    xml_edit(
        sources,
        "composition.arxml",
        |node| named(node, "SW-COMPONENT-PROTOTYPE", "DcmService"),
        |_| String::new(),
    );
    xml_edit(
        sources,
        "composition.arxml",
        |node| named(node, "ASSEMBLY-SW-CONNECTOR", "Diagnostic"),
        |_| String::new(),
    );
    xml_edit(
        sources,
        "extract.arxml",
        |node| {
            node.tag_name().name() == "COMPONENT-IREF"
                && node
                    .descendants()
                    .any(|child| child.text() == Some("/Application/Pipeline/DcmService"))
        },
        |_| String::new(),
    );
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-INSTANCE-REFERENCE-VALUE")
                && node.descendants().any(|child| {
                    child.has_tag_name("TARGET-REF")
                        && child.text() == Some("/Application/Pipeline/DcmService")
                })
        },
        |_| String::new(),
    );
}

/// The mainline reference project reduced to its single application
/// component `Ingress`: network endpoints and the DID server remain, every
/// peer component, local connector and instance reference is removed.
pub(crate) fn single_component_sources() -> Vec<InputSource> {
    let mut sources: Vec<_> = inputs()
        .into_iter()
        .filter(|source| !matches!(source.logical_path(), "process.arxml" | "observe.arxml"))
        .collect();
    for instance in ["ProcessInstance", "ObserveInstance"] {
        xml_edit(
            &mut sources,
            "composition.arxml",
            |node| named(node, "SW-COMPONENT-PROTOTYPE", instance),
            |_| String::new(),
        );
        let target = format!("/Application/Pipeline/{instance}");
        xml_edit(
            &mut sources,
            "extract.arxml",
            |node| {
                node.has_tag_name("COMPONENT-IREF")
                    && node
                        .descendants()
                        .any(|child| child.text() == Some(target.as_str()))
            },
            |_| String::new(),
        );
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| {
                node.has_tag_name("ECUC-INSTANCE-REFERENCE-VALUE")
                    && node.descendants().any(|child| {
                        child.has_tag_name("TARGET-REF") && child.text() == Some(target.as_str())
                    })
            },
            |_| String::new(),
        );
    }
    for container in ["Process", "Observe"] {
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| {
                named(node, "ECUC-CONTAINER-VALUE", container)
                    && node.children().any(|child| {
                        child.has_tag_name("DEFINITION-REF")
                            && child
                                .text()
                                .is_some_and(|text| text.ends_with("/RteSwComponentInstance"))
                    })
            },
            |_| String::new(),
        );
    }
    for connector in [
        "IngressProcess",
        "IngressObserve",
        "ProcessObserve",
        "Scalar",
    ] {
        xml_edit(
            &mut sources,
            "composition.arxml",
            |node| named(node, "ASSEMBLY-SW-CONNECTOR", connector),
            |_| String::new(),
        );
    }
    xml_edit(
        &mut sources,
        "ingress.arxml",
        |node| named(node, "P-PORT-PROTOTYPE", "Value"),
        |_| String::new(),
    );
    xml_edit(
        &mut sources,
        "ingress.arxml",
        |node| named(node, "VARIABLE-ACCESS", "PValue"),
        |_| String::new(),
    );
    sources
}

pub(crate) fn queued_component_sources(deferred: bool) -> Vec<InputSource> {
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "ingress.arxml",
        |node| node.has_tag_name("NONQUEUED-RECEIVER-COM-SPEC"),
        |_| {
            r#"<QUEUED-RECEIVER-COM-SPEC>
          <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/ValueInterface/Value</DATA-ELEMENT-REF>
          <QUEUE-LENGTH>2</QUEUE-LENGTH>
        </QUEUED-RECEIVER-COM-SPEC>"#.into()
        },
    );
    parameter(&mut sources, "RxValue", "ComTimeout", "0");
    if deferred {
        parameter(
            &mut sources,
            "RxValuePdu",
            "ComIPduSignalProcessing",
            "DEFERRED",
        );
    }
    xml_edit(
        &mut sources,
        "ingress.arxml",
        |node| node.has_tag_name("EVENTS"),
        |xml| {
            xml.replace("</EVENTS>", r#"
        <DATA-RECEIVED-EVENT>
          <SHORT-NAME>ReceiveValue</SHORT-NAME>
          <START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/Application/Ingress/Behavior/OnReceive</START-ON-EVENT-REF>
          <DATA-IREF>
            <CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/Ingress/RxValue</CONTEXT-R-PORT-REF>
            <TARGET-DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/ValueInterface/Value</TARGET-DATA-ELEMENT-REF>
          </DATA-IREF>
        </DATA-RECEIVED-EVENT>
        </EVENTS>"#)
        },
    );
    xml_edit(
        &mut sources,
        "ingress.arxml",
        |node| node.has_tag_name("RUNNABLES"),
        |xml| {
            xml.replace(
                "</RUNNABLES>",
                r#"
        <RUNNABLE-ENTITY>
          <SHORT-NAME>OnReceive</SHORT-NAME>
          <CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY>
          <SYMBOL>Ingress_OnReceive</SYMBOL>
        </RUNNABLE-ENTITY>
        </RUNNABLES>"#,
            )
        },
    );
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "Periodic10ms"),
        |xml| {
            let map = "/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping";
            format!(
                r#"{xml}
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>ReceiveValue</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{map}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{map}/RteEventIsMappedToTask</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{map}/RtePositionInTask</DEFINITION-REF><VALUE>42</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
          </PARAMETER-VALUES>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">{map}/RteEventRef</DEFINITION-REF><VALUE-REF DEST="DATA-RECEIVED-EVENT">/Application/Ingress/Behavior/ReceiveValue</VALUE-REF></ECUC-REFERENCE-VALUE>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{map}/RteMappedToTaskRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Task_Ecu</VALUE-REF></ECUC-REFERENCE-VALUE>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{map}/RteUsedOsEventRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Ev_Receive</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>"#
            )
        },
    );
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "Ev_IO"),
        |xml| {
            format!(
                "{xml}{}",
                xml.replace("Ev_IO", "Ev_Receive").replace(">4<", ">8<")
            )
        },
    );
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-REFERENCE-VALUE")
                && node
                    .children()
                    .any(|child| child.text() == Some("/Configuration/Os/Ev_IO"))
                && node
                    .ancestors()
                    .any(|owner| named(owner, "ECUC-CONTAINER-VALUE", "Task_Ecu"))
        },
        |xml| format!("{xml}{}", xml.replace("Ev_IO", "Ev_Receive")),
    );
    sources
}

/// A shared HRH receives standard and extended frames with the same numeric ID,
/// and the diagnostic response uses the largest extended ID on the same HTH.
pub(crate) fn mixed_can_sources() -> Vec<InputSource> {
    let mut sources = single_component_sources();
    for owner in ["Receive", "Transmit"] {
        parameter(&mut sources, owner, "CanIdType", "MIXED");
    }
    for (owner, prefix, old_id, id, mode, policy) in [
        (
            "RxValue",
            "CanIfRxPdu",
            "800",
            "2047",
            "STANDARD",
            "STANDARD_CAN",
        ),
        (
            "DiagRequest",
            "CanIfRxPdu",
            "1792",
            "2047",
            "EXTENDED",
            "EXTENDED_NO_FD_CAN",
        ),
        (
            "DiagResponse",
            "CanIfTxPdu",
            "1800",
            "536870911",
            "EXTENDED",
            "EXTENDED_CAN",
        ),
    ] {
        parameter(&mut sources, owner, &format!("{prefix}CanId"), id);
        parameter(&mut sources, owner, &format!("{prefix}CanIdType"), policy);
        xml_edit(
            &mut sources,
            "extract.arxml",
            |node| named(node, "CAN-FRAME-TRIGGERING", &format!("{owner}Trigger")),
            |xml| {
                xml.replace(
                    &format!("<IDENTIFIER>{old_id}</IDENTIFIER>"),
                    &format!("<IDENTIFIER>{id}</IDENTIFIER>"),
                )
                .replace(
                    "<CAN-ADDRESSING-MODE>STANDARD</CAN-ADDRESSING-MODE>",
                    &format!("<CAN-ADDRESSING-MODE>{mode}</CAN-ADDRESSING-MODE>"),
                )
            },
        );
    }
    sources
}

/// A single FD controller with a standard FD receive route and an extended FD
/// transmit route. The diagnostic transport still uses Classical CAN.
pub(crate) fn enable_can_fd(sources: &mut [InputSource], suffix: &str) {
    let definition = "/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudrateConfig/CanControllerFdBaudrateConfig";
    let parameters = [
        ("FLOAT", "CanControllerFdBaudRate", "2000.5"),
        ("BOOLEAN", "CanControllerTxBitRateSwitch", "true"),
        ("INTEGER", "CanControllerPropSeg", "1"),
        ("INTEGER", "CanControllerSeg1", "5"),
        ("INTEGER", "CanControllerSeg2", "2"),
        ("INTEGER", "CanControllerSyncJumpWidth", "1"),
    ].map(|(kind, name, value)| format!(
        r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">{definition}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#
    )).join("");
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "Baudrate")
                && node.ancestors().any(|parent| {
                    named(
                        parent,
                        "ECUC-CONTAINER-VALUE",
                        &format!("Controller{suffix}"),
                    )
                })
        },
        |xml| {
            xml.replace("</PARAMETER-VALUES>", &format!(
            r#"</PARAMETER-VALUES><SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Fd</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{definition}</DEFINITION-REF><PARAMETER-VALUES>{parameters}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE></SUB-CONTAINERS>"#
        ))
        },
    );
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", &format!("Transmit{suffix}"))
                && node.children().any(|child| {
                    child.text() == Some("/AUTOSAR/EcucDefs/Can/CanConfigSet/CanHardwareObject")
                })
        },
        |xml| {
            xml.replace("<PARAMETER-VALUES>", r#"<PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Can/CanConfigSet/CanHardwareObject/CanFdPaddingValue</DEFINITION-REF><VALUE>165</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#)
        },
    );
}

pub(crate) fn fd_can_sources() -> Vec<InputSource> {
    let mut sources = single_component_sources();
    enable_can_fd(&mut sources, "");
    parameter(&mut sources, "Transmit", "CanIdType", "MIXED");
    parameter(
        &mut sources,
        "RxValue",
        "CanIfRxPduCanIdType",
        "STANDARD_FD_CAN",
    );
    parameter(
        &mut sources,
        "TxValue",
        "CanIfTxPduCanIdType",
        "EXTENDED_FD_CAN",
    );
    for owner in ["RxValueTrigger", "TxValueTrigger"] {
        xml_edit(
            &mut sources,
            "extract.arxml",
            |node| named(node, "CAN-FRAME-TRIGGERING", owner),
            |xml| {
                let updated =
                    xml.replace("<CAN-FD-FRAME-SUPPORT>false", "<CAN-FD-FRAME-SUPPORT>true");
                if owner == "TxValueTrigger" {
                    updated.replace(
                        "<CAN-ADDRESSING-MODE>STANDARD",
                        "<CAN-ADDRESSING-MODE>EXTENDED",
                    )
                } else {
                    updated
                }
            },
        );
    }
    sources
}

/// Seals the single-component project with the reference echo application:
/// the composition fixture's `Ingress` without its removed local `Value` port.
/// Returns the project directory and its sealed closure.
pub(crate) fn single_component_project(
    root: &Path,
    target: autosar_config_core::target::BuildTarget,
) -> (std::path::PathBuf, Vec<(String, Vec<u8>)>) {
    let plan = build(&single_component_sources()).unwrap_or_else(|issues| panic!("{issues:?}"));
    single_component_project_from(root, target, &plan)
}

pub(crate) fn single_component_project_from(
    root: &Path,
    target: autosar_config_core::target::BuildTarget,
    plan: &ValidatedIntegrationPlan,
) -> (std::path::PathBuf, Vec<(String, Vec<u8>)>) {
    let project = root.join("project");
    let files = single_component_project_into(root, &project, target, plan);
    (project, files)
}

pub(crate) fn single_component_project_into(
    scratch: &Path,
    project: &Path,
    target: autosar_config_core::target::BuildTarget,
    plan: &ValidatedIntegrationPlan,
) -> Vec<(String, Vec<u8>)> {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    let fixture = std::fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/component-pipeline/applications/Ingress.c"),
    )
    .unwrap();
    let source = fixture.replace("        (void)Rte_Write_Value_Value(value);\n", "");
    assert_ne!(source, fixture);
    let application = scratch.join("Ingress.c");
    std::fs::write(&application, source).unwrap();
    let prepared = prepare_ecu_project_with_applications(
        plan,
        target,
        &[ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: application,
        }],
    )
    .unwrap_or_else(|issues| panic!("{issues:?}"));
    let files = prepared.into_files();
    write_files(project, &files);
    files
}

pub(crate) fn write_files(project: &Path, files: &[(String, Vec<u8>)]) {
    for (path, bytes) in files {
        let path = project.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
}

pub(crate) fn pipeline_operation_inputs() -> Vec<InputSource> {
    let mut sources = inputs();
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "CLIENT-SERVER-OPERATION", "Transform"),
        |original| {
            format!(
                "{original}<CLIENT-SERVER-OPERATION><SHORT-NAME>Ping</SHORT-NAME></CLIENT-SERVER-OPERATION>"
            )
        },
    );
    for (file, tag) in [
        ("process.arxml", "SERVER-COM-SPEC"),
        ("observe.arxml", "CLIENT-COM-SPEC"),
    ] {
        xml_edit(
            &mut sources,
            file,
            |node| node.tag_name().name() == tag,
            |original| format!("{original}{}", original.replace("Transform", "Ping")),
        );
    }
    for (file, tag, name) in [
        (
            "process.arxml",
            "OPERATION-INVOKED-EVENT",
            "InvokeTransform",
        ),
        ("process.arxml", "RUNNABLE-ENTITY", "ServerTransform"),
        (
            "observe.arxml",
            "SYNCHRONOUS-SERVER-CALL-POINT",
            "CallTransform",
        ),
    ] {
        xml_edit(
            &mut sources,
            file,
            |node| named(node, tag, name),
            |original| format!("{original}{}", original.replace("Transform", "Ping")),
        );
    }
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "ReadApplicationValue")
                && node
                    .ancestors()
                    .any(|ancestor| named(ancestor, "ECUC-CONTAINER-VALUE", "Process"))
        },
        |original| {
            format!(
                "{original}{}",
                original
                    .replace("ReadApplicationValue", "InvokePing")
                    .replace("InvokeTransform", "InvokePing")
            )
        },
    );
    sources
}

pub(crate) fn template_inputs() -> Vec<InputSource> {
    let scratch = Scratch::new();
    let preview = autosar_config_core::Workspace::preview_project_creation(
        &scratch.0.join("template"),
        "Template",
        "standard-ecu",
    )
    .unwrap();
    let mut sources: Vec<_> = preview
        .files
        .into_iter()
        .filter(|file| file.path.ends_with(".arxml"))
        .map(|file| InputSource::new(file.path, file.contents.into_bytes()).unwrap())
        .collect();
    sources.sort_by(|left, right| left.logical_path().cmp(right.logical_path()));
    sources
}

pub(crate) fn template_execution_variants() -> Vec<Vec<InputSource>> {
    let mut result = Vec::new();
    let mut sources = template_inputs();
    change(
        &mut sources,
        "application.arxml",
        "<PERIOD>0.01</PERIOD>",
        "<OFFSET>0.001</OFFSET><PERIOD>0.01</PERIOD>",
    );
    result.push(sources);
    for file in ["application.arxml", "services.arxml"] {
        let source = template_inputs();
        let text = std::str::from_utf8(
            source
                .iter()
                .find(|source| source.logical_path() == file)
                .unwrap()
                .bytes(),
        )
        .unwrap();
        let document = roxmltree::Document::parse(text).unwrap();
        // This helper exercises the application execution contract. Mapped BSW
        // entities have their own execution-property refusal vectors.
        let mapped: std::collections::BTreeSet<_> = document
            .descendants()
            .filter(|node| node.has_tag_name("SWC-RUNNABLE-REF"))
            .filter_map(|node| {
                node.text()
                    .and_then(|reference| reference.rsplit('/').next())
            })
            .collect();
        let names: Vec<_> = document
            .descendants()
            .filter(|node| node.tag_name().name() == "RUNNABLE-ENTITY")
            .map(|node| {
                node.children()
                    .find(|child| child.tag_name().name() == "SHORT-NAME")
                    .unwrap()
                    .text()
                    .unwrap()
                    .to_owned()
            })
            .filter(|name| !mapped.contains(name.as_str()))
            .collect();
        for name in names {
            let mut sources = template_inputs();
            xml_edit(
                &mut sources,
                file,
                |node| named(node, "RUNNABLE-ENTITY", &name),
                |original| {
                    original.replace("<CAN-BE-INVOKED-CONCURRENTLY>", "<MINIMUM-START-INTERVAL>0.001</MINIMUM-START-INTERVAL><CAN-BE-INVOKED-CONCURRENTLY>")
                },
            );
            result.push(sources);
        }
    }
    result
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
pub(crate) fn verify_production_owner(
    project: &Path,
    consumer: &Path,
    p2_star: Option<(&str, &str)>,
) {
    let output = consumer.join("pipeline-build");
    let binary = super::sealed_builds::host_batch(project, &output);
    verify_production_owner_binary(&binary, consumer, p2_star);
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
pub(crate) fn verify_production_owner_binary(
    binary: &Path,
    consumer: &Path,
    p2_star: Option<(&str, &str)>,
) {
    let logs = consumer.join("owner-logs");
    std::fs::create_dir(&logs).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&logs, std::fs::Permissions::from_mode(0o700)).unwrap();
    }
    let mut spec = autosar_config_core::execution::ProcessSpec::for_duration(
        vec![binary.as_os_str().to_owned()],
        consumer.to_path_buf(),
        vec![],
        std::time::Duration::from_secs(30),
        logs,
    )
    .unwrap();
    spec.stdin_stream = true;
    let owner = tooling::execution_owner();
    let mut process = owner.spawn(spec, None).unwrap();
    process.write_stdin(b"PROTOCOL HostBatchV2\nBEGIN 0\nRX 0 STANDARD 0 800 4 78563412\nRX 0 STANDARD 0 1792 8 0322123400000000\nCOMMIT\nBEGIN 1\nCOMMIT\nBEGIN 10\nRX 0 STANDARD 0 1792 8 0322123400000000\nCOMMIT\nBEGIN 10\nCOMMIT\nBEGIN 20\nRX 0 STANDARD 0 1792 8 0322123400000000\nCOMMIT\n").unwrap();
    if p2_star.is_some() {
        process
            .write_stdin(b"BEGIN 30\nRX 0 STANDARD 0 1792 8 0210030000000000\nCOMMIT\n")
            .unwrap();
    }
    process.close_stdin();
    let result = tooling::wait_success(process, "consumer");
    let text = std::fs::read_to_string(&result.stdout).unwrap();
    let records: Vec<_> = text
        .lines()
        .filter(|line| line.starts_with("OUT "))
        .map(|line| {
            let fields: std::collections::BTreeMap<_, _> = line
                .split_whitespace()
                .skip(1)
                .map(|field| field.split_once('=').unwrap())
                .collect();
            (
                fields["epoch"].parse::<u64>().unwrap(),
                fields["id"].parse::<u32>().unwrap(),
                fields["length"].parse::<u8>().unwrap(),
                fields["data"].to_string(),
            )
        })
        .collect();
    let mut expected = vec![
        (1, 1800, 8, "0762123400000000".into()),
        (10, 801, 4, "78563412".into()),
        (10, 1800, 8, "0762123412345678".into()),
        (20, 801, 4, "78563412".into()),
        (20, 1800, 8, "0762123412345678".into()),
    ];
    if let Some((_, wire)) = p2_star {
        expected.push((30, 801, 4, "78563412".into()));
        expected.push((30, 1800, 8, format!("0650030032{wire}00")));
    }
    assert_eq!(records, expected, "{text}");
    let receipts: Vec<_> = text
        .lines()
        .filter(|line| line.starts_with("COMMIT_OK "))
        .map(|line| {
            line.split_whitespace()
                .find_map(|field| field.strip_prefix("epoch="))
                .unwrap()
                .parse::<u64>()
                .unwrap()
        })
        .collect();
    let mut expected_receipts = vec![0, 1, 10, 10, 20];
    if p2_star.is_some() {
        expected_receipts.push(30);
    }
    assert_eq!(receipts, expected_receipts, "{text}");
    assert!(
        !text
            .lines()
            .any(|line| line.starts_with("REJECT ") || line.starts_with("COMMIT_ERROR ")),
        "{text}"
    );
    assert_eq!(
        std::fs::read(&result.stderr).unwrap(),
        b"COM_TX_REJECT_END count=0\n",
        "{result:?}"
    );
}

pub(crate) fn native_delivery_target() -> autosar_config_core::target::BuildTarget {
    if cfg!(windows) {
        autosar_config_core::target::BuildTarget::WindowsX64ControlledV1
    } else {
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1
    }
}

/// Handoff validation rejections checked by the workbench importer.
pub(crate) const HANDOFF_FORGERIES: [(&str, &str); 4] = [
    ("application", "mapped_snapshot_changed"),
    ("profile", "native_identity_unsupported"),
    ("format", "handoff_format_unsupported"),
    ("manifest-version", "format_version_unsupported"),
];

/// Generates `case` of [`HANDOFF_FORGERIES`] under `scratch`.
pub(crate) fn forged_handoff(
    case: &str,
    workspace: &autosar_config_core::Workspace,
    plan: &ValidatedIntegrationPlan,
    scratch: &Path,
) -> std::path::PathBuf {
    use autosar_config_core::prepared::prepare_ecu_project_for_workspace;
    let package = scratch.join(case);
    let prepared =
        prepare_ecu_project_for_workspace(workspace, plan, native_delivery_target(), true).unwrap();
    prepared.generate(&package).unwrap();
    match case {
        "application" => {
            let mut bytes = std::fs::read(package.join("app/Process/Process.c")).unwrap();
            bytes.extend_from_slice(b"\n/* altered snapshot */\n");
            std::fs::write(package.join("app/Process/Process.c"), bytes).unwrap();
        }
        "manifest-version" => {
            let path = package.join("inputs/workbench-project.json");
            let mut manifest: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            manifest["formatVersion"] = 99.into();
            std::fs::write(&path, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();
        }
        "profile" | "format" => {
            let path = package.join("meta/handoff.json");
            let mut metadata: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            if case == "format" {
                metadata["format"] = "autosar-workbench-handoff-v99".into();
            } else {
                metadata["profileId"] = "unrecognized-profile".into();
            }
            std::fs::write(path, serde_json::to_vec_pretty(&metadata).unwrap()).unwrap();
        }
        _ => unreachable!(),
    }
    package
}

/// Ordinary application C/S: two providers share runnables and differ only in port constants.
pub(crate) fn typed_operation_inputs() -> Vec<InputSource> {
    let mut sources = pipeline_operation_inputs();
    for kind in ["SW-BASE-TYPE", "IMPLEMENTATION-DATA-TYPE"] {
        xml_edit(
            &mut sources,
            "types.arxml",
            |node| {
                named(
                    node,
                    kind,
                    if kind == "SW-BASE-TYPE" {
                        "Base_uint8"
                    } else {
                        "uint8"
                    },
                )
            },
            |original| {
                format!(
                    "{original}{}",
                    original
                        .replace("uint8", "boolean")
                        .replace("<BASE-TYPE-ENCODING>NONE", "<BASE-TYPE-ENCODING>BOOLEAN")
                )
            },
        );
    }
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "CLIENT-SERVER-INTERFACE", "ScalarService"),
        |original| {
            let mut text = original.to_owned();
            for (operation, errors) in [
                ("Transform", &["E_OK", "Busy", "Denied"][..]),
                ("Ping", &["E_OK"][..]),
            ] {
                let document = roxmltree::Document::parse(&text).unwrap();
                let node = document
                    .descendants()
                    .find(|node| named(*node, "CLIENT-SERVER-OPERATION", operation))
                    .unwrap();
                let range = node.range();
                let body = &text[range.clone()];
                let refs = errors
                    .iter()
                    .map(|error| {
                        format!(
                            "<POSSIBLE-ERROR-REF DEST=\"APPLICATION-ERROR\">\
                        /Types/ScalarService/{error}</POSSIBLE-ERROR-REF>"
                        )
                    })
                    .collect::<String>();
                let replacement = body.replace(
                    "</CLIENT-SERVER-OPERATION>",
                    &format!(
                        "<POSSIBLE-ERROR-REFS>{refs}</POSSIBLE-ERROR-REFS>\
                    </CLIENT-SERVER-OPERATION>"
                    ),
                );
                text.replace_range(range, &replacement);
            }
            let errors = [("E_OK", 0), ("Busy", 7), ("Denied", 63)]
                .iter()
                .map(|(name, code)| {
                    format!(
                        "<APPLICATION-ERROR>\
                    <SHORT-NAME>{name}</SHORT-NAME>\
                    <ERROR-CODE>{code}</ERROR-CODE>\
                    </APPLICATION-ERROR>"
                    )
                })
                .collect::<String>();
            text.replace(
                "</CLIENT-SERVER-INTERFACE>",
                &format!("<POSSIBLE-ERRORS>{errors}</POSSIBLE-ERRORS></CLIENT-SERVER-INTERFACE>"),
            )
        },
    );
    for (name, datatype) in [("Input", "uint8"), ("State", "boolean")] {
        xml_edit(
            &mut sources,
            "types.arxml",
            |node| named(node, "ARGUMENT-DATA-PROTOTYPE", name),
            |original| {
                original
                    .replace("/Types/ApplicationUint32", &format!("/Types/{datatype}"))
                    .replace(
                        r#"DEST="APPLICATION-PRIMITIVE-DATA-TYPE""#,
                        r#"DEST="IMPLEMENTATION-DATA-TYPE""#,
                    )
            },
        );
    }
    for (file, tag) in [
        ("process.arxml", "P-PORT-PROTOTYPE"),
        ("observe.arxml", "R-PORT-PROTOTYPE"),
    ] {
        xml_edit(
            &mut sources,
            file,
            |node| named(node, tag, "ResultService"),
            |original| {
                format!(
                    "{original}{}",
                    original.replace("ResultService", "OtherService")
                )
            },
        );
    }
    for operation in ["Transform", "Ping"] {
        xml_edit(
            &mut sources,
            "process.arxml",
            |node| {
                named(
                    node,
                    "OPERATION-INVOKED-EVENT",
                    &format!("Invoke{operation}"),
                )
            },
            |original| {
                format!(
                    "{original}{}",
                    original
                        .replace(
                            &format!("<SHORT-NAME>Invoke{operation}"),
                            &format!("<SHORT-NAME>Other{operation}")
                        )
                        .replace("/Process/ResultService", "/Process/OtherService")
                )
            },
        );
        xml_edit(
            &mut sources,
            "observe.arxml",
            |node| {
                named(
                    node,
                    "SYNCHRONOUS-SERVER-CALL-POINT",
                    &format!("Call{operation}"),
                )
            },
            |original| {
                format!(
                    "{original}{}",
                    original
                        .replace(
                            &format!("<SHORT-NAME>Call{operation}"),
                            &format!("<SHORT-NAME>Other{operation}")
                        )
                        .replace("/Observe/ResultService", "/Observe/OtherService")
                )
            },
        );
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| {
                named(
                    node,
                    "ECUC-CONTAINER-VALUE",
                    if operation == "Transform" {
                        "ReadApplicationValue"
                    } else {
                        "InvokePing"
                    },
                ) && node
                    .ancestors()
                    .any(|node| named(node, "ECUC-CONTAINER-VALUE", "Process"))
            },
            |original| {
                format!(
                    "{original}{}",
                    original
                        .replace(
                            if operation == "Transform" {
                                "ReadApplicationValue"
                            } else {
                                "InvokePing"
                            },
                            &format!("Other{operation}")
                        )
                        .replace(
                            &format!("/Invoke{operation}"),
                            &format!("/Other{operation}")
                        )
                )
            },
        );
    }
    xml_edit(
        &mut sources,
        "composition.arxml",
        |node| named(node, "ASSEMBLY-SW-CONNECTOR", "Scalar"),
        |original| {
            format!(
                "{original}{}",
                original
                    .replace("<SHORT-NAME>Scalar", "<SHORT-NAME>OtherScalar")
                    .replace("ResultService", "OtherService")
            )
        },
    );
    let bindings = [("ResultService", 0, 13), ("OtherService", 1, 29)];
    let options = bindings
        .iter()
        .map(|(port, slot, bias)| {
            let args = [slot, bias]
                .iter()
                .map(|value| {
                    format!(
                        "<PORT-DEFINED-ARGUMENT-VALUE>\
                    <VALUE>\
                    <NUMERICAL-VALUE-SPECIFICATION>\
                    <VALUE>{value}</VALUE>\
                    </NUMERICAL-VALUE-SPECIFICATION>\
                    </VALUE>\
                    <VALUE-TYPE-TREF DEST=\"IMPLEMENTATION-DATA-TYPE\">\
                    /Types/uint8</VALUE-TYPE-TREF>\
                    </PORT-DEFINED-ARGUMENT-VALUE>"
                    )
                })
                .collect::<String>();
            format!(
                "<PORT-API-OPTION>\
                    <ENABLE-TAKE-ADDRESS>false</ENABLE-TAKE-ADDRESS>\
                    <INDIRECT-API>false</INDIRECT-API>\
                    <PORT-ARG-VALUES>{args}</PORT-ARG-VALUES>\
                    <PORT-REF DEST=\"P-PORT-PROTOTYPE\">/Application/Process/{port}</PORT-REF>\
                    </PORT-API-OPTION>"
            )
        })
        .collect::<String>();
    change(
        &mut sources,
        "process.arxml",
        "<RUNNABLES>",
        &format!("<PORT-API-OPTIONS>{options}</PORT-API-OPTIONS><RUNNABLES>"),
    );
    sources
}

/// Ordinary, differently named C/S operation explicitly mapped to a selected BSW producer.
pub(crate) fn mapped_operation_inputs() -> Vec<InputSource> {
    let mut sources = pipeline_operation_inputs();
    replace_all(
        &mut sources,
        "DEST=\"APPLICATION-SW-COMPONENT-TYPE\">/Application/Process",
        "DEST=\"SERVICE-SW-COMPONENT-TYPE\">/Application/Process",
    );
    xml_edit(
        &mut sources,
        "process.arxml",
        |node| named(node, "APPLICATION-SW-COMPONENT-TYPE", "Process"),
        |text| {
            text.replace("APPLICATION-SW-COMPONENT-TYPE", "SERVICE-SW-COMPONENT-TYPE")
                .replace(
                    "<SYMBOL>Process_Ping</SYMBOL>",
                    "<SYMBOL>Can_MainFunction_Wakeup</SYMBOL>",
                )
        },
    );
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "CLIENT-SERVER-INTERFACE", "ScalarService"),
        |text| {
            text.replace(
                "<IS-SERVICE>false</IS-SERVICE>",
                "<IS-SERVICE>true</IS-SERVICE>",
            )
        },
    );
    change(
        &mut sources,
        "process.arxml",
        "</ELEMENTS>",
        r#"
<SWC-BSW-MAPPING><SHORT-NAME>DevicePollingMapping</SHORT-NAME>
<BSW-BEHAVIOR-REF DEST="BSW-INTERNAL-BEHAVIOR">/AUTOSAR_Can/Can/Behavior</BSW-BEHAVIOR-REF>
<RUNNABLE-MAPPINGS><SWC-BSW-RUNNABLE-MAPPING>
<BSW-ENTITY-REF DEST="BSW-SCHEDULABLE-ENTITY">/AUTOSAR_Can/Can/Behavior/Can_MainFunction_Wakeup_Entity</BSW-ENTITY-REF>
<SWC-RUNNABLE-REF DEST="RUNNABLE-ENTITY">/Application/Process/Behavior/ServerPing</SWC-RUNNABLE-REF>
</SWC-BSW-RUNNABLE-MAPPING></RUNNABLE-MAPPINGS>
<SWC-BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/Application/Process/Behavior</SWC-BEHAVIOR-REF>
</SWC-BSW-MAPPING>
<SWC-IMPLEMENTATION><SHORT-NAME>DevicePollingImplementation</SHORT-NAME><PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE>
<BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/Application/Process/Behavior</BEHAVIOR-REF></SWC-IMPLEMENTATION>
</ELEMENTS>"#,
    );
    sources
}

/// The same module exposes a second behavior that its C implementation does not select.
pub(crate) fn unselected_bsw_behavior_inputs() -> Vec<InputSource> {
    let mut sources = mapped_operation_inputs();
    xml_edit(
        &mut sources,
        "bsw.arxml",
        |node| named(node, "BSW-MODULE-DESCRIPTION", "Can"),
        |text| {
            text.replace(
                "</INTERNAL-BEHAVIORS>",
                r#"<BSW-INTERNAL-BEHAVIOR><SHORT-NAME>Unselected</SHORT-NAME>
<ENTITYS><BSW-SCHEDULABLE-ENTITY><SHORT-NAME>Alternate</SHORT-NAME>
<IMPLEMENTED-ENTRY-REF DEST="BSW-MODULE-ENTRY">/AUTOSAR_Can/BswModuleEntrys/Can_MainFunction_Wakeup</IMPLEMENTED-ENTRY-REF>
</BSW-SCHEDULABLE-ENTITY></ENTITYS></BSW-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS>"#,
            )
        },
    );
    change(
        &mut sources,
        "process.arxml",
        "/AUTOSAR_Can/Can/Behavior</BSW-BEHAVIOR-REF>",
        "/AUTOSAR_Can/Can/Unselected</BSW-BEHAVIOR-REF>",
    );
    change(
        &mut sources,
        "process.arxml",
        "/AUTOSAR_Can/Can/Behavior/Can_MainFunction_Wakeup_Entity",
        "/AUTOSAR_Can/Can/Unselected/Alternate",
    );
    sources
}

/// The source module identity changes while the fixed producer and symbols stay Can.
pub(crate) fn renamed_bsw_module_inputs() -> Vec<InputSource> {
    let mut sources = mapped_operation_inputs();
    xml_edit(
        &mut sources,
        "bsw.arxml",
        |node| named(node, "BSW-MODULE-DESCRIPTION", "Can"),
        |text| {
            text.replacen(
                "<SHORT-NAME>Can</SHORT-NAME>",
                "<SHORT-NAME>AlternateCan</SHORT-NAME>",
                1,
            )
        },
    );
    replace_all(
        &mut sources,
        "/AUTOSAR_Can/Can/",
        "/AUTOSAR_Can/AlternateCan/",
    );
    sources
}

pub(crate) fn mapped_counter_operation_inputs() -> Vec<InputSource> {
    let mut sources = mapped_operation_inputs();
    for (before, after) in [
        (
            "/AUTOSAR_Can/Can/Behavior</BSW-BEHAVIOR-REF>",
            "/AUTOSAR_Os/Os/Behavior</BSW-BEHAVIOR-REF>",
        ),
        (
            "DEST=\"BSW-SCHEDULABLE-ENTITY\">/AUTOSAR_Can/Can/Behavior/Can_MainFunction_Wakeup_Entity",
            "DEST=\"BSW-CALLED-ENTITY\">/AUTOSAR_Os/Os/Behavior/ReadTicks",
        ),
        (
            "<SYMBOL>Can_MainFunction_Wakeup</SYMBOL>",
            "<SYMBOL>GetCounterValue</SYMBOL>",
        ),
    ] {
        change(&mut sources, "process.arxml", before, after);
    }
    xml_edit(
        &mut sources,
        "process.arxml",
        |node| named(node, "RUNNABLE-ENTITY", "ServerPing"),
        |text| {
            text.replace(
                "<CAN-BE-INVOKED-CONCURRENTLY>false",
                "<CAN-BE-INVOKED-CONCURRENTLY>true",
            )
        },
    );
    for (tag, name) in [
        ("SW-BASE-TYPE", "Base_uint32"),
        ("IMPLEMENTATION-DATA-TYPE", "uint32"),
    ] {
        xml_edit(
            &mut sources,
            "types.arxml",
            |node| named(node, tag, name),
            |text| {
                format!(
                    "{text}{}",
                    text.replace("uint32", "uint64").replace(">32<", ">64<")
                )
            },
        );
    }
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "CLIENT-SERVER-OPERATION", "Ping"),
        |_| {
            r#"<CLIENT-SERVER-OPERATION><SHORT-NAME>Ping</SHORT-NAME><ARGUMENTS>
<ARGUMENT-DATA-PROTOTYPE><SHORT-NAME>Handle</SHORT-NAME><TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint32</TYPE-TREF><DIRECTION>IN</DIRECTION></ARGUMENT-DATA-PROTOTYPE>
<ARGUMENT-DATA-PROTOTYPE><SHORT-NAME>Reading</SHORT-NAME><TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint64</TYPE-TREF><DIRECTION>OUT</DIRECTION></ARGUMENT-DATA-PROTOTYPE>
</ARGUMENTS><POSSIBLE-ERROR-REFS><POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/Types/ScalarService/E_OK</POSSIBLE-ERROR-REF></POSSIBLE-ERROR-REFS></CLIENT-SERVER-OPERATION>"#.into()
        },
    );
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "CLIENT-SERVER-INTERFACE", "ScalarService"),
        |text| {
            text.replace("</CLIENT-SERVER-INTERFACE>", "<POSSIBLE-ERRORS><APPLICATION-ERROR><SHORT-NAME>E_OK</SHORT-NAME><ERROR-CODE>0</ERROR-CODE></APPLICATION-ERROR></POSSIBLE-ERRORS></CLIENT-SERVER-INTERFACE>")
        },
    );
    let native = r#"<AR-PACKAGE><SHORT-NAME>AUTOSAR_Os</SHORT-NAME><ELEMENTS>
<SW-BASE-TYPE><SHORT-NAME>NativeStatus</SHORT-NAME><CATEGORY>FIXED_LENGTH</CATEGORY><BASE-TYPE-SIZE>8</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>NONE</BASE-TYPE-ENCODING><NATIVE-DECLARATION>StatusType</NATIVE-DECLARATION></SW-BASE-TYPE>
<SW-BASE-TYPE><SHORT-NAME>NativeCounter</SHORT-NAME><CATEGORY>FIXED_LENGTH</CATEGORY><BASE-TYPE-SIZE>32</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>NONE</BASE-TYPE-ENCODING><NATIVE-DECLARATION>CounterType</NATIVE-DECLARATION></SW-BASE-TYPE>
<SW-BASE-TYPE><SHORT-NAME>NativeTicks</SHORT-NAME><CATEGORY>FIXED_LENGTH</CATEGORY><BASE-TYPE-SIZE>64</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>NONE</BASE-TYPE-ENCODING><NATIVE-DECLARATION>TickRefType</NATIVE-DECLARATION></SW-BASE-TYPE>
<BSW-MODULE-DESCRIPTION><SHORT-NAME>Os</SHORT-NAME><CATEGORY>BSW_MODULE</CATEGORY><IMPLEMENTED-ENTRYS><BSW-MODULE-ENTRY-REF-CONDITIONAL><BSW-MODULE-ENTRY-REF DEST="BSW-MODULE-ENTRY">/AUTOSAR_Os/BswModuleEntrys/GetCounterValue</BSW-MODULE-ENTRY-REF></BSW-MODULE-ENTRY-REF-CONDITIONAL></IMPLEMENTED-ENTRYS><MODULE-ID>1</MODULE-ID><INTERNAL-BEHAVIORS><BSW-INTERNAL-BEHAVIOR><SHORT-NAME>Behavior</SHORT-NAME><ENTITYS><BSW-CALLED-ENTITY><SHORT-NAME>ReadTicks</SHORT-NAME><IMPLEMENTED-ENTRY-REF DEST="BSW-MODULE-ENTRY">/AUTOSAR_Os/BswModuleEntrys/GetCounterValue</IMPLEMENTED-ENTRY-REF></BSW-CALLED-ENTITY></ENTITYS></BSW-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS></BSW-MODULE-DESCRIPTION>
<BSW-IMPLEMENTATION><SHORT-NAME>CounterImplementation</SHORT-NAME><PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE><BEHAVIOR-REF DEST="BSW-INTERNAL-BEHAVIOR">/AUTOSAR_Os/Os/Behavior</BEHAVIOR-REF></BSW-IMPLEMENTATION>
</ELEMENTS><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>BswModuleEntrys</SHORT-NAME><ELEMENTS>
<BSW-MODULE-ENTRY><SHORT-NAME>GetCounterValue</SHORT-NAME><IS-REENTRANT>true</IS-REENTRANT><IS-SYNCHRONOUS>true</IS-SYNCHRONOUS><CALL-TYPE>REGULAR</CALL-TYPE><EXECUTION-CONTEXT>UNSPECIFIED</EXECUTION-CONTEXT><SW-SERVICE-IMPL-POLICY>STANDARD</SW-SERVICE-IMPL-POLICY><BSW-ENTRY-KIND>CONCRETE</BSW-ENTRY-KIND>
<RETURN-TYPE><SHORT-NAME>Result</SHORT-NAME><SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">/AUTOSAR_Os/NativeStatus</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS></RETURN-TYPE><ARGUMENTS>
<SW-SERVICE-ARG><SHORT-NAME>CounterID</SHORT-NAME><DIRECTION>IN</DIRECTION><SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">/AUTOSAR_Os/NativeCounter</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS></SW-SERVICE-ARG>
<SW-SERVICE-ARG><SHORT-NAME>Value</SHORT-NAME><DIRECTION>OUT</DIRECTION><SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">/AUTOSAR_Os/NativeTicks</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS></SW-SERVICE-ARG></ARGUMENTS></BSW-MODULE-ENTRY>
</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AR-PACKAGE>"#;
    sources.push(InputSource::new("counter-binding.arxml", format!("<AUTOSAR xmlns=\"http://autosar.org/schema/r4.0\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:schemaLocation=\"http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd\"><AR-PACKAGES>{native}</AR-PACKAGES></AUTOSAR>").into_bytes()).unwrap());
    sources
}

pub(crate) fn prepared_typed_pipeline(
    plan: &ValidatedIntegrationPlan,
    target: autosar_config_core::target::BuildTarget,
) -> autosar_config_core::PreparedProject<'static> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let applications: Vec<_> = plan
        .application_slot_descriptors()
        .unwrap()
        .iter()
        .map(|slot| {
            let name = slot.source_paths[0].rsplit('/').next().unwrap();
            let directory = if matches!(name, "Process.c" | "Observe.c") {
                "tests/fixtures/component-pipeline/typed-applications"
            } else {
                "tests/fixtures/component-pipeline/applications"
            };
            autosar_config_core::ApplicationSource {
                component_instance: slot
                    .producer_slot
                    .strip_prefix("singlecore-ecu-v1:")
                    .unwrap()
                    .into(),
                path: root.join(directory).join(name),
            }
        })
        .collect();
    autosar_config_core::prepare_ecu_project_with_applications(plan, target, &applications).unwrap()
}

/// Application client of the standard Dcm service, using the production service description.
pub(crate) fn dcm_service_inputs() -> Vec<InputSource> {
    let mut sources = inputs();
    let mut specs = String::new();
    let mut calls = String::new();
    for operation in [
        "GetSecurityLevel",
        "GetSesCtrlType",
        "ResetToDefaultSession",
        "SetActiveDiagnostic",
    ] {
        specs.push_str(&format!(
            "<CLIENT-COM-SPEC><OPERATION-REF DEST=\"CLIENT-SERVER-OPERATION\">/Services/DCMServices/{operation}</OPERATION-REF></CLIENT-COM-SPEC>"
        ));
        calls.push_str(&format!(
            "<SYNCHRONOUS-SERVER-CALL-POINT><SHORT-NAME>Call{operation}</SHORT-NAME><OPERATION-IREF><CONTEXT-R-PORT-REF DEST=\"R-PORT-PROTOTYPE\">/Application/Observe/Diagnostics</CONTEXT-R-PORT-REF><TARGET-REQUIRED-OPERATION-REF DEST=\"CLIENT-SERVER-OPERATION\">/Services/DCMServices/{operation}</TARGET-REQUIRED-OPERATION-REF></OPERATION-IREF></SYNCHRONOUS-SERVER-CALL-POINT>"
        ));
    }
    change(
        &mut sources,
        "observe.arxml",
        "</PORTS>",
        &format!(
            "<R-PORT-PROTOTYPE><SHORT-NAME>Diagnostics</SHORT-NAME><REQUIRED-COM-SPECS>{specs}</REQUIRED-COM-SPECS><REQUIRED-INTERFACE-TREF DEST=\"CLIENT-SERVER-INTERFACE\">/Services/DCMServices</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE></PORTS>"
        ),
    );
    change(
        &mut sources,
        "observe.arxml",
        "</SERVER-CALL-POINTS>",
        &format!("{calls}</SERVER-CALL-POINTS>"),
    );
    change(
        &mut sources,
        "composition.arxml",
        "</CONNECTORS>",
        r#"
<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>DcmServicesConnection</SHORT-NAME>
<PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/DcmService</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">/Services/DcmService/DCMServices</TARGET-P-PORT-REF></PROVIDER-IREF>
<REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/ObserveInstance</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/Observe/Diagnostics</TARGET-R-PORT-REF></REQUESTER-IREF>
</ASSEMBLY-SW-CONNECTOR></CONNECTORS>"#,
    );
    sources
}

/// Adds the second configured ComM user and its service, mode and scheduling producers.
pub(crate) fn add_second_comm_user(sources: &mut [InputSource]) {
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "HostUser"),
        |text| {
            format!(
                "{text}{}",
                text.replace("HostUser", "SecondUser")
                    .replace("<VALUE>0</VALUE>", "<VALUE>43</VALUE>")
            )
        },
    );
    for (tag, name) in [
        ("P-PORT-PROTOTYPE", "UR_HostUser"),
        ("P-PORT-PROTOTYPE", "UM_HostUser"),
    ] {
        xml_edit(
            sources,
            "services.arxml",
            |node| named(node, tag, name),
            |text| format!("{text}{}", text.replace("HostUser", "SecondUser")),
        );
    }
    xml_edit(
        sources,
        "services.arxml",
        |node| {
            node.has_tag_name("PORT-API-OPTION")
                && node
                    .descendants()
                    .any(|n| n.text() == Some("/Services/ComMService/UR_HostUser"))
        },
        |text| {
            format!(
                "{text}{}",
                text.replace("HostUser", "SecondUser")
                    .replace("<VALUE>0</VALUE>", "<VALUE>43</VALUE>")
            )
        },
    );
    for operation in [
        "GetCurrentComMode",
        "GetCurrentPNCComMode",
        "GetMaxComMode",
        "GetRequestedComMode",
        "RequestComMode",
    ] {
        xml_edit(
            sources,
            "services.arxml",
            |node| {
                named(
                    node,
                    "OPERATION-INVOKED-EVENT",
                    &format!("Invoke{operation}"),
                ) && node
                    .descendants()
                    .any(|n| n.text() == Some("/Services/ComMService/UR_HostUser"))
            },
            |text| {
                format!(
                    "{text}{}",
                    text.replace("HostUser", "SecondUser")
                        .replace(&format!("Invoke{operation}"), &format!("Second{operation}"))
                )
            },
        );
        xml_edit(
            sources,
            "ecuc.arxml",
            |node| {
                node.has_tag_name("ECUC-CONTAINER-VALUE")
                    && node.children().any(|child| {
                        child.has_tag_name("DEFINITION-REF")
                            && child
                                .text()
                                .is_some_and(|value| value.ends_with("/RteEventToTaskMapping"))
                    })
                    && node.descendants().any(|child| {
                        child.text()
                            == Some(
                                format!("/Services/ComMService/Behavior/Invoke{operation}")
                                    .as_str(),
                            )
                    })
            },
            |text| {
                format!(
                    "{text}{}",
                    text.replace(&format!("Invoke{operation}"), &format!("Second{operation}"))
                        .replacen("<SHORT-NAME>", "<SHORT-NAME>Second", 1)
                )
            },
        );
    }
    xml_edit(
        sources,
        "bsw.arxml",
        |node| named(node, "MODE-DECLARATION-GROUP-PROTOTYPE", "UM_HostUser"),
        |text| format!("{text}{}", text.replace("HostUser", "SecondUser")),
    );
    xml_edit(
        sources,
        "bsw.arxml",
        |node| {
            node.has_tag_name("MODE-DECLARATION-GROUP-PROTOTYPE-REF-CONDITIONAL")
                && node
                    .descendants()
                    .any(|n| n.text() == Some("/AUTOSAR_ComM/ComM/UM_HostUser"))
        },
        |text| format!("{text}{}", text.replace("HostUser", "SecondUser")),
    );
    xml_edit(
        sources,
        "services.arxml",
        |node| {
            node.has_tag_name("SWC-BSW-SYNCHRONIZED-MODE-GROUP-PROTOTYPE")
                && node
                    .descendants()
                    .any(|n| n.text() == Some("/AUTOSAR_ComM/ComM/UM_HostUser"))
        },
        |text| format!("{text}{}", text.replace("HostUser", "SecondUser")),
    );
}

/// Two ComM users with distinct handles and application request/mode clients.
pub(crate) fn comm_service_inputs() -> Vec<InputSource> {
    let mut sources = inputs();
    add_second_comm_user(&mut sources);
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "User")
                && node
                    .descendants()
                    .any(|n| n.text() == Some("/Configuration/ComM/Config/HostUser"))
        },
        |text| {
            format!(
                "{text}{}",
                text.replace("HostUser", "SecondUser").replace(
                    "<SHORT-NAME>User</SHORT-NAME>",
                    "<SHORT-NAME>Second</SHORT-NAME>"
                )
            )
        },
    );
    for user in ["HostUser", "SecondUser"] {
        let mut calls = String::new();
        let mut specs = String::new();
        for operation in [
            "GetCurrentComMode",
            "GetCurrentPNCComMode",
            "GetMaxComMode",
            "GetRequestedComMode",
            "RequestComMode",
        ] {
            specs.push_str(&format!(r#"<CLIENT-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">/Services/ComM_UserRequest/{operation}</OPERATION-REF></CLIENT-COM-SPEC>"#));
            calls.push_str(&format!(r#"<SYNCHRONOUS-SERVER-CALL-POINT>
<SHORT-NAME>{user}{operation}</SHORT-NAME><OPERATION-IREF>
<CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/Observe/{user}</CONTEXT-R-PORT-REF>
<TARGET-REQUIRED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">/Services/ComM_UserRequest/{operation}</TARGET-REQUIRED-OPERATION-REF>
</OPERATION-IREF></SYNCHRONOUS-SERVER-CALL-POINT>"#));
        }
        change(
            &mut sources,
            "observe.arxml",
            "</SERVER-CALL-POINTS>",
            &format!("{calls}</SERVER-CALL-POINTS>"),
        );
        let ports = format!(
            r#"<R-PORT-PROTOTYPE><SHORT-NAME>{user}</SHORT-NAME>
<REQUIRED-COM-SPECS>{specs}</REQUIRED-COM-SPECS>
<REQUIRED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/Services/ComM_UserRequest</REQUIRED-INTERFACE-TREF>
</R-PORT-PROTOTYPE><R-PORT-PROTOTYPE><SHORT-NAME>Mode{user}</SHORT-NAME>
<REQUIRED-INTERFACE-TREF DEST="MODE-SWITCH-INTERFACE">/Services/ComM_CurrentMode</REQUIRED-INTERFACE-TREF>
</R-PORT-PROTOTYPE>"#
        );
        change(
            &mut sources,
            "observe.arxml",
            "</PORTS>",
            &format!("{ports}</PORTS>"),
        );
        let point = format!(
            r#"<MODE-ACCESS-POINT><IDENT><SHORT-NAME>Read{user}</SHORT-NAME></IDENT>
<MODE-GROUP-IREF><R-MODE-GROUP-IN-ATOMIC-SWC-INSTANCE-REF>
<CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/Observe/Mode{user}</CONTEXT-R-PORT-REF>
<TARGET-MODE-GROUP-REF DEST="MODE-DECLARATION-GROUP-PROTOTYPE">/Services/ComM_CurrentMode/currentMode</TARGET-MODE-GROUP-REF>
</R-MODE-GROUP-IN-ATOMIC-SWC-INSTANCE-REF></MODE-GROUP-IREF></MODE-ACCESS-POINT>"#
        );
        if user == "HostUser" {
            change(
                &mut sources,
                "observe.arxml",
                "<SERVER-CALL-POINTS>",
                &format!("<MODE-ACCESS-POINTS>{point}</MODE-ACCESS-POINTS><SERVER-CALL-POINTS>"),
            );
        } else {
            change(
                &mut sources,
                "observe.arxml",
                "</MODE-ACCESS-POINTS>",
                &format!("{point}</MODE-ACCESS-POINTS>"),
            );
        }
        for (provider, requester) in [
            (format!("UR_{user}"), user.to_owned()),
            (format!("UM_{user}"), format!("Mode{user}")),
        ] {
            let connector = format!(
                r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>{provider}</SHORT-NAME>
<PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/ComMService</CONTEXT-COMPONENT-REF>
<TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">/Services/ComMService/{provider}</TARGET-P-PORT-REF></PROVIDER-IREF>
<REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/ObserveInstance</CONTEXT-COMPONENT-REF>
<TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/Observe/{requester}</TARGET-R-PORT-REF></REQUESTER-IREF>
</ASSEMBLY-SW-CONNECTOR>"#
            );
            change(
                &mut sources,
                "composition.arxml",
                "</CONNECTORS>",
                &format!("{connector}</CONNECTORS>"),
            );
        }
    }
    sources
}

/// Two synchronized publisher instances, with two readers on the first publisher.
pub(crate) fn mode_binding_inputs() -> Vec<InputSource> {
    let mut sources = inputs();
    for (before, after) in [
        (
            "<APPLICATION-SW-COMPONENT-TYPE>",
            "<SERVICE-SW-COMPONENT-TYPE>",
        ),
        (
            "</APPLICATION-SW-COMPONENT-TYPE>",
            "</SERVICE-SW-COMPONENT-TYPE>",
        ),
    ] {
        change(&mut sources, "process.arxml", before, after);
    }
    change(
        &mut sources,
        "composition.arxml",
        "DEST=\"APPLICATION-SW-COMPONENT-TYPE\">/Application/Process",
        "DEST=\"SERVICE-SW-COMPONENT-TYPE\">/Application/Process",
    );
    change(
        &mut sources,
        "process.arxml",
        "</ELEMENTS>",
        r#"<SWC-IMPLEMENTATION><SHORT-NAME>PowerImplementation</SHORT-NAME><PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE><SW-VERSION>1.0.0</SW-VERSION><BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/Application/Process/Behavior</BEHAVIOR-REF></SWC-IMPLEMENTATION></ELEMENTS>"#,
    );
    change(
        &mut sources,
        "types.arxml",
        "</ELEMENTS>",
        r#"
<MODE-DECLARATION-GROUP><SHORT-NAME>PowerState</SHORT-NAME><CATEGORY>EXPLICIT_ORDER</CATEGORY><INITIAL-MODE-REF DEST="MODE-DECLARATION">/Types/PowerState/Idle</INITIAL-MODE-REF><MODE-DECLARATIONS><MODE-DECLARATION><SHORT-NAME>Idle</SHORT-NAME><VALUE>3</VALUE></MODE-DECLARATION><MODE-DECLARATION><SHORT-NAME>Active</SHORT-NAME><VALUE>7</VALUE></MODE-DECLARATION></MODE-DECLARATIONS><ON-TRANSITION-VALUE>255</ON-TRANSITION-VALUE></MODE-DECLARATION-GROUP>
<MODE-SWITCH-INTERFACE><SHORT-NAME>PowerInterface</SHORT-NAME><IS-SERVICE>true</IS-SERVICE><MODE-GROUP><SHORT-NAME>Mode</SHORT-NAME><TYPE-TREF DEST="MODE-DECLARATION-GROUP">/Types/PowerState</TYPE-TREF></MODE-GROUP></MODE-SWITCH-INTERFACE>
</ELEMENTS>"#,
    );
    let ports = ["Primary", "Secondary"].map(|name| format!(r#"<P-PORT-PROTOTYPE><SHORT-NAME>{name}</SHORT-NAME><PROVIDED-COM-SPECS><MODE-SWITCH-SENDER-COM-SPEC><ENHANCED-MODE-API>false</ENHANCED-MODE-API><MODE-GROUP-REF DEST="MODE-DECLARATION-GROUP-PROTOTYPE">/Types/PowerInterface/Mode</MODE-GROUP-REF></MODE-SWITCH-SENDER-COM-SPEC></PROVIDED-COM-SPECS><PROVIDED-INTERFACE-TREF DEST="MODE-SWITCH-INTERFACE">/Types/PowerInterface</PROVIDED-INTERFACE-TREF></P-PORT-PROTOTYPE>"#)).join("");
    change(
        &mut sources,
        "process.arxml",
        "</PORTS>",
        &format!("{ports}</PORTS>"),
    );
    let groups = ["Primary", "Secondary"].map(|name| format!(r#"<MODE-DECLARATION-GROUP-PROTOTYPE><SHORT-NAME>{name}</SHORT-NAME><TYPE-TREF DEST="MODE-DECLARATION-GROUP">/Types/PowerState</TYPE-TREF></MODE-DECLARATION-GROUP-PROTOTYPE>"#)).join("");
    xml_edit(
        &mut sources,
        "bsw.arxml",
        |node| named(node, "BSW-MODULE-DESCRIPTION", "ComM"),
        |text| {
            text.replace(
                "</PROVIDED-MODE-GROUPS>",
                &format!("{groups}</PROVIDED-MODE-GROUPS>"),
            )
        },
    );
    let refs = ["Primary", "Secondary"].map(|name| format!(r#"<MODE-DECLARATION-GROUP-PROTOTYPE-REF-CONDITIONAL><MODE-DECLARATION-GROUP-PROTOTYPE-REF DEST="MODE-DECLARATION-GROUP-PROTOTYPE">/AUTOSAR_ComM/ComM/{name}</MODE-DECLARATION-GROUP-PROTOTYPE-REF></MODE-DECLARATION-GROUP-PROTOTYPE-REF-CONDITIONAL>"#)).join("");
    change(
        &mut sources,
        "bsw.arxml",
        "<IMPLEMENTED-ENTRY-REF DEST=\"BSW-MODULE-ENTRY\">/AUTOSAR_ComM/BswModuleEntrys/ComM_MainFunction_Host</IMPLEMENTED-ENTRY-REF>",
        &format!(
            r#"<IMPLEMENTED-ENTRY-REF DEST="BSW-MODULE-ENTRY">/AUTOSAR_ComM/BswModuleEntrys/ComM_MainFunction_Host</IMPLEMENTED-ENTRY-REF><MANAGED-MODE-GROUPS>{refs}</MANAGED-MODE-GROUPS>"#
        ),
    );
    let rows = ["Primary", "Secondary"].map(|name| format!(r#"<SWC-BSW-SYNCHRONIZED-MODE-GROUP-PROTOTYPE><BSW-MODE-GROUP-REF DEST="MODE-DECLARATION-GROUP-PROTOTYPE">/AUTOSAR_ComM/ComM/{name}</BSW-MODE-GROUP-REF><SWC-MODE-GROUP-IREF><CONTEXT-P-PORT-REF DEST="P-PORT-PROTOTYPE">/Application/Process/{name}</CONTEXT-P-PORT-REF><TARGET-MODE-GROUP-REF DEST="MODE-DECLARATION-GROUP-PROTOTYPE">/Types/PowerInterface/Mode</TARGET-MODE-GROUP-REF></SWC-MODE-GROUP-IREF></SWC-BSW-SYNCHRONIZED-MODE-GROUP-PROTOTYPE>"#)).join("");
    change(
        &mut sources,
        "process.arxml",
        "</ELEMENTS>",
        &format!(
            r#"<SWC-BSW-MAPPING><SHORT-NAME>PowerMapping</SHORT-NAME><BSW-BEHAVIOR-REF DEST="BSW-INTERNAL-BEHAVIOR">/AUTOSAR_ComM/ComM/Behavior</BSW-BEHAVIOR-REF><SWC-BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/Application/Process/Behavior</SWC-BEHAVIOR-REF><SYNCHRONIZED-MODE-GROUPS>{rows}</SYNCHRONIZED-MODE-GROUPS></SWC-BSW-MAPPING></ELEMENTS>"#
        ),
    );
    for (component, file, runnable, names) in [
        (
            "Ingress",
            "ingress.arxml",
            "Ingress_Periodic",
            vec!["First"],
        ),
        (
            "Observe",
            "observe.arxml",
            "Observe_Periodic",
            vec!["First", "Second"],
        ),
    ] {
        let mut points = String::new();
        let mut ports = String::new();
        for name in names {
            ports.push_str(&format!(r#"<R-PORT-PROTOTYPE><SHORT-NAME>{name}</SHORT-NAME><REQUIRED-COM-SPECS><MODE-SWITCH-RECEIVER-COM-SPEC><ENHANCED-MODE-API>false</ENHANCED-MODE-API><MODE-GROUP-REF DEST="MODE-DECLARATION-GROUP-PROTOTYPE">/Types/PowerInterface/Mode</MODE-GROUP-REF></MODE-SWITCH-RECEIVER-COM-SPEC></REQUIRED-COM-SPECS><REQUIRED-INTERFACE-TREF DEST="MODE-SWITCH-INTERFACE">/Types/PowerInterface</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>"#));
            points.push_str(&format!(r#"<MODE-ACCESS-POINT><IDENT><SHORT-NAME>Read{name}</SHORT-NAME></IDENT><MODE-GROUP-IREF><R-MODE-GROUP-IN-ATOMIC-SWC-INSTANCE-REF><CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/{component}/{name}</CONTEXT-R-PORT-REF><TARGET-MODE-GROUP-REF DEST="MODE-DECLARATION-GROUP-PROTOTYPE">/Types/PowerInterface/Mode</TARGET-MODE-GROUP-REF></R-MODE-GROUP-IN-ATOMIC-SWC-INSTANCE-REF></MODE-GROUP-IREF></MODE-ACCESS-POINT>"#));
            let publisher = if name == "Second" {
                "Secondary"
            } else {
                "Primary"
            };
            let connector = format!(
                r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>{component}{name}Mode</SHORT-NAME><PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/ProcessInstance</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">/Application/Process/{publisher}</TARGET-P-PORT-REF></PROVIDER-IREF><REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/{component}Instance</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/{component}/{name}</TARGET-R-PORT-REF></REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR>"#
            );
            change(
                &mut sources,
                "composition.arxml",
                "</CONNECTORS>",
                &format!("{connector}</CONNECTORS>"),
            );
        }
        change(&mut sources, file, "</PORTS>", &format!("{ports}</PORTS>"));
        let anchor = if component == "Observe" {
            "<SERVER-CALL-POINTS>".to_owned()
        } else {
            format!("<SYMBOL>{runnable}</SYMBOL>")
        };
        change(
            &mut sources,
            file,
            &anchor,
            &format!("<MODE-ACCESS-POINTS>{points}</MODE-ACCESS-POINTS>{anchor}"),
        );
    }
    change(
        &mut sources,
        "ingress.arxml",
        "</PORTS>",
        r#"<R-PORT-PROTOTYPE><SHORT-NAME>Session</SHORT-NAME><REQUIRED-INTERFACE-TREF DEST="MODE-SWITCH-INTERFACE">/Services/Dcm_DiagnosticSessionControlModeSwitchInterface</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE></PORTS>"#,
    );
    change(
        &mut sources,
        "ingress.arxml",
        "</MODE-ACCESS-POINTS>",
        r#"<MODE-ACCESS-POINT><IDENT><SHORT-NAME>ReadSession</SHORT-NAME></IDENT><MODE-GROUP-IREF><R-MODE-GROUP-IN-ATOMIC-SWC-INSTANCE-REF><CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/Ingress/Session</CONTEXT-R-PORT-REF><TARGET-MODE-GROUP-REF DEST="MODE-DECLARATION-GROUP-PROTOTYPE">/Services/Dcm_DiagnosticSessionControlModeSwitchInterface/diagnosticSession</TARGET-MODE-GROUP-REF></R-MODE-GROUP-IN-ATOMIC-SWC-INSTANCE-REF></MODE-GROUP-IREF></MODE-ACCESS-POINT></MODE-ACCESS-POINTS>"#,
    );
    change(
        &mut sources,
        "composition.arxml",
        "</CONNECTORS>",
        r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>SessionMode</SHORT-NAME><PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/DcmService</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">/Services/DcmService/DiagnosticSessionControlModeSwitchInterface</TARGET-P-PORT-REF></PROVIDER-IREF><REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/IngressInstance</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/Ingress/Session</TARGET-R-PORT-REF></REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR></CONNECTORS>"#,
    );
    sources
}

/// The synchronized pair selects the SWC side as its sole mode manager.
pub(crate) fn swc_managed_mode_inputs() -> Vec<InputSource> {
    let mut sources = mode_binding_inputs();
    xml_edit(
        &mut sources,
        "bsw.arxml",
        |node| {
            node.has_tag_name("MANAGED-MODE-GROUPS")
                && node
                    .descendants()
                    .any(|child| child.text() == Some("/AUTOSAR_ComM/ComM/Primary"))
        },
        |_| String::new(),
    );
    let points = ["Primary", "Secondary"].map(|name| format!(r#"<MODE-SWITCH-POINT><SHORT-NAME>Switch{name}</SHORT-NAME><MODE-GROUP-IREF><CONTEXT-P-PORT-REF DEST="P-PORT-PROTOTYPE">/Application/Process/{name}</CONTEXT-P-PORT-REF><TARGET-MODE-GROUP-REF DEST="MODE-DECLARATION-GROUP-PROTOTYPE">/Types/PowerInterface/Mode</TARGET-MODE-GROUP-REF></MODE-GROUP-IREF></MODE-SWITCH-POINT>"#)).join("");
    change(
        &mut sources,
        "process.arxml",
        "<SYMBOL>Process_Periodic</SYMBOL>",
        &format!(
            "<MODE-SWITCH-POINTS>{points}</MODE-SWITCH-POINTS><SYMBOL>Process_Periodic</SYMBOL>"
        ),
    );
    sources
}

/// Two-byte integer I-PDUs at byte 1 of four-byte frames (R24-11 figures 6.11/6.12).
pub(crate) fn integer_signal_sources() -> Vec<InputSource> {
    let mut sources = single_component_sources();
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "SW-BASE-TYPE", "Base_uint32"),
        |block| {
            block
                .replace("Base_uint32", "Base_sint16")
                .replace(">32<", ">16<")
                .replace(">NONE<", ">2C<")
                .replace(">uint32<", ">sint16<")
        },
    );
    xml_edit(
        &mut sources,
        "types.arxml",
        |node| named(node, "IMPLEMENTATION-DATA-TYPE", "uint32"),
        |block| {
            block
                .replace(">uint32<", ">sint16<")
                .replace("Base_uint32", "Base_sint16")
        },
    );
    change(
        &mut sources,
        "types.arxml",
        "/Types/uint32<",
        "/Types/sint16<",
    );
    for (signal, big) in [("RxValue", false), ("TxValue", true)] {
        xml_edit(
            &mut sources,
            "extract.arxml",
            |node| named(node, "I-SIGNAL", &format!("{signal}Signal")),
            |block| {
                block
                    .replace(">32<", ">10<")
                    .replace("Base_uint32", "Base_sint16")
            },
        );
        xml_edit(
            &mut sources,
            "extract.arxml",
            |node| named(node, "I-SIGNAL-I-PDU", &format!("{signal}Pdu")),
            |block| {
                let block = block
                    .replace("<LENGTH>4<", "<LENGTH>2<")
                    .replace("<START-POSITION>0<", "<START-POSITION>5<");
                if big {
                    block.replace("MOST-SIGNIFICANT-BYTE-LAST", "MOST-SIGNIFICANT-BYTE-FIRST")
                } else {
                    block
                }
            },
        );
        xml_edit(
            &mut sources,
            "extract.arxml",
            |node| named(node, "PDU-TO-FRAME-MAPPING", &format!("{signal}PduMap")),
            |block| {
                if big {
                    block
                        .replace("MOST-SIGNIFICANT-BYTE-LAST", "MOST-SIGNIFICANT-BYTE-FIRST")
                        .replace("<START-POSITION>0<", "<START-POSITION>15<")
                } else {
                    block.replace("<START-POSITION>0<", "<START-POSITION>8<")
                }
            },
        );
        for (name, value) in [
            ("ComBitPosition", "5"),
            ("ComBitSize", "10"),
            ("ComSignalType", "SINT16"),
            (
                "ComSignalEndianness",
                if big { "BIG_ENDIAN" } else { "LITTLE_ENDIAN" },
            ),
            ("ComSignalInitValue", if big { "-7" } else { "7" }),
        ] {
            parameter(&mut sources, signal, name, value);
        }
        parameter(&mut sources, &format!("{signal}Pdu"), "PduLength", "2");
    }
    parameter(&mut sources, "RxValue", "CanIfRxPduDataLength", "2");
    xml_edit(
        &mut sources,
        "ingress.arxml",
        |node| named(node, "R-PORT-PROTOTYPE", "RxValue"),
        |block| block.replace("<VALUE>0<", "<VALUE>-9<"),
    );
    sources
}

pub(crate) fn configure_crc(sources: &mut [InputSource], modes: &[(&str, &str)]) {
    let parameters = modes.iter().map(|(name, literal)| format!(r#"<ECUC-TEXTUAL-PARAM-VALUE>
<DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Crc/CrcGeneral/{name}</DEFINITION-REF>
<VALUE>{literal}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#)).collect::<String>();
    change(
        sources,
        "ecuc.arxml",
        "<ELEMENTS>",
        &format!(
            r#"<ELEMENTS>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Crc</SHORT-NAME>
<DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Crc</DEFINITION-REF>
<IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
<CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>General</SHORT-NAME>
<DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Crc/CrcGeneral</DEFINITION-REF>
<PARAMETER-VALUES>{parameters}</PARAMETER-VALUES>
</ECUC-CONTAINER-VALUE></CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>"#
        ),
    );
}
