mod schedule;
mod signal;

use super::*;
use schedule::{
    PlannedTaskBinding, os_task_xml, plan_timing_binding, rte_event_to_task_mapping_xml,
};
use signal::{
    ResolvedInterface, ResolvedRxSignal, check_interface_compatibility, find_compatible_interface,
    format_seconds, resolve_rx_signal,
};

struct ChainPlanEnv<'a, 'doc> {
    docs: &'a [Document<'doc>],
    index: &'a XmlIndex<'doc>,
    projection: &'a AssemblyProjection,
    ctx: &'a mapping::SingleEcuMappingContext,
    signal: &'a ResolvedRxSignal,
    timeout_s: &'a str,
}

struct ReuseInstanceSpec<'a> {
    instance_path: &'a str,
    port_strategy: &'a RxChainPortStrategy,
    runnable_strategy: &'a RxChainRunnableStrategy,
    task_binding_strategy: Option<&'a RxChainTaskBindingStrategy>,
}

struct CreateSwcSpec<'a> {
    package_path: Option<&'a str>,
    target_file: Option<&'a str>,
    type_name: &'a str,
    composition: &'a str,
    instance_name: &'a str,
    port_name: &'a str,
    runnable_name: &'a str,
    symbol: &'a str,
    period_seconds: &'a str,
    task_binding_strategy: &'a RxChainTaskBindingStrategy,
}

struct BindingPlanTarget<'a> {
    rte_inst_path: &'a str,
    rte_inst_file: usize,
    event_path: &'a str,
    existing_mapping: Option<&'a str>,
}

struct StagedFiles<'a> {
    ws: &'a Workspace,
    texts: BTreeMap<usize, String>,
}

impl<'a> StagedFiles<'a> {
    fn new(ws: &'a Workspace) -> Self {
        Self {
            ws,
            texts: BTreeMap::new(),
        }
    }

    fn text(&self, file: usize) -> &str {
        self.texts
            .get(&file)
            .map(String::as_str)
            .unwrap_or(&self.ws.files[file].text)
    }

    fn insert_into_path(
        &mut self,
        file: usize,
        owner_path: &str,
        element: &str,
        xml: &str,
    ) -> Result<()> {
        let current = self.text(file).to_owned();
        let doc = Document::parse(&current).map_err(|e| e.to_string())?;
        let owner = doc
            .descendants()
            .find(|n| {
                n.is_element()
                    && child_text(*n, "SHORT-NAME").is_some()
                    && path_of(*n) == owner_path
            })
            .ok_or_else(|| invalid(owner_path))?;
        let mut patches = Vec::new();
        changes::standard_insert(&current, owner.range(), element, xml, &mut patches)?;
        let mut next = current;
        apply_patches(&mut next, &mut patches)?;
        self.texts.insert(file, next);
        Ok(())
    }

    fn update_nonqueued_receiver_com_spec(
        &mut self,
        file: usize,
        port_path: &str,
        timeout_s: &str,
        init_value: &str,
    ) -> Result<()> {
        // 1. Update or insert ALIVE-TIMEOUT, HANDLE-NEVER-RECEIVED, HANDLE-TIMEOUT-TYPE, INIT-VALUE.
        for (tag, target_xml, target_text) in [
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
        ] {
            let current = self.text(file).to_owned();
            let doc = Document::parse(&current).map_err(|e| e.to_string())?;
            let port = doc
                .descendants()
                .find(|n| n.is_element() && path_of(*n) == port_path)
                .ok_or_else(|| invalid(port_path))?;
            let spec = port
                .descendants()
                .find(|n| n.has_tag_name("NONQUEUED-RECEIVER-COM-SPEC"))
                .ok_or_else(|| invalid(port_path))?;
            let mut patches = Vec::new();
            if let Some(existing) = spec.children().find(|c| c.has_tag_name(tag)) {
                if let Some(desired) = target_text
                    && existing.text().map(str::trim) != Some(desired)
                {
                    patch_text(existing, desired.to_owned(), &mut patches)?;
                }
            } else {
                changes::standard_insert(&current, spec.range(), tag, &target_xml, &mut patches)?;
            }
            if !patches.is_empty() {
                let mut next = current;
                apply_patches(&mut next, &mut patches)?;
                self.texts.insert(file, next);
            }
        }
        // Insert INIT-VALUE only if missing.
        let current = self.text(file).to_owned();
        let doc = Document::parse(&current).map_err(|e| e.to_string())?;
        let port = doc
            .descendants()
            .find(|n| n.is_element() && path_of(*n) == port_path)
            .ok_or_else(|| invalid(port_path))?;
        let spec = port
            .descendants()
            .find(|n| n.has_tag_name("NONQUEUED-RECEIVER-COM-SPEC"))
            .ok_or_else(|| invalid(port_path))?;
        if spec.children().all(|c| !c.has_tag_name("INIT-VALUE")) {
            let mut patches = Vec::new();
            let init_xml = format!(
                "<INIT-VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>{init_value}</VALUE></NUMERICAL-VALUE-SPECIFICATION></INIT-VALUE>"
            );
            changes::standard_insert(
                &current,
                spec.range(),
                "INIT-VALUE",
                &init_xml,
                &mut patches,
            )?;
            let mut next = current;
            apply_patches(&mut next, &mut patches)?;
            self.texts.insert(file, next);
        }
        Ok(())
    }

    fn update_rte_event_mapping(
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
        for (key, is_param, desired) in fields {
            let current = self.text(file).to_owned();
            let doc = Document::parse(&current).map_err(|e| e.to_string())?;
            let node = doc
                .descendants()
                .find(|n| n.is_element() && path_of(*n) == mapping_path)
                .ok_or_else(|| invalid(mapping_path))?;
            let (group, leaf_tag) = if is_param {
                ("PARAMETER-VALUES", "VALUE")
            } else {
                ("REFERENCE-VALUES", "VALUE-REF")
            };
            let existing = node
                .children()
                .filter(|g| g.has_tag_name(group))
                .flat_map(|g| g.children())
                .find(|c| c.is_element() && def_tail(*c) == key);
            let mut patches = Vec::new();
            if let Some(entry) = existing {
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
                changes::group_insert(&current, node.range(), group, &xml, &mut patches)?;
            }
            if !patches.is_empty() {
                let mut next = current;
                apply_patches(&mut next, &mut patches)?;
                self.texts.insert(file, next);
            }
        }
        Ok(())
    }

    fn set_mapping_position(
        &mut self,
        file: usize,
        mapping_path: &str,
        is_bsw: bool,
        new_position: u32,
    ) -> Result<()> {
        let key = if is_bsw {
            "RteBswPositionInTask"
        } else {
            "RtePositionInTask"
        };
        let current = self.text(file).to_owned();
        let doc = Document::parse(&current).map_err(|e| e.to_string())?;
        let node = doc
            .descendants()
            .find(|n| n.is_element() && path_of(*n) == mapping_path)
            .ok_or_else(|| invalid(mapping_path))?;
        let param = node
            .children()
            .filter(|g| g.has_tag_name("PARAMETER-VALUES"))
            .flat_map(|g| g.children())
            .find(|c| c.is_element() && def_tail(*c) == key)
            .ok_or_else(|| invalid(mapping_path))?;
        let leaf = param
            .children()
            .find(|c| c.has_tag_name("VALUE"))
            .ok_or_else(|| invalid(mapping_path))?;
        let value = new_position.to_string();
        if leaf.text() != Some(value.as_str()) {
            let mut patches = Vec::new();
            patch_text(leaf, value, &mut patches)?;
            let mut next = current;
            apply_patches(&mut next, &mut patches)?;
            self.texts.insert(file, next);
        }
        Ok(())
    }
}

fn blocker(code: &str, object_path: impl Into<String>, reason: LocalizedText) -> RxChainBlocker {
    RxChainBlocker {
        code: code.into(),
        object_path: object_path.into(),
        reason,
    }
}

fn file_display(ws: &Workspace, file: usize) -> String {
    ws.files[file].path.display().to_string()
}

fn push_unique_item(list: &mut Vec<RxChainPlanItem>, item: RxChainPlanItem) {
    if !list
        .iter()
        .any(|existing| existing.kind == item.kind && existing.path == item.path)
    {
        list.push(item);
    }
}

fn dedup_blockers(blockers: &mut Vec<RxChainBlocker>) {
    let mut seen = BTreeSet::new();
    blockers.retain(|b| seen.insert((b.code.clone(), b.object_path.clone())));
}

fn plan_missing_com_user_signal(
    ws: &Workspace,
    index: &XmlIndex<'_>,
    signal: &ResolvedRxSignal,
) -> std::result::Result<Option<(usize, String, String, String)>, RxChainBlocker> {
    if signal.com_user_signal.is_some() {
        return Ok(None);
    }
    let user_mods = index.containers("ComUserModuleCnf");
    let [(user_file, user_node)] = user_mods else {
        return Ok(None);
    };
    let user_path = path_of(*user_node);
    let mut ack_path = None;
    let mut tout_path = None;
    for &(_, cb) in index.containers("ComUserCallback") {
        if !cb.ancestors().any(|a| a == *user_node) {
            continue;
        }
        match param_value(cb, "ComUserCallbackType") {
            Some("COM_RX_ACK") => ack_path = Some(path_of(cb)),
            Some("COM_RX_TOUT") => tout_path = Some(path_of(cb)),
            _ => {}
        }
    }
    let (Some(ack), Some(tout)) = (ack_path, tout_path) else {
        return Ok(None);
    };
    mapping::check_target_writable(ws, *user_file, &user_path)
        .map_err(mapping::TargetLockError::into_blocker)?;
    let used_handles: BTreeSet<u16> = index
        .containers("ComUserSignal")
        .iter()
        .chain(index.containers("ComUserSignalGroup"))
        .filter_map(|&(_, n)| {
            param_value(n, "ComUserCbkHandleId").and_then(|raw| raw.parse::<u16>().ok())
        })
        .collect();
    let Some(handle) = (0..=u16::MAX).find(|h| !used_handles.contains(h)) else {
        return Ok(None);
    };
    let preferred = signal
        .summary
        .com_signal_path
        .rsplit('/')
        .next()
        .unwrap_or("RxSignal");
    let name = mapping::allocate_unique_child_name(index, &user_path, preferred, "_User");
    let path = format!("{user_path}/{name}");
    let xml = format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCbkHandleId</DEFINITION-REF><VALUE>{handle}</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserSystemTemplateSystemSignalRef</DEFINITION-REF><VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">{}</VALUE-REF></ECUC-REFERENCE-VALUE><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCallbackRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{ack}</VALUE-REF></ECUC-REFERENCE-VALUE><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCallbackRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{tout}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#,
        signal.summary.signal_mapping_path
    );
    Ok(Some((*user_file, user_path, path, xml)))
}

