//! Resolve composition ports bottom-up before checking communication and scheduling.
use super::{Graph, PlanDiagnostic, fail, one, path, referenced};
use std::collections::{BTreeMap, BTreeSet};

type Result<T> = std::result::Result<T, Vec<PlanDiagnostic>>;

pub(super) struct Hierarchy {
    pub leaves: Vec<(usize, Vec<String>)>,
    pub assemblies: Vec<(usize, usize)>,
    // Outer port declaration -> unique atomic prototype and port.
    delegated: BTreeMap<usize, (usize, usize)>,
}

impl Hierarchy {
    pub fn inspect(graph: &Graph, root: usize) -> Result<Self> {
        let mut tree = Self {
            leaves: Vec::new(),
            assemblies: Vec::new(),
            delegated: BTreeMap::new(),
        };
        let mut active = BTreeSet::new();
        let mut visited = BTreeSet::new();
        let mut pending = vec![(root, Vec::new(), false)];
        while let Some((owner, context, exiting)) = pending.pop() {
            if exiting {
                active.remove(&owner);
                tree.inspect_ports(graph, owner)?;
                continue;
            }
            if !active.insert(owner) {
                return Err(fail(graph, owner, "COMPOSITION_CYCLE"));
            }
            // ECUC_Rte_09004 is a foreign reference to a declaration, not an IREF.
            if !visited.insert(owner) {
                return Err(fail(graph, owner, "INSTANCE_MAPPING"));
            }
            pending.push((owner, Vec::new(), true));
            for prototype in graph.descendants(owner, "SW-COMPONENT-PROTOTYPE") {
                let ty = referenced(graph, prototype, "TYPE-TREF", "MULTIPLE_INSTANCES")?;
                if graph.elements[ty].tag == "COMPOSITION-SW-COMPONENT-TYPE" {
                    let mut chain = context.clone();
                    chain.push(path(graph, prototype));
                    pending.push((ty, chain, false));
                } else {
                    tree.leaves.push((prototype, context.clone()));
                }
            }
            tree.assemblies.extend(
                graph
                    .descendants(owner, "ASSEMBLY-SW-CONNECTOR")
                    .into_iter()
                    .map(|c| (owner, c)),
            );
        }
        Ok(tree)
    }

    fn inspect_ports(&mut self, graph: &Graph, owner: usize) -> Result<()> {
        let mut targets = BTreeSet::new();
        for connector in graph.descendants(owner, "DELEGATION-SW-CONNECTOR") {
            let outer = referenced(graph, connector, "OUTER-PORT-REF", "DELEGATION_MISSING")?;
            if !graph.within(outer, owner) {
                return Err(fail(graph, connector, "CONNECTOR_OWNERSHIP"));
            }
            let provided = graph.elements[outer].tag == "P-PORT-PROTOTYPE";
            let (variant, interface) = if provided {
                (
                    "P-PORT-IN-COMPOSITION-INSTANCE-REF",
                    "PROVIDED-INTERFACE-TREF",
                )
            } else {
                (
                    "R-PORT-IN-COMPOSITION-INSTANCE-REF",
                    "REQUIRED-INTERFACE-TREF",
                )
            };
            let inner = one(
                graph,
                connector,
                graph.descendants(connector, variant),
                "CONNECTOR_DIRECTION",
            )?;
            let leaf = self.endpoint(graph, owner, inner, provided)?;
            let ty = referenced(graph, outer, interface, "TYPE_CONFLICT")?;
            if graph.target(leaf.1, interface) != Some(ty)
                || !matches!(
                    graph.elements[ty].tag.as_str(),
                    "SENDER-RECEIVER-INTERFACE" | "CLIENT-SERVER-INTERFACE"
                )
                || matches!(graph.text(ty, "IS-SERVICE"), Some("true" | "1"))
                || graph.elements[outer].children.iter().any(|&i| {
                    matches!(
                        graph.elements[i].tag.as_str(),
                        "REQUIRED-COM-SPECS" | "PROVIDED-COM-SPECS" | "MAY-BE-UNCONNECTED"
                    )
                })
            {
                return Err(fail(graph, connector, "TYPE_CONFLICT"));
            }
            if self.delegated.insert(outer, leaf).is_some() || !targets.insert(leaf) {
                return Err(fail(graph, connector, "DELEGATION_AMBIGUOUS"));
            }
        }
        for port in graph
            .descendants(owner, "P-PORT-PROTOTYPE")
            .into_iter()
            .chain(graph.descendants(owner, "R-PORT-PROTOTYPE"))
        {
            if !self.delegated.contains_key(&port) {
                return Err(fail(graph, port, "DELEGATION_MISSING"));
            }
        }
        Ok(())
    }

    pub fn is_delegated(&self, instance: usize, port: usize) -> bool {
        self.delegated
            .values()
            .any(|&leaf| leaf == (instance, port))
    }

    pub fn endpoint(
        &self,
        graph: &Graph,
        owner: usize,
        iref: usize,
        provided: bool,
    ) -> Result<(usize, usize)> {
        let instance = referenced(graph, iref, "CONTEXT-COMPONENT-REF", "CONNECTOR_OWNERSHIP")?;
        let ty = referenced(graph, instance, "TYPE-TREF", "CONNECTOR_OWNERSHIP")?;
        let port = referenced(
            graph,
            iref,
            if provided {
                "TARGET-P-PORT-REF"
            } else {
                "TARGET-R-PORT-REF"
            },
            "CONNECTOR_DIRECTION",
        )?;
        if !graph.within(instance, owner) || !graph.within(port, ty) {
            return Err(fail(graph, iref, "CONNECTOR_OWNERSHIP"));
        }
        if graph.elements[ty].tag == "COMPOSITION-SW-COMPONENT-TYPE" {
            self.delegated
                .get(&port)
                .copied()
                .ok_or_else(|| fail(graph, iref, "DELEGATION_MISSING"))
        } else {
            Ok((instance, port))
        }
    }
}
