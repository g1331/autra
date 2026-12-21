//! Independent expectations for the delivered BSWMD boundary.
use super::*;
use std::collections::BTreeSet;

#[path = "../../../build_support/software_version.rs"]
mod software_version;

#[test]
fn software_version_owner_requires_each_literal_uint8_component() {
    let source = "#define OWNER_SW_MAJOR_VERSION 2U\n#define OWNER_SW_MINOR_VERSION 3U\n#define OWNER_SW_PATCH_VERSION 4U\n";
    assert_eq!(software_version::read(source, "OWNER").unwrap(), "2.3.4");
    for (part, current) in [("MAJOR", 2), ("MINOR", 3), ("PATCH", 4)] {
        let name = format!("OWNER_SW_{part}_VERSION");
        let definition = format!("#define {name} {current}U\n");
        for replacement in [
            String::new(),
            format!("#define {name} 256U\n"),
            format!("#define {name} 01U\n"),
            format!("{definition}{definition}"),
            format!("#define {name} OTHER\n"),
        ] {
            let error = software_version::read(&source.replace(&definition, &replacement), "OWNER")
                .unwrap_err();
            assert!(error.starts_with(&format!("{name}:")), "{error}");
        }
    }
}

#[test]
fn software_versions_are_published_by_the_selected_description() {
    let files = prepared_pipeline_files(&build(&inputs()).unwrap());
    let text = |path: &str| {
        std::str::from_utf8(&files.iter().find(|(file, _)| file == path).unwrap().1).unwrap()
    };
    let document =
        roxmltree::Document::parse(text("generated/descriptions/Host_Implementation.arxml"))
            .unwrap();
    let e2e = document
        .descendants()
        .find(|n| named(*n, "BSW-MODULE-DESCRIPTION", "E2E"))
        .unwrap();
    assert!(
        e2e.children()
            .any(|n| n.has_tag_name("MODULE-ID") && n.text() == Some("207"))
    );
    let crc = document
        .descendants()
        .find(|n| named(*n, "BSW-MODULE-DESCRIPTION", "Crc"))
        .unwrap();
    assert!(
        crc.children()
            .any(|n| n.has_tag_name("MODULE-ID") && n.text() == Some("201"))
    );
    let implementation = document
        .descendants()
        .find(|n| named(*n, "BSW-IMPLEMENTATION", "CrcHostImplementation"))
        .unwrap();
    for api in [
        "GetVersionInfo",
        "CalculateCRC8",
        "CalculateCRC8H2F",
        "CalculateCRC16",
        "CalculateCRC16ARC",
        "CalculateCRC32",
        "CalculateCRC32P4",
        "CalculateCRC32P76",
        "CalculateCRC64",
    ] {
        let symbol = format!("Crc_{api}");
        let entry = document
            .descendants()
            .find(|n| named(*n, "BSW-MODULE-ENTRY", &symbol))
            .unwrap_or_else(|| panic!("missing {symbol}"));
        for field in ["IS-REENTRANT", "IS-SYNCHRONOUS"] {
            assert!(
                entry
                    .children()
                    .any(|n| n.has_tag_name(field) && n.text() == Some("true")),
                "{symbol} {field}"
            );
        }
        if api != "GetVersionInfo" {
            let file = format!("{symbol}.c");
            assert!(
                implementation
                    .descendants()
                    .any(|n| n.has_tag_name("SHORT-LABEL") && n.text() == Some(&file)),
                "{file}"
            );
        }
    }
    for implementation in document
        .descendants()
        .filter(|node| node.has_tag_name("BSW-IMPLEMENTATION"))
    {
        let name = implementation
            .children()
            .find(|node| node.has_tag_name("SHORT-NAME"))
            .unwrap()
            .text()
            .unwrap();
        let module = name.strip_suffix("HostImplementation").unwrap();
        let expected = match module {
            "Rte" => "0.0.0",
            "Arti" => "1.0.0",
            _ => "0.4.0",
        };
        assert_eq!(
            implementation
                .children()
                .find(|node| node.has_tag_name("SW-VERSION"))
                .unwrap()
                .text(),
            Some(expected),
            "{module}"
        );
        let owner = if module == "Arti" {
            "Arti_Version.h"
        } else {
            "Autra_Version.h"
        };
        assert!(
            implementation
                .descendants()
                .any(|node| node.has_tag_name("SHORT-LABEL") && node.text() == Some(owner)),
            "{module}: missing {owner}"
        );
        // Verifies: SWS_Crc_00048, 00050
        if module == "Crc" {
            for (tag, expected) in [("VENDOR-ID", "0"), ("AR-RELEASE-VERSION", "4.10.0")] {
                assert!(
                    implementation
                        .children()
                        .any(|n| n.has_tag_name(tag) && n.text() == Some(expected))
                );
            }
            for path in ["Crc_Cfg.h", "Crc_Version.h", "Crc.c"] {
                assert!(
                    implementation
                        .descendants()
                        .any(|n| n.has_tag_name("SHORT-LABEL") && n.text() == Some(path))
                );
            }
        }
        if matches!(module, "Arti" | "Os") {
            let owns_arti_types = implementation.descendants().any(|node| {
                node.has_tag_name("SHORT-LABEL") && node.text() == Some("Arti_Types.h")
            });
            assert_eq!(
                owns_arti_types,
                module == "Arti",
                "{module}: ARTI type owner"
            );
        }
    }
}

