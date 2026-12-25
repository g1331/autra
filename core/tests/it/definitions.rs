//! Built-in and extension ECUC definitions: value kinds, constraints and validation.
use crate::support::definition_sources::*;
use autosar_config_core::definitions::DefinitionCatalog;
use autosar_config_core::project_model::{
    RuleSetIdentity, TypedValue, ValidationScope, ValidationStatus, ValueKind,
};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

const ROOT: &str = "/AUTOSAR/EcucDefs/";

struct Directory(PathBuf);

impl Directory {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "autosar-definitions-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&root).unwrap();
        Self(root)
    }
}

impl Drop for Directory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn identity() -> RuleSetIdentity {
    RuleSetIdentity {
        release: "R24-11".into(),
        rules_version: "product-rules-v1".into(),
        sha256: "a".repeat(64),
    }
}

fn field(catalog: &DefinitionCatalog, id: &str, lexeme: &str) -> String {
    let definition = catalog.get(id).unwrap();
    let tag = match definition.kind.unwrap() {
        ValueKind::Integer | ValueKind::Float | ValueKind::Boolean => "ECUC-NUMERICAL-PARAM-VALUE",
        _ => "ECUC-TEXTUAL-PARAM-VALUE",
    };
    format!(
        "<{tag}><DEFINITION-REF DEST=\"{}\">{id}</DEFINITION-REF><VALUE>{lexeme}</VALUE></{tag}>",
        definition.element_kind
    )
}

fn container(id: &str, name: &str, fields: &str, children: &str) -> String {
    format!(
        "<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{id}</DEFINITION-REF><PARAMETER-VALUES>{fields}</PARAMETER-VALUES><SUB-CONTAINERS>{children}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>"
    )
}

fn module(id: &str, name: &str, children: &str) -> String {
    format!(
        "<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-MODULE-DEF\">{id}</DEFINITION-REF><CONTAINERS>{children}</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>"
    )
}

fn extension(directory: &Path, id: &str, package: &str) -> PathBuf {
    fs::create_dir_all(directory).unwrap();
    let xml = document(&format!(
        "<ECUC-MODULE-DEF><SHORT-NAME>{package}</SHORT-NAME><LOWER-MULTIPLICITY>0</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><CONTAINERS><ECUC-PARAM-CONF-CONTAINER-DEF><SHORT-NAME>Settings</SHORT-NAME><LOWER-MULTIPLICITY>0</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><PARAMETERS><ECUC-INTEGER-PARAM-DEF><SHORT-NAME>Limit</SHORT-NAME><LOWER-MULTIPLICITY>0</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><MIN>0</MIN><MAX>18446744073709551615</MAX><DEFAULT-VALUE>9007199254740993</DEFAULT-VALUE></ECUC-INTEGER-PARAM-DEF></PARAMETERS></ECUC-PARAM-CONF-CONTAINER-DEF></CONTAINERS></ECUC-MODULE-DEF>"
    ));
    fs::write(directory.join("definitions.arxml"), &xml).unwrap();
    let inventory = serde_json::json!({"formatVersion":1,"catalogId":id,"release":"R24-11","version":"1.0.0","files":[{"path":"definitions.arxml","sha256":hex::encode(Sha256::digest(xml.as_bytes()))}]});
    let path = directory.join("catalog.json");
    fs::write(&path, serde_json::to_vec_pretty(&inventory).unwrap()).unwrap();
    path
}

#[test]
fn builtin_values_preserve_integer_precision_and_reject_wrong_kind_and_nonfinite() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let event = format!("{ROOT}Os/OsEvent/OsEventMask");
    for raw in [
        "9007199254740993",
        "18446744073709551615",
        "0xffffffffffffffff",
    ] {
        catalog
            .validate_value(
                &event,
                &TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: raw.into(),
                },
            )
            .unwrap();
    }
    for raw in ["18446744073709551616", "-1", "9007199254740993.0"] {
        assert!(
            catalog
                .validate_value(
                    &event,
                    &TypedValue {
                        kind: ValueKind::Integer,
                        lexeme: raw.into()
                    }
                )
                .is_err()
        );
    }
    assert!(
        catalog
            .validate_value(
                &event,
                &TypedValue {
                    kind: ValueKind::Float,
                    lexeme: "1".into()
                }
            )
            .is_err()
    );
    let timeout = format!("{ROOT}Com/ComConfig/ComSignal/ComTimeout");
    for raw in ["NaN", "inf", "-0.1", "3600.001"] {
        assert!(
            catalog
                .validate_value(
                    &timeout,
                    &TypedValue {
                        kind: ValueKind::Float,
                        lexeme: raw.into()
                    }
                )
                .is_err()
        );
    }
    catalog
        .validate_value(
            &timeout,
            &TypedValue {
                kind: ValueKind::Float,
                lexeme: "0.0010".into(),
            },
        )
        .unwrap();
}

#[test]
fn builtin_all_seven_value_kinds_apply_authored_constraints() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    for (id, kind, valid, invalid) in [
        ("Os/OsTask/OsTaskPriority", ValueKind::Integer, "5", "-1"),
        (
            "Com/ComConfig/ComSignal/ComTimeout",
            ValueKind::Float,
            "0.020",
            "NaN",
        ),
        (
            "Can/CanGeneral/CanDevErrorDetect",
            ValueKind::Boolean,
            "true",
            "yes",
        ),
        (
            "Os/OsTask/OsTaskSchedule",
            ValueKind::Enumeration,
            "FULL",
            "PARTIAL",
        ),
        (
            "CanIf/CanIfInitCfg/CanIfInitCfgSet",
            ValueKind::String,
            "HostInit",
            "",
        ),
        (
            "Dcm/DcmConfigSet/DcmDsp/DcmDspData/DcmDspDataReadFnc",
            ValueKind::FunctionName,
            "Read_Value",
            "Read_Value()",
        ),
        (
            "Os/OsTask/OsTaskEventRef",
            ValueKind::Reference,
            "/Project/Os/Event",
            "../Event",
        ),
    ] {
        catalog
            .validate_value(
                &format!("{ROOT}{id}"),
                &TypedValue {
                    kind,
                    lexeme: valid.into(),
                },
            )
            .unwrap();
        if kind != ValueKind::String {
            assert!(
                catalog
                    .validate_value(
                        &format!("{ROOT}{id}"),
                        &TypedValue {
                            kind,
                            lexeme: invalid.into()
                        }
                    )
                    .is_err()
            );
        } else {
            catalog
                .validate_value(
                    &format!("{ROOT}{id}"),
                    &TypedValue {
                        kind,
                        lexeme: invalid.into(),
                    },
                )
                .unwrap();
        }
    }
}

