use super::super::*;
use super::schedule::{PlannedTaskBinding, PositionShift};

pub(super) fn has_unsafe_mapping_markup(node: Node<'_, '_>) -> bool {
    node.descendants().any(|c| {
        c.is_element()
            && (c.tag_name().namespace() != Some(NS) || c.has_tag_name("VARIATION-POINT"))
    })
}

fn ns_prefix<'a>(node: Node<'a, 'a>) -> Option<&'a str> {
    if node.lookup_namespace_uri(None) == Some(NS) {
        None
    } else {
        node.lookup_prefix(NS)
    }
}

fn qualify_fragment<'a>(xml: &'a str, prefix: Option<&str>) -> std::borrow::Cow<'a, str> {
    let Some(prefix) = prefix else {
        return std::borrow::Cow::Borrowed(xml);
    };
    let mut qualified =
        String::with_capacity(xml.len() + xml.matches('<').count() * (prefix.len() + 1));
    let mut characters = xml.chars().peekable();
    while let Some(character) = characters.next() {
        qualified.push(character);
        if character == '<' {
            if characters.peek() == Some(&'/')
                && let Some(slash) = characters.next()
            {
                qualified.push(slash);
            }
            if characters
                .peek()
                .is_some_and(|character| character.is_ascii_alphabetic())
            {
                qualified.push_str(prefix);
                qualified.push(':');
            }
        }
    }
    std::borrow::Cow::Owned(qualified)
}

fn closing_tag_offset(text: &str, range: std::ops::Range<usize>) -> Result<usize> {
    let original = &text[range.clone()];
    let rel = original.rfind("</").ok_or_else(|| {
        crate::product_message!("backend.arxml.changes.object_closing_tag_missing")
    })?;
    Ok(range.start + rel)
}

fn expand_self_closing_patch(text: &str, node: Node<'_, '_>, inner_xml: &str) -> Result<Patch> {
    let range = node.range();
    let original = &text[range.clone()];
    let name = original[1..]
        .split(|ch: char| ch.is_whitespace() || ch == '/' || ch == '>')
        .next()
        .ok_or_else(|| crate::product_message!("backend.arxml.changes.group_tag_name_missing"))?;
    let close = original.rfind("/>").ok_or_else(|| {
        crate::product_message!("backend.arxml.changes.object_closing_tag_missing")
    })?;
    let qualified = qualify_fragment(inner_xml, ns_prefix(node));
    Ok(Patch {
        range,
        value: format!("{}>{qualified}</{name}>", &original[..close]),
    })
}

fn child_insert_offset(text: &str, parent_node: Node<'_, '_>, child_tag: &str) -> Result<usize> {
    let parent_tag = parent_node.tag_name().name();
    let target_rank = crate::rules::child_rank(parent_tag, child_tag);
    if let Some(before) = parent_node
        .children()
        .filter(|c| c.is_element())
        .find(|c| crate::rules::child_rank(parent_tag, c.tag_name().name()) > target_rank)
    {
        Ok(before.range().start)
    } else {
        closing_tag_offset(text, parent_node.range())
    }
}

fn ecuc_group_rank(owner_tag: &str, group: &str) -> u8 {
    match owner_tag {
        "AR-PACKAGE" => match group {
            "ELEMENTS" => 1,
            "AR-PACKAGES" => 2,
            _ => 0,
        },
        "ECUC-MODULE-CONFIGURATION-VALUES" => u8::from(group == "CONTAINERS"),
        _ => match group {
            "PARAMETER-VALUES" => 1,
            "REFERENCE-VALUES" => 2,
            "SUB-CONTAINERS" => 3,
            _ => 0,
        },
    }
}

fn ecuc_group_insert_offset(text: &str, node: Node<'_, '_>, group: &str) -> Result<usize> {
    let owner_tag = node.tag_name().name();
    let target = ecuc_group_rank(owner_tag, group);
    if let Some(before) = node
        .children()
        .filter(|c| c.is_element())
        .find(|c| ecuc_group_rank(owner_tag, c.tag_name().name()) > target)
    {
        Ok(before.range().start)
    } else {
        closing_tag_offset(text, node.range())
    }
}

