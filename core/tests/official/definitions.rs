//! Built-in definitions compared with the fixed official R24-11 sources that define
//! them: ECUC definitions with the MOD, SWC/System template vocabulary with the XSD.
use autosar_config_core::definitions::DefinitionCatalog;
use autosar_config_core::project_model::{DefinitionDescriptor, ValueKind};
use sha2::{Digest, Sha256};
use std::fs;
#[cfg(feature = "official-oracles")]
use std::io::Read;
use std::path::Path;

/// ECUC definitions are absolute definition paths; template vocabulary is keyed by
/// metaclass tag (`KIND` or `KIND#FIELD`) and is not part of the ECUC MOD.
fn is_ecuc(definition_id: &str) -> bool {
    definition_id.starts_with('/')
}

#[cfg(feature = "official-oracles")]
#[test]
fn fixed_r24_11_mod_agrees_on_ecuc_integer_precision_enum_and_default() {
    // Verifies: ECUC_Crc_00006, 00025, 00026, 00030, 00031, 00032, 00033, 00034, 00035, 00036
    // Verifies: ECUC_Det_00005, 00006, 00008, 00009, 00012, 00013
    // Verifies: ECUC_CanTp_00306, 00278, 00290, 00240, 00299, 00239, 00318, 00300, 00283, 00298
    // Verifies: ECUC_CanTp_00288, 00137, 00138, 00241, 00261, 00301, 00268, 00281, 00262,
    // 00250, 00270, 00249, 00269, 00276, 00252, 00251, 00282, 00277, 00245, 00279, 00263, 00264, 00265
    // Verifies: ECUC_CanTp_00256, 00257, 00258, 00274, 00275, 00286, 00259, 00260, 00287,
    // 00271, 00272, 00273
    let archive_path = autosar_config_core::schema::reference_archive(
        Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap(),
        "AUTOSAR_MOD_ARCHIVE",
        autosar_config_core::schema::MOD_ZIP,
    );
    let mut archive =
        zip::ZipArchive::new(fs::File::open(&archive_path).expect("fixed local R24-11 MOD oracle"))
            .unwrap();
    let mut xml = String::new();
    archive
        .by_name("AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    assert_eq!(
        hex::encode(Sha256::digest(xml.as_bytes())),
        "55ad8924b9aaccf600effc06e779c2d9c3300d182749e1bc7c079a55e7a2c68f"
    );
    let document = roxmltree::Document::parse(&xml).unwrap();
    let catalog = DefinitionCatalog::builtin().unwrap();
    let mut oracle = std::collections::BTreeMap::new();
    for node in document.descendants().filter(|node| {
        node.is_element()
            && node
                .children()
                .any(|child| child.has_tag_name("SHORT-NAME"))
    }) {
        let mut names: Vec<_> = node
            .ancestors()
            .filter_map(|owner| {
                owner
                    .children()
                    .find(|child| child.has_tag_name("SHORT-NAME"))
                    .and_then(|child| child.text())
            })
            .collect();
        names.reverse();
        oracle.insert(format!("/{}", names.join("/")), node);
    }
    fn compare<T: std::fmt::Debug + PartialEq>(
        failures: &mut Vec<String>,
        id: &str,
        constraint: &str,
        oracle: T,
        authored: T,
    ) {
        if oracle != authored {
            failures.push(format!(
                "{id} {constraint}: oracle={oracle:?}, authored={authored:?}"
            ));
        }
    }
    // Verifies: ECUC_CanSM_00351
    // The general comparison below visits authored entries only. Also check the
    // converse so dropping an optional CanSM container or field cannot pass.
    let cansm = "/AUTOSAR/EcucDefs/CanSM";
    let in_module = |id: &&str| *id == cansm || id.starts_with("/AUTOSAR/EcucDefs/CanSM/");
    let authored = catalog
        .definitions()
        .map(|entry| entry.definition_id.as_str())
        .filter(in_module)
        .collect::<std::collections::BTreeSet<_>>();
    let official = oracle
        .keys()
        .map(String::as_str)
        .filter(in_module)
        .collect::<std::collections::BTreeSet<_>>();
    assert_eq!(official.len(), 27);
    assert_eq!(authored, official);
    assert_eq!(
        oracle[cansm]
            .descendants()
            .filter(|node| node.has_tag_name("SUPPORTED-CONFIG-VARIANT"))
            .filter_map(|node| node.text())
            .collect::<Vec<_>>(),
        [
            "VARIANT-LINK-TIME",
            "VARIANT-POST-BUILD",
            "VARIANT-PRE-COMPILE"
        ]
    );
    // The six CanNm enum literals are values on the two position parameters.
    // The ordinary field comparison below checks both sets of permitted values.
    let cannm = "/AUTOSAR/EcucDefs/CanNm";
    let in_cannm = |id: &&str| *id == cannm || id.starts_with("/AUTOSAR/EcucDefs/CanNm/");
    let authored = catalog
        .definitions()
        .map(|entry| entry.definition_id.as_str())
        .filter(in_cannm)
        .collect::<std::collections::BTreeSet<_>>();
    let official = oracle
        .iter()
        .filter(|(_, node)| !node.has_tag_name("ECUC-ENUMERATION-LITERAL-DEF"))
        .map(|(id, _)| id.as_str())
        .filter(in_cannm)
        .collect::<std::collections::BTreeSet<_>>();
    assert_eq!(official.len(), 59);
    assert_eq!(authored, official);
    // Verifies: ECUC_Nm_00243
    let variants = oracle["/AUTOSAR/EcucDefs/Nm"]
        .descendants()
        .filter(|node| node.has_tag_name("SUPPORTED-CONFIG-VARIANT"))
        .filter_map(|node| node.text())
        .collect::<Vec<_>>();
    assert_eq!(variants, ["VARIANT-LINK-TIME", "VARIANT-PRE-COMPILE"]);
    let mut failures = Vec::new();
    let mut defaults = 0;
    let mut without_defaults = 0;
    // The fixed MOD leaves controller ISR binding, inline host ROM default bytes,
    // direct Com Rx timeout-to-Dem event binding, allowlisted host XCP RAM windows,
    // and vendor-specific IoHwAb ECUC mappings (SWS_IOHardwareAbstraction has no
    // standardized ECUC-MODULE-DEF in MOD) up to the implementation.
    let autra_companion_oseknm = |id: &str| {
        id == "/AUTOSAR_Autra/EcucDefs/OsekNm" || id.starts_with("/AUTOSAR_Autra/EcucDefs/OsekNm/")
    };
    let autra_host_extension = |id: &str| {
        autra_companion_oseknm(id)
            || id == "/AUTOSAR/EcucDefs/IoHwAb"
            || id.starts_with("/AUTOSAR/EcucDefs/IoHwAb/")
            || matches!(
                id,
                "/AUTOSAR/EcucDefs/Os/OsIsr/AutraIsrVector"
                    | "/AUTOSAR/EcucDefs/Os/OsIsr/AutraIsrSource"
                    | "/AUTOSAR/EcucDefs/Os/OsIsr/AutraIsrPriority"
                    | "/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/AutraNvMRomDefaultHex"
                    | "/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/AutraComTimeoutEventRef"
                    | "/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/AutraComTimeoutEventRef"
                    | "/AUTOSAR/EcucDefs/Xcp/XcpConfig/AutraXcpMemoryRegion"
                    | "/AUTOSAR/EcucDefs/Xcp/XcpConfig/AutraXcpMemoryRegion/AutraXcpAddress"
                    | "/AUTOSAR/EcucDefs/Xcp/XcpConfig/AutraXcpMemoryRegion/AutraXcpSize"
                    | "/AUTOSAR/EcucDefs/Xcp/XcpConfig/AutraXcpMemoryRegion/AutraXcpWritable"
            )
    };
    for expected in catalog.definitions().filter(|entry| {
        is_ecuc(&entry.definition_id) && !autra_host_extension(&entry.definition_id)
    }) {
        let id = &expected.definition_id;
        let Some(node) = oracle.get(id) else {
            failures.push(format!(
                "Authored definition {id} is absent from fixed oracle"
            ));
            continue;
        };
        compare(
            &mut failures,
            id,
            "kind",
            node.tag_name().name(),
            expected.element_kind.as_str(),
        );
        let text = |tag| {
            node.children()
                .find(|child| child.has_tag_name(tag))
                .and_then(|child| child.text())
        };
        compare(
            &mut failures,
            id,
            "minimum",
            text("MIN"),
            expected.minimum.as_deref(),
        );
        compare(
            &mut failures,
            id,
            "maximum",
            text("MAX").filter(|maximum| *maximum != "INF"),
            expected.maximum.as_deref(),
        );
        compare(
            &mut failures,
            id,
            "lower",
            text("LOWER-MULTIPLICITY").unwrap().parse::<u32>().unwrap(),
            expected.lower_multiplicity,
        );
        let upper = if text("UPPER-MULTIPLICITY-INFINITE") == Some("true") {
            None
        } else {
            Some(text("UPPER-MULTIPLICITY").unwrap().parse::<u32>().unwrap())
        };
        compare(
            &mut failures,
            id,
            "upper",
            upper,
            expected.upper_multiplicity,
        );
        compare(
            &mut failures,
            id,
            "default",
            text("DEFAULT-VALUE"),
            expected
                .default_value
                .as_ref()
                .map(|value| value.lexeme.as_str()),
        );
        if expected.kind.is_some() {
            if text("DEFAULT-VALUE").is_some() {
                defaults += 1;
                compare(
                    &mut failures,
                    id,
                    "default origin",
                    Some("builtin:product-ecuc-r24-11"),
                    expected.default_origin.as_deref(),
                );
                compare(
                    &mut failures,
                    id,
                    "default kind",
                    expected.kind,
                    expected.default_value.as_ref().map(|value| value.kind),
                );
            } else {
                without_defaults += 1;
                compare(
                    &mut failures,
                    id,
                    "absent default origin",
                    None,
                    expected.default_origin.as_deref(),
                );
            }
        }
        if expected.kind == Some(ValueKind::Enumeration) {
            let mut actual: Vec<_> = node
                .descendants()
                .filter(|node| node.has_tag_name("ECUC-ENUMERATION-LITERAL-DEF"))
                .filter_map(|node| {
                    node.children()
                        .find(|child| child.has_tag_name("SHORT-NAME"))
                        .and_then(|child| child.text())
                })
                .collect();
            let mut authored: Vec<_> = expected.enumeration.iter().map(String::as_str).collect();
            actual.sort();
            authored.sort();
            compare(&mut failures, id, "literals", actual, authored);
        }
    }
    assert!(
        failures.is_empty(),
        "Fixed metadata oracle mismatches:\n{}",
        failures.join("\n")
    );
    let delivered_parameters = catalog
        .definitions()
        .filter(|entry| {
            is_ecuc(&entry.definition_id)
                && !autra_host_extension(&entry.definition_id)
                && entry.kind.is_some()
        })
        .count();
    assert_eq!(defaults + without_defaults, delivered_parameters);
    assert!(
        defaults > 0 && without_defaults > 0,
        "expected to compare parameters with and without a declared default"
    );
    // Companion OSEK Direct NM 2.5.3 definitions live exclusively under /AUTOSAR_Autra/EcucDefs/OsekNm;
    // verify the exact subtree and cross-module /AUTOSAR/EcucDefs/ reference targets separately.
    let oseknm_entries: std::collections::BTreeSet<_> = catalog
        .definitions()
        .map(|entry| entry.definition_id.as_str())
        .filter(|id| autra_companion_oseknm(id))
        .collect();
    let expected_oseknm: std::collections::BTreeSet<_> = [
        "/AUTOSAR_Autra/EcucDefs/OsekNm",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmMainFunctionPeriod",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmDevErrorDetect",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmVersionInfoApi",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmPassiveModeEnabled",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmComControlEnabled",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmUserDataEnabled",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmComMNetworkHandleRef",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmNodeId",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmBaseId",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmTypTime",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmMaxTime",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmErrorTime",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmWaitBusSleepTime",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmRxLimit",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmTxLimit",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmUserDataInitValue",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmRxPdu",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmRxPdu/OsekNmRxPduId",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmRxPdu/OsekNmRxPduRef",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmTxPdu",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmTxPdu/OsekNmTxConfirmationPduId",
        "/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmTxPdu/OsekNmTxPduRef",
    ]
    .into_iter()
    .collect();
    assert_eq!(oseknm_entries, expected_oseknm);
    assert!(
        catalog
            .definitions()
            .filter(|entry| entry.definition_id.starts_with("/AUTOSAR_Autra/"))
            .all(|entry| autra_companion_oseknm(&entry.definition_id)),
        "unexpected /AUTOSAR_Autra/ definition outside /AUTOSAR_Autra/EcucDefs/OsekNm"
    );
    assert!(
        catalog
            .get("/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmGenericBusNmConfig")
            .is_some()
    );
    eprintln!("R24-11 default comparison: {defaults} declared, {without_defaults} absent");
}