#[test]
fn builtin_default_is_metadata_not_a_synthesized_explicit_entry() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let id = format!("{ROOT}Can/CanGeneral/CanDevErrorDetect");
    let definition = catalog.get(&id).unwrap();
    assert_eq!(definition.default_value.as_ref().unwrap().lexeme, "false");
    assert!(
        definition
            .default_origin
            .as_ref()
            .unwrap()
            .starts_with("builtin:")
    );
    let general = container(&format!("{ROOT}Can/CanGeneral"), "General", "", "");
    let xml = document(&module(&format!("{ROOT}Can"), "Can", &general));
    let before = xml.clone();
    let result = catalog
        .validate_documents(&[(Path::new("can.arxml"), &xml)])
        .unwrap();
    assert!(result.diagnostics.iter().any(|issue| {
        issue.code == "MULTIPLICITY_LOWER"
            && matches!(
                &issue.witness.as_ref().unwrap().constraint,
                autosar_config_core::LocalizedText::Raw(metadata) if metadata.contains("CanDevErrorDetect")
            )
    }));
    assert_eq!(xml, before);
    let explicit = field(&catalog, &id, "true");
    let xml = document(&module(
        &format!("{ROOT}Can"),
        "Can",
        &container(&format!("{ROOT}Can/CanGeneral"), "General", &explicit, ""),
    ));
    let result = catalog
        .validate_documents(&[(Path::new("can.arxml"), &xml)])
        .unwrap();
    assert!(
        !result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "VALUE_RANGE")
    );
    assert!(!result.diagnostics.iter().any(|issue| {
        issue.code == "MULTIPLICITY_LOWER"
            && matches!(
                &issue.witness.as_ref().unwrap().constraint,
                autosar_config_core::LocalizedText::Raw(metadata) if metadata.contains("CanDevErrorDetect")
            )
    }));
}

#[test]
fn builtin_validation_detects_duplicate_entries_and_wrong_definition_destination() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let id = format!("{ROOT}Os/OsEvent/OsEventMask");
    let value = field(&catalog, &id, "9007199254740993");
    let xml = document(&module(
        &format!("{ROOT}Os"),
        "Os",
        &container(
            &format!("{ROOT}Os/OsEvent"),
            "Event",
            &(value.clone() + &value),
            "",
        ),
    ));
    let result = catalog
        .validate_documents(&[(Path::new("os.arxml"), &xml)])
        .unwrap();
    assert_eq!(result.status, ValidationStatus::Failed);
    assert!(
        result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "MULTIPLICITY"
                && issue.path.as_deref() == Some("/Project/Os/Event")
                && issue.file.as_deref() == Some("os.arxml"))
    );
    let wrong = xml.replace(
        "DEST=\"ECUC-INTEGER-PARAM-DEF\"",
        "DEST=\"ECUC-FLOAT-PARAM-DEF\"",
    );
    let result = catalog
        .validate_documents(&[(Path::new("os.arxml"), &wrong)])
        .unwrap();
    assert!(
        result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "DEFINITION_DEST")
    );
}

#[test]
fn builtin_reference_rejects_right_dest_with_wrong_container_definition() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let reference = format!(
        "<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">{ROOT}Os/OsTask/OsTaskEventRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Project/Os/Counter</VALUE-REF></ECUC-REFERENCE-VALUE>"
    );
    let task = container(&format!("{ROOT}Os/OsTask"), "Task", "", "").replace(
        "</PARAMETER-VALUES>",
        &format!("</PARAMETER-VALUES><REFERENCE-VALUES>{reference}</REFERENCE-VALUES>"),
    );
    let counter = container(&format!("{ROOT}Os/OsCounter"), "Counter", "", "");
    let xml = document(&module(&format!("{ROOT}Os"), "Os", &(task + &counter)));
    let result = catalog
        .validate_documents(&[(Path::new("os.arxml"), &xml)])
        .unwrap();
    assert!(
        result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "REFERENCE_TARGET")
    );
    let event = xml.replace(
        &format!("{ROOT}Os/OsCounter</DEFINITION-REF>"),
        &format!("{ROOT}Os/OsEvent</DEFINITION-REF>"),
    );
    let result = catalog
        .validate_documents(&[(Path::new("os.arxml"), &event)])
        .unwrap();
    assert!(
        !result
            .diagnostics
            .iter()
            .any(|issue| issue.code.starts_with("REFERENCE_"))
    );
    let unresolved = event.replace(
        "/Project/Os/Counter</VALUE-REF>",
        "/Project/Os/Missing</VALUE-REF>",
    );
    let result = catalog
        .validate_documents(&[(Path::new("os.arxml"), &unresolved)])
        .unwrap();
    assert!(
        result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "REFERENCE_UNRESOLVED")
    );
}

#[test]
fn desktop_unknown_fixture_stays_outside_builtin_editing_vocabulary() {
    let xml = include_str!("../fixtures/desktop/unknown.arxml");
    let document = roxmltree::Document::parse(xml).unwrap();
    let object = document
        .descendants()
        .find(|node| {
            node.children().any(|child| {
                child.has_tag_name("SHORT-NAME") && child.text() == Some("PreservedType")
            })
        })
        .unwrap();
    let catalog = DefinitionCatalog::builtin().unwrap();
    assert!(
        catalog.get(object.tag_name().name()).is_none(),
        "Desktop unknown-input coverage needs an object outside the editable vocabulary"
    );
}

