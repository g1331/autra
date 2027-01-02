mod create;
mod interface_compat;
mod reuse;
mod reuse_runnable;
mod schedule;
mod signal;
mod staged;
mod types_iface;

use super::*;
use create::{CreateSwcSpec, plan_create_swc};
use reuse::{ReuseInstanceSpec, plan_reuse_instance};
use schedule::PlannedTaskBinding;
use signal::{ResolvedRxSignal, format_seconds, resolve_rx_signal};
use staged::StagedFiles;

struct ChainPlanEnv<'a, 'doc> {
    pub docs: &'a [Document<'doc>],
    pub index: &'a XmlIndex<'doc>,
    pub projection: &'a AssemblyProjection,
    pub ctx: &'a mapping::SingleEcuMappingContext,
    pub signal: &'a ResolvedRxSignal,
    pub timeout_s: &'a str,
}

struct BindingPlanTarget<'a> {
    pub rte_inst_path: &'a str,
    pub rte_inst_file: usize,
    pub event_path: &'a str,
    pub existing_mapping: Option<&'a str>,
}

struct PlannedEventBinding {
    pub event_path: String,
    pub existing_mapping: Option<(usize, String)>,
    pub binding: PlannedTaskBinding,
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
                plan_reuse_instance(
                    self,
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
                plan_create_swc(
                    self,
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

        // Validate candidate in memory: schema + definition rules + full integration_plan() precheck.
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
}
