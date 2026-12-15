//! Single-source-of-truth extraction of AUTOSAR Classic diagnostic configuration
//! (Dcm, CanTp, CanIf, Dem, COMPU-METHOD, UNIT, DATA-CONSTR) into an intermediate ODX-D model.

use crate::Workspace;
use crate::message::LocalizedText;
use roxmltree::{Document, Node};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Default)]
pub(super) struct OdxModel {
    pub ecu_name: String,
    pub transport: OdxTransport,
    pub sessions: Vec<OdxSession>,
    pub security_levels: Vec<OdxSecurityLevel>,
    pub security_reset_on_timeout: bool,
    pub dids: Vec<OdxDid>,
    pub routines: Vec<OdxRoutine>,
    pub services: BTreeMap<u8, OdxServiceEntry>,
    pub ecu_resets: Vec<OdxEcuReset>,
    pub com_control_subnets: Vec<u8>,
    pub dem: Option<OdxDem>,
}

#[derive(Clone, Debug, Default)]
pub(super) struct OdxTransport {
    pub phys_req_can_id: Option<u32>,
    pub phys_req_extended: bool,
    pub phys_req_fd: bool,
    pub phys_resp_can_id: Option<u32>,
    pub phys_resp_extended: bool,
    pub phys_resp_fd: bool,
    pub func_req_can_ids: Vec<(u32, bool)>,
    pub p2_ms: Option<u32>,
    pub p2_star_ms: Option<u32>,
    pub s3_ms: Option<u32>,
    pub n_ar_ms: Option<u32>,
    pub n_br_ms: Option<u32>,
    pub n_cr_ms: Option<u32>,
    pub n_as_ms: Option<u32>,
    pub n_bs_ms: Option<u32>,
    pub n_cs_ms: Option<u32>,
    pub buffer_bytes: Option<u32>,
    pub padding_byte: Option<u8>,
    pub rx_block_size: Option<u8>,
    pub max_did_to_read: Option<u16>,
}

#[derive(Clone, Debug)]
pub(super) struct OdxSession {
    pub short_name: String,
    pub level: u8,
    pub p2_ms: u32,
    pub p2_star_ms: u32,
    pub for_boot: Option<String>,
}