#[test]
fn os_memory_mapping_description_uses_delivered_sections_and_one_header() {
    let files = prepared_pipeline_files(&build(&inputs()).unwrap());
    let source = |path: &str| {
        std::str::from_utf8(&files.iter().find(|(file, _)| file == path).unwrap().1).unwrap()
    };
    let xml =
        roxmltree::Document::parse(source("generated/descriptions/Host_Implementation.arxml"))
            .unwrap();
    assert!(
        !xml.descendants()
            .filter_map(|node| node.text())
            .any(|text| text.contains("OS_MEMMAP"))
    );
    let os_sections = [
        "CODE",
        "CONFIG_DATA_PREBUILD_8",
        "CONFIG_DATA_PREBUILD_64",
        "CONST_64",
        "CONST_8",
        "CONST_PTR",
        "VAR_CLEARED_32",
        "VAR_CLEARED_64",
        "VAR_CLEARED_8",
        "VAR_CLEARED_PTR",
        "VAR_CLEARED_TLS_32",
        "VAR_CLEARED_TLS_64",
        "VAR_CLEARED_TLS_8",
        "VAR_CLEARED_TLS_PTR",
        "VAR_CLEARED_TLS_UNSPECIFIED",
        "VAR_CLEARED_UNSPECIFIED",
        "VAR_INIT_32",
        "VAR_INIT_8",
        "VAR_INIT_UNSPECIFIED",
        "VAR_INIT_VECTOR_PTR",
    ];
    let arti_sections = [
        "CODE",
        "VAR_CLEARED_32",
        "VAR_CLEARED_64",
        "VAR_CLEARED_TLS_64",
    ];
    // Verifies[Os]: SWS_BSW_00006.
    // Verifies: SWS_MemMap_00003.
    for (module, expected) in [
        ("Os", os_sections.as_slice()),
        ("Arti", arti_sections.as_slice()),
    ] {
        let name = format!("{module}HostImplementation");
        let implementation = xml
            .descendants()
            .find(|node| named(*node, "BSW-IMPLEMENTATION", &name))
            .unwrap();
        let sections: BTreeSet<_> = implementation
            .descendants()
            .filter(|node| node.has_tag_name("MEMORY-SECTION"))
            .map(|node| {
                node.children()
                    .find(|child| child.has_tag_name("SYMBOL"))
                    .unwrap()
                    .text()
                    .unwrap()
            })
            .collect();
        assert_eq!(sections, expected.iter().copied().collect(), "{module}");
        for section in expected {
            assert!(
                source("generated/include/Os_MemMap.h")
                    .contains(&format!("defined(OS_START_SEC_{section})")),
                "{section}"
            );
        }
        let owner = implementation
            .descendants()
            .find(|node| node.has_tag_name("IMPLEMENTED-IN-REF"))
            .unwrap();
        assert_eq!(
            owner.text(),
            Some(if module == "Arti" {
                "/AUTOSAR_Arti/ArtiHostImplementation/required_Os_MemMap_h"
            } else {
                "/AUTOSAR_Os/OsHostImplementation/generated_include_Os_MemMap_h"
            })
        );
    }
    let header = xml
        .descendants()
        .find(|node| {
            named(
                *node,
                "DEPENDENCY-ON-ARTIFACT",
                "generated_include_Os_MemMap_h",
            )
        })
        .unwrap();
    assert!(
        header
            .descendants()
            .any(|node| node.has_tag_name("SHORT-LABEL") && node.text() == Some("Os_MemMap.h"))
    );
    assert!(
        header
            .descendants()
            .any(|node| node.has_tag_name("DOMAIN") && node.text() == Some("generated.include"))
    );
    let config = source("generated/src/Ecu_Config.c");
    assert!(config.contains("OS_MEMMAP const Os_TargetConfigType Ecu_OsConfig"));
    assert!(config.contains("OS_MEMMAP static const Os_AlarmConfigType configured_alarms[]"));
    assert!(config.contains("OS_START_SEC_CONFIG_DATA_PREBUILD_8"));
    assert!(config.contains("OS_START_SEC_CONFIG_DATA_PREBUILD_64"));
    let descriptor = xml
        .descendants()
        .find(|node| {
            named(
                *node,
                "DEPENDENCY-ON-ARTIFACT",
                "generated_src_Ecu_Config_c",
            )
        })
        .unwrap();
    assert!(
        descriptor
            .descendants()
            .any(|node| node.has_tag_name("SHORT-LABEL") && node.text() == Some("Ecu_Config.c"))
    );
}