fn find_package_files(docs: &[Document<'_>], package_path: &str) -> Vec<(usize, bool)> {
    let mut out = Vec::new();
    for (file_idx, doc) in docs.iter().enumerate() {
        for node in doc
            .descendants()
            .filter(|n| n.has_tag_name("AR-PACKAGE") && path_of(*n) == package_path)
        {
            let has_app_swc = node
                .descendants()
                .any(|c| c.has_tag_name("APPLICATION-SW-COMPONENT-TYPE"));
            out.push((file_idx, has_app_swc));
        }
    }
    out
}

fn select_target_package_file(
    ws: &Workspace,
    docs: &[Document<'_>],
    package_path: &str,
    target_file: Option<&str>,
    prefer_app_swc: bool,
) -> std::result::Result<usize, RxChainBlocker> {
    let matches = find_package_files(docs, package_path);
    if matches.is_empty() {
        return Err(blocker(
            "TARGET_PACKAGE_NOT_FOUND",
            package_path,
            crate::product_message!("backend.assembly.rx_chain.target_package_missing", "path" => package_path),
        ));
    }
    let filtered: Vec<(usize, bool)> = if let Some(req_file) = target_file {
        let req_norm = req_file.replace('\\', "/");
        matches
            .into_iter()
            .filter(|&(file_idx, _)| {
                let p = ws.files[file_idx]
                    .path
                    .display()
                    .to_string()
                    .replace('\\', "/");
                p == req_norm || p.ends_with(&format!("/{req_norm}"))
            })
            .collect()
    } else if prefer_app_swc {
        let app_files: Vec<_> = matches.iter().copied().filter(|&(_, has)| has).collect();
        if !app_files.is_empty() {
            app_files
        } else {
            matches
        }
    } else {
        matches
    };
    if filtered.is_empty() {
        return Err(blocker(
            "TARGET_PACKAGE_NOT_FOUND",
            target_file.unwrap_or(package_path),
            crate::product_message!(
                "backend.assembly.rx_chain.target_package_missing",
                "path" => target_file.unwrap_or(package_path)
            ),
        ));
    }
    let mut writable = Vec::new();
    let mut first_lock: Option<mapping::TargetLockError> = None;
    for &(file_idx, _) in &filtered {
        match mapping::check_target_writable(ws, file_idx, package_path) {
            Ok(()) => writable.push(file_idx),
            Err(lock) => {
                if first_lock.is_none() {
                    first_lock = Some(lock);
                }
            }
        }
    }
    match writable.as_slice() {
        [only] => Ok(*only),
        [] => Err(first_lock.map_or_else(
            || {
                blocker(
                    "TARGET_PACKAGE_NOT_FOUND",
                    package_path,
                    crate::product_message!("backend.assembly.rx_chain.target_package_missing", "path" => package_path),
                )
            },
            mapping::TargetLockError::into_blocker,
        )),
        _ => Err(blocker(
            "TARGET_FILE_AMBIGUOUS",
            package_path,
            crate::product_message!("backend.assembly.rx_chain.target_file_ambiguous", "path" => package_path),
        )),
    }
}

fn c_identifier(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes
        .next()
        .is_some_and(|b| b.is_ascii_alphabetic() || b == b'_')
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn render_r_port_xml(
    port_name: &str,
    interface_path: &str,
    data_element_path: &str,
    timeout_s: &str,
    init_value: &str,
) -> String {
    format!(
        r#"<R-PORT-PROTOTYPE><SHORT-NAME>{port_name}</SHORT-NAME><REQUIRED-COM-SPECS><NONQUEUED-RECEIVER-COM-SPEC><DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">{data_element_path}</DATA-ELEMENT-REF><ALIVE-TIMEOUT>{timeout_s}</ALIVE-TIMEOUT><HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED><HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE><INIT-VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>{init_value}</VALUE></NUMERICAL-VALUE-SPECIFICATION></INIT-VALUE></NONQUEUED-RECEIVER-COM-SPEC></REQUIRED-COM-SPECS><REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">{interface_path}</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>"#
    )
}

fn render_variable_access_xml(
    access_name: &str,
    port_path: &str,
    data_element_path: &str,
) -> String {
    format!(
        r#"<VARIABLE-ACCESS><SHORT-NAME>{access_name}</SHORT-NAME><ACCESSED-VARIABLE><AUTOSAR-VARIABLE-IREF><PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">{port_path}</PORT-PROTOTYPE-REF><TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">{data_element_path}</TARGET-DATA-PROTOTYPE-REF></AUTOSAR-VARIABLE-IREF></ACCESSED-VARIABLE></VARIABLE-ACCESS>"#
    )
}

fn render_signal_mapping_xml(
    instance_path: &str,
    root_proto_path: &str,
    port_path: &str,
    data_element_path: &str,
    system_signal_path: &str,
) -> String {
    format!(
        r#"<SENDER-RECEIVER-TO-SIGNAL-MAPPING><COMMUNICATION-DIRECTION>IN</COMMUNICATION-DIRECTION><DATA-ELEMENT-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{instance_path}</CONTEXT-COMPONENT-REF><CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">{root_proto_path}</CONTEXT-COMPOSITION-REF><CONTEXT-PORT-REF DEST="R-PORT-PROTOTYPE">{port_path}</CONTEXT-PORT-REF><TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">{data_element_path}</TARGET-DATA-PROTOTYPE-REF></DATA-ELEMENT-IREF><SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">{system_signal_path}</SYSTEM-SIGNAL-REF></SENDER-RECEIVER-TO-SIGNAL-MAPPING>"#
    )
}

struct PlannedInterfaceSetup {
    interface_path: String,
    data_element_path: String,
    mapping_set_path: String,
    types_file: Option<usize>,
    create_base_type: Option<(String, String)>,
    create_impl_type: Option<(String, String)>,
    create_app_type: Option<(String, String)>,
    create_data_type_map: Option<(usize, String, String)>,
    create_interface: Option<(String, String)>,
}

struct PlannedEventBinding {
    event_path: String,
    existing_mapping: Option<(usize, String)>,
    binding: PlannedTaskBinding,
}

fn resolve_or_plan_interface(
    ws: &Workspace,
    docs: &[Document<'_>],
    index: &XmlIndex<'_>,
    signal: &ResolvedRxSignal,
    behavior: Option<Node<'_, '_>>,
    explicit_interface: Option<&str>,
    preview: &mut RxSignalChainPreview,
) -> std::result::Result<PlannedInterfaceSetup, RxChainBlocker> {
    let reused = &mut preview.reused;
    let created = &mut preview.created;
    if let Some(iface_path) = explicit_interface {
        let resolved =
            check_interface_compatibility(index, signal, iface_path, behavior, iface_path)?;
        let Some((set_file, set_path)) = resolved.mapping_set_path else {
            return Err(blocker(
                "PORT_DATA_TYPE_MISMATCH",
                iface_path,
                crate::product_message!(
                    "backend.assembly.rx_chain.port_data_type_mismatch",
                    "path" => iface_path,
                    "actual" => &resolved.app_type_path,
                    "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
                ),
            ));
        };
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::PortInterface,
                path: resolved.interface_path.clone(),
                file: Some(file_display(ws, resolved.interface_file)),
                detail: None,
            },
        );
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: resolved.app_type_path.clone(),
                file: index
                    .get(&resolved.app_type_path)
                    .map(|(f, _)| file_display(ws, f)),
                detail: None,
            },
        );
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataTypeMappingSet,
                path: set_path.clone(),
                file: Some(file_display(ws, set_file)),
                detail: None,
            },
        );
        return Ok(PlannedInterfaceSetup {
            interface_path: resolved.interface_path,
            data_element_path: resolved.data_element_path,
            mapping_set_path: set_path,
            types_file: None,
            create_base_type: None,
            create_impl_type: None,
            create_app_type: None,
            create_data_type_map: None,
            create_interface: None,
        });
    }

    if let Some(ResolvedInterface {
        interface_file,
        interface_path,
        data_element_path,
        app_type_path,
        mapping_set_path: Some((set_file, set_path)),
        ..
    }) = find_compatible_interface(index, signal, behavior)
    {
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::PortInterface,
                path: interface_path.clone(),
                file: Some(file_display(ws, interface_file)),
                detail: None,
            },
        );
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: app_type_path.clone(),
                file: index.get(&app_type_path).map(|(f, _)| file_display(ws, f)),
                detail: None,
            },
        );
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataTypeMappingSet,
                path: set_path.clone(),
                file: Some(file_display(ws, set_file)),
                detail: None,
            },
        );
        return Ok(PlannedInterfaceSetup {
            interface_path,
            data_element_path,
            mapping_set_path: set_path,
            types_file: None,
            create_base_type: None,
            create_impl_type: None,
            create_app_type: None,
            create_data_type_map: None,
            create_interface: None,
        });
    }

    // Create missing interface / data types inside writable /Types package.
    let types_file = select_target_package_file(ws, docs, "/Types", None, false)?;
    let types_file_display = file_display(ws, types_file);
    let info = signal.scalar_type;
    let base_path = format!("/Types/{}", info.base_name);
    let create_base_type = if index.get(&base_path).is_some() {
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: base_path.clone(),
                file: index.get(&base_path).map(|(f, _)| file_display(ws, f)),
                detail: None,
            },
        );
        None
    } else {
        push_unique_item(
            created,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: base_path.clone(),
                file: Some(types_file_display.clone()),
                detail: None,
            },
        );
        Some((
            base_path.clone(),
            format!(
                r#"<SW-BASE-TYPE><SHORT-NAME>{}</SHORT-NAME><CATEGORY>FIXED_LENGTH</CATEGORY><BASE-TYPE-SIZE>{}</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>{}</BASE-TYPE-ENCODING><NATIVE-DECLARATION>{}</NATIVE-DECLARATION></SW-BASE-TYPE>"#,
                info.base_name,
                info.storage_bits(),
                info.encoding,
                info.native
            ),
        ))
    };

    let impl_path = format!("/Types/{}", info.native);
    let create_impl_type = if index.get(&impl_path).is_some() {
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: impl_path.clone(),
                file: index.get(&impl_path).map(|(f, _)| file_display(ws, f)),
                detail: None,
            },
        );
        None
    } else {
        push_unique_item(
            created,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: impl_path.clone(),
                file: Some(types_file_display.clone()),
                detail: None,
            },
        );
        Some((
            impl_path.clone(),
            format!(
                r#"<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{}</SHORT-NAME><CATEGORY>VALUE</CATEGORY><SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">{base_path}</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS></IMPLEMENTATION-DATA-TYPE>"#,
                info.native
            ),
        ))
    };

    let app_name = mapping::allocate_unique_child_name(index, "/Types", info.app_name, "_Rx");
    let app_path = format!("/Types/{app_name}");
    let create_app_type = if let Some((f, _)) = index.get(&format!("/Types/{}", info.app_name))
        && signal.scaling.compu_method_path.is_none()
        && !signal.scaling.explicit_unit
    {
        let existing_app = format!("/Types/{}", info.app_name);
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: existing_app,
                file: Some(file_display(ws, f)),
                detail: None,
            },
        );
        None
    } else {
        push_unique_item(
            created,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: app_path.clone(),
                file: Some(types_file_display.clone()),
                detail: None,
            },
        );
        let props_xml = match (
            &signal.scaling.compu_method_path,
            signal.scaling.explicit_unit,
        ) {
            (Some(cm), _) => format!(
                r#"<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><COMPU-METHOD-REF DEST="COMPU-METHOD">{cm}</COMPU-METHOD-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>"#
            ),
            _ => String::new(),
        };
        Some((
            app_path.clone(),
            format!(
                r#"<APPLICATION-PRIMITIVE-DATA-TYPE><SHORT-NAME>{app_name}</SHORT-NAME><CATEGORY>VALUE</CATEGORY>{props_xml}</APPLICATION-PRIMITIVE-DATA-TYPE>"#
            ),
        ))
    };
    let effective_app_path = create_app_type
        .as_ref()
        .map(|(p, _)| p.clone())
        .unwrap_or_else(|| format!("/Types/{}", info.app_name));

    let existing_set = index
        .by_tag("DATA-TYPE-MAPPING-SET")
        .iter()
        .copied()
        .find(|&(_, n)| path_of(n) == "/Types/ApplicationTypes")
        .or_else(|| index.by_tag("DATA-TYPE-MAPPING-SET").first().copied());
    let (mapping_set_path, create_data_type_map) = if let Some((set_file, set_node)) = existing_set
    {
        let set_path = path_of(set_node);
        let already_mapped = set_node
            .descendants()
            .filter(|n| n.has_tag_name("DATA-TYPE-MAP"))
            .any(|m| {
                child_text(m, "APPLICATION-DATA-TYPE-REF").as_deref()
                    == Some(effective_app_path.as_str())
            });
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataTypeMappingSet,
                path: set_path.clone(),
                file: Some(file_display(ws, set_file)),
                detail: None,
            },
        );
        if already_mapped {
            (set_path, None)
        } else {
            mapping::check_target_writable(ws, set_file, &set_path)
                .map_err(mapping::TargetLockError::into_blocker)?;
            let map_xml = format!(
                r#"<DATA-TYPE-MAP><APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">{effective_app_path}</APPLICATION-DATA-TYPE-REF><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">{impl_path}</IMPLEMENTATION-DATA-TYPE-REF></DATA-TYPE-MAP>"#
            );
            (set_path.clone(), Some((set_file, set_path, map_xml)))
        }
    } else {
        let set_path = "/Types/ApplicationTypes".to_owned();
        push_unique_item(
            created,
            RxChainPlanItem {
                kind: RxChainItemKind::DataTypeMappingSet,
                path: set_path.clone(),
                file: Some(types_file_display.clone()),
                detail: None,
            },
        );
        let set_xml = format!(
            r#"<DATA-TYPE-MAPPING-SET><SHORT-NAME>ApplicationTypes</SHORT-NAME><DATA-TYPE-MAPS><DATA-TYPE-MAP><APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">{effective_app_path}</APPLICATION-DATA-TYPE-REF><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">{impl_path}</IMPLEMENTATION-DATA-TYPE-REF></DATA-TYPE-MAP></DATA-TYPE-MAPS></DATA-TYPE-MAPPING-SET>"#
        );
        (set_path, Some((types_file, "/Types".into(), set_xml)))
    };

    let iface_name =
        mapping::allocate_unique_child_name(index, "/Types", info.interface_name, "_Rx");
    let iface_path = format!("/Types/{iface_name}");
    let data_element_path = format!("{iface_path}/Value");
    push_unique_item(
        created,
        RxChainPlanItem {
            kind: RxChainItemKind::PortInterface,
            path: iface_path.clone(),
            file: Some(types_file_display),
            detail: None,
        },
    );
    let iface_xml = format!(
        r#"<SENDER-RECEIVER-INTERFACE><SHORT-NAME>{iface_name}</SHORT-NAME><IS-SERVICE>false</IS-SERVICE><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Value</SHORT-NAME><TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">{effective_app_path}</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>"#
    );

    Ok(PlannedInterfaceSetup {
        interface_path: iface_path.clone(),
        data_element_path,
        mapping_set_path,
        types_file: Some(types_file),
        create_base_type,
        create_impl_type,
        create_app_type,
        create_data_type_map,
        create_interface: Some((iface_path, iface_xml)),
    })
}

