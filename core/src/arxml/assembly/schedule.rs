use super::*;

const DEF: &str = "/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping";
const FLAG: &str = "RteEventIsMappedToTask";
const POSITION: &str = "RtePositionInTask";
const TASK: &str = "RteMappedToTaskRef";
const BIT: &str = "RteUsedOsEventRef";
const ALARM: &str = "RteUsedOsAlarmRef";
const EXPIRY: &str = "RteUsedOsSchTblExpiryPointRef";

fn task_error(path: &str) -> LocalizedText {
    crate::product_message!("backend.assembly.task","path"=>path)
}

fn parameter(key: &str, value: &str) -> String {
    let ty = if key == FLAG { "BOOLEAN" } else { "INTEGER" };
    format!(
        r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{ty}-PARAM-DEF">{DEF}/{key}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#
    )
}

fn reference(key: &str, value: &str) -> String {
    format!(
        r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{DEF}/{key}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{value}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
    )
}

impl Edit<'_, '_> {
    // Patch individual values, retaining unrelated mapping options, comments and vendor extensions.
    fn set_field(&mut self, path: &str, key: &str, value: Option<&str>) -> Result<()> {
        let (file, n) = self.get(path)?;
        mapping::check_target_writable(self.ws, file, path)
            .map_err(mapping::TargetLockError::into_localized)?;
        let param = matches!(key, FLAG | POSITION);
        let (group, tag) = if param {
            ("PARAMETER-VALUES", "VALUE")
        } else {
            ("REFERENCE-VALUES", "VALUE-REF")
        };
        let mut fields = n
            .children()
            .filter(|g| g.has_tag_name(group))
            .flat_map(|g| g.children())
            .filter(|c| c.is_element() && def_tail(*c) == key);
        if let Some(f) = fields.next() {
            if fields.next().is_some() {
                return Err(readonly(path));
            }
            let patches = self.patches.entry(file).or_default();
            if let Some(value) = value {
                let leaf = f
                    .children()
                    .find(|c| c.has_tag_name(tag))
                    .ok_or_else(|| invalid(path))?;
                if leaf.text() != Some(value) {
                    patch_text(leaf, value.into(), patches)?
                }
            } else {
                patches.push(Patch {
                    range: f.range(),
                    value: String::new(),
                })
            }
        } else if let Some(value) = value {
            let xml = if param {
                parameter(key, value)
            } else {
                reference(key, value)
            };
            changes::group_insert(
                &self.ws.files[file].text,
                n.range(),
                group,
                &xml,
                self.patches.entry(file).or_default(),
            )?;
        }
        Ok(())
    }

    fn position(&mut self, e: &InstanceEvent, value: u32) -> Result<()> {
        if e.position != Some(value) {
            let mapping = e.mapping.as_deref().ok_or_else(|| invalid(&e.event))?;
            self.set_field(mapping, POSITION, Some(&value.to_string()))?;
        }
        Ok(())
    }

    fn reorder(&mut self, e: &InstanceEvent, b: Option<&EventBinding>) -> Result<()> {
        let target = b.map(|b| &b.task);
        for task in e.task.iter().chain(target) {
            if self.preview.affected.contains(task) {
                continue;
            }
            self.preview.affected.push(task.clone());
            let config = self
                .p
                .tasks
                .iter()
                .find(|t| t.path == *task)
                .ok_or_else(|| task_error(task))?;
            let rows: Vec<_> = self
                .p
                .events
                .iter()
                .filter(|r| r.task.as_ref() == Some(task))
                .collect();
            let mut used: BTreeSet<u32> = config.reserved_positions.iter().copied().collect();
            let mut slots = Vec::new();
            for row in &rows {
                if row.state != BindingState::Bound {
                    return Err(task_error(&row.event));
                }
                let pos = row
                    .position
                    .filter(|pos| *pos <= 65535 && used.insert(*pos))
                    .ok_or_else(|| task_error(&row.event))?;
                slots.push(pos);
                self.preview.before.push((*row).clone());
            }
            let mut rest: Vec<_> = rows.into_iter().filter(|r| *r != e).collect();
            if let Some(b) = b.filter(|b| b.task == *task) {
                if b.position > 65535
                    || config.reserved_positions.contains(&b.position)
                    || match &b.os_event {
                        Some(bit) => !config.os_events.contains(bit),
                        None => config.extended,
                    }
                {
                    return Err(task_error(task));
                }
                if !used.contains(&b.position) {
                    continue;
                }
                if e.task.as_ref() == Some(task) {
                    // Rotate through the configured slots, including sparse positions.
                    let offset = slots
                        .binary_search(&b.position)
                        .map_err(|_| task_error(task))?;
                    rest.insert(offset, e);
                } else {
                    // Insert at the requested position, shifting only up to the first free slot.
                    let mut next = b.position;
                    for row in rest {
                        if row.position.is_some_and(|pos| pos < next) {
                            continue;
                        }
                        if row.position != Some(next) {
                            break;
                        }
                        next += 1;
                        while config.reserved_positions.contains(&next) {
                            next += 1
                        }
                        if next > 65535 {
                            return Err(task_error(task));
                        }
                        self.position(row, next)?;
                    }
                    continue;
                }
            }
            for (row, slot) in rest.into_iter().zip(slots) {
                if row != e {
                    self.position(row, slot)?
                }
            }
        }
        Ok(())
    }

