use super::{DefinitionCatalog, NS, parent};
use crate::model::Severity;
use crate::project_model::{
    ConfigurationDiagnostic, DefinitionDescriptor, RuleCoverage, ScopeValidation, TypedValue,
    ValidationScope, ValidationStatus, ValidationWitness, ValueKind,
};
use roxmltree::{Document, Node, NodeId};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;

pub(crate) fn identifier(value: &str) -> bool {
    let mut bytes = value.bytes();
    bytes
        .next()
        .is_some_and(|b| b.is_ascii_alphabetic() || b == b'_')
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

pub(crate) fn integer(raw: &str) -> Result<i128, crate::message::LocalizedText> {
    let (negative, raw) = match raw.strip_prefix('-') {
        Some(raw) => (true, raw),
        None => (false, raw.strip_prefix('+').unwrap_or(raw)),
    };
    let result = if let Some(raw) = raw.strip_prefix("0x").or_else(|| raw.strip_prefix("0X")) {
        i128::from_str_radix(raw, 16)
    } else {
        raw.parse::<i128>()
    }
    .map_err(|_| {
        crate::product_message!("backend.definitions.validation.exact_integer_required")
    })?;
    if negative {
        result.checked_neg().ok_or_else(|| {
            crate::product_message!("backend.definitions.validation.integer_overflow")
        })
    } else {
        Ok(result)
    }
}

pub(super) fn value(
    definition: &DefinitionDescriptor,
    value: &TypedValue,
) -> Result<(), crate::message::LocalizedText> {
    if definition.kind != Some(value.kind) {
        return Err(crate::product_message!(
            "backend.definitions.validation.value_kind_mismatch"
        ));
    }
    let raw = value.lexeme.trim();
    match value.kind {
        ValueKind::Integer => {
            let parsed = integer(raw)?;
            if definition
                .minimum
                .as_deref()
                .map(integer)
                .transpose()?
                .is_some_and(|min| parsed < min)
                || definition
                    .maximum
                    .as_deref()
                    .map(integer)
                    .transpose()?
                    .is_some_and(|max| parsed > max)
            {
                return Err(crate::product_message!(
                    "backend.definitions.validation.integer_out_of_range"
                ));
            }
        }
        ValueKind::Float => {
            let parsed = raw.parse::<f64>().map_err(|_| {
                crate::product_message!("backend.definitions.validation.float_lexeme_required")
            })?;
            if !parsed.is_finite() {
                return Err(crate::product_message!(
                    "backend.definitions.validation.nonfinite_float_forbidden"
                ));
            }
            let bound = |raw: &str| {
                raw.parse::<f64>().map_err(|_| {
                    crate::product_message!(
                        "backend.definitions.validation.invalid_metadata_float_bound"
                    )
                })
            };
            if definition
                .minimum
                .as_deref()
                .map(bound)
                .transpose()?
                .is_some_and(|min| parsed < min)
                || definition
                    .maximum
                    .as_deref()
                    .map(bound)
                    .transpose()?
                    .is_some_and(|max| parsed > max)
            {
                return Err(crate::product_message!(
                    "backend.definitions.validation.float_out_of_range"
                ));
            }
        }
        ValueKind::Boolean if !matches!(raw, "true" | "false" | "1" | "0") => {
            return Err(crate::product_message!(
                "backend.definitions.validation.boolean_lexeme_required"
            ));
        }
        ValueKind::Enumeration if !definition.enumeration.iter().any(|literal| literal == raw) => {
            return Err(crate::product_message!(
                "backend.definitions.validation.undeclared_enumeration_literal"
            ));
        }
        ValueKind::FunctionName
            if !identifier(raw)
                || matches!(
                    raw,
                    "auto"
                        | "break"
                        | "case"
                        | "char"
                        | "const"
                        | "continue"
                        | "default"
                        | "do"
                        | "double"
                        | "else"
                        | "enum"
                        | "extern"
                        | "float"
                        | "for"
                        | "goto"
                        | "if"
                        | "inline"
                        | "int"
                        | "long"
                        | "register"
                        | "restrict"
                        | "return"
                        | "short"
                        | "signed"
                        | "sizeof"
                        | "static"
                        | "struct"
                        | "switch"
                        | "typedef"
                        | "union"
                        | "unsigned"
                        | "void"
                        | "volatile"
                        | "while"
                        | "_Bool"
                        | "_Complex"
                        | "_Imaginary"
                ) =>
        {
            return Err(crate::product_message!(
                "backend.definitions.validation.function_identifier_required"
            ));
        }
        ValueKind::Reference
            if !raw.starts_with('/') || raw.split('/').skip(1).any(|part| !identifier(part)) =>
        {
            return Err(crate::product_message!(
                "backend.definitions.validation.absolute_reference_required"
            ));
        }
        _ => {}
    }
    Ok(())
}

fn child<'a, 'input>(node: Node<'a, 'input>, tag: &str) -> Option<Node<'a, 'input>> {
    node.children().find(|n| {
        n.is_element() && n.tag_name().namespace() == Some(NS) && n.tag_name().name() == tag
    })
}

fn text<'a, 'input>(node: Node<'a, 'input>, tag: &str) -> Option<std::borrow::Cow<'a, str>> {
    child(node, tag).map(super::xml_text_trimmed)
}

const ECUM_DEFAULT_TARGET: &str =
    "/AUTOSAR/EcucDefs/EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMDefaultShutdownTarget";