#[test]
fn builtin_unknown_and_instance_reference_semantics_are_unsupported_not_passed() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let unknown = container("/Vendor/Unaccepted/Settings", "Settings", "", "");
    let xml = document(&unknown);
    let result = catalog
        .validate_documents(&[(Path::new("vendor.arxml"), &xml)])
        .unwrap();
    assert_eq!(result.status, ValidationStatus::Unsupported);
    assert!(
        result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "DEFINITION_UNKNOWN")
    );
    let parameter = field(&catalog, &format!("{ROOT}Os/OsEvent/OsEventMask"), "1").replace(
        "<VALUE>1</VALUE>",
        "<VALUE-EXPR><SYSC-REF DEST=\"SYSTEM-CONSTANT\">/Constants/Mask</SYSC-REF></VALUE-EXPR>",
    );
    let xml = document(&container(
        &format!("{ROOT}Os/OsEvent"),
        "Event",
        &parameter,
        "",
    ));
    let result = catalog
        .validate_documents(&[(Path::new("expression.arxml"), &xml)])
        .unwrap();
    assert!(result.coverage.iter().any(|coverage| !coverage.supported));
    assert!(
        result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "SEMANTICS_UNSUPPORTED")
    );
    assert!(
        !result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "VALUE_RANGE")
    );
}

#[test]
fn extension_acceptance_is_explicit_and_restore_requires_exact_complete_cache() {
    let temp = Directory::new();
    let path = extension(&temp.0.join("source"), "vendor-one", "VendorOne");
    let cache = temp.0.join("cache");
    let mut catalog = DefinitionCatalog::builtin().unwrap();
    let original = catalog.fingerprint(&identity());
    let accepted = catalog.accept_extension(&path, &cache).unwrap();
    assert_eq!(
        accepted.sha256,
        hex::encode(Sha256::digest(fs::read(&path).unwrap()))
    );
    let id = "/Project/VendorOne/Settings/Limit";
    catalog
        .validate_value(
            id,
            &TypedValue {
                kind: ValueKind::Integer,
                lexeme: "18446744073709551615".into(),
            },
        )
        .unwrap();
    assert_eq!(
        catalog.required_extensions(&[id.into()]),
        vec![accepted.clone()]
    );
    assert!(
        catalog
            .required_extensions(&[format!("{ROOT}Os/OsEvent/OsEventMask")])
            .is_empty()
    );
    assert_ne!(original, catalog.fingerprint(&identity()));
    let mut fresh = DefinitionCatalog::builtin().unwrap();
    assert!(fresh.get(id).is_none());
    assert!(
        fresh
            .restore_extensions(std::slice::from_ref(&accepted), &cache)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        fresh.fingerprint(&identity()),
        catalog.fingerprint(&identity())
    );
    fresh.remove_extension("vendor-one").unwrap();
    assert!(fresh.get(id).is_none());
    assert!(
        cache
            .join(&accepted.sha256)
            .join("definitions.arxml")
            .exists()
    );
    assert!(path.exists());
    fs::write(
        cache.join(&accepted.sha256).join("definitions.arxml"),
        b"corrupt",
    )
    .unwrap();
    let old = catalog.fingerprint(&identity());
    assert!(catalog.accept_extension(&path, &cache).is_err());
    assert_eq!(catalog.fingerprint(&identity()), old);
    let issues = fresh
        .restore_extensions(std::slice::from_ref(&accepted), &cache)
        .unwrap();
    assert!(issues.iter().any(|issue| issue.code == "EXTENSION_MISSING"));
    assert_eq!(fresh.accepted_extensions(), vec![accepted]);
    assert!(
        fresh
            .get(&format!("{ROOT}Os/OsEvent/OsEventMask"))
            .is_some()
    );
    assert!(fresh.get(id).is_none());
}

#[test]
fn extension_rejects_wrong_release_digest_extra_payload_and_identity_conflict_atomically() {
    let temp = Directory::new();
    let path = extension(&temp.0.join("source"), "vendor", "Vendor");
    let cache = temp.0.join("cache");
    let mut catalog = DefinitionCatalog::builtin().unwrap();
    let accepted = catalog.accept_extension(&path, &cache).unwrap();
    let old = catalog.fingerprint(&identity());
    let raw = fs::read(&path).unwrap();
    let mut inventory: serde_json::Value = serde_json::from_slice(&raw).unwrap();
    inventory["release"] = "R23-11".into();
    fs::write(&path, serde_json::to_vec(&inventory).unwrap()).unwrap();
    assert!(catalog.accept_extension(&path, &cache).is_err());
    fs::write(&path, &raw).unwrap();
    fs::write(path.parent().unwrap().join("plugin.exe"), b"not executable").unwrap();
    assert!(catalog.accept_extension(&path, &cache).is_err());
    fs::remove_file(path.parent().unwrap().join("plugin.exe")).unwrap();
    fs::write(
        path.parent().unwrap().join("definitions.arxml"),
        b"broken digest",
    )
    .unwrap();
    assert!(catalog.accept_extension(&path, &cache).is_err());
    let replacement = extension(&temp.0.join("replacement"), "vendor", "DifferentModule");
    assert!(catalog.accept_extension(&replacement, &cache).is_err());
    assert_eq!(catalog.accepted_extensions(), vec![accepted]);
    assert_eq!(catalog.fingerprint(&identity()), old);
}

#[test]
fn extension_fingerprint_is_sorted_and_independent_of_source_and_cache_paths() {
    let temp = Directory::new();
    let one = extension(&temp.0.join("one"), "one", "One");
    let two = extension(&temp.0.join("two"), "two", "Two");
    let mut forward = DefinitionCatalog::builtin().unwrap();
    let mut reverse = DefinitionCatalog::builtin().unwrap();
    forward
        .accept_extension(&one, &temp.0.join("cache-one"))
        .unwrap();
    forward
        .accept_extension(&two, &temp.0.join("cache-one"))
        .unwrap();
    reverse
        .accept_extension(&two, &temp.0.join("cache-two"))
        .unwrap();
    reverse
        .accept_extension(&one, &temp.0.join("cache-two"))
        .unwrap();
    assert_eq!(
        forward.fingerprint(&identity()),
        reverse.fingerprint(&identity())
    );
    assert_eq!(
        forward
            .required_extensions(&["/Project/One/Settings/Limit".into()])
            .iter()
            .map(|id| id.catalog_id.as_str())
            .collect::<Vec<_>>(),
        vec!["one"]
    );
}