fn push_offset_insert(offset_inserts: &mut BTreeMap<usize, String>, offset: usize, xml: &str) {
    offset_inserts.entry(offset).or_default().push_str(xml);
}

fn flush_offset_inserts(offset_inserts: BTreeMap<usize, String>, patches: &mut Vec<Patch>) {
    for (offset, value) in offset_inserts {
        if !value.is_empty() {
            patches.push(Patch {
                range: offset..offset,
                value,
            });
        }
    }
}

fn plan_insert_into_node(
    text: &str,
    node: Node<'_, '_>,
    element: &str,
    xml: &str,
    offset_inserts: &mut BTreeMap<usize, String>,
    patches: &mut Vec<Patch>,
) -> Result<()> {
    if let Some((group, rest)) = element.split_once('/') {
        if let Some(child) = node
            .children()
            .find(|c| c.is_element() && c.tag_name().name() == group)
        {
            return plan_insert_into_node(text, child, rest, xml, offset_inserts, patches);
        }
        let wrapped = element
            .rsplit('/')
            .skip(1)
            .fold(xml.to_owned(), |value, wrapper| {
                format!("<{wrapper}>{value}</{wrapper}>")
            });
        return plan_insert_into_node(text, node, group, &wrapped, offset_inserts, patches);
    }
    let original = &text[node.range()];
    if original.trim_end().ends_with("/>") {
        patches.push(expand_self_closing_patch(text, node, xml)?);
        return Ok(());
    }
    let offset = child_insert_offset(text, node, element)?;
    let qualified = qualify_fragment(xml, ns_prefix(node));
    push_offset_insert(offset_inserts, offset, &qualified);
    Ok(())
}

pub(super) struct StagedFiles<'a> {
    ws: &'a Workspace,
    pub(super) texts: BTreeMap<usize, String>,
}

impl<'a> StagedFiles<'a> {
    pub(super) fn new(ws: &'a Workspace) -> Self {
        Self {
            ws,
            texts: BTreeMap::new(),
        }
    }

    pub(super) fn text(&self, file: usize) -> &str {
        self.texts
            .get(&file)
            .map(String::as_str)
            .unwrap_or(&self.ws.files[file].text)
    }

    fn commit_patches(&mut self, file: usize, mut patches: Vec<Patch>) -> Result<()> {
        if patches.is_empty() {
            return Ok(());
        }
        let mut next = self.text(file).to_owned();
        apply_patches(&mut next, &mut patches)?;
        self.texts.insert(file, next);
        Ok(())
    }

    pub(super) fn insert_into_path(
        &mut self,
        file: usize,
        owner_path: &str,
        element: &str,
        xml: &str,
    ) -> Result<()> {
        let mut patches = Vec::new();
        {
            let current = self.text(file);
            let doc = Document::parse(current).map_err(|e| e.to_string())?;
            let owner = doc
                .descendants()
                .find(|n| {
                    n.is_element()
                        && child_text(*n, "SHORT-NAME").is_some()
                        && path_of(*n) == owner_path
                })
                .ok_or_else(|| invalid(owner_path))?;
            let mut offset_inserts = BTreeMap::new();
            plan_insert_into_node(
                current,
                owner,
                element,
                xml,
                &mut offset_inserts,
                &mut patches,
            )?;
            flush_offset_inserts(offset_inserts, &mut patches);
        }
        self.commit_patches(file, patches)
    }