#[derive(Clone, Debug)]
pub(super) struct OdxSecurityLevel {
    pub short_name: String,
    pub level: u8,
    pub seed_size: u16,
    pub key_size: u16,
    pub max_attempts: u8,
    pub delay_ms: u32,
    pub boot_delay_ms: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct OdxUnit {
    pub short_name: String,
    pub display_name: String,
    pub factor_si_to_unit: Option<String>,
    pub offset_si_to_unit: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct OdxCompuScale {
    pub short_label: Option<String>,
    pub lower_limit: Option<String>,
    pub upper_limit: Option<String>,
    pub numerator: Vec<String>,
    pub denominator: Vec<String>,
    pub const_text: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct OdxCompuMethod {
    pub short_name: String,
    /// ODX 2.2.0 category: `IDENTICAL`, `LINEAR`, `SCALE-LINEAR`, `TEXTTABLE`.
    pub category: String,
    pub scales: Vec<OdxCompuScale>,
}

impl OdxCompuMethod {
    pub(super) fn identical() -> Self {
        Self {
            short_name: String::new(),
            category: "IDENTICAL".to_owned(),
            scales: Vec::new(),
        }
    }
}

#[derive(Clone, Debug)]
pub(super) struct OdxDidSignal {
    pub short_name: String,
    pub byte_offset: u16,
    pub byte_length: u16,
    pub bit_length: u16,
    pub data_type: String,
    pub endianness: String,
    pub compu: OdxCompuMethod,
    pub unit: Option<OdxUnit>,
    pub phys_min: Option<String>,
    pub phys_max: Option<String>,
}

#[derive(Clone, Debug)]
pub(super) struct OdxDid {
    pub id: u16,
    pub short_name: String,
    pub built_in: bool,
    pub readable: bool,
    pub writable: bool,
    pub read_sessions: Vec<u8>,
    pub read_security: Vec<u8>,
    pub write_sessions: Vec<u8>,
    pub write_security: Vec<u8>,
    pub signals: Vec<OdxDidSignal>,
}

#[derive(Clone, Debug)]
pub(super) struct OdxRoutineSignal {
    pub short_name: String,
    pub byte_length: u16,
    pub byte_offset: u16,
    pub data_type: String,
    pub endianness: String,
}

#[derive(Clone, Debug)]
pub(super) struct OdxRoutineAction {
    pub subfunction: u8,
    pub kind_name: &'static str,
    pub request_signals: Vec<OdxRoutineSignal>,
    pub response_signals: Vec<OdxRoutineSignal>,
    pub sessions: Vec<u8>,
    pub security: Vec<u8>,
}

#[derive(Clone, Debug)]
pub(super) struct OdxRoutine {
    pub id: u16,
    pub short_name: String,
    pub actions: Vec<OdxRoutineAction>,
}

#[derive(Clone, Debug, Default)]
pub(super) struct OdxSubServiceEntry {
    pub sessions: Vec<u8>,
    pub security: Vec<u8>,
}

#[derive(Clone, Debug, Default)]
pub(super) struct OdxServiceEntry {
    pub sessions: Vec<u8>,
    pub security: Vec<u8>,
    pub subfunctions: BTreeMap<u8, OdxSubServiceEntry>,
}

#[derive(Clone, Debug)]
pub(super) struct OdxEcuReset {
    pub id: u8,
    pub short_name: String,
    pub response_policy: Option<String>,
}

#[derive(Clone, Debug)]
pub(super) struct OdxFreezeFrameDid {
    pub did: u16,
    pub short_name: String,
    pub byte_length: u16,
}

#[derive(Clone, Debug)]
pub(super) struct OdxDtc {
    pub event_id: u16,
    pub event_name: String,
    pub dtc_code: u32,
    pub priority: Option<u8>,
    pub confirmation_threshold: u8,
    pub storage_strategy: String,
    pub operation_cycle_id: Option<u8>,
    pub operation_cycle_name: Option<String>,
    pub aging_threshold: Option<u8>,
    pub aging_cycle_name: Option<String>,
    pub freeze_frame_records: Vec<u8>,
    pub freeze_frame_dids: Vec<OdxFreezeFrameDid>,
}

#[derive(Clone, Debug)]
pub(super) struct OdxDem {
    pub status_availability_mask: u8,
    pub max_primary_entries: Option<u32>,
    pub aging_requires_tested_cycle: bool,
    pub aging_requires_not_failed_cycle: bool,
    pub dtcs: Vec<OdxDtc>,
}

#[derive(Clone, Debug, Default)]
struct ContainerInfo {
    path: String,
    short_name: String,
    def_tail: String,
    params: BTreeMap<String, Vec<String>>,
    refs: BTreeMap<String, Vec<String>>,
    sdgs: BTreeMap<String, String>,
    children: Vec<String>,
}

#[derive(Clone, Debug, Default)]
struct RawCompuMethod {
    short_name: String,
    category: String,
    unit_ref: Option<String>,
    scales: Vec<OdxCompuScale>,
}

#[derive(Clone, Debug, Default)]
struct SwDataPropsInfo {
    compu_ref: Option<String>,
    unit_ref: Option<String>,
    constr_ref: Option<String>,
}

#[derive(Clone, Debug, Default)]
struct DataConstrInfo {
    lower: Option<String>,
    upper: Option<String>,
}

#[derive(Default)]
struct ArxmlIndex {
    ecu_name: String,
    has_dcm_module: bool,
    has_dem_module: bool,
    containers: BTreeMap<String, ContainerInfo>,
    by_def: BTreeMap<String, Vec<String>>,
    units: BTreeMap<String, OdxUnit>,
    compu_methods: BTreeMap<String, RawCompuMethod>,
    data_constrs: BTreeMap<String, DataConstrInfo>,
    type_props_by_path: BTreeMap<String, SwDataPropsInfo>,
    type_props_by_name: BTreeMap<String, SwDataPropsInfo>,
    cs_arg_type_by_iface: BTreeMap<String, String>,
}

impl ArxmlIndex {
    fn collect(&mut self, node: Node<'_, '_>, parent_path: &str) {
        let tag = node.tag_name().name();
        let short_name = child_text(node, "SHORT-NAME");
        let current_path = match short_name {
            Some(name) if !name.is_empty() && is_path_segment_tag(tag) => {
                if parent_path.is_empty() {
                    format!("/{name}")
                } else {
                    format!("{parent_path}/{name}")
                }
            }
            _ => parent_path.to_owned(),
        };

        match tag {
            "ECU-INSTANCE" => {
                if self.ecu_name.is_empty()
                    && let Some(name) = short_name
                {
                    self.ecu_name = name.to_owned();
                }
            }
            "ECUC-MODULE-CONFIGURATION-VALUES" => {
                let def = child_text(node, "DEFINITION-REF").unwrap_or("");
                let tail = def.rsplit('/').next().unwrap_or("");
                if tail == "Dcm" || short_name == Some("Dcm") {
                    self.has_dcm_module = true;
                } else if tail == "Dem" || short_name == Some("Dem") {
                    self.has_dem_module = true;
                }
            }
            "ECUC-CONTAINER-VALUE" => {
                let def_tail = child_text(node, "DEFINITION-REF")
                    .and_then(|d| d.rsplit('/').next())
                    .unwrap_or("")
                    .to_owned();
                let mut info = ContainerInfo {
                    path: current_path.clone(),
                    short_name: short_name.unwrap_or("").to_owned(),
                    def_tail: def_tail.clone(),
                    params: BTreeMap::new(),
                    refs: BTreeMap::new(),
                    sdgs: BTreeMap::new(),
                    children: Vec::new(),
                };
                collect_container_fields(node, &mut info);
                if let Some(parent) = self.containers.get_mut(parent_path) {
                    parent.children.push(current_path.clone());
                }
                if !def_tail.is_empty() {
                    self.by_def
                        .entry(def_tail)
                        .or_default()
                        .push(current_path.clone());
                }
                self.containers.insert(current_path.clone(), info);
            }
            "UNIT" => {
                if let Some(name) = short_name {
                    let display = child_text(node, "DISPLAY-NAME").unwrap_or(name).to_owned();
                    self.units.insert(
                        current_path.clone(),
                        OdxUnit {
                            short_name: name.to_owned(),
                            display_name: display,
                            factor_si_to_unit: child_text(node, "FACTOR-SI-TO-UNIT")
                                .map(str::to_owned),
                            offset_si_to_unit: child_text(node, "OFFSET-SI-TO-UNIT")
                                .map(str::to_owned),
                        },
                    );
                }
            }
            "COMPU-METHOD" => {
                if let Some(name) = short_name {
                    let parsed = parse_compu_method(node, name);
                    self.compu_methods.insert(current_path.clone(), parsed);
                }
            }
            "DATA-CONSTR" => {
                let constr = parse_data_constr(node);
                if constr.lower.is_some() || constr.upper.is_some() {
                    self.data_constrs.insert(current_path.clone(), constr);
                }
            }
            "IMPLEMENTATION-DATA-TYPE"
            | "APPLICATION-PRIMITIVE-DATA-TYPE"
            | "SYSTEM-SIGNAL"
            | "I-SIGNAL" => {
                if let Some(props) = parse_sw_data_def_props(node) {
                    self.type_props_by_path
                        .insert(current_path.clone(), props.clone());
                    if let Some(name) = short_name {
                        self.type_props_by_name
                            .entry(name.to_owned())
                            .or_insert(props);
                    }
                }
            }
            "CLIENT-SERVER-INTERFACE" => {
                if let Some(iface_name) = short_name
                    && let Some(data_name) = iface_name.strip_prefix("DataServices_")
                    && let Some(type_ref) = find_data_services_arg_type(node)
                {
                    self.cs_arg_type_by_iface
                        .insert(data_name.to_owned(), type_ref);
                }
            }
            _ => {}
        }

        for child in node.children().filter(|c| c.is_element()) {
            self.collect(child, &current_path);
        }
    }

    fn of_def(&self, def_tail: &str) -> Vec<&ContainerInfo> {
        self.by_def
            .get(def_tail)
            .map(|paths| {
                paths
                    .iter()
                    .filter_map(|p| self.containers.get(p))
                    .collect()
            })
            .unwrap_or_default()
    }

    fn children_of_def<'a>(
        &'a self,
        owner: &ContainerInfo,
        def_tail: &str,
    ) -> Vec<&'a ContainerInfo> {
        owner
            .children
            .iter()
            .filter_map(|p| self.containers.get(p))
            .filter(|c| c.def_tail == def_tail)
            .collect()
    }

    fn descendants_of_def<'a>(
        &'a self,
        owner: &ContainerInfo,
        def_tail: &str,
    ) -> Vec<&'a ContainerInfo> {
        let mut out = Vec::new();
        let mut stack: Vec<&str> = owner.children.iter().map(String::as_str).collect();
        while let Some(path) = stack.pop() {
            if let Some(c) = self.containers.get(path) {
                if c.def_tail == def_tail {
                    out.push(c);
                }
                for kid in c.children.iter().rev() {
                    stack.push(kid.as_str());
                }
            }
        }
        out
    }

    fn param<'a>(&self, container: &'a ContainerInfo, key: &str) -> Option<&'a str> {
        container
            .params
            .get(key)
            .and_then(|v| v.first())
            .map(String::as_str)
    }

    fn ref_first<'a>(&self, container: &'a ContainerInfo, key: &str) -> Option<&'a str> {
        container
            .refs
            .get(key)
            .and_then(|v| v.first())
            .map(String::as_str)
    }

    fn ref_all<'a>(&self, container: &'a ContainerInfo, key: &str) -> Vec<&'a str> {
        container
            .refs
            .get(key)
            .map(|v| v.iter().map(String::as_str).collect())
            .unwrap_or_default()
    }
}