#[test]
fn builtin_standard_ecu_consumers_have_real_types_and_boundaries() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let xml = include_str!("../fixtures/echo-application/positive/ecuc.arxml");
    let baseline = catalog
        .validate_documents(&[(Path::new("ecuc.arxml"), xml)])
        .unwrap();
    assert!(
        !baseline.diagnostics.iter().any(|issue| matches!(
            issue.code.as_str(),
            "DEFINITION_UNKNOWN"
                | "DEFINITION_DEST"
                | "DEFINITION_KIND"
                | "VALUE_RANGE"
                | "REFERENCE_TARGET"
        )),
        "{:?}",
        baseline.diagnostics
    );
    let document = roxmltree::Document::parse(xml).unwrap();
    let field = document
        .descendants()
        .find(|node| {
            node.children().any(|child| {
                child.tag_name().name() == "DEFINITION-REF"
                    && child.text()
                        == Some("/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId")
            })
        })
        .unwrap();
    let value = field
        .children()
        .find(|node| node.tag_name().name() == "VALUE")
        .unwrap();
    let mutated = format!(
        "{}<VALUE>256</VALUE>{}",
        &xml[..value.range().start],
        &xml[value.range().end..]
    );
    let result = catalog
        .validate_documents(&[(Path::new("ecuc.arxml"), &mutated)])
        .unwrap();
    assert!(result.diagnostics.iter().any(|issue| {
        issue.code == "VALUE_RANGE"
            && matches!(
                &issue.witness.as_ref().unwrap().constraint,
                autosar_config_core::LocalizedText::Raw(metadata) if metadata.contains("CanControllerId")
            )
    }));
}

#[test]
fn extension_rejects_traversal_reserved_names_and_extra_inventory_members() {
    let temp = Directory::new();
    let path = extension(&temp.0.join("source"), "vendor", "Vendor");
    let raw = fs::read(&path).unwrap();
    let mut catalog = DefinitionCatalog::builtin().unwrap();
    let original = catalog.fingerprint(&identity());
    for unsafe_path in [
        "../definitions.arxml",
        "/definitions.arxml",
        "C:/definitions.arxml",
        "nested\\\\definitions.arxml",
        "CON.arxml",
        "catalog.json",
        "definitions.arxml:payload",
    ] {
        let mut inventory: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        inventory["files"][0]["path"] = unsafe_path.into();
        fs::write(&path, serde_json::to_vec(&inventory).unwrap()).unwrap();
        assert!(
            catalog
                .accept_extension(&path, &temp.0.join("cache"))
                .is_err(),
            "{unsafe_path}"
        );
        assert_eq!(catalog.fingerprint(&identity()), original);
    }
    let mut inventory: serde_json::Value = serde_json::from_slice(&raw).unwrap();
    let duplicate = inventory["files"][0].clone();
    inventory["files"].as_array_mut().unwrap().push(duplicate);
    fs::write(&path, serde_json::to_vec(&inventory).unwrap()).unwrap();
    assert!(
        catalog
            .accept_extension(&path, &temp.0.join("cache"))
            .is_err()
    );
}

#[test]
fn extension_cannot_shadow_builtin_definition_namespace() {
    let temp = Directory::new();
    let path = extension(&temp.0.join("source"), "vendor", "Os");
    let member = path.parent().unwrap().join("definitions.arxml");
    let raw = fs::read_to_string(&member).unwrap();
    let raw = raw.replace("<SHORT-NAME>Project</SHORT-NAME><ELEMENTS>",
        "<SHORT-NAME>AUTOSAR</SHORT-NAME><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>EcucDefs</SHORT-NAME><ELEMENTS>")
        .replace("</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>",
            "</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AR-PACKAGE></AR-PACKAGES></AUTOSAR>");
    fs::write(&member, &raw).unwrap();
    let mut inventory: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    inventory["files"][0]["sha256"] = hex::encode(Sha256::digest(raw.as_bytes())).into();
    fs::write(&path, serde_json::to_vec(&inventory).unwrap()).unwrap();
    let mut catalog = DefinitionCatalog::builtin().unwrap();
    let old = catalog.fingerprint(&identity());
    let error = catalog
        .accept_extension(&path, &temp.0.join("cache"))
        .unwrap_err();
    assert_eq!(
        serde_json::to_value(&error).unwrap()["key"],
        "backend.definitions.extension.builtin_namespace_replacement_forbidden"
    );
    assert_eq!(old, catalog.fingerprint(&identity()));
    assert_eq!(
        catalog
            .get(&format!("{ROOT}Os/OsEvent/OsEventMask"))
            .unwrap()
            .maximum
            .as_deref(),
        Some("18446744073709551615")
    );
}

#[cfg(unix)]
#[test]
fn extension_rejects_linked_source_members() {
    let temp = Directory::new();
    let path = extension(&temp.0.join("source"), "vendor", "Vendor");
    let member = path.parent().unwrap().join("definitions.arxml");
    let outside = temp.0.join("outside.arxml");
    fs::rename(&member, &outside).unwrap();
    std::os::unix::fs::symlink(&outside, &member).unwrap();
    let mut catalog = DefinitionCatalog::builtin().unwrap();
    let error = catalog
        .accept_extension(&path, &temp.0.join("cache"))
        .unwrap_err();
    assert_eq!(
        serde_json::to_value(&error).unwrap()["key"],
        "backend.definitions.extension.catalog_links_forbidden"
    );
    assert!(catalog.accepted_extensions().is_empty());
}