    /// Insert multiple sibling elements into the same owner (such as an AR-PACKAGE's ELEMENTS)
    /// using a single `Document::parse` and one non-overlapping patch batch.
    pub(super) fn insert_batch_into_path(
        &mut self,
        file: usize,
        owner_path: &str,
        items: &[(&str, &str)],
    ) -> Result<()> {
        if items.is_empty() {
            return Ok(());
        }
        if items.len() == 1 {
            return self.insert_into_path(file, owner_path, items[0].0, items[0].1);
        }
        let mut patches = Vec::new();
        {
            let current = self.text(file);
            let doc = Document::parse(current).map_err(|e| e.to_string())?;
            let owner = doc
                .descendants()
                .find(|n| {
                    n.is_element()
                        && child_text(*n, "SHORT-NAME").is_some()
                        && path_of(*n) == owner_path
                })
                .ok_or_else(|| invalid(owner_path))?;

            let mut offset_inserts = BTreeMap::new();
            let mut wrapped_groups: BTreeMap<&str, Vec<(&str, &str)>> = BTreeMap::new();
            let mut group_order: Vec<&str> = Vec::new();
            let mut direct_items: Vec<(&str, &str)> = Vec::new();

            for &(element, xml) in items {
                if let Some((group, rest)) = element.split_once('/') {
                    if !wrapped_groups.contains_key(group) {
                        group_order.push(group);
                    }
                    wrapped_groups.entry(group).or_default().push((rest, xml));
                } else {
                    direct_items.push((element, xml));
                }
            }

            for group in group_order {
                let entries = &wrapped_groups[group];
                if let Some(child) = owner
                    .children()
                    .find(|c| c.is_element() && c.tag_name().name() == group)
                {
                    if current[child.range()].trim_end().ends_with("/>") {
                        let combined: String = entries.iter().map(|(_, xml)| *xml).collect();
                        patches.push(expand_self_closing_patch(current, child, &combined)?);
                    } else {
                        for &(rest, xml) in entries {
                            plan_insert_into_node(
                                current,
                                child,
                                rest,
                                xml,
                                &mut offset_inserts,
                                &mut patches,
                            )?;
                        }
                    }
                } else {
                    let combined: String = entries
                        .iter()
                        .map(|(rest, xml)| {
                            if rest.contains('/') {
                                rest.rsplit('/')
                                    .skip(1)
                                    .fold((*xml).to_owned(), |value, wrapper| {
                                        format!("<{wrapper}>{value}</{wrapper}>")
                                    })
                            } else {
                                (*xml).to_owned()
                            }
                        })
                        .collect();
                    let wrapped = format!("<{group}>{combined}</{group}>");
                    plan_insert_into_node(
                        current,
                        owner,
                        group,
                        &wrapped,
                        &mut offset_inserts,
                        &mut patches,
                    )?;
                }
            }

            for (element, xml) in direct_items {
                plan_insert_into_node(
                    current,
                    owner,
                    element,
                    xml,
                    &mut offset_inserts,
                    &mut patches,
                )?;
            }

            flush_offset_inserts(offset_inserts, &mut patches);
        }
        self.commit_patches(file, patches)
    }