#[cfg(feature = "official-oracles")]
type XsdNode<'a, 'input> = roxmltree::Node<'a, 'input>;

/// Named declarations of the fixed R24-11 XSD. AUTOSAR expresses inheritance with
/// `xsd:group` references only, so content models are resolved through groups.
#[cfg(feature = "official-oracles")]
struct Xsd<'a, 'input> {
    types: std::collections::HashMap<&'a str, XsdNode<'a, 'input>>,
    groups: std::collections::HashMap<&'a str, XsdNode<'a, 'input>>,
    simple: std::collections::HashMap<&'a str, XsdNode<'a, 'input>>,
}

#[cfg(feature = "official-oracles")]
impl<'a, 'input> Xsd<'a, 'input> {
    fn new(document: &'a roxmltree::Document<'input>) -> Self {
        let named = |tag| {
            document
                .root_element()
                .children()
                .filter(move |node| node.has_tag_name(tag))
                .filter_map(|node| Some((node.attribute("name")?, node)))
                .collect()
        };
        Self {
            types: named("complexType"),
            groups: named("group"),
            simple: named("simpleType"),
        }
    }

    /// Content model of an element: its named or anonymous complex type.
    fn content(&self, element: XsdNode<'a, 'input>) -> Option<XsdNode<'a, 'input>> {
        match element.attribute("type") {
            Some(name) => self.types.get(local(name)).copied(),
            None => element
                .children()
                .find(|child| child.has_tag_name("complexType")),
        }
    }