#[test]
fn builtin_foreign_reference_resolves_across_sources_and_checks_actual_destination() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let signal = format!("{ROOT}Com/ComConfig/ComSignal");
    let reference = format!(
        "<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-FOREIGN-REFERENCE-DEF\">{signal}/ComSystemTemplateSystemSignalRef</DEFINITION-REF><VALUE-REF DEST=\"I-SIGNAL-TO-I-PDU-MAPPING\">/Project/Mapping</VALUE-REF></ECUC-REFERENCE-VALUE>"
    );
    let parameters = field(&catalog, &format!("{signal}/ComBitPosition"), "0")
        + &field(&catalog, &format!("{signal}/ComSignalType"), "UINT32")
        + &field(
            &catalog,
            &format!("{signal}/ComSignalEndianness"),
            "LITTLE_ENDIAN",
        );
    let signal = container(&signal, "Signal", &parameters, "").replace(
        "</PARAMETER-VALUES>",
        &format!("</PARAMETER-VALUES><REFERENCE-VALUES>{reference}</REFERENCE-VALUES>"),
    );
    let config = container(&format!("{ROOT}Com/ComConfig"), "Config", "", &signal);
    let values = document(&module(&format!("{ROOT}Com"), "Com", &config));
    let extract = document(
        "<I-SIGNAL-TO-I-PDU-MAPPING><SHORT-NAME>Mapping</SHORT-NAME></I-SIGNAL-TO-I-PDU-MAPPING>",
    );
    let files = [
        (Path::new("values.arxml"), values.as_str()),
        (Path::new("extract.arxml"), extract.as_str()),
    ];
    let result = catalog.validate_documents(&files).unwrap();
    assert!(
        !result
            .diagnostics
            .iter()
            .any(|issue| issue.code.starts_with("REFERENCE_"))
    );
    let wrong = extract.replace("I-SIGNAL-TO-I-PDU-MAPPING", "I-SIGNAL");
    let result = catalog
        .validate_documents(&[
            (Path::new("values.arxml"), &values),
            (Path::new("extract.arxml"), &wrong),
        ])
        .unwrap();
    assert!(result.diagnostics.iter().any(
        |issue| issue.code == "REFERENCE_DEST" && issue.file.as_deref() == Some("values.arxml")
    ));
}

#[test]
fn builtin_can_signal_overlap_uses_endianness_and_stable_value_witnesses() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let signal = format!("{ROOT}Com/ComConfig/ComSignal");
    let make_signal = |name, start: &str, size: &str, endianness: &str| {
        let fields = field(&catalog, &format!("{signal}/ComBitPosition"), start)
            + &field(&catalog, &format!("{signal}/ComBitSize"), size)
            + &field(&catalog, &format!("{signal}/ComSignalType"), "UINT8")
            + &field(
                &catalog,
                &format!("{signal}/ComSignalEndianness"),
                endianness,
            );
        container(&signal, name, &fields, "")
    };
    let pdu = format!("{ROOT}Com/ComConfig/ComIPdu");
    let references: String = ["Big", "Little"].iter().map(|name| format!(
        "<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">{pdu}/ComIPduSignalRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Project/Com/Config/{name}</VALUE-REF></ECUC-REFERENCE-VALUE>")).collect();
    let pdu_value = container(&pdu, "Pdu", "", "").replace(
        "</PARAMETER-VALUES>",
        &format!("</PARAMETER-VALUES><REFERENCE-VALUES>{references}</REFERENCE-VALUES>"),
    );
    let create = |little_start| {
        let children = make_signal("Big", "7", "8", "BIG_ENDIAN")
            + &make_signal("Little", little_start, "8", "LITTLE_ENDIAN")
            + &pdu_value;
        document(&module(
            &format!("{ROOT}Com"),
            "Com",
            &container(&format!("{ROOT}Com/ComConfig"), "Config", "", &children),
        ))
    };
    let disjoint = create("8");
    let result = catalog
        .validate_documents(&[(Path::new("com.arxml"), &disjoint)])
        .unwrap();
    assert!(
        !result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "CAN_SIGNAL_OVERLAP")
    );
    let overlap = create("0");
    let result = catalog
        .validate_documents(&[(Path::new("com.arxml"), &overlap)])
        .unwrap();
    let issue = result
        .diagnostics
        .iter()
        .find(|issue| issue.code == "CAN_SIGNAL_OVERLAP")
        .unwrap();
    let witness = issue.witness.as_ref().unwrap();
    let autosar_config_core::LocalizedText::Raw(counterexample) = &witness.counterexample else {
        panic!("Signal layout evidence must remain raw machine data");
    };
    assert!(!counterexample.contains("/Project"));
    assert!(counterexample.contains("7:8:0:8"));
}

#[test]
fn builtin_unselected_variants_do_not_become_false_duplicate_errors() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let os = format!("{ROOT}Os/OsOS");
    let hooks = format!("{os}/OsHooks");
    let hook_fields: String = [
        "OsErrorHook",
        "OsPostTaskHook",
        "OsPreTaskHook",
        "OsShutdownHook",
        "OsStartupHook",
    ]
    .iter()
    .map(|name| field(&catalog, &format!("{hooks}/{name}"), "false"))
    .collect();
    let os_fields = field(&catalog, &format!("{os}/OsStatus"), "EXTENDED")
        + &field(&catalog, &format!("{os}/OsLockTrustedFunctionCall"), "true")
        + &field(&catalog, &format!("{os}/OsStackMonitoring"), "true")
        + &field(&catalog, &format!("{os}/OsUseArti"), "true")
        + &field(&catalog, &format!("{os}/OsUseGetServiceId"), "false")
        + &field(&catalog, &format!("{os}/OsUseParameterAccess"), "false")
        + &field(&catalog, &format!("{os}/OsUseResScheduler"), "false");
    let operating_system = container(
        &os,
        "OperatingSystem",
        &os_fields,
        &container(&hooks, "Hooks", &hook_fields, ""),
    );
    let mask = field(&catalog, &format!("{ROOT}Os/OsEvent/OsEventMask"), "1").replace(
        "</ECUC-NUMERICAL-PARAM-VALUE>",
        "<VARIATION-POINT/></ECUC-NUMERICAL-PARAM-VALUE>",
    );
    let event = container(
        &format!("{ROOT}Os/OsEvent"),
        "Event",
        &(mask.clone() + &mask),
        "",
    );
    let mode = container(&format!("{ROOT}Os/OsAppMode"), "Default", "", "");
    let xml = document(&module(
        &format!("{ROOT}Os"),
        "Os",
        &(operating_system + &event + &mode),
    ));
    let result = catalog
        .validate_documents(&[(Path::new("os.arxml"), &xml)])
        .unwrap();
    assert_eq!(
        result.status,
        ValidationStatus::Unsupported,
        "{:?}",
        result.diagnostics
    );
    assert!(
        result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "SEMANTICS_UNSUPPORTED")
    );
    assert!(
        !result
            .diagnostics
            .iter()
            .any(|issue| issue.code == "MULTIPLICITY")
    );
}