pub(super) fn extract_odx_model(workspace: &Workspace) -> Result<OdxModel, LocalizedText> {
    let documents = workspace.source_documents();
    if documents.is_empty() {
        return Err(crate::product_message!("backend.odx.export_no_diagnostics"));
    }

    let mut parsed_docs = Vec::with_capacity(documents.len());
    for (file_name, xml) in &documents {
        let doc = Document::parse(xml).map_err(|err| {
            crate::product_message!(
                "backend.odx.export_xml_parse_failed",
                "file" => file_name,
                "detail" => err.to_string()
            )
        })?;
        parsed_docs.push(doc);
    }

    let mut index = ArxmlIndex::default();
    for doc in &parsed_docs {
        index.collect(doc.root_element(), "");
    }

    let has_dcm = index.has_dcm_module
        || !index.of_def("DcmDslProtocolRow").is_empty()
        || !index.of_def("DcmDspDid").is_empty()
        || !index.of_def("DcmDspSessionRow").is_empty()
        || !index.of_def("DcmDsdService").is_empty();
    let has_dem = index.has_dem_module
        || !index.of_def("DemEventParameter").is_empty()
        || !index.of_def("DemDTC").is_empty();

    if !has_dcm && !has_dem {
        return Err(crate::product_message!("backend.odx.export_no_diagnostics"));
    }

    let ecu_name = if !index.ecu_name.is_empty() {
        index.ecu_name.clone()
    } else {
        let view_name = workspace.view().name;
        if view_name.trim().is_empty() {
            "Ecu".to_owned()
        } else {
            view_name
        }
    };

    // 1. Sessions (DcmDspSessionRow)
    let mut session_by_path: BTreeMap<String, u8> = BTreeMap::new();
    let mut sessions = Vec::new();
    for row in index.of_def("DcmDspSessionRow") {
        let Some(level) = index
            .param(row, "DcmDspSessionLevel")
            .and_then(parse_u32)
            .and_then(|v| u8::try_from(v).ok())
        else {
            continue;
        };
        let p2_ms = index
            .param(row, "DcmDspSessionP2ServerMax")
            .and_then(parse_seconds_to_ms)
            .unwrap_or(50);
        let p2_star_ms = index
            .param(row, "DcmDspSessionP2StarServerMax")
            .and_then(parse_seconds_to_ms)
            .unwrap_or(5000);
        let for_boot = index
            .param(row, "DcmDspSessionForBoot")
            .filter(|v| *v != "DCM_NO_BOOT")
            .map(str::to_owned);
        session_by_path.insert(row.path.clone(), level);
        sessions.push(OdxSession {
            short_name: row.short_name.clone(),
            level,
            p2_ms,
            p2_star_ms,
            for_boot,
        });
    }
    sessions.sort_by(|a, b| {
        a.level
            .cmp(&b.level)
            .then_with(|| a.short_name.cmp(&b.short_name))
    });
    sessions.dedup_by_key(|s| s.level);

    // 2. Security Access Levels (DcmDspSecurityRow)
    let security_reset_on_timeout = index
        .of_def("DcmDspSecurity")
        .into_iter()
        .any(|c| is_true(index.param(c, "DcmDspSecurityResetAttemptCounterOnTimeout")));
    let mut security_by_path: BTreeMap<String, u8> = BTreeMap::new();
    let mut security_levels = Vec::new();
    for row in index.of_def("DcmDspSecurityRow") {
        let Some(level) = index
            .param(row, "DcmDspSecurityLevel")
            .and_then(parse_u32)
            .and_then(|v| u8::try_from(v).ok())
            .filter(|v| (1..=63).contains(v))
        else {
            continue;
        };
        let seed_size = index
            .param(row, "DcmDspSecuritySeedSize")
            .and_then(parse_u32)
            .and_then(|v| u16::try_from(v).ok())
            .unwrap_or(4);
        let key_size = index
            .param(row, "DcmDspSecurityKeySize")
            .and_then(parse_u32)
            .and_then(|v| u16::try_from(v).ok())
            .unwrap_or(4);
        let max_attempts = index
            .param(row, "DcmDspSecurityNumAttDelay")
            .and_then(parse_u32)
            .and_then(|v| u8::try_from(v).ok())
            .unwrap_or(3);
        let delay_ms = index
            .param(row, "DcmDspSecurityDelayTime")
            .and_then(parse_seconds_to_ms)
            .unwrap_or(10_000);
        let boot_delay_ms = index
            .param(row, "DcmDspSecurityDelayTimeOnBoot")
            .and_then(parse_seconds_to_ms)
            .unwrap_or(0);
        security_by_path.insert(row.path.clone(), level);
        security_levels.push(OdxSecurityLevel {
            short_name: row.short_name.clone(),
            level,
            seed_size,
            key_size,
            max_attempts,
            delay_ms,
            boot_delay_ms,
        });
    }
    security_levels.sort_by(|a, b| {
        a.level
            .cmp(&b.level)
            .then_with(|| a.short_name.cmp(&b.short_name))
    });
    security_levels.dedup_by_key(|s| s.level);

    // 3. DoCAN Transport parameters
    let transport = extract_transport(&index, &sessions);

    // 4. Service table (DcmDsdService / DcmDsdSubService)
    let mut services = BTreeMap::new();
    for svc in index.of_def("DcmDsdService") {
        if is_false(index.param(svc, "DcmDsdServiceUsed")) {
            continue;
        }
        let Some(sid) = index
            .param(svc, "DcmDsdSidTabServiceId")
            .and_then(parse_u32)
            .and_then(|v| u8::try_from(v).ok())
        else {
            continue;
        };
        let svc_sessions = resolve_levels(
            index.ref_all(svc, "DcmDsdSidTabSessionLevelRef"),
            &session_by_path,
        );
        let svc_security = resolve_levels(
            index.ref_all(svc, "DcmDsdSidTabSecurityLevelRef"),
            &security_by_path,
        );
        let mut subfunctions = BTreeMap::new();
        for sub in index.descendants_of_def(svc, "DcmDsdSubService") {
            if is_false(index.param(sub, "DcmDsdSubServiceUsed")) {
                continue;
            }
            let Some(sub_id) = index
                .param(sub, "DcmDsdSubServiceId")
                .and_then(parse_u32)
                .and_then(|v| u8::try_from(v).ok())
            else {
                continue;
            };
            let sub_sessions = resolve_levels(
                index.ref_all(sub, "DcmDsdSubServiceSessionLevelRef"),
                &session_by_path,
            );
            let sub_security = resolve_levels(
                index.ref_all(sub, "DcmDsdSubServiceSecurityLevelRef"),
                &security_by_path,
            );
            subfunctions.insert(
                sub_id,
                OdxSubServiceEntry {
                    sessions: sub_sessions,
                    security: sub_security,
                },
            );
        }
        services.insert(
            sid,
            OdxServiceEntry {
                sessions: svc_sessions,
                security: svc_security,
                subfunctions,
            },
        );
    }

    // 5. ECU Reset rows (0x11) & ComControl subnets (0x28)
    let mut ecu_resets = Vec::new();
    for row in index.of_def("DcmDspEcuResetRow") {
        if let Some(id) = index
            .param(row, "DcmDspEcuResetId")
            .and_then(parse_u32)
            .and_then(|v| u8::try_from(v).ok())
        {
            ecu_resets.push(OdxEcuReset {
                id,
                short_name: row.short_name.clone(),
                response_policy: index.param(row, "DcmResponseToEcuReset").map(str::to_owned),
            });
        }
    }
    ecu_resets.sort_by_key(|r| r.id);

    let mut com_control_subnets = BTreeSet::new();
    for row in index.of_def("DcmDspComControlAllChannel") {
        if !is_false(index.param(row, "DcmDspComControlAllChannelUsed")) {
            com_control_subnets.insert(0u8);
        }
    }
    for row in index.of_def("DcmDspComControlSpecificChannel") {
        if !is_false(index.param(row, "DcmDspComControlSpecificChannelUsed"))
            && let Some(sub) = index
                .param(row, "DcmDspSubnetNumber")
                .and_then(parse_u32)
                .and_then(|v| u8::try_from(v).ok())
        {
            com_control_subnets.insert(sub);
        }
    }

    // 6. DIDs (DcmDspDid + built-in 0xF186 when 0x22 is configured)
    let mut dids = extract_dids(&index, &session_by_path, &security_by_path, &sessions);
    if has_dcm && services.contains_key(&0x22) && !dids.iter().any(|d| d.id == 0xf186) {
        let mut session_scales = Vec::new();
        for s in &sessions {
            session_scales.push(OdxCompuScale {
                short_label: Some(s.short_name.clone()),
                lower_limit: Some(s.level.to_string()),
                upper_limit: Some(s.level.to_string()),
                numerator: Vec::new(),
                denominator: Vec::new(),
                const_text: Some(s.short_name.clone()),
            });
        }
        let compu = if session_scales.is_empty() {
            OdxCompuMethod::identical()
        } else {
            OdxCompuMethod {
                short_name: "CM_ActiveDiagnosticSession".to_owned(),
                category: "TEXTTABLE".to_owned(),
                scales: session_scales,
            }
        };
        let all_sessions: Vec<u8> = sessions.iter().map(|s| s.level).collect();
        dids.push(OdxDid {
            id: 0xf186,
            short_name: "ActiveDiagnosticSession".to_owned(),
            built_in: true,
            readable: true,
            writable: false,
            read_sessions: all_sessions,
            read_security: Vec::new(),
            write_sessions: Vec::new(),
            write_security: Vec::new(),
            signals: vec![OdxDidSignal {
                short_name: "ActiveDiagnosticSession".to_owned(),
                byte_offset: 0,
                byte_length: 1,
                bit_length: 8,
                data_type: "UINT8".to_owned(),
                endianness: "BIG_ENDIAN".to_owned(),
                compu,
                unit: None,
                phys_min: None,
                phys_max: None,
            }],
        });
    }
    dids.sort_by(|a, b| {
        a.id.cmp(&b.id)
            .then_with(|| a.short_name.cmp(&b.short_name))
    });

    // 7. Routines (DcmDspRoutine)
    let routines = extract_routines(&index, &session_by_path, &security_by_path);

    // 8. Dem / DTCs / Freeze Frames
    let dem = if has_dem {
        Some(extract_dem(&index, &dids))
    } else {
        None
    };

    Ok(OdxModel {
        ecu_name,
        transport,
        sessions,
        security_levels,
        security_reset_on_timeout,
        dids,
        routines,
        services,
        ecu_resets,
        com_control_subnets: com_control_subnets.into_iter().collect(),
        dem,
    })
}