    /// Element declarations directly allowed by a content model.
    fn elements(&self, content: XsdNode<'a, 'input>) -> Vec<XsdNode<'a, 'input>> {
        let mut found = Vec::new();
        let mut pending = vec![content];
        while let Some(node) = pending.pop() {
            for child in node.children().filter(XsdNode::is_element) {
                match (child.tag_name().name(), child.attribute("ref")) {
                    ("element", _) => found.push(child),
                    ("group", Some(name)) => pending.push(self.groups[local(name)]),
                    ("sequence" | "choice" | "all", _) => pending.push(child),
                    _ => {}
                }
            }
        }
        found
    }

    fn child(&self, content: XsdNode<'a, 'input>, name: &str) -> Option<XsdNode<'a, 'input>> {
        self.elements(content)
            .into_iter()
            .find(|element| element.attribute("name") == Some(name))
    }

    /// Every `tag` declaration below `owner` that is not inside another identifiable
    /// object, mirroring how the projection assigns undecorated fields to their owner.
    fn descendants(&self, owner: XsdNode<'a, 'input>, tag: &str) -> Vec<XsdNode<'a, 'input>> {
        let mut found = Vec::new();
        let mut visited = std::collections::HashSet::from([owner.id()]);
        let mut pending = vec![owner];
        while let Some(content) = pending.pop() {
            for element in self.elements(content) {
                if element.attribute("name") == Some(tag) {
                    found.push(element);
                } else if let Some(next) = self.content(element)
                    && self.child(next, "SHORT-NAME").is_none()
                    && visited.insert(next.id())
                {
                    pending.push(next);
                }
            }
        }
        found
    }