#[test]
fn nondefault_mapping_headers_are_required_artifacts_of_the_using_implementation() {
    // Verifies: SWS_MemMap_00028, SWS_MemMap_00034, SWS_MemMap_00035.
    let files = prepared_pipeline_files(&build(&inputs()).unwrap());
    let bytes = &files
        .iter()
        .find(|(file, _)| file == "generated/descriptions/Host_Implementation.arxml")
        .unwrap()
        .1;
    let document = roxmltree::Document::parse(std::str::from_utf8(bytes).unwrap()).unwrap();
    let dependency_paths: BTreeSet<_> = document
        .descendants()
        .filter(|node| node.has_tag_name("DEPENDENCY-ON-ARTIFACT"))
        .map(|node| {
            let mut names: Vec<_> = node
                .ancestors()
                .filter_map(|ancestor| {
                    ancestor
                        .children()
                        .find(|child| child.has_tag_name("SHORT-NAME"))
                        .and_then(|child| child.text())
                })
                .collect();
            names.reverse();
            format!("/{}", names.join("/"))
        })
        .collect();
    for reference in document.descendants().filter(|node| {
        node.has_tag_name("REQUIRED-ARTIFACT-REF")
            || (node.has_tag_name("IMPLEMENTED-IN-REF")
                && node.attribute("DEST") == Some("DEPENDENCY-ON-ARTIFACT"))
    }) {
        let path = reference.text().unwrap();
        assert!(
            dependency_paths.contains(path),
            "unresolved artifact {path}"
        );
    }
    assert!(dependency_paths.contains("/AUTOSAR_Fls/FlsHostImplementation/required_Fls_MemMap_h"));
    for (module, expected) in [
        ("Arti", vec![("OS", "Os_MemMap.h")]),
        (
            "LSduR",
            vec![("LSDUR", "LSduR_MemMap.h"), ("RTE_LSduR", "Rte_MemMap.h")],
        ),
        (
            "PduR",
            vec![("PDUR", "PduR_MemMap.h"), ("RTE_PduR", "Rte_MemMap.h")],
        ),
    ] {
        let implementation = document
            .descendants()
            .find(|node| {
                named(
                    *node,
                    "BSW-IMPLEMENTATION",
                    &format!("{module}HostImplementation"),
                )
            })
            .unwrap();
        let required = implementation
            .children()
            .find(|node| node.has_tag_name("REQUIRED-ARTIFACTS"))
            .unwrap();
        assert_eq!(
            required.children().filter(|node| node.is_element()).count(),
            expected.len()
        );
        for (prefix, header) in expected {
            let dependency = required
                .children()
                .find(|node| {
                    node.descendants().any(|child| {
                        child.has_tag_name("SHORT-LABEL") && child.text() == Some(header)
                    })
                })
                .unwrap();
            assert!(
                dependency
                    .children()
                    .any(|node| { node.has_tag_name("CATEGORY") && node.text() == Some("MEMMAP") })
            );
            let descriptor = dependency
                .children()
                .find(|node| node.has_tag_name("ARTIFACT-DESCRIPTOR"))
                .unwrap();
            assert!(
                descriptor
                    .children()
                    .any(|node| { node.has_tag_name("CATEGORY") && node.text() == Some("SWHDR") })
            );
            assert!(
                dependency
                    .descendants()
                    .any(|node| { node.has_tag_name("USAGE") && node.text() == Some("COMPILE") })
            );
            let name = dependency
                .children()
                .find(|node| node.has_tag_name("SHORT-NAME"))
                .unwrap()
                .text()
                .unwrap();
            let section_prefix = implementation
                .descendants()
                .find(|node| named(*node, "SECTION-NAME-PREFIX", prefix))
                .unwrap();
            let reference = section_prefix
                .children()
                .find(|node| node.has_tag_name("IMPLEMENTED-IN-REF"))
                .unwrap();
            assert_eq!(
                reference.text(),
                Some(format!("/AUTOSAR_{module}/{module}HostImplementation/{name}").as_str())
            );
        }
        if module != "Arti" {
            let sections: BTreeSet<_> = implementation
                .descendants()
                .filter(|node| node.has_tag_name("MEMORY-SECTION"))
                .flat_map(|node| node.children().filter(|child| child.has_tag_name("SYMBOL")))
                .filter_map(|node| node.text())
                .collect();
            assert_eq!(
                sections,
                [
                    "CODE",
                    "VAR_CLEARED_UNSPECIFIED",
                    "CONFIG_DATA_PREBUILD_UNSPECIFIED"
                ]
                .into_iter()
                .collect()
            );
        }
    }
}