#[test]
fn builtin_overlap_reports_every_pair_so_removing_one_bad_signal_preserves_other_witnesses() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let signal = format!("{ROOT}Com/ComConfig/ComSignal");
    let pdu = format!("{ROOT}Com/ComConfig/ComIPdu");
    let create = |names: &[&str]| {
        let signals: String = names
            .iter()
            .map(|name| {
                let values = field(&catalog, &format!("{signal}/ComBitPosition"), "0")
                    + &field(&catalog, &format!("{signal}/ComBitSize"), "8")
                    + &field(&catalog, &format!("{signal}/ComSignalType"), "UINT8")
                    + &field(
                        &catalog,
                        &format!("{signal}/ComSignalEndianness"),
                        "LITTLE_ENDIAN",
                    );
                container(&signal, name, &values, "")
            })
            .collect();
        let refs: String = names.iter().map(|name| format!(
            "<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">{pdu}/ComIPduSignalRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Project/Com/Config/{name}</VALUE-REF></ECUC-REFERENCE-VALUE>")).collect();
        let pdu_value = container(&pdu, "Pdu", "", "").replace(
            "</PARAMETER-VALUES>",
            &format!("</PARAMETER-VALUES><REFERENCE-VALUES>{refs}</REFERENCE-VALUES>"),
        );
        document(&module(
            &format!("{ROOT}Com"),
            "Com",
            &container(
                &format!("{ROOT}Com/ComConfig"),
                "Config",
                "",
                &(signals + &pdu_value),
            ),
        ))
    };
    let before = create(&["A", "B", "C"]);
    let before = catalog
        .validate_documents(&[(Path::new("com.arxml"), &before)])
        .unwrap();
    let before: Vec<_> = before
        .diagnostics
        .iter()
        .filter(|issue| issue.code == "CAN_SIGNAL_OVERLAP")
        .collect();
    assert_eq!(before.len(), 3);
    let after = create(&["A", "C"]);
    let after = catalog
        .validate_documents(&[(Path::new("com.arxml"), &after)])
        .unwrap();
    let after: Vec<_> = after
        .diagnostics
        .iter()
        .filter(|issue| issue.code == "CAN_SIGNAL_OVERLAP")
        .collect();
    assert_eq!(after.len(), 1);
    let witness = after[0].witness.as_ref().unwrap();
    let previous = before
        .iter()
        .find(|issue| {
            let subjects = &issue.witness.as_ref().unwrap().subjects;
            subjects.contains(&"/Project/Com/Config/A".to_string())
                && subjects.contains(&"/Project/Com/Config/C".to_string())
        })
        .unwrap()
        .witness
        .as_ref()
        .unwrap();
    assert_eq!(witness.counterexample, previous.counterexample);
    assert!(matches!(&witness.counterexample,
        autosar_config_core::LocalizedText::Raw(evidence) if evidence.contains("[0, 1, 2, 3, 4, 5, 6, 7]")
    ));
}

#[test]
fn split_simple_literals_use_complete_text_and_keep_source_witness_ranges() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let signal = format!("{ROOT}Com/ComConfig/ComSignal");
    let pdu = format!("{ROOT}Com/ComConfig/ComIPdu");
    let fields = field(&catalog, &format!("{signal}/ComBitPosition"), "0")
        + &field(
            &catalog,
            &format!("{signal}/ComBitSize"),
            "6<!--do not truncate-->5",
        )
        + &field(
            &catalog,
            &format!("{signal}/ComSignalEndianness"),
            "LITTLE_ENDIAN",
        );
    let value = container(&signal, "A<!--identity-->B", &fields, "");
    let reference = format!(
        "<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">{pdu}/ComIPduSignalRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Project/Com/Config/A<!--identity-->B</VALUE-REF></ECUC-REFERENCE-VALUE>"
    );
    let pdu_value = container(&pdu, "Pdu", "", "").replace(
        "</PARAMETER-VALUES>",
        &format!("</PARAMETER-VALUES><REFERENCE-VALUES>{reference}</REFERENCE-VALUES>"),
    );
    let source = document(&module(
        &format!("{ROOT}Com"),
        "Com",
        &container(
            &format!("{ROOT}Com/ComConfig"),
            "Config",
            "",
            &(value + &pdu_value),
        ),
    ));
    let result = catalog
        .validate_documents(&[(Path::new("split.arxml"), &source)])
        .unwrap();
    let issue = result
        .diagnostics
        .iter()
        .find(|issue| {
            issue.code == "VALUE_RANGE"
                && matches!(
                    &issue.witness.as_ref().unwrap().constraint,
                    autosar_config_core::LocalizedText::Raw(metadata) if metadata.contains("ComBitSize")
                )
        })
        .unwrap();
    assert_eq!(issue.path.as_deref(), Some("/Project/Com/Config/AB"));
    let parsed = roxmltree::Document::parse(&source).unwrap();
    let entry = parsed
        .descendants()
        .find(|node| {
            node.children().any(|child| {
                child.has_tag_name("VALUE")
                    && child
                        .children()
                        .any(|text| text.is_text() && text.text() == Some("6"))
            })
        })
        .unwrap();
    let range = entry.range();
    assert!(
        issue
            .witness
            .as_ref()
            .unwrap()
            .subjects
            .contains(&format!("entry-range:{}:{}", range.start, range.end))
    );
    assert_eq!(
        issue.witness.as_ref().unwrap().counterexample,
        autosar_config_core::LocalizedText::Raw("65".into())
    );
    assert!(
        !result
            .diagnostics
            .iter()
            .any(|issue| issue.code.starts_with("REFERENCE_"))
    );
}

