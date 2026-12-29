//! Document-local names used by the independent XML diagnostic locators.
use roxmltree::{Document, Node, NodeId};

pub(crate) struct NamedPaths {
    // Each node inherits its nearest named ancestor, including across namespaces.
    owners: Vec<Option<NodeId>>,
    paths: std::collections::HashMap<NodeId, String>,
}

impl NamedPaths {
    pub(crate) fn new(
        document: &Document<'_>,
        short_name: impl Fn(Node<'_, '_>) -> Option<String>,
    ) -> Self {
        let mut owners = vec![None; document.descendants().len()];
        let mut paths = std::collections::HashMap::<NodeId, String>::new();
        for node in document.descendants().filter(Node::is_element) {
            let parent = node
                .parent_element()
                .and_then(|p| owners[p.id().get_usize()]);
            owners[node.id().get_usize()] = if let Some(name) = short_name(node) {
                let prefix = parent.map_or("", |id| paths[&id].as_str());
                paths.insert(node.id(), format!("{prefix}/{name}"));
                Some(node.id())
            } else {
                parent
            };
        }
        Self { owners, paths }
    }

    pub(crate) fn is_named(&self, node: Node<'_, '_>) -> bool {
        self.owners[node.id().get_usize()] == Some(node.id())
    }

    pub(crate) fn path(&self, node: Node<'_, '_>) -> &str {
        self.owners[node.id().get_usize()].map_or("/", |id| self.paths[&id].as_str())
    }
}