#[test]
fn module_descriptions_include_delivered_public_entries() {
    let plan = build(&inputs()).unwrap();
    let files = prepared_pipeline_files(&plan);
    let text = |path: &str| {
        std::str::from_utf8(&files.iter().find(|(file, _)| file == path).unwrap().1).unwrap()
    };
    let xml = roxmltree::Document::parse(text("generated/descriptions/Host_Implementation.arxml"))
        .unwrap();
    // R24-11 API tables, including APIs omitted from the former handwritten inventory.
    for (name, reentrant, synchronous) in [
        ("Can_DisableControllerInterrupts", true, true),
        ("Can_EnableControllerInterrupts", true, true),
        ("Can_CheckWakeup", false, true),
        ("CanIf_DeInit", false, true),
        ("CanIf_GetControllerRxErrorCounter", false, true),
        ("CanIf_GetControllerTxErrorCounter", false, true),
        ("CanTp_CancelTransmit", true, true),
        ("CanTp_CancelReceive", false, true),
        ("Com_GetStatus", true, true),
        ("Com_InvalidateSignal", true, false),
        ("Com_IpduGroupStart", true, true),
        ("Com_IpduGroupStop", true, true),
        ("ComM_GetRequestedComMode", true, true),
        ("ComM_GetCurrentPNCComMode", true, true),
        ("ComM_CommunicationAllowed", false, false),
        ("ComM_EcuM_WakeUpIndication", true, true),
        ("Dcm_GetSecurityLevel", true, true),
        ("Det_ReportError", true, true),
        ("Fls_GetStatus", true, true),
        ("Fls_GetJobResult", true, true),
        ("Fls_Erase", false, false),
        ("Fls_Write", false, false),
        ("Fls_Read", false, false),
        ("Fls_Compare", false, false),
        ("Fls_BlankCheck", false, false),
        ("PduR_EnableRouting", true, true),
        ("PduR_DisableRouting", true, true),
        ("LSduR_GetConfigurationId", true, true),
        ("ActivateTask", true, true),
        ("Os_SetEvent", true, true),
        ("GetAlarm", true, true),
        ("StartOS", false, true),
        ("Arti_GetVersionInfo", true, true),
        ("Ecu_HostBusSM_DeInit", false, true),
        ("Ecu_HostBusSM_ControllerBusOff", true, true),
    ] {
        let entry = xml
            .descendants()
            .find(|node| {
                node.has_tag_name("BSW-MODULE-ENTRY")
                    && node
                        .children()
                        .any(|child| child.has_tag_name("SHORT-NAME") && child.text() == Some(name))
            })
            .unwrap_or_else(|| panic!("missing {name}"));
        for (tag, expected) in [("IS-REENTRANT", reentrant), ("IS-SYNCHRONOUS", synchronous)] {
            assert_eq!(
                entry
                    .children()
                    .find(|node| node.has_tag_name(tag))
                    .unwrap()
                    .text(),
                Some(if expected { "true" } else { "false" }),
                "{name}/{tag}"
            );
        }
    }
    for (name, call_type, context) in [
        ("Ecu_DetRuntimeCallout", "CALLOUT", "UNSPECIFIED"),
        ("ErrorHook", "CALLOUT", "HOOK"),
        ("BswM_MainFunction", "SCHEDULED", "TASK"),
        ("ComM_EcuM_WakeUpIndication", "CALLBACK", "UNSPECIFIED"),
    ] {
        let entry = xml
            .descendants()
            .find(|node| {
                node.has_tag_name("BSW-MODULE-ENTRY")
                    && node
                        .children()
                        .any(|child| child.has_tag_name("SHORT-NAME") && child.text() == Some(name))
            })
            .unwrap_or_else(|| panic!("missing {name}"));
        for (tag, expected) in [("CALL-TYPE", call_type), ("EXECUTION-CONTEXT", context)] {
            assert_eq!(
                entry
                    .children()
                    .find(|node| node.has_tag_name(tag))
                    .unwrap()
                    .text(),
                Some(expected)
            );
        }
    }
    // SWS_CANIF_91003: the output is caller-owned uint8 storage, distinct from the controller value.
    let counter = xml
        .descendants()
        .find(|node| {
            node.has_tag_name("BSW-MODULE-ENTRY")
                && node.children().any(|child| {
                    child.has_tag_name("SHORT-NAME")
                        && child.text() == Some("CanIf_GetControllerRxErrorCounter")
                })
        })
        .unwrap();
    let arguments: Vec<_> = counter
        .children()
        .find(|node| node.has_tag_name("ARGUMENTS"))
        .unwrap()
        .children()
        .filter(|node| node.has_tag_name("SW-SERVICE-ARG"))
        .map(|arg| {
            let field = |tag| {
                arg.children()
                    .find(|node| node.has_tag_name(tag))
                    .unwrap()
                    .text()
                    .unwrap()
            };
            let base_ref = arg
                .descendants()
                .find(|node| node.has_tag_name("BASE-TYPE-REF"))
                .unwrap()
                .text()
                .unwrap()
                .rsplit('/')
                .next()
                .unwrap();
            let base = xml
                .descendants()
                .find(|node| {
                    node.has_tag_name("SW-BASE-TYPE")
                        && node.children().any(|child| {
                            child.has_tag_name("SHORT-NAME") && child.text() == Some(base_ref)
                        })
                })
                .unwrap();
            let native = base
                .children()
                .find(|node| node.has_tag_name("NATIVE-DECLARATION"))
                .unwrap()
                .text()
                .unwrap();
            (field("SHORT-NAME"), field("DIRECTION"), native)
        })
        .collect();
    assert_eq!(
        arguments,
        [
            ("ControllerId", "IN", "uint8"),
            ("RxErrorCounterPtr", "OUT", "uint8 *")
        ]
    );
    let det = xml
        .descendants()
        .find(|node| {
            node.has_tag_name("BSW-MODULE-DESCRIPTION")
                && node
                    .children()
                    .any(|child| child.has_tag_name("SHORT-NAME") && child.text() == Some("Det"))
        })
        .unwrap();
    assert!(
        det.descendants()
            .any(|node| node.has_tag_name("BSW-MODULE-ENTRY-REF")
                && node.text() == Some("/Autsaro_Rte/BswModuleEntrys/Ecu_DetRuntimeCallout"))
    );
    // Verifies: SWS_MemMap_00026, SWS_MemMap_00033.
    let rte = xml
        .descendants()
        .find(|node| named(*node, "BSW-IMPLEMENTATION", "RteHostImplementation"))
        .unwrap();
    for source in [
        "SchM_CanIf_Host.c",
        "SchM_Mode_Host.c",
        "SchM_Diagnostic_Host.c",
    ] {
        assert!(
            rte.descendants()
                .any(|node| node.has_tag_name("SHORT-LABEL") && node.text() == Some(source)),
            "{source}"
        );
    }
    let implementation = xml
        .descendants()
        .find(|node| named(*node, "BSW-IMPLEMENTATION", "DetHostImplementation"))
        .unwrap();
    assert!(
        implementation
            .descendants()
            .any(|node| { node.has_tag_name("SHORT-LABEL") && node.text() == Some("Det_Host.c") })
    );
    let sections: BTreeSet<_> = implementation
        .descendants()
        .filter(|node| node.has_tag_name("MEMORY-SECTION"))
        .flat_map(|node| node.children().filter(|child| child.has_tag_name("SYMBOL")))
        .filter_map(|node| node.text())
        .collect();
    assert_eq!(
        sections,
        [
            "CODE",
            "VAR_CLEARED_UNSPECIFIED",
            "VAR_CLEARED_8",
            "ECU_DETRUNTIMECALLOUT_CODE"
        ]
        .into_iter()
        .collect()
    );
    assert!(
        !implementation
            .children()
            .any(|node| node.has_tag_name("REQUIRED-ARTIFACTS")),
        "Det uses its default Det_MemMap.h"
    );
    let prefix = implementation
        .descendants()
        .find(|node| named(*node, "SECTION-NAME-PREFIX", "DET"))
        .unwrap();
    assert!(
        !prefix
            .children()
            .any(|node| node.has_tag_name("IMPLEMENTED-IN-REF")),
        "the implicit default must not point at another module's header"
    );
    // Verifies: constr_4016, constr_4017, TPS_BSWMDT_04002, TPS_BSWMDT_04130.
    // Callout prototypes remain interfaces; only ordinary/callback or scheduled
    // entries can acquire the corresponding executable entity type.
    for entity in xml.descendants().filter(|node| {
        matches!(
            node.tag_name().name(),
            "BSW-CALLED-ENTITY" | "BSW-SCHEDULABLE-ENTITY"
        )
    }) {
        let name = entity
            .children()
            .find(|node| node.has_tag_name("IMPLEMENTED-ENTRY-REF"))
            .unwrap()
            .text()
            .unwrap()
            .rsplit('/')
            .next()
            .unwrap();
        let entry = xml
            .descendants()
            .find(|node| {
                node.has_tag_name("BSW-MODULE-ENTRY")
                    && node
                        .children()
                        .any(|child| child.has_tag_name("SHORT-NAME") && child.text() == Some(name))
            })
            .unwrap();
        let call_type = entry
            .children()
            .find(|node| node.has_tag_name("CALL-TYPE"))
            .unwrap()
            .text()
            .unwrap();
        if entity.has_tag_name("BSW-CALLED-ENTITY") {
            assert!(
                matches!(call_type, "REGULAR" | "CALLBACK"),
                "{name}: {call_type}"
            );
        } else {
            assert_eq!(call_type, "SCHEDULED", "{name}");
        }
    }
    let owner = |name| {
        xml.descendants()
            .find(|node| {
                node.has_tag_name("BSW-MODULE-DESCRIPTION")
                    && node
                        .children()
                        .any(|child| child.has_tag_name("SHORT-NAME") && child.text() == Some(name))
            })
            .unwrap()
    };
    for name in [
        "ErrorHook",
        "PreTaskHook",
        "PostTaskHook",
        "StartupHook",
        "ShutdownHook",
    ] {
        let reference = format!("/Autsaro_Rte/BswModuleEntrys/{name}");
        for (module, role) in [("Os", "EXPECTED-ENTRYS"), ("Rte", "IMPLEMENTED-ENTRYS")] {
            assert!(
                owner(module)
                    .children()
                    .find(|node| node.has_tag_name(role))
                    .unwrap()
                    .descendants()
                    .any(|node| node.has_tag_name("BSW-MODULE-ENTRY-REF")
                        && node.text() == Some(reference.as_str())),
                "{module}/{role}/{name}"
            );
        }
        assert!(
            !owner("Os")
                .children()
                .find(|node| node.has_tag_name("IMPLEMENTED-ENTRYS"))
                .unwrap()
                .descendants()
                .any(|node| node
                    .text()
                    .is_some_and(|value| value.ends_with(&format!("/{name}"))))
        );
    }
    let bus = xml
        .descendants()
        .find(|node| {
            node.has_tag_name("BSW-MODULE-DESCRIPTION")
                && node.children().any(|child| {
                    child.has_tag_name("SHORT-NAME") && child.text() == Some("Ecu_HostBusSM")
                })
        })
        .unwrap();
    assert!(bus.descendants().any(|node| {
        node.has_tag_name("EXCLUSIVE-AREA")
            && node.children().any(|child| {
                child.has_tag_name("SHORT-NAME") && child.text() == Some("CAN_HOST_AREA_BUSSM")
            })
    }));
}

