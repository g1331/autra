use super::{DiagnosticCategory, InputSource, PlanDiagnostic};
use roxmltree::Document;
use std::collections::{BTreeMap, HashMap};

const NS: &str = "http://autosar.org/schema/r4.0";

#[derive(Clone, Debug)]
pub(in crate::integration) struct Element {
    pub tag: String,
    pub text: String,
    pub attributes: BTreeMap<String, String>,
    pub children: Vec<usize>,
    pub parent: Option<usize>,
    pub file: std::sync::Arc<str>,
    pub object: String,
}

/// A lossless-input semantic index. Original bytes remain in InputSource;
/// this derived graph never becomes the authority for saving XML.
pub(in crate::integration) struct Graph {
    pub elements: Vec<Element>,
    pub objects: BTreeMap<String, usize>,
    pub external: BTreeMap<String, String>,
    by_kind: std::sync::OnceLock<HashMap<String, Vec<usize>>>,
    containers: std::sync::OnceLock<HashMap<String, Vec<usize>>>,
    channel_connectors: std::sync::OnceLock<HashMap<usize, Vec<usize>>>,
}

impl Graph {
    /// Index original source elements without qualifying unrelated references.
    /// Before invoking target consumers, the caller must qualify their complete
    /// object closure with `reference_diagnostics_for`; no unknown kind is inferred.
    pub fn from_catalog_target_scope(
        sources: &[InputSource],
        catalog: &crate::definitions::DefinitionCatalog,
    ) -> Result<Self, Vec<PlanDiagnostic>> {
        Self::from_schema_documents(sources, catalog, &[])
    }