#[test]
fn extension_split_name_bound_and_default_are_not_truncated() {
    let temp = Directory::new();
    let path = extension(&temp.0.join("source"), "split-vendor", "Vendor");
    let member = path.parent().unwrap().join("definitions.arxml");
    let original = fs::read_to_string(&member).unwrap();
    let updated = original
        .replace(
            "<SHORT-NAME>Limit</SHORT-NAME>",
            "<SHORT-NAME>Li<!--name-->mit</SHORT-NAME>",
        )
        .replace(
            "<MAX>18446744073709551615</MAX>",
            "<MAX>1<!--bound-->0</MAX>",
        )
        .replace(
            "<DEFAULT-VALUE>9007199254740993</DEFAULT-VALUE>",
            "<DEFAULT-VALUE>1<!--default-->0</DEFAULT-VALUE>",
        );
    fs::write(&member, &updated).unwrap();
    let mut inventory: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    inventory["files"][0]["sha256"] = hex::encode(Sha256::digest(updated.as_bytes())).into();
    fs::write(&path, serde_json::to_vec(&inventory).unwrap()).unwrap();
    let mut catalog = DefinitionCatalog::builtin().unwrap();
    catalog
        .accept_extension(&path, &temp.0.join("cache"))
        .unwrap();
    let definition = catalog.get("/Project/Vendor/Settings/Limit").unwrap();
    assert_eq!(definition.maximum.as_deref(), Some("10"));
    assert_eq!(definition.default_value.as_ref().unwrap().lexeme, "10");
    assert!(
        catalog
            .validate_value(
                &definition.definition_id,
                &TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "11".into()
                }
            )
            .is_err()
    );
}

#[test]
fn standard_documents_accept_definition_valid_sc2_and_float_baud_without_target_policy_leak() {
    let temp = Directory::new();
    let preview = autosar_config_core::Workspace::preview_project_creation(
        &temp.0.join("project"),
        "DefinitionPolicy",
        "standard-ecu",
    )
    .unwrap();
    let catalog = DefinitionCatalog::builtin().unwrap();
    let validate = |files: &[autosar_config_core::arxml::ProjectFilePreview]| {
        let documents: Vec<_> = files
            .iter()
            .filter(|file| file.path.ends_with(".arxml"))
            .map(|file| (Path::new(&file.path), file.contents.as_str()))
            .collect();
        catalog.validate_documents(&documents).unwrap()
    };
    let baseline = validate(&preview.files);
    assert_eq!(
        baseline.status,
        ValidationStatus::Passed,
        "{:?}",
        baseline.diagnostics
    );
    for (parameter, lexeme) in [
        ("OsScalabilityClass", "SC2"),
        ("CanControllerBaudRate", "500.0"),
    ] {
        let mut files = preview.files.clone();
        let source = files
            .iter_mut()
            .find(|file| file.path == "ecuc.arxml")
            .unwrap();
        let document = roxmltree::Document::parse(&source.contents).unwrap();
        let entry = document
            .descendants()
            .find(|node| {
                node.is_element()
                    && node.children().any(|child| {
                        child.has_tag_name("DEFINITION-REF")
                            && child.text().is_some_and(|definition| {
                                definition.rsplit('/').next() == Some(parameter)
                            })
                    })
            })
            .unwrap();
        let value = entry
            .children()
            .find(|child| child.has_tag_name("VALUE"))
            .unwrap();
        let range = value.range();
        source
            .contents
            .replace_range(range, &format!("<VALUE>{lexeme}</VALUE>"));
        let changed = validate(&files);
        // Definition-valid values raise no definition diagnostic; only the
        // fixed target policy (SC1) reports, in its own scope.
        let codes: Vec<_> = changed
            .diagnostics
            .iter()
            .map(|diagnostic| (diagnostic.scope, diagnostic.code.as_str()))
            .collect();
        let expected: &[_] = if parameter == "OsScalabilityClass" {
            &[(
                ValidationScope::TargetGeneration,
                "TARGET_PARAMETER_UNSUPPORTED",
            )]
        } else {
            &[]
        };
        assert_eq!(codes, expected, "{parameter}: {:?}", changed.diagnostics);
    }
}

#[test]
fn every_builtin_ecuc_parameter_has_product_guidance_in_both_languages() {
    let catalog = DefinitionCatalog::builtin().unwrap();
    let messages: serde_json::Value =
        serde_json::from_str(include_str!("../../src/messages.json")).unwrap();
    let mut used = std::collections::BTreeSet::new();
    let mut modules = std::collections::BTreeSet::new();
    let mut count = 0;
    const AUTRA_ROOT: &str = "/AUTOSAR_Autra/EcucDefs/";
    for definition in catalog.definitions().filter(|definition| {
        (definition.definition_id.starts_with(ROOT)
            || definition.definition_id.starts_with(AUTRA_ROOT))
            && definition.kind.is_some()
    }) {
        count += 1;
        let suffix = definition
            .definition_id
            .strip_prefix(ROOT)
            .or_else(|| definition.definition_id.strip_prefix(AUTRA_ROOT))
            .unwrap();
        modules.insert(suffix.split('/').next().unwrap());
        let Some(autosar_config_core::LocalizedText::Message(message)) = &definition.description
        else {
            panic!("{} has no product guidance", definition.definition_id);
        };
        assert!(
            message.params.is_empty(),
            "guidance must be reusable without UI context"
        );
        assert!(message.key.starts_with("backend.definitions.description."));
        used.insert(message.key.as_ref());
        for language in ["zh-CN", "en"] {
            let text = messages[language][message.key.as_ref()].as_str().unwrap();
            assert!(
                !text.trim().is_empty(),
                "{} {language}",
                definition.definition_id
            );
            assert!(!text.contains("{{"), "guidance must be self-contained");
        }
        assert_ne!(
            messages["zh-CN"][message.key.as_ref()],
            messages["en"][message.key.as_ref()]
        );
    }
    let authored: std::collections::BTreeSet<_> = messages["en"]
        .as_object()
        .unwrap()
        .keys()
        .filter(|key| key.starts_with("backend.definitions.description."))
        .map(String::as_str)
        .collect();
    assert_eq!(
        used, authored,
        "orphaned guidance is not reachable through the catalog"
    );
    assert_eq!(count, 1182);
    assert_eq!(modules.len(), 40);
}

