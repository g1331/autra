mod ecuc;
mod extract;
mod schedule;

use crate::dbc::diff_merge::index::{WorkspaceCommModel, child_text};
use crate::dbc::diff_merge::patch::{FilePatchSet, closing_tag_insert_pos};
use crate::dbc::import::{PlannedChannel, xml_escape};
use crate::message::LocalizedText;
use roxmltree::{Document, Node};
use std::collections::{BTreeMap, HashMap};

pub(in crate::dbc::channel_add) struct WorkspaceXml<'a> {
    pub(in crate::dbc::channel_add) model: &'a WorkspaceCommModel,
    docs: Vec<Document<'a>>,
    definitions: HashMap<String, Vec<(usize, roxmltree::NodeId)>>,
}

impl<'a> WorkspaceXml<'a> {
    pub(in crate::dbc::channel_add) fn new(
        model: &'a WorkspaceCommModel,
        docs: Vec<Document<'a>>,
    ) -> Self {
        // Index all matches in source order. Anchors require uniqueness,
        // whereas handle allocation must inspect every existing value.
        let mut definitions = HashMap::<String, Vec<_>>::new();
        for (source, doc) in docs.iter().enumerate() {
            for node in doc.descendants().filter(Node::is_element) {
                if let Some(kind) = definition(node) {
                    definitions
                        .entry(kind.to_owned())
                        .or_default()
                        .push((source, node.id()));
                }
            }
        }
        Self {
            model,
            docs,
            definitions,
        }
    }

    fn defined(&self, kind: &str) -> impl Iterator<Item = Node<'_, '_>> {
        self.definitions
            .get(kind)
            .into_iter()
            .flatten()
            .filter_map(|&(source, id)| self.docs[source].get_node(id))
    }

    fn nodes(&self) -> impl Iterator<Item = Node<'_, '_>> {
        self.docs
            .iter()
            .flat_map(Document::descendants)
            .filter(Node::is_element)
    }

    /// A logical channel can share its name with an ECU or frame. Only the
    /// cluster's physical path needs to be disambiguated in that case.
    pub(super) fn extract_short_names(&self) -> impl Iterator<Item = &str> {
        let package = self
            .model
            .extract_package_loc
            .as_ref()
            .map(|loc| loc.path.as_str());
        self.model.nodes_by_path.keys().filter_map(move |path| {
            let (parent, name) = path.rsplit_once('/')?;
            (Some(parent) == package).then_some(name)
        })
    }

    pub(in crate::dbc::channel_add) fn channel_name_taken(&self, name: &str) -> bool {
        self.model
            .clusters
            .iter()
            .any(|cluster| cluster.channel_name.eq_ignore_ascii_case(name))
            || self.nodes().any(|node| {
                (matches!(
                    node.tag_name().name(),
                    "CAN-CLUSTER" | "CAN-PHYSICAL-CHANNEL"
                ) || definition(node) == Some("ComMChannel"))
                    && child_text(node, "SHORT-NAME")
                        .is_some_and(|short| short.eq_ignore_ascii_case(name))
            })
    }

    pub(in crate::dbc::channel_add) fn suggest_channel(&self) -> String {
        (0u32..)
            .map(|id| format!("CAN{id}"))
            .find(|name| !self.channel_name_taken(name))
            .unwrap_or_default()
    }

    fn at(&self, path: &str) -> Option<Node<'_, '_>> {
        let loc = self.model.nodes_by_path.get(path)?;
        self.docs[loc.file_idx]
            .descendants()
            .find(|node| node.is_element() && node.range() == loc.range)
    }

    fn locate(&self, kind: &str) -> Result<Node<'_, '_>, LocalizedText> {
        let mut matches = self.defined(kind);
        let node = matches.next().ok_or_else(|| missing(kind))?;
        if matches.next().is_some() {
            return Err(missing(kind));
        }
        Ok(node)
    }

    pub(in crate::dbc::channel_add) fn next_id(
        &self,
        parameter: &str,
    ) -> Result<u32, LocalizedText> {
        next_value(self.defined(parameter), parameter)
    }
}

pub(in crate::dbc::channel_add) fn build(
    xml: &WorkspaceXml<'_>,
    channel: &PlannedChannel<'_>,
    controller_id: u32,
    can_if_id: u32,
) -> Result<(String, BTreeMap<usize, String>), LocalizedText> {
    let mut patch = ChannelPatch {
        xml,
        patches: BTreeMap::new(),
        references: BTreeMap::new(),
    };
    let cluster_path = extract::append(&mut patch, channel)?;
    ecuc::append(&mut patch, channel, controller_id, can_if_id)?;
    schedule::append(&mut patch, &channel.comm_name)?;
    let replacements = patch
        .patches
        .into_iter()
        .map(|(idx, edits)| {
            edits
                .apply_to(&xml.model.files[idx].1)
                .map(|after| (idx, after))
        })
        .collect::<Result<_, _>>()?;
    Ok((cluster_path, replacements))
}

struct ChannelPatch<'a, 'xml> {
    xml: &'a WorkspaceXml<'xml>,
    patches: BTreeMap<usize, FilePatchSet>,
    references: BTreeMap<String, String>,
}

impl ChannelPatch<'_, '_> {
    fn edits(&mut self, node: Node<'_, '_>) -> Result<&mut FilePatchSet, LocalizedText> {
        let idx = self
            .xml
            .docs
            .iter()
            .position(|doc| std::ptr::eq(doc, node.document()))
            .ok_or_else(|| missing(node.tag_name().name()))?;
        Ok(self.patches.entry(idx).or_default())
    }