    /// Enumeration literals of a simple type, or of a complex type's simple content.
    fn literals(&self, content: XsdNode<'a, 'input>) -> Vec<&'a str> {
        let base = content
            .descendants()
            .find(|node| node.has_tag_name("extension"))
            .and_then(|extension| extension.attribute("base"))
            .and_then(|name| self.simple.get(local(name)).copied())
            .unwrap_or(content);
        base.descendants()
            .filter(|node| node.has_tag_name("enumeration"))
            .filter_map(|node| node.attribute("value"))
            .collect()
    }

    /// Whether one XSD leaf declaration can carry the authored field: the product may
    /// restrict an official type (an integer inside a numerical value) but not widen it.
    fn admits(&self, leaf: XsdNode<'a, 'input>, expected: &DefinitionDescriptor) -> bool {
        let content = self.content(leaf);
        let literals = |content: Option<XsdNode<'a, 'input>>| {
            content
                .map(|content| self.literals(content))
                .unwrap_or_default()
        };
        let subset = |authored: &[String], official: &[&str]| {
            !official.is_empty()
                && authored
                    .iter()
                    .all(|item| official.contains(&item.as_str()))
        };
        let type_name = leaf.attribute("type").map(local);
        match expected.kind.expect("template field kind") {
            ValueKind::Reference => {
                let destinations = content
                    .and_then(|content| {
                        content.descendants().find(|node| {
                            node.has_tag_name("attribute") && node.attribute("name") == Some("DEST")
                        })
                    })
                    .and_then(|attribute| attribute.attribute("type"))
                    .and_then(|name| self.simple.get(local(name)).copied());
                subset(&expected.reference_destinations, &literals(destinations))
            }
            // Category values are defined by the template specifications; the XSD only
            // fixes their lexical form, so it can confirm the field but not the literals.
            ValueKind::Enumeration if type_name == Some("CATEGORY-STRING") => true,
            ValueKind::Enumeration => subset(&expected.enumeration, &literals(content)),
            ValueKind::Boolean => type_name == Some("BOOLEAN"),
            ValueKind::Float => type_name == Some("TIME-VALUE"),
            ValueKind::Integer => matches!(
                type_name,
                Some(
                    "POSITIVE-INTEGER"
                        | "INTEGER-VALUE-VARIATION-POINT"
                        | "NUMERICAL-VALUE-VARIATION-POINT"
                )
            ),
            ValueKind::FunctionName => type_name == Some("C-IDENTIFIER"),
            ValueKind::String => type_name == Some("NMTOKEN-STRING"),
        }
    }
}