    pub(super) fn update_nonqueued_receiver_com_spec(
        &mut self,
        file: usize,
        port_path: &str,
        timeout_s: &str,
        init_value: &str,
    ) -> Result<()> {
        let mut patches = Vec::new();
        {
            let current = self.text(file);
            let doc = Document::parse(current).map_err(|e| e.to_string())?;
            let port = doc
                .descendants()
                .find(|n| n.is_element() && path_of(*n) == port_path)
                .ok_or_else(|| invalid(port_path))?;
            let spec = port
                .descendants()
                .find(|n| n.has_tag_name("NONQUEUED-RECEIVER-COM-SPEC"))
                .ok_or_else(|| invalid(port_path))?;

            let spec_fields = [
                (
                    "ALIVE-TIMEOUT",
                    format!("<ALIVE-TIMEOUT>{timeout_s}</ALIVE-TIMEOUT>"),
                    Some(timeout_s),
                ),
                (
                    "HANDLE-NEVER-RECEIVED",
                    "<HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED>".to_owned(),
                    None,
                ),
                (
                    "HANDLE-TIMEOUT-TYPE",
                    "<HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE>".to_owned(),
                    Some("NONE"),
                ),
                (
                    "INIT-VALUE",
                    format!(
                        "<INIT-VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>{init_value}</VALUE></NUMERICAL-VALUE-SPECIFICATION></INIT-VALUE>"
                    ),
                    None,
                ),
            ];

            if current[spec.range()].trim_end().ends_with("/>") {
                let combined: String = spec_fields.iter().map(|(_, xml, _)| xml.as_str()).collect();
                patches.push(expand_self_closing_patch(current, spec, &combined)?);
            } else {
                let prefix = ns_prefix(spec);
                let mut offset_inserts = BTreeMap::new();
                for (tag, target_xml, target_text) in spec_fields {
                    if let Some(existing) = spec.children().find(|c| c.has_tag_name(tag)) {
                        if let Some(desired) = target_text
                            && existing.text().map(str::trim) != Some(desired)
                        {
                            patch_text(existing, desired.to_owned(), &mut patches)?;
                        }
                    } else {
                        let offset = child_insert_offset(current, spec, tag)?;
                        let qualified = qualify_fragment(&target_xml, prefix);
                        push_offset_insert(&mut offset_inserts, offset, &qualified);
                    }
                }
                flush_offset_inserts(offset_inserts, &mut patches);
            }
        }
        self.commit_patches(file, patches)
    }

    pub(super) fn update_rte_event_mapping(
        &mut self,
        file: usize,
        mapping_path: &str,
        binding: &PlannedTaskBinding,
    ) -> Result<()> {
        const DEF: &str = "/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping";
        let fields: [(&str, bool, Option<String>); 6] = [
            ("RteEventIsMappedToTask", true, Some("true".into())),
            (
                "RtePositionInTask",
                true,
                Some(binding.position.to_string()),
            ),
            ("RteMappedToTaskRef", false, Some(binding.task_path.clone())),
            ("RteUsedOsEventRef", false, binding.os_event_path.clone()),
            (
                "RteUsedOsAlarmRef",
                false,
                binding
                    .timing_source_is_alarm
                    .then(|| binding.timing_source_path.clone()),
            ),
            (
                "RteUsedOsSchTblExpiryPointRef",
                false,
                (!binding.timing_source_is_alarm).then(|| binding.timing_source_path.clone()),
            ),
        ];

        let mut patches = Vec::new();
        {
            let current = self.text(file);
            let doc = Document::parse(current).map_err(|e| e.to_string())?;
            let node = doc
                .descendants()
                .find(|n| n.is_element() && path_of(*n) == mapping_path)
                .ok_or_else(|| invalid(mapping_path))?;
            if has_unsafe_mapping_markup(node) {
                return Err(readonly(mapping_path));
            }

            let mut missing_params = Vec::new();
            let mut missing_refs = Vec::new();

            for (key, is_param, desired) in fields {
                let (group, leaf_tag) = if is_param {
                    ("PARAMETER-VALUES", "VALUE")
                } else {
                    ("REFERENCE-VALUES", "VALUE-REF")
                };
                let mut entries = node
                    .children()
                    .filter(|g| g.has_tag_name(group))
                    .flat_map(|g| g.children())
                    .filter(|c| c.is_element() && def_tail(*c) == key);
                if let Some(entry) = entries.next() {
                    if entries.next().is_some() {
                        return Err(readonly(mapping_path));
                    }
                    if let Some(val) = desired {
                        let leaf = entry
                            .children()
                            .find(|c| c.has_tag_name(leaf_tag))
                            .ok_or_else(|| invalid(mapping_path))?;
                        if leaf.text() != Some(val.as_str()) {
                            patch_text(leaf, val, &mut patches)?;
                        }
                    } else {
                        patches.push(Patch {
                            range: entry.range(),
                            value: String::new(),
                        });
                    }
                } else if let Some(val) = desired {
                    let xml = if is_param {
                        let ty = if key == "RteEventIsMappedToTask" {
                            "BOOLEAN"
                        } else {
                            "INTEGER"
                        };
                        format!(
                            r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{ty}-PARAM-DEF">{DEF}/{key}</DEFINITION-REF><VALUE>{val}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#
                        )
                    } else {
                        format!(
                            r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{DEF}/{key}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{val}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
                        )
                    };
                    if is_param {
                        missing_params.push(xml);
                    } else {
                        missing_refs.push(xml);
                    }
                }
            }

            let mut offset_inserts = BTreeMap::new();
            for (group, missing) in [
                ("PARAMETER-VALUES", missing_params),
                ("REFERENCE-VALUES", missing_refs),
            ] {
                if missing.is_empty() {
                    continue;
                }
                let combined: String = missing.concat();
                if let Some(container) = node
                    .children()
                    .find(|c| c.is_element() && c.tag_name().name() == group)
                {
                    if current[container.range()].trim_end().ends_with("/>") {
                        patches.push(expand_self_closing_patch(current, container, &combined)?);
                    } else {
                        let offset = closing_tag_offset(current, container.range())?;
                        let qualified = qualify_fragment(&combined, ns_prefix(container));
                        push_offset_insert(&mut offset_inserts, offset, &qualified);
                    }
                } else {
                    let prefix = ns_prefix(node);
                    let group_name = prefix
                        .map(|p| format!("{p}:{group}"))
                        .unwrap_or_else(|| group.into());
                    let qualified = qualify_fragment(&combined, prefix);
                    let wrapped = format!("<{group_name}>{qualified}</{group_name}>");
                    let offset = ecuc_group_insert_offset(current, node, group)?;
                    push_offset_insert(&mut offset_inserts, offset, &wrapped);
                }
            }
            flush_offset_inserts(offset_inserts, &mut patches);
        }
        self.commit_patches(file, patches)
    }