fn extract_transport(index: &ArxmlIndex, sessions: &[OdxSession]) -> OdxTransport {
    let mut tp = OdxTransport::default();

    if let Some(first_session) = sessions.first() {
        tp.p2_ms = Some(first_session.p2_ms);
        tp.p2_star_ms = Some(first_session.p2_star_ms);
        tp.s3_ms = Some(5000);
    }

    if let Some(protocol) = index.of_def("DcmDslProtocolRow").into_iter().next()
        && let Some(buf_ref) = index.ref_first(protocol, "DcmDslProtocolRxBufferRef")
        && let Some(buf) = index.containers.get(buf_ref)
    {
        tp.buffer_bytes = index.param(buf, "DcmDslBufferSize").and_then(parse_u32);
    }
    if tp.buffer_bytes.is_none()
        && let Some(buf) = index.of_def("DcmDslBuffer").into_iter().next()
    {
        tp.buffer_bytes = index.param(buf, "DcmDslBufferSize").and_then(parse_u32);
    }

    if let Some(dsp) = index.of_def("DcmDsp").into_iter().next() {
        tp.max_did_to_read = index
            .param(dsp, "DcmDspMaxDidToRead")
            .and_then(parse_u32)
            .and_then(|v| u16::try_from(v).ok());
    }

    if let Some(general) = index.of_def("CanTpGeneral").into_iter().next() {
        tp.padding_byte = index
            .param(general, "CanTpPaddingByte")
            .and_then(parse_u32)
            .and_then(|v| u8::try_from(v).ok());
    }

    // Build CanIf PDU lookup by referenced global Pdu path.
    let mut can_if_rx_by_pdu: BTreeMap<&str, (u32, bool, bool)> = BTreeMap::new();
    let mut fallback_cantp_rx: Option<(u32, bool, bool)> = None;
    for cfg in index.of_def("CanIfRxPduCfg") {
        if let Some((can_id, extended, fd)) = parse_can_if_id(index, cfg, true) {
            if let Some(pdu_ref) = index.ref_first(cfg, "CanIfRxPduRef") {
                can_if_rx_by_pdu.insert(pdu_ref, (can_id, extended, fd));
            }
            if fallback_cantp_rx.is_none()
                && index
                    .param(cfg, "CanIfRxPduUserRxIndicationUL")
                    .is_some_and(|v| v.eq_ignore_ascii_case("CAN_TP"))
            {
                fallback_cantp_rx = Some((can_id, extended, fd));
            }
        }
    }

    let mut can_if_tx_by_pdu: BTreeMap<&str, (u32, bool, bool)> = BTreeMap::new();
    let mut fallback_cantp_tx: Option<(u32, bool, bool)> = None;
    for cfg in index.of_def("CanIfTxPduCfg") {
        if let Some((can_id, extended, fd)) = parse_can_if_id(index, cfg, false) {
            if let Some(pdu_ref) = index.ref_first(cfg, "CanIfTxPduRef") {
                can_if_tx_by_pdu.insert(pdu_ref, (can_id, extended, fd));
            }
            if fallback_cantp_tx.is_none()
                && index
                    .param(cfg, "CanIfTxPduUserTxConfirmationUL")
                    .is_some_and(|v| v.eq_ignore_ascii_case("CAN_TP"))
            {
                fallback_cantp_tx = Some((can_id, extended, fd));
            }
        }
    }

    // Map CanTpRxNSdu / CanTpTxNSdu by their SDU ref.
    let mut rx_nsdu_by_sdu: BTreeMap<&str, &ContainerInfo> = BTreeMap::new();
    for nsdu in index.of_def("CanTpRxNSdu") {
        if let Some(sdu_ref) = index.ref_first(nsdu, "CanTpRxNSduRef") {
            rx_nsdu_by_sdu.insert(sdu_ref, nsdu);
        }
    }
    let mut tx_nsdu_by_sdu: BTreeMap<&str, &ContainerInfo> = BTreeMap::new();
    for nsdu in index.of_def("CanTpTxNSdu") {
        if let Some(sdu_ref) = index.ref_first(nsdu, "CanTpTxNSduRef") {
            tx_nsdu_by_sdu.insert(sdu_ref, nsdu);
        }
    }

    // Walk DcmDslMainConnection -> DcmDslProtocolRx / DcmDslProtocolTx -> CanTp -> CanIf.
    let mut func_ids: BTreeSet<(u32, bool)> = BTreeSet::new();
    for rx in index.of_def("DcmDslProtocolRx") {
        let is_functional =
            index.param(rx, "DcmDslProtocolRxAddrType") == Some("DCM_FUNCTIONAL_TYPE");
        let Some(sdu_ref) = index.ref_first(rx, "DcmDslProtocolRxPduRef") else {
            continue;
        };
        let Some(nsdu) = rx_nsdu_by_sdu.get(sdu_ref).copied() else {
            continue;
        };
        let npdu_ref = index
            .children_of_def(nsdu, "CanTpRxNPdu")
            .into_iter()
            .next()
            .and_then(|c| index.ref_first(c, "CanTpRxNPduRef"));
        if let Some(npdu) = npdu_ref
            && let Some(&(can_id, extended, fd)) = can_if_rx_by_pdu.get(npdu)
        {
            if is_functional {
                func_ids.insert((can_id, extended));
            } else if tp.phys_req_can_id.is_none() {
                tp.phys_req_can_id = Some(can_id);
                tp.phys_req_extended = extended;
                tp.phys_req_fd = fd;
                tp.n_ar_ms = index.param(nsdu, "CanTpNar").and_then(parse_seconds_to_ms);
                tp.n_br_ms = index.param(nsdu, "CanTpNbr").and_then(parse_seconds_to_ms);
                tp.n_cr_ms = index.param(nsdu, "CanTpNcr").and_then(parse_seconds_to_ms);
                tp.rx_block_size = index
                    .param(nsdu, "CanTpBs")
                    .and_then(parse_u32)
                    .and_then(|v| u8::try_from(v).ok());
            }
        }
    }
    for tx in index.of_def("DcmDslProtocolTx") {
        let Some(sdu_ref) = index.ref_first(tx, "DcmDslProtocolTxPduRef") else {
            continue;
        };
        let Some(nsdu) = tx_nsdu_by_sdu.get(sdu_ref).copied() else {
            continue;
        };
        let npdu_ref = index
            .children_of_def(nsdu, "CanTpTxNPdu")
            .into_iter()
            .next()
            .and_then(|c| index.ref_first(c, "CanTpTxNPduRef"));
        if let Some(npdu) = npdu_ref
            && let Some(&(can_id, extended, fd)) = can_if_tx_by_pdu.get(npdu)
            && tp.phys_resp_can_id.is_none()
        {
            tp.phys_resp_can_id = Some(can_id);
            tp.phys_resp_extended = extended;
            tp.phys_resp_fd = fd;
            tp.n_as_ms = index.param(nsdu, "CanTpNas").and_then(parse_seconds_to_ms);
            tp.n_bs_ms = index.param(nsdu, "CanTpNbs").and_then(parse_seconds_to_ms);
            tp.n_cs_ms = index.param(nsdu, "CanTpNcs").and_then(parse_seconds_to_ms);
        }
    }

    if tp.phys_req_can_id.is_none()
        && let Some((id, ext, fd)) = fallback_cantp_rx
    {
        tp.phys_req_can_id = Some(id);
        tp.phys_req_extended = ext;
        tp.phys_req_fd = fd;
    }
    if tp.phys_resp_can_id.is_none()
        && let Some((id, ext, fd)) = fallback_cantp_tx
    {
        tp.phys_resp_can_id = Some(id);
        tp.phys_resp_extended = ext;
        tp.phys_resp_fd = fd;
    }
    tp.func_req_can_ids = func_ids.into_iter().collect();
    tp
}