#[cfg(feature = "official-oracles")]
fn local(name: &str) -> &str {
    name.strip_prefix("AR:").unwrap_or(name)
}

#[cfg(feature = "official-oracles")]
#[test]
fn fixed_r24_11_xsd_declares_template_elements_fields_and_references() {
    let archive_path = autosar_config_core::schema::schema_archive(
        Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap(),
    );
    let mut archive =
        zip::ZipArchive::new(fs::File::open(&archive_path).expect("fixed local R24-11 XSD oracle"))
            .unwrap();
    let mut xml = String::new();
    archive
        .by_name("AUTOSAR_00053.xsd")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    assert_eq!(
        hex::encode(Sha256::digest(xml.as_bytes())),
        "43161400d3eaa55db2ab416289c933aba7977e61d3da8678fad1761caaf61457"
    );
    let document = roxmltree::Document::parse(&xml).unwrap();
    let xsd = Xsd::new(&document);
    let catalog = DefinitionCatalog::builtin().unwrap();
    let mut failures = Vec::new();
    let mut compared = 0;
    for expected in catalog
        .definitions()
        .filter(|entry| !is_ecuc(&entry.definition_id))
    {
        compared += 1;
        let id = &expected.definition_id;
        let Some((owner, _)) = id.split_once('#') else {
            // A metaclass is a concrete XSD type, declared as an element of that type
            // inside a wrapper of each parent the catalog nests it under.
            if xsd
                .types
                .get(id.as_str())
                .is_none_or(|content| content.attribute("abstract") == Some("true"))
            {
                failures.push(format!("{id}: no concrete XSD complex type"));
            }
            let parents = std::iter::once("AR-PACKAGE")
                .chain(
                    catalog
                        .definitions()
                        .map(|entry| entry.definition_id.as_str()),
                )
                .filter(|parent| {
                    !is_ecuc(parent)
                        && catalog
                            .children(parent)
                            .iter()
                            .any(|child| &child.definition_id == id)
                });
            for parent in parents {
                let held = xsd.types.get(parent).is_some_and(|content| {
                    xsd.elements(*content).into_iter().any(|wrapper| {
                        xsd.content(wrapper)
                            .and_then(|wrapped| xsd.child(wrapped, id))
                            .is_some_and(|element| element.attribute("type").map(local) == Some(id))
                    })
                });
                if !held {
                    failures.push(format!("{id}: XSD {parent} holds no {id} element"));
                }
            }
            continue;
        };
        let Some(content) = xsd.types.get(owner).copied() else {
            failures.push(format!("{id}: no XSD complex type {owner}"));
            continue;
        };
        // A decorated field names its exact path; an undecorated one is any descendant.
        let leaves = match expected.element_kind.split_once('/') {
            None => xsd.descendants(content, &expected.element_kind),
            Some(_) => {
                let mut leaf = None;
                let mut scope = Some(content);
                for name in expected.element_kind.split('/') {
                    leaf = scope.and_then(|scope| xsd.child(scope, name));
                    scope = leaf.and_then(|leaf| xsd.content(leaf));
                }
                leaf.into_iter().collect()
            }
        };
        if leaves.is_empty() {
            failures.push(format!(
                "{id}: XSD {owner} has no {}",
                expected.element_kind
            ));
        } else if !leaves.iter().any(|leaf| xsd.admits(*leaf, expected)) {
            failures.push(format!(
                "{id}: no XSD declaration admits {:?} {:?}{:?}",
                expected.kind, expected.enumeration, expected.reference_destinations
            ));
        }
    }
    assert!(compared > 0, "no template definitions were compared");
    assert!(
        failures.is_empty(),
        "Fixed XSD oracle mismatches:\n{}",
        failures.join("\n")
    );
}