fn apply_interface_setup(
    staged: &mut StagedFiles<'_>,
    setup: &PlannedInterfaceSetup,
) -> Result<()> {
    if let Some(types_file) = setup.types_file {
        if let Some((_, xml)) = &setup.create_base_type {
            staged.insert_into_path(types_file, "/Types", "ELEMENTS/SW-BASE-TYPE", xml)?;
        }
        if let Some((_, xml)) = &setup.create_impl_type {
            staged.insert_into_path(
                types_file,
                "/Types",
                "ELEMENTS/IMPLEMENTATION-DATA-TYPE",
                xml,
            )?;
        }
        if let Some((_, xml)) = &setup.create_app_type {
            staged.insert_into_path(
                types_file,
                "/Types",
                "ELEMENTS/APPLICATION-PRIMITIVE-DATA-TYPE",
                xml,
            )?;
        }
    }
    if let Some((file, owner, xml)) = &setup.create_data_type_map {
        let element = if owner == "/Types" {
            "ELEMENTS/DATA-TYPE-MAPPING-SET"
        } else {
            "DATA-TYPE-MAPS/DATA-TYPE-MAP"
        };
        staged.insert_into_path(*file, owner, element, xml)?;
    }
    if let (Some(types_file), Some((_, xml))) = (setup.types_file, &setup.create_interface) {
        staged.insert_into_path(
            types_file,
            "/Types",
            "ELEMENTS/SENDER-RECEIVER-INTERFACE",
            xml,
        )?;
    }
    Ok(())
}

impl Workspace {
    pub fn preview_rx_signal_chain(
        &self,
        request: &RxSignalChainRequest,
    ) -> Result<RxSignalChainPreview> {
        self.plan_rx_signal_chain(request, true)
            .map(|(preview, _)| preview)
    }