    /// Apply all position shifts grouped by file so each modified file is parsed once.
    pub(super) fn set_mapping_positions(&mut self, shifts: &[PositionShift]) -> Result<()> {
        if shifts.is_empty() {
            return Ok(());
        }
        let mut by_file: BTreeMap<usize, Vec<&PositionShift>> = BTreeMap::new();
        for shift in shifts {
            by_file.entry(shift.file).or_default().push(shift);
        }
        for (file, file_shifts) in by_file {
            let mut patches = Vec::new();
            {
                let current = self.text(file);
                let doc = Document::parse(current).map_err(|e| e.to_string())?;
                let mut nodes_by_path: BTreeMap<&str, Node<'_, '_>> = BTreeMap::new();
                let wanted: BTreeSet<&str> = file_shifts
                    .iter()
                    .map(|s| s.mapping_path.as_str())
                    .collect();
                for n in doc.descendants().filter(|n| n.is_element()) {
                    if n.has_tag_name("ECUC-CONTAINER-VALUE") {
                        let p = path_of(n);
                        if let Some(&key) = wanted.get(p.as_str()) {
                            nodes_by_path.insert(key, n);
                        }
                    }
                }
                for shift in file_shifts {
                    let key = if shift.is_bsw {
                        "RteBswPositionInTask"
                    } else {
                        "RtePositionInTask"
                    };
                    let node = nodes_by_path
                        .get(shift.mapping_path.as_str())
                        .copied()
                        .ok_or_else(|| invalid(&shift.mapping_path))?;
                    let param = node
                        .children()
                        .filter(|g| g.has_tag_name("PARAMETER-VALUES"))
                        .flat_map(|g| g.children())
                        .find(|c| c.is_element() && def_tail(*c) == key)
                        .ok_or_else(|| invalid(&shift.mapping_path))?;
                    let leaf = param
                        .children()
                        .find(|c| c.has_tag_name("VALUE"))
                        .ok_or_else(|| invalid(&shift.mapping_path))?;
                    let value = shift.new_position.to_string();
                    if leaf.text() != Some(value.as_str()) {
                        patch_text(leaf, value, &mut patches)?;
                    }
                }
            }
            self.commit_patches(file, patches)?;
        }
        Ok(())
    }
}
