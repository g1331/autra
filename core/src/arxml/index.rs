use super::*;

pub(super) struct XmlIndex<'a> {
    pub paths: BTreeMap<String, (usize, Node<'a, 'a>)>,
    pub containers_by_def: BTreeMap<String, Vec<(usize, Node<'a, 'a>)>>,
    pub nodes_by_tag: BTreeMap<String, Vec<(usize, Node<'a, 'a>)>>,
}

impl<'a> XmlIndex<'a> {
    pub fn build(docs: &'a [Document<'a>]) -> Self {
        let mut paths = BTreeMap::new();
        let mut containers_by_def: BTreeMap<String, Vec<(usize, Node<'a, 'a>)>> = BTreeMap::new();
        let mut nodes_by_tag: BTreeMap<String, Vec<(usize, Node<'a, 'a>)>> = BTreeMap::new();
        for (file_idx, doc) in docs.iter().enumerate() {
            for node in doc.descendants().filter(|n| n.is_element()) {
                let tag = node.tag_name().name();
                if matches!(
                    tag,
                    "CAN-CLUSTER"
                        | "CAN-PHYSICAL-CHANNEL"
                        | "CAN-FRAME-TRIGGERING"
                        | "PDU-TRIGGERING"
                        | "CAN-FRAME"
                        | "PDU-TO-FRAME-MAPPING"
                        | "I-SIGNAL-I-PDU"
                        | "I-SIGNAL"
                        | "I-SIGNAL-GROUP"
                        | "SYSTEM-SIGNAL"
                        | "I-SIGNAL-TO-I-PDU-MAPPING"
                        | "DATA-TYPE-MAPPING-SET"
                        | "SENDER-RECEIVER-INTERFACE"
                        | "APPLICATION-PRIMITIVE-DATA-TYPE"
                        | "IMPLEMENTATION-DATA-TYPE"
                        | "SW-BASE-TYPE"
                        | "COMPU-METHOD"
                        | "UNIT"
                        | "SYSTEM"
                        | "ECU-INSTANCE"
                        | "ROOT-SW-COMPOSITION-PROTOTYPE"
                        | "SYSTEM-MAPPING"
                        | "SWC-TO-ECU-MAPPING"
                        | "SENDER-RECEIVER-TO-SIGNAL-MAPPING"
                        | "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"
                        | "P-PORT-PROTOTYPE"
                        | "R-PORT-PROTOTYPE"
                        | "ECUC-CONTAINER-VALUE"
                        | "ECUC-MODULE-CONFIGURATION-VALUES"
                        | "SWC-BSW-RUNNABLE-MAPPING"
                ) {
                    nodes_by_tag
                        .entry(tag.to_owned())
                        .or_default()
                        .push((file_idx, node));
                }
                if child_text(node, "SHORT-NAME").is_some() {
                    let path = path_of(node);
                    paths.insert(path, (file_idx, node));
                }
                if tag == "ECUC-CONTAINER-VALUE"
                    && let Some(def) = definition(node)
                {
                    let tail = def.rsplit('/').next().unwrap_or(&def);
                    containers_by_def
                        .entry(tail.to_owned())
                        .or_default()
                        .push((file_idx, node));
                }
            }
        }
        Self {
            paths,
            containers_by_def,
            nodes_by_tag,
        }
    }

    pub fn get(&self, path: &str) -> Option<(usize, Node<'a, 'a>)> {
        self.paths.get(path).copied()
    }

    pub fn containers(&self, def_tail: &str) -> &[(usize, Node<'a, 'a>)] {
        self.containers_by_def
            .get(def_tail)
            .map(Vec::as_slice)
            .unwrap_or(&[])
    }

    pub fn by_tag(&self, tag: &str) -> &[(usize, Node<'a, 'a>)] {
        self.nodes_by_tag.get(tag).map(Vec::as_slice).unwrap_or(&[])
    }
}

pub(super) fn def_tail(node: Node<'_, '_>) -> String {
    definition(node)
        .and_then(|d| d.rsplit('/').next().map(str::to_owned))
        .unwrap_or_default()
}

pub(super) fn param_value<'a>(node: Node<'a, 'a>, key: &str) -> Option<&'a str> {
    node.children()
        .filter(|c| c.has_tag_name("PARAMETER-VALUES"))
        .flat_map(|c| c.children())
        .find(|p| def_tail(*p) == key)
        .and_then(|p| p.children().find(|c| c.has_tag_name("VALUE")))
        .and_then(|v| v.text())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub(super) fn ref_value<'a>(node: Node<'a, 'a>, key: &str) -> Option<&'a str> {
    node.children()
        .filter(|c| c.has_tag_name("REFERENCE-VALUES"))
        .flat_map(|c| c.children())
        .find(|p| def_tail(*p) == key)
        .and_then(|p| p.children().find(|c| c.has_tag_name("VALUE-REF")))
        .and_then(|v| v.text())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub(super) fn ref_values<'a>(node: Node<'a, 'a>, key: &str) -> Vec<&'a str> {
    node.children()
        .filter(|c| c.has_tag_name("REFERENCE-VALUES"))
        .flat_map(|c| c.children())
        .filter(|p| def_tail(*p) == key)
        .filter_map(|p| {
            p.children()
                .find(|c| c.has_tag_name("VALUE-REF"))
                .and_then(|v| v.text())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .collect()
}