fn parse_can_if_id(
    index: &ArxmlIndex,
    cfg: &ContainerInfo,
    receive: bool,
) -> Option<(u32, bool, bool)> {
    let id_key = if receive {
        "CanIfRxPduCanId"
    } else {
        "CanIfTxPduCanId"
    };
    let type_key = if receive {
        "CanIfRxPduCanIdType"
    } else {
        "CanIfTxPduCanIdType"
    };
    let raw_id = index.param(cfg, id_key).and_then(parse_u32)?;
    let kind = index.param(cfg, type_key).unwrap_or("STANDARD_CAN");
    let extended = kind.contains("EXTENDED") || raw_id > 0x7ff;
    let fd = kind.contains("FD");
    Some((raw_id & 0x1fff_ffff, extended, fd))
}

fn extract_dids(
    index: &ArxmlIndex,
    session_by_path: &BTreeMap<String, u8>,
    security_by_path: &BTreeMap<String, u8>,
    sessions: &[OdxSession],
) -> Vec<OdxDid> {
    let mut dids = Vec::new();
    let default_sessions: Vec<u8> = sessions.iter().map(|s| s.level).collect();

    for did in index.of_def("DcmDspDid") {
        if is_false(index.param(did, "DcmDspDidUsed")) {
            continue;
        }
        let Some(id) = index
            .param(did, "DcmDspDidIdentifier")
            .and_then(parse_u32)
            .and_then(|v| u16::try_from(v).ok())
        else {
            continue;
        };

        let mut readable = false;
        let mut writable = false;
        let mut read_sessions = Vec::new();
        let mut read_security = Vec::new();
        let mut write_sessions = Vec::new();
        let mut write_security = Vec::new();

        if let Some(info_ref) = index.ref_first(did, "DcmDspDidInfoRef")
            && let Some(info) = index.containers.get(info_ref)
        {
            for read in index.children_of_def(info, "DcmDspDidRead") {
                readable = true;
                read_sessions = resolve_levels(
                    index.ref_all(read, "DcmDspDidReadSessionRef"),
                    session_by_path,
                );
                read_security = resolve_levels(
                    index.ref_all(read, "DcmDspDidReadSecurityLevelRef"),
                    security_by_path,
                );
            }
            for write in index.children_of_def(info, "DcmDspDidWrite") {
                writable = true;
                write_sessions = resolve_levels(
                    index.ref_all(write, "DcmDspDidWriteSessionRef"),
                    session_by_path,
                );
                write_security = resolve_levels(
                    index.ref_all(write, "DcmDspDidWriteSecurityLevelRef"),
                    security_by_path,
                );
            }
        }
        if !readable && !writable {
            readable = true;
            read_sessions = default_sessions.clone();
        }

        let mut signals = Vec::new();
        for sig in index.children_of_def(did, "DcmDspDidSignal") {
            let byte_offset = index
                .param(sig, "DcmDspDidByteOffset")
                .and_then(parse_u32)
                .and_then(|v| u16::try_from(v).ok())
                .unwrap_or(0);
            let data = index
                .ref_first(sig, "DcmDspDidDataRef")
                .and_then(|p| index.containers.get(p));
            let (
                sig_name,
                byte_length,
                bit_length,
                data_type,
                endianness,
                compu,
                unit,
                phys_min,
                phys_max,
            ) = if let Some(data) = data {
                let byte_size = index
                    .param(data, "DcmDspDataByteSize")
                    .and_then(parse_u32)
                    .and_then(|v| u16::try_from(v).ok());
                let bit_size = index
                    .param(data, "DcmDspDataSize")
                    .and_then(parse_u32)
                    .and_then(|v| u16::try_from(v).ok());
                let dtype = index
                    .param(data, "DcmDspDataType")
                    .unwrap_or("UINT8_N")
                    .to_owned();
                let bytes = byte_size
                    .or_else(|| bit_size.map(|b| b.div_ceil(8)))
                    .unwrap_or_else(|| default_bytes_for_type(&dtype));
                let bits = bit_size.unwrap_or_else(|| bytes.saturating_mul(8));
                let endian = index
                    .param(data, "DcmDspDataEndianness")
                    .unwrap_or("OPAQUE")
                    .to_owned();
                let (compu, unit, min_v, max_v) = resolve_data_scaling(index, did, data);
                (
                    data.short_name.clone(),
                    bytes.max(1),
                    bits.max(8),
                    dtype,
                    endian,
                    compu,
                    unit,
                    min_v,
                    max_v,
                )
            } else {
                let fallback_bytes = index
                    .param(did, "DcmDspDidSize")
                    .and_then(parse_u32)
                    .and_then(|v| u16::try_from(v).ok())
                    .unwrap_or(1)
                    .max(1);
                (
                    sig.short_name.clone(),
                    fallback_bytes,
                    fallback_bytes.saturating_mul(8),
                    "UINT8_N".to_owned(),
                    "OPAQUE".to_owned(),
                    OdxCompuMethod::identical(),
                    None,
                    None,
                    None,
                )
            };
            signals.push(OdxDidSignal {
                short_name: sig_name,
                byte_offset,
                byte_length,
                bit_length,
                data_type,
                endianness,
                compu,
                unit,
                phys_min,
                phys_max,
            });
        }
        signals.sort_by(|a, b| {
            a.byte_offset
                .cmp(&b.byte_offset)
                .then_with(|| a.short_name.cmp(&b.short_name))
        });

        if signals.is_empty() {
            let bytes = index
                .param(did, "DcmDspDidSize")
                .and_then(parse_u32)
                .and_then(|v| u16::try_from(v).ok())
                .unwrap_or(1)
                .max(1);
            signals.push(OdxDidSignal {
                short_name: did.short_name.clone(),
                byte_offset: 0,
                byte_length: bytes,
                bit_length: bytes.saturating_mul(8),
                data_type: "UINT8_N".to_owned(),
                endianness: "OPAQUE".to_owned(),
                compu: OdxCompuMethod::identical(),
                unit: None,
                phys_min: None,
                phys_max: None,
            });
        }

        dids.push(OdxDid {
            id,
            short_name: did.short_name.clone(),
            built_in: false,
            readable,
            writable,
            read_sessions,
            read_security,
            write_sessions,
            write_security,
            signals,
        });
    }

    dids
}