    pub(super) fn schedule(
        &mut self,
        instance: &str,
        event: &str,
        b: Option<&EventBinding>,
    ) -> Result<()> {
        let e = self
            .p
            .events
            .iter()
            .find(|e| e.instance == instance && e.event == event)
            .ok_or_else(|| invalid(event))?;
        let owner = e
            .owner
            .as_deref()
            .filter(|_| e.state != BindingState::Unknown)
            .ok_or_else(|| crate::product_message!("backend.assembly.unknown","path"=>instance))?;
        if b.is_none() && e.state != BindingState::Bound {
            return Err(task_error(event));
        }
        // Bind validates the whole plan. Two disabled required mappings would
        // make either single-event repair fail on the other one.
        if b.is_none() && e.kind != "OPERATION-INVOKED-EVENT" {
            for pending in &self.p.events {
                if pending.state == BindingState::Unbound
                    && pending.binding_mode == EventBindingMode::MustBind
                {
                    if let Some(mapping) = &pending.mapping {
                        self.preview.blockers.push(mapping.clone());
                    } else if pending.kind == "TIMING-EVENT" {
                        self.preview.blockers.push(pending.event.clone());
                    }
                }
            }
            if !self.preview.blockers.is_empty() {
                return Ok(());
            }
        }
        self.reorder(e, b)?;
        let source = b.and_then(|b| b.timing_source.as_ref().or(e.timing_source.as_ref()));
        if b.is_some()
            && ((e.kind == "TIMING-EVENT") != source.is_some()
                || source.is_some_and(|s| !self.p.timing_sources.contains(s)))
        {
            return Err(task_error(event));
        }
        let alarm = source.is_some_and(|s| {
            self.index
                .get(s)
                .is_some_and(|(_, n)| def_tail(n) == "OsAlarm")
        });
        let refs = [
            (TASK, b.map(|b| b.task.as_str())),
            (BIT, b.and_then(|b| b.os_event.as_deref())),
            (ALARM, source.filter(|_| alarm).map(String::as_str)),
            (EXPIRY, source.filter(|_| !alarm).map(String::as_str)),
        ];
        if let Some(path) = &e.mapping {
            self.preview.path = path.clone();
            self.set_field(path, FLAG, Some(if b.is_some() { "true" } else { "false" }))?;
            self.set_field(path, POSITION, b.map(|b| b.position.to_string()).as_deref())?;
            for (key, value) in refs {
                self.set_field(path, key, value)?
            }
            Ok(())
        } else {
            let b = b.ok_or_else(|| invalid(event))?;
            let name = event.rsplit('/').next().ok_or_else(|| invalid(event))?;
            let path = format!("{owner}/{name}");
            if !valid_name(name) || self.index.get(&path).is_some() {
                return Err(invalid(&path));
            }
            self.preview.path = path;
            let fields: String = refs
                .into_iter()
                .filter_map(|(key, value)| value.map(|v| reference(key, v)))
                .collect();
            self.insert(owner,"SUB-CONTAINERS/ECUC-CONTAINER-VALUE",&format!(r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{DEF}</DEFINITION-REF>
<PARAMETER-VALUES>{}{}</PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">{DEF}/RteEventRef</DEFINITION-REF><VALUE-REF DEST="{}">{event}</VALUE-REF></ECUC-REFERENCE-VALUE>{fields}</REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#,parameter(FLAG,"true"),parameter(POSITION,&b.position.to_string()),e.kind))
        }
    }

    pub(super) fn add_task(&mut self, name: &str, priority: u32) -> Result<()> {
        if priority == 0 || self.p.tasks.len() >= 16 {
            return Err(crate::product_message!(
                "backend.assembly.task_limit",
                "path" => name
            ));
        }
        let os_module = self
            .index
            .by_tag("ECUC-MODULE-CONFIGURATION-VALUES")
            .iter()
            .find(|&&(_, n)| definition(n).as_deref() == Some("/AUTOSAR/EcucDefs/Os"))
            .map(|&(_, n)| path_of(n))
            .ok_or_else(|| invalid("/AUTOSAR/EcucDefs/Os"))?;
        let path = format!("{os_module}/{name}");
        if !valid_name(name) || self.index.get(&path).is_some() {
            return Err(invalid(&path));
        }
        let code_loc_ref = self
            .index
            .containers("OsTask")
            .iter()
            .find_map(|&(_, n)| ref_value(n, "OsMemoryMappingCodeLocationRef"))
            .map(|target| {
                format!(
                    r#"<REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsMemoryMappingCodeLocationRef</DEFINITION-REF><VALUE-REF DEST="SW-ADDR-METHOD">{target}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>"#
                )
            })
            .unwrap_or_default();
        self.preview.path = path;
        let xml = format!(
            r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Os/OsTask</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskActivation</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskPriority</DEFINITION-REF><VALUE>{priority}</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskSchedule</DEFINITION-REF><VALUE>FULL</VALUE></ECUC-TEXTUAL-PARAM-VALUE></PARAMETER-VALUES>{code_loc_ref}</ECUC-CONTAINER-VALUE>"#
        );
        self.insert(&os_module, "CONTAINERS/ECUC-CONTAINER-VALUE", &xml)
    }
}