    fn append(&mut self, node: Node<'_, '_>, body: &str) -> Result<(), LocalizedText> {
        if body.is_empty() {
            return Ok(());
        }
        let tag = node.tag_name().name();
        let source = node.document().input_text();
        let original = &source[node.range()];
        let edits = self.edits(node)?;
        if let Some(pos) = closing_tag_insert_pos(source, node.range(), tag) {
            edits.insert_at(pos, format!("\n{body}\n"));
        } else if original.ends_with("/>") {
            edits.replace_range(
                node.range().end - 2..node.range().end,
                format!(">\n{body}\n</{tag}>"),
            );
        } else {
            return Err(missing(tag));
        }
        Ok(())
    }

    fn append_child(
        &mut self,
        owner: Node<'_, '_>,
        tag: &str,
        body: &str,
    ) -> Result<(), LocalizedText> {
        if let Some(node) = owner.children().find(|node| node.has_tag_name(tag)) {
            self.append(node, body)
        } else if !body.is_empty() {
            let owner_tag = owner.tag_name().name();
            let target_rank = crate::rules::child_rank(owner_tag, tag);
            let before_child = owner.children().filter(Node::is_element).find(|child| {
                let rank = crate::rules::child_rank(owner_tag, child.tag_name().name());
                rank != usize::MAX && target_rank != usize::MAX && rank > target_rank
            });
            let snippet = format!("<{tag}>\n{body}\n</{tag}>\n");
            if let Some(next_sibling) = before_child {
                self.edits(owner)?
                    .insert_at(next_sibling.range().start, snippet);
                Ok(())
            } else {
                self.append(owner, &format!("<{tag}>\n{body}\n</{tag}>"))
            }
        } else {
            Ok(())
        }
    }

    fn fragments<'doc>(
        &self,
        nodes: impl Iterator<Item = Node<'doc, 'doc>>,
    ) -> Result<String, LocalizedText> {
        nodes
            .map(|node| self.retarget(node))
            .collect::<Result<Vec<_>, _>>()
            .map(|parts| parts.join("\n"))
    }

    fn retarget(&self, node: Node<'_, '_>) -> Result<String, LocalizedText> {
        edit_fragment(node, |element| {
            if element.has_tag_name("DEFINITION-REF") || !element.tag_name().name().ends_with("REF")
            {
                return None;
            }
            let path = element.text()?;
            self.references
                .iter()
                .filter_map(|(source, target)| {
                    let suffix = path.strip_prefix(source)?;
                    (suffix.is_empty() || suffix.starts_with('/')).then_some((
                        source.len(),
                        target,
                        suffix,
                    ))
                })
                .max_by_key(|(len, _, _)| *len)
                .map(|(_, target, suffix)| format!("{target}{suffix}"))
        })
    }

    fn bind(&mut self, from: &str, to: Node<'_, '_>) {
        self.references.insert(from.to_owned(), named_path(to));
    }
}

fn edit_fragment(
    node: Node<'_, '_>,
    mut replacement: impl FnMut(Node<'_, '_>) -> Option<String>,
) -> Result<String, LocalizedText> {
    let mut edits = FilePatchSet::default();
    for element in node.descendants().filter(Node::is_element) {
        if let Some(value) = replacement(element)
            && let Some(text) = element.first_child().filter(Node::is_text)
        {
            let start = node.range().start;
            let range = text.range();
            edits.replace_range(range.start - start..range.end - start, xml_escape(&value));
        }
    }
    edits.apply_to(&node.document().input_text()[node.range()])
}

fn definition<'a>(node: Node<'a, '_>) -> Option<&'a str> {
    child_text(node, "DEFINITION-REF")?.rsplit('/').next()
}

fn named_path(node: Node<'_, '_>) -> String {
    let mut names: Vec<_> = node
        .ancestors()
        .filter_map(|node| child_text(node, "SHORT-NAME"))
        .collect();
    names.reverse();
    format!("/{}", names.join("/"))
}

fn named<'a>(doc: &'a Document<'_>, path: &str) -> Result<Node<'a, 'a>, LocalizedText> {
    // Only candidates whose final name matches can own the full path.
    // Keep the full comparison for names containing embedded slashes.
    doc.descendants()
        .filter(|node| {
            child_text(*node, "SHORT-NAME").is_some_and(|name| {
                path.strip_suffix(name)
                    .is_some_and(|prefix| prefix.ends_with('/'))
            })
        })
        .find(|node| named_path(*node) == path)
        .ok_or_else(|| missing(path))
}

fn child<'a>(node: Node<'a, 'a>, tag: &str) -> Result<Node<'a, 'a>, LocalizedText> {
    node.children()
        .find(|node| node.has_tag_name(tag))
        .ok_or_else(|| missing(tag))
}

fn missing(path: &str) -> LocalizedText {
    crate::product_message!("backend.dbc.channel_add.anchor", "path" => path)
}

fn capacity() -> LocalizedText {
    crate::product_message!("backend.dbc.handle_capacity_exceeded")
}

fn next_value<'a>(
    nodes: impl Iterator<Item = Node<'a, 'a>>,
    parameter: &str,
) -> Result<u32, LocalizedText> {
    let max = nodes
        .map(|node| {
            child_text(node, "VALUE")
                .and_then(crate::definitions::unsigned_integer)
                .ok_or_else(|| missing(parameter))
        })
        .try_fold(None, |max: Option<u32>, value| {
            value.map(|value| max.max(Some(value)))
        })?;
    max.map_or(Ok(0), |max| max.checked_add(1).ok_or_else(capacity))
}

fn parse(xml: &str) -> Result<Document<'_>, LocalizedText> {
    Document::parse(xml).map_err(|error| error.to_string().into())
}