fn resolve_data_scaling(
    index: &ArxmlIndex,
    did: &ContainerInfo,
    data: &ContainerInfo,
) -> (
    OdxCompuMethod,
    Option<OdxUnit>,
    Option<String>,
    Option<String>,
) {
    // 1. Direct SW-DATA-DEF-PROPS / COMPU-METHOD-REF via ClientServerInterface arg type or naming match.
    let mut props: Option<&SwDataPropsInfo> = None;
    if let Some(arg_type_ref) = index.cs_arg_type_by_iface.get(&data.short_name) {
        props = index.type_props_by_path.get(arg_type_ref);
    }
    if props.is_none() {
        let std_type_name = format!("Dcm_DataElement_{}Type", data.short_name);
        props = index
            .type_props_by_name
            .get(&std_type_name)
            .or_else(|| index.type_props_by_name.get(&data.short_name));
    }

    let mut compu = OdxCompuMethod::identical();
    let mut unit: Option<OdxUnit> = None;
    let mut phys_min: Option<String> = None;
    let mut phys_max: Option<String> = None;

    if let Some(p) = props {
        if let Some(cm_ref) = p.compu_ref.as_deref()
            && let Some(raw_cm) = index.compu_methods.get(cm_ref)
        {
            compu = OdxCompuMethod {
                short_name: raw_cm.short_name.clone(),
                category: normalize_odx_compu_category(&raw_cm.category),
                scales: raw_cm.scales.clone(),
            };
            if let Some(u_ref) = raw_cm.unit_ref.as_deref()
                && let Some(u) = index.units.get(u_ref)
            {
                unit = Some(u.clone());
            }
        }
        if unit.is_none()
            && let Some(u_ref) = p.unit_ref.as_deref()
            && let Some(u) = index.units.get(u_ref)
        {
            unit = Some(u.clone());
        }
        if let Some(c_ref) = p.constr_ref.as_deref()
            && let Some(constr) = index.data_constrs.get(c_ref)
        {
            phys_min = constr.lower.clone();
            phys_max = constr.upper.clone();
        }
    }

    // 2. Fallback: explicit SDG scaling metadata attached to DcmDspData or DcmDspDid.
    let sdg_source = if !data.sdgs.is_empty() {
        &data.sdgs
    } else {
        &did.sdgs
    };
    if compu.category == "IDENTICAL"
        && (sdg_source.contains_key("factor") || sdg_source.contains_key("offset"))
    {
        let factor = sdg_source
            .get("factor")
            .cloned()
            .unwrap_or_else(|| "1".to_owned());
        let offset = sdg_source
            .get("offset")
            .cloned()
            .unwrap_or_else(|| "0".to_owned());
        if factor != "1" || offset != "0" {
            compu = OdxCompuMethod {
                short_name: format!("CM_{}", data.short_name),
                category: "LINEAR".to_owned(),
                scales: vec![OdxCompuScale {
                    short_label: None,
                    lower_limit: None,
                    upper_limit: None,
                    numerator: vec![offset, factor],
                    denominator: vec!["1".to_owned()],
                    const_text: None,
                }],
            };
        }
    }
    if unit.is_none()
        && let Some(display) = sdg_source.get("unit").filter(|u| !u.trim().is_empty())
    {
        unit = Some(OdxUnit {
            short_name: sanitize_unit_short_name(display),
            display_name: display.trim().to_owned(),
            factor_si_to_unit: None,
            offset_si_to_unit: None,
        });
    }
    if phys_min.is_none() {
        phys_min = sdg_source.get("min").cloned();
    }
    if phys_max.is_none() {
        phys_max = sdg_source.get("max").cloned();
    }

    (compu, unit, phys_min, phys_max)
}

fn extract_routines(
    index: &ArxmlIndex,
    session_by_path: &BTreeMap<String, u8>,
    security_by_path: &BTreeMap<String, u8>,
) -> Vec<OdxRoutine> {
    let mut routines = Vec::new();
    const OPS: [(u8, &str, &str, &str); 3] = [
        (1, "StartRoutine", "StartRoutine", "Start"),
        (2, "StopRoutine", "StopRoutine", "Stop"),
        (
            3,
            "RequestRoutineResults",
            "RequestRoutineResults",
            "RequestResults",
        ),
    ];

    for row in index.of_def("DcmDspRoutine") {
        if is_false(index.param(row, "DcmDspRoutineUsed")) {
            continue;
        }
        let Some(id) = index
            .param(row, "DcmDspRoutineIdentifier")
            .and_then(parse_u32)
            .and_then(|v| u16::try_from(v).ok())
        else {
            continue;
        };

        let mut actions = Vec::new();
        for (subfn, kind, io_prefix, kind_name) in OPS {
            let Some(action) = index
                .children_of_def(row, &format!("DcmDsp{kind}"))
                .into_iter()
                .next()
            else {
                continue;
            };
            let auth_key = format!("DcmDsp{kind}CommonAuthorizationRef");
            let mut sessions = Vec::new();
            let mut security = Vec::new();
            if let Some(auth_ref) = index.ref_first(action, &auth_key)
                && let Some(auth) = index.containers.get(auth_ref)
            {
                sessions = resolve_levels(
                    index.ref_all(auth, "DcmDspCommonAuthorizationSessionRef"),
                    session_by_path,
                );
                security = resolve_levels(
                    index.ref_all(auth, "DcmDspCommonAuthorizationSecurityLevelRef"),
                    security_by_path,
                );
            }
            let request_signals = extract_routine_signals(
                index,
                action,
                &format!("DcmDsp{io_prefix}In"),
                &format!("DcmDsp{kind}InSignal"),
            );
            let response_signals = extract_routine_signals(
                index,
                action,
                &format!("DcmDsp{io_prefix}Out"),
                &format!("DcmDsp{kind}OutSignal"),
            );
            actions.push(OdxRoutineAction {
                subfunction: subfn,
                kind_name,
                request_signals,
                response_signals,
                sessions,
                security,
            });
        }
        if !actions.is_empty() {
            routines.push(OdxRoutine {
                id,
                short_name: row.short_name.clone(),
                actions,
            });
        }
    }

    routines.sort_by(|a, b| {
        a.id.cmp(&b.id)
            .then_with(|| a.short_name.cmp(&b.short_name))
    });
    routines
}

fn extract_routine_signals(
    index: &ArxmlIndex,
    action: &ContainerInfo,
    io_def: &str,
    sig_def: &str,
) -> Vec<OdxRoutineSignal> {
    let mut signals = Vec::new();
    for io in index.children_of_def(action, io_def) {
        for sig in index.children_of_def(io, sig_def) {
            let size = index
                .param(sig, "DcmDspRoutineParameterSize")
                .and_then(parse_u32)
                .and_then(|v| u16::try_from(v).ok())
                .unwrap_or(0);
            if size == 0 {
                continue;
            }
            let pos = index
                .param(sig, "DcmDspRoutineSignalPos")
                .and_then(parse_u32)
                .and_then(|v| u16::try_from(v).ok())
                .unwrap_or(0);
            signals.push(OdxRoutineSignal {
                short_name: sig.short_name.clone(),
                byte_length: size,
                byte_offset: pos,
                data_type: index
                    .param(sig, "DcmDspRoutineSignalType")
                    .unwrap_or("UINT8_N")
                    .to_owned(),
                endianness: index
                    .param(sig, "DcmDspRoutineSignalEndianness")
                    .unwrap_or("OPAQUE")
                    .to_owned(),
            });
        }
    }
    signals.sort_by(|a, b| {
        a.byte_offset
            .cmp(&b.byte_offset)
            .then_with(|| a.short_name.cmp(&b.short_name))
    });
    signals
}