#[test]
fn guidance_reaches_present_absent_and_creation_fields_without_changing_sources() {
    use autosar_config_core::{LocalizedText, Workspace};
    let directory = Directory::new();
    let path = directory.0.join("can.arxml");
    let catalog = DefinitionCatalog::builtin().unwrap();
    let id = format!("{ROOT}Can/CanGeneral/CanDevErrorDetect");
    let absent = format!("{ROOT}Can/CanGeneral/CanVersionInfoApi");
    let xml = crate::support::rule_inputs::document(&module(
        &format!("{ROOT}Can"),
        "Can",
        &container(
            &format!("{ROOT}Can/CanGeneral"),
            "General",
            &field(&catalog, &id, "true"),
            "",
        ),
    ));
    fs::write(&path, &xml).unwrap();
    let workspace = Workspace::open(vec![path.clone()]).unwrap();
    let fingerprint = workspace.input_fingerprint().unwrap();
    let projection = workspace.project_projection(&fingerprint).unwrap();
    let wire = serde_json::to_value(&projection).unwrap();
    for definition_id in [&id, &absent] {
        let field = projection
            .fields
            .iter()
            .find(|field| &field.definition.definition_id == definition_id)
            .unwrap();
        assert_eq!(
            field.definition.description,
            catalog.get(definition_id).unwrap().description
        );
        assert!(matches!(
            field.definition.description,
            Some(LocalizedText::Message(_))
        ));
        let serialized = wire["fields"]
            .as_array()
            .unwrap()
            .iter()
            .find(|field| field["definitionId"] == **definition_id)
            .unwrap();
        assert_eq!(
            serialized["description"],
            serde_json::to_value(&field.definition.description).unwrap()
        );
        let templates = wire["definitionTemplates"].as_object().unwrap();
        let creation = templates
            .values()
            .flat_map(|template| template["fields"].as_array().unwrap())
            .find(|field| field["definitionId"] == **definition_id)
            .unwrap();
        assert_eq!(creation["description"], serialized["description"]);
    }
    let absent_field = projection
        .fields
        .iter()
        .find(|field| field.definition.definition_id == absent)
        .unwrap();
    assert!(matches!(
        absent_field.current,
        autosar_config_core::project_model::ValueState::Absent
    ));
    assert_eq!(workspace.input_fingerprint().unwrap(), fingerprint);
    assert_eq!(fs::read_to_string(path).unwrap(), xml);
    assert_eq!(
        workspace
            .source_text(&projection.sources[0].source_id)
            .unwrap(),
        xml
    );
}

#[test]
fn large_projection_normalizes_reference_targets_and_instance_templates() {
    let dir = Directory::new();
    let mut pdus = String::new();
    let mut com_pdus = String::new();
    for idx in 0..80 {
        pdus.push_str(&format!(
            "<ECUC-CONTAINER-VALUE><SHORT-NAME>Pdu_{idx:03}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/PduLength</DEFINITION-REF><VALUE>8</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES></ECUC-CONTAINER-VALUE>"
        ));
        com_pdus.push_str(&format!(
            "<ECUC-CONTAINER-VALUE><SHORT-NAME>ComIPdu_{idx:03}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu</DEFINITION-REF><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Test/EcuC/EcucConfigSet/EcucPduCollection/Pdu_{idx:03}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"
        ));
    }
    let xml = crate::support::rule_inputs::document(&format!(
        r#"
        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>EcuC</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/EcuC</DEFINITION-REF>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>EcucConfigSet</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet</DEFINITION-REF>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>EcucPduCollection</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection</DEFINITION-REF>
                  <SUB-CONTAINERS>{pdus}</SUB-CONTAINERS>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>Com</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Com</DEFINITION-REF>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>ComConfig</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig</DEFINITION-REF>
              <SUB-CONTAINERS>{com_pdus}</SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
"#
    ));
    let path = dir.0.join("large-normalized.arxml");
    fs::write(&path, &xml).unwrap();
    let workspace = autosar_config_core::Workspace::open(vec![path]).unwrap();
    let fingerprint = workspace.input_fingerprint().unwrap();
    let projection = workspace.project_projection(&fingerprint).unwrap();

    // Normalized projection omits Cartesian per-field/per-parent duplication.
    assert!(projection.reference_candidates.is_empty());
    assert!(projection.instance_definitions.is_empty());

    // Reference targets are deduplicated once per reference definition.
    let com_pdu_ref_def = "/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef";
    let targets = projection
        .reference_targets_by_definition
        .get(com_pdu_ref_def)
        .expect("normalized ComPduIdRef targets");
    assert_eq!(targets.len(), 80);

    // Parent creation options reference shared definition templates.
    let com_config = projection
        .objects
        .iter()
        .find(|obj| obj.short_name == "ComConfig")
        .unwrap();
    let child_defs = projection
        .parent_instance_definitions
        .get(&com_config.object_id)
        .expect("ComConfig child definitions");
    let com_ipdu_def = "/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu";
    assert!(child_defs.iter().any(|def| def == com_ipdu_def));
    assert!(projection.definition_templates.contains_key(com_ipdu_def));

    // Rebuilding projection yields identical stable IDs.
    let second = workspace.project_projection(&fingerprint).unwrap();
    assert_eq!(projection.objects.len(), second.objects.len());
    assert_eq!(
        projection
            .objects
            .iter()
            .map(|o| &o.object_id)
            .collect::<Vec<_>>(),
        second
            .objects
            .iter()
            .map(|o| &o.object_id)
            .collect::<Vec<_>>()
    );
}