    pub fn from_schema_documents(
        sources: &[InputSource],
        catalog: &crate::definitions::DefinitionCatalog,
        documents: &[Document<'_>],
    ) -> Result<Self, Vec<PlanDiagnostic>> {
        let mut graph = Self::build(sources, Self::catalog_external(catalog), documents)?;
        if sources
            .iter()
            .any(|source| source.project_identity().is_some())
        {
            graph.select_value_collection()?;
        }
        Ok(graph)
    }

    fn select_value_collection(&mut self) -> Result<(), Vec<PlanDiagnostic>> {
        let collections = self.of_kind("ECUC-VALUE-COLLECTION");
        let Some(&collection) = collections.first() else {
            return Ok(());
        };
        let error = |object: usize, message: &str| {
            vec![self.diagnostic(
                object,
                DiagnosticCategory::Input,
                "ECUC_VALUE_COLLECTION",
                message.into(),
                "Use one ECUC value collection with absolute module references.".into(),
            )]
        };
        if collections.len() != 1 {
            return Err(error(
                collection,
                "Layered generation requires one active ECUC value collection.",
            ));
        }
        if !self.descendants(collection, "VARIATION-POINT").is_empty() {
            return Err(error(
                collection,
                "Binding expressions in the ECUC value collection are unsupported.",
            ));
        }
        let mut selected = std::collections::BTreeSet::new();
        for reference in self.descendants(collection, "ECUC-MODULE-CONFIGURATION-VALUES-REF") {
            let path = &self.elements[reference].text;
            if !self.objects.get(path).is_some_and(|index| {
                self.elements[*index].tag == "ECUC-MODULE-CONFIGURATION-VALUES"
            }) {
                return Err(error(
                    reference,
                    "The ECUC value collection references an unavailable module configuration.",
                ));
            }
            if !selected.insert(path.clone()) {
                return Err(error(
                    reference,
                    "The ECUC value collection references a module more than once.",
                ));
            }
        }
        let excluded: Vec<_> = self
            .of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
            .into_iter()
            .filter(|index| !selected.contains(&self.elements[*index].object))
            .collect();
        if !excluded.is_empty() {
            let retained = self
                .objects
                .iter()
                .filter(|(_, index)| !excluded.iter().any(|module| self.within(**index, *module)))
                .map(|(path, index)| (path.clone(), *index))
                .collect();
            self.objects = retained;
            // Selection queried the unfiltered index. Rebuild for the active set.
            self.by_kind.take();
            self.containers.take();
        }
        Ok(())
    }

    fn catalog_external(
        catalog: &crate::definitions::DefinitionCatalog,
    ) -> BTreeMap<String, String> {
        catalog
            .definitions()
            .map(|definition| {
                (
                    definition.definition_id.clone(),
                    definition.element_kind.clone(),
                )
            })
            .collect()
    }

    fn build(
        sources: &[InputSource],
        external: BTreeMap<String, String>,
        documents: &[Document<'_>],
    ) -> Result<Self, Vec<PlanDiagnostic>> {
        let included: Vec<_> = sources.iter().filter(|source| !source.excluded).collect();
        let parsed;
        let documents = if documents.len() == included.len()
            && included.iter().zip(documents).all(|(source, doc)| {
                source
                    .text()
                    .is_ok_and(|text| std::ptr::eq(text, doc.input_text()))
            }) {
            documents
        } else {
            parsed = included
                .iter()
                .map(|source| {
                    let text = source.text().map_err(|diagnostic| vec![*diagnostic])?;
                    Document::parse(text).map_err(|error| {
                        vec![PlanDiagnostic::at_source(
                            source,
                            "XML_PARSE",
                            crate::product_message!("backend.integration.graph.xml_parse_failed", "error" => error),
                            crate::product_message!("backend.integration.graph.xml_syntax_repair_required"),
                        )]
                    })
                })
                .collect::<Result<Vec<_>, _>>()?;
            &parsed
        };
        Self::build_documents(
            included
                .iter()
                .zip(documents)
                .map(|(source, document)| (source.logical_path.as_str(), document, None)),
            external,
        )
    }

    fn build_documents<'a, 'input>(
        sources: impl Iterator<
            Item = (
                &'a str,
                &'a Document<'input>,
                Option<&'a crate::xml_paths::NamedPaths>,
            ),
        >,
        external: BTreeMap<String, String>,
    ) -> Result<Self, Vec<PlanDiagnostic>>
    where
        'input: 'a,
    {
        let mut graph = Self {
            elements: Vec::new(),
            objects: BTreeMap::new(),
            by_kind: Default::default(),
            containers: Default::default(),
            channel_connectors: Default::default(),
            external,
        };
        let mut diagnostics = Vec::new();
        for (file, document, indexed_names) in sources {
            let file = std::sync::Arc::<str>::from(file);
            let mut indices = vec![None; document.descendants().len()];
            // Scan each child list once, including unnamed/foreign ancestors.
            let names = std::cell::LazyCell::new(|| {
                crate::xml_paths::NamedPaths::new(document, |node| {
                    short_name(node).map(std::borrow::Cow::into_owned)
                })
            });
            let names = indexed_names.unwrap_or_else(|| &names);
            for node in document
                .descendants()
                .filter(|node| node.is_element() && node.tag_name().namespace() == Some(NS))
            {
                let parent = node
                    .parent()
                    .and_then(|parent| indices[parent.id().get_usize()]);
                let index = graph.elements.len();
                let object = names.path(node);
                graph.elements.push(Element {
                    tag: node.tag_name().name().into(),
                    text: if node.children().any(|child| child.is_element()) {
                        String::new()
                    } else {
                        crate::definitions::xml_text_trimmed(node).into_owned()
                    },
                    attributes: node
                        .attributes()
                        .map(|a| (a.name().into(), a.value().into()))
                        .collect(),
                    children: Vec::new(),
                    parent,
                    file: file.clone(),
                    object: object.to_owned(),
                });
                if let Some(parent) = parent {
                    graph.elements[parent].children.push(index);
                }
                indices[node.id().get_usize()] = Some(index);
                if names.is_named(node) && node.tag_name().name() != "AR-PACKAGE" {
                    if graph.objects.insert(object.to_owned(), index).is_some() {
                        diagnostics.push(graph.diagnostic(
                            index,
                            DiagnosticCategory::Input,
                            "OBJECT_DUPLICATE",
                            crate::product_message!(
                                "backend.integration.graph.duplicate_autosar_object_path"
                            ),
                            crate::product_message!(
                                "backend.integration.graph.duplicate_object_path_repair_required"
                            ),
                        ));
                    }
                    if graph.external.contains_key(object) {
                        diagnostics.push(graph.diagnostic(
                            index,
                            DiagnosticCategory::Input,
                            "DEFINITION_SHADOWED",
                            crate::product_message!("backend.integration.graph.input_object_shadows_pinned_ecuc_definition"),
                            crate::product_message!("backend.integration.graph.local_mod_definition_replacement_remove_required"),
                        ));
                    }
                }
            }
        }
        if diagnostics.is_empty() {
            Ok(graph)
        } else {
            Err(diagnostics)
        }
    }

    pub fn of_kind(&self, kind: &str) -> Vec<usize> {
        self.by_kind
            .get_or_init(|| {
                let mut groups = HashMap::<String, Vec<usize>>::new();
                for &index in self.objects.values() {
                    let tag = &self.elements[index].tag;
                    if let Some(group) = groups.get_mut(tag) {
                        group.push(index);
                    } else {
                        groups.insert(tag.clone(), vec![index]);
                    }
                }
                groups
            })
            .get(kind)
            .cloned()
            .unwrap_or_default()
    }

    pub fn children(&self, index: usize, tag: &str) -> Vec<usize> {
        self.elements[index]
            .children
            .iter()
            .copied()
            .filter(|index| self.elements[*index].tag == tag)
            .collect()
    }

    pub fn text(&self, index: usize, tag: &str) -> Option<&str> {
        self.elements[index]
            .children
            .iter()
            .find(|child| self.elements[**child].tag == tag)
            .map(|index| self.elements[*index].text.as_str())
    }

    // Populated after value-collection selection, in the same order as of_kind.
    pub fn containers(&self, kind: &str) -> &[usize] {
        self.containers
            .get_or_init(|| {
                let mut groups = HashMap::new();
                for index in self.of_kind("ECUC-CONTAINER-VALUE") {
                    if let Some((_, name)) = self
                        .text(index, "DEFINITION-REF")
                        .and_then(|path| path.rsplit_once('/'))
                        && super::schedule::definition_is(self, index, name)
                    {
                        groups
                            .entry(name.to_owned())
                            .or_insert_with(Vec::new)
                            .push(index);
                    }
                }
                groups
            })
            .get(kind)
            .map_or(&[], Vec::as_slice)
    }

    pub fn channel_connectors(&self, channel: usize) -> &[usize] {
        self.channel_connectors
            .get_or_init(|| {
                self.elements
                    .iter()
                    .enumerate()
                    .filter(|(_, node)| node.tag == "CAN-PHYSICAL-CHANNEL")
                    .map(|(index, _)| {
                        (
                            index,
                            self.descendants(index, "COMMUNICATION-CONNECTOR-REF"),
                        )
                    })
                    .collect()
            })
            .get(&channel)
            .map_or(&[], Vec::as_slice)
    }

    pub fn descendants(&self, index: usize, tag: &str) -> Vec<usize> {
        let mut result = Vec::new();
        // Children were appended in document order. Reverse pushes preserve it.
        let mut pending: Vec<_> = self.elements[index]
            .children
            .iter()
            .rev()
            .copied()
            .collect();
        while let Some(child) = pending.pop() {
            if self.elements[child].tag == tag {
                result.push(child);
            }
            pending.extend(self.elements[child].children.iter().rev().copied());
        }
        result
    }

    pub fn target(&self, index: usize, tag: &str) -> Option<usize> {
        self.text(index, tag)
            .and_then(|path| self.objects.get(path).copied())
    }

    pub fn within(&self, mut index: usize, ancestor: usize) -> bool {
        loop {
            if index == ancestor {
                return true;
            }
            match self.elements[index].parent {
                Some(parent) => index = parent,
                None => return false,
            }
        }
    }

    pub fn ancestor(&self, mut index: usize, tag: &str) -> Option<usize> {
        while let Some(parent) = self.elements[index].parent {
            if self.elements[parent].tag == tag {
                return Some(parent);
            }
            index = parent;
        }
        None
    }

    pub fn diagnostic(
        &self,
        index: usize,
        category: DiagnosticCategory,
        code: &str,
        message: crate::message::LocalizedText,
        remedy: crate::message::LocalizedText,
    ) -> PlanDiagnostic {
        let node = &self.elements[index];
        PlanDiagnostic {
            category,
            code: code.into(),
            file: Some(node.file.to_string()),
            object: Some(node.object.clone()),
            message,
            remedy,
        }
    }

    /// Some object to locate diagnostics about the inputs as a whole.
    pub fn context(&self) -> Result<usize, Vec<PlanDiagnostic>> {
        self.objects.values().next().copied().ok_or_else(|| {
            vec![PlanDiagnostic {
                category: DiagnosticCategory::Input,
                code: "INPUT_OBJECTS_MISSING".into(),
                file: None,
                object: None,
                message: crate::product_message!("backend.integration.graph.objects_missing"),
                remedy: crate::product_message!(
                    "backend.integration.graph.supply_object_and_correct_typed_reference"
                ),
            }]
        })
    }

    /// The element of a complete AUTOSAR path; a missing object is an
    /// unresolved reference located at that path.
    pub fn index(&self, path: &str) -> Result<usize, Vec<PlanDiagnostic>> {
        self.objects.get(path).copied().ok_or_else(|| {
            vec![PlanDiagnostic {
                category: DiagnosticCategory::Input,
                code: "REFERENCE_UNRESOLVED".into(),
                file: None,
                object: Some(path.into()),
                message: crate::message::LocalizedText::messages([
                    crate::product_message!("backend.integration.graph.referenced_autosar_object_missing"),
                    crate::product_message!("backend.integration.graph.reference_target", "target" => path),
                ]),
                remedy: crate::product_message!(
                    "backend.integration.graph.supply_object_and_correct_typed_reference"
                ),
            }]
        })
    }

    pub fn reference_diagnostics_for(
        &self,
        consumers: &std::collections::BTreeSet<String>,
    ) -> Vec<PlanDiagnostic> {
        self.audit_references(|_, element| consumers.contains(&element.object))
    }

    /// Qualify only references consumed by a structural source-owner proof.
    /// This permits excluding unrelated ECUC definition authorization.
    pub fn reference_diagnostics_for_indices(
        &self,
        consumers: &std::collections::BTreeSet<usize>,
    ) -> Vec<PlanDiagnostic> {
        self.audit_references(|index, _| consumers.contains(&index))
    }

    fn audit_references(&self, include: impl Fn(usize, &Element) -> bool) -> Vec<PlanDiagnostic> {
        let graph = self;
        let mut diagnostics = Vec::new();
        for (index, element) in graph
            .elements
            .iter()
            .enumerate()
            .filter(|(index, element)| {
                element.attributes.contains_key("DEST") && include(*index, element)
            })
        {
            if let Some(destination) = element.attributes.get("DEST") {
                let kind = graph
                    .objects
                    .get(&element.text)
                    .map(|index| graph.elements[*index].tag.as_str())
                    .or_else(|| graph.external.get(&element.text).map(String::as_str));
                let (code, message) = match kind {
                    None => (
                        "REFERENCE_UNRESOLVED",
                        crate::product_message!(
                            "backend.integration.graph.referenced_autosar_object_missing"
                        ),
                    ),
                    Some(kind)
                        if kind != destination
                            && !(kind == "MODE-GROUP"
                                && destination == "MODE-DECLARATION-GROUP-PROTOTYPE") =>
                    {
                        (
                            "REFERENCE_DEST",
                            crate::product_message!(
                                "backend.integration.graph.reference_dest_kind_mismatch"
                            ),
                        )
                    }
                    Some(_) => continue,
                };
                if kind.is_none()
                    && destination == "R-PORT-PROTOTYPE"
                    && let Some((parent, parent_index)) =
                        graph.objects.iter().rev().find(|(path, index)| {
                            element.text.starts_with(&format!("{path}/"))
                                && graph.elements[**index].tag == "SERVICE-SW-COMPONENT-TYPE"
                        })
                {
                    let mut issue = graph.diagnostic(*parent_index, DiagnosticCategory::Input,
                            "SERVICE_CLIENT_MISSING", crate::product_message!("backend.integration.graph.declared_service_client_port_missing", "parent" => parent),
                            crate::product_message!("backend.integration.graph.service_client_local_provider_binding_required"));
                    issue.object = Some(element.text.clone());
                    diagnostics.push(issue);
                }
                if kind.is_none() && destination == "BSW-MODULE-ENTRY" {
                    let mut issue = graph.diagnostic(
                        index,
                        DiagnosticCategory::Input,
                        "BSW_ENTRY_MISSING",
                        crate::product_message!(
                            "backend.integration.graph.bsw_entry_reference_missing"
                        ),
                        crate::product_message!(
                            "backend.integration.graph.supply_bsw_entry_and_implementation"
                        ),
                    );
                    issue.object = Some(element.text.clone());
                    diagnostics.push(issue);
                }
                diagnostics.push(graph.diagnostic(
                    index, DiagnosticCategory::Input, code,
                    crate::message::LocalizedText::messages([message, crate::product_message!("backend.integration.graph.reference_target", "target" => element.text)]),
                    crate::product_message!("backend.integration.graph.supply_object_and_correct_typed_reference"),
                ));
            }
        }
        diagnostics
    }
}

impl Graph {
    fn integration_consumers(
        &self,
        catalog: &crate::definitions::DefinitionCatalog,
    ) -> std::collections::HashSet<&str> {
        let mut pending = self.of_kind("SYSTEM");
        pending.extend(
            self.of_kind("ECUC-MODULE-CONFIGURATION-VALUES")
                .into_iter()
                .filter(|index| {
                    self.text(*index, "DEFINITION-REF")
                        .and_then(|id| id.strip_prefix("/AUTOSAR/EcucDefs/"))
                        .is_some_and(|name| {
                            matches!(
                                name,
                                "ComM"
                                    | "BswM"
                                    | "Can"
                                    | "CanIf"
                                    | "CanTp"
                                    | "Com"
                                    | "Dcm"
                                    | "EcuC"
                                    | "Os"
                                    | "PduR"
                                    | "Rte"
                            )
                        })
                }),
        );
        let mut visited = vec![false; self.elements.len()];
        let mut consumers = std::collections::HashSet::new();
        while let Some(index) = pending.pop() {
            if std::mem::replace(&mut visited[index], true) {
                continue;
            }
            let element = &self.elements[index];
            if element.tag.starts_with("ECUC-")
                && self
                    .text(index, "DEFINITION-REF")
                    .is_some_and(|id| catalog.get(id).is_none())
            {
                continue;
            }
            consumers.insert(element.object.as_str());
            pending.extend(element.children.iter().copied());
            if element.attributes.contains_key("DEST")
                && let Some(target) = self.objects.get(&element.text)
            {
                pending.push(*target);
            }
        }
        consumers
    }
}

// Kept beside the private integration graph so native definition validation can
// reuse existing cross-module rules without exposing graph implementation types.
impl crate::definitions::DefinitionCatalog {
    /// Mainline cross-module constraints for native definition validation;
    /// the flag reports whether the integration graph itself resolved.
    pub(crate) fn mainline_definition_constraints<'a, 'input>(
        &self,
        files: impl Iterator<
            Item = (
                &'a str,
                &'a Document<'input>,
                &'a crate::xml_paths::NamedPaths,
            ),
        >,
    ) -> (
        bool,
        Result<std::sync::Arc<super::plan::CompositionInputs>, Vec<PlanDiagnostic>>,
    )
    where
        'input: 'a,
    {
        let external = Graph::catalog_external(self);
        match Graph::build_documents(
            files.map(|(file, doc, names)| (file, doc, Some(names))),
            external,
        ) {
            Ok(graph) => {
                let consumers = graph.integration_consumers(self);
                let references = graph
                    .audit_references(|_, element| consumers.contains(element.object.as_str()));
                if !references.is_empty() {
                    return (false, Err(references));
                }
                // Built-in validation always plans on the mainline.
                let result = super::plan::inspect_composition(&graph, self);
                (true, result.map(std::sync::Arc::new))
            }
            Err(diagnostics) => (false, Err(diagnostics)),
        }
    }
}

#[cfg(test)]
thread_local! {
    static NAME_CHILD_VISITS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn short_name<'a, 'input>(node: roxmltree::Node<'a, 'input>) -> Option<std::borrow::Cow<'a, str>> {
    node.children()
        .find(|child| {
            #[cfg(test)]
            NAME_CHILD_VISITS.with(|visits| visits.set(visits.get() + 1));
            child.is_element()
                && child.tag_name().namespace() == Some(NS)
                && child.tag_name().name() == "SHORT-NAME"
        })
        .map(crate::definitions::xml_text_trimmed)
}

#[cfg(test)]
mod tests {
    use super::{Graph, NAME_CHILD_VISITS, NS};

    #[test]
    fn wide_unnamed_ancestors_are_scanned_once() {
        let objects = (0..1000)
            .map(|index| {
                format!("<ITEM><SHORT-NAME>Item_{index}</SHORT-NAME><VALUE>v</VALUE></ITEM>")
            })
            .collect::<String>();
        let text = format!(
            "<AUTOSAR xmlns='{NS}'><AR-PACKAGE><SHORT-NAME>Pkg</SHORT-NAME><ELEMENTS>{objects}</ELEMENTS></AR-PACKAGE></AUTOSAR>"
        );
        let document = roxmltree::Document::parse(&text).unwrap();
        NAME_CHILD_VISITS.with(|visits| visits.set(0));
        let graph = Graph::build_documents(
            std::iter::once(("wide.arxml", &document, None)),
            Default::default(),
        )
        .unwrap();
        let visits = NAME_CHILD_VISITS.with(|visits| visits.get());
        assert!(
            visits <= document.descendants().count(),
            "child lists were scanned repeatedly: {visits}"
        );
        assert_eq!(graph.objects.len(), 1000);
        assert_eq!(
            graph.elements[graph.objects["/Pkg/Item_999"]].object,
            "/Pkg/Item_999"
        );
        assert!(
            graph
                .elements
                .iter()
                .filter(|element| element.tag == "VALUE")
                .all(|element| element.object.starts_with("/Pkg/Item_"))
        );
    }

    #[test]
    fn indexed_names_preserve_foreign_and_unnamed_ancestors() {
        let text = format!(
            "<AUTOSAR xmlns='{NS}' xmlns:x='urn:extension'><x:WRAPPER><SHORT-NAME> Foreign </SHORT-NAME><ELEMENTS><ITEM><SHORT-NAME>Child</SHORT-NAME><VALUE>v</VALUE></ITEM></ELEMENTS></x:WRAPPER></AUTOSAR>"
        );
        let document = roxmltree::Document::parse(&text).unwrap();
        let graph = Graph::build_documents(
            std::iter::once(("foreign.arxml", &document, None)),
            Default::default(),
        )
        .unwrap();
        assert!(graph.objects.contains_key("/Foreign/Child"));
        assert_eq!(
            graph
                .elements
                .iter()
                .find(|element| element.tag == "VALUE")
                .unwrap()
                .object,
            "/Foreign/Child"
        );
        assert!(
            graph
                .elements
                .iter()
                .all(|element| element.tag != "WRAPPER")
        );
    }

    #[test]
    fn kind_index_follows_active_collection_in_object_order() {
        let xml = format!(
            "<AUTOSAR xmlns='{NS}'>
              <ECUC-VALUE-COLLECTION><SHORT-NAME>Active</SHORT-NAME>
                <ECUC-MODULE-CONFIGURATION-VALUES-REF>/Z</ECUC-MODULE-CONFIGURATION-VALUES-REF>
                <ECUC-MODULE-CONFIGURATION-VALUES-REF>/A</ECUC-MODULE-CONFIGURATION-VALUES-REF>
              </ECUC-VALUE-COLLECTION>
              <ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Z</SHORT-NAME></ECUC-MODULE-CONFIGURATION-VALUES>
              <ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>B</SHORT-NAME>
                <ECUC-CONTAINER-VALUE><SHORT-NAME>Hidden</SHORT-NAME>
                  <DEFINITION-REF>/AUTOSAR/EcucDefs/Com/ComConfig</DEFINITION-REF>
                </ECUC-CONTAINER-VALUE>
              </ECUC-MODULE-CONFIGURATION-VALUES>
              <ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>A</SHORT-NAME></ECUC-MODULE-CONFIGURATION-VALUES>
            </AUTOSAR>"
        );
        let doc = roxmltree::Document::parse(&xml).unwrap();
        let mut graph = Graph::build_documents(
            std::iter::once(("selection.arxml", &doc, None)),
            Default::default(),
        )
        .unwrap();
        let kind = "ECUC-MODULE-CONFIGURATION-VALUES";
        assert_eq!(graph.of_kind(kind).len(), 3);
        assert_eq!(graph.containers("ComConfig"), [graph.objects["/B/Hidden"]]);
        graph.select_value_collection().unwrap();
        assert!(graph.containers("ComConfig").is_empty());
        assert_eq!(
            graph.of_kind(kind),
            [graph.objects["/A"], graph.objects["/Z"]]
        );
    }

    #[test]
    fn missing_objects_are_located_input_diagnostics() {
        let graph = Graph {
            elements: Vec::new(),
            objects: Default::default(),
            external: Default::default(),
            by_kind: Default::default(),
            containers: Default::default(),
            channel_connectors: Default::default(),
        };
        let missing = graph.index("/Pkg/Missing").unwrap_err();
        assert_eq!(missing[0].code, "REFERENCE_UNRESOLVED");
        assert_eq!(missing[0].object.as_deref(), Some("/Pkg/Missing"));
        assert_eq!(
            graph.context().unwrap_err()[0].code,
            "INPUT_OBJECTS_MISSING"
        );
    }
}