    pub fn apply_rx_signal_chain(
        &mut self,
        request: &RxSignalChainRequest,
        revision: &str,
    ) -> Result<String> {
        let current_revision = self.save_revision();
        if revision != current_revision {
            return Err(crate::product_message!("backend.assembly.rx_chain.stale"));
        }
        let (preview, candidate) = self.plan_rx_signal_chain(request, false)?;
        if !preview.can_apply
            || !preview.blockers.is_empty()
            || !preview.generation_diagnostics.is_empty()
        {
            let codes = if !preview.blockers.is_empty() {
                preview
                    .blockers
                    .iter()
                    .map(|b| b.code.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            } else {
                preview
                    .generation_diagnostics
                    .iter()
                    .map(|d| d.code.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            };
            return Err(crate::product_message!(
                "backend.assembly.rx_chain.blocked",
                "codes" => codes
            ));
        }
        let candidate = candidate.ok_or_else(|| {
            crate::product_message!("backend.assembly.rx_chain.blocked", "codes" => "NO_CHANGES")
        })?;
        self.publish_replacements(
            candidate,
            crate::product_message!("backend.assembly.rx_chain.apply"),
        )?;
        Ok(preview.primary_path)
    }

    fn plan_rx_signal_chain(
        &self,
        request: &RxSignalChainRequest,
        diff: bool,
    ) -> Result<(RxSignalChainPreview, Option<Workspace>)> {
        self.ensure_current_for_edit()?;
        let docs = documents(self)?;
        let index = XmlIndex::build(&docs);
        let projection = project::build(self, &index);

        let mut preview = RxSignalChainPreview {
            revision: self.save_revision(),
            can_apply: false,
            primary_path: String::new(),
            signal: None,
            reused: Vec::new(),
            created: Vec::new(),
            impacts_other_instances: Vec::new(),
            blockers: Vec::new(),
            files: Vec::new(),
            generation_diagnostics: Vec::new(),
        };

        // 0. Global workspace editability guards.
        if self.is_layered_project() {
            preview.blockers.push(blocker(
                "LAYERED_PROJECT_READONLY",
                "layers",
                crate::product_message!("backend.assembly.rx_chain.layered_unsupported"),
            ));
            return Ok((preview, None));
        }
        if let Some((dup_path, _)) = self.snapshot.paths.iter().find(|(_, ids)| {
            ids.len() > 1
                && ids
                    .iter()
                    .any(|id| self.snapshot.objects[*id].view.kind != "AR-PACKAGE")
        }) {
            preview.blockers.push(blocker(
                "DUPLICATE_ARXML_PATH",
                dup_path,
                crate::product_message!("backend.assembly.rx_chain.duplicate_paths", "path" => dup_path),
            ));
            return Ok((preview, None));
        }

        // 1. Resolve strict single-ECU root context.
        let ctx = match mapping::resolve_single_ecu_context(&index) {
            Ok(ctx) => ctx,
            Err((path, reason)) => {
                preview
                    .blockers
                    .push(blocker("MULTI_ROOT_AMBIGUOUS", path, reason));
                return Ok((preview, None));
            }
        };

        // 2. Reverse-resolve authoritative ComSignal path.
        let signal = match resolve_rx_signal(&index, &request.com_signal_path) {
            Ok(sig) => sig,
            Err(b) => {
                preview.blockers.push(b);
                return Ok((preview, None));
            }
        };
        preview.signal = Some(signal.summary.clone());
        push_unique_item(
            &mut preview.reused,
            RxChainPlanItem {
                kind: RxChainItemKind::ComSignal,
                path: signal.summary.com_signal_path.clone(),
                file: Some(file_display(self, signal.com_signal_file)),
                detail: None,
            },
        );
        push_unique_item(
            &mut preview.reused,
            RxChainPlanItem {
                kind: RxChainItemKind::SystemSignal,
                path: signal.summary.system_signal_path.clone(),
                file: Some(file_display(self, signal.system_signal_file)),
                detail: None,
            },
        );
        if let Some((cu_file, cu_path)) = &signal.com_user_signal {
            push_unique_item(
                &mut preview.reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::ComUserSignal,
                    path: cu_path.clone(),
                    file: Some(file_display(self, *cu_file)),
                    detail: None,
                },
            );
        }

        // Report existing readers of the same SYSTEM-SIGNAL transparently.
        for (reader_inst, reader_port) in &signal.existing_readers {
            let is_same_target = match &request.target {
                RxSignalChainTarget::ReuseInstance { instance_path, .. } => {
                    reader_inst == instance_path
                }
                RxSignalChainTarget::CreateSwc { .. } => false,
            };
            if !is_same_target {
                preview.impacts_other_instances.push(RxChainInstanceImpact {
                    kind: RxChainImpactKind::ExistingSignalReader,
                    instance_path: reader_inst.clone(),
                    object_path: reader_port.clone(),
                    reason: crate::product_message!(
                        "backend.assembly.rx_chain.impact_existing_reader",
                        "instance" => reader_inst,
                        "port" => reader_port
                    ),
                });
            }
        }

        // Verify system mapping file is writable for SENDER-RECEIVER-TO-SIGNAL-MAPPING.
        if let Err(lock) =
            mapping::check_target_writable(self, ctx.system_mapping_file, &ctx.system_mapping_path)
        {
            preview.blockers.push(lock.into_blocker());
        }
        if let Err(lock) =
            mapping::check_target_writable(self, ctx.system_mapping_file, &ctx.system_path)
        {
            preview.blockers.push(lock.into_blocker());
        }

        let missing_com_user = match plan_missing_com_user_signal(self, &index, &signal) {
            Ok(plan) => {
                if let Some((f, _, ref p, _)) = plan {
                    push_unique_item(
                        &mut preview.created,
                        RxChainPlanItem {
                            kind: RxChainItemKind::ComUserSignal,
                            path: p.clone(),
                            file: Some(file_display(self, f)),
                            detail: None,
                        },
                    );
                }
                plan
            }
            Err(b) => {
                preview.blockers.push(b);
                None
            }
        };

        let mut staged = StagedFiles::new(self);
        let timeout_s = format_seconds(signal.timeout_ms);
        let env = ChainPlanEnv {
            docs: &docs,
            index: &index,
            projection: &projection,
            ctx: &ctx,
            signal: &signal,
            timeout_s: &timeout_s,
        };

        match &request.target {
            RxSignalChainTarget::ReuseInstance {
                instance_path,
                port,
                runnable,
                task_binding,
            } => {
                self.plan_reuse_instance(
                    &env,
                    ReuseInstanceSpec {
                        instance_path,
                        port_strategy: port,
                        runnable_strategy: runnable,
                        task_binding_strategy: task_binding.as_ref(),
                    },
                    &mut staged,
                    &mut preview,
                )?;
            }
            RxSignalChainTarget::CreateSwc {
                package_path,
                target_file,
                type_name,
                composition,
                instance_name,
                port_name,
                runnable_name,
                symbol,
                period_seconds,
                task_binding,
            } => {
                self.plan_create_swc(
                    &env,
                    CreateSwcSpec {
                        package_path: package_path.as_deref(),
                        target_file: target_file.as_deref(),
                        type_name,
                        composition,
                        instance_name,
                        port_name,
                        runnable_name,
                        symbol,
                        period_seconds,
                        task_binding_strategy: task_binding,
                    },
                    &mut staged,
                    &mut preview,
                )?;
            }
        }

        dedup_blockers(&mut preview.blockers);
        if !preview.blockers.is_empty() {
            return Ok((preview, None));
        }

        if let Some((user_file, user_path, _, user_xml)) = &missing_com_user {
            staged.insert_into_path(
                *user_file,
                user_path,
                "SUB-CONTAINERS/ECUC-CONTAINER-VALUE",
                user_xml,
            )?;
        }

        // Validate candidate in memory: schema + definition rules + full integration_plan() precheck!
        let candidate = match self.validate_model_replacements(&staged.texts) {
            Ok(c) => c,
            Err(err) => {
                preview.blockers.push(blocker(
                    "MODEL_VALIDATION_FAILED",
                    &preview.primary_path,
                    crate::product_message!(
                        "backend.assembly.rx_chain.model_validation_failed",
                        "error" => err.to_string()
                    ),
                ));
                return Ok((preview, None));
            }
        };

        if diff {
            for (source, after) in self
                .files
                .iter()
                .zip(&candidate.files)
                .filter(|(a, b)| a.text != b.text)
            {
                preview.files.push(SavePreviewFile {
                    path: source.path.display().to_string(),
                    changed: true,
                    before: Some(source.text.clone()),
                    after: Some(after.text.clone()),
                });
            }
        }

        match candidate.integration_plan() {
            Ok(_) => {
                preview.can_apply = true;
                Ok((preview, Some(candidate)))
            }
            Err(diags) => {
                for d in &diags {
                    let obj = d
                        .object
                        .clone()
                        .unwrap_or_else(|| preview.primary_path.clone());
                    preview.blockers.push(blocker(
                        "INTEGRATION_PRECHECK_FAILED",
                        &obj,
                        crate::product_message!(
                            "backend.assembly.rx_chain.integration_precheck_failed",
                            "code" => &d.code,
                            "object" => &obj
                        ),
                    ));
                }
                preview.generation_diagnostics = diags;
                preview.can_apply = false;
                Ok((preview, None))
            }
        }
    }

    fn plan_reuse_instance(
        &self,
        env: &ChainPlanEnv<'_, '_>,
        spec: ReuseInstanceSpec<'_>,
        staged: &mut StagedFiles<'_>,
        preview: &mut RxSignalChainPreview,
    ) -> Result<()> {
        let ChainPlanEnv {
            docs,
            index,
            projection,
            ctx,
            signal,
            timeout_s,
        } = *env;
        let ReuseInstanceSpec {
            instance_path,
            port_strategy,
            runnable_strategy,
            task_binding_strategy,
        } = spec;
        preview.primary_path = instance_path.to_owned();
        let Some(inst) = projection
            .instances
            .iter()
            .find(|i| i.path == instance_path)
        else {
            preview.blockers.push(blocker(
                "INSTANCE_NOT_FOUND",
                instance_path,
                crate::product_message!("backend.assembly.rx_chain.instance_not_found", "path" => instance_path),
            ));
            return Ok(());
        };
        if inst.composition != ctx.root_composition_path {
            preview.blockers.push(blocker(
                "MULTI_ROOT_AMBIGUOUS",
                &inst.composition,
                crate::product_message!("backend.assembly.mapping.root_composition_required", "path" => &inst.composition),
            ));
            return Ok(());
        }
        let Some(ty) = projection
            .types
            .iter()
            .find(|t| t.path == inst.type_path && t.kind == APPLICATION)
        else {
            preview.blockers.push(blocker(
                "INSTANCE_NOT_FOUND",
                instance_path,
                crate::product_message!("backend.assembly.rx_chain.instance_not_found", "path" => instance_path),
            ));
            return Ok(());
        };

        let Some((swc_file, swc_node)) = index.get(&ty.path) else {
            preview.blockers.push(blocker(
                "INSTANCE_NOT_FOUND",
                &ty.path,
                crate::product_message!("backend.assembly.rx_chain.instance_not_found", "path" => &ty.path),
            ));
            return Ok(());
        };
        push_unique_item(
            &mut preview.reused,
            RxChainPlanItem {
                kind: RxChainItemKind::SwcType,
                path: ty.path.clone(),
                file: Some(file_display(self, swc_file)),
                detail: None,
            },
        );
        push_unique_item(
            &mut preview.reused,
            RxChainPlanItem {
                kind: RxChainItemKind::SwcInstance,
                path: inst.path.clone(),
                file: Some(inst.file.clone()),
                detail: None,
            },
        );

        // Record shared-type sibling impacts BEFORE checking blockers so callers always see them.
        let sibling_instances: Vec<String> = ty
            .instances
            .iter()
            .filter(|other| other.as_str() != instance_path)
            .cloned()
            .collect();
        for sibling in &sibling_instances {
            preview.impacts_other_instances.push(RxChainInstanceImpact {
                kind: RxChainImpactKind::SharedSwcTypeInstance,
                instance_path: sibling.clone(),
                object_path: ty.path.clone(),
                reason: crate::product_message!(
                    "backend.assembly.rx_chain.impact_shared_type",
                    "typePath" => &ty.path
                ),
            });
        }
        if ty.supports_multiple_instantiation == Some(true) || !sibling_instances.is_empty() {
            let others = if sibling_instances.is_empty() {
                ty.path.clone()
            } else {
                sibling_instances.join(", ")
            };
            preview.blockers.push(blocker(
                "MULTI_INSTANCE_DIRECT_SIGNAL_MAPPING_UNSUPPORTED",
                &ty.path,
                crate::product_message!(
                    "backend.assembly.rx_chain.multi_instance_blocked",
                    "typePath" => &ty.path,
                    "otherInstances" => others
                ),
            ));
            return Ok(());
        }

        if let Err(lock) = mapping::check_target_writable(self, swc_file, &ty.path) {
            preview.blockers.push(lock.into_blocker());
        }
        if let Some((inst_file, _)) = index.get(instance_path)
            && let Err(lock) = mapping::check_target_writable(self, inst_file, instance_path)
        {
            preview.blockers.push(lock.into_blocker());
        }

        let behaviors: Vec<_> = swc_node
            .descendants()
            .filter(|n| n.has_tag_name("SWC-INTERNAL-BEHAVIOR"))
            .collect();
        if behaviors.len() != 1 {
            preview.blockers.push(blocker(
                "INSTANCE_NOT_FOUND",
                &ty.path,
                crate::product_message!("backend.assembly.rx_chain.instance_not_found", "path" => &ty.path),
            ));
            return Ok(());
        }
        let behavior_node = behaviors[0];
        let behavior_path = path_of(behavior_node);

        // Inspect ECU & RTE instance mapping completeness.
        let mapping_state = match mapping::inspect_instance_mapping(index, ctx, instance_path) {
            Ok(state) => state,
            Err((path, reason)) => {
                preview
                    .blockers
                    .push(blocker("INSTANCE_MAPPING_AMBIGUOUS", path, reason));
                return Ok(());
            }
        };
        let instance_short = instance_path.rsplit('/').next().unwrap_or(instance_path);
        let create_ecu_mapping = if let Some((ecu_file, ecu_map_path)) =
            &mapping_state.ecu_mapping_path
        {
            push_unique_item(
                &mut preview.reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::EcuMapping,
                    path: ecu_map_path.clone(),
                    file: Some(file_display(self, *ecu_file)),
                    detail: None,
                },
            );
            None
        } else {
            let (target_file, target_owner, is_existing_mapping, mapping_path_created, xml) =
                if let Some((f, m_path)) = &ctx.unique_ecu_mapping {
                    (
                        *f,
                        m_path.clone(),
                        true,
                        m_path.clone(),
                        mapping::component_iref_xml(&ctx.root_proto_path, instance_path),
                    )
                } else {
                    let m_name = mapping::allocate_unique_child_name(
                        index,
                        &ctx.system_mapping_path,
                        &format!("{instance_short}ToEcu"),
                        "ToEcu",
                    );
                    let m_path = format!("{}/{m_name}", ctx.system_mapping_path);
                    (
                        ctx.system_mapping_file,
                        ctx.system_mapping_path.clone(),
                        false,
                        m_path,
                        mapping::swc_to_ecu_mapping_xml(
                            &m_name,
                            &ctx.root_proto_path,
                            instance_path,
                            &ctx.ecu_path,
                        ),
                    )
                };
            if let Err(lock) = mapping::check_target_writable(self, target_file, &target_owner) {
                preview.blockers.push(lock.into_blocker());
            }
            push_unique_item(
                &mut preview.created,
                RxChainPlanItem {
                    kind: RxChainItemKind::EcuMapping,
                    path: mapping_path_created,
                    file: Some(file_display(self, target_file)),
                    detail: None,
                },
            );
            Some((target_file, target_owner, is_existing_mapping, xml))
        };

        let (rte_inst_file, rte_inst_path, create_rte_inst_name) =
            if let Some((f, p)) = &mapping_state.rte_instance_path {
                push_unique_item(
                    &mut preview.reused,
                    RxChainPlanItem {
                        kind: RxChainItemKind::RteInstance,
                        path: p.clone(),
                        file: Some(file_display(self, *f)),
                        detail: None,
                    },
                );
                (*f, p.clone(), None)
            } else {
                if let Err(lock) =
                    mapping::check_target_writable(self, ctx.rte_module_file, &ctx.rte_module_path)
                {
                    preview.blockers.push(lock.into_blocker());
                }
                let rte_name = mapping::allocate_unique_child_name(
                    index,
                    &ctx.rte_module_path,
                    instance_short,
                    "_Rte",
                );
                let p = format!("{}/{rte_name}", ctx.rte_module_path);
                push_unique_item(
                    &mut preview.created,
                    RxChainPlanItem {
                        kind: RxChainItemKind::RteInstance,
                        path: p.clone(),
                        file: Some(file_display(self, ctx.rte_module_file)),
                        detail: None,
                    },
                );
                (ctx.rte_module_file, p, Some(rte_name))
            };

        // Plan Port (ReusePort or CreatePort).
        let (
            port_path,
            data_element_path,
            mapping_set_path,
            iface_setup_opt,
            create_port_xml,
            reuse_port_update,
        ) = match port_strategy {
            RxChainPortStrategy::ReusePort { port_path } => {
                let Some((port_file, port_node)) = index.get(port_path) else {
                    preview.blockers.push(blocker(
                            "PORT_NOT_FOUND",
                            port_path,
                            crate::product_message!("backend.assembly.rx_chain.port_not_found", "path" => port_path),
                        ));
                    return Ok(());
                };
                if !port_node.has_tag_name("R-PORT-PROTOTYPE") || parent(port_path) != ty.path {
                    preview.blockers.push(blocker(
                            "PORT_NOT_FOUND",
                            port_path,
                            crate::product_message!("backend.assembly.rx_chain.port_not_found", "path" => port_path),
                        ));
                    return Ok(());
                }
                // Reject queued receiver specs or non-NONE timeout actions.
                if port_node
                    .descendants()
                    .any(|n| n.has_tag_name("QUEUED-RECEIVER-COM-SPEC"))
                {
                    preview.blockers.push(blocker(
                            "PORT_QUEUED_UNSUPPORTED",
                            port_path,
                            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => port_path),
                        ));
                    return Ok(());
                }
                let nonqueued_specs: Vec<_> = port_node
                    .descendants()
                    .filter(|n| n.has_tag_name("NONQUEUED-RECEIVER-COM-SPEC"))
                    .collect();
                if nonqueued_specs.len() != 1 {
                    preview.blockers.push(blocker(
                            "PORT_QUEUED_UNSUPPORTED",
                            port_path,
                            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => port_path),
                        ));
                    return Ok(());
                }
                if let Some(htt) = child_text(nonqueued_specs[0], "HANDLE-TIMEOUT-TYPE")
                    && htt != "NONE"
                {
                    preview.blockers.push(blocker(
                            "RX_TIMEOUT_ACTION_UNSUPPORTED",
                            port_path,
                            crate::product_message!("backend.assembly.rx_chain.timeout_action_unsupported", "path" => port_path),
                        ));
                    return Ok(());
                }
                // Check port is not already connected or signal-mapped.
                let connected = projection.connectors.iter().any(|c| {
                    (c.from.context == instance_path && c.from.port == *port_path)
                        || (c.to.context == instance_path && c.to.port == *port_path)
                });
                let mapped = index
                    .by_tag("SENDER-RECEIVER-TO-SIGNAL-MAPPING")
                    .iter()
                    .chain(index.by_tag("SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"))
                    .any(|&(_, m)| {
                        m.descendants().any(|n| {
                            n.has_tag_name("CONTEXT-PORT-REF")
                                && n.text().map(str::trim) == Some(port_path.as_str())
                        })
                    });
                if connected || mapped {
                    preview.blockers.push(blocker(
                            "PORT_OCCUPIED",
                            port_path,
                            crate::product_message!("backend.assembly.rx_chain.port_occupied", "path" => port_path),
                        ));
                    return Ok(());
                }
                let Some(iface_path) = child_text(port_node, "REQUIRED-INTERFACE-TREF") else {
                    preview.blockers.push(blocker(
                            "PORT_QUEUED_UNSUPPORTED",
                            port_path,
                            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => port_path),
                        ));
                    return Ok(());
                };
                let resolved = match check_interface_compatibility(
                    index,
                    signal,
                    &iface_path,
                    Some(behavior_node),
                    port_path,
                ) {
                    Ok(r) => r,
                    Err(b) => {
                        preview.blockers.push(b);
                        return Ok(());
                    }
                };
                let Some((set_file, set_path)) = resolved.mapping_set_path else {
                    preview.blockers.push(blocker(
                            "PORT_DATA_TYPE_MISMATCH",
                            port_path,
                            crate::product_message!(
                                "backend.assembly.rx_chain.port_data_type_mismatch",
                                "path" => port_path,
                                "actual" => &resolved.app_type_path,
                                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
                            ),
                        ));
                    return Ok(());
                };
                if let Err(lock) = mapping::check_target_writable(self, port_file, port_path) {
                    preview.blockers.push(lock.into_blocker());
                }
                push_unique_item(
                    &mut preview.reused,
                    RxChainPlanItem {
                        kind: RxChainItemKind::Port,
                        path: port_path.clone(),
                        file: Some(file_display(self, port_file)),
                        detail: None,
                    },
                );
                push_unique_item(
                    &mut preview.reused,
                    RxChainPlanItem {
                        kind: RxChainItemKind::PortInterface,
                        path: resolved.interface_path.clone(),
                        file: Some(file_display(self, resolved.interface_file)),
                        detail: None,
                    },
                );
                push_unique_item(
                    &mut preview.reused,
                    RxChainPlanItem {
                        kind: RxChainItemKind::DataType,
                        path: resolved.app_type_path.clone(),
                        file: index
                            .get(&resolved.app_type_path)
                            .map(|(f, _)| file_display(self, f)),
                        detail: None,
                    },
                );
                push_unique_item(
                    &mut preview.reused,
                    RxChainPlanItem {
                        kind: RxChainItemKind::DataTypeMappingSet,
                        path: set_path.clone(),
                        file: Some(file_display(self, set_file)),
                        detail: None,
                    },
                );
                (
                    port_path.clone(),
                    resolved.data_element_path,
                    set_path,
                    None,
                    None,
                    Some(port_file),
                )
            }
            RxChainPortStrategy::CreatePort {
                port_name,
                interface_path,
            } => {
                let new_port_path = format!("{}/{port_name}", ty.path);
                if !valid_name(port_name) || index.get(&new_port_path).is_some() {
                    preview.blockers.push(blocker(
                            "INVALID_IDENTIFIER",
                            &new_port_path,
                            crate::product_message!("backend.assembly.rx_chain.invalid_identifier", "path" => &new_port_path),
                        ));
                    return Ok(());
                }
                let setup = match resolve_or_plan_interface(
                    self,
                    docs,
                    index,
                    signal,
                    Some(behavior_node),
                    interface_path.as_deref(),
                    preview,
                ) {
                    Ok(s) => s,
                    Err(b) => {
                        preview.blockers.push(b);
                        return Ok(());
                    }
                };
                let port_xml = render_r_port_xml(
                    port_name,
                    &setup.interface_path,
                    &setup.data_element_path,
                    timeout_s,
                    &signal.initial_value,
                );
                push_unique_item(
                    &mut preview.created,
                    RxChainPlanItem {
                        kind: RxChainItemKind::Port,
                        path: new_port_path.clone(),
                        file: Some(file_display(self, swc_file)),
                        detail: None,
                    },
                );
                let de = setup.data_element_path.clone();
                let ms = setup.mapping_set_path.clone();
                (new_port_path, de, ms, Some(setup), Some(port_xml), None)
            }
        };

        let need_mapping_set_ref = !behavior_node
            .descendants()
            .filter(|n| n.has_tag_name("DATA-TYPE-MAPPING-REF"))
            .any(|n| n.text().map(str::trim) == Some(mapping_set_path.as_str()));

        // Plan Runnable, VariableAccess, TimingEvent, and RteEventToTaskMapping.
        let mut create_runnable_xml: Option<String> = None;
        let mut create_timing_event_xml: Option<String> = None;
        let mut create_var_access_for_runnable: Option<(String, String)> = None;
        let mut planned_binding: Option<PlannedEventBinding> = None;

        match runnable_strategy {
            RxChainRunnableStrategy::ReuseRunnable { runnable_path } => {
                let Some((_, runnable_node)) = index.get(runnable_path) else {
                    preview.blockers.push(blocker(
                        "RUNNABLE_NOT_FOUND",
                        runnable_path,
                        crate::product_message!("backend.assembly.rx_chain.runnable_not_found", "path" => runnable_path),
                    ));
                    return Ok(());
                };
                if !runnable_node.has_tag_name("RUNNABLE-ENTITY")
                    || !runnable_node.ancestors().any(|a| a == behavior_node)
                {
                    preview.blockers.push(blocker(
                        "RUNNABLE_NOT_FOUND",
                        runnable_path,
                        crate::product_message!("backend.assembly.rx_chain.runnable_not_found", "path" => runnable_path),
                    ));
                    return Ok(());
                }
                let is_bsw = index
                    .by_tag("SWC-BSW-RUNNABLE-MAPPING")
                    .iter()
                    .any(|&(_, n)| {
                        child_text(n, "SWC-RUNNABLE-REF").as_deref() == Some(runnable_path.as_str())
                    });
                let timing_events: Vec<_> = behavior_node
                    .descendants()
                    .filter(|n| {
                        n.has_tag_name("TIMING-EVENT")
                            && child_text(*n, "START-ON-EVENT-REF").as_deref()
                                == Some(runnable_path.as_str())
                    })
                    .collect();
                let other_events = behavior_node.descendants().any(|n| {
                    matches!(
                        n.tag_name().name(),
                        "OPERATION-INVOKED-EVENT" | "DATA-RECEIVED-EVENT"
                    ) && child_text(n, "START-ON-EVENT-REF").as_deref()
                        == Some(runnable_path.as_str())
                });
                if is_bsw || timing_events.len() != 1 || other_events {
                    preview.blockers.push(blocker(
                        "RUNNABLE_NOT_PERIODIC",
                        runnable_path,
                        crate::product_message!("backend.assembly.rx_chain.runnable_not_periodic", "path" => runnable_path),
                    ));
                    return Ok(());
                }
                let ev_node = timing_events[0];
                let event_path = path_of(ev_node);
                let Some(period_ms) = child_text(ev_node, "PERIOD")
                    .as_deref()
                    .and_then(crate::integration::milliseconds)
                else {
                    preview.blockers.push(blocker(
                        "TIMING_PERIOD_INVALID",
                        &event_path,
                        crate::product_message!(
                            "backend.assembly.rx_chain.period_invalid",
                            "period" => child_text(ev_node, "PERIOD").unwrap_or_default()
                        ),
                    ));
                    return Ok(());
                };
                if let Err(lock) = mapping::check_target_writable(self, swc_file, runnable_path) {
                    preview.blockers.push(lock.into_blocker());
                }
                push_unique_item(
                    &mut preview.reused,
                    RxChainPlanItem {
                        kind: RxChainItemKind::Runnable,
                        path: runnable_path.clone(),
                        file: Some(file_display(self, swc_file)),
                        detail: None,
                    },
                );
                push_unique_item(
                    &mut preview.reused,
                    RxChainPlanItem {
                        kind: RxChainItemKind::TimingEvent,
                        path: event_path.clone(),
                        file: Some(file_display(self, swc_file)),
                        detail: None,
                    },
                );

                // Check existing VARIABLE-ACCESS for this port on this runnable.
                let existing_access = runnable_node
                    .descendants()
                    .filter(|n| n.has_tag_name("VARIABLE-ACCESS"))
                    .find(|va| {
                        va.ancestors()
                            .any(|a| a.has_tag_name("DATA-RECEIVE-POINT-BY-ARGUMENTS"))
                            && va.descendants().any(|r| {
                                r.has_tag_name("PORT-PROTOTYPE-REF")
                                    && r.text().map(str::trim) == Some(port_path.as_str())
                            })
                            && va.descendants().any(|r| {
                                r.has_tag_name("TARGET-DATA-PROTOTYPE-REF")
                                    && r.text().map(str::trim) == Some(data_element_path.as_str())
                            })
                    });
                if let Some(va) = existing_access {
                    push_unique_item(
                        &mut preview.reused,
                        RxChainPlanItem {
                            kind: RxChainItemKind::VariableAccess,
                            path: path_of(va),
                            file: Some(file_display(self, swc_file)),
                            detail: None,
                        },
                    );
                } else {
                    let port_short = port_path.rsplit('/').next().unwrap_or("Signal");
                    let access_name = mapping::allocate_unique_child_name(
                        index,
                        runnable_path,
                        &format!("R{port_short}"),
                        "_Access",
                    );
                    let access_path = format!("{runnable_path}/{access_name}");
                    push_unique_item(
                        &mut preview.created,
                        RxChainPlanItem {
                            kind: RxChainItemKind::VariableAccess,
                            path: access_path,
                            file: Some(file_display(self, swc_file)),
                            detail: None,
                        },
                    );
                    create_var_access_for_runnable = Some((
                        runnable_path.clone(),
                        render_variable_access_xml(&access_name, &port_path, &data_element_path),
                    ));
                }

                // Check existing RteEventToTaskMapping state on this instance.
                let ev_row = projection
                    .events
                    .iter()
                    .find(|e| e.instance == instance_path && e.event == event_path);
                if let Some(row) = ev_row
                    && row.state == BindingState::Bound
                {
                    let bound_task = row.task.as_deref().unwrap_or("");
                    if let Some(owner) = schedule::owner_task_path(index)
                        && bound_task != owner
                    {
                        preview.blockers.push(blocker(
                            "TASK_INCOMPATIBLE",
                            bound_task,
                            crate::product_message!("backend.assembly.rx_chain.task_incompatible", "path" => bound_task),
                        ));
                        return Ok(());
                    }
                    if let Some(req_tb) = task_binding_strategy {
                        let conflict = match req_tb {
                            RxChainTaskBindingStrategy::ReuseTask {
                                task_path,
                                os_event_path,
                                timing_source_path,
                                ..
                            } => {
                                task_path != bound_task
                                    || os_event_path
                                        .as_ref()
                                        .is_some_and(|bit| row.os_event.as_ref() != Some(bit))
                                    || timing_source_path
                                        .as_ref()
                                        .is_some_and(|src| row.timing_source.as_ref() != Some(src))
                            }
                            RxChainTaskBindingStrategy::CreateTask { .. } => true,
                        };
                        if conflict {
                            preview.blockers.push(blocker(
                                "EVENT_ALREADY_BOUND_DIFFERENT_TASK",
                                &event_path,
                                crate::product_message!(
                                    "backend.assembly.rx_chain.event_bound_conflict",
                                    "event" => &event_path,
                                    "task" => bound_task
                                ),
                            ));
                            return Ok(());
                        }
                    }
                    if let Some(task) = &row.task {
                        push_unique_item(
                            &mut preview.reused,
                            RxChainPlanItem {
                                kind: RxChainItemKind::OsTask,
                                path: task.clone(),
                                file: index.get(task).map(|(f, _)| file_display(self, f)),
                                detail: None,
                            },
                        );
                    }
                    if let Some(src) = &row.timing_source {
                        push_unique_item(
                            &mut preview.reused,
                            RxChainPlanItem {
                                kind: RxChainItemKind::TimingSource,
                                path: src.clone(),
                                file: index.get(src).map(|(f, _)| file_display(self, f)),
                                detail: None,
                            },
                        );
                    }
                    if let Some(m) = &row.mapping {
                        push_unique_item(
                            &mut preview.reused,
                            RxChainPlanItem {
                                kind: RxChainItemKind::EventToTaskMapping,
                                path: m.clone(),
                                file: index.get(m).map(|(f, _)| file_display(self, f)),
                                detail: None,
                            },
                        );
                    }
                } else {
                    // Event is unbound (or instance mapping was just completed) -> bind now!
                    let Some(tb) = task_binding_strategy else {
                        preview.blockers.push(blocker(
                            "TIMING_SOURCE_MISSING",
                            &event_path,
                            crate::product_message!(
                                "backend.assembly.rx_chain.timing_source_missing",
                                "task" => instance_path,
                                "periodMs" => period_ms.to_string()
                            ),
                        ));
                        return Ok(());
                    };
                    let binding = match plan_timing_binding(index, projection, ctx, tb, period_ms) {
                        Ok(b) => b,
                        Err(b) => {
                            preview.blockers.push(b);
                            return Ok(());
                        }
                    };
                    let existing_mapping = ev_row
                        .and_then(|r| r.mapping.as_ref())
                        .and_then(|m| index.get(m).map(|(f, _)| (f, m.clone())));
                    if let Some((m_file, m_path)) = &existing_mapping
                        && let Err(lock) = mapping::check_target_writable(self, *m_file, m_path)
                    {
                        preview.blockers.push(lock.into_blocker());
                    } else if existing_mapping.is_none()
                        && create_rte_inst_name.is_none()
                        && let Err(lock) =
                            mapping::check_target_writable(self, rte_inst_file, &rte_inst_path)
                    {
                        preview.blockers.push(lock.into_blocker());
                    }
                    record_binding_plan_items(
                        self,
                        index,
                        BindingPlanTarget {
                            rte_inst_path: &rte_inst_path,
                            rte_inst_file,
                            event_path: &event_path,
                            existing_mapping: existing_mapping.as_ref().map(|(_, p)| p.as_str()),
                        },
                        &binding,
                        preview,
                    );
                    planned_binding = Some(PlannedEventBinding {
                        event_path,
                        existing_mapping,
                        binding,
                    });
                }
            }
            RxChainRunnableStrategy::CreateRunnable {
                runnable_name,
                symbol,
                period_seconds,
            } => {
                let runnable_path = format!("{behavior_path}/{runnable_name}");
                if !valid_name(runnable_name)
                    || index.get(&runnable_path).is_some()
                    || !c_identifier(symbol)
                {
                    preview.blockers.push(blocker(
                        "INVALID_IDENTIFIER",
                        &runnable_path,
                        crate::product_message!("backend.assembly.rx_chain.invalid_identifier", "path" => &runnable_path),
                    ));
                    return Ok(());
                }
                let Some(period_ms) = crate::integration::milliseconds(period_seconds.trim())
                else {
                    preview.blockers.push(blocker(
                        "TIMING_PERIOD_INVALID",
                        &runnable_path,
                        crate::product_message!(
                            "backend.assembly.rx_chain.period_invalid",
                            "period" => period_seconds
                        ),
                    ));
                    return Ok(());
                };
                let Some(tb) = task_binding_strategy else {
                    preview.blockers.push(blocker(
                        "TIMING_SOURCE_MISSING",
                        &runnable_path,
                        crate::product_message!(
                            "backend.assembly.rx_chain.timing_source_missing",
                            "task" => instance_path,
                            "periodMs" => period_ms.to_string()
                        ),
                    ));
                    return Ok(());
                };
                let binding = match plan_timing_binding(index, projection, ctx, tb, period_ms) {
                    Ok(b) => b,
                    Err(b) => {
                        preview.blockers.push(b);
                        return Ok(());
                    }
                };
                if create_rte_inst_name.is_none()
                    && let Err(lock) =
                        mapping::check_target_writable(self, rte_inst_file, &rte_inst_path)
                {
                    preview.blockers.push(lock.into_blocker());
                }
                let event_name = mapping::allocate_unique_child_name(
                    index,
                    &behavior_path,
                    &format!("Periodic{period_ms}ms_{runnable_name}"),
                    "_Event",
                );
                let event_path = format!("{behavior_path}/{event_name}");
                let port_short = port_path.rsplit('/').next().unwrap_or("Signal");
                let access_name = format!("R{port_short}");
                let access_xml =
                    render_variable_access_xml(&access_name, &port_path, &data_element_path);
                create_runnable_xml = Some(format!(
                    r#"<RUNNABLE-ENTITY><SHORT-NAME>{runnable_name}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><DATA-RECEIVE-POINT-BY-ARGUMENTS>{access_xml}</DATA-RECEIVE-POINT-BY-ARGUMENTS><SYMBOL>{symbol}</SYMBOL></RUNNABLE-ENTITY>"#
                ));
                create_timing_event_xml = Some(format!(
                    r#"<TIMING-EVENT><SHORT-NAME>{event_name}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">{runnable_path}</START-ON-EVENT-REF><PERIOD>{}</PERIOD></TIMING-EVENT>"#,
                    period_seconds.trim()
                ));
                push_unique_item(
                    &mut preview.created,
                    RxChainPlanItem {
                        kind: RxChainItemKind::Runnable,
                        path: runnable_path.clone(),
                        file: Some(file_display(self, swc_file)),
                        detail: None,
                    },
                );
                push_unique_item(
                    &mut preview.created,
                    RxChainPlanItem {
                        kind: RxChainItemKind::VariableAccess,
                        path: format!("{runnable_path}/{access_name}"),
                        file: Some(file_display(self, swc_file)),
                        detail: None,
                    },
                );
                push_unique_item(
                    &mut preview.created,
                    RxChainPlanItem {
                        kind: RxChainItemKind::TimingEvent,
                        path: event_path.clone(),
                        file: Some(file_display(self, swc_file)),
                        detail: None,
                    },
                );
                record_binding_plan_items(
                    self,
                    index,
                    BindingPlanTarget {
                        rte_inst_path: &rte_inst_path,
                        rte_inst_file,
                        event_path: &event_path,
                        existing_mapping: None,
                    },
                    &binding,
                    preview,
                );
                planned_binding = Some(PlannedEventBinding {
                    event_path,
                    existing_mapping: None,
                    binding,
                });
            }
        }

        // Check OsTask and shifted-mapping target writability.
        if let Some(ref planned) = planned_binding {
            let binding = &planned.binding;
            if binding.create_task.is_some()
                && let Some((os_file, os_module)) = &ctx.os_module_path
                && let Err(lock) = mapping::check_target_writable(self, *os_file, os_module)
            {
                preview.blockers.push(lock.into_blocker());
            }
            for shift in &binding.position_shifts {
                if let Err(lock) =
                    mapping::check_target_writable(self, shift.file, &shift.mapping_path)
                {
                    preview.blockers.push(lock.into_blocker());
                }
            }
        }
        let need_partition_ref = !mapping_state.partition_mapped;
        if need_partition_ref
            && let Some((part_file, part_path)) = &ctx.ecuc_partition
            && let Err(lock) = mapping::check_target_writable(self, *part_file, part_path)
        {
            preview.blockers.push(lock.into_blocker());
        }

        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::SignalMapping,
                path: format!("{} -> {}", port_path, signal.summary.system_signal_path),
                file: Some(file_display(self, ctx.system_mapping_file)),
                detail: None,
            },
        );

        if !preview.blockers.is_empty() {
            return Ok(());
        }

        // Apply staged XML edits in deterministic order.
        if let Some(setup) = &iface_setup_opt {
            apply_interface_setup(staged, setup)?;
        }
        if let Some(port_xml) = &create_port_xml {
            staged.insert_into_path(swc_file, &ty.path, "PORTS/R-PORT-PROTOTYPE", port_xml)?;
        }
        if let Some(port_file) = reuse_port_update {
            staged.update_nonqueued_receiver_com_spec(
                port_file,
                &port_path,
                timeout_s,
                &signal.initial_value,
            )?;
        }
        if need_mapping_set_ref {
            let ref_xml = format!(
                r#"<DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">{mapping_set_path}</DATA-TYPE-MAPPING-REF>"#
            );
            staged.insert_into_path(
                swc_file,
                &behavior_path,
                "DATA-TYPE-MAPPING-REFS/DATA-TYPE-MAPPING-REF",
                &ref_xml,
            )?;
        }
        if let Some(ev_xml) = &create_timing_event_xml {
            staged.insert_into_path(swc_file, &behavior_path, "EVENTS/TIMING-EVENT", ev_xml)?;
        }
        if let Some(run_xml) = &create_runnable_xml {
            staged.insert_into_path(
                swc_file,
                &behavior_path,
                "RUNNABLES/RUNNABLE-ENTITY",
                run_xml,
            )?;
        }
        if let Some((run_path, access_xml)) = &create_var_access_for_runnable {
            staged.insert_into_path(
                swc_file,
                run_path,
                "DATA-RECEIVE-POINT-BY-ARGUMENTS/VARIABLE-ACCESS",
                access_xml,
            )?;
        }
        if let Some((target_file, target_owner, is_existing, xml)) = &create_ecu_mapping {
            let element = if *is_existing {
                "COMPONENT-IREFS/COMPONENT-IREF"
            } else {
                "SW-MAPPINGS/SWC-TO-ECU-MAPPING"
            };
            staged.insert_into_path(*target_file, target_owner, element, xml)?;
        }
        let sig_map_xml = render_signal_mapping_xml(
            instance_path,
            &ctx.root_proto_path,
            &port_path,
            &data_element_path,
            &signal.summary.system_signal_path,
        );
        staged.insert_into_path(
            ctx.system_mapping_file,
            &ctx.system_mapping_path,
            "DATA-MAPPINGS/SENDER-RECEIVER-TO-SIGNAL-MAPPING",
            &sig_map_xml,
        )?;
        if let Some(ref planned) = planned_binding {
            let binding = &planned.binding;
            for shift in &binding.position_shifts {
                staged.set_mapping_position(
                    shift.file,
                    &shift.mapping_path,
                    shift.is_bsw,
                    shift.new_position,
                )?;
            }
            if let Some((task_name, priority)) = &binding.create_task
                && let Some((os_file, os_module)) = &ctx.os_module_path
            {
                staged.insert_into_path(
                    *os_file,
                    os_module,
                    "CONTAINERS/ECUC-CONTAINER-VALUE",
                    &os_task_xml(index, task_name, *priority),
                )?;
            }
        }
        if need_partition_ref && let Some((part_file, part_path)) = &ctx.ecuc_partition {
            staged.insert_into_path(
                *part_file,
                part_path,
                "REFERENCE-VALUES/ECUC-INSTANCE-REFERENCE-VALUE",
                &mapping::ecuc_partition_instance_ref_xml(&ctx.root_proto_path, instance_path),
            )?;
        }
        if let Some(rte_name) = &create_rte_inst_name {
            let sub_xml = planned_binding.as_ref().map(|planned| {
                let map_short = planned
                    .event_path
                    .rsplit('/')
                    .next()
                    .unwrap_or("TimingEvent");
                rte_event_to_task_mapping_xml(map_short, &planned.event_path, &planned.binding)
            });
            staged.insert_into_path(
                ctx.rte_module_file,
                &ctx.rte_module_path,
                "CONTAINERS/ECUC-CONTAINER-VALUE",
                &mapping::rte_swc_instance_xml(rte_name, instance_path, sub_xml.as_deref()),
            )?;
        } else if let Some(planned) = &planned_binding {
            let ev_path = &planned.event_path;
            let existing_mapping = &planned.existing_mapping;
            let binding = &planned.binding;
            if let Some((m_file, m_path)) = existing_mapping {
                staged.update_rte_event_mapping(*m_file, m_path, binding)?;
            } else {
                let map_short = mapping::allocate_unique_child_name(
                    index,
                    &rte_inst_path,
                    ev_path.rsplit('/').next().unwrap_or("TimingEvent"),
                    "_Map",
                );
                let map_xml = rte_event_to_task_mapping_xml(&map_short, ev_path, binding);
                staged.insert_into_path(
                    rte_inst_file,
                    &rte_inst_path,
                    "SUB-CONTAINERS/ECUC-CONTAINER-VALUE",
                    &map_xml,
                )?;
            }
        }

        Ok(())
    }

    fn plan_create_swc(
        &self,
        env: &ChainPlanEnv<'_, '_>,
        spec: CreateSwcSpec<'_>,
        staged: &mut StagedFiles<'_>,
        preview: &mut RxSignalChainPreview,
    ) -> Result<()> {
        let ChainPlanEnv {
            docs,
            index,
            projection,
            ctx,
            signal,
            timeout_s,
        } = *env;
        let CreateSwcSpec {
            package_path,
            target_file,
            type_name,
            composition,
            instance_name,
            port_name,
            runnable_name,
            symbol,
            period_seconds,
            task_binding_strategy,
        } = spec;
        if composition != ctx.root_composition_path {
            preview.blockers.push(blocker(
                "MULTI_ROOT_AMBIGUOUS",
                composition,
                crate::product_message!("backend.assembly.mapping.root_composition_required", "path" => composition),
            ));
            return Ok(());
        }
        let Some((comp_file, _)) = index.get(composition) else {
            preview.blockers.push(blocker(
                "MULTI_ROOT_AMBIGUOUS",
                composition,
                crate::product_message!("backend.assembly.mapping.root_composition_required", "path" => composition),
            ));
            return Ok(());
        };
        if let Err(lock) = mapping::check_target_writable(self, comp_file, composition) {
            preview.blockers.push(lock.into_blocker());
        }

        let pkg = package_path.unwrap_or_else(|| {
            if !find_package_files(docs, "/Application").is_empty() {
                "/Application"
            } else {
                parent(composition)
            }
        });
        let swc_file = match select_target_package_file(self, docs, pkg, target_file, true) {
            Ok(f) => f,
            Err(b) => {
                preview.blockers.push(b);
                return Ok(());
            }
        };

        let swc_path = format!("{pkg}/{type_name}");
        let instance_path = format!("{composition}/{instance_name}");
        preview.primary_path = instance_path.clone();

        for (label, ok, path) in [
            (
                "type_name",
                valid_name(type_name) && index.get(&swc_path).is_none(),
                swc_path.clone(),
            ),
            (
                "instance_name",
                valid_name(instance_name) && index.get(&instance_path).is_none(),
                instance_path.clone(),
            ),
            (
                "port_name",
                valid_name(port_name),
                format!("{swc_path}/{port_name}"),
            ),
            (
                "runnable_name",
                valid_name(runnable_name),
                format!("{swc_path}/Behavior/{runnable_name}"),
            ),
            ("symbol", c_identifier(symbol), symbol.to_owned()),
        ] {
            if !ok {
                let _ = label;
                preview.blockers.push(blocker(
                    "INVALID_IDENTIFIER",
                    &path,
                    crate::product_message!("backend.assembly.rx_chain.invalid_identifier", "path" => &path),
                ));
                return Ok(());
            }
        }

        let Some(period_ms) = crate::integration::milliseconds(period_seconds.trim()) else {
            preview.blockers.push(blocker(
                "TIMING_PERIOD_INVALID",
                &swc_path,
                crate::product_message!(
                    "backend.assembly.rx_chain.period_invalid",
                    "period" => period_seconds
                ),
            ));
            return Ok(());
        };

        let binding =
            match plan_timing_binding(index, projection, ctx, task_binding_strategy, period_ms) {
                Ok(b) => b,
                Err(b) => {
                    preview.blockers.push(b);
                    return Ok(());
                }
            };

        let setup = match resolve_or_plan_interface(self, docs, index, signal, None, None, preview)
        {
            Ok(s) => s,
            Err(b) => {
                preview.blockers.push(b);
                return Ok(());
            }
        };

        // Check ECU mapping & Rte module & Os module writability.
        let (ecu_file, ecu_owner, ecu_is_existing, ecu_path_created, ecu_xml) =
            if let Some((f, m_path)) = &ctx.unique_ecu_mapping {
                (
                    *f,
                    m_path.clone(),
                    true,
                    m_path.clone(),
                    mapping::component_iref_xml(&ctx.root_proto_path, &instance_path),
                )
            } else {
                let m_name = mapping::allocate_unique_child_name(
                    index,
                    &ctx.system_mapping_path,
                    &format!("{instance_name}ToEcu"),
                    "ToEcu",
                );
                let m_path = format!("{}/{m_name}", ctx.system_mapping_path);
                (
                    ctx.system_mapping_file,
                    ctx.system_mapping_path.clone(),
                    false,
                    m_path,
                    mapping::swc_to_ecu_mapping_xml(
                        &m_name,
                        &ctx.root_proto_path,
                        &instance_path,
                        &ctx.ecu_path,
                    ),
                )
            };
        if let Err(lock) = mapping::check_target_writable(self, ecu_file, &ecu_owner) {
            preview.blockers.push(lock.into_blocker());
        }
        if let Err(lock) =
            mapping::check_target_writable(self, ctx.rte_module_file, &ctx.rte_module_path)
        {
            preview.blockers.push(lock.into_blocker());
        }
        if binding.create_task.is_some()
            && let Some((os_file, os_module)) = &ctx.os_module_path
            && let Err(lock) = mapping::check_target_writable(self, *os_file, os_module)
        {
            preview.blockers.push(lock.into_blocker());
        }
        for shift in &binding.position_shifts {
            if let Err(lock) = mapping::check_target_writable(self, shift.file, &shift.mapping_path)
            {
                preview.blockers.push(lock.into_blocker());
            }
        }
        if let Some((part_file, part_path)) = &ctx.ecuc_partition
            && let Err(lock) = mapping::check_target_writable(self, *part_file, part_path)
        {
            preview.blockers.push(lock.into_blocker());
        }

        let port_path = format!("{swc_path}/{port_name}");
        let behavior_path = format!("{swc_path}/Behavior");
        let runnable_path = format!("{behavior_path}/{runnable_name}");
        let event_name = format!("Periodic{period_ms}ms");
        let event_path = format!("{behavior_path}/{event_name}");
        let access_name = format!("R{port_name}");
        let access_path = format!("{runnable_path}/{access_name}");
        let rte_inst_name =
            mapping::allocate_unique_child_name(index, &ctx.rte_module_path, instance_name, "_Rte");
        let rte_inst_path = format!("{}/{rte_inst_name}", ctx.rte_module_path);

        let swc_file_disp = file_display(self, swc_file);
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::SwcType,
                path: swc_path.clone(),
                file: Some(swc_file_disp.clone()),
                detail: None,
            },
        );
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::SwcInstance,
                path: instance_path.clone(),
                file: Some(file_display(self, comp_file)),
                detail: None,
            },
        );
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::Port,
                path: port_path.clone(),
                file: Some(swc_file_disp.clone()),
                detail: None,
            },
        );
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::Runnable,
                path: runnable_path.clone(),
                file: Some(swc_file_disp.clone()),
                detail: None,
            },
        );
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::VariableAccess,
                path: access_path,
                file: Some(swc_file_disp.clone()),
                detail: None,
            },
        );
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::TimingEvent,
                path: event_path.clone(),
                file: Some(swc_file_disp),
                detail: None,
            },
        );
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::EcuMapping,
                path: ecu_path_created,
                file: Some(file_display(self, ecu_file)),
                detail: None,
            },
        );
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::RteInstance,
                path: rte_inst_path.clone(),
                file: Some(file_display(self, ctx.rte_module_file)),
                detail: None,
            },
        );
        record_binding_plan_items(
            self,
            index,
            BindingPlanTarget {
                rte_inst_path: &rte_inst_path,
                rte_inst_file: ctx.rte_module_file,
                event_path: &event_path,
                existing_mapping: None,
            },
            &binding,
            preview,
        );
        push_unique_item(
            &mut preview.created,
            RxChainPlanItem {
                kind: RxChainItemKind::SignalMapping,
                path: format!("{} -> {}", port_path, signal.summary.system_signal_path),
                file: Some(file_display(self, ctx.system_mapping_file)),
                detail: None,
            },
        );

        if !preview.blockers.is_empty() {
            return Ok(());
        }

        // Apply staged XML edits.
        apply_interface_setup(staged, &setup)?;

        let r_port_xml = render_r_port_xml(
            port_name,
            &setup.interface_path,
            &setup.data_element_path,
            timeout_s,
            &signal.initial_value,
        );
        let access_xml =
            render_variable_access_xml(&access_name, &port_path, &setup.data_element_path);
        let swc_xml = format!(
            r#"<APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>{type_name}</SHORT-NAME><PORTS>{r_port_xml}</PORTS><INTERNAL-BEHAVIORS><SWC-INTERNAL-BEHAVIOR><SHORT-NAME>Behavior</SHORT-NAME><DATA-TYPE-MAPPING-REFS><DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">{}</DATA-TYPE-MAPPING-REF></DATA-TYPE-MAPPING-REFS><EVENTS><TIMING-EVENT><SHORT-NAME>{event_name}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">{runnable_path}</START-ON-EVENT-REF><PERIOD>{}</PERIOD></TIMING-EVENT></EVENTS><RUNNABLES><RUNNABLE-ENTITY><SHORT-NAME>{runnable_name}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><DATA-RECEIVE-POINT-BY-ARGUMENTS>{access_xml}</DATA-RECEIVE-POINT-BY-ARGUMENTS><SYMBOL>{symbol}</SYMBOL></RUNNABLE-ENTITY></RUNNABLES><SUPPORTS-MULTIPLE-INSTANTIATION>false</SUPPORTS-MULTIPLE-INSTANTIATION></SWC-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS></APPLICATION-SW-COMPONENT-TYPE>"#,
            setup.mapping_set_path,
            period_seconds.trim(),
        );
        staged.insert_into_path(
            swc_file,
            pkg,
            "ELEMENTS/APPLICATION-SW-COMPONENT-TYPE",
            &swc_xml,
        )?;

        let proto_xml = format!(
            r#"<SW-COMPONENT-PROTOTYPE><SHORT-NAME>{instance_name}</SHORT-NAME><TYPE-TREF DEST="{APPLICATION}">{swc_path}</TYPE-TREF></SW-COMPONENT-PROTOTYPE>"#
        );
        staged.insert_into_path(
            comp_file,
            composition,
            "COMPONENTS/SW-COMPONENT-PROTOTYPE",
            &proto_xml,
        )?;

        let ecu_element = if ecu_is_existing {
            "COMPONENT-IREFS/COMPONENT-IREF"
        } else {
            "SW-MAPPINGS/SWC-TO-ECU-MAPPING"
        };
        staged.insert_into_path(ecu_file, &ecu_owner, ecu_element, &ecu_xml)?;

        let sig_map_xml = render_signal_mapping_xml(
            &instance_path,
            &ctx.root_proto_path,
            &port_path,
            &setup.data_element_path,
            &signal.summary.system_signal_path,
        );
        staged.insert_into_path(
            ctx.system_mapping_file,
            &ctx.system_mapping_path,
            "DATA-MAPPINGS/SENDER-RECEIVER-TO-SIGNAL-MAPPING",
            &sig_map_xml,
        )?;

        for shift in &binding.position_shifts {
            staged.set_mapping_position(
                shift.file,
                &shift.mapping_path,
                shift.is_bsw,
                shift.new_position,
            )?;
        }
        if let Some((part_file, part_path)) = &ctx.ecuc_partition {
            staged.insert_into_path(
                *part_file,
                part_path,
                "REFERENCE-VALUES/ECUC-INSTANCE-REFERENCE-VALUE",
                &mapping::ecuc_partition_instance_ref_xml(&ctx.root_proto_path, &instance_path),
            )?;
        }
        if let Some((task_name, priority)) = &binding.create_task
            && let Some((os_file, os_module)) = &ctx.os_module_path
        {
            staged.insert_into_path(
                *os_file,
                os_module,
                "CONTAINERS/ECUC-CONTAINER-VALUE",
                &os_task_xml(index, task_name, *priority),
            )?;
        }

        let map_xml = rte_event_to_task_mapping_xml(&event_name, &event_path, &binding);
        staged.insert_into_path(
            ctx.rte_module_file,
            &ctx.rte_module_path,
            "CONTAINERS/ECUC-CONTAINER-VALUE",
            &mapping::rte_swc_instance_xml(&rte_inst_name, &instance_path, Some(&map_xml)),
        )?;

        Ok(())
    }
}

