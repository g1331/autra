use super::super::schedule::referencing;
use super::Graph;
use std::collections::HashMap;

type Rows<'a> = HashMap<&'a str, Vec<usize>>;
type Targets = HashMap<usize, Vec<usize>>;

pub(in crate::integration::inspect) fn port_mappings(graph: &Graph, system: usize) -> Rows<'_> {
    let mut ports = Rows::new();
    for tag in [
        "SENDER-RECEIVER-TO-SIGNAL-MAPPING",
        "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING",
    ] {
        for mapping in graph.descendants(system, tag) {
            for reference in graph.descendants(mapping, "CONTEXT-PORT-REF") {
                let rows = ports.entry(&graph.elements[reference].text).or_default();
                if rows.last() != Some(&mapping) {
                    rows.push(mapping);
                }
            }
        }
    }
    ports
}

fn targets(graph: &Graph, kind: &str, reference: &str) -> Targets {
    let mut result = Targets::new();
    for row in graph.of_kind(kind) {
        if let Some(target) = graph.target(row, reference) {
            result.entry(target).or_default().push(row);
        }
    }
    result
}

pub(in crate::integration::inspect) struct SignalIndex<'a> {
    pub groups: Targets,
    pub group_mappings: Targets,
    pub signals: Targets,
    pub mappings: Targets,
    pub frames: Targets,
    pub triggers: Targets,
    pub com_groups: Rows<'a>,
    pub members: Rows<'a>,
    pub com_signals: Rows<'a>,
    pub group_pdus: Rows<'a>,
    pub pdus: Rows<'a>,
    pub rx: Rows<'a>,
    pub tx: Rows<'a>,
}

impl<'a> SignalIndex<'a> {
    pub fn new(graph: &'a Graph) -> Self {
        Self {
            groups: targets(graph, "I-SIGNAL-GROUP", "SYSTEM-SIGNAL-GROUP-REF"),
            group_mappings: targets(graph, "I-SIGNAL-TO-I-PDU-MAPPING", "I-SIGNAL-GROUP-REF"),
            signals: targets(graph, "I-SIGNAL", "SYSTEM-SIGNAL-REF"),
            mappings: targets(graph, "I-SIGNAL-TO-I-PDU-MAPPING", "I-SIGNAL-REF"),
            frames: targets(graph, "PDU-TO-FRAME-MAPPING", "PDU-REF"),
            triggers: targets(graph, "CAN-FRAME-TRIGGERING", "FRAME-REF"),
            com_groups: referencing(
                graph,
                "ComSignalGroup",
                "ComSystemTemplateSignalGroupRef",
                false,
            ),
            members: referencing(
                graph,
                "ComGroupSignal",
                "ComSystemTemplateSystemSignalRef",
                false,
            ),
            com_signals: referencing(
                graph,
                "ComSignal",
                "ComSystemTemplateSystemSignalRef",
                false,
            ),
            group_pdus: referencing(graph, "ComIPdu", "ComIPduSignalGroupRef", true),
            pdus: referencing(graph, "ComIPdu", "ComIPduSignalRef", true),
            rx: referencing(graph, "CanIfRxPduCfg", "CanIfRxPduRef", false),
            tx: referencing(graph, "CanIfTxPduCfg", "CanIfTxPduRef", false),
        }
    }
}
