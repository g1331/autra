use super::*;

impl<'a> Edit<'a, '_> {
    pub(super) fn get(&self, path: &str) -> Result<(usize, Node<'a, 'a>)> {
        self.index.get(path).ok_or_else(|| invalid(path))
    }

    pub(super) fn insert(&mut self, owner: &str, element: &str, xml: &str) -> Result<()> {
        let (file, n) = self.get(owner)?;
        mapping::check_target_writable(self.ws, file, owner)
            .map_err(mapping::TargetLockError::into_localized)?;
        changes::standard_insert(
            &self.ws.files[file].text,
            n.range(),
            element,
            xml,
            self.patches.entry(file).or_default(),
        )
    }

    fn complete_instance_mapping_edits(
        &mut self,
        ctx: &mapping::SingleEcuMappingContext,
        instance_path: &str,
        instance_short: &str,
        state: &mapping::InstanceMappingState,
    ) -> Result<()> {
        if state.ecu_mapping_path.is_none() {
            if let Some((_, mapping_path)) = &ctx.unique_ecu_mapping {
                self.insert(
                    mapping_path,
                    "COMPONENT-IREFS/COMPONENT-IREF",
                    &mapping::component_iref_xml(&ctx.root_proto_path, instance_path),
                )?;
            } else {
                let mapping_name = mapping::allocate_unique_child_name(
                    self.index,
                    &ctx.system_mapping_path,
                    &format!("{instance_short}ToEcu"),
                    "ToEcu",
                );
                self.insert(
                    &ctx.system_mapping_path,
                    "SW-MAPPINGS/SWC-TO-ECU-MAPPING",
                    &mapping::swc_to_ecu_mapping_xml(
                        &mapping_name,
                        &ctx.root_proto_path,
                        instance_path,
                        &ctx.ecu_path,
                    ),
                )?;
            }
        }
        if state.rte_instance_path.is_none() {
            let rte_name = mapping::allocate_unique_child_name(
                self.index,
                &ctx.rte_module_path,
                instance_short,
                "_Rte",
            );
            self.insert(
                &ctx.rte_module_path,
                "CONTAINERS/ECUC-CONTAINER-VALUE",
                &mapping::rte_swc_instance_xml(&rte_name, instance_path, None),
            )?;
        }
        if !state.partition_mapped
            && let Some((_, part_path)) = &ctx.ecuc_partition
        {
            self.insert(
                part_path,
                "REFERENCE-VALUES/ECUC-INSTANCE-REFERENCE-VALUE",
                &mapping::ecuc_partition_instance_ref_xml(&ctx.root_proto_path, instance_path),
            )?;
        }
        Ok(())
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
        self.ws.ensure_source_writable(file)?;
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
            AssemblyChange::AddMappedInstance {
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
                let ctx = mapping::resolve_single_ecu_context(self.index)
                    .map_err(|(_, reason)| reason)?;
                if ctx.root_composition_path != *composition {
                    return Err(crate::product_message!(
                        "backend.assembly.mapping.root_composition_required",
                        "path" => composition
                    ));
                }
                self.destination(composition, name, None)?;
                let instance_path = self.preview.path.clone();
                let state = mapping::inspect_instance_mapping(self.index, &ctx, &instance_path)
                    .map_err(|(_, reason)| reason)?;
                if state.ecu_mapping_path.is_some() || state.rte_instance_path.is_some() {
                    return Err(crate::product_message!(
                        "backend.assembly.mapping.ambiguous_instance_mapping",
                        "path" => &instance_path
                    ));
                }
                self.preview.affected = ty.instances.clone();
                self.insert(
                    composition,
                    "COMPONENTS/SW-COMPONENT-PROTOTYPE",
                    &format!(
                        r#"<SW-COMPONENT-PROTOTYPE><SHORT-NAME>{name}</SHORT-NAME><TYPE-TREF DEST="{APPLICATION}">{type_path}</TYPE-TREF></SW-COMPONENT-PROTOTYPE>"#
                    ),
                )?;
                self.complete_instance_mapping_edits(&ctx, &instance_path, name, &state)
            }
            AssemblyChange::CompleteInstanceMapping { instance_path } => {
                let inst = self
                    .p
                    .instances
                    .iter()
                    .find(|i| i.path == *instance_path)
                    .ok_or_else(|| invalid(instance_path))?;
                if !self
                    .p
                    .types
                    .iter()
                    .any(|t| t.path == inst.type_path && t.kind == APPLICATION)
                {
                    return Err(readonly(instance_path));
                }
                let ctx = mapping::resolve_single_ecu_context(self.index)
                    .map_err(|(_, reason)| reason)?;
                if inst.composition != ctx.root_composition_path {
                    return Err(crate::product_message!(
                        "backend.assembly.mapping.root_composition_required",
                        "path" => &inst.composition
                    ));
                }
                let state = mapping::inspect_instance_mapping(self.index, &ctx, instance_path)
                    .map_err(|(_, reason)| reason)?;
                self.preview.path = instance_path.clone();
                self.preview.before = self
                    .p
                    .events
                    .iter()
                    .filter(|e| e.instance == *instance_path)
                    .cloned()
                    .collect();
                let instance_short = instance_path.rsplit('/').next().unwrap_or(instance_path);
                self.complete_instance_mapping_edits(&ctx, instance_path, instance_short, &state)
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