fn extract_dem(index: &ArxmlIndex, dids: &[OdxDid]) -> OdxDem {
    let general = index.of_def("DemGeneral").into_iter().next();
    let aging_requires_tested_cycle =
        general.is_some_and(|g| is_true(index.param(g, "DemAgingRequiresTestedCycle")));
    let aging_requires_not_failed_cycle =
        general.is_some_and(|g| is_true(index.param(g, "DemAgingRequiresNotFailedCycle")));

    let primary = index.of_def("DemPrimaryMemory").into_iter().next();
    let status_availability_mask = primary
        .and_then(|p| index.param(p, "DemDtcStatusAvailabilityMask"))
        .and_then(parse_u32)
        .and_then(|v| u8::try_from(v).ok())
        .unwrap_or(0x7f);
    let max_primary_entries = primary
        .and_then(|p| index.param(p, "DemMaxNumberEventEntryPrimary"))
        .and_then(parse_u32);

    let mut cycle_by_path: BTreeMap<&str, (Option<u8>, String)> = BTreeMap::new();
    for cycle in index.of_def("DemOperationCycle") {
        let id = index
            .param(cycle, "DemOperationCycleId")
            .and_then(parse_u32)
            .and_then(|v| u8::try_from(v).ok());
        cycle_by_path.insert(&cycle.path, (id, cycle.short_name.clone()));
    }

    let did_name_by_id: BTreeMap<u16, &str> =
        dids.iter().map(|d| (d.id, d.short_name.as_str())).collect();

    // Freeze frame record numbers & DID classes
    let mut ff_rec_num_by_path: BTreeMap<&str, u8> = BTreeMap::new();
    for rec in index.of_def("DemFreezeFrameRecordClass") {
        if let Some(num) = index
            .param(rec, "DemFreezeFrameRecordNumber")
            .and_then(parse_u32)
            .and_then(|v| u8::try_from(v).ok())
        {
            ff_rec_num_by_path.insert(&rec.path, num);
        }
    }

    let mut data_elem_by_path: BTreeMap<&str, u16> = BTreeMap::new();
    for elem in index.of_def("DemExternalCSDataElementClass") {
        let len = index
            .param(elem, "DemDataElementArraySize")
            .and_then(parse_u32)
            .and_then(|v| u16::try_from(v).ok())
            .unwrap_or(1)
            .max(1);
        data_elem_by_path.insert(&elem.path, len);
    }

    let mut did_class_by_path: BTreeMap<&str, OdxFreezeFrameDid> = BTreeMap::new();
    for did_cls in index.of_def("DemDidClass") {
        let Some(did_id) = index
            .param(did_cls, "DemDidIdentifier")
            .and_then(parse_u32)
            .and_then(|v| u16::try_from(v).ok())
        else {
            continue;
        };
        let byte_length = index
            .ref_first(did_cls, "DemDidDataElementClassRef")
            .and_then(|r| data_elem_by_path.get(r).copied())
            .unwrap_or(1);
        let short_name = did_name_by_id
            .get(&did_id)
            .map(|s| (*s).to_owned())
            .unwrap_or_else(|| did_cls.short_name.clone());
        did_class_by_path.insert(
            &did_cls.path,
            OdxFreezeFrameDid {
                did: did_id,
                short_name,
                byte_length,
            },
        );
    }

    let mut dtcs = Vec::new();
    for event in index.of_def("DemEventParameter") {
        if is_false(index.param(event, "DemEventAvailable")) {
            continue;
        }
        let Some(dtc_ref) = index.ref_first(event, "DemDTCRef") else {
            continue;
        };
        let Some(dtc_container) = index.containers.get(dtc_ref) else {
            continue;
        };
        let Some(dtc_code) = index
            .param(dtc_container, "DemDtcValue")
            .and_then(parse_u32)
            .filter(|v| *v > 0 && *v <= 0xff_ffff)
        else {
            continue;
        };
        let event_id = index
            .param(event, "DemEventId")
            .and_then(parse_u32)
            .and_then(|v| u16::try_from(v).ok())
            .unwrap_or(0);
        let confirmation_threshold = index
            .param(event, "DemEventConfirmationThreshold")
            .and_then(parse_u32)
            .and_then(|v| u8::try_from(v).ok())
            .unwrap_or(1);
        let storage_strategy = index
            .param(dtc_container, "DemNvStorageStrategy")
            .unwrap_or("DURING_SHUTDOWN")
            .to_owned();
        let (operation_cycle_id, operation_cycle_name) = index
            .ref_first(event, "DemOperationCycleRef")
            .and_then(|r| cycle_by_path.get(r))
            .map(|(id, name)| (*id, Some(name.clone())))
            .unwrap_or((None, None));

        let mut priority = None;
        let mut aging_threshold = None;
        let mut aging_cycle_name = None;
        let mut freeze_frame_records = Vec::new();
        let mut freeze_frame_dids = Vec::new();

        if let Some(attrs_ref) = index.ref_first(dtc_container, "DemDTCAttributesRef")
            && let Some(attrs) = index.containers.get(attrs_ref)
        {
            priority = index
                .param(attrs, "DemDTCPriority")
                .and_then(parse_u32)
                .and_then(|v| u8::try_from(v).ok());
            aging_threshold = index
                .param(attrs, "DemAgingCycleCounterThreshold")
                .and_then(parse_u32)
                .and_then(|v| u8::try_from(v).ok())
                .filter(|v| *v > 0);
            aging_cycle_name = index
                .ref_first(attrs, "DemAgingCycleRef")
                .and_then(|r| cycle_by_path.get(r))
                .map(|(_, name)| name.clone());

            for rec_list_ref in index.ref_all(attrs, "DemFreezeFrameRecNumClassRef") {
                if let Some(rec_list) = index.containers.get(rec_list_ref) {
                    for rec_ref in index.ref_all(rec_list, "DemFreezeFrameRecordClassRef") {
                        if let Some(&num) = ff_rec_num_by_path.get(rec_ref)
                            && !freeze_frame_records.contains(&num)
                        {
                            freeze_frame_records.push(num);
                        }
                    }
                }
            }
            for ff_ref in index.ref_all(attrs, "DemFreezeFrameClassRef") {
                if let Some(ff) = index.containers.get(ff_ref) {
                    for did_cls_ref in index.ref_all(ff, "DemDidClassRef") {
                        if let Some(ff_did) = did_class_by_path.get(did_cls_ref)
                            && !freeze_frame_dids
                                .iter()
                                .any(|d: &OdxFreezeFrameDid| d.did == ff_did.did)
                        {
                            freeze_frame_dids.push(ff_did.clone());
                        }
                    }
                }
            }
        }
        freeze_frame_records.sort_unstable();

        dtcs.push(OdxDtc {
            event_id,
            event_name: event.short_name.clone(),
            dtc_code,
            priority,
            confirmation_threshold,
            storage_strategy,
            operation_cycle_id,
            operation_cycle_name,
            aging_threshold,
            aging_cycle_name,
            freeze_frame_records,
            freeze_frame_dids,
        });
    }

    dtcs.sort_by(|a, b| {
        a.dtc_code
            .cmp(&b.dtc_code)
            .then_with(|| a.event_id.cmp(&b.event_id))
            .then_with(|| a.event_name.cmp(&b.event_name))
    });

    OdxDem {
        status_availability_mask,
        max_primary_entries,
        aging_requires_tested_cycle,
        aging_requires_not_failed_cycle,
        dtcs,
    }
}

fn collect_container_fields(node: Node<'_, '_>, info: &mut ContainerInfo) {
    for child in node.children().filter(|c| c.is_element()) {
        match child.tag_name().name() {
            "PARAMETER-VALUES" => {
                for param in child.children().filter(|c| c.is_element()) {
                    if let Some(def) = child_text(param, "DEFINITION-REF")
                        && let Some(key) = def.rsplit('/').next()
                        && let Some(val) = child_text(param, "VALUE")
                    {
                        info.params
                            .entry(key.to_owned())
                            .or_default()
                            .push(val.to_owned());
                    }
                }
            }
            "REFERENCE-VALUES" => {
                for rf in child.children().filter(|c| c.is_element()) {
                    if let Some(def) = child_text(rf, "DEFINITION-REF")
                        && let Some(key) = def.rsplit('/').next()
                        && let Some(val) = child_text(rf, "VALUE-REF")
                    {
                        info.refs
                            .entry(key.to_owned())
                            .or_default()
                            .push(val.to_owned());
                    }
                }
            }
            "ADMIN-DATA" => {
                for desc in child.descendants().filter(|d| d.has_tag_name("SD")) {
                    if let Some(gid) = desc.attribute("GID")
                        && let Some(val) = desc.text().map(str::trim).filter(|s| !s.is_empty())
                    {
                        info.sdgs.insert(gid.to_owned(), val.to_owned());
                    }
                }
            }
            _ => {}
        }
    }
}