fn record_binding_plan_items(
    ws: &Workspace,
    index: &XmlIndex<'_>,
    target: BindingPlanTarget<'_>,
    binding: &PlannedTaskBinding,
    preview: &mut RxSignalChainPreview,
) {
    let BindingPlanTarget {
        rte_inst_path,
        rte_inst_file,
        event_path,
        existing_mapping,
    } = target;
    let reused = &mut preview.reused;
    let created = &mut preview.created;
    if binding.create_task.is_some() {
        push_unique_item(
            created,
            RxChainPlanItem {
                kind: RxChainItemKind::OsTask,
                path: binding.task_path.clone(),
                file: binding.task_file.map(|f| file_display(ws, f)),
                detail: None,
            },
        );
    } else {
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::OsTask,
                path: binding.task_path.clone(),
                file: binding.task_file.map(|f| file_display(ws, f)),
                detail: None,
            },
        );
    }
    if let Some(os_ev) = &binding.os_event_path {
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::OsEvent,
                path: os_ev.clone(),
                file: index.get(os_ev).map(|(f, _)| file_display(ws, f)),
                detail: None,
            },
        );
    }
    push_unique_item(
        reused,
        RxChainPlanItem {
            kind: RxChainItemKind::TimingSource,
            path: binding.timing_source_path.clone(),
            file: index
                .get(&binding.timing_source_path)
                .map(|(f, _)| file_display(ws, f)),
            detail: None,
        },
    );
    if let Some(existing) = existing_mapping {
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::EventToTaskMapping,
                path: existing.to_owned(),
                file: index.get(existing).map(|(f, _)| file_display(ws, f)),
                detail: None,
            },
        );
    } else {
        let ev_short = event_path.rsplit('/').next().unwrap_or("TimingEvent");
        push_unique_item(
            created,
            RxChainPlanItem {
                kind: RxChainItemKind::EventToTaskMapping,
                path: format!("{rte_inst_path}/{ev_short}"),
                file: Some(file_display(ws, rte_inst_file)),
                detail: None,
            },
        );
    }
}
