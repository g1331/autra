use super::*;

impl<'a> Edit<'a, '_> {
    pub(super) fn get(&self, path: &str) -> Result<(usize, Node<'a, 'a>)> {
        self.index.get(path).ok_or_else(|| invalid(path))
    }

    pub(super) fn insert(&mut self, owner: &str, element: &str, xml: &str) -> Result<()> {
        let (file, n) = self.get(owner)?;
        changes::standard_insert(
            &self.ws.files[file].text,
            n.range(),
            element,
            xml,
            self.patches.entry(file).or_default(),
        )
    }

    fn destination(&mut self, owner: &str, name: &str, replace: Option<&str>) -> Result<()> {
        let path = format!("{owner}/{name}");
        if !valid_name(name) || (self.index.get(&path).is_some() && Some(path.as_str()) != replace)
        {
            return Err(invalid(&path));
        }
        self.preview.path = path;
        Ok(())
    }

    fn references(&mut self, target: &str) -> Result<()> {
        if self
            .ws
            .opaque_values()
            .iter()
            .any(|s| crate::arxml::opaque_value_mentions_path(s, target))
        {
            return Err(readonly(target));
        }
        for doc in self.docs {
            for n in doc.descendants().filter(Node::is_element) {
                if !(n.tag_name().name().ends_with("REF") || is_product_sd_reference(n)) {
                    continue;
                }
                let Some(value) = xml::literal_text(n) else {
                    continue;
                };
                let value = value.trim();
                if value != target
                    && !value
                        .strip_prefix(target)
                        .is_some_and(|s| s.starts_with('/'))
                {
                    continue;
                }
                let owner = path_of(n);
                self.preview.blockers.push(owner);
            }
        }
        Ok(())
    }

    fn remove(&mut self, path: &str) -> Result<()> {
        let (file, n) = self.get(path)?;
        self.references(path)?;
        if self
            .ws
            .snapshot
            .objects
            .iter()
            .any(|o| o.view.path == path && o.unsafe_semantics)
            || n.descendants()
                .any(|c| c.is_element() && c.tag_name().namespace() != Some(NS))
        {
            return Err(readonly(path));
        }
        self.preview.removed.push(path.into());
        self.patches.entry(file).or_default().push(Patch {
            range: n.range(),
            value: String::new(),
        });
        Ok(())
    }

    fn connector(&self, path: &str) -> Result<()> {
        let c = self
            .p
            .connectors
            .iter()
            .find(|c| c.path == path)
            .ok_or_else(|| invalid(path))?;
        for e in [&c.from, &c.to] {
            let port = self.p.port(e)?;
            if let Some(reason) = &port.read_only_reason {
                return Err(reason.clone());
            }
        }
        Ok(())
    }

    pub(super) fn plan(&mut self, r: &AssemblyChange) -> Result<()> {
        match r {
            AssemblyChange::AddInstance {
                composition,
                name,
                type_path,
            } => {
                if !self.p.compositions.contains(composition) {
                    return Err(invalid(composition));
                }
                let ty = self
                    .p
                    .types
                    .iter()
                    .find(|t| t.path == *type_path && t.kind == APPLICATION)
                    .ok_or_else(|| invalid(type_path))?;
                if !ty.instances.is_empty() && ty.supports_multiple_instantiation != Some(true) {
                    return Err(
                        crate::product_message!("backend.assembly.multiple","path"=>type_path),
                    );
                }
                self.destination(composition, name, None)?;
                self.preview.affected = ty.instances.clone();
                self.insert(composition,"COMPONENTS/SW-COMPONENT-PROTOTYPE",&format!(r#"<SW-COMPONENT-PROTOTYPE><SHORT-NAME>{name}</SHORT-NAME><TYPE-TREF DEST="{APPLICATION}">{type_path}</TYPE-TREF></SW-COMPONENT-PROTOTYPE>"#))
            }
            AssemblyChange::RenameInstance { path, .. }
            | AssemblyChange::DeleteInstance { path } => {
                let i = self
                    .p
                    .instances
                    .iter()
                    .find(|i| i.path == *path)
                    .ok_or_else(|| invalid(path))?;
                if !self.get(&i.type_path)?.1.has_tag_name(APPLICATION) {
                    return Err(readonly(path));
                }
                if let AssemblyChange::RenameInstance { name, .. } = r {
                    self.destination(&i.composition, name, None)?;
                    Ok(())
                } else {
                    self.preview.path = i.composition.clone();
                    self.remove(path)
                }
            }
            AssemblyChange::AddPort(a) => {
                let ty = self
                    .p
                    .types
                    .iter()
                    .find(|t| t.path == a.type_path && t.kind == APPLICATION)
                    .ok_or_else(|| invalid(&a.type_path))?;
                self.destination(&a.type_path, &a.name, None)?;
                self.preview.affected = ty.instances.clone();
                let tag = if a.provided {
                    "PORTS/P-PORT-PROTOTYPE"
                } else {
                    "PORTS/R-PORT-PROTOTYPE"
                };
                self.insert(&a.type_path, tag, &ports::port_xml(self.index, self.p, a)?)
            }
            AssemblyChange::Disconnect { path } => {
                self.connector(path)?;
                self.preview.path = parent(path).into();
                self.remove(path)
            }
            AssemblyChange::Connect(c) => {
                let q = &c.query;
                self.destination(&q.composition, &c.name, q.replace.as_deref())?;
                let xml = self.p.connector_xml(c)?;
                if let Some(old) = &q.replace {
                    self.connector(old)?;
                    self.remove(old)?;
                }
                let tag = if q.delegation {
                    "CONNECTORS/DELEGATION-SW-CONNECTOR"
                } else {
                    "CONNECTORS/ASSEMBLY-SW-CONNECTOR"
                };
                self.insert(&q.composition, tag, &xml)
            }
            AssemblyChange::Bind(b) => self.schedule(&b.instance, &b.event, Some(b)),
            AssemblyChange::Unbind { instance, event } => self.schedule(instance, event, None),
            AssemblyChange::AddTask { name, priority } => self.add_task(name, *priority),
        }
    }
}
