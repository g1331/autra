//! Document-local names used by the independent XML diagnostic locators.
use roxmltree::{Document, Node, NodeId};

pub(crate) struct NamedPaths {
    // Each node inherits its nearest named ancestor, including across namespaces.
    owners: Vec<Option<usize>>,
    paths: Vec<(NodeId, String)>,
}

impl NamedPaths {
    pub(crate) fn new(
        document: &Document<'_>,
        short_name: impl Fn(Node<'_, '_>) -> Option<String>,
    ) -> Self {
        let mut owners: Vec<Option<usize>> = vec![None; document.descendants().len()];
        let mut paths = Vec::<(NodeId, String)>::new();
        for node in document.descendants().filter(Node::is_element) {
            let parent = node
                .parent_element()
                .and_then(|p| owners[p.id().get_usize()]);
            owners[node.id().get_usize()] = if let Some(name) = short_name(node) {
                let prefix = parent.map_or("", |id| paths[id].1.as_str());
                paths.push((node.id(), format!("{prefix}/{name}")));
                Some(paths.len() - 1)
            } else {
                parent
            };
        }
        Self { owners, paths }
    }

    pub(crate) fn is_named(&self, node: Node<'_, '_>) -> bool {
        self.owners[node.id().get_usize()].is_some_and(|id| self.paths[id].0 == node.id())
    }

    pub(crate) fn named_paths(&self) -> impl Iterator<Item = &str> {
        self.paths.iter().map(|(_, path)| path.as_str())
    }

    pub(crate) fn path(&self, node: Node<'_, '_>) -> &str {
        let node = if node.is_element() {
            node
        } else if let Some(parent) = node.parent_element() {
            parent
        } else {
            return "/";
        };
        self.owners[node.id().get_usize()].map_or("/", |id| self.paths[id].1.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_inherits_nearest_named_ancestor() {
        let doc =
            Document::parse("<ITEM><SHORT-NAME>A</SHORT-NAME><VALUE>42</VALUE></ITEM>").unwrap();
        let names = NamedPaths::new(&doc, |node| {
            node.children()
                .find(|child| child.has_tag_name("SHORT-NAME"))?
                .text()
                .map(str::to_owned)
        });
        let text = doc
            .descendants()
            .find(|node| node.is_text() && node.text() == Some("42"))
            .unwrap();
        assert_eq!(names.path(text), "/A");
        assert_eq!(names.path(doc.root()), "/");
    }
}