/// ECUC_EcuM_00205 / ECUC_EcuM_00106 have target-dependent presence requirements.
pub(crate) fn ecum_default_mode_active_target(definition_id: &str) -> Option<&'static str> {
    let (parent, name) = definition_id.rsplit_once('/')?;
    if parent != ECUM_DEFAULT_TARGET {
        return None;
    }
    match name {
        "EcuMDefaultResetModeRef" => Some("EcuMShutdownTargetReset"),
        "EcuMDefaultSleepModeRef" => Some("EcuMShutdownTargetSleep"),
        _ => None,
    }
}

/// Keep MOD metadata intact; only the effective validation lower bound changes.
fn ecum_inactive_default_mode(node: Node<'_, '_>, definition_id: &str) -> bool {
    let Some(active) = ecum_default_mode_active_target(definition_id) else {
        return false;
    };
    let states: Vec<_> = child(node, "PARAMETER-VALUES")
        .into_iter()
        .flat_map(|values| values.children())
        .filter(|entry| {
            text(*entry, "DEFINITION-REF").as_deref()
                == Some(&format!("{ECUM_DEFAULT_TARGET}/EcuMDefaultShutdownTarget"))
        })
        .collect();
    let [state] = states.as_slice() else {
        return false;
    };
    if child(*state, "VARIATION-POINT").is_some() {
        return false;
    }
    matches!(text(*state, "VALUE").as_deref(), Some(value)
        if matches!(value, "EcuMShutdownTargetOff" | "EcuMShutdownTargetReset" | "EcuMShutdownTargetSleep") && value != active)
}

fn object(node: Node<'_, '_>) -> String {
    let mut names: Vec<_> = node
        .ancestors()
        .filter_map(|node| text(node, "SHORT-NAME"))
        .collect();
    names.reverse();
    format!("/{}", names.join("/"))
}

pub(super) fn diagnostic(
    location: (Option<String>, Option<String>),
    code: &str,
    severity: Severity,
    message: crate::message::LocalizedText,
    remedy: crate::message::LocalizedText,
    constraint: crate::message::LocalizedText,
    counterexample: crate::message::LocalizedText,
) -> ConfigurationDiagnostic {
    let (file, path) = location;
    ConfigurationDiagnostic {
        diagnostic_id: None,
        remediations: Vec::new(),
        scope: ValidationScope::Definition,
        rule_id: format!("native.definition.{code}"),
        severity,
        code: code.into(),
        message,
        remedy,
        file,
        path,
        source_id: None,
        object_id: None,
        field_id: None,
        witness: Some(ValidationWitness {
            rule_id: format!("native.definition.{code}"),
            subjects: Vec::new(), // Workspace binds these to stable subject identities.
            constraint,
            counterexample,
        }),
    }
}

fn check_document_source(file: &Path, source: &str) -> Result<(), crate::LocalizedText> {
    if source.len() > 50 * 1024 * 1024
        || source.contains("<!DOCTYPE")
        || source.contains("<!ENTITY")
    {
        return Err(crate::product_message!(
            "backend.definitions.validation.unsafe_source",
            "file" => file.display()
        ));
    }
    Ok(())
}

fn check_document_root(file: &Path, document: &Document<'_>) -> Result<(), crate::LocalizedText> {
    if document.root_element().tag_name().name() != "AUTOSAR"
        || document.root_element().tag_name().namespace() != Some(NS)
    {
        return Err(crate::product_message!(
            "backend.definitions.validation.autosar_cp_xml_required",
            "file" => file.display()
        ));
    }
    Ok(())
}

pub(super) fn documents(
    catalog: &DefinitionCatalog,
    files: &[(&Path, &str)],
) -> Result<ScopeValidation, crate::message::LocalizedText> {
    let documents: Vec<_> = files
        .iter()
        .map(|(file, source)| {
            check_document_source(file, source)?;
            let document =
                Document::parse(source).map_err(|error| format!("{}: {error}", file.display()))?;
            check_document_root(file, &document)?;
            Ok::<_, crate::LocalizedText>(document)
        })
        .collect::<Result<_, _>>()?;
    validate_trees(catalog, files, &documents).map(|(scope, _)| scope)
}

type CheckedComposition = Option<std::sync::Arc<crate::integration::CompositionInputs>>;