fn parse_compu_method(node: Node<'_, '_>, short_name: &str) -> RawCompuMethod {
    let category = child_text(node, "CATEGORY")
        .unwrap_or("IDENTICAL")
        .to_owned();
    let unit_ref = child_text(node, "UNIT-REF").map(str::to_owned);
    let mut scales = Vec::new();
    if let Some(i2p) = node
        .children()
        .find(|c| c.is_element() && c.has_tag_name("COMPU-INTERNAL-TO-PHYS"))
        && let Some(cs) = i2p
            .children()
            .find(|c| c.is_element() && c.has_tag_name("COMPU-SCALES"))
    {
        for scale in cs
            .children()
            .filter(|c| c.is_element() && c.has_tag_name("COMPU-SCALE"))
        {
            let short_label = child_text(scale, "SHORT-LABEL").map(str::to_owned);
            let lower_limit = child_text(scale, "LOWER-LIMIT").map(str::to_owned);
            let upper_limit = child_text(scale, "UPPER-LIMIT").map(str::to_owned);
            let mut numerator = Vec::new();
            let mut denominator = Vec::new();
            if let Some(coeffs) = scale
                .children()
                .find(|c| c.is_element() && c.has_tag_name("COMPU-RATIONAL-COEFFS"))
            {
                if let Some(num) = coeffs
                    .children()
                    .find(|c| c.is_element() && c.has_tag_name("COMPU-NUMERATOR"))
                {
                    for v in num
                        .children()
                        .filter(|c| c.is_element() && c.has_tag_name("V"))
                    {
                        if let Some(t) = v.text().map(str::trim).filter(|s| !s.is_empty()) {
                            numerator.push(t.to_owned());
                        }
                    }
                }
                if let Some(den) = coeffs
                    .children()
                    .find(|c| c.is_element() && c.has_tag_name("COMPU-DENOMINATOR"))
                {
                    for v in den
                        .children()
                        .filter(|c| c.is_element() && c.has_tag_name("V"))
                    {
                        if let Some(t) = v.text().map(str::trim).filter(|s| !s.is_empty()) {
                            denominator.push(t.to_owned());
                        }
                    }
                }
            }
            let const_text = scale
                .children()
                .find(|c| c.is_element() && c.has_tag_name("COMPU-CONST"))
                .and_then(|c| child_text(c, "VT").or_else(|| child_text(c, "V")))
                .map(str::to_owned);
            scales.push(OdxCompuScale {
                short_label,
                lower_limit,
                upper_limit,
                numerator,
                denominator,
                const_text,
            });
        }
    }
    RawCompuMethod {
        short_name: short_name.to_owned(),
        category,
        unit_ref,
        scales,
    }
}

fn parse_data_constr(node: Node<'_, '_>) -> DataConstrInfo {
    let mut info = DataConstrInfo::default();
    for rule in node
        .descendants()
        .filter(|d| d.has_tag_name("PHYS-CONSTRS"))
    {
        if info.lower.is_none() {
            info.lower = child_text(rule, "LOWER-LIMIT").map(str::to_owned);
        }
        if info.upper.is_none() {
            info.upper = child_text(rule, "UPPER-LIMIT").map(str::to_owned);
        }
    }
    if info.lower.is_none() && info.upper.is_none() {
        for rule in node
            .descendants()
            .filter(|d| d.has_tag_name("INTERNAL-CONSTRS"))
        {
            if info.lower.is_none() {
                info.lower = child_text(rule, "LOWER-LIMIT").map(str::to_owned);
            }
            if info.upper.is_none() {
                info.upper = child_text(rule, "UPPER-LIMIT").map(str::to_owned);
            }
        }
    }
    info
}

fn parse_sw_data_def_props(node: Node<'_, '_>) -> Option<SwDataPropsInfo> {
    let mut info = SwDataPropsInfo::default();
    for cond in node
        .descendants()
        .filter(|d| d.has_tag_name("SW-DATA-DEF-PROPS-CONDITIONAL"))
    {
        if info.compu_ref.is_none() {
            info.compu_ref = child_text(cond, "COMPU-METHOD-REF").map(str::to_owned);
        }
        if info.unit_ref.is_none() {
            info.unit_ref = child_text(cond, "UNIT-REF").map(str::to_owned);
        }
        if info.constr_ref.is_none() {
            info.constr_ref = child_text(cond, "DATA-CONSTR-REF").map(str::to_owned);
        }
    }
    if info.compu_ref.is_some() || info.unit_ref.is_some() || info.constr_ref.is_some() {
        Some(info)
    } else {
        None
    }
}

fn find_data_services_arg_type(iface: Node<'_, '_>) -> Option<String> {
    for op in iface
        .descendants()
        .filter(|d| d.has_tag_name("CLIENT-SERVER-OPERATION"))
    {
        if matches!(child_text(op, "SHORT-NAME"), Some("ReadData" | "WriteData")) {
            for arg in op
                .descendants()
                .filter(|d| d.has_tag_name("ARGUMENT-DATA-PROTOTYPE"))
            {
                if child_text(arg, "SHORT-NAME") == Some("Data")
                    && let Some(tref) = child_text(arg, "TYPE-TREF")
                {
                    return Some(tref.to_owned());
                }
            }
        }
    }
    None
}

fn normalize_odx_compu_category(raw: &str) -> String {
    match raw.trim().to_ascii_uppercase().as_str() {
        "LINEAR" => "LINEAR".to_owned(),
        "SCALE_LINEAR" | "SCALE-LINEAR" => "SCALE-LINEAR".to_owned(),
        "TEXTTABLE" => "TEXTTABLE".to_owned(),
        "SCALE_LINEAR_AND_TEXTTABLE" | "SCALE-LINEAR-AND-TEXTTABLE" => "SCALE-LINEAR".to_owned(),
        _ => "IDENTICAL".to_owned(),
    }
}

fn sanitize_unit_short_name(display: &str) -> String {
    let mut out = String::from("Unit_");
    for ch in display.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
        } else if ch == '%' {
            out.push_str("Percent");
        } else if ch == '/' {
            out.push_str("_per_");
        } else if ch == '°' {
            out.push_str("Deg");
        } else if !out.ends_with('_') {
            out.push('_');
        }
    }
    while out.ends_with('_') {
        out.pop();
    }
    if out == "Unit" {
        "Unit_Custom".to_owned()
    } else {
        out
    }
}

fn resolve_levels(refs: Vec<&str>, map: &BTreeMap<String, u8>) -> Vec<u8> {
    let set: BTreeSet<u8> = refs
        .into_iter()
        .filter_map(|p| map.get(p).copied())
        .collect();
    set.into_iter().collect()
}

fn default_bytes_for_type(dtype: &str) -> u16 {
    match dtype.trim().to_ascii_uppercase().as_str() {
        "BOOLEAN" | "UINT8" | "SINT8" => 1,
        "UINT16" | "SINT16" => 2,
        "UINT32" | "SINT32" | "FLOAT32" => 4,
        "UINT64" | "SINT64" | "FLOAT64" => 8,
        _ => 1,
    }
}

fn child_text<'a>(node: Node<'a, 'a>, tag: &str) -> Option<&'a str> {
    node.children()
        .find(|c| c.is_element() && c.has_tag_name(tag))
        .and_then(|c| c.text())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn is_path_segment_tag(tag: &str) -> bool {
    matches!(
        tag,
        "AR-PACKAGE"
            | "ECUC-MODULE-CONFIGURATION-VALUES"
            | "ECUC-CONTAINER-VALUE"
            | "ECU-INSTANCE"
            | "COMPU-METHOD"
            | "UNIT"
            | "DATA-CONSTR"
            | "IMPLEMENTATION-DATA-TYPE"
            | "APPLICATION-PRIMITIVE-DATA-TYPE"
            | "SYSTEM-SIGNAL"
            | "I-SIGNAL"
            | "CLIENT-SERVER-INTERFACE"
    )
}

fn is_true(raw: Option<&str>) -> bool {
    matches!(
        raw.map(|s| s.trim().to_ascii_lowercase()).as_deref(),
        Some("true" | "1")
    )
}

fn is_false(raw: Option<&str>) -> bool {
    matches!(
        raw.map(|s| s.trim().to_ascii_lowercase()).as_deref(),
        Some("false" | "0")
    )
}

fn parse_u32(raw: &str) -> Option<u32> {
    crate::definitions::unsigned_integer(raw.trim()).or_else(|| {
        let trimmed = raw.trim();
        if let Some(hex) = trimmed
            .strip_prefix("0x")
            .or_else(|| trimmed.strip_prefix("0X"))
        {
            u32::from_str_radix(hex, 16).ok()
        } else {
            trimmed.parse::<u32>().ok()
        }
    })
}

fn parse_seconds_to_ms(raw: &str) -> Option<u32> {
    let v = raw.trim().parse::<f64>().ok()?;
    if !v.is_finite() || v < 0.0 {
        return None;
    }
    let ms = (v * 1000.0).round();
    if ms < 0.0 || ms > f64::from(u32::MAX) {
        return None;
    }
    Some(ms as u32)
}