#[test]
fn selected_can_bitrate_tracks_the_validated_input_value() {
    let mut sources = inputs();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            node.children().any(|child| {
                child.has_tag_name("DEFINITION-REF")
                    && child
                        .text()
                        .is_some_and(|text| text.ends_with("/CanControllerBaudRate"))
            })
        },
        |text| text.replace("<VALUE>500</VALUE>", "<VALUE>250</VALUE>"),
    );
    replace_all(
        &mut sources,
        "<BAUDRATE>500000</BAUDRATE>",
        "<BAUDRATE>250000</BAUDRATE>",
    );
    // The paired controller/cluster bitrate remains valid and reaches the integration plan.
    let plan = build(&sources).unwrap();
    assert_eq!(
        plan.description()
            .communication_runtime
            .as_ref()
            .unwrap()
            .can
            .nominal_bitrate,
        250_000
    );
}

#[test]
fn unselected_diagnostic_mains_remain_described_without_fabricated_activation() {
    let plan = build(&sources_without_application_did(false)).unwrap();
    assert!(plan.description().diagnostic_transport.is_none());
    let files = prepared_pipeline_files(&plan);
    for module in ["Dcm", "CanTp"] {
        let entry = format!("{module}_MainFunction");
        let description = files
            .iter()
            .find(|(file, _)| file == "generated/descriptions/Host_Implementation.arxml")
            .unwrap();
        let xml = roxmltree::Document::parse(std::str::from_utf8(&description.1).unwrap()).unwrap();
        assert!(xml.descendants().any(|node| {
            node.has_tag_name("BSW-MODULE-ENTRY")
                && node.children().any(|child| {
                    child.has_tag_name("SHORT-NAME") && child.text() == Some(entry.as_str())
                })
        }));
        assert!(
            !plan
                .description()
                .schedule
                .entities
                .iter()
                .any(|entity| entity.symbol == entry)
        );
    }
}