impl DefinitionCatalog {
    /// Only reuse trees for the exact sources just checked by validate_native
    /// (size, entity declarations, AUTOSAR root and namespace included).
    pub(crate) fn validate_parsed_documents(
        &self,
        files: &[(&Path, &str)],
        documents: &[Document<'_>],
    ) -> Result<(ScopeValidation, CheckedComposition), crate::LocalizedText> {
        if files.len() != documents.len()
            || !files
                .iter()
                .zip(documents)
                .all(|((_, text), doc)| std::ptr::eq(*text, doc.input_text()))
        {
            return self.validate_documents(files).map(|scope| (scope, None));
        }
        for ((file, text), doc) in files.iter().zip(documents) {
            check_document_source(file, text)?;
            check_document_root(file, doc)?;
        }
        validate_trees(self, files, documents)
    }
}

fn validate_trees(
    catalog: &DefinitionCatalog,
    files: &[(&Path, &str)],
    documents: &[Document<'_>],
) -> Result<(ScopeValidation, CheckedComposition), crate::LocalizedText> {
    let mut result = ScopeValidation {
        scope: ValidationScope::Definition,
        status: ValidationStatus::Passed,
        coverage: Vec::new(),
        diagnostics: Vec::new(),
    };
    let named_paths: Vec<_> = documents
        .iter()
        .map(|document| {
            crate::xml_paths::NamedPaths::new(document, |node| {
                text(node, "SHORT-NAME").map(|name| name.into_owned())
            })
        })
        .collect();
    let mut objects = BTreeMap::new();
    for ((document, (file, _)), names) in documents.iter().zip(files).zip(&named_paths) {
        for node in document
            .descendants()
            .filter(|n| n.is_element() && n.tag_name().namespace() == Some(NS))
        {
            if names.is_named(node) && node.tag_name().name() != "AR-PACKAGE" {
                let path = names.path(node).to_owned();
                if objects.insert(path.clone(), node).is_some() {
                    result.diagnostics.push(diagnostic(
                        (Some(file.display().to_string()), Some(path.clone())),
                        "OBJECT_DUPLICATE",
                        Severity::Error,
                        crate::product_message!(
                            "backend.definitions.validation.duplicate_object_path"
                        ),
                        crate::product_message!(
                            "backend.definitions.validation.assign_unique_object_paths"
                        ),
                        crate::product_message!(
                            "backend.definitions.validation.unique_object_paths_constraint"
                        ),
                        path.as_str().into(),
                    ));
                }
            }
        }
    }
    let mut module_counts: BTreeMap<&str, u32> = BTreeMap::new();
    let mut seen = BTreeSet::new();
    let mut references = HashSet::new();
    let mut catalog_children_cache: HashMap<&str, Vec<&DefinitionDescriptor>> = HashMap::new();
    for (source_index, (document, (file, _))) in documents.iter().zip(files).enumerate() {
        // Precompute document-wide structural facts in a single O(N) pass so
        // descendant/ancestor checks never degrade to O(N^2) on large modules.
        #[derive(Default, Clone, Copy)]
        struct Structure {
            definition: Option<NodeId>,
            owner: Option<NodeId>,
            variation_child: bool,
            variation_ancestor: bool,
            unsupported_edition: bool,
        }
        let mut structure = vec![Structure::default(); document.descendants().len()];
        let mut direct_ecuc_children: HashMap<NodeId, Vec<NodeId>> = HashMap::new();

        for node in document.descendants().filter(Node::is_element) {
            let ns_ok = node.tag_name().namespace() == Some(NS);
            let tag = node.tag_name().name();
            if let Some(parent_elem) = node.parent_element() {
                let parent = &mut structure[parent_elem.id().get_usize()];
                if tag == "DEFINITION-REF" && ns_ok {
                    parent.definition.get_or_insert(node.id());
                } else if tag == "VARIATION-POINT" {
                    parent.variation_child = true;
                } else if tag == "ECUC-DEF-EDITION"
                    && ns_ok
                    && super::xml_text_trimmed(node).as_ref() != "4.10.0"
                {
                    parent.unsupported_edition = true;
                }
            }
        }
        for node in document.descendants().filter(Node::is_element) {
            let id = node.id();
            if let Some(parent) = node.parent_element() {
                let inherited = structure[parent.id().get_usize()];
                let current = &mut structure[id.get_usize()];
                current.variation_ancestor =
                    inherited.variation_child || inherited.variation_ancestor;
                current.unsupported_edition |= inherited.unsupported_edition;
                current.owner = if inherited.definition.is_some() {
                    Some(parent.id())
                } else {
                    inherited.owner
                };
                if let Some(owner) = current.owner
                    && current.definition.is_some()
                {
                    direct_ecuc_children.entry(owner).or_default().push(id);
                }
            }
        }

        let file_string = file.display().to_string();
        for node in document
            .descendants()
            .filter(|n| n.is_element() && n.tag_name().namespace() == Some(NS))
        {
            let facts = structure[node.id().get_usize()];
            let Some(def_ref) = facts.definition.and_then(|id| document.get_node(id)) else {
                continue;
            };
            let definition_text = super::xml_text_trimmed(def_ref);
            let id = definition_text.as_ref();
            let mut issue = |code: &str,
                             severity,
                             message: crate::message::LocalizedText,
                             constraint: crate::message::LocalizedText,
                             example: crate::message::LocalizedText| {
                let mut issue = diagnostic(
                    (
                        Some(file_string.clone()),
                        Some(named_paths[source_index].path(node).to_owned()),
                    ),
                    code,
                    severity,
                    message,
                    crate::product_message!(
                        "backend.definitions.validation.repair_using_definition"
                    ),
                    constraint,
                    example,
                );
                if let Some(witness) = &mut issue.witness {
                    let range = node.range();
                    witness
                        .subjects
                        .push(format!("entry-range:{}:{}", range.start, range.end));
                    if let Some(target) = text(node, "VALUE-REF")
                        .filter(|target| objects.contains_key(target.as_ref()))
                    {
                        witness.subjects.push(target.into_owned());
                    }
                }
                result.diagnostics.push(issue);
            };
            let Some(definition) = catalog.get(id) else {
                issue(
                    "DEFINITION_UNKNOWN",
                    Severity::Warning,
                    crate::product_message!(
                        "backend.definitions.validation.definition_unavailable"
                    ),
                    crate::product_message!(
                        "backend.definitions.validation.accepted_definition_constraint"
                    ),
                    id.into(),
                );
                result.coverage.push(RuleCoverage {
                    rule_id: "native.definition.coverage".into(),
                    scope: ValidationScope::Definition,
                    subjects: vec![id.into()],
                    supported: false,
                    reason: Some(crate::product_message!(
                        "backend.definitions.validation.no_accepted_definition"
                    )),
                });
                continue;
            };
            let mut metadata_cache: Option<String> = None;
            let mut metadata_json = || -> Result<String, String> {
                if let Some(cached) = &metadata_cache {
                    return Ok(cached.clone());
                }
                let serialized =
                    serde_json::to_string(definition).map_err(|error| error.to_string())?;
                metadata_cache = Some(serialized.clone());
                Ok(serialized)
            };
            if seen.insert(id.to_string()) {
                result.coverage.push(RuleCoverage {
                    rule_id: "native.definition.constraints".into(),
                    scope: ValidationScope::Definition,
                    subjects: vec![id.into()],
                    supported: definition.writable,
                    reason: definition.reason.clone(),
                });
            }
            let definition_refs = node
                .children()
                .filter(|child| {
                    child.is_element()
                        && child.tag_name().namespace() == Some(NS)
                        && child.tag_name().name() == "DEFINITION-REF"
                })
                .count();
            if definition_refs != 1 {
                issue(
                    "DEFINITION_CARDINALITY",
                    Severity::Error,
                    crate::product_message!(
                        "backend.definitions.validation.definition_reference_cardinality"
                    ),
                    "1".into(),
                    definition_refs.to_string().into(),
                );
            }
            if def_ref.attribute("DEST") != Some(definition.element_kind.as_str()) {
                let metadata = metadata_json()?;
                issue(
                    "DEFINITION_DEST",
                    Severity::Error,
                    crate::product_message!(
                        "backend.definitions.validation.definition_dest_mismatch"
                    ),
                    metadata.as_str().into(),
                    def_ref.attribute("DEST").unwrap_or("").into(),
                );
            }
            let tag = node.tag_name().name();
            let expected = match definition.kind {
                None if definition.element_kind == "ECUC-MODULE-DEF" => {
                    "ECUC-MODULE-CONFIGURATION-VALUES"
                }
                None => "ECUC-CONTAINER-VALUE",
                Some(ValueKind::Integer | ValueKind::Float | ValueKind::Boolean) => {
                    "ECUC-NUMERICAL-PARAM-VALUE"
                }
                Some(ValueKind::Reference)
                    if definition.element_kind == "ECUC-INSTANCE-REFERENCE-DEF" =>
                {
                    "ECUC-INSTANCE-REFERENCE-VALUE"
                }
                Some(ValueKind::Reference) => "ECUC-REFERENCE-VALUE",
                Some(_) => "ECUC-TEXTUAL-PARAM-VALUE",
            };
            if tag != expected {
                issue(
                    "DEFINITION_KIND",
                    Severity::Error,
                    crate::product_message!("backend.definitions.validation.entry_kind_mismatch"),
                    expected.into(),
                    tag.into(),
                );
            }
            let wrapper = node
                .parent()
                .map(|parent| parent.tag_name().name())
                .unwrap_or("");
            let placement = match tag {
                "ECUC-MODULE-CONFIGURATION-VALUES" => wrapper == "ELEMENTS",
                "ECUC-CONTAINER-VALUE" => matches!(wrapper, "CONTAINERS" | "SUB-CONTAINERS"),
                "ECUC-REFERENCE-VALUE" | "ECUC-INSTANCE-REFERENCE-VALUE" => {
                    wrapper == "REFERENCE-VALUES"
                }
                _ => wrapper == "PARAMETER-VALUES",
            };
            if !placement {
                issue(
                    "DEFINITION_STRUCTURE",
                    Severity::Error,
                    crate::product_message!(
                        "backend.definitions.validation.entry_wrapper_mismatch"
                    ),
                    expected.into(),
                    wrapper.into(),
                );
            }
            if !definition.writable
                || facts.variation_child
                || facts.variation_ancestor
                || facts.unsupported_edition
                || node.children().any(|n| {
                    n.tag_name().name() == "VALUE-EXPR"
                        || (n.tag_name().name() == "VALUE-IREF"
                            && definition.definition_id
                                != "/AUTOSAR/EcucDefs/EcuC/EcucPartitionCollection/EcucPartition/EcucPartitionSoftwareComponentInstanceRef")
                })
                || node
                    .children()
                    .filter(|child| matches!(child.tag_name().name(), "VALUE" | "VALUE-REF"))
                    .any(|value| value.children().any(|child| child.is_element()))
            {
                let metadata = metadata_json()?;
                issue(
                    "SEMANTICS_UNSUPPORTED",
                    Severity::Warning,
                    crate::product_message!(
                        "backend.definitions.validation.unsupported_semantics_readonly"
                    ),
                    metadata.as_str().into(),
                    id.into(),
                );
                result.coverage.push(RuleCoverage {
                    rule_id: "native.definition.opaque".into(),
                    scope: ValidationScope::Definition,
                    subjects: vec![id.into()],
                    supported: false,
                    reason: Some(crate::product_message!(
                        "backend.definitions.validation.unsupported_value_semantics"
                    )),
                });
                continue;
            }
            if definition.element_kind == "ECUC-MODULE-DEF" {
                let count = module_counts
                    .entry(definition.definition_id.as_str())
                    .or_default();
                *count += 1;
                if definition
                    .upper_multiplicity
                    .is_some_and(|upper| *count > upper)
                {
                    let metadata = metadata_json()?;
                    issue(
                        "MODULE_MULTIPLICITY",
                        Severity::Error,
                        crate::product_message!(
                            "backend.definitions.validation.invalid_module_multiplicity"
                        ),
                        metadata.as_str().into(),
                        count.to_string().into(),
                    );
                }
            }
            if let Some(owner) = facts.owner {
                let owner_text = structure[owner.get_usize()]
                    .definition
                    .and_then(|id| document.get_node(id))
                    .map(super::xml_text_trimmed)
                    .unwrap_or_default();
                let owner_id = owner_text.as_ref();
                let mut expected_parent = parent(id);
                while expected_parent != Some(owner_id)
                    && expected_parent
                        .and_then(|id| catalog.get(id))
                        .is_some_and(|d| d.element_kind == "ECUC-CHOICE-CONTAINER-DEF")
                {
                    expected_parent = expected_parent.and_then(parent);
                }
                if expected_parent != Some(owner_id) {
                    issue(
                        "DEFINITION_PARENT",
                        Severity::Error,
                        crate::product_message!(
                            "backend.definitions.validation.definition_parent_mismatch"
                        ),
                        parent(id).unwrap_or("").into(),
                        owner_id.into(),
                    );
                }
            }
            if let Some(kind) = definition.kind {
                if kind == ValueKind::Reference {
                    let instance = definition.element_kind == "ECUC-INSTANCE-REFERENCE-DEF";
                    let iref = child(node, "VALUE-IREF");
                    if instance {
                        let context = iref.and_then(|iref| child(iref, "CONTEXT-ELEMENT-REF"));
                        let target = iref.and_then(|iref| child(iref, "TARGET-REF"));
                        let valid = node
                            .children()
                            .filter(|child| child.has_tag_name("VALUE-IREF"))
                            .count()
                            == 1
                            && iref.is_some_and(|iref| {
                                iref.children().filter(|n| n.is_element()).count() == 2
                            })
                            && context.is_some_and(|context| {
                                context.attribute("DEST") == Some("ROOT-SW-COMPOSITION-PROTOTYPE")
                                    && objects
                                        .get(super::xml_text_trimmed(context).as_ref())
                                        .is_some_and(|root| {
                                            root.tag_name().name()
                                                == "ROOT-SW-COMPOSITION-PROTOTYPE"
                                                && text(*root, "SOFTWARE-COMPOSITION-TREF")
                                                    .is_some_and(|composition| {
                                                        target.is_some_and(|target| {
                                                            objects
                                                                .get(
                                                                    super::xml_text_trimmed(target)
                                                                        .as_ref(),
                                                                )
                                                                .is_some_and(|target| {
                                                                    target.ancestors().skip(1).find(
                                                                        |owner| {
                                                                            child(
                                                                                *owner,
                                                                                "SHORT-NAME",
                                                                            )
                                                                            .is_some()
                                                                        },
                                                                    ) == objects
                                                                        .get(composition.as_ref())
                                                                        .copied()
                                                                })
                                                        })
                                                    })
                                        })
                            });
                        if !valid {
                            let metadata = metadata_json()?;
                            issue(
                                "REFERENCE_CONTEXT",
                                Severity::Error,
                                crate::product_message!(
                                    "backend.definitions.validation.reference_target_not_allowed"
                                ),
                                "ROOT-SW-COMPOSITION-PROTOTYPE/SW-COMPONENT-PROTOTYPE".into(),
                                metadata.as_str().into(),
                            );
                        }
                    }
                    let reference = if instance {
                        iref.and_then(|iref| child(iref, "TARGET-REF"))
                    } else {
                        child(node, "VALUE-REF")
                    };
                    let Some(reference) = reference else {
                        let metadata = metadata_json()?;
                        issue(
                            "REFERENCE_MISSING",
                            Severity::Error,
                            crate::product_message!(
                                "backend.definitions.validation.reference_missing"
                            ),
                            metadata.as_str().into(),
                            crate::product_message!(
                                "backend.definitions.validation.reference_absent_witness"
                            ),
                        );
                        continue;
                    };
                    let target_text = super::xml_text_trimmed(reference);
                    let dest = reference.attribute("DEST").unwrap_or("");
                    let owner = facts
                        .owner
                        .and_then(|id| document.get_node(id))
                        .map(|owner| owner.range().start)
                        .unwrap_or(node.range().start);
                    let key = (
                        source_index,
                        owner,
                        definition.definition_id.as_str(),
                        target_text,
                        dest,
                    );
                    let raw = key.3.as_ref();
                    if references.contains(&key) {
                        let metadata = metadata_json()?;
                        issue(
                            "REFERENCE_DUPLICATE",
                            Severity::Error,
                            crate::product_message!(
                                "backend.definitions.validation.duplicate_reference_target"
                            ),
                            metadata.as_str().into(),
                            dest.into(),
                        );
                    }
                    if !definition
                        .reference_destinations
                        .iter()
                        .any(|allowed| allowed == dest)
                    {
                        let metadata = metadata_json()?;
                        issue(
                            "REFERENCE_DESTINATION",
                            Severity::Error,
                            crate::product_message!(
                                "backend.definitions.validation.reference_destination_not_allowed"
                            ),
                            metadata.as_str().into(),
                            dest.into(),
                        );
                    }
                    match objects.get(raw) {
                        None => {
                            let metadata = metadata_json()?;
                            issue(
                                "REFERENCE_UNRESOLVED",
                                Severity::Error,
                                crate::product_message!(
                                    "backend.definitions.validation.reference_unresolved"
                                ),
                                metadata.as_str().into(),
                                raw.into(),
                            );
                        }
                        Some(target) => {
                            if target.tag_name().name() != dest {
                                issue(
                                    "REFERENCE_DEST",
                                    Severity::Error,
                                    crate::product_message!(
                                        "backend.definitions.validation.reference_dest_mismatch"
                                    ),
                                    target.tag_name().name().into(),
                                    dest.into(),
                                );
                            }
                            if let Some(targets) = catalog.targets.get(id) {
                                let target_id = text(*target, "DEFINITION-REF").unwrap_or_default();
                                if !targets.iter().any(|allowed| allowed == target_id.as_ref()) {
                                    issue(
                                        "REFERENCE_TARGET",
                                        Severity::Error,
                                        crate::product_message!(
                                            "backend.definitions.validation.reference_target_not_allowed"
                                        ),
                                        targets.join("|").into(),
                                        target_id.as_ref().into(),
                                    );
                                }
                            }
                        }
                    }
                    references.insert(key);
                } else {
                    let values: Vec<_> = node
                        .children()
                        .filter(|n| n.tag_name().name() == "VALUE")
                        .collect();
                    if values.len() != 1 {
                        issue(
                            "VALUE_CARDINALITY",
                            Severity::Error,
                            crate::product_message!(
                                "backend.definitions.validation.value_cardinality"
                            ),
                            "1".into(),
                            values.len().to_string().into(),
                        );
                    } else {
                        let typed = TypedValue {
                            kind,
                            lexeme: super::xml_text(values[0]).into_owned(),
                        };
                        if let Err(error) = value(definition, &typed) {
                            let metadata = metadata_json()?;
                            issue(
                                "VALUE_RANGE",
                                Severity::Error,
                                error,
                                metadata.as_str().into(),
                                typed.lexeme.as_str().into(),
                            );
                        }
                    }
                }
            } else {
                let mut counts: BTreeMap<std::borrow::Cow<'_, str>, u32> = BTreeMap::new();
                let mut opaque_entries = BTreeSet::new();
                if let Some(children) = direct_ecuc_children.get(&node.id()) {
                    for &descendant_id in children {
                        let child = structure[descendant_id.get_usize()];
                        if let Some(child_def_ref) =
                            child.definition.and_then(|id| document.get_node(id))
                        {
                            let id = super::xml_text_trimmed(child_def_ref);
                            *counts.entry(id.clone()).or_default() += 1;
                            if child.variation_child {
                                opaque_entries.insert(id.clone());
                            }
                            if let Some(choice) = parent(&id)
                                .filter(|parent| *parent != definition.definition_id)
                                .and_then(|parent| catalog.get(parent))
                                .filter(|d| d.element_kind == "ECUC-CHOICE-CONTAINER-DEF")
                            {
                                *counts
                                    .entry(std::borrow::Cow::Borrowed(&choice.definition_id))
                                    .or_default() += 1;
                                if opaque_entries.contains(id.as_ref()) {
                                    opaque_entries
                                        .insert(std::borrow::Cow::Borrowed(&choice.definition_id));
                                }
                            }
                        }
                    }
                }
                let legacy_empty_fee =
                    definition.definition_id == "/AUTOSAR/EcucDefs/Fee" && counts.is_empty();
                let legacy_minimal_nvm_common = definition.definition_id
                    == "/AUTOSAR/EcucDefs/NvM/NvMCommon"
                    && !counts.contains_key("/AUTOSAR/EcucDefs/NvM/NvMCommon/NvMApiConfigClass");
                let child_defs = catalog_children_cache
                    .entry(definition.definition_id.as_str())
                    .or_insert_with(|| catalog.children(&definition.definition_id));
                for child in child_defs.iter().copied() {
                    if legacy_empty_fee {
                        continue;
                    }
                    if legacy_minimal_nvm_common
                        && !matches!(
                            child.definition_id.as_str(),
                            "/AUTOSAR/EcucDefs/NvM/NvMCommon/NvMCompiledConfigId"
                                | "/AUTOSAR/EcucDefs/NvM/NvMCommon/NvMDatasetSelectionBits"
                        )
                    {
                        continue;
                    }
                    if definition.definition_id == "/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor"
                        && matches!(
                            child.definition_id.as_str(),
                            "/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockEcucPartitionRef"
                                | "/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMTargetBlockReference"
                        )
                    {
                        continue;
                    }
                    let count = counts
                        .get(child.definition_id.as_str())
                        .copied()
                        .unwrap_or(0);
                    if opaque_entries.contains(child.definition_id.as_str())
                        || (!child.writable && (count > 0 || child.lower_multiplicity > 0))
                    {
                        result.coverage.push(RuleCoverage {
                            rule_id: "native.definition.conditional-cardinality".into(),
                            scope: ValidationScope::Definition,
                            subjects: vec![child.definition_id.clone()],
                            supported: false,
                            reason: Some(crate::product_message!(
                                "backend.definitions.validation.uncertifiable_entry_multiplicity"
                            )),
                        });
                        continue;
                    }
                    let lower = if ecum_inactive_default_mode(node, &child.definition_id) {
                        0
                    } else {
                        child.lower_multiplicity
                    };
                    if count < lower || child.upper_multiplicity.is_some_and(|max| count > max) {
                        issue(
                            if count < lower {
                                "MULTIPLICITY_LOWER"
                            } else {
                                "MULTIPLICITY"
                            },
                            Severity::Error,
                            if count < lower {
                                crate::product_message!(
                                    "backend.definitions.validation.missing_required_entries",
                                    "object" => object(node),
                                    "definition" => child.definition_id.rsplit('/').next().unwrap_or(&child.definition_id),
                                    "minimum" => lower,
                                    "actual" => count
                                )
                            } else {
                                crate::product_message!(
                                    "backend.definitions.validation.invalid_entry_cardinality",
                                    "object" => object(node),
                                    "definition" => child.definition_id.rsplit('/').next().unwrap_or(&child.definition_id),
                                    "multiplicity" => format!(
                                        "{}..{}",
                                        lower,
                                        child.upper_multiplicity.unwrap_or_default()
                                    ),
                                    "actual" => count
                                )
                            },
                            serde_json::to_string(child)
                                .map_err(|error| error.to_string())?
                                .into(),
                            count.to_string().into(),
                        );
                    }
                }
                if definition.element_kind == "ECUC-CHOICE-CONTAINER-DEF"
                    && opaque_entries.is_empty()
                {
                    let count: u32 = counts.values().sum();
                    if count != 1 {
                        issue(
                            if count == 0 {
                                "MULTIPLICITY_LOWER"
                            } else {
                                "CHOICE_CARDINALITY"
                            },
                            Severity::Error,
                            if count == 0 {
                                crate::product_message!(
                                    "backend.definitions.validation.missing_required_entries",
                                    "object" => object(node),
                                    "definition" => definition.definition_id.rsplit('/').next().unwrap_or(&definition.definition_id),
                                    "minimum" => 1,
                                    "actual" => count
                                )
                            } else {
                                crate::product_message!(
                                    "backend.definitions.validation.choice_cardinality"
                                )
                            },
                            "1".into(),
                            count.to_string().into(),
                        );
                    }
                }
            }
        }
    }
    cross_constraints(documents, files, &objects, &mut result);
    let composition = mainline_constraints(
        catalog,
        documents,
        files,
        &named_paths,
        &objects,
        &mut result,
    )?;
    result
        .coverage
        .sort_by(|a, b| (&a.rule_id, &a.subjects).cmp(&(&b.rule_id, &b.subjects)));
    if result
        .diagnostics
        .iter()
        .any(|issue| matches!(issue.severity, Severity::Error))
    {
        result.status = ValidationStatus::Failed;
    } else if result.coverage.iter().any(|coverage| !coverage.supported) {
        result.status = ValidationStatus::Unsupported;
    }
    Ok((result, composition))
}

fn parameter<'a, 'input>(node: Node<'a, 'input>, name: &str) -> Option<std::borrow::Cow<'a, str>> {
    node.descendants()
        .find(|n| text(*n, "DEFINITION-REF").is_some_and(|id| id.rsplit('/').next() == Some(name)))
        .and_then(|n| text(n, "VALUE"))
}

fn cross_constraints<'a, 'input>(
    documents: &[Document<'input>],
    files: &[(&Path, &str)],
    objects: &BTreeMap<String, Node<'a, 'input>>,
    result: &mut ScopeValidation,
) where
    'input: 'a,
{
    for (document, (file, _)) in documents.iter().zip(files) {
        for node in document.descendants().filter(|n| {
            n.is_element()
                && n.tag_name().name() == "ECUC-CONTAINER-VALUE"
                && text(*n, "DEFINITION-REF").is_some_and(|id| id.ends_with("/ComIPdu"))
        }) {
            result.coverage.push(RuleCoverage {
                rule_id: "native.definition.CAN_SIGNAL_OVERLAP".into(),
                scope: ValidationScope::Definition,
                subjects: vec!["/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu".into()],
                supported: true,
                reason: None,
            });
            let mut occupied: BTreeMap<i128, usize> = BTreeMap::new();
            let mut claims: Vec<(i128, i128, bool, Node<'a, 'input>, Option<usize>)> = Vec::new();
            let mut selected_signals = Vec::new();
            for reference in node.descendants().filter(|n| {
                text(*n, "DEFINITION-REF").is_some_and(|id| id.ends_with("/ComIPduSignalRef"))
            }) {
                let Some(signal) =
                    text(reference, "VALUE-REF").and_then(|path| objects.get(path.as_ref()))
                else {
                    continue;
                };
                if selected_signals.contains(signal) {
                    continue;
                }
                selected_signals.push(*signal);
                let Some((start, length)) = parameter(*signal, "ComBitPosition")
                    .and_then(|v| integer(&v).ok())
                    .zip(parameter(*signal, "ComBitSize").and_then(|v| integer(&v).ok()))
                else {
                    continue;
                };
                // A bounded CAN-oriented rule, not an unbounded iteration over malformed values.
                if !(0..=i128::from(u32::MAX)).contains(&start) || !(0..=64).contains(&length) {
                    continue;
                }
                let big_endian =
                    parameter(*signal, "ComSignalEndianness").as_deref() == Some("BIG_ENDIAN");
                let mut bit = start;
                let mut overlaps: Vec<(i128, i128, bool, Node<'a, 'input>, Vec<i128>)> = Vec::new();
                for _ in 0..length {
                    let head = occupied.insert(bit, claims.len());
                    let mut previous = head;
                    while let Some(index) = previous {
                        let (previous_start, previous_length, previous_endian, previous_node, next) =
                            claims[index];
                        if let Some(overlap) = overlaps
                            .iter_mut()
                            .find(|overlap| overlap.3 == previous_node)
                        {
                            overlap.4.push(bit);
                        } else {
                            overlaps.push((
                                previous_start,
                                previous_length,
                                previous_endian,
                                previous_node,
                                vec![bit],
                            ));
                        }
                        previous = next;
                    }
                    claims.push((start, length, big_endian, *signal, head));
                    bit = if big_endian {
                        if bit % 8 == 0 { bit + 15 } else { bit - 1 }
                    } else {
                        bit + 1
                    };
                }
                for (previous_start, previous_length, previous_endian, previous, bits) in overlaps {
                    let mut issue = diagnostic(
                        (Some(file.display().to_string()), Some(object(node))),
                        "CAN_SIGNAL_OVERLAP",
                        Severity::Error,
                        crate::product_message!(
                            "backend.definitions.validation.signal_overlap"
                        ),
                        crate::product_message!(
                            "backend.definitions.validation.assign_disjoint_signal_ranges"
                        ),
                        crate::product_message!(
                            "backend.definitions.validation.disjoint_bit_ranges_constraint"
                        ),
                        format!(
                            "{previous_start}:{previous_length}:{start}:{length}:{previous_endian}:{big_endian}:{bits:?}"
                        ).into(),
                    );
                    if let Some(witness) = &mut issue.witness {
                        witness.subjects.push(object(previous));
                        witness.subjects.push(object(*signal));
                        let range = reference.range();
                        witness
                            .subjects
                            .push(format!("entry-range:{}:{}", range.start, range.end));
                    }
                    result.diagnostics.push(issue);
                }
            }
        }
    }
}

fn mainline_constraints(
    catalog: &DefinitionCatalog,
    documents: &[Document<'_>],
    files: &[(&Path, &str)],
    named_paths: &[crate::xml_paths::NamedPaths],
    objects: &BTreeMap<String, Node<'_, '_>>,
    result: &mut ScopeValidation,
) -> Result<CheckedComposition, crate::message::LocalizedText> {
    let standard = documents.iter().any(|document| {
        document.descendants().any(|node| {
            node.tag_name().name() == "SYSTEM"
                && text(node, "CATEGORY").as_deref() == Some("ECU_EXTRACT")
        })
    });
    let required: Vec<_> = [
        "Can", "CanIf", "CanTp", "Com", "Dcm", "EcuC", "Os", "PduR", "Rte",
    ]
    .iter()
    .map(|module| format!("/AUTOSAR/EcucDefs/{module}"))
    .collect();
    if !standard {
        return Ok(None);
    }
    let (supported, inspection) =
        catalog.mainline_definition_constraints(documents.iter().zip(files).zip(named_paths).map(
            |((document, (file, _)), names)| {
                (
                    file.to_str().unwrap_or("<non-UTF8-source>"),
                    document,
                    names,
                )
            },
        ));
    result.coverage.push(RuleCoverage {
        rule_id: "native.definition.cross-module".into(),
        scope: ValidationScope::Definition,
        subjects: required,
        supported,
        reason: (!supported).then(|| {
            crate::product_message!(
                "backend.definitions.validation.unresolved_cross_module_references"
            )
        }),
    });
    let issues = match inspection {
        Ok(composition) => return Ok(Some(composition)),
        Err(issues) => issues,
    };
    let rates: Vec<_> = if issues.iter().any(|issue| issue.code == "BAUDRATE_CONFLICT") {
        documents
            .iter()
            .flat_map(|document| document.descendants())
            .filter(|node| node.tag_name().name() == "BAUDRATE")
            .map(super::xml_text_trimmed)
            .collect()
    } else {
        Vec::new()
    };
    for issue in issues {
        let values: Vec<_> = issue
            .object
            .as_ref()
            .and_then(|path| objects.get(path))
            .into_iter()
            .flat_map(|node| node.descendants())
            .filter(|node| node.tag_name().name() == "VALUE")
            .map(super::xml_text_trimmed)
            .collect();
        let dependent_rates = if issue.code == "BAUDRATE_CONFLICT" {
            rates.as_slice()
        } else {
            &[]
        };
        let counterexample =
            serde_json::to_string(&(values, dependent_rates)).map_err(|error| error.to_string())?;
        let subjects: Vec<_> = issue
            .object
            .as_ref()
            .and_then(|path| objects.get(path))
            .into_iter()
            .flat_map(|node| node.descendants())
            .filter(|node| node.tag_name().name() == "VALUE-REF")
            .map(super::xml_text_trimmed)
            .filter(|path| objects.contains_key(path.as_ref()))
            .map(std::borrow::Cow::into_owned)
            .collect();
        let mut diagnostic = diagnostic(
            (issue.file, issue.object),
            &issue.code,
            Severity::Error,
            issue.message,
            issue.remedy,
            issue.code.as_str().into(),
            counterexample.into(),
        );
        diagnostic.scope = ValidationScope::TargetGeneration;
        diagnostic.rule_id = format!("native.target-generation.{}", diagnostic.code);
        if let Some(witness) = &mut diagnostic.witness {
            witness.subjects = subjects;
            witness.rule_id = diagnostic.rule_id.clone();
        }
        result.diagnostics.push(diagnostic);
    }
    Ok(None)
}
