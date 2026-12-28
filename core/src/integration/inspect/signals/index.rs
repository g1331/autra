//! Reverse lookups for one immutable ECU extract. Preserve all matching
//! owners so the caller can still diagnose missing and ambiguous bindings.
use super::{Graph, definition_is, value, values};
use std::collections::HashMap;

#[derive(Default)]
pub(in crate::integration) struct Mappings<'a> {
    pub rows: Vec<usize>,
    by_port: HashMap<&'a str, Vec<usize>>,
}

impl<'a> Mappings<'a> {
    pub fn new(graph: &'a Graph, system: usize) -> Self {
        let mut result = Self::default();
        for tag in [
            "SENDER-RECEIVER-TO-SIGNAL-MAPPING",
            "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING",
        ] {
            for row in graph.descendants(system, tag) {
                result.rows.push(row);
                for reference in graph.descendants(row, "CONTEXT-PORT-REF") {
                    let rows = result
                        .by_port
                        .entry(&graph.elements[reference].text)
                        .or_default();
                    if rows.last() != Some(&row) {
                        rows.push(row);
                    }
                }
            }
        }
        result
    }

    pub fn for_port(&self, port: &str) -> impl Iterator<Item = usize> + '_ {
        self.by_port.get(port).into_iter().flatten().copied()
    }
}

#[derive(Default)]
pub(super) struct Bindings<'a> {
    targets: HashMap<(&'static str, usize), Vec<usize>>,
    references: HashMap<(&'static str, &'a str), Vec<usize>>,
}

impl<'a> Bindings<'a> {
    pub fn new(graph: &'a Graph) -> Self {
        let mut index = Self::default();
        for &owner in graph.objects.values() {
            let element = &graph.elements[owner];
            let tags: &[&str] = match element.tag.as_str() {
                "I-SIGNAL" => &["SYSTEM-SIGNAL-REF"],
                "I-SIGNAL-GROUP" => &["SYSTEM-SIGNAL-GROUP-REF"],
                "I-SIGNAL-TO-I-PDU-MAPPING" => &["I-SIGNAL-REF", "I-SIGNAL-GROUP-REF"],
                "PDU-TO-FRAME-MAPPING" => &["PDU-REF"],
                "CAN-FRAME-TRIGGERING" => &["FRAME-REF"],
                "ECUC-CONTAINER-VALUE" => {
                    index.container(graph, owner);
                    continue;
                }
                _ => continue,
            };
            for &tag in tags {
                if let Some(target) = graph.target(owner, tag) {
                    index.targets.entry((tag, target)).or_default().push(owner);
                }
            }
        }
        index
    }

    fn container(&mut self, graph: &'a Graph, owner: usize) {
        let Some(kind) = graph
            .text(owner, "DEFINITION-REF")
            .and_then(|d| d.rsplit('/').next())
        else {
            return;
        };
        if !definition_is(graph, owner, kind) {
            return;
        }
        let (key, field) = match kind {
            "ComSignal" => ("ComSignal", "ComSystemTemplateSystemSignalRef"),
            "ComGroupSignal" => ("ComGroupSignal", "ComSystemTemplateSystemSignalRef"),
            "ComSignalGroup" => ("ComSignalGroup", "ComSystemTemplateSignalGroupRef"),
            "CanIfRxPduCfg" => ("CanIfRxPdu", "CanIfRxPduRef"),
            "CanIfTxPduCfg" => ("CanIfTxPdu", "CanIfTxPduRef"),
            "ComIPdu" => {
                for field in ["ComIPduSignalRef", "ComIPduSignalGroupRef"] {
                    for path in values(graph, owner, field, true) {
                        // Membership is per PDU, even for a repeated reference.
                        let rows = self.references.entry((field, path)).or_default();
                        if rows.last() != Some(&owner) {
                            rows.push(owner);
                        }
                    }
                }
                return;
            }
            _ => return,
        };
        if let Some(path) = value(graph, owner, field, true) {
            self.references.entry((key, path)).or_default().push(owner);
        }
    }

    pub fn targeting(&self, tag: &str, target: usize) -> Vec<usize> {
        self.targets
            .get(&(tag, target))
            .cloned()
            .unwrap_or_default()
    }

    pub fn referencing(&self, kind: &str, path: &str) -> Vec<usize> {
        self.references
            .get(&(kind, path))
            .cloned()
            .unwrap_or_default()
    }
}
